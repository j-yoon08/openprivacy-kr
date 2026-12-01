import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { root } from '../catalog.ts'
import type { Flow, Transfer } from '../workspace.ts'

const basisSchema = z.strictObject({
  id: z.string().min(1),
  record: z.string().min(1),
  citation: z.string().min(1),
  months: z.int().positive(),
  minimum: z.boolean().default(false),
  scope: z.string().min(1),
  url: z.url(),
  verify: z.literal(true),
})

export type RetentionBasis = z.infer<typeof basisSchema>

export function loadRetentionBases(): RetentionBasis[] {
  const file = join(root, 'catalog', 'calc', 'retention.yaml')
  return z.array(basisSchema).parse(parse(readFileSync(file, 'utf8')))
}

/** 한 가지 기준으로 정해진 기간입니다. */
export type FixedPeriod =
  | { kind: 'until'; event: string; note?: string }
  /** months·days는 기준일에서 달력으로 더합니다. within은 "N년 이내"처럼 상한만 정한 문구입니다. 0개월 0일은 사건 즉시 파기입니다. */
  | { kind: 'duration'; event: string | null; months: number; days: number; within?: true; note?: string }

export type RetentionPeriod =
  | FixedPeriod
  /** "3년 또는 탈퇴 시까지"처럼 두 기준을 함께 적은 문구입니다. 어느 쪽에 맞춰 파기하는지는 문구에 없습니다. */
  | { kind: 'either'; options: [FixedPeriod, FixedPeriod]; note?: string }
  /** 영구·무기한 보유. 개인정보 보호법 제21조제1항에 따라 법령상 보존 근거를 확인해야 합니다. */
  | { kind: 'indefinite'; text: string }
  | { kind: 'unknown'; text: string }

// 복합 조건이나 예외가 붙은 문구를 단일 기간으로 잘못 해석하지 않도록 사건명을 한정합니다.
const events = '((?:회원\\s*)?탈퇴|계약\\s*(?:종료|해지)|목적\\s*달성|수집|거래\\s*(?:종료|완료)|서비스\\s*종료|배송\\s*완료|동의\\s*철회)'
const until = new RegExp('^' + events + '\\s*(?:(?:시\\s*)?까지|시|후)$')
const immediate = new RegExp('^' + events + '\\s*(?:(?:시\\s*)?까지|시|후)?$')
const span = '(?:([0-9]+)\\s*년(?:\\s*(반))?)?\\s*(?:([0-9]+)\\s*개월)?\\s*(?:([0-9]+)\\s*주(?:일)?)?\\s*(?:([0-9]+)\\s*일)?\\s*(?:([0-9]+)\\s*시간)?'
const duration = new RegExp('^(?:' + events + '\\s*(?:후|시부터|일로부터|일부터|부터|로부터)\\s*)?' + span + '\\s*(?:간|동안)?\\s*(이내)?$')
const note = /^(.*?)\s*[(（]([^()（）]*)[)）]$/
const bareImmediate = /^(?:즉시|지체\s*없이)\s*(?:영구(?:적(?:으로)?)?\s*)?(?:파기|삭제)(?:함|합니다|한다)?$/
const disposal = /^(.*?)\s*(?:(?:간|동안)\s*)?(?:(?:(?:보관|보유|보존|이용|저장|경과)\s*(?:한\s*)?)?(?:후|뒤)\s*)?(즉시|지체\s*없이)?\s*(?:복[구원]\s*불가능(?:하도록|한\s*방법으로)\s*)?(?:영구(?:적(?:으로)?)?\s*)?(?:파기|삭제)(?:함|합니다|한다)?$/
const keep = /^(.*?)\s*(?:간|동안)?\s*(?:보관|보유|보존|저장)(?:함|합니다|한다)?$/
// "영구적 삭제", "영구 파기" 같은 파기 방법은 영구 보유가 아닙니다.
// 단독 "영구", "영구 보관·보유·보존·저장", "무기한", "기한 없이/없음"만 영구 보유로 분류합니다.
const indefinite = /(?:^|(?:또는|혹은)\s*)영구(?:\s*(?:보관|보유|보존|저장))?(?:\s*(?:또는|혹은)|$)|영구(?:적(?:으로)?)?\s*(?:보관|보유|보존|저장)|무기한|기한\s*(?:없이|없음)/
const alternative = /\s*(?:또는|혹은)\s*/

function mergeNote(a?: string, b?: string): string | undefined {
  if (a && b) return `${a}, ${b}`
  return a ?? b
}

