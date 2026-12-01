import { createHash } from 'node:crypto'
import { z } from 'zod'
import { inScope } from '../assess.ts'
import type { Catalog, Check } from '../catalog.ts'
import { evaluate } from '../condition.ts'
import { addDays, isoTime, seoulDay, today, InputError, type Evidence, type EvidenceState, type Workspace, type WorkspaceData } from '../workspace.ts'

export interface CalendarEvent {
  kind: 'periodic' | 'evidence' | 'reconfirm' | 'watch'
  id: string
  date: string
  title: string
  basis: string
  overdue: boolean
}

export interface CalendarResult {
  asOf: string
  events: CalendarEvent[]
  unscheduled: { id: string; title: string; reason: string }[]
}

type CalendarData = Pick<WorkspaceData, 'profile' | 'answers' | 'evidence'>
const daySchema = z.iso.date()

// 의무에는 이행일이 없으므로 같은 활동을 묻는 점검에 연결한다.
const obligationChecks = new Map([
  ['gov-internal-plan-review', 'internal-plan'], ['prv-notice', 'usage-notice'],
  ['gov-domestic-agent-cycle', 'domestic-agent'], ['gov-domestic-agent', 'domestic-agent'],
  ['inc-public-pentest', 'public-pentest'], ['pub-vuln', 'public-pentest'],
])

function addMonths(day: string, months: number): string {
  const last = new Date(`${day}T00:00:00Z`)
  last.setUTCMonth(last.getUTCMonth() + months + 1, 0)
  last.setUTCDate(Math.min(Number(day.slice(-2)), last.getUTCDate()))
  return last.toISOString().slice(0, 10)
}

// '정기'만으로 주기를 추론하지 않는다. 연간 운영 주기와 법령에 명시된 주기를 구분한다.
function levelCycle(check: Check): { months: number; basis: string } | undefined {
  switch (check.id) {
    case 'gov-domestic-agent':
      return { months: 12, basis: '시행령 제32조의3④제1호(국내대리인 교육 연 1회 이상)' }
    case 'pub-access':
      return { months: 6, basis: '안전성 확보조치 기준 제16조④(반기별 1회 이상)' }
    case 'inc-public-pentest':
    case 'pub-vuln': {
      const paragraph = check.id === 'pub-vuln' ? '①' : '②'
      return { months: 12, basis: `안전성 확보조치 기준 제18조${paragraph}(2027-01-01 시행, 연 1회 이상)` }
    }
    case 'ppl-training':
      return { months: 12, basis: '카탈로그 전 임직원 교육 연 1회. 개인정보 보호법 제28조②와 안전성 확보조치 기준 제4조②는 정기 교육을 요구하며 횟수는 정하지 않습니다.' }
    case 'ops-backup':
    case 'ops-restore':
    case 'dr-test':
      return { months: 12, basis: '카탈로그 권장 복구 시험 연 1회. 안전성 확보조치 기준 제11조는 연간 시험 횟수를 정하지 않습니다.' }
    default:
      if (/연\s*1회|연간 .*계획/.test(check.need)) {
        return { months: 12, basis: `카탈로그 연간 점검 기준 · ISMS-P ${check.map.ismsp.join(', ')}` }
      }
  }
}

function watchEvents(catalog: Catalog, asOf: string): CalendarEvent[] {
  const events: CalendarEvent[] = []
  // 주시 목록에는 과거 발표일·입법예고일·현행 시행령 날짜도 함께 적혀 있다.
  for (const watch of catalog.sources.watch) {
    for (const match of watch.detail.matchAll(/(\d{4}-\d{2}-\d{2})(?:[에이]?\s*(시행)(?! 시행령)|\s*(까지))/g)) {
      const date = match[1]!
      if (!daySchema.safeParse(date).success) continue
      const draft = !!match[3] && /개정안|입법예고/.test(watch.detail)
      const title = `${watch.title} · ${draft ? '입법예고안 기한(확정 전)' : match[3] ? '기한' : '시행'}`
      events.push({ kind: 'watch', id: `${watch.title}/${date}`, date, title, basis: watch.detail, overdue: date < asOf })
    }
  }
  return events
}

