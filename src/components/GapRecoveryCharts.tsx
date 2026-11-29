import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DomainId } from '../types';
import { caseIds, caseNames, type Selection } from '../monitoring/goldenStandardSuite';
import { domainRecovery, loadGapRecovery, recoveryDomains, repeatedRecoveries, type RecoveryCohort, type RecoveryPage } from '../monitoring/gapRecovery';

const outcomes = {
  not_triggered: 'No analyzer trigger',
  ai_recovery: 'AI recovery',
  fallback_recovery: 'Local fallback recovery',
  no_gain: 'Triggered with zero gain',
  planner_unavailable: 'Planner unavailable',
  rejected: 'Acquisition rejected',
  interrupted: 'Acquisition interrupted',
};
const openingOutcomes = {
  ai_recovered: 'Required fixture evidence recovered by AI',
  fallback_recovered: 'Required fixture evidence recovered by local fallback',
  required_miss: 'Required fixture recovery missed',
  unverified: 'Fixture recovery unverified',
};

export function GapRecoveryCharts() {
  const [cohort, setCohort] = useState<RecoveryCohort>('golden');
  return <div className="space-y-4 p-4 sm:p-6">
    <label className="grid max-w-xs gap-1">Run population
      <select className="finops-field" value={cohort} onChange={event => setCohort(event.currentTarget.value as RecoveryCohort)}>
        <option value="golden">Full Golden Standard assessments</option>
        <option value="opening">Opening retrieval checks</option>
        <option value="assessment">Normal assessments</option>
      </select>
    </label>
    <RecoveryHistory key={cohort} cohort={cohort} />
  </div>;
}

