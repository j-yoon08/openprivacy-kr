import assert from 'node:assert/strict'
import { test } from 'node:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assess } from '../src/assess.ts'
import { renderSuggestions, suggestAnswers } from '../src/calc/suggest.ts'
import { collections, type Finding, Workspace, type WorkspaceData } from '../src/workspace.ts'
import { catalog, day, setup } from './helpers.ts'
import { root } from '../src/catalog.ts'

function suggestions(ws: Workspace, data = ws.load(), asOf = day) {
  return suggestAnswers(catalog, data, assess(catalog, data, ws, asOf))
}

const flow = { id: 'F1', name: '가상 업무', items: '항목 가', purpose: '업무 가', legalBasis: '계약', retention: '계약 종료까지', destruction: '파일 영구 삭제' }
const transfer = {
  basis: 'contract', items: '항목 가', country: '가상 국가', timing: '접수 시', method: '암호화 전송', recipient: '가상 수탁자',
  contact: 'sample@example.invalid', purpose: '가상 업무', retention: '계약 종료까지', refusal: '접수 취소',
}
const provision = { basis: 'consent', recipient: '가상 기관', purpose: '가상 업무', items: '항목 가', retention: '제공 목적 달성 시까지' }

test('처리 근거·항목·목적·보유기간·파기 방법을 업무마다 대조하고 실제 이행은 확인 대상으로 남긴다', () => {
  const { ws, data } = setup()
  data.flows = collections.flows.parse([flow, { ...flow, id: 'F2', legalBasis: ' ', destruction: '【작성 필요: 파기 방법】' }])
  const rows = suggestions(ws, data)
  for (const [id, missing] of [['prv-inventory', '처리 근거'], ['prv-basis', '처리 근거'], ['prv-retention-policy', '파기 방법']] as const) {
    const row = rows.find(s => s.checkId === id)
    assert.equal(row?.suggested, 'partial')
    assert.equal(row.action, 'apply', `${id}: 미응답 점검은 적용할 수 있다`)
    assert.match(row.reason, /2건 중 1건/)
    assert.deepEqual(row.sources, ['처리 흐름 F1', `처리 흐름 F2 (누락: ${missing})`])
  }
  data.flows = collections.flows.parse([flow])
  assert.match(suggestions(ws, data).find(s => s.checkId === 'prv-inventory')!.reason, /1건 중 1건/)
})

