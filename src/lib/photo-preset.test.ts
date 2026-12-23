import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BEST_REFERENCES, presetTakes as generatorTakes } from "../../tools/make-demo-preset.mjs";
import { PHOTOS_ONLY } from "./demo";
import { inputFor } from "./pipeline";
import { DEMO_WEEK, PHOTO_PRESET_REFERENCES, PresetPhotosSchema, photoPresetDrafts, photoPresetKey, photoPresetMedia, photoPresetTwin, photoPresetWeek } from "./photo-preset";
import { loadPhotoPreset, loadPreset } from "./preset-server";
import { isAppFile, uploadReferences, type UploadIO } from "./references";
import { canPay, keyLine } from "./server-config";
import { TwinSchema, dropLocalFiles, twinContext } from "./twin";
import { isAllowedMediaUrl } from "./urls";

/** The preset as the repo ships it: the photos of a fictional woman, nothing else. */
const SHIPPED = PresetPhotosSchema.parse(JSON.parse(readFileSync("demo/preset/photos.json", "utf8")));
const ORIGIN = "http://localhost:3011";

describe("the shipped photo preset", () => {
  it("is 12 generated photos of a fictional person, every file on disk", () => {
    expect(SHIPPED.photos.map((p) => p.id)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"]);
    expect(SHIPPED.person.description).toMatch(/entirely fictional/);
    const loaded = loadPhotoPreset();
    expect(loaded.ok).toBe(true);
    expect(photoPresetMedia(SHIPPED)[0]).toBe("/demo-preset/photos/01.jpg");
  });

  it("is a twin of its own: her name, locks, subject and language, four references, the generator's voice", () => {
    const twin = TwinSchema.parse(photoPresetTwin(SHIPPED));
    expect(twin).toMatchObject({ name: "Demo twin", subject: "woman", language: "en", engine: "references", lora: null, demo: false });
    expect(twin.locks).toEqual(SHIPPED.person.identityLocks);
    expect(twin.photos).toHaveLength(12);
    expect(twin.photos.every((p) => isAppFile(p.url))).toBe(true);
    expect(twin.referenceIds).toEqual(PHOTO_PRESET_REFERENCES);
    expect(PHOTO_PRESET_REFERENCES).toEqual(BEST_REFERENCES);
    // Its photos are files of the app: they survive a reload (unlike blob: URLs).
    expect(dropLocalFiles(twin).photos).toHaveLength(12);
  });

  it("has the generator's week, as drafts", () => {
    expect(DEMO_WEEK).toEqual(generatorTakes({ broll: true }));
    expect(photoPresetDrafts().map((t) => [t.id, t.status])).toEqual([
      ["mon-studio", "draft"],
      ["wed-one-take", "draft"],
      ["sat-broll", "draft"],
    ]);
  });

  it("opens with one take, the cheapest", () => {
    expect(photoPresetWeek().map((t) => [t.id, t.status])).toEqual([["wed-one-take", "draft"]]);
  });

  it("gets its own stores: another set of photos, another key", () => {
    const other = { ...SHIPPED, photos: SHIPPED.photos.slice(0, 11) };
    expect(photoPresetKey(SHIPPED)).toMatch(/^photos-[0-9a-f]{8}$/);
    expect(photoPresetKey(other)).not.toBe(photoPresetKey(SHIPPED));
  });
});

describe("reading the preset from disk", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sosie-photos-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("photos only: a photo preset, and no replay (the replay says why)", () => {
    mkdirSync(path.join(dir, "demo", "preset"), { recursive: true });
    copyFileSync("demo/preset/photos.json", path.join(dir, "demo", "preset", "photos.json"));
    mkdirSync(path.join(dir, "public", "demo-preset", "photos"), { recursive: true });
    for (const m of photoPresetMedia(SHIPPED)) writeFileSync(path.join(dir, "public", m), new Uint8Array([1, 2, 3]));
    expect(loadPhotoPreset(dir).ok).toBe(true);
    expect(loadPreset(dir)).toEqual({ ok: false, reason: PHOTOS_ONLY });
  });

  it("a missing photo is no photo preset", () => {
    rmSync(path.join(dir, "public", "demo-preset", "photos", "07.jpg"));
    expect(loadPhotoPreset(dir)).toEqual({ ok: false, reason: expect.stringMatching(/missing 1 photo \(\/demo-preset\/photos\/07\.jpg/) });
  });

  it("no photos.json: nothing", () => {
    expect(loadPhotoPreset(path.join(dir, "nowhere")).ok).toBe(false);
  });
});

describe("shooting her for real: the references go to fal.ai's storage once", () => {
  /** A fake /api/upload: fal.ai's storage URL for each file, and what was sent. */
  function fakeIO() {
    const sent: { name: string; from: string; prepared: boolean }[] = [];
    const io: UploadIO = {
      read: async (url) => Object.assign(new Blob([url], { type: "image/jpeg" }), { from: url }),
      prepare: async (b) => Object.assign(b, { prepared: true }),
      upload: async (b, name) => {
        const blob = b as Blob & { from: string; prepared?: boolean };
        sent.push({ name, from: blob.from, prepared: !!blob.prepared });
        return `https://v3b.fal.media/files/fake/${sent.length}-${name}`;
      },
    };
    return { io, sent };
  }

  it("uploads the four references as they are, keeps their URL on screen, and the copy in the profile", async () => {
    const twin = photoPresetTwin(SHIPPED);
    const { io, sent } = fakeIO();
    const next = (await uploadReferences(twin, io))!;
    expect(sent).toEqual(PHOTO_PRESET_REFERENCES.map((id) => ({ name: `${id}.jpg`, from: `/demo-preset/photos/${id}.jpg`, prepared: false })));
    expect(next.photos.filter((p) => p.remote).map((p) => p.id)).toEqual(PHOTO_PRESET_REFERENCES);
    expect(next.photos.map((p) => p.url)).toEqual(twin.photos.map((p) => p.url));
    // Stored and read back (localStorage), the copies are still there: nothing is uploaded twice.
    const stored = TwinSchema.parse(JSON.parse(JSON.stringify(next)));
    expect(await uploadReferences(stored, io)).toBeNull();
    expect(sent).toHaveLength(4);
  });

  it("sends fal.ai the copies, all on the allow-list, never the app's own files", async () => {
    const next = (await uploadReferences(photoPresetTwin(SHIPPED), fakeIO().io))!;
    const ctx = twinContext(next, false, ORIGIN);
    expect(ctx.referenceUrls).toEqual(PHOTO_PRESET_REFERENCES.map((id, i) => `https://v3b.fal.media/files/fake/${i + 1}-${id}.jpg`));
    expect(ctx.referenceUrls.every((u) => isAllowedMediaUrl(u))).toBe(true);
    expect(ctx).toMatchObject({ locks: SHIPPED.person.identityLocks, subject: "woman", language: "en", transcribe: true });
    const still = inputFor("still", { ...photoPresetDrafts()[0] }, ctx, {});
    expect(still).toMatchObject({ kind: "still", identity: "references", imageUrls: ctx.referenceUrls });
  });

  it("your own photos are still shrunk and replaced by their fal.ai URL", async () => {
    const mine = { ...photoPresetTwin(SHIPPED), photos: [{ id: "p01", url: "blob:http://localhost/abc" }], referenceIds: ["p01"] };
    const { io, sent } = fakeIO();
    const next = (await uploadReferences(mine, io))!;
    expect(sent).toEqual([{ name: "p01.jpg", from: "blob:http://localhost/abc", prepared: true }]);
    expect(next.photos[0]).toEqual({ id: "p01", url: "https://v3b.fal.media/files/fake/1-p01.jpg" });
  });
});

describe("a paid call waits for a key that can pay", () => {
  it("your key, or a server that lends its own; never a demo server", () => {
    expect(canPay("", { serverKey: false, mock: false })).toBe(false);
    expect(canPay("fal-key", { serverKey: false, mock: false })).toBe(true);
    expect(canPay("", { serverKey: true, mock: false })).toBe(true);
    expect(canPay("fal-key", { serverKey: true, mock: true })).toBe(false);
    expect(canPay("fal-key", null)).toBe(true);
    expect(canPay("", null)).toBe(false);
  });

  it("says so in one line", () => {
    expect(keyLine("shoot", false)).toBe("Add your fal.ai key to shoot");
    expect(keyLine("shoot", true)).toBe("This demo server never calls fal.ai.");
  });
});
