import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { statusNames, type Assessment } from '../assess.ts'
import { root } from '../catalog.ts'
import { articleRefs, type Sanction } from '../law.ts'

const amount = z.int().positive()
const rowSchema = z.strictObject({
  label: z.string().min(1),
  violation: z.string().min(1),
  basis: z.string().regex(/^제75조제\d+항제\d+호(?:의\d+)?$/),
  lawBasis: z.string().optional(),
  amountsManwon: z.union([z.tuple([amount]), z.tuple([amount, amount, amount])]),
})
const cap = z.strictObject({ percent: amount, fallbackEokWon: amount })
const rulesSchema = z.strictObject({
  rows: z.array(rowSchema),
  surcharge: z.strictObject({
    ordinary: cap, aggravated: cap, aggravatedConditions: z.array(z.string().min(1)),
  }),
})
export type FineRules = z.infer<typeof rulesSchema>
type FineRow = FineRules['rows'][number]

export function loadFineRules(): FineRules {
  return rulesSchema.parse(parse(readFileSync(join(root, 'catalog/calc/fines.yaml'), 'utf8')))
}

interface FineGap {
  checkId: string
  need: string
  status: 'gap' | 'conflict'
  articles: string[]
  fines: FineRow[]
  /** 후보 한 건의 차수별 기준액 범위(만원). 감면·가중 전. */
  rangeManwon: { min: number; max: number } | null
  surcharges: Sanction[]
  /** 과태료·과징금 외에 같은 항에 연결된 형사처벌(벌칙) 조항 */
  criminal: Sanction[]
}
export interface FineExposure {
  gaps: FineGap[]
  surcharge: FineRules['surcharge']
}

function fineBasis(item: string): string | undefined {
  const match = /^([①②③④]) (\d+)(의\d+)?호$/.exec(item)
  if (match) return `제75조제${'①②③④'.indexOf(match[1]!) + 1}항제${match[2]}호${match[3] ?? ''}`
}

const circled = '①②③④⑤⑥⑦⑧⑨⑩'
const criminalArticles = new Set(['제70조', '제71조', '제72조', '제73조'])
/** 항 번호(0이면 항 없는 조문의 호) → 점검한 호(null이면 그 항 전체) */
type Paras = Map<number, Set<string> | null>
/** 조문별 점검 범위. null이면 항을 특정하지 않은 조문 단위 연결(기준 조문, points 없음),
 * 빈 Map이면 항 없이 조문만 적은 point(예: "영 제43조① …")로, 항을 적은 제재와는 연결하지 않습니다. */
type Scope = Map<string, Paras | null>

const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
/** "1·2", "3~5", "14의2" 같은 호 표기 */
function pointItems(text: string): string[] {
  return text.split('·').flatMap((part) => {
    const span = /^(\d+)~(\d+)$/.exec(part)
    return span ? range(Number(span[1]), Number(span[2])).map(String) : [part]
  })
}

let pointIndex: Map<string, Scope> | undefined
/** catalog/frameworks/pipa.yaml의 points에서 점검별로 조문과 항(①…⑩)·호를 모읍니다. */
function checkScopes(): Map<string, Scope> {
  if (pointIndex) return pointIndex
  const framework = z.object({
    requirements: z.array(z.object({ id: z.string(), points: z.array(z.object({ text: z.string(), checks: z.array(z.string()) })).optional() })),
  }).parse(parse(readFileSync(join(root, 'catalog/frameworks/pipa.yaml'), 'utf8')))
  pointIndex = new Map()
  for (const { id, points } of framework.requirements) {
    if (!/^제\d+조(?:의\d+)?$/.test(id)) continue
    for (const point of points ?? []) {
      const head = /^(?:([①-⑩]+)(\d+(?:의\d+)?(?:[·~]\d+(?:의\d+)?)*)?|(\d+(?:의\d+)?(?:[·~]\d+(?:의\d+)?)*)(?=\s))/.exec(point.text)
      const paras = head?.[1] ? [...head[1]].map((m) => circled.indexOf(m) + 1) : head?.[3] ? [0] : []
      // 호는 항이 하나일 때("③2" → 제3항제2호) 또는 항 없는 조문("2 …" → 제59조제2호)에서 읽습니다.
      const items = head?.[3] ? pointItems(head[3]) : head?.[2] && paras.length === 1 ? pointItems(head[2]) : null
      for (const check of point.checks) {
        const scope = pointIndex.get(check) ?? new Map()
        pointIndex.set(check, scope)
        const article: Paras = scope.get(id) ?? new Map()
        scope.set(id, article)
        for (const para of paras) {
          const prev = article.get(para)
          article.set(para, prev === null || !items ? null : new Set([...(prev ?? []), ...items]))
        }
      }
    }
  }
  return pointIndex
}

