import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assess, type Status } from '../src/assess.ts'
import { calculateFines, loadFineRules, renderFines } from '../src/calc/fines.ts'
import { loadLaw, sanctionsFor } from '../src/law.ts'
import { catalog, day, result, setup } from './helpers.ts'

const rules = loadFineRules()
const book = loadLaw(catalog)
const compact = (text: string) => text.replace(/\s+/g, '')

test('시행령 별표 2의 48개 목 전체를 원문 행위·근거·금액과 대조한다', () => {
  const annex = book.byId.get('영 별표 2')!.text.split('2. 개별기준')[1]!
  const rows = annex.split(/^(?=[가-힣]+\. )/m).slice(1)
  assert.equal(rows.length, 48)
  assert.deepEqual(rules.rows.map((r) => r.label), rows.map((raw) => raw.split('. ')[0]))
  for (const [i, entry] of rows.entries()) {
    const row = rules.rows[i]!
    // 표의 오른쪽 금액은 첫 줄, 근거 항·호와 가지번호는 그 다음 줄에 나뉘어 있다.
    const raw = entry.slice(entry.indexOf('. ') + 2)
    const amounts = /법 제75조[ \t]+([\d, \t]+)$/m.exec(raw)![1]!.trim().split(/\s+/)
    const basis = /(제\d+항제\d+호)\s*$/m.exec(raw)![1]!
    const suffix = /[ \t](의\d+)\s*$/m.exec(raw)?.[1] ?? ''
    const violation = raw.replace(/법 제75조[ \t]+[\d, \t]+$/m, '')
      .replace(/제\d+항제\d+호[ \t]*$/m, '').replace(/[ \t]의\d+[ \t]*$/m, '')
    assert.equal(compact(row.violation), compact(violation), row.label)
    assert.equal(row.basis, '제75조' + basis + suffix, row.label)
    assert.deepEqual(row.amountsManwon, amounts.map((v) => Number(v.replaceAll(',', ''))), row.label)
  }
  const amounts = (label: string) => rules.rows.find((r) => r.label === label)?.amountsManwon
  assert.deepEqual(amounts('하'), [1500, 3000, 5000])
  assert.deepEqual(amounts('버'), [600, 1200, 2000])
  for (const label of ['고', '노', '도']) assert.deepEqual(amounts(label), [2000])
})

test('법 제64조의2 제1항·제2항 상한과 가중 세 요건을 현행 조문과 대조한다', () => {
  const law = book.byId.get('제64조의2')!.text
  for (const [para, next, rule] of [['①', '②', rules.surcharge.ordinary], ['②', '③', rules.surcharge.aggravated]] as const) {
    const text = law.split(para)[1]!.split(next)[0]!
    assert.ok(text.includes(`전체 매출액의 100분의 ${rule.percent}을 초과하지`))
    assert.ok(text.includes(`${rule.fallbackEokWon}억원을 초과하지`))
    if (para === '②') assert.deepEqual(rules.surcharge.aggravatedConditions, [...text.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]))
  }
})

test('실제 기준 단독 점검의 부족·불일치에서 과태료와 유출 관련 과징금 후보를 찾는다', () => {
  const { ws, data } = setup({ subjects: 50000 }, { 'log-retention': { value: 1 }, 'cry-transit': { value: 'yes' } })
  ws.save('findings', [{ scanner: 'tls', target: '예시', rule: 'tls12', title: '예시', checks: ['cry-transit'], at: day, status: 'fail' }])
  const assessment = assess(catalog, { ...data, findings: ws.load().findings }, ws, day)
  const report = calculateFines(assessment, rules)
  assert.equal(report.gaps.length, 2)
  assert.equal(report.gaps.find((g) => g.checkId === 'cry-transit')?.status, 'conflict')
  for (const g of report.gaps) {
    assert.deepEqual(g.fines.map((r) => r.label), ['아'])
    assert.deepEqual(g.rangeManwon, { min: 900, max: 3000 })
    assert.deepEqual(g.surcharges.map((s) => s.item), ['① 9호'])
  }
  const text = renderFines(report)
  for (const message of ['참고', '유출등이 된 경우', '900~3,000만원', '전체 매출액의 3%', '10%', '20억원', '50억원', '위반과 관련 없는 매출액', '제2항의 가중 요건']) assert.ok(text.includes(message), message)
})

test('부분 충족·미확인·비법적 점검은 제외하고 연결할 제재가 없는 부족은 금액 미확인으로 둔다', () => {
  const gap = result('log-retention', { subjects: 50000 }, { 'log-retention': { value: 1 } })
  const skipped: Status[] = ['partial', 'noEvidence', 'needsFact', 'unanswered', 'met', 'na']
  const checks = [...skipped.map((status) => ({ ...gap, status })), { ...gap, legal: false }]
  assert.deepEqual(calculateFines({ checks }, rules).gaps, [])
  const unmatched = calculateFines({ checks: [{ ...gap, sanctions: [] }, { ...gap, check: { ...gap.check, map: { ...gap.check.map, pipa: ['제26조'] } } }] }, rules)
  for (const g of unmatched.gaps) {
    assert.deepEqual(g.fines, [])
    assert.deepEqual(g.surcharges, [])
    assert.equal(g.rangeManwon, null)
  }
  assert.match(renderFines(unmatched), /확인할 수 없습니다/)
  assert.doesNotMatch(renderFines(unmatched), /0만원|과징금 상한/)
})

test('모목의 별표·법 본문 가지번호 차이와 제31조의 가지번호를 보존한다', () => {
  const gap = result('log-retention', { subjects: 50000 }, { 'log-retention': { value: 1 } })
  const checks = ['제32조의2', '제31조', '제31조의2'].map((id) => ({
    ...gap, check: { ...gap.check, map: { ...gap.check.map, pipa: [id] } }, sanctions: sanctionsFor(book, [id]),
  }))
  const report = calculateFines({ checks }, rules)
  assert.deepEqual(report.gaps.map((g) => g.fines.map((r) => r.label)), [['모'], ['터', '퍼', '허'], ['고', '노', '도', '로']])
  assert.match(renderFines(report), /별표 표기 제75조제2항제15호의2, 법 본문 제75조제2항제15호/)
  assert.match(renderFines(report), /차수 공통 2,000만원/)
})
