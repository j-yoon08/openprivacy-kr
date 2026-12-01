// openprivacy-kr web UI — vanilla ES module, zero external dependencies, text-node only (CSP safe)

const statusNames = {
  gap: '부족',
  conflict: '답변·점검 불일치',
  partial: '부분 충족',
  noEvidence: '증적 부족',
  needsFact: '상황 확인 필요',
  unanswered: '미응답',
  met: '충족',
  na: '해당 없음',
}
const statusOrder = ['gap', 'conflict', 'partial', 'noEvidence', 'needsFact', 'unanswered', 'met', 'na']
const barOrder = ['met', 'noEvidence', 'partial', 'conflict', 'gap', 'needsFact', 'unanswered']
const ismspSubgroups = {
  '1.1': '관리체계 기반 마련',
  '1.2': '위험 관리',
  '1.3': '관리체계 운영',
  '1.4': '관리체계 점검 및 개선',
  '2.1': '정책, 조직, 자산 관리',
  '2.2': '인적 보안',
  '2.3': '외부자 보안',
  '2.4': '물리 보안',
  '2.5': '인증 및 권한관리',
  '2.6': '접근통제',
  '2.7': '암호화 적용',
  '2.8': '정보시스템 도입 및 개발 보안',
  '2.9': '시스템 및 서비스 운영관리',
  '2.10': '시스템 및 서비스 보안관리',
  '2.11': '사고 예방 및 대응',
  '2.12': '재해 복구',
  '3.1': '개인정보 수집 시 보호조치',
  '3.2': '개인정보 보유 및 이용 시 보호조치',
  '3.3': '개인정보 제공 시 보호조치',
  '3.4': '개인정보 파기 시 보호조치',
  '3.5': '정보주체 권리보호',
}
const worstStatus = (list) => statusOrder.find((s) => list.includes(s)) ?? 'unanswered'
function tallyStatuses(list) {
  const out = Object.fromEntries(statusOrder.map((k) => [k, 0]))
  for (const item of list) out[item.status] = (out[item.status] ?? 0) + 1
  return out
}
function pointStatus(pt, byCheck) {
  const linked = pt.checks.map((id) => byCheck.get(id)).filter(Boolean)
  const active = linked.filter((c) => c.status !== 'na')
  if (active.length) return worstStatus(active.map((c) => c.status))
  return linked.length ? 'na' : 'unanswered'
}
const targets = {
  pipa: '개인정보 보호법',
  isms: 'ISMS(80개)',
  ismsp: 'ISMS-P(101개)',
  iso: 'ISO/IEC 27001',
}
const roleNames = {
  check: '점검에 연결',
  always: '항상 확인',
  situational: '상황 발생 시',
  reference: '참고',
}
const tiers = {
  direct: '직접 관련',
  always: '항상 확인',
  related: '함께 볼 조문',
  confirm: '확인 필요',
  rest: '나머지',
}
const evidenceStateNames = {
  valid: '유효',
  expiring: '30일 내 만료',
  expired: '만료',
  missing: '파일 없음',
  modified: '내용 변경됨',
}

const navGroups = [
  { id: 'overview', label: '', items: ['home'] },
  { id: 'diag', label: '진단', items: ['facts', 'checks', 'gaps', 'ismsp', 'calc'] },
  { id: 'review', label: '검토', items: ['review', 'law'] },
  { id: 'manage', label: '관리', items: ['flows', 'risks', 'evidence'] },
  { id: 'ref', label: '문서·기준', items: ['docs', 'sources'] },
]

const viewMeta = {
  home: { label: '현황', group: '', render: homeView },
  facts: { label: '상황 입력', group: '진단', render: factsView },
  checks: { label: '점검', group: '진단', render: checksView },
  gaps: { label: '부족한 점·개선', group: '진단', render: gapsView },
  ismsp: { label: '인증기준', group: '진단', render: ismspView },
  calc: { label: '계산', group: '진단', render: calcView },
  review: { label: '상황 검토', group: '검토', render: reviewView },
  law: { label: '법령 전문', group: '검토', render: lawView },
  flows: { label: '처리 흐름', group: '관리', render: flowsView },
  risks: { label: '위험', group: '관리', render: risksView },
  evidence: { label: '증적', group: '관리', render: evidenceView },
  docs: { label: '문서', group: '문서·기준', render: docsView },
  sources: { label: '기준', group: '문서·기준', render: sourcesView },
}

// 토큰은 시작 시 location.hash에서 한 번만 읽어 메모리에만 보관합니다.
// 저장소·쿼리 문자열·로그에는 절대 남기지 않습니다.
const { startupToken, startupView } = (() => {
  const raw = location.hash.slice(1)
  if (!raw) return { startupToken: '', startupView: 'home' }
  if (Object.hasOwn(viewMeta, raw)) return { startupToken: '', startupView: raw }
  const slash = raw.indexOf('/')
  if (slash > 0) {
    const maybeView = raw.slice(slash + 1)
    if (Object.hasOwn(viewMeta, maybeView)) {
      return { startupToken: raw.slice(0, slash), startupView: maybeView }
    }
  }
  return { startupToken: raw, startupView: 'home' }
})()
const token = startupToken

let state = null
let law = null
let lawPromise = null
let current = startupView

const gapFilter = { status: '', domain: '', legal: '', fw: '', q: '' }
const checkFilter = { mode: 'all', domain: '', q: '' }
const ismspFilter = { status: '', area: '', q: '' }
const lawFilter = { q: '', source: '', role: '', upcomingOnly: false, annexOnly: false }
const pre = { check: '', risk: null, focusCheck: '', focusFact: '' }
let startPanelCollapsed = false

const situation = {
  title: '',
  text: '',
  topics: {},
  conclusion: '',
  result: null,
  tierFilter: 'all',
  resultQuery: '',
}
const reviewOpenTiers = new Set(['direct'])
const reviewOpenProvisions = new Set()
let reviewSeq = 0

const calcCache = new Map()
const calcState = {
  tab: 'incident',
  calendarKind: 'all',
  retentionEvent: '',
  retentionBases: new Map(),
  retentionFocus: null,
  incidentForm: null,
  incidentResult: null,
  incidentError: '',
  incidentChecked: new Set(),
}
let calcFetchSeq = 0
function invalidateCalcCache() {
  for (const key of [...calcCache.keys()]) {
    if (key !== 'numeric') calcCache.delete(key)
  }
}

// DOM landmarks
const shell = document.getElementById('shell')
const sidebar = document.getElementById('sidebar')
const backdrop = document.getElementById('backdrop')
const navEl = document.getElementById('nav')
const orgLabelEl = document.getElementById('org-label')
const sidebarFootEl = document.getElementById('sidebar-foot')
const crumbTextEl = document.getElementById('crumb-text')
const menuOpenBtn = document.getElementById('menu-open')
const menuCloseBtn = document.getElementById('menu-close')
const main = document.getElementById('main')
const saved = document.getElementById('saved')
const alertBar = document.getElementById('alert-bar')

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const scrollIntoViewSafe = (el) => el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })

// 사용자 입력과 법령 문구는 모두 텍스트 노드로만 넣습니다 (innerHTML 금지)
function h(tagName, props = {}, ...kids) {
  const el = document.createElement(tagName)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else if (k === 'value') el.value = v
    else if (k === 'checked') el.checked = Boolean(v)
    else if (k === 'selected') el.selected = Boolean(v)
    else if (k === 'open') el.open = Boolean(v)
    else if (k === 'disabled') el.disabled = Boolean(v)
    else if (k === 'hidden') el.hidden = Boolean(v)
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  el.append(
    ...kids
      .flat(9)
      .filter((k) => k !== null && k !== undefined && k !== false)
      .map((k) => (k instanceof Node ? k : String(k))),
  )
  return el
}

const tag = (cls, text) => h('span', { class: `tag ${cls}` }, text)
const field = (label, input, help) =>
  h('label', { class: 'field' }, h('span', {}, label), input, help ? h('span', { class: 'small muted' }, help) : null)

function table(head, rows, numCols = new Set()) {
  return h(
    'div',
    { class: 'scroll' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          head.map((x, idx) => h('th', { scope: 'col', class: numCols.has(idx) ? 'n' : '' }, x)),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((r) =>
          h(
            'tr',
            {},
            r.map((c, idx) => h('td', { class: typeof c === 'number' || numCols.has(idx) ? 'n' : '' }, c)),
          ),
        ),
      ),
    ),
  )
}

const select = (value, options, onchange, label) =>
  h(
    'select',
    { onchange: (e) => onchange(e.target.value), 'aria-label': label },
    Object.entries(options).map(([v, t]) => h('option', { value: v, selected: v === value }, t)),
  )

// 텍스트 노드 기반 검색어 강조
function highlightText(text, query) {
  const s = String(text ?? '')
  const q = (query ?? '').trim()
  if (!q) return [s]
  const lower = s.toLowerCase()
  const needle = q.toLowerCase()
  const out = []
  let idx = 0
  while (idx < s.length) {
    const hit = lower.indexOf(needle, idx)
    if (hit === -1) {
      out.push(s.slice(idx))
      break
    }
    if (hit > idx) out.push(s.slice(idx, hit))
    out.push(h('mark', { class: 'hl' }, s.slice(hit, hit + q.length)))
    idx = hit + q.length
  }
  return out
}

function excerptAround(text, query, radius = 56) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  const q = (query ?? '').trim()
  if (!s || !q) return null
  const pos = s.toLowerCase().indexOf(q.toLowerCase())
  if (pos === -1) return null
  const start = Math.max(0, pos - radius)
  const end = Math.min(s.length, pos + q.length + radius)
  const slice = `${start > 0 ? '…' : ''}${s.slice(start, end)}${end < s.length ? '…' : ''}`
  return highlightText(slice, q)
}

// API & 직렬화된 저장 큐 (유실 방지)
async function api(path, init = {}) {
  const r = await fetch(path, {
    ...init,
    headers: { 'x-openprivacy-token': token, 'content-type': 'application/json' },
  })
  if (!r.ok) {
    let msg = `요청 오류 (${r.status})`
    try {
      const data = await r.json()
      if (data?.error) msg = data.error
    } catch {
      // keep fallback message
    }
    throw new Error(msg)
  }
  return r
}

function showAlert(msg) {
  alertBar.hidden = false
  alertBar.replaceChildren(
    h('span', {}, msg),
    h(
      'button',
      {
        type: 'button',
        class: 'compact ghost',
        onclick: () => {
          clearAlert()
          if (saved.className === 'err') {
            saved.className = ''
            saved.textContent = ''
          }
        },
      },
      '닫기',
    ),
  )
}

function clearAlert() {
  alertBar.hidden = true
  alertBar.replaceChildren()
}

function fail(e) {
  const msg = e instanceof Error ? e.message : String(e)
  saved.className = 'err'
  saved.textContent = msg
  showAlert(msg)
}

let queue = Promise.resolve()
let pending = 0
let deferredSaves = 0
let activeViewFlush = null
let activeViewCleanup = null
function stripReconfirm(answers) {
  if (!answers || typeof answers !== 'object') return answers
  let changed = false
  const out = {}
  for (const [id, a] of Object.entries(answers)) {
    if (a && Object.hasOwn(a, 'reconfirm')) {
      changed = true
      const { reconfirm: _drop, ...rest } = a
      out[id] = rest
    } else {
      out[id] = a
    }
  }
  return changed ? out : answers
}
/** 저장 요청을 차례로 보내 늦게 도착한 응답이 새 값을 덮지 않게 합니다. */
function save(name, value, rerender = false, onSaved) {
  const originView = current
  saved.className = ''
  saved.textContent = '저장 중…'
  const payload = JSON.stringify(value)
  const localValue = name === 'answers' ? stripReconfirm(value) : value
  state.data = { ...state.data, [name]: localValue }
  pending++
  queue = queue.then(async () => {
    try {
      const fresh = await (await api(`/api/data/${name}`, { method: 'PUT', body: payload })).json()
      // 아직 보내지 않은 입력이 있으면 화면의 값이 서버보다 새것입니다
      if (--pending > 0) fresh.data = state.data
      state = fresh
      invalidateCalcCache()
      if (!pending && !deferredSaves) {
        saved.className = ''
        saved.textContent = '저장됨'
        clearAlert()
        updateChrome()
      } else if (!pending) {
        updateChrome()
      }
      if (onSaved && originView === current) onSaved(state)
      const active = document.activeElement
      const isTyping =
        active &&
        (active.tagName === 'TEXTAREA' ||
          (active.tagName === 'INPUT' && !['radio', 'checkbox', 'button', 'submit'].includes(active.type)))
      if (rerender || (!pending && originView !== current && !isTyping)) draw()
    } catch (e) {
      pending = Math.max(0, pending - 1)
      fail(e)
      try {
        state = await (await api('/api/state')).json()
        invalidateCalcCache()
        updateChrome()
        draw()
      } catch {
        // 401/네트워크 오류 시 기존 오류 메시지 유지
      }
    }
  })
  return queue
}

function reconfirmCheck(checkId, onSaved) {
  const base = stripReconfirm(state.data.answers)
  const cur = base[checkId]
  if (!cur || cur.value === undefined) return Promise.resolve()
  return save('answers', { ...base, [checkId]: { ...cur, reconfirm: true } }, false, onSaved)
}

function moveFocusSafely(fromEl, fallbackEl) {
  if (fromEl && document.activeElement === fromEl && fallbackEl) {
    fallbackEl.focus({ preventScroll: true })
  }
}

function makeReconfirmBtn(checkId, onClick) {
  let busy = false
  const btn = h(
    'button',
    {
      type: 'button',
      class: 'compact reconfirm-btn',
      'data-reconfirm-check': checkId,
      onclick: () => {
        if (busy) return
        busy = true
        btn.setAttribute('aria-busy', 'true')
        Promise.resolve(onClick(btn)).finally(() => {
          busy = false
          btn.removeAttribute('aria-busy')
        })
      },
    },
    '지금 상태가 맞음(재확인)',
  )
  return btn
}

const draft = (name) => structuredClone(state.data[name])
const isOpen = (c) => !['met', 'na', 'unanswered', 'needsFact'].includes(c.status)

async function needLaw() {
  if (law) return law
  if (!lawPromise) {
    lawPromise = api('/api/law')
      .then((r) => r.json())
      .then((data) => {
        data.byId = new Map(data.provisions.map((p) => [p.id, p]))
        law = data
        return law
      })
      .catch((e) => {
        lawPromise = null
        throw e
      })
  }
  return lawPromise
}

// Navigation & Drawer
function setNavOpen(open) {
  shell.classList.toggle('nav-open', open)
  backdrop.hidden = !open
  menuOpenBtn.setAttribute('aria-expanded', open ? 'true' : 'false')
  if (open) menuCloseBtn.focus()
}

menuOpenBtn.addEventListener('click', () => setNavOpen(true))
menuCloseBtn.addEventListener('click', () => {
  setNavOpen(false)
  menuOpenBtn.focus()
})
backdrop.addEventListener('click', () => {
  setNavOpen(false)
  menuOpenBtn.focus()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && shell.classList.contains('nav-open')) {
    setNavOpen(false)
    menuOpenBtn.focus()
  }
})

function navBadges() {
  if (!state) return {}
  const a = state.assessment
  const openGaps = a.checks.filter(isOpen)
  const hasBadGap = openGaps.some((c) => c.status === 'gap' || c.status === 'conflict')
  const badEvidence = state.data.evidence.filter((e) => {
    const s = state.evidenceStates[e.id]?.state
    return s === 'expired' || s === 'missing' || s === 'modified'
  }).length
  return {
    gaps: openGaps.length ? { n: openGaps.length, cls: hasBadGap ? 'is-bad' : 'is-warn' } : null,
    flows: a.flowIssues.length ? { n: a.flowIssues.length, cls: 'is-warn' } : null,
    evidence: badEvidence ? { n: badEvidence, cls: 'is-bad' } : null,
  }
}

const navRefs = new Map()
function initNav() {
  if (navRefs.size) return
  navEl.replaceChildren(
    ...navGroups.map((g) =>
      h(
        'div',
        { class: 'nav-group' },
        g.label ? h('div', { class: 'nav-group-label', id: `ng-${g.id}` }, g.label) : null,
        h(
          'ul',
          { class: 'nav-list', role: 'list', 'aria-labelledby': g.label ? `ng-${g.id}` : undefined },
          g.items.map((id) => {
            const countEl = h('span', { class: 'nav-count', hidden: true })
            const btn = h(
              'button',
              {
                type: 'button',
                class: 'nav-item',
                'data-view': id,
                onclick: () => go(id),
              },
              h('span', { class: 'nav-label' }, viewMeta[id].label),
              countEl,
            )
            const li = h('li', {}, btn)
            navRefs.set(id, { li, btn, countEl })
            return li
          }),
        ),
      ),
    ),
  )
}

function updateChrome() {
  if (!state) return
  initNav()
  const org = state.data.profile.facts.orgName || '우리 조직'
  orgLabelEl.textContent = org
  sidebarFootEl.textContent = `준비도 ${state.assessment.readiness}% · ${state.today}`
  const meta = viewMeta[current]
  crumbTextEl.textContent = meta.group ? `${meta.group} / ${meta.label}` : meta.label
  document.title = `${meta.label} — openprivacy-kr`

  const hasIsms = state.data.profile.targets.includes('isms') || state.data.profile.targets.includes('ismsp')
  const badges = navBadges()
  for (const [id, { li, btn, countEl }] of navRefs) {
    if (id === 'ismsp') li.hidden = !hasIsms
    if (id === current) btn.setAttribute('aria-current', 'page')
    else btn.removeAttribute('aria-current')
    const b = badges[id]
    if (b) {
      countEl.hidden = false
      countEl.className = `nav-count ${b.cls}`
      countEl.setAttribute('aria-label', `${b.n}건`)
      countEl.textContent = String(b.n)
    } else {
      countEl.hidden = true
      countEl.textContent = ''
      countEl.removeAttribute('aria-label')
    }
  }
}

function draw() {
  if (!state) return
  if (activeViewCleanup) {
    const cleanup = activeViewCleanup
    activeViewCleanup = null
    activeViewFlush = null
    cleanup()
  }
  updateChrome()
  main.replaceChildren(...[viewMeta[current].render()].flat(9).filter(Boolean))
}

function go(id, { push = true } = {}) {
  if (!Object.hasOwn(viewMeta, id)) return
  if (activeViewFlush) activeViewFlush()
  if (shell.classList.contains('nav-open')) setNavOpen(false)
  current = id
  if (push && location.hash !== `#${id}`) {
    history.pushState(null, '', `#${id}`)
  }
  draw()
  scrollTo(0, 0)
  main.focus({ preventScroll: true })
}

function syncFromHash() {
  if (!state) return
  const id = location.hash.slice(1)
  if (Object.hasOwn(viewMeta, id) && id !== current) {
    go(id, { push: false })
  }
}
window.addEventListener('hashchange', syncFromHash)
window.addEventListener('popstate', syncFromHash)

// 공통 시각화·법령 헬퍼
function bar(counts) {
  const total = barOrder.reduce((n, k) => n + counts[k], 0) || 1
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'bar')
  svg.setAttribute('viewBox', '0 0 100 8')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('role', 'img')
  svg.setAttribute(
    'aria-label',
    barOrder
      .filter((k) => counts[k])
      .map((k) => `${statusNames[k]} ${counts[k]}`)
      .join(', '),
  )
  let x = 0
  for (const k of barOrder) {
    if (!counts[k]) continue
    const r = document.createElementNS(ns, 'rect')
    const w = (counts[k] / total) * 100
    r.setAttribute('x', x)
    r.setAttribute('width', w)
    r.setAttribute('height', 8)
    r.setAttribute('class', `f-${k}`)
    svg.append(r)
    x += w
  }
  return svg
}

const refs = (c) =>
  [
    c.frameworks.includes('pipa') && c.check.map.pipa.join(', '),
    c.frameworks.includes('ismsp') && c.check.map.ismsp.length && `ISMS-P ${c.check.map.ismsp.join(', ')}`,
    c.frameworks.includes('iso') && c.check.map.iso.length && `ISO ${c.check.map.iso.join(', ')}`,
  ]
    .filter(Boolean)
    .join(' / ')

const sanctionList = (list) => [
  h('p', { class: 'small muted' }, '조문 단위로 연결한 참고 정보입니다. 해당 여부는 각 호의 요건을 확인하세요.'),
  ...list.map((s) =>
    h(
      'p',
      { class: 'small' },
      h('strong', {}, `${s.article} ${s.item} `),
      s.text.replace(/^\S+\. /, ''),
      h('span', { class: 'muted' }, ` — ${s.lead.slice(0, 140)}${s.lead.length > 140 ? '…' : ''}`),
    ),
  ),
]

function lawIdText(p) {
  if (p.kind === 'addendum') return p.id
  return `${p.source === 'law' ? '법 ' : ''}${p.id}`
}

function lawName(p) {
  if (p.kind === 'addendum') return p.id
  return `${p.source === 'law' ? '법 ' : ''}${p.id} ${p.title}${p.text ? '' : ' (시행 예정)'}`
}

function jumpToCheck(checkId) {
  checkFilter.mode = 'all'
  checkFilter.domain = ''
  checkFilter.q = ''
  pre.focusCheck = checkId
  go('checks')
}

function jumpToFact(factId) {
  pre.focusFact = factId
  go('facts')
}

function formatFactUnlock(f) {
  const parts = []
  if (f.checks > 0) parts.push(`점검 ${f.checks}개`)
  if (f.obligations > 0) parts.push(`법적 의무 ${f.obligations}개`)
  return parts.length ? `${parts.join(' · ')} 판정에 필요` : '판정에 필요'
}

function provisionEl(p, opts = {}) {
  const { reasons = null, query = '', defaultOpen = false, onToggle = null } = opts
  const idStr = lawIdText(p)
  const upcomingTag = !p.text && p.upcoming
    ? tag('s-upcoming', `신설 예정 ${p.upcoming.effective}`)
    : !p.text
      ? tag('s-upcoming', '시행 예정')
      : p.upcoming
        ? tag('s-upcoming', `개정 예정 ${p.upcoming.effective}`)
        : null
  const pendingTag = p.pending ? tag('s-upcoming', '시행 주의') : null
  const annexTag = p.kind === 'annex' ? tag('s-na', '별표') : null

  const snippet = query
    ? excerptAround(p.text || '', query) || excerptAround(p.upcoming?.text || '', query)
    : null

  const d = h(
    'details',
    { class: 'law', 'data-law-id': p.id, open: defaultOpen },
    h(
      'summary',
      { class: 'law-sum' },
      h(
        'div',
        { class: 'law-sum-top' },
        h('span', { class: 'law-id' }, highlightText(idStr, query)),
        p.kind !== 'addendum' ? h('span', { class: 'law-title' }, highlightText(p.title, query)) : null,
        upcomingTag,
        pendingTag,
        annexTag,
      ),
      h(
        'div',
        { class: 'law-reason' },
        reasons ? reasons.join(', ') : `${roleNames[p.role]} · ${p.why}`,
      ),
      snippet ? h('div', { class: 'law-snippet' }, snippet) : null,
    ),
  )

  const populate = () => {
    if (d.dataset.ready) return
    d.dataset.ready = '1'
    const byCheck = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
    const linked = p.checks.length
      ? h(
          'div',
          {},
          h('div', { class: 'law-subhead' }, `연결된 점검 (${p.checks.length})`),
          h(
            'div',
            { class: 'linked-checks' },
            p.checks.map((cid) => {
              const cr = byCheck.get(cid)
              if (!cr) {
                return h(
                  'div',
                  { class: 'linked-check-row' },
                  h('span', { class: 'muted small' }, `${cid} (현재 선택한 기준 외)`),
                )
              }
              return h(
                'div',
                { class: 'linked-check-row' },
                h(
                  'div',
                  { class: 'linked-check-main' },
                  h('div', { class: 'row' }, tag(`s-${cr.status}`, statusNames[cr.status]), h('span', { class: 'mono small muted' }, cid)),
                  h('div', {}, cr.required),
                ),
                h(
                  'button',
                  { type: 'button', class: 'compact', onclick: () => jumpToCheck(cid) },
                  '점검 보기',
                ),
              )
            }),
          ),
        )
      : null

    const body = h(
      'div',
      { class: 'law-body' },
      p.pending ? h('div', { class: 'notice is-warn small' }, `시행 시점 주의: ${p.pending}`) : null,
      p.text
        ? p.kind === 'annex'
          ? h('div', { class: 'annex-box' }, h('pre', { class: 'law-text annex' }, highlightText(p.text, query)))
          : h('pre', { class: 'law-text' }, highlightText(p.text, query))
        : null,
      p.upcoming
        ? h(
            'div',
            { class: 'upcoming-box' },
            h('div', { class: 'law-subhead' }, `시행 예정 (${p.upcoming.effective})`),
            h('pre', { class: 'law-text' }, highlightText(p.upcoming.text, query)),
          )
        : null,
      p.implementedBy.length
        ? h(
            'div',
            {},
            h('div', { class: 'law-subhead' }, `세부 규정 (${p.implementedBy.length})`),
            p.implementedBy.map((id) => {
              const sub = law.byId.get(id)
              return sub ? provisionEl(sub, { query }) : null
            }),
          )
        : null,
      p.sanctions.length
        ? h('div', {}, h('div', { class: 'law-subhead' }, `제재 참고 (${p.sanctions.length})`), sanctionList(p.sanctions))
        : null,
      linked,
    )
    d.append(body)
  }

  if (defaultOpen) populate()
  d.addEventListener('toggle', () => {
    if (d.open) populate()
    if (onToggle) onToggle(d.open)
  })
  return d
}

// Compact expandable gap row (used in home & gaps triage)
function gapRow(c, defaultOpen = false, onReconfirmed = null) {
  const ans = state.data.answers[c.check.id]
  const summaryStaleTag = c.stale ? tag('s-stale', '1년 넘음 · 재확인 필요') : null
  const summaryDateEl = c.answeredAt
    ? h('span', { class: 'small muted check-date' }, `· 판단일 ${c.answeredAt}`)
    : null
  const bodyDateEl = c.answeredAt ? h('span', { class: 'check-date' }, c.answeredAt) : null
  const bodyStaleTag = c.stale ? tag('s-stale', '1년 넘음 · 재확인 필요') : null
  const editCheckBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact',
      onclick: () => jumpToCheck(c.check.id),
    },
    '점검에서 답변 수정',
  )
  const reconfirmBtn = c.stale
    ? makeReconfirmBtn(c.check.id, () =>
        reconfirmCheck(c.check.id, () => {
          const fresh = state.assessment.checks.find((x) => x.check.id === c.check.id)
          if (!fresh) return
          if (summaryDateEl) {
            summaryDateEl.hidden = !fresh.answeredAt
            summaryDateEl.textContent = fresh.answeredAt ? `· 판단일 ${fresh.answeredAt}` : ''
          }
          if (summaryStaleTag) summaryStaleTag.hidden = !fresh.stale
          if (bodyDateEl) bodyDateEl.textContent = fresh.answeredAt ?? ''
          if (bodyStaleTag) bodyStaleTag.hidden = !fresh.stale
          if (!fresh.stale) {
            moveFocusSafely(reconfirmBtn, editCheckBtn)
            reconfirmBtn.hidden = true
          }
          if (onReconfirmed) onReconfirmed(fresh)
        }),
      )
    : null

  return h(
    'details',
    { class: 'gap-row', open: defaultOpen, 'data-check-id': c.check.id },
    h(
      'summary',
      { class: 'gap-summary' },
      h(
        'div',
        { class: 'gap-summary-main' },
        h(
          'div',
          { class: 'gap-summary-meta' },
          tag(`p-${c.priorityName}`, c.priorityName),
          tag(`s-${c.status}`, statusNames[c.status]),
          c.legal ? tag('s-required', '법적 의무') : null,
          summaryStaleTag,
          h('span', { class: 'small muted' }, c.check.domain),
          summaryDateEl,
          c.sanctions.length ? h('span', { class: 'small muted' }, `· 제재 ${c.sanctions.length}건`) : null,
          c.findings.length ? tag('s-conflict', `기술 점검 실패 ${c.findings.length}건`) : null,
          ans?.owner || ans?.due
            ? h('span', { class: 'small muted' }, `· ${[ans.owner, ans.due].filter(Boolean).join(' ')}`)
            : null,
        ),
        h('div', { class: 'gap-summary-title' }, c.required),
        h('div', { class: 'small muted' }, `현재: ${c.current} — ${c.reason}`),
      ),
      h('span', { class: 'gap-chevron', 'aria-hidden': 'true' }),
    ),
    h(
      'div',
      { class: 'gap-body' },
      h(
        'dl',
        { class: 'gap-dl' },
        h('dt', {}, '현재'),
        h('dd', {}, c.current),
        c.answeredAt
          ? [
              h('dt', {}, '판단일'),
              h('dd', { class: 'row' }, bodyDateEl, bodyStaleTag, reconfirmBtn),
            ]
          : null,
        h('dt', {}, '부족한 점'),
        h('dd', {}, c.reason),
        h('dt', {}, '개선 방법'),
        h('dd', {}, h('ol', {}, c.check.fix.map((f) => h('li', {}, f)))),
        h('dt', {}, '준비할 증적'),
        h('dd', {}, c.check.evidence.join(', ')),
        h('dt', {}, '관련 기준'),
        h('dd', {}, refs(c) || '-'),
        c.sanctions.length
          ? [
              h('dt', {}, '제재 참고'),
              h(
                'dd',
                {},
                h(
                  'details',
                  { class: 'sub-disclosure' },
                  h('summary', {}, c.sanctions.map((s) => `법 ${s.article} ${s.item}`).join(', ')),
                  sanctionList(c.sanctions),
                ),
              ),
            ]
          : null,
        c.findings.length
          ? [
              h('dt', {}, '기술 점검'),
              h(
                'dd',
                {},
                c.findings.map((f) =>
                  h('div', { class: 'finding-line' }, `${f.title} (${f.scanner} · ${f.target}) ${f.detail}`),
                ),
              ),
            ]
          : null,
        ans?.owner || ans?.due
          ? [h('dt', {}, '담당·기한'), h('dd', {}, [ans.owner, ans.due].filter(Boolean).join(' · '))]
          : null,
      ),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'compact',
            onclick: () => {
              pre.check = c.check.id
              go('evidence')
            },
          },
          '증적 추가',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'compact',
            onclick: () => {
              pre.risk = c
              go('risks')
            },
          },
          '위험으로 등록',
        ),
        editCheckBtn,
      ),
    ),
  )
}