const sep = '(?:[ㆍ·]|, ?| 또는 | 및 )'
const itemPattern = `제\\d+호(?:의\\d+)?(?:부터 제\\d+호(?:의\\d+)?까지)?`
const paraPattern = `제(\\d+)항((?:${sep}?${itemPattern})*)(?:부터 제(\\d+)항까지)?`
const paraNoCapture = paraPattern.replace(/\((?!\?)/g, '(?:')
const mention = new RegExp(`(제\\d+조(?:의\\d+)?|같은 조 ?)((?:(?:${paraNoCapture}|${itemPattern})${sep}?)*)`, 'g')
interface Mention { article: string; paras: { para: number; items: string[] }[] }

function parseItems(text: string): string[] {
  return [...text.matchAll(/제(\d+)호(의\d+)?(?:부터 제(\d+)호(의\d+)?까지)?/g)].flatMap((i) =>
    i[3] && !i[2] && !i[4] ? range(Number(i[1]), Number(i[3])).map(String)
      : i[3] ? [i[1]! + (i[2] ?? ''), i[3] + (i[4] ?? '')]
      : [i[1]! + (i[2] ?? '')],
  )
}

/** "법 제34조제1항 또는 같은 조 제2항을 위반하여"처럼 위반 조문·항·호를 읽습니다. 항이 없으면 조문 전체, 호가 없으면 항 전체입니다. */
function violatedParagraphs(text: string): Mention[] {
  const clean = text.replace(/\([^)]*준용[^)]*\)/g, '')
  const cut = clean.search(/위반|따르지|소홀히|따른 시정|를 받지/)
  const head = cut > 0 ? clean.slice(0, cut) : clean
  const out: Mention[] = []
  let last = ''
  for (const m of head.matchAll(mention)) {
    const article = m[1]!.startsWith('같은 조') ? last : m[1]!
    if (!article) continue
    last = article
    const paras = [...m[2]!.matchAll(new RegExp(paraPattern, 'g'))].flatMap((p) =>
      p[3] ? range(Number(p[1]), Number(p[3])).map((para) => ({ para, items: [] as string[] }))
        : [{ para: Number(p[1]), items: parseItems(p[2]!) }],
    )
    if (!paras.length) {
      const bareItems = parseItems(m[2]!)
      if (bareItems.length) paras.push({ para: 0, items: bareItems })
    }
    out.push({ article, paras })
  }
  return out
}

/** 점검한 항·호를 위반 대상으로 적은 제재인지 봅니다. 해당 조문을 직접 적지 않았으면(범위 표기 등) 조문 단위 연결을 유지합니다.
 * 항을 적지 않은 제재는 그 조문의 모든 점검과, 항을 적은 제재는 그 항을 점검한 경우에만, 호까지 적었으면 점검한 호와 겹칠 때만 연결합니다. */
function inScope(text: string, scope: Scope): boolean {
  const named = violatedParagraphs(text).filter((m) => scope.has(m.article))
  if (!named.length) return true
  return named.some(({ article, paras }) => {
    const want = scope.get(article)
    if (!want || !paras.length) return true
    return paras.some(({ para, items }) => {
      if (!want.has(para)) return false
      const wantItems = want.get(para)
      return !wantItems || !items.length || items.some((i) => wantItems.has(i))
    })
  })
}

/** assess가 제재를 연결한 조문과 호를 유지하되, pipa.yaml points가 항·호를 정한 점검은 그 범위의 제재만 남깁니다. 준용 설명의 수탁자 조문은 독립 위반이 아니다. */
export function calculateFines(assessment: Pick<Assessment, 'checks'>, rules: FineRules): FineExposure {
  const gaps: FineGap[] = []
  for (const { check, status, legal, sanctions } of assessment.checks) {
    if (!legal || (status !== 'gap' && status !== 'conflict')) continue
    const articles = check.map.pipa
    const targets = articles.map((id) => id.startsWith('기준 ') ? '제29조' : id)
    const points = checkScopes().get(check.id)
    const scope: Scope = new Map(targets.map((id) => [id, id === '제29조' && articles.some((a) => a.startsWith('기준 ')) ? null : points?.get(id) ?? null]))
    const related = sanctions.filter((s) =>
      articleRefs(s.text.replace(/\([^)]*준용[^)]*\)/g, ''), targets).length > 0 && inScope(s.text, scope))
    const bases = new Set(related.filter((s) => s.article === '제75조').map((s) => fineBasis(s.item)))
    const fines = rules.rows.filter((row) => bases.has(row.lawBasis ?? row.basis) && inScope(row.violation, scope))
    const amounts = fines.flatMap((row) => row.amountsManwon)
    gaps.push({
      checkId: check.id, need: check.need, status, articles, fines,
      rangeManwon: amounts.length ? { min: Math.min(...amounts), max: Math.max(...amounts) } : null,
      surcharges: related.filter((s) => s.article === '제64조의2' && /^[①②] /.test(s.item)),
      criminal: related.filter((s) => criminalArticles.has(s.article)),
    })
  }
  return { gaps, surcharge: rules.surcharge }
}

