import type { Facts } from '../condition.ts'
import type { Flow } from '../workspace.ts'

const labels = {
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

export type DerivedFactId = keyof typeof labels
export interface FactEvidence {
  flowId: string
  flowName: string
  field: string
  word: string
}
export interface DerivedFact {
  fact: DerivedFactId
  status: 'suggested' | 'contradiction' | 'confirmed'
  evidence: FactEvidence[]
}

const rrn = /주민\s*(?:등록\s*)?번호/g
const biometric = /생체\s*(?:인식|인증|정보)|(?:얼굴|안면|홍채|지문|정맥)\s*(?:인식|인증|특징점|템플릿|정보)|(?<![가-힣])(?:지문|홍채)(?=$|[\s,·/])/g
const marketing = /마케팅(?!팀|부서)|광고성\s*(?:정보|문자|메일)|(?:상품|서비스)\s*홍보|판촉/g
const adultOrGuardian = /(?:만\s*)?14\s*세\s*이상\s*아동|(?:(?:만\s*)?14\s*세\s*미만\s*)?아동(?:의)?\s*(?:보호자|부모|상담사|지도사|복지사)/g
const cctv = /\bCCTV\b|고정형\s*영상정보처리기기/gi
const placeholder = /^(?:[-–—?]|n\/?a|미정|모름|미입력|미확인|확인\s*필요|작성\s*필요|미작성|해당\s*(?:사항\s*)?없(?:음|습니다)?|없(?:음|습니다)?|아니오)$/i
const negative = /(?:미(?:수집|처리|보관|저장|제공|이전|위탁|운영|사용|이용)|(?:수집|처리|보관|저장|제공|이전|위탁|운영|사용|이용|해당)\s*(?:하지\s*않|안\s*함|없)|없(?:음|습니다)(?:$|[\s)])|제외|금지)/

function parts(value: string): string[] {
  return value.split(/[,;\n。]|\.\s+|\s+\/\s+/).map(s => s.trim()).filter(s => s && !placeholder.test(s.replace(/\.$/, '')) && !negative.test(s))
}

