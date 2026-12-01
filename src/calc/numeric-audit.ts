import { loadCatalog, type Catalog, type Check } from '../catalog.ts'
import { loadLaw, type LawBook } from '../law.ts'

interface Threshold {
  unit: string
  rule: 'lte' | 'gte'
  value: number
}

export interface NumericProposal extends Threshold {
  checkId: string
  need: string
  article: string
  clause: string
  quote: string
}

export interface NumericAudit {
  proposals: NumericProposal[]
  unverified: { checkId: string; need: string; phrase: string }[]
}

// 점검 문구가 법률의 위임을 받아 시행령에서 정한 수치를 요약한 경우.
const delegated: Record<string, { parent: string; article: string; clause: string; sibling?: string }[]> = {
  'inc-notify': [
    { parent: '제34조', article: '영 제39조', clause: '①' },
    { parent: '제34조', article: '영 제40조', clause: '①' },
  ],
  'inc-possible': [{ parent: '제34조', article: '영 제39조의3', clause: '①' }],
  'gov-cpo-report': [{ parent: '제31조', article: '영 제32조', clause: '④' }],
  'gov-domestic-agent': [{ parent: '제31조의2', article: '영 제32조의3', clause: '④1', sibling: 'gov-domestic-agent-cycle' }],
  'prv-indirect': [{ parent: '제20조', article: '영 제15조의2', clause: '②' }],
  'prv-rights-refuse': [
    { parent: '제35조', article: '영 제42조', clause: '②', sibling: 'prv-rights-days' },
    { parent: '제36조', article: '영 제43조', clause: '③' },
    { parent: '제37조', article: '영 제44조', clause: '②', sibling: 'prv-request-days' },
  ],
}

interface Quantity {
  unit: string
  value: number
  phrase: string
  rule?: Threshold['rule']
}

function quantities(text: string): Quantity[] {
  const pattern = /(?:(최소|최대)\s*)?(?:(매년|연간|연|반기별?|분기별?|월|매일|일)\s*)?(?:(최소|최대)\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)\s*([만천]?)\s*(개월|시간|일|년|회|명|%)(?:간)?(?:\s*(이상|이하|이내|내(?=\s)))?/gu
  return Array.from(text.matchAll(pattern), ([phrase, lead, period, prefix, digits, magnitude, rawUnit, bound]) => {
    const value = Number(digits!.replaceAll(',', '')) * (magnitude === '만' ? 10000 : magnitude === '천' ? 1000 : 1)
    const cadence = period?.replace(/별$/, '').replace(/^연간?$|^매년$/, '년').replace(/^매일$/, '일')
    const unit = rawUnit === '회' && cadence ? `회/${cadence}` : rawUnit!
    const rule = bound === '이상' || (prefix ?? lead) === '최소' ? 'gte'
      : bound || (prefix ?? lead) === '최대' ? 'lte' : undefined
    return { phrase: phrase.trim(), unit, value, rule }
  })
}

interface Passage {
  article: string
  clause: string
  quote: string
}

function passages(article: string, text: string): Passage[] {
  let paragraph = ''
  const result: Passage[] = []
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('[')) continue
    const quote = line.replace(/^제\d+조(?:의\d+)?\([^)]*\)\s*/, '')
    const mark = /^([①-⑳])/.exec(quote)
    if (mark) paragraph = mark[1]!
    const item = /^(\d+(?:의\d+)?)\.\s/.exec(quote)
    result.push({ article, clause: paragraph + (item?.[1] ?? ''), quote })
  }
  return result
}

const monthsPerPeriod = new Map([['회/년', 12], ['회/반기', 6], ['회/분기', 3], ['회/월', 1]])

function covers(check: Check, threshold: Threshold, passage: Passage, sibling: boolean): boolean {
  const article = passage.article.replace(/^영 /, '시행령 ')
  const citation = new RegExp(article + passage.clause + '(?![0-9조의])')
  return (check.rules ?? []).some(rule => {
    if (!sibling && !citation.test(rule.basis)) return false
    if (check.unit === threshold.unit) return rule[threshold.rule] === threshold.value
    // "일 1회 이상"(회/일 ≥ 1)은 "주기 1일 이하"(일 ≤ 1)와 같습니다
    if (check.unit === '일' && threshold.unit === '회/일') return threshold.rule === 'gte' && threshold.value === 1 && rule.lte === 1
    if (check.unit !== '개월') return false
    if (threshold.unit === '년') return rule[threshold.rule] === threshold.value * 12
    return threshold.rule === 'gte' && threshold.value === 1 && rule.lte !== undefined && rule.lte === monthsPerPeriod.get(threshold.unit)
  })
}

