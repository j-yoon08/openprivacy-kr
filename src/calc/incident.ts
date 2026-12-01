import { z } from 'zod'
import type { ObligationResult } from '../assess.ts'
import { evaluate, type Condition, type Facts, type Tri } from '../condition.ts'
import { InputError } from '../workspace.ts'

/** HTTP 본문 문자열 상한과 같다. 이보다 긴 값은 앞뒤 공백을 빼면 맞더라도 거부한다. */
const maxText = 40
// 시간대가 없는 입력(예: datetime-local)은 실행 환경과 관계없이 한국 시각이다.
const timestamp = z.string().max(maxText).transform((value) =>
  value.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, '$1T').replace(/(T\d{2}:\d{2})(?=Z|[+-]|$)/, '$1:00')
).pipe(z.iso.datetime({ local: true, offset: true })).transform((value) =>
  Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + '+09:00')
)
const flag = z.boolean().nullish()
const possibilityGrounds = ['unlawfulAccessUnidentified', 'otherSubjectsAtRisk', 'neither'] as const
export type PossibilityGround = typeof possibilityGrounds[number]
const inputSchema = z.strictObject({
  // 유출등이 확인된 정보주체 집단. 통지(법 제34조①)와 신고(④, 시행령 제40조)를 판단한다.
  confirmed: z.strictObject({
    learnedAt: timestamp,
    affectedSubjects: z.int().nonnegative().nullish(),
    sensitive: flag,
    uniqueId: flag,
    cardAccount: flag,
    // 개인정보처리시스템 또는 개인정보취급자의 처리용 정보기기에 대한 외부 불법접근으로 유출됨.
    externalIllegalAccess: flag,
  }).optional(),
  // 유출등 가능성만 있는 정보주체 집단. 가능성 통지(법 제34조②, 시행령 제39조의2·제39조의3)를 판단한다.
  possible: z.strictObject({
    learnedAt: timestamp,
    // 시행령 제39조의2① 각 호의 요건 전체를 확인한 결과. 미입력은 확인 필요.
    possibilityGround: z.enum(possibilityGrounds).nullish(),
  }).optional(),
  onlineService: flag,
  networkIncident: flag,
  // 생략하면 확인·가능성 인지 시각 중 이른 시각을 쓴다.
  networkLearnedAt: timestamp.optional(),
})

/**
 * 한 사고에서 유출이 확인된 집단과 가능성만 있는 집단을 따로 적는다. 둘 중 하나 이상은 필요하다.
 * 일시는 ISO 8601(시간대가 없으면 KST), 판단하지 못한 사실은 null 또는 생략.
 */
export type IncidentInput = z.input<typeof inputSchema>


/** CLI 옵션·HTTP 본문에서 온 값. 문자열 그대로 넘기면 parseIncidentInput이 해석한다. */
export interface RawIncidentInput {
  /** --at 유출등을 확인한 인지 일시 */
  at?: string | null
  /** --subjects 확인된 정보주체 수. 빈 값은 모름, "1,500" 허용 */
  subjects?: string | number | null
  sensitive?: RawFlag; unique?: RawFlag; card?: RawFlag; external?: RawFlag
  /** --possible-at 유출등 가능성을 안 일시 */
  possibleAt?: string | null
  /** --ground 가능성 사유: unlawfulAccessUnidentified | otherSubjectsAtRisk | neither */
  ground?: string | null
  online?: RawFlag; network?: RawFlag
  /** --network-at 침해사고를 안 일시 */
  networkAt?: string | null
}
type RawFlag = boolean | string | null | undefined

type DutyId = 'confirmedNotice' | 'possibleNotice' | 'breachReport' | 'networkReport'
export interface IncidentDuty {
  id: DutyId
  title: string
  status: ObligationResult['status']
  basis: string
  reason: string
  /** 확인 필요이면 해당하는 경우의 일반 기한. 해당 없음이면 null. */
  deadlineKst: string | null
  steps: string[]
}
export interface IncidentResult {
  /** 확인·가능성 인지 시각 중 이른 시각 */
  learnedAtKst: string
  confirmedLearnedAtKst: string | null
  possibleLearnedAtKst: string | null
  networkLearnedAtKst: string
  duties: IncidentDuty[]
}

