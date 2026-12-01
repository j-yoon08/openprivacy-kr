import type { Assessment, FrameworkResult, Status } from '../assess.ts'
import type { Catalog, Check, Framework } from '../catalog.ts'

/** 내부 계획용 추정치. 점검 1건에 한 사람이 투입할 일수입니다. */
export const PERSON_DAYS = Object.freeze({ S: 0.5, M: 2, L: 5 } satisfies Record<Check['effort'], number>)
const severityWeight = { low: 1, med: 2, high: 3 } satisfies Record<Check['severity'], number>
const legalMultiplier = 2

function share(completed: number, applicable: number) {
  return { completed, applicable, percent: applicable ? Math.round(completed / applicable * 1000) / 10 : null }
}

type Share = ReturnType<typeof share>
type PointState = 'met' | 'unmet' | 'na'
type Requirement = Pick<Framework['requirements'][number], 'id' | 'title' | 'group'> & {
  points: { text: string; state: PointState }[]
  readiness: Share
}

function pointState(ids: string[], statuses: ReadonlyMap<string, Status>): PointState {
  let active = false
  for (const id of ids) {
    const status = statuses.get(id)
    if (status === undefined || status === 'na') continue
    if (status !== 'met') return 'unmet'
    active = true
  }
  return active ? 'met' : 'na'
}

function summarize(requirements: Requirement[]) {
  return share(
    requirements.reduce((n, r) => n + r.readiness.completed, 0),
    requirements.reduce((n, r) => n + r.readiness.applicable, 0),
  )
}

function groupBy(requirements: Requirement[], key: (r: Requirement) => string) {
  const groups = new Map<string, Requirement[]>()
  for (const r of requirements) {
    const id = key(r)
    const members = groups.get(id)
    if (members) members.push(r)
    else groups.set(id, [r])
  }
  return Array.from(groups, ([id, members]) => ({ id, readiness: summarize(members) }))
}

function frameworkMetrics(result: FrameworkResult, source: Framework, statuses: ReadonlyMap<string, Status>) {
  const included = new Set(result.requirements.map((r) => r.id))
  const requirements = source.requirements.filter((r) => included.has(r.id)).map(({ id, title, group, points }) => {
    const scored = (points ?? []).map((p) => ({ text: p.text, state: pointState(p.checks, statuses) }))
    const readiness = share(scored.filter((p) => p.state === 'met').length, scored.filter((p) => p.state !== 'na').length)
    return { id, title, group, points: scored, readiness }
  })
  return {
    title: result.title,
    readiness: summarize(requirements),
    areas: source.id === 'ismsp' ? groupBy(requirements, (r) => r.id.split('.')[0]!) : [],
    sections: source.id === 'ismsp' ? groupBy(requirements, (r) => r.id.split('.').slice(0, 2).join('.')) : [],
    groups: groupBy(requirements, (r) => r.group),
    requirements,
  }
}

/** 진단에서 선택한 범위와 상태를 쓰고, 요건별 연결 점검은 같은 카탈로그에서 읽습니다. */
export function computeMetrics(assessment: Assessment, catalog: Pick<Catalog, 'frameworks'>) {
  let applicable = 0
  let answered = 0
  let totalWeight = 0
  let metWeight = 0
  const bySize = { S: 0, M: 0, L: 0 }
  let personDays = 0
  const statuses = new Map<string, Status>()
  for (const { check, status, legal } of assessment.checks) {
    statuses.set(check.id, status)
    if (status === 'na') continue
    applicable++
    if (status !== 'unanswered' && status !== 'needsFact') answered++
    const weight = severityWeight[check.severity] * (legal ? legalMultiplier : 1)
    totalWeight += weight
    if (status === 'met') metWeight += weight
    else {
      bySize[check.effort]++
      personDays += PERSON_DAYS[check.effort]
    }
  }

  function framework(id: 'ismsp' | 'pipa') {
    const result = assessment.frameworks.find((fw) => fw.id === id)
    if (!result) return null
    const source = catalog.frameworks.find((fw) => fw.id === id)
    if (!source) throw new Error(`진단에 사용한 카탈로그에서 ${result.title} 기준을 찾을 수 없습니다.`)
    return frameworkMetrics(result, source, statuses)
  }

  return {
    weightedReadiness: share(metWeight, totalWeight),
    answerCoverage: share(answered, applicable),
    remainingEffort: { bySize, personDays },
    ismsp: framework('ismsp'),
    pipa: framework('pipa'),
  }
}

export type Metrics = ReturnType<typeof computeMetrics>

export function renderMetrics(metrics: Metrics): string {
  const row = (label: string, s: Share) => `| ${label} | ${s.completed} / ${s.applicable} | ${s.percent === null ? '해당 없음' : `${s.percent}%`} |`
  const { weightedReadiness, answerCoverage, remainingEffort, ismsp, pipa } = metrics
  const { S, M, L } = remainingEffort.bySize
  const rows = [row('가중 준비도 (점수)', weightedReadiness), row('답변율 (점검 수)', answerCoverage)]
  if (ismsp) {
    rows.push(row(ismsp.title, ismsp.readiness))
    for (const area of ismsp.areas) rows.push(row(`· ${area.id}영역`, area.readiness))
  }
  if (pipa) rows.push(row(pipa.title, pipa.readiness))
  return [
    '## 준비도', '',
    '| 지표 | 달성 / 적용 | 비율 |', '| --- | ---: | ---: |', ...rows, '',
    `예상 잔여 공수 **${remainingEffort.personDays}인일** (S ${S}건, M ${M}건, L ${L}건)`,
    `미충족 점검 1건당 S ${PERSON_DAYS.S}인일, M ${PERSON_DAYS.M}인일, L ${PERSON_DAYS.L}인일을 가정합니다.`, '',
    `가중 준비도는 심각도 하·중·상에 각각 ${severityWeight.low}·${severityWeight.med}·${severityWeight.high}점을 주고 법적 의무에는 ${legalMultiplier}배를 적용합니다. 충족한 점수만 합산합니다.`,
    '요건은 적용 점검이 하나 이상이고 그 점검이 모두 충족되어야 달성합니다.',
    '해당 없음은 제외합니다. 미응답과 상황 확인 필요는 적용 건수와 잔여 공수에 포함하고 답변 건수에서 제외합니다.',
  ].join('\n')
}
