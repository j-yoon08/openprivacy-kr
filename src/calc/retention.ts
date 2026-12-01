import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { root } from '../catalog.ts'
import type { Flow } from '../workspace.ts'

const basisSchema = z.strictObject({
  id: z.string().min(1),
  record: z.string().min(1),
  citation: z.string().min(1),
  months: z.int().positive(),
  minimum: z.boolean().default(false),
  scope: z.string().min(1),
  url: z.url(),
  verify: z.literal(true),
})

export type RetentionBasis = z.infer<typeof basisSchema>

export function loadRetentionBases(): RetentionBasis[] {
  const file = join(root, 'catalog', 'calc', 'retention.yaml')
  return z.array(basisSchema).parse(parse(readFileSync(file, 'utf8')))
}

export type RetentionPeriod =
  | { kind: 'until'; event: string }
  | { kind: 'duration'; event: string | null; months: number }
  | { kind: 'unknown'; text: string }

// 복합 조건이나 예외가 붙은 문구를 단일 기간으로 잘못 해석하지 않도록 사건명을 한정합니다.
const events = '(회원\\s*탈퇴|계약\\s*종료|목적\\s*달성|수집|거래\\s*종료|서비스\\s*종료)'
const until = new RegExp('^' + events + '\\s*(?:시\\s*)?까지$')
const duration = new RegExp('^(?:' + events + '\\s*(?:후|시부터|일로부터|일부터)\\s*)?([0-9]+)\\s*(년|개월)\\s*(?:간)?$')

export function parseRetention(text: string): RetentionPeriod {
  const value = text.trim().replace(/\s+/g, ' ')
  const end = until.exec(value)
  if (end?.[1]) return { kind: 'until', event: end[1] }
  const fixed = duration.exec(value)
  if (fixed) {
    const months = Number(fixed[2]) * (fixed[3] === '년' ? 12 : 1)
    if (Number.isSafeInteger(months) && months > 0) return { kind: 'duration', event: fixed[1] ?? null, months }
  }
  return { kind: 'unknown', text }
}

type Schedule = { kind: 'dated'; date: string } | { kind: 'pending'; reason: string }

function schedule(period: RetentionPeriod, eventDate?: string): Schedule {
  if (period.kind === 'unknown') return { kind: 'pending', reason: '보유기간 문구를 확인하세요.' }
  if (!eventDate) return { kind: 'pending', reason: '기준 사건의 날짜를 입력하세요.' }
  if (!z.iso.date().safeParse(eventDate).success) return { kind: 'pending', reason: '유효한 날짜를 YYYY-MM-DD 형식으로 입력하세요.' }
  if (period.kind === 'until') return { kind: 'dated', date: eventDate }

  // 달력 기준으로 더하고, 같은 일이 없는 달에는 그 달의 말일을 씁니다.
  const target = new Date(eventDate + 'T00:00:00Z')
  const day = target.getUTCDate()
  target.setUTCMonth(target.getUTCMonth() + period.months + 1, 0)
  if (!Number.isFinite(target.getTime()) || target.getUTCFullYear() > 9999) {
    return { kind: 'pending', reason: '예정일이 계산 가능한 날짜 범위를 벗어납니다.' }
  }
  target.setUTCDate(Math.min(day, target.getUTCDate()))
  return { kind: 'dated', date: target.toISOString().slice(0, 10) }
}

export interface RetentionContext {
  /** 이 흐름에서 확인한 기준 사건의 실제 날짜(YYYY-MM-DD). */
  eventDate?: string
  /** 같은 기록에 적용할 근거만 선택합니다. */
  basisIds?: readonly string[]
}

type Comparison =
  | { kind: 'missing'; id: string }
  | { kind: 'longer' | 'equal' | 'shorter' | 'unknown'; basis: RetentionBasis }

export interface RetentionResult {
  flow: Pick<Flow, 'id' | 'name' | 'retention'>
  period: RetentionPeriod
  schedule: Schedule
  comparisons: Comparison[]
}

export function calculateRetention(
  flows: readonly Pick<Flow, 'id' | 'name' | 'retention'>[],
  bases: readonly RetentionBasis[],
  byFlow: ReadonlyMap<string, RetentionContext> = new Map(),
): RetentionResult[] {
  const byId = new Map(bases.map((basis) => [basis.id, basis]))
  return flows.map(({ id, name, retention }) => {
    const context = byFlow.get(id)
    const period = parseRetention(retention)
    const comparisons = Array.from(new Set(context?.basisIds), (basisId): Comparison => {
      const basis = byId.get(basisId)
      if (!basis) return { kind: 'missing', id: basisId }
      if (period.kind !== 'duration') return { kind: 'unknown', basis }
      if (period.months > basis.months) return { kind: 'longer', basis }
      return { kind: period.months === basis.months ? 'equal' : 'shorter', basis }
    })
    return { flow: { id, name, retention }, period, schedule: schedule(period, context?.eventDate), comparisons }
  })
}

const comparisonText = {
  longer: '입력 기간이 더 깁니다. 추가 보유 근거를 확인하세요.',
  shorter: '입력 기간이 더 짧습니다. 파기 전에 보존 의무를 확인하세요.',
  equal: '입력 기간과 같습니다.',
  unknown: '기간의 길이를 비교하려면 기산점과 보유기간을 확인하세요.',
}

export function renderRetention(results: readonly RetentionResult[]): string {
  const lines = [
    '# 개인정보 보유기간과 파기 예정일', '',
    '예정일은 흐름에 입력한 보유기간으로 계산합니다. 파기 전에는 기록별 법정 보존 의무와 기산점을 확인하세요.',
    '개인정보 보호법 제21조제1항은 불필요해진 개인정보를 지체 없이 파기하도록 하며, 일률적인 파기 유예 일수를 정하지 않습니다. 다른 법령에 따라 보존할 때에는 같은 조 제3항에 따라 분리하여 저장·관리해야 합니다.',
  ]
  if (!results.length) lines.push('', '등록된 처리 흐름이 없습니다.')
  for (const { flow, period, schedule, comparisons } of results) {
    lines.push('', '## ' + flow.name + ' (' + flow.id + ')', '',
      '- 입력한 보유기간 — ' + (flow.retention || '미입력'),
      '- 기준 사건 — ' + (period.kind === 'unknown' ? '확인 필요' : period.event ?? '입력한 기준일 (사건명 미기재)'),
      '- 파기 예정일 — ' + (schedule.kind === 'dated' ? schedule.date : schedule.reason))
    if (!comparisons.length) lines.push('- 비교할 보존 근거를 선택하세요.')
    for (const comparison of comparisons) {
      if (comparison.kind === 'missing') {
        lines.push('- 목록에 없는 근거입니다 (' + comparison.id + ').')
        continue
      }
      const { basis } = comparison
      const span = basis.months % 12 === 0 ? basis.months / 12 + '년' : basis.months + '개월'
      const message = basis.minimum && comparison.kind === 'longer'
        ? '입력 기간이 법정 최소기간보다 깁니다. 이 조항은 상한을 정하지 않습니다.'
        : comparisonText[comparison.kind]
      lines.push('- ' + basis.record + ' · ' + span + (basis.minimum ? ' 이상' : '') + ' — ' + message,
        '  ' + basis.scope + ' 적용 여부와 현행 조문을 확인하세요. [' + basis.citation + '](' + basis.url + ')')
    }
  }
  return lines.join('\n')
}
