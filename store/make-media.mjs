// Renders the Chrome Web Store images from store/media/source/* and the live dist/popup.html.
//   node store/make-media.mjs     (needs `npm run build` first; uses Chrome headless)
//
// Sources:
//   hf-gemma4-clean.png    — 2x Retina capture of unsloth/gemma-4-26B-A4B-it-GGUF (1440x1060 @ 2x)
//   hf-gemma4-tooltip.png  — same page with the More details hover tooltip open on UD-Q6_K
//   popup-machine.png      — auto-rendered from dist/popup.html (real hardware figures)
//   popup-whatif.png       — auto-rendered from dist/popup.html ("What if I had more?" mode)
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const execFileAsync = promisify(execFile);

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const dist = join(root, "dist");
const media = join(here, "media");
const sourceDir = join(media, "source");
const src = (f) => pathToFileURL(join(sourceDir, f)).href;
const fonts = pathToFileURL(join(dist, "fonts")).href;
const icons = pathToFileURL(join(root, "icons")).href;
const chrome = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const tmp = join(here, "build", "media-tmp");
mkdirSync(tmp, { recursive: true });
mkdirSync(sourceDir, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Render real popup captures from dist/popup.html over localhost HTTP
//    (ES modules in popup.js require HTTP, not file://)
// ---------------------------------------------------------------------------
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

function startDistServer(htmlOverrides) {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      const p = (req.url ?? "/").split("?")[0];
      if (htmlOverrides[p]) {
        res.writeHead(200, { "Content-Type": MIME[".html"] });
        res.end(htmlOverrides[p]);
        return;
      }
      const file = join(dist, p.replace(/^\/+/, ""));
      if (!existsSync(file)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

function buildPopupHtml({ whatIf }) {
  const rawHtml = readFileSync(join(dist, "popup.html"), "utf8");
  const mockSettings = {
    mode: "manual",
    ctx: 32768,
    marginMode: "preset",
    marginMib: 1024,
    ramMarginMode: "current",
    ramMarginMib: 4096,
    unifiedOverride: null,
    cpuOnly: false,
    sidePanel: false,
    whatIf,
    whatIfRamMib: whatIf ? 65536 : null,
    whatIfVramMib: whatIf ? 24576 : null,
    moreDetails: true,
    hideNotices: false,
  };
  const mockStore = {
    settings: mockSettings,
    theme: "dark",
    ui: { legendOpen: false },
    gpu: {
      name: "AMD Radeon RX 6600 XT",
      vendor: "amd",
      architecture: "rdna2",
      unified: false,
      noGpu: false,
      vramMib: 8192,
      detectedAt: Date.now(),
    },
    ramInfo: { type: "DDR4", mts: 3733, ratedMts: 3733, modules: 2 },
  };
  const mockHelper = {
    ok: true,
    reading: {
      os: "windows",
      gpus: [
        {
          name: "AMD Radeon RX 6600 XT",
          vendor: "amd",
          vendorId: 0x1002,
          deviceId: 0x73ff,
          integrated: false,
          dedicatedTotalMib: 8192,
          sharedTotalMib: 16332,
          dedicatedUsedMib: 2150,
          sharedUsedMib: 310,
          llamaDedicatedMib: 0,
          llamaSharedMib: 0,
          apps: [
            { name: "Chrome", mib: 1120 },
            { name: "Windows Desktop", mib: 640 },
          ],
        },
      ],
      ram: { type: "DDR4", mts: 3733, ratedMts: 3733, modules: 2 },
      llamaRamMib: 0,
      topRam: [
        { name: "Chrome", mib: 5200 },
        { name: "VS Code", mib: 2400 },
      ],
      readAt: Date.now(),
    },
  };
  const mockScript = `<script>
  (() => {
    const store = ${JSON.stringify(mockStore)};
    const helperRes = ${JSON.stringify(mockHelper)};
    const noop = () => {};
    window.chrome = {
      storage: {
        local: {
          get: async (k) => {
            if (k == null) return { ...store };
            if (typeof k === "string") return { [k]: store[k] };
            if (Array.isArray(k)) return Object.fromEntries(k.map((x) => [x, store[x]]));
            return Object.fromEntries(Object.entries(k).map(([x, d]) => [x, store[x] ?? d]));
          },
          set: async (obj) => { Object.assign(store, obj); },
          remove: async (k) => { delete store[k]; },
        },
        onChanged: { addListener: noop },
      },
      system: {
        memory: {
          getInfo: async () => ({
            capacity: 31.9 * 1024 * 1024 * 1024,
            availableCapacity: 17.6 * 1024 * 1024 * 1024,
          }),
        },
        cpu: {
          getInfo: async () => ({
            modelName: "AMD Ryzen 5 5600X 6-Core Processor",
            numOfProcessors: 12,
          }),
        },
      },
      runtime: {
        sendMessage: async (msg) => (msg && msg.type === "helperRead" ? helperRes : null),
        getManifest: () => ({ version: "0.0.0" }),
        onMessage: { addListener: noop },
      },
      tabs: { create: async () => ({}) },
      windows: { getCurrent: async () => ({ id: 1 }) },
      sidePanel: { open: async () => {}, setPanelBehavior: async () => {} },
    };
  })();
  </script>`;
  return rawHtml
    .replace("<head>", `<head>\n    ${mockScript}`)
    .replace("</head>", `<style>html,body{overflow:hidden !important}footer{display:none !important}.logo-rule{display:none !important}#legendSec{display:none !important}#memory{border-bottom:0 !important}</style>\n  </head>`);
}

const srv = await startDistServer({
  "/__popup_machine.html": buildPopupHtml({ whatIf: false }),
  "/__popup_whatif.html": buildPopupHtml({ whatIf: true }),
});
const port = srv.address().port;
for (const [outName, route, height] of [
  ["popup-machine", "/__popup_machine.html", 618],
  ["popup-whatif", "/__popup_whatif.html", 590],
]) {
  const outPath = join(sourceDir, outName + ".png");
  await execFileAsync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=2",
      `--window-size=400,${height}`,
      `--user-data-dir=${join(tmp, "profile")}`,
      `--screenshot=${outPath}`,
      "--virtual-time-budget=3000",
      `http://127.0.0.1:${port}${route}`,
    ]
  );
  console.log("captured", outName, `400x${height}@2x`);
}
srv.closeAllConnections?.();
srv.close();

// ---------------------------------------------------------------------------
// 2. Exact bread-slice SVG marks (matching shared/breadMarks.ts)
// ---------------------------------------------------------------------------
const SLICE =
  "M2,13 L2,6.4 C0.4,5.8 0.3,1.2 6,1.2 C11.7,1.2 11.6,5.8 10,6.4 L10,13 Q10,13.7 9.3,13.7 L2.7,13.7 Q2,13.7 2,13 Z";
const SHADES = {
  1: { fill: "#FBF3DF", crust: "#D4B880" },
  2: { fill: "#EDD29B", crust: "#BE9450" },
  3: { fill: "#DBA457", crust: "#A06C2A" },
  4: { fill: "#F39A0E", crust: "#9A5A0C" },
  0: { fill: "#2A1C14", crust: "#B8865E" },
};
const DARK_SCALE = { 1: 0.9, 2: 0.94, 3: 0.97 };
const round = (n) => Math.round(n * 100) / 100;
function breadSvg(shades, px = 26, dark = true) {
  const n = shades.length;
  const step = 3.5;
  const falloff = 0.8;
  const off = [0];
  if (n >= 2) {
    const k = n - 1;
    const weights = Array.from({ length: k }, (_, i) => Math.pow(falloff, k - 1 - i));
    const scale = (step * k) / weights.reduce((a, b) => a + b, 0);
    for (const w of weights) off.push(off[off.length - 1] + w * scale);
  }
  const last = off[n - 1];
  const body = shades
    .map((s, i) => {
      const c = SHADES[s];
      const shrink = dark ? (DARK_SCALE[s] ?? 1) : 1;
      const sc = shrink !== 1 ? ` translate(6,7.8) scale(${shrink}) translate(-6,-7.8)` : "";
      let extra = "";
      if (s === 4) {
        extra = `<path d="M3.4,4.2 Q4.4,2.7 6.6,2.6" fill="none" stroke="#FFF6D8" stroke-width="1" stroke-linecap="round"/>`;
      } else if (s === 0) {
        // Doesn't fit: a light cross on the burnt slice (reads like ✖️).
        extra = `<path d="M3.2,5.8 L8.8,11.4 M8.8,5.8 L3.2,11.4" fill="none" stroke="#F4EFE6" stroke-width="1.7" stroke-linecap="round"/>`;
      }
      return `<g transform="translate(${round(off[i])},0)${sc}"><path d="${SLICE}" fill="${c.fill}" stroke="${c.crust}" stroke-width="1.25" stroke-linejoin="round"/>${extra}</g>`;
    })
    .join("");
  const vbW = round(12 + last + 0.6);
  const vbH = 14.6;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-0.3 0 ${vbW} ${vbH}" height="${px}" width="${round((px * vbW) / vbH)}" style="display:block;flex:none">${body}</svg>`;
}

// Helper: crisp crop from 1477x1105 Hugging Face capture
function cropImg(file, { x, y, w, h, scale = 1, radius = 12, extraStyle = "" }) {
  const bw = Math.round(w * scale);
  const bh = Math.round(h * scale);
  const iw = Math.round(1477 * scale);
  const ih = Math.round(1105 * scale);
  const ml = Math.round(-x * scale);
  const mt = Math.round(-y * scale);
  return `<div class="shot" style="width:${bw}px;height:${bh}px;border-radius:${radius}px;${extraStyle}"><img src="${src(file)}" style="width:${iw}px;height:${ih}px;max-width:none;margin-left:${ml}px;margin-top:${mt}px"></div>`;
}

// ---------------------------------------------------------------------------
// 3. Shared CSS & Chrome Web Store slide layouts (1280x800, 440x280, 1400x560)
// ---------------------------------------------------------------------------
const css = `
@font-face{font-family:Barlow;font-weight:400;src:url(${fonts}/barlow-400.woff2)}
@font-face{font-family:Barlow;font-weight:500;src:url(${fonts}/barlow-500.woff2)}
@font-face{font-family:Barlow;font-weight:600;src:url(${fonts}/barlow-600.woff2)}
@font-face{font-family:"Barlow Condensed";font-weight:600;src:url(${fonts}/barlow-condensed-600.woff2)}
@font-face{font-family:"Plex Mono";font-weight:400;src:url(${fonts}/plex-mono-400.woff2)}
*{box-sizing:border-box;margin:0}
html,body{width:100%;height:100%;background:#13100c;color:#f4efe6;font:500 22px/1.38 Barlow,system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow:hidden}
.stage{position:relative;width:100%;height:100%;background:radial-gradient(1100px 620px at 82% -8%,#32210c 0%,#13100c 62%)}
.tag{display:inline-block;font:600 18px "Barlow Condensed",Barlow,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#f5a623;margin-bottom:10px}
h1{font:600 58px/1.02 "Barlow Condensed",Barlow,sans-serif;text-transform:uppercase;letter-spacing:.015em;color:#f4efe6}
h1 b{color:#f5a623;font-weight:600}
p.sub{color:#d7cebf;font-size:24px;line-height:1.35;margin-top:12px}
.shot{position:relative;border:1px solid #47392b;border-radius:12px;box-shadow:0 22px 60px rgba(0,0,0,.62);overflow:hidden;background:#ffffff}
.shot-dark{background:#14110d;border:1px solid #4c3b27;box-shadow:0 24px 64px rgba(0,0,0,.7),0 0 0 1px rgba(245,166,35,.12)}
.shot img{display:block}
.brand{position:absolute;right:52px;bottom:28px;display:flex;align-items:center;gap:12px}
.brand.left{left:56px;right:auto}
.brand img.l{width:40px;height:40px}
.brand img.w{height:26px}
.cards{display:flex;flex-direction:column;gap:16px}
.card{background:rgba(28,22,16,.88);border:1px solid #3d3022;border-radius:14px;padding:18px 22px;display:flex;gap:16px;align-items:flex-start}
.card .num{flex:none;width:36px;height:36px;border-radius:9px;background:rgba(245,166,35,.16);border:1px solid rgba(245,166,35,.45);color:#f5a623;font:600 22px/34px "Barlow Condensed",sans-serif;text-align:center}
.card h3{font:600 24px/1.15 Barlow,sans-serif;color:#f4efe6}
.card p{font-size:19px;line-height:1.32;color:#c9bfb0;margin-top:4px}
.legend-list{display:flex;flex-direction:column;gap:14px;margin-top:18px}
.legend-row{background:rgba(28,22,16,.82);border:1px solid #3a2e21;border-radius:12px;padding:13px 18px;display:flex;align-items:center;gap:18px}
.legend-icon{width:76px;display:flex;align-items:center;justify-content:center;flex:none}
.legend-text b{display:block;font:600 22px/1.15 Barlow,sans-serif;color:#f4efe6}
.legend-text span{display:block;font-size:18px;color:#bfb5a5;margin-top:2px}
.bullets{list-style:none;padding:0;margin-top:26px;display:flex;flex-direction:column;gap:18px}
.bullets li{display:flex;gap:14px;font-size:23px;line-height:1.32;color:#d2c8b9}
.bullets li::before{content:"";flex:none;width:11px;height:11px;margin-top:9px;background:#f5a623;border-radius:2px}
.bullets li b{color:#f4efe6;font-weight:600}
.cmd{display:inline-block;margin-top:10px;padding:7px 12px;font:400 16px/1.2 "Plex Mono",monospace;color:#f4efe6;background:#0e0a07;border:1px solid #3a2e22;border-radius:6px}
.cmd i{font-style:normal;color:#8a7d6c}
.priv-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:36px}
.priv-card{background:linear-gradient(160deg,rgba(36,28,19,.92),rgba(22,17,12,.92));border:1px solid #443525;border-radius:16px;padding:28px 30px}
.priv-stat{font:600 44px/1 "Barlow Condensed",sans-serif;color:#f5a623;letter-spacing:.02em;text-transform:uppercase}
.priv-title{font:600 25px/1.2 Barlow,sans-serif;color:#f4efe6;margin-top:10px}
.priv-desc{font-size:20px;line-height:1.38;color:#c7bdb0;margin-top:8px}
.hf-pill{display:inline-flex;align-items:center;gap:10px;background:#1f1811;border:1px solid #4a3a28;border-radius:10px;padding:8px 14px;font-size:18px;color:#e7dfd2}
.hf-pill b{color:#f5a623;font-weight:600}
.chip-row{display:flex;gap:8px;margin-top:16px}
.chip{display:inline-flex;align-items:center;gap:6px;background:#faf8f5;color:#2c2520;border:1px solid #d9d2c7;border-radius:7px;padding:5px 9px;font:600 13px/1 Barlow,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.35)}
.chip span.sz{color:#7c7267;font-weight:500}
`;

const page = (body) =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><div class="stage">${body}</div></body></html>`;
const brandR = `<div class="brand"><img class="l" src="${icons}/llama.png"><img class="w" src="${icons}/wordmark.png"></div>`;
const brandL = `<div class="brand left"><img class="l" src="${icons}/llama.png"><img class="w" src="${icons}/wordmark.png"></div>`;

const jobs = {
  // Slide 1: Hero — Hugging Face model header + large crisp GGUF panel with open More details tooltip + 3 steps
  "screenshot-1-hf-page": [
    1280,
    800,
    page(`
      <div style="position:absolute;left:56px;top:30px;right:56px">
        <h1>Will this model run <b>on your machine?</b></h1>
        <p class="sub" style="margin-top:8px">See VRAM, RAM, MoE experts and KV cache right on Hugging Face — before you download.</p>
      </div>

      <!-- Left column: HF model identity bar + 3 crisp callout cards -->
      <div style="position:absolute;left:56px;top:156px;width:540px">
        ${cropImg("hf-gemma4-clean.png", {
          x: 96,
          y: 86,
          w: 612,
          h: 92,
          scale: 0.882,
          radius: 11,
          extraStyle: "margin-bottom:20px;border:1px solid #4d3d2c",
        })}
        <div class="cards">
          <div class="card">
            <div class="num">1</div>
            <div>
              <h3>Click the toaster on Hugging Face</h3>
              <p>Reads only GGUF headers (~MB) — never downloads the model.</p>
            </div>
          </div>
          <div class="card">
            <div class="num">2</div>
            <div>
              <h3>Move the context slider</h3>
              <p>Every quant mark updates at once from 1k up to max context.</p>
            </div>
          </div>
          <div class="card">
            <div class="num">3</div>
            <div>
              <h3>Hover any mark for exact figures</h3>
              <p>Layers on GPU vs RAM, MoE experts, weights &amp; KV cache.</p>
            </div>
          </div>
        </div>
      </div>

      <!-- Right column: Large, razor-sharp 2x crop of the GGUF panel WITH tooltip open -->
      <div style="position:absolute;left:636px;top:152px">
        ${cropImg("hf-gemma4-tooltip.png", {
          x: 860,
          y: 344,
          w: 508,
          h: 654,
          scale: 0.94,
          radius: 14,
          extraStyle: "border:2px solid rgba(245,166,35,.65);box-shadow:0 24px 64px rgba(0,0,0,.7),0 0 36px rgba(245,166,35,.15)",
        })}
      </div>
      ${brandL}
    `),
  ],

  // Slide 2: Close-up of clean GGUF panel + REAL visual toast legend
  "screenshot-2-marks": [
    1280,
    800,
    page(`
      <div style="position:absolute;left:56px;top:28px;right:56px">
        <h1>Every quant, <b>marked at a glance</b></h1>
      </div>

      <!-- Left: Large clean GGUF panel -->
      <div style="position:absolute;left:56px;top:114px">
        ${cropImg("hf-gemma4-clean.png", {
          x: 860,
          y: 344,
          w: 508,
          h: 654,
          scale: 0.995,
          radius: 14,
          extraStyle: "border:1px solid #4d3d2c",
        })}
      </div>

      <!-- Right: Visual legend with REAL bread-slice SVGs -->
      <div style="position:absolute;left:592px;top:114px;width:632px">
        <span class="tag" style="margin-bottom:4px">What the toast marks mean</span>
        <div class="legend-list" style="margin-top:14px;gap:16px">
          <div class="legend-row">
            <div class="legend-icon">${breadSvg([1, 2, 3, 4], 28)}</div>
            <div class="legend-text"><b>All layers on GPU</b><span>Best fit — the whole model fits in VRAM at the slider's context</span></div>
          </div>
          <div class="legend-row">
            <div class="legend-icon">${breadSvg([1, 2, 3], 28)}</div>
            <div class="legend-text"><b>MoE: layers on GPU, experts in RAM</b><span>Active routing stays fast while experts live in RAM</span></div>
          </div>
          <div class="legend-row">
            <div class="legend-icon">${breadSvg([1, 2], 28)}</div>
            <div class="legend-text"><b>Partial GPU offload (50%+ layers)</b><span>Splits layers between VRAM and system RAM</span></div>
          </div>
          <div class="legend-row">
            <div class="legend-icon">${breadSvg([1], 28)}</div>
            <div class="legend-text"><b>Partial GPU offload (under 50%)</b><span>Mostly in RAM — runs slower</span></div>
          </div>
          <div class="legend-row">
            <div class="legend-icon">${breadSvg([0], 28)}</div>
            <div class="legend-text"><b>Not enough memory</b><span>Flagged before you waste gigabytes of bandwidth</span></div>
          </div>
        </div>
      </div>
      ${brandR}
    `),
  ],

  // Slide 3: Real popup — This machine
  "screenshot-3-machine": [
    1280,
    800,
    page(`
      <div style="position:absolute;left:60px;top:92px;width:620px">
        <span class="tag">This machine</span>
        <h1>Knows your RAM, <b>VRAM</b> and memory type</h1>
        <ul class="bullets">
          <li><span><b>Real free VRAM</b> needs the optional local helper: one command, offline, no account (AMD, NVIDIA, Intel &amp; Apple silicon)<br><code class="cmd"><i>PS&gt;</i> irm https://llamatoaster.com/helper.ps1 | iex</code></span></li>
          <li><span><b>Keep free sliders</b> — reserve memory for your OS and open apps</span></li>
          <li><span><b>Off / Manual / Auto</b> mode knob, plus dockable <b>Side panel</b></span></li>
          <li><span>Override VRAM size or memory type (Dedicated, Unified, CPU only) anytime</span></li>
        </ul>
      </div>
      <div class="shot shot-dark" style="position:absolute;left:748px;top:36px;width:454px;border-radius:16px">
        <img src="${src("popup-machine.png")}" style="width:454px">
      </div>
      ${brandL}
    `),
  ],

  // Slide 4: Killer feature — "What if I had more?" hardware simulator
  "screenshot-4-whatif": [
    1280,
    800,
    page(`
      <div style="position:absolute;left:60px;top:92px;width:620px">
        <span class="tag">Hardware simulator</span>
        <h1><b>What if</b> you had more memory?</h1>
        <p class="sub" style="margin-top:16px">Thinking about a GPU or RAM upgrade? Test any model against a bigger machine in one click.</p>
        <ul class="bullets">
          <li><span>Slide imagined <b>RAM and VRAM</b> up to workstation sizes</span></li>
          <li><span>Compare directly against your <b>real hardware bar</b></span></li>
          <li><span>Every open Hugging Face tab <b>updates live</b> as you drag</span></li>
        </ul>
      </div>
      <div class="shot shot-dark" style="position:absolute;left:748px;top:52px;width:454px;border-radius:16px">
        <img src="${src("popup-whatif.png")}" style="width:454px">
      </div>
      ${brandL}
    `),
  ],

  // Slide 5: Visual Privacy & Architecture cards (no empty black void)
  "screenshot-5-privacy": [
    1280,
    800,
    page(`
      <div style="position:absolute;left:64px;top:52px;right:64px">
        <span class="tag">Private by design</span>
        <h1>Runs in your browser. <b>Nothing is sent to us.</b></h1>
        <div class="priv-grid">
          <div class="priv-card">
            <div class="priv-stat">~MB only</div>
            <div class="priv-title">Reads only the GGUF header</div>
            <div class="priv-desc">Uses small HTTP Range requests to inspect model metadata — never downloads the weights.</div>
          </div>
          <div class="priv-card">
            <div class="priv-stat">100% local</div>
            <div class="priv-title">Stays on your device</div>
            <div class="priv-desc">Hardware readings, fit cache and settings live strictly in local browser storage.</div>
          </div>
          <div class="priv-card">
            <div class="priv-stat">Zero tracking</div>
            <div class="priv-title">No account, no analytics</div>
            <div class="priv-desc">No telemetry, no cookies, no backend servers of ours. Works only on huggingface.co.</div>
          </div>
          <div class="priv-card">
            <div class="priv-stat">MIT License</div>
            <div class="priv-title">Fully open source</div>
            <div class="priv-desc">Matches llama.cpp fit logic for Windows, macOS &amp; Linux. Audit the code on GitHub.</div>
          </div>
        </div>
      </div>
      ${brandR}
    `),
  ],

  // Small promo tile (440x280) — brand + headline + 3 mini quant chips for instant visual context
  "promo-small-440x280": [
    440,
    280,
    page(`
      <div style="position:absolute;left:24px;top:24px;right:24px;display:flex;align-items:center;gap:14px">
        <img src="${icons}/llama.png" style="width:66px;height:66px">
        <img src="${icons}/wordmark.png" style="height:34px">
      </div>
      <div style="position:absolute;left:24px;right:24px;top:108px">
        <h1 style="font-size:36px">Will this local model <b>run?</b></h1>
        <p class="sub" style="font-size:16px;margin-top:6px">VRAM &amp; RAM fit marks on Hugging Face GGUFs.</p>
        <div class="chip-row">
          <div class="chip">${breadSvg([1, 2, 3, 4], 15, false)}<span>Q4_K_M</span><span class="sz">7.3 GB</span></div>
          <div class="chip">${breadSvg([1, 2], 15, false)}<span>Q6_K</span><span class="sz">10.6 GB</span></div>
          <div class="chip">${breadSvg([0], 15, false)}<span>Q8_0</span><span class="sz">14.4 GB</span></div>
        </div>
      </div>
    `),
  ],

  // Marquee promo tile (1400x560) — brand + headline + fresh Gemma 4 panel with open tooltip
  "promo-marquee-1400x560": [
    1400,
    560,
    page(`
      <div style="position:absolute;left:64px;top:64px;width:660px">
        <div style="display:flex;align-items:center;gap:18px">
          <img src="${icons}/llama.png" style="width:96px;height:96px">
          <img src="${icons}/wordmark.png" style="height:48px">
        </div>
        <h1 style="font-size:66px;margin-top:34px">Will this local model <b>run on your machine?</b></h1>
        <p class="sub" style="font-size:25px;margin-top:16px">See which GGUF quants fit in VRAM &amp; RAM, right on Hugging Face.</p>
      </div>
      <div style="position:absolute;left:776px;top:24px">
        ${cropImg("hf-gemma4-tooltip.png", {
          x: 860,
          y: 344,
          w: 508,
          h: 640,
          scale: 1.08,
          radius: 14,
          extraStyle: "border:2px solid rgba(245,166,35,.55);box-shadow:0 24px 60px rgba(0,0,0,.7)",
        })}
      </div>
    `),
  ],
};

// Remove stale screenshot-4-privacy.png if present (replaced by screenshot-4-whatif.png + screenshot-5-privacy.png)
const oldPrivacy = join(media, "screenshot-4-privacy.png");
if (existsSync(oldPrivacy)) rmSync(oldPrivacy);

for (const [name, [w, h, html]] of Object.entries(jobs)) {
  const f = join(tmp, name + ".html");
  writeFileSync(f, html);
  const out = join(media, name + ".png");
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      `--window-size=${w},${h}`,
      `--user-data-dir=${join(tmp, "profile")}`,
      `--screenshot=${out}`,
      "--virtual-time-budget=4000",
      pathToFileURL(f).href,
    ],
    { stdio: "ignore" }
  );
  console.log("rendered", name, w + "x" + h);
}
rmSync(tmp, { recursive: true, force: true });
