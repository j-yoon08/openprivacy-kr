import assert from 'node:assert/strict'
import { test } from 'node:test'
import { auditNumericChecks, renderNumericAudit } from '../src/calc/numeric-audit.ts'
import { loadLaw } from '../src/law.ts'
import { catalog } from './helpers.ts'

const law = loadLaw(catalog)
// 이 감사가 찾아낸 후보는 숫자 점검으로 이미 반영했으므로, 반영 전 카탈로그로 감지 능력을 시험합니다
const converted = new Set(['inc-possible-hours', 'pub-pentest-cycle', 'ops-malware-update-days'])
const before = { ...catalog, checks: catalog.checks.filter(c => !converted.has(c.id)) }
const audit = auditNumericChecks(before, law)

test('반영한 숫자 점검은 더 이상 후보로 나오지 않는다', () => {
  const now = auditNumericChecks(catalog, law).proposals.map(p => p.checkId)
  for (const id of ['ops-malware', 'inc-possible', 'inc-public-pentest']) assert.ok(!now.includes(id), id)
})

test('수치 후보는 항·호의 원문과 적용 조건을 보존한다', () => {
  const updates = audit.proposals.find(p => p.checkId === 'ops-malware')
  assert.ok(updates)
  assert.deepEqual([updates.article, updates.clause, updates.unit, updates.rule, updates.value],
    ['기준 제9조', '①1', '회/일', 'gte', 1])
  assert.match(updates.quote, /자동 업데이트 기능을 사용하거나, 정당한 사유가 없는 한/)
  const notice = audit.proposals.find(p => p.checkId === 'inc-possible')
  assert.ok(notice)
  assert.deepEqual([notice.article, notice.clause, notice.unit, notice.rule, notice.value],
    ['영 제39조의3', '①', '시간', 'lte', 72])
  const pentest = audit.proposals.find(p => p.checkId === 'inc-public-pentest')
  assert.ok(pentest)
  assert.equal(pentest.clause, '②')
  assert.match(pentest.need, /2027-01-01 시행/)
  for (const p of audit.proposals) assert.ok(law.byId.get(p.article)?.text.includes(p.quote), p.checkId)
})

test('기존 숫자 점검과 같은 기한·주기는 제외하고 같은 조문의 다른 의무는 유지한다', () => {
  const reported = [...audit.proposals, ...audit.unverified].map(p => p.checkId)
  for (const id of ['pub-access', 'log-fields', 'log-retention', 'inc-notify', 'pub-vuln',
    'gov-cpo-report', 'gov-domestic-agent', 'prv-indirect', 'prv-rights-refuse']) {
    assert.ok(!reported.includes(id), id)
  }
  assert.ok(reported.includes('inc-public-pentest'))
  assert.ok(reported.includes('inc-possible'))

  const checks = before.checks.filter(c => c.id !== 'acc-review' && c.id !== 'log-retention')
  const uncovered = auditNumericChecks({ ...catalog, checks }, law).proposals
  assert.deepEqual(uncovered.filter(p => p.checkId === 'pub-access').map(p => [p.article, p.clause, p.unit, p.rule, p.value]),
    [['기준 제16조', '④', '회/반기', 'gte', 1]])
  assert.deepEqual(uncovered.filter(p => p.checkId === 'log-fields').map(p => [p.unit, p.rule, p.value]),
    [['년', 'gte', 1], ['년', 'gte', 2]])
})

test('같은 조문의 다른 호, 규모 조건, 법정 수치로 확인되지 않은 연간 주기를 구별한다', () => {
  const reported = [...audit.proposals, ...audit.unverified].map(p => p.checkId)
  for (const id of ['ops-malware-response', 'pub-account-edu', 'log-protect', 'net-separation', 'cry-key']) {
    assert.ok(!reported.includes(id), id)
  }
  assert.ok(audit.unverified.some(p => p.checkId === 'gov-policy-review'))
  assert.ok(!audit.proposals.some(p => p.checkId === 'gov-policy-review'))
})

test('인용 조문이 없는 입력은 카탈로그 문구만 보고 법정 기한을 만들지 않는다', () => {
  const byId = new Map(law.byId)
  byId.delete('영 제39조의3')
  const missing = auditNumericChecks(before, { ...law, byId })
  assert.ok(!missing.proposals.some(p => p.checkId === 'inc-possible'))
  assert.ok(missing.unverified.some(p => p.checkId === 'inc-possible'))
  assert.match(renderNumericAudit(missing), /법정 수치 근거 미확인/)
  assert.match(renderNumericAudit({ proposals: [], unverified: [] }), /전환 후보 없음/)
  assert.match(renderNumericAudit(), /^# 수치형 전환 검토/)
  assert.match(renderNumericAudit(audit), /기준 제9조①1/)
})
