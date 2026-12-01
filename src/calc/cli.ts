import { writeFileSync } from 'node:fs'
import { assess } from '../assess.ts'
import type { Catalog } from '../catalog.ts'
import { loadLaw } from '../law.ts'
import { InputError, today, type Workspace } from '../workspace.ts'
import { renderCalendar, toIcs, workspaceCalendar } from './calendar.ts'
import { deriveFacts, renderDerivedFacts } from './derive-facts.ts'
import { calculateFines, loadFineRules, renderFines } from './fines.ts'
import { calculateIncident, parseIncidentInput, renderIncident, type RawIncidentInput } from './incident.ts'
import { computeMetrics, renderMetrics } from './metrics.ts'
import { auditNumericChecks, renderNumericAudit } from './numeric-audit.ts'
import { calculateRetention, loadRetentionBases, renderRetention, suggestRetentionBases, type RetentionContext } from './retention.ts'
import { renderRiskSuggestions, suggestRisks } from './risk.ts'
import { renderSuggestions, suggestAnswers } from './suggest.ts'
import { renderThresholds, thresholds } from './thresholds.ts'

export const calcUsage = `  calc incident [--at 일시] [--subjects N] [--sensitive] [--unique] [--card] [--external] [--possible-at 일시 --ground 사유] [--online] [--network] [--network-at 일시]
                                유출등 통지·신고 대상과 기한(72시간·24시간) 계산. 확정과 가능성 집단을 함께 적을 수 있습니다
  calc fines                    부족한 법적 의무의 과태료 기준액·과징금 상한(참고)
  calc calendar [--ics 파일]    정기 의무·증적 만료·재확인·시행일 일정(ICS 내보내기)
  calc facts                    처리 흐름에서 찾은 상황 항목 제안과 모순
  calc suggest                  기록·증적·기술 점검으로 계산한 점검 답변 제안
  calc thresholds               수치가 어디를 넘으면 의무가 바뀌는지
  calc risks                    위험대장 등록 제안(가능성×영향)
  calc retention [--event 날짜] [--basis 흐름ID=근거ID+근거ID,…]
                                보유기간 해석과 파기 예정일, 법정 보존기간과 비교(근거 후보 안내)
  calc numeric                  숫자로 바꿔 판정할 수 있는 점검 후보
  calc metrics                  가중 준비도, ISMS-P·법 요건별 준비도, 답변율, 잔여 공수 추정`

export interface CalcOptions extends RawIncidentInput {
  ics?: string; event?: string; basis?: string
}

/** calc 하위 명령을 실행하고 출력할 글을 돌려줍니다. */
export function runCalc(sub: string | undefined, o: CalcOptions, catalog: Catalog, ws: Workspace): string {
  switch (sub) {
    case 'incident': return renderIncident(calculateIncident(parseIncidentInput(o)))
    case 'numeric': return renderNumericAudit(auditNumericChecks(catalog, loadLaw(catalog)))
  }
  const data = ws.load()
  switch (sub) {
    case 'fines': return renderFines(calculateFines(assess(catalog, data, ws, today()), loadFineRules()))
    case 'metrics': return renderMetrics(computeMetrics(assess(catalog, data, ws, today()), catalog))
    case 'calendar': {
      const cal = workspaceCalendar(ws)
      if (o.ics) {
        try {
          writeFileSync(o.ics, toIcs(cal), { flag: 'wx', mode: 0o600 })
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new InputError(`이미 있는 파일입니다: ${o.ics}. 다른 이름을 쓰세요.`)
          throw e
        }
      }
      return renderCalendar(cal) + (o.ics ? `\nICS 파일을 만들었습니다: ${o.ics}\n` : '')
    }
    case 'facts': return renderDerivedFacts(deriveFacts(data.flows, data.profile.facts))
    case 'suggest': return renderSuggestions(suggestAnswers(catalog, data, assess(catalog, data, ws, today())))
    case 'thresholds': return renderThresholds(thresholds(catalog, data.profile))
    case 'risks': return renderRiskSuggestions(suggestRisks(assess(catalog, data, ws, today()), data))
    case 'retention': return retentionReport(data, o).markdown
  }
  throw new InputError(`calc 하위 명령을 고르세요\n\n${calcUsage}`)
}

/** 웹 화면용: 하위 명령의 구조화된 결과와 같은 내용의 Markdown을 함께 돌려줍니다. */
export function calcJson(sub: string, o: CalcOptions, catalog: Catalog, ws: Workspace): { data: unknown; markdown: string } {
  if (sub === 'incident') {
    const r = calculateIncident(parseIncidentInput(o))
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
    case 'retention': return retentionReport(data, o)
  }
  throw new InputError(`없는 계산: ${sub}`)
}

export function calendarIcs(ws: Workspace): string {
  return toIcs(workspaceCalendar(ws))
}

/**
 * 보유기간 계산과 법정 보존 근거 비교. 근거는 자동으로 적용하지 않고 후보만 안내하며,
 * 사용자가 --basis(또는 API의 basis)로 고른 근거만 비교합니다. 형식: "PF-1=ecommerce-payment+ecommerce-contract,PF-2=tax-books".
 */
function retentionReport(data: ReturnType<Workspace['load']>, o: CalcOptions) {
  const bases = loadRetentionBases()
  const known = new Set(bases.map((b) => b.id))
  const flows = new Set(data.flows.map((f) => f.id))
  const chosen = new Map<string, string[]>()
  for (const part of (o.basis ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const pieces = part.split('=')
    if (pieces.length !== 2) throw new InputError(`--basis 형식을 확인하세요: ${part} (예: PF-1=ecommerce-payment+ecommerce-contract)`)
    const [flowId = '', ids = ''] = pieces.map((s) => s.trim())
    if (!flows.has(flowId)) throw new InputError(`--basis의 처리 흐름 ID를 확인하세요: ${flowId}`)
    if (chosen.has(flowId)) throw new InputError(`--basis에 처리 흐름 ${flowId}를 두 번 적었습니다. 근거는 +로 이어 한 번에 적으세요.`)
    // URL 쿼리에서 +는 공백으로 바뀌므로 공백도 구분자로 받습니다.
    const list = ids.split(/[+\s]+/).filter(Boolean)
    const unknown = list.filter((id) => !known.has(id))
    if (!list.length || unknown.length) throw new InputError(`--basis의 근거 ID를 확인하세요: ${unknown.join(', ') || part}. 가능한 값: ${[...known].join(', ')}`)
    chosen.set(flowId, list)
  }
  const byFlow = new Map<string, RetentionContext>(data.flows.map((f) => [f.id, { eventDate: o.event, basisIds: chosen.get(f.id) }]))
  const rows = calculateRetention(data.flows, bases, byFlow)
  const suggestions = data.flows.map((f) => ({ flowId: f.id, name: f.name, chosen: chosen.get(f.id) ?? [], candidates: suggestRetentionBases(f, bases) }))
  const hints = suggestions.filter((s) => s.candidates.length && !s.chosen.length)
  const markdown = renderRetention(rows) + (hints.length
    ? `\n## 비교할 법정 보존 근거 후보\n\n자동으로 적용하지 않습니다. 해당하면 --basis로 고르세요.\n\n${hints.map((s) => `- ${s.name} (${s.flowId}): ${s.candidates.map((c) => `${c.id} (${c.reason})`).join(', ')}`).join('\n')}\n`
    : '')
  return { data: { rows, bases, suggestions }, markdown }
}
