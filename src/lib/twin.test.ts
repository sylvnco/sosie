import { describe, expect, it } from "vitest";
import { PRESET } from "@/test/preset-fixture";
import { presetTwin } from "./demo";
import { dropLocalFiles, emptyTwin, StoredTwin, trainingCaption } from "./twin";
import { costInput, newTake, presetWeek, settleAfterReload, takeEstimate } from "./takes";

describe("twin profile", () => {
  it("starts empty: no photo, no lock, nothing preloaded", () => {
    const t = emptyTwin();
    expect(t.photos).toEqual([]);
    expect(t.referenceIds).toEqual([]);
    expect(t.locks).toEqual([]);
    expect(t.lora).toBeNull();
    expect(t.demo).toBe(false);
  });

  it("the preset twin is the preset's fictional person, with its preset voice and locks", () => {
    const t = presetTwin(PRESET);
    expect(t.name).toBe(PRESET.person.name);
    expect(t.demo).toBe(true);
    expect(t.voice).toEqual({ kind: "preset", voiceId: "Rachel" });
    expect(t.locks).toEqual(PRESET.person.identityLocks);
    expect(t.referenceIds).toHaveLength(4);
  });

  it("drops files that only existed in the old tab", () => {
    const t = {
      ...emptyTwin(),
      photos: [
        { id: "a", url: "blob:http://x/1" },
        { id: "b", url: "https://v3.fal.media/b.jpg" },
      ],
      referenceIds: ["a", "b"],
      voice: { kind: "sample" as const, sampleUrl: "blob:http://x/2", seconds: 40 },
    };
    const d = dropLocalFiles(t);
    expect(d.photos.map((p) => p.id)).toEqual(["b"]);
    expect(d.referenceIds).toEqual(["b"]);
    expect(d.voice).toEqual({ kind: "preset", voiceId: "Liam" });
    expect(StoredTwin.parse(t)).toEqual(d);
  });

  it("captions training images with the trigger first", () => {
    expect(trainingCaption("sosie_twin", "man", ["bald shaved head", "", "smiling"])).toBe("photo of sosie_twin man, bald shaved head, smiling");
  });
});

describe("takes", () => {
  const week = presetWeek(PRESET);
  const studio = week.find((t) => t.engine === "studio")!;
  const broll = week.find((t) => t.engine === "broll")!;

  it("a reload puts interrupted takes back to draft, keeps finished ones", () => {
    const [a, b, c] = week;
    const settled = settleAfterReload([
      { ...a, status: "shooting", steps: [{ kind: "still", state: "running" }] },
      { ...b, status: "done" },
      { ...c, status: "queued" },
    ]);
    expect(settled.map((t) => t.status)).toEqual(["draft", "done", "draft"]);
    expect(settled[0].steps).toEqual([]);
  });

  it("a new take gets the first free day", () => {
    expect(week.map((t) => t.day)).toEqual(["Mon", "Wed", "Sat"]);
    expect(newTake(week, "references").day).toBe("Tue");
    expect(newTake([], "references").day).toBe("Mon");
  });

  it("Studio is priced on the speech length; silent takes skip transcription", () => {
    const twin = presetTwin(PRESET);
    const input = costInput(studio, twin, true);
    expect(input.seconds).toBeGreaterThan(10);
    expect(input.voice).toBe("eleven");
    expect(costInput(broll, twin, true).transcribe).toBe(false);
    // 2 stills × $0.13 + 5 s × $0.112.
    expect(takeEstimate(broll, twin, { demo: true }).total).toBeCloseTo(0.82);
  });
});
