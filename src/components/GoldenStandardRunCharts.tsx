import { useEffect, useRef, useState } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Surface, Symbols, Tooltip, XAxis, YAxis } from 'recharts';
import { caseIds, caseNames, gaugeNames, loadChartHistory, type ChartHistoryPage, type CaseId, type GaugeMetric, type Selection } from '../monitoring/goldenStandardSuite';
import { availableChartFacts, chartDensity, chartDomains, chartFact, chartGauge, chartGate, chartGates, criterionChanges, runChartRows, type ChartDomain } from '../monitoring/goldenStandardRunCharts';

import { GapRecoveryCharts } from './GapRecoveryCharts';
import { GoldenStandardReportEvidence } from './GoldenStandardReportEvidence';

type Marker = { color: string; shape: 'circle' | 'diamond' | 'square' | 'triangle' | 'cross' };
const caseMarkers: Record<CaseId, Marker> = {
  'clear-block': { color: '#a92549', shape: 'square' },
  'near-block-conditional-go': { color: '#8a5100', shape: 'triangle' },
  'clear-warn': { color: '#63399b', shape: 'diamond' },
  'near-warn-conditional-go': { color: '#075d9f', shape: 'cross' },
  'clear-go': { color: '#006451', shape: 'circle' },
};
const approvedMatch: Marker = { color: '#006451', shape: 'circle' };
const approvedMismatch: Marker = { color: '#a92549', shape: 'diamond' };
const candidateComparison: Marker = { color: '#52596b', shape: 'triangle' };
const gateCells = 'border border-finops-line px-2 py-1.5 text-center';
type PlotPoint = { run: number; value: number; key: string };
type Series = Marker & { name: string; points: PlotPoint[] };

