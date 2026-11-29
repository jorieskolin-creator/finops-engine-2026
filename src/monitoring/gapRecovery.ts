import type { AcquisitionGapPassTrace, DomainId } from '../types';

export const recoveryDomains: DomainId[] = ['A', 'B', 'C', 'D', 'E', 'F'];
export type RecoveryCohort = 'opening' | 'golden' | 'assessment';
type AcquisitionStatus = 'complete' | 'rejected' | 'interrupted';
type Outcome = 'not_triggered' | 'ai_recovery' | 'fallback_recovery' | 'no_gain' | 'planner_unavailable' | 'interrupted' | 'rejected';
export type OpeningOutcome = 'ai_recovered' | 'fallback_recovered' | 'required_miss' | 'unverified';
type DomainRecovery = {
  domain: DomainId;
  triggers: number;
  candidates: number;
  aiMatches: number | null;
  fallbackMatches: number | null;
  aiAdmitted: number;
  fallbackAdmitted: number;
  outcome: Outcome;
  targetedCriteria: string[];
};
export type RecoverySnapshot = {
  schemaVersion: 1;
  acquisition: AcquisitionStatus;
  domains: DomainRecovery[];
  openingOutcome: OpeningOutcome | null;
};

const emptyDomain = (domain: DomainId): DomainRecovery => ({
  domain, triggers: 0, candidates: 0, aiMatches: null, fallbackMatches: null,
  aiAdmitted: 0, fallbackAdmitted: 0, outcome: 'not_triggered', targetedCriteria: [],
});

export function trackGapRecovery() {
  const rows = new Map<string, DomainRecovery>();
  return {
    trigger(domain: string, criteria: string[], candidateCount: number) {
      const id = recoveryDomains.find(id => id === domain);
      if (id) rows.set(domain, {
        ...emptyDomain(id), triggers: 1, candidates: candidateCount,
        targetedCriteria: [...new Set(criteria)].sort(), outcome: 'interrupted',
      });
    },
    finish(pass: AcquisitionGapPassTrace) {
      const row = rows.get(pass.domain_id);
      if (!row) return;
      row.aiMatches = pass.model_match_count ?? null;
      row.fallbackMatches = pass.local_match_count ?? null;
      const admitted = new Set(pass.selected_chunk_ids).size;
      row.aiAdmitted = pass.recovery_source === 'model' ? admitted : 0;
      row.fallbackAdmitted = pass.recovery_source === 'local_fallback' ? admitted : 0;
      row.outcome = row.aiAdmitted ? 'ai_recovery' : row.fallbackAdmitted ? 'fallback_recovery'
        : pass.outcome === 'PLANNER_UNAVAILABLE' ? 'planner_unavailable' : 'no_gain';
    },
    snapshot(acquisition: AcquisitionStatus): RecoverySnapshot {
      return {
        schemaVersion: 1,
        acquisition,
        openingOutcome: null,
        domains: recoveryDomains.flatMap(domain => {
          const row = rows.get(domain);
          if (!row) return acquisition === 'interrupted' ? [] : [emptyDomain(domain)];
          if (acquisition === 'complete') return [{ ...row }];
          return [{ ...row, outcome: acquisition, aiAdmitted: 0, fallbackAdmitted: 0 }];
        }),
      };
    },
  };
}

export async function recordGapRecovery(runId: string, snapshot: RecoverySnapshot): Promise<void> {
  if (typeof window === 'undefined' || !snapshot.domains.length) return;
  const body = JSON.stringify({ runId, snapshot });
  // The assessment has its own lifecycle. Retry the same snapshot once if the monitoring write is interrupted.
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch('/api/gap-recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (response && response.status < 500) return;
  }
}

export type GapRecoveryRun = {
  run_id: string;
  created_at: string;
  state: string;
  snapshot: RecoverySnapshot | null;
  engine_build: string | null;
  golden: {
    caseId: import('./goldenStandardSuite').CaseId;
    configuration: import('./goldenStandardSuite').Suite['configuration'];
    referenceSha: string | null;
    referenceApproved: boolean | null;
    kbHash: string | null;
    models: string[] | null;
    missing: string[] | null;
    verified: { domain: DomainId; source: 'ai' | 'fallback'; criteria: string[] }[] | null;
  } | null;
};
export type RecoveryPage = { runs: GapRecoveryRun[]; nextCursor: string | null };

export async function loadGapRecovery(cohort: RecoveryCohort, before?: string): Promise<RecoveryPage> {
  const query = new URLSearchParams(before ? { cohort, before } : { cohort });
  const response = await fetch('/api/gap-recovery?' + query, {
    cache: 'no-store', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('SERVICE_UNAVAILABLE');
  return response.json();
}

export function domainRecovery(run: GapRecoveryRun, domain: DomainId | 'all') {
  const snapshot = run.snapshot;
  const domains = snapshot?.domains.filter(entry => domain === 'all' || entry.domain === domain) ?? [];
  const expectedDomains = domain === 'all' ? recoveryDomains.length : 1;
  const known = domains.length === expectedDomains;
  const assessed = known && snapshot?.acquisition !== 'interrupted';
  const total = (field: 'triggers' | 'aiAdmitted' | 'fallbackAdmitted') =>
    domains.reduce((sum, entry) => sum + entry[field], 0);
  const targeted = domains.flatMap(entry => entry.targetedCriteria);
  return {
    triggers: known ? total('triggers') : null,
    ai: assessed ? total('aiAdmitted') : null,
    fallback: assessed ? total('fallbackAdmitted') : null,
    outcomes: [...new Set(domains.map(entry => entry.outcome))],
    domains,
    requiredMissing: run.golden?.referenceApproved ? run.golden.missing?.filter(id => targeted.includes(id)) ?? [] : [],
    openingOutcome: domain === 'all' || domain === 'C' ? snapshot?.openingOutcome : null,
  };
}

export function repeatedRecoveries(runs: GapRecoveryRun[], domain: DomainId | 'all') {
  const groups = new Map<string, { caseId: NonNullable<GapRecoveryRun['golden']>['caseId']; criterion: string; count: number; fallback: number; runId: string }>();
  for (const run of runs) {
    const { golden } = run;
    if (!golden?.verified || !golden.referenceSha || !golden.kbHash || !golden.models?.length) continue;
    const { build, routingHash, deepMode, packageVersion } = golden.configuration;
    if (!build || !routingHash || !packageVersion) continue;
    const seen = new Set<string>();
    for (const pass of golden.verified) {
      if (domain !== 'all' && domain !== pass.domain) continue;
      for (const criterion of pass.criteria) {
        if (seen.has(criterion)) continue;
        seen.add(criterion);
        const key = JSON.stringify([golden.caseId, criterion, build, routingHash, deepMode, packageVersion,
          golden.referenceSha, golden.kbHash, golden.models]);
        const group = groups.get(key) ?? { caseId: golden.caseId, criterion, count: 0, fallback: 0, runId: run.run_id };
        group.count++;
        if (pass.source === 'fallback') group.fallback++;
        groups.set(key, group);
      }
    }
  }
  return [...groups.values()].filter(group => group.count >= 3);
}