test('국외 이전과 제3자 제공은 받는 자별 모든 필드를 검사한다', () => {
  const { ws, data } = setup({ overseas: true, thirdParty: true })
  for (const [key, entry, id] of [
    ['transfers', transfer, 'prv-overseas-disclose'],
    ['provisions', provision, 'prv-third'],
  ] as const) {
    for (const field of Object.keys(entry)) {
      const blank = field === 'basis' ? '' : ' '
      data.flows = collections.flows.parse([{ ...flow, [key]: [entry, { ...entry, [field]: blank }] }])
      const row = suggestions(ws, data).find(s => s.checkId === id)
      assert.equal(row?.suggested, 'partial', field)
      assert.match(row.reason, /2건 중 1건/, field)
      assert.match(row.sources[1]!, /2 \(누락:/, field)
    }
    data.flows = collections.flows.parse([{ ...flow, [key]: [entry] }])
    const row = suggestions(ws, data).find(s => s.checkId === id)
    assert.equal(row?.suggested, 'partial')
    assert.match(row.reason, /1건 중 1건/)
  }
})

test('구형 자유 서술은 별도 상세 기록으로 세지 않고 구조화한 건을 우선한다', () => {
  const { ws, data } = setup({ overseas: true, thirdParty: true })
  data.flows = collections.flows.parse([
    { ...flow, overseas: '가상 기관', thirdParties: '가상 기관', transfers: [transfer], provisions: [provision] },
    { ...flow, id: 'F2', overseas: '가상 기관', thirdParties: '가상 기관' },
    { ...flow, id: 'F3', overseas: '없음', thirdParties: '' },
  ])
  for (const id of ['prv-overseas-disclose', 'prv-third']) {
    const row = suggestions(ws, data).find(s => s.checkId === id)!
    assert.match(row.reason, /2건 중 1건/)
    assert.match(row.sources[1]!, /F2 자유 서술.*받는 자별 상세 기록/)
  }
})

test('이름·범위는 해당하는 점검에만 사용하고 빈 값과 미확인 상황은 보류한다', () => {
  const { ws, data } = setup({ scopeText: '가상 업무', cpoName: '가상 책임자', cisoName: '가상 임원', sizeClass: 'small' })
  for (const [id, fact] of [['gov-cpo', 'cpoName'], ['gov-ciso', 'cisoName'], ['gov-scope', 'scopeText']] as const) {
    const row = suggestions(ws, data).find(s => s.checkId === id)
    assert.equal(row?.suggested, 'partial')
    assert.deepEqual(row.sources, [`조직 상황 ${fact}`])
  }
  data.profile.facts = { scopeText: '모름', cpoName: '가상 책임자', cisoName: '   ' }
  assert.deepEqual(suggestions(ws, data), [])
  data.profile.facts.sizeClass = 'micro'
  assert.deepEqual(suggestions(ws, data), [])
  data.profile.facts.cisoName = '미지정'
  assert.deepEqual(suggestions(ws, data), [])
  data.profile.facts.cisoName = '가상 임원'
  data.profile.targets = ['pipa']
  assert.deepEqual(suggestions(ws, data), [])
})

test('수집일에 유효하거나 만료 당일인 증적만 쓰고 만료·내용 변경·분실은 제외한다', () => {
  const { ws } = setup()
  const id = 'gov-audit'
  const meta = { title: '가상 감사 기록', checks: [id], owner: '', collectedOn: '2026-11-24', validDays: 1 }
  const e = ws.addEvidence(meta, { name: 'sample.txt', bytes: Buffer.from('sample') })
  const data = ws.load()
  const get = (date: string) => suggestions(ws, data, date).find(s => s.checkId === id)
  assert.deepEqual(get(day)?.sources, [`증적 ${e.id}`])
  assert.equal(get('2026-11-26'), undefined)
  data.evidence[0]!.validDays = 365
  assert.equal(get(day)?.suggested, 'partial')
  writeFileSync(join(ws.dir, 'evidence', e.file!), 'changed')
  assert.equal(get(day), undefined)
  data.evidence[0]!.file = 'missing.txt'
  assert.equal(get(day), undefined)
})

function finding(status: Finding['status'], rule: string, checks: string[]): Finding {
  return { scanner: '예시', target: '가상 서비스', rule, status, title: '가상 점검', detail: '', at: day, checks }
}

test('실패가 증적과 통과보다 우선한다. 모름과 숫자형을 제외하고 기존 답변은 보존한다', () => {
  const { ws, data } = setup({}, { 'prv-policy': { value: 'yes' }, 'prv-basis': { value: 'na', note: '사용자 판단' } })
  data.evidence = collections.evidence.parse([{ id: 'E1', title: '가상 자료', collectedOn: day, checks: ['prv-policy'] }])
  data.findings = [
    finding('pass', '가', ['prv-policy', 'prv-basis', 'prv-rights-days']),
    finding('unknown', '나', ['prv-quality']), finding('fail', '다', ['prv-policy']),
  ]
  const before: WorkspaceData = structuredClone(data)
  const rows = suggestions(ws, data)
  assert.deepEqual(data, before)
  assert.deepEqual(rows.map(s => s.checkId).sort(), ['prv-basis', 'prv-policy'])
  const policy = rows.find(s => s.checkId === 'prv-policy')!
  assert.equal(policy.suggested, 'no')
  assert.equal(policy.disagrees, true)
  assert.equal(policy.action, 'apply')
  assert.equal(policy.current, 'yes')
  assert.equal(policy.sources.length, 3)
  const basis = rows.find(s => s.checkId === 'prv-basis')!
  assert.equal(basis.suggested, 'partial')
  assert.equal(basis.disagrees, false)
  assert.equal(basis.action, 'info', '사유를 적은 해당 없음 답변은 덮어쓰기 대상이 아니다')
  assert.match(renderSuggestions(rows), /기존 답변은 예/)
  assert.equal(data.answers['prv-policy']!.value, ws.load().answers['prv-policy']!.value)
})

test('예시 쇼핑몰의 log-time 증적은 기존 예 답변의 보충 근거로 표시한다', () => {
  const ws = new Workspace(join(root, 'examples/sample-shop'), catalog)
  const log = suggestions(ws).find(s => s.checkId === 'log-time')!
  assert.equal(log.current, 'yes')
  assert.equal(log.suggested, 'partial')
  assert.equal(log.disagrees, false)
  assert.equal(log.action, 'info', '충족한 예 답변을 일부로 낮추는 적용 버튼을 만들지 않는다')
  const markdown = renderSuggestions([log])
  assert.match(markdown, /보충 근거/)
  assert.match(markdown, /EV-ntp/)
  assert.doesNotMatch(markdown, /기존 답변과 다름/)
})

test('실패는 기존 예·일부 답변과 충돌하고 아니오·해당 없음·미응답에는 충돌을 표시하지 않는다', () => {
  const { ws, data } = setup({}, { 'prv-policy': { value: 'yes' } })
  const answer = data.answers['prv-policy']!
  data.findings = [finding('fail', '가', ['prv-policy'])]
  for (const value of ['yes', 'partial', 'no', 'na', undefined] as const) {
    answer.value = value
    const row = suggestions(ws, data).find(s => s.checkId === 'prv-policy')!
    assert.equal(row.disagrees, value === 'yes' || value === 'partial', String(value))
    assert.equal(row.action, row.disagrees || value === undefined ? 'apply' : 'info', String(value))
  }
})

test('금액 충족 답변과 유효 증적은 가입·적립의 근거이며 재확인 대상이나 실패 건은 예로 제안하지 않는다', () => {
  const id = 'gov-insurance-amount'
  const { ws, data } = setup({ revenue: 10, subjects: 10000, externalSubjects: 10000 }, { [id]: { value: 'yes' }, 'gov-insurance': { value: 'yes' } })
  const get = () => suggestions(ws, data).find(s => s.checkId === 'gov-insurance')
  assert.equal(get(), undefined)
  data.evidence = collections.evidence.parse([{ id: 'E2', title: '가상 증권', collectedOn: day, checks: [id] }])
  data.answers[id]!.at = '2026-11-01T00:00:00Z'
  assert.equal(get()?.suggested, 'yes')
  assert.equal(get()?.disagrees, false)
  assert.deepEqual(get()?.sources, [`점검 ${id}`, '증적 E2'])
  data.findings = [finding('fail', '가', ['gov-insurance'])]
  assert.equal(get()?.suggested, 'no')
  data.findings = [finding('fail', '가', [id])]
  assert.equal(get(), undefined)
  data.findings = []
  delete data.answers[id]!.at
  assert.equal(get(), undefined)
  data.answers[id]!.at = '2025-11-24T00:00:00Z'
  assert.equal(get(), undefined)
})

test('빈 작업이나 이름만 있는 업무 기록은 답을 추측하지 않는다', () => {
  const { ws, data } = setup({ overseas: true, thirdParty: true })
  assert.deepEqual(suggestions(ws, data), [])
  data.flows = collections.flows.parse([{ id: 'F1', name: '가상 업무' }])
  assert.deepEqual(suggestions(ws, data), [])
  assert.match(renderSuggestions([]), /제안할 답변이 없습니다/)
})

test('기존 답변을 뒷받침하거나 충족·해당 없음인 점검의 제안은 적용하지 않고 참고로만 표시한다', () => {
  const { ws, data } = setup({}, {
    'prv-inventory': { value: 'yes' }, 'prv-basis': { value: 'no' }, 'prv-retention-policy': { value: 'na', note: '가상 사유' },
  })
  data.flows = collections.flows.parse([flow])
  const rows = suggestions(ws, data)
  for (const id of ['prv-inventory', 'prv-basis', 'prv-retention-policy']) {
    const row = rows.find(s => s.checkId === id)!
    assert.equal(row.suggested, 'partial', id)
    assert.equal(row.disagrees, false, id)
    assert.equal(row.action, 'info', id)
  }
  const markdown = renderSuggestions(rows)
  assert.match(markdown, /참고 · 기존 답변 ‘해당 없음’ 유지/)
  assert.match(markdown, /참고 · 기존 답변 ‘아니오’ 유지/)
  assert.doesNotMatch(markdown, /\*\*일부\*\*/)
})
