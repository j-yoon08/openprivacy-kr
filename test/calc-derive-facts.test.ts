import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveFacts, renderDerivedFacts } from '../src/calc/derive-facts.ts'
import { collections } from '../src/workspace.ts'
import { loadCatalog } from '../src/catalog.ts'

test('정보 항목의 단서를 중복 없이 모으고 조직 응답과 대조한다', () => {
  const flows = collections.flows.parse([
    { id: 'F1', name: '예시 신청', items: '주민번호, 주민번호, 여권번호, 진료 기록, 카드번호', subjects: '만 14세 미만', systems: '얼굴 인증' },
    { id: 'F2', name: '예시 등록', items: '외국인등록번호, 운전면허번호, 계좌번호, 지문' },
  ])
  const facts = Object.freeze({ rrn: false, sensitive: true })
  const rows = deriveFacts(flows, facts)
  const row = (id: string) => rows.find(r => r.fact === id)
  assert.deepEqual(row('rrn'), {
    fact: 'rrn', status: 'contradiction',
    evidence: [{ flowId: 'F1', flowName: '예시 신청', field: '처리 항목', word: '주민번호' }],
  })
  assert.deepEqual(row('uniqueId')?.evidence.map(e => e.word), ['주민번호', '여권번호', '외국인등록번호', '운전면허번호'])
  assert.equal(row('sensitive')?.status, 'confirmed')
  assert.deepEqual(row('sensitive')?.evidence.map(e => e.word), ['진료 기록', '얼굴 인증', '지문'])
  assert.deepEqual(row('biometric')?.evidence.map(e => e.word), ['얼굴 인증', '지문'])
  assert.deepEqual(row('cardAccount')?.evidence.map(e => e.word), ['카드번호', '계좌번호'])
  assert.equal(row('children')?.status, 'suggested')
  const catalog = loadCatalog()
  assert.ok(rows.every(r => catalog.facts.get(r.fact)?.type === 'bool'))
  assert.match(renderDerivedFacts(rows), /주민등록번호 처리 \(불일치 후보 · 현재 아니오\)[\s\S]*예시 신청 \(F1\).*주민번호/)
})

test('제공·이전의 상세 행과 기존 서술형 흐름에서 각각 출처를 찾는다', () => {
  const flows = collections.flows.parse([
    { id: 'F1', name: '예시 제공', source: '제휴사로부터 제공', legalBasis: '마케팅 동의', processors: '예시수탁사',
      transfers: [{ country: '예시국', items: '주민등록번호' }], provisions: [{ recipient: '예시재단', items: '병력' }],
      thirdParties: '이전 양식의 기관', overseas: '이전 양식의 나라', systems: '입구 CCTV' },
    { id: 'F2', name: '예시 접수', thirdParties: '예시협회', overseas: '예시국' },
  ])
  const rows = deriveFacts(flows, { thirdParty: false, overseas: false })
  const terms = (id: string) => rows.find(r => r.fact === id)?.evidence.map(e => [e.field, e.word])
  assert.deepEqual(terms('thirdParty'), [['제3자 제공 1건째', '예시재단'], ['제3자 제공처', '예시협회']])
  assert.deepEqual(terms('overseas'), [['국외 이전 1건째', '예시국'], ['국외 이전', '예시국']])
  assert.deepEqual(terms('sensitive'), [['제3자 제공 1건째 제공 항목', '병력']])
  assert.deepEqual(terms('rrn'), [['국외 이전 1건째 이전 항목', '주민등록번호']])
  assert.deepEqual(terms('outsourcing'), [['수탁자', '예시수탁사']])
  assert.deepEqual(terms('indirect'), [['수집 출처', '제휴사로부터 제공']])
  assert.deepEqual(terms('marketing'), [['처리 근거', '마케팅']])
  assert.deepEqual(terms('cctv'), [['처리 시스템', 'CCTV']])
})

test('비슷한 단어, 명시적 부정, 미정 상태와 빈 행을 단서로 쓰지 않는다', () => {
  const flows = collections.flows.parse([
    { id: 'F1', name: '주민센터 접수', items: '회원번호, 주민등록지, 카드 종류, 얼굴 사진, 주민번호 미수집, 건강식품명',
      subjects: '만 14세 이상 아동, 만 14세 미만 아동의 보호자', systems: '이동형 CCTV', source: '본인 입력', thirdParties: '해당 없음', processors: '자체 처리', overseas: '국내 보관' },
    { id: 'F2', name: '미정 업무', provisions: [{}], transfers: [{country: '미정'}], processors: '위탁하지 않음' },
  ])
  assert.deepEqual(deriveFacts(flows, { rrn: false }), [])
  assert.match(renderDerivedFacts(deriveFacts([], {})), /단서를 찾지 못했습니다/)
  const mixed = collections.flows.parse([{ id: 'F3', name: '예시', items: '주민번호 미수집, 계좌번호' }])
  assert.deepEqual(deriveFacts(mixed, { cardAccount: '' }).map(r => [r.fact, r.status]), [['cardAccount', 'suggested']])
})

