import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculateIncident, parseIncidentInput, renderIncident, type IncidentDuty, type IncidentInput } from '../src/calc/incident.ts'
import { InputError } from '../src/workspace.ts'

type Confirmed = NonNullable<IncidentInput['confirmed']>
type Possible = NonNullable<IncidentInput['possible']>
const at = '2026-12-31T23:30'
const confirmedBase: Confirmed = { learnedAt: at, affectedSubjects: 999, sensitive: false, uniqueId: false, externalIllegalAccess: false }
const sample: IncidentInput = { confirmed: confirmedBase, onlineService: true, networkIncident: false }
function confirmedOnly(changes: Partial<Confirmed> = {}, rest: Partial<IncidentInput> = {}): IncidentInput {
  return { ...sample, ...rest, confirmed: { ...confirmedBase, ...changes } }
}
function possibleOnly(changes: Partial<Possible> = {}, rest: Partial<IncidentInput> = {}): IncidentInput {
  return { onlineService: true, networkIncident: false, ...rest, possible: { learnedAt: at, ...changes } }
}
function find(input: IncidentInput, id: IncidentDuty['id']): IncidentDuty {
  const found = calculateIncident(input).duties.find((duty) => duty.id === id)
  assert.ok(found)
  return found
}

test('확정 통지에 인지 후 72시간, 일곱 항목, 긴급조치·우선 통지·게시 근거를 표시한다', () => {
  const notice = find(sample, 'confirmedNotice')
  assert.equal(notice.status, 'required')
  assert.equal(notice.deadlineKst, '2027-01-03T23:30:00+09:00')
  assert.deepEqual(notice.steps.slice(0, 7).map((step) => step.slice(0, 3)), ['제1호', '제2호', '제3호', '제4호', '제5호', '제6호', '제7호'])
  for (const item of ['법정손해배상', '제3~6호', '긴급조치', '30일 이상']) assert.ok(notice.steps.some((step) => step.includes(item)))
  assert.equal(find(sample, 'possibleNotice').deadlineKst, null)
})

test('신고는 1천 명 경계 및 세 가지 독립 요건을 판단하고 카드·계좌번호만으로 발동하지 않는다', () => {
  const below = find(confirmedOnly({ cardAccount: true }), 'breachReport')
  assert.equal(below.status, 'notRequired')
  assert.equal(below.deadlineKst, null)
  assert.match(below.reason, /카드·계좌번호/)
  for (const trigger of [{ affectedSubjects: 1000 }, { sensitive: true }, { uniqueId: true }, { externalIllegalAccess: true }]) {
    const report = find(confirmedOnly(trigger), 'breachReport')
    assert.equal(report.status, 'required')
    assert.equal(report.deadlineKst, '2027-01-03T23:30:00+09:00')
    for (const item of ['제3~5호', '사유 해소 즉시', '현저히 낮아지면']) assert.ok(report.steps.some((step) => step.includes(item)))
    assert.ok(!report.steps.some((step) => step.includes('긴급조치')))
  }
  assert.equal(find(confirmedOnly({ affectedSubjects: null, cardAccount: true }), 'breachReport').status, 'verify')
  assert.equal(find(confirmedOnly({ affectedSubjects: undefined, externalIllegalAccess: true }), 'breachReport').status, 'required')
})

test('법정 가능성의 두 경우와 일반 의심을 구분하고 가능성만으로 신고를 부과하지 않는다', () => {
  for (const possibilityGround of ['unlawfulAccessUnidentified', 'otherSubjectsAtRisk'] as const) {
    const possible = possibleOnly({ possibilityGround })
    const notice = find(possible, 'possibleNotice')
    assert.equal(notice.status, 'required')
    assert.equal(notice.deadlineKst, '2027-01-03T23:30:00+09:00')
    for (const item of ['추가로', '유출되지 않았음', '천재지변', '30일 이상']) assert.ok(notice.steps.some((step) => step.includes(item)))
    assert.ok(!notice.steps.some((step) => step.includes('긴급조치')))
  }
  // 제1호(불법접근·대상 특정 곤란)는 확인된 유출이 없으므로 확정 통지·신고 대상이 아니다.
  const unidentified = possibleOnly({ possibilityGround: 'unlawfulAccessUnidentified' })
  assert.equal(find(unidentified, 'confirmedNotice').deadlineKst, null)
  assert.equal(find(unidentified, 'breachReport').status, 'notRequired')
  assert.equal(find(possibleOnly({ possibilityGround: 'neither' }), 'possibleNotice').deadlineKst, null)
  assert.equal(find(possibleOnly(), 'possibleNotice').status, 'verify')
  assert.match(renderIncident(calculateIncident(possibleOnly())), /해당할 경우 일반 기한 · 2027-01-03T23:30:00\+09:00 \(KST\)/)
})

