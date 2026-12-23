"use client";

import { ArrowLeft, ArrowRight, Check, FolderOpen, KeyRound } from "lucide-react";
import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, getStoredKey, setReplay, subscribeKey } from "@/lib/client";
import type { PresetRun } from "@/lib/demo";
import { REFERENCES_PER_GENERATION } from "@/lib/catalog";
import { takeVideoUrls } from "@/lib/library";
import { pickReferences } from "@/lib/photo-gate";
import type { PresetPhotos } from "@/lib/photo-preset";
import { byDay } from "@/lib/takes";
import { canPay } from "@/lib/server-config";
import { KeyContext } from "./KeyContext";
import { KeyDialog } from "./KeyDialog";
import { PresetContext } from "./PresetContext";
import { HomeScreen } from "./HomeScreen";
import { ScriptScreen } from "./ScriptScreen";
import { ShootScreen } from "./ShootScreen";
import { TwinScreen, withPhotos } from "./TwinScreen";
import { Button, Card, Tally, cx } from "./ui";
import { useBatch, useGate, useLikeness, useServerConfig, useStores } from "./useStudio";

/** The three steps, in order. The home page (no hash) comes before them. */
const STEPS = [
  { id: "twin", label: "Twin" },
  { id: "script", label: "Script" },
  { id: "shoot", label: "Shoot" },
] as const;
type StepId = (typeof STEPS)[number]["id"];
type Route = "home" | StepId;

const isStep = (s: string): s is StepId => STEPS.some((t) => t.id === s);

function subscribeHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}
const readHash = (): Route => {
  const h = window.location.hash.slice(1);
  return isStep(h) ? h : "home";
};

/**
 * The studio. It opens on the home page: add your photos, or "Use demo preset", which
 * swaps in the preset's fictional twin and week, kept apart from yours. Then three steps
 * (Twin, Script, Shoot), each with the way back and the way forward at its foot.
 * `mock`: this server replays everything (SOSIE_MOCK=1). `preset`: the full demo preset
 * on disk (run.json), replayed. `photoPreset`: the preset with its photos only, a twin
 * checked and shot for real. `presetReason`: why there's neither.
 */
