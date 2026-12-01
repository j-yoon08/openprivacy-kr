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