// =========================================================================
// 1. 현황 (home)
// =========================================================================
function homeView() {
  const a = state.assessment
  const openList = a.checks.filter(isOpen)
  const top = openList.slice(0, 5)
  const filled = Object.keys(state.data.profile.facts).length
  const totalFacts = state.catalog.factGroups.reduce((n, g) => n + g.facts.length, 0)
  const judged = a.checks.length - a.counts.unanswered - a.counts.needsFact
  const labels = { required: '해당', verify: '확인 필요' }
  const badEvidence = state.data.evidence.filter((e) => {
    const s = state.evidenceStates[e.id]?.state
    return s === 'expired' || s === 'missing' || s === 'modified'
  })
  const staleList = a.checks.filter((c) => c.stale)
  const staleBannerText = h('span', {}, '')
  const staleBannerBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact',
      onclick: () => {
        checkFilter.mode = 'stale'
        checkFilter.domain = ''
        checkFilter.q = ''
        go('checks')
      },
    },
    '',
  )
  const staleBanner = staleList.length > 0
    ? h('div', { class: 'notice is-warn row between', 'data-stale-banner': '1' }, staleBannerText, staleBannerBtn)
    : null
  const syncStaleBanner = () => {
    if (!staleBanner) return
    const n = state.assessment.checks.filter((c) => c.stale).length
    staleBanner.hidden = n === 0
    if (n > 0) {
      staleBannerText.textContent = `1년 넘게 재확인하지 않은 답변 ${n}건이 있습니다. 인증 사후·갱신심사는 매년 있으므로 현재 상태를 다시 확인하세요.`
      staleBannerBtn.textContent = `재확인 필요 ${n}건 보기`
    }
  }
  syncStaleBanner()

  const start = a.start ?? { facts: [], checks: [], domains: [] }
  const hasStart = start.facts.length > 0 || start.checks.length > 0
  let startPanel = null
  if (hasStart) {
    const byCheck = new Map(a.checks.map((c) => [c.check.id, c]))
    const topFacts = start.facts.slice(0, 5)
    const topChecks = start.checks.slice(0, 10).map((id) => byCheck.get(id)).filter(Boolean)
    const summaryParts = []
    if (start.facts.length > 0) summaryParts.push(`판정에 필요한 상황 질문 ${start.facts.length}개`)
    if (a.counts.unanswered > 0) summaryParts.push(`미응답 점검 ${a.counts.unanswered}개`)
    else if (start.checks.length > 0) summaryParts.push(`먼저 답할 점검 ${start.checks.length}개`)

    const startBody = h(
      'div',
      { class: 'start-body', id: 'start-panel-body', hidden: startPanelCollapsed },
      h(
        'div',
        { class: 'start-grid' },
        h(
          'div',
          { class: 'start-col-side' },
          h(
            'div',
            { class: 'start-block', 'data-start-facts': '1' },
            h(
              'div',
              { class: 'start-subhead' },
              h(
                'div',
                { class: 'row' },
                h('h3', {}, '먼저 답할 상황 질문'),
                start.facts.length > 0
                  ? h('span', { class: 'small muted num' }, `상위 ${topFacts.length}/${start.facts.length}개`)
                  : null,
              ),
              start.facts.length > topFacts.length
                ? h('button', { type: 'button', class: 'compact ghost', onclick: () => go('facts') }, '상황 입력 전체 보기')
                : null,
            ),
            topFacts.length
              ? h(
                  'ul',
                  { class: 'start-list', role: 'list' },
                  topFacts.map((f) =>
                    h(
                      'li',
                      { class: 'start-item', 'data-start-fact-id': f.id },
                      h(
                        'div',
                        { class: 'start-item-main' },
                        h('div', { class: 'start-item-title' }, f.label),
                        h('div', { class: 'start-item-meta small muted num' }, formatFactUnlock(f)),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          class: 'compact start-action-btn',
                          'data-jump-fact': f.id,
                          'aria-label': `${f.label} 상황 입력으로 이동`,
                          onclick: () => jumpToFact(f.id),
                        },
                        '입력하기',
                      ),
                    ),
                  ),
                )
              : h('p', { class: 'small muted' }, '판정에 필요한 상황 질문을 모두 입력했습니다.'),
          ),
          start.domains.length
            ? h(
                'div',
                { class: 'start-block', 'data-start-domains': '1' },
                h('div', { class: 'start-subhead' }, h('h3', {}, '영역별 진행률')),
                h(
                  'ul',
                  { class: 'domain-progress-list', role: 'list' },
                  start.domains.map((d) => {
                    const pct = d.applicable ? Math.round((d.answered / d.applicable) * 100) : 0
                    const label = `${d.domain} 진행률: 적용 ${d.applicable}개 중 ${d.answered}개 응답 (${pct}%)`
                    return h(
                      'li',
                      { class: 'domain-progress-item', 'data-domain': d.domain },
                      h(
                        'div',
                        { class: 'domain-progress-head' },
                        h('span', { class: 'domain-progress-name' }, d.domain),
                        h('span', { class: 'small muted num' }, `${d.answered}/${d.applicable} (${pct}%)`),
                      ),
                      h(
                        'progress',
                        {
                          class: `domain-progress${d.applicable > 0 && d.answered >= d.applicable ? ' is-complete' : ''}`,
                          max: d.applicable || 1,
                          value: d.answered,
                          'aria-label': label,
                        },
                        `${d.answered}/${d.applicable} (${pct}%)`,
                      ),
                    )
                  }),
                ),
              )
            : null,
        ),
        h(
          'div',
          { class: 'start-col-main' },
          h(
            'div',
            { class: 'start-block', 'data-start-checks': '1' },
            h(
              'div',
              { class: 'start-subhead' },
              h(
                'div',
                { class: 'row' },
                h('h3', {}, '먼저 답할 점검'),
                start.checks.length > 0
                  ? h('span', { class: 'small muted num' }, `상위 ${topChecks.length}/${start.checks.length}개`)
                  : null,
              ),
              start.checks.length > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      class: 'compact ghost',
                      'data-open-start-filter': '1',
                      onclick: () => {
                        checkFilter.mode = 'start'
                        checkFilter.domain = ''
                        checkFilter.q = ''
                        go('checks')
                      },
                    },
                    `먼저 답할 질문 ${start.checks.length}개 보기`,
                  )
                : null,
            ),
            topChecks.length
              ? h(
                  'ol',
                  { class: 'start-list start-check-list' },
                  topChecks.map((c) =>
                    h(
                      'li',
                      { class: 'start-item', 'data-start-check-id': c.check.id },
                      h(
                        'div',
                        { class: 'start-item-main' },
                        h(
                          'div',
                          { class: 'row small muted' },
                          c.legal ? tag('s-required', '법적 의무') : null,
                          h('span', {}, c.check.domain),
                          h('span', { class: 'mono' }, c.check.id),
                        ),
                        h('div', { class: 'start-item-title' }, c.check.need),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          class: 'compact start-action-btn',
                          'data-jump-check': c.check.id,
                          'aria-label': `${c.check.need} 점검으로 이동`,
                          onclick: () => jumpToCheck(c.check.id),
                        },
                        '답하기',
                      ),
                    ),
                  ),
                )
              : h('p', { class: 'small muted' }, '현재 적용되는 점검 항목에 모두 답했습니다.'),
          ),
        ),
      ),
    )

    const toggleBtn = h(
      'button',
      {
        type: 'button',
        class: 'compact',
        'data-start-toggle': '1',
        'aria-expanded': startPanelCollapsed ? 'false' : 'true',
        'aria-controls': 'start-panel-body',
        onclick: () => {
          startPanelCollapsed = !startPanelCollapsed
          startBody.hidden = startPanelCollapsed
          toggleBtn.setAttribute('aria-expanded', startPanelCollapsed ? 'false' : 'true')
          toggleBtn.textContent = startPanelCollapsed ? '펼치기' : '접기'
        },
      },
      startPanelCollapsed ? '펼치기' : '접기',
    )

    startPanel = h(
      'section',
      { class: 'panel start-panel', 'data-start-panel': '1', 'aria-labelledby': 'start-panel-heading' },
      h(
        'div',
        { class: 'start-head' },
        h(
          'div',
          { class: 'start-head-main' },
          h('h2', { id: 'start-panel-heading' }, '어디부터 답할까요'),
          h('p', { class: 'small muted num' }, summaryParts.join(' · ')),
        ),
        toggleBtn,
      ),
      startBody,
    )
  }

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, state.data.profile.facts.orgName || '우리 조직', '의 준비 현황'),
        h('p', { class: 'muted' }, `상황 ${filled}/${totalFacts}개 입력 · 점검 ${judged}/${a.checks.length}개 판단`),
      ),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'primary', onclick: () => go('review') }, '상황 검토'),
        h('button', { type: 'button', onclick: () => go(filled ? 'checks' : 'facts') }, filled ? '점검 이어서 하기' : '상황 입력'),
      ),
    ),
    a.counts.conflict > 0
      ? h(
          'div',
          { class: 'notice is-bad row between' },
          h('span', {}, `답변·점검 불일치 ${a.counts.conflict}건이 있습니다. 충족으로 답했지만 기술 점검에서 실패가 확인된 항목을 먼저 점검하세요.`),
          h(
            'button',
            {
              type: 'button',
              class: 'compact',
              onclick: () => {
                gapFilter.status = 'conflict'
                go('gaps')
              },
            },
            '불일치 항목 보기',
          ),
        )
      : null,
    staleBanner,
    startPanel,
    h(
      'section',
      { class: 'panel summary' },
      h(
        'div',
        { class: 'summary-kpi' },
        h('div', { class: 'big' }, `${a.readiness}%`),
        h('div', { class: 'muted small' }, '충족하고 유효한 증적까지 있는 항목 비율'),
        h(
          'div',
          { class: 'legend-list' },
          h('span', { class: 'legend-item' }, h('span', { class: 'dot d-met' }), `충족 ${a.counts.met}`),
          h('span', { class: 'legend-item' }, h('span', { class: 'dot d-noEvidence' }), `증적 부족 ${a.counts.noEvidence}`),
          h('span', { class: 'legend-item' }, h('span', { class: 'dot d-partial' }), `부분 ${a.counts.partial}`),
          h('span', { class: 'legend-item' }, h('span', { class: 'dot d-gap' }), `부족·불일치 ${a.counts.gap + a.counts.conflict}`),
          h('span', { class: 'legend-item' }, h('span', { class: 'dot d-unanswered' }), `미판단 ${a.counts.unanswered + a.counts.needsFact}`),
        ),
      ),
      table(
        ['기준', '현황', '충족', '증적 부족', '부족·부분', '미판단'],
        a.frameworks.map((f) => [
          f.title,
          bar(f.counts),
          `${f.counts.met}/${f.applicable}`,
          f.counts.noEvidence,
          f.counts.gap + f.counts.conflict + f.counts.partial,
          f.counts.unanswered + f.counts.needsFact,
        ]),
        new Set([2, 3, 4, 5]),
      ),
    ),
    h(
      'div',
      { class: 'section-bar' },
      h('h2', {}, `먼저 고칠 것${openList.length ? ` (상위 ${top.length}/${openList.length}건)` : ''}`),
      openList.length > top.length
        ? h('button', { type: 'button', class: 'compact', onclick: () => go('gaps') }, `전체 ${openList.length}건 보기`)
        : null,
    ),
    top.length
      ? h('section', { class: 'panel panel-tight' }, top.map((c) => gapRow(c, false, syncStaleBanner)))
      : h(
          'div',
          { class: 'notice row between' },
          h('span', {}, '아직 확인된 부족한 점이 없습니다. 상황을 입력하고 점검에 답하면 여기에 표시됩니다.'),
          h(
            'button',
            { type: 'button', class: 'primary compact', onclick: () => go(filled ? 'checks' : 'facts') },
            filled ? '점검에 답하기' : '상황 입력하기',
          ),
        ),
    a.flowIssues.length || badEvidence.length
      ? h(
          'div',
          { class: 'row' },
          a.flowIssues.length
            ? h('button', { type: 'button', onclick: () => go('flows') }, `처리 흐름에서 문제 ${a.flowIssues.length}건`)
            : null,
          badEvidence.length
            ? h('button', { type: 'button', onclick: () => go('evidence') }, `확인 필요한 증적 ${badEvidence.length}건`)
            : null,
        )
      : null,
    h('h2', {}, '우리 조직에 적용되는 의무'),
    h(
      'section',
      { class: 'panel panel-tight' },
      table(
        ['판정', '의무', '내용', '근거'],
        a.obligations
          .filter((o) => o.status !== 'notRequired')
          .map((o) => [tag(`s-${o.status}`, labels[o.status]), o.title, o.text, o.basis]),
      ),
    ),
    h(
      'div',
      { class: 'disclaimer-stack' },
      h(
        'p',
        { class: 'muted small' },
        '개인정보 보호법 현황은 점검으로 확인하는 의무 조문만 셉니다. 100%여도 법 전체 준수를 뜻하지 않으며, 개별 사안은 상황 검토에서 전체 조문을 확인하세요.',
      ),
      h('p', { class: 'muted small' }, '자가진단 결과이며 법률 자문이나 인증 심사를 대신하지 않습니다.'),
    ),
  ]
}

// =========================================================================
// 2. 상황 입력 (facts)
// =========================================================================
function factsView() {
  const focusFactId = pre.focusFact
  pre.focusFact = ''
  const p = draft('profile')
  const countEls = new Map()
  const updateCounts = () => {
    for (const g of state.catalog.factGroups) {
      const n = g.facts.filter((f) => p.facts[f.id] !== undefined).length
      const el = countEls.get(g.title)
      if (el) el.textContent = `${g.title} ${n}/${g.facts.length}`
    }
  }
  const set = (id, v) => {
    if (v === undefined || v === '') delete p.facts[id]
    else p.facts[id] = v
    updateCounts()
    save('profile', p)
  }
  const input = (f) => {
    const v = p.facts[f.id]
    if (f.type === 'bool') {
      return select(
        v === undefined ? '' : String(v),
        { '': '모름', true: '예', false: '아니오' },
        (x) => set(f.id, x === '' ? undefined : x === 'true'),
        f.label,
      )
    }
    if (f.type === 'choice') {
      return select(v ?? '', { '': '선택', ...f.options }, (x) => set(f.id, x), f.label)
    }
    if (f.type === 'number') {
      return h('input', {
        type: 'number',
        min: 0,
        step: 'any',
        value: v ?? '',
        onchange: (e) => set(f.id, e.target.value === '' ? undefined : Number(e.target.value)),
      })
    }
    return h('input', { value: v ?? '', onchange: (e) => set(f.id, e.target.value.trim()) })
  }

  if (focusFactId) {
    queueMicrotask(() => {
      const wrap = main.querySelector(`label.field[data-fact-id="${CSS.escape(focusFactId)}"]`)
      if (wrap) {
        scrollIntoViewSafe(wrap)
        const ctrl = wrap.querySelector('input, select, textarea')
        if (ctrl) ctrl.focus({ preventScroll: true })
      }
    })
  }

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '우리 조직의 상황'),
        h('p', { class: 'muted' }, '모르는 값은 비워 두세요. 모름을 아니오로 처리하지 않고, 판단에 필요한 값으로 따로 알려 줍니다.'),
      ),
      h('button', { type: 'button', class: 'primary', onclick: () => queue.then(() => go('checks')) }, '점검으로 이동'),
    ),
    h(
      'section',
      { class: 'panel' },
      h('h3', {}, '준비할 기준'),
      h(
        'div',
        { class: 'row' },
        Object.entries(targets).map(([id, label]) =>
          h(
            'label',
            { class: 'check-opt' },
            h('input', {
              type: 'checkbox',
              checked: p.targets.includes(id),
              onchange: (e) => {
                const next = e.target.checked ? [...p.targets, id] : p.targets.filter((t) => t !== id)
                if (!next.length) {
                  e.target.checked = true
                  return fail(new Error('기준을 하나 이상 고르세요'))
                }
                p.targets = next
                save('profile', p)
              },
            }),
            label,
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'facts-toc', 'aria-label': '상황 분류 바로가기' },
      state.catalog.factGroups.map((g, idx) => {
        const n = g.facts.filter((f) => p.facts[f.id] !== undefined).length
        const link = h(
          'a',
          {
            href: `#facts-g-${idx}`,
            onclick: (e) => {
              e.preventDefault()
              const target = document.getElementById(`facts-g-${idx}`)
              if (target) scrollIntoViewSafe(target)
            },
          },
          `${g.title} ${n}/${g.facts.length}`,
        )
        countEls.set(g.title, link)
        return link
      }),
    ),
    ...state.catalog.factGroups.flatMap((g, idx) => [
      h('h2', { id: `facts-g-${idx}` }, g.title),
      h(
        'section',
        { class: 'panel grid' },
        g.facts.map((f) => {
          const ctrl = input(f)
          ctrl.dataset.factInput = f.id
          const wrap = field(f.unit ? `${f.label} (${f.unit})` : f.label, ctrl, f.help)
          wrap.dataset.factId = f.id
          if (focusFactId === f.id) wrap.classList.add('is-focused')
          return wrap
        }),
      ),
    ]),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: () => queue.then(() => go('checks')) }, '점검으로 이동')),
  ]
}

// =========================================================================
// 3. 점검 (checks)
// =========================================================================
function checksView() {
  const focusId = pre.focusCheck
  pre.focusCheck = ''

  const scopedOf = (a) =>
    a.checks.filter((c) => c.status !== 'na' || state.data.answers[c.check.id]?.value === 'na' || c.stale || c.check.id === focusId)
  const allScoped = scopedOf(state.assessment)
  const domains = [...new Set(allScoped.map((c) => c.check.domain))].sort()
  if (checkFilter.domain && !domains.includes(checkFilter.domain)) checkFilter.domain = ''

  const listWrap = h('div', {})
  const domainMetaEls = new Map()
  const rowRefs = new Map()
  const domainPanels = []
  const modeBtnRefs = new Map()
  let renderedStartIds = null

  const filteredStartIds = () => {
    const byId = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
    const q = checkFilter.q.trim().toLowerCase()
    return (state.assessment.start?.checks ?? []).filter((id) => {
      const c = byId.get(id)
      if (!c) return false
      if (checkFilter.domain && c.check.domain !== checkFilter.domain) return false
      if (q) {
        const note = state.data.answers[c.check.id]?.note ?? ''
        if (!`${c.check.id} ${c.check.need} ${c.check.domain} ${refs(c)} ${c.reason} ${note}`.toLowerCase().includes(q)) return false
      }
      return true
    })
  }

  const computeModeCounts = () => {
    const cur = scopedOf(state.assessment)
    return {
      all: cur.length,
      start: (state.assessment.start?.checks ?? []).length,
      unanswered: cur.filter((c) => state.data.answers[c.check.id]?.value === undefined).length,
      open: cur.filter(isOpen).length,
      stale: cur.filter((c) => c.stale).length,
    }
  }

  const updateModeBar = () => {
    const counts = computeModeCounts()
    const labels = {
      all: `전체 (${counts.all})`,
      start: `먼저 답할 질문 (${counts.start})`,
      unanswered: `미응답만 (${counts.unanswered})`,
      open: `부족·개선 필요 (${counts.open})`,
      stale: `재확인 필요 (${counts.stale})`,
    }
    for (const [id, btn] of modeBtnRefs) {
      btn.textContent = labels[id]
      btn.setAttribute('aria-pressed', checkFilter.mode === id ? 'true' : 'false')
      if (id === 'stale') btn.hidden = counts.stale === 0 && checkFilter.mode !== 'stale'
    }
  }

  const refreshRowStatuses = () => {
    if (checkFilter.mode === 'start' && pending === 0) {
      const nextIds = filteredStartIds()
      const changed =
        !renderedStartIds ||
        nextIds.length !== renderedStartIds.length ||
        nextIds.some((id, idx) => id !== renderedStartIds[idx])
      if (changed) {
        const activeRow = document.activeElement?.closest?.('.check')
        const activeId = activeRow?.dataset?.checkId ?? ''
        const activeIdx = renderedStartIds ? renderedStartIds.indexOf(activeId) : -1
        renderDomains()
        updateModeBar()
        if (activeId) {
          const targetId = nextIds.includes(activeId)
            ? activeId
            : nextIds[Math.min(Math.max(activeIdx, 0), nextIds.length - 1)]
          const targetRow = targetId ? listWrap.querySelector(`.check[data-check-id="${CSS.escape(targetId)}"]`) : null
          const fallback = targetRow?.querySelector('input:checked, input, button') ?? modeBtnRefs.get('start')
          if (fallback) fallback.focus({ preventScroll: true })
        }
        return
      }
    }
    const byId = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
    for (const [cid, ref] of rowRefs) {
      const fresh = byId.get(cid)
      if (!fresh) continue
      ref.statusTag.className = `tag s-${fresh.status}`
      ref.statusTag.textContent = statusNames[fresh.status]
      ref.dateEl.hidden = !fresh.answeredAt
      ref.dateEl.textContent = fresh.answeredAt ? `판단일 ${fresh.answeredAt}` : ''
      ref.staleEl.hidden = !fresh.stale
      if (ref.reconfirmBtn) {
        if (!fresh.stale && !ref.reconfirmBtn.hidden) {
          const fallback = ref.rowEl.querySelector('input:checked, input, summary, button:not([hidden]):not([data-reconfirm-check])')
          moveFocusSafely(ref.reconfirmBtn, fallback)
        }
        ref.reconfirmBtn.hidden = !fresh.stale
      }
    }
    for (const [, meta] of domainMetaEls) {
      const done = meta.ids.filter((id) => state.data.answers[id]?.value !== undefined).length
      meta.countEl.textContent = `${done}/${meta.ids.length} 응답`
      const staleN = meta.ids.filter((id) => byId.get(id)?.stale).length
      meta.staleBadgeEl.hidden = staleN === 0
      meta.staleBadgeEl.textContent = staleN ? `재확인 ${staleN}` : ''
    }
    updateModeBar()
  }

  function answerRow(c, { showDomain = false } = {}) {
    const freshCheck = () => state.assessment.checks.find((x) => x.check.id === c.check.id) ?? c
    const cur = freshCheck()
    const ans = () => state.data.answers[c.check.id] ?? { note: '', owner: '', due: '' }
    const put = (patch) => {
      const { reconfirm: _drop, ...base } = ans()
      const next = { ...base, ...patch }
      if (next.value === undefined) delete next.value
      save('answers', { ...stripReconfirm(state.data.answers), [c.check.id]: next }, false, refreshRowStatuses)
    }
    const a = ans()
    const opts = [
      ['yes', '예'],
      ['partial', '일부'],
      ['no', '아니오'],
      ['na', '제외'],
    ]
    const statusTag = tag(`s-${cur.status}`, statusNames[cur.status])
    const dateEl = h('span', { class: 'check-date', hidden: !cur.answeredAt }, cur.answeredAt ? `판단일 ${cur.answeredAt}` : '')
    const staleEl = h('span', { class: 'tag s-stale', hidden: !cur.stale }, '1년 넘음 · 재확인 필요')
    const reconfirmBtn = cur.stale
      ? makeReconfirmBtn(c.check.id, () => reconfirmCheck(c.check.id, refreshRowStatuses))
      : null

    const control =
      c.check.type === 'number'
        ? h(
            'div',
            { class: 'row' },
            h('input', {
              class: 'num-input',
              type: 'number',
              min: 0,
              value: typeof a.value === 'number' ? a.value : '',
              'aria-label': c.check.need,
              onchange: (e) => put({ value: e.target.value === '' ? undefined : Number(e.target.value) }),
            }),
            h('span', { class: 'small muted' }, c.check.unit),
          )
        : h(
            'div',
            { class: 'choices', role: 'radiogroup', 'aria-label': c.check.need },
            opts.map(([v, t]) =>
              h(
                'label',
                {},
                h('input', {
                  type: 'radio',
                  name: c.check.id,
                  value: v,
                  checked: a.value === v,
                  onchange: () => put({ value: v }),
                }),
                t,
              ),
            ),
          )

    const rowEl = h(
      'div',
      { class: `check${focusId === c.check.id ? ' is-focused' : ''}`, 'data-check-id': c.check.id },
      h(
        'div',
        {},
        h('h3', {}, c.check.need),
        h(
          'div',
          { class: 'row small muted' },
          statusTag,
          cur.legal ? tag('s-required', '법적 의무') : null,
          showDomain ? h('span', {}, c.check.domain) : null,
          staleEl,
          reconfirmBtn,
          dateEl,
          h('span', { class: 'mono' }, c.check.id),
          refs(cur) ? h('span', {}, refs(cur)) : null,
          cur.status === 'needsFact' || (focusId === c.check.id && cur.status === 'na') ? h('span', {}, cur.reason) : null,
        ),
        cur.findings.length
          ? h(
              'div',
              { class: 'finding-line' },
              cur.findings.map((f) => `${f.title} (${f.scanner} · ${f.target}) ${f.detail}`).join(' / '),
            )
          : null,
      ),
      control,
      h(
        'details',
        { class: 'wide sub-disclosure small' },
        h('summary', {}, a.note || a.owner || a.due ? '메모·담당자·기한 보기' : '메모·담당자·기한 추가'),
        h(
          'div',
          { class: 'grid' },
          field(
            '현재 상황 메모 (제외할 때는 사유 필수)',
            h('textarea', { value: a.note, onchange: (e) => put({ note: e.target.value.trim() }) }),
          ),
          field('담당자', h('input', { value: a.owner, onchange: (e) => put({ owner: e.target.value.trim() }) })),
          field('개선 기한', h('input', { type: 'date', value: a.due, onchange: (e) => put({ due: e.target.value }) })),
        ),
      ),
    )
    rowRefs.set(c.check.id, { rowEl, statusTag, dateEl, staleEl, reconfirmBtn })
    return rowEl
  }

  const resetBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact ghost',
      hidden: true,
      onclick: () => {
        Object.assign(checkFilter, { mode: 'all', domain: '', q: '' })
        searchInput.value = ''
        domainSelect.value = ''
        updateModeBar()
        renderDomains()
      },
    },
    '필터 초기화',
  )
  const domainSelect = select(
    checkFilter.domain,
    {
      '': `모든 영역 (${allScoped.length})`,
      ...Object.fromEntries(domains.map((d) => [d, `${d} (${allScoped.filter((c) => c.check.domain === d).length})`])),
    },
    (v) => {
      checkFilter.domain = v
      renderDomains()
    },
    '영역',
  )
  const searchInput = h('input', {
    type: 'search',
    'aria-label': '점검 항목 검색',
    placeholder: '항목 ID, 요구사항, 조문·기준 번호로 찾기',
    value: checkFilter.q,
    oninput: (e) => {
      checkFilter.q = e.target.value
      renderDomains()
    },
  })
  const shownCountEl = h('span', { class: 'small muted num' }, '')
  const expandAllBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact',
      onclick: () =>
        domainPanels.forEach(({ det, populate }) => {
          populate()
          det.open = true
        }),
    },
    '모두 펼치기',
  )
  const collapseAllBtn = h(
    'button',
    { type: 'button', class: 'compact', onclick: () => domainPanels.forEach(({ det }) => (det.open = false)) },
    '모두 접기',
  )

  const renderDomains = () => {
    domainMetaEls.clear()
    rowRefs.clear()
    domainPanels.length = 0
    const curScoped = scopedOf(state.assessment)
    const q = checkFilter.q.trim().toLowerCase()

    if (checkFilter.mode === 'start') {
      const byId = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
      const startIds = filteredStartIds()
      renderedStartIds = startIds
      const list = startIds.map((id) => byId.get(id)).filter(Boolean)
      shownCountEl.textContent = `${list.length}/${curScoped.length}항목`
      resetBtn.hidden = false
      expandAllBtn.hidden = true
      collapseAllBtn.hidden = true
      listWrap.replaceChildren(
        list.length
          ? h(
              'section',
              { class: 'panel', 'data-start-check-list': '1' },
              list.map((c) => answerRow(c, { showDomain: true })),
            )
          : h(
              'p',
              { class: 'notice' },
              (state.assessment.start?.checks ?? []).length ? '조건에 맞는 점검 항목이 없습니다.' : '먼저 답할 미응답 점검 항목이 없습니다.',
            ),
      )
      return
    }

    renderedStartIds = null
    expandAllBtn.hidden = false
    collapseAllBtn.hidden = false

    const matches = (c) => {
      if (checkFilter.domain && c.check.domain !== checkFilter.domain) return false
      if (checkFilter.mode === 'unanswered' && state.data.answers[c.check.id]?.value !== undefined) return false
      if (checkFilter.mode === 'open' && !isOpen(c)) return false
      if (checkFilter.mode === 'stale' && !c.stale) return false
      if (q) {
        const note = state.data.answers[c.check.id]?.note ?? ''
        if (!`${c.check.id} ${c.check.need} ${c.check.domain} ${refs(c)} ${c.reason} ${note}`.toLowerCase().includes(q)) return false
      }
      return true
    }

    const blocks = []
    let shownTotal = 0
    for (const d of domains) {
      const list = curScoped
        .filter((c) => c.check.domain === d && matches(c))
        .sort((x, y) => x.check.id.localeCompare(y.check.id))
      if (!list.length) continue
      shownTotal += list.length
      const done = list.filter((c) => state.data.answers[c.check.id]?.value !== undefined).length
      const staleN = list.filter((c) => c.stale).length
      const hasFocus = list.some((c) => c.check.id === focusId)
      const countEl = h('span', { class: 'small muted num' }, `${done}/${list.length} 응답`)
      const staleBadgeEl = h('span', { class: 'tag s-stale num', hidden: staleN === 0 }, staleN ? `재확인 ${staleN}` : '')
      domainMetaEls.set(d, { countEl, staleBadgeEl, ids: list.map((c) => c.check.id) })
      const bodyHost = h('div', {})
      const defaultOpen = domains.length === 1 || hasFocus || checkFilter.mode !== 'all' || Boolean(checkFilter.domain) || Boolean(q)
      const det = h(
        'details',
        { class: 'panel', open: defaultOpen },
        h('summary', { class: 'disclosure-head' }, h('span', { class: 'row' }, h('strong', {}, d), countEl, staleBadgeEl)),
        bodyHost,
      )
      const populate = () => {
        if (bodyHost.dataset.ready) return
        bodyHost.dataset.ready = '1'
        bodyHost.replaceChildren(...list.map((c) => answerRow(c)))
      }
      if (defaultOpen) populate()
      det.addEventListener('toggle', () => {
        if (det.open) populate()
      })
      domainPanels.push({ det, populate })
      blocks.push(det)
    }

    shownCountEl.textContent = `${shownTotal}/${curScoped.length}항목`
    resetBtn.hidden = !(checkFilter.mode !== 'all' || checkFilter.domain || q)
    listWrap.replaceChildren(
      ...(blocks.length ? blocks : [h('p', { class: 'notice' }, '조건에 맞는 점검 항목이 없습니다.')]),
    )
  }

  const modeBar = h(
    'div',
    { class: 'chip-row', role: 'group', 'aria-label': '점검 필터' },
    ['all', 'start', 'unanswered', 'open', 'stale'].map((id) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'chip-btn',
          'data-check-mode': id,
          'aria-pressed': checkFilter.mode === id ? 'true' : 'false',
          onclick: () => {
            checkFilter.mode = id
            updateModeBar()
            renderDomains()
          },
        },
        '',
      )
      modeBtnRefs.set(id, btn)
      return btn
    }),
  )
  updateModeBar()
  renderDomains()

  if (focusId) {
    queueMicrotask(() => {
      const row = main.querySelector(`.check[data-check-id="${CSS.escape(focusId)}"]`)
      if (row) {
        scrollIntoViewSafe(row)
        const ctrl = row.querySelector('input:checked, input, button')
        if (ctrl) ctrl.focus()
      }
    })
  }

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '점검'),
        h('p', { class: 'muted' }, '입력한 상황에 적용되는 항목만 보입니다. "예"라고 답해도 유효한 증적이 없으면 증적 부족으로 남습니다.'),
      ),
      h('button', { type: 'button', class: 'primary', onclick: () => queue.then(() => go('gaps')) }, '부족한 점 보기'),
    ),
    h(
      'section',
      { class: 'panel stack' },
      h(
        'div',
        { class: 'row between' },
        modeBar,
        h('div', { class: 'row' }, shownCountEl, resetBtn, expandAllBtn, collapseAllBtn),
      ),
      h('div', { class: 'filters' }, searchInput, domainSelect),
    ),
    listWrap,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: () => queue.then(() => go('gaps')) }, '부족한 점 보기')),
  ]
}

