"use client";

import { KeyRound } from "lucide-react";
import { createContext, useContext } from "react";
import { keyLine } from "@/lib/server-config";
import { Button, cx } from "./ui";

/**
 * Whether a paid call can leave (canPay in server-config.ts), and the way to the key
 * dialog. The demo preset's replay doesn't need one.
 */
export type KeyState = { canPay: boolean; mock: boolean; openKey: () => void };

export const KeyContext = createContext<KeyState>({ canPay: false, mock: false, openKey: () => {} });

export const useKey = () => useContext(KeyContext);

/** The one line under a paid button that can't leave yet, and the way to the key. */
export function KeyLine({ verb = "shoot", className }: { verb?: string; className?: string }) {
  const { mock, openKey } = useKey();
  return (
    <p role="status" className={cx("flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-soft", className)}>
      <span>{keyLine(verb, mock)}</span>
      {!mock && (
        <Button size="sm" variant="secondary" onClick={openKey}>
          <KeyRound className="size-4" aria-hidden /> Add key
        </Button>
      )}
    </p>
  );
}
