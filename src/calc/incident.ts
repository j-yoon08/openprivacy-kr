import { z } from 'zod'
import type { ObligationResult } from '../assess.ts'
import { evaluate, type Condition, type Facts, type Tri } from '../condition.ts'

// 시간대가 없는 입력(예: datetime-local)은 실행 환경과 관계없이 한국 시각이다.
const timestamp = z.string().transform((value) =>
  value.replace(/(T\d{2}:\d{2})(?=Z|[+-]|$)/, '$1:00')
).pipe(z.iso.datetime({ local: true, offset: true })).transform((value) =>
  Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : value + '+09:00')
)
const flag = z.boolean().nullish()
const inputSchema = z.strictObject({
  learnedAt: timestamp,
  breach: z.enum(['confirmed', 'possible']),
  // 제39조의2① 각 호의 요건 전체를 확인한 결과. 미입력은 확인 필요.
  possibilityGround: z.enum(['unlawfulAccessUnidentified', 'otherSubjectsAtRisk', 'neither']).nullish(),
  affectedSubjects: z.int().nonnegative().nullish(),
  sensitive: flag,
  uniqueId: flag,
  cardAccount: flag,
  // 개인정보처리시스템 또는 개인정보취급자의 처리용 정보기기에 대한 외부 불법접근으로 유출됨.
  externalIllegalAccess: flag,
  onlineService: flag,
  networkIncident: flag,
  // 같은 시각에 두 사실을 알았다면 생략한다.
  networkLearnedAt: timestamp.optional(),
})

export type IncidentInput = z.input<typeof inputSchema>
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
  learnedAtKst: string
  networkLearnedAtKst: string
  duties: IncidentDuty[]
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

function kst(instant: number): string {
  return new Date(instant + 9 * 3_600_000).toISOString().replace(/(?:\.000)?Z$/, '+09:00')
}

function duty(id: DutyId, title: string, basis: string, applies: Tri, deadline: string, reason: string, steps: string[]): IncidentDuty {
  return {
    id, title, basis, reason, steps,
    status: applies === 'unknown' ? 'verify' : applies ? 'required' : 'notRequired',
    deadlineKst: applies === false ? null : deadline,
  }
}

/** 현행 수록 조문 기준. 유출이 확인된 사람과 가능성만 있는 사람은 나누어 계산한다. */
export function calculateIncident(input: IncidentInput): IncidentResult {
  const parsed = inputSchema.safeParse(input)
  if (!parsed.success) throw new RangeError(`사고 입력값을 확인하세요 (${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}).`)
  const data = parsed.data
  const confirmed = data.breach === 'confirmed'
  const facts: Facts = {
    affectedSubjects: data.affectedSubjects ?? undefined, sensitive: data.sensitive ?? undefined,
    uniqueId: data.uniqueId ?? undefined, externalIllegalAccess: data.externalIllegalAccess ?? undefined,
    onlineService: data.onlineService ?? undefined, networkIncident: data.networkIncident ?? undefined,
  }
  const report = confirmed && evaluate(reportTriggers, facts, {})
  const possible = !confirmed && (data.possibilityGround == null ? 'unknown' : data.possibilityGround !== 'neither')
  const network = evaluate(networkTriggers, facts, {})
  const networkStart = data.networkLearnedAt ?? data.learnedAt
  const deadline72 = kst(data.learnedAt + 72 * 3_600_000)
  const reportReasons = reportCriteria.filter((item) => evaluate(item.when, facts, {}) === report).map((item) => item.label).join(', ')
  const reportReason = !confirmed ? '유출등이 확인된 경우에 신고 대상을 판단합니다.'
    : report === true ? `신고 요건에 해당합니다 (${reportReasons}).`
    : report === 'unknown' ? `신고 대상 판단에 필요한 항목을 확인하세요 (${reportReasons}).`
    : '입력한 사실은 시행령 제40조① 각 호의 신고 요건에 해당하지 않습니다.'
  return {
    learnedAtKst: kst(data.learnedAt), networkLearnedAtKst: kst(networkStart),
    duties: [
      duty('confirmedNotice', '유출등이 확인된 정보주체에게 통지', '개인정보 보호법 제34조① 제1~7호, 시행령 제39조①~③',
        confirmed, deadline72, confirmed ? '해당 정보주체에게 지체 없이, 인지 후 72시간 이내에 서면 등으로 알리세요.' : '이 대상자의 유출등은 아직 확인되지 않았습니다.', [
          ...confirmedItems,
          '항목 또는 시점·경위가 불분명하면 유출 사실, 확인된 내용과 제3~6호를 먼저 알리고 추가 내용은 확인 즉시 알리세요 (시행령 제39조②).',
          '확산·추가 유출을 막기 위한 차단·점검·회수 등 긴급조치가 필요하거나 천재지변 등 부득이한 사유로 기한을 지키기 곤란하면 사유 해소 즉시 통지할 수 있습니다 (시행령 제39조① 제1·2호).',
          posting + ' (시행령 제39조③)',
        ]),
      duty('possibleNotice', '유출등 가능성이 있는 모든 정보주체에게 통지', '개인정보 보호법 제34조②, 시행령 제39조의2①·②, 제39조의3①~④',
        possible, deadline72, confirmed ? '이 대상자의 유출등이 확인되었습니다.' : possible === 'unknown' ? `법정 가능성 요건을 확인하세요. ${possibleGrounds}입니다.`
          : possible ? '법정 가능성을 안 때부터 지체 없이, 72시간 이내에 서면 등으로 알리세요.' : '시행령 제39조의2①의 두 요건에 해당하지 않습니다.', [
          '가능성이 있는 항목과 의심·인정되는 시점 및 경위를 적으세요.',
          '피해를 줄이는 구체적인 방법, 처리자의 대응조치·구제절차, 피해 신고 담당부서·연락처를 적으세요.',
          '유출 여부를 확정하면 추가로 알린다는 사실을 포함하세요.',
          '기한 내 유출을 확인하면 확정 통지로 갈음하세요. 가능성을 통지한 뒤 유출되지 않았음을 확인하면 그 사실을 즉시 알리세요 (시행령 제39조의3②·③).',
          '천재지변 등 부득이한 사유로 기한 내 통지가 곤란하면 사유 해소 즉시 알리세요 (시행령 제39조의3①).',
          posting + ' (시행령 제39조의3④)',
        ]),
      duty('breachReport', '개인정보보호위원회 또는 한국인터넷진흥원에 유출등 신고', '개인정보 보호법 제34조④, 시행령 제40조① 제1~3호·②·③',
        report, deadline72, reportReason + (data.cardAccount ? ' 카드·계좌번호 자체는 시행령 제40조①의 독립 신고 요건에 열거되어 있지 않습니다.' : ''), [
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
  const lines = ['# 유출등 대응 체크리스트', '', '2026-11-25 확인 조문 기준', '', `유출등 또는 가능성을 안 시각 · ${result.learnedAtKst} (KST)`]
  const labels = { required: '대상', notRequired: '해당 없음', verify: '확인 필요' }
  for (const item of result.duties) {
    lines.push('', `## ${item.title} · ${labels[item.status]}`, '', item.basis, '', item.reason)
    if (item.deadlineKst === null) continue
    if (item.id === 'networkReport') lines.push(`침해사고 인지 기준 시각 · ${result.networkLearnedAtKst} (KST)`)
    const prefix = item.status === 'verify' ? '해당할 경우 일반 기한' : '일반 기한'
    lines.push(`${prefix} · ${item.deadlineKst} (KST)`, '', ...item.steps.map((step) => `- [ ] ${step}`))
  }
  return lines.join('\n')
}