// =========================================================================
// 4. 부족한 점·개선 (gaps) — 우선순위 순(서버 정렬 유지) 컴팩트 트리아지
// =========================================================================
function gapsView() {
  const all = state.assessment.checks.filter((c) => c.status !== 'na')
  const domains = Object.fromEntries([...new Set(all.map((c) => c.check.domain))].sort().map((d) => [d, d]))

  const matchesStatus = (c, st) => {
    if (!st) return isOpen(c)
    if (st === 'critical') return c.status === 'gap' || c.status === 'conflict'
    if (st === 'undecided') return c.status === 'unanswered' || c.status === 'needsFact'
    if (st === 'stale') return c.stale
    return c.status === st
  }

  const q = gapFilter.q.trim().toLowerCase()
  const list = all.filter(
    (c) =>
      matchesStatus(c, gapFilter.status) &&
      (!gapFilter.domain || c.check.domain === gapFilter.domain) &&
      (!gapFilter.legal || c.legal) &&
      (!gapFilter.fw || c.frameworks.includes(gapFilter.fw)) &&
      (!q || `${c.check.id} ${c.required} ${c.reason} ${c.check.domain} ${refs(c)}`.toLowerCase().includes(q)),
  )

  const set = (k) => (v) => {
    gapFilter[k] = v
    draw()
  }
  const hasAnyFilter = Boolean(gapFilter.status || gapFilter.domain || gapFilter.legal || gapFilter.fw || gapFilter.q)

  const counts = {
    critical: all.filter((c) => c.status === 'gap' || c.status === 'conflict').length,
    partial: all.filter((c) => c.status === 'partial').length,
    noEvidence: all.filter((c) => c.status === 'noEvidence').length,
    undecided: all.filter((c) => c.status === 'unanswered' || c.status === 'needsFact').length,
    met: all.filter((c) => c.status === 'met').length,
  }

  const kpiCells = [
    ['critical', '부족·불일치', counts.critical, counts.critical ? 'is-bad' : ''],
    ['partial', '부분 충족', counts.partial, counts.partial ? 'is-warn' : ''],
    ['noEvidence', '증적 부족', counts.noEvidence, counts.noEvidence ? 'is-info' : ''],
    ['undecided', '미판단', counts.undecided, ''],
    ['met', '충족', counts.met, counts.met ? 'is-ok' : ''],
  ]

  const rows = list.map((c) => gapRow(c, false))

  const prioSummary = ['긴급', '높음', '보통', '낮음']
    .map((p) => [p, list.filter((c) => c.priorityName === p).length])
    .filter(([, n]) => n > 0)
    .map(([p, n]) => `${p} ${n}`)
    .join(' · ')

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, `부족한 점 ${list.length}건과 개선 방법`),
        h(
          'p',
          { class: 'muted' },
          prioSummary ? `서버 우선순위 순 · ${prioSummary}` : '서버가 계산한 우선순위 순서대로 표시합니다.',
        ),
      ),
      h(
        'div',
        { class: 'row' },
        rows.length
          ? [
              h('button', { type: 'button', class: 'compact', onclick: () => rows.forEach((d) => (d.open = true)) }, '모두 펼치기'),
              h('button', { type: 'button', class: 'compact', onclick: () => rows.forEach((d) => (d.open = false)) }, '모두 접기'),
            ]
          : null,
        hasAnyFilter
          ? h(
              'button',
              {
                type: 'button',
                class: 'compact ghost',
                onclick: () => {
                  Object.assign(gapFilter, { status: '', domain: '', legal: '', fw: '', q: '' })
                  draw()
                },
              },
              '필터 초기화',
            )
          : null,
      ),
    ),
    h(
      'div',
      { class: 'kpi-strip', role: 'group', 'aria-label': '상태별 요약 필터' },
      kpiCells.map(([key, label, n, cls]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'kpi-cell',
            'aria-pressed': gapFilter.status === key ? 'true' : 'false',
            onclick: () => set('status')(gapFilter.status === key ? '' : key),
          },
          h('span', { class: 'kpi-label' }, label),
          h('span', { class: `kpi-val ${cls}` }, n),
        ),
      ),
    ),
    h(
      'div',
      { class: 'filters' },
      h('input', {
        type: 'search',
        'aria-label': '부족한 점 검색',
        placeholder: '항목·근거·조문 검색',
        value: gapFilter.q,
        oninput: (e) => {
          gapFilter.q = e.target.value
          const pos = e.target.selectionStart
          draw()
          const next = main.querySelector('input[aria-label="부족한 점 검색"]')
          if (next) {
            next.focus()
            if (pos !== null) next.setSelectionRange(pos, pos)
          }
        },
      }),
      select(
        gapFilter.status,
        {
          '': '부족한 것 전체',
          critical: '부족·불일치',
          undecided: '미판단 (미응답·상황 확인)',
          stale: '1년 넘음 · 재확인 필요',
          ...statusNames,
        },
        set('status'),
        '상태',
      ),
      select(
        gapFilter.fw,
        { '': '모든 기준', ...Object.fromEntries(state.assessment.frameworks.map((f) => [f.id, f.title])) },
        set('fw'),
        '기준',
      ),
      select(gapFilter.domain, { '': '모든 영역', ...domains }, set('domain'), '영역'),
      select(gapFilter.legal, { '': '법적 의무와 인증 요구', 1: '법적 의무만' }, set('legal'), '의무 구분'),
    ),
    rows.length
      ? h('section', { class: 'panel panel-tight' }, rows)
      : h('p', { class: 'notice' }, '조건에 맞는 항목이 없습니다.'),
    h('h2', {}, '기준 조항별 상태'),
    ...state.assessment.frameworks.map((f) =>
      h(
        'details',
        { class: 'panel' },
        h(
          'summary',
          { class: 'disclosure-head' },
          h(
            'span',
            { class: 'row' },
            h('strong', {}, f.title),
            h('span', { class: 'small muted num' }, `${f.applicable}/${f.total} 적용 · 충족 ${f.counts.met}`),
          ),
        ),
        f.id === 'ismsp'
          ? h(
              'div',
              { class: 'row panel-action-row' },
              h(
                'button',
                { type: 'button', class: 'compact', onclick: () => go('ismsp') },
                '인증기준에서 고시 원문·요건별 상태 보기',
              ),
            )
          : null,
        table(
          ['조항', '이름', '상태', '연결 점검'],
          f.requirements.map((r) => [r.id, r.title, tag(`s-${r.status}`, statusNames[r.status]), r.checks.join(', ')]),
        ),
      ),
    ),
  ]
}

// =========================================================================
// 4-2. ISMS-P 인증기준 (ismsp) — 영역·항목군별 101개 기준, 고시 원문·요건별 상태
// =========================================================================
function ismspView() {
  const fw = state.assessment.frameworks.find((f) => f.id === 'ismsp')
  if (!fw) {
    return [
      h(
        'div',
        { class: 'page-head' },
        h(
          'div',
          { class: 'page-head-main' },
          h('h1', {}, '인증기준'),
          h('p', { class: 'muted' }, 'ISMS 또는 ISMS-P 인증기준 항목과 요건별 이행 현황을 확인합니다.'),
        ),
      ),
      h(
        'div',
        { class: 'notice row between' },
        h('span', {}, '현재 준비할 기준에 ISMS 또는 ISMS-P가 선택되어 있지 않습니다. 상황 입력에서 선택하면 인증기준을 볼 수 있습니다.'),
        h('button', { type: 'button', class: 'primary compact', onclick: () => go('facts') }, '상황 입력으로 이동'),
      ),
    ]
  }

  let byCheck = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
  const linkedCheckRefs = new Map()
  const refreshLinkedChecks = () => {
    byCheck = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
    for (const [cid, list] of linkedCheckRefs) {
      const fresh = byCheck.get(cid)
      if (!fresh) continue
      for (const ref of list) {
        ref.dateEl.hidden = !fresh.answeredAt
        ref.dateEl.textContent = fresh.answeredAt ? `판단일 ${fresh.answeredAt}` : ''
        if (ref.staleEl) ref.staleEl.hidden = !fresh.stale
        if (ref.reconfirmBtn) {
          if (!fresh.stale && !ref.reconfirmBtn.hidden) {
            moveFocusSafely(ref.reconfirmBtn, ref.jumpBtn)
          }
          ref.reconfirmBtn.hidden = !fresh.stale
        }
      }
    }
  }
  const areaKey = (r) => `${r.id.split('.')[0]}. ${r.group}`
  const subKey = (r) => r.id.split('.').slice(0, 2).join('.')
  const subgroupLabel = (code) => (ismspSubgroups[code] ? `${code} ${ismspSubgroups[code]}` : code)
  const areas = [...new Set(fw.requirements.map(areaKey))]
  if (ismspFilter.area && !areas.includes(ismspFilter.area)) ismspFilter.area = ''

  const matchesStatus = (r, st) => {
    if (!st) return true
    if (st === 'open') return isOpen(r)
    if (st === 'critical') return r.status === 'gap' || r.status === 'conflict'
    if (st === 'undecided') return r.status === 'unanswered' || r.status === 'needsFact'
    return r.status === st
  }

  const kpiCounts = {
    critical: fw.counts.gap + fw.counts.conflict,
    partial: fw.counts.partial,
    noEvidence: fw.counts.noEvidence,
    undecided: fw.counts.unanswered + fw.counts.needsFact,
    met: fw.counts.met,
  }
  const kpiCells = [
    ['critical', '부족·불일치', kpiCounts.critical, kpiCounts.critical ? 'is-bad' : ''],
    ['partial', '부분 충족', kpiCounts.partial, kpiCounts.partial ? 'is-warn' : ''],
    ['noEvidence', '증적 부족', kpiCounts.noEvidence, kpiCounts.noEvidence ? 'is-info' : ''],
    ['undecided', '미판단', kpiCounts.undecided, ''],
    ['met', '충족', kpiCounts.met, kpiCounts.met ? 'is-ok' : ''],
  ]

  const kpiRefs = new Map()
  const areaRefs = new Map()
  const critPanels = []
  const listHost = h('div', {})
  const countEl = h('span', { class: 'small muted num' }, '')

  const searchInput = h('input', {
    type: 'search',
    'aria-label': '인증기준 검색',
    placeholder: '항목 번호, 제목, 고시 원문, 요건, 점검 ID로 찾기',
    value: ismspFilter.q,
    oninput: (e) => {
      ismspFilter.q = e.target.value
      renderList()
    },
  })
  const statusSelect = select(
    ismspFilter.status,
    {
      '': '모든 상태',
      open: '부족·개선 필요',
      critical: '부족·불일치',
      undecided: '미판단 (미응답·상황 확인)',
      ...statusNames,
    },
    (v) => {
      ismspFilter.status = v
      renderList()
    },
    '인증기준 상태',
  )
  const resetBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact ghost',
      hidden: true,
      onclick: () => {
        Object.assign(ismspFilter, { status: '', area: '', q: '' })
        searchInput.value = ''
        statusSelect.value = ''
        renderList()
      },
    },
    '필터 초기화',
  )
  const expandAllBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact',
      onclick: () =>
        critPanels.forEach(({ det, populate }) => {
          populate()
          det.open = true
        }),
    },
    '모두 펼치기',
  )
  const collapseAllBtn = h(
    'button',
    {
      type: 'button',
      class: 'compact',
      onclick: () => critPanels.forEach(({ det }) => (det.open = false)),
    },
    '모두 접기',
  )

  const kpiStrip = h(
    'div',
    { class: 'kpi-strip', role: 'group', 'aria-label': '인증기준 상태별 요약 필터' },
    kpiCells.map(([key, label, n, cls]) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'kpi-cell',
          'aria-pressed': ismspFilter.status === key ? 'true' : 'false',
          onclick: () => {
            ismspFilter.status = ismspFilter.status === key ? '' : key
            statusSelect.value = ismspFilter.status
            renderList()
          },
        },
        h('span', { class: 'kpi-label' }, label),
        h('span', { class: `kpi-val ${cls}` }, n),
      )
      kpiRefs.set(key, btn)
      return btn
    }),
  )

  const areaBar = h(
    'div',
    { class: 'chip-row', role: 'group', 'aria-label': '영역 필터' },
    [
      ['', `전체 (${fw.requirements.length})`],
      ...areas.map((aName) => [aName, `${aName} (${fw.requirements.filter((r) => areaKey(r) === aName).length})`]),
    ].map(([val, label]) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'chip-btn',
          'aria-pressed': ismspFilter.area === val ? 'true' : 'false',
          onclick: () => {
            ismspFilter.area = val
            renderList()
          },
        },
        label,
      )
      areaRefs.set(val, btn)
      return btn
    }),
  )

  function criterionEl(r, query) {
    const pts = Array.isArray(r.points) ? r.points : []
    const snippet = query
      ? excerptAround(r.text || '', query) ||
        pts.map((pt) => excerptAround(pt.text, query)).find(Boolean) ||
        null
      : null

    const bodyHost = h('div', {})
    const det = h(
      'details',
      { class: 'crit-item', 'data-req-id': r.id },
      h(
        'summary',
        { class: 'crit-sum' },
        h(
          'div',
          { class: 'crit-sum-main' },
          h(
            'div',
            { class: 'crit-sum-top' },
            h('span', { class: 'crit-id mono' }, highlightText(r.id, query)),
            h('span', { class: 'crit-title' }, highlightText(r.title, query)),
            tag(`s-${r.status}`, statusNames[r.status]),
          ),
          h(
            'div',
            { class: 'small muted num' },
            pts.length ? `요건 ${pts.length}개 · 연결 점검 ${r.checks.length}개` : `연결 점검 ${r.checks.length}개`,
          ),
          snippet ? h('div', { class: 'law-snippet' }, snippet) : null,
        ),
        h('span', { class: 'crit-chevron', 'aria-hidden': 'true' }),
      ),
      bodyHost,
    )

    const renderLinkedCheck = (cid) => {
      const cr = byCheck.get(cid)
      if (!cr) {
        return h(
          'div',
          { class: 'linked-check-row' },
          h('span', { class: 'muted small' }, `${cid} (현재 선택한 기준 외)`),
        )
      }
      const dateEl = h('span', { class: 'small muted check-date', hidden: !cr.answeredAt }, cr.answeredAt ? `판단일 ${cr.answeredAt}` : '')
      const staleEl = cr.stale ? tag('s-stale', '1년 넘음 · 재확인 필요') : null
      const jumpBtn = h(
        'button',
        { type: 'button', class: 'compact', 'data-jump-check': cid, onclick: () => jumpToCheck(cid) },
        '점검 보기',
      )
      const reconfirmBtn = cr.stale
        ? makeReconfirmBtn(cid, () => reconfirmCheck(cid, refreshLinkedChecks))
        : null
      const row = h(
        'div',
        { class: 'linked-check-row', 'data-linked-check': cid },
        h(
          'div',
          { class: 'linked-check-main' },
          h(
            'div',
            { class: 'row' },
            tag(`s-${cr.status}`, statusNames[cr.status]),
            h('span', { class: 'mono small muted' }, cid),
            dateEl,
            staleEl,
            reconfirmBtn,
          ),
          h('div', {}, cr.required),
        ),
        jumpBtn,
      )
      const arr = linkedCheckRefs.get(cid) ?? []
      arr.push({ row, dateEl, staleEl, reconfirmBtn, jumpBtn })
      linkedCheckRefs.set(cid, arr)
      return row
    }

    const populate = () => {
      if (bodyHost.dataset.ready) return
      bodyHost.dataset.ready = '1'
      bodyHost.replaceChildren(
        h(
          'div',
          { class: 'crit-body' },
          r.text
            ? h(
                'div',
                {},
                h('div', { class: 'law-subhead' }, '인증기준 원문 (고시 별표 7)'),
                h('p', { class: 'crit-official' }, highlightText(r.text, query)),
              )
            : null,
          pts.length
            ? h(
                'div',
                {},
                h('div', { class: 'law-subhead' }, `확인 요건별 상태 (${pts.length}개)`),
                h(
                  'div',
                  { class: 'crit-points' },
                  pts.map((pt) => {
                    const pSt = pointStatus(pt, byCheck)
                    return h(
                      'div',
                      { class: 'crit-point', 'data-point-status': pSt },
                      h(
                        'div',
                        { class: 'crit-point-head' },
                        tag(`s-${pSt}`, statusNames[pSt]),
                        h('span', { class: 'crit-point-text' }, highlightText(pt.text, query)),
                      ),
                      h('div', { class: 'linked-checks' }, pt.checks.map(renderLinkedCheck)),
                    )
                  }),
                ),
              )
            : r.checks.length
              ? h(
                  'div',
                  {},
                  h('div', { class: 'law-subhead' }, `연결된 점검 (${r.checks.length}개)`),
                  h('div', { class: 'linked-checks' }, r.checks.map(renderLinkedCheck)),
                )
              : null,
        ),
      )
    }

    det.addEventListener('toggle', () => {
      if (det.open) populate()
    })
    critPanels.push({ det, populate })
    return det
  }

  const renderList = () => {
    critPanels.length = 0
    linkedCheckRefs.clear()
    const q = ismspFilter.q.trim()
    const qLow = q.toLowerCase()

    for (const [k, btn] of kpiRefs) btn.setAttribute('aria-pressed', ismspFilter.status === k ? 'true' : 'false')
    for (const [aVal, btn] of areaRefs) btn.setAttribute('aria-pressed', ismspFilter.area === aVal ? 'true' : 'false')
    statusSelect.value = ismspFilter.status

    const filtered = fw.requirements.filter((r) => {
      if (ismspFilter.area && areaKey(r) !== ismspFilter.area) return false
      if (!matchesStatus(r, ismspFilter.status)) return false
      if (qLow) {
        const hay = [
          r.id,
          r.title,
          r.group,
          subgroupLabel(subKey(r)),
          r.text ?? '',
          ...(r.points ?? []).flatMap((pt) => [
            pt.text,
            ...pt.checks,
            ...pt.checks.map((cid) => byCheck.get(cid)?.check.need ?? ''),
          ]),
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(qLow)) return false
      }
      return true
    })

    countEl.textContent = `${filtered.length}/${fw.requirements.length}항목`
    const hasFilter = Boolean(ismspFilter.status || ismspFilter.area || q)
    resetBtn.hidden = !hasFilter
    expandAllBtn.hidden = filtered.length === 0
    collapseAllBtn.hidden = filtered.length === 0

    if (!filtered.length) {
      listHost.replaceChildren(h('p', { class: 'notice' }, '조건에 맞는 인증기준 항목이 없습니다.'))
      return
    }

    const byArea = Map.groupBy(filtered, areaKey)
    listHost.replaceChildren(
      ...[...byArea].map(([aName, areaReqs]) => {
        const areaCounts = tallyStatuses(areaReqs)
        const areaApplicable = areaReqs.length - areaCounts.na
        const bySub = Map.groupBy(areaReqs, subKey)
        return h(
          'section',
          { class: 'ismsp-area', 'data-area': aName },
          h(
            'div',
            { class: 'ismsp-area-head' },
            h('h2', {}, aName),
            h(
              'div',
              { class: 'ismsp-area-stats' },
              h('span', { class: 'small muted num' }, `${areaReqs.length}항목 · 충족 ${areaCounts.met}/${areaApplicable}`),
              h('div', { class: 'ismsp-area-bar' }, bar(areaCounts)),
            ),
          ),
          ...[...bySub].map(([code, subReqs]) => {
            const metN = subReqs.filter((r) => r.status === 'met').length
            return h(
              'section',
              { class: 'panel crit-group', 'data-subgroup': code },
              h(
                'div',
                { class: 'crit-group-head' },
                h('h3', {}, subgroupLabel(code)),
                h('span', { class: 'small muted num' }, `${subReqs.length}항목 · 충족 ${metN}`),
              ),
              ...subReqs.map((r) => criterionEl(r, q)),
            )
          }),
        )
      }),
    )
  }

  renderList()

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, fw.title),
        h(
          'p',
          { class: 'muted' },
          `적용 ${fw.applicable}/${fw.total}항목 · 충족 ${fw.counts.met}항목 · 항목을 펼치면 고시 원문과 요건별 상태·연결 점검이 나타납니다.`,
        ),
      ),
      h('div', { class: 'row' }, expandAllBtn, collapseAllBtn, resetBtn),
    ),
    kpiStrip,
    h(
      'section',
      { class: 'panel stack' },
      h('div', { class: 'filters' }, searchInput, statusSelect),
      h('div', { class: 'row between' }, areaBar, countEl),
    ),
    listHost,
    h(
      'div',
      { class: 'disclaimer-stack' },
      h(
        'p',
        { class: 'muted small' },
        '상세 원문은 인증 고시 별표 7 원문입니다. 확인 요건은 원문을 바탕으로 이 도구가 나눈 항목이며, KISA 안내서의 세부 확인사항과 다를 수 있습니다.',
      ),
    ),
  ]
}