function single(raw: string): FixedPeriod | null {
  let value = raw.trim()
  if (!value) return null
  if (bareImmediate.test(value)) return { kind: 'duration', event: '목적 달성', months: 0, days: 0 }

  let now = false
  let hasDisposal = false
  const disp = disposal.exec(value)
  if (disp && disp[1]) {
    hasDisposal = true
    now = Boolean(disp[2])
    value = disp[1].trim()
  } else {
    const kept = keep.exec(value)
    if (kept && kept[1]) value = kept[1].trim()
  }

  const event = (hasDisposal ? immediate : until).exec(value)
  if (event?.[1]) return now ? { kind: 'duration', event: event[1], months: 0, days: 0 } : { kind: 'until', event: event[1] }

  const fixed = duration.exec(value)
  if (!fixed) return null
  const [, ev, yStr, half, mStr, wStr, dStr, hStr, within] = fixed
  if ((yStr ?? mStr ?? wStr ?? dStr ?? hStr) === undefined) return null
  const years = Number(yStr ?? 0)
  const extraMonths = Number(mStr ?? 0)
  const weeks = Number(wStr ?? 0)
  const rawDays = Number(dStr ?? 0)
  const hours = Number(hStr ?? 0)
  if (half && (years <= 0 || mStr !== undefined)) return null
  if (hStr !== undefined && hours <= 0) return null
  const months = years * 12 + (half ? 6 : 0) + extraMonths
  const hourDays = hours > 0 ? Math.ceil(hours / 24) : 0
  const weekDays = weeks * 7
  const days = weekDays + rawDays + hourDays
  if (!Number.isSafeInteger(years) || !Number.isSafeInteger(months) || !Number.isSafeInteger(weekDays) || !Number.isSafeInteger(days) || !Number.isSafeInteger(hours)) return null
  const isZeroDays = dStr !== undefined && yStr === undefined && mStr === undefined && wStr === undefined && hStr === undefined && rawDays === 0
  if (months + days <= 0 && !isZeroDays) return null
  const hourNote = hours > 0
    ? `원문 ${hours}시간, ${hourDays}일로 ${hours % 24 === 0 ? '환산' : '올림 환산'}`
    : undefined
  return {
    kind: 'duration',
    event: ev ?? null,
    months,
    days,
    ...(within ? { within: true as const } : {}),
    ...(hourNote ? { note: hourNote } : {}),
  }
}

export function parseRetention(text: string): RetentionPeriod {
  const normalized = text.trim().replace(/\s+/g, ' ').replace(/[.。]$/, '')
  // 끝에 붙은 괄호 주석("5년(전자상거래법)")은 기간과 분리해 메모로 남깁니다.
  let value = normalized
  const notes: string[] = []
  for (let m = note.exec(value); m; m = note.exec(value)) {
    if (m[2]?.trim()) notes.unshift(m[2].trim())
    value = m[1] ?? ''
  }
  if (indefinite.test(normalized) || indefinite.test(value)) return { kind: 'indefinite', text }

  const parenNote = notes.length ? notes.join(', ') : undefined
  const one = single(value)
  if (one) {
    const combined = mergeNote(one.note, parenNote)
    return combined ? { ...one, note: combined } : one
  }
  const parts = value.split(alternative)
  if (parts.length === 2) {
    const [a, b] = parts.map((part) => single(part))
    if (a && b) return parenNote ? { kind: 'either', options: [a, b], note: parenNote } : { kind: 'either', options: [a, b] }
  }
  return { kind: 'unknown', text }
}

type Schedule =
  | { kind: 'dated'; date: string }
  /** 두 기준 중 먼저 도래하는 날과 늦게 도래하는 날입니다. */
  | { kind: 'range'; earliest: string; latest: string }
  | { kind: 'pending'; reason: string }

const indefiniteReason = '영구·무기한 보유는 개인정보 보호법 제21조제1항에 어긋날 수 있습니다. 이 조항은 보유기간 경과·처리 목적 달성 등으로 개인정보가 불필요하게 되었을 때 지체 없이 파기하도록 하며, 다른 법령에 따라 보존해야 하는 경우만 예외로 둡니다. 계속 보유하려면 그 법령상 근거와 보존기간을 확인해 적으세요.'

function validDate(date?: string): date is string {
  return date !== undefined && z.iso.date().safeParse(date).success
}

/** 달력 기준으로 개월을 더하고(같은 일이 없는 달에는 말일), 이어서 일을 더합니다. */
function addSpan(date: string, months: number, days: number): string | null {
  const target = new Date(date + 'T00:00:00Z')
  const day = target.getUTCDate()
  target.setUTCMonth(target.getUTCMonth() + months + 1, 0)
  if (!Number.isFinite(target.getTime())) return null
  target.setUTCDate(Math.min(day, target.getUTCDate()) + days)
  if (!Number.isFinite(target.getTime()) || target.getUTCFullYear() > 9999) return null
  return target.toISOString().slice(0, 10)
}

