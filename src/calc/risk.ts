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

const sensitiveFacts = ['sensitive', 'uniqueId', 'rrn', 'biometric'] as const

function profileImpact(facts: Profile['facts']): number {
  const { subjects, sensitiveSubjects } = facts
  const scale = typeof subjects === 'number'
    ? Number(subjects >= 10_000) + Number(subjects >= 100_000)
    : 0
  // 민감정보·고유식별정보 항목이 모두 아니오이면 민감정보 정보주체 수는 남은 값으로 보고 가산하지 않습니다.
  const allDenied = sensitiveFacts.every(id => facts[id] === false)
  const sensitive = sensitiveFacts.some(id => facts[id] === true) ||
    (!allDenied && typeof sensitiveSubjects === 'number' && sensitiveSubjects > 0)
  return 1 + scale + Number(sensitive)
}

const maxScore = 5

/** 흐름의 시스템과 같은 실패 대상을 먼저 쓰고, 없으면 실패 대상을, 그것도 없으면 확인이 필요하다고 표시합니다. */
function assetFor(failures: readonly { target: string }[], systems: ReadonlySet<string>, domain: string): string {
  const normalize = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase()
  const known = new Map([...systems].map(system => [normalize(system), system]))
  const targets = [...new Set(failures.map(f => f.target.trim()).filter(Boolean))]
  const matched = [...new Set(targets.map(t => known.get(normalize(t))).filter((s): s is string => s !== undefined))]
  if (matched.length) return matched.join(', ')
  if (targets.length) return targets.join(', ')
  return `자산 확인 필요(영역: ${domain})`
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
  const suggestions: (RiskSuggestion & { priority: number })[] = []

  for (const { check, status, findings, sanctions, priority } of assessment.checks) {
    const base = likelihoodBase[status]
    if (base === null || linked.has(check.id)) continue
    const failures = findings.filter(finding => finding.status === 'fail')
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
      // 처리 흐름에는 점검 ID가 없어 점검 영역을 자산으로 쓰지 않습니다.
      asset: assetFor(failures, systems, check.domain),
      threat: [`${statusNames[status]} · ${check.need}`, failureTitles, consequence].filter(Boolean).join(' — '),
      likelihood: base + Number(failures.length > 0) + exposure,
      impact: Math.min(maxScore, impactBase + Number(sanctions.length > 0) + Number(check.severity === 'high')),
      treatment: 'mitigate',
      plan: status === 'noEvidence'
        ? `다음 증적을 확인하여 점검에 연결합니다. ${check.evidence.join(', ')}`
        : check.fix.join('\n'),
      owner: '', due: '', priority,
    })
  }
  // 같은 위험도면 영향이 큰 위험, 다음으로 평가의 조치 우선순위가 높은 위험을 앞에 둡니다.
  return suggestions
    .sort((a, b) => b.likelihood * b.impact - a.likelihood * a.impact || b.impact - a.impact || b.priority - a.priority)
    .map(({ priority: _priority, ...risk }) => risk)
}

export function renderRiskSuggestions(suggestions: readonly RiskSuggestion[]): string {
  const lines = ['# 위험 등록 제안', '']
  if (!suggestions.length) return [...lines, '새로 등록할 위험 제안이 없습니다.', ''].join('\n')
  lines.push(
    '점수는 조직 내부의 우선순위 추정치입니다. 확인된 값만 가산하므로 미입력 항목에 따라 점수가 달라질 수 있습니다.',
    '',
    '- 가능성은 증적 부족 1점, 부분 충족 2점, 부족·답변 불일치 3점에서 시작합니다. 해당 점검의 기술 점검 실패와 조직의 인터넷 공개 서버 운영에 각각 1점을 더합니다.',
    '- 영향은 1점에서 시작합니다. 전체 정보주체가 1만 명 이상이면 1점, 10만 명 이상이면 총 2점을 더합니다. 민감정보·고유식별정보 처리, 점검에 연결된 제재 조문, 심각도가 높음인 점검에 각각 1점을 더하며 최대 5점입니다. 민감정보·고유식별정보·주민등록번호·생체인식정보 처리를 모두 아니오로 답했다면 민감정보 정보주체 수는 가산하지 않습니다.',
    '- 위험도는 가능성과 영향을 곱한 값입니다. 위험도가 같으면 영향이 큰 위험, 다음으로 평가의 조치 우선순위가 높은 위험을 먼저 표시합니다.',
    '- 흐름의 처리 시스템이나 실패한 기술 점검 대상으로 자산을 특정하지 못하면 “자산 확인 필요(영역: …)”로 표시합니다. 위험대장에 등록하기 전에 실제 자산을 적으세요.',
  )
  for (const risk of suggestions) {
    lines.push('', `## ${risk.asset} · ${risk.check}`, '', risk.threat, '',
      `- 위험도 ${risk.likelihood * risk.impact}점 (가능성 ${risk.likelihood} × 영향 ${risk.impact})`,
      '- 처리 방법은 위험 감소입니다.', '', ...risk.plan.split('\n').map(step => `- ${step}`))
  }
  return [...lines, ''].join('\n')
}
