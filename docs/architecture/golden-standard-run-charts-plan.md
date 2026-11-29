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

### Reference-card format

Keep the existing card approval and package manifest. Publish a new private reference-card version and update its SHA-256 pin in `lib/goldenStandardCases.js` when the case owner approves the new expectations. Existing cards can omit `monitoring_expectations` and continue to support the original checks.

The following values illustrate the format. The case owner supplies the actual expected criteria and thresholds.

```json
{
  "schemaVersion": 1,
  "criteria": {
    "required": ["maturity.A1"],
    "permitted": ["maturity.A2"],
    "expectedUnassessed": ["antipattern.F5"]
  },
  "gauges": [
    { "metric": "adjustedMaturity", "domain": "all", "min": 55, "max": 65 },
    { "metric": "assessmentResolution", "domain": "F", "min": 20, "max": 30 }
  ]
}
```

Place that object under `monitoring_expectations`. Set `criteria` to `null` if there is no criterion expectation. Leave `gauges` empty if there are no gauge ranges. The lists are disjoint. A resolved ID outside all three lists is reported as outside the reference coverage. The bounds are inclusive. To specify an exact gauge target, set `min` and `max` to the same value.

Supported gauge IDs are `corroboratedMaturity`, `observedMaturity`, `adjustedMaturity`, `assessmentResolution`, `criterionEvidenceDensity` and `antipatternBurden`. Anti-pattern burden is available for the whole assessment. The remaining gauges support domains A–F as well. Gauge differences are signed percentage points to the nearest range boundary, with zero for an observation inside the range. These ranges express reference tolerances.

Numeric facts continue to use each case card’s `facts[].local_numeric_expectation`. The application attaches reviewed fact IDs and field keys, domains, precision, and the input-calculation source. The delivered-report judgment is loaded by fact ID, and the run detail provides the stored excerpts for inspection. Criterion and gauge observations are derived from the final-report checkpoint. Historical attempts retain their original reference identity and comparison data.

## 3. Monitor AI Gap Analyzer recovery

Implement in two tasks. The counter contract can be started independently of reference-card approval. Verified criterion recovery depends on criterion-level comparison in increment 2.

1. Capture versioned per-run, per-domain counts for analyzer triggers, AI and local-fallback admissions, and terminal outcome. Count unique newly admitted chunks within each domain. Persist the counters at acquisition for completed or failed attempts so they survive transient checkpoint cleanup. Apply the applicable retention policy to counts and approved metadata.
2. Add per-domain recovery trends with trigger and admission denominators. Give the opening fixture, full Golden Standard attempts and normal assessments distinct views. Link verified recovery to targeted criterion IDs when provenance supports it, and flag a required recovery miss and flag three comparable Golden runs that repeatedly depend on recovery for the same criterion. Use ordinary assessments to track recovery volume and yield by domain.

Accept when AI success, fallback-only recovery, a triggered attempt with zero gain, a verified zero-trigger domain, and unavailable telemetry remain distinguishable. Validate that candidate counts are distinct from admitted chunks and that the monitoring payload contains no customer evidence or model query text.

### Recovery history

Open **Golden Standard → View run charts → AI Gap Analyzer recovery**. Start with the full Golden Standard cohort and select a case or domain. The opening retrieval check and normal assessments have their own selectable histories.

The measurement is captured after the acquisition checks and before domain analysis. A trigger is one analyzer invocation for a domain. New chunks are counted once per domain after admission. Candidate matches appear in the run detail. If acquisition rejects the packet, recovered chunks do not count as admitted. Interrupted and historical attempts with missing data show unavailable observations. A confirmed no-trigger outcome records zero.

PostgreSQL records the snapshot against the run ID and returns an existing identical snapshot on retry. Recovery counters follow the 90-day run metadata retention policy and survive transient checkpoint cleanup. Normal assessments retain domain counts and outcomes. Golden Standards and the opening fixture can retain catalog criterion IDs. Customer text, search terms, filenames and chunk IDs are excluded from the recovery snapshot.

On a Golden Standard run, a verified recovery link requires a resolved targeted criterion and a supported final evidence path citing the newly admitted chunk. Three comparable runs with the same linked criterion generate a keyword review signal. Comparison uses the case, reference hash, build, routing, observed models, mode and knowledge base. A required criterion still missing after targeted retrieval draws attention when its reference is approved. The opening fixture also flags a missed required recovery.
