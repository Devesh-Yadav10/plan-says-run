import { bestCopies, countedRuns, isTakenOver, logFor, withCopies } from '@plansays/engine';
import type { Plan, TakeoverInput } from '@plansays/engine';
import { withCurrent, withNext } from './chain.js';
import { linkedRunIds } from './document.js';
import type { TrainingDocument } from './document.js';
import { updatePlan } from './plan.js';
import type { ChainState } from './plan.js';
import { snapshot, withoutPlanned } from './runImport.js';

type Links = ReadonlyMap<string, string>; // the run that takes over the log of another, by its id

const loggedIds = (plan: Plan): string[] => (plan.log ?? []).flatMap((l) => l.runId ?? []);

function withLinks(plan: Plan, links: Links): Plan {
  if (!loggedIds(plan).some((id) => links.has(id))) return plan;
  const log = plan.log?.map((l) => {
    const runId = l.runId === undefined ? undefined : links.get(l.runId);
    return runId === undefined ? l : { ...l, runId };
  });
  return { ...plan, ...(log && { log }) };
}

// The logs name the other copy of their run, which gets the planned run it was
function relinked(
  doc: TrainingDocument,
  chain: ChainState,
  links: Links,
): Pick<TrainingDocument, 'runs'> & { readonly chain: ChainState } {
  if (links.size === 0) return { chain, runs: doc.runs };
  const current = withLinks(chain.current.plan, links);
  let after = chain;
  if (current !== chain.current.plan && doc.unit !== undefined) {
    after = withCurrent(chain, updatePlan(chain.current, current), doc.unit);
  }
  if (after.next !== undefined) {
    const next = withLinks(after.next.plan, links);
    if (next !== after.next.plan) after = withNext(after, next);
  }
  const linked = linkedRunIds({ ...doc, chain: after });
  const planned = new Map(
    [...links].map(([from, to]) => [to, doc.runs.find((r) => r.id === from)?.planned]),
  );
  const runs = doc.runs.map((run) => {
    const was = planned.get(run.id);
    if (was !== undefined) return { ...run, planned: was };
    return links.has(run.id) && !linked.has(run.id) ? withoutPlanned(run) : run;
  });
  return { chain: after, runs };
}

// A session taken over is logged with the copy of its run that counts, whichever app brings it and
// whenever, and that run has its name
export function withBestCopies(doc: TrainingDocument): TrainingDocument {
  const { chain } = doc;
  if (chain?.current.plan.takeover === undefined) return doc;
  const { plan } = chain.current;
  const taken = plan.weeks
    .flatMap((w) => w.sessions)
    .flatMap((s) => (s.kind === 'run' && isTakenOver(s) ? [s] : []));
  const best = bestCopies(doc.runs);
  const taking = new Set(loggedIds(plan)); // a run has one session, also one that holds two workouts
  const links = new Map<string, string>();
  for (const s of taken) {
    const runId = logFor(plan, s.id)?.runId;
    const to = runId === undefined ? undefined : best.get(runId)?.id;
    if (runId === undefined || to === undefined || taking.has(to)) continue;
    taking.add(to);
    links.set(runId, to);
  }
  const after = relinked(doc, chain, links);
  const now = after.chain.current.plan;
  const sessions = new Map(taken.map((s) => [logFor(now, s.id)?.runId, s] as const));
  let isNamed = true;
  const runs = after.runs.map((run) => {
    const session = sessions.get(run.id);
    if (session === undefined || run.planned !== undefined) return run;
    isNamed = false;
    return { ...run, planned: snapshot(now, session, logFor(now, session.id)) };
  });
  return links.size === 0 && isNamed ? doc : { ...doc, chain: after.chain, runs };
}

// The logs of runs that go name a copy that stays, so their sessions keep a run
export function withCopiesOf(doc: TrainingDocument, gone: ReadonlySet<string>): TrainingDocument {
  const { chain } = doc;
  if (chain === undefined) return doc;
  const linked = linkedRunIds({ chain, pastPlans: [] });
  const taking = new Set(linked);
  const links = new Map<string, string>();
  for (const id of linked) {
    if (!gone.has(id)) continue;
    const copies = withCopies(doc.runs, new Set([id]));
    const [left] = countedRuns(
      doc.runs.filter((r) => copies.has(r.id) && !gone.has(r.id) && !taking.has(r.id)),
    );
    if (left === undefined) continue;
    taking.add(left.id);
    links.set(id, left.id);
  }
  return links.size === 0 ? doc : { ...doc, ...relinked(doc, chain, links) };
}

// The workouts with the run that is or will be linked: the one the plan here has linked, else the copy
// that counts. Two of one run are one workout, and one of a treadmill run that waits for its speeds is
// that of its session here
export function withStoredRuns(
  input: TakeoverInput,
  doc: Pick<TrainingDocument, 'chain' | 'pastPlans' | 'runs'>,
  here: Plan | undefined,
  waiting: readonly string[],
): TakeoverInput {
  const best = bestCopies(doc.runs);
  const linked = new Map(
    (here ? loggedIds(here) : []).map((id) => [best.get(id)?.id ?? id, id] as const),
  );
  const logged = linkedRunIds(doc);
  const waits = doc.runs.filter(
    (r) => waiting.length > 0 && r.planned?.where === 'treadmill' && !logged.has(r.id),
  );
  const seen = new Set(here ? waits.map((r) => best.get(r.id)?.id) : []);
  const workouts = input.workouts.flatMap((w) => {
    const counts = best.get(w.runId)?.id ?? w.runId;
    const runId = linked.get(counts) ?? counts;
    if (seen.has(runId)) return [];
    seen.add(runId);
    return [{ ...w, runId }];
  });
  return { ...input, workouts };
}

// Runs named by a workout that left the plan are runs like any other again
export function withoutNames(before: TrainingDocument, after: TrainingDocument): TrainingDocument {
  const plan = before.chain?.current.plan;
  if (plan === undefined) return after;
  const linked = linkedRunIds(after);
  const gone = new Set(
    plan.weeks
      .flatMap((w) => w.sessions)
      .filter(isTakenOver)
      .flatMap((s) => logFor(plan, s.id)?.runId ?? [])
      .filter((id) => !linked.has(id)),
  );
  if (gone.size === 0) return after;
  return { ...after, runs: after.runs.map((r) => (gone.has(r.id) ? withoutPlanned(r) : r)) };
}
