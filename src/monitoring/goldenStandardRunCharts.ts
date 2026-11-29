import type { ChartAttempt, ChartSuite, GaugeMetric, ReferenceGauge } from './goldenStandardSuite';

export const chartDomains = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type ChartDomain = typeof chartDomains[number];
export const chartGates = ['BLOCK', 'WARN', 'GO'] as const;
type ChartGate = typeof chartGates[number];

export function runChartRows(suites: ChartSuite[]) {
  return suites.flatMap(suite => suite.attempts.map(attempt => ({
    suite,
    attempt,
    key: `${suite.suite_id}:${attempt.ordinal}`,
    timestamp: attempt.started_at ?? attempt.finished_at ?? suite.created_at,
  }))).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)
    || a.suite.suite_id.localeCompare(b.suite.suite_id) || a.attempt.ordinal - b.attempt.ordinal);
}

export function chartDensity(attempt: ChartAttempt, domain: ChartDomain | 'all') {
  const comparison = attempt.comparison;
  if (attempt.state !== 'delivered' || !comparison) return null;
  const { assessed, monitoring } = comparison;
  if (!Number.isInteger(assessed) || assessed < 0 || assessed > 60) return null;
  const denominator = domain === 'all' ? 60 : 10;
  const criteria = monitoring?.assessedCriteria;
  const validCriteria = Array.isArray(criteria) && criteria.length === assessed && new Set(criteria).size === assessed
    && criteria.every(id => /^(maturity|antipattern)\.[A-F][1-5]$/.test(id));
  if (domain !== 'all' && !validCriteria) return null;
  const resolved = validCriteria ? criteria.filter(id => domain === 'all' || id.split('.')[1][0] === domain) : null;
  const count = resolved?.length ?? assessed;
  return { denominator, count, percent: Math.round(count * 1000 / denominator) / 10, resolved };
}

const factDomains: Readonly<Record<string, readonly ChartDomain[]>> = {
  'Billed cost in the supplied sample': ['A'],
  'Billing rows': ['A'],
  'Estimated backlog opportunities': ['B'],
  'Backlog rows': ['B'],
  'Budget exception (EUR)': ['A', 'C'],
  'Comparable-week reduction (EUR)': ['B'],
  'Sampled reservation utilization (%)': ['B'],
  'Sampled group utilization threshold (%)': ['B'],
  'Revised monthly Terraform plan (EUR)': ['C', 'D'],
  'Reconciled workflow charges (EUR)': ['F'],
  'Workflow cost per completed task (EUR)': ['F'],
};

function numericFact(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^EUR -?\d+\.\d{2}$/.test(value)) return Number(value.slice(4));
  return null;
}

export function availableChartFacts(attempt: ChartAttempt, domain: ChartDomain | 'all') {
  if (attempt.state !== 'delivered' || !attempt.comparison) return [];
  const facts = attempt.comparison.referenceComparison?.facts;
  if (facts) return facts.filter(fact => domain === 'all' || fact.domains.includes(domain)).map(fact => fact.label);
  return attempt.comparison.checks.flatMap(({ label }) =>
    Object.prototype.hasOwnProperty.call(factDomains, label) && (domain === 'all' || factDomains[label].includes(domain))
      ? [label] : []);
}

export function chartFact(attempt: ChartAttempt, label: string) {
  if (attempt.state !== 'delivered') return null;
  const referenceFact = attempt.comparison?.referenceComparison?.facts.find(entry => entry.label === label);
  if (referenceFact) return { ...referenceFact, review: attempt.review?.dispositions[referenceFact.factId] ?? null };
  if (!Object.prototype.hasOwnProperty.call(factDomains, label)) return null;
  const check = attempt.comparison?.checks.find(entry => entry.label === label);
  if (!check) return null;
  const expected = numericFact(check.expected);
  const observed = numericFact(check.observed);
  const difference = expected === null || observed === null
    ? null : Number((observed - expected).toPrecision(12));
  return { expected, observed, difference, matches: check.matches, unit: null, precision: null, review: null };
}

export function chartGauge(attempt: ChartAttempt, domain: ChartDomain | 'all', metric: GaugeMetric): ReferenceGauge | null {
  if (attempt.state !== 'delivered' || !attempt.comparison) return null;
  const { referenceComparison, monitoring } = attempt.comparison;
  const gauge = referenceComparison?.gauges.find(gauge => gauge.domain === domain && gauge.metric === metric);
  if (gauge?.observed != null || gauge?.expected) return gauge;
  if (domain !== 'all' || !monitoring) return null;
  const observed = monitoring[metric] ?? null;
  return { domain, metric, observed, expected: null, difference: null, matches: null };
}

export function criterionChanges(attempt: ChartAttempt, domain: ChartDomain | 'all') {
  const criteria = attempt.comparison?.referenceComparison?.criteria;
  if (!criteria) return null;
  const inDomain = (id: string) => domain === 'all' || id.split('.')[1][0] === domain;
  if (![...criteria.required, ...criteria.permitted, ...criteria.expectedUnassessed].some(inDomain)) return null;
  return {
    missing: criteria.missing?.filter(inDomain) ?? null,
    unexpected: criteria.unexpected?.filter(inDomain) ?? null,
    unclassified: criteria.unclassifiedResolved?.filter(inDomain) ?? null,
  };
}

export function chartGate(attempt: ChartAttempt) {
  if (attempt.state !== 'delivered') return null;
  const check = attempt.comparison?.checks.find(entry => entry.label === 'Quality Gate');
  if (!check || check.matches === null || !chartGates.includes(check.expected as ChartGate)
    || !chartGates.includes(check.observed as ChartGate)) return null;
  return { expected: check.expected as ChartGate, observed: check.observed as ChartGate,
    approved: attempt.comparison?.referenceApproved === true };
}
