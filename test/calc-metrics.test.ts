import assert from 'node:assert/strict'
import test from 'node:test'
import { assess, type CheckResult } from '../src/assess.ts'
import { computeMetrics, renderMetrics } from '../src/calc/metrics.ts'
import type { Check } from '../src/catalog.ts'
import { catalog, day, setup } from './helpers.ts'

const { ws, data } = setup()
const empty = assess(catalog, data, ws, day)

test('빈 작업공간은 답변·충족이 없고 상황 미확인 점검도 분모에 남는다', () => {
  const m = computeMetrics(empty, catalog)
  assert.ok(empty.counts.needsFact > 0)
  assert.deepEqual(m.answerCoverage, { completed: 0, applicable: empty.checks.length - empty.counts.na, percent: 0 })
  assert.equal(m.weightedReadiness.percent, 0)
  assert.ok(m.remainingEffort.personDays > 0)
  assert.equal(m.ismsp?.readiness.percent, 0)
  assert.equal(m.pipa?.readiness.percent, 0)
  assert.deepEqual(m.ismsp?.areas.map((a) => a.id), ['1', '2', '3'])
})

test('모두 충족하면 점수·답변·요건은 100%이고 잔여 공수는 없다', () => {
  const checks = empty.checks.map((r): CheckResult => ({ ...r, status: 'met' }))
  const m = computeMetrics({ ...empty, checks }, catalog)
  assert.equal(m.weightedReadiness.percent, 100)
  assert.equal(m.answerCoverage.percent, 100)
  assert.deepEqual(m.remainingEffort, { bySize: { S: 0, M: 0, L: 0 }, personDays: 0 })
  for (const fw of [m.ismsp, m.pipa]) {
    assert.ok(fw)
    assert.equal(fw.readiness.percent, 100)
    assert.ok(fw.groups.every((g) => g.readiness.percent === 100))
  }
  assert.match(renderMetrics(m), /예상 잔여 공수 \*\*0인일\*\*/)
})

test('상태별 가중치와 공수는 점검당 한 번, 요건은 각각 집계한다', () => {
  function check(id: string, status: CheckResult['status'], severity: Check['severity'], effort: Check['effort'], legal = false): CheckResult {
    const r = empty.checks.find((r) => r.check.id === id)
    assert.ok(r)
    return { ...r, status, legal, check: { ...r.check, severity, effort } }
  }
  const checks = [
    check('prv-basis', 'met', 'high', 'L', true),
    check('prv-consent-notice', 'noEvidence', 'med', 'S', true),
    check('prv-additional-use', 'na', 'high', 'L', true),
    check('gov-org', 'met', 'low', 'S'),
    check('gov-team', 'partial', 'med', 'M'),
    check('gov-committee', 'na', 'high', 'M'),
    check('gov-council', 'conflict', 'low', 'S'),
    check('gov-ceo', 'unanswered', 'high', 'L'),
    check('gov-risk-method', 'needsFact', 'low', 'M'),
    check('prv-purpose', 'gap', 'med', 'M'),
  ]
  const m = computeMetrics({ ...empty, checks }, catalog)
  assert.deepEqual(m.weightedReadiness, { completed: 7, applicable: 20, percent: 35 })
  assert.deepEqual(m.answerCoverage, { completed: 6, applicable: 8, percent: 75 })
  assert.deepEqual(m.remainingEffort, { bySize: { S: 2, M: 3, L: 1 }, personDays: 12 })
  const article = m.pipa?.requirements.find((r) => r.id === '제15조')
  assert.deepEqual(article?.points.map((p) => p.state), ['met', 'unmet', 'na'])
  assert.deepEqual(article?.readiness, { completed: 1, applicable: 2, percent: 50 })
  const org = m.ismsp?.requirements.find((r) => r.id === '1.1.3')
  assert.deepEqual(org?.points.map((p) => p.state), ['unmet', 'met', 'unmet'])
  // 관리체계 요건 중 경영진 참여와 자원 할당에도 gov-ceo가 연결됩니다.
  const area = m.ismsp?.areas.find((a) => a.id === '1')
  assert.ok(area)
  assert.deepEqual(area.readiness, m.ismsp?.groups.find((g) => g.id === '관리체계 수립 및 운영')?.readiness)
  const section = m.ismsp?.sections.find((s) => s.id === '1.1')
  assert.ok(section)
  assert.ok(section.readiness.applicable > section.readiness.completed)
})

test('해당 없는 점검만 있는 요건은 분모에서 제외하고 적용 건수가 0이면 비율을 비운다', () => {
  const checks = empty.checks.map((r): CheckResult => ({ ...r, status: 'na' }))
  const m = computeMetrics({ ...empty, checks }, catalog)
  for (const s of [m.weightedReadiness, m.answerCoverage, m.ismsp?.readiness, m.pipa?.readiness]) {
    assert.deepEqual(s, { completed: 0, applicable: 0, percent: null })
  }
  assert.equal(m.remainingEffort.personDays, 0)
  assert.match(renderMetrics(m), /0 \/ 0 \| 해당 없음/)
})

test('ISMS 진단은 1·2영역만 집계하고 선택하지 않은 법 기준은 표시하지 않는다', () => {
  const { ws, data } = setup({}, {}, ['isms'])
  const m = computeMetrics(assess(catalog, data, ws, day), catalog)
  assert.deepEqual(m.ismsp?.areas.map((r) => r.id), ['1', '2'])
  assert.equal(m.pipa, null)
  const md = renderMetrics(m)
  assert.match(md, /ISMS 인증기준/)
  assert.doesNotMatch(md, /3영역|개인정보 보호법/)
})
