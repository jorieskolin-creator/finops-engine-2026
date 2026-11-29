const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keysAre = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const criterionId = /^(?:maturity|antipattern)\.[A-F][1-5]$/;
const domains = ['A', 'B', 'C', 'D', 'E', 'F'];
const percent = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
const round = value => percent(value) ? Math.round(value * 10) / 10 : null;
const gaugeKeys = ['corroboratedMaturity', 'observedMaturity', 'adjustedMaturity',
  'assessmentResolution', 'criterionEvidenceDensity', 'antipatternBurden'];

function validCriteria(criteria) {
  if (criteria === null) return true;
  if (!keysAre(criteria, ['required', 'permitted', 'expectedUnassessed'])) return false;
  const groups = Object.values(criteria);
  if (!groups.every(group => Array.isArray(group) && group.length <= 60)) return false;
  const ids = groups.flat();
  return ids.length > 0 && ids.length <= 60 && new Set(ids).size === ids.length
    && ids.every(id => typeof id === 'string' && criterionId.test(id));
}

function validGauges(gauges) {
  if (!Array.isArray(gauges) || gauges.length > 36) return false;
  if (!gauges.every(gauge => keysAre(gauge, ['metric', 'domain', 'min', 'max'])
    && gaugeKeys.includes(gauge.metric)
    && (gauge.domain === 'all' || (gauge.metric !== 'antipatternBurden' && domains.includes(gauge.domain)))
    && percent(gauge.min) && percent(gauge.max) && gauge.min <= gauge.max)) return false;
  return new Set(gauges.map(({ domain, metric }) => `${domain}/${metric}`)).size === gauges.length;
}

export function readMonitoringExpectations(card) {
  const value = card.monitoring_expectations;
  if (value === undefined) return null;
  if (!keysAre(value, ['schemaVersion', 'criteria', 'gauges']) || value.schemaVersion !== 1
    || !validCriteria(value.criteria) || !validGauges(value.gauges)) {
    throw new Error('GOLDEN_STANDARD_INTEGRITY');
  }
  return value;
}

export function readReportMeasurements(result, assessed) {
  const validation = result?.phase_2_validation;
  const criteria = validation?.resolution_maturity?.criterion_resolutions;
  const resolved = Array.isArray(criteria) ? criteria.filter(record => record.state === 'RESOLVED')
    .map(record => `${record.stream}.${record.criterion_id}`).sort() : null;
  const fullLedger = Array.isArray(criteria) && criteria.length === 60
    && new Set(criteria.map(record => `${record.stream}.${record.criterion_id}`)).size === 60
    && criteria.every(record => criterionId.test(`${record.stream}.${record.criterion_id}`)
      && record.domain_id === record.criterion_id[0]
      && ['RESOLVED', 'UNKNOWN', 'VERIFICATION_UNRESOLVED'].includes(record.state));
  const resolvedCriteria = fullLedger && resolved?.length === assessed ? resolved : null;

  const overall = validation?.metrics;
  if (!overall) return { resolvedCriteria, gauges: {} };
  const sufficiency = validation.assessment_sufficiency;
  const gauges = {
    all: {
      corroboratedMaturity: round(overall.corroborated_maturity),
      observedMaturity: round(overall.observed_maturity),
      adjustedMaturity: round(overall.adjusted_maturity),
      assessmentResolution: round(overall.assessment_resolution),
      criterionEvidenceDensity: round(sufficiency?.criterion_evidence_density),
      antipatternBurden: round(overall.antipattern_burden),
    },
  };
  for (const domain of validation.resolution_maturity?.domains ?? []) {
    if (!domains.includes(domain.domain_id)) continue;
    gauges[domain.domain_id] = {
      corroboratedMaturity: round(domain.corroborated_maturity),
      observedMaturity: round(domain.observed_maturity),
      adjustedMaturity: round(domain.adjusted_maturity),
      assessmentResolution: round(domain.resolution),
      criterionEvidenceDensity: round(sufficiency?.domain_criterion_evidence_density?.[domain.domain_id]),
    };
  }
  return { resolvedCriteria, gauges };
}

export function compareMeasurements(expectations, report) {
  const resolved = report?.resolvedCriteria ?? null;
  let criteria = null;
  if (expectations?.criteria) {
    const { required, permitted, expectedUnassessed } = expectations.criteria;
    const observed = new Set(resolved);
    const missing = resolved && required.filter(id => !observed.has(id));
    const unexpected = resolved && expectedUnassessed.filter(id => observed.has(id));
    criteria = {
      required, permitted, expectedUnassessed, missing, unexpected,
      unclassifiedResolved: resolved?.filter(id => !required.includes(id)
        && !permitted.includes(id) && !expectedUnassessed.includes(id)) ?? null,
      matches: missing && unexpected ? missing.length === 0 && unexpected.length === 0 : null,
    };
  }
  const gauges = [...new Set(['all', ...Object.keys(report?.gauges ?? {})])]
    .concat(domains.filter(domain => expectations?.gauges.some(g => g.domain === domain) && !report?.gauges[domain]))
    .flatMap(domain => gaugeKeys.filter(metric => domain === 'all' || metric !== 'antipatternBurden')
      .map(metric => {
        const expected = expectations?.gauges.find(g => g.domain === domain && g.metric === metric);
        const observed = report?.gauges[domain]?.[metric] ?? null;
        const range = expected ? { min: expected.min, max: expected.max } : null;
        const difference = range && observed !== null
          ? Number((observed - Math.max(range.min, Math.min(range.max, observed))).toPrecision(12)) : null;
        return { domain, metric, observed, expected: range, difference, matches: difference === null ? null : difference === 0 };
      }));
  return { schemaVersion: 1, criteria, gauges, measurementsVerified: !!report };
}
