"use client";

import { useEffect, useRef, useState } from "react";
import { getStoredKey, setStoredKey } from "@/lib/client";
import { emptyKeyHelp, type ServerConfig } from "@/lib/server-config";
import { Button } from "./ui";

/**
 * Lets a visitor use their own fal.ai key, kept in this browser only. What happens
 * without one comes from the server (GET /api/config), not from a guess.
 */
export function KeyDialog({ open, onClose, config }: { open: boolean; onClose: () => void; config: ServerConfig | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const help = emptyKeyHelp(config);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // The stored key is read when the dialog opens, not on every render.
      requestAnimationFrame(() => setValue(getStoredKey()));
    }
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="key-title"
      className="m-auto w-[min(460px,calc(100vw-2rem))] rounded-xl border border-line-strong bg-panel p-0 text-paper backdrop:bg-black/60"
    >
      <form method="dialog" onSubmit={() => setStoredKey(value.trim())} className="p-5">
        <h2 id="key-title" className="text-lg font-semibold tracking-tight">
          Your fal.ai key
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-soft">Billed by fal.ai. Kept in this browser only.</p>
        {help && <p className={config?.mock ? "mt-2 rounded-lg border border-line bg-raised p-3 text-[13px] leading-relaxed text-soft" : "mt-2 text-sm leading-relaxed text-soft"}>{help}</p>}
        <label className="mt-4 block">
          <span className="text-[13px] font-medium text-soft">Key</span>
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="fal_…"
            autoComplete="off"
            spellCheck={false}
            className="num mt-1 h-10 w-full rounded-lg border border-line-strong bg-sunk px-3 text-sm text-paper placeholder:text-faint"
          />
        </label>
        <p className="mt-2 text-[12.5px] text-faint">
          Get one at{" "}
          <a href="https://fal.ai/dashboard/keys" target="_blank" rel="noreferrer" className="text-soft underline underline-offset-2 hover:text-paper">
            fal.ai/dashboard/keys
          </a>
          .
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => ref.current?.close()}>
            Cancel
          </Button>
          <Button type="submit" variant="secondary">
            Save
          </Button>
        </div>
      </form>
    </dialog>
  );
}
