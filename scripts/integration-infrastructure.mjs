import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { initializeInfrastructure } from '../lib/infrastructure.js';
import { GapRecoveryRepository } from '../lib/gapRecoveryRepository.js';
import { GoldenStandardSuiteRepository } from '../lib/goldenStandardSuiteRepository.js';
import { RunLifecycleService } from '../lib/runLifecycleService.js';
import {
  approveRequest,
  approvedPacketBytes,
  inspectOutput,
  POLICY_VERSION,
  STAGE_PACKET_REQUEST_VERSION,
  validateGovernedOutput,
} from '../lib/governance.js';
import { ExecutionWorker } from '../lib/executionWorker.js';
import { LIFETIMES_MS, RETRIEVAL_VERIFICATION } from '../lib/controlPlanePolicy.js';
import { authorizedProfiles, settingsForProfile } from '../lib/modelRoutingPolicy.js';

if (!process.env.DATABASE_URL || !process.env.REDIS_URL) {
  console.error('INTEGRATION_INFRASTRUCTURE_REQUIRED');
  process.exit(1);
}

const infrastructure = await initializeInfrastructure();
const { repository, redis } = infrastructure;
const lifecycle = new RunLifecycleService({ repository, redis });

const STAGE = 'forensic_audit';
const PROVIDER = 'openai';
const MODEL = 'gpt-5.6-sol';
const profile = authorizedProfiles(STAGE, PROVIDER, MODEL)[0];
if (!profile) {
  throw new Error('INTEGRATION_DESTINATION_NOT_AUTHORIZED');
}

const makePacket = run => approveRequest({
  schema_version: STAGE_PACKET_REQUEST_VERSION,
  policy_version: POLICY_VERSION,
  run_id: run.run_id,
  stage: STAGE,
  provider: PROVIDER,
  model: MODEL,
  destination: `${PROVIDER}:external_model`,
  system_instruction: 'Inspect approved public material.',
  parts: [{ type: 'text', text: 'Public cloud governance summary.' }],
  settings: settingsForProfile(profile),
});

const commitPacket = async (run, packet) => {
  const canonicalBody = approvedPacketBytes(packet);
  return repository.commitPacket({
    packetId: packet.packet_id,
    runId: run.run_id,
    packetHash: packet.packet_hash,
    schemaVersion: packet.schema_version,
    policyVersion: packet.policy_version,
    classificationCode: packet.residual_classification,
    provider: packet.provider,
    model: packet.model,
    stage: packet.stage,
    partCount: packet.parts.length,
    charCount: packet.system_instruction.length + packet.parts[0].text.length,
    canonicalBody,
  });
};

const persistPacket = async (run, packet) => {
  assert.ok(await commitPacket(run, packet));
  const canonicalBody = approvedPacketBytes(packet);
  assert.deepEqual((await repository.getPacketBody(packet.packet_id)).canonical_body,canonicalBody);
  return canonicalBody;
};

