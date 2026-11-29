# Golden Standard run charts

Add a read-only view next to the existing Golden Standard run history. Show individual attempts, with the case, domain, run identity and configuration needed to interpret each point.

## 1. Chart the stored Golden Standard history

- Add a session-protected, paginated read of the stored suite attempts. Use the existing PostgreSQL records and return the compact comparison and failure metadata.
- Default to all five cases and overall criterion density. Show resolved counts out of 60 overall and out of 10 for an individual domain. Recover domain counts only when the stored criterion IDs reconcile with the overall count.
- Plot the numeric input checks already stored, using a separate scale per fact. Show observed minus expected and retain the original values and match status. Keep missing values visible in the attempt table.
- Show gate agreement for approved reference checks and highlight an approved expected BLOCK that produced GO. Preserve candidate references and incomplete attempts in the run details.
- Accept when a stored attempt can be traced from the chart to its run ID, reference and configuration, and the same filters work across older pages. Confirm that legacy attempts without detailed criterion IDs and unavailable measures are visible.

## 2. Extend the approved references and comparisons

Depends on the history view and approved, versioned expectations from the reference owner. Implement in two tasks.

1. Extend the reference contract with stable fact IDs, domain, unit, precision, and observation source. Define required, permitted and expected-unassessed criteria, plus gauge targets or ranges per applicable case and domain. Bind new comparisons to the reference version and hash.
2. Add gauge differences, missing and unexpectedly resolved criteria, and delivered-report fact review. Show the underlying calculation and what the report actually said. Label observations with no approved expectation as such.

Use exact agreement for deterministic checks at documented precision. Flag a density count outside its approved range and surface criterion changes even when the total is unchanged. Mark provisional gauge tolerances as such. For a defined 0–100 gauge with an approved point target, start evaluation with a proposed ±5-point review band until case-specific tolerances are agreed. Investigate a one-criterion change against a frozen comparable density run where an approved range is pending. Escalate any approved expected BLOCK that produces GO and any confirmed critical forbidden claim.

Use about 25 comparable completed observations per case and configuration as an initial calibration milestone for continuous measures. Check stability before freezing individuals-chart limits from successive moving ranges. Record reference, build, model routing, knowledge base and analysis-mode changes. Keep domain counts and rare critical errors visible as discrete events.

Accept when a missing required criterion and an unexpected criterion are both visible in a run whose total count stayed the same, and when candidate or missing expectations cannot be counted as approved matches.

## 3. Monitor AI Gap Analyzer recovery

Implement in two tasks. The counter contract can be started independently of reference-card approval. Verified criterion recovery depends on criterion-level comparison in increment 2.

1. Capture versioned per-run, per-domain counts for analyzer triggers, AI and local-fallback admissions, and terminal outcome. Count unique newly admitted chunks within each domain. Persist the counters at acquisition for completed or failed attempts so they survive transient checkpoint cleanup. Apply the applicable retention policy to counts and approved metadata.
2. Add per-domain recovery trends with trigger and admission denominators. Give the opening fixture, full Golden Standard attempts and normal assessments distinct views. Link verified recovery to targeted criterion IDs when provenance supports it, and flag a required recovery miss and flag three comparable Golden runs that repeatedly depend on recovery for the same criterion. Use ordinary assessments to track recovery volume and yield by domain.

Accept when AI success, fallback-only recovery, a triggered attempt with zero gain, a verified zero-trigger domain, and unavailable telemetry remain distinguishable. Validate that candidate counts are distinct from admitted chunks and that the monitoring payload contains no customer evidence or model query text.