// =========================================================================
// 5. 상황 검토 (review) — Priority #1
//    핵심: 질문 답변 시 DOM 전체 재렌더 금지(초점·스크롤·열린 묶음 유지),
//    추정 예 vs 확정 예 구분, 미완료 시 '나머지' 비확정 명시, 331조문 빠른 응답성
// =========================================================================
function reviewView() {
  const rootBox = h('div', {}, h('p', { class: 'muted' }, '법령 전문을 불러오는 중…'))

  const mount = () => {
    const titleInput = h('input', {
      value: situation.title,
      placeholder: '예: 해외 상담 SaaS 도입',
      oninput: (e) => {
        situation.title = e.target.value
      },
    })
    const textInput = h('textarea', {
      class: 'tall',
      value: situation.text,
      placeholder: '누가 누구의 어떤 개인정보를, 왜, 어떻게, 어디로 처리하는지 적으세요. 실제 개인정보는 적지 마세요.',
      oninput: (e) => {
        situation.text = e.target.value
      },
    })

    const workspaceHost = h('div', {})
    const savedHost = h('div', {})

    // 영구 마운트되는 질문/결과 DOM 참조
    let ws = null

    const runReview = async ({ resetUI = false, quiet = false } = {}) => {
      if (!situation.text.trim()) return fail(new Error('상황을 적으세요'))
      const seq = ++reviewSeq
      if (!quiet) {
        saved.className = ''
        saved.textContent = '검토 중…'
      }
      try {
        const res = await (
          await api('/api/review', {
            method: 'POST',
            body: JSON.stringify({ text: situation.text, topics: situation.topics }),
          })
        ).json()
        if (seq !== reviewSeq) return
        situation.result = res
        clearAlert()
        saved.className = ''
        saved.textContent = '검토 완료'
        if (resetUI || !ws) {
          reviewOpenTiers.clear()
          reviewOpenTiers.add('direct')
          reviewOpenProvisions.clear()
          situation.tierFilter = 'all'
          situation.resultQuery = ''
          buildWorkspace(res)
        } else {
          patchWorkspace(res)
        }
      } catch (e) {
        if (seq === reviewSeq) fail(e)
      }
    }

    const download = async (full) => {
      try {
        const r = await api('/api/review/document', {
          method: 'POST',
          body: JSON.stringify({
            title: situation.title || '제목 없음',
            text: situation.text,
            topics: situation.topics,
            conclusion: situation.conclusion,
            full,
          }),
        })
        const url = URL.createObjectURL(await r.blob())
        h('a', { href: url, download: '상황검토서.md' }).click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      } catch (e) {
        fail(e)
      }
    }

    const keepReview = () => {
      if (!situation.text.trim()) return fail(new Error('상황을 적으세요'))
      const entry = {
        id: `RV-${crypto.randomUUID().slice(0, 8)}`,
        title: situation.title.trim() || '제목 없음',
        text: situation.text,
        topics: { ...situation.topics },
        conclusion: situation.conclusion,
        createdOn: state.today,
        lawVersion: law.texts.map((t) => `${t.title} ${t.effective}`).join(', '),
      }
      save('reviews', [...state.data.reviews, entry], false, renderSavedList)
    }

    const reopenReview = (v) => {
      situation.title = v.title
      situation.text = v.text
      situation.topics = { ...v.topics }
      situation.conclusion = v.conclusion
      situation.result = null
      titleInput.value = v.title
      textInput.value = v.text
      ws = null
      runReview({ resetUI: true })
    }

    const resetReview = () => {
      situation.title = ''
      situation.text = ''
      situation.topics = {}
      situation.conclusion = ''
      situation.result = null
      titleInput.value = ''
      textInput.value = ''
      ws = null
      workspaceHost.replaceChildren()
      titleInput.focus()
    }

    function buildWorkspace(r) {
      const statusBox = h('section', { class: 'review-status', role: 'status', 'aria-live': 'polite' })
      const statusTitle = h('div', { class: 'review-status-title' })
      const statusCount = h('span', { class: 'small muted num' })
      const statusProgress = h('progress', { class: 'review-progress', max: law.topics.length, value: 0 })
      const statusNote = h('p', { class: 'small' })
      statusBox.append(h('div', { class: 'review-status-head' }, statusTitle, statusCount), statusProgress, statusNote)

      // 왼쪽: 37개 주제 질문 (영구 DOM — 답변 시 절대 재생성·접기·초점 유실 없음)
      const qCountTag = h('span', { class: 'tag s-partial num' })
      const resetTopicsBtn = h(
        'button',
        {
          type: 'button',
          class: 'compact ghost',
          onclick: () => {
            situation.topics = {}
            patchQuestions(situation.result)
            runReview({ quiet: true })
          },
        },
        '질문 초기화',
      )

      const groups = [...Map.groupBy(law.topics, (t) => t.group)]
      const groupRefs = []
      const topicRefs = new Map()
      const orderedTopicIds = []

      const applyTopicPatch = (patch) => {
        situation.topics = { ...situation.topics, ...patch }
        // 낙관적 즉시 UI 갱신 후 서버 계산 반영
        patchQuestions(situation.result)
        runReview({ quiet: true })
      }

      const focusAdjacentTopic = (topicId, delta, colIndex) => {
        const idx = orderedTopicIds.indexOf(topicId)
        if (idx === -1) return
        for (let i = idx + delta; i >= 0 && i < orderedTopicIds.length; i += delta) {
          const nextId = orderedTopicIds[i]
          const ref = topicRefs.get(nextId)
          if (ref && ref.groupDetails.open) {
            const btn = colIndex === 0 ? ref.yesBtn : ref.noBtn
            btn.focus()
            return
          }
        }
      }

      const isUnmatchedOpen = (curR, t) => {
        if (situation.topics[t.id]) return false
        const topicHit = curR.topics.find((x) => x.id === t.id)
        if (topicHit?.matched?.length) return false
        if (curR.overruled.some((o) => o.title === t.title && o.matched.length)) return false
        return curR.open.includes(t.id)
      }

      const groupNodes = groups.map(([groupName, ts], gIdx) => {
        const openInGroup = ts.filter((t) => r.open.includes(t.id))
        const badgeEl = h('span', { class: 'tag s-partial num' })
        const detailsEl = h('details', { class: 'panel topic-group', open: openInGroup.length > 0 })
        const summaryEl = h('summary', {}, h('span', {}, groupName), badgeEl)

        const rowNodes = ts.map((t) => {
          orderedTopicIds.push(t.id)
          const hintEl = h('div', { class: 'topic-hint', hidden: true })
          const yesBtn = h(
            'button',
            {
              type: 'button',
              class: 'choice-btn',
              'data-topic': t.id,
              'data-choice': 'yes',
              'aria-pressed': 'false',
              onclick: () => applyTopicPatch({ [t.id]: 'yes' }),
              onkeydown: (e) => {
                if (e.key === 'ArrowRight') {
                  e.preventDefault()
                  noBtn.focus()
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  focusAdjacentTopic(t.id, 1, 0)
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  focusAdjacentTopic(t.id, -1, 0)
                }
              },
            },
            '예',
          )
          const noBtn = h(
            'button',
            {
              type: 'button',
              class: 'choice-btn',
              'data-topic': t.id,
              'data-choice': 'no',
              'aria-pressed': 'false',
              onclick: () => applyTopicPatch({ [t.id]: 'no' }),
              onkeydown: (e) => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault()
                  yesBtn.focus()
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  focusAdjacentTopic(t.id, 1, 1)
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  focusAdjacentTopic(t.id, -1, 1)
                }
              },
            },
            '아니오',
          )
          topicRefs.set(t.id, { topic: t, hintEl, yesBtn, noBtn, groupDetails: detailsEl })
          return h(
            'div',
            { class: 'topic-row', 'data-topic-row': t.id },
            h('div', { class: 'topic-text' }, h('div', { class: 'topic-q' }, t.q), hintEl),
            h('div', { class: 'topic-choices', role: 'group', 'aria-label': t.q }, yesBtn, noBtn),
          )
        })

        const bulkBtn = h(
          'button',
          {
            type: 'button',
            class: 'compact',
            'data-bulk-group': groupName,
            onclick: () => {
              const curR = situation.result
              const remaining = ts.filter((t) => isUnmatchedOpen(curR, t))
              if (!remaining.length) return
              const patch = Object.fromEntries(remaining.map((t) => [t.id, 'no']))
              applyTopicPatch(patch)
              // 다음 미응답 묶음의 첫 질문으로 초점 이동(초점 유실 방지)
              let moved = false
              for (let offset = 1; offset < groupRefs.length; offset++) {
                const nextG = (gIdx + offset) % groupRefs.length
                const candidate = groupRefs[nextG].topics.find((t) => isUnmatchedOpen(curR, t))
                if (candidate) {
                  groupRefs[nextG].detailsEl.open = true
                  topicRefs.get(candidate.id)?.yesBtn.focus()
                  moved = true
                  break
                }
              }
              if (!moved) summaryEl.focus()
            },
          },
          '찾지 못한 남은 질문 모두 아니오',
        )

        groupRefs.push({ groupName, topics: ts, detailsEl, summaryEl, badgeEl, bulkBtn })
        detailsEl.append(
          summaryEl,
          h('div', { class: 'topic-group-body' }, h('div', { class: 'topic-rows' }, rowNodes), h('div', { class: 'topic-group-foot' }, bulkBtn)),
        )
        return detailsEl
      })

      const qCol = h(
        'div',
        { class: 'review-q-col' },
        h(
          'div',
          { class: 'section-bar' },
          h('div', { class: 'row' }, h('h2', {}, '이 상황에 해당하나요?'), qCountTag),
          resetTopicsBtn,
        ),
        h(
          'div',
          { class: 'topic-legend' },
          h('span', {}, h('span', { class: 'swatch swatch-suggest' }, '예(추정)'), '글에서 찾음(미확정)'),
          h('span', {}, h('span', { class: 'swatch swatch-yes' }, '예'), '직접 확인'),
          h('span', {}, h('span', { class: 'swatch swatch-no' }, '아니오'), '해당 없음'),
        ),
        ...groupNodes,
      )

      // 오른쪽: 결과 영역 (티어 요약 + 주제별 질문 + 관련 점검 + 331개 조문 + 검토 의견)
      const tierStrip = h('div', { class: 'tier-strip', role: 'group', 'aria-label': '조문 분류별 요약' })
      const tierStripRefs = new Map()
      for (const [k, label] of Object.entries(tiers)) {
        const countEl = h('span', { class: 'tier-btn-count' }, '0')
        const subEl = h('span', { class: 'tier-btn-sub', hidden: true }, '미확정')
        const btn = h(
          'button',
          {
            type: 'button',
            class: 'tier-btn',
            'data-tier-btn': k,
            'aria-pressed': 'false',
            onclick: () => {
              situation.tierFilter = situation.tierFilter === k ? 'all' : k
              if (situation.tierFilter !== 'all') reviewOpenTiers.add(k)
              patchResults(situation.result)
            },
          },
          h('span', { class: 'tier-btn-name' }, label),
          countEl,
          subEl,
        )
        tierStripRefs.set(k, { btn, countEl, subEl })
        tierStrip.append(btn)
      }

      const matchedTopicsBox = h('div', {})
      const relatedChecksBox = h('div', {})
      const provisionsHeading = h('h2', {}, '')
      const resultSearchInput = h('input', {
        type: 'search',
        'aria-label': '검토 결과 조문 검색',
        placeholder: '결과 내 조문 검색',
        value: situation.resultQuery,
        oninput: (e) => {
          situation.resultQuery = e.target.value
          patchProvisions(situation.result)
        },
      })
      const tierPanelsHost = h('div', {})

      // 검토 의견 textarea는 영구 마운트하여 입력 중 초점 유지
      const conclusionInput = h('textarea', {
        'aria-label': '검토 의견',
        placeholder: '검토 결론, 추가로 확인할 사실, 보완 조치를 적으세요.',
        value: situation.conclusion,
        oninput: (e) => {
          situation.conclusion = e.target.value
        },
      })

      const conclusionSection = h(
        'section',
        { class: 'panel stack' },
        h('h3', {}, '검토 의견'),
        conclusionInput,
        h(
          'div',
          { class: 'row' },
          h('button', { type: 'button', class: 'primary', onclick: keepReview }, '검토 저장'),
          h('button', { type: 'button', onclick: () => download(false) }, '검토서 내려받기'),
          h('button', { type: 'button', onclick: () => download(true) }, '전체 조문 포함 내려받기'),
        ),
        h('p', { class: 'muted small' }, '낱말과 조문 연결로 찾은 결과이며 법률 판단이 아닙니다.'),
      )

      const rCol = h(
        'div',
        { class: 'review-r-col' },
        tierStrip,
        matchedTopicsBox,
        relatedChecksBox,
        h(
          'div',
          { class: 'section-bar' },
          provisionsHeading,
          h('div', { class: 'row' }, resultSearchInput),
        ),
        tierPanelsHost,
        conclusionSection,
      )

      ws = {
        statusBox,
        statusTitle,
        statusCount,
        statusProgress,
        statusNote,
        qCountTag,
        resetTopicsBtn,
        groupRefs,
        topicRefs,
        tierStripRefs,
        matchedTopicsBox,
        relatedChecksBox,
        provisionsHeading,
        tierPanelsHost,
      }

      workspaceHost.replaceChildren(statusBox, h('div', { class: 'review-grid' }, qCol, rCol))
      patchWorkspace(r)
    }

    function patchQuestions(r) {
      if (!ws || !r) return
      const matchedMap = new Map(r.topics.map((t) => [t.id, t.matched]))
      const overruledMap = new Map(r.overruled.map((o) => [o.title, o.matched]))

      // 낙관적 계산을 위해 로컬 situation.topics도 함께 반영
      let openTotal = 0
      for (const g of ws.groupRefs) {
        let openInGroup = 0
        let yesInGroup = 0
        for (const t of g.topics) {
          const ref = ws.topicRefs.get(t.id)
          const explicit = situation.topics[t.id]
          const matched = matchedMap.get(t.id) ?? []
          const overruledMatched = overruledMap.get(t.title) ?? []
          const isTopicOpen = !explicit && matched.length === 0 && overruledMatched.length === 0 && r.open.includes(t.id)
          if (isTopicOpen) openInGroup++

          if (explicit === 'yes') {
            yesInGroup++
            ref.yesBtn.className = 'choice-btn is-yes'
            ref.yesBtn.textContent = '예'
            ref.yesBtn.setAttribute('aria-pressed', 'true')
            ref.yesBtn.setAttribute('data-state', 'answered')
            ref.noBtn.className = 'choice-btn'
            ref.noBtn.setAttribute('aria-pressed', 'false')
            if (matched.length) {
              ref.hintEl.hidden = false
              ref.hintEl.className = 'topic-hint muted'
              ref.hintEl.textContent = `글에서 찾음: ${matched.join(', ')} · 예로 확정됨`
            } else {
              ref.hintEl.hidden = true
            }
          } else if (explicit === 'no') {
            ref.yesBtn.className = 'choice-btn'
            ref.yesBtn.textContent = '예'
            ref.yesBtn.setAttribute('aria-pressed', 'false')
            ref.yesBtn.removeAttribute('data-state')
            ref.noBtn.className = 'choice-btn is-no'
            ref.noBtn.setAttribute('aria-pressed', 'true')
            const kw = overruledMatched.length ? overruledMatched : matched
            if (kw.length) {
              ref.hintEl.hidden = false
              ref.hintEl.className = 'topic-hint is-overruled'
              ref.hintEl.textContent = `글에 낱말(${kw.join(', ')})이 있지만 아니오로 답함`
            } else {
              ref.hintEl.hidden = true
            }
          } else if (matched.length > 0) {
            // 추정 '예'는 확정 '예'와 시각적·의미적으로 명확히 구분
            yesInGroup++
            ref.yesBtn.className = 'choice-btn is-suggested'
            ref.yesBtn.textContent = '예 (추정)'
            ref.yesBtn.setAttribute('aria-pressed', 'false')
            ref.yesBtn.setAttribute('data-state', 'suggested')
            ref.noBtn.className = 'choice-btn'
            ref.noBtn.setAttribute('aria-pressed', 'false')
            ref.hintEl.hidden = false
            ref.hintEl.className = 'topic-hint is-suggest'
            ref.hintEl.textContent = `글에서 추정: ${matched.join(', ')} — 눌러 확정하거나 아니오 선택`
          } else {
            ref.yesBtn.className = 'choice-btn'
            ref.yesBtn.textContent = '예'
            ref.yesBtn.setAttribute('aria-pressed', 'false')
            ref.yesBtn.removeAttribute('data-state')
            ref.noBtn.className = 'choice-btn'
            ref.noBtn.setAttribute('aria-pressed', 'false')
            ref.hintEl.hidden = true
          }
        }
        openTotal += openInGroup
        g.badgeEl.className = `tag num ${openInGroup ? 's-partial' : 's-met'}`
        g.badgeEl.textContent = openInGroup ? `${openInGroup}개 남음` : `완료${yesInGroup ? ` · 예 ${yesInGroup}` : ''}`
        g.bulkBtn.disabled = openInGroup === 0
        g.bulkBtn.textContent = '찾지 못한 남은 질문 모두 아니오'
      }

      ws.qCountTag.className = `tag num ${openTotal ? 's-partial' : 's-met'}`
      ws.qCountTag.textContent = openTotal ? `${openTotal}개 남음` : '답변 완료'
      ws.resetTopicsBtn.disabled = Object.keys(situation.topics).length === 0
    }

    function patchProvisions(r) {
      if (!ws || !r) return
      const q = situation.resultQuery.trim().toLowerCase()
      const totalItems = r.items.length
      ws.provisionsHeading.textContent = `조문 ${totalItems}개 전체`

      const visibleTiers = situation.tierFilter === 'all' ? Object.entries(tiers) : [[situation.tierFilter, tiers[situation.tierFilter]]]
      const nodes = visibleTiers.map(([k, label]) => {
        const allInTier = r.items.filter((i) => i.tier === k)
        const list = q
          ? allInTier.filter((i) => {
              const p = law.byId.get(i.id)
              return `${lawName(p)} ${i.reasons.join(' ')}`.toLowerCase().includes(q)
            })
          : allInTier
        const isOpenTier = reviewOpenTiers.has(k) || situation.tierFilter === k || Boolean(q)
        const bodyHost = h('div', { class: 'tier-panel-body' })
        const det = h(
          'details',
          { class: 'panel tier-panel', open: isOpenTier, 'data-tier': k },
          h(
            'summary',
            {},
            h(
              'span',
              { class: 'row' },
              h('strong', {}, `${label} ${allInTier.length}개`),
              q ? h('span', { class: 'small muted num' }, `(필터 ${list.length}개)`) : null,
              k === 'rest' && r.open.length > 0 ? tag('s-partial', '질문 완료 전 미확정') : null,
            ),
            h('span', { class: 'small muted' }, isOpenTier ? '' : '펼쳐서 보기'),
          ),
          bodyHost,
        )

        const fillTier = () => {
          if (bodyHost.dataset.filled) return
          bodyHost.dataset.filled = '1'
          const kids = []
          if (k === 'rest' && r.open.length > 0) {
            kids.push(
              h(
                'div',
                { class: 'notice is-warn small' },
                `아직 답하지 않은 질문이 ${r.open.length}개 남아 있습니다. 모든 질문에 답하기 전까지 '나머지' 조문을 무관한 조문으로 보지 마세요.`,
              ),
            )
          }
          if (k === 'confirm' && r.open.length > 0) {
            kids.push(
              h(
                'div',
                { class: 'notice small' },
                `왼쪽의 남은 질문 ${r.open.length}개에 예·아니오로 답하면 해당 조문이 '직접 관련'이나 '나머지'로 정리됩니다.`,
              ),
            )
          }
          if (!list.length) {
            kids.push(h('p', { class: 'small muted' }, '해당하는 조문이 없습니다.'))
          } else {
            for (const item of list) {
              const p = law.byId.get(item.id)
              kids.push(
                provisionEl(p, {
                  reasons: item.reasons,
                  query: situation.resultQuery,
                  defaultOpen: reviewOpenProvisions.has(p.id),
                  onToggle: (opened) => {
                    if (opened) reviewOpenProvisions.add(p.id)
                    else reviewOpenProvisions.delete(p.id)
                  },
                }),
              )
            }
          }
          bodyHost.replaceChildren(...kids)
        }

        if (isOpenTier) fillTier()
        det.addEventListener('toggle', () => {
          if (det.open) {
            reviewOpenTiers.add(k)
            fillTier()
          } else {
            reviewOpenTiers.delete(k)
          }
        })
        return det
      })

      ws.tierPanelsHost.replaceChildren(...nodes)
    }

    function patchResults(r) {
      if (!ws || !r) return
      const totalTopics = law.topics.length
      const doneTopics = totalTopics - r.open.length
      ws.statusProgress.max = totalTopics
      ws.statusProgress.value = doneTopics
      if (r.open.length > 0) {
        ws.statusBox.className = 'review-status is-incomplete'
        ws.statusTitle.textContent = `검토 미완료 · 질문 ${r.open.length}개 남음`
        ws.statusCount.textContent = `${totalTopics}개 주제 중 ${doneTopics}개 확인됨`
        ws.statusNote.textContent =
          "글의 낱말만으로는 일부 주제만 찾습니다. 남은 질문에 모두 답해야 '확인 필요' 조문이 정리되고 '나머지' 조문을 확정할 수 있습니다."
      } else {
        ws.statusBox.className = 'review-status is-complete'
        ws.statusTitle.textContent = `질문 ${totalTopics}개 모두 확인 완료`
        ws.statusCount.textContent = `전체 조문 ${r.items.length}개 분류 완료`
        ws.statusNote.textContent = '모든 주제를 확인했습니다. 직접 관련·항상 확인·함께 볼 조문을 검토하고 아래에 검토 의견을 남기세요.'
      }

      for (const [k, { btn, countEl, subEl }] of ws.tierStripRefs) {
        const n = r.items.filter((i) => i.tier === k).length
        countEl.textContent = String(n)
        btn.setAttribute('aria-pressed', situation.tierFilter === k ? 'true' : 'false')
        if (k === 'rest') subEl.hidden = r.open.length === 0
      }

      // 찾은 주제와 확인할 질문
      ws.matchedTopicsBox.replaceChildren(
        h(
          'details',
          { class: 'panel', open: r.topics.length > 0 && r.topics.length <= 6 },
          h(
            'summary',
            { class: 'disclosure-head' },
            h('span', { class: 'row' }, h('strong', {}, `찾은 주제와 확인할 질문 (${r.topics.length}개)`)),
          ),
          r.topics.length
            ? r.topics.map((t) =>
                h(
                  'div',
                  { class: 'topic-ask-item' },
                  h(
                    'div',
                    { class: 'row' },
                    h('strong', {}, t.title),
                    h('span', { class: 'small muted' }, t.matched.length ? `낱말: ${t.matched.join(', ')}` : '직접 선택(예)'),
                  ),
                  h('ul', {}, t.ask.map((q) => h('li', {}, q))),
                ),
              )
            : h('p', { class: 'small muted' }, '찾은 주제가 없습니다. 왼쪽 질문에 답하거나 상황을 더 구체적으로 적으세요.'),
          r.overruled.length
            ? h(
                'p',
                { class: 'small muted' },
                `글에 낱말이 있지만 아니오로 답한 주제: ${r.overruled.map((o) => `${o.title}(${o.matched.join(', ')})`).join(', ')}`,
              )
            : null,
        ),
      )

      // 우리 조직의 관련 점검 상태
      const byCheck = new Map(state.assessment.checks.map((c) => [c.check.id, c]))
      const linkedChecks = r.checks.map((id) => byCheck.get(id)).filter((c) => c && c.status !== 'na')
      if (linkedChecks.length) {
        ws.relatedChecksBox.replaceChildren(
          h(
            'details',
            { class: 'panel', open: false },
            h(
              'summary',
              { class: 'disclosure-head' },
              h(
                'span',
                { class: 'row' },
                h('strong', {}, `우리 조직의 관련 점검 상태 (${linkedChecks.length}건)`),
                h(
                  'span',
                  { class: 'small muted num' },
                  `부족·개선 필요 ${linkedChecks.filter(isOpen).length}건`,
                ),
              ),
            ),
            table(
              ['상태', '점검', ''],
              linkedChecks.map((c) => [
                tag(`s-${c.status}`, statusNames[c.status]),
                c.required,
                h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(c.check.id) }, '보기'),
              ]),
            ),
          ),
        )
      } else {
        ws.relatedChecksBox.replaceChildren()
      }

      patchProvisions(r)
    }

    function patchWorkspace(r) {
      patchQuestions(r)
      patchResults(r)
    }

    function renderSavedList() {
      if (!state.data.reviews.length) {
        savedHost.replaceChildren()
        return
      }
      savedHost.replaceChildren(
        h('h2', {}, `저장한 검토 (${state.data.reviews.length}건)`),
        h(
          'section',
          { class: 'panel panel-tight' },
          table(
            ['날짜', '제목', '주제 답변', '적용 원문(시행일)', ''],
            state.data.reviews.map((v) => [
              v.createdOn,
              v.title,
              `${Object.keys(v.topics ?? {}).length}개`,
              v.lawVersion,
              h(
                'div',
                { class: 'row' },
                h('button', { type: 'button', class: 'compact', onclick: () => reopenReview(v) }, '열기'),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'compact danger',
                    onclick: () =>
                      confirm('이 검토를 삭제할까요?') &&
                      save(
                        'reviews',
                        state.data.reviews.filter((x) => x.id !== v.id),
                        false,
                        renderSavedList,
                      ),
                  },
                  '삭제',
                ),
              ),
            ]),
            new Set([0, 2]),
          ),
        ),
      )
    }

    const composer = h(
      'section',
      { class: 'panel' },
      field('제목', titleInput),
      field('상황', textInput),
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'primary', onclick: () => runReview({ resetUI: !ws }) }, '전체 조문 검토'),
        h('button', { type: 'button', class: 'ghost', onclick: resetReview }, '새로 쓰기'),
      ),
    )

    rootBox.replaceChildren(composer, workspaceHost, savedHost)
    renderSavedList()
    if (situation.result) {
      buildWorkspace(situation.result)
    }
  }

  needLaw().then(mount).catch(fail)

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '상황 검토'),
        h(
          'p',
          { class: 'muted' },
          '실제 상황이나 계획을 적으면 개인정보 보호법·시행령·안전성 확보조치 기준의 모든 조문을 나눠 보여 줍니다. 아니오라고 답하지 않은 주제의 조문은 확인 필요로 남깁니다.',
        ),
      ),
    ),
    rootBox,
  ]
}

// =========================================================================
// 6. 법령 전문 (law) — Priority #2
// =========================================================================
function resolveArticleId(raw) {
  const s = raw.trim().replace(/\s+/g, ' ')
  if (!s || !law) return null
  if (law.byId.has(s)) return s

  // "법 제28조의8" -> "제28조의8"
  const stripLaw = s.replace(/^법\s*/, '')
  if (law.byId.has(stripLaw)) return stripLaw

  // 정규화: 시행령/영/기준/고시 + 번호
  const m = /^(법|시행령|영|안전성 확보조치 기준|고시|기준)?\s*(?:제)?(\d+)(?:조)?(?:(?:의|-)(\d+))?$/.exec(s)
  if (m) {
    const pref = !m[1] || m[1] === '법' ? '' : m[1] === '시행령' || m[1] === '영' ? '영 ' : '기준 '
    const num = `제${m[2]}조${m[3] ? `의${m[3]}` : ''}`
    const candidate = `${pref}${num}`
    if (law.byId.has(candidate)) return candidate
  }

  // 별표 매칭 ("별표 2", "별표2", "영 별표 2", "기준 별표")
  const norm = s.replace(/\s+/g, '')
  const exactNorm = law.provisions.find((p) => p.id.replace(/\s+/g, '') === norm || lawIdText(p).replace(/\s+/g, '') === norm)
  if (exactNorm) return exactNorm.id

  const byAnnex = law.provisions.find((p) => p.kind === 'annex' && p.id.replace(/\s+/g, '').includes(norm))
  if (byAnnex) return byAnnex.id

  const partial = law.provisions.find(
    (p) => p.id.includes(s) || lawIdText(p).includes(s) || p.title.includes(s),
  )
  return partial ? partial.id : null
}

function lawView() {
  const box = h('div', {}, h('p', { class: 'muted' }, '법령 전문을 불러오는 중…'))

  needLaw()
    .then(() => {
      const listHost = h('div', {})
      const countEl = h('span', { class: 'small muted num' }, '')
      const jumpStatus = h('span', { class: 'small muted', role: 'status', 'aria-live': 'polite' }, '')
      const datalistId = 'law-article-ids'
      const datalist = h(
        'datalist',
        { id: datalistId },
        law.provisions.map((p) => h('option', { value: p.id, label: `${lawIdText(p)} ${p.title}` })),
      )
      const jumpInput = h('input', {
        id: 'law-jump-input',
        type: 'text',
        list: datalistId,
        'aria-label': '조문 번호로 바로 이동',
        placeholder: '예: 제28조의8, 영 30, 별표 2',
      })
      const searchInput = h('input', {
        type: 'search',
        'aria-label': '조문 검색',
        placeholder: '조문 번호, 제목, 본문 낱말',
        value: lawFilter.q,
      })

      const sourceCounts = Object.fromEntries(
        ['law', 'decree', 'safeguard'].map((s) => [s, law.provisions.filter((p) => p.source === s).length]),
      )
      const sourceSelect = select(
        lawFilter.source,
        {
          '': `모든 원문 (${law.provisions.length})`,
          law: `개인정보 보호법 (${sourceCounts.law})`,
          decree: `시행령 (${sourceCounts.decree})`,
          safeguard: `안전성 확보조치 기준 (${sourceCounts.safeguard})`,
        },
        (v) => {
          lawFilter.source = v
          fill()
        },
        '원문',
      )
      const roleSelect = select(
        lawFilter.role,
        { '': '모든 역할', ...roleNames },
        (v) => {
          lawFilter.role = v
          fill()
        },
        '역할',
      )

      const upcomingBtn = h(
        'button',
        {
          type: 'button',
          class: 'chip-btn',
          'aria-pressed': lawFilter.upcomingOnly ? 'true' : 'false',
          onclick: () => {
            lawFilter.upcomingOnly = !lawFilter.upcomingOnly
            upcomingBtn.setAttribute('aria-pressed', lawFilter.upcomingOnly ? 'true' : 'false')
            fill()
          },
        },
        `시행 예정 포함 (${law.provisions.filter((p) => !p.text || p.upcoming || p.pending).length})`,
      )
      const annexBtn = h(
        'button',
        {
          type: 'button',
          class: 'chip-btn',
          'aria-pressed': lawFilter.annexOnly ? 'true' : 'false',
          onclick: () => {
            lawFilter.annexOnly = !lawFilter.annexOnly
            annexBtn.setAttribute('aria-pressed', lawFilter.annexOnly ? 'true' : 'false')
            fill()
          },
        },
        `별표만 (${law.provisions.filter((p) => p.kind === 'annex').length})`,
      )

      const resetBtn = h(
        'button',
        {
          type: 'button',
          class: 'compact ghost',
          onclick: () => {
            Object.assign(lawFilter, { q: '', source: '', role: '', upcomingOnly: false, annexOnly: false })
            searchInput.value = ''
            sourceSelect.value = ''
            roleSelect.value = ''
            upcomingBtn.setAttribute('aria-pressed', 'false')
            annexBtn.setAttribute('aria-pressed', 'false')
            jumpStatus.textContent = ''
            fill()
          },
        },
        '필터 초기화',
      )

      const fill = (openId = '') => {
        const q = lawFilter.q.trim()
        const qLow = q.toLowerCase()
        const hit = law.provisions.filter((p) => {
          if (lawFilter.source && p.source !== lawFilter.source) return false
          if (lawFilter.role && p.role !== lawFilter.role) return false
          if (lawFilter.upcomingOnly && p.text && !p.upcoming && !p.pending) return false
          if (lawFilter.annexOnly && p.kind !== 'annex') return false
          if (
            qLow &&
            !`${lawIdText(p)} ${p.id} ${p.title} ${p.text} ${p.upcoming?.text ?? ''} ${p.pending ?? ''}`
              .toLowerCase()
              .includes(qLow)
          ) {
            return false
          }
          return true
        })

        countEl.textContent = `${hit.length}/${law.provisions.length}개`
        resetBtn.hidden = !(q || lawFilter.source || lawFilter.role || lawFilter.upcomingOnly || lawFilter.annexOnly)

        if (!hit.length) {
          listHost.replaceChildren(h('p', { class: 'notice' }, '조건에 맞는 조문이 없습니다.'))
          return
        }

        const chapters = Map.groupBy(
          hit,
          (p) => `${law.texts.find((t) => t.id === p.source).title} · ${p.chapter}`,
        )
        listHost.replaceChildren(
          ...[...chapters].map(([chapterTitle, ps]) =>
            h(
              'section',
              { class: 'panel' },
              h(
                'div',
                { class: 'row between' },
                h('h3', {}, chapterTitle),
                h('span', { class: 'small muted num' }, `${ps.length}개`),
              ),
              ...ps.map((p) => provisionEl(p, { query: q, defaultOpen: p.id === openId })),
            ),
          ),
        )
      }

      searchInput.addEventListener('input', (e) => {
        lawFilter.q = e.target.value
        fill()
      })

      const jumpForm = h(
        'form',
        {
          class: 'jump-form',
          onsubmit: (e) => {
            e.preventDefault()
            const targetId = resolveArticleId(jumpInput.value)
            if (!targetId) {
              jumpStatus.textContent = '일치하는 조문을 찾지 못했습니다.'
              return
            }
            const p = law.byId.get(targetId)
            // 현재 필터에 가려져 있다면 필터 해제 후 이동
            let el = listHost.querySelector(`details.law[data-law-id="${CSS.escape(targetId)}"]`)
            let cleared = false
            if (!el) {
              Object.assign(lawFilter, { q: '', source: '', role: '', upcomingOnly: false, annexOnly: false })
              searchInput.value = ''
              sourceSelect.value = ''
              roleSelect.value = ''
              upcomingBtn.setAttribute('aria-pressed', 'false')
              annexBtn.setAttribute('aria-pressed', 'false')
              cleared = true
              fill(targetId)
              el = listHost.querySelector(`details.law[data-law-id="${CSS.escape(targetId)}"]`)
            }
            if (el) {
              listHost.querySelectorAll('details.law.is-jumped').forEach((x) => x.classList.remove('is-jumped'))
              el.open = true
              el.classList.add('is-jumped')
              scrollIntoViewSafe(el)
              const sum = el.querySelector('summary')
              if (sum) sum.focus()
              jumpStatus.textContent = cleared
                ? `필터를 해제하고 ${lawName(p)}(으)로 이동했습니다.`
                : `${lawName(p)}(으)로 이동했습니다.`
            }
          },
        },
        jumpInput,
        h('button', { type: 'submit', class: 'primary' }, '이동'),
      )

      box.replaceChildren(
        datalist,
        h(
          'details',
          { class: 'panel' },
          h(
            'summary',
            { class: 'disclosure-head' },
            h(
              'span',
              { class: 'row' },
              h('strong', {}, '적용 원문 정보'),
              h('span', { class: 'small muted' }, law.texts.map((t) => `${t.title}(시행 ${t.effective})`).join(' · ')),
            ),
          ),
          table(
            ['원문', '판', '시행일', '내려받은 날'],
            law.texts.map((t) => [t.title, t.version, t.effective, t.fetchedOn]),
            new Set([2, 3]),
          ),
        ),
        h(
          'section',
          { class: 'panel law-controls' },
          h(
            'div',
            { class: 'law-search-row' },
            h('div', { class: 'field-wrap' }, h('label', { class: 'field', for: 'law-jump-input' }, h('span', {}, '조문 번호 이동')), jumpForm),
            h('div', { class: 'field-wrap' }, field('조문·본문 검색', searchInput)),
          ),
          h('div', { class: 'filters' }, sourceSelect, roleSelect),
          h(
            'div',
            { class: 'row between' },
            h('div', { class: 'chip-row' }, upcomingBtn, annexBtn, resetBtn),
            countEl,
          ),
          jumpStatus,
        ),
        listHost,
      )
      fill()
    })
    .catch(fail)

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '법령 전문'),
        h('p', { class: 'muted' }, '현행 조문, 시행 예정 조문, 별표, 부칙을 모두 담았습니다.'),
      ),
    ),
    box,
  ]
}

// =========================================================================
// 7. 처리 흐름 (flows)
// =========================================================================
const flowFields = {
  name: ['업무 이름', '예: 회원 가입·관리'],
  purpose: ['처리 목적', '예: 회원 관리와 주문 이행'],
  subjects: ['정보주체', '예: 쇼핑몰 회원'],
  items: ['개인정보 항목', '예: 이름, 휴대전화번호'],
  legalBasis: ['처리 근거', '예: 법 제15조①4 계약 이행'],
  source: ['수집 출처', '예: 본인 입력'],
  retention: ['보유기간', '예: 회원 탈퇴 시까지'],
  destruction: ['파기 방법', '예: DB 영구 삭제'],
  processors: ['처리 위탁', '없으면 비움'],
  systems: ['시스템', '예: 쇼핑몰 DB'],
}

const transferBasisOptions = {
  '': '선택',
  consent: '별도 동의 (법 제28조의8①1)',
  law: '법률·조약 (①2)',
  contract: '계약 이행을 위한 위탁·보관 (①3)',
  certified: '이전받는 자의 인증 (①4)',
  adequacy: '보호수준 동등성 인정 (①5)',
}

const transferFields = [
  ['basis', '이전 근거', 'select', transferBasisOptions, ''],
  ['items', '이전 항목', 'text', null, '예: 이름, 연락처, 상담 내용'],
  ['country', '국가', 'text', null, '예: 미국'],
  ['timing', '시기', 'text', null, '예: 상담 접수 시'],
  ['method', '방법', 'text', null, '예: 네트워크 전송(TLS)'],
  ['recipient', '받는 자', 'text', null, '예: Example Desk Inc.'],
  ['contact', '받는 자 연락처', 'text', null, '예: privacy@example.com'],
  ['purpose', '이용 목적', 'text', null, '예: 상담 시스템 운영'],
  ['retention', '보유·이용 기간', 'text', null, '예: 계약 종료 시까지'],
  ['refusal', '거부 방법·절차·효과', 'wide', null, '예: 고객센터로 거부 요청 가능, 거부 시 상담 이용 제한'],
]

const provisionBasisOptions = {
  '': '선택',
  consent: '동의',
  law: '제15조①2·3·5~7 목적 범위',
  related: '제17조④ 합리적 관련 범위',
}

const provisionFields = [
  ['basis', '제공 근거', 'select', provisionBasisOptions, ''],
  ['recipient', '제공받는 자', 'text', null, '예: 예시택배'],
  ['purpose', '이용 목적', 'text', null, '예: 상품 배송'],
  ['items', '제공 항목', 'text', null, '예: 이름, 주소, 휴대전화번호'],
  ['retention', '보유·이용 기간', 'text', null, '예: 배송 완료 후 3개월'],
]

const emptyTransfer = (prefill = {}) => ({
  basis: '',
  items: '',
  country: '',
  timing: '',
  method: '',
  recipient: '',
  contact: '',
  purpose: '',
  retention: '',
  refusal: '',
  ...prefill,
})

const emptyProvision = (prefill = {}) => ({
  basis: '',
  recipient: '',
  purpose: '',
  items: '',
  retention: '',
  ...prefill,
})