function RecoveryHistory({ cohort }: { cohort: RecoveryCohort }) {
  const [page, setPage] = useState<RecoveryPage | null>(null);
  const [domain, setDomain] = useState<DomainId | 'all'>('all');
  const [caseId, setCaseId] = useState<Selection>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    void loadGapRecovery(cohort).then(result => { if (active) setPage(result); })
      .catch(() => { if (active) setError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [cohort, refresh]);

  async function earlier() {
    if (loading || !page?.nextCursor) return;
    setError(false);
    setLoading(true);
    try {
      const next = await loadGapRecovery(cohort, page.nextCursor);
      setPage({ runs: [...page.runs, ...next.runs], nextCursor: next.nextCursor });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  const runs = (page?.runs ?? []).filter(run => caseId === 'all' || run.golden?.caseId === caseId);
  const points = [...runs].reverse().map((run, index) => ({ ...domainRecovery(run, domain), run, sequence: index + 1 }));
  const knownTriggers = points.filter(row => row.triggers !== null);
  const triggered = knownTriggers.filter(row => Number(row.triggers) > 0);
  const withKnownAdmissions = triggered.filter(row => row.ai !== null && row.fallback !== null);
  const aiRecovery = withKnownAdmissions.filter(row => Number(row.ai) > 0);
  const anyRecovery = withKnownAdmissions.filter(row => Number(row.ai) + Number(row.fallback) > 0);
  const repeat = repeatedRecoveries(runs, domain);
  const detail = points.find(row => row.run.run_id === selected);

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1">Domain
        <select className="finops-field" value={domain} onChange={event => setDomain(event.currentTarget.value as DomainId | 'all')}>
          <option value="all">All domains</option>
          {recoveryDomains.map(id => <option key={id} value={id}>Domain {id}</option>)}
        </select>
      </label>
      {cohort === 'golden' && <label className="grid gap-1">Golden Sample
        <select className="finops-field" value={caseId} onChange={event => setCaseId(event.currentTarget.value as Selection)}>
          <option value="all">All five cases</option>
          {caseIds.map(id => <option key={id} value={id}>{caseNames[id]}</option>)}
        </select>
      </label>}
      {page?.nextCursor && <button type="button" className="finops-button" disabled={loading} onClick={() => void earlier()}>Load earlier runs</button>}
      {error && !page && <button type="button" className="finops-button" onClick={() => {
        setError(false); setLoading(true); setRefresh(value => value + 1);
      }}>Retry</button>}
    </div>
    <div role="status" className="space-y-1 text-sm text-finops-muted">
      {loading && <p>Loading recovery records…</p>}
      {error && <p>The requested recovery history could not be loaded.</p>}
      {page && points.length === 0 && <p>No runs for this selection in the retained history.</p>}
      {points.length > 0 && <>
        <p>{triggered.length} of {knownTriggers.length} runs with known trigger counts used the analyzer · {points.length - knownTriggers.length} with unavailable trigger counts.</p>
        <p>{aiRecovery.length} of {withKnownAdmissions.length} triggered runs with known admissions recovered evidence through AI · {anyRecovery.length} recovered evidence through AI or local fallback.</p>
      </>}
    </div>
    {points.length > 0 && <>
      <div className="grid gap-4 lg:grid-cols-2">
        <section>
          <h3 className="font-bold">Analyzer triggers per run</h3>
          <div className="h-52" role="img" aria-label="Analyzer triggers by run">
            <ResponsiveContainer><BarChart data={points} margin={{ top: 10, right: 8, left: -24, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="sequence" /><YAxis allowDecimals={false} />
              <Tooltip labelFormatter={label => `Run ${label}`} />
              <Bar name="Analyzer triggers" dataKey="triggers" fill="#365989" isAnimationActive={false} />
            </BarChart></ResponsiveContainer>
          </div>
        </section>
        <section>
          <h3 className="font-bold">New chunks admitted per run</h3>
          <p className="text-xs text-finops-muted">A chunk admitted to two domains counts once in each domain.</p>
          <div className="h-52" role="img" aria-label="AI and fallback admissions by run">
            <ResponsiveContainer><BarChart data={points} margin={{ top: 10, right: 8, left: -24, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="sequence" /><YAxis allowDecimals={false} />
              <Tooltip labelFormatter={label => `Run ${label}`} /><Legend />
              <Bar name="AI" dataKey="ai" stackId="admitted" fill="#16705a" isAnimationActive={false} />
              <Bar name="Local fallback" dataKey="fallback" stackId="admitted" fill="#ad661f" isAnimationActive={false} />
            </BarChart></ResponsiveContainer>
          </div>
        </section>
      </div>
      {repeat.length > 0 && <div className="rounded-lg border border-finops-line bg-finops-note p-3">
        <h3 className="font-bold">Criteria repeatedly supported by recovered evidence</h3>
        <ul className="list-disc pl-5 text-sm">
          {repeat.map(group => <li key={`${group.runId}:${group.criterion}`}>
            {caseNames[group.caseId]} · {group.criterion} · {group.count} comparable runs, {group.fallback} through fallback
          </li>)}
        </ul>
      </div>}
      {detail && <div className="rounded-lg border border-finops-line bg-finops-soft p-3 text-sm break-words" aria-live="polite">
        <p className="font-semibold">Run {detail.sequence} · {detail.run.run_id}</p>
        <p>Lifecycle {detail.run.state} · Build {detail.run.engine_build ?? 'Unidentified'}</p>
        {detail.run.golden?.referenceSha && <p>Reference SHA-256 {detail.run.golden.referenceSha}</p>}
        {detail.domains.map(entry => {
          const verified = detail.run.golden?.verified?.find(pass => pass.domain === entry.domain);
          return <div key={entry.domain} className="mt-2">
            <p className="font-medium">Domain {entry.domain} · {outcomes[entry.outcome]}</p>
            <p>{entry.candidates} candidates · {entry.aiMatches ?? 'Unavailable'} AI matches · {entry.fallbackMatches ?? 'Unavailable'} fallback matches</p>
            {!!entry.targetedCriteria.length && <p>Targeted criteria · {entry.targetedCriteria.join(', ')}</p>}
            {verified && <p>Final verified criteria citing newly admitted evidence · {verified.criteria.join(', ') || 'None'} ({verified.source})</p>}
          </div>;
        })}
      </div>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Recovery observations by run</caption>
          <thead><tr>{['Run', 'Started', 'Triggers', 'AI admitted', 'Fallback admitted', 'Outcome'].map(label => <th className="p-2" scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{[...points].reverse().map(row => <tr key={row.run.run_id} className="border-t border-finops-line">
            <td className="p-2"><button type="button" className="font-semibold text-finops-forest underline" aria-pressed={selected === row.run.run_id}
              onClick={() => setSelected(selected === row.run.run_id ? null : row.run.run_id)}>{row.sequence}</button></td>
            <td className="p-2">{new Date(row.run.created_at).toLocaleString()}
              {row.run.golden && <span className="block">{caseNames[row.run.golden.caseId]}</span>}</td>
            <td className="p-2">{row.triggers ?? 'Unavailable'}</td>
            <td className="p-2">{row.ai ?? 'Unavailable'}</td>
            <td className="p-2">{row.fallback ?? 'Unavailable'}</td>
            <td className="p-2">
              {row.outcomes.filter(outcome => !row.triggers || outcome !== 'not_triggered')
                .map(outcome => outcomes[outcome]).join(' · ') || 'Telemetry unavailable'}
              {row.openingOutcome && <p className={row.openingOutcome === 'required_miss' ? 'font-semibold text-rose-800' : ''}>{openingOutcomes[row.openingOutcome]}</p>}
              {!!row.requiredMissing.length && <p className="font-semibold text-rose-800">Required after retrieval · {row.requiredMissing.join(', ')}</p>}
            </td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </div>;
}