test('제공·위탁 부정 문구는 그 관계의 단서가 되지 않고 함께 적힌 처리 항목은 그대로 찾는다', () => {
  const flows = collections.flows.parse([
    { id: 'F1', name: '회원 관리', items: '주민등록번호 (제3자 제공 없음), 건강정보 (마케팅 이용 금지), 주민번호(미수집)',
      legalBasis: '법령상 의무 (제3자 제공 없음)', thirdParties: '제3자 제공하지 아니함' },
    { id: 'F2', name: '주문 처리', thirdParties: '제공 없음', legalBasis: '계약 이행, 제3자 제공하지 아니함' },
  ])
  const rows = deriveFacts(flows, { thirdParty: false })
  assert.deepEqual(rows.map(r => r.fact), ['rrn', 'uniqueId', 'sensitive'])
  assert.deepEqual(rows.find(r => r.fact === 'rrn')?.evidence.map(e => e.word), ['주민등록번호'])
  assert.doesNotMatch(renderDerivedFacts(rows), /제3자 제공/)
})

test('【작성 필요】 자리표시는 단서로 쓰지 않는다', () => {
  const flows = collections.flows.parse([
    { id: 'F1', name: '주문 처리', items: '【작성 필요: 처리 항목】', processors: '【작성 필요】', thirdParties: '【작성 필요】', overseas: '【작성 필요】',
      provisions: [{ recipient: '【작성 필요】' }], transfers: [{ country: '【작성 필요: 이전 국가】' }] },
  ])
  assert.deepEqual(deriveFacts(flows, { outsourcing: false, thirdParty: false, overseas: false }), [])
})

test('법 제23조①과 영 제18조의 민감정보 항목을 찾는다', () => {
  const flows = collections.flows.parse([{ id: 'F1', name: '조합원 관리',
    items: '사상·신념, 노동조합 가입·탈퇴, 정당 가입 여부, 정치적 견해, 건강, 성생활, 유전정보, 범죄경력, 생체인식정보, 인종·민족' }])
  const sensitive = deriveFacts(flows, { sensitive: false }).find(r => r.fact === 'sensitive')
  assert.equal(sensitive?.status, 'contradiction')
  assert.deepEqual(sensitive?.evidence.map(e => e.word), [
    '생체인식', '사상·신념', '노동조합', '정당 가입', '정치적 견해', '건강', '성생활', '유전정보', '범죄경력', '인종', '민족',
  ])
  const plain = collections.flows.parse([{ id: 'F2', name: '회원', items: '정당한 사유, 민족문화 강좌명, 사상체질 메모' }])
  assert.deepEqual(deriveFacts(plain, {}), [])
})

test('자체·직접 운영과 국내 보관, 비공개 CCTV를 위탁·국외 이전·공개 CCTV로 보지 않는다', () => {
  const flows = collections.flows.parse([
    { id: 'F1', name: '회원 관리', processors: '내부 개발팀 직접 운영', overseas: '국내 AWS 서울 리전', systems: '출입통제 구역 비공개 CCTV' },
    { id: 'F2', name: '주문 처리', processors: '자체 운영', overseas: '해당 없음. 국내 서버만 사용.' },
    { id: 'F3', name: '상담', processors: '직접 처리' },
    { id: 'F4', name: '배송', processors: '자체 서버 운영' },
  ])
  assert.deepEqual(deriveFacts(flows, { outsourcing: false, overseas: false, cctv: false }), [])
  const mixed = collections.flows.parse([{ id: 'F5', name: '결제', processors: '자체 운영, 예시결제대행사(결제 처리 위탁)', overseas: '국내 보관, 미국 예시클라우드' }])
  assert.deepEqual(deriveFacts(mixed, {}).map(r => [r.fact, r.evidence.map(e => e.word)]), [
    ['outsourcing', ['예시결제대행사(결제 처리 위탁)']], ['overseas', ['미국 예시클라우드']],
  ])
})

test('국내 보관을 적은 문장 안에서도 국외 이전 구절은 그 구절을 근거로 제안한다', () => {
  const overseas = (value: string) => deriveFacts(collections.flows.parse([{ id: 'F1', name: '회원 관리', overseas: value }]), {})
    .filter(r => r.fact === 'overseas').flatMap(r => r.evidence.map(e => [e.field, e.word]))
  assert.deepEqual(overseas('국내 AWS 서울 리전 보관, 미국 본사 조회'), [['국외 이전', '미국 본사 조회']])
  assert.deepEqual(overseas('국내 백업 후 미국 AWS US-East 저장'), [['국외 이전', '미국 AWS US-East 저장']])
  assert.deepEqual(overseas('국내 보관 및 해외 백업'), [['국외 이전', '해외 백업']])
  assert.deepEqual(overseas('국내 서버와 일본 도쿄 리전'), [['국외 이전', '일본 도쿄 리전']])
  assert.deepEqual(overseas('국내 서버 및 백업 서버'), [])
  assert.deepEqual(overseas('국내 IDC·재해복구 센터'), [])
})