function fixedDate(period: FixedPeriod, eventDate: string): string | null {
  return period.kind === 'until' ? eventDate : addSpan(eventDate, period.months, period.days)
}

function schedule(period: RetentionPeriod, eventDate?: string): Schedule {
  if (period.kind === 'unknown') return { kind: 'pending', reason: '보유기간 문구를 확인하세요.' }
  if (period.kind === 'indefinite') return { kind: 'pending', reason: indefiniteReason }
  if (!eventDate) return { kind: 'pending', reason: '기준 사건의 날짜를 입력하세요.' }
  if (!validDate(eventDate)) return { kind: 'pending', reason: '유효한 날짜를 YYYY-MM-DD 형식으로 입력하세요.' }
  const range = '예정일이 계산 가능한 날짜 범위를 벗어납니다.'
  if (period.kind === 'either') {
    const dates = period.options.map((option) => fixedDate(option, eventDate))
    if (dates.some((date) => date === null)) return { kind: 'pending', reason: range }
    const [earliest, latest] = (dates as string[]).sort()
    if (!earliest || !latest) return { kind: 'pending', reason: range }
    return earliest === latest ? { kind: 'dated', date: earliest } : { kind: 'range', earliest, latest }
  }
  const date = fixedDate(period, eventDate)
  return date ? { kind: 'dated', date } : { kind: 'pending', reason: range }
}

export interface RetentionContext {
  /** 이 흐름에서 확인한 기준 사건의 실제 날짜(YYYY-MM-DD). */
  eventDate?: string
  /** 같은 기록에 적용할 근거만 선택합니다. */
  basisIds?: readonly string[]
}

type Comparison =
  | { kind: 'missing'; id: string }
  | { kind: 'longer' | 'equal' | 'shorter' | 'unknown'; basis: RetentionBasis }

/** 흐름 자체의 보유기간인지, 국외 이전 건(transfers[])의 보유기간인지 나타냅니다. */
export type RetentionTarget =
  | { kind: 'flow' }
  | { kind: 'transfer'; index: number; recipient: string; country: string }

export type RetentionFlow = Pick<Flow, 'id' | 'name' | 'retention'> & {
  transfers?: readonly Pick<Transfer, 'recipient' | 'country' | 'retention'>[]
}

export interface RetentionResult {
  /** retention은 이 행에서 해석한 문구입니다(국외 이전 행이면 그 이전 건의 보유기간). */
  flow: Pick<Flow, 'id' | 'name' | 'retention'>
  target: RetentionTarget
  period: RetentionPeriod
  schedule: Schedule
  comparisons: Comparison[]
}

// 그레고리력에서 연속된 rem개월(0..11)이 취할 수 있는 달력 일수의 최소·최대값(월말 보정 포함).
const monthMinDays = [0, 28, 59, 89, 120, 150, 181, 212, 242, 273, 303, 334] as const
const monthMaxDays = [0, 31, 62, 92, 123, 153, 184, 215, 245, 276, 306, 337] as const

/**
 * 기준일(eventDate)이 없을 때 k개월(k >= 0)의 달력 일수 하한·상한을 계산합니다.
 * 연 단위는 평년 365일(하한)과 4년당 윤일 최대 1일(상한: Math.ceil(years / 4))을 쓰고,
 * 나머지 개월은 그레고리력 연속 월의 최소·최대 일수를 더합니다.
 */
function calendarMonthDayBounds(months: number): [number, number] {
  const years = Math.floor(months / 12)
  const rem = months % 12
  return [
    years * 365 + (monthMinDays[rem] ?? 0),
    years * 365 + Math.ceil(years / 4) + (monthMaxDays[rem] ?? 0),
  ]
}

