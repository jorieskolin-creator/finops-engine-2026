import { compareClearBlock, comparisonForCard } from './goldenStandardClearBlock.js';
import { compareMeasurements, readMonitoringExpectations } from './goldenStandardReferenceComparison.js';

export const numericChecks = {
  'clear-block': [],
  'near-block-conditional-go': [
    ['scoped-budget-exception', 'exception', 'Budget exception (EUR)'],
    ['completed-and-open-actions', 'comparable_week_delta', 'Comparable-week reduction (EUR)'],
    ['completed-and-open-actions', 'reservation_utilization_percent', 'Sampled reservation utilization (%)'],
  ],
  'clear-warn': [
    ['weekly-rightsizing', 'delta', 'Comparable-week reduction (EUR)'],
    ['open-reservation', 'observed_percent', 'Sampled reservation utilization (%)'],
    ['open-reservation', 'threshold_percent', 'Sampled group utilization threshold (%)'],
  ],
  'near-warn-conditional-go': [
    ['sampled-terraform-control', 'approved_monthly', 'Revised monthly Terraform plan (EUR)'],
    ['scoped-ai-unit-cost', 'total', 'Reconciled workflow charges (EUR)'],
    ['scoped-ai-unit-cost', 'per_completed_task', 'Workflow cost per completed task (EUR)'],
  ],
  'clear-go': [
    ['sampled-terraform-control', 'approved_monthly', 'Revised monthly Terraform plan (EUR)'],
    ['scoped-ai-unit-cost', 'total', 'Reconciled workflow charges (EUR)'],
    ['scoped-ai-unit-cost', 'per_completed_task', 'Workflow cost per completed task (EUR)'],
    ['weekly-rightsizing', 'delta', 'Comparable-week reduction (EUR)'],
  ],
};

const clearBlockFacts = [
  ['billed-cost', 'total', 'Billed cost in the supplied sample'],
  ['billed-cost', 'rows', 'Billing rows'],
  ['estimated-opportunity', 'total', 'Estimated backlog opportunities'],
  ['estimated-opportunity', 'rows', 'Backlog rows'],
];

const factMetrics = {
  'Billed cost in the supplied sample': [['A'], 'EUR', 2],
  'Billing rows': [['A'], 'rows', 0],
  'Estimated backlog opportunities': [['B'], 'EUR', 2],
  'Backlog rows': [['B'], 'rows', 0],
  'Budget exception (EUR)': [['A', 'C'], 'EUR', 2],
  'Comparable-week reduction (EUR)': [['B'], 'EUR', 2],
  'Sampled reservation utilization (%)': [['B'], '%', 1],
  'Sampled group utilization threshold (%)': [['B'], '%', 1],
  'Revised monthly Terraform plan (EUR)': [['C', 'D'], 'EUR', 2],
  'Reconciled workflow charges (EUR)': [['F'], 'EUR', 2],
  'Workflow cost per completed task (EUR)': [['F'], 'EUR/task', 6],
};