/** 흐름에 적힌 단서를 모읍니다. 근거가 없는 항목의 값을 추정하지 않습니다. */
export function deriveFacts(flows: readonly Flow[], facts: Readonly<Facts>): DerivedFact[] {
  const byFact = new Map<DerivedFactId, FactEvidence[]>()
  for (const flow of flows) {
    function add(fact: DerivedFactId, field: string, word: string) {
      const evidence = byFact.get(fact) ?? []
      evidence.push({ flowId: flow.id, flowName: flow.name, field, word })
      byFact.set(fact, evidence)
    }
    function scan(fact: DerivedFactId, field: string, value: string, pattern: RegExp) {
      const words = new Set(parts(value).flatMap(part => [...part.matchAll(pattern)].map(match => match[0])))
      for (const word of words) add(fact, field, word)
    }
    function items(field: string, value: string) {
      scan('rrn', field, value, rrn)
      scan('uniqueId', field, value, rrn)
      scan('uniqueId', field, value, /여권\s*번호|운전\s*면허(?:증)?(?:\s*번호|(?![가-힣]))|외국인\s*등록\s*번호|고유\s*식별\s*정보/g)
      scan('biometric', field, value, biometric)
      scan('sensitive', field, value, biometric)
      scan('sensitive', field, value, /민감\s*정보|건강\s*(?:정보|상태|검진|기록)|진료\s*(?:정보|기록|내역)|(?<![가-힣])(?:건강|병력|진료)(?=$|[\s·/])|질병\s*(?:정보|이력)|유전\s*정보|범죄\s*경력/g)
      scan('cardAccount', field, value, /(?:신용|체크)?카드\s*번호|계좌\s*번호|(?<![가-힣])계좌(?=$|[\s·/])/g)
    }

    items('처리 항목', flow.items)
    items('처리 근거', flow.legalBasis)
    scan('children', '정보주체', flow.subjects.replace(adultOrGuardian, ''), /(?<!\d)(?:만\s*)?14\s*세\s*미만|(?<![가-힣])아동(?=$|[\s·/]|회원|고객|이용자)/g)
    for (const [field, value] of [['업무명', flow.name], ['처리 목적', flow.purpose], ['처리 근거', flow.legalBasis]] as const) {
      scan('marketing', field, value, marketing)
    }
    for (const [field, value] of [['처리 시스템', flow.systems], ['수집 출처', flow.source], ['처리 항목', flow.items]] as const) {
      for (const part of parts(value)) {
        if (!/이동형|비공개\s*(?:장소|구역|공간)/.test(part)) scan('cctv', field, part, cctv)
      }
    }
    scan('biometric', '처리 시스템', flow.systems, biometric)
    scan('sensitive', '처리 시스템', flow.systems, biometric)
    scan('indirect', '수집 출처', flow.source, /간접\s*수집|(?:제\s*3\s*자|제삼자|제휴사|협력사|외부\s*기관)(?:로부터|에서|가)?(?:\s*(?:제공|수신|전달|수집))?|공개\s*(?:명부|명단|자료)/g)
    scan('thirdParty', '처리 근거', flow.legalBasis, /제\s*3\s*자\s*제공/g)
    scan('outsourcing', '처리 근거', flow.legalBasis, /(?:처리|업무)\s*위탁/g)
    scan('overseas', '처리 근거', flow.legalBasis, /(?:국외|해외)\s*이전/g)
    scan('overseas', '처리 시스템', flow.systems, /(?:국외|해외)\s*(?:서버|리전|클라우드|데이터센터)/g)

    function relationship(fact: DerivedFactId, field: string, value: string) {
      for (const word of parts(value)) add(fact, field, word)
    }
    if (!/^(?:자체|내부|직접)\s*(?:처리|운영)$/.test(flow.processors.trim())) {
      relationship('outsourcing', '수탁자', flow.processors)
    }
    if (!flow.provisions.length) relationship('thirdParty', '제3자 제공처', flow.thirdParties)
    if (!flow.transfers.length && !/^국내(?:에서만|에만)?\s*(?:보관|저장|처리)?$/.test(flow.overseas.trim())) {
      relationship('overseas', '국외 이전', flow.overseas)
    }
    for (const [index, row] of flow.provisions.entries()) {
      const field = `제3자 제공 ${index + 1}건째`
      const entry = [row.recipient, row.items, row.purpose, row.basis, row.retention].flatMap(parts)[0]
      if (entry) add('thirdParty', field, entry)
      items(`${field} 제공 항목`, row.items)
    }
    for (const [index, row] of flow.transfers.entries()) {
      const field = `국외 이전 ${index + 1}건째`
      const entry = [row.country, row.recipient, row.items, row.purpose, row.basis, row.method, row.timing, row.retention].flatMap(parts)[0]
      if (entry) add('overseas', field, entry)
      items(`${field} 이전 항목`, row.items)
    }
  }

  return Array.from(byFact, ([fact, evidence]) => ({
    fact, evidence,
    status: facts[fact] === false ? 'contradiction' : facts[fact] === true ? 'confirmed' : 'suggested',
  }))
}

function markdownText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\\`*_\[\]|]/g, '\\$&')
}

export function renderDerivedFacts(results: readonly DerivedFact[]): string {
  const lines = ['# 처리 흐름에서 찾은 상황 항목', '']
  if (!results.length) return [...lines, '입력한 흐름에서 제안할 단서를 찾지 못했습니다.'].join('\n')
  const status = { suggested: '입력 제안', contradiction: '불일치 후보 · 현재 아니오', confirmed: '현재 예' }
  lines.push('각 단서가 실제 처리 상황에 맞는지 확인하세요.', '')
  for (const result of results) {
    lines.push(`## ${labels[result.fact]} (${status[result.status]})`, '')
    for (const e of result.evidence) {
      lines.push(`- ${markdownText(e.flowName)} (${markdownText(e.flowId)}) · ${e.field} · “${markdownText(e.word)}”`)
    }
    lines.push('')
  }
  return lines.join('\n')
}