/** "① 5호" → "제1항제5호", "2호" → "제2호" */
function itemRef(item: string): string {
  const match = /^(?:([①-⑳]) )?(\d+)(의\d+)?호$/.exec(item)
  if (!match) return item
  const para = match[1] ? `제${'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳'.indexOf(match[1]) + 1}항` : ''
  return `${para}제${match[2]}호${match[3] ?? ''}`
}

const number = (value: number) => value.toLocaleString('ko-KR')

export function renderFines(report: FineExposure): string {
  const lines = ['# 과태료·과징금 참고', '실제 부과는 위반 정도·감경 사유에 따라 달라집니다. 점검한 조문·항에 연결된 후보이므로 각 항·호의 위반 요건을 확인하세요.']
  if (!report.gaps.length) return [...lines, '', '부족 또는 답변·점검 불일치로 판정된 법적 의무 점검이 없습니다.'].join('\n')
  if (report.gaps.some((g) => g.fines.length)) {
    lines.push('', '과태료는 시행령 별표 2 제2호의 개별기준입니다. 최근 3년간 같은 위반행위로 받은 처분에 따라 차수가 정해집니다. 감면·가중은 별표 2 제1호를 따릅니다.')
  }
  for (const gap of report.gaps) {
    lines.push('', `## ${gap.need} (${statusNames[gap.status]})`, `점검 ${gap.checkId} · ${gap.articles.join(', ')}`)
    if (gap.rangeManwon) {
      lines.push(`과태료 후보 한 건의 기준액 범위는 ${number(gap.rangeManwon.min)}~${number(gap.rangeManwon.max)}만원입니다.`)
    }
    for (const row of gap.fines) {
      const schedule = row.amountsManwon.length === 1 ? `차수 공통 ${number(row.amountsManwon[0])}만원`
        : `1회 ${number(row.amountsManwon[0])}만원, 2회 ${number(row.amountsManwon[1])}만원, 3회 이상 ${number(row.amountsManwon[2])}만원`
      const basis = row.lawBasis ? `별표 표기 ${row.basis}, 법 본문 ${row.lawBasis}` : `법 ${row.basis}`
      lines.push(`- ${row.violation} · ${schedule} (시행령 별표 2 제2호${row.label}목, ${basis})`)
    }
    for (const s of gap.surcharges) {
      lines.push(`- 과징금 요건 확인 (법 ${s.article}${s.item}) · ${s.text.replace(/^\d+(?:의\d+)?\. /, '')}`)
    }
    if (gap.criminal.length) {
      const refs = gap.criminal.map((s) => `법 ${s.article}${itemRef(s.item)}`)
      const head = gap.fines.length || gap.surcharges.length
        ? '형사처벌 조항'
        : '과태료·과징금 기준은 없고 형사처벌 조항이 있습니다'
      lines.push(`${head}: ${refs.join(', ')}`)
      for (const [i, s] of gap.criminal.entries()) {
        lines.push(`- ${refs[i]} · ${s.text.replace(/^\d+(?:의\d+)?\. /, '')}${s.lead ? ` (${s.lead})` : ''}`)
      }
    } else if (!gap.fines.length && !gap.surcharges.length) {
      lines.push('연결된 과태료·과징금 기준을 확인할 수 없습니다.')
    }
  }
  if (report.gaps.some((g) => g.surcharges.length)) {
    const { ordinary, aggravated, aggravatedConditions } = report.surcharge
    lines.push('', '## 과징금 상한',
      `법 제64조의2제1항에 해당하면 전체 매출액의 ${ordinary.percent}% 이하, 제2항 각 호 중 하나에 해당하면 ${aggravated.percent}% 이하입니다.`,
      `매출액이 없거나 산정이 곤란하여 시행령 제60조의2제2항에 해당하면 각각 ${ordinary.fallbackEokWon}억원, ${aggravated.fallbackEokWon}억원 이하입니다.`,
      '산정 시 위반과 관련 없는 매출액은 제외합니다. 산정자료 제출을 정당한 사유 없이 거부하거나 거짓 자료를 내면 전체 매출액을 기준으로 산정하고 매출액을 추정할 수 있습니다(법 제64조의2제3항·제4항).',
      '제1항·제2항은 최저 부과액을 정하지 않습니다. 감경 및 미부과 사유는 제6항·제7항을 따릅니다.',
      '', '제2항의 가중 요건',
      ...aggravatedConditions.map((text, i) => `- 제${i + 1}호 · ${text}`))
  }
  return lines.join('\n')
}