test('비공개·이동형 CCTV와 함께 적은 공개 고정형 CCTV는 제안한다', () => {
  const cctv = (systems: string) => deriveFacts(collections.flows.parse([{ id: 'F1', name: '매장 관리', systems }]), {})
    .filter(r => r.fact === 'cctv').flatMap(r => r.evidence.map(e => [e.field, e.word]))
  assert.deepEqual(cctv('비공개 CCTV 및 매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 서버실 CCTV 및 로비 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('이동형 CCTV 및 고정형 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('이동형·고정형 영상정보처리기기'), [['처리 시스템', '고정형 영상정보처리기기']])
  assert.deepEqual(cctv('이동형 CCTV와 비공개 CCTV'), [])
  assert.deepEqual(cctv('비공개 CCTV / 이동형 CCTV'), [])
})

test('구절 구분자(쉼표·및·그리고·가운뎃점·빗금·와/과)와 괄호·중복·공유 수식어 경계를 처리한다', () => {
  const overseas = (value: string) => deriveFacts(collections.flows.parse([{ id: 'F1', name: '회원 관리', overseas: value }]), {})
    .filter(r => r.fact === 'overseas').flatMap(r => r.evidence.map(e => [e.field, e.word]))
  assert.deepEqual(overseas('국내 보관 그리고 미국 본사 조회'), [['국외 이전', '미국 본사 조회']])
  assert.deepEqual(overseas('국내 보관·미국 본사 조회'), [['국외 이전', '미국 본사 조회']])
  assert.deepEqual(overseas('국내 보관/미국 AWS 저장'), [['국외 이전', '미국 AWS 저장']])
  assert.deepEqual(overseas('국내 보관 / 미국 AWS 저장'), [['국외 이전', '미국 AWS 저장']])
  assert.deepEqual(overseas('국내 보관과 미국 본사 조회'), [['국외 이전', '미국 본사 조회']])
  assert.deepEqual(overseas('국내 AWS와 미국 본사 조회'), [['국외 이전', '미국 본사 조회']])
  assert.deepEqual(overseas('국내 서버(서울)와 미국 본사 조회'), [['국외 이전', '미국 본사 조회']])
  assert.deepEqual(overseas('국내 보관 후 미국 본사(영업·CS) 조회'), [['국외 이전', '미국 본사(영업·CS) 조회']])
  assert.deepEqual(overseas('국내 AWS 서울 리전 보관 및 AWS 도쿄 리전 백업'), [['국외 이전', 'AWS 도쿄 리전 백업']])
  assert.deepEqual(overseas('국내 서버와 AWS ap-northeast-1 백업'), [['국외 이전', 'AWS ap-northeast-1 백업']])
  assert.deepEqual(overseas('국내 보관 후 Salesforce(US) 전송'), [['국외 이전', 'Salesforce(US) 전송']])
  assert.deepEqual(overseas('국내 보관 및 글로벌 본사 조회'), [['국외 이전', '글로벌 본사 조회']])
  assert.deepEqual(overseas('예시클라우드 저장 및 국내 백업'), [['국외 이전', '예시클라우드 저장']])
  assert.deepEqual(overseas('국내외 백업'), [['국외 이전', '국내외 백업']])
  assert.deepEqual(overseas('국내 AWS ap-northeast-2 보관'), [])
  assert.deepEqual(overseas('국내 글로벌 클라우드 서울 리전'), [])

  const cctv = (systems: string) => deriveFacts(collections.flows.parse([{ id: 'F1', name: '매장 관리', systems }]), {})
    .filter(r => r.fact === 'cctv').flatMap(r => r.evidence.map(e => [e.field, e.word]))
  assert.deepEqual(cctv('비공개 CCTV, 매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 CCTV 그리고 매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 CCTV · 매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 CCTV/매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 CCTV / 매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 CCTV와 매장 입구 공개 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('이동형 CCTV와 고정형 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('매장 입구 CCTV 및 계산대 CCTV'), [['처리 시스템', 'CCTV']])
  assert.deepEqual(cctv('비공개 서버실 및 전산실 CCTV'), [])
  assert.deepEqual(cctv('이동형·차량용 CCTV'), [])
  assert.deepEqual(cctv('비공개·고정형 CCTV'), [])
  assert.deepEqual(cctv('비공개 인사과 CCTV'), [])
})
