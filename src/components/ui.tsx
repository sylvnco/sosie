"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { formatDay, type PriceBook } from "@/lib/catalog";
import type { CostLine } from "@/lib/costs";
import { usd } from "@/lib/costs";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "forward" | "secondary" | "ghost"; size?: "sm" | "md" | "lg"; ref?: Ref<HTMLButtonElement> };

/**
 * Primary = tally red: the one action that spends money or starts a take. Disabled, it
 * turns neutral graphite rather than a dimmed red, which would read as an error.
 * Forward = paper white: the way to the next step. It moves on, it never pays.
 */
export function Button({ variant = "secondary", size = "md", className, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed",
        variant !== "primary" && "disabled:opacity-50",
        size === "sm" && "h-8 px-3 text-[13px]",
        size === "md" && "h-10 px-4 text-sm",
        size === "lg" && "h-12 px-5 text-[15px]",
        variant === "primary" && "bg-tally text-white hover:bg-tally-hover disabled:border disabled:border-line-strong disabled:bg-raised disabled:text-soft disabled:hover:bg-raised",
        variant === "forward" && "bg-paper text-ground hover:bg-white",
        variant === "secondary" && "border border-line-strong bg-raised text-paper hover:border-soft",
        variant === "ghost" && "text-soft hover:bg-raised hover:text-paper",
        className,
      )}
    />
  );
}

export function Card({ title, aside, children, className, id }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section aria-labelledby={id ? `${id}-title` : undefined} className={cx("rounded-xl border border-line bg-panel", className)}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-3">
          <h2 id={id ? `${id}-title` : undefined} className="text-[15px] font-semibold tracking-tight">
            {title}
          </h2>
          {aside}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/** The tally light: steady when armed, breathing while something is being made. */
export function Tally({ live, className }: { live?: boolean; className?: string }) {
  return <span aria-hidden className={cx("inline-block size-2 shrink-0 rounded-full bg-tally-hot", live && "tally-live", className)} />;
}

export function Money({ value, estimated = true, className }: { value: number | null | undefined; estimated?: boolean; className?: string }) {
  return (
    <span className={cx("num", className)} title={estimated ? "Estimate from list prices" : "Reported by fal.ai"}>
      {estimated && value != null ? "≈" : ""}
      {usd(value)}
    </span>
  );
}

/** "fal.ai list prices, 22 Dec 2026": said under every estimate, so a stale price is visible. */
export function PriceDate({ prices, className }: { prices: PriceBook; className?: string }) {
  return (
    <span className={cx("text-[12px] text-faint", className)}>
      Estimated at {prices.label}, <time dateTime={prices.asOf}>{formatDay(prices.asOf)}</time>
    </span>
  );
}

export function CostLines({ lines, total }: { lines: CostLine[]; total: number }) {
  return (
    <div className="text-[13px]">
      <ul className="space-y-1.5">
        {lines.map((l, i) => (
          <li key={i} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 text-soft">
              {l.label}
              <span className="block truncate text-[11.5px] text-faint" title={`${l.model} · ${l.basis}`}>
                {l.model} · <span className="num">{l.basis}</span>
              </span>
            </span>
            <Money value={l.usd} className="text-paper" />
          </li>
        ))}
      </ul>
      <div className="mt-2 flex items-baseline justify-between border-t border-line pt-2 font-medium">
        <span>Total, estimated</span>
        <Money value={total} className="text-paper" />
      </div>
    </div>
  );
}

export function Pill({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "match" | "drift" | "none" | "several" | "tally"; className?: string }) {
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11.5px] font-medium",
        tone === "neutral" && "border-line-strong text-soft",
        tone === "match" && "border-match/50 text-match",
        tone === "drift" && "border-drift/50 text-drift",
        tone === "none" && "border-none/50 text-none",
        tone === "several" && "border-several/50 text-several",
        tone === "tally" && "border-tally-text/50 text-tally-text",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("text-[12.5px] leading-relaxed text-faint", className)}>{children}</p>;
}
