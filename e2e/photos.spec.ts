// Runs while the demo preset has its photos only (demo/preset/photos.json, no run.json):
// playwright.config.ts adds this file then.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";

/**
 * The photo preset: a fictional twin, checked in the browser for real, shot for real once
 * there's a key. Nothing here reaches fal.ai: every /api/* request of these pages is
 * answered by the test (page.route), which checks what the app sends (endpoint, the
 * uploaded references, x-fal-key). The e2e server itself is a demo server (SOSIE_MOCK=1).
 */

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/status of (409|422)/.test(m.text()) && errors.push(m.text()));
  return errors;
}

function collectBrokenMedia(page: Page) {
  const broken: string[] = [];
  page.on("response", (r) => {
    const type = r.request().resourceType();
    if (r.status() >= 400 && (type === "image" || type === "media")) broken.push(`${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    if ((r.resourceType() === "image" || r.resourceType() === "media") && !r.url().startsWith("blob:")) broken.push(`failed ${r.url()}`);
  });
  return broken;
}

async function seriousA11yViolations(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  const { violations } = await new AxeBuilder({ page }).analyze();
  await page.emulateMedia({ reducedMotion: null });
  return violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
}

type Seen = { method: string; path: string; key: string | null; replay: string | null; file: string | null; json: Record<string, unknown> | null };

/**
 * A fake API in place of the server's: /api/config says what we want the server to be,
 * uploads get a fal.ai-looking URL, a submitted job stays queued. Everything is recorded;
 * anything to a fal.ai host would be too (and fails the test).
 */
async function fakeApi(page: Page, config: { serverKey: boolean; mock: boolean }) {
  const seen: Seen[] = [];
  const toFal: string[] = [];
  page.on("request", (r) => {
    if (/(^|\.)fal\.(ai|run|media)$/.test(new URL(r.url()).hostname)) toFal.push(r.url());
  });
  const record = (r: Request): Seen => {
    const url = new URL(r.url());
    const body = r.postDataBuffer()?.toString("latin1") ?? "";
    let json: Record<string, unknown> | null = null;
    if (r.headers()["content-type"]?.includes("application/json")) json = r.postDataJSON() as Record<string, unknown>;
    const s = { method: r.method(), path: url.pathname, key: r.headers()["x-fal-key"] ?? null, replay: r.headers()["x-sosie-replay"] ?? null, file: /filename="([^"]+)"/.exec(body)?.[1] ?? null, json };
    seen.push(s);
    return s;
  };
  await page.route(/\/api\//, async (route) => {
    const s = record(route.request());
    if (s.path === "/api/config") return route.fulfill({ json: config });
    if (s.path === "/api/upload" && s.method === "POST") return route.fulfill({ json: { url: `https://v3b.fal.media/files/e2e/${s.file}` } });
    if (s.path === "/api/jobs" && s.method === "POST") return route.fulfill({ json: { endpoint: "google/nano-banana-3/edit", requestId: `e2e-${seen.length}`, prompt: "(built)", promptSource: "built" } });
    if (s.path === "/api/jobs" && s.method === "GET") return route.fulfill({ json: { state: "queued", position: 3 } });
    if (s.path === "/api/jobs" && s.method === "DELETE") return route.fulfill({ json: { cancelled: true } });
    return route.fulfill({ status: 500, json: { error: `unexpected ${s.method} ${s.path}` } });
  });
  const of = (method: string, path: string) => seen.filter((s) => s.method === method && s.path === path);
  return { seen, toFal, uploads: () => of("POST", "/api/upload"), submits: () => of("POST", "/api/jobs") };
}

const presetButton = (page: Page) => page.getByRole("button", { name: "Use demo preset" });
const photos = (page: Page) => page.getByRole("list", { name: "Photos" });

/** Opens the photo preset on a clean browser, and waits for the real photo check on all 12 photos. */
async function openChecked(page: Page) {
  await page.goto("/#twin");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/#twin");
  await presetButton(page).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Demo twin");
  await expect(page.getByText("Fictional · generated")).toBeVisible();
  await expect(photos(page).getByRole("img")).toHaveCount(12);
  await expect(page.getByText(/^(Ready to film|Not ready yet)$/)).toBeVisible({ timeout: 240_000 });
  await expect(photos(page).getByText(/^(Checking…|Couldn't open)$/)).toHaveCount(0);
}

/** Each photo's verdict, as its tile shows it: "#01 Kept · frontal · close-up · sharp 412 · …". */
const verdicts = (page: Page) =>
  photos(page)
    .locator("li:has(img)")
    .evaluateAll((lis) =>
      lis.map((li) => [li.querySelector("img")?.alt.replace("Photo ", "#"), li.querySelector("span.rounded-full")?.textContent, ...[...li.querySelectorAll("p")].map((p) => p.textContent)].filter(Boolean).join(" · ")),
    );

test.describe("the demo preset, photos only", () => {
  test("Use demo preset: 12 photos, the real check, a script, a shoot that waits for a key and then sends the right request", async ({ page }) => {
    const errors = collectErrors(page);
    const broken = collectBrokenMedia(page);
    const api = await fakeApi(page, { serverKey: false, mock: false });
    await openChecked(page);

    // The photo check ran in the browser: a verdict on each of the 12, and the summary.
    const v = await verdicts(page);
    console.log(`photo check:\n  ${v.join("\n  ")}\n  ${await page.locator("#readiness-title").locator("xpath=../..").innerText()}`);
    expect(v).toHaveLength(12);
    expect(v.every((x) => /^#\d{2} · (Kept|Check|Rejected)/.test(x))).toBe(true);
    await expect(page.getByText("Ready to film")).toBeVisible();
    await expect(page.getByText(/Likeness line/)).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Reference photos/ })).toBeChecked();
    expect(await seriousA11yViolations(page)).toEqual([]);
    // Nothing uploaded or paid for to check them.
    expect(api.uploads()).toEqual([]);

    // Script: her week, editable as yours.
    await page.getByRole("button", { name: "Next: Script" }).click();
    // One take to start with: its row and its remove button.
    await expect(page.getByRole("list", { name: "Takes" }).getByRole("button")).toHaveCount(2);
    await page.getByRole("button", { name: /Sunday reset ≈/ }).click();
    const script = page.getByRole("textbox", { name: "Script" });
    await script.fill("My Sunday reset: phone off, one chapter, then a long walk by the river.");
    await expect(script).toHaveValue(/by the river/);
    await expect(page.getByRole("img", { name: /^Estimated .* seconds/ })).toBeVisible();
    // The script writer is a paid call: it waits for a key, like the shoot.
    await page.getByRole("button", { name: "Write it for me" }).click();
    await expect(page.getByText("Add your fal.ai key to write it")).toBeVisible();
    await expect(page.getByRole("button", { name: "Write", exact: true })).toBeDisabled();
    // Nothing is shot from Script: the only way on is the next step.
    await expect(page.getByRole("button", { name: /Shoot/ })).toHaveText(["Next: Shoot"]);
    await page.getByRole("button", { name: "Add take" }).click();
    await expect(page.getByRole("list", { name: "Takes" }).getByRole("button")).toHaveCount(4);

    // Shoot: greyed, one line, the way to the key.
    await page.getByRole("tab", { name: /Shoot/ }).click();
    await page.getByRole("list", { name: "Takes in the queue" }).getByRole("button", { name: /Sunday reset/ }).click();
    const shoot = page.getByRole("button", { name: /^Shoot · ≈\$\d/ });
    await expect(shoot).toBeDisabled();
    await expect(page.locator("#monitor").getByText("Add your fal.ai key to shoot")).toBeVisible();
    expect(await seriousA11yViolations(page)).toEqual([]);
    await page.locator("#monitor").getByRole("button", { name: "Add key" }).click();
    const dialog = page.getByRole("dialog", { name: "Your fal.ai key" });
    await expect(dialog).toBeVisible();
    // The dialog fills in the stored key on the next frame: type after it.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await dialog.getByLabel("Key").fill("fal-e2e-test-key");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Add your fal.ai key to shoot")).toHaveCount(0);
    await expect(shoot).toBeEnabled();
    expect(api.uploads()).toEqual([]);
    expect(api.submits()).toEqual([]);

    // The shoot leaves for real: her four references uploaded first, then the clip, with the key.
    await shoot.click();
    await expect.poll(() => api.submits().length, { timeout: 30_000 }).toBe(1);
    // In parallel: any order.
    expect(api.uploads().map((u) => [u.file, u.key, u.replay]).sort()).toEqual(["01", "03", "04", "07"].map((id) => [`${id}.jpg`, "fal-e2e-test-key", null]));
    const [clip] = api.submits();
    expect(clip.key).toBe("fal-e2e-test-key");
    expect(clip.replay).toBeNull();
    expect(clip.json).toMatchObject({
      kind: "muse-r2v",
      imageUrls: ["01", "03", "04", "07"].map((id) => `https://v3b.fal.media/files/e2e/${id}.jpg`),
      locks: ["shoulder-length dark brown wavy hair", "small mole above the left lip"],
      subject: "woman",
      sceneId: "sofa-selfie",
      script: "My Sunday reset: phone off, one chapter, then a long walk by the river.",
    });
    await expect(page.getByRole("button", { name: "Cancel all" })).toBeVisible();

    // The copies are kept in her profile: a second shoot uploads nothing again.
    await page.getByRole("button", { name: "Cancel all" }).click();
    await expect(shoot).toBeEnabled({ timeout: 15_000 });
    await shoot.click();
    await expect.poll(() => api.submits().length, { timeout: 30_000 }).toBe(2);
    expect(api.uploads()).toHaveLength(4);
    await page.getByRole("button", { name: "Cancel all" }).click();

    // Your own twin was never touched.
    await page.getByRole("link", { name: "Sosie, home" }).click();
    await expect(page.getByRole("button", { name: /Add your photos/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with your twin/ })).toHaveCount(0);

    expect(api.toFal).toEqual([]);
    expect(api.seen.filter((s) => s.replay)).toEqual([]);
    expect(broken).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a server that lends its key: the shoot leaves with no key of yours; a demo server never shoots", async ({ page }) => {
    const errors = collectErrors(page);
    const api = await fakeApi(page, { serverKey: true, mock: false });
    await openChecked(page);
    await page.getByRole("tab", { name: /Shoot/ }).click();
    await page.getByRole("list", { name: "Takes in the queue" }).getByRole("button", { name: /Sunday reset/ }).click();
    const shoot = page.getByRole("button", { name: /^Shoot · ≈\$\d/ });
    await expect(shoot).toBeEnabled();
    await shoot.click();
    await expect.poll(() => api.submits().length, { timeout: 30_000 }).toBe(1);
    expect([...api.uploads(), ...api.submits()].map((s) => s.key)).toEqual([null, null, null, null, null]);
    await page.getByRole("button", { name: "Cancel all" }).click();
    await expect(shoot).toBeEnabled({ timeout: 15_000 });

    // The same page on a demo server (SOSIE_MOCK=1): no shoot, key or not, and no key button.
    await page.unroute(/\/api\//);
    await page.reload();
    await page.getByRole("list", { name: "Takes in the queue" }).getByRole("button", { name: /Sunday reset/ }).click({ timeout: 240_000 });
    await expect(page.locator("#monitor").getByText("This demo server never calls fal.ai.")).toBeVisible();
    await expect(page.locator("#monitor").getByRole("button", { name: "Add key" })).toHaveCount(0);
    await expect(shoot).toBeDisabled();
    expect(api.toFal).toEqual([]);
    expect(errors).toEqual([]);
  });
});
