import assert from 'node:assert/strict'
import test from 'node:test'
import { renderThresholds, thresholds, type FactThresholds } from '../src/calc/thresholds.ts'
import type { Catalog, Obligation } from '../src/catalog.ts'
import type { Condition } from '../src/condition.ts'
import type { Profile } from '../src/workspace.ts'
import { join } from 'node:path'
import { root } from '../src/catalog.ts'
import { Workspace } from '../src/workspace.ts'
import { catalog } from './helpers.ts'

function obligation(id: string, when: Condition, extras: Partial<Obligation> = {}): Obligation {
  return { id, title: id, when, basis: '', required: '', otherwise: '', ...extras }
}

function known(rows: FactThresholds[], id: string) {
  const row = rows.find(r => r.id === id)
  assert.ok(row?.state === 'known', id)
  return row
}

test('경계에 도달할 때와 넘어갈 때를 구별하고 같은 위치의 변화를 함께 반환한다', () => {
  const rules = {
    ...catalog, conditions: {}, checks: [], obligations: [
      obligation('이상', { fact: 'revenue', gte: 10 }),
      obligation('초과', { fact: 'revenue', gt: 10 }),
      obligation('미만', { fact: 'revenue', lt: 10 }),
    ],
  }
  const at = (revenue: number) => known(thresholds(rules, { targets: [], facts: { revenue } }), 'revenue')
  const below = at(9.99)
  assert.equal(below.above?.value, 10)
  assert.equal(below.above.operator, 'gte')
  assert.deepEqual(below.above.changes.map(x => [x.id, x.from, x.to]), [['이상', false, true], ['미만', true, false]])
  assert.equal(below.below, null)
  const exact = at(10)
  assert.equal(exact.above?.operator, 'gt')
  assert.equal(exact.above.value, 10)
  assert.deepEqual(exact.above.changes.map(x => x.id), ['초과'])
  assert.equal(exact.below?.operator, 'lt')
  assert.equal(exact.below.value, 10)
  assert.deepEqual(exact.below.changes.map(x => [x.id, x.to]), [['이상', false], ['미만', true]])
  const above = at(10.01)
  assert.equal(above.below?.operator, 'lte')
  assert.deepEqual(above.below.changes.map(x => [x.id, x.to]), [['초과', false]])
  assert.equal(above.above, null)
})

test('겹친 조건이 가리는 경계를 지나 가장 가까운 실제 변화만 찾는다', () => {
  const rules: Catalog = {
    ...catalog, checks: [], conditions: {
      window: { all: [{ fact: 'subjects', gte: 20 }, { not: { fact: 'subjects', gte: 30 } }] },
      gated: { any: [{ ref: 'window' }, { fact: 'sensitive', is: true }] },
    },
    obligations: [
      obligation('가려진 조건', { all: [{ fact: 'subjects', gte: 10 }, { always: false }] }),
      obligation('구간 적용', { ref: 'gated' }),
      obligation('예고안', { ref: 'window' }, { draft: true }),
      obligation('예외 확인', { always: true }, { verifyWhen: { ref: 'window' } }),
    ],
  }
  const profile: Profile = { targets: [], facts: { subjects: 0 } }
  const before = structuredClone(profile)
  const row = known(thresholds(rules, profile), 'subjects')
  assert.deepEqual(profile, before)
  assert.equal(row.below, null)
  assert.equal(row.above?.value, 20)
  assert.deepEqual(row.above.changes.map(x => [x.id, x.from, x.to]), [
    ['구간 적용', 'unknown', true], ['예고안', false, 'unknown'], ['예외 확인', true, 'unknown'],
  ])
  const inside = known(thresholds(rules, { targets: [], facts: { subjects: 25 } }), 'subjects')
  assert.equal(inside.above?.value, 30)
  assert.equal(inside.below?.value, 20)
  assert.equal(inside.below.operator, 'lt')
})