function RunPlot({ title, series, runCount, onSelect, density = false, observedGauge = false }: {
  title: string; series: Series[]; runCount: number; onSelect: (key: string) => void; density?: boolean; observedGauge?: boolean;
}) {
  return (
    <div className="min-w-0">
      <ul aria-label={`${title} legend`} className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {series.map(({ name, color, shape }) => <li key={name} className="flex min-w-0 items-center gap-1.5">
          <Surface width={18} height={18} className="shrink-0" aria-hidden="true">
            <Symbols type={shape} cx={9} cy={9} size={75} fill={color} />
          </Surface>
          <span>{name}</span>
        </li>)}
      </ul>
      <div role="img" aria-label={title} className="h-64 min-w-0">
        <ResponsiveContainer>
          <ScatterChart margin={{ top: 10, right: 12, bottom: 18, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis type="number" dataKey="run" name="Run" allowDecimals={false} domain={[1, Math.max(2, runCount)]}
              label={{ value: 'Run sequence', position: 'insideBottom', offset: -8 }} />
            <YAxis type="number" dataKey="value" name={density ? 'Density (%)' : observedGauge ? 'Observed (%)' : 'Difference'}
              domain={density || observedGauge ? [0, 100] : ['auto', 'auto']} width={50} />
            <Tooltip />
            {!density && !observedGauge && <ReferenceLine y={0} stroke="#56635b" strokeDasharray="4 4" ifOverflow="extendDomain" />}
            {series.map(item => <Scatter key={item.name} name={item.name} data={item.points}
              fill={item.color} shape={item.shape} isAnimationActive={false} cursor="pointer"
              onClick={(point: { payload: PlotPoint }) => onSelect(point.payload.key)} />)}
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function RunCharts() {
  const [page, setPage] = useState<ChartHistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [caseFilter, setCaseFilter] = useState<Selection>('all');
  const [domain, setDomain] = useState<ChartDomain | 'all'>('all');
  const [selectedFact, setSelectedFact] = useState('');
  const [gaugeMetric, setGaugeMetric] = useState<GaugeMetric>('adjustedMaturity');
  const [gaugeView, setGaugeView] = useState<'difference' | 'observed'>('difference');
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const detailPanel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selectedRun) detailPanel.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedRun]);

  useEffect(() => {
    let current = true;
    void loadChartHistory().then(result => { if (current) setPage(result); })
      .catch(() => { if (current) setError(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [refresh]);

  async function loadEarlier() {
    if (loading || !page?.nextCursor) return;
    setLoading(true);
    setError(false);
    try {
      const older = await loadChartHistory(page.nextCursor);
      setPage({ suites: [...page.suites, ...older.suites], nextCursor: older.nextCursor });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  const rows = runChartRows(page?.suites ?? []).filter(row => caseFilter === 'all' || row.attempt.case_id === caseFilter);
  const factNames = [...new Set(rows.flatMap(({ attempt }) => availableChartFacts(attempt, domain)))];
  const factName = factNames.includes(selectedFact) ? selectedFact : factNames[0];
  const points = rows.map((row, i) => ({
    ...row, run: i + 1, density: chartDensity(row.attempt, domain), fact: factName && availableChartFacts(row.attempt, domain).includes(factName) ? chartFact(row.attempt, factName) : null,
    gauge: chartGauge(row.attempt, domain, gaugeMetric),
    criteria: criterionChanges(row.attempt, domain),
    approved: row.attempt.comparison?.referenceApproved === true,
    gate: chartGate(row.attempt),
  }));
  const densitySeries = caseIds.map(id => ({
    name: caseNames[id],
    ...caseMarkers[id],
    points: points.flatMap(p => p.attempt.case_id === id && p.density ? [{ run: p.run, value: p.density.percent, key: p.key }] : []),
  })).filter(series => series.points.length);
  const factCategories = [
    { name: 'Approved match', ...approvedMatch, match: true },
    { name: 'Approved mismatch', ...approvedMismatch, match: false },
    { name: 'Candidate comparison', ...candidateComparison, match: null },
  ];
  const factSeries = factCategories.map(({ match, ...style }) => ({
    ...style,
    points: points.flatMap(p => p.fact && (p.approved ? p.fact.matches : null) === match && p.fact.difference !== null
      ? [{ run: p.run, value: p.fact.difference, key: p.key }] : []),
  })).filter(series => series.points.length);
  const approvedGaugeCount = points.filter(p => p.approved && p.gauge?.expected).length;
  const showGaugeDifference = gaugeView === 'difference' && approvedGaugeCount > 0;
  const gaugeSeries: Series[] = [];
  for (const p of points) {
    const gaugeValue = showGaugeDifference
      ? (p.approved ? p.gauge?.difference : null) : p.gauge?.observed;
    if (gaugeValue == null) continue;
    const differs = showGaugeDifference && p.gauge?.matches === false;
    const name = showGaugeDifference ? (differs ? 'Outside approved range' : 'Within approved range') : caseNames[p.attempt.case_id];
    const series = gaugeSeries.find(item => item.name === name);
    const point = { run: p.run, value: gaugeValue, key: p.key };
    if (series) series.points.push(point);
    else {
      const marker = showGaugeDifference ? (differs ? approvedMismatch : approvedMatch) : caseMarkers[p.attempt.case_id];
      gaugeSeries.push({ name, ...marker, points: [point] });
    }
  }
  const approvedGates = points.flatMap(p => p.gate?.approved ? [p.gate] : []);
  const critical = points.filter(p => p.attempt.comparison?.referenceApproved
    && (p.attempt.comparison.falseGoOnExpectedBlock || (p.gate?.expected === 'BLOCK' && p.gate.observed === 'GO')));
  const detail = points.find(p => p.key === selectedRun);
  const delivered = points.filter(p => p.attempt.state === 'delivered').length;
  const incomplete = points.filter(p => p.attempt.state === 'incomplete').length;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-0 gap-1">Golden Sample
          <select className="finops-field" value={caseFilter} onChange={event => setCaseFilter(event.currentTarget.value as Selection)}>
            <option value="all">All five cases</option>
            {caseIds.map(id => <option key={id} value={id}>{caseNames[id]}</option>)}
          </select>
        </label>
        <label className="grid gap-1">Domain
          <select className="finops-field" value={domain} onChange={event => setDomain(event.currentTarget.value as ChartDomain | 'all')}>
            <option value="all">All domains</option>
            {chartDomains.map(id => <option key={id} value={id}>Domain {id}</option>)}
          </select>
        </label>
        {page?.nextCursor && <button className="finops-button" type="button" disabled={loading} onClick={() => void loadEarlier()}>
          Load earlier suites
        </button>}
        {error && !page && <button className="finops-button" type="button" onClick={() => {
          setError(false); setLoading(true); setRefresh(value => value + 1);
        }}>Retry</button>}
      </div>
      <div role="status" className="text-sm text-finops-muted">
        {loading && <p>Loading stored runs…</p>}
        {error && <p>The requested history could not be loaded.</p>}
        {page && <p>{page.suites.length} suites loaded · {delivered} delivered · {incomplete} incomplete</p>}
      </div>
      {page && points.length === 0 && <p>No runs for this selection in the loaded history.</p>}
      {points.length > 0 && <>
        <section aria-labelledby="chart-density-title">
          <h3 id="chart-density-title" className="text-lg font-bold">Criterion Evidence Density</h3>
          <p className="mb-2 text-sm text-finops-muted">Each point is a delivered attempt. {domain === 'all' ? '60 criteria overall.' : '10 criteria in the selected domain.'} Use the run table for exact counts and configuration.</p>
          {densitySeries.length ? <RunPlot title="Criterion evidence density by run" series={densitySeries} runCount={points.length} onSelect={setSelectedRun} density />
            : <p>Density is unavailable for the selected runs.</p>}
        </section>
        <section aria-labelledby="chart-facts-title">
          <h3 id="chart-facts-title" className="text-lg font-bold">Expected versus observed input calculations</h3>
          <p className="mb-2 text-sm text-finops-muted">Observed minus expected, in the unit of the selected fact. Review the stored comparison when a point differs.</p>
          {factName ? <>
            <label className="mb-2 grid max-w-md gap-1">Fact
              <select className="finops-field" value={factName} onChange={event => setSelectedFact(event.currentTarget.value)}>
                {factNames.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            {factSeries.length ? <RunPlot title={`Observed minus expected for ${factName}`} series={factSeries} runCount={points.length} onSelect={setSelectedRun} />
              : <p>The selected fact has no paired numeric observations.</p>}
          </> : <p>No stored numeric comparisons for this selection.</p>}
        </section>
        <section aria-labelledby="chart-gauges-title">
          <h3 id="chart-gauges-title" className="text-lg font-bold">Expected versus observed gauges</h3>
          <div className="my-2 flex flex-wrap gap-3">
            <label className="grid gap-1">Gauge
              <select className="finops-field" value={gaugeMetric} onChange={event => setGaugeMetric(event.currentTarget.value as GaugeMetric)}>
                {Object.entries(gaugeNames).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            {approvedGaugeCount > 0 && <label className="grid gap-1">Show
              <select className="finops-field" value={gaugeView} onChange={event => setGaugeView(event.currentTarget.value as 'difference' | 'observed')}>
                <option value="difference">Difference from approved range</option>
                <option value="observed">Observed values</option>
              </select>
            </label>}
          </div>
          <p className="mb-2 text-sm text-finops-muted">{showGaugeDifference
            ? 'Difference in percentage points. Zero is within the approved range for that run’s reference. A diamond marks a breach.'
            : approvedGaugeCount === 0 ? 'Showing observed values. This selection has no approved range for the chosen gauge.'
              : 'Observed gauge values for the selected runs.'}</p>
          {gaugeSeries.length ? <RunPlot title={gaugeNames[gaugeMetric]} series={gaugeSeries} runCount={points.length}
            onSelect={setSelectedRun} observedGauge={!showGaugeDifference} />
            : <p>No gauge values are available for this selection.</p>}
        </section>
        <section aria-labelledby="chart-gates-title">
          <h3 id="chart-gates-title" className="text-lg font-bold">Quality Gate agreement</h3>
          <p className="mb-2 text-sm text-finops-muted">{approvedGates.filter(g => g.expected === g.observed).length} of {approvedGates.length} evaluable approved comparisons matched. Gates apply to the whole assessment.</p>
          {critical.length > 0 && <p role="alert" className="mb-2 font-semibold text-rose-800">
            GO was issued despite an approved expected BLOCK on {critical.map(p => `run ${p.run}`).join(', ')}.
          </p>}
          {approvedGates.length > 0 && <table className="text-sm">
            <caption className="sr-only">Expected gate by observed gate</caption>
            <thead><tr><th scope="col" className={gateCells}>Expected ↓ Observed →</th>
              {chartGates.map(gate => <th key={gate} scope="col" className={gateCells}>{gate}</th>)}</tr></thead>
            <tbody>{chartGates.map(expected => <tr key={expected}>
              <th scope="row" className={gateCells}>{expected}</th>
              {chartGates.map(observed => {
                const count = approvedGates.filter(gate => gate.expected === expected && gate.observed === observed).length;
                return <td key={observed} className={`${gateCells} ${count > 0 ? (expected === observed ? 'bg-finops-sage' : 'bg-rose-100 font-bold text-rose-800') : ''}`}>{count}</td>;
              })}
            </tr>)}</tbody>
          </table>}
        </section>
        <section aria-labelledby="chart-rows-title">
          <h3 id="chart-rows-title" className="text-lg font-bold">Stored attempts</h3>
          {detail && <div ref={detailPanel} className="my-2 space-y-1 rounded-lg border border-finops-line bg-finops-soft p-3 text-sm break-words" aria-live="polite">
            <p className="font-semibold">Run {detail.run} · {caseNames[detail.attempt.case_id]}</p>
            <p>Run ID {detail.attempt.run_id ?? 'Unassigned'} · Suite {detail.suite.suite_id} · Repetition {detail.attempt.repetition}</p>
            <p>Build {detail.suite.configuration.build ?? 'Unidentified'} · {detail.suite.configuration.routingLabel} · {detail.suite.configuration.deepMode ? 'Deep' : 'Standard'}</p>
            <p>Routing {detail.suite.configuration.routingHash} · Package {detail.suite.configuration.packageVersion}</p>
            {detail.attempt.comparison && <p>Reference {detail.attempt.comparison.referenceVersion} · {detail.attempt.comparison.referenceSha256} · {detail.attempt.comparison.referenceApproved ? 'Approved' : 'Approval pending'}</p>}
            {detail.attempt.comparison?.kbHash && <p>Knowledge base {detail.attempt.comparison.kbHash}</p>}
            {!!detail.attempt.comparison?.usage?.models.length && <p>Models {detail.attempt.comparison.usage.models.join(', ')}</p>}
            <p>Resolved criteria {(detail.density?.resolved?.join(', ') || (detail.density?.resolved ? 'None' : 'Unavailable for this view'))}</p>
            {detail.fact && <p>{factName} · Expected {detail.fact.expected ?? 'Unavailable'} · Observed {detail.fact.observed ?? 'Unavailable'}
              {detail.fact.unit && ` · ${detail.fact.unit} · ${detail.fact.precision} decimal places`}
              {' · Input calculation'}{detail.fact.review && ` · Delivered report review: ${detail.fact.review}`}
            </p>}
            {detail.gauge && <p>{gaugeNames[gaugeMetric]} · Observed {detail.gauge.observed ?? 'Unavailable'}
              {detail.gauge.expected && ` · Expected ${detail.gauge.expected.min}–${detail.gauge.expected.max} (${detail.attempt.comparison?.referenceApproved ? 'approved' : 'candidate'})`}
            </p>}
            {detail.criteria && <div>
              <p className="font-semibold">Criterion comparison · {detail.attempt.comparison?.referenceApproved ? 'Approved reference' : 'Candidate reference'}</p>
              <p>Missing required criteria · {detail.criteria.missing?.join(', ') || (detail.criteria.missing ? 'None' : 'Unavailable')}</p>
              <p>Unexpectedly resolved criteria · {detail.criteria.unexpected?.join(', ') || (detail.criteria.unexpected ? 'None' : 'Unavailable')}</p>
              {!!detail.criteria.unclassified?.length && <p>Resolved without reference coverage · {detail.criteria.unclassified.join(', ')}</p>}
            </div>}
            {detail.attempt.state === 'delivered' && <GoldenStandardReportEvidence key={detail.key}
              suiteId={detail.suite.suite_id} ordinal={detail.attempt.ordinal} />}
            {detail.attempt.comparison?.observedDecisions?.planningDecision && <p>Planning decision {detail.attempt.comparison.observedDecisions.planningDecision}</p>}
            {detail.gate && <p>Quality Gate · Expected {detail.gate.expected} · Observed {detail.gate.observed} · {detail.gate.approved ? 'Approved' : 'Approval pending'}</p>}
          </div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr>{['Run', 'Case', 'Started', 'Status', 'Density', 'Fact difference', 'Gauge', 'Criterion differences'].map(label => <th className="p-2" scope="col" key={label}>{label}</th>)}</tr></thead>
              <tbody>{[...points].reverse().map(p => <tr key={p.key} className="border-t border-finops-line">
                <td className="p-2"><button type="button" className="font-semibold text-finops-forest underline"
                  aria-pressed={p.key === selectedRun} onClick={() => setSelectedRun(p.key === selectedRun ? null : p.key)}>{p.run}</button></td>
                <td className="p-2">{caseNames[p.attempt.case_id]}</td>
                <td className="p-2">{p.attempt.started_at ? new Date(p.attempt.started_at).toLocaleString() : '—'}</td>
                <td className="p-2">{p.suite.state === 'cancelled' && p.attempt.state === 'queued' ? 'Skipped' : p.attempt.state}
                  {p.attempt.failure && ` · ${p.attempt.failure.timedOut ? 'Timed out' : p.attempt.failure.stage} (${p.attempt.failure.code})`}</td>
                <td className="p-2">{p.density ? `${p.density.count}/${p.density.denominator} · ${p.density.percent}%` : 'Unavailable'}</td>
                <td className={`p-2 ${p.approved && p.fact?.matches === false ? 'font-semibold text-rose-800' : ''}`}>
                  {p.fact?.difference ?? 'Unavailable'}{p.fact?.difference != null && (p.approved ? (p.fact.matches === false ? ' · Differs' : '') : ' · Candidate')}
                </td>
                <td className={`p-2 ${p.gauge?.matches === false && p.approved ? 'font-semibold text-rose-800' : ''}`}>
                  {p.gauge?.observed == null ? 'Unavailable' : `${p.gauge.observed}%`}
                  {p.gauge?.expected && (p.approved
                    ? (p.gauge.matches === false ? ` · ${p.gauge.difference} pp outside range` : '')
                    : ' · Candidate range')}
                </td>
                <td className={`p-2 ${p.approved && (p.criteria?.missing?.length || p.criteria?.unexpected?.length) ? 'font-semibold text-rose-800' : ''}`}>
                  {p.criteria?.missing && p.criteria.unexpected
                    ? `${p.criteria.missing.length} missing · ${p.criteria.unexpected.length} unexpected${p.approved ? '' : ' · Candidate'}`
                    : 'Unavailable'}
                </td>
              </tr>)}</tbody>
            </table>
          </div>
        </section>
      </>}
    </div>
  );
}

export function GoldenStandardRunCharts() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'results' | 'recovery'>('results');

  return <>
    <button type="button" className="finops-button" onClick={() => {
      dialog.current?.showModal();
      setOpen(true);
    }}>View run charts</button>
    <dialog ref={dialog} aria-labelledby="golden-run-charts-title" onClose={() => setOpen(false)}
      className="max-h-[92vh] w-[min(94vw,64rem)] overflow-y-auto rounded-2xl bg-finops-surface p-0 text-finops-ink backdrop:bg-black/50">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-finops-line bg-finops-surface p-4 sm:px-6">
        <h2 id="golden-run-charts-title" className="text-xl font-bold">Golden Standard run charts</h2>
        <form method="dialog"><button className="finops-button" type="submit">Close</button></form>
      </header>
      {open && <>
        <nav aria-label="Monitoring views" className="flex flex-wrap gap-2 px-4 pt-4 sm:px-6">
          <button type="button" className={view === 'results' ? 'finops-primary' : 'finops-button'}
            aria-pressed={view === 'results'} onClick={() => setView('results')}>Assessment results</button>
          <button type="button" className={view === 'recovery' ? 'finops-primary' : 'finops-button'}
            aria-pressed={view === 'recovery'} onClick={() => setView('recovery')}>AI Gap Analyzer recovery</button>
        </nav>
        {view === 'results' ? <RunCharts /> : <GapRecoveryCharts />}
      </>}
    </dialog>
  </>;
}
