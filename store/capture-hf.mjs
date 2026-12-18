// Captures the real Hugging Face model page with the built extension's content script (dist/content.js + content.css)
// run on it against a mocked chrome.* API (and web security off, standing in for the extension's host permissions) (headless Chrome will not run an unpacked extension's content scripts),
// for the Chrome Web Store screenshots. Writes store/media/source/hf-gemma4-{clean,tooltip}.png (1477x1105 css px @2x).
//   npm run build && node store/capture-hf.mjs
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..", "dist");
const out = join(here, "media", "source");
const profile = join(here, "build", "hf-profile");
const chrome = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = process.env.HF_URL ?? "https://huggingface.co/unsloth/gemma-4-26B-A4B-it-GGUF";
const PORT = 9333;
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
mkdirSync(out, { recursive: true });

const proc = spawn(chrome, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--window-size=1477,1105", "--hide-scrollbars", "--disable-web-security", "--no-first-run", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function json(path) {
  for (let i = 0; i < 60; i++) {
    try { return await (await fetch(`http://127.0.0.1:${PORT}${path}`)).json(); } catch { await sleep(250); }
  }
  throw new Error("Chrome did not start");
}
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (process.env.DEBUG_CDP && (d.method === 'Runtime.exceptionThrown' || d.method === 'Runtime.executionContextCreated' || d.method === 'Runtime.consoleAPICalled')) console.log(d.method, JSON.stringify(d.params).slice(0, 700)); if (d.id && pending.has(d.id)) { const { res, rej } = pending.get(d.id); pending.delete(d.id); d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result); } };
  const ready = new Promise((r) => (ws.onopen = r));
  return { ready, close: () => ws.close(), send: (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); }) };
}
const MOCK = {
  settings: { mode: "manual", ctx: 131072, marginMode: "preset", marginMib: 1024, ramMarginMode: "preset", ramMarginMib: 2048, unifiedOverride: null, cpuOnly: false, sidePanel: false, whatIf: false, whatIfRamMib: null, whatIfVramMib: null, moreDetails: true, hideNotices: false },
  theme: "light",
  gpu: { name: "AMD Radeon RX 6600 XT", vendor: "amd", architecture: "rdna2", unified: false, noGpu: false, vramMib: 8192, detectedAt: Date.now() },
  ramInfo: { type: "DDR4", mts: 3733, ratedMts: 3733, modules: 2 },
};
try {
  const page = (await json("/json/list")).find((t) => t.type === "page");
  const c = connect(page.webSocketDebuggerUrl); await c.ready;
  if (process.env.DEBUG_CDP) c.on = true;
  const ev = async (expression) => (await c.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
  await c.send("Page.enable"); await c.send("Runtime.enable");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1477, height: 1105, deviceScaleFactor: 2, mobile: false });
  await c.send("Page.setBypassCSP", { enabled: true });
  const MOCK_API = `(() => {
    const store = ${JSON.stringify(MOCK)};
    const pick = (k) => k == null ? { ...store } : typeof k === "string" ? { [k]: store[k] } : Array.isArray(k) ? Object.fromEntries(k.map((x) => [x, store[x]])) : Object.fromEntries(Object.entries(k).map(([x, d]) => [x, store[x] ?? d]));
    const GiB = 1024 ** 3;
    const noopEv = () => ({ addListener() {}, removeListener() {} });
    const connectors = [];
    const mkPort = (name) => { const msg = [], dis = []; return { name, onMessage: { addListener: (f) => msg.push(f) }, onDisconnect: { addListener: (f) => dis.push(f) }, _msg: msg, _dis: dis }; };
    const connect = ({ name } = {}) => {
      // A page-side port and a background-side port, joined: what one posts, the other receives.
      const a = mkPort(name), b = mkPort(name);
      a.postMessage = (m) => setTimeout(() => b._msg.forEach((f) => f(structuredClone(m), b)), 0);
      b.postMessage = (m) => setTimeout(() => a._msg.forEach((f) => f(structuredClone(m), a)), 0);
      a.disconnect = b.disconnect = () => {};
      b.sender = { url: location.href };
      setTimeout(() => connectors.forEach((f) => f(b)), 0);
      return a;
    };
    window.chrome = {
      storage: { local: { get: async (k) => pick(k), set: async (o) => { Object.assign(store, o); }, remove: async (k) => { delete store[k]; } }, sync: { get: async (k) => pick(k) }, onChanged: noopEv() },
      system: { memory: { getInfo: async () => ({ capacity: 31.9 * GiB, availableCapacity: 29 * GiB }) }, cpu: { getInfo: async () => ({ modelName: "AMD Ryzen 5 5600X 6-Core Processor", numOfProcessors: 12 }) } },
      runtime: { sendMessage: async () => null, getURL: (p) => p, getManifest: () => ({ version: "0.0.0" }), connect, onConnect: { addListener: (f) => connectors.push(f) }, onMessage: noopEv(), onStartup: noopEv(), onInstalled: noopEv() },
      action: { setPopup: async () => {} }, sidePanel: { setPanelBehavior: async () => {} },
    };
  })();`;
  await c.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK_API });
  await c.send("Page.navigate", { url: URL_ });
  for (let i = 0; i < 120 && !(await ev(`!!document.querySelector('div[class*="group/gguf"] button')`)); i++) await sleep(500);
  await sleep(1500);
  const css = readFileSync(join(dist, "content.css"), "utf8");
  await ev(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(css)}; document.head.append(s); })()`);
  // The page-side stand-in for the extension's service worker (it answers the content script's port), then the content script.
  await ev(readFileSync(join(dist, "background.js"), "utf8"));
  await ev(readFileSync(join(dist, "content.js"), "utf8"));
  for (let i = 0; i < 120 && !(await ev(`!!document.querySelector(".lt-toaster")`)); i++) await sleep(500);
  if (!(await ev(`!!document.querySelector(".lt-toaster")`))) { console.log(await ev(`[document.querySelectorAll('div[class*="group/gguf"]').length, document.querySelectorAll('div[class*="group/gguf"] button').length, [...document.querySelectorAll('[class*=gguf]')].slice(0,5).map(e=>e.tagName+"."+String(e.className).slice(0,80)).join(" ;; ")].join(" | ")`)); writeFileSync(join(out, "_debug.png"), Buffer.from((await c.send("Page.captureScreenshot", { format: "png" })).data, "base64")); throw new Error("toaster did not appear"); }
  await sleep(1000);
  if (process.env.DEBUG_CDP) console.log("FETCH", await ev(`fetch('https://huggingface.co/unsloth/gemma-4-26B-A4B-it-GGUF/resolve/main/gemma-4-26B-A4B-it-UD-IQ2_M.gguf', {headers:{range:'bytes=0-1023'},credentials:'omit'}).then(r=>r.status+' '+r.headers.get('content-range')).catch(e=>'ERR '+e)`));
  await ev(`document.querySelector(".lt-toaster").click()`);
  for (let i = 0; i < 120 && !(await ev(`document.querySelectorAll(".lt-mark").length > 10`)); i++) await sleep(500);
  await sleep(2500);
  if (process.env.DEBUG_CDP) console.log("STATE", await ev(`[document.querySelectorAll('.lt-mark').length, document.querySelector('.lt-bar')?.textContent, document.querySelector('.lt-warn')?.textContent].join(' | ')`));
  await ev(`document.activeElement?.blur(); window.scrollTo(0, 0)`);
  const shot = async (name) => writeFileSync(join(out, name), Buffer.from((await c.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await shot("hf-gemma4-clean.png");
  // Tooltip: hover the UD-Q6_K chip's bread mark.
  const hovered = await ev(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.querySelector(".lt-mark") && /UD-Q6_K\\b/.test(x.textContent) && !/XL/.test(x.textContent)); const m = b?.querySelector(".lt-mark"); if (!m) return false; m.dispatchEvent(new MouseEvent("mouseenter")); return true; })()`);
  if (!hovered) throw new Error("UD-Q6_K chip not found");
  await sleep(600);
  await shot("hf-gemma4-tooltip.png");
  console.log("captured hf-gemma4-clean.png, hf-gemma4-tooltip.png");
  c.close();
} finally { proc.kill(); }
