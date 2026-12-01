import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assess } from '../src/assess.ts'
import { renderRiskSuggestions, suggestRisks } from '../src/calc/risk.ts'
import { root } from '../src/catalog.ts'
import { Workspace } from '../src/workspace.ts'
import { join } from 'node:path'
import { catalog, day, setup } from './helpers.ts'

test('실제 평가에서 미흡·부분·증적 부족만 제안하고 미확인 점검은 보류한다', () => {
  const { ws, data } = setup({ remoteAccess: false }, {
    'acc-privileged': { value: 'no' }, 'log-time': { value: 'partial' },
    'gov-risk-method': { value: 'yes' }, 'acc-remote-mfa': { value: 'no' },
    'prv-cctv': { value: 'no' }, 'acc-unique': { value: 'yes' },
  })
  ws.save('evidence', [{ id: 'sample', title: '점검 증적 예시', checks: ['acc-unique'], collectedOn: day }])
  const assessment = assess(catalog, ws.load(), ws, day)
  const risks = suggestRisks(assessment, data)
  // 심각도 높음 점검(acc-privileged, gov-risk-method)은 영향에 1점을 더하고, 같은 점수면 영향이 큰 쪽이 앞섭니다.
  assert.deepEqual(risks.map(r => [r.check, r.likelihood, r.impact]), [
    ['acc-privileged', 3, 2], ['gov-risk-method', 1, 2], ['log-time', 2, 1],
  ])
  assert.match(risks[1]!.threat, /증적 부족/)
  assert.match(risks[1]!.plan, /위험관리 지침/)
  // 흐름의 시스템이나 기술 점검 대상이 없으면 점검 영역을 자산처럼 쓰지 않고 확인이 필요하다고 표시합니다.
  assert.equal(risks[0]!.asset, '자산 확인 필요(영역: 인증·권한·접근통제)')
  assert.match(renderRiskSuggestions(risks), /## 자산 확인 필요\(영역: 인증·권한·접근통제\) · acc-privileged/)
  assert.match(renderRiskSuggestions(risks), /심각도가 높음인 점검/)
})

test('예시 쇼핑몰에서 점검 영역을 자산으로 쓰지 않고 민감정보 없는 조직의 영향을 부풀리지 않는다', () => {
  const ws = new Workspace(join(root, 'examples/sample-shop'), catalog)
  const data = ws.load()
  const assessment = assess(catalog, data, ws, '2026-12-01')
  const risks = suggestRisks(assessment, data)
  assert.equal(risks.length, 17)
  assert.ok(risks.every(r => r.asset.startsWith('자산 확인 필요(영역: ')), risks.map(r => r.asset).join(' / '))
  const result = (id: string) => assessment.checks.find(c => c.check.id === id)!
  // 민감정보·고유식별정보·주민등록번호·생체인식정보가 모두 아니오이면 민감정보 정보주체 수(1,200명)로 가산하지 않습니다.
  // 규모 2 + 기본 1 = 3에 제재 조문과 심각도 높음이 각각 1점씩 더해집니다.
  const impactOf = (id: string) => risks.find(r => r.check === id)!.impact
  assert.equal(result('dev-source').check.severity, 'med')
  assert.equal(impactOf('dev-source'), 3)
  assert.equal(result('gov-ceo').sanctions.length, 0)
  assert.equal(impactOf('gov-ceo'), 4)
  assert.equal(impactOf('log-retention'), 5)
  // 같은 위험도에서는 영향, 다음으로 평가의 조치 우선순위 순서로 정렬합니다.
  const key = (r: typeof risks[number]) => [r.likelihood * r.impact, r.impact, result(r.check).priority]
  for (const [i, r] of risks.slice(1).entries()) {
    const [a, b] = [key(risks[i]!), key(r)]
    assert.ok(a[0]! > b[0]! || (a[0] === b[0] && (a[1]! > b[1]! || (a[1] === b[1] && a[2]! >= b[2]!))), `${risks[i]!.check} → ${r.check}`)
  }
})

test('영향은 규모 경계와 민감정보·고유식별정보 처리 여부를 반영한다', () => {
  const { ws, data } = setup({}, { 'log-time': { value: 'partial' } })
  const assessment = assess(catalog, data, ws, day)
  const impact = (facts: typeof data.profile.facts) =>
    suggestRisks(assessment, { ...data, profile: { ...data.profile, facts } })[0]!.impact
  assert.equal(impact({ subjects: 9_999 }), 1)
  assert.equal(impact({ subjects: 10_000 }), 2)
  assert.equal(impact({ subjects: 99_999 }), 2)
  assert.equal(impact({ subjects: 100_000 }), 3)
  for (const key of ['sensitive', 'uniqueId', 'rrn', 'biometric']) assert.equal(impact({ [key]: true }), 2)
  assert.equal(impact({ sensitiveSubjects: 1 }), 2)
  assert.equal(impact({ sensitiveSubjects: 0 }), 1)
  assert.equal(impact({ sensitive: true, uniqueId: true, sensitiveSubjects: 10 }), 2)
  assert.equal(impact({ sensitiveSubjects: 1200, sensitive: false, uniqueId: false, rrn: false, biometric: false }), 1)
  assert.equal(impact({ sensitiveSubjects: 1200, sensitive: false, uniqueId: false, rrn: false }), 2)
})

test('점검 심각도가 높으면 영향에 1점을 더하고 영향은 5점을 넘지 않는다', () => {
  const { ws, data } = setup({}, { 'log-time': { value: 'no' }, 'acc-privileged': { value: 'no' } })
  const assessment = assess(catalog, data, ws, day)
  const impacts = (facts: typeof data.profile.facts) => Object.fromEntries(
    suggestRisks(assessment, { ...data, profile: { ...data.profile, facts } }).map(r => [r.check, r.impact]))
  assert.deepEqual(impacts({}), { 'acc-privileged': 2, 'log-time': 1 })
  assert.deepEqual(impacts({ subjects: 100_000, rrn: true }), { 'acc-privileged': 5, 'log-time': 4 })
})

test('실패한 기술 점검 대상이 흐름의 시스템과 다르면 점검 대상을 자산으로 제안한다', () => {
  const { ws } = setup({}, { 'acc-auth': { value: 'yes' } })
  ws.save('findings', [{ scanner: 'sample', rule: 'sample-1', target: '관리자 페이지', title: '인증 설정 미흡', checks: ['acc-auth'], at: day, status: 'fail' }])
  const data = ws.load()
  const [risk] = suggestRisks(assess(catalog, data, ws, day), data)
  assert.equal(risk?.asset, '관리자 페이지')
})

test('답변과 기술 점검이 충돌하면 해당 시스템을 제안하고 실패·노출·제재를 각 한 번 가산한다', () => {
  const { ws } = setup({ subjects: 100_000, rrn: true, publicServer: true }, { 'acc-auth': { value: 'yes' } })
  ws.save('flows', [{ id: 'F-1', name: '시험 업무', systems: '예시 시스템, 다른 시스템' }])
  const finding = { scanner: 'sample', rule: 'sample-1', target: '예시 시스템', title: '인증 설정 미흡', checks: ['acc-auth'], at: day }
  ws.save('findings', [
    { ...finding, status: 'fail' }, { ...finding, rule: 'sample-2', status: 'fail' },
    { ...finding, target: '다른 시스템', status: 'pass' },
  ])
  const data = ws.load()
  const assessment = assess(catalog, data, ws, day)
  const [risk] = suggestRisks(assessment, data)
  assert.ok(risk)
  assert.equal(risk.asset, '예시 시스템')
  assert.match(risk.threat, /인증 설정 미흡/)
  assert.equal(risk.likelihood, 5)
  assert.equal(risk.impact, 5)
  assert.equal(suggestRisks(assessment, { ...data, profile: { ...data.profile, facts: {} } })[0]!.likelihood, 4)
  assert.match(renderRiskSuggestions([risk]), /위험도 25점 \(가능성 5 × 영향 5\)/)
  assert.match(renderRiskSuggestions([risk]), /acc-auth/)
})

test('기존 연결과 ID 충돌을 처리하고 제안을 저장한 뒤 재실행해도 중복되지 않는다', () => {
  const { ws, data } = setup({}, { 'log-time': { value: 'no' }, 'acc-privileged': { value: 'no' } })
  const assessment = assess(catalog, data, ws, day)
  const existing = { id: 'R-log-time', check: 'acc-privileged', asset: '예시 자산', threat: '예시 위험', likelihood: 1, impact: 1 }
  ws.save('risks', [existing, { ...existing, id: 'R-log-time-2', check: undefined }])
  const before = ws.load()
  const risks = suggestRisks(assessment, before)
  assert.deepEqual(risks.map(r => [r.id, r.check]), [['R-log-time-3', 'log-time']])
  assert.deepEqual(suggestRisks(assessment, before), risks)
  ws.save('risks', [...before.risks, ...risks])
  const after = ws.load()
  assert.deepEqual(after.risks.at(-1), risks[0])
  assert.deepEqual(suggestRisks(assessment, after), [])
  assert.match(renderRiskSuggestions([]), /새로 등록할 위험 제안이 없습니다/)
})
