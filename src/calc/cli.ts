import { writeFileSync } from 'node:fs'
import { assess } from '../assess.ts'
import type { Catalog } from '../catalog.ts'
import { loadLaw } from '../law.ts'
import { InputError, today, type Workspace } from '../workspace.ts'
import { renderCalendar, toIcs, workspaceCalendar } from './calendar.ts'
import { deriveFacts, renderDerivedFacts } from './derive-facts.ts'
import { calculateFines, loadFineRules, renderFines } from './fines.ts'
import { calculateIncident, renderIncident } from './incident.ts'
import { computeMetrics, renderMetrics } from './metrics.ts'
import { auditNumericChecks, renderNumericAudit } from './numeric-audit.ts'
import { calculateRetention, loadRetentionBases, renderRetention } from './retention.ts'
import { renderRiskSuggestions, suggestRisks } from './risk.ts'
import { renderSuggestions, suggestAnswers } from './suggest.ts'
import { renderThresholds, thresholds } from './thresholds.ts'

export const calcUsage = `  calc incident --at <일시> [--possible] [--subjects N] [--sensitive] [--unique] [--card] [--external] [--online] [--network]
                                유출등 통지·신고 대상과 기한(72시간·24시간) 계산
  calc fines                    부족한 법적 의무의 과태료 기준액·과징금 상한(참고)
  calc calendar [--ics 파일]    정기 의무·증적 만료·재확인·시행일 일정(ICS 내보내기)
  calc facts                    처리 흐름에서 찾은 상황 항목 제안과 모순
  calc suggest                  기록·증적·기술 점검으로 계산한 점검 답변 제안
  calc thresholds               수치가 어디를 넘으면 의무가 바뀌는지
  calc risks                    위험대장 등록 제안(가능성×영향)
  calc retention [--event 날짜] 보유기간 해석과 파기 예정일, 법정 보존기간 참고
  calc numeric                  숫자로 바꿔 판정할 수 있는 점검 후보
  calc metrics                  가중 준비도, ISMS-P·법 요건별 준비도, 답변율, 잔여 공수 추정`

export interface CalcOptions {
  at?: string; possible?: boolean; subjects?: string; sensitive?: boolean; unique?: boolean; card?: boolean
  external?: boolean; online?: boolean; network?: boolean; ics?: string; event?: string
}

/** calc 하위 명령을 실행하고 출력할 글을 돌려줍니다. */
export function runCalc(sub: string | undefined, o: CalcOptions, catalog: Catalog, ws: Workspace): string {
  switch (sub) {
    case 'incident': {
      if (!o.at) throw new InputError('--at <유출등을 안 일시, 예: 2026-12-01T15:00>이 필요합니다')
      const subjects = o.subjects === undefined ? undefined : Number(o.subjects)
      if (subjects !== undefined && !Number.isInteger(subjects)) throw new InputError('--subjects는 정수로 적으세요')
      return renderIncident(calculateIncident({
        learnedAt: o.at, breach: o.possible ? 'possible' : 'confirmed', affectedSubjects: subjects,
        sensitive: o.sensitive, uniqueId: o.unique, cardAccount: o.card, externalIllegalAccess: o.external, onlineService: o.online, networkIncident: o.network,
      }))
    }
    case 'numeric': return renderNumericAudit(auditNumericChecks(catalog, loadLaw(catalog)))
  }
  const data = ws.load()
  switch (sub) {
    case 'fines': return renderFines(calculateFines(assess(catalog, data, ws, today()), loadFineRules()))
    case 'metrics': return renderMetrics(computeMetrics(assess(catalog, data, ws, today()), catalog))
    case 'calendar': {
      const cal = workspaceCalendar(ws)
      if (o.ics) writeFileSync(o.ics, toIcs(cal), { flag: 'wx' })
      return renderCalendar(cal) + (o.ics ? `\nICS 파일을 만들었습니다: ${o.ics}\n` : '')
    }
    case 'facts': return renderDerivedFacts(deriveFacts(data.flows, data.profile.facts))
    case 'suggest': return renderSuggestions(suggestAnswers(catalog, data, assess(catalog, data, ws, today())))
    case 'thresholds': return renderThresholds(thresholds(catalog, data.profile))
    case 'risks': return renderRiskSuggestions(suggestRisks(assess(catalog, data, ws, today()), data))
    case 'retention': {
      const byFlow = new Map(o.event ? data.flows.map((f) => [f.id, { eventDate: o.event }]) : [])
      return renderRetention(calculateRetention(data.flows, loadRetentionBases(), byFlow))
    }
  }
  throw new InputError(`calc 하위 명령을 고르세요\n\n${calcUsage}`)
}

/** 웹 화면용: 하위 명령의 구조화된 결과와 같은 내용의 Markdown을 함께 돌려줍니다. */
export function calcJson(sub: string, o: CalcOptions, catalog: Catalog, ws: Workspace): { data: unknown; markdown: string } {
  if (sub === 'incident') {
    if (!o.at) throw new InputError('유출등을 안 일시가 필요합니다')
    const r = calculateIncident({
      learnedAt: o.at, breach: o.possible ? 'possible' : 'confirmed', affectedSubjects: o.subjects === undefined || o.subjects === '' ? undefined : Number(o.subjects),
      sensitive: o.sensitive, uniqueId: o.unique, cardAccount: o.card, externalIllegalAccess: o.external, onlineService: o.online, networkIncident: o.network,
    })
    return { data: r, markdown: renderIncident(r) }
  }
  if (sub === 'numeric') { const r = auditNumericChecks(catalog, loadLaw(catalog)); return { data: r, markdown: renderNumericAudit(r) } }
  const data = ws.load()
  const a = () => assess(catalog, data, ws, today())
  switch (sub) {
    case 'fines': { const r = calculateFines(a(), loadFineRules()); return { data: r, markdown: renderFines(r) } }
    case 'metrics': { const r = computeMetrics(a(), catalog); return { data: r, markdown: renderMetrics(r) } }
    case 'calendar': { const r = workspaceCalendar(ws); return { data: r, markdown: renderCalendar(r) } }
    case 'facts': { const r = deriveFacts(data.flows, data.profile.facts); return { data: r, markdown: renderDerivedFacts(r) } }
    case 'suggest': { const r = suggestAnswers(catalog, data, a()); return { data: r, markdown: renderSuggestions(r) } }
    case 'thresholds': { const r = thresholds(catalog, data.profile); return { data: r, markdown: renderThresholds(r) } }
    case 'risks': { const r = suggestRisks(a(), data); return { data: r, markdown: renderRiskSuggestions(r) } }
    case 'retention': {
      const byFlow = new Map(o.event ? data.flows.map((f) => [f.id, { eventDate: o.event }]) : [])
      const r = calculateRetention(data.flows, loadRetentionBases(), byFlow)
      return { data: r, markdown: renderRetention(r) }
    }
  }
  throw new InputError(`없는 계산: ${sub}`)
}

export function calendarIcs(ws: Workspace): string {
  return toIcs(workspaceCalendar(ws))
}
