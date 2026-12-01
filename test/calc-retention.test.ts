import assert from 'node:assert/strict'
import test from 'node:test'
import { calculateRetention, loadRetentionBases, parseRetention, renderRetention, suggestRetentionBases } from '../src/calc/retention.ts'

const bases = loadRetentionBases()
const flow = (retention: string, id = 'PF-1') => ({ id, name: '예시 흐름', retention })

test('탈퇴 시점, 계약 종료 후 기간, 기산점이 생략된 기간을 구분한다', () => {
  assert.deepEqual(parseRetention(' 회원 탈퇴 시까지 '), { kind: 'until', event: '회원 탈퇴' })
  assert.deepEqual(parseRetention('계약  종료   후 5년'), { kind: 'duration', event: '계약 종료', months: 60, days: 0 })
  for (const [text, months] of [['3년', 36], ['1년간', 12], ['6개월', 6]] as const) {
    assert.deepEqual(parseRetention(text), { kind: 'duration', event: null, months, days: 0 })
  }
})

test('예외·범위·지원하지 않는 문구는 원문을 남긴다', () => {
  for (const text of ['', '  확인 필요 ', '계약 종료 후 5년 이상', '관계 법령에 따른 기간', '관계 법령에서 정한 기간 동안 보관 후 파기',
    '1~3년', '-6개월', '0개월', '0주', '0시간', '0년 반', '1.5년', '9999999999999999년', '3년 또는 관계 법령에 따른 기간']) {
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

test('일 단위·복합 기간·괄호 주석·파기 문구·생략된 사건명을 해석한다', () => {
  const cases = [
    ['90일', { kind: 'duration', event: null, months: 0, days: 90 }],
    ['탈퇴 후 30일', { kind: 'duration', event: '탈퇴', months: 0, days: 30 }],
    ['2년 6개월', { kind: 'duration', event: null, months: 30, days: 0 }],
    ['5년(전자상거래법)', { kind: 'duration', event: null, months: 60, days: 0, note: '전자상거래법' }],
    ['목적 달성 시 즉시 파기', { kind: 'duration', event: '목적 달성', months: 0, days: 0 }],
    ['회원 탈퇴 후 3개월간 보관 후 파기', { kind: 'duration', event: '회원 탈퇴', months: 3, days: 0 }],
    ['탈퇴 후 3개월간 보관 후 파기', { kind: 'duration', event: '탈퇴', months: 3, days: 0 }],
    ['1년 이내', { kind: 'duration', event: null, months: 12, days: 0, within: true }],
    ['배송 완료 후 3개월', { kind: 'duration', event: '배송 완료', months: 3, days: 0 }],
  ] as const
  for (const [text, expected] of cases) assert.deepEqual(parseRetention(text), expected, text)
})

test('기간과 사건 중 하나인 문구는 둘 다 보여 주고 먼저·늦게 도래하는 날을 밝힌다', () => {
  const either = parseRetention('3년 또는 탈퇴 시까지')
  assert.deepEqual(either, { kind: 'either', options: [
    { kind: 'duration', event: null, months: 36, days: 0 }, { kind: 'until', event: '탈퇴' },
  ] })
  assert.equal(parseRetention('회원 탈퇴 시까지 또는 3년').kind, 'either')
  const [row] = calculateRetention([flow('3년 또는 탈퇴 시까지')], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
  assert.deepEqual(row?.schedule, { kind: 'range', earliest: '2026-12-01', latest: '2029-12-01' })
  const report = renderRetention(row ? [row] : [])
  for (const word of ['먼저 도래하는 날 — 2026-12-01', '늦게 도래하는 날 — 2029-12-01', '어느 쪽']) assert.ok(report.includes(word), word)
})

test('새 형식의 기간도 기준일에서 달력으로 파기 예정일을 계산한다', () => {
  for (const [text, due] of [
    ['90일', '2027-03-01'], ['탈퇴 후 30일', '2026-12-31'], ['2년 6개월', '2029-06-01'],
    ['5년(전자상거래법)', '2031-12-01'], ['목적 달성 시 즉시 파기', '2026-12-01'],
    ['회원 탈퇴 후 3개월간 보관 후 파기', '2027-03-01'], ['1년 이내', '2027-12-01'],
  ] as const) {
    const [row] = calculateRetention([flow(text)], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
    assert.deepEqual(row?.schedule, { kind: 'dated', date: due }, text)
  }
  const [row] = calculateRetention([flow('5년(전자상거래법)')], bases)
  assert.match(renderRetention(row ? [row] : []), /전자상거래법/)
  const [within] = calculateRetention([flow('1년 이내')], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
  assert.match(renderRetention(within ? [within] : []), /늦어도/)
})

test('영구·무기한 보유는 법 제21조제1항을 들어 보존 근거를 묻는다', () => {
  for (const text of ['영구', '영구 보관', '무기한', '무기한 보존', '3년 또는 영구']) {
    assert.deepEqual(parseRetention(text), { kind: 'indefinite', text }, text)
    const [row] = calculateRetention([flow(text)], bases, new Map([['PF-1', { eventDate: '2026-12-01', basisIds: ['ecommerce-payment'] }]]))
    assert.equal(row?.schedule.kind, 'pending')
    const report = renderRetention(row ? [row] : [])
    for (const word of ['개인정보 보호법 제21조제1항', '지체 없이', '법령상 근거']) assert.ok(report.includes(word), text + ': ' + word)
  }
})

test('새 형식의 기간도 선택한 근거와 비교하고 애매하면 단정하지 않는다', () => {
  const kinds = (text: string, basisIds: string[], eventDate?: string) =>
    calculateRetention([flow(text)], bases, new Map([['PF-1', { basisIds, ...(eventDate ? { eventDate } : {}) }]]))[0]?.comparisons.map((c) => c.kind)
  assert.deepEqual(kinds('5년(전자상거래법)', ['ecommerce-payment']), ['equal'])
  assert.deepEqual(kinds('2년 6개월', ['ecommerce-payment', 'ecommerce-ad']), ['shorter', 'longer'])
  assert.deepEqual(kinds('목적 달성 시 즉시 파기', ['ecommerce-payment']), ['shorter'])
  assert.deepEqual(kinds('90일', ['telecom-internet']), ['unknown'])
  assert.deepEqual(kinds('90일', ['telecom-internet'], '2026-12-01'), ['equal'])
  assert.deepEqual(kinds('90일', ['telecom-internet'], '2027-05-01'), ['shorter'])
  assert.deepEqual(kinds('400일', ['ecommerce-ad']), ['longer'])
  assert.deepEqual(kinds('1년 이내', ['ecommerce-payment', 'ecommerce-ad']), ['shorter', 'unknown'])
  assert.deepEqual(kinds('영구', ['ecommerce-payment']), ['unknown'])
})

test('흐름의 항목·목적에서 보존 근거 후보를 제안하지만 자동으로 적용하지 않는다', () => {
  const order = { id: 'PF-1', name: '회원 가입·주문', purpose: '주문 이행과 결제', items: '이름, 결제 정보', retention: '5년' }
  const ids = suggestRetentionBases(order, bases).map((s) => s.id)
  assert.ok(ids.includes('ecommerce-payment'))
  assert.ok(ids.includes('ecommerce-contract'))
  assert.ok(suggestRetentionBases(order, bases).every((s) => s.reason.length > 0))
  assert.deepEqual(suggestRetentionBases({ name: '고객 상담', purpose: '문의 처리', items: '이름, 상담 내용' }, bases).map((s) => s.id), ['ecommerce-dispute'])
  assert.deepEqual(suggestRetentionBases({ name: '뉴스레터 발송', purpose: '소식 안내', items: '이메일' }, bases), [])
  assert.deepEqual(suggestRetentionBases(order, []), [])
  const [plain] = calculateRetention([order], bases)
  assert.deepEqual(plain?.comparisons, [])
  const [chosen] = calculateRetention([order], bases, new Map([['PF-1', { basisIds: suggestRetentionBases(order, bases).map((s) => s.id) }]]))
  assert.ok(chosen?.comparisons.length && chosen.comparisons.every((c) => c.kind === 'equal'))
})

test('국외 이전 건의 보유기간은 이전 건마다 한 줄로 계산한다', () => {
  const transfer = (recipient: string, country: string, retention: string) => ({ recipient, country, retention })
  const rows = calculateRetention([
    { id: 'PF-2', name: '고객 상담', retention: '', transfers: [transfer('Example Desk Inc.', '미국', '계약 종료 시까지')] },
    { id: 'PF-3', name: '주문', retention: '5년', transfers: [transfer('A사', '일본', '1년'), transfer('B사', '독일', '')] },
    { id: 'PF-4', name: '빈 흐름', retention: '', transfers: [transfer('C사', '미국', '')] },
  ], bases, new Map([['PF-2', { eventDate: '2026-12-01' }], ['PF-3', { eventDate: '2026-12-01' }]]))
  assert.deepEqual(rows.map((r) => [r.flow.id, r.flow.retention, r.target.kind]), [
    ['PF-2', '계약 종료 시까지', 'transfer'], ['PF-3', '5년', 'flow'], ['PF-3', '1년', 'transfer'], ['PF-4', '', 'flow'],
  ])
  assert.deepEqual(rows[0]?.schedule, { kind: 'dated', date: '2026-12-01' })
  assert.deepEqual(rows[2]?.schedule, { kind: 'dated', date: '2027-12-01' })
  const report = renderRetention(rows.slice(0, 1))
  assert.ok(report.includes('Example Desk Inc.') && report.includes('미국'))
  assert.ok(!report.includes('미입력'))
})

test('보관 후 즉시·지체 없이 파기, 반년·주·시간·0일, 단독 즉시 파기와 또는 조합을 해석한다', () => {
  const cases = [
    ['5년 보관 후 즉시 파기', { kind: 'duration', event: null, months: 60, days: 0 }, '2031-12-01'],
    ['탈퇴 후 30일 보관 후 즉시 파기', { kind: 'duration', event: '탈퇴', months: 0, days: 30 }, '2026-12-31'],
    ['탈퇴 후 3개월간 보관 후 지체 없이 파기', { kind: 'duration', event: '탈퇴', months: 3, days: 0 }, '2027-03-01'],
    ['목적 달성 후 1년 보유 뒤 즉시 파기', { kind: 'duration', event: '목적 달성', months: 12, days: 0 }, '2027-12-01'],
    ['즉시 파기', { kind: 'duration', event: '목적 달성', months: 0, days: 0 }, '2026-12-01'],
    ['지체 없이 파기', { kind: 'duration', event: '목적 달성', months: 0, days: 0 }, '2026-12-01'],
    ['0일', { kind: 'duration', event: null, months: 0, days: 0 }, '2026-12-01'],
    ['1년 반', { kind: 'duration', event: null, months: 18, days: 0 }, '2028-06-01'],
    ['6주', { kind: 'duration', event: null, months: 0, days: 42 }, '2027-01-12'],
    ['6주간 보관 후 즉시 파기', { kind: 'duration', event: null, months: 0, days: 42 }, '2027-01-12'],
    ['3년 보관 후 영구 파기', { kind: 'duration', event: null, months: 36, days: 0 }, '2029-12-01'],
    ['목적 달성 시 영구적으로 파기', { kind: 'until', event: '목적 달성' }, '2026-12-01'],
  ] as const
  for (const [text, expected, due] of cases) {
    assert.deepEqual(parseRetention(text), expected, text)
    const [row] = calculateRetention([flow(text)], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
    assert.deepEqual(row?.schedule, { kind: 'dated', date: due }, text)
  }

  const either = parseRetention('탈퇴 후 30일 또는 목적 달성 시 즉시 파기')
  assert.deepEqual(either, {
    kind: 'either',
    options: [
      { kind: 'duration', event: '탈퇴', months: 0, days: 30 },
      { kind: 'duration', event: '목적 달성', months: 0, days: 0 },
    ],
  })
  const [eitherRow] = calculateRetention([flow('탈퇴 후 30일 또는 목적 달성 시 즉시 파기')], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
  assert.deepEqual(eitherRow?.schedule, { kind: 'range', earliest: '2026-12-01', latest: '2026-12-31' })

  const hours = parseRetention('24시간')
  assert.equal(hours.kind, 'duration')
  if (hours.kind === 'duration') {
    assert.equal(hours.event, null)
    assert.equal(hours.months, 0)
    assert.equal(hours.days, 1)
    assert.match(hours.note ?? '', /24시간/)
  }
  const [hourRow] = calculateRetention([flow('24시간')], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
  assert.deepEqual(hourRow?.schedule, { kind: 'dated', date: '2026-12-02' })
  assert.match(renderRetention(hourRow ? [hourRow] : []), /24시간/)

  const hoursWithParen = parseRetention('24시간(접속 로그)')
  assert.equal(hoursWithParen.kind, 'duration')
  if (hoursWithParen.kind === 'duration') {
    assert.equal(hoursWithParen.days, 1)
    assert.match(hoursWithParen.note ?? '', /24시간/)
    assert.match(hoursWithParen.note ?? '', /접속 로그/)
  }
})

test('영구적 삭제·영구 파기 등 파기 방법은 영구 보유(indefinite)로 분류하지 않는다', () => {
  for (const text of ['영구적 삭제', '영구적으로 파기', '영구 파기', '복구 불가능하도록 영구적 삭제']) {
    const parsed = parseRetention(text)
    assert.notEqual(parsed.kind, 'indefinite', text)
    assert.deepEqual(parsed, { kind: 'unknown', text }, text)
    const [row] = calculateRetention([flow(text)], bases, new Map([['PF-1', { eventDate: '2026-12-01' }]]))
    assert.ok(row?.schedule.kind === 'pending' && !row.schedule.reason.includes('제21조제1항'), text)
  }
  for (const text of ['목적 달성 시 영구적으로 파기', '3년 보관 후 영구 파기']) {
    assert.notEqual(parseRetention(text).kind, 'indefinite', text)
  }
  for (const text of ['영구', '영구 보관', '영구 보유', '영구 저장', '무기한', '3년 또는 영구']) {
    assert.deepEqual(parseRetention(text), { kind: 'indefinite', text }, text)
  }
})

test('즉시 파기(0)와 일 혼합 기간의 법정 보존기간 비교를 일관되게 처리한다', () => {
  const kinds = (text: string, basisIds: string[], eventDate?: string) =>
    calculateRetention([flow(text)], bases, new Map([['PF-1', { basisIds, ...(eventDate ? { eventDate } : {}) }]]))[0]?.comparisons.map((c) => c.kind)

  for (const text of ['즉시 파기', '지체 없이 파기', '0일', '목적 달성 시 즉시 파기', '회원 탈퇴 시 즉시 파기']) {
    assert.deepEqual(kinds(text, ['telecom-internet', 'ecommerce-payment']), ['shorter', 'shorter'], text)
  }
  assert.deepEqual(kinds('5년 1일', ['ecommerce-payment']), ['longer'])
  assert.deepEqual(kinds('3개월 1일', ['telecom-internet']), ['longer'])
  assert.deepEqual(kinds('1년 1일', ['ecommerce-contract']), ['shorter'])
  assert.deepEqual(kinds('180일', ['ecommerce-ad']), ['shorter'])
  assert.deepEqual(kinds('180일', ['ecommerce-ad'], '2026-12-01'), ['shorter'])
  assert.deepEqual(kinds('360일', ['ecommerce-ad']), ['longer'])
  assert.deepEqual(kinds('182일', ['ecommerce-ad']), ['unknown'])
  assert.deepEqual(kinds('185일', ['ecommerce-ad']), ['longer'])
  assert.deepEqual(kinds('88일', ['telecom-internet']), ['shorter'])
  assert.deepEqual(kinds('90일', ['telecom-internet']), ['unknown'])
  assert.deepEqual(kinds('93일', ['telecom-internet']), ['longer'])
  assert.deepEqual(kinds('4년 364일', ['ecommerce-payment']), ['shorter'])
  assert.deepEqual(kinds('4년 365일', ['ecommerce-payment']), ['unknown'])
  assert.deepEqual(kinds('4년 367일', ['ecommerce-payment']), ['longer'])
  assert.deepEqual(kinds('6주', ['telecom-internet']), ['shorter'])
  assert.deepEqual(kinds('24시간', ['telecom-internet']), ['shorter'])
  assert.deepEqual(kinds('3년 또는 5년', ['ecommerce-payment'], '2026-12-01'), ['unknown'])
  assert.deepEqual(kinds('탈퇴 후 30일 또는 목적 달성 시 즉시 파기', ['ecommerce-payment']), ['shorter'])
})
