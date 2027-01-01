import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export type LockedTemplateKind = "quiz" | "editorial";

export interface LockedQuizState {
  mode: "INTRO" | "QUESTION" | "COUNTDOWN" | "ANSWER_REVEAL" | "EXPLANATION" | "OUTRO";
  backgroundUrl?: string;
  brand_logo_uri?: string;
  category?: string;
  title?: string;
  subtitle?: string;
  cta?: string;
  questionIndex?: number;
  totalQuestions?: number;
  question?: string;
  options?: string[];
  correctIndex?: number;
  countdownValue?: number;
  countdownMax?: number;
  explanation?: string;
  caption?: string;
}

export interface LockedEditorialState {
  mode: "facts" | "history";
  stateType: "INTRO" | "BEAT" | "OUTRO";
  backgroundUrl?: string;
  brand_logo_uri?: string;
  category?: string;
  title?: string;
  subtitle?: string;
  cta?: string;
  beatIndex?: number;
  totalBeats?: number;
  year?: string;
  era?: string;
  metric?: string;
  headline?: string;
  body?: string;
  source?: string;
}

export interface LockedRenderRequest {
  outputPath: string;
  state: LockedQuizState | LockedEditorialState;
}

const MIN_FRAME_PNG_BYTES = 5 * 1024;

export function resolveLockedTemplatePath(kind: LockedTemplateKind): string {
  const filename = kind === "quiz" ? "quiz_v2.html" : "editorial_v2.html";
  const candidates = [
    path.resolve(process.cwd(), "..", "..", "packages", "factoryos-render", "src", "factoryos_render", "backends", "templates", filename),
    path.resolve(process.cwd(), "packages", "factoryos-render", "src", "factoryos_render", "backends", "templates", filename),
  ];
  for (const p of candidates) {
    if (fs.existsSync(/*turbopackIgnore: true*/ p)) return p;
  }
  throw new Error(`RENDER_TEMPLATE_FRAME_MISSING: locked template not found (${filename})`);
}

export function loadBrandLogoDataUri(): string | undefined {
  const candidates = [
    path.resolve(process.cwd(), "public", "favicon-white.png"),
    path.resolve(process.cwd(), "assets", "branding", "shortforge-watermark.png"),
    path.resolve(process.cwd(), "..", "..", "assets", "branding", "shortforge-watermark.png"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(/*turbopackIgnore: true*/ p)) {
      const b64 = fs.readFileSync(/*turbopackIgnore: true*/ p).toString("base64");
      return `data:image/png;base64,${b64}`;
    }
  }
  return undefined;
}

/**
 * Renders one or more 1080x1920 state keyframes from the locked HTML templates
 * using a single persistent headless Chromium page (reusing /usr/bin/chromium on box1).
 * Never runs 30fps screenshotting. Always closes the browser in a finally block.
 */
export async function renderLockedTemplateFrames(
  kind: LockedTemplateKind,
  requests: LockedRenderRequest[],
): Promise<string[]> {
  if (requests.length === 0) return [];
  const templatePath = resolveLockedTemplatePath(kind);
  const templateUrl = pathToFileURL(templatePath).toString();
  const brandLogoUri = loadBrandLogoDataUri();

  // Runtime-only dynamic import so Webpack never bundles optional playwright-core.
  const runtimeImport = new Function("m", "return import(m)") as (m: string) => Promise<any>;
  const pwMod = await runtimeImport("playwright-core");
  const chromium = pwMod.chromium || pwMod.default?.chromium;
  if (!chromium) {
    throw new Error("RENDER_TEMPLATE_FRAME_MISSING: playwright-core chromium unavailable");
  }

  const executablePath = process.env.CHROMIUM_PATH || "/usr/bin/chromium";
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1080, height: 1920 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.goto(templateUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.evaluate(() => (document as any).fonts?.ready);

    const written: string[] = [];
    for (const req of requests) {
      fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(req.outputPath), { recursive: true });
      const payload = {
        ...req.state,
        ...(brandLogoUri && !req.state.brand_logo_uri ? { brand_logo_uri: brandLogoUri } : {}),
      };
      await page.evaluate((s: unknown) => {
        (window as any).renderState(s);
      }, payload);
      await page.waitForTimeout(80);
      await page.screenshot({ path: req.outputPath, type: "png" });
      const size = fs.existsSync(/*turbopackIgnore: true*/ req.outputPath) ? fs.statSync(/*turbopackIgnore: true*/ req.outputPath).size : 0;
      if (size < MIN_FRAME_PNG_BYTES) {
        throw new Error(`RENDER_TEMPLATE_FRAME_MISSING: frame too small (${size} bytes) at ${req.outputPath}`);
      }
      written.push(req.outputPath);
    }
    return written;
  } finally {
    await browser.close();
  }
}