const labels = {
  at: '유출등 확인 인지 일시(--at)',
  possibleAt: '가능성 인지 일시(--possible-at)',
  networkAt: '침해사고 인지 일시(--network-at)',
  subjects: '확인된 정보주체 수(--subjects)',
  ground: '가능성 사유(--ground)',
  sensitive: '민감정보(--sensitive)',
  unique: '고유식별정보(--unique)',
  card: '카드·계좌번호(--card)',
  external: '외부 불법접근(--external)',
  online: '정보통신서비스 제공 여부(--online)',
  network: '침해사고 발생 여부(--network)',
} as const
type Field = keyof typeof labels
const timeMessage = (field: 'at' | 'possibleAt' | 'networkAt') => `${labels[field]}를 YYYY-MM-DDTHH:MM 형식으로 적으세요 (예: 2026-12-01T15:00).`
const subjectsMessage = `${labels.subjects}는 0 이상의 정수로 적으세요 (예: 1500 또는 1,500). 모르면 비워 두세요.`
const flagMessage = (field: Field) => `${labels[field]}는 예·아니요(true/false)로 적거나 모르면 비워 두세요.`
const groundMessage = `${labels.ground}는 unlawfulAccessUnidentified(불법접근·대상 특정 곤란), otherSubjectsAtRisk(일부 유출 확인·다른 정보주체 위험), neither(해당 없음) 중 하나로 적으세요.`
const missingGroup = `${labels.at} 또는 ${labels.possibleAt} 중 하나 이상을 적으세요.`
const schemaFields: Record<string, Field> = {
  'confirmed.learnedAt': 'at', 'possible.learnedAt': 'possibleAt', networkLearnedAt: 'networkAt',
  'confirmed.affectedSubjects': 'subjects', 'possible.possibilityGround': 'ground',
  'confirmed.sensitive': 'sensitive', 'confirmed.uniqueId': 'unique', 'confirmed.cardAccount': 'card',
  'confirmed.externalIllegalAccess': 'external', onlineService: 'online', networkIncident: 'network',
}
function fieldMessage(field: Field): string {
  if (field === 'at' || field === 'possibleAt' || field === 'networkAt') return timeMessage(field)
  if (field === 'subjects') return subjectsMessage
  if (field === 'ground') return groundMessage
  return flagMessage(field)
}

function isBlank(value: unknown): value is null | undefined | '' {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= maxText && value.trim() === '')
}

const notInputObject = `유출 대응 입력은 항목별 값을 담은 객체여야 합니다. ${missingGroup}`
/** parseIncidentInput이 읽는 입력 항목. HTTP 본문에서 모르는 항목을 거를 때 쓴다. */
export const rawIncidentKeys = ['at', 'subjects', 'sensitive', 'unique', 'card', 'external', 'possibleAt', 'ground', 'online', 'network', 'networkAt'] as const satisfies readonly (keyof RawIncidentInput)[]

/**
 * CLI·HTTP 입력을 계산 입력으로 바꾼다. 잘못된 값은 사용자에게 보이는 항목명으로 InputError를 던진다.
 * HTTP JSON 본문을 그대로 넘겨도 된다: null은 모름, 숫자·불리언·객체 등 형식이 다른 값과 40자를 넘는 문자열은 한국어 오류다.
 * 여기에 없는 항목(CLI의 --dir 등)은 읽지 않는다.
 */
