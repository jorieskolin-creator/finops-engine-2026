import { useEffect, useState } from 'react';
import { loadChartNarrative } from '../monitoring/goldenStandardSuite';
import type { RenderedNarrative } from '../monitoring/clearBlockNarrativeReview';

export function GoldenStandardReportEvidence({ suiteId, ordinal }: { suiteId: string; ordinal: number }) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<RenderedNarrative | null>();
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void loadChartNarrative(suiteId, ordinal)
      .then(({ narrative }) => { if (active) setReport(narrative); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [open, suiteId, ordinal]);

  return (
    <details onToggle={event => { if (event.currentTarget.open) setOpen(true); }}>
      <summary className="cursor-pointer font-medium">Delivered report excerpts</summary>
      {error ? <p>Report excerpts could not be loaded.</p>
        : report === undefined && open ? <p>Loading report excerpts…</p>
          : report === null ? <p>Report excerpts are unavailable for this run.</p>
            : report && <>
              <p className="text-finops-muted">Use the excerpts to inspect how the delivered report described the fact. Review judgments are recorded in Golden Standard history.</p>
              {([
                ['Evidence findings', report.masterData], ['Diagnosis', report.diagnosis], ['Planning', report.planning],
              ] as const).map(([label, lines]) => lines.length > 0 && <div key={label} className="mt-2">
                <p className="font-semibold">{label}</p>
                <ul className="list-disc pl-5">{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
              </div>)}
            </>}
    </details>
  );
}
