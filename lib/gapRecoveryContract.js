export const gapDomains = ['A', 'B', 'C', 'D', 'E', 'F'];
export const gapCohorts = ['opening', 'golden', 'assessment'];
const outcomes = ['not_triggered', 'ai_recovery', 'fallback_recovery', 'no_gain', 'planner_unavailable', 'interrupted', 'rejected'];
const criteriaPattern = /^(?:maturity|antipattern)\.([A-F])[1-5]$/;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const keysAre = (value, keys) => record(value) && Object.keys(value).length === keys.length
  && keys.every(key => Object.hasOwn(value, key));
const int = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

function validDomain(row, acquisition) {
  if (!keysAre(row, ['domain', 'triggers', 'candidates', 'aiMatches', 'fallbackMatches', 'aiAdmitted',
    'fallbackAdmitted', 'outcome', 'targetedCriteria'])
    || !gapDomains.includes(row.domain) || !int(row.triggers, 1) || !int(row.candidates, 96)
    || ![row.aiMatches, row.fallbackMatches].every(value => value === null || int(value, row.candidates))
    || !int(row.aiAdmitted, Math.min(8, row.aiMatches ?? 0))
    || !int(row.fallbackAdmitted, Math.min(8, row.fallbackMatches ?? 0))
    || !outcomes.includes(row.outcome)
    || !Array.isArray(row.targetedCriteria) || row.targetedCriteria.length > 3
    || new Set(row.targetedCriteria).size !== row.targetedCriteria.length
    || !row.targetedCriteria.every(id => typeof id === 'string' && criteriaPattern.exec(id)?.[1] === row.domain)) return false;
  if (row.triggers === 0) {
    return acquisition !== 'interrupted' && row.outcome === 'not_triggered' && row.candidates === 0
      && row.targetedCriteria.length === 0 && row.aiMatches === null && row.fallbackMatches === null;
  }
  if (!row.targetedCriteria.length || row.candidates === 0) return false;
  if (acquisition === 'rejected') return row.outcome === 'rejected' && row.aiAdmitted + row.fallbackAdmitted === 0;
  if (acquisition === 'interrupted') return row.outcome === 'interrupted' && row.aiAdmitted + row.fallbackAdmitted === 0;
  switch (row.outcome) {
    case 'ai_recovery': return row.aiAdmitted > 0 && row.fallbackMatches === null;
    case 'fallback_recovery': return row.fallbackAdmitted > 0 && row.aiAdmitted === 0;
    case 'no_gain': return row.aiAdmitted + row.fallbackAdmitted === 0 && row.aiMatches !== null;
    case 'planner_unavailable': return row.aiAdmitted + row.fallbackAdmitted === 0 && row.aiMatches === null;
    default: return false;
  }
}

export function validGapRecovery(snapshot) {
  if (!keysAre(snapshot, ['schemaVersion', 'acquisition', 'domains', 'openingOutcome'])
    || snapshot.schemaVersion !== 1 || !['complete', 'interrupted', 'rejected'].includes(snapshot.acquisition)
    || ![null, 'ai_recovered', 'fallback_recovered', 'required_miss', 'unverified'].includes(snapshot.openingOutcome)
    || !Array.isArray(snapshot.domains) || snapshot.domains.length === 0 || snapshot.domains.length > 6
    || !snapshot.domains.every(row => validDomain(row, snapshot.acquisition))) return false;
  const domainIds = new Set(snapshot.domains.map(row => row.domain));
  const fixtureDomain = snapshot.domains.find(row => row.domain === 'C');
  if ((snapshot.openingOutcome === 'ai_recovered' && !fixtureDomain?.aiAdmitted)
    || (snapshot.openingOutcome === 'fallback_recovered' && !fixtureDomain?.fallbackAdmitted)) return false;
  return domainIds.size === snapshot.domains.length && (snapshot.acquisition === 'interrupted' || domainIds.size === 6);
}

export function verifiedGoldenGapRecovery(result, resolvedCriteria) {
  const trace = result?.meta?.run_trace;
  if (!Array.isArray(trace?.acquisition_gap_passes) || !Array.isArray(trace?.evidence_paths)
    || !Array.isArray(resolvedCriteria)) return null;
  const resolved = new Set(resolvedCriteria);
  const evidence = new Set(trace.evidence_paths.flatMap(path => {
    const criterion = `${path.stream}.${path.criterion_id}`;
    return path.assessment_status === 'assessed' && path.evidence_check_status === 'supported'
      && path.evidence_source !== 'derived'
      && typeof path.chunk_id === 'string' && resolved.has(criterion) ? [`${criterion}|${path.chunk_id}`] : [];
  }));
  return trace.acquisition_gap_passes.flatMap(pass => {
    if (!gapDomains.includes(pass.domain_id) || !['model', 'local_fallback'].includes(pass.recovery_source)
      || !Array.isArray(pass.recovery_bindings) || !Array.isArray(pass.selected_chunk_ids) || !Array.isArray(pass.criterion_ids)) return [];
    const criteria = [...new Set(pass.recovery_bindings.flatMap(binding =>
      typeof binding.criterion_id === 'string' && criteriaPattern.exec(binding.criterion_id)?.[1] === pass.domain_id
        && pass.criterion_ids.includes(binding.criterion_id)
        && pass.selected_chunk_ids.includes(binding.chunk_id)
        && evidence.has(`${binding.criterion_id}|${binding.chunk_id}`) ? [binding.criterion_id] : []
    ))].sort();
    return [{ domain: pass.domain_id, source: pass.recovery_source === 'model' ? 'ai' : 'fallback', criteria }];
  });
}
