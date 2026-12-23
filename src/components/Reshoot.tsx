"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";

/**
 * Shooting a take again pays for it twice, so it is the one paid action that asks
 * first. Everywhere else the price on the button is the confirmation.
 */
export function ReshootButton({ cost, onConfirm, disabled, size = "md", what = "the current video" }: { cost: number; onConfirm: () => void; disabled?: boolean; size?: "sm" | "md"; what?: string }) {
  const [asking, setAsking] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) confirm.current?.focus();
  }, [asking]);
  const price = `≈$${cost.toFixed(2)}`;
  if (!asking) {
    return (
      <Button size={size} onClick={() => setAsking(true)} disabled={disabled}>
        <RotateCcw className="size-4" aria-hidden /> Reshoot · pays again {price}
      </Button>
    );
  }
  return (
    <div role="group" aria-label="Confirm the reshoot" className="rounded-lg border border-line-strong bg-sunk p-3 text-[13px]">
      <p className="text-paper">
        Pays <span className="num">{price}</span> again, replaces {what}.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          ref={confirm}
          size="sm"
          variant="primary"
          disabled={disabled}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          Reshoot, pay again
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
          Keep it
        </Button>
      </div>
    </div>
  );
}
