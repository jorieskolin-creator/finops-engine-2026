const historyPageSize = 50;

export class GapRecoveryRepository {
  constructor(db) {
    this.db = db;
  }

  async record(runId, snapshot, build) {
    const { rowCount } = await this.db.query(`
      INSERT INTO run_gap_recovery(run_id, engine_build, snapshot)
      SELECT r.run_id, $3, CASE
        WHEN r.retrieval_opening_id IS NOT NULL OR a.run_id IS NOT NULL THEN $2::jsonb
        ELSE jsonb_set($2::jsonb, '{domains}', (
          SELECT jsonb_agg(jsonb_set(domain, '{targetedCriteria}', '[]'::jsonb) ORDER BY domain->>'domain')
          FROM jsonb_array_elements($2::jsonb->'domains') AS item(domain)
        ))
      END
      FROM runs r LEFT JOIN golden_standard_attempts a ON a.run_id=r.run_id
      WHERE r.run_id=$1 AND r.metadata_expires_at > clock_timestamp()
        AND (r.state NOT IN ('deletion_requested', 'deleted') OR a.state='incomplete')
        AND (r.retrieval_opening_id IS NOT NULL OR $2::jsonb->>'openingOutcome' IS NULL)
      ON CONFLICT (run_id) DO UPDATE SET snapshot=run_gap_recovery.snapshot
      WHERE run_gap_recovery.snapshot=EXCLUDED.snapshot
      RETURNING run_id`, [runId, snapshot, build]);
    return rowCount === 1;
  }

  async history(cohort, before = null) {
    const { rows } = await this.db.query(`
      SELECT r.run_id, r.created_at, r.state, g.snapshot, g.engine_build,
        CASE WHEN a.run_id IS NOT NULL THEN jsonb_build_object(
          'caseId', a.case_id, 'configuration', s.configuration,
          'referenceSha', a.comparison->>'referenceSha256',
          'referenceApproved', a.comparison->'referenceApproved',
          'kbHash', a.comparison->>'kbHash',
          'models', a.comparison#>'{usage,models}',
          'missing', a.comparison#>'{referenceComparison,criteria,missing}',
          'verified', a.comparison->'gapRecovery'
        ) END AS golden
      FROM runs r LEFT JOIN run_gap_recovery g ON g.run_id=r.run_id
        LEFT JOIN golden_standard_attempts a ON a.run_id=r.run_id
        LEFT JOIN golden_standard_suites s ON s.suite_id=a.suite_id
      WHERE (CASE WHEN r.retrieval_opening_id IS NOT NULL THEN 'opening'
        WHEN a.run_id IS NOT NULL THEN 'golden' ELSE 'assessment' END) = $1
        AND r.metadata_expires_at > clock_timestamp()
        AND (r.state NOT IN ('deletion_requested', 'deleted') OR a.state='incomplete')
        AND ($2::uuid IS NULL OR (r.created_at, r.run_id) < (
          SELECT created_at, run_id FROM runs WHERE run_id=$2
        ))
      ORDER BY r.created_at DESC, r.run_id DESC LIMIT $3`, [cohort, before, historyPageSize + 1]);
    const runs = rows.slice(0, historyPageSize);
    return { runs, nextCursor: rows.length > historyPageSize ? runs.at(-1).run_id : null };
  }
}
