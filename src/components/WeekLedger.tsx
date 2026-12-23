"use client";

import { PRICES } from "@/lib/catalog";
import type { Estimate } from "@/lib/costs";
import type { Ledger } from "@/lib/ledger";
import type { StepKind } from "@/lib/pipeline";
import type { Take } from "@/lib/takes";
import { Button, Money, PriceDate, cx } from "./ui";

const STEP_NAME: Record<StepKind, string> = {
  still: "Stills",
  tts: "Voice",
  lipsync: "Lip-sync",
  "muse-r2v": "Video",
  "muse-i2v": "Video",
  broll: "Motion",
  stt: "Word timings",
};

/**
 * The week's money in three figures: spent, not spent (held by the check or dropped at
 * your pick), and what's left under the cap. The detail, by take and step, names the
 * model and the price book behind each figure. Everything comes from the stored steps
 * (ledger.ts); in the demo preset they are its replayed run's, and nothing is billed.
 */
export function WeekLedger(props: { ledger: Ledger; takes: Take[]; estimate: (t: Take) => Estimate; demo: boolean; onNewWeek?: () => void; running?: boolean; className?: string }) {
  const { ledger: l, takes, estimate } = props;
  const over = l.left != null && l.left < 0;
  const rows = l.rows.filter((r) => r.spent > 0 || r.reserved > 0 || r.notSpent > 0);
  return (
    <div className={props.className}>
      <dl className="grid grid-cols-3 gap-2" aria-label="This week's spend">
        <Figure label="Spent" value={l.spent} />
        <Figure label="Not spent" value={l.notSpent} className={l.notSpent > 0 ? "text-match" : undefined} />
        {l.cap == null ? (
          <div className="min-w-0">
            <dt className="text-[11.5px] text-faint">Left</dt>
            <dd className="mt-0.5 text-[13px] text-soft">no cap</dd>
          </div>
        ) : (
          <Figure label={over ? `Over $${l.cap.toFixed(2)}` : `Left of $${l.cap.toFixed(2)}`} value={Math.abs(l.left!)} className={over ? "text-drift" : undefined} />
        )}
      </dl>
      <details className="group mt-2 text-[12.5px]">
        <summary className="cursor-pointer text-soft underline underline-offset-2 hover:text-paper">Where it went</summary>
        {rows.length === 0 && l.removed === 0 ? (
          <p className="mt-2 text-soft">Nothing spent yet.</p>
        ) : (
          <ul className="mt-2 space-y-2" aria-label="Spend by take">
            {rows.map((r) => {
              const take = takes.find((t) => t.id === r.id);
              const est = take ? estimate(take) : null;
              return (
                <li key={r.id} className="rounded-md border border-line bg-sunk p-2">
                  <p className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 truncate text-paper">
                      <span className="num mr-1.5 text-[11.5px] text-faint">{r.day}</span>
                      {r.title}
                    </span>
                    <Money value={r.spent} className="text-paper" />
                  </p>
                  <ul className="mt-1 space-y-0.5 text-[11.5px] text-faint">
                    {r.earlier > 0 && (
                      <li className="flex justify-between gap-2">
                        <span>Earlier shots (replaced)</span>
                        <Money value={r.earlier} />
                      </li>
                    )}
                    {r.steps.map((s, i) => (
                      <li key={i} className="flex justify-between gap-2">
                        <span className="min-w-0 truncate">
                          {STEP_NAME[s.kind]} · <span className="num">{est?.lines.find((x) => x.step === s.kind)?.model ?? s.kind}</span>
                        </span>
                        <Money value={s.usd} estimated={!s.reported} />
                      </li>
                    ))}
                    {r.reserved > 0 && (
                      <li className="flex justify-between gap-2 text-soft">
                        <span title="Counts against the cap">Held for your pick</span>
                        <Money value={r.reserved} />
                      </li>
                    )}
                    {r.notSpent > 0 && (
                      <li className="flex justify-between gap-2 text-match">
                        <span>{r.why === "dropped" ? "Dropped" : "Held"}: not spent</span>
                        <Money value={r.notSpent} />
                      </li>
                    )}
                  </ul>
                </li>
              );
            })}
            {l.removed > 0 && (
              <li className="flex justify-between gap-2 rounded-md border border-line bg-sunk p-2 text-soft">
                <span>Takes removed this week</span>
                <Money value={l.removed} />
              </li>
            )}
          </ul>
        )}
        <PriceDate prices={PRICES} className="mt-2 block" />
        {props.onNewWeek && (
          <Button size="sm" variant="ghost" className="mt-1 -ml-3" onClick={props.onNewWeek} disabled={props.running || l.spent === 0}>
            Start a new week
          </Button>
        )}
      </details>
    </div>
  );
}

function Figure({ label, value, className }: { label: string; value: number; className?: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11.5px] text-faint">{label}</dt>
      <dd>
        <Money value={value} className={cx("text-[17px] leading-tight text-paper", className)} />
      </dd>
    </div>
  );
}