/** 파일 증적의 무결성을 검사한 뒤 작업공간 일정을 계산한다. */
export function workspaceCalendar(workspace: Workspace, asOf = today()): CalendarResult {
  const data = workspace.load()
  const states = new Map<string, EvidenceState['state']>()
  for (const e of data.evidence) {
    if (e.file) states.set(e.id, workspace.evidenceState(e, asOf).state)
  }
  return calendar(workspace.catalog, data, asOf, states)
}

/** 파일 증적이 있으면 workspace.evidenceState로 확인한 상태를 전달한다. */
export function calendar(catalog: Catalog, data: CalendarData, asOf = today(),
  evidenceStates: ReadonlyMap<string, EvidenceState['state']> = new Map()): CalendarResult {
  daySchema.parse(asOf)
  const events = watchEvents(catalog, asOf)
  const unscheduled: CalendarResult['unscheduled'] = []
  const { facts, targets } = data.profile
  const latestEvidence = new Map<string, Evidence>()
  for (const e of data.evidence) {
    const state = evidenceStates.get(e.id)
    if (e.file && !state) throw new InputError(`증적 ${e.id}의 파일 상태를 먼저 확인하세요.`)
    if (state === 'missing' || state === 'modified') continue
    for (const checkId of e.checks) {
      const previous = latestEvidence.get(checkId)
      if (!previous || e.collectedOn > previous.collectedOn || (e.collectedOn === previous.collectedOn && e.id < previous.id)) {
        latestEvidence.set(checkId, e)
      }
    }
  }
  const obligations = new Map(catalog.obligations.map(o => [o.id, o]))
  for (const check of catalog.checks) {
    if (!inScope(check, targets).length) continue
    const applies = check.when ? evaluate(check.when, facts, catalog.conditions) : true
    const answer = data.answers[check.id]
    if (applies === false || (answer?.value === 'na' && answer.note.trim())) continue

    const at = isoTime(answer?.at) && daySchema.safeParse(answer.at.slice(0, 10)).success
      ? seoulDay(new Date(answer.at)) : undefined
    if (applies === true && at && answer?.value !== undefined) {
      const date = addMonths(at, 12)
      events.push({ kind: 'reconfirm', id: check.id, date, title: `답변 재확인 · ${check.need}`,
        basis: `작업공간 답변일 ${at}부터 1년`, overdue: date < asOf })
    }

    const level = check.type === 'level' ? levelCycle(check) : undefined
    const numeric = check.type === 'number' && /주기/.test(check.need) && (check.unit === '개월' || check.unit === '일')
    if (!numeric && !level) continue
    const pending = (reason: string) => unscheduled.push({ id: check.id, title: check.need, reason })
    if (applies === 'unknown') {
      pending('적용 여부를 판단할 조직 상황을 입력하세요.')
      continue
    }
    const evidence = latestEvidence.get(check.id)
    const performedOn = evidence?.collectedOn ?? at
    if (!performedOn || (!evidence && answer?.value === undefined)) {
      pending('수행 증적이나 날짜가 있는 답변이 필요합니다.')
      continue
    }
    let date: string
    let basis: string
    if (level) {
      if (!evidence && answer?.value !== 'yes') {
        pending('최근 이행 여부와 날짜를 확인하세요.')
        continue
      }
      date = addMonths(performedOn, level.months)
      basis = level.basis
    } else {
      const value = answer?.value
      if (value !== undefined && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)) {
        pending('일정 계산에는 양의 정수 주기가 필요합니다.')
        continue
      }
      // 평가기와 같은 우선순위. 앞선 규칙이 미정이면 뒤의 권장값을 확정하지 않는다.
      const rule = check.rules?.find(r => !r.when || evaluate(r.when, facts, catalog.conditions) !== false)
      if (!rule?.lte || (rule.when && evaluate(rule.when, facts, catalog.conditions) !== true)) {
        pending('적용 주기를 결정할 기준과 조직 상황을 확인하세요.')
        continue
      }
      const interval = Math.min(rule.lte, value ?? rule.lte)
      date = check.unit === '일' ? addDays(performedOn, interval) : addMonths(performedOn, interval)
      const current = value === undefined ? '조직 주기 미입력' : `입력 ${value}${check.unit}`
      basis = `${rule.basis} · ${current}, 일정 ${interval}${check.unit}`
    }
    const effective = /(\d{4}-\d{2}-\d{2}) 시행/.exec(basis)?.[1]
    if (effective && date < effective) {
      pending(`시행일 ${effective} 이후의 이행 일정을 확인하세요.`)
      continue
    }
    const obligationId = obligationChecks.get(check.id)
    const obligation = obligationId && obligations.get(obligationId)
    if (obligation && evaluate(obligation.when, facts, catalog.conditions) === true) {
      basis = `${basis} · 관련 의무: ${obligation.title} (${obligation.basis})`
    }
    const anchor = evidence ? `최근 수행 증적 ${evidence.id} 수집일 ${performedOn} 기준`
      : `${performedOn} 답변일 기준 추정(수행일 증적 없음)`
    events.push({ kind: 'periodic', id: check.id, date, title: `정기 일정 · ${check.need}`,
      basis: `${basis} · ${anchor}`, overdue: date < asOf })
  }
  for (const evidence of data.evidence) {
    const date = addDays(evidence.collectedOn, evidence.validDays)
    events.push({ kind: 'evidence', id: evidence.id, date, title: `증적 만료 · ${evidence.title}`,
      basis: `수집일 ${evidence.collectedOn}부터 ${evidence.validDays}일`, overdue: date < asOf })
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id))
  return { asOf, events, unscheduled }
}

