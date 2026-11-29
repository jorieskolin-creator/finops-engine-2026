import { requireSession } from '../lib/auth.js';
import { GapRecoveryRepository } from '../lib/gapRecoveryRepository.js';
import { gapCohorts, validGapRecovery } from '../lib/gapRecoveryContract.js';
import { getInfrastructure } from '../lib/infrastructure.js';

const uuid = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const runtimeBuild = () => [process.env.RAILWAY_GIT_COMMIT_SHA, process.env.GIT_COMMIT_SHA, process.env.VERCEL_GIT_COMMIT_SHA]
  .find(value => typeof value === 'string' && /^[a-f\d]{40}$/.test(value)) ?? null;

export function gapRecoveryHandler(store) {
  return async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!requireSession(req)) return res.status(401).json({ error: 'AUTHENTICATION_REQUIRED' });
    const invalid = () => res.status(400).json({ error: 'INVALID_REQUEST' });
    const query = req.query ?? {};
    if (req.method === 'GET') {
      if (!gapCohorts.includes(query.cohort)
        || (!shape(query, ['cohort']) && (!shape(query, ['cohort', 'before']) || !uuid(query.before)))) return invalid();
      return res.status(200).json(await store.history(query.cohort, query.before ?? null));
    }
    if (req.method === 'POST') {
      const body = req.body;
      if (Object.keys(query).length || !shape(body, ['runId', 'snapshot'])
        || !uuid(body.runId) || !validGapRecovery(body.snapshot)) return invalid();
      const recorded = await store.record(body.runId, body.snapshot, runtimeBuild());
      return recorded ? res.status(200).json({ recorded: true })
        : res.status(409).json({ error: 'INVALID_RUN_TRANSITION' });
    }
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  };
}

export default function handler(req, res) {
  let infrastructure;
  try { infrastructure = getInfrastructure(); }
  catch { return res.status(503).json({ error: 'VERCEL_GOVERNED_DISPATCH_UNSUPPORTED' }); }
  return gapRecoveryHandler(new GapRecoveryRepository(infrastructure.repository.db))(req, res);
}