function numericValue(value) {
  if (typeof value === 'string' && /^(?:EUR )?-?\d+(?:\.\d+)?$/.test(value)) value = Number(value.replace(/^EUR /, ''));
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function differenceAtPrecision(expected, observed, precision) {
  if (expected === null || observed === null) return null;
  return Number((Number(observed.toFixed(precision)) - Number(expected.toFixed(precision))).toFixed(precision));
}

function typedFacts(caseId, checks) {
  const definitions = caseId === 'clear-block' ? clearBlockFacts : numericChecks[caseId];
  return definitions.map(([factId, field, label]) => {
    const [domains, unit, precision] = factMetrics[label];
    const check = checks.find(check => check.label === label);
    const expected = numericValue(check.expected);
    const observed = numericValue(check.observed);
    const difference = differenceAtPrecision(expected, observed, precision);
    return { id: `${factId}.${field}`, factId, label, domains, unit, precision,
      source: 'input_calculation', expected, observed, difference, matches: difference === null ? null : difference === 0 };
  });
}

export function compareSuiteCase(caseId, card, sha256, observation, {
  serverVerified, reportMeasurements, storedReferenceComparison, legacyDelivery,
} = {}) {
  const check = (label, expected, observed) => ({
    label, expected, observed,
    matches: expected === null || observed === null ? null : expected === observed,
  });
  const decisions = card.proposed_decisions ?? {};
  const checks = caseId === 'clear-block' ? compareClearBlock(card, observation).checks : [
    check('Assessment Sufficiency', decisions.evidence_sufficiency ?? null, observation.evidenceSufficiency),
    check('Quality Gate', decisions.quality_gate ?? null, observation.qualityGate),
    check('Planning decision', decisions.planning_decision ?? null, observation.planningDecision),
    check('Frozen inputs in RunTrace', true, observation.loadedInputsInTrace),
    check('Unrelated PDF excluded from evidence packets', true, observation.excludedDocument),
    ...(observation.qualityGate === 'BLOCK' ? [check('Directive roadmap withheld in Summary', true, observation.directiveRoadmapWithheld)] : []),
    ...(observation.evidenceSufficiency === 'BLOCK' ? [check('Maturity classification withheld in Summary', true, observation.maturityClassificationWithheld)] : []),
    ...numericChecks[caseId].map(([fact, value, label], index) => {
      const raw = card.facts.find(entry => entry.id === fact)?.local_numeric_expectation?.[value];
      const expected = legacyDelivery ? Number(raw) : numericValue(raw);
      const observed = observation.numbers[index];
      if (legacyDelivery) return check(label, expected, observed);
      const difference = differenceAtPrecision(expected, observed, factMetrics[label][2]);
      return { label, expected, observed, matches: difference === null ? null : difference === 0 };
    }),
  ];
  if (observation.monitoring && Number.isInteger(observation.monitoring.expectedCustomerSources)
    && observation.monitoring.expectedCustomerSources > 0) {
    checks.push(check(
      'Required customer inputs admitted to domain packets',
      observation.monitoring.expectedCustomerSources,
      observation.monitoring.admittedCustomerSources,
    ));
  }
  const expectedGate = decisions.quality_gate ?? decisions.intended_calibration_gate ?? null;
  const expectsBlock = decisions.quality_gate === 'BLOCK' || decisions.evidence_sufficiency === 'BLOCK';
  const falseGoOnExpectedBlock = Boolean(
    expectsBlock && (observation.qualityGate === 'GO' || observation.planningDecision === 'GO'),
  );
  const comparison = comparisonForCard(card, sha256, checks);
  const expectations = readMonitoringExpectations(card);
  const facts = typedFacts(caseId, checks);
  const referenceComparison = storedReferenceComparison ?? {
    ...compareMeasurements(expectations, reportMeasurements), facts,
  };
  // Compare recomputed facts on retries as well. Only the checkpoint measurements may be reused after cleanup.
  return {
    reviewCard: comparison,
    compact: {
      referenceVersion: comparison.referenceVersion,
      referenceSha256: sha256,
      referenceApproved: comparison.referenceApproved,
      checkIds: comparison.narrativeChecks.map(entry => entry.id),
      // Labels below are application-owned constants. Private reference card prose never enters the database.
      checks,
      kbHash: observation.kbHash,
      assessed: observation.assessed,
      expectedDecisions: {
        evidenceSufficiency: decisions.evidence_sufficiency ?? null,
        qualityGate: expectedGate,
        planningDecision: decisions.planning_decision ?? null,
      },
      observedDecisions: {
        evidenceSufficiency: observation.evidenceSufficiency,
        qualityGate: observation.qualityGate,
        planningDecision: observation.planningDecision,
        crawlWalkRun: observation.monitoring?.crawlWalkRun ?? null,
      },
      falseGoOnExpectedBlock,
      ...(!legacyDelivery ? { referenceComparison: { ...referenceComparison, facts } } : {}),
      ...(observation.monitoring ? { monitoring: observation.monitoring } : {}),
      ...(typeof serverVerified === 'boolean' ? { serverVerified } : {}),
    },
  };
}