function cell(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ')
}

export function renderCalendar({ asOf, events, unscheduled }: CalendarResult): string {
  const lines = ['# 준수 일정', '', `기준일 ${asOf}`, '']
  if (events.length) {
    lines.push('| 날짜 | 상태 | 일정 | 근거 |', '| --- | --- | --- | --- |')
    for (const e of events) {
      const status = e.overdue ? (e.kind === 'watch' ? '경과' : '기한 지남') : e.date === asOf ? '오늘' : '예정'
      lines.push(`| ${e.date} | ${status} | ${cell(e.title)} | ${cell(e.basis)} |`)
    }
  } else lines.push('날짜가 정해진 일정이 없습니다.')
  if (unscheduled.length) {
    lines.push('', '## 일정 확인 필요', '')
    for (const item of unscheduled) lines.push(`- ${cell(item.title)} · ${cell(item.reason)}`)
  }
  return lines.join('\n') + '\n'
}

function icsText(value: string): string {
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').replaceAll('\\', '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n').replace(/[,;]/g, '\\$&')
}

function fold(line: string): string {
  let out = ''
  let bytes = 0
  for (const char of line) {
    const size = Buffer.byteLength(char)
    if (bytes + size > 75) {
      out += '\r\n '
      bytes = 1
    }
    out += char
    bytes += size
  }
  return out
}

/** 여러 작업공간을 같은 달력에 가져올 때 workspaceId로 UID를 구분한다. */
export function toIcs({ events }: CalendarResult, generatedAt = new Date(), workspaceId = 'default'): string {
  if (!events.length) throw new RangeError('내보낼 일정이 없습니다.')
  const stamp = generatedAt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//openprivacy-kr//준수 일정//KO']
  for (const event of events) {
    const date = daySchema.parse(event.date).replaceAll('-', '')
    const uid = createHash('sha256').update(JSON.stringify([workspaceId, event.kind, event.id])).digest('hex')
    lines.push('BEGIN:VEVENT', `UID:${uid}@openprivacy-kr.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${date}`,
      `SUMMARY:${icsText(event.title)}`, `DESCRIPTION:${icsText(event.basis)}`, 'END:VEVENT')
  }
  return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}
