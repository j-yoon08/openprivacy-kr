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

const gapOf = (id: string) => {
  const base = result('log-retention', { subjects: 50000 }, { 'log-retention': { value: 1 } })
  const check = catalog.checks.find((c) => c.id === id)!
  return { ...base, check, status: 'gap' as const, legal: true, sanctions: sanctionsFor(book, check.map.pipa) }
}
const fineOf = (id: string) => calculateFines({ checks: [gapOf(id)] }, rules)

test('점검이 정한 항과 다른 항의 과태료·과징금은 붙이지 않는다', () => {
  const cases: [string, string[], string[]][] = [
    ['sup-monitor', [], ['① 5호']], // 제26조④: 과태료 없음, 제64조의2①5만
    ['inc-possible', ['소'], []], // 제34조②: 제34조④ 신고(오목) 제외
    ['prv-cctv-sign', [], []], // 제25조④: 제75조④9는 2026-03-10 삭제
    ['prv-cctv-noaudio', [], []], // 제25조⑤: 형사처벌(제72조)만
    ['prv-overseas-protect', ['처'], []], // 제28조의8④⑤: 3% 과징금은 ① 위반
    ['prv-overseas', [], ['① 7호']], // 제28조의8①: 처목은 ④ 위반
    ['prv-retain', ['바'], []], // 제21조③: 마목은 ① 위반
  ]
  for (const [id, labels, items] of cases) {
    const [gap] = fineOf(id).gaps
    assert.deepEqual(gap!.fines.map((r) => r.label), labels, id)
    assert.deepEqual(gap!.surcharges.map((s) => s.item), items, id)
  }
  assert.equal(fineOf('sup-monitor').gaps[0]!.rangeManwon, null)
  assert.doesNotMatch(renderFines(fineOf('sup-monitor')), /과태료 후보/)
  assert.deepEqual(fineOf('prv-retain').gaps[0]!.rangeManwon, { min: 300, max: 1000 })
  assert.doesNotMatch(renderFines(fineOf('prv-overseas-protect')), /과징금 상한|전체 매출액의 3%/)
  assert.match(renderFines(fineOf('prv-cctv-sign')), /확인할 수 없습니다/)
})

test('과태료·과징금이 없고 형사처벌 조항만 있으면 그 조항을 알린다', () => {
  const text = renderFines(fineOf('prv-cctv-noaudio'))
  assert.match(text, /과태료·과징금 기준은 없고 형사처벌 조항이 있습니다: 법 제72조제1호/)
  assert.doesNotMatch(text, /확인할 수 없습니다/)
  assert.doesNotMatch(renderFines(fineOf('prv-cctv-sign')), /형사처벌/)
  assert.doesNotMatch(renderFines(fineOf('sup-monitor')), /형사처벌|제71조/)
})

test('과태료·과징금이 함께 있어도 연결된 형사처벌 조항을 함께 알린다', () => {
  const cases: [string, string[]][] = [
    ['prv-purpose', ['법 제71조제2호']], // 과징금(제64조의2①)과 함께
    ['prv-pseudonym', ['법 제71조제8호']], // 과태료·과징금과 함께
    ['prv-request-days', ['법 제73조제1항제1호', '법 제73조제1항제2호']], // 과태료와 함께
  ]
  for (const [id, refs] of cases) {
    const report = fineOf(id)
    const [gap] = report.gaps
    assert.ok(gap!.fines.length || gap!.surcharges.length, id)
    const text = renderFines(report)
    const line = text.split('\n').find((l) => l.startsWith('형사처벌 조항'))
    assert.ok(line, `${id}: 형사처벌 조항 줄`)
    for (const ref of refs) assert.ok(line!.includes(ref), `${id}: ${ref}`)
    for (const ref of refs) assert.ok(text.includes(`- ${ref} · `), `${id}: ${ref} 조문`)
  }
})

test('항 표시 없이 시행령을 인용한 점검은 그 조문의 다른 항 제재를 붙이지 않는다', () => {
  // 제36조 영 제43조①②, 제37조 영 제44조①: 제36조②·제37조③⑤ 과태료와 제73조 징역은 해당 의무 위반이 아님
  for (const id of ['prv-rights', 'prv-quality', 'prv-correct-source']) {
    const [gap] = fineOf(id).gaps
    for (const label of ['초', '포', '호']) assert.ok(!gap!.fines.some((r) => r.label === label), `${id}: ${label}`)
    assert.deepEqual(gap!.criminal, [], id)
    assert.doesNotMatch(renderFines(fineOf(id)), /제73조|형사처벌/, id)
  }
  // 제20조 영 제15조의2④ 통지 기록 보관: 제20조①② 미통지(다목)가 아님
  assert.deepEqual(fineOf('prv-indirect-record').gaps[0]!.fines, [])
  assert.match(renderFines(fineOf('prv-indirect-record')), /확인할 수 없습니다/)
  // 항을 정한 점검은 그대로 연결: 제36조②·제37조②
  const days = fineOf('prv-request-days').gaps[0]!
  assert.ok(days.fines.some((r) => r.label === '포'))
  assert.deepEqual(days.criminal.map((s) => s.item), ['① 1호', '① 2호'])
  // 제29조 항 없는 점검(영 제30조①5)은 기준 조문 없이도 항 없이 제29조를 적은 과태료·과징금과 계속 연결
  const baseLog = gapOf('log-retention')
  const logOnly29 = calculateFines({
    checks: [{ ...baseLog, check: { ...baseLog.check, map: { ...baseLog.check.map, pipa: ['제29조'] } }, sanctions: sanctionsFor(book, ['제29조']) }],
  }, rules).gaps[0]!
  assert.ok(logOnly29.fines.some((r) => /제29조/.test(r.violation)), 'log-retention 제29조 단독 과태료')
  assert.deepEqual(logOnly29.surcharges.map((s) => s.item), ['① 9호'])
})

test('점검이 항과 호를 정하면 같은 항의 다른 호 과태료는 붙이지 않는다', () => {
  // 제31조③2 신고: ③1 이사회 의결(퍼목)·①⑩(터목)은 제외
  assert.deepEqual(fineOf('gov-cpo-report-months').gaps[0]!.fines.map((r) => r.label), ['허'])
  // 제31조③1·③2를 모두 점검하는 항목은 퍼목·허목 모두 유지
  assert.deepEqual(fineOf('gov-cpo-report').gaps[0]!.fines.map((r) => r.label), ['퍼', '허'])
  // 항 없이 호만 있는 제59조: 2호만 점검하는 ppl-nda는 제71조제9호만, 1·2·3호 전체 prv-prohibited는 세 조항 모두 연결
  assert.deepEqual(fineOf('ppl-nda').gaps[0]!.criminal.map((s) => `${s.article}${s.item}`), ['제71조9호'])
  assert.deepEqual(fineOf('prv-prohibited').gaps[0]!.criminal.map((s) => `${s.article}${s.item}`), ['제71조9호', '제71조10호', '제72조2호'])
})