test('실제 카탈로그에서 의무와 선택 범위의 점검을 함께 표시하고 빈 값과 기준 미지정을 구별한다', () => {
  const profile: Profile = { targets: ['pipa'], facts: { storedUsers: 999999 } }
  const rows = thresholds(catalog, profile)
  const point = known(rows, 'storedUsers').above
  assert.equal(point?.value, 1000000)
  assert.equal(point.operator, 'gte')
  assert.deepEqual(point.changes.filter(c => c.id === 'net-separation').map(c => c.kind), ['obligation', 'check'])
  assert.equal(rows.find(r => r.id === 'subjects')?.state, 'missing')
  assert.equal(rows.find(r => r.id === 'employees')?.state, 'noRule')
  const md = renderThresholds(rows)
  assert.match(md, /1,000,000명 이상/)
  assert.match(md, /해당 없음 → 해당/)
  assert.match(md, /기준 제6조의2/)
  assert.match(md, /현재 값을 입력하세요/)
  const unscoped = known(thresholds(catalog, { ...profile, targets: [] }), 'storedUsers')
  assert.deepEqual(unscoped.above?.changes.map(c => c.kind), ['obligation'])
})

test('서로 가까운 소수 경계와 값이 정확히 일치할 때만 적용되는 조건을 찾는다', () => {
  const rules = { ...catalog, checks: [], conditions: {}, obligations: [
    obligation('좁은 구간', { all: [{ fact: 'revenue', gt: 1 }, { fact: 'revenue', lt: 1.00001 }] }),
    obligation('한 값', { fact: 'revenue', is: 1.1 }),
  ] }
  const at = (revenue: number) => known(thresholds(rules, { targets: [], facts: { revenue } }), 'revenue')
  assert.equal(at(0).above?.value, 1)
  assert.equal(at(0).above?.operator, 'gt')
  assert.equal(at(1.05).below?.value, 1.00001)
  assert.equal(at(1.05).below?.operator, 'lt')
  assert.equal(at(1.05).above?.value, 1.1)
  assert.equal(at(1.1).above?.operator, 'gt')
  assert.equal(at(1.1).below?.operator, 'lt')
})

test('점검의 수치 규칙과 법정 의무 조건이 바뀌는 경계도 표시한다', () => {
  const profile = new Workspace(join(root, 'examples/sample-shop'), catalog).load().profile
  const row = known(thresholds(catalog, profile), 'subjects')
  // 정보주체 5만 명 미만이면 접속기록 보관 기준이 2년(기준 제8조① 단서)에서 1년(기준 제8조①)으로 바뀝니다.
  assert.equal(row.below?.value, 50000)
  assert.equal(row.below.operator, 'lt')
  assert.deepEqual(row.below.changes.filter(c => c.id === 'log-retention').map(c => [c.kind, c.aspect, c.title, c.from, c.to]), [
    ['check', 'rule', '개인정보처리시스템 접속기록 보관 기간 · 24개월 이상 기준', true, false],
    ['check', 'rule', '개인정보처리시스템 접속기록 보관 기간 · 12개월 이상 기준', false, true],
  ])
  assert.ok(row.below.changes.some(c => c.kind === 'obligation' && c.id === 'log-2y'))
  // 100만 명 이상이면 중견·대기업이 아니어도 암호키·재해복구 점검이 법정 의무가 됩니다(기준 제7조⑥, 제11조).
  assert.equal(row.above?.value, 1000000)
  const legal = row.above.changes.filter(c => c.aspect === 'legal').map(c => [c.id, c.from, c.to])
  for (const id of ['cry-key', 'dr-plan', 'dr-test']) assert.deepEqual(legal.find(c => c[0] === id), [id, false, true])
  const md = renderThresholds(thresholds(catalog, profile))
  assert.match(md, /- \[점검\] 개인정보처리시스템 접속기록 보관 기간 · 24개월 이상 기준 · 해당 → 해당 없음 \(안전성 확보조치 기준 제8조① 단서\(2년 이상\)\)/)
  assert.match(md, /- \[점검\] 암호키의 생성[^\n]* · 법정 의무 · 해당 없음 → 해당/)
})
