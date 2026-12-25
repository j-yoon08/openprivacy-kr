import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { root as repoRoot } from '../src/catalog.ts'
import { csv, documentKinds, render, type DocumentKind } from '../src/documents.ts'
import { exportEvidence } from '../src/export.ts'
import { importProwler, mergeFindings, scanGithub, scanRepo, scanWeb, visibleText } from '../src/scanners.ts'
import { createApp } from '../src/server.ts'
import { Workspace } from '../src/workspace.ts'
import { catalog, day, setup } from './helpers.ts'

test('모든 문서가 빈 작업 폴더에서도 만들어진다', () => {
  const { ws } = setup()
  for (const k of Object.keys(documentKinds)) assert.ok(render(k as DocumentKind, catalog, ws, day).length > 20, k)
})
test('내부 관리계획은 법정 18개 장을 갖추고, 처리방침은 모르는 값을 지어내지 않는다', () => {
  const { ws } = setup()
  assert.equal(render('internal-plan', catalog, ws, day).match(/^## 제\d+장/gm)!.length, 18)
  assert.match(render('privacy-policy', catalog, ws, day), /【작성 필요: CPO】/)
})
test('처리방침은 해당 없다고 밝힌 절을 빼고 수탁자를 채운다', () => {
  const { ws } = setup({ orgName: '가나', overseas: false, cctv: false, outsourcing: true })
  ws.save('flows', [{ id: 'f', name: '배송', processors: '가나택배 | 배송' }])
  const md = render('privacy-policy', catalog, ws, day)
  assert.doesNotMatch(md, /국외 이전/)
  assert.match(md, /가나택배 \\\| 배송/)
})
test('국내에 주소가 없는 사업자의 처리방침은 국내대리인과 처리 국가를 담는다', () => {
  const md = (foreignOnly: boolean) => { const { ws } = setup({ foreignOnly }); return render('privacy-policy', catalog, ws, day) }
  assert.match(md(true), /## \d+\. 국내대리인[\s\S]*전자우편 주소[\s\S]*## \d+\. 개인정보를 처리하는 국가/)
  assert.doesNotMatch(md(false), /국내대리인|처리하는 국가/)
  const { ws } = setup({ foreignOnly: true, revenue: 10, domesticSubjects: 100, agentOrdered: false })
  const small = render('privacy-policy', catalog, ws, day)
  assert.doesNotMatch(small, /국내대리인/, '지정 의무가 없는 소규모 해외 사업자')
  assert.match(small, /처리하는 국가/)
})
test('처리방침은 국외 이전을 법정 사항별 열로 나눠 쓰고, 빠진 값은 작성 필요로 남긴다', () => {
  const { ws } = setup({ overseas: true })
  ws.save('flows', [{ id: 'b', name: '상담', transfers: [{ basis: 'contract', items: '이름', country: '미국', recipient: 'US Co', contact: 'us@x', purpose: '상담', retention: '1년' }] }])
  const md = render('privacy-policy', catalog, ws, day)
  assert.match(md, /\| 상담 \| 계약 이행을 위한 위탁·보관\(①3\) \| 이름 \| 미국 \| 【작성 필요: 시기·방법】 \| US Co \/ us@x \| 상담 \/ 1년 \| 【작성 필요: 거부 방법·절차·효과】 \|/)
})
test('운영명세서는 101행, SoA는 93행', () => {
  const { ws } = setup()
  const rows = (k: DocumentKind) => render(k, catalog, ws, day).split('\r\n').filter((l) => /^"(\d\.|A\.)/.test(l)).length
  assert.equal(rows('ismsp-statement'), 101)
  assert.equal(rows('soa'), 93)
})
test('운영명세서는 항목마다 고시 원문과 요건별 상태를 보여 준다', () => {
  const { ws } = setup()
  ws.save('answers', { 'acc-auth': { value: 'yes' }, 'acc-mfa': { value: 'no' } })
  const row = render('ismsp-statement', catalog, ws, day).split('\r\n').find((l) => l.startsWith('"2.5.3"'))!
  assert.match(row, /안전한 인증절차와 필요에 따라 강화된 인증방식/)
  assert.match(row, /\[부족\] 필요에 따라 강화된 인증방식 적용/)
})
test('CSV는 수식 실행을 막는다', () => {
  assert.match(csv([['=HYPERLINK("x")', '+1', -5]]), /"'=HYPERLINK\(""x""\)","'\+1","-5"/)
})

test('소스 점검은 위치만 남기고 값은 남기지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'op-src-'))
  const rrn = ['900101', '1234567'].join('-')
  writeFileSync(join(dir, 'a.py'), `x = 1\nu = "${rrn}"\nh = md5(password)\n`)
  writeFileSync(join(dir, 'b.txt'), 'order 991399-1234567\n')
  mkdirSync(join(dir, 'node_modules'))
  writeFileSync(join(dir, 'node_modules', 'c.py'), rrn)
  const out = scanRepo(dir)
  assert.equal(out.find((f) => f.rule === 'rrn')!.detail, 'a.py:2')
  assert.equal(out.find((f) => f.rule === 'weak-password-hash')!.status, 'fail')
  assert.equal(out.find((f) => f.rule === 'private-key')!.status, 'pass')
  assert.ok(!JSON.stringify(out).includes(rrn))
})
test('소스 점검은 카드번호(Luhn)·전화번호·하드코딩 비밀값을 찾고 자리표시자와 잠금 파일은 건너뛴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'op-src-'))
  const card = ['4111', '1111', '1111', '1111'].join(' ')
  const secret = ['S3cr3t', 'Prod2024'].join('!')
  writeFileSync(join(dir, 'a.py'), `c = "${card}"\nbad = "4111 1111 1111 1112"\nt = 1795616857057\np = "010-1234-5678"\ndb_password = "${secret}"\napi_key = "\${API_KEY}"\npassword = "changeme123"\n`)
  writeFileSync(join(dir, 'pnpm-lock.yaml'), `x: 010-9999-8888\n`)
  const out = scanRepo(dir)
  const at = (rule: string) => out.find((f) => f.rule === rule)!
  assert.equal(at('card').detail, 'a.py:1')
  assert.equal(at('phone').detail, 'a.py:4')
  assert.equal(at('hardcoded-secret').detail, 'a.py:5')
  assert.ok(!JSON.stringify(out).includes(secret) && !JSON.stringify(out).includes(card))
})
test('소스 점검: camelCase·설정 파일·.env의 비밀값을 찾고, 숫자·경로·slug는 오탐하지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'op-src-'))
  const pw = ['S3cr3t', 'Prod2024'].join('!')
  writeFileSync(join(dir, 'a.ts'), [
    `const dbPassword = "${pw}"`, `db_password = "latest${pw}"`, 'private_key = "/etc/ssl/private/server.key"',
    'const pi = 3.1415926535897931', 'const ts = 1700000000000001', 'const t = "abc4111111111111111xyz"', 'const h = 0x01012345678',
    'const s = "sk-payment-processing-service-production"', `const g = "AIza${'A'.repeat(34)}-"`,
  ].join('\n'))
  writeFileSync(join(dir, 'app.properties'), `spring.datasource.password=${pw}\n`)
  writeFileSync(join(dir, 'values.yaml'), `aws-secret-access-key: wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\n`)
  writeFileSync(join(dir, '.env.production'), `DB_PASSWORD=${pw}\nAPI_KEY=\${API_KEY}\n`)
  const out = Object.fromEntries(scanRepo(dir).map((f) => [f.rule, f.status === 'fail' ? f.detail : f.status]))
  assert.equal(out['hardcoded-secret'], 'a.ts:1, a.ts:2')
  assert.equal(out['config-secret'], '.env.production:1, app.properties:1')
  assert.equal(out['aws-secret'], 'values.yaml:1')
  assert.equal(out['service-token'], 'a.ts:9')
  assert.equal(out.card, 'pass')
  assert.equal(out.phone, 'pass')
})
test('웹 점검: HTTPS 전환·HSTS·쿠키·처리방침 표시를 판정한다', async () => {
  const res = (status: number, h: Record<string, string>, body = '', cookies: string[] = [], url = '') => {
    const r = new Response(body, { status, headers: h })
    for (const c of cookies) r.headers.append('set-cookie', c)
    return { status: r.status, url, headers: r.headers, body: r.body }
  }
  const run = (pages: Record<string, () => ReturnType<typeof res>>, target = 'shop.test') => scanWeb(target, async (u) => { const f = pages[u]; if (!f) throw new Error('refused'); return f() })
  const page = `<p>${'상품 '.repeat(80)}</p><script>var x = "<a>개인정보처리방침</a>"</script><a href="/p">개인정보 처리방침</a>`
  const out = await run({
    'http://shop.test/': () => res(301, { location: 'https://shop.test/?token=SECRET' }),
    'https://shop.test/': () => res(200, { 'strict-transport-security': 'max-age="31536000"; includeSubDomains' }, page, ['sid=1; Secure; HttpOnly', 'ab=2; Path=/; SecureFlag=0; HttpOnlyMode=x', 'eyJhbGciOi.SECRETJWT; Path=/']),
  })
  const by = Object.fromEntries(out.map((f) => [f.rule, f]))
  assert.deepEqual(Object.fromEntries(out.map((f) => [f.rule, f.status])), { 'https-redirect': 'pass', hsts: 'pass', 'cookie-secure': 'fail', 'cookie-httponly': 'unknown', 'privacy-policy-link': 'pass' })
  assert.equal(by['cookie-secure']!.detail, 'ab, (이름 없는 쿠키)')
  assert.ok(!JSON.stringify(out).includes('SECRET'), '쿠키 값과 주소의 쿼리를 기록하지 않음')

  const odd = await run({
    'http://shop.test/': () => res(302, { location: 'http://[::1' }),
    'https://shop.test/': () => res(403, { 'strict-transport-security': 'x-max-age=31536000' }, 'blocked'),
  })
  assert.deepEqual(Object.fromEntries(odd.map((f) => [f.rule, f.status])), { 'https-redirect': 'fail', hsts: 'fail', page: 'unknown' })
  const down = await run({ 'https://shop.test/': () => res(200, {}, page, [], 'http://shop.test/') })
  assert.equal(down.find((f) => f.rule === 'https-downgrade')!.status, 'fail')
  assert.equal(down.find((f) => f.rule === 'https-redirect')!.status, 'unknown')
  await assert.rejects(scanWeb('https://u:p@shop.test'), /도메인/)
  await assert.rejects(scanWeb('ftp://shop.test'), /도메인/)
  assert.equal((await run({ 'https://shop.test/': () => res(200, {}, page) }, 'HTTPS://shop.test'))[0]!.target, 'shop.test')
})
test('웹 점검의 화면 글 추출은 닫히지 않은 태그가 많아도 선형 시간이다', () => {
  const t = Date.now()
  visibleText('<script>'.repeat(250_000))
  visibleText('<'.repeat(2_000_000))
  visibleText('<a '.repeat(600_000))
  assert.ok(Date.now() - t < 1500, `${Date.now() - t}ms`)
  assert.equal(visibleText('<p>가</p><script>x</script><style>y</style>나').trim(), '가 나')
})
test('GitHub 점검: 권한이 없어 못 본 설정은 실패가 아니라 확인 불가', async () => {
  const bodies: Record<string, unknown> = { '': { default_branch: 'main' }, '/branches/main': { protected: false } }
  const out = await scanGithub('a/b', undefined, async (u) => {
    const p = u.replace('https://api.github.com/repos/a/b', '')
    return { status: p in bodies ? 200 : 403, json: async () => bodies[p] }
  })
  assert.deepEqual(Object.fromEntries(out.map((f) => [f.rule, f.status])), { 'branch-protection': 'fail', 'secret-scanning': 'unknown', 'push-protection': 'unknown', 'dependency-alerts': 'unknown' })
  await assert.rejects(scanGithub('../x', undefined), /owner\/repo/)
})
test('Prowler: 점검별로 모으고 계정 번호를 저장하지 않으며 계정별 결과를 따로 둔다', () => {
  const row = (status_code: string, uid: string) => ({ status_code, metadata: { event_code: 'iam_root_mfa' }, finding_info: { title: 'Root MFA' }, cloud: { provider: 'aws', account: { uid } }, unmapped: { compliance: { 'KISA-ISMS-P-2023': ['2.5.3'] } } })
  const a = importProwler([row('FAIL', '111122223333'), row('PASS', '111122223333'), row('MANUAL', '111122223333')], catalog)
  const b = importProwler([row('PASS', '444455556666')], catalog)
  assert.equal(a.length, 1)
  assert.equal(a[0]!.detail, '실패 1건, 통과 1건')
  assert.ok(a[0]!.checks.includes('acc-auth'))
  assert.ok(!JSON.stringify(a).includes('111122223333'))
  assert.equal(mergeFindings(a, b, 'prowler', b[0]!.target).length, 2)
})

test('로컬 서버: 토큰·Host·Origin이 틀리면 거부하고, 맞으면 저장한다', async () => {
  const { ws } = setup()
  const { server, token } = createApp(ws, catalog)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const call = (path: string, headers: Record<string, string> = {}, method = 'GET', payload?: string) =>
    new Promise<{ status: number; text: string }>((done, no) => {
      const r = request({ host: '127.0.0.1', port, path, method, headers }, (res) => { let t = ''; res.on('data', (c) => (t += c)).on('end', () => done({ status: res.statusCode!, text: t })) })
      r.on('error', no)
      r.end(payload)
    })
  const ok = { 'x-openprivacy-token': token }
  assert.equal((await call('/api/state')).status, 401)
  assert.equal((await call('/api/state', { ...ok, host: 'evil.example' })).status, 403)
  assert.equal((await call('/api/state', ok)).status, 200)
  assert.equal((await call('/api/state', { ...ok, origin: 'https://evil.example' })).status, 403)
  assert.equal((await call('/api/state', { ...ok, origin: `http://127.0.0.1:${port}` })).status, 200)
  assert.equal((await call('/../package.json', ok)).status, 404)
  assert.equal((await call('/api/data/findings', ok, 'PUT', '[]')).status, 404)
  assert.equal((await call('/api/data/profile', ok, 'PUT', '{bad')).status, 400)
  assert.equal((await call('/api/data/profile', ok, 'PUT', JSON.stringify({ targets: ['iso'], facts: { orgName: '가나' } }))).status, 200)
  assert.equal(ws.load().profile.facts.orgName, '가나')
  assert.equal((await call('/api/documents/constructor', ok)).status, 404)
  assert.match((await call('/api/calc/thresholds', ok)).text, /"markdown":"# /)
  assert.equal((await call('/api/calc/nope', ok)).status, 400)
  const inc = await call('/api/calc/incident', ok, 'POST', JSON.stringify({ at: '2026-12-01T15:00', subjects: '1500', external: true }))
  assert.equal(inc.status, 200)
  assert.equal((await call('/api/calc/incident', ok, 'POST', JSON.stringify({ at: 'not a date' }))).status, 400)
  const bad = await call('/api/calc/incident', ok, 'POST', JSON.stringify({ at: null, subjects: 'x'.repeat(50) }))
  assert.equal(bad.status, 400)
  assert.match(bad.text, /[가-힣]/)
  assert.doesNotMatch(bad.text, /Invalid input|Expected|received/)
  assert.match((await call('/api/calc/calendar.ics', ok)).text, /^BEGIN:VCALENDAR\r\n/)
  assert.ok(!(await call('/')).text.includes(token))
  server.close()
})

test('증적 묶음: 유효한 파일만 복사하고, 목록과 ISMS-P 항목별 증적표에 상태와 빈 곳을 남긴다', () => {
  const { ws } = setup()
  const src = mkdtempSync(join(tmpdir(), 'op-ev-'))
  writeFileSync(join(src, 'policy.pdf'), 'v1')
  writeFileSync(join(src, 'log.txt'), 'x')
  const ok = ws.addEvidence({ title: '정책', checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }, { path: join(src, 'policy.pdf') })
  const bad = ws.addEvidence({ title: '로그', checks: ['log-review'], owner: '', collectedOn: day, validDays: 365 }, { path: join(src, 'log.txt') })
  writeFileSync(join(ws.dir, 'evidence', bad.file!), 'changed')
  const out = join(mkdtempSync(join(tmpdir(), 'op-out-')), 'pack')
  assert.deepEqual(exportEvidence(catalog, ws, out, day), { files: 1, skipped: 1 })
  assert.deepEqual(readdirSync(join(out, 'files')), [ok.file!.startsWith(ok.id) ? ok.file : `${ok.id}-${ok.file}`])
  const list = readFileSync(join(out, '증적목록.csv'), 'utf8')
  assert.match(list, /내용 변경됨/)
  assert.match(readFileSync(join(out, 'ISMS-P_항목별_증적.csv'), 'utf8'), new RegExp(`"1\\.1\\.5","정책 수립",[^\\n]*${ok.id} 정책`))
  assert.throws(() => exportEvidence(catalog, ws, out, day), /비어 있지 않은 폴더/)
})

test('calc 명령: 하위 명령마다 한국어 결과를 내고, 사고 계산은 인지 일시를 요구한다', async () => {
  const { runCalc } = await import('../src/calc/cli.ts')
  const { ws } = setup({ revenue: 30, subjects: 50000 })
  for (const sub of ['fines', 'calendar', 'facts', 'suggest', 'thresholds', 'risks', 'retention', 'numeric', 'metrics']) assert.match(runCalc(sub, {}, catalog, ws), /^# /, sub)
  assert.throws(() => runCalc('incident', {}, catalog, ws), /--at/)
  assert.match(runCalc('incident', { at: '2026-12-01T15:00', subjects: '1500', external: true }, catalog, ws), /2026-12-04T15:00:00\+09:00/)
  assert.throws(() => runCalc('nope', {}, catalog, ws), /calc 하위 명령/)
})

test('calc retention: 법정 보존 근거는 후보만 안내하고 --basis로 고른 근거만 비교하며, 잘못된 ID는 거절한다', async () => {
  const { runCalc } = await import('../src/calc/cli.ts')
  const { ws } = setup()
  ws.save('flows', [{ id: 'f1', name: '주문 결제', retention: '1개월' }])
  const hint = runCalc('retention', { event: '2026-12-01' }, catalog, ws)
  assert.match(hint, /비교할 법정 보존 근거 후보[\s\S]*ecommerce-payment/)
  const chosen = runCalc('retention', { event: '2026-12-01', basis: 'f1=ecommerce-payment' }, catalog, ws)
  assert.match(chosen, /결제·재화 공급 기록 · 5년/)
  assert.doesNotMatch(chosen, /비교할 법정 보존 근거 후보/)
  assert.throws(() => runCalc('retention', { basis: 'f1=nope' }, catalog, ws), /근거 ID를 확인하세요/)
  assert.throws(() => runCalc('retention', { basis: 'x=ecommerce-payment' }, catalog, ws), /처리 흐름 ID/)
})

test('검증 2차: 음수 거절, --basis 중복·형식 오류, URL의 + 공백, ICS 덮어쓰기 거절과 권한, API 입력 오류는 한국어', async () => {
  const { runCalc } = await import('../src/calc/cli.ts')
  const { assess } = await import('../src/assess.ts')
  const { ws } = setup()
  ws.save('flows', [{ id: 'f1', name: '주문 결제', retention: '1개월' }])
  const data = ws.load()
  data.answers['inc-notify-hours'] = { value: -1, note: '', owner: '', due: '' }
  assert.notEqual(assess(catalog, data, ws, day).checks.find((c) => c.check.id === 'inc-notify-hours')!.status, 'met', '음수는 충족이 아님')
  assert.throws(() => runCalc('retention', { basis: 'f1=ecommerce-payment,f1=tax-books' }, catalog, ws), /두 번/)
  assert.throws(() => runCalc('retention', { basis: 'f1=ecommerce-payment=x' }, catalog, ws), /형식/)
  assert.match(runCalc('retention', { event: '2026-12-01', basis: 'f1=ecommerce-payment ecommerce-contract' }, catalog, ws), /계약·청약철회 기록/)
  const ics = join(mkdtempSync(join(tmpdir(), 'op-ics-')), 'a.ics')
  runCalc('calendar', { ics }, catalog, ws)
  assert.equal(statSync(ics).mode & 0o777, 0o600)
  assert.throws(() => runCalc('calendar', { ics }, catalog, ws), /이미 있는 파일/)
})

test('증적 ID에 경로를 넣어 묶음 폴더 밖에 파일을 쓸 수 없다', () => {
  const { ws } = setup()
  const src = join(mkdtempSync(join(tmpdir(), 'op-ev-')), 'a.txt')
  writeFileSync(src, 'x')
  const e = ws.addEvidence({ title: '정책', checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }, { path: src })
  for (const id of ['../../escaped', '..\\escaped', '']) assert.throws(() => ws.save('evidence', [{ ...e, id }]), /증적 ID/)
  const yaml = join(ws.dir, 'evidence.yaml')
  writeFileSync(yaml, readFileSync(yaml, 'utf8').replace(`id: ${e.id}`, 'id: ../../escaped'))
  const root = mkdtempSync(join(tmpdir(), 'op-out-'))
  assert.throws(() => exportEvidence(catalog, ws, join(root, 'pack'), day), /증적 ID/)
  assert.ok(!readdirSync(root).some((f) => f.startsWith('escaped')))
})

test('중복된 증적 ID는 저장과 불러오기에서 거절되어 변조 파일이 유효로 내보내지지 않는다', () => {
  const { ws } = setup()
  const src = mkdtempSync(join(tmpdir(), 'op-ev-'))
  writeFileSync(join(src, 'a.txt'), 'orig')
  writeFileSync(join(src, 'b.txt'), 'ok')
  const bad = ws.addEvidence({ title: '변조', checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }, { path: join(src, 'a.txt') })
  const good = ws.addEvidence({ title: '정상', checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }, { path: join(src, 'b.txt') })
  writeFileSync(join(ws.dir, 'evidence', bad.file!), 'tampered')
  assert.throws(() => ws.save('evidence', [bad, { ...good, id: bad.id }]), /중복/)
  const yaml = join(ws.dir, 'evidence.yaml')
  writeFileSync(yaml, readFileSync(yaml, 'utf8').replace(`id: ${good.id}`, `id: ${bad.id}`))
  assert.throws(() => ws.load(), /중복/)
  const out = join(mkdtempSync(join(tmpdir(), 'op-out-')), 'pack')
  assert.throws(() => exportEvidence(catalog, ws, out, day), /중복/)
  assert.ok(!existsSync(out))
})

test('증적 묶음에서 서로 다른 항목의 내보내기 파일 이름이 겹치면 아무것도 쓰지 않고 거절한다', () => {
  const { ws } = setup()
  const evDir = join(ws.dir, 'evidence')
  writeFileSync(join(evDir, 'ok.txt'), 'keep')
  writeFileSync(join(evDir, 'a-b.txt'), 'first')
  writeFileSync(join(evDir, 'b.txt'), 'second')
  const base = { checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }
  ws.save('evidence', [
    { ...base, id: 'EV-0', title: '먼저', file: 'ok.txt' },
    { ...base, id: 'EV-1', title: '첫째', file: 'a-b.txt' },
    { ...base, id: 'EV-1-a', title: '둘째', file: 'b.txt' },
  ])
  const out = join(mkdtempSync(join(tmpdir(), 'op-out-')), 'pack')
  assert.throws(() => exportEvidence(catalog, ws, out, day), /겹칩니다/)
  assert.ok(!existsSync(out))
  const emptyOut = mkdtempSync(join(tmpdir(), 'op-out-empty-'))
  assert.throws(() => exportEvidence(catalog, ws, emptyOut, day), /겹칩니다/)
  assert.deepEqual(readdirSync(emptyOut), [])
  writeFileSync(join(evDir, 'EV-1.txt'), 'same')
  ws.save('evidence', [
    { ...base, id: 'EV', title: '접두사', file: 'EV-1.txt' },
    { ...base, id: 'EV-1', title: '일치', file: 'EV-1.txt' },
  ])
  assert.throws(() => exportEvidence(catalog, ws, out, day), /겹칩니다/)
  assert.ok(!existsSync(out))
})

test('증적 묶음 내보내기가 검증에서 실패하면 출력 폴더를 만들지 않아 수정 후 재시도할 수 있다', () => {
  const { ws } = setup()
  const src = join(mkdtempSync(join(tmpdir(), 'op-ev-')), 'a.txt')
  writeFileSync(src, 'ok')
  const e = ws.addEvidence({ title: '정책', checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }, { path: src })
  const yaml = join(ws.dir, 'evidence.yaml')
  const orig = readFileSync(yaml, 'utf8')
  writeFileSync(yaml, orig.replace(`id: ${e.id}`, 'id: ../bad'))
  const out = join(mkdtempSync(join(tmpdir(), 'op-out-')), 'pack')
  assert.throws(() => exportEvidence(catalog, ws, out, day), /증적 ID/)
  assert.ok(!existsSync(out))
  writeFileSync(yaml, orig)
  assert.deepEqual(exportEvidence(catalog, ws, out, day), { files: 1, skipped: 0 })
})

test('증적 ID와 파일 이름은 .·..·역슬래시·NUL·콜론을 거절하고, 한글 이름·addEvidence·예시 폴더는 동작한다', () => {
  const { ws } = setup()
  const base = { title: '정책', checks: ['gov-policy'], owner: '', collectedOn: day, validDays: 365 }
  for (const bad of ['.', '..', 'a\\b', 'a\0b', 'C:foo', 'a:b', 'a/b']) {
    assert.throws(() => ws.save('evidence', [{ ...base, id: bad }]), /증적 ID/, `bad id: ${JSON.stringify(bad)}`)
    assert.throws(() => ws.save('evidence', [{ ...base, id: 'EV-ok', file: bad }]), /경로/, `bad file: ${JSON.stringify(bad)}`)
  }
  const yaml = join(ws.dir, 'evidence.yaml')
  writeFileSync(yaml, `- { id: EV-ok, title: 정책, checks: [gov-policy], collectedOn: "${day}", file: ".." }\n`)
  assert.throws(() => ws.load(), /경로/)
  const evDir = join(ws.dir, 'evidence')
  writeFileSync(join(evDir, '보안정책_v1.2 (최종).pdf'), 'kr')
  ws.save('evidence', [{ ...base, id: '증적-1.0', file: '보안정책_v1.2 (최종).pdf' }])
  assert.equal(ws.load().evidence[0]!.file, '보안정책_v1.2 (최종).pdf')
  const added = ws.addEvidence(base, { name: '개인정보_내부관리계획.pdf', bytes: Buffer.from('pdf') })
  assert.match(added.file!, /^EV-[0-9a-f]{8}\.pdf$/)
  const out = join(mkdtempSync(join(tmpdir(), 'op-out-')), 'pack')
  assert.deepEqual(exportEvidence(catalog, ws, out, day), { files: 2, skipped: 0 })
  const sample = new Workspace(join(repoRoot, 'examples', 'sample-shop'), catalog)
  assert.equal(sample.load().evidence[0]!.id, 'EV-ntp')
  const sampleOut = join(mkdtempSync(join(tmpdir(), 'op-sample-')), 'pack')
  assert.deepEqual(exportEvidence(catalog, sample, sampleOut, day), { files: 1, skipped: 0 })
})
