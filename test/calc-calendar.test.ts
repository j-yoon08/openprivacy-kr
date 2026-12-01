import assert from 'node:assert/strict'
import { unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { calendar, renderCalendar, toIcs, workspaceCalendar } from '../src/calc/calendar.ts'
import type { Answer, WorkspaceData } from '../src/workspace.ts'
import { catalog, setup, workspace } from './helpers.ts'

function data(): Pick<WorkspaceData, 'profile' | 'evidence' | 'answers'> {
  return { profile: { facts: {}, targets: ['pipa', 'ismsp', 'iso'] }, answers: {}, evidence: [] }
}

function answer(value: Answer['value'], at = '2024-01-31T02:00:00Z'): Answer {
  return { value, at, owner: '', note: '', due: '' }
}

test('짧은 조직 주기와 적용 상한 중 빠른 날짜를 쓰고 월말·윤년을 보정한다', () => {
  const ws = data()
  ws.profile.facts = { publicSystem: true, subjects: 1000000, foreignOnly: true, agentOrdered: true }
  ws.answers = {
    'acc-review': answer(9), 'gov-internal-plan-review': answer(1),
    'prv-notice': answer(12), 'gov-domestic-agent-cycle': answer(12, '2024-02-29T10:00:00Z'),
    'ops-backup': answer('yes'), 'ppl-training': answer('yes'), 'gov-cpo-report-months': answer(6),
    'prv-rights-days': answer(10), 'log-retention': answer(12),
  }
  const result = calendar(catalog, ws, '2024-07-31')
  const periodic = new Map(result.events.filter(e => e.kind === 'periodic').map(e => [e.id, e]))
  // 적용 상한(6개월)을 넘는 조직 주기는 상한으로 바꿔 일정을 만들지 않고 미충족으로 표시한다.
  assert.equal(periodic.get('acc-review')?.date, '2024-07-31')
  assert.equal(periodic.get('acc-review')?.overdue, true)
  assert.match(periodic.get('acc-review')!.title, /^이행 확인 필요/)
  assert.match(periodic.get('acc-review')!.basis, /입력 9개월이 기준 6개월.*제16조④/)
  assert.equal(periodic.get('gov-internal-plan-review')?.date, '2024-02-29')
  assert.equal(periodic.get('gov-internal-plan-review')?.overdue, true)
  assert.equal(periodic.get('prv-notice')?.date, '2025-01-31')
  assert.ok(periodic.get('prv-notice')!.basis.includes(catalog.obligations.find(o => o.id === 'usage-notice')!.basis))
  assert.equal(periodic.get('gov-domestic-agent-cycle')?.date, '2025-02-28')
  assert.match(periodic.get('ops-backup')!.basis, /권장.*횟수를 정하지 않습니다/)
  assert.match(periodic.get('ppl-training')!.basis, /정기 교육.*횟수는 정하지 않습니다/)
  for (const id of ['gov-cpo-report-months', 'prv-rights-days', 'log-retention']) assert.ok(!periodic.has(id))
  const dates = result.events.map(e => e.date)
  assert.deepEqual(dates, [...dates].sort())
})

test('일 단위 반복 규칙은 접수일로부터의 처리 기한과 구별한다', () => {
  const original = catalog.checks.find(c => c.id === 'acc-review')!
  const check = { ...original, unit: '일', rules: [{ lte: 3, basis: '예시 조직 주기' }] }
  const ws = data()
  ws.answers = { 'acc-review': answer(2, '2024-02-28T02:00:00Z') }
  const { events } = calendar({ ...catalog, checks: [check] }, ws, '2024-03-01')
  assert.equal(events.find(e => e.kind === 'periodic')?.date, '2024-03-01')
})

test('답변 재확인은 한국 날짜 기준 1년, 증적은 수집일부터 지정 일수까지 유효하다', () => {
  const ws = data()
  ws.answers = { 'ppl-training': answer('yes', '2024-02-28T15:00:00Z') }
  ws.evidence = [{ id: 'sample', title: '예시 교육 기록', owner: '', checks: ['ppl-training'], collectedOn: '2024-02-29', validDays: 365 }]
  for (const [day, late] of [['2025-02-28', false], ['2025-03-01', true]] as const) {
    const result = calendar(catalog, ws, day)
    for (const kind of ['evidence', 'reconfirm']) {
      const event = result.events.find(e => e.kind === kind)
      assert.equal(event?.date, '2025-02-28')
      assert.equal(event?.overdue, late)
    }
  }
})

test('최근 수행 증적이 답변일보다 우선하며 만료·만료 임박·유효 상태 모두 수행일을 보존한다', () => {
  const ws = workspace()
  ws.save('profile', { targets: ['ismsp'], facts: { publicSystem: true } })
  ws.save('answers', { 'acc-review': { value: 1 } })
  const meta = { title: '예시 점검', owner: '', checks: ['acc-review', 'ppl-training'], validDays: 40 }
  const file = { name: 'sample.txt', bytes: Buffer.from('예시 점검 기록') }
  const latest = ws.addEvidence({ ...meta, collectedOn: '2024-02-29' }, file)
  ws.addEvidence({ ...meta, collectedOn: '2024-02-01' }, file)
  ws.addEvidence({ ...meta, checks: ['gov-audit'], collectedOn: '2024-03-10' }, file)
  const missing = ws.addEvidence({ ...meta, collectedOn: '2024-03-03' }, file)
  const modified = ws.addEvidence({ ...meta, collectedOn: '2024-03-05' }, file)
  unlinkSync(join(ws.dir, 'evidence', missing.file!))
  writeFileSync(join(ws.dir, 'evidence', modified.file!), '변경한 예시')
  for (const [day, state] of [['2024-03-08', 'valid'], ['2024-03-20', 'expiring'], ['2024-05-01', 'expired']] as const) {
    assert.equal(ws.evidenceState(latest, day).state, state)
    const { events } = workspaceCalendar(ws, day)
    for (const [id, due] of [['acc-review', '2024-03-29'], ['ppl-training', '2025-02-28']] as const) {
      const event = events.find(e => e.kind === 'periodic' && e.id === id)
      assert.equal(event?.date, due)
      assert.ok(event.basis.includes(`최근 수행 증적 ${latest.id} 수집일 2024-02-29 기준`))
    }
  }
})

test('사용할 수행 증적이 없을 때만 한국 시간 답변일을 기준으로 추정한다', () => {
  const ws = data()
  ws.answers = { 'ppl-training': answer('yes', '2024-03-30T15:00:00Z') }
  const base = { title: '예시 기록', owner: '', checks: ['ppl-training'], collectedOn: '2024-04-15', validDays: 365 }
  ws.evidence = [
    { ...base, id: 'missing', file: 'missing.txt' }, { ...base, id: 'modified', file: 'modified.txt' },
    { ...base, id: 'other', checks: ['ops-backup'] },
  ]
  const states = new Map([['missing', 'missing'], ['modified', 'modified']] as const)
  const result = calendar(catalog, ws, '2024-05-01', states)
  const periodic = result.events.find(e => e.kind === 'periodic' && e.id === 'ppl-training')
  assert.equal(periodic?.date, '2025-03-31')
  assert.ok(periodic.basis.includes('답변일 기준 추정(수행일 증적 없음)'))
  ws.evidence.push({ ...base, id: 'training-link', link: 'https://example.org/training' })
  const updated = calendar(catalog, ws, '2024-05-01', states)
  assert.equal(updated.events.find(e => e.kind === 'periodic' && e.id === 'ppl-training')?.date, '2025-04-15')
  assert.equal(updated.events.find(e => e.kind === 'reconfirm' && e.id === 'ppl-training')?.date, '2025-03-31')
})

test('적용 불명·미이행·잘못된 시각으로 날짜를 만들지 않고 제외한 점검은 생략한다', () => {
  const ws = data()
  ws.profile.facts = { foreignOnly: false }
  ws.answers = {
    'acc-review': answer(12), 'ppl-training': answer('no'), 'ops-backup': answer('partial'),
    'ops-restore': { ...answer('na'), note: '예시 제외 사유' }, 'gov-domestic-agent-cycle': answer(12),
    'gov-audit': answer('yes', '2025-02-30T00:00:00Z'), 'gov-flow-review': answer('yes', '잘못된 시각'),
    'gov-policy-review': answer(undefined), 'inc-public-pentest': answer('yes'),
  }
  const { events, unscheduled } = calendar(catalog, ws, '2026-01-01')
  // 미이행·일부 답변은 다음 일정 대신 기한 지난 이행 확인 항목이 된다.
  const periodic = events.filter(e => e.kind === 'periodic')
  assert.deepEqual(periodic.map(e => [e.id, e.date, e.overdue]), [['ops-backup', '2026-01-01', true], ['ppl-training', '2026-01-01', true]])
  for (const id of ['acc-review', 'inc-public-pentest', 'gov-audit', 'gov-flow-review', 'gov-policy-review']) {
    assert.ok(unscheduled.some(u => u.id === id))
  }
  for (const id of ['gov-domestic-agent-cycle', 'ops-restore']) {
    assert.ok(!unscheduled.some(u => u.id === id) && !events.some(e => e.id === id))
  }
  ws.profile.facts.publicSystem = false
  assert.match(calendar(catalog, ws).events.find(e => e.id === 'acc-review' && e.kind === 'periodic')!.basis, /권장 상한/)
  ws.profile.targets = ['pipa']
  assert.ok(!calendar(catalog, ws).events.some(e => e.id === 'acc-review'))
})

test('주시 목록의 시행일과 입법예고안 기한을 구분하고 과거 발표일은 제외한다', () => {
  const result = calendar(catalog, data(), '2027-03-09')
  const fixed = result.events.filter(e => e.kind === 'watch')
  assert.deepEqual(fixed.map(e => e.date), ['2027-01-01', '2027-02-20', '2027-03-09', '2027-07-01', '2028-12-31'])
  assert.deepEqual(fixed.map(e => e.overdue), [true, true, false, false, false])
  assert.match(fixed.at(-1)!.title, /입법예고안.*확정 전/)
  assert.match(renderCalendar(result), /2027-03-09 \| 오늘/)
  assert.match(renderCalendar(result), /2027-01-01 \| 경과/)
})

test('iCalendar 종일 일정의 필수 필드, CRLF, UTF-8 접기와 TEXT 이스케이프를 검증한다', () => {
  const ws = data()
  const title = '📅한글'.repeat(16) + '쉼표,역슬래시\\세미콜론;\r\n다음\r줄\n끝\x00'
  ws.evidence = [{ id: '예시', title, owner: '', checks: ['ops-backup'], collectedOn: '2024-02-28', validDays: 1 }]
  const result = calendar(catalog, ws, '2024-02-29')
  const stamp = new Date('2024-02-27T10:11:12.123Z')
  const exported = toIcs(result, stamp)
  assert.ok(exported.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:'))
  assert.ok(exported.endsWith('END:VCALENDAR\r\n'))
  assert.ok(!/[\r\n]/.test(exported.replaceAll('\r\n', '')))
  assert.ok(exported.includes('\r\n '))
  for (const line of exported.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75)
  const unfolded = exported.replaceAll('\r\n ', '')
  assert.ok(unfolded.includes('SUMMARY:증적 만료 · ' + '📅한글'.repeat(16) + '쉼표\\,역슬래시\\\\세미콜론\\;\\n다음\\n줄\\n끝\r\n'))
  assert.ok(unfolded.includes('DTSTART;VALUE=DATE:20240229\r\n'))
  const blocks = Array.from(unfolded.matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT\r\n/g), m => m[1]!)
  assert.equal(blocks.length, result.events.length)
  for (const block of blocks) {
    assert.match(block, /^DTSTAMP:20240227T101112Z\r$/m)
    assert.match(block, /^DTSTART;VALUE=DATE:\d{8}\r$/m)
    assert.match(block, /^UID:[^\s]+\r$/m)
  }
  const uids = blocks.map(b => /^UID:(.+)\r$/m.exec(b)![1])
  assert.equal(new Set(uids).size, result.events.length)
  assert.equal(toIcs(result, stamp), exported)
  assert.notEqual(toIcs(result, stamp, '예시 조직'), exported)
})

test('미이행·일부 답변과 기준을 넘는 주기는 미래 일정 대신 이행 확인 필요로 표시한다', () => {
  const ws = data()
  ws.profile.facts = { subjects: 1000000 }
  ws.answers = {
    'ppl-training': { ...answer('no', '2026-12-01T00:00:00Z'), note: '올해 교육 미실시' },
    'ops-backup': answer('partial', '2026-11-01T00:00:00Z'),
    'gov-internal-plan-review': answer(18, '2026-11-20T00:00:00Z'),
  }
  ws.evidence = [{ id: 'BACKUP', title: '백업 수행 기록', owner: '', checks: ['ops-backup'], collectedOn: '2026-11-01', validDays: 365 }]
  const result = calendar(catalog, ws, '2026-12-01')
  for (const id of ['ppl-training', 'ops-backup', 'gov-internal-plan-review']) {
    const periodic = result.events.filter(e => e.kind === 'periodic' && e.id === id)
    assert.equal(periodic.length, 1, id)
    assert.equal(periodic[0]!.date, '2026-12-01', id)
    assert.equal(periodic[0]!.overdue, true, id)
    assert.match(periodic[0]!.title, /^이행 확인 필요 · /, id)
  }
  const byId = (id: string) => result.events.find(e => e.kind === 'periodic' && e.id === id)!
  assert.match(byId('ppl-training').basis, /미이행/)
  assert.match(byId('ops-backup').basis, /일부/)
  assert.match(byId('gov-internal-plan-review').basis, /입력 18개월.*12개월/)
  assert.match(byId('gov-internal-plan-review').basis, /제4조④/)
  assert.match(renderCalendar(result), /2026-12-01 \| 기한 지남 \| 이행 확인 필요 · /)
})

test('계획 문서는 수행 증적으로 쓰지 않고 미실시 답변의 증적은 무시한다', () => {
  const ws = data()
  const plan = { id: 'PLAN', title: '2027년 임직원 교육 계획안', owner: '', checks: ['ppl-training', 'ppl-training-plan'], collectedOn: '2026-12-01', validDays: 365 }
  ws.answers = { 'ppl-training': answer('no', '2026-12-01T00:00:00Z') }
  ws.evidence = [plan]
  const refused = calendar(catalog, ws, '2026-12-01').events.filter(e => e.kind === 'periodic' && e.id === 'ppl-training')
  assert.deepEqual(refused.map(e => [e.date, e.overdue]), [['2026-12-01', true]])
  assert.ok(!refused[0]!.basis.includes('PLAN'))

  ws.answers = { 'ppl-training': answer('yes', '2026-12-01T00:00:00Z'), 'ppl-training-plan': answer('yes', '2026-12-01T00:00:00Z') }
  const planOnly = calendar(catalog, ws, '2026-12-01')
  assert.ok(!planOnly.events.some(e => e.kind === 'periodic' && e.id === 'ppl-training'))
  assert.match(planOnly.unscheduled.find(u => u.id === 'ppl-training')!.reason, /계획/)
  // 계획 수립 자체가 의무인 점검은 계획서가 수행 증적이다.
  assert.equal(planOnly.events.find(e => e.kind === 'periodic' && e.id === 'ppl-training-plan')?.date, '2027-12-01')

  ws.evidence = [plan, { id: 'DONE', title: '2026년 교육 결과 보고', owner: '', checks: ['ppl-training'], collectedOn: '2026-03-10', validDays: 365 }]
  const done = calendar(catalog, ws, '2026-12-01').events.find(e => e.kind === 'periodic' && e.id === 'ppl-training')!
  assert.equal(done.date, '2027-03-10')
  assert.match(done.basis, /최근 수행 증적 DONE 수집일 2026-03-10/)
})

test('같은 의무를 묻는 수준 점검과 주기 점검은 일정 하나로 합친다', () => {
  const ws = data()
  ws.profile.facts = { publicSystem: true, foreignOnly: true, domesticSubjects: 2000000, subjects: 2000000 }
  const pairs = [['gov-risk-method', 'gov-risk-cycle'], ['gov-audit', 'gov-audit-cycle'], ['gov-domestic-agent', 'gov-domestic-agent-cycle'],
    ['inc-drill', 'inc-drill-cycle'], ['inc-public-pentest', 'pub-pentest-cycle'], ['pub-access', 'acc-review'], ['pub-vuln', 'inc-vuln']]
  for (const [level, numeric] of pairs) {
    ws.answers[level!] = answer('yes', '2027-11-01T00:00:00Z')
    ws.answers[numeric!] = answer(numeric === 'acc-review' ? 6 : 12, '2027-11-01T00:00:00Z')
  }
  const { events, unscheduled } = calendar(catalog, ws, '2027-12-01')
  for (const pair of pairs) {
    const periodic = events.filter(e => e.kind === 'periodic' && pair.includes(e.id))
    assert.equal(periodic.length, 1, pair.join('+'))
    assert.ok(!unscheduled.some(u => pair.includes(u.id)), pair.join('+'))
  }
  // 둘 중 더 이른 날짜(반기 점검)를 쓴다.
  assert.equal(events.find(e => e.kind === 'periodic' && (e.id === 'pub-access' || e.id === 'acc-review'))?.date, '2028-05-01')

  const empty = data()
  empty.profile.facts = { publicSystem: true }
  const pending = calendar(catalog, empty, '2027-12-01').unscheduled
  assert.equal(pending.filter(u => u.id === 'gov-audit' || u.id === 'gov-audit-cycle').length, 1)
  assert.equal(pending.filter(u => u.id === 'pub-access' || u.id === 'acc-review').length, 1)
})

test('없거나 변경된 증적 파일은 만료 예정 대신 증적 파일 확인 필요로 표시한다', () => {
  const ws = data()
  const base = { title: '예시 기록', owner: '', checks: ['ops-backup'], collectedOn: '2026-11-01', validDays: 365 }
  ws.evidence = [{ ...base, id: 'gone', file: 'gone.txt' }, { ...base, id: 'changed', file: 'changed.txt' }, { ...base, id: 'ok', file: 'ok.txt' }]
  const states = new Map([['gone', 'missing'], ['changed', 'modified'], ['ok', 'valid']] as const)
  const result = calendar(catalog, ws, '2026-12-01', states)
  const evidence = result.events.filter(e => e.kind === 'evidence')
  assert.deepEqual(evidence.filter(e => e.title.startsWith('증적 만료')).map(e => e.id), ['ok'])
  for (const id of ['gone', 'changed']) {
    const event = evidence.find(e => e.id === id)!
    assert.match(event.title, /^증적 파일 확인 필요 · /)
    assert.equal(event.overdue, true)
    assert.equal(event.date, '2026-12-01')
  }
  assert.match(evidence.find(e => e.id === 'gone')!.basis, /파일이 없습니다/)
  assert.match(evidence.find(e => e.id === 'changed')!.basis, /변경/)
  assert.ok(!/만료 예정|예정 \| 증적 만료 · 예시 기록 \| 수집일 2026-11-01부터 365일.*gone/.test(renderCalendar(result)))
})

test('작업공간마다 다른 ICS UID를 쓰고 같은 작업공간 재수출에서는 유지한다', () => {
  const make = () => {
    const ws = workspace()
    ws.save('evidence', [{ id: 'EV-ntp', title: 'NTP 기록', owner: '', checks: ['log-time'], collectedOn: '2026-11-01', validDays: 365 }])
    return ws
  }
  const uids = (text: string) => Array.from(text.replaceAll('\r\n ', '').matchAll(/^UID:(.+)\r$/gm), m => m[1])
  const stamp = new Date('2026-12-01T00:00:00Z')
  const a = make(), b = make()
  const first = uids(toIcs(workspaceCalendar(a, '2026-12-01'), stamp))
  assert.ok(first.length > 0)
  assert.deepEqual(uids(toIcs(workspaceCalendar(a, '2026-12-01'), stamp)), first)
  const other = uids(toIcs(workspaceCalendar(b, '2026-12-01'), stamp))
  assert.equal(other.length, first.length)
  for (const uid of other) assert.ok(!first.includes(uid))
})

test('0이 자동·즉시를 뜻하는 점검(zeroPasses)은 0으로 답하면 정기 일정이나 미정 항목을 만들지 않는다', () => {
  const { ws } = setup({}, { 'ops-malware-update-days': { value: 0 } })
  const r = calendar(catalog, ws.load(), '2026-12-01', new Map())
  const hits = [...r.events, ...r.unscheduled].filter((e) => JSON.stringify(e).includes('악성프로그램') && !JSON.stringify(e).includes('답변 재확인'))
  assert.deepEqual(hits, [])
})

const allFacts = { publicSystem: true, foreignOnly: true, domesticSubjects: 2000000, subjects: 2000000, agentOrdered: true }
const periodicIds = ['gov-domestic-agent', 'pub-access', 'inc-public-pentest', 'pub-vuln', 'ppl-training', 'ops-backup', 'ops-restore', 'dr-test']
const isPeriodic = (c: (typeof catalog.checks)[number]) =>
  (c.type === 'number' && /주기/.test(c.need) && (c.unit === '개월' || c.unit === '일'))
  || (c.type === 'level' && (periodicIds.includes(c.id) || /연\s*1회|연간 .*계획/.test(c.need)))

test('카탈로그가 권장하는 정기 점검 수행 증적 이름은 계획 문서로 거부하지 않는다', () => {
  // 순수 계획서만 계획 문서다. 계획 수립이 의무인 점검(-plan)은 계획서가 수행 증적이다.
  const purePlans = new Set(['내부감사 계획서', '모의훈련 계획서', '연간 교육계획'])
  let tried = 0
  for (const check of catalog.checks.filter(isPeriodic)) {
    for (const title of check.evidence) {
      const ws = data()
      ws.profile.facts = { ...allFacts }
      const value = check.type === 'level' ? 'yes' : check.id === 'acc-review' ? 6 : check.unit === '일' ? 1 : 12
      ws.answers = { [check.id]: answer(value, '2026-11-01T00:00:00Z') }
      ws.evidence = [{ id: 'EV', title, owner: '', checks: [check.id], collectedOn: '2026-11-01', validDays: 365 }]
      const result = calendar(catalog, ws, '2026-12-01')
      const ids = [check.id, ...result.events.filter(e => e.kind === 'periodic').map(e => e.id)]
      const event = result.events.find(e => e.kind === 'periodic' && ids.includes(e.id) && e.basis.includes('최근 수행 증적 EV'))
      const refused = result.unscheduled.find(u => /계획 문서/.test(u.reason))
      if (purePlans.has(title) && !check.id.endsWith('-plan')) {
        assert.ok(refused && !event, `${check.id}: ${title}`)
      } else {
        assert.ok(event, `${check.id}: ${title} → ${JSON.stringify(result.unscheduled)}`)
        assert.ok(!refused, `${check.id}: ${title}`)
      }
      tried++
    }
  }
  assert.ok(tried > 40)
})

test('계획이라는 낱말이 있어도 결과·이행·실시 기록은 수행 증적이고 순수 계획서는 계획이다', () => {
  const execution = ['내부 관리계획 이행 점검 결과 보고서', '내부감사 계획·결과 보고서', '연간 교육 계획 및 이행 결과 보고서',
    '국내대리인 업무 계획 이행 점검 결과', '2026년 교육 계획 이행 결과 보고서', '교육 계획에 따른 교육 실시 기록', '교육계획 수행 완료 보고',
    '보호교육 계획 이수 명단', '교육 계획 설명회 참석자 명단', '내부 관리계획 이행 점검']
  const plans = ['연간 교육계획', '모의훈련 계획서', '내부감사 계획서', '2027년 임직원 교육 계획안', '개선 이행계획서', '교육 실시 계획',
    '내부 관리계획 이행 점검 계획서', '연간 교육 계획 보고서', '교육 결과 보고서 초안']
  const run = (title: string) => {
    const ws = data()
    ws.answers = { 'ppl-training': answer('yes', '2026-11-01T00:00:00Z') }
    ws.evidence = [{ id: 'EV', title, owner: '', checks: ['ppl-training'], collectedOn: '2026-10-01', validDays: 365 }]
    return calendar(catalog, ws, '2026-12-01')
  }
  for (const title of execution) {
    const event = run(title).events.find(e => e.kind === 'periodic' && e.id === 'ppl-training')
    assert.equal(event?.date, '2027-10-01', title)
  }
  for (const title of plans) {
    const result = run(title)
    assert.ok(!result.events.some(e => e.kind === 'periodic' && e.id === 'ppl-training'), title)
    assert.match(result.unscheduled.find(u => u.id === 'ppl-training')!.reason, /계획 문서/, title)
  }
})

test('기준을 충족하지 않는 수치 답변(0·음수·적용 미정 규칙 모두 위반)은 이행 확인 필요로 표시한다', () => {
  const overdue = (result: ReturnType<typeof calendar>, ids: string[]) => {
    const periodic = result.events.filter(e => e.kind === 'periodic' && ids.includes(e.id))
    assert.equal(periodic.length, 1, ids.join('+'))
    assert.equal(periodic[0]!.date, '2026-12-01', ids.join('+'))
    assert.equal(periodic[0]!.overdue, true, ids.join('+'))
    assert.match(periodic[0]!.title, /^이행 확인 필요 · /, ids.join('+'))
    assert.ok(!result.unscheduled.some(u => ids.includes(u.id)), ids.join('+'))
    return periodic[0]!
  }
  const ws = data()
  ws.profile.facts = { subjects: 10000 }
  ws.answers = {
    'gov-internal-plan-review': { ...answer(0, '2026-11-01T00:00:00Z'), note: '점검 안 함' },
    'inc-drill-cycle': answer(-1, '2026-11-01T00:00:00Z'),
    'ops-malware-update-days': answer(-1, '2026-11-01T00:00:00Z'),
  }
  const zero = calendar(catalog, ws, '2026-12-01')
  assert.match(overdue(zero, ['gov-internal-plan-review']).basis, /입력 0개월.*미실시/)
  assert.match(overdue(zero, ['inc-drill-cycle', 'inc-drill']).basis, /입력 -1개월/)
  assert.match(overdue(zero, ['ops-malware-update-days']).basis, /입력 -1일/)

  // 공공시스템 여부를 모르면 6개월·12개월 기준 모두 후보이고 18개월·0개월은 둘 다 충족하지 못한다.
  const unknown = data()
  unknown.answers = { 'acc-review': answer(18, '2026-11-01T00:00:00Z'), 'inc-vuln': answer(18, '2026-11-01T00:00:00Z') }
  const unknownResult = calendar(catalog, unknown, '2026-12-01')
  const event = overdue(unknownResult, ['acc-review', 'pub-access'])
  assert.match(event.basis, /입력 18개월.*6개월.*12개월/)
  assert.match(event.basis, /공공시스템/)
  assert.match(event.basis, /적용 기준.*확인/)
  const vulnEvent = overdue(unknownResult, ['inc-vuln', 'pub-vuln'])
  assert.match(vulnEvent.basis, /입력 18개월.*12개월/)
  assert.match(vulnEvent.basis, /공공시스템/)
  assert.match(vulnEvent.basis, /적용 기준.*확인/)

  const unknownZero = data()
  unknownZero.answers = { 'acc-review': answer(0, '2026-11-01T00:00:00Z') }
  const zeroUnknownEvent = overdue(calendar(catalog, unknownZero, '2026-12-01'), ['acc-review', 'pub-access'])
  assert.match(zeroUnknownEvent.basis, /입력 0개월.*미실시.*6개월.*12개월/)
  assert.match(zeroUnknownEvent.basis, /공공시스템/)
  assert.match(zeroUnknownEvent.basis, /적용 기준.*확인/)
})

test('쌍 점검에서 미충족 답변이 충족 답변의 미래 일정보다 우선하고 사유 없는 해당 없음은 수행으로 보지 않는다', () => {
  const ws = data()
  ws.answers = {
    'gov-audit': answer('yes', '2026-11-01T00:00:00Z'), 'gov-audit-cycle': { ...answer(0, '2026-11-01T00:00:00Z'), note: '감사 미실시' },
    'inc-drill': answer('no', '2026-11-01T00:00:00Z'), 'inc-drill-cycle': answer(12, '2026-11-01T00:00:00Z'),
    'ppl-training': answer('na', '2026-11-01T00:00:00Z'), 'ops-backup': { ...answer('na', '2026-11-01T00:00:00Z'), note: '   ' },
    'gov-risk-cycle': answer('na', '2026-11-01T00:00:00Z'), 'gov-risk-method': answer('yes', '2026-11-01T00:00:00Z'),
  }
  ws.evidence = [
    { id: 'AUDIT', title: '내부감사 결과 보고서', owner: '', checks: ['gov-audit'], collectedOn: '2026-11-01', validDays: 365 },
    { id: 'DRILL', title: '모의훈련 결과 보고서', owner: '', checks: ['inc-drill-cycle'], collectedOn: '2026-11-01', validDays: 365 },
    { id: 'EDU', title: '교육 이수 명단', owner: '', checks: ['ppl-training'], collectedOn: '2026-11-01', validDays: 365 },
    { id: 'BAK', title: '복구 시험 결과', owner: '', checks: ['ops-backup'], collectedOn: '2026-11-01', validDays: 365 },
  ]
  const result = calendar(catalog, ws, '2026-12-01')
  for (const [ids, reason] of [[['gov-audit', 'gov-audit-cycle'], /입력 0개월/], [['inc-drill', 'inc-drill-cycle'], /미이행/],
    [['ppl-training'], /해당 없음.*사유/], [['ops-backup'], /해당 없음.*사유/],
    [['gov-risk-method', 'gov-risk-cycle'], /해당 없음.*사유/]] as const) {
    const periodic = result.events.filter(e => e.kind === 'periodic' && (ids as readonly string[]).includes(e.id))
    assert.deepEqual(periodic.map(e => [e.date, e.overdue]), [['2026-12-01', true]], ids.join('+'))
    assert.match(periodic[0]!.title, /^이행 확인 필요 · /)
    assert.match(periodic[0]!.basis, reason)
  }
})
