import { costOfSteps, type Estimate } from "./costs";
import type { StepKind, StepRecord } from "./pipeline";
import type { Take } from "./takes";

/**
 * The week's ledger: what was spent, what was not, what's left under the cap. Derived
 * from the steps already stored with each take, never kept as a separate tally that
 * could drift from them. The spend cap is checked against it, so "Don't go over $X"
 * holds for the week, not for one click.
 *
 * - Spent: every step fal.ai received (done, or submitted), at the cost fal.ai reported,
 *   else at its estimate. Earlier shots of a take that was shot again (a reshoot, a
 *   re-roll) stay spent: `spentEarlier` carries them.
 * - Reserved: a take waiting at your pick holds what filming it would cost.
 * - Not spent: what a held or dropped take didn't pay for (its skipped steps).
 * - "New week" starts the ledger again, explicitly: each take remembers what it had spent
 *   by then (`spentBeforeWeek`), and a removed take's spend stays in the week it was spent.
 */

/** Money left for this step: fal.ai has it (it ran, or it was submitted). */
const isPaid = (s: StepRecord) => s.state === "done" || !!s.submitted;

/** What a step cost: fal.ai's reported cost, else its line of the estimate. */
function stepSpend(s: StepRecord, est: Estimate): number {
  if (!isPaid(s)) return 0;
  return s.cost ?? costOfSteps(est, [s.kind]);
}

/** Everything a take's current steps spent (not counting earlier shots). */
export const stepsSpend = (steps: readonly StepRecord[], est: Estimate) => round(steps.reduce((a, s) => a + stepSpend(s, est), 0));

type LedgerStep = { kind: StepKind; usd: number; reported: boolean };

export type LedgerRow = {
  id: string;
  day: string;
  title: string;
  /** Earlier shots of this take, this week (a reshoot or a re-roll replaced them). */
  earlier: number;
  steps: LedgerStep[];
  /** This week: earlier shots plus the current steps. */
  spent: number;
  /** Waiting at your pick: what filming it would cost. */
  reserved: number;
  /** Held by the check, or dropped by you: the steps it didn't pay for. */
  notSpent: number;
  why: "held" | "dropped" | null;
};

export type Ledger = {
  rows: LedgerRow[];
  /** Spent by takes removed this week: the money is gone even if the take is. */
  removed: number;
  spent: number;
  reserved: number;
  notSpent: number;
  cap: number | null;
  /** Cap minus spent and reserved; null without a cap. Negative when over. */
  left: number | null;
};

export const DROPPED = "You dropped it at your pick: nothing after the stills was paid.";

export function ledgerRow(take: Take, est: Estimate): LedgerRow {
  const steps = take.steps.filter(isPaid).map((s) => ({ kind: s.kind, usd: stepSpend(s, est), reported: s.cost != null }));
  const raw = (take.spentEarlier ?? 0) + steps.reduce((a, s) => a + s.usd, 0);
  const waiting = take.steps.filter((s) => !isPaid(s) && s.state !== "skipped").map((s) => s.kind);
  const skipped = take.steps.filter((s) => s.state === "skipped").map((s) => s.kind);
  return {
    id: take.id,
    day: take.day,
    title: take.title,
    earlier: round(take.spentEarlier ?? 0),
    steps,
    spent: round(Math.max(0, raw - (take.spentBeforeWeek ?? 0))),
    reserved: take.status === "pick" ? costOfSteps(est, waiting) : 0,
    notSpent: take.status === "held" ? costOfSteps(est, skipped) : 0,
    why: take.status !== "held" ? null : take.error === DROPPED ? "dropped" : "held",
  };
}

export function ledger(takes: readonly Take[], estimate: (t: Take) => Estimate, cap: number | null, removed = 0): Ledger {
  const rows = takes.map((t) => ledgerRow(t, estimate(t)));
  const spent = round(removed + rows.reduce((a, r) => a + r.spent, 0));
  const reserved = round(rows.reduce((a, r) => a + r.reserved, 0));
  return {
    rows,
    removed: round(removed),
    spent,
    reserved,
    notSpent: round(rows.reduce((a, r) => a + r.notSpent, 0)),
    cap,
    left: cap == null ? null : round(cap - spent - reserved),
  };
}

/**
 * Where a batch starts counting against the cap: everything the week already spent
 * (including what the batch's own takes paid before), plus what takes outside the batch
 * hold at their pick. The batch then adds only new money (runBatch).
 */
export function committedBefore(l: Ledger, batch: ReadonlySet<string>): number {
  return round(l.spent + l.rows.filter((r) => !batch.has(r.id)).reduce((a, r) => a + r.reserved, 0));
}

/** "New week": what each take had spent so far stops counting. */
export function startWeek(takes: readonly Take[], estimate: (t: Take) => Estimate): Take[] {
  return takes.map((t) => ({ ...t, spentBeforeWeek: round((t.spentEarlier ?? 0) + stepsSpend(t.steps, estimate(t))) }));
}

function round(n: number) {
  return Math.round(n * 10_000) / 10_000;
}
