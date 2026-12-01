import { inScope } from '../assess.ts'
import type { Catalog, Check, Fact, Obligation } from '../catalog.ts'
import { evaluate, type Condition, type Conditions, type Facts, type Tri } from '../condition.ts'
import type { Profile } from '../workspace.ts'

/**
 * applies: 의무 또는 점검의 적용 여부
 * legal: 점검이 법정 의무(check.legal)인지 여부
 * rule: 숫자형 점검에서 해당 기준(check.rules[])이 판정 기준이 되는지 여부
 */
export type ThresholdAspect = 'applies' | 'legal' | 'rule'
type Item = Pick<Obligation, 'id' | 'title' | 'basis' | 'verifyWhen' | 'draft'> & {
  kind: 'obligation' | 'check'
  aspect: ThresholdAspect
  conditions: Condition[]
  /** 판정 기준 규칙의 순서를 따지는 데 쓰는 앞선 규칙의 조건 */
  before?: Condition[]
}
export type ThresholdChange = Pick<Item, 'kind' | 'aspect' | 'id' | 'title' | 'basis'> & { from: Tri; to: Tri }
export interface Threshold {
  value: number
  operator: 'gte' | 'gt' | 'lte' | 'lt'
  changes: ThresholdChange[]
}
export type FactThresholds = Pick<Fact, 'id' | 'label' | 'unit'> & (
  | { state: 'noRule' | 'missing' }
  | { state: 'known'; current: number; above: Threshold | null; below: Threshold | null }
)

function collect(condition: Condition, points: Map<string, Set<number>>): void {
  if ('all' in condition) return condition.all.forEach(c => collect(c, points))
  if ('any' in condition) return condition.any.forEach(c => collect(c, points))
  if ('not' in condition) return collect(condition.not, points)
  // 이름 붙은 조건은 각각 한 번씩 따로 순회합니다.
  if (!('fact' in condition)) return
  const values = points.get(condition.fact)
  if (!values) return
  if ('gte' in condition) values.add(condition.gte)
  else if ('gt' in condition) values.add(condition.gt)
  else if ('lt' in condition) values.add(condition.lt)
  else if ('is' in condition && typeof condition.is === 'number') values.add(condition.is)
  else if ('in' in condition) {
    for (const option of condition.in) {
      const n = Number(option)
      if (Number.isFinite(n) && String(n) === option) values.add(n)
    }
  }
}

function applicability(item: Item, facts: Facts, named: Conditions): Tri {
  if (item.verifyWhen && evaluate(item.verifyWhen, facts, named) === true) return 'unknown'
  // assess.ts의 숫자형 판정과 같이 앞선 규칙이 확실히 적용되면 뒤 규칙은 판정 기준이 아닙니다.
  let earlier: Tri = false
  for (const condition of item.before ?? []) {
    const v = evaluate(condition, facts, named)
    if (v === true) return false
    if (v === 'unknown') earlier = 'unknown'
  }
  let result: Tri = true
  for (const condition of item.conditions) {
    const v = evaluate(condition, facts, named)
    if (v === false) return false
    if (v === 'unknown') result = 'unknown'
  }
  if (earlier === 'unknown') result = 'unknown'
  return result === true && item.draft ? 'unknown' : result
}

function nearest(
  current: number, values: number[], direction: 'up' | 'down',
  changesAt: (value: number) => ThresholdChange[],
): Threshold | null {
  const up = direction === 'up'
  const ordered = up ? values.filter(v => v >= current) : values.filter(v => v <= current).reverse()
  for (const [index, value] of ordered.entries()) {
    if (value !== current) {
      const changes = changesAt(value)
      if (changes.length) return { value, operator: up ? 'gte' : 'lte', changes }
    }
    // 이웃 경계 사이에서 모든 비교의 진릿값은 같습니다. 매출·일평균 값도 소수를 허용합니다.
    const next = ordered[index + 1]
    const probe = next === undefined ? (up ? Number.MAX_VALUE : 0) : value + (next - value) / 2
    if (probe === next || probe === value) continue
    const changes = changesAt(probe)
    if (changes.length) return { value, operator: up ? 'gt' : 'lt', changes }
  }
  return null
}

function ruleLimit(rule: NonNullable<Check['rules']>[number], unit: string): string {
  return rule.gte !== undefined ? `${rule.gte}${unit} 이상` : `${rule.lte}${unit} 이하`
}

/**
 * 다른 상황 값은 고정하고 의무 판정과, 선택한 기준의 점검 적용 여부·법정 의무 여부·숫자 판정 기준이
 * 처음 바뀌는 경계를 찾습니다.
 */
