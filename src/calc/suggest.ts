import type { Assessment } from '../assess.ts'
import type { Catalog } from '../catalog.ts'
import { evaluate } from '../condition.ts'
import type { Answer, Flow, Provision, Transfer, WorkspaceData } from '../workspace.ts'

type Level = Extract<Answer['value'], 'yes' | 'partial' | 'no'>
type Signal = { suggested: Level; reason: string; sources: string[] }
export interface Suggestion extends Signal {
  checkId: string
  need: string
  current: Answer['value']
  disagrees: boolean
  /**
   * apply: 답이 없거나 자료가 기존 답변과 충돌(disagrees)해 제안값으로 바꿀 수 있다.
   * info: 기존 답변을 뒷받침하는 참고 자료이거나 충족·해당 없음 상태라 덮어쓰지 않는다.
   */
  action: 'apply' | 'info'
}

const filled = (v: unknown): boolean =>
  typeof v === 'string' && !!v.trim() && !/【작성 필요|^(?:모름|미정|미입력|확인 필요)$/u.test(v.trim())

// 현황표(3.2.1), 수집 근거(3.1.1), 파기 정책(3.4.1)의 기록 부분만 확인한다.
const flowRules = [
  { id: 'prv-inventory', fields: { items: '처리 항목', purpose: '목적', legalBasis: '처리 근거', retention: '보유기간' }, next: '보유량과 정기 갱신 이력을 확인하세요.' },
  { id: 'prv-basis', fields: { legalBasis: '처리 근거' }, next: '업무별 근거의 적법성과 동의 시 고지 내용을 확인하세요.' },
  { id: 'prv-retention-policy', fields: { items: '처리 항목', retention: '보유기간', destruction: '파기 방법' }, next: '내부 정책에서 항목별 파기 시점과 방법을 확인하세요.' },
] as const

// 국외 이전 공개(3.3.4)와 제3자 제공(3.3.1)은 받는 자별로 계산한다.
const transferLabels = {
  basis: '이전 근거', items: '이전 항목', country: '국가', timing: '시기', method: '방법', recipient: '받는 자',
  contact: '연락처', purpose: '이용 목적', retention: '보유기간', refusal: '거부 방법·효과',
} satisfies Record<keyof Transfer, string>
const provisionLabels = {
  basis: '제공 근거', recipient: '받는 자', purpose: '이용 목적', items: '제공 항목', retention: '보유기간',
} satisfies Record<keyof Provision, string>

interface RecordCoverage {
  source: string
  missing: string[]
  hasData: boolean
}

function coverage<R extends object>(source: string, row: R, labels: Partial<Record<keyof R, string>>): RecordCoverage {
  const missing: string[] = []
  let hasData = false
  for (const key in labels) {
    const label = labels[key]
    if (label === undefined) continue
    if (filled(row[key])) hasData = true
    else missing.push(label)
  }
  return { source, missing, hasData }
}

function coverageSignal(rows: RecordCoverage[], label: string, next: string): Signal | undefined {
  if (!rows.some(r => r.hasData)) return
  const complete = rows.filter(r => !r.missing.length).length
  return {
    suggested: 'partial',
    reason: `${label} ${rows.length}건 중 ${complete}건에 확인 대상 항목이 모두 기록됐습니다. ${next}`,
    sources: rows.map(r => r.missing.length ? `${r.source} (누락: ${r.missing.join(', ')})` : r.source),
  }
}

function recipientRows(flows: Flow[], kind: 'transfers' | 'provisions'): RecordCoverage[] {
  return flows.flatMap(flow => {
    const source = `처리 흐름 ${flow.id}`
    if (kind === 'transfers' && flow.transfers.length)
      return flow.transfers.map((r, i) => coverage(`${source} 국외 이전 ${i + 1}`, r, transferLabels))
    if (kind === 'provisions' && flow.provisions.length)
      return flow.provisions.map((r, i) => coverage(`${source} 제3자 제공 ${i + 1}`, r, provisionLabels))
    const legacy = kind === 'transfers' ? flow.overseas : flow.thirdParties
    return filled(legacy) && !/^(?:없음|해당 없음)$/.test(legacy.trim())
      ? [{ source: `${source} 자유 서술`, hasData: true, missing: ['받는 자별 상세 기록'] }]
      : []
  })
}

// 책임자 이름(1.1.2)과 범위 설명(1.1.4)은 공식 지정·신고·범위 검토를 일부만 뒷받침한다.
const profileRules = [
  { id: 'gov-cpo', fact: 'cpoName', reason: '보호책임자 이름·직책이 기록됐습니다. 공식 지정과 업무 독립성을 확인하세요.' },
  { id: 'gov-ciso', fact: 'cisoName', reason: '정보보호 최고책임자 이름·직책이 기록됐습니다. 임원급 지정과 신고 여부를 확인하세요.' },
  { id: 'gov-scope', fact: 'scopeText', reason: '점검 범위가 기록됐습니다. 핵심 서비스와 처리 흐름이 모두 포함됐는지 확인하세요.' },
]