const TRANSFER_ENTRY_ISSUE_RE = /^국외 이전 (\d+)\(/
const PROVISION_ENTRY_ISSUE_RE = /^제3자 제공 (\d+)\(/
const LEGACY_TRANSFER_ISSUE = '국외 이전을 한 줄로만 적었습니다'
const LEGACY_PROVISION_ISSUE = '제3자 제공을 한 줄로만 적었습니다'

const flowOpenMap = new Map()

function partitionFlowIssues(flow, allIssues) {
  const own = allIssues.filter((i) => i.flowId === flow.id)
  const transferCount = flow.transfers?.length ?? 0
  const provisionCount = flow.provisions?.length ?? 0
  const general = []
  const legacyTransfers = []
  const legacyProvisions = []
  const byTransfer = new Map()
  const byProvision = new Map()

  for (const iss of own) {
    const tm = TRANSFER_ENTRY_ISSUE_RE.exec(iss.issue)
    if (tm) {
      const idx = Number(tm[1]) - 1
      if (idx >= 0 && idx < transferCount) {
        const list = byTransfer.get(idx) ?? []
        list.push(iss)
        byTransfer.set(idx, list)
        continue
      }
    }
    const pm = PROVISION_ENTRY_ISSUE_RE.exec(iss.issue)
    if (pm) {
      const idx = Number(pm[1]) - 1
      if (idx >= 0 && idx < provisionCount) {
        const list = byProvision.get(idx) ?? []
        list.push(iss)
        byProvision.set(idx, list)
        continue
      }
    }
    if (iss.issue === LEGACY_TRANSFER_ISSUE && flow.overseas && !transferCount) {
      legacyTransfers.push(iss)
      continue
    }
    if (iss.issue === LEGACY_PROVISION_ISSUE && flow.thirdParties && !provisionCount) {
      legacyProvisions.push(iss)
      continue
    }
    general.push(iss)
  }

  return { total: own.length, general, legacyTransfers, legacyProvisions, byTransfer, byProvision }
}

function issueItemEl(iss) {
  const isBad = iss.basis === '입력 모순' || iss.issue.includes('주민등록번호')
  return h(
    'div',
    { class: `flow-issue-item${isBad ? ' is-bad' : ''}` },
    h('div', { class: 'flow-issue-title' }, iss.issue),
    h('div', { class: 'small' }, iss.fix),
    h('div', { class: 'flow-issue-meta' }, iss.basis),
  )
}

function flowsView() {
  const issuesHost = h('div', {})
  const flowRefs = new Map()
  const pendingPatches = new Map()
  let patchTimer = null

  const clearPendingState = () => {
    if (patchTimer !== null) {
      clearTimeout(patchTimer)
      patchTimer = null
    }
    if (pendingPatches.size > 0) {
      pendingPatches.clear()
      deferredSaves = Math.max(0, deferredSaves - 1)
    }
  }

  const applyPendingToFlows = (baseFlows) => {
    if (!pendingPatches.size) return baseFlows
    const patches = [...pendingPatches.values()]
    clearPendingState()
    const next = baseFlows.map((f) => ({
      ...f,
      transfers: (f.transfers ?? []).map((x) => ({ ...x })),
      provisions: (f.provisions ?? []).map((x) => ({ ...x })),
    }))
    const byId = new Map(next.map((f) => [f.id, f]))
    for (const p of patches) {
      const target = byId.get(p.flowId)
      if (!target) continue
      const val = typeof p.value === 'string' ? p.value.trim() : p.value
      if (p.scope === 'flow') {
        target[p.field] = val
      } else if (p.scope === 'transfers' || p.scope === 'provisions') {
        const list = target[p.scope]
        if (list[p.index]) list[p.index][p.field] = val
      }
    }
    return next
  }

  const flushFlowPatches = () => {
    if (!pendingPatches.size) return
    const nextFlows = applyPendingToFlows(state.data.flows)
    save('flows', nextFlows, false, refreshAllIssues)
  }

  const queueFieldPatch = (flowId, scope, index, fieldKey, rawValue, immediate = false) => {
    const key = `${flowId}:${scope}:${index}:${fieldKey}`
    const trimmed = typeof rawValue === 'string' ? rawValue.trim() : rawValue
    const curFlow = state.data.flows.find((x) => x.id === flowId)
    const curVal =
      scope === 'flow'
        ? curFlow?.[fieldKey] ?? ''
        : curFlow?.[scope]?.[index]?.[fieldKey] ?? ''

    if (immediate && !pendingPatches.has(key) && trimmed === curVal) return

    const wasEmpty = pendingPatches.size === 0
    pendingPatches.set(key, { flowId, scope, index, field: fieldKey, value: rawValue })
    if (wasEmpty) deferredSaves++
    saved.className = ''
    saved.textContent = '저장 중…'

    if (immediate) {
      flushFlowPatches()
      return
    }
    if (patchTimer !== null) clearTimeout(patchTimer)
    patchTimer = setTimeout(() => {
      patchTimer = null
      flushFlowPatches()
    }, 200)
  }

  const mutateFlow = (flowId, updater, { rerender = false, afterLocal } = {}) => {
    const base = applyPendingToFlows(state.data.flows)
    const next = base.map((f) => (f.id === flowId ? updater(f) : f))
    save('flows', next, rerender, rerender ? undefined : refreshAllIssues)
    if (afterLocal) afterLocal()
  }

  activeViewFlush = flushFlowPatches
  activeViewCleanup = clearPendingState

  const renderTopSummary = () => {
    const issues = state.assessment.flowIssues
    if (!issues.length) {
      issuesHost.replaceChildren()
      return
    }
    const countsByFlow = new Map()
    for (const iss of issues) {
      const prev = countsByFlow.get(iss.flowId) ?? { id: iss.flowId, name: iss.name, count: 0 }
      prev.count++
      countsByFlow.set(iss.flowId, prev)
    }
    issuesHost.replaceChildren(
      h(
        'section',
        { class: 'notice is-warn flow-summary-notice', 'data-flow-issues-summary': '1' },
        h(
          'div',
          { class: 'row between' },
          h('strong', {}, `발견된 누락·모순 ${issues.length}건`),
          h('span', { class: 'small muted' }, '각 업무와 이전·제공 카드에서 바로 보완할 수 있습니다.'),
        ),
        h(
          'div',
          { class: 'chip-row' },
          [...countsByFlow.values()].map((item) =>
            h(
              'button',
              {
                type: 'button',
                class: 'compact',
                onclick: () => {
                  const ref = flowRefs.get(item.id)
                  if (!ref) return
                  ref.det.open = true
                  flowOpenMap.set(item.id, true)
                  scrollIntoViewSafe(ref.det)
                },
              },
              `${item.id} ${item.name} (${item.count}건)`,
            ),
          ),
        ),
      ),
    )
  }

  const refreshFlowSummary = (flowId) => {
    const ref = flowRefs.get(flowId)
    const f = state.data.flows.find((x) => x.id === flowId)
    if (!ref || !f) return
    const part = partitionFlowIssues(f, state.assessment.flowIssues)
    ref.nameEl.textContent = f.name
    ref.itemsEl.hidden = !f.items
    ref.itemsEl.textContent = f.items || ''

    const tags = []
    if (part.total > 0) tags.push(tag('s-partial', `누락·확인 ${part.total}건`))
    if (f.transfers?.length) tags.push(tag('s-verify', `국외 이전 ${f.transfers.length}건`))
    else if (f.overseas) tags.push(tag('s-verify', '국외 이전(한 줄)'))
    if (f.provisions?.length) tags.push(tag('s-noEvidence', `제3자 제공 ${f.provisions.length}건`))
    else if (f.thirdParties) tags.push(tag('s-noEvidence', '제3자 제공(한 줄)'))
    if (f.processors) tags.push(tag('s-na', '위탁'))
    ref.tagsHost.replaceChildren(...tags)
  }

  const refreshFlowIssues = (flowId) => {
    const ref = flowRefs.get(flowId)
    const f = state.data.flows.find((x) => x.id === flowId)
    if (!ref || !f) return
    const part = partitionFlowIssues(f, state.assessment.flowIssues)

    ref.flowIssuesHost.hidden = part.general.length === 0
    ref.flowIssuesHost.replaceChildren(...part.general.map(issueItemEl))

    if (ref.legacyIssuesHosts.transfers) {
      ref.legacyIssuesHosts.transfers.hidden = part.legacyTransfers.length === 0
      ref.legacyIssuesHosts.transfers.replaceChildren(...part.legacyTransfers.map(issueItemEl))
    }
    if (ref.legacyIssuesHosts.provisions) {
      ref.legacyIssuesHosts.provisions.hidden = part.legacyProvisions.length === 0
      ref.legacyIssuesHosts.provisions.replaceChildren(...part.legacyProvisions.map(issueItemEl))
    }

    for (const [idx, entryRef] of ref.entryRefs.transfers) {
      const list = part.byTransfer.get(idx) ?? []
      entryRef.issuesHost.hidden = list.length === 0
      entryRef.issuesHost.replaceChildren(...list.map(issueItemEl))
      entryRef.card.classList.toggle('has-issue', list.length > 0)
      entryRef.statusTag.hidden = list.length === 0
      entryRef.statusTag.textContent = list.length ? '누락 항목 있음' : ''
    }
    for (const [idx, entryRef] of ref.entryRefs.provisions) {
      const list = part.byProvision.get(idx) ?? []
      entryRef.issuesHost.hidden = list.length === 0
      entryRef.issuesHost.replaceChildren(...list.map(issueItemEl))
      entryRef.card.classList.toggle('has-issue', list.length > 0)
      entryRef.statusTag.hidden = list.length === 0
      entryRef.statusTag.textContent = list.length ? '누락 항목 있음' : ''
    }

    refreshFlowSummary(flowId)
  }

  const refreshAllIssues = () => {
    renderTopSummary()
    for (const flowId of flowRefs.keys()) refreshFlowIssues(flowId)
  }

  function buildFlowCard(initialFlow) {
    const flowId = initialFlow.id
    const liveFlow = () => state.data.flows.find((x) => x.id === flowId) ?? initialFlow

    const nameEl = h('strong', {}, initialFlow.name)
    const itemsEl = h('span', { class: 'small muted', hidden: !initialFlow.items }, initialFlow.items || '')
    const tagsHost = h('span', { class: 'row' })
    const flowIssuesHost = h('div', { class: 'flow-issue-list', 'data-flow-issues': flowId, hidden: true })
    const provisionsBody = h('div', { class: 'stack' })
    const transfersBody = h('div', { class: 'stack' })
    const provisionsCountEl = h('span', { class: 'small muted num' }, '')
    const transfersCountEl = h('span', { class: 'small muted num' }, '')

    const ref = {
      det: null,
      nameEl,
      itemsEl,
      tagsHost,
      flowIssuesHost,
      legacyIssuesHosts: { transfers: null, provisions: null },
      entryRefs: { transfers: new Map(), provisions: new Map() },
      addBtns: { transfers: null, provisions: null },
    }

    const renderSubSection = (kind, focusTarget = null) => {
      const f = liveFlow()
      const isTransfer = kind === 'transfers'
      const legacyField = isTransfer ? 'overseas' : 'thirdParties'
      const entries = f[kind] ?? []
      const fieldsDef = isTransfer ? transferFields : provisionFields
      const host = isTransfer ? transfersBody : provisionsBody
      const countEl = isTransfer ? transfersCountEl : provisionsCountEl
      const titlePrefix = isTransfer ? '국외 이전' : '제3자 제공'

      ref.entryRefs[kind].clear()
      ref.legacyIssuesHosts[kind] = null
      countEl.textContent = `${entries.length}건`

      const nodes = []

      if (f[legacyField] && !entries.length) {
        const legacyIssuesHost = h('div', { class: 'flow-issue-list', hidden: true })
        ref.legacyIssuesHosts[kind] = legacyIssuesHost
        nodes.push(
          h(
            'div',
            { class: 'legacy-box', 'data-legacy-box': legacyField },
            legacyIssuesHost,
            h('div', { class: 'legacy-label' }, '기존 한 줄 기록 (읽기 전용)'),
            h('p', { class: 'legacy-text', 'data-legacy-text': legacyField }, f[legacyField]),
            h(
              'div',
              { class: 'row' },
              h(
                'button',
                {
                  type: 'button',
                  class: 'compact primary',
                  'data-convert-legacy': kind,
                  onclick: () => {
                    mutateFlow(
                      flowId,
                      (cur) => {
                        const oldText = cur[legacyField] || ''
                        const entry = isTransfer
                          ? emptyTransfer({ country: oldText })
                          : emptyProvision({ recipient: oldText })
                        return { ...cur, [legacyField]: '', [kind]: [entry] }
                      },
                      {
                        afterLocal: () => {
                          renderSubSection(kind, { type: 'entry', index: 0 })
                          refreshFlowSummary(flowId)
                        },
                      },
                    )
                  },
                },
                '건별로 나눠 적기',
              ),
            ),
          ),
        )
      }

      if (!entries.length && !f[legacyField]) {
        nodes.push(h('p', { class: 'small muted' }, `등록된 ${titlePrefix}이 없습니다.`))
      }

      if (entries.length) {
        const cards = entries.map((entry, idx) => {
          const n = idx + 1
          const summaryMetaEl = h('span', { class: 'small muted' }, '')
          const syncCardMeta = (curEntry) => {
            if (isTransfer) {
              const parts = [curEntry.recipient, curEntry.country ? `(${curEntry.country})` : ''].filter(Boolean).join(' ')
              summaryMetaEl.textContent = parts ? `· ${parts}` : ''
            } else {
              summaryMetaEl.textContent = curEntry.recipient ? `· ${curEntry.recipient}` : ''
            }
          }
          syncCardMeta(entry)

          const statusTag = h('span', { class: 'tag s-partial', hidden: true }, '')
          const entryIssuesHost = h('div', {
            class: 'entry-issues',
            'data-entry-issues': `${kind}-${idx}`,
            hidden: true,
          })

          const removeBtn = h(
            'button',
            {
              type: 'button',
              class: 'compact danger',
              'data-remove-entry': kind,
              'aria-label': `${titlePrefix} ${n} 삭제`,
              onclick: () => {
                mutateFlow(
                  flowId,
                  (cur) => ({
                    ...cur,
                    [kind]: (cur[kind] ?? []).filter((_, j) => j !== idx),
                  }),
                  {
                    afterLocal: () => {
                      const nextLen = (liveFlow()[kind] ?? []).length
                      const nextFocus =
                        nextLen > 0
                          ? { type: 'remove', index: Math.min(idx, nextLen - 1) }
                          : { type: 'add' }
                      renderSubSection(kind, nextFocus)
                      refreshFlowSummary(flowId)
                    },
                  },
                )
              },
            },
            '삭제',
          )

          const fieldCtrls = {}
          const fieldEls = fieldsDef.map(([fKey, fLabel, fType, fOpts, fPh]) => {
            const val = entry[fKey] ?? ''
            const missingBadge = h('span', { class: 'tag s-partial', hidden: Boolean(val) }, '미기재')
            let wrap = null
            const syncMissing = (v) => {
              const empty = !String(v ?? '').trim()
              missingBadge.hidden = !empty
              if (wrap) wrap.classList.toggle('is-missing', empty)
            }

            let ctrl
            if (fType === 'select') {
              ctrl = h(
                'select',
                {
                  'data-field': fKey,
                  onchange: (e) => {
                    const v = e.target.value
                    syncMissing(v)
                    queueFieldPatch(flowId, kind, idx, fKey, v, true)
                  },
                },
                Object.entries(fOpts).map(([ov, ot]) => h('option', { value: ov, selected: ov === val }, ot)),
              )
            } else {
              ctrl = h('input', {
                type: 'text',
                'data-field': fKey,
                value: val,
                placeholder: fPh,
                oninput: (e) => {
                  const v = e.target.value
                  syncMissing(v)
                  if (fKey === 'recipient' || fKey === 'country') {
                    syncCardMeta({
                      recipient: (fieldCtrls.recipient?.value ?? '').trim(),
                      country: (fieldCtrls.country?.value ?? '').trim(),
                    })
                  }
                  queueFieldPatch(flowId, kind, idx, fKey, v, false)
                },
                onchange: (e) => {
                  const v = e.target.value
                  syncMissing(v)
                  queueFieldPatch(flowId, kind, idx, fKey, v, true)
                },
              })
            }
            fieldCtrls[fKey] = ctrl

            wrap = h(
              'label',
              { class: `field${fType === 'wide' ? ' wide' : ''}${!val ? ' is-missing' : ''}` },
              h('span', { class: 'field-label-row' }, h('span', {}, fLabel), missingBadge),
              ctrl,
            )
            return wrap
          })

          const card = h(
            'div',
            { class: 'entry-card', 'data-entry-kind': kind, 'data-entry-index': idx },
            h(
              'div',
              { class: 'entry-card-head' },
              h(
                'div',
                { class: 'row' },
                h('span', { class: 'entry-card-title' }, `${titlePrefix} ${n}`),
                summaryMetaEl,
                statusTag,
              ),
              removeBtn,
            ),
            entryIssuesHost,
            h('div', { class: 'grid' }, fieldEls),
          )
          ref.entryRefs[kind].set(idx, { card, issuesHost: entryIssuesHost, statusTag, removeBtn })
          return card
        })
        nodes.push(h('div', { class: 'entry-list', 'data-entry-list': kind }, cards))
      }

      host.replaceChildren(...nodes)
      refreshFlowIssues(flowId)

      if (focusTarget) {
        if (focusTarget.type === 'entry') {
          const targetCard = ref.entryRefs[kind].get(focusTarget.index)?.card
          const firstCtrl = targetCard?.querySelector('select, input')
          if (firstCtrl) firstCtrl.focus({ preventScroll: true })
        } else if (focusTarget.type === 'remove') {
          const targetBtn = ref.entryRefs[kind].get(focusTarget.index)?.removeBtn
          if (targetBtn) targetBtn.focus({ preventScroll: true })
        } else if (focusTarget.type === 'add') {
          ref.addBtns[kind]?.focus({ preventScroll: true })
        }
      }
    }

    const addProvisionBtn = h(
      'button',
      {
        type: 'button',
        class: 'compact',
        'data-add-entry': 'provisions',
        onclick: () => {
          mutateFlow(
            flowId,
            (cur) => ({ ...cur, provisions: [...(cur.provisions ?? []), emptyProvision()] }),
            {
              afterLocal: () => {
                const idx = Math.max(0, (liveFlow().provisions?.length ?? 1) - 1)
                renderSubSection('provisions', { type: 'entry', index: idx })
                refreshFlowSummary(flowId)
              },
            },
          )
        },
      },
      '제3자 제공 추가',
    )
    const addTransferBtn = h(
      'button',
      {
        type: 'button',
        class: 'compact',
        'data-add-entry': 'transfers',
        onclick: () => {
          mutateFlow(
            flowId,
            (cur) => ({ ...cur, transfers: [...(cur.transfers ?? []), emptyTransfer()] }),
            {
              afterLocal: () => {
                const idx = Math.max(0, (liveFlow().transfers?.length ?? 1) - 1)
                renderSubSection('transfers', { type: 'entry', index: idx })
                refreshFlowSummary(flowId)
              },
            },
          )
        },
      },
      '국외 이전 추가',
    )
    ref.addBtns.provisions = addProvisionBtn
    ref.addBtns.transfers = addTransferBtn

    const hasOwnIssue = state.assessment.flowIssues.some((i) => i.flowId === flowId)
    const defaultOpen = flowOpenMap.has(flowId)
      ? flowOpenMap.get(flowId)
      : state.data.flows.length <= 5 || hasOwnIssue

    const det = h(
      'details',
      { class: 'panel flow-card', open: defaultOpen, 'data-flow-id': flowId },
      h(
        'summary',
        { class: 'disclosure-head' },
        h(
          'span',
          { class: 'row' },
          h('span', { class: 'mono small muted' }, flowId),
          nameEl,
          itemsEl,
          tagsHost,
        ),
      ),
      h(
        'div',
        { class: 'flow-body' },
        flowIssuesHost,
        h(
          'div',
          { class: 'grid' },
          Object.entries(flowFields).map(([k, [l, ph]]) =>
            field(
              l,
              h('input', {
                type: 'text',
                'data-flow-field': k,
                value: initialFlow[k] ?? '',
                placeholder: ph,
                required: k === 'name',
                oninput: (e) => {
                  const v = e.target.value
                  if (k === 'name') {
                    if (!v.trim()) return
                    nameEl.textContent = v.trim()
                  }
                  if (k === 'items') {
                    itemsEl.hidden = !v.trim()
                    itemsEl.textContent = v.trim()
                  }
                  queueFieldPatch(flowId, 'flow', 0, k, v, false)
                },
                onchange: (e) => {
                  const v = e.target.value
                  if (k === 'name' && !v.trim()) {
                    const fallbackName = liveFlow().name
                    e.target.value = fallbackName
                    nameEl.textContent = fallbackName
                    const nameKey = `${flowId}:flow:0:name`
                    if (pendingPatches.delete(nameKey) && pendingPatches.size === 0) {
                      clearPendingState()
                      if (!pending) saved.textContent = '저장됨'
                    }
                    return fail(new Error('업무 이름은 비울 수 없습니다'))
                  }
                  queueFieldPatch(flowId, 'flow', 0, k, v, true)
                  if (k === 'processors') refreshFlowSummary(flowId)
                },
              }),
            ),
          ),
        ),
        h(
          'section',
          { class: 'flow-subsec', 'data-subsec': 'provisions' },
          h(
            'div',
            { class: 'flow-subsec-head' },
            h('div', { class: 'row' }, h('h4', {}, '제3자 제공'), provisionsCountEl, h('span', { class: 'small muted' }, '법 제17조')),
            addProvisionBtn,
          ),
          provisionsBody,
        ),
        h(
          'section',
          { class: 'flow-subsec', 'data-subsec': 'transfers' },
          h(
            'div',
            { class: 'flow-subsec-head' },
            h('div', { class: 'row' }, h('h4', {}, '국외 이전'), transfersCountEl, h('span', { class: 'small muted' }, '법 제28조의8')),
            addTransferBtn,
          ),
          transfersBody,
        ),
        h(
          'div',
          { class: 'flow-foot' },
          h(
            'button',
            {
              type: 'button',
              class: 'compact danger',
              onclick: () => {
                const cur = liveFlow()
                if (!confirm(`"${cur.name}"을(를) 삭제할까요?`)) return
                const base = applyPendingToFlows(state.data.flows)
                flowOpenMap.delete(flowId)
                save(
                  'flows',
                  base.filter((x) => x.id !== flowId),
                  true,
                )
              },
            },
            '업무 삭제',
          ),
        ),
      ),
    )

    det.addEventListener('toggle', () => {
      flowOpenMap.set(flowId, det.open)
    })

    ref.det = det
    flowRefs.set(flowId, ref)
    renderSubSection('provisions')
    renderSubSection('transfers')
    refreshFlowIssues(flowId)
    return det
  }

  const flowCards = state.data.flows.map(buildFlowCard)
  renderTopSummary()

  const form = h(
    'form',
    { class: 'grid' },
    Object.entries(flowFields).map(([k, [l, ph]]) => field(l, h('input', { name: k, placeholder: ph, required: k === 'name' }))),
    h(
      'div',
      { class: 'wide row between' },
      h('span', { class: 'small muted' }, '제3자 제공과 국외 이전은 업무를 추가한 뒤 카드에서 건별로 적을 수 있습니다.'),
      h('button', { type: 'submit', class: 'primary' }, '추가'),
    ),
  )
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const base = applyPendingToFlows(state.data.flows)
    const raw = Object.fromEntries(new FormData(form))
    const cleaned = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v).trim()]))
    if (!cleaned.name) return fail(new Error('업무 이름을 입력하세요'))
    const id = `PF-${crypto.randomUUID().slice(0, 8)}`
    flowOpenMap.set(id, true)
    save(
      'flows',
      [...base, { id, thirdParties: '', overseas: '', provisions: [], transfers: [], ...cleaned }],
      true,
    )
  })

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '개인정보 처리 흐름'),
        h('p', { class: 'muted' }, '업무별로 적으면 누락과 조직 상황과의 모순을 찾아 줍니다. 처리방침과 처리 현황표의 원본이 됩니다.'),
      ),
      flowCards.length
        ? h(
            'div',
            { class: 'row' },
            h(
              'button',
              {
                type: 'button',
                class: 'compact',
                onclick: () =>
                  flowCards.forEach((d) => {
                    d.open = true
                    flowOpenMap.set(d.dataset.flowId, true)
                  }),
              },
              '모두 펼치기',
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'compact',
                onclick: () =>
                  flowCards.forEach((d) => {
                    d.open = false
                    flowOpenMap.set(d.dataset.flowId, false)
                  }),
              },
              '모두 접기',
            ),
          )
        : null,
    ),
    issuesHost,
    ...(flowCards.length
      ? flowCards
      : [h('p', { class: 'notice' }, '등록된 처리 흐름이 없습니다. 아래에서 업무를 추가하세요.')]),
    h('h2', {}, '업무 추가'),
    h('section', { class: 'panel' }, form),
  ]
}

// =========================================================================
// 8. 위험 (risks)
// =========================================================================
function risksView() {
  const list = [...state.data.risks].sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact)
  const r = pre.risk
  pre.risk = null
  const scale = { 1: '1 매우 낮음', 2: '2 낮음', 3: '3 보통', 4: '4 높음', 5: '5 매우 높음' }
  const treat = { mitigate: '감소', avoid: '회피', transfer: '전가', accept: '수용' }
  const sel = (name, options, value) =>
    h(
      'select',
      { name },
      Object.entries(options).map(([v, t]) => h('option', { value: v, selected: v === String(value) }, t)),
    )
  const form = h(
    'form',
    { class: 'grid' },
    field('자산·업무', h('input', { name: 'asset', required: true, value: r ? r.check.domain : '' })),
    field('위협·취약점', h('input', { name: 'threat', required: true, value: r ? `미흡: ${r.check.need}` : '' })),
    field('가능성', sel('likelihood', scale, 3)),
    field('영향', sel('impact', scale, r?.check.severity === 'high' ? 4 : 3)),
    field('처리 방법', sel('treatment', treat, 'mitigate')),
    field('조치 계획', h('textarea', { name: 'plan', value: r ? r.check.fix.join('\n') : '' })),
    field('담당자', h('input', { name: 'owner' })),
    field('기한', h('input', { name: 'due', type: 'date' })),
    h('div', { class: 'wide' }, h('button', { type: 'submit', class: 'primary' }, '추가')),
  )
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const v = Object.fromEntries(new FormData(form))
    save(
      'risks',
      [
        ...state.data.risks,
        {
          ...v,
          id: `R-${crypto.randomUUID().slice(0, 8)}`,
          likelihood: Number(v.likelihood),
          impact: Number(v.impact),
          ...(r ? { check: r.check.id } : {}),
        },
      ],
      true,
    )
  })

  const scoreTag = (n) => h('span', { class: `risk-score ${n >= 15 ? 'risk-hi' : n >= 9 ? 'risk-mid' : 'risk-lo'}` }, n)

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '위험평가와 처리 계획'),
        h('p', { class: 'muted' }, '위험도(가능성 × 영향)가 높은 순서대로 정리됩니다.'),
      ),
    ),
    r ? h('div', { class: 'notice small' }, `부족한 점에서 불러왔습니다: ${r.check.need}`) : null,
    list.length
      ? h(
          'section',
          { class: 'panel panel-tight' },
          table(
            ['위험도', '자산', '위협·취약점', '처리', '조치 계획', '담당·기한', ''],
            list.map((x) => [
              scoreTag(x.likelihood * x.impact),
              x.asset,
              x.threat,
              treat[x.treatment],
              x.plan,
              [x.owner, x.due].filter(Boolean).join(' · ') || '-',
              h(
                'button',
                {
                  type: 'button',
                  class: 'compact danger',
                  onclick: () =>
                    confirm('이 위험을 삭제할까요?') &&
                    save(
                      'risks',
                      state.data.risks.filter((y) => y.id !== x.id),
                      true,
                    ),
                },
                '삭제',
              ),
            ]),
            new Set([0]),
          ),
        )
      : h('p', { class: 'notice' }, '등록한 위험이 없습니다. 부족한 점에서 "위험으로 등록"을 누르면 내용이 채워집니다.'),
    h('h2', {}, '위험 추가'),
    h('section', { class: 'panel' }, form),
  ]
}

// =========================================================================
// 9. 증적 (evidence)
// =========================================================================
function evidenceView() {
  const scoped = state.assessment.checks.filter((c) => c.status !== 'na').sort((a, b) => a.check.id.localeCompare(b.check.id))
  const file = h('input', { type: 'file' })
  const checkOptions = scoped.map((c) => h('option', { value: c.check.id, selected: c.check.id === pre.check }, `${c.check.id} — ${c.check.need}`))
  const checks = h('select', { multiple: true, size: 8, required: true, 'aria-label': '연결할 점검' }, checkOptions)
  const checkFilterInput = h('input', {
    type: 'search',
    'aria-label': '연결할 점검 목록 찾기',
    placeholder: '점검 ID나 이름으로 목록 좁히기',
    oninput: (e) => {
      const q = e.target.value.trim().toLowerCase()
      for (const opt of checkOptions) {
        opt.hidden = Boolean(q) && !opt.textContent.toLowerCase().includes(q)
      }
    },
  })
  const picked = scoped.find((c) => c.check.id === pre.check)
  pre.check = ''

  const form = h(
    'form',
    { class: 'grid' },
    field('증적 이름', h('input', { name: 'title', required: true, value: picked ? picked.check.evidence[0] : '' })),
    field('담당자', h('input', { name: 'owner' })),
    field('수집일', h('input', { name: 'collectedOn', type: 'date', required: true, value: state.today })),
    field('유효기간 (일)', h('input', { name: 'validDays', type: 'number', min: 1, required: true, value: 365 })),
    field('파일 (20MB 이하)', file),
    field('또는 링크', h('input', { name: 'link', type: 'url', placeholder: 'https://' })),
    h(
      'div',
      { class: 'wide stack' },
      field('연결할 점검 목록 찾기', checkFilterInput),
      field('연결할 점검 (여러 개 선택 가능)', checks),
    ),
    h('div', { class: 'wide' }, h('button', { type: 'submit', class: 'primary' }, '추가')),
  )

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const v = Object.fromEntries(new FormData(form))
    const f = file.files[0]
    try {
      if (f && f.size > 20_000_000) throw new Error('20MB 이하 파일만 추가할 수 있습니다')
      if (!f && !v.link) throw new Error('파일이나 링크가 필요합니다')
      const selectedChecks = [...checks.selectedOptions].map((o) => o.value)
      if (!selectedChecks.length) throw new Error('연결할 점검을 하나 이상 선택하세요')
      const fileBase64 =
        f &&
        (await new Promise((ok, no) => {
          const r = new FileReader()
          r.onload = () => ok(String(r.result).split(',')[1] ?? '')
          r.onerror = () => no(r.error)
          r.readAsDataURL(f)
        }))
      state = await (
        await api('/api/evidence', {
          method: 'POST',
          body: JSON.stringify({
            title: v.title,
            owner: v.owner,
            collectedOn: v.collectedOn,
            validDays: Number(v.validDays),
            link: v.link || undefined,
            checks: selectedChecks,
            fileName: f?.name,
            fileBase64,
          }),
        })
      ).json()
      invalidateCalcCache()
      saved.className = ''
      saved.textContent = '저장됨'
      clearAlert()
      draw()
    } catch (x) {
      fail(x)
    }
  })

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '증적'),
        h('p', { class: 'muted' }, '파일은 작업 폴더에 복사하고 SHA-256을 기록합니다. 만료되거나 내용이 바뀐 증적은 충족 근거로 쓰지 않습니다.'),
      ),
    ),
    picked ? h('div', { class: 'notice small' }, `부족한 점에서 연결할 점검을 선택했습니다: ${picked.check.id} — ${picked.check.need}`) : null,
    state.data.evidence.length
      ? h(
          'section',
          { class: 'panel panel-tight' },
          table(
            ['상태', '증적', '담당자', '만료일', '연결 점검', ''],
            state.data.evidence.map((e) => {
              const s = state.evidenceStates[e.id]
              return [
                tag(`s-${s.state}`, evidenceStateNames[s.state]),
                [
                  h('div', {}, e.title),
                  e.link ? h('div', { class: 'small muted' }, e.link) : null,
                  e.sha256 ? h('div', { class: 'small muted mono' }, `sha256 ${e.sha256.slice(0, 12)}…`) : null,
                ],
                e.owner || '-',
                s.expires,
                e.checks.join(', '),
                h(
                  'button',
                  {
                    type: 'button',
                    class: 'compact danger',
                    onclick: () =>
                      confirm('증적 연결을 삭제할까요? 파일은 evidence 폴더에 남습니다.') &&
                      save(
                        'evidence',
                        state.data.evidence.filter((x) => x.id !== e.id),
                        true,
                      ),
                  },
                  '삭제',
                ),
              ]
            }),
            new Set([3]),
          ),
        )
      : h('p', { class: 'notice' }, '등록한 증적이 없습니다.'),
    h('h2', {}, '증적 추가'),
    h('section', { class: 'panel' }, form),
  ]
}