export function parseIncidentInput(input: RawIncidentInput | unknown): IncidentInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new InputError(notInputObject)
  const raw = input as Record<keyof RawIncidentInput, unknown>
  const errors: string[] = []
  const tooLong = (value: unknown): boolean => typeof value === 'string' && value.length > maxText
  const time = (field: 'at' | 'possibleAt' | 'networkAt'): string | undefined => {
    const value = raw[field]
    if (isBlank(value)) return undefined
    if (typeof value !== 'string' || tooLong(value) || !timestamp.safeParse(value).success) { errors.push(timeMessage(field)); return undefined }
    return value.trim()
  }
  const bool = (field: 'sensitive' | 'unique' | 'card' | 'external' | 'online' | 'network'): boolean | undefined => {
    const value = raw[field]
    if (isBlank(value)) return undefined
    if (typeof value === 'boolean') return value
    const word = typeof value === 'string' && !tooLong(value) ? value.trim().toLowerCase() : ''
    if (['true', 'yes', 'y', '1', '예'].includes(word)) return true
    if (['false', 'no', 'n', '0', '아니요', '아니오'].includes(word)) return false
    errors.push(flagMessage(field))
    return undefined
  }
  const learnedAt = time('at')
  const possibleAt = time('possibleAt')
  const networkLearnedAt = time('networkAt')
  let affectedSubjects: number | undefined
  if (!isBlank(raw.subjects)) {
    const text = typeof raw.subjects === 'number' ? String(raw.subjects) : typeof raw.subjects === 'string' && !tooLong(raw.subjects) ? raw.subjects.trim() : ''
    if (/^\d+$/.test(text) || /^\d{1,3}(?:,\d{3})+$/.test(text)) affectedSubjects = Number(text.replaceAll(',', ''))
    if (affectedSubjects === undefined || !Number.isSafeInteger(affectedSubjects)) { errors.push(subjectsMessage); affectedSubjects = undefined }
  }
  const sensitive = bool('sensitive'), uniqueId = bool('unique'), cardAccount = bool('card'), externalIllegalAccess = bool('external')
  const onlineService = bool('online'), networkIncident = bool('network')
  let possibilityGround: PossibilityGround | undefined
  if (!isBlank(raw.ground)) {
    const text = typeof raw.ground === 'string' && !tooLong(raw.ground) ? raw.ground.trim() : ''
    if ((possibilityGrounds as readonly string[]).includes(text)) possibilityGround = text as PossibilityGround
    else errors.push(groundMessage)
  }
  if (isBlank(raw.at) && isBlank(raw.possibleAt)) errors.push(missingGroup)
  if (isBlank(raw.at)) {
    const given = (['subjects', 'sensitive', 'unique', 'card', 'external'] as const).filter((field) => !isBlank(raw[field]))
    if (given.length) errors.push(`${given.map((field) => labels[field]).join(', ')}는 확인된 유출 정보이므로 ${labels.at}와 함께 적으세요.`)
  }
  if (isBlank(raw.possibleAt) && !isBlank(raw.ground)) errors.push(`${labels.ground}는 ${labels.possibleAt}와 함께 적으세요.`)
  if (errors.length) throw new InputError([...new Set(errors)].join('\n'))
  return {
    confirmed: learnedAt === undefined ? undefined : { learnedAt, affectedSubjects, sensitive, uniqueId, cardAccount, externalIllegalAccess },
    possible: possibleAt === undefined ? undefined : { learnedAt: possibleAt, possibilityGround },
    onlineService, networkIncident, networkLearnedAt,
  }
}