function compareFixed(period: FixedPeriod, basis: RetentionBasis, eventDate?: string): 'longer' | 'equal' | 'shorter' | 'unknown' {
  // "~ 시까지"(until)는 사건 발생 시점까지의 길이가 정해지지 않아 법정 기간과 직접 비교하지 않습니다.
  if (period.kind !== 'duration') return 'unknown'
  let order: number | null = null
  if (period.months === 0 && period.days === 0) {
    // 즉시 파기(0개월 0일)는 양의 법정 보존기간(최소 보존기간 포함)보다 항상 짧습니다.
    order = basis.months > 0 ? -1 : 0
  } else if (period.days === 0) {
    order = Math.sign(period.months - basis.months)
  } else if (period.months >= basis.months) {
    // 공통 개월이 법정 개월 이상이고 추가 일수(days > 0)가 있으면 모든 기준일에서 엄격히 더 깁니다.
    order = 1
  } else if (validDate(eventDate)) {
    // 일 단위가 섞이면 달마다 길이가 다르므로 실제 기준일로 비교합니다.
    const mine = addSpan(eventDate, period.months, period.days)
    const theirs = addSpan(eventDate, basis.months, 0)
    if (mine && theirs) order = mine < theirs ? -1 : mine > theirs ? 1 : 0
    else {
      const [minDays, maxDays] = calendarMonthDayBounds(basis.months - period.months)
      if (period.days < minDays) order = -1
      else if (period.days > maxDays) order = 1
    }
  } else {
    // 기준일이 없으면 부족한 개월 수(basis.months - period.months)의 달력 일수 범위와 비교해
    // 어느 날짜에서도 결과가 바뀌지 않을 때만 단정하고, 경계 안쪽은 unknown으로 둡니다.
    const [minDays, maxDays] = calendarMonthDayBounds(basis.months - period.months)
    if (period.days < minDays) order = -1
    else if (period.days > maxDays) order = 1
  }
  if (order === null) return 'unknown'
  // "N년 이내"는 상한만 정하므로 상한이 근거보다 짧을 때만 단정합니다.
  if (period.within) return order < 0 ? 'shorter' : 'unknown'
  return order > 0 ? 'longer' : order === 0 ? 'equal' : 'shorter'
}

function compare(period: RetentionPeriod, basis: RetentionBasis, eventDate?: string): 'longer' | 'equal' | 'shorter' | 'unknown' {
  if (period.kind === 'either') {
    const [a, b] = period.options.map((option) => compareFixed(option, basis, eventDate))
    return a && a === b ? a : 'unknown'
  }
  if (period.kind !== 'duration' && period.kind !== 'until') return 'unknown'
  return compareFixed(period, basis, eventDate)
}

export function calculateRetention(
  flows: readonly RetentionFlow[],
  bases: readonly RetentionBasis[],
  byFlow: ReadonlyMap<string, RetentionContext> = new Map(),
): RetentionResult[] {
  const byId = new Map(bases.map((basis) => [basis.id, basis]))
  return flows.flatMap(({ id, name, retention, transfers = [] }) => {
    const context = byFlow.get(id)
    const row = (text: string, target: RetentionTarget): RetentionResult => {
      const period = parseRetention(text)
      const comparisons = Array.from(new Set(context?.basisIds), (basisId): Comparison => {
        const basis = byId.get(basisId)
        if (!basis) return { kind: 'missing', id: basisId }
        return { kind: compare(period, basis, context?.eventDate), basis }
      })
      return { flow: { id, name, retention: text }, target, period, schedule: schedule(period, context?.eventDate), comparisons }
    }
    // 국외 이전 건마다 적은 보유기간도 한 줄씩 계산합니다. 흐름에 보유기간이 없고 이전 건에만 있으면 흐름 줄은 생략합니다.
    const moved = transfers.flatMap((t, index) => t.retention.trim()
      ? [row(t.retention, { kind: 'transfer', index, recipient: t.recipient, country: t.country })]
      : [])
    return retention.trim() || !moved.length ? [row(retention, { kind: 'flow' }), ...moved] : moved
  })
}

export interface RetentionSuggestion {
  id: string
  /** 후보로 고른 이유(어느 필드의 어떤 말에서 찾았는지). */
  reason: string
}

const hints: readonly { id: string; words: RegExp }[] = [
  { id: 'ecommerce-ad', words: /광고/ },
  { id: 'ecommerce-contract', words: /주문|구매|청약\s*철회|환불|반품|교환/ },
  { id: 'ecommerce-payment', words: /결제|주문|구매|대금|환불|배송|재화\s*공급/ },
  { id: 'ecommerce-dispute', words: /불만|분쟁|민원|상담|문의|고객\s*센터/ },
  { id: 'telecom-internet', words: /접속\s*(?:기록|로그)|접속지|IP\s*주소/i },
  { id: 'tax-books', words: /세금\s*계산서|세무|납세|장부|증빙|현금\s*영수증|부가\s*가치세|원천\s*징수/ },
]

const fieldNames = { name: '흐름 이름', purpose: '처리 목적', items: '처리 항목' } as const

/**
 * 흐름의 이름·목적·항목에서 비교해 볼 만한 보존 근거 후보를 찾습니다.
 * 후보일 뿐 자동으로 적용하지 않습니다. 적용 범위를 확인한 뒤 RetentionContext.basisIds로 넘기세요.
 */
