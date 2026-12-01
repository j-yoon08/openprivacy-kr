import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateRetention, loadRetentionBases, parseRetention, renderRetention } from '../src/calc/retention.ts'

const bases = loadRetentionBases()
const flow = (retention: string, id = 'PF-1') => ({ id, name: '예시 흐름', retention })

test('탈퇴 시점, 계약 종료 후 기간, 기산점이 생략된 기간을 구분한다', () => {
  assert.deepEqual(parseRetention(' 회원 탈퇴 시까지 '), { kind: 'until', event: '회원 탈퇴' })
  assert.deepEqual(parseRetention('계약  종료   후 5년'), { kind: 'duration', event: '계약 종료', months: 60 })
  for (const [text, months] of [['3년', 36], ['1년간', 12], ['6개월', 6]] as const) {
    assert.deepEqual(parseRetention(text), { kind: 'duration', event: null, months })
  }
})

test('예외·범위·지원하지 않는 문구는 원문을 남긴다', () => {
  for (const text of ['', '  확인 필요 ', '회원 탈퇴 시까지 또는 3년', '계약 종료 후 5년 이상',
    '1~3년', '-6개월', '0개월', '영구', '1.5년', '9999999999999999년']) {
    assert.deepEqual(parseRetention(text), { kind: 'unknown', text })
  }
})

test('기준일에서 달력으로 계산하고 월말·윤년·연도 경계를 처리한다', () => {
  for (const [text, day, due] of [
    ['6개월', '2023-08-31', '2024-02-29'], ['1년간', '2024-02-29', '2025-02-28'],
    ['계약 종료 후 5년', '2025-12-15', '2030-12-15'], ['회원 탈퇴 시까지', '2026-12-01', '2026-12-01'],
  ] as const) {
    const [row] = calculateRetention([flow(text)], bases, new Map([['PF-1', { eventDate: day }]]))
    assert.deepEqual(row?.schedule, { kind: 'dated', date: due })
  }
})

test('없는 사건일, 유효하지 않은 날짜, 불명확한 기간은 날짜를 만들지 않는다', () => {
  for (const [text, day] of [
    ['3년', undefined], ['회원 탈퇴 시까지', '2023-02-29'], ['1년', '2024-2-3'],
    ['6개월', '9999-12-01'], ['미정', '2026-12-01'],
  ] as const) {
    const [row] = calculateRetention([flow(text)], bases, new Map([['PF-1', { eventDate: day }]]))
    assert.equal(row?.schedule.kind, 'pending')
  }
})

test('흐름별로 선택한 근거만 비교하고 선택 누락과 잘못된 ID를 드러낸다', () => {
  const rows = calculateRetention([flow('3년'), flow('회원 탈퇴 시까지', 'PF-2'), flow('6개월', 'PF-3')], bases, new Map([
    ['PF-1', { basisIds: ['ecommerce-ad', 'ecommerce-dispute', 'ecommerce-contract', 'missing'] }],
    ['PF-2', { basisIds: ['ecommerce-payment'] }],
  ]))
  assert.deepEqual(rows.map((r) => r.comparisons.map((c) => c.kind)), [['longer', 'equal', 'shorter', 'missing'], ['unknown'], []])
  const output = renderRetention(rows)
  for (const word of ['제6조제1항제1호', '입력 기간이 더 깁니다', '목록에 없는 근거', '근거를 선택']) assert.ok(output.includes(word))
})

test('외부 법령마다 확인 표시와 원문이 있고 최소 보존기간을 상한으로 해석하지 않는다', () => {
  assert.equal(new Set(bases.map((b) => b.id)).size, bases.length)
  assert.ok(bases.every((b) => b.verify && new URL(b.url).hostname === 'www.law.go.kr'))
  const [row] = calculateRetention([flow('6개월')], bases, new Map([['PF-1', { basisIds: ['telecom-internet', 'tax-books'] }]]))
  assert.ok(row)
  const report = renderRetention([row])
  for (const word of ['3개월 이상', '상한을 정하지', '전기통신사업자', '역외거래는 7년', '법정신고기한']) assert.ok(report.includes(word))
  assert.match(renderRetention([]), /등록된 처리 흐름이 없습니다/)
})