export function thresholds(catalog: Catalog, profile: Profile): FactThresholds[] {
  const items: Item[] = catalog.obligations.map(({ id, title, basis, when, verifyWhen, draft }) =>
    ({ kind: 'obligation', aspect: 'applies', id, title, basis, verifyWhen, draft, conditions: [when] }))
  for (const check of catalog.checks) {
    if (!inScope(check, profile.targets).length) continue
    const base = { kind: 'check', id: check.id } as const
    const applies = check.when ? [check.when] : []
    if (check.when) items.push({ ...base, aspect: 'applies', title: check.need, basis: check.map.pipa.join(', '), conditions: applies })
    // 법정 의무 여부는 점검이 적용될 때만 의미가 있고, assess.ts처럼 법령 연결이 있는 점검만 법정으로 봅니다.
    if (check.legal && check.legal !== true && check.map.pipa.length) {
      items.push({ ...base, aspect: 'legal', title: `${check.need} · 법정 의무`, basis: check.map.pipa.join(', '), conditions: [...applies, check.legal] })
    }
    const rules = check.rules ?? []
    if (rules.some(rule => rule.when)) {
      for (const [index, rule] of rules.entries()) {
        items.push({
          ...base, aspect: 'rule', title: `${check.need} · ${ruleLimit(rule, check.unit ?? '')} 기준`, basis: rule.basis,
          conditions: rule.when ? [...applies, rule.when] : applies,
          before: rules.slice(0, index).flatMap(r => r.when ? [r.when] : [{ always: true }]),
        })
      }
    }
  }
  const numeric = [...catalog.facts.values()].filter(f => f.type === 'number')
  const points = new Map(numeric.map(f => [f.id, new Set<number>()]))
  for (const condition of Object.values(catalog.conditions)) collect(condition, points)
  for (const item of items) {
    for (const condition of [...item.conditions, ...item.before ?? []]) collect(condition, points)
    if (item.verifyWhen) collect(item.verifyWhen, points)
  }
  const baseline = items.map(item => ({ item, from: applicability(item, profile.facts, catalog.conditions) }))
  return numeric.map(({ id, label, unit }) => {
    const fact = { id, label, unit }
    const values = [...points.get(id)!].filter(v => v >= 0).sort((a, b) => a - b)
    if (!values.length) return { ...fact, state: 'noRule' }
    const current = profile.facts[id]
    if (typeof current !== 'number' || !Number.isFinite(current) || current < 0) return { ...fact, state: 'missing' }
    const changesAt = (value: number): ThresholdChange[] => {
      const facts = { ...profile.facts, [id]: value }
      const changes: ThresholdChange[] = []
      for (const { item, from } of baseline) {
        const to = applicability(item, facts, catalog.conditions)
        if (from !== to) changes.push({ kind: item.kind, aspect: item.aspect, id: item.id, title: item.title, basis: item.basis, from, to })
      }
      // 점검 적용 여부 자체가 바뀌면 같은 점검의 법정 의무·기준 변화는 그 결과이므로 따로 적지 않습니다.
      const applied = new Set(changes.filter(c => c.kind === 'check' && c.aspect === 'applies').map(c => c.id))
      return changes.filter(c => c.kind !== 'check' || c.aspect === 'applies' || !applied.has(c.id))
    }
    return { ...fact, state: 'known', current, above: nearest(current, values, 'up', changesAt), below: nearest(current, values, 'down', changesAt) }
  })
}

export function renderThresholds(rows: readonly FactThresholds[]): string {
  const number = new Intl.NumberFormat('ko-KR', { maximumSignificantDigits: 21 })
  const operators = { gte: '이상', gt: '초과', lte: '이하', lt: '미만' }
  const status = (v: Tri) => v === 'unknown' ? '확인 필요' : v ? '해당' : '해당 없음'
  const lines = ['# 수치 변화에 따른 의무와 점검', '', '다른 입력값을 유지했을 때 판정이 처음 바뀌는 기준입니다.']
  for (const row of rows) {
    lines.push('', `## ${row.label}`, '')
    if (row.state === 'noRule') lines.push('적용 조건에 수치 기준이 없습니다.')
    else if (row.state === 'missing') lines.push('가까운 기준을 찾으려면 현재 값을 입력하세요.')
    else if (row.state === 'known') {
      const format = (v: number) => number.format(v) + (row.unit ?? '')
      lines.push(`현재 ${format(row.current)}`)
      if (!row.above && !row.below) lines.push('', '이 값만 바꿔서는 판정이 달라지지 않습니다.')
      for (const point of [row.above, row.below]) {
        if (!point) continue
        lines.push('', `**${format(point.value)} ${operators[point.operator]}**`, '')
        for (const change of point.changes) {
          const basis = change.basis ? ` (${change.basis})` : ''
          lines.push(`- [${change.kind === 'obligation' ? '의무' : '점검'}] ${change.title} · ${status(change.from)} → ${status(change.to)}${basis}`)
        }
      }
    }
  }
  return lines.join('\n')
}