const reportCriteria = [
  { label: '정보주체 1천 명 이상', when: { fact: 'affectedSubjects', gte: 1000 } },
  { label: '민감정보', when: { fact: 'sensitive', is: true } },
  { label: '고유식별정보', when: { fact: 'uniqueId', is: true } },
  { label: '처리시스템·처리용 정보기기에 대한 외부 불법접근', when: { fact: 'externalIllegalAccess', is: true } },
] satisfies { label: string; when: Condition }[]
const reportTriggers: Condition = { any: reportCriteria.map((item) => item.when) }
const networkTriggers: Condition = { all: [
  { fact: 'onlineService', is: true }, { fact: 'networkIncident', is: true },
] }
const confirmedItems = [
  '제1호 · 유출등이 된 개인정보 항목',
  '제2호 · 유출등의 시점과 경위',
  '제3호 · 정보주체가 피해를 줄이기 위해 취할 수 있는 구체적인 조치',
  '제4호 · 처리자의 대응조치와 피해 구제절차',
  '제5호 · 피해 신고를 받는 담당부서와 연락처',
  '제6호 · 손해배상·법정손해배상 청구, 분쟁조정 등 법적 권리와 행사 방법',
  '제7호 · 그 밖에 정보주체 보호를 위해 대통령령으로 정하는 사항',
]
const posting = '연락처를 알 수 없는 등 정당한 사유가 있으면 홈페이지에 30일 이상 게시해 통지를 갈음할 수 있습니다. 홈페이지가 없으면 사업장 등의 보기 쉬운 곳에 게시하세요.'
const possibleGrounds = '처리시스템이나 취급자의 처리용 정보기기에 불법접근이 발생해 유출 정황은 있으나 대상자를 특정하기 곤란한 경우, 또는 제3자에 의한 위법 거래 등 일부 유출이 확인되어 다른 정보주체의 정보도 유출됐을 수 있다고 인정되는 경우'
// 시행령 제39조의2① 제2호는 일부 개인정보의 유출등이 이미 확인된 경우를 전제한다.
// 제1호(불법접근·대상 특정 곤란)는 유출 의심 정황만 있어 확정 유출을 전제하지 않는다.
const confirmedImplyingGrounds: ReadonlySet<PossibilityGround> = new Set(['otherSubjectsAtRisk'])
const impliedConfirmedNoticeReason = `시행령 제39조의2① 제2호(일부 유출 확인·다른 정보주체 위험)는 일부 유출이 이미 확인된 경우를 전제합니다. ${labels.at}와 ${labels.subjects} 등 확정 유출 사실을 함께 입력해 확정 통지 대상과 기한을 확인하세요 (아래 기한은 가능성 인지 시각 기준 임시 72시간이며, 실제 유출 확인 시각이 더 이르면 그 시각부터 72시간입니다).`
const impliedBreachReportReason = `시행령 제39조의2① 제2호(일부 유출 확인·다른 정보주체 위험)는 일부 유출이 이미 확인된 경우를 전제합니다. ${labels.at}와 ${labels.subjects}·${labels.sensitive}·${labels.unique}·${labels.external} 여부를 함께 입력해 시행령 제40조①의 신고 대상과 기한을 확인하세요 (아래 기한은 가능성 인지 시각 기준 임시 72시간이며, 실제 유출 확인 시각이 더 이르면 그 시각부터 72시간입니다).`

function kst(instant: number): string {
  return new Date(instant + 9 * 3_600_000).toISOString().replace(/(?:\.000)?Z$/, '+09:00')
}

function duty(id: DutyId, title: string, basis: string, applies: Tri, deadline: string | null, reason: string, steps: string[]): IncidentDuty {
  return {
    id, title, basis, reason, steps,
    status: applies === 'unknown' ? 'verify' : applies ? 'required' : 'notRequired',
    deadlineKst: applies === false ? null : deadline,
  }
}

