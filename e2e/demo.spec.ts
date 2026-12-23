import { existsSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * The app opens empty: no twin, nothing preloaded. These tests walk that path with the
 * real in-browser face model (pictures drawn in a canvas are rejected: no face), check
 * that no media request breaks, and that the demo preset's button says whether the preset
 * exists. The preset's own path, with its photos, is in photos.spec.ts.
 *
 * The server runs with SOSIE_MOCK=1 (playwright.config.ts): nothing here reaches fal.ai.
 */

/** The full preset (replayed), and the preset's photos (enough for "Use demo preset"). */
const PRESET = existsSync("demo/preset/run.json");
const PHOTOS = existsSync("demo/preset/photos.json");

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // The browser logs the deliberate 409s and 422s itself; anything else is a real error.
  page.on("console", (m) => m.type() === "error" && !/status of (409|422)/.test(m.text()) && errors.push(m.text()));
  return errors;
}

/** Every image or video request that failed: a broken image on screen. */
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

/** Checked on the settled page, with reduced motion so nothing is caught mid-animation. */
async function seriousA11yViolations(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  const { violations } = await new AxeBuilder({ page }).analyze();
  await page.emulateMedia({ reducedMotion: null });
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
}

async function fresh(page: Page, hash: string) {
  await page.goto(`/#${hash}`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/#${hash}`);
}

/** Eight pictures drawn in a canvas: gradients and shapes, no face anywhere. */
async function canvasPhotos(page: Page) {
  const urls = await page.evaluate(() =>
    Array.from({ length: 8 }, (_, i) => {
      const c = document.createElement("canvas");
      c.width = 768;
      c.height = 1024;
      const g = c.getContext("2d")!;
      const grad = g.createLinearGradient(0, 0, 768, 1024);
      grad.addColorStop(0, `hsl(${i * 45}, 60%, 55%)`);
      grad.addColorStop(1, `hsl(${i * 45 + 90}, 50%, 25%)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, 768, 1024);
      g.fillStyle = "rgba(255,255,255,0.4)";
      g.beginPath();
      g.arc(200 + i * 50, 380, 120, 0, Math.PI * 2);
      g.fill();
      g.fillRect(100, 700, 560 - i * 30, 80);
      return c.toDataURL("image/png");
    }),
  );
  return urls.map((u, i) => ({ name: `shape-${i + 1}.png`, mimeType: "image/png", buffer: Buffer.from(u.split(",")[1], "base64") }));
}

const presetButton = (page: Page) => page.getByRole("button", { name: "Use demo preset" });

test.describe("the empty app", () => {
  test("opens on the home page: add your photos or the demo preset, nothing preloaded, no broken media", async ({ page }) => {
    const errors = collectErrors(page);
    const broken = collectBrokenMedia(page);
    await fresh(page, "");
    // Home comes before the steps: no stepper, no way forward but the two entries.
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Next:/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Continue with your twin/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your twin");
    await expect(page.getByRole("button", { name: /Add your photos/ })).toBeVisible();
    await expect(page.getByText("8–20 photos · checked in your browser")).toBeVisible();
    await expect(page.locator("main img")).toHaveCount(0);
    if (PRESET || PHOTOS) {
      await expect(presetButton(page)).toBeEnabled();
      await expect(page.getByText("Demo preset not generated yet")).toHaveCount(0);
    } else {
      await expect(presetButton(page)).toBeDisabled();
      await expect(page.getByText("Demo preset not generated yet · pnpm demo:make")).toBeVisible();
    }
    // The server replays the preset only (SOSIE_MOCK=1), in one line.
    await expect(page.getByText("Demo server · replays the preset only")).toBeVisible();
    expect(await seriousA11yViolations(page)).toEqual([]);
    await page.waitForLoadState("networkidle");
    expect(broken).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("Script and Shoot open, and say to add photos first", async ({ page }) => {
    const errors = collectErrors(page);
    for (const hash of ["script", "shoot"]) {
      await fresh(page, hash);
      await expect(page.getByRole("heading", { name: "Add your photos first" })).toBeVisible();
      await page.getByRole("button", { name: "Go to Twin" }).click();
      await expect(page.getByRole("tab", { name: /Twin/ })).toHaveAttribute("aria-selected", "true");
    }
    expect(errors).toEqual([]);
  });

  test("photos without a face are checked in the browser and rejected cleanly", async ({ page }) => {
    const errors = collectErrors(page);
    const broken = collectBrokenMedia(page);
    await fresh(page, "");
    await page.locator('input[type="file"][aria-label="Add photos"]').setInputFiles(await canvasPhotos(page));
    // Adding photos on the home page opens step 1.
    await expect(page.getByRole("tab", { name: /Twin/ })).toHaveAttribute("aria-selected", "true");
    // The face model runs on each picture: none has a face, so none is usable.
    await expect(page.getByText("Not ready yet")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText(/0\s*usable of\s*8/)).toBeVisible();
    await expect(page.getByText("Rejected", { exact: true })).toHaveCount(8);
    await expect(page.getByText("No face", { exact: true })).toHaveCount(8);
    // The way forward is there, closed, and says why.
    await expect(page.getByRole("button", { name: "Next: Script" })).toBeDisabled();
    await expect(page.getByRole("navigation", { name: "Previous and next step" }).getByText("Your twin isn't ready yet")).toBeVisible();
    expect(await seriousA11yViolations(page)).toEqual([]);
    // Script stays closed until the twin is ready.
    await page.getByRole("tab", { name: /Script/ }).click();
    await expect(page.getByRole("heading", { name: "Your twin isn't ready yet" })).toBeVisible();
    // Removing every photo empties the step; the step before it is the home page.
    await page.getByRole("tab", { name: /Twin/ }).click();
    for (let i = 0; i < 8; i++) await page.getByRole("button", { name: /^Remove photo / }).first().click();
    await expect(page.getByText("No photos yet. Add 8 to 20.")).toBeVisible();
    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.getByRole("button", { name: /Add your photos/ })).toBeVisible();
    expect(broken).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("mobile: nothing overflows sideways at 390 px, and the drop zone is on the first screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const hash of ["", "twin", "script", "shoot"]) {
      await fresh(page, hash);
      await page.waitForTimeout(500);
      const { scroll, client } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      expect(scroll, hash).toBe(client);
    }
    await fresh(page, "");
    const drop = await page.getByRole("button", { name: /Add your photos/ }).boundingBox();
    expect(drop!.y + drop!.height).toBeLessThanOrEqual(844);
  });

  test("demo API: nothing is invented, with or without a preset", async ({ request }) => {
    const clone = await request.post("/api/jobs", { data: { kind: "voice-clone", audioUrl: "https://example.invalid/mock-upload/x/memo.webm" } });
    if (PRESET) {
      expect(clone.status()).toBe(422);
      expect(await clone.json()).toMatchObject({ code: "demo_unrecorded", reason: expect.stringMatching(/isn't in the preset/) });
    } else {
      // Photos only are no replay: the server says so, and invents nothing.
      expect(clone.status()).toBe(409);
      expect(await clone.json()).toMatchObject({ code: "no_preset", error: PHOTOS ? expect.stringMatching(/photos only.*pnpm demo:make --yes/) : expect.stringMatching(/pnpm demo:make/) });
    }

    const script = await request.post("/api/script", { data: { topic: "My new laptop", language: "en", seconds: 20 } });
    expect(script.status()).toBe(422);
    expect((await script.json()).code).toBe("demo_unrecorded");

    const outside = await request.post("/api/jobs", { data: { kind: "broll", imageUrl: "https://example.com/me.jpg", motion: "x", seconds: 5 } });
    expect(outside.status()).toBeGreaterThanOrEqual(400);
    expect(outside.status()).toBeLessThan(500);
  });
});