// =========================================================================
// 10. 문서 (docs) & 11. 기준 (sources)
// =========================================================================
function docsView() {
  const download = async (kind, ext) => {
    try {
      const url = URL.createObjectURL(await (await api(`/api/documents/${kind}`)).blob())
      h('a', { href: url, download: `${kind}.${ext}` }).click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      fail(e)
    }
  }
  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '문서'),
        h('p', { class: 'muted' }, '입력한 값으로 초안을 만듭니다. 모르는 내용은 지어내지 않고 【작성 필요】로 남깁니다.'),
      ),
    ),
    h(
      'section',
      { class: 'panel panel-tight' },
      table(
        ['문서', '형식', ''],
        Object.entries(state.catalog.documents).map(([k, [t, ext]]) => [
          t,
          tag('s-na', ext === 'csv' ? 'CSV(엑셀)' : 'Markdown'),
          h('button', { type: 'button', class: 'compact', onclick: () => download(k, ext) }, '내려받기'),
        ]),
      ),
    ),
  ]
}

function sourcesView() {
  const s = state.catalog.sources
  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '근거 기준'),
        h('p', { class: 'muted' }, `원문 확인일 ${s.checkedOn}`),
      ),
    ),
    h(
      'section',
      { class: 'panel panel-tight' },
      table(
        ['이름', '판', '시행일', '원문'],
        s.sources.map((x) => [
          x.title,
          x.version,
          x.effective,
          h('a', { href: x.url, target: '_blank', rel: 'noreferrer' }, '열기'),
        ]),
        new Set([2]),
      ),
    ),
    h('h2', {}, '변경 주시'),
    ...s.watch.map((w) => h('section', { class: 'panel' }, h('h3', {}, w.title), h('p', { class: 'small muted' }, w.detail))),
  ]
}

// =========================================================================
// 12. 계산 (calc)
// =========================================================================
const calcTabs = [
  {
    id: 'incident',
    label: '유출 대응 계산기',
    summary: '유출 확인 집단과 가능성 집단, 침해사고 인지 시각으로 통지·신고 대상과 72·24시간 기한, 필수 고지 항목과 예외를 계산합니다.',
    endpoint: null,
  },
  {
    id: 'metrics',
    label: '준비도 지표',
    summary: '가중 준비도, 답변율, 예상 잔여 공수와 ISMS-P·개인정보 보호법 요건별 준비도를 계산합니다.',
    endpoint: '/api/calc/metrics',
  },
  {
    id: 'fines',
    label: '과태료·과징금 참고',
    summary: '부족 또는 불일치로 판정된 법적 의무 점검에 연결된 과태료 기준액과 과징금 상한을 참고용으로 보여 줍니다.',
    endpoint: '/api/calc/fines',
  },
  {
    id: 'calendar',
    label: '일정',
    summary: '정기 의무, 증적 만료, 답변 재확인, 법령 시행 예정일을 모아 일정표와 ICS 파일로 만듭니다.',
    endpoint: '/api/calc/calendar',
  },
  {
    id: 'thresholds',
    label: '수치 경계',
    summary: '다른 상황 값은 유지한 채 매출·이용자·정보주체 수 등이 얼마를 넘거나 내려가면 의무와 점검이 바뀌는지 찾습니다.',
    endpoint: '/api/calc/thresholds',
  },
  {
    id: 'suggest',
    label: '답변 제안',
    summary: '처리 흐름, 조직 상황, 유효 증적, 기술 점검 결과로 점검 답변 후보와 기존 답변과의 차이를 제안합니다.',
    endpoint: '/api/calc/suggest',
  },
  {
    id: 'facts',
    label: '상황 항목 제안',
    summary: '처리 흐름에 적힌 단서로 조직 상황 항목을 제안하고, 이미 ‘아니오’로 적은 항목과의 모순을 표시합니다.',
    endpoint: '/api/calc/facts',
  },
  {
    id: 'risks',
    label: '위험 제안',
    summary: '미충족·증적 부족 점검에서 가능성×영향 기반의 위험대장 등록 후보와 조치 계획을 제안합니다.',
    endpoint: '/api/calc/risks',
  },
  {
    id: 'retention',
    label: '보유기간',
    summary: '처리 흐름과 국외 이전 건의 보유기간을 해석해 파기 예정일을 계산하고, 직접 고른 법정 보존 근거와 비교합니다.',
    endpoint: '/api/calc/retention',
  },
  {
    id: 'numeric',
    label: '숫자형 전환 후보',
    summary: '카탈로그 관리용: 법령 원문의 수치를 바탕으로 숫자형 점검으로 분리할 수 있는 후보를 검토합니다.',
    endpoint: '/api/calc/numeric',
    maintainer: true,
  },
]

const ismspAreaNames = {
  1: '1. 관리체계 수립 및 운영',
  2: '2. 보호대책 요구사항',
  3: '3. 개인정보 처리 단계별 요구사항',
}

const derivedFactFallback = {
  rrn: '주민등록번호 처리',
  uniqueId: '고유식별정보 처리',
  sensitive: '민감정보 처리',
  cardAccount: '카드번호·계좌번호 저장',
  biometric: '생체인식정보 처리',
  children: '만 14세 미만 아동의 개인정보 처리',
  thirdParty: '제3자 제공',
  outsourcing: '처리업무 위탁',
  overseas: '국외 이전',
  indirect: '정보주체 이외에서 수집',
  marketing: '홍보·마케팅 이용',
  cctv: '공개된 장소의 고정형 CCTV 운영',
}

const answerValueNames = { yes: '예', partial: '일부', no: '아니오', na: '해당 없음' }
const incidentDutyLabels = { required: '대상', notRequired: '해당 없음', verify: '확인 필요' }
const incidentGroundOptions = {
  '': '미확인 (확인 필요)',
  unlawfulAccessUnidentified: '불법접근 발생 · 대상자 특정 곤란 (제1호)',
  otherSubjectsAtRisk: '일부 유출 확인 · 다른 정보주체 위험 인정 (제2호)',
  neither: '해당 없음 (위 두 요건 모두 아님)',
}
const calendarKindNames = { periodic: '정기 의무', evidence: '증적 만료·확인', reconfirm: '답변 재확인', watch: '법령 시행·주시' }
const thresholdOpNames = { gte: '이상', gt: '초과', lte: '이하', lt: '미만' }
const thresholdAspectMeta = {
  legal: { cls: 's-verify', text: '법정 의무' },
  rule: { cls: 's-noEvidence', text: '기준 변경' },
}
const calcNumFmt = new Intl.NumberFormat('ko-KR', { maximumSignificantDigits: 21 })

function formatSanctionItem(item) {
  const s = String(item ?? '')
  const m = /^(?:([①-⑳]) )?(\d+)(의\d+)?호$/.exec(s)
  if (!m) return s ? ` ${s}` : ''
  const para = m[1] ? `제${'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'.indexOf(m[1]) + 1}항` : ''
  return `${para}제${m[2]}호${m[3] ?? ''}`
}

function formatRetentionSpan(months, days = 0) {
  if (months === 0 && days === 0) return '즉시 파기'
  const parts = []
  const years = Math.floor(months / 12)
  const remMonths = months % 12
  if (years > 0) parts.push(`${years}년`)
  if (remMonths > 0) parts.push(`${remMonths}개월`)
  if (days > 0) parts.push(`${days}일`)
  return parts.join(' ') || '즉시 파기'
}

function formatFixedRetentionPeriod(period) {
  if (period.kind === 'until') return `${period.event} 시까지`
  if (period.months === 0 && period.days === 0) return `${period.event ? `${period.event} 시 ` : ''}즉시 파기`
  return `${period.event ? `${period.event} 후 ` : ''}${formatRetentionSpan(period.months, period.days)}${period.within ? ' 이내' : ''}`
}

function serializeRetentionBases() {
  const validFlows = new Set((state?.data?.flows ?? []).map((f) => f.id))
  const parts = []
  for (const [flowId, idSet] of [...calcState.retentionBases.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!validFlows.has(flowId)) {
      calcState.retentionBases.delete(flowId)
      continue
    }
    const ids = [...idSet].filter(Boolean).sort()
    if (ids.length) parts.push(`${flowId}=${ids.join('+')}`)
  }
  return parts.join(',')
}

function formatAnswerValue(v) {
  if (v === undefined) return '미응답'
  if (typeof v === 'number') return String(v)
  return answerValueNames[v] ?? String(v)
}

function calcFactLabel(id) {
  for (const g of state.catalog.factGroups) {
    const found = g.facts.find((f) => f.id === id)
    if (found) return found.label
  }
  return derivedFactFallback[id] ?? id
}

function nowKstLocal() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  )
  const hh = parts.hour === '24' ? '00' : parts.hour
  return `${parts.year}-${parts.month}-${parts.day}T${hh}:${parts.minute}`
}

function formatKstDisplay(iso) {
  if (!iso) return ''
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?/.exec(iso)
  if (!m) return iso
  return m[3] && m[3] !== '00' ? `${m[1]} ${m[2]}:${m[3]} KST` : `${m[1]} ${m[2]} KST`
}

function formatCountdown(deadlineMs, nowMs = Date.now()) {
  const diff = deadlineMs - nowMs
  const absSec = Math.floor(Math.abs(diff) / 1000)
  const days = Math.floor(absSec / 86400)
  const hours = Math.floor((absSec % 86400) / 3600)
  const mins = Math.floor((absSec % 3600) / 60)
  const secs = absSec % 60
  const pad = (n) => String(n).padStart(2, '0')
  const body =
    days > 0
      ? `${days}일 ${pad(hours)}시간 ${pad(mins)}분 ${pad(secs)}초`
      : `${pad(hours)}시간 ${pad(mins)}분 ${pad(secs)}초`
  if (diff <= 0) return { text: `기한 지남 (${body} 경과)`, cls: 'is-overdue' }
  if (diff < 6 * 3600 * 1000) return { text: `남은 시간 ${body}`, cls: 'is-urgent' }
  if (diff < 24 * 3600 * 1000) return { text: `남은 시간 ${body}`, cls: 'is-warn' }
  return { text: `남은 시간 ${body}`, cls: 'is-ok' }
}

function splitIncidentSteps(duty) {
  const checklist = []
  const exceptions = []
  const basisRe = /\(((?:시행령|법|정보통신망법)\s+제[^)]+)\)\.?$/
  for (const step of duty.steps) {
    const m = basisRe.exec(step)
    if (m) {
      exceptions.push({ text: step.slice(0, m.index).trim(), basis: m[1] })
    } else if (duty.id === 'networkReport' && step.includes('이미 다른 법률에 따라')) {
      const idx = step.indexOf('이미 다른 법률에 따라')
      const mainPart = step.slice(0, idx).trim()
      const exPart = step.slice(idx).trim()
      if (mainPart) checklist.push(mainPart)
      if (exPart) exceptions.push({ text: exPart, basis: duty.basis })
    } else {
      checklist.push(step)
    }
  }
  return { checklist, exceptions }
}