try {
  const run = await repository.createRun();
  const packet = makePacket(run);
  await persistPacket(run, packet);
  const internalCallId = crypto.randomUUID();
  const binding = {
    packetId: packet.packet_id,
    packetHash: packet.packet_hash,
    runId: run.run_id,
    provider: packet.provider,
    model: packet.model,
    stage: packet.stage,
    internalCallId,
  };
  const attempt = await repository.claimPacketAndReserve(binding);
  assert.equal(attempt.state, 'queued');
  assert.equal((await repository.claimPacketAndReserve(binding)).attempt_id, attempt.attempt_id);
  assert.equal(await repository.claimPacketAndReserve({ ...binding, internalCallId: crypto.randomUUID() }), null);

  const owner = crypto.randomUUID();
  const outbox = await repository.claimPendingOutbox(owner);
  assert.ok(outbox.some(row => row.attempt_id === attempt.attempt_id));
  const eventId = await redis.notifyAttempt(attempt.attempt_id);
  assert.equal(typeof eventId, 'string');
  const published = outbox.find(row => row.attempt_id === attempt.attempt_id);
  assert.equal(await repository.markPublished(published.outbox_id, owner), true);

  const leased = await repository.claimAttempt(attempt.attempt_id, owner, 60);
  assert.ok(leased);
  assert.ok(await repository.transitionAttempt(attempt.attempt_id, 'queued', 'dispatch_intent'));
  assert.equal(await redis.setLease(run.run_id, attempt.attempt_id, leased.lease_token, run.absolute_deadline_at, 65_000), 1);
  assert.equal(await redis.authorizeSend({
    runId: run.run_id,
    attemptId: attempt.attempt_id,
    token: leased.lease_token,
    deadline: run.absolute_deadline_at,
    ttlMs: LIFETIMES_MS.packet,
  }), 1);
  assert.ok(await repository.authorizeAttempt(attempt.attempt_id, owner, leased.lease_token));

  const output = inspectOutput('Governed integration result.', packet);
  assert.equal(await redis.setResult({
    runId: run.run_id,
    id: attempt.attempt_id,
    value: JSON.stringify({ status: 'done', output, usage: { output_tokens: 3 } }),
    deadline: run.absolute_deadline_at,
    ttlMs: LIFETIMES_MS.resultRecovery,
  }), 1);
  assert.ok(await repository.recoverSucceeded(attempt.attempt_id, { outputTokens: 3 }));
  const stored = JSON.parse(await redis.getResult(run.run_id, attempt.attempt_id));
  validateGovernedOutput(stored.output, {
    source_packet_id: packet.packet_id,
    source_packet_hash: packet.packet_hash,
    run_id: run.run_id,
    stage: packet.stage,
    provider: packet.provider,
    model: packet.model,
  });
  const completed = await lifecycle.completeWithQuality(run.run_id, {
    schema_version: 'acquisition_quality_snapshot_v1', formula_version: 'acquisition_quality_formula_v1',
    extraction_completeness: 100, evidence_coverage: 100, evidence_density: 100,
    provenance_integrity: 100, kb_completeness: 100, evidence_packet_status: 'READY',
    knowledge_packet_status: 'READY', acquisition_status: 'READY', security_status: 'PASS',
    extraction_incomplete_count: 0, weak_source_packet_count: 0, kb_blocking_count: 0,
    unresolved_provenance_count: 0,
  }, {
    schema_version: 'shadow_telemetry_v1', retrieval_policy_version: 'bounded_retrieval_policy_v1',
    derived_evidence_schema_version: 'derived_analytical_evidence_v1', analyzer_version: 'tagging_allocation_v1@1.3.0',
    scale_registry_version: 'data_signal_registry_v1', retrieval_domain_count: 6,
    retrieval_triggered_domain_count: 0, retrieval_pass_1_count: 0, retrieval_pass_2_count: 0,
    retrieval_selected_candidate_count: 0, retrieval_average_gain_points: 0, retrieval_max_gain_points: 0,
    stop_sufficient_baseline_count: 6, stop_minimum_gain_not_met_count: 0,
    stop_no_new_candidates_count: 0, stop_max_passes_reached_count: 0,
    derived_evidence_count: 0, derived_observed_count: 0, derived_insufficient_signal_count: 0,
    derived_full_table_count: 0, derived_bounded_prefix_count: 0, scale_total_object_count: 60,
    scale_analyzer_available_count: 2, scale_unsupported_count: 58,
  });
  assert.equal(completed.cleanup_status, 'verified');
  assert.equal(await repository.getPacketBody(packet.packet_id), null);
  assert.equal(await redis.getResult(run.run_id, attempt.attempt_id), null);

  // Terminalizing between the Redis fence and PostgreSQL CAS must prohibit send.
  const stoppedRun = await repository.createRun();
  const stoppedPacket = makePacket(stoppedRun);
  await persistPacket(stoppedRun, stoppedPacket);
  const stoppedAttempt = await repository.claimPacketAndReserve({
    packetId: stoppedPacket.packet_id,
    packetHash: stoppedPacket.packet_hash,
    runId: stoppedRun.run_id,
    provider: stoppedPacket.provider,
    model: stoppedPacket.model,
    stage: stoppedPacket.stage,
    internalCallId: crypto.randomUUID(),
  });
  const stoppedOwner = crypto.randomUUID();
  const stoppedLease = await repository.claimAttempt(stoppedAttempt.attempt_id, stoppedOwner, 60);
  await repository.transitionAttempt(stoppedAttempt.attempt_id, 'queued', 'dispatch_intent');
  await redis.setLease(stoppedRun.run_id, stoppedAttempt.attempt_id, stoppedLease.lease_token, stoppedRun.absolute_deadline_at, 65_000);
  assert.equal(await redis.authorizeSend({
    runId: stoppedRun.run_id,
    attemptId: stoppedAttempt.attempt_id,
    token: stoppedLease.lease_token,
    deadline: stoppedRun.absolute_deadline_at,
    ttlMs: LIFETIMES_MS.packet,
  }), 1);
  await repository.terminalRun(stoppedRun.run_id, 'failed', 'INTEGRATION_TEST');
  assert.equal(await repository.authorizeAttempt(stoppedAttempt.attempt_id, stoppedOwner, stoppedLease.lease_token), null);
  assert.equal((await lifecycle.transition(stoppedRun.run_id, 'failed', 'INTEGRATION_TEST')).cleanup_status, 'verified');

  const openingId = crypto.randomUUID();
  const openings = await Promise.all(Array.from({ length: 3 }, () => repository.createRetrievalRun(openingId)));
  const retrieval = openings[0];
  assert.ok(openings.every(run => run.run_id === retrieval.run_id
    && +run.absolute_deadline_at === +retrieval.absolute_deadline_at));
  assert.equal((await repository.getRun(retrieval.run_id)).retrieval_only, true);
  assert.equal(await commitPacket(retrieval, makePacket(retrieval)), null, 'forensic audit must not be approved');
  await assert.rejects(() => repository.readyRunWithQuality(retrieval.run_id), /INVALID_RUN_TRANSITION/);
  await assert.rejects(() => repository.markRunRecoverable(retrieval.run_id), /INVALID_RUN_TRANSITION/);
  assert.equal(await repository.commitCheckpoint({ runId: retrieval.run_id }), null);
  await assert.rejects(() => lifecycle.completeRetrieval(run.run_id), /INVALID_RUN_TRANSITION/);
  const makeGap = (provider, model) => approveRequest({
    schema_version: STAGE_PACKET_REQUEST_VERSION,
    policy_version: POLICY_VERSION,
    run_id: retrieval.run_id,
    stage: RETRIEVAL_VERIFICATION.stage,
    provider, model, destination: `${provider}:external_model`,
    system_instruction: '',
    parts: [{ type: 'text', text: JSON.stringify({
      schema_version: 'finops_evidence_gap_input_v1', domain_id: 'C', round: 2,
      gaps: [{ criterion_id: 'maturity.C2', missing_concept_ids: ['forecast_exists'] }],
    }) }],
    settings: settingsForProfile(authorizedProfiles(RETRIEVAL_VERIFICATION.stage, provider, model)[0]),
    output_contract: 'finops_evidence_gap_query_v1',
  });
  const gapPackets = [makeGap(PROVIDER, MODEL), makeGap('anthropic', 'claude-sonnet-5-5')];
  await Promise.all(gapPackets.map(packet => persistPacket(retrieval, packet)));
  const gapBindings = gapPackets.map(packet => ({
    packetId: packet.packet_id, packetHash: packet.packet_hash, runId: retrieval.run_id,
    provider: packet.provider, model: packet.model, stage: packet.stage,
    internalCallId: crypto.randomUUID(), stageExecutionId: crypto.randomUUID(),
  }));
  const outcomes = await Promise.allSettled(gapBindings.map(binding => repository.claimPacketAndReserve(binding)));
  const chosen = outcomes.findIndex(outcome => outcome.status === 'fulfilled');
  assert.notEqual(chosen, -1);
  const chosenAttempt = outcomes[chosen].value;
  const denied = gapBindings[1 - chosen];
  assert.equal(outcomes[1 - chosen].reason?.code, 'RETRIEVAL_ATTEMPT_LIMIT');
  const replays = await Promise.all([1, 2].map(() => repository.claimPacketAndReserve(gapBindings[chosen])));
  assert.ok(replays.every(replayed => replayed.attempt_id === chosenAttempt.attempt_id));

  let invocations = 0;
  const worker = new ExecutionWorker({
    repository, redis, providerConfigured: () => true,
    invoke: async (_packet, options) => {
      invocations++;
      assert.equal(options.maxOutputTokens, RETRIEVAL_VERIFICATION.maxOutputTokens);
      assert.ok(options.timeoutMs > 0 && options.timeoutMs <= RETRIEVAL_VERIFICATION.deadlineMs);
      throw Object.assign(new Error(), { code: 'UPSTREAM_HTTP_ERROR' });
    },
  });
  await worker.process(chosenAttempt.attempt_id);
  assert.equal(invocations, 1);
  assert.equal((await repository.getAttempt(chosenAttempt.attempt_id)).state, 'fallback_allowed');
  await assert.rejects(() => repository.claimPacketAndReserve(denied), /RETRIEVAL_ATTEMPT_LIMIT/);
  await worker.process(chosenAttempt.attempt_id);
  assert.equal(invocations, 1);

  const finished = await lifecycle.completeRetrieval(retrieval.run_id);
  assert.equal(finished.state, 'completed');
  assert.equal(finished.cleanup_status, 'verified');
  assert.deepEqual(finished.retrieval_usage, { reserved_attempts: 1, authorized_attempts: 1, input_tokens: null, output_tokens: null });
  assert.equal((await lifecycle.completeRetrieval(retrieval.run_id)).cleanup_status, 'verified');
  assert.equal((await repository.createRetrievalRun(openingId)).state, 'completed');
  assert.ok((await Promise.all(gapPackets.map(packet => repository.getPacketBody(packet.packet_id)))).every(body => body === null));
  const newOpening = await repository.createRetrievalRun(crypto.randomUUID());
  assert.notEqual(newOpening.run_id, retrieval.run_id);
  await repository.db.query(`UPDATE runs SET created_at=clock_timestamp()-interval '2 minutes',
    absolute_deadline_at=clock_timestamp()-interval '1 minute',
    effective_expires_at=clock_timestamp()-interval '2 minutes' WHERE run_id=$1`, [newOpening.run_id]);
  const elapsed = await lifecycle.completeRetrieval(newOpening.run_id);
  assert.equal(elapsed.state, 'expired');
  assert.equal(elapsed.cleanup_status, 'verified');
  assert.equal(elapsed.retrieval_usage.reserved_attempts, 0);

  const suites = new GoldenStandardSuiteRepository(repository);
  const suiteId = crypto.randomUUID();
  const config = { build: 'test-build', routingHash: 'test-routing' };
  assert.equal(await suites.start(suiteId, config, ['clear-block', 'clear-warn'], 3), true);
  assert.equal(await suites.start(crypto.randomUUID(), config, ['clear-block'], 1), false, 'Only one suite may run at a time');
  assert.deepEqual((await suites.read(suiteId)).attempts.map(a => [a.ordinal, a.case_id, a.repetition]),
    [[0, 'clear-block', 1], [1, 'clear-warn', 1], [2, 'clear-block', 2], [3, 'clear-warn', 2], [4, 'clear-block', 3], [5, 'clear-warn', 3]]);
  assert.equal(await suites.next(suiteId, 'changed-routing', config.build), null);
  const claims = await Promise.all([suites.next(suiteId, config.routingHash, config.build), suites.next(suiteId, config.routingHash, config.build)]);
  assert.equal(claims.filter(Boolean).length, 1, 'Concurrent Next requests cannot start two paid attempts');
  const first = claims.find(Boolean);
  const compare = { referenceSha256: 'a'.repeat(64), checks: [] };
  const conflictingComparison = { ...compare, checks: [{ matches: false }] };
  assert.equal(await suites.stageComparison(suiteId, first.ordinal, first.run_id, compare), false);
  await repository.db.query("UPDATE runs SET state='ready_for_delivery' WHERE run_id=$1", [first.run_id]);
  assert.equal(await suites.stageComparison(suiteId, first.ordinal, first.run_id, compare), true);
  assert.equal(await suites.stageComparison(suiteId, first.ordinal, first.run_id, compare), true);
  assert.equal(await suites.stageComparison(suiteId, first.ordinal, first.run_id, conflictingComparison), false);
  assert.deepEqual(await suites.deliveryComparison(suiteId, first.ordinal, first.run_id), compare);
  assert.equal((await suites.read(suiteId)).attempts[0].comparison, null, 'Staged results are not published');
  assert.equal(Object.hasOwn((await suites.read(suiteId)).attempts[0], 'pending_comparison'), false);
  assert.equal(await suites.finish(suiteId, first.ordinal, first.run_id, compare), false, 'Cleanup is required before delivery');
  // This test isolates suite transition rules. Other cases above exercise the cleanup worker and lifecycle.
  await repository.db.query("UPDATE runs SET state='completed',cleanup_status='verified' WHERE run_id=$1", [first.run_id]);
  assert.equal(await suites.finish(suiteId, first.ordinal, first.run_id, conflictingComparison), false);
  assert.equal(await suites.finish(suiteId, first.ordinal, first.run_id, compare), true);
  assert.deepEqual(await suites.deliveryComparison(suiteId, first.ordinal, first.run_id), compare);
  assert.equal((await repository.db.query('SELECT pending_comparison FROM golden_standard_attempts WHERE run_id=$1', [first.run_id])).rows[0].pending_comparison, null);
  assert.equal(await suites.review(suiteId, first.ordinal, first.run_id, 'wrong', { diagnosis: 'Supported' }), false);
  assert.equal(await suites.review(suiteId, first.ordinal, first.run_id, compare.referenceSha256, { diagnosis: 'Supported' }), true);
  assert.equal((await suites.read(suiteId)).attempts[0].comparison.usage.calls, 0);
  const second = await suites.next(suiteId, config.routingHash, config.build);
  assert.equal(second.ordinal, 1);
  const failedAttempt = await suites.fail(suiteId, second.ordinal, second.run_id, {
    stage: 'input_download',
    code: 'GOLDEN_STANDARD_BLOB_NOT_FOUND',
    timedOut: false,
  });
  assert.equal(failedAttempt.recorded, true);
  assert.deepEqual(failedAttempt.cleanupRunIds, [second.run_id]);
  const third = await suites.next(suiteId, config.routingHash, config.build);
  assert.equal(third.ordinal, 2);
  await repository.db.query("UPDATE runs SET state='ready_for_delivery' WHERE run_id=$1", [third.run_id]);
  assert.equal(await suites.stageComparison(suiteId, third.ordinal, third.run_id, compare), true);
  assert.deepEqual(await suites.cancel(suiteId), [second.run_id, third.run_id]);
  assert.equal((await repository.getRun(third.run_id)).state, 'deletion_requested');
  assert.equal((await repository.db.query('SELECT pending_comparison FROM golden_standard_attempts WHERE run_id=$1', [third.run_id])).rows[0].pending_comparison, null);
  await lifecycle.transition(second.run_id, 'deletion_requested');
  await lifecycle.transition(third.run_id, 'deletion_requested');
  assert.equal(await suites.next(suiteId, config.routingHash, config.build), null);
  const closed = (await suites.history()).find(suite => suite.suite_id === suiteId);
  assert.equal(closed.state, 'cancelled');
  assert.deepEqual(closed.attempts.map(a => a.state), ['delivered', 'incomplete', 'incomplete', 'queued', 'queued', 'queued']);
  assert.equal(closed.attempts[1].failure.code, 'GOLDEN_STANDARD_BLOB_NOT_FOUND');
  assert.equal(closed.attempts[0].review.dispositions.diagnosis, 'Supported');
  assert.deepEqual(await suites.cancel(suiteId), []);
  const recovery = new GapRecoveryRepository(repository.db);
  const gapSnapshot = { schemaVersion: 1, acquisition: 'interrupted', openingOutcome: null, domains: [{
    domain: 'C', triggers: 1, candidates: 2, aiMatches: null, fallbackMatches: null,
    aiAdmitted: 0, fallbackAdmitted: 0, outcome: 'interrupted', targetedCriteria: ['maturity.C2'],
  }] };
  const ordinary = await repository.createRun();
  assert.equal(await recovery.record(ordinary.run_id, gapSnapshot, null), true);
  assert.equal(await recovery.record(ordinary.run_id, gapSnapshot, null), true, 'Recovery snapshot retry is idempotent');
  assert.equal(await recovery.record(ordinary.run_id, { ...gapSnapshot, domains: [{ ...gapSnapshot.domains[0], candidates: 3 }] }, null), false);
  assert.equal(await recovery.record(ordinary.run_id, { ...gapSnapshot, openingOutcome: 'unverified' }, null), false);
  assert.equal(await recovery.record(retrieval.run_id, { ...gapSnapshot, openingOutcome: 'unverified' }, null), true);
  assert.equal(await recovery.record(second.run_id, gapSnapshot, null), true, 'Failed Golden attempts retain recovery after cleanup');
  const byId = async (cohort, id) => (await recovery.history(cohort)).runs.find(row => row.run_id === id);
  assert.deepEqual((await byId('assessment', ordinary.run_id)).snapshot.domains[0].targetedCriteria, []);
  assert.equal((await byId('opening', retrieval.run_id)).snapshot.openingOutcome, 'unverified');
  assert.deepEqual((await byId('golden', second.run_id)).snapshot.domains[0].targetedCriteria, ['maturity.C2']);
  assert.equal(await byId('assessment', second.run_id), undefined);
  await repository.db.query("UPDATE runs SET state='failed', metadata_expires_at=clock_timestamp()-interval '1 day' WHERE run_id=$1", [ordinary.run_id]);
  assert.equal(await byId('assessment', ordinary.run_id), undefined);
  await repository.pruneMetadata();
  assert.equal((await repository.db.query('SELECT 1 FROM run_gap_recovery WHERE run_id=$1', [ordinary.run_id])).rowCount, 0);
  await repository.db.query('DELETE FROM golden_standard_suites WHERE suite_id=$1', [suiteId]);

  console.log('infrastructure integration tests passed');
} finally {
  await infrastructure.close();
}