export function auditNumericChecks(catalog: Catalog, law: LawBook): NumericAudit {
  const requirements = catalog.frameworks.find(f => f.id === 'pipa')?.requirements ?? []
  const numeric = catalog.checks.filter(c => c.type === 'number')
  const result: NumericAudit = { proposals: [], unverified: [] }

  for (const check of catalog.checks) {
    if (check.type === 'number') continue
    const hints = quantities(check.need)
    const confirmed = new Set<string>()
    const seen = new Set<string>()
    function examine(passage: Passage, siblings: string[], requireHint: boolean) {
      for (const q of quantities(passage.quote)) {
        const key = q.unit + q.value
        if (!q.rule || (requireHint && !hints.some(h => h.unit === q.unit && h.value === q.value))) continue
        // 정보주체 규모는 의무의 적용 대상 조건이다.
        if (q.unit === '명' && (passage.quote.includes(q.phrase + '의 정보주체') ||
          /이용자 수가 일일평균/.test(passage.quote))) continue
        const threshold = { value: q.value, unit: q.unit, rule: q.rule }
        confirmed.add(key)
        const id = [passage.article, passage.clause, key, q.rule].join('/')
        if (seen.has(id)) continue
        seen.add(id)
        if (numeric.some(c => covers(c, threshold, passage, siblings.includes(c.id)))) continue
        result.proposals.push({ checkId: check.id, need: check.need, ...threshold, ...passage })
      }
    }

    for (const id of check.map.pipa) {
      const points = requirements.find(r => r.id === id)?.points?.filter(p => p.checks.includes(check.id)) ?? []
      const lines = passages(id, law.byId.get(id)?.text ?? '')
      for (const point of points) {
        hints.push(...quantities(point.text))
        const explicit = /^(?:영|시행령) (제\d+조(?:의\d+)?)/.exec(point.text)
        const source = explicit ? `영 ${explicit[1]}` : id
        const scopes = (explicit ? point.text.slice(explicit[0].length) : point.text).match(/^(?:[①-⑳]\d*)+|^\d+(?=\s)/)?.[0]
        const clauses: string[] = scopes?.match(/[①-⑳]\d*|\d+/g) ?? []
        const candidates = explicit ? passages(source, law.byId.get(source)?.text ?? '') : lines
        for (const line of candidates) {
          if (clauses.includes(line.clause)) examine(line, point.checks, false)
          else if (!clauses.length) examine(line, point.checks, true)
        }
      }
      if (!points.length) {
        for (const line of lines) examine(line, [], lines.length !== 1)
      }
    }
    for (const ref of delegated[check.id] ?? []) {
      if (!check.map.pipa.includes(ref.parent)) continue
      const lines = passages(ref.article, law.byId.get(ref.article)?.text ?? '')
      for (const line of lines) if (line.clause === ref.clause) examine(line, ref.sibling ? [ref.sibling] : [], true)
    }
    for (const h of hints) {
      const key = h.unit + h.value
      if (confirmed.has(key)) continue
      confirmed.add(key)
      result.unverified.push({ checkId: check.id, need: check.need, phrase: h.phrase })
    }
  }
  return result
}

function bundledAudit(): NumericAudit {
  const catalog = loadCatalog()
  return auditNumericChecks(catalog, loadLaw(catalog))
}

export function renderNumericAudit(audit: NumericAudit = bundledAudit()): string {
  const cell = (value: string) => value.replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')
  const lines = ['# 수치형 전환 검토', '', '기존 점검에서 따로 측정할 수 있는 수치입니다. 적용 조건과 예외는 인용문을 함께 확인하세요.', '',
    '| 점검 | 단위 | 제안 기준 | 법적 근거와 원문 |', '| --- | --- | --- | --- |']
  for (const row of audit.proposals) {
    lines.push(`| ${cell(row.need)} (${row.checkId}) | ${row.unit} | ${row.value} ${row.rule === 'gte' ? '이상' : '이하'} | ${row.article}${row.clause} · ${cell(row.quote)} |`)
  }
  if (!audit.proposals.length) lines.push('| 전환 후보 없음 | | | |')
  if (audit.unverified.length) {
    lines.push('', '## 법정 수치 근거 미확인', '', '다음 값은 점검 문구나 연결 요건에 있으나 해당 의무의 법령 원문에서 확인되지 않았습니다.', '',
      '| 점검 | 확인할 문구 |', '| --- | --- |')
    for (const row of audit.unverified) lines.push(`| ${cell(row.need)} (${row.checkId}) | ${cell(row.phrase)} |`)
  }
  return lines.join('\n')
}
