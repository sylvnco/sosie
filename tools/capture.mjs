// Screenshots of the app's main states, for review. Needs the app running (any mode):
//   pnpm dev:mock                                   (http://localhost:3000)
//   node tools/capture.mjs /abs/out/dir --url=http://localhost:3000 [--chromium=/path/to/chrome] [--only=desktop|mobile]
// Writes PNGs at 1440×900 and 390×844 into the directory given (keep it outside the repo).
// The empty app always; the demo preset's path too: replayed once generated in full (pnpm demo:make --yes),
// or, with its photos only, shot for real behind a fake /api/* (nothing reaches fal.ai).
// Ends with every failed media request (a broken image is a bug) and every page error.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const opt = (name, fallback) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? fallback;
const out = path.resolve(args.find((a) => !a.startsWith("--")) ?? "shots");
const BASE = opt("url", "http://localhost:3000").replace(/\/$/, "");
const executablePath = opt("chromium", process.env.CHROMIUM_PATH);
const only = opt("only", "");
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
const broken = [];
const watch = (page, tag) => {
  page.on("pageerror", (e) => errors.push(`${tag}: ${e}`));
  page.on("console", (m) => m.type() === "error" && !/status of (409|422)/.test(m.text()) && errors.push(`${tag}: ${m.text()}`));
  page.on("response", (r) => {
    const type = r.request().resourceType();
    if (r.status() >= 400 && (type === "image" || type === "media")) broken.push(`${tag}: ${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    const type = r.resourceType();
    if ((type === "image" || type === "media") && !r.url().startsWith("blob:")) broken.push(`${tag}: failed ${r.url()}`);
  });
};
const shot = async (page, name) => {
  await page.evaluate(() => document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()));
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log("saved", `${name}.png`);
};
// Tall pages are captured by resizing the viewport (sticky headers stay put), capped so
// the bitmap stays under the GPU's texture limit at 2× on mobile.
const fullShot = async (page, name) => {
  const vp = page.viewportSize();
  const cap = vp.width < 500 ? 3800 : 6000;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  try {
    await page.setViewportSize({ width: vp.width, height: Math.min(height, cap) });
    await page.waitForTimeout(300);
    await shot(page, name);
  } finally {
    await page.setViewportSize(vp);
  }
};
const step = async (label, fn) => {
  try {
    await fn();
  } catch (e) {
    console.log(`STEP FAILED: ${label}: ${String(e).split("\n")[0]}`);
  }
};
const fresh = async (page, hash = "") => {
  await page.goto(`${BASE}/#${hash}`, { waitUntil: "networkidle" });
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${BASE}/#${hash}`, { waitUntil: "networkidle" });
};
const gateDone = (page) => page.getByText(/Ready to film|Not ready yet/).first().waitFor({ timeout: 120_000 });
// By address: the home page has no stepper to click.
const tab = (page, name) => page.evaluate((hash) => void (window.location.hash = hash), name.toLowerCase());

/** Eight abstract pictures drawn in a canvas: shapes and gradients, no face. */
const syntheticPhotos = async (page) => {
  const urls = await page.evaluate(() =>
    Array.from({ length: 8 }, (_, i) => {
      const c = document.createElement("canvas");
      c.width = 600;
      c.height = 800;
      const g = c.getContext("2d");
      const grad = g.createLinearGradient(0, 0, 600, 800);
      grad.addColorStop(0, `hsl(${i * 45}, 60%, 55%)`);
      grad.addColorStop(1, `hsl(${i * 45 + 90}, 50%, 25%)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, 600, 800);
      g.fillStyle = "rgba(255,255,255,0.35)";
      g.beginPath();
      g.arc(150 + i * 40, 300, 90, 0, Math.PI * 2);
      g.fill();
      g.fillRect(80, 520, 440 - i * 20, 60);
      return c.toDataURL("image/png");
    }),
  );
  return urls.map((u, i) => ({ name: `shape-${i + 1}.png`, mimeType: "image/png", buffer: Buffer.from(u.split(",")[1], "base64") }));
};

const presetButton = (page) => page.getByRole("button", { name: "Use demo preset" });

/**
 * The photo preset shoots for real: on its pages every /api/* call is answered here, so a
 * capture never reaches fal.ai (whatever key the server has). The server is said to lend
 * no key, so the "no key" state shows; uploads get a fal.ai-looking URL; a job stays queued.
 */
const fakeApi = async (page) => {
  const sent = [];
  await page.route(/\/api\//, async (route) => {
    const r = route.request();
    const p = new URL(r.url()).pathname;
    sent.push(`${r.method()} ${p}${r.headers()["x-fal-key"] ? " (x-fal-key)" : ""}`);
    if (p === "/api/config") return route.fulfill({ json: { serverKey: false, mock: false } });
    if (p === "/api/upload") return route.fulfill({ json: { url: `https://v3b.fal.media/files/capture/${sent.length}.jpg` } });
    if (p === "/api/jobs" && r.method() === "POST") return route.fulfill({ json: { endpoint: "google/nano-banana-3/edit", requestId: `capture-${sent.length}`, prompt: null, promptSource: null } });
    if (p === "/api/jobs" && r.method() === "GET") return route.fulfill({ json: { state: "queued", position: 2 } });
    if (p === "/api/jobs") return route.fulfill({ json: { cancelled: true } });
    return route.fulfill({ status: 500, json: { error: "not in the capture" } });
  });
  return sent;
};

/** The photo preset (photos only, no run.json): the check, the script, a shoot waiting for a key, then leaving. */
const photoPresetShots = async (f, prefix) => {
  const queueItem = (name) => f.getByRole("list", { name: "Takes in the queue" }).getByRole("button", { name });
  await step("photo preset twin", async () => {
    await gateDone(f);
    await f.waitForFunction(() => !document.body.innerText.includes("Checking…"), null, { timeout: 120_000 });
    await f.waitForTimeout(500);
    await shot(f, `${prefix}20-photos-twin`);
    await fullShot(f, `${prefix}21-photos-twin-full`);
  });
  await step("photo preset script", async () => {
    await tab(f, "Script");
    await f.waitForTimeout(500);
    await shot(f, `${prefix}22-photos-script`);
    await f.getByRole("button", { name: "Write it for me" }).click();
    await f.waitForTimeout(300);
    await shot(f, `${prefix}23-photos-script-writer`);
  });
  await step("photo preset shoot, no key", async () => {
    await tab(f, "Shoot");
    await queueItem(/Laptop unboxing/).click();
    await f.waitForTimeout(500);
    await shot(f, `${prefix}24-photos-shoot-no-key`);
  });
  await step("photo preset key, then shoot", async () => {
    await f.locator("#monitor").getByRole("button", { name: "Add key" }).click();
    await f.waitForTimeout(300);
    await f.getByRole("dialog").getByLabel("Key").fill("fal-capture-not-a-key");
    await shot(f, `${prefix}25-photos-key-dialog`);
    await f.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await f.waitForTimeout(400);
    await shot(f, `${prefix}26-photos-shoot-ready`);
    await f.getByRole("button", { name: /^Shoot · / }).click();
    await f.waitForTimeout(2500);
    await shot(f, `${prefix}27-photos-shoot-running`);
    await f.getByRole("button", { name: "Cancel all" }).click();
  });
};

if (only !== "mobile") {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(p, "desktop");
  await fresh(p);
  await p.waitForTimeout(600);
  await shot(p, "01-twin-empty");
  await step("script and shoot, empty", async () => {
    await tab(p, "Script");
    await p.waitForTimeout(300);
    await shot(p, "02-script-empty");
    await tab(p, "Shoot");
    await p.waitForTimeout(300);
    await shot(p, "03-shoot-empty");
    await tab(p, "Twin");
  });
  await step("synthetic photos: no face, rejected", async () => {
    await p.locator('input[type="file"][aria-label="Add photos"]').setInputFiles(await syntheticPhotos(p));
    await gateDone(p);
    await p.waitForFunction(() => !document.body.innerText.includes("Checking…"), null, { timeout: 120_000 });
    await p.waitForTimeout(500);
    await shot(p, "04-twin-no-face");
    await fullShot(p, "05-twin-no-face-full");
    await tab(p, "Script");
    await p.waitForTimeout(300);
    await shot(p, "06-script-not-ready");
  });
  await step("key dialog", async () => {
    await p.getByRole("button", { name: /fal\.ai key settings/i }).click();
    await p.waitForTimeout(300);
    await shot(p, "07-key-dialog");
    await p.keyboard.press("Escape");
  });
  await step("keyboard focus", async () => {
    const k = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    watch(k, "keyboard");
    await fresh(k);
    for (let i = 0; i < 5; i++) await k.keyboard.press("Tab");
    await shot(k, "08-keyboard-focus");
    await k.close();
  });

  // The demo preset: replayed when it is generated in full (run.json), shot for real
  // (behind the fake API) with its photos only.
  const f = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(f, "preset");
  const sent = await fakeApi(f);
  await fresh(f);
  const hasPreset = await presetButton(f).isEnabled();
  if (hasPreset) {
    await presetButton(f).click();
    await f.waitForTimeout(500);
  }
  if (!hasPreset) {
    console.log("demo preset not generated: preset screens skipped");
  } else if (!(await f.getByText("Demo preset · replayed · nothing is billed").isVisible())) {
    await photoPresetShots(f, "");
    console.log("api calls (answered by the capture):", JSON.stringify(sent));
  } else {
    await f.unroute(/\/api\//);
    await step("preset twin", async () => {
      await gateDone(f);
      await f.waitForFunction(() => !document.body.innerText.includes("Checking…"), null, { timeout: 120_000 });
      await f.waitForTimeout(500);
      await shot(f, "20-preset-twin");
      await fullShot(f, "21-preset-twin-full");
    });
    await step("preset script", async () => {
      await tab(f, "Script");
      await f.waitForTimeout(500);
      await shot(f, "22-preset-script");
      await f.getByRole("combobox", { name: "Scene" }).selectOption("kitchen");
      await f.getByText(/^Not in the preset:/).first().waitFor({ timeout: 20_000 });
      await shot(f, "23-preset-not-in-preset");
      await f.getByRole("button", { name: /Back to the preset's scene|Restore the preset's take/ }).first().click();
    });
    const queueItem = (name) => f.getByRole("list", { name: "Takes in the queue" }).getByRole("button", { name });
    await step("preset shoot", async () => {
      await f.getByRole("button", { name: /^Shoot (all )?\d+/ }).click();
      await tab(f, "Shoot");
      await f.waitForTimeout(3000);
      await shot(f, "24-preset-shoot-running");
      await f.getByRole("region", { name: "Your pick" }).waitFor({ timeout: 180_000 });
      await f.waitForTimeout(800);
      await shot(f, "25-preset-your-pick");
      await f.getByRole("button", { name: /^Cancel all$/ }).waitFor({ state: "detached", timeout: 300_000 });
      await f.getByRole("region", { name: "Your pick" }).getByRole("button", { name: /^Film #1/ }).click();
      await queueItem(/Laptop unboxing/).getByText("Shot").waitFor({ timeout: 240_000 });
      await f.getByText(/Your face on/).first().waitFor({ timeout: 120_000 });
      await f.waitForTimeout(600);
      await shot(f, "26-preset-studio-shot");
      await fullShot(f, "27-preset-shoot-full");
    });
  }
  await f.close();
  await p.close();
}

if (only !== "desktop") {
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  watch(m, "mobile");
  await fresh(m);
  await step("mobile empty", async () => {
    await m.waitForTimeout(600);
    await shot(m, "30-mobile-twin-empty");
    await tab(m, "Script");
    await m.waitForTimeout(300);
    await shot(m, "31-mobile-script-empty");
    console.log("mobile horizontal overflow px:", await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
    await tab(m, "Twin");
  });
  await step("mobile synthetic photos", async () => {
    await m.locator('input[type="file"][aria-label="Add photos"]').setInputFiles(await syntheticPhotos(m));
    await gateDone(m);
    await m.waitForTimeout(600);
    await shot(m, "32-mobile-twin-no-face");
  });
  await m.close();

  // The photo preset on a phone: the twin, and the shoot waiting for a key.
  const mp = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  watch(mp, "mobile-preset");
  await fakeApi(mp);
  await fresh(mp);
  if ((await presetButton(mp).isEnabled()) && !(await mp.getByText("Demo preset · replayed").isVisible())) {
    await step("mobile photo preset", async () => {
      await presetButton(mp).click();
      await gateDone(mp);
      await mp.waitForTimeout(600);
      await shot(mp, "33-mobile-photos-twin");
      await tab(mp, "Shoot");
      await mp.getByRole("list", { name: "Takes in the queue" }).getByRole("button", { name: /Laptop unboxing/ }).click();
      await mp.waitForTimeout(600);
      await shot(mp, "34-mobile-photos-shoot-no-key");
      console.log("mobile photo preset horizontal overflow px:", await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth));
    });
  }
  await mp.close();
}

console.log("broken media:", JSON.stringify(broken, null, 1));
console.log("page errors:", JSON.stringify(errors, null, 1));
await browser.close();