test('일부 확정과 나머지 가능성이 섞인 사고는 두 집단을 각각 판정한다', () => {
  const mixed: IncidentInput = {
    confirmed: { learnedAt: '2026-12-01T16:00', affectedSubjects: 1000 },
    possible: { learnedAt: '2026-12-01T18:00', possibilityGround: 'otherSubjectsAtRisk' },
  }
  const report = find(mixed, 'breachReport')
  assert.equal(report.status, 'required')
  assert.equal(report.deadlineKst, '2026-12-04T16:00:00+09:00')
  assert.match(report.reason, /정보주체 1천 명 이상/)
  assert.equal(find(mixed, 'confirmedNotice').status, 'required')
  assert.equal(find(mixed, 'confirmedNotice').deadlineKst, '2026-12-04T16:00:00+09:00')
  const possible = find(mixed, 'possibleNotice')
  assert.equal(possible.status, 'required')
  assert.equal(possible.deadlineKst, '2026-12-04T18:00:00+09:00')
  const text = renderIncident(calculateIncident(mixed))
  assert.match(text, /## 개인정보보호위원회 또는 한국인터넷진흥원에 유출등 신고 · 대상/)
  assert.match(text, /유출등을 확인한 시각 · 2026-12-01T16:00:00\+09:00 \(KST\)/)
  assert.match(text, /유출등 가능성을 안 시각 · 2026-12-01T18:00:00\+09:00 \(KST\)/)
  // 같은 시각을 알았어도 확정 1천 명이 있으면 신고 대상이다.
  assert.equal(find({ ...mixed, possible: { learnedAt: '2026-12-01T16:00' } }, 'breachReport').status, 'required')
})

test('침해사고는 유출 확인과 독립적으로 판정하고 자체 인지 시각에서 24시간을 계산한다', () => {
  const earlier = confirmedOnly({ learnedAt: '2026-12-01T16:00' }, { networkIncident: true, networkLearnedAt: '2026-12-01T08:00' })
  const network = find(earlier, 'networkReport')
  assert.equal(network.status, 'required')
  assert.equal(network.deadlineKst, '2026-12-02T08:00:00+09:00')
  assert.match(renderIncident(calculateIncident(earlier)), /침해사고 인지 기준 시각 · 2026-12-01T08:00:00\+09:00 \(KST\)/)
  assert.equal(find(possibleOnly({}, { networkIncident: true, networkLearnedAt: '2026-12-30T23:15Z' }), 'networkReport').deadlineKst, '2027-01-01T08:15:00+09:00')
  assert.equal(find(confirmedOnly({}, { networkIncident: true }), 'networkReport').deadlineKst, '2027-01-01T23:30:00+09:00')
  // 별도 시각이 없으면 먼저 안 시각을 기준으로 한다.
  const both: IncidentInput = { confirmed: { learnedAt: '2026-12-01T16:00' }, possible: { learnedAt: '2026-12-01T10:00' }, onlineService: true, networkIncident: true }
  assert.equal(find(both, 'networkReport').deadlineKst, '2026-12-02T10:00:00+09:00')
  assert.equal(find(confirmedOnly({}, { networkIncident: true, onlineService: null }), 'networkReport').status, 'verify')
  assert.equal(find(confirmedOnly({}, { networkIncident: null, onlineService: false }), 'networkReport').deadlineKst, null)
  assert.equal(find(confirmedOnly({}, { networkIncident: false, onlineService: null }), 'networkReport').deadlineKst, null)
})

test('시차와 윤일을 반영하고 잘못된 직접 입력은 한국어 항목명으로 거부한다', () => {
  for (const learnedAt of ['2028-02-28T23:15:00.123+09:00', '2028-02-28T14:15:00.123Z', '2028-02-28T09:15:00.123-05:00']) {
    assert.equal(find(confirmedOnly({ learnedAt }), 'confirmedNotice').deadlineKst, '2028-03-02T23:15:00.123+09:00')
  }
  for (const learnedAt of ['2027-02-29T10:15', '2026-11-30', '2026-11-30T24:30', 'invalid']) {
    assert.throws(() => calculateIncident(confirmedOnly({ learnedAt })), (e: unknown) =>
      e instanceof InputError && /인지 일시\(--at\)/.test(e.message) && !/learnedAt/.test(e.message))
  }
  for (const affectedSubjects of [-1, 2.5, Infinity]) {
    assert.throws(() => calculateIncident(confirmedOnly({ affectedSubjects })), (e: unknown) =>
      e instanceof InputError && /확인된 정보주체 수\(--subjects\)는 0 이상의 정수/.test(e.message) && !/affectedSubjects/.test(e.message))
  }
  assert.throws(() => calculateIncident({ onlineService: true }), InputError)
})

test('CLI·HTTP 문자열 입력을 해석한다', () => {
  const blankSubjects = (subjects: string) => parseIncidentInput({ at: '2026-12-01T15:00', subjects, sensitive: false, unique: false, external: false })
  for (const subjects of ['', '   ']) {
    const input = blankSubjects(subjects)
    assert.equal(input.confirmed?.affectedSubjects, undefined)
    const report = find(input, 'breachReport')
    assert.equal(report.status, 'verify')
    assert.match(report.reason, /정보주체 1천 명 이상/)
  }
  assert.equal(parseIncidentInput({ at: '2026-12-01T15:00', subjects: ' 1,500 ' }).confirmed?.affectedSubjects, 1500)
  assert.equal(parseIncidentInput({ at: '2026-12-01T15:00', subjects: 1200 }).confirmed?.affectedSubjects, 1200)
  assert.equal(find(parseIncidentInput({ at: '2026-12-01 15:00', subjects: '1,000' }), 'breachReport').deadlineKst, '2026-12-04T15:00:00+09:00')

  const mixed = parseIncidentInput({
    at: '2026-12-01T16:00', subjects: '1000', possibleAt: '2026-12-01T16:00', ground: 'otherSubjectsAtRisk',
    online: 'true', network: true, networkAt: '2026-12-01T08:00', sensitive: 'false',
  })
  assert.equal(mixed.confirmed?.sensitive, false)
  assert.equal(mixed.possible?.possibilityGround, 'otherSubjectsAtRisk')
  assert.equal(find(mixed, 'breachReport').status, 'required')
  assert.equal(find(mixed, 'breachReport').deadlineKst, '2026-12-04T16:00:00+09:00')
  assert.equal(find(mixed, 'possibleNotice').status, 'required')
  assert.equal(find(mixed, 'networkReport').deadlineKst, '2026-12-02T08:00:00+09:00')

  const possible = parseIncidentInput({ possibleAt: '2026-12-01T15:00', ground: '' })
  assert.equal(possible.confirmed, undefined)
  assert.equal(find(possible, 'possibleNotice').status, 'verify')
  assert.equal(parseIncidentInput({ at: '2026-12-01T15:00', sensitive: '' }).confirmed?.sensitive, undefined)
})

test('잘못된 문자열 입력은 사용자에게 보이는 항목명으로 한 번에 알린다', () => {
  const message = (raw: Parameters<typeof parseIncidentInput>[0]): string => {
    try { parseIncidentInput(raw) } catch (e) {
      assert.ok(e instanceof InputError)
      return e.message
    }
    assert.fail('입력 오류가 나야 합니다')
  }
  const both = message({ at: 'wrong', subjects: '-1' })
  assert.match(both, /인지 일시\(--at\)를 YYYY-MM-DDTHH:MM 형식으로/)
  assert.match(both, /확인된 정보주체 수\(--subjects\)는 0 이상의 정수/)
  assert.doesNotMatch(both, /learnedAt|affectedSubjects|RangeError/)
  for (const subjects of ['1.5', 'abc', '1,50', '12,3456']) assert.match(message({ at: '2026-12-01T15:00', subjects }), /--subjects/)
  assert.match(message({}), /--at.*--possible-at|--possible-at.*--at/)
  assert.match(message({ possibleAt: '2026-12-01T15:00', subjects: '10' }), /--subjects.*--at/)
  assert.match(message({ at: '2026-12-01T15:00', ground: 'neither' }), /--ground.*--possible-at/)
  assert.match(message({ possibleAt: '2026-12-01T15:00', ground: 'maybe' }), /가능성 사유\(--ground\)/)
  assert.match(message({ possibleAt: 'x' }), /가능성 인지 일시\(--possible-at\)/)
  assert.match(message({ at: '2026-12-01T15:00', networkAt: '2026-13-01T00:00' }), /침해사고 인지 일시\(--network-at\)/)
  assert.match(message({ at: '2026-12-01T15:00', sensitive: 'maybe' }), /민감정보\(--sensitive\)/)
})

test('일부 유출 확인을 전제하는 가능성 사유(시행령 제39조의2①2)만 있으면 확정 통지·신고를 해당 없음으로 판정하지 않는다', () => {
  for (const input of [
    possibleOnly({ possibilityGround: 'otherSubjectsAtRisk' }),
    parseIncidentInput({ possibleAt: '2026-12-31T23:30', ground: 'otherSubjectsAtRisk' }),
  ]) {
    for (const id of ['confirmedNotice', 'breachReport'] as const) {
      const item = find(input, id)
      assert.equal(item.status, 'verify', id)
      assert.match(item.reason, /제39조의2①\s?제?2호/)
      assert.match(item.reason, /--at/)
      assert.match(item.reason, /--subjects/)
      assert.equal(item.deadlineKst, '2027-01-03T23:30:00+09:00')
    }
    const text = renderIncident(calculateIncident(input))
    assert.match(text, /## 유출등이 확인된 정보주체에게 통지 · 확인 필요/)
    assert.match(text, /## 개인정보보호위원회 또는 한국인터넷진흥원에 유출등 신고 · 확인 필요/)
    assert.doesNotMatch(text, /통지 · 해당 없음|유출등 신고 · 해당 없음/)
  }
})

test('HTTP 본문처럼 형식이 다른 값도 영어 검증 메시지 없이 한국어 항목명으로 거부한다', () => {
  const message = (raw: unknown): string => {
    try { parseIncidentInput(raw as Parameters<typeof parseIncidentInput>[0]) } catch (e) {
      assert.ok(e instanceof InputError, String(e))
      assert.doesNotMatch(e.message, /Invalid|expected|received|Too big|string|number/i)
      return e.message
    }
    assert.fail('입력 오류가 나야 합니다')
  }
  // null은 모름으로 받아들인다.
  const nulls = parseIncidentInput({ at: '2026-12-01T15:00', subjects: null, ground: null, sensitive: null, possibleAt: null, networkAt: null, online: null })
  assert.equal(nulls.confirmed?.affectedSubjects, undefined)
  assert.equal(nulls.possible, undefined)
  assert.equal(find(parseIncidentInput({ at: '2026-12-01T15:00', subjects: '1000', sensitive: '   true   ' }), 'breachReport').status, 'required')
  assert.equal(parseIncidentInput({ at: '2026-12-01T15:00', subjects: '1,000,000,000,000' }).confirmed?.affectedSubjects, 1_000_000_000_000)

  const long = 'x'.repeat(41)
  assert.match(message({ at: 202612011500 }), /인지 일시\(--at\)/)
  assert.match(message({ at: ' '.repeat(41) }), /인지 일시\(--at\)/)
  assert.match(message({ at: '2026-12-01T15:00' + ' '.repeat(30) + 'x' }), /인지 일시\(--at\)/)
  // 40자를 넘는 문자열은 앞뒤 공백을 빼면 맞는 값이어도 거부한다(HTTP 본문 상한과 같다).
  assert.match(message({ at: ' '.repeat(30) + '2026-12-01T15:00' }), /인지 일시\(--at\)/)
  assert.match(message({ at: '2026-12-01T15:00', subjects: ' '.repeat(40) + '1000' }), /확인된 정보주체 수\(--subjects\)/)
  assert.match(message({ at: '2026-12-01T15:00', online: ' '.repeat(40) + 'true' }), /정보통신서비스 제공 여부\(--online\)/)
  assert.match(message({ possibleAt: true }), /가능성 인지 일시\(--possible-at\)/)
  assert.match(message({ at: '2026-12-01T15:00', networkAt: long }), /침해사고 인지 일시\(--network-at\)/)
  assert.match(message({ possibleAt: '2026-12-01T15:00', ground: 1 }), /가능성 사유\(--ground\)/)
  assert.match(message({ possibleAt: '2026-12-01T15:00', ground: long }), /가능성 사유\(--ground\)/)
  assert.match(message({ possibleAt: '2026-12-01T15:00', ground: ' '.repeat(25) + 'otherSubjectsAtRisk' }), /가능성 사유\(--ground\)/)
  assert.match(message({ possibleAt: '2026-12-01T15:00', ground: 'other' }), /가능성 사유\(--ground\)/)
  for (const subjects of [-1, 1.5, '1'.repeat(41), ' '.repeat(41), true, {}, []]) assert.match(message({ at: '2026-12-01T15:00', subjects }), /확인된 정보주체 수\(--subjects\)/)
  for (const sensitive of [0, 1, 2, long, ' '.repeat(41), {}, []]) assert.match(message({ at: '2026-12-01T15:00', sensitive }), /민감정보\(--sensitive\)/)
  for (const raw of [null, 'text', 3, []]) assert.match(message(raw), /--at.*--possible-at|유출 대응 입력/)
})