export function Studio({ mock, preset, photoPreset = null, presetReason }: { mock: boolean; preset: PresetRun | null; photoPreset?: PresetPhotos | null; presetReason: string | null }) {
  const route = useSyncExternalStore(subscribeHash, readHash, () => "home" as Route);
  const go = useCallback((to: Route) => {
    if (to !== "home") {
      if (window.location.hash.slice(1) !== to) window.location.hash = to;
    } else if (window.location.hash) {
      // Home is the bare address: drop the hash, and tell the listeners (pushState is silent).
      window.history.pushState(null, "", window.location.pathname + window.location.search);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
    window.scrollTo({ top: 0 });
  }, []);

  const { view, twin, takes: stored, settings, setTwin, setTakes, setSettings, ownPhotos, openPreset, openOwn } = useStores(preset, photoPreset);
  const inPreset = view === "preset";
  // Only the full preset is a replay; the photo preset shoots for real.
  const demo = inPreset && !!preset;
  const run = demo ? preset : null;
  // The preset's requests are replayed by the server, whatever its mode: nothing is billed.
  setReplay(demo);
  // The week in order, Monday first, on every screen.
  const takes = useMemo(() => byDay(stored), [stored]);
  const gate = useGate(twin);
  const likeness = useLikeness(gate.reference);
  const batch = useBatch({ demo, twin, setTwin, takes, setTakes, reference: gate.reference, settings, setSettings });
  const config = useServerConfig();
  const [selected, setSelected] = useState<string | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const storedKey = useSyncExternalStore(subscribeKey, getStoredKey, () => "");
  const key = useMemo(() => ({ canPay: canPay(storedKey, config), mock: !!config?.mock, openKey: () => setKeyOpen(true) }), [storedKey, config]);
  const selectedId = selected && takes.some((t) => t.id === selected) ? selected : (takes[0]?.id ?? null);

  /** From Script's "1 waiting for your pick" / "1 edited since shot": that take, on Shoot. */
  const openInShoot = useCallback(
    (id: string) => {
      setSelected(id);
      go("shoot");
    },
    [go],
  );

  // Every finished video gets its likeness check as soon as the twin's reference is known.
  const { check } = likeness;
  useEffect(() => {
    for (const t of takes) if (t.status === "done" && t.result?.video) void check(t.result.video.url);
  }, [takes, check]);

  // Every video fal.ai made is copied into the library folder as soon as it exists, even when a
  // later step of its take failed: the result stays on disk whatever happens to the page.
  // A replay's videos are the preset's own files: nothing to save.
  // References pick themselves once every photo is checked, so nobody has to know the
  // button exists. Once per set of photos, and only when none is chosen: toggling them
  // by hand afterwards, even down to none, is left alone.
  const autoPicked = useRef<string | null>(null);
  useEffect(() => {
    if (!gate.gated || gate.total === 0 || gate.checked < gate.total || twin.referenceIds.length > 0) return;
    const key = twin.photos.map((p) => p.id).join(",");
    if (autoPicked.current === key) return;
    autoPicked.current = key;
    const referenceIds = pickReferences(gate.gated.photos, REFERENCES_PER_GENERATION);
    if (referenceIds.length) setTwin({ ...twin, referenceIds });
  }, [gate.gated, gate.total, gate.checked, twin, setTwin]);

  const saved = useRef(new Set<string>());
  useEffect(() => {
    if (demo) return;
    for (const t of takes) {
      for (const url of takeVideoUrls(t)) {
        if (saved.current.has(url)) continue;
        saved.current.add(url);
        // A failed copy isn't retried until the page is reloaded; the take keeps its link meanwhile.
        api.saveToLibrary(url, t.title).catch(() => {});
      }
    }
  }, [takes, demo]);

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? (i + 1) % STEPS.length : e.key === "ArrowLeft" ? (i - 1 + STEPS.length) % STEPS.length : null;
    if (next == null) return;
    e.preventDefault();
    go(STEPS[next].id);
    document.getElementById(`tab-${STEPS[next].id}`)?.focus();
  };

  // Script and Shoot need a twin: the preset is one; yours, once its photos pass the check.
  const r = gate.gated?.readiness;
  const checking = gate.total > 0 && gate.checked < gate.total;
  const notReady: string | null = demo ? null : twin.photos.length === 0 ? "Add your photos first" : checking ? "Checking your photos…" : !r?.ready ? "Your twin isn't ready yet" : null;

  const live = batch.running;
  const presetName = preset?.person.name ?? photoPreset?.person.name ?? null;
  const home = route === "home";
  const stepIndex = STEPS.findIndex((t) => t.id === route);
  const banner = demo && !home ? "Demo preset · replayed · nothing is billed" : mock ? "Demo server · replays the preset only" : null;
  /** A step is behind you once the next one is open, and only if it holds: Twin needs a twin that's ready. */
  const isDone = (i: number) => i < stepIndex && (i > 0 || !notReady);

  return (
    <PresetContext.Provider value={run}>
      <KeyContext.Provider value={key}>
      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-ground">
          <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-1.5 px-3 sm:gap-6 sm:px-6">
            <Link
              href="/"
              onClick={(e) => {
                e.preventDefault();
                go("home");
              }}
              className="mr-1 flex shrink-0 items-center gap-2 rounded-md"
              aria-label="Sosie, home"
            >
              <Tally live={live} className="size-2.5" />
              <span className="text-[21px] font-semibold tracking-[-0.03em] [font-variation-settings:'opsz'_96]">Sosie</span>
            </Link>
            <nav aria-label="Steps" className="flex min-w-0 flex-1 justify-center">
              {!home && (
                <div role="tablist" aria-label="Steps" className="flex items-center gap-1 sm:gap-2">
                  {STEPS.map((t, i) => {
                    const current = route === t.id;
                    const done = isDone(i);
                    return (
                      <Fragment key={t.id}>
                        {i > 0 && <span aria-hidden className={cx("hidden h-px w-6 sm:block lg:w-12", i <= stepIndex ? "bg-soft" : "bg-line-strong")} />}
                        <button
                          id={`tab-${t.id}`}
                          role="tab"
                          type="button"
                          aria-selected={current}
                          aria-controls={`panel-${t.id}`}
                          tabIndex={current ? 0 : -1}
                          onClick={() => go(t.id)}
                          onKeyDown={(e) => onTabKey(e, i)}
                          className={cx(
                            "group flex h-10 shrink-0 items-center gap-2 rounded-full px-1.5 text-sm transition-colors sm:pr-3",
                            current ? "font-semibold text-paper" : "font-medium text-soft hover:text-paper",
                          )}
                        >
                          <span
                            className={cx(
                              "num flex size-7 items-center justify-center rounded-full border text-[12.5px] transition-colors",
                              current ? "border-paper bg-paper text-ground" : done ? "border-match text-match" : "border-line-strong text-soft group-hover:border-soft",
                            )}
                          >
                            {done ? <Check className="size-4" aria-label={`${i + 1}, done`} /> : i + 1}
                          </span>
                          <span className={cx(!current && "hidden sm:inline")}>{t.label}</span>
                          {t.id === "shoot" && live && <Tally live />}
                        </button>
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </nav>
            {banner && <span className="hidden items-center gap-2 rounded-full border border-line-strong px-3 py-1 text-[12px] text-soft lg:inline-flex">{banner}</span>}
            <Button variant="ghost" size="sm" onClick={() => void api.openLibrary().catch(() => {})} aria-label="Open the library folder" title="Every finished video, saved in the library folder on this machine">
              <FolderOpen className="size-4" aria-hidden />
              <span className="hidden md:inline">Library</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setKeyOpen(true)} aria-label="fal.ai key settings" title="fal.ai key">
              <KeyRound className="size-4" aria-hidden />
              <span className="hidden md:inline">fal.ai key</span>
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-16 pt-6 sm:px-6">
          {home && (
            <HomeScreen
              preset={!!presetName}
              presetReason={presetReason}
              ownPhotos={ownPhotos}
              busy={live}
              onAddPhotos={(files) => {
                openOwn((t) => withPhotos(t, files));
                go("twin");
              }}
              onUsePreset={() => {
                openPreset();
                go("twin");
              }}
              onContinue={() => {
                openOwn();
                go("twin");
              }}
            />
          )}
          <div role="tabpanel" id="panel-twin" aria-labelledby="tab-twin" hidden={route !== "twin"}>
            {route === "twin" && <TwinScreen demo={demo} inPreset={inPreset} twin={twin} setTwin={setTwin} gate={gate} busy={live} presetName={presetName} onUsePreset={openPreset} />}
          </div>
          <div role="tabpanel" id="panel-script" aria-labelledby="tab-script" hidden={route !== "script"}>
            {route === "script" &&
              (notReady ? (
                <NotReady title={notReady} onTwin={() => go("twin")} />
              ) : (
                <ScriptScreen
                  demo={demo}
                  twin={twin}
                  takes={takes}
                  setTakes={setTakes}
                  selectedId={selectedId}
                  onSelect={setSelected}
                  batch={batch}
                  reference={gate.reference}
                  onOpenInShoot={openInShoot}
                />
              ))}
          </div>
          <div role="tabpanel" id="panel-shoot" aria-labelledby="tab-shoot" hidden={route !== "shoot"}>
            {route === "shoot" &&
              (notReady ? (
                <NotReady title={notReady} onTwin={() => go("twin")} />
              ) : (
                <ShootScreen
                  demo={demo}
                  twin={twin}
                  takes={takes}
                  selectedId={selectedId}
                  onSelect={setSelected}
                  batch={batch}
                  likeness={likeness.byVideo}
                  reference={gate.reference}
                  onEditScript={() => go("script")}
                  onPatch={(id, patch) => setTakes((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))}
                />
              ))}
          </div>
          {!home && (
            <StepNav
              back={stepIndex === 0 ? "Home" : STEPS[stepIndex - 1].label}
              onBack={() => go(stepIndex === 0 ? "home" : STEPS[stepIndex - 1].id)}
              next={STEPS[stepIndex + 1]?.label ?? null}
              onNext={() => go(STEPS[stepIndex + 1].id)}
              blocked={notReady}
            />
          )}
        </main>

        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-5 text-[12.5px] text-faint sm:px-6">
            <span>Sosie · MIT</span>
          </div>
        </footer>
        <KeyDialog open={keyOpen} onClose={() => setKeyOpen(false)} config={config} />
      </div>
      </KeyContext.Provider>
    </PresetContext.Provider>
  );
}

/**
 * The foot of every step: the step before on the left (Home, before Twin), the next one
 * on the right, as the page's one white button. `blocked`: why the next step can't open yet.
 */
function StepNav({ back, onBack, next, onNext, blocked }: { back: string; onBack: () => void; next: string | null; onNext: () => void; blocked: string | null }) {
  return (
    <nav aria-label="Previous and next step" className="sticky bottom-0 z-20 -mx-4 mt-8 border-t border-line bg-ground px-4 py-3 sm:-mx-6 sm:px-6">
      <div className="flex items-center gap-3">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft className="size-4" aria-hidden /> {back}
        </Button>
        {next && (
          <>
            <span id="next-blocked" className="ml-auto min-w-0 text-right text-[13px] text-soft">
              {blocked}
            </span>
            <Button variant="forward" size="lg" onClick={onNext} disabled={!!blocked} aria-describedby={blocked ? "next-blocked" : undefined}>
              Next: {next} <ArrowRight className="size-5" aria-hidden />
            </Button>
          </>
        )}
      </div>
    </nav>
  );
}

/** Script and Shoot without a twin to film: one line, and the way back. */
function NotReady({ title, onTwin }: { title: string; onTwin: () => void }) {
  return (
    <Card className="mx-auto max-w-md text-center">
      <h1 className={cx("text-xl font-semibold tracking-tight")}>{title}</h1>
      <Button variant="secondary" className="mt-4" onClick={onTwin}>
        Go to Twin
      </Button>
    </Card>
  );
}