/** assessment에는 같은 작업 데이터와 기준일로 실행한 assess() 결과를 전달한다. */
export function suggestAnswers(catalog: Catalog, data: WorkspaceData, assessment: Pick<Assessment, 'checks'>): Suggestion[] {
  const signals = new Map<string, Signal[]>()
  function add(id: string, signal: Signal | undefined) {
    if (!signal) return
    const bucket = signals.get(id)
    if (bucket) bucket.push(signal)
    else signals.set(id, [signal])
  }

  for (const rule of flowRules) {
    const rows = data.flows.map(f => coverage(`처리 흐름 ${f.id}`, f, rule.fields))
    add(rule.id, coverageSignal(rows, '처리 흐름', rule.next))
  }
  add('prv-overseas-disclose', coverageSignal(recipientRows(data.flows, 'transfers'), '국외 이전 기록', '실제 처리방침이나 개별 통지 내용을 대조하세요.'))
  add('prv-third', coverageSignal(recipientRows(data.flows, 'provisions'), '제3자 제공 기록', '근거의 적법성과 실제 전달 시 보호조치를 확인하세요.'))
  for (const rule of profileRules) {
    const value = data.profile.facts[rule.fact]
    if (typeof value === 'string' && filled(value) && !/^(?:없음|해당 없음|미지정|미설정)$/.test(value.trim()))
      add(rule.id, { suggested: 'partial', reason: rule.reason, sources: [`조직 상황 ${rule.fact}`] })
  }

  // 가입·적립 금액이 충족되면 가입·적립 자체도 뒷받침된다. 역방향은 성립하지 않는다.
  const amount = assessment.checks.find(r => r.check.id === 'gov-insurance-amount')
  if (amount?.status === 'met' && amount.answeredAt && !amount.stale && amount.evidenceIds.length) {
    add('gov-insurance', {
      suggested: 'yes', reason: '가입·적립 금액 점검에서 유효한 증적과 함께 금액 기준 충족을 확인했습니다.',
      sources: [`점검 ${amount.check.id}`, ...amount.evidenceIds.map(id => `증적 ${id}`)],
    })
  }

  // 기술 점검이 직접 연결한 항목만 사용한다. 통과는 검사 범위 안에서만 유효하다.
  data.findings.forEach((finding, index) => {
    if (finding.status === 'unknown') return
    const failed = finding.status === 'fail'
    for (const id of new Set(finding.checks)) {
      add(id, {
        suggested: failed ? 'no' : 'partial',
        reason: failed ? '연결된 기술 점검에 실패한 결과가 있습니다.' : '연결된 기술 점검이 검사 범위에서 통과했습니다.',
        sources: [`기술 점검 ${index + 1} (${finding.scanner}/${finding.rule}, ${failed ? '실패' : '통과'})`],
      })
    }
  })

  const out: Suggestion[] = []
  for (const { check, evidenceIds, status } of assessment.checks) {
    if (check.type !== 'level' || (check.when && evaluate(check.when, data.profile.facts, catalog.conditions) !== true)) continue
    // assess가 파일의 해시·존재 여부·만료일을 확인한 증적 ID를 재사용한다.
    if (evidenceIds.length) add(check.id, {
      suggested: 'partial', reason: '유효한 증적이 연결돼 있습니다. 증적 내용이 요구사항을 뒷받침하는지 확인하세요.',
      sources: evidenceIds.map(id => `증적 ${id}`),
    })
    const items = signals.get(check.id)
    if (!items?.length) continue
    const suggested = items.some(s => s.suggested === 'no') ? 'no' : items.some(s => s.suggested === 'yes') ? 'yes' : 'partial'
    const current = data.answers[check.id]?.value
    const disagrees = suggested === 'no' && (current === 'yes' || current === 'partial')
    const action = disagrees || (current === undefined && status !== 'met' && status !== 'na') ? 'apply' : 'info'
    out.push({
      checkId: check.id, need: check.need, suggested, current, disagrees, action,
      reason: [...new Set(items.map(s => s.reason))].join(' '), sources: [...new Set(items.flatMap(s => s.sources))],
    })
  }
  return out
}

const names = { yes: '예', partial: '일부', no: '아니오', na: '해당 없음' }
const markdownText = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/[\\`*_\[\]<>|#~]/g, '\\$&')

export function renderSuggestions(suggestions: readonly Suggestion[]): string {
  const lines = ['# 점검 답변 제안', '']
  if (!suggestions.length) return [...lines, '현재 자료로 제안할 답변이 없습니다.'].join('\n')
  for (const s of suggestions) {
    const current = s.current === undefined ? '' : typeof s.current === 'number' ? String(s.current) : names[s.current]
    const label = s.action === 'apply' ? names[s.suggested]
      : s.suggested === 'partial' && s.current === 'yes' ? '참고 · 기존 답변 ‘예’의 보충 근거'
        : current ? `참고 · 기존 답변 ‘${current}’ 유지 (자료상 ${names[s.suggested]})` : `참고 · ${names[s.suggested]}`
    lines.push(`- **${label}** · ${markdownText(s.need)} (${s.checkId})`)
    if (s.disagrees && s.current !== undefined)
      lines.push(`  - 기존 답변과 다름 · 기존 답변은 ${typeof s.current === 'number' ? s.current : names[s.current]}입니다.`)
    lines.push(`  - ${markdownText(s.reason)}`, `  - 출처 · ${s.sources.map(markdownText).join(', ')}`)
  }
  return lines.join('\n')
}