/** 현행 수록 조문 기준. 유출이 확인된 사람과 가능성만 있는 사람은 나누어 계산한다. */
export function calculateIncident(input: IncidentInput): IncidentResult {
  const parsed = inputSchema.safeParse(input)
  if (!parsed.success) {
    const messages = parsed.error.issues.map((issue) => {
      const field = schemaFields[issue.path.join('.')]
      return field ? fieldMessage(field) : '유출 대응 입력 형식을 확인하세요.'
    })
    throw new InputError([...new Set(messages)].join('\n'))
  }
  const data = parsed.data
  const confirmed = data.confirmed
  const possibleGroup = data.possible
  if (!confirmed && !possibleGroup) throw new InputError(missingGroup)
  const confirmedImplied = !confirmed && possibleGroup?.possibilityGround != null && confirmedImplyingGrounds.has(possibleGroup.possibilityGround)
  const facts: Facts = {
    affectedSubjects: confirmed?.affectedSubjects ?? undefined, sensitive: confirmed?.sensitive ?? undefined,
    uniqueId: confirmed?.uniqueId ?? undefined, externalIllegalAccess: confirmed?.externalIllegalAccess ?? undefined,
    onlineService: data.onlineService ?? undefined, networkIncident: data.networkIncident ?? undefined,
  }
  const confirmedApplies: Tri = confirmed ? true : confirmedImplied ? 'unknown' : false
  const report: Tri = confirmed ? evaluate(reportTriggers, facts, {}) : confirmedImplied ? 'unknown' : false
  const possible = !possibleGroup ? false : possibleGroup.possibilityGround == null ? 'unknown' : possibleGroup.possibilityGround !== 'neither'
  const network = evaluate(networkTriggers, facts, {})
  const earliest = Math.min(...[confirmed?.learnedAt, possibleGroup?.learnedAt].filter((value) => value !== undefined))
  const networkStart = data.networkLearnedAt ?? earliest
  const confirmedDeadline = confirmed ? kst(confirmed.learnedAt + 72 * 3_600_000) : null
  const possibleDeadline = possibleGroup ? kst(possibleGroup.learnedAt + 72 * 3_600_000) : null
  const confirmedDutyDeadline = confirmedDeadline ?? (confirmedImplied ? possibleDeadline : null)
  const confirmedNoticeReason = confirmed ? '유출등이 확인된 정보주체에게 지체 없이, 확인한 때부터 72시간 이내에 서면 등으로 알리세요.'
    : confirmedImplied ? impliedConfirmedNoticeReason
    : '유출등이 확인된 정보주체가 입력되지 않았습니다.'
  const reportReasons = confirmed ? reportCriteria.filter((item) => evaluate(item.when, facts, {}) === report).map((item) => item.label).join(', ') : ''
  const reportReason = confirmedImplied ? impliedBreachReportReason
    : !confirmed ? '유출등이 확인된 정보주체가 입력되지 않았습니다. 유출등이 확인되면 신고 대상을 판단합니다.'
    : report === true ? `확인된 유출등이 신고 요건에 해당합니다 (${reportReasons}).`
    : report === 'unknown' ? `신고 대상 판단에 필요한 항목을 확인하세요 (${reportReasons}).`
    : '입력한 확인된 유출등은 시행령 제40조① 각 호의 신고 요건에 해당하지 않습니다.'
  return {
    learnedAtKst: kst(earliest),
    confirmedLearnedAtKst: confirmed ? kst(confirmed.learnedAt) : null,
    possibleLearnedAtKst: possibleGroup ? kst(possibleGroup.learnedAt) : null,
    networkLearnedAtKst: kst(networkStart),
    duties: [
      duty('confirmedNotice', '유출등이 확인된 정보주체에게 통지', '개인정보 보호법 제34조① 제1~7호, 시행령 제39조①~③',
        confirmedApplies, confirmedDutyDeadline, confirmedNoticeReason, [
          ...confirmedItems,
          '항목 또는 시점·경위가 불분명하면 유출 사실, 확인된 내용과 제3~6호를 먼저 알리고 추가 내용은 확인 즉시 알리세요 (시행령 제39조②).',
          '확산·추가 유출을 막기 위한 차단·점검·회수 등 긴급조치가 필요하거나 천재지변 등 부득이한 사유로 기한을 지키기 곤란하면 사유 해소 즉시 통지할 수 있습니다 (시행령 제39조① 제1·2호).',
          posting + ' (시행령 제39조③)',
        ]),
      duty('possibleNotice', '유출등 가능성이 있는 모든 정보주체에게 통지', '개인정보 보호법 제34조②, 시행령 제39조의2①·②, 제39조의3①~④',
        possible, possibleDeadline, !possibleGroup ? '유출등 가능성만 있는 정보주체가 입력되지 않았습니다.' : possible === 'unknown' ? `법정 가능성 요건을 확인하세요. ${possibleGrounds}입니다.`
          : possible ? '법정 가능성을 안 때부터 지체 없이, 72시간 이내에 서면 등으로 알리세요.' : '시행령 제39조의2①의 두 요건에 해당하지 않습니다.', [
          '가능성이 있는 항목과 의심·인정되는 시점 및 경위를 적으세요.',
          '피해를 줄이는 구체적인 방법, 처리자의 대응조치·구제절차, 피해 신고 담당부서·연락처를 적으세요.',
          '유출 여부를 확정하면 추가로 알린다는 사실을 포함하세요.',
          '기한 내 유출을 확인하면 확정 통지로 갈음하세요. 가능성을 통지한 뒤 유출되지 않았음을 확인하면 그 사실을 즉시 알리세요 (시행령 제39조의3②·③).',
          '천재지변 등 부득이한 사유로 기한 내 통지가 곤란하면 사유 해소 즉시 알리세요 (시행령 제39조의3①).',
          posting + ' (시행령 제39조의3④)',
        ]),
      duty('breachReport', '개인정보보호위원회 또는 한국인터넷진흥원에 유출등 신고', '개인정보 보호법 제34조④, 시행령 제40조① 제1~3호·②·③',
        report, confirmedDutyDeadline, reportReason + (confirmed?.cardAccount ? ' 카드·계좌번호 자체는 시행령 제40조①의 독립 신고 요건에 열거되어 있지 않습니다.' : ''), [
          '유출등을 안 때부터 지체 없이, 72시간 이내에 법 제34조① 각 호의 사항을 서면 등으로 신고하세요.',
          '항목 또는 시점·경위가 불분명하면 유출 사실, 확인된 내용과 법 제34조① 제3~5호를 먼저 신고하고 추가 내용은 확인 즉시 신고하세요 (시행령 제40조②).',
          '천재지변 등 부득이한 사유로 기한 내 신고가 곤란하면 사유 해소 즉시 신고할 수 있습니다 (시행령 제40조① 단서).',
          '유출 경로를 확인하고 회수·삭제 등의 조치로 정보주체의 권익 침해 가능성이 현저히 낮아지면 신고를 생략할 수 있습니다 (시행령 제40조① 단서).',
        ]),
      duty('networkReport', '과학기술정보통신부장관 또는 한국인터넷진흥원에 침해사고 신고', '정보통신망법 제48조의3①',
        network, kst(networkStart + 24 * 3_600_000), network === true ? '정보통신서비스 제공자는 침해사고 발생 사실을 안 때부터 24시간 이내에 신고하세요.'
          : network === 'unknown' ? '정보통신서비스 제공자 여부와 침해사고 발생 여부를 확인하세요.' : '정보통신서비스 제공자와 침해사고 발생 요건을 모두 충족하지 않습니다.', [
          '침해사고 발생 일시와 대응 현황 등을 신고하세요. 이미 다른 법률에 따라 해당 침해사고를 통지·신고했다면 신고한 것으로 봅니다.',
        ]),
    ],
  }
}

export function renderIncident(result: IncidentResult): string {
  const lines = ['# 유출등 대응 체크리스트', '', '2026-11-25 확인 조문 기준', '']
  if (result.confirmedLearnedAtKst) lines.push(`유출등을 확인한 시각 · ${result.confirmedLearnedAtKst} (KST)`)
  if (result.possibleLearnedAtKst) lines.push(`유출등 가능성을 안 시각 · ${result.possibleLearnedAtKst} (KST)`)
  const statusLabels = { required: '대상', notRequired: '해당 없음', verify: '확인 필요' }
  for (const item of result.duties) {
    lines.push('', `## ${item.title} · ${statusLabels[item.status]}`, '', item.basis, '', item.reason)
    if (item.deadlineKst === null) continue
    if (item.id === 'networkReport') lines.push(`침해사고 인지 기준 시각 · ${result.networkLearnedAtKst} (KST)`)
    const prefix = item.status === 'verify' ? '해당할 경우 일반 기한' : '일반 기한'
    lines.push(`${prefix} · ${item.deadlineKst} (KST)`, '', ...item.steps.map((step) => `- [ ] ${step}`))
  }
  return lines.join('\n')
}