function calcView() {
  let mounted = true
  let countdownTimer = null

  const clearCountdown = () => {
    if (countdownTimer !== null) {
      clearInterval(countdownTimer)
      countdownTimer = null
    }
  }

  activeViewCleanup = () => {
    mounted = false
    clearCountdown()
  }

  const tabBtns = new Map()
  const panelEl = h('section', {
    id: 'calc-tabpanel',
    class: 'calc-panel',
    role: 'tabpanel',
    'aria-labelledby': `calc-tab-${calcState.tab}`,
  })
  const panelHeadEl = h('div', { class: 'calc-head' })
  const panelBodyEl = h('div', { class: 'calc-body' })
  panelEl.append(panelHeadEl, panelBodyEl)

  const syncTabs = () => {
    for (const [id, btn] of tabBtns) {
      const active = id === calcState.tab
      btn.setAttribute('aria-selected', active ? 'true' : 'false')
      btn.setAttribute('tabindex', active ? '0' : '-1')
    }
    panelEl.setAttribute('aria-labelledby', `calc-tab-${calcState.tab}`)
  }

  const renderPanelHead = (tabDef, rightAction = null) => {
    const kids = [
      h(
        'div',
        { class: 'calc-head-main' },
        h(
          'div',
          { class: 'row' },
          h('h2', {}, tabDef.label),
          tabDef.maintainer ? tag('s-na', '카탈로그 관리용') : null,
        ),
        h('p', { class: 'muted small' }, tabDef.summary),
      ),
    ]
    if (rightAction) kids.push(rightAction)
    panelHeadEl.replaceChildren(...kids)
  }

  const downloadIcs = async () => {
    try {
      const r = await api('/api/calc/calendar.ics')
      const blob = await r.blob()
      const url = URL.createObjectURL(blob)
      const a = h('a', { href: url, download: 'openprivacy-calendar.ics' })
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch (e) {
      fail(e)
    }
  }

  const startCountdown = (container) => {
    clearCountdown()
    const nodes = [...container.querySelectorAll('[data-deadline-ms]')]
    if (!nodes.length) return
    const tick = () => {
      if (!mounted) return clearCountdown()
      const now = Date.now()
      for (const el of nodes) {
        const ms = Number(el.dataset.deadlineMs)
        if (!Number.isFinite(ms)) continue
        const info = formatCountdown(ms, now)
        el.textContent = info.text
        el.className = `calc-countdown ${info.cls}`
      }
    }
    tick()
    countdownTimer = setInterval(tick, 1000)
  }

  // ---- 1. 유출 대응 계산기 (incident) ----
  const renderIncidentTab = () => {
    clearCountdown()
    if (!calcState.incidentForm) {
      const onlineFact = state.data.profile.facts.onlineService
      calcState.incidentForm = {
        at: nowKstLocal(),
        subjects: '',
        sensitive: '',
        unique: '',
        card: '',
        external: '',
        possibleAt: '',
        ground: '',
        online: onlineFact === true ? 'true' : onlineFact === false ? 'false' : '',
        network: '',
        networkAt: '',
      }
    }
    const f = calcState.incidentForm
    const triOptions = { '': '미확인', true: '예', false: '아니오' }

    const timeCtrl = (name, label, placeholder, help) => {
      const inp = h('input', {
        type: 'text',
        name,
        autocomplete: 'off',
        value: f[name],
        placeholder,
        oninput: (e) => {
          f[name] = e.target.value
        },
        onchange: (e) => {
          f[name] = e.target.value
        },
      })
      const row = h(
        'div',
        { class: 'calc-at-row' },
        inp,
        h(
          'div',
          { class: 'row calc-at-btns' },
          h(
            'button',
            {
              type: 'button',
              class: 'compact',
              onclick: () => {
                f[name] = nowKstLocal()
                inp.value = f[name]
              },
            },
            '현재 시각',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'compact ghost',
              onclick: () => {
                f[name] = ''
                inp.value = ''
              },
            },
            '지우기',
          ),
        ),
      )
      return { ctrl: inp, node: field(label, row, help) }
    }

    const atF = timeCtrl(
      'at',
      '확인된 유출등을 안 일시 (KST)',
      '예: 2026-12-01T15:00',
      '유출등이 확인된 집단이 없으면 비워 두세요. 한국 시각(UTC+9) 기준입니다.',
    )
    const subjectsInput = h('input', {
      type: 'text',
      inputmode: 'numeric',
      name: 'subjects',
      value: f.subjects,
      placeholder: '모르면 비워 두세요 (예: 1,500)',
      oninput: (e) => {
        f.subjects = e.target.value
      },
    })
    const triCtrl = (name, label, help) => {
      const selEl = h(
        'select',
        {
          name,
          'aria-label': label,
          onchange: (e) => {
            f[name] = e.target.value
          },
        },
        Object.entries(triOptions).map(([v, t]) => h('option', { value: v, selected: v === f[name] }, t)),
      )
      return { ctrl: selEl, node: field(label, selEl, help) }
    }
    const sensitiveF = triCtrl('sensitive', '민감정보 포함', '건강·사상·유전·범죄경력·생체인식정보 등')
    const uniqueF = triCtrl('unique', '고유식별정보 포함', '주민등록·여권·운전면허·외국인등록번호')
    const cardF = triCtrl('card', '카드·계좌번호 포함', '시행령 제40조① 독립 신고 요건 참고용')
    const externalF = triCtrl('external', '외부 불법접근으로 유출', '처리시스템·취급자 처리용 정보기기 대상')

    const possibleAtF = timeCtrl(
      'possibleAt',
      '유출등 가능성을 안 일시 (KST)',
      '가능성 집단이 없으면 비워 두세요',
      '확인 집단과 가능성 집단이 함께 있으면 둘 다 입력할 수 있습니다(복합 사고).',
    )
    const groundSel = h(
      'select',
      {
        name: 'ground',
        'aria-label': '법정 가능성 사유 (시행령 제39조의2①)',
        onchange: (e) => {
          f.ground = e.target.value
        },
      },
      Object.entries(incidentGroundOptions).map(([v, t]) => h('option', { value: v, selected: v === f.ground }, t)),
    )
    const groundF = {
      ctrl: groundSel,
      node: field('법정 가능성 사유 (시행령 제39조의2①)', groundSel, '가능성 인지 일시를 적었을 때만 선택합니다. 미입력이면 확인 필요로 표시합니다.'),
    }

    const onlineF = triCtrl(
      'online',
      '정보통신서비스 제공자 해당',
      state.data.profile.facts.onlineService !== undefined ? '조직 상황의 기본값을 불러왔습니다.' : '정보통신망법 침해사고 24시간 신고 판단용',
    )
    const networkF = triCtrl('network', '정보통신망 침해사고 발생', '해킹·악성코드·서비스 거부 등 침해사고 여부')
    const networkAtF = timeCtrl(
      'networkAt',
      '침해사고를 안 일시 (KST, 선택)',
      '비워 두면 확인·가능성 중 이른 시각 사용',
      '유출 인지보다 침해사고 인지가 더 이르거나 다르면 별도로 적으세요.',
    )

    const submitBtn = h('button', { type: 'submit', class: 'primary', 'data-incident-submit': '1' }, '기한·의무 계산')
    const resultWrap = h('div', { class: 'calc-incident-results', 'data-incident-results': '1' })

    const renderIncidentResult = () => {
      clearCountdown()
      if (calcState.incidentError) {
        const lines = calcState.incidentError
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
        resultWrap.replaceChildren(
          h(
            'div',
            { class: 'notice is-bad', role: 'alert' },
            lines.length > 1
              ? h('ul', { class: 'calc-plain-list' }, lines.map((line) => h('li', {}, line)))
              : lines[0] ?? calcState.incidentError,
          ),
        )
        return
      }
      const res = calcState.incidentResult
      if (!res) {
        resultWrap.replaceChildren(
          h('p', { class: 'notice small muted' }, '확인된 유출 또는 유출 가능성 인지 시각을 입력한 뒤 "기한·의무 계산"을 누르면 통지·신고 대상과 남은 시간을 계산합니다.'),
        )
        return
      }

      const dutyCards = res.duties.map((duty) => {
        const statusCls = duty.status === 'required' ? 's-gap' : duty.status === 'verify' ? 's-verify' : 's-na'
        const statusText = incidentDutyLabels[duty.status] ?? duty.status
        const { checklist, exceptions } = splitIncidentSteps(duty)
        const deadlineMs = duty.deadlineKst ? Date.parse(duty.deadlineKst) : NaN
        const hoursLabel = duty.id === 'networkReport' ? '24시간 기한' : '72시간 기한'

        let checklistNode = null
        if (duty.deadlineKst !== null && checklist.length) {
          const progressEl = h('span', { class: 'small muted num' }, '')
          const updateCount = () => {
            const done = checklist.filter((_, i) => calcState.incidentChecked.has(`${duty.id}:${i}`)).length
            progressEl.textContent = `${done}/${checklist.length} 확인`
          }
          updateCount()
          checklistNode = h(
            'div',
            { class: 'calc-subsec' },
            h(
              'div',
              { class: 'row between' },
              h('h4', { class: 'calc-subhead' }, duty.id.includes('Notice') ? '필수 통지 항목 체크리스트' : '신고 확인 항목 체크리스트'),
              progressEl,
            ),
            h(
              'ul',
              { class: 'calc-checklist', role: 'list' },
              checklist.map((item, i) => {
                const key = `${duty.id}:${i}`
                const checked = calcState.incidentChecked.has(key)
                const li = h('li', { class: checked ? 'is-checked' : '' })
                const cb = h('input', {
                  type: 'checkbox',
                  checked,
                  onchange: (e) => {
                    if (e.target.checked) calcState.incidentChecked.add(key)
                    else calcState.incidentChecked.delete(key)
                    li.classList.toggle('is-checked', e.target.checked)
                    updateCount()
                  },
                })
                li.append(h('label', { class: 'calc-check-item' }, cb, h('span', {}, item)))
                return li
              }),
            ),
          )
        }

        let exceptionsNode = null
        if (duty.deadlineKst !== null && exceptions.length) {
          exceptionsNode = h(
            'div',
            { class: 'calc-subsec' },
            h('h4', { class: 'calc-subhead' }, '예외·유예 및 대체 방법 (법적 근거)'),
            h(
              'ul',
              { class: 'calc-ex-list', role: 'list' },
              exceptions.map((ex) =>
                h(
                  'li',
                  { class: 'calc-ex-item' },
                  h('span', { class: 'calc-ex-text' }, ex.text),
                  tag('s-required', ex.basis),
                ),
              ),
            ),
          )
        }

        const inactiveRef =
          duty.deadlineKst === null && (checklist.length || exceptions.length)
            ? h(
                'details',
                { class: 'sub-disclosure small' },
                h('summary', {}, '참고: 해당할 경우 고지 항목·예외 보기'),
                h(
                  'div',
                  { class: 'stack' },
                  checklist.length
                    ? h('ul', { class: 'calc-plain-list' }, checklist.map((x) => h('li', {}, x)))
                    : null,
                  exceptions.length
                    ? h(
                        'ul',
                        { class: 'calc-ex-list', role: 'list' },
                        exceptions.map((ex) => h('li', { class: 'calc-ex-item' }, h('span', {}, ex.text), tag('s-required', ex.basis))),
                      )
                    : null,
                ),
              )
            : null

        return h(
          'article',
          {
            class: `panel calc-card${duty.status === 'required' ? ' is-conflict' : duty.status === 'verify' ? ' is-warn' : ''}`,
            'data-duty-id': duty.id,
            'data-duty-status': duty.status,
          },
          h(
            'div',
            { class: 'calc-card-head' },
            h(
              'div',
              { class: 'calc-card-title-wrap' },
              h('div', { class: 'row' }, tag(statusCls, statusText), duty.deadlineKst ? tag('s-required', hoursLabel) : null),
              h('h3', {}, duty.title),
              h('div', { class: 'small muted' }, duty.basis),
            ),
          ),
          h('p', { class: 'calc-card-reason' }, duty.reason),
          duty.deadlineKst !== null
            ? h(
                'div',
                { class: 'calc-deadline-box' },
                h(
                  'div',
                  { class: 'calc-deadline-meta' },
                  h('span', { class: 'small muted' }, duty.status === 'verify' ? '해당할 경우 일반 기한 (KST)' : '일반 기한 (KST)'),
                  h('strong', { class: 'num calc-deadline-time', 'data-duty-deadline': duty.id }, formatKstDisplay(duty.deadlineKst)),
                  duty.id === 'networkReport' && res.networkLearnedAtKst
                    ? h('span', { class: 'small muted num' }, `침해사고 인지 기준: ${formatKstDisplay(res.networkLearnedAtKst)}`)
                    : null,
                ),
                h('span', {
                  class: 'calc-countdown',
                  'data-deadline-ms': String(deadlineMs),
                  'data-duty-countdown': duty.id,
                }),
              )
            : null,
          checklistNode,
          exceptionsNode,
          inactiveRef,
        )
      })

      const metaStamps = []
      if (res.confirmedLearnedAtKst) metaStamps.push(`확인 인지: ${formatKstDisplay(res.confirmedLearnedAtKst)}`)
      if (res.possibleLearnedAtKst) metaStamps.push(`가능성 인지: ${formatKstDisplay(res.possibleLearnedAtKst)}`)
      if (res.networkLearnedAtKst) metaStamps.push(`침해사고 기준: ${formatKstDisplay(res.networkLearnedAtKst)}`)

      resultWrap.replaceChildren(
        h(
          'div',
          { class: 'notice small calc-incident-meta' },
          h(
            'div',
            { class: 'row between' },
            h(
              'div',
              { class: 'row calc-meta-stamps' },
              metaStamps.map((txt) => h('strong', { class: 'num' }, txt)),
            ),
            h('span', { class: 'muted' }, '기한은 한국 시각(KST) 기준 · 남은 시간은 이 기기 시각으로 오프라인 계산'),
          ),
        ),
        ...dutyCards,
      )
      startCountdown(resultWrap)
    }

    const form = h(
      'form',
      { class: 'panel calc-incident-form stack', 'data-incident-form': '1', novalidate: true },
      h(
        'p',
        { class: 'small muted calc-form-intro' },
        '유출등이 확인된 집단과 가능성만 있는 집단을 나누어 입력합니다. 한 사고에 두 집단이 함께 있으면 모두 입력할 수 있으며, 둘 중 하나 이상은 적어야 합니다.',
      ),
      h(
        'fieldset',
        { class: 'calc-fieldset' },
        h('legend', {}, '1. 확인된 유출 집단 (법 제34조① 통지 · ④ 신고)'),
        h(
          'div',
          { class: 'grid' },
          h('div', { class: 'field-group wide' }, atF.node),
          field('확인된 정보주체 수 (명)', subjectsInput, '1천 명 이상이면 신고 대상입니다. 쉼표(1,500) 허용, 모르면 비워 두세요.'),
          sensitiveF.node,
          uniqueF.node,
          cardF.node,
          externalF.node,
        ),
      ),
      h(
        'fieldset',
        { class: 'calc-fieldset' },
        h('legend', {}, '2. 유출등 가능성 집단 (법 제34조② 가능성 통지 · 복합 사고 시 함께 입력)'),
        h(
          'div',
          { class: 'grid' },
          h('div', { class: 'field-group wide' }, possibleAtF.node),
          h('div', { class: 'field-group wide' }, groundF.node),
        ),
      ),
      h(
        'fieldset',
        { class: 'calc-fieldset' },
        h('legend', {}, '3. 정보통신망 침해사고 신고 (정보통신망법 제48조의3 · 24시간)'),
        h(
          'div',
          { class: 'grid' },
          onlineF.node,
          networkF.node,
          h('div', { class: 'field-group wide' }, networkAtF.node),
        ),
      ),
      h(
        'div',
        { class: 'row' },
        submitBtn,
        h(
          'button',
          {
            type: 'button',
            class: 'ghost',
            onclick: () => {
              calcState.incidentForm = null
              calcState.incidentResult = null
              calcState.incidentError = ''
              calcState.incidentChecked.clear()
              renderIncidentTab()
            },
          },
          '입력 초기화',
        ),
      ),
    )

    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      f.at = atF.ctrl.value.trim()
      f.subjects = subjectsInput.value.trim()
      f.sensitive = sensitiveF.ctrl.value
      f.unique = uniqueF.ctrl.value
      f.card = cardF.ctrl.value
      f.external = externalF.ctrl.value
      f.possibleAt = possibleAtF.ctrl.value.trim()
      f.ground = groundF.ctrl.value
      f.online = onlineF.ctrl.value
      f.network = networkF.ctrl.value
      f.networkAt = networkAtF.ctrl.value.trim()

      const payload = {}
      if (f.at !== '') payload.at = f.at
      if (f.subjects !== '') payload.subjects = f.subjects
      if (f.possibleAt !== '') payload.possibleAt = f.possibleAt
      if (f.ground !== '') payload.ground = f.ground
      if (f.networkAt !== '') payload.networkAt = f.networkAt
      for (const key of ['sensitive', 'unique', 'card', 'external', 'online', 'network']) {
        if (f[key] === 'true') payload[key] = true
        else if (f[key] === 'false') payload[key] = false
      }

      submitBtn.disabled = true
      submitBtn.setAttribute('aria-busy', 'true')
      calcState.incidentError = ''
      try {
        const res = await (await api('/api/calc/incident', { method: 'POST', body: JSON.stringify(payload) })).json()
        if (!mounted) return
        calcState.incidentResult = res.data
        calcState.incidentChecked.clear()
        renderIncidentResult()
      } catch (err) {
        if (!mounted) return
        calcState.incidentError = err instanceof Error ? err.message : String(err)
        renderIncidentResult()
      } finally {
        submitBtn.disabled = false
        submitBtn.removeAttribute('aria-busy')
      }
    })

    panelBodyEl.replaceChildren(form, resultWrap)
    renderIncidentResult()
  }

  // ---- 2. 준비도 지표 (metrics) ----
  const renderMetricsTab = (data) => {
    const fmtShare = (s) => (s.percent === null ? '해당 없음' : `${s.percent}%`)
    const progressEl = (s, label) => {
      const max = Math.max(s.applicable, 1)
      const val = s.applicable ? s.completed : 0
      return h('progress', {
        class: `domain-progress${s.applicable > 0 && s.completed === s.applicable ? ' is-complete' : ''}`,
        max,
        value: val,
        'aria-label': `${label}: ${s.completed}/${s.applicable} (${fmtShare(s)})`,
      })
    }

    const kpiCards = [
      h(
        'div',
        { class: 'calc-kpi' },
        h('span', { class: 'kpi-label' }, '가중 준비도'),
        h('strong', { class: 'calc-kpi-val num' }, fmtShare(data.weightedReadiness)),
        h('span', { class: 'small muted num' }, `${data.weightedReadiness.completed} / ${data.weightedReadiness.applicable}점`),
      ),
      h(
        'div',
        { class: 'calc-kpi' },
        h('span', { class: 'kpi-label' }, '답변율'),
        h('strong', { class: 'calc-kpi-val num' }, fmtShare(data.answerCoverage)),
        h('span', { class: 'small muted num' }, `${data.answerCoverage.completed} / ${data.answerCoverage.applicable}건`),
      ),
      h(
        'div',
        { class: 'calc-kpi' },
        h('span', { class: 'kpi-label' }, '예상 잔여 공수'),
        h('strong', { class: 'calc-kpi-val num' }, `${data.remainingEffort.personDays}인일`),
        h(
          'span',
          { class: 'small muted num' },
          `S ${data.remainingEffort.bySize.S} · M ${data.remainingEffort.bySize.M} · L ${data.remainingEffort.bySize.L}건`,
        ),
      ),
    ]
    if (data.ismsp) {
      kpiCards.push(
        h(
          'div',
          { class: 'calc-kpi' },
          h('span', { class: 'kpi-label' }, data.ismsp.title),
          h('strong', { class: 'calc-kpi-val num' }, fmtShare(data.ismsp.readiness)),
          h('span', { class: 'small muted num' }, `${data.ismsp.readiness.completed} / ${data.ismsp.readiness.applicable} 요건`),
        ),
      )
    }
    if (data.pipa) {
      kpiCards.push(
        h(
          'div',
          { class: 'calc-kpi' },
          h('span', { class: 'kpi-label' }, data.pipa.title),
          h('strong', { class: 'calc-kpi-val num' }, fmtShare(data.pipa.readiness)),
          h('span', { class: 'small muted num' }, `${data.pipa.readiness.completed} / ${data.pipa.readiness.applicable} 요건`),
        ),
      )
    }

    const summaryRows = [
      ['가중 준비도 (점수)', `${data.weightedReadiness.completed} / ${data.weightedReadiness.applicable}`, fmtShare(data.weightedReadiness), progressEl(data.weightedReadiness, '가중 준비도')],
      ['답변율 (점검 수)', `${data.answerCoverage.completed} / ${data.answerCoverage.applicable}`, fmtShare(data.answerCoverage), progressEl(data.answerCoverage, '답변율')],
    ]
    if (data.ismsp) {
      summaryRows.push([data.ismsp.title, `${data.ismsp.readiness.completed} / ${data.ismsp.readiness.applicable}`, fmtShare(data.ismsp.readiness), progressEl(data.ismsp.readiness, data.ismsp.title)])
      for (const area of data.ismsp.areas) {
        const label = ismspAreaNames[area.id] ?? `${area.id}영역`
        summaryRows.push([`· ${label}`, `${area.readiness.completed} / ${area.readiness.applicable}`, fmtShare(area.readiness), progressEl(area.readiness, label)])
      }
    }
    if (data.pipa) {
      summaryRows.push([data.pipa.title, `${data.pipa.readiness.completed} / ${data.pipa.readiness.applicable}`, fmtShare(data.pipa.readiness), progressEl(data.pipa.readiness, data.pipa.title)])
    }

    const reqDetails = (fw) =>
      h(
        'details',
        { class: 'panel' },
        h(
          'summary',
          { class: 'disclosure-head' },
          h('strong', {}, `${fw.title} 요건별 상세 (${fw.requirements.length}개 항목)`),
        ),
        table(
          ['항목', '구분', '달성 / 적용', '비율'],
          fw.requirements.map((r) => [
            h('div', {}, h('strong', { class: 'mono' }, `${r.id} `), r.title),
            r.group,
            `${r.readiness.completed} / ${r.readiness.applicable}`,
            fmtShare(r.readiness),
          ]),
          new Set([2, 3]),
        ),
      )

    const blocks = [
      h('div', { class: 'calc-kpi-grid' }, kpiCards),
      h(
        'section',
        { class: 'panel panel-tight' },
        table(['지표', '달성 / 적용', '비율', '진행'], summaryRows, new Set([1, 2])),
      ),
    ]

    if (data.ismsp?.sections?.length) {
      blocks.push(
        h('h3', { class: 'calc-sec-title' }, 'ISMS-P 절별 준비도'),
        h(
          'section',
          { class: 'panel panel-tight' },
          table(
            ['절', '달성 / 적용', '비율', '진행'],
            data.ismsp.sections.map((sec) => {
              const title = ismspSubgroups[sec.id] ? `${sec.id} ${ismspSubgroups[sec.id]}` : sec.id
              return [title, `${sec.readiness.completed} / ${sec.readiness.applicable}`, fmtShare(sec.readiness), progressEl(sec.readiness, title)]
            }),
            new Set([1, 2]),
          ),
        ),
        reqDetails(data.ismsp),
      )
    }

    if (data.pipa?.groups?.length) {
      blocks.push(
        h('h3', { class: 'calc-sec-title' }, '개인정보 보호법 영역별 준비도'),
        h(
          'section',
          { class: 'panel panel-tight' },
          table(
            ['구분', '달성 / 적용', '비율', '진행'],
            data.pipa.groups.map((grp) => [
              grp.id,
              `${grp.readiness.completed} / ${grp.readiness.applicable}`,
              fmtShare(grp.readiness),
              progressEl(grp.readiness, grp.id),
            ]),
            new Set([1, 2]),
          ),
        ),
        reqDetails(data.pipa),
      )
    }

    blocks.push(
      h(
        'div',
        { class: 'notice small muted' },
        h('p', {}, '미충족 점검 1건당 S 0.5인일, M 2인일, L 5인일을 가정한 내부 계획용 추정치입니다.'),
        h('p', {}, '가중 준비도는 심각도 하·중·상에 각각 1·2·3점을 주고 법적 의무에는 2배를 적용해 충족한 점수만 합산합니다.'),
        h('p', {}, '요건은 적용 점검이 하나 이상이고 모두 충족되어야 달성합니다. 해당 없음은 제외하며, 미응답·상황 확인 필요는 적용 건수와 잔여 공수에 포함합니다.'),
      ),
    )
    panelBodyEl.replaceChildren(...blocks)
  }

  // ---- 3. 과태료·과징금 참고 (fines) ----
  const renderFinesTab = (data) => {
    const disclaimer = h(
      'div',
      { class: 'notice is-warn calc-disclaimer', role: 'note', 'data-fines-disclaimer': '1' },
      h('strong', {}, '참고용 정보 — 실제 부과액이나 법률 자문이 아닙니다'),
      h('p', { class: 'small' }, '실제 부과는 위반 정도·감경·가중 사유에 따라 달라집니다. 같은 조문에 연결된 후보이므로 각 항·호의 위반 요건을 반드시 확인하세요.'),
      h('p', { class: 'small muted' }, '과태료는 시행령 별표 2 제2호의 개별기준(감면·가중 전)이며, 최근 3년간 같은 위반행위로 받은 처분에 따라 차수가 정해집니다.'),
    )

    if (!data.gaps.length) {
      panelBodyEl.replaceChildren(
        disclaimer,
        h('p', { class: 'notice is-ok' }, '부족 또는 답변·점검 불일치로 판정된 법적 의무 점검이 없습니다.'),
      )
      return
    }

    const withFines = data.gaps.filter((g) => g.fines.length).length
    const withSurcharges = data.gaps.filter((g) => g.surcharges.length).length
    const withCriminal = data.gaps.filter((g) => (g.criminal ?? []).length).length

    const renderCriminalItems = (criminal) =>
      h(
        'ul',
        { class: 'calc-plain-list' },
        criminal.map((s) =>
          h(
            'li',
            {},
            h('strong', {}, `법 ${s.article}${formatSanctionItem(s.item)} `),
            s.text.replace(/^\d+(?:의\d+)?\. /, ''),
            s.lead ? h('span', { class: 'small muted' }, ` (${s.lead})`) : null,
          ),
        ),
      )

    const gapCards = data.gaps.map((gap) => {
      const criminal = gap.criminal ?? []
      const fineSchedule = (row) =>
        row.amountsManwon.length === 1
          ? `차수 공통 ${calcNumFmt.format(row.amountsManwon[0])}만원`
          : `1회 ${calcNumFmt.format(row.amountsManwon[0])}만원 · 2회 ${calcNumFmt.format(row.amountsManwon[1])}만원 · 3회 이상 ${calcNumFmt.format(row.amountsManwon[2])}만원`
      const fineBasisText = (row) =>
        row.lawBasis
          ? `시행령 별표 2 제2호${row.label}목 (별표 ${row.basis}, 법 본문 ${row.lawBasis})`
          : `시행령 별표 2 제2호${row.label}목 (법 ${row.basis})`
      const criminalOnly = !gap.fines.length && !gap.surcharges.length && criminal.length > 0

      return h(
        'article',
        { class: `panel calc-card${criminalOnly ? ' is-conflict' : ''}`, 'data-fine-check': gap.checkId },
        h(
          'div',
          { class: 'calc-card-head' },
          h(
            'div',
            { class: 'calc-card-title-wrap' },
            h(
              'div',
              { class: 'row' },
              tag(`s-${gap.status}`, statusNames[gap.status] ?? gap.status),
              criminalOnly ? tag('s-gap', '형사처벌 조항') : null,
              h('span', { class: 'mono small muted' }, gap.checkId),
              h('span', { class: 'small muted' }, gap.articles.join(', ')),
            ),
            h('h3', {}, gap.need),
          ),
          h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(gap.checkId) }, '점검 보기'),
        ),
        gap.rangeManwon
          ? h(
              'div',
              { class: 'calc-fine-range' },
              '과태료 후보 1건 기준액 범위 (감면·가중 전): ',
              h('strong', { class: 'num' }, `${calcNumFmt.format(gap.rangeManwon.min)}~${calcNumFmt.format(gap.rangeManwon.max)}만원`),
            )
          : null,
        gap.fines.length
          ? h(
              'div',
              { class: 'calc-subsec' },
              h('h4', { class: 'calc-subhead' }, `연결된 과태료 기준 (${gap.fines.length}건)`),
              table(
                ['위반 행위', '차수별 기준액', '근거'],
                gap.fines.map((row) => [row.violation, fineSchedule(row), fineBasisText(row)]),
              ),
            )
          : null,
        gap.surcharges.length
          ? h(
              'div',
              { class: 'calc-subsec' },
              h('h4', { class: 'calc-subhead' }, `과징금 요건 확인 (${gap.surcharges.length}건)`),
              h(
                'ul',
                { class: 'calc-plain-list' },
                gap.surcharges.map((s) =>
                  h(
                    'li',
                    {},
                    h('strong', {}, `법 ${s.article} ${s.item} `),
                    s.text.replace(/^\d+(?:의\d+)?\. /, ''),
                  ),
                ),
              ),
            )
          : null,
        criminalOnly
          ? h(
              'div',
              { class: 'calc-subsec', 'data-fine-criminal': gap.checkId },
              h('p', { class: 'small calc-conflict-note' }, '과태료·과징금 기준은 없고 형사처벌 조항이 있습니다.'),
              renderCriminalItems(criminal),
            )
          : criminal.length
            ? h(
                'div',
                { class: 'calc-subsec', 'data-fine-criminal': gap.checkId },
                h('h4', { class: 'calc-subhead' }, `함께 연결된 형사처벌(벌칙) 조항 (${criminal.length}건)`),
                renderCriminalItems(criminal),
              )
            : null,
        !gap.fines.length && !gap.surcharges.length && !criminal.length
          ? h('p', { class: 'small muted' }, '연결된 과태료·과징금 기준을 확인할 수 없습니다.')
          : null,
      )
    })

    const { ordinary, aggravated, aggravatedConditions } = data.surcharge
    const surchargePanel = h(
      'section',
      { class: 'panel' },
      h('h3', {}, '과징금 상한 참고 (개인정보 보호법 제64조의2)'),
      h(
        'div',
        { class: 'calc-kpi-grid calc-kpi-grid-2' },
        h(
          'div',
          { class: 'calc-kpi' },
          h('span', { class: 'kpi-label' }, '일반 상한 (제1항)'),
          h('strong', { class: 'calc-kpi-val num' }, `전체 매출액의 ${ordinary.percent}% 이하`),
          h('span', { class: 'small muted' }, `매출액 없음·산정 곤란 시 ${ordinary.fallbackEokWon}억원 이하`),
        ),
        h(
          'div',
          { class: 'calc-kpi' },
          h('span', { class: 'kpi-label' }, '가중 상한 (제2항)'),
          h('strong', { class: 'calc-kpi-val num' }, `전체 매출액의 ${aggravated.percent}% 이하`),
          h('span', { class: 'small muted' }, `매출액 없음·산정 곤란 시 ${aggravated.fallbackEokWon}억원 이하`),
        ),
      ),
      h(
        'p',
        { class: 'small muted' },
        '산정 시 위반과 관련 없는 매출액은 제외합니다. 정당한 사유 없이 자료 제출을 거부하거나 거짓 자료를 내면 전체 매출액을 기준으로 산정하거나 추정할 수 있습니다(제3·4항). 최저 부과액은 없으며 감경·미부과 사유는 제6·7항을 따릅니다.',
      ),
      h('h4', { class: 'calc-subhead' }, '제2항 가중 요건'),
      h(
        'ol',
        { class: 'calc-plain-list' },
        aggravatedConditions.map((text, idx) => h('li', {}, `제${idx + 1}호 · ${text}`)),
      ),
    )

    panelBodyEl.replaceChildren(
      disclaimer,
      h(
        'div',
        { class: 'notice small' },
        `해당 법적 의무 점검 ${data.gaps.length}건 중 과태료 후보 연결 ${withFines}건, 과징금 요건 연결 ${withSurcharges}건${withCriminal ? `, 형사처벌 조항 연결 ${withCriminal}건` : ''}입니다.`,
      ),
      ...gapCards,
      withSurcharges ? surchargePanel : h('details', { class: 'panel' }, h('summary', { class: 'disclosure-head' }, h('strong', {}, '과징금 상한 참고 보기')), surchargePanel),
    )
  }

  // ---- 4. 일정 (calendar) ----
  const renderCalendarTab = (data) => {
    const icsBtn = h(
      'button',
      {
        type: 'button',
        class: 'primary',
        disabled: !data.events.length,
        'data-ics-download': '1',
        onclick: async () => {
          if (!data.events.length) return fail(new Error('내보낼 일정이 없습니다.'))
          icsBtn.disabled = true
          icsBtn.setAttribute('aria-busy', 'true')
          try {
            await downloadIcs()
          } finally {
            icsBtn.disabled = !data.events.length
            icsBtn.removeAttribute('aria-busy')
          }
        },
      },
      'ICS 내려받기',
    )
    renderPanelHead(calcTabs.find((t) => t.id === 'calendar'), icsBtn)

    const counts = { all: data.events.length, periodic: 0, evidence: 0, reconfirm: 0, watch: 0 }
    for (const ev of data.events) counts[ev.kind] = (counts[ev.kind] ?? 0) + 1

    const kinds = [
      ['all', `전체 (${counts.all})`],
      ['periodic', `정기 의무 (${counts.periodic})`],
      ['evidence', `증적 만료·확인 (${counts.evidence})`],
      ['reconfirm', `답변 재확인 (${counts.reconfirm})`],
      ['watch', `법령 시행·주시 (${counts.watch})`],
    ]

    const isCalendarUrgent = (ev) =>
      Boolean(
        ev.overdue &&
          (ev.title.startsWith('이행 확인 필요 ·') || ev.title.startsWith('증적 파일 확인 필요 ·')),
      )

    const listWrap = h('div', { class: 'stack' })
    const chipBtns = new Map()

    const renderList = () => {
      for (const [k, btn] of chipBtns) btn.setAttribute('aria-pressed', calcState.calendarKind === k ? 'true' : 'false')
      const rawFiltered =
        calcState.calendarKind === 'all' ? data.events : data.events.filter((ev) => ev.kind === calcState.calendarKind)
      const urgentItems = rawFiltered.filter(isCalendarUrgent)
      const normalItems = rawFiltered.filter((ev) => !isCalendarUrgent(ev))
      const filtered = [...urgentItems, ...normalItems]

      const statusBadge = (ev, urgent) => {
        if (urgent) return tag('s-gap', '즉시 확인 필요')
        if (ev.overdue) return ev.kind === 'watch' ? tag('s-na', '경과') : tag('s-gap', '기한 지남')
        if (ev.date === data.asOf) return tag('s-verify', '오늘')
        return tag('s-met', '예정')
      }
      const kindBadge = (ev, urgent) => {
        if (urgent && ev.title.startsWith('증적 파일 확인 필요 ·')) return tag('s-gap', '증적 파일 확인')
        if (urgent && ev.title.startsWith('이행 확인 필요 ·')) return tag('s-gap', '이행 확인')
        return tag(ev.kind === 'watch' ? 's-upcoming' : ev.kind === 'evidence' ? 's-noEvidence' : 's-required', calendarKindNames[ev.kind] ?? ev.kind)
      }

      const urgentBanner = (() => {
        if (!urgentItems.length) return null
        const pCount = urgentItems.filter((ev) => ev.title.startsWith('이행 확인 필요 ·')).length
        const eCount = urgentItems.filter((ev) => ev.title.startsWith('증적 파일 확인 필요 ·')).length
        const parts = []
        if (pCount) parts.push(`이행 확인 필요 ${pCount}건`)
        if (eCount) parts.push(`증적 파일 확인 필요 ${eCount}건`)
        return h(
          'div',
          { class: 'notice is-bad small', role: 'alert', 'data-calendar-urgent-banner': '1' },
          h('strong', {}, `오늘 즉시 확인이 필요한 항목 ${urgentItems.length}건`),
          ` (${parts.join(' · ')}) — 일정표 맨 위에 표시했습니다. 이행 완료 또는 증적 복구 후 다시 계산하세요.`,
        )
      })()

      const tableEl = filtered.length
        ? h(
            'section',
            { class: 'panel panel-tight' },
            h(
              'div',
              { class: 'scroll' },
              h(
                'table',
                {},
                h(
                  'thead',
                  {},
                  h(
                    'tr',
                    {},
                    ['날짜', '구분', '상태', '일정', '근거', ''].map((head) => h('th', { scope: 'col' }, head)),
                  ),
                ),
                h(
                  'tbody',
                  {},
                  filtered.map((ev) => {
                    const urgent = isCalendarUrgent(ev)
                    const actionBtn =
                      ev.kind === 'periodic' || ev.kind === 'reconfirm'
                        ? h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(ev.id) }, '점검 보기')
                        : ev.kind === 'evidence'
                          ? h('button', { type: 'button', class: 'compact', onclick: () => go('evidence') }, '증적 보기')
                          : ''
                    return h(
                      'tr',
                      {
                        class: urgent ? 'calc-row-urgent' : '',
                        'data-calendar-urgent': urgent ? 'true' : 'false',
                        'data-calendar-id': ev.id,
                      },
                      h(
                        'td',
                        {},
                        h(
                          'div',
                          { class: 'calc-date-cell' },
                          h('span', { class: 'num check-date' }, ev.date),
                          urgent && ev.date === data.asOf ? tag('s-gap', '오늘') : null,
                        ),
                      ),
                      h('td', {}, kindBadge(ev, urgent)),
                      h('td', {}, statusBadge(ev, urgent)),
                      h('td', { class: 'calc-cal-title-cell' }, urgent ? h('strong', {}, ev.title) : ev.title),
                      h('td', { class: 'calc-cal-basis-cell' }, h('span', { class: urgent ? 'small' : 'small muted' }, ev.basis)),
                      h('td', { class: 'calc-action-cell' }, actionBtn),
                    )
                  }),
                ),
              ),
            ),
          )
        : h('p', { class: 'notice' }, '표시할 일정이 없습니다.')

      listWrap.replaceChildren(...[urgentBanner, tableEl].filter(Boolean))
    }

    const filterRow = h(
      'div',
      { class: 'row between calc-toolbar' },
      h(
        'div',
        { class: 'chip-row', role: 'group', 'aria-label': '일정 구분 필터' },
        kinds.map(([k, label]) => {
          const btn = h(
            'button',
            {
              type: 'button',
              class: 'chip-btn',
              'aria-pressed': calcState.calendarKind === k ? 'true' : 'false',
              onclick: () => {
                calcState.calendarKind = k
                renderList()
              },
            },
            label,
          )
          chipBtns.set(k, btn)
          return btn
        }),
      ),
      h('span', { class: 'small muted num' }, `기준일 ${data.asOf}`),
    )

    const unscheduledBlock = data.unscheduled.length
      ? [
          h('h3', { class: 'calc-sec-title' }, `일정 확인 필요 (${data.unscheduled.length}건)`),
          h(
            'section',
            { class: 'panel panel-tight' },
            table(
              ['점검', '확인할 사항', ''],
              data.unscheduled.map((item) => [
                h('div', {}, h('div', {}, item.title), h('span', { class: 'mono small muted' }, item.id)),
                h('span', { class: 'small muted' }, item.reason),
                h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(item.id) }, '점검 보기'),
              ]),
            ),
          ),
        ]
      : []

    panelBodyEl.replaceChildren(filterRow, listWrap, ...unscheduledBlock)
    renderList()
  }

  // ---- 5. 수치 경계 (thresholds) ----
  const renderThresholdsTab = (rows) => {
    const triTag = (v) => tag(v === 'unknown' ? 's-verify' : v ? 's-met' : 's-na', v === 'unknown' ? '확인 필요' : v ? '해당' : '해당 없음')
    const known = rows.filter((r) => r.state === 'known')
    const missing = rows.filter((r) => r.state === 'missing')
    const noRule = rows.filter((r) => r.state === 'noRule')

    const renderPoint = (dirLabel, point, unit) => {
      if (!point) return null
      return h(
        'div',
        { class: 'calc-threshold-point' },
        h(
          'div',
          { class: 'calc-threshold-head' },
          tag('s-required', dirLabel),
          h('strong', { class: 'num' }, `${calcNumFmt.format(point.value)}${unit ?? ''} ${thresholdOpNames[point.operator]}`),
        ),
        h(
          'ul',
          { class: 'calc-change-list', role: 'list' },
          point.changes.map((ch) => {
            const aspectMeta = thresholdAspectMeta[ch.aspect]
            return h(
              'li',
              { class: 'calc-change-item', 'data-threshold-aspect': ch.aspect ?? 'applies' },
              h(
                'div',
                { class: 'row' },
                tag(ch.kind === 'obligation' ? 's-required' : 's-na', ch.kind === 'obligation' ? '의무' : '점검'),
                aspectMeta ? tag(aspectMeta.cls, aspectMeta.text) : null,
                h('span', {}, ch.title),
              ),
              h(
                'div',
                { class: 'row small muted' },
                triTag(ch.from),
                h('span', { 'aria-hidden': 'true' }, '→'),
                triTag(ch.to),
                ch.basis ? h('span', {}, ch.basis) : null,
                ch.kind === 'check'
                  ? h('button', { type: 'button', class: 'compact ghost', onclick: () => jumpToCheck(ch.id) }, '점검 보기')
                  : null,
              ),
            )
          }),
        ),
      )
    }

    const blocks = [
      h('p', { class: 'notice small' }, '다른 상황 입력값은 그대로 두고, 해당 수치 하나만 바꿨을 때 의무나 점검 판정이 처음 달라지는 경계를 보여 줍니다.'),
    ]

    if (known.length) {
      blocks.push(
        ...known.map((row) =>
          h(
            'article',
            { class: 'panel calc-card', 'data-threshold-fact': row.id },
            h(
              'div',
              { class: 'calc-card-head' },
              h(
                'div',
                { class: 'calc-card-title-wrap' },
                h('h3', {}, row.label),
                h('div', { class: 'small muted num' }, `현재 값: ${calcNumFmt.format(row.current)}${row.unit ?? ''}`),
              ),
              h('button', { type: 'button', class: 'compact', onclick: () => jumpToFact(row.id) }, '값 수정'),
            ),
            !row.above && !row.below
              ? h('p', { class: 'small muted' }, '이 값만 바꿔서는 현재 범위의 의무·점검 판정이 달라지지 않습니다.')
              : h(
                  'div',
                  { class: 'calc-threshold-grid' },
                  renderPoint('상향 경계', row.above, row.unit),
                  renderPoint('하향 경계', row.below, row.unit),
                ),
          ),
        ),
      )
    }

    if (missing.length) {
      blocks.push(
        h('h3', { class: 'calc-sec-title' }, `현재 값 미입력 (${missing.length}개)`),
        h(
          'section',
          { class: 'panel panel-tight' },
          table(
            ['항목', '안내', ''],
            missing.map((row) => [
              row.unit ? `${row.label} (${row.unit})` : row.label,
              h('span', { class: 'small muted' }, '가까운 기준을 찾으려면 현재 값을 입력하세요.'),
              h('button', { type: 'button', class: 'compact', onclick: () => jumpToFact(row.id) }, '상황 입력'),
            ]),
          ),
        ),
      )
    }

    if (noRule.length) {
      blocks.push(
        h(
          'details',
          { class: 'panel' },
          h('summary', { class: 'disclosure-head' }, h('strong', {}, `수치 기준이 없는 항목 (${noRule.length}개)`)),
          h(
            'ul',
            { class: 'calc-plain-list small muted' },
            noRule.map((row) => h('li', {}, `${row.label} — 적용 조건에 수치 기준이 없습니다.`)),
          ),
        ),
      )
    }

    panelBodyEl.replaceChildren(...blocks)
  }

  // ---- 6. 답변 제안 (suggest) ----
  const renderSuggestTab = (suggestions) => {
    renderPanelHead(
      calcTabs.find((t) => t.id === 'suggest'),
      h('button', { type: 'button', class: 'compact', onclick: () => go('checks') }, '점검 화면 보기'),
    )

    if (!suggestions.length) {
      panelBodyEl.replaceChildren(h('p', { class: 'notice' }, '현재 자료로 제안할 점검 답변이 없습니다.'))
      return
    }

    const rank = (s) => (s.action === 'apply' ? (s.disagrees ? 0 : 1) : 2)
    const sorted = [...suggestions].sort((a, b) => rank(a) - rank(b))
    const applyList = sorted.filter((s) => s.action === 'apply')
    const infoList = sorted.filter((s) => s.action !== 'apply')
    const disagreeCount = applyList.filter((s) => s.disagrees).length

    const summaryText = disagreeCount
      ? `적용 가능 제안 ${applyList.length}건(기존 답변과 다름 ${disagreeCount}건), 참고 항목 ${infoList.length}건이 있습니다. 내용을 확인한 뒤 필요한 항목만 "이 답 적용"을 누르세요.`
      : applyList.length
        ? `적용 가능 제안 ${applyList.length}건, 참고 항목 ${infoList.length}건이 있습니다. "이 답 적용"을 누르기 전에는 기존 답변을 덮어쓰지 않습니다.`
        : `새로 적용할 제안은 없으며 참고 항목 ${infoList.length}건이 있습니다. 기존 답변을 덮어쓰지 않습니다.`

    const summary = h('div', { class: `notice small${disagreeCount ? ' is-bad' : ''}` }, summaryText)

    const cards = sorted.map((s) => {
      const isApply = s.action === 'apply'
      const isSupplement = !isApply && s.suggested === 'partial' && s.current === 'yes'
      const alreadySame = !isApply && s.current !== undefined && s.current === s.suggested
      const sugTagCls = s.suggested === 'yes' ? 's-met' : s.suggested === 'no' ? 's-gap' : 's-partial'

      let actionsNode = null
      if (isApply) {
        const applyBtn = h(
          'button',
          {
            type: 'button',
            class: 'compact primary',
            'data-apply-suggest': s.checkId,
            onclick: () => {
              applyBtn.disabled = true
              applyBtn.setAttribute('aria-busy', 'true')
              const base = stripReconfirm(state.data.answers)
              const prev = base[s.checkId] ?? { note: '', owner: '', due: '' }
              const next = { ...prev, value: s.suggested }
              save('answers', { ...base, [s.checkId]: next }, false, () => {
                if (mounted && pending === 0) loadActiveTab({ force: true })
              })
            },
          },
          '이 답 적용',
        )
        actionsNode = h(
          'div',
          { class: 'row calc-card-actions' },
          applyBtn,
          h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(s.checkId) }, '점검 보기'),
        )
      }

      const tags = isApply
        ? [
            tag(sugTagCls, `제안: ${formatAnswerValue(s.suggested)}`),
            s.disagrees ? tag('s-conflict', '기존 답변과 다름') : null,
            h('span', { class: 'mono small muted' }, s.checkId),
          ]
        : [
            tag('s-noEvidence', '참고'),
            isSupplement
              ? tag('s-met', '기존 ‘예’의 보충 근거')
              : alreadySame
                ? tag('s-met', '적용됨')
                : s.current !== undefined
                  ? tag('s-na', `기존 ‘${formatAnswerValue(s.current)}’ 유지`)
                  : null,
            h('span', { class: 'mono small muted' }, s.checkId),
          ]

      const compareLine = isApply
        ? h(
            'div',
            { class: 'calc-compare-line small' },
            h('span', { class: 'muted' }, '현재 답변: '),
            h('strong', {}, formatAnswerValue(s.current)),
            h('span', { class: 'muted' }, ' → 제안: '),
            h('strong', {}, formatAnswerValue(s.suggested)),
          )
        : h(
            'div',
            { class: 'calc-compare-line small' },
            h('span', { class: 'muted' }, '현재 답변: '),
            h('strong', {}, formatAnswerValue(s.current)),
            h('span', { class: 'muted' }, ` 유지 (자료상 ${formatAnswerValue(s.suggested)} · 자동 덮어쓰기 안 함)`),
          )

      return h(
        'article',
        {
          class: `panel calc-card${s.disagrees ? ' is-conflict' : !isApply ? ' is-info' : ''}`,
          'data-suggest-check': s.checkId,
          'data-suggest-action': s.action ?? 'info',
          'data-suggest-disagrees': s.disagrees ? 'true' : 'false',
        },
        h(
          'div',
          { class: 'calc-card-head' },
          h(
            'div',
            { class: 'calc-card-title-wrap' },
            h('div', { class: 'row' }, ...tags),
            h('h3', {}, s.need),
          ),
          actionsNode,
        ),
        compareLine,
        h('p', { class: 'calc-card-reason' }, s.reason),
        h(
          'div',
          { class: 'calc-sources small muted' },
          h('strong', {}, '출처: '),
          s.sources.join(' · '),
        ),
      )
    })

    panelBodyEl.replaceChildren(summary, ...cards)
  }

  // ---- 7. 상황 항목 제안 (facts) ----
  const renderFactsTab = (items) => {
    renderPanelHead(
      calcTabs.find((t) => t.id === 'facts'),
      h('button', { type: 'button', class: 'compact', onclick: () => go('facts') }, '상황 입력 화면 보기'),
    )

    if (!items.length) {
      panelBodyEl.replaceChildren(h('p', { class: 'notice' }, '입력한 처리 흐름에서 제안할 상황 항목 단서를 찾지 못했습니다.'))
      return
    }

    const order = { contradiction: 0, suggested: 1, confirmed: 2 }
    const sorted = [...items].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9))
    const contradictionCount = sorted.filter((x) => x.status === 'contradiction').length
    const suggestedCount = sorted.filter((x) => x.status === 'suggested').length

    const summary = h(
      'div',
      { class: `notice small${contradictionCount ? ' is-bad' : ''}` },
      contradictionCount
        ? `모순 후보 ${contradictionCount}건, 새 입력 제안 ${suggestedCount}건이 있습니다. 각 단서가 실제 처리 상황에 맞는지 확인한 뒤 반영하세요.`
        : `단서 ${sorted.length}건(새 입력 제안 ${suggestedCount}건)을 찾았습니다. 실제 처리 상황에 맞는지 확인하세요.`,
    )

    const statusMeta = {
      contradiction: { cls: 's-conflict', text: '모순 후보 · 현재 아니오' },
      suggested: { cls: 's-verify', text: '입력 제안 · 현재 미입력' },
      confirmed: { cls: 's-met', text: '반영됨 · 현재 예' },
    }

    const cards = sorted.map((item) => {
      const meta = statusMeta[item.status] ?? { cls: 's-na', text: item.status }
      const confirmed = item.status === 'confirmed'
      const applyBtn = h(
        'button',
        {
          type: 'button',
          class: confirmed ? 'compact' : 'compact primary',
          disabled: confirmed,
          'data-apply-fact': item.fact,
          onclick: () => {
            applyBtn.disabled = true
            applyBtn.setAttribute('aria-busy', 'true')
            const nextProfile = draft('profile')
            nextProfile.facts[item.fact] = true
            save('profile', nextProfile, false, () => {
              if (mounted && pending === 0) loadActiveTab({ force: true })
            })
          },
        },
        confirmed ? '반영됨' : '상황 입력에 반영',
      )

      return h(
        'article',
        {
          class: `panel calc-card${item.status === 'contradiction' ? ' is-conflict' : item.status === 'suggested' ? ' is-warn' : ''}`,
          'data-derived-fact': item.fact,
          'data-derived-status': item.status,
        },
        h(
          'div',
          { class: 'calc-card-head' },
          h(
            'div',
            { class: 'calc-card-title-wrap' },
            h('div', { class: 'row' }, tag(meta.cls, meta.text), h('span', { class: 'mono small muted' }, item.fact)),
            h('h3', {}, calcFactLabel(item.fact)),
          ),
          h(
            'div',
            { class: 'row calc-card-actions' },
            applyBtn,
            h('button', { type: 'button', class: 'compact', onclick: () => jumpToFact(item.fact) }, '상황 입력 보기'),
          ),
        ),
        item.status === 'contradiction'
          ? h(
              'p',
              { class: 'small calc-conflict-note' },
              '처리 흐름에서 관련 단서가 발견되었으나 상황 입력에는 ‘아니오’로 기록되어 있습니다. 실제로 처리한다면 반영하고, 오탐이라면 처리 흐름을 확인하세요.',
            )
          : null,
        h(
          'ul',
          { class: 'calc-plain-list small' },
          item.evidence.map((ev) =>
            h(
              'li',
              {},
              h('strong', {}, ev.flowName),
              ' ',
              h('span', { class: 'mono muted' }, `(${ev.flowId})`),
              ` · ${ev.field} · “${ev.word}”`,
            ),
          ),
        ),
      )
    })

    panelBodyEl.replaceChildren(summary, ...cards)
  }

  // ---- 8. 위험 제안 (risks) ----
  const renderRisksTab = (suggestions) => {
    renderPanelHead(
      calcTabs.find((t) => t.id === 'risks'),
      h('button', { type: 'button', class: 'compact', onclick: () => go('risks') }, '위험대장 보기'),
    )

    if (!suggestions.length) {
      panelBodyEl.replaceChildren(h('p', { class: 'notice is-ok' }, '새로 등록할 위험 제안이 없습니다.'))
      return
    }

    const scoreTag = (n) => h('span', { class: `risk-score ${n >= 15 ? 'risk-hi' : n >= 9 ? 'risk-mid' : 'risk-lo'}` }, n)

    const flowSystemOptions = []
    const seenSystems = new Set()
    for (const flow of state.data.flows ?? []) {
      for (const sys of String(flow.systems ?? '')
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        if (seenSystems.has(sys)) continue
        seenSystems.add(sys)
        flowSystemOptions.push({ value: sys, label: `${sys} (${flow.id} · ${flow.name})` })
      }
    }

    const guide = h(
      'details',
      { class: 'panel' },
      h('summary', { class: 'disclosure-head' }, h('strong', {}, `위험 점수 산정 기준 (제안 ${suggestions.length}건)`)),
      h(
        'ul',
        { class: 'calc-plain-list small muted' },
        h('li', {}, '점수는 조직 내부의 우선순위 추정치이며, 확인된 값만 가산하므로 미입력 항목에 따라 달라질 수 있습니다.'),
        h('li', {}, '가능성: 증적 부족 1점, 부분 충족 2점, 부족·답변 불일치 3점에서 시작 + 기술 점검 실패(+1) + 인터넷 공개 서버 운영(+1).'),
        h('li', {}, '영향: 1점에서 시작 + 정보주체 1만 명 이상(+1)·10만 명 이상(총 +2) + 민감·고유식별정보 처리(+1) + 연결 제재 조문(+1) + 심각도 높음(+1), 최대 5점.'),
        h('li', {}, '처리 흐름 시스템이나 기술 점검 실패 대상으로 자산을 특정하지 못하면 “자산 확인 필요(영역: …)”로 표시합니다. 등록 전에 실제 자산명으로 수정하거나 처리 흐름 시스템을 고르세요.'),
      ),
    )

    const cards = suggestions.map((r) => {
      const score = r.likelihood * r.impact
      const needsAsset = String(r.asset ?? '').startsWith('자산 확인 필요')
      const headingEl = h('h3', {}, r.asset)
      const assetErrEl = h('p', { class: 'small calc-conflict-note', role: 'alert', hidden: true })
      const assetInput = h('input', {
        type: 'text',
        value: r.asset,
        'data-risk-asset': r.check,
        'aria-label': `${r.check} 등록할 자산`,
        placeholder: '실제 자산명 또는 시스템을 입력하세요',
        oninput: (e) => {
          const val = e.target.value.trim()
          headingEl.textContent = val || r.asset
          if (val) assetErrEl.hidden = true
        },
      })
      const systemSelect = flowSystemOptions.length
        ? h(
            'select',
            {
              'data-risk-system': r.check,
              'aria-label': `${r.check} 처리 흐름 시스템 선택`,
              onchange: (e) => {
                const picked = e.target.value
                if (!picked) return
                assetInput.value = picked
                headingEl.textContent = picked
                assetErrEl.hidden = true
              },
            },
            h('option', { value: '' }, '처리 흐름 시스템에서 채우기…'),
            ...flowSystemOptions.map((opt) => h('option', { value: opt.value }, opt.label)),
          )
        : null

      const addBtn = h(
        'button',
        {
          type: 'button',
          class: 'compact primary',
          'data-add-risk': r.check,
          onclick: () => {
            const chosenAsset = assetInput.value.trim()
            if (!chosenAsset) {
              assetErrEl.textContent = '등록할 자산명을 입력한 뒤 위험대장에 추가하세요.'
              assetErrEl.hidden = false
              assetInput.focus()
              return
            }
            const existingChecks = new Set(state.data.risks.map((x) => x.check))
            if (existingChecks.has(r.check)) return loadActiveTab({ force: true })
            addBtn.disabled = true
            addBtn.setAttribute('aria-busy', 'true')
            const existingIds = new Set(state.data.risks.map((x) => x.id))
            let id = r.id
            for (let suffix = 2; existingIds.has(id); suffix++) id = `${r.id}-${suffix}`
            const entry = {
              id,
              asset: chosenAsset,
              threat: r.threat,
              likelihood: r.likelihood,
              impact: r.impact,
              treatment: r.treatment,
              plan: r.plan,
              owner: r.owner ?? '',
              due: r.due ?? '',
              check: r.check,
            }
            save('risks', [...state.data.risks, entry], false, () => {
              if (mounted && pending === 0) loadActiveTab({ force: true })
            })
          },
        },
        '위험대장에 추가',
      )

      const planSteps = (r.plan || '')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)

      return h(
        'article',
        {
          class: `panel calc-card${needsAsset ? ' is-warn' : ''}`,
          'data-risk-check': r.check,
          'data-risk-needs-asset': needsAsset ? 'true' : 'false',
        },
        h(
          'div',
          { class: 'calc-card-head' },
          h(
            'div',
            { class: 'calc-card-title-wrap' },
            h(
              'div',
              { class: 'row' },
              scoreTag(score),
              needsAsset ? tag('s-verify', '자산 확인 필요') : null,
              h('span', { class: 'small muted num' }, `가능성 ${r.likelihood} × 영향 ${r.impact} · 처리: 감소`),
              h('span', { class: 'mono small muted' }, r.check),
            ),
            headingEl,
          ),
          h(
            'div',
            { class: 'row calc-card-actions' },
            addBtn,
            h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(r.check) }, '점검 보기'),
          ),
        ),
        h(
          'div',
          { class: `calc-risk-asset${needsAsset ? ' is-needs-asset' : ''}` },
          h(
            'div',
            { class: 'calc-risk-asset-controls' },
            field('등록할 자산', assetInput),
            systemSelect ? field('처리 흐름 시스템 선택', systemSelect) : null,
          ),
          needsAsset
            ? h('p', { class: 'small muted calc-risk-asset-help' }, '자동으로 자산을 특정하지 못했습니다. 위에서 처리 흐름 시스템을 고르거나 실제 자산명을 직접 수정한 뒤 추가하세요.')
            : null,
          assetErrEl,
        ),
        h('p', { class: 'calc-card-reason' }, r.threat),
        planSteps.length
          ? h(
              'div',
              { class: 'calc-subsec' },
              h('h4', { class: 'calc-subhead' }, '권장 조치 계획'),
              h('ul', { class: 'calc-plain-list small' }, planSteps.map((st) => h('li', {}, st))),
            )
          : null,
      )
    })

    panelBodyEl.replaceChildren(guide, ...cards)
  }

  // ---- 9. 보유기간 (retention) ----
  const renderRetentionTab = (data) => {
    renderPanelHead(
      calcTabs.find((t) => t.id === 'retention'),
      h('button', { type: 'button', class: 'compact', onclick: () => go('flows') }, '처리 흐름 편집'),
    )

    const rows = Array.isArray(data?.rows) ? data.rows : []
    const bases = Array.isArray(data?.bases) ? data.bases : []
    const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : []

    const hasChosenBases = [...calcState.retentionBases.values()].some((set) => set.size > 0)

    const dateInput = h('input', {
      type: 'date',
      name: 'retentionEvent',
      'aria-label': '기준 사건 날짜',
      value: calcState.retentionEvent,
      onchange: (e) => {
        calcState.retentionEvent = e.target.value
        loadActiveTab({ force: true })
      },
    })

    const barEl = h(
      'section',
      { class: 'panel calc-retention-bar' },
      field('기준 사건 날짜 (회원 탈퇴·계약 종료·수집일 등)', dateInput, '날짜를 입력하면 처리 흐름과 국외 이전 건의 파기 예정일을 계산합니다.'),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            type: 'button',
            class: 'compact',
            onclick: () => {
              calcState.retentionEvent = state.today
              dateInput.value = state.today
              loadActiveTab({ force: true })
            },
          },
          `오늘 (${state.today}) 적용`,
        ),
        calcState.retentionEvent
          ? h(
              'button',
              {
                type: 'button',
                class: 'compact ghost',
                onclick: () => {
                  calcState.retentionEvent = ''
                  dateInput.value = ''
                  loadActiveTab({ force: true })
                },
              },
              '날짜 지우기',
            )
          : null,
        hasChosenBases
          ? h(
              'button',
              {
                type: 'button',
                class: 'compact ghost',
                onclick: () => {
                  calcState.retentionBases.clear()
                  loadActiveTab({ force: true })
                },
              },
              '선택 근거 초기화',
            )
          : null,
      ),
    )

    const legalNote = h(
      'p',
      { class: 'notice small muted' },
      '예정일은 처리 흐름과 국외 이전 건에 입력한 보유기간으로 계산합니다. 개인정보 보호법 제21조제1항은 불필요해진 개인정보를 지체 없이 파기하도록 하며, 다른 법령에 따라 보존할 때에는 같은 조 제3항에 따라 분리하여 저장·관리해야 합니다.',
    )

    const indefiniteRows = rows.filter((r) => r.period?.kind === 'indefinite')
    const indefiniteBanner = indefiniteRows.length
      ? h(
          'div',
          { class: 'notice is-bad small', role: 'alert', 'data-retention-indefinite-banner': '1' },
          h('strong', {}, `영구·무기한 보유 문구 ${indefiniteRows.length}건 주의`),
          ' — 개인정보 보호법 제21조제1항에 어긋날 수 있습니다. 다른 법령에 따른 보존 근거와 기간을 확인해 보유기간을 구체적으로 적으세요.',
        )
      : null

    const describePeriod = (period) => {
      if (period.kind === 'indefinite') {
        return h('div', { class: 'stack' }, tag('s-gap', '영구·무기한 보유 경고'))
      }
      if (period.kind === 'unknown') {
        return tag('s-verify', '자동 해석 불가')
      }
      const noteEl = period.note
        ? h('span', { class: 'small muted' }, `주석: ${period.note} (해당 법령 적용 여부·조문 확인)`)
        : null
      if (period.kind === 'either') {
        return h(
          'div',
          { class: 'stack' },
          h(
            'div',
            { class: 'row' },
            tag('s-verify', '복수 기준'),
            h('span', {}, `${formatFixedRetentionPeriod(period.options[0])} 또는 ${formatFixedRetentionPeriod(period.options[1])}`),
          ),
          noteEl,
        )
      }
      return h('div', { class: 'stack' }, h('span', {}, formatFixedRetentionPeriod(period)), noteEl)
    }

    const describeEvent = (period) => {
      if (period.kind === 'unknown' || period.kind === 'indefinite') return '확인 필요'
      const name = (p) => p.event ?? '입력한 기준일 (사건명 미기재)'
      return period.kind === 'either' ? period.options.map(name).join(' / ') : name(period)
    }

    const describeSchedule = (sched, period) => {
      if (sched.kind === 'dated') {
        const overdue = sched.date < state.today
        const within = period.kind === 'duration' && period.within
        return h(
          'div',
          { class: 'stack' },
          tag(overdue ? 's-gap' : 's-met', overdue ? `${sched.date} (예정일 지남)` : sched.date),
          within ? h('span', { class: 'small muted' }, '상한만 정한 문구이므로 늦어도 이 날까지 파기') : null,
        )
      }
      if (sched.kind === 'range') {
        const earlyOver = sched.earliest < state.today
        const lateOver = sched.latest < state.today
        return h(
          'div',
          { class: 'stack', 'data-retention-range': '1' },
          h(
            'div',
            { class: 'row' },
            tag(earlyOver ? 's-gap' : 's-verify', `먼저 도래: ${sched.earliest}`),
            tag(lateOver ? 's-gap' : 's-met', `늦게 도래: ${sched.latest}`),
          ),
          h(
            'span',
            { class: 'small muted' },
            '두 기준 중 어느 쪽에 맞춰 파기하는지 처리방침에 정하세요 (같은 기준일에서 계산).',
          ),
        )
      }
      if (period.kind === 'indefinite') return tag('s-gap', '법령상 보존 근거 확인 필요')
      return h('span', { class: 'small muted' }, sched.reason)
    }

    const comparisonMeta = {
      longer: { cls: 's-verify', label: '법정 기간보다 김', text: '입력 기간이 더 깁니다. 추가 보유 근거를 확인하세요.' },
      shorter: { cls: 's-gap', label: '법정 기간보다 짧음', text: '입력 기간이 더 짧습니다. 파기 전에 보존 의무를 확인하세요.' },
      equal: { cls: 's-met', label: '법정 기간과 일치', text: '입력 기간과 같습니다.' },
      unknown: { cls: 's-na', label: '직접 비교 불가', text: '기간의 길이를 비교하려면 기산점과 보유기간을 확인하세요.' },
    }

    const renderComparisons = (flowId, comparisons) => {
      if (!comparisons?.length) return null
      return h(
        'div',
        { class: 'calc-ret-comparisons', 'data-retention-comparisons': flowId },
        h('h4', { class: 'calc-subhead' }, `법정 보존 근거 비교 (${comparisons.length}건)`),
        h(
          'ul',
          { class: 'calc-ret-comp-list', role: 'list' },
          comparisons.map((c) => {
            if (c.kind === 'missing') {
              return h('li', { class: 'calc-ret-comp-item' }, tag('s-verify', '근거 없음'), h('span', {}, `목록에 없는 근거입니다 (${c.id}).`))
            }
            const b = c.basis
            const span = `${formatRetentionSpan(b.months)}${b.minimum ? ' 이상' : ''}`
            const isMinLonger = b.minimum && c.kind === 'longer'
            const meta = isMinLonger
              ? { cls: 's-met', label: '최소기간 이상', text: '입력 기간이 법정 최소기간보다 깁니다. 이 조항은 상한을 정하지 않습니다.' }
              : comparisonMeta[c.kind] ?? comparisonMeta.unknown
            const citationNode = /^https?:\/\//.test(b.url ?? '')
              ? h('a', { href: b.url, target: '_blank', rel: 'noreferrer' }, b.citation)
              : h('span', {}, b.citation)

            return h(
              'li',
              { class: 'calc-ret-comp-item', 'data-comparison-basis': b.id, 'data-comparison-kind': c.kind },
              h(
                'div',
                { class: 'row' },
                tag(meta.cls, meta.label),
                h('strong', {}, b.record),
                h('span', { class: 'small muted num' }, span),
              ),
              h('p', { class: 'small calc-ret-comp-msg' }, meta.text),
              h('div', { class: 'small muted' }, `${b.scope} 적용 여부와 현행 조문을 확인하세요. `, citationNode),
            )
          }),
        ),
      )
    }

    const rowsByFlow = new Map()
    for (const row of rows) {
      const list = rowsByFlow.get(row.flow.id) ?? []
      list.push(row)
      rowsByFlow.set(row.flow.id, list)
    }
    const sugByFlow = new Map(suggestions.map((s) => [s.flowId, s]))
    const orderedFlowIds = [...new Set([...suggestions.map((s) => s.flowId), ...rowsByFlow.keys()])]

    const flowCards = orderedFlowIds.map((flowId) => {
      const flowRows = rowsByFlow.get(flowId) ?? []
      const sug = sugByFlow.get(flowId)
      const flowName = sug?.name ?? flowRows[0]?.flow.name ?? flowId
      const transferCount = flowRows.filter((r) => r.target?.kind === 'transfer').length
      const hasIndefinite = flowRows.some((r) => r.period?.kind === 'indefinite')
      const candMap = new Map((sug?.candidates ?? []).map((c) => [c.id, c.reason]))
      const chosenSet = calcState.retentionBases.get(flowId) ?? new Set()
      const orderedBases = [...bases].sort((a, b) => Number(candMap.has(b.id)) - Number(candMap.has(a.id)))

      const rowBlocks = flowRows.map((row) => {
        const isTransfer = row.target?.kind === 'transfer'
        const isIndefinite = row.period?.kind === 'indefinite'
        const targetHeader = isTransfer
          ? h(
              'div',
              { class: 'row calc-ret-row-head' },
              tag('s-noEvidence', '국외 이전'),
              h('strong', {}, row.target.recipient || '받는 자 미입력'),
              row.target.country ? h('span', { class: 'small muted' }, `(${row.target.country})`) : null,
            )
          : h('div', { class: 'row calc-ret-row-head' }, tag('s-required', '처리 흐름'))

        return h(
          'div',
          {
            class: `calc-ret-row${isIndefinite ? ' is-indefinite' : ''}${isTransfer ? ' is-transfer' : ''}`,
            'data-retention-row': flowId,
            'data-retention-target': isTransfer ? 'transfer' : 'flow',
          },
          targetHeader,
          h(
            'div',
            { class: 'calc-ret-grid' },
            h(
              'div',
              { class: 'calc-ret-cell' },
              h('span', { class: 'calc-ret-label small muted' }, '입력 보유기간'),
              h('div', {}, row.flow.retention || h('span', { class: 'muted' }, '미입력')),
            ),
            h(
              'div',
              { class: 'calc-ret-cell' },
              h('span', { class: 'calc-ret-label small muted' }, '해석'),
              describePeriod(row.period),
            ),
            h(
              'div',
              { class: 'calc-ret-cell' },
              h('span', { class: 'calc-ret-label small muted' }, '기준 사건'),
              h('div', {}, describeEvent(row.period)),
            ),
            h(
              'div',
              { class: 'calc-ret-cell' },
              h('span', { class: 'calc-ret-label small muted' }, '파기 예정일'),
              describeSchedule(row.schedule, row.period),
            ),
          ),
          isIndefinite
            ? h(
                'div',
                { class: 'calc-conflict-note small', role: 'alert', 'data-retention-indefinite': flowId },
                h('strong', {}, '영구·무기한 보유 경고: '),
                row.schedule.reason,
              )
            : null,
          renderComparisons(flowId, row.comparisons),
        )
      })

      const basisChooser = bases.length
        ? h(
            'div',
            { class: 'calc-subsec', 'data-basis-chooser': flowId },
            h(
              'div',
              { class: 'row between' },
              h('h4', { class: 'calc-subhead' }, '비교할 법정 보존 근거 선택'),
              h('span', { class: 'small muted' }, '후보는 참고용이며 자동 선택되지 않습니다'),
            ),
            h(
              'div',
              { class: 'calc-basis-grid' },
              orderedBases.map((basis) => {
                const isSelected = chosenSet.has(basis.id)
                const candReason = candMap.get(basis.id)
                const isCand = candReason !== undefined
                const cb = h('input', {
                  type: 'checkbox',
                  checked: isSelected,
                  'data-basis-flow': flowId,
                  'data-basis-id': basis.id,
                  onchange: (e) => {
                    const nextSet = new Set(calcState.retentionBases.get(flowId) ?? [])
                    if (e.target.checked) nextSet.add(basis.id)
                    else nextSet.delete(basis.id)
                    if (nextSet.size) calcState.retentionBases.set(flowId, nextSet)
                    else calcState.retentionBases.delete(flowId)
                    calcState.retentionFocus = { flowId, basisId: basis.id }
                    loadActiveTab({ force: true })
                  },
                })
                return h(
                  'label',
                  { class: `calc-basis-opt${isSelected ? ' is-selected' : ''}${isCand ? ' is-candidate' : ''}` },
                  cb,
                  h(
                    'span',
                    { class: 'calc-basis-body' },
                    h(
                      'span',
                      { class: 'row' },
                      h('strong', {}, basis.record),
                      h('span', { class: 'small muted num' }, `${formatRetentionSpan(basis.months)}${basis.minimum ? ' 이상' : ''}`),
                      isCand ? tag('s-verify', '후보') : null,
                    ),
                    isCand ? h('span', { class: 'small muted calc-basis-reason' }, candReason) : null,
                  ),
                )
              }),
            ),
          )
        : null

      return h(
        'article',
        { class: `panel calc-card${hasIndefinite ? ' is-conflict' : ''}`, 'data-retention-flow': flowId },
        h(
          'div',
          { class: 'calc-card-head' },
          h(
            'div',
            { class: 'calc-card-title-wrap' },
            h(
              'div',
              { class: 'row' },
              h('span', { class: 'mono small muted' }, flowId),
              transferCount ? tag('s-noEvidence', `국외 이전 ${transferCount}건`) : null,
              candMap.size ? tag('s-verify', `근거 후보 ${candMap.size}건`) : null,
              hasIndefinite ? tag('s-gap', '영구 보유 경고') : null,
            ),
            h('h3', {}, flowName),
          ),
        ),
        ...rowBlocks,
        basisChooser,
      )
    })

    const content = flowCards.length ? flowCards : [h('p', { class: 'notice' }, '등록된 처리 흐름이 없습니다.')]
    panelBodyEl.replaceChildren(...[barEl, legalNote, indefiniteBanner, ...content].filter(Boolean))

    if (calcState.retentionFocus) {
      const { flowId, basisId } = calcState.retentionFocus
      calcState.retentionFocus = null
      const focusTarget = panelBodyEl.querySelector(`input[data-basis-flow="${CSS.escape(flowId)}"][data-basis-id="${CSS.escape(basisId)}"]`)
      focusTarget?.focus({ preventScroll: true })
    }
  }

  // ---- 10. 숫자형 전환 후보 (numeric) ----
  const renderNumericTab = (data) => {
    const notice = h(
      'div',
      { class: 'notice small' },
      '카탈로그 관리자·유지보수용 검토 결과입니다. 기존 예/아니오 점검 중 법령 원문에 수치가 명시되어 숫자형 점검으로 분리할 수 있는 후보를 모았습니다. 적용 조건과 예외는 원문 인용과 함께 확인하세요.',
    )

    const proposalsBlock = [
      h('h3', { class: 'calc-sec-title' }, `수치형 전환 후보 (${data.proposals.length}건)`),
      data.proposals.length
        ? h(
            'section',
            { class: 'panel panel-tight' },
            table(
              ['점검', '단위', '제안 기준', '법적 근거와 원문', ''],
              data.proposals.map((row) => [
                h('div', {}, h('div', {}, row.need), h('span', { class: 'mono small muted' }, row.checkId)),
                row.unit,
                h('span', { class: 'num' }, `${calcNumFmt.format(row.value)} ${row.rule === 'gte' ? '이상' : '이하'}`),
                h(
                  'div',
                  { class: 'small' },
                  h('strong', {}, `${row.article}${row.clause} `),
                  h('span', { class: 'muted' }, row.quote),
                ),
                h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(row.checkId) }, '점검 보기'),
              ]),
            ),
          )
        : h('p', { class: 'notice' }, '전환 후보가 없습니다.'),
    ]

    const unverifiedBlock = data.unverified.length
      ? [
          h('h3', { class: 'calc-sec-title' }, `법정 수치 근거 미확인 (${data.unverified.length}건)`),
          h('p', { class: 'small muted' }, '점검 문구나 연결 요건에 수치가 있으나 해당 의무의 법령 원문에서 직접 확인되지 않은 항목입니다.'),
          h(
            'section',
            { class: 'panel panel-tight' },
            table(
              ['점검', '확인할 문구', ''],
              data.unverified.map((row) => [
                h('div', {}, h('div', {}, row.need), h('span', { class: 'mono small muted' }, row.checkId)),
                tag('s-verify', row.phrase),
                h('button', { type: 'button', class: 'compact', onclick: () => jumpToCheck(row.checkId) }, '점검 보기'),
              ]),
            ),
          ),
        ]
      : []

    panelBodyEl.replaceChildren(notice, ...proposalsBlock, ...unverifiedBlock)
  }

  const renderDataForTab = (tabId, data) => {
    switch (tabId) {
      case 'metrics':
        return renderMetricsTab(data)
      case 'fines':
        return renderFinesTab(data)
      case 'calendar':
        return renderCalendarTab(data)
      case 'thresholds':
        return renderThresholdsTab(data)
      case 'suggest':
        return renderSuggestTab(data)
      case 'facts':
        return renderFactsTab(data)
      case 'risks':
        return renderRisksTab(data)
      case 'retention':
        return renderRetentionTab(data)
      case 'numeric':
        return renderNumericTab(data)
    }
  }

  const loadActiveTab = async ({ force = false } = {}) => {
    const tabId = calcState.tab
    const tabDef = calcTabs.find((t) => t.id === tabId) ?? calcTabs[0]
    syncTabs()
    clearCountdown()
    renderPanelHead(tabDef)

    if (tabId === 'incident') {
      renderIncidentTab()
      return
    }

    let cacheKey = tabId
    let query = ''
    if (tabId === 'retention') {
      const params = new URLSearchParams()
      if (calcState.retentionEvent) params.set('event', calcState.retentionEvent)
      const basisParam = serializeRetentionBases()
      if (basisParam) params.set('basis', basisParam)
      const qs = params.toString()
      cacheKey = `retention:${qs}`
      query = qs ? `?${qs}` : ''
    }
    if (!force && calcCache.has(cacheKey)) {
      renderDataForTab(tabId, calcCache.get(cacheKey).data)
      return
    }

    const seq = ++calcFetchSeq
    panelBodyEl.replaceChildren(h('p', { class: 'notice muted small', role: 'status' }, `${tabDef.label} 계산하는 중…`))

    try {
      const res = await (await api(`${tabDef.endpoint}${query}`)).json()
      if (!mounted || seq !== calcFetchSeq || calcState.tab !== tabId) return
      calcCache.set(cacheKey, res)
      renderDataForTab(tabId, res.data)
    } catch (e) {
      if (!mounted || seq !== calcFetchSeq || calcState.tab !== tabId) return
      const msg = e instanceof Error ? e.message : String(e)
      panelBodyEl.replaceChildren(
        h(
          'div',
          { class: 'notice is-bad', role: 'alert' },
          h('p', {}, msg),
          h('button', { type: 'button', class: 'compact', onclick: () => loadActiveTab({ force: true }) }, '다시 시도'),
        ),
      )
    }
  }

  const activateTab = (tabId, { focus = false } = {}) => {
    calcState.tab = tabId
    if (focus) tabBtns.get(tabId)?.focus()
    loadActiveTab()
  }

  const tablist = h(
    'div',
    {
      class: 'calc-tabs',
      role: 'tablist',
      'aria-label': '계산 도구 선택',
      onkeydown: (e) => {
        const idx = calcTabs.findIndex((t) => t.id === calcState.tab)
        let next = -1
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % calcTabs.length
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + calcTabs.length) % calcTabs.length
        else if (e.key === 'Home') next = 0
        else if (e.key === 'End') next = calcTabs.length - 1
        if (next >= 0) {
          e.preventDefault()
          activateTab(calcTabs[next].id, { focus: true })
        }
      },
    },
    calcTabs.map((t) => {
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          id: `calc-tab-${t.id}`,
          class: `calc-tab${t.maintainer ? ' is-maintainer' : ''}`,
          'aria-selected': t.id === calcState.tab ? 'true' : 'false',
          'aria-controls': 'calc-tabpanel',
          tabindex: t.id === calcState.tab ? '0' : '-1',
          'data-calc-tab': t.id,
          onclick: () => activateTab(t.id),
        },
        t.label,
      )
      tabBtns.set(t.id, btn)
      return btn
    }),
  )

  loadActiveTab()

  return [
    h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        { class: 'page-head-main' },
        h('h1', {}, '계산'),
        h('p', { class: 'muted' }, '사고 대응 기한, 준비도 지표, 과태료 참고, 준수 일정, 수치 경계와 제안 항목을 필요한 탭을 열 때 계산합니다.'),
      ),
    ),
    tablist,
    panelEl,
  ]
}

// =========================================================================
// 초기화
// =========================================================================
try {
  state = await (await api('/api/state')).json()
  // 인증 성공 후 주소창 해시에서 토큰을 제거하고 화면 해시로 정규화
  history.replaceState(null, '', `#${current}`)
  draw()
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e)
  crumbTextEl.textContent = '접속 필요'
  saved.className = 'err'
  saved.textContent = '인증 필요'
  main.replaceChildren(h('div', { class: 'notice is-bad', role: 'alert' }, msg))
}
