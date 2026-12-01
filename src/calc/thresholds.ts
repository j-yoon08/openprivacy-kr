import { inScope } from '../assess.ts'
import type { Catalog, Fact, Obligation } from '../catalog.ts'
import { evaluate, type Condition, type Conditions, type Facts, type Tri } from '../condition.ts'
import type { Profile } from '../workspace.ts'

type Item = Pick<Obligation, 'id' | 'title' | 'basis' | 'when' | 'verifyWhen' | 'draft'> & { kind: 'obligation' | 'check' }
export type ThresholdChange = Pick<Item, 'kind' | 'id' | 'title' | 'basis'> & { from: Tri; to: Tri }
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
  const result = evaluate(item.when, facts, named)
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

/** 다른 상황 값은 고정하고 의무 판정과 선택한 기준의 점검 적용 여부가 처음 바뀌는 경계를 찾습니다. */
export function thresholds(catalog: Catalog, profile: Profile): FactThresholds[] {
  const items: Item[] = catalog.obligations.map(o => ({ ...o, kind: 'obligation' }))
  for (const check of catalog.checks) {
    if (check.when && inScope(check, profile.targets).length) {
      items.push({ kind: 'check', id: check.id, title: check.need, basis: check.map.pipa.join(', '), when: check.when })
    }
  }
  const numeric = [...catalog.facts.values()].filter(f => f.type === 'number')
  const points = new Map(numeric.map(f => [f.id, new Set<number>()]))
  for (const condition of Object.values(catalog.conditions)) collect(condition, points)
  for (const item of items) {
    collect(item.when, points)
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
        if (from !== to) changes.push({ kind: item.kind, id: item.id, title: item.title, basis: item.basis, from, to })
      }
      return changes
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
