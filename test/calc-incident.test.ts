import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateIncident, renderIncident, type IncidentDuty, type IncidentInput } from '../src/calc/incident.ts'

const sample: IncidentInput = {
  learnedAt: '2026-12-31T23:30', breach: 'confirmed', affectedSubjects: 999,
  sensitive: false, uniqueId: false, externalIllegalAccess: false, onlineService: true, networkIncident: false,
}
function getDuty(id: IncidentDuty['id'], changes: Partial<IncidentInput> = {}): IncidentDuty {
  const found = calculateIncident({ ...sample, ...changes }).duties.find((duty) => duty.id === id)
  assert.ok(found)
  return found
}

test('확정 통지에 인지 후 72시간, 일곱 항목, 긴급조치·우선 통지·게시 근거를 표시한다', () => {
  const notice = getDuty('confirmedNotice')
  assert.equal(notice.status, 'required')
  assert.equal(notice.deadlineKst, '2027-01-03T23:30:00+09:00')
  assert.deepEqual(notice.steps.slice(0, 7).map((step) => step.slice(0, 3)), ['제1호', '제2호', '제3호', '제4호', '제5호', '제6호', '제7호'])
  for (const item of ['법정손해배상', '제3~6호', '긴급조치', '30일 이상']) assert.ok(notice.steps.some((step) => step.includes(item)))
  assert.equal(getDuty('possibleNotice').deadlineKst, null)
})

test('신고는 1천 명 경계 및 세 가지 독립 요건을 판단하고 카드·계좌번호만으로 발동하지 않는다', () => {
  const below = getDuty('breachReport', { cardAccount: true })
  assert.equal(below.status, 'notRequired')
  assert.equal(below.deadlineKst, null)
  assert.match(below.reason, /카드·계좌번호/)
  for (const trigger of [{ affectedSubjects: 1000 }, { sensitive: true }, { uniqueId: true }, { externalIllegalAccess: true }]) {
    const report = getDuty('breachReport', trigger)
    assert.equal(report.status, 'required')
    assert.equal(report.deadlineKst, '2027-01-03T23:30:00+09:00')
    for (const item of ['제3~5호', '사유 해소 즉시', '현저히 낮아지면']) assert.ok(report.steps.some((step) => step.includes(item)))
    assert.ok(!report.steps.some((step) => step.includes('긴급조치')))
  }
  assert.equal(getDuty('breachReport', { affectedSubjects: null, cardAccount: true }).status, 'verify')
  assert.equal(getDuty('breachReport', { affectedSubjects: undefined, externalIllegalAccess: true }).status, 'required')
})

test('법정 가능성의 두 경우와 일반 의심을 구분하고 확정 전 신고를 부과하지 않는다', () => {
  for (const possibilityGround of ['unlawfulAccessUnidentified', 'otherSubjectsAtRisk'] as const) {
    const possible: Partial<IncidentInput> = { breach: 'possible', possibilityGround, affectedSubjects: 1200, sensitive: true }
    const notice = getDuty('possibleNotice', possible)
    assert.equal(notice.status, 'required')
    assert.equal(notice.deadlineKst, '2027-01-03T23:30:00+09:00')
    for (const item of ['추가로', '유출되지 않았음', '천재지변', '30일 이상']) assert.ok(notice.steps.some((step) => step.includes(item)))
    assert.ok(!notice.steps.some((step) => step.includes('긴급조치')))
    assert.equal(getDuty('confirmedNotice', possible).deadlineKst, null)
    assert.equal(getDuty('breachReport', possible).status, 'notRequired')
  }
  const possible = { ...sample, breach: 'possible' } satisfies IncidentInput
  assert.equal(getDuty('possibleNotice', { ...possible, possibilityGround: 'neither' }).deadlineKst, null)
  assert.equal(getDuty('possibleNotice', { ...possible, externalIllegalAccess: true }).status, 'verify')
  assert.match(renderIncident(calculateIncident(possible)), /해당할 경우 일반 기한 · 2027-01-03T23:30:00\+09:00 \(KST\)/)
})

test('침해사고는 유출 확인과 독립적으로 판정하고 자체 인지 시각에서 24시간을 계산한다', () => {
  const incident = { breach: 'possible', networkIncident: true, networkLearnedAt: '2026-12-30T23:15Z' } satisfies Partial<IncidentInput>
  assert.equal(getDuty('networkReport', incident).deadlineKst, '2027-01-01T08:15:00+09:00')
  assert.equal(getDuty('networkReport', { networkIncident: true }).deadlineKst, '2027-01-01T23:30:00+09:00')
  assert.equal(getDuty('networkReport', { networkIncident: true, onlineService: null }).status, 'verify')
  assert.equal(getDuty('networkReport', { networkIncident: null, onlineService: false }).deadlineKst, null)
  assert.equal(getDuty('networkReport', { networkIncident: false, onlineService: null }).deadlineKst, null)
})

test('시차와 윤일을 반영하고 잘못된 일시·인원 입력을 거부한다', () => {
  for (const learnedAt of ['2028-02-28T23:15:00.123+09:00', '2028-02-28T14:15:00.123Z', '2028-02-28T09:15:00.123-05:00']) {
    assert.equal(getDuty('confirmedNotice', { learnedAt }).deadlineKst, '2028-03-02T23:15:00.123+09:00')
  }
  for (const learnedAt of ['2027-02-29T10:15', '2026-11-30', '2026-11-30T24:30', 'invalid']) {
    assert.throws(() => calculateIncident({ ...sample, learnedAt }), /learnedAt/)
  }
  for (const affectedSubjects of [-1, 2.5, Infinity]) assert.throws(() => calculateIncident({ ...sample, affectedSubjects }), /affectedSubjects/)
})
