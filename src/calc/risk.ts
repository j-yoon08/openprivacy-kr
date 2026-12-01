import { statusNames, type Assessment, type Status } from '../assess.ts'
import type { Profile, Risk, WorkspaceData } from '../workspace.ts'

export type RiskSuggestion = Risk & { check: string; treatment: 'mitigate' }

const likelihoodBase: Record<Status, number | null> = {
  noEvidence: 1, partial: 2, gap: 3, conflict: 3,
  unanswered: null, needsFact: null, na: null, met: null,
}

const domainThreats: Record<string, string> = {
  '관리체계·거버넌스': '보호조치 누락을 발견하거나 시정하는 시점이 늦어질 수 있습니다.',
  '인적·외부자·물리 보안': '권한 없는 사람이 업무 자산이나 개인정보에 접근할 수 있습니다.',
  '인증·권한·접근통제': '권한 없는 접근이나 계정 오용을 막지 못할 수 있습니다.',
  '암호·로그·운영 보안': '정보 노출이나 비정상적인 시스템 사용을 발견하기 어려울 수 있습니다.',
  '개발·사고 대응·재해 복구': '서비스 장애나 보안 사고의 피해가 커질 수 있습니다.',
  '개인정보 처리·정보주체 권리': '개인정보가 부적절하게 처리되거나 정보주체의 권리 행사가 지연될 수 있습니다.',
}

function profileImpact(facts: Profile['facts']): number {
  const { subjects, sensitiveSubjects } = facts
  const scale = typeof subjects === 'number'
    ? Number(subjects >= 10_000) + Number(subjects >= 100_000)
    : 0
  const sensitive = facts.sensitive === true || facts.uniqueId === true || facts.rrn === true ||
    facts.biometric === true || (typeof sensitiveSubjects === 'number' && sensitiveSubjects > 0)
  return 1 + scale + Number(sensitive)
}

/** 점검별 제안은 기존 위험에 바로 추가할 수 있습니다. 산정식은 아래 보고서에도 표시합니다. */
export function suggestRisks(
  assessment: Assessment,
  data: Pick<WorkspaceData, 'profile' | 'risks' | 'flows'>,
): RiskSuggestion[] {
  const linked = new Set(data.risks.map(risk => risk.check))
  const usedIds = new Set(data.risks.map(risk => risk.id))
  const systems = new Set(data.flows.flatMap(flow => flow.systems.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)))
  const impactBase = profileImpact(data.profile.facts)
  const exposure = Number(data.profile.facts.publicServer === true)
  const suggestions: RiskSuggestion[] = []

  for (const { check, status, findings, sanctions } of assessment.checks) {
    const base = likelihoodBase[status]
    if (base === null || linked.has(check.id)) continue
    const failures = findings.filter(finding => finding.status === 'fail')
    // 처리 흐름에는 점검 ID가 없어 실패 대상과 이름이 일치하는 시스템만 자산으로 특정합니다.
    const affected = new Set(failures.map(f => f.target.trim()).filter(target => systems.has(target)))
    const prefix = `R-${check.id}`
    let id = prefix
    for (let suffix = 2; usedIds.has(id); suffix++) id = `${prefix}-${suffix}`
    usedIds.add(id)
    linked.add(check.id)

    const consequence = status === 'noEvidence'
      ? '보호조치가 실제로 이행되는지 확인하기 어렵습니다.'
      : domainThreats[check.domain] ?? '보호조치 누락이 지속될 수 있습니다.'
    const failureTitles = [...new Set(failures.map(f => f.title))].join(', ')
    suggestions.push({
      id, check: check.id,
      asset: affected.size ? [...affected].join(', ') : check.domain,
      threat: [`${statusNames[status]} · ${check.need}`, failureTitles, consequence].filter(Boolean).join(' — '),
      likelihood: base + Number(failures.length > 0) + exposure,
      impact: impactBase + Number(sanctions.length > 0),
      treatment: 'mitigate',
      plan: status === 'noEvidence'
        ? `다음 증적을 확인하여 점검에 연결합니다. ${check.evidence.join(', ')}`
        : check.fix.join('\n'),
      owner: '', due: '',
    })
  }
  return suggestions.sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact)
}

export function renderRiskSuggestions(suggestions: readonly RiskSuggestion[]): string {
  const lines = ['# 위험 등록 제안', '']
  if (!suggestions.length) return [...lines, '새로 등록할 위험 제안이 없습니다.', ''].join('\n')
  lines.push(
    '점수는 조직 내부의 우선순위 추정치입니다. 확인된 값만 가산하므로 미입력 항목에 따라 점수가 달라질 수 있습니다.',
    '',
    '- 가능성은 증적 부족 1점, 부분 충족 2점, 부족·답변 불일치 3점에서 시작합니다. 해당 점검의 기술 점검 실패와 조직의 인터넷 공개 서버 운영에 각각 1점을 더합니다.',
    '- 영향은 1점에서 시작합니다. 전체 정보주체가 1만 명 이상이면 1점, 10만 명 이상이면 총 2점을 더합니다. 민감정보·고유식별정보 처리와 점검에 연결된 제재 조문에 각각 1점을 더합니다.',
    '- 위험도는 가능성과 영향을 곱한 값입니다.',
  )
  for (const risk of suggestions) {
    lines.push('', `## ${risk.asset} · ${risk.check}`, '', risk.threat, '',
      `- 위험도 ${risk.likelihood * risk.impact}점 (가능성 ${risk.likelihood} × 영향 ${risk.impact})`,
      '- 처리 방법은 위험 감소입니다.', '', ...risk.plan.split('\n').map(step => `- ${step}`))
  }
  return [...lines, ''].join('\n')
}