export function suggestRetentionBases(
  flow: Partial<Pick<Flow, 'name' | 'purpose' | 'items'>>,
  bases: readonly RetentionBasis[],
): RetentionSuggestion[] {
  return bases.flatMap((basis) => {
    const hint = hints.find((h) => h.id === basis.id)
    if (!hint) return []
    for (const field of ['name', 'purpose', 'items'] as const) {
      const found = hint.words.exec(flow[field] ?? '')
      if (found) return [{ id: basis.id, reason: fieldNames[field] + '의 ‘' + found[0] + '’ — ' + basis.record }]
    }
    return []
  })
}

const comparisonText = {
  longer: '입력 기간이 더 깁니다. 추가 보유 근거를 확인하세요.',
  shorter: '입력 기간이 더 짧습니다. 파기 전에 보존 의무를 확인하세요.',
  equal: '입력 기간과 같습니다.',
  unknown: '기간의 길이를 비교하려면 기산점과 보유기간을 확인하세요.',
}

function describeEvent(period: RetentionPeriod): string {
  if (period.kind === 'unknown' || period.kind === 'indefinite') return '확인 필요'
  const name = (p: FixedPeriod) => p.event ?? '입력한 기준일 (사건명 미기재)'
  return period.kind === 'either' ? period.options.map(name).join(' / ') : name(period)
}

export function renderRetention(results: readonly RetentionResult[]): string {
  const lines = [
    '# 개인정보 보유기간과 파기 예정일', '',
    '예정일은 흐름에 입력한 보유기간으로 계산합니다. 파기 전에는 기록별 법정 보존 의무와 기산점을 확인하세요.',
    '개인정보 보호법 제21조제1항은 불필요해진 개인정보를 지체 없이 파기하도록 하며, 일률적인 파기 유예 일수를 정하지 않습니다. 다른 법령에 따라 보존할 때에는 같은 조 제3항에 따라 분리하여 저장·관리해야 합니다.',
  ]
  if (!results.length) lines.push('', '등록된 처리 흐름이 없습니다.')
  for (const { flow, target, period, schedule, comparisons } of results) {
    const where = target.kind === 'transfer'
      ? ' · 국외 이전: ' + (target.recipient || '받는 자 미입력') + (target.country ? ' (' + target.country + ')' : '')
      : ''
    lines.push('', '## ' + flow.name + ' (' + flow.id + ')' + where, '',
      '- 입력한 보유기간 — ' + (flow.retention || '미입력'))
    if ('note' in period && period.note) lines.push('- 문구의 주석 — ' + period.note + ' (해당 법령의 적용 여부와 조문을 확인하세요)')
    lines.push('- 기준 사건 — ' + describeEvent(period))
    if (schedule.kind === 'range') {
      lines.push('- 먼저 도래하는 날 — ' + schedule.earliest, '- 늦게 도래하는 날 — ' + schedule.latest,
        '  문구에 두 기준 중 어느 쪽에 맞춰 파기하는지 나와 있지 않습니다. 먼저 도래하는 날에 파기하는지, 늦게 도래하는 날까지 보유하는지 처리방침에 정하세요. 두 날짜는 같은 기준일에서 계산했습니다.')
    } else if (schedule.kind === 'dated') {
      const within = period.kind === 'duration' && period.within
      lines.push('- 파기 예정일 — ' + schedule.date + (within ? ' (상한만 정한 문구이므로 늦어도 이 날까지 파기)' : ''))
    } else {
      lines.push('- 파기 예정일 — ' + schedule.reason)
    }
    if (!comparisons.length) lines.push('- 비교할 보존 근거를 선택하세요.')
    for (const comparison of comparisons) {
      if (comparison.kind === 'missing') {
        lines.push('- 목록에 없는 근거입니다 (' + comparison.id + ').')
        continue
      }
      const { basis } = comparison
      const span = basis.months % 12 === 0 ? basis.months / 12 + '년' : basis.months + '개월'
      const message = basis.minimum && comparison.kind === 'longer'
        ? '입력 기간이 법정 최소기간보다 깁니다. 이 조항은 상한을 정하지 않습니다.'
        : comparisonText[comparison.kind]
      lines.push('- ' + basis.record + ' · ' + span + (basis.minimum ? ' 이상' : '') + ' — ' + message,
        '  ' + basis.scope + ' 적용 여부와 현행 조문을 확인하세요. [' + basis.citation + '](' + basis.url + ')')
    }
  }
  return lines.join('\n')
}
