import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { gapRecoveryHandler } from '../api/gap-recovery.js';
import { issueCookie } from '../lib/auth.js';
import { validGapRecovery, verifiedGoldenGapRecovery } from '../lib/gapRecoveryContract.js';
import { randomUUID } from 'node:crypto';

const source = await readFile(new URL('../src/monitoring/gapRecovery.ts', import.meta.url), 'utf8');
const { code } = await transform(source, { loader: 'ts', format: 'esm' });
const { trackGapRecovery, domainRecovery, repeatedRecoveries } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const trace = {
  domain_id: 'C', criterion_ids: ['maturity.C2'], model_match_count: 2, local_match_count: 1,
  selected_chunk_ids: ['chunk-1', 'chunk-1'], recovery_source: 'local_fallback', outcome: 'NEW_EVIDENCE_SELECTED',
  recovery_bindings: [{ criterion_id: 'maturity.C2', chunk_id: 'chunk-1' }],
};
const tracker = trackGapRecovery();
tracker.trigger('C', trace.criterion_ids, 3);
const interrupted = tracker.snapshot('interrupted');
assert.equal(interrupted.domains.length, 1);
assert.equal(interrupted.domains[0].triggers, 1);
assert.equal(validGapRecovery(interrupted), true);
assert.equal(domainRecovery({ snapshot: interrupted }, 'C').ai, null);
tracker.finish(trace);
const snapshot = tracker.snapshot('complete');
assert.ok(validGapRecovery(snapshot));
assert.equal(domainRecovery({ snapshot }, 'A').triggers, 0);
assert.equal(domainRecovery({ snapshot }, 'all').fallback, 1);
assert.equal(domainRecovery({ snapshot: null }, 'C').ai, null);
const rejected = tracker.snapshot('rejected');
assert.ok(validGapRecovery(rejected));
assert.equal(domainRecovery({ snapshot: rejected }, 'C').fallback, 0);
assert.equal(domainRecovery({ snapshot: { ...snapshot, openingOutcome: 'required_miss' } }, 'C').openingOutcome, 'required_miss');
assert.equal(JSON.stringify(snapshot).includes('chunk-1'), false);
assert.equal(validGapRecovery({ ...snapshot, query: 'private terms' }), false);

const plannerCases = [
  ['ai_recovery', { ...trace, recovery_source: 'model', local_match_count: undefined, selected_chunk_ids: ['chunk-1'] }],
  ['no_gain', { ...trace, recovery_source: undefined, selected_chunk_ids: [], outcome: 'NO_ELIGIBLE_GAIN' }],
  ['planner_unavailable', { ...trace, model_match_count: undefined, recovery_source: undefined, selected_chunk_ids: [], outcome: 'PLANNER_UNAVAILABLE' }],
];
for (const [expected, pass] of plannerCases) {
  const attempt = trackGapRecovery();
  attempt.trigger('C', pass.criterion_ids, 3);
  attempt.finish(pass);
  const next = attempt.snapshot('complete');
  assert.equal(validGapRecovery(next), true);
  assert.deepEqual(domainRecovery({ snapshot: next }, 'C').outcomes, [expected]);
}

const finalReport = { meta: { run_trace: {
  acquisition_gap_passes: [trace],
  evidence_paths: [{ stream: 'maturity', criterion_id: 'C2', chunk_id: 'chunk-1', assessment_status: 'assessed', evidence_check_status: 'supported' }],
} } };
const verified = verifiedGoldenGapRecovery(finalReport, ['maturity.C2']);
assert.deepEqual(verified, [{ domain: 'C', source: 'fallback', criteria: ['maturity.C2'] }]);
assert.deepEqual(verifiedGoldenGapRecovery(finalReport, []), [{ domain: 'C', source: 'fallback', criteria: [] }]);
finalReport.meta.run_trace.evidence_paths[0].chunk_id = 'other-chunk';
assert.equal(verifiedGoldenGapRecovery(finalReport, ['maturity.C2'])[0].criteria.length, 0);
const golden = {
  caseId: 'clear-warn', configuration: { build: 'build', routingHash: 'routing', deepMode: false, packageVersion: 'v1' },
  referenceSha: 'sha', referenceApproved: true, verified, kbHash: 'kb', models: ['model'], missing: ['maturity.C2', 'maturity.A1'],
};
const repeats = ['r1', 'r2', 'r3'].map(run_id => ({ run_id, golden, snapshot }));
assert.equal(repeatedRecoveries(repeats, 'C')[0].fallback, 3);
assert.deepEqual(repeatedRecoveries(repeats, 'D'), []);
assert.deepEqual(domainRecovery(repeats[0], 'C').requiredMissing, ['maturity.C2']);
const [a, b, c] = repeats;
assert.deepEqual(repeatedRecoveries([a, b, { ...c, golden: { ...golden, referenceSha: 'different' } }], 'C'), []);

process.env.SECRET_KEY = 'disposable-gap-recovery-test';
const cookie = issueCookie().split(';')[0];
const runId = randomUUID();
const handler = gapRecoveryHandler({
  async history(cohort, before) { return { cohort, before }; },
  async record(id, snapshot) { return id === runId && validGapRecovery(snapshot); },
});
async function request(method, { body, query, authorized = true } = {}) {
  const res = {
    setHeader(key, value) { assert.deepEqual([key, value], ['Cache-Control', 'private, no-store']); },
    status(code) { this.code = code; return this; },
    json(json) { this.data = json; },
  };
  await handler({ method, body, query, headers: authorized ? { cookie } : {} }, res);
  return res;
}
assert.equal((await request('GET', { query: { cohort: 'opening' }, authorized: false })).code, 401);
assert.equal((await request('GET', { query: { cohort: 'raw' } })).code, 400);
assert.equal((await request('GET', { query: { cohort: 'golden', before: 'invalid' } })).code, 400);
assert.deepEqual((await request('GET', { query: { cohort: 'golden', before: runId } })).data, { cohort: 'golden', before: runId });
assert.equal((await request('POST', { body: { runId, snapshot }, authorized: false })).code, 401);
assert.equal((await request('POST', { body: { runId: randomUUID(), snapshot } })).code, 409);
assert.equal((await request('POST', { body: { runId, snapshot: { ...snapshot, sourceText: 'unapproved' } } })).code, 400);
assert.equal((await request('POST', { body: { runId, snapshot } })).code, 200);
console.log('Gap recovery snapshots, reference linkage, thresholds and access checks passed.');
