// LlamaToaster site script: the Hugging Face page simulation, the What if demo,
// the review switcher. The fit here is a simplified illustration with sample
// numbers; the extension runs its port of llama-fit-params on the real header.
// Memory is counted in binary units, as llama.cpp counts it, and labelled GB, as the extension labels it;
// file sizes are decimal GB, as Hugging Face shows them.

/*@REVIEW*//* ---------- Review switcher (remove before launch) ---------- */
(() => {
  const root = document.documentElement;
  const sync = (name, key) => {
    for (const input of document.querySelectorAll(`input[name="rv-${name}"]`)) {
      input.checked = input.value === root.dataset[name];
      input.addEventListener("change", () => {
        root.dataset[name] = input.value;
        try { localStorage.setItem(key, input.value); } catch {}
        try {
          const url = new URL(location.href);
          url.searchParams.set(name, input.value);
          history.replaceState(null, "", url);
        } catch {}
        drawScale(); remarkAll();
      });
    }
  };
  sync("style", "lt-site-style");
  sync("frame", "lt-site-frame");
  sync("bg", "lt-site-bg");
  sync("hf", "lt-site-hf");
  sync("head", "lt-site-head");
  sync("h1", "lt-site-h1");
})();/*@/REVIEW*/
/*@REVIEW*//* The mascot's sizes attributes are written for production (Toast); in the review, pick the copies
   by the size the mascot actually has, whatever style and headline are switched on. */
(() => {
  const imgs = document.querySelectorAll(".hero-mascot img");
  const fit = () => { for (const img of imgs) if (img.offsetWidth) img.sizes = `${img.offsetWidth}px`; };
  fit();
  addEventListener("resize", fit);
  for (const input of document.querySelectorAll('input[name^="rv-"]')) input.addEventListener("change", () => requestAnimationFrame(fit));
})();/*@/REVIEW*/

/* ---------- Bread marks: shared/breadMarks.ts of the app ---------- */
const SLICE = "M2,13 L2,6.4 C0.4,5.8 0.3,1.2 6,1.2 C11.7,1.2 11.6,5.8 10,6.4 L10,13 Q10,13.7 9.3,13.7 L2.7,13.7 Q2,13.7 2,13 Z";
// 1..3 pale to toasted, 4 golden, 0 burnt.
const SHADES = {
  1: ["#FBF3DF", "#D4B880"], 2: ["#EDD29B", "#BE9450"], 3: ["#DBA457", "#A06C2A"],
  4: ["#F39A0E", "#9A5A0C"], 0: ["#2A1C14", "#B8865E"],
};
const DARK_SCALE = { 1: 0.9, 2: 0.94, 3: 0.97 };

/** The slices of a mark, back to top (shared/breadMarks.ts stackShades). A GPU with
 * its own VRAM stacks 1 to 4 slices; fast unified memory has its own two marks. */
function stackShades(grade, scale = "gpu") {
  if (grade === 0) return [0];
  if (scale === "cpu") return [3];
  if (scale === "unified") return grade >= 4 ? [2, 4] : [2];
  return [1, 2, 3, 4].slice(0, grade);
}
const r2 = (n) => Math.round(n * 100) / 100;

function offsets(n, step = 3.5, falloff = 0.8) {
  if (n < 2) return [0];
  const k = n - 1;
  const w = Array.from({ length: k }, (_, i) => Math.pow(falloff, k - 1 - i));
  const scale = (step * k) / w.reduce((a, b) => a + b, 0);
  const out = [0];
  for (const x of w) out.push(out[out.length - 1] + x * scale);
  return out;
}

/** The demo is in Hugging Face's dark theme (Toast with the dark variant): marks drawn for a dark page. */
const hfDark = () => document.documentElement.dataset.style === "toast" && document.documentElement.dataset.hf === "dark";

function markSvg(grade, px = 15, dark = false, scale = "gpu") {
  const shades = stackShades(grade, scale);
  const off = offsets(shades.length);
  const body = shades.map((s, i) => {
    const [fill, crust] = SHADES[s];
    const sc = dark && DARK_SCALE[s] ? ` translate(6,7.8) scale(${DARK_SCALE[s]}) translate(-6,-7.8)` : "";
    let extra = "";
    if (s === 4) extra = `<path d="M3.4,4.2 Q4.4,2.7 6.6,2.6" fill="none" stroke="#FFF6D8" stroke-width="1" stroke-linecap="round"/>`;
    // Doesn't fit: a light cross on the burnt slice.
    if (s === 0) extra = `<path d="M3.2,5.8 L8.8,11.4 M8.8,5.8 L3.2,11.4" fill="none" stroke="#F4EFE6" stroke-width="1.7" stroke-linecap="round"/>`;
    return `<g transform="translate(${r2(off[i])},0)${sc}"><path d="${SLICE}" fill="${fill}" stroke="${crust}" stroke-width="1.25" stroke-linejoin="round"/>${extra}</g>`;
  }).join("");
  const vbW = r2(12 + off[off.length - 1] + 0.6);
  return `<svg viewBox="-0.3 0 ${vbW} 14.6" height="${px}" width="${r2((px * vbW) / 14.6)}" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** Not checked yet: a faint slice outline with a large question mark. */
function uncheckedSvg(px = 15, color = "#9ca3af", markColor = "#6b7280") {
  const w = r2((px * 12.6) / 14.6);
  return `<svg viewBox="-0.3 0 12.6 14.6" height="${px}" width="${w}" aria-hidden="true" focusable="false"><path d="${SLICE}" fill="none" stroke="${color}" stroke-opacity=".55" stroke-width="1" stroke-linejoin="round"/><text x="6" y="11.7" font-size="10.6" font-weight="800" text-anchor="middle" fill="${markColor}" font-family="system-ui, sans-serif">?</text></svg>`;
}

/* ---------- The model on the page ---------- */
const GB_TO_GIB = 1e9 / 2 ** 30;
const HF = "https://huggingface.co/";
// Sizes and header facts come from the real repos (Hugging Face API and each file's GGUF header).
// Layer counts, KV per 1k tokens and the dense share are rounded for this illustration.
const MODELS = {
  gemma: {
    repo: "unsloth/gemma-4-26B-A4B-it-GGUF", short: "unsloth’s Gemma 4 26B A4B",
    likes: "1.4k", dl: "6,090,716", size: "25B params", arch: "gemma4",
    tags: ["Image-Text-to-Text", "GGUF", "gemma4", "unsloth", "imatrix", "conversational"],
    layers: 30, moe: true,
    maxCtxK: 256,
    kvPerK: 0.0219,    // GiB of f16 KV cache per 1k tokens (sample)
    denseFrac: 0.12,   // share of the weights outside the MoE experts (sample)
    headerMiB: 15.1,   // Gemma 4's header: its 262k-token vocabulary makes it large
    facts: "MoE · 30 layers · 128 experts (8 active) · max context 256k",
    groups: [
      ["2-bit", [["UD-IQ2_XXS", 9.92], ["UD-IQ2_M", 10], ["UD-Q2_K_XL", 10.5]]],
      ["3-bit", [["UD-IQ3_XXS", 11.4], ["UD-IQ3_S", 11.3], ["UD-Q3_K_M", 12.7], ["UD-Q3_K_XL", 12.9]]],
      ["4-bit", [["UD-IQ4_XS", 13.6], ["UD-Q4_K_S", 16.5], ["MXFP4_MOE", 16.6], ["UD-IQ4_NL", 13.6], ["UD-Q4_K_M", 16.9], ["UD-Q4_K_XL", 17]]],
      ["5-bit", [["UD-Q5_K_S", 18.9], ["UD-Q5_K_M", 21.2], ["UD-Q5_K_XL", 21.2]]],
      ["6-bit", [["UD-Q6_K", 23.2], ["UD-Q6_K_XL", 23.3]]],
      ["8-bit", [["Q8_0", 26.9], ["UD-Q8_K_XL", 27.6], ["MTP", "Q8_0", "462 MB"]]],
      ["16-bit", [["BF16", 50.5], ["MTP", "BF16", "855 MB"], ["MTP", "F16", "855 MB"]]],
    ],
  },
  qwen4: {
    repo: "bartowski/Qwen4-35B-A3B-GGUF", short: "bartowski’s Qwen4 35B A3B",
    likes: "91", dl: "687,008", size: "56B params", arch: "qwen4exp",
    tags: ["Text Generation", "GGUF", "imatrix", "conversational"],
    card: `<p class="hf-h">Llamacpp imatrix Quantizations of Qwen4-35B-A3B by Qwen</p>
      <p>Using <a href="https://github.com/ggml-org/llama.cpp/" target="_blank" rel="noopener">llama.cpp</a> release <a href="https://github.com/ggml-org/llama.cpp/releases/tag/b12969" target="_blank" rel="noopener">b12969</a> for quantization.</p>
      <p>Original model: <a href="https://huggingface.co/Qwen/Qwen4-35B-A3B" target="_blank" rel="noopener">https://huggingface.co/Qwen/Qwen4-35B-A3B</a></p>`,
    layers: 40, moe: true,
    maxCtxK: 1024,
    kvPerK: 0.0054,    // only 11 of 41 layers keep a KV cache, compressed 4×
    denseFrac: 0.1,
    headerMiB: 10.5,
    facts: "MoE · 41 layers · 256 experts (8 active) · max context 1M",
    groups: [
      ["1-bit", [["IQ1_M", 21.8]]],
      ["2-bit", [["IQ2_XS", 23.6], ["IQ2_S", 24.5], ["IQ2_M", 25.5], ["Q2_K", 26.3]]],
      ["3-bit", [["IQ3_XXS", 27.9], ["IQ3_XS", 28.6], ["Q3_K_S", 28.6], ["Q3_K_M", 29.7], ["Q3_K_L", 30.5], ["IQ3_M", 31.5]]],
      ["4-bit", [["Q4_0", 32.2], ["IQ4_XS", 32.2], ["IQ4_NL", 34.7], ["Q4_1", 35.5], ["Q4_K_S", 35.8], ["Q4_K_M", 37.3], ["Q4_K_L", 39]]],
      ["5-bit", [["Q5_K_S", 41.2], ["Q5_K_M", 43.1]]],
      ["6-bit", [["Q6_K_S", 52], ["Q6_K", 53.3], ["Q6_K_L", 54.9]]],
      ["8-bit", [["Q8_0", 60]]],
      ["16-bit", [["BF16", 113]]],
    ],
  },
  nanbeige: {
    repo: "prithivMLmods/Nanbeige4.3-3B-GGUF", short: "prithivMLmods’ Nanbeige4.3 3B",
    likes: "2", dl: "9,089", size: "4B params", arch: "nanbeige",
    tags: ["Text Generation", "Transformers", "GGUF", "English", "Chinese", "agent", "imatrix", "conversational"],
    card: `<p class="hf-h">Nanbeige4.3-3B-GGUF</p>
      <p>Nanbeige4.3-3B is an open-weight compact agentic language model with a Looped Transformer architecture and a 512K context window.</p>
      <p>DFlash 2 — Speculative Decoding: Yes</p>`,
    // From the Q3_K_S header: 22 blocks, each run twice (nanbeige.num_loops = 2), so the KV cache
    // has 44 slots: 44 × 8 KV heads × (128 + 128) × 2 bytes = 176 MiB of f16 KV per 1k tokens.
    layers: 22, moe: false,
    maxCtxK: 512,
    kvPerK: 0.172,
    denseFrac: 1,
    headerMiB: 3.8,
    facts: "Dense · 23 layers, each block run twice · max context 512k",
    groups: [
      ["3-bit", [["IQ3_XXS", 1.78], ["IQ3_XS", 1.93], ["IQ3_S", 2], ["Q3_K_S", 2], ["IQ3_M", 2.08], ["Q3_K_M", 2.17], ["Q3_K_L", 2.31]]],
      ["4-bit", [["IQ4_XS", 2.38], ["Q4_0", 2.48], ["IQ4_NL", 2.49], ["Q4_K_S", 2.5], ["Q4_K_M", 2.57], ["Q4_1", 2.71]]],
      ["5-bit", [["Q5_0", 2.94], ["Q5_K_S", 2.94], ["Q5_K_M", 2.99], ["Q5_1", 3.17]]],
      ["6-bit", [["Q6_K", 3.42]]],
      ["8-bit", [["Q8_0", 4.43], ["DFLASH", "Q8_0", "931 MB"]]],
      ["16-bit", [["BF16", 8.34], ["DFLASH", "BF16", "1.75 GB"]]],
    ],
  },
};
// Only for the context demo (pillar 4): a dense model, every layer whole, no experts.
// Sizes from the repo; layers and KV layout from its GGUF header (qwen35: a full-attention
// layer every 4th of 64, 4 KV heads of 256, so 64 MiB of f16 KV per 1k tokens).
const DENSE = {
  repo: "mradermacher/Qwen3.8-27B-Ultra-Uncensored-Heretic-Native-MTP-Preserved-GGUF",
  layers: 64, moe: false, maxCtxK: 256, kvPerK: 0.0625, denseFrac: 1, headerMiB: 8.5,
  groups: [
    ["2-bit", [["Q2_K", 10.9]]],
    ["3-bit", [["Q3_K_S", 12.3], ["Q3_K_M", 13.5], ["Q3_K_L", 14.6]]],
    ["4-bit", [["IQ4_XS", 15.4], ["Q4_K_S", 15.8], ["Q4_K_M", 16.8]]],
    ["5-bit", [["Q5_K_S", 19], ["Q5_K_M", 19.5]]],
    ["6-bit", [["Q6_K", 22.4]]],
    ["8-bit", [["Q8_0", 29]]],
  ],
};
const GEMMA = MODELS.gemma;
let MODEL = GEMMA;

// Machines. Free = total minus what other apps hold.
const PRESETS = {
  gpu8: { caption: "an 8 GB GPU and 16 GB of RAM", vTotal: 8, vUsed: 1.3, rTotal: 16, rUsed: 3.5 },
  m1pro: { caption: "a MacBook Pro with an M1 Pro and 32 GB of unified memory", unified: true, total: 32, used: 7, gpuLimit: 25 },
  rtx3090: { caption: "an RTX 3090 (24 GB) and 64 GB of RAM", vTotal: 24, vUsed: 0.9, rTotal: 64, rUsed: 14 },
  // A VPS with no GPU: an 8 GB plan shows about 7.8 GiB, a headless OS holds about 0.6.
  vps8: { caption: "a VPS with 8 GB of RAM and no GPU", cpu: true, rTotal: 7.8, rUsed: 0.6 },
};
const MARGIN = 1.0;    // GiB left free on the GPU, like llama-fit-params' default target
const COMPUTE = 0.6;   // compute buffer on the GPU
const HOST_BUF = 0.1;  // buffers in RAM

// The extension's words for each mark (shared/fitGrade.ts fitGradeLabel).
const VERDICT = {
  4: "All layers on the GPU",
  3: "All layers on the GPU, experts in RAM",
  2: "Partial offload: half the layers or more on the GPU",
  1: "Partial offload: under half the layers on the GPU",
  0: "Not enough memory",
};
const verdict = (f) =>
  f.scale === "cpu" ? (f.grade ? "Fits in RAM" : VERDICT[0])
  : f.scale === "unified" && f.grade === 2 ? "Partial offload: some layers on the CPU" : VERDICT[f.grade];

function budget(m) {
  if (m.cpu) return { v: 0, r: m.rTotal - m.rUsed, unified: false, cpu: true };
  if (m.unified) {
    const free = m.total - m.used;
    return { v: Math.min(m.gpuLimit, free), free, unified: true };
  }
  return { v: m.vTotal - m.vUsed, r: m.rTotal - m.rUsed, unified: false };
}

/** Where a file of W GiB goes at ctxK thousand tokens on machine m. */
function fit(W, ctxK, m, M = MODEL) {
  const b = budget(m);
  const L = M.layers + 1; // blocks plus the output layer
  const kv = M.kvPerK * ctxK;
  const ramLeft = (gpuUse) => (b.unified ? b.free - gpuUse : b.r);
  // Fast unified memory grades 4 (all on the GPU), 2 (some layers on the CPU) or 0.
  const scale = b.unified ? "unified" : "gpu";
  const out = (grade, o) => ({ grade: scale === "unified" && grade > 0 && grade < 4 ? 2 : grade, scale, W, kv, b, M, ...o });
  // No GPU: everything sits in RAM, and the extension's CPU scale is 2 (fits in RAM) or 0.
  if (b.cpu) return { grade: W + kv + COMPUTE + HOST_BUF <= b.r ? 2 : 0, scale: "cpu", W, kv, b, M, gpuLayers: 0, gpuExp: null, wG: 0, wR: W, kvG: 0, kvR: kv };

  if (W + kv + COMPUTE + MARGIN <= b.v) return out(4, { gpuLayers: L, gpuExp: M.moe ? M.layers : null, wG: W, wR: 0, kvG: kv, kvR: 0 });

  const dense = W * M.denseFrac;
  const perExp = (W - dense) / M.layers;
  const room = b.v - dense - kv - COMPUTE - MARGIN;
  if (M.moe && room >= 0) {
    const gpuExp = Math.max(0, Math.min(M.layers, Math.floor(room / perExp)));
    const wG = dense + gpuExp * perExp;
    const wR = W - wG;
    if (wR + HOST_BUF <= ramLeft(wG + kv + COMPUTE)) return out(3, { gpuLayers: L, gpuExp, wG, wR, kvG: kv, kvR: 0 });
  }

  // Layers split between the GPU and the CPU: each block keeps its KV cache where it runs, as in
  // llama.cpp (and the extension's shared/fitSimulate.ts), so a layer on the GPU costs its weights
  // plus its share of the cache. The output layer keeps no cache.
  const perLayer = W / L;
  const kvPerLayer = kv / M.layers;
  const gpuLayers = Math.max(0, Math.min(L, Math.floor((b.v - COMPUTE - MARGIN) / (perLayer + kvPerLayer))));
  const wG = gpuLayers * perLayer;
  const wR = W - wG;
  const kvG = Math.min(gpuLayers, M.layers) * kvPerLayer;
  const kvR = kv - kvG;
  if (wR + kvR + HOST_BUF > ramLeft(wG + kvG + COMPUTE)) return out(0, { gpuLayers, gpuExp: null, wG, wR, kvG, kvR });
  return out(gpuLayers / L >= 0.5 ? 2 : 1, { gpuLayers, gpuExp: null, wG, wR, kvG, kvR });
}

const n1 = (x) => x.toFixed(1);
const ctxText = (k) => `${k}k`;

/** The More details table, as the extension's tooltip shows it. */
// Table semantics for screen readers: the corner cell is no header, the others say which way they point,
// and the "GB" divider is read as a unit.
const scoped = (html) => html
  .replace("<thead><tr><th></th>", "<thead><tr><td></td>")
  .replace(/<thead>([\s\S]*?)<\/thead>/, (m) => m.replace(/<th>/g, '<th scope="col">'))
  .replace(/<tbody>([\s\S]*)<\/tbody>/, (m) => m.replace(/<th>/g, '<th scope="row">'))
  .replace(/<td colspan="(\d)">GB<\/td>/, '<td colspan="$1"><span aria-hidden="true">GB</span><span class="sr-only">Memory in GB</span></td>');
function detailTable(f, showLimit = true) { return scoped(detailTableRaw(f, showLimit)); }
function detailTableRaw(f, showLimit = true) {
  const L = f.M.layers + 1;
  const usedG = f.wG + f.kvG + COMPUTE;
  const usedR = f.wR + f.kvR + HOST_BUF;
  const exp = f.gpuExp == null ? "" : `<tr><th>Experts</th><td>${f.gpuExp}</td><td>${f.M.layers - f.gpuExp}</td><td>${f.M.layers}</td></tr>`;
  if (f.b.cpu) {
    return `<table class="tt"><thead><tr><th></th><th>RAM</th></tr></thead><tbody>
      <tr><th>Layers</th><td>${L}</td></tr>
      <tr class="rule"><td colspan="2">GB</td></tr>
      <tr><th>Weights</th><td>${n1(f.W)}</td></tr>
      <tr><th>KV cache</th><td>${n1(f.kv)}</td></tr>
      <tr><th>Compute</th><td>${n1(COMPUTE)}</td></tr>
      <tr><th>Buffers</th><td>${n1(HOST_BUF)}</td></tr>
      <tr class="used"><th>Used</th><td>${n1(f.W + f.kv + COMPUTE + HOST_BUF)}</td></tr>
      ${showLimit ? `<tr class="lim"><th>Free RAM</th><td>${n1(f.b.r)}</td></tr>` : ""}</tbody></table>`;
  }
  if (f.b.unified) {
    return `<table class="tt"><thead><tr><th></th><th>Memory</th></tr></thead><tbody>
      <tr><th>Layers</th><td>${L}</td></tr>
      <tr class="rule"><td colspan="2">GB</td></tr>
      <tr><th>Weights</th><td>${n1(f.W)}</td></tr>
      <tr><th>KV cache</th><td>${n1(f.kv)}</td></tr>
      <tr><th>Compute</th><td>${n1(COMPUTE)}</td></tr>
      <tr class="used"><th>Used</th><td>${n1(f.W + f.kv + COMPUTE + HOST_BUF)}</td></tr>
      <tr class="lim"><th>GPU can use</th><td>${n1(f.b.v)}</td></tr></tbody></table>`;
  }
  return `<table class="tt"><thead><tr><th></th><th>VRAM</th><th>RAM</th><th>Total</th></tr></thead><tbody>
    <tr><th>Layers</th><td>${f.gpuLayers}</td><td>${L - f.gpuLayers}</td><td>${L}</td></tr>
    ${exp}
    <tr class="rule"><td colspan="4">GB</td></tr>
    <tr><th>Weights</th><td>${n1(f.wG)}</td><td>${n1(f.wR)}</td><td>${n1(f.W)}</td></tr>
    <tr><th>KV cache</th><td>${n1(f.kvG)}</td><td>${f.kvR ? n1(f.kvR) : "–"}</td><td>${n1(f.kv)}</td></tr>
    <tr><th>Compute</th><td>${n1(COMPUTE)}</td><td>–</td><td>${n1(COMPUTE)}</td></tr>
    <tr><th>Buffers</th><td>–</td><td>${n1(HOST_BUF)}</td><td>${n1(HOST_BUF)}</td></tr>
    <tr class="used"><th>Used</th><td>${n1(usedG)}</td><td>${n1(usedR)}</td><td>${n1(usedG + usedR)}</td></tr>
    ${showLimit ? `<tr class="lim"><th>Limit</th><td>${n1(f.b.v)}</td><td>${n1(f.b.r)}</td><td></td></tr>` : ""}</tbody></table>`;
}

/* ---------- Announcements: one status line, said once things settle ---------- */
const srStatus = document.getElementById("sr-status");
let announceTimer = 0;
function announce(text, delay = 500) {
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => {
    // The same words twice in a row are still read: clear first, then set.
    srStatus.textContent = "";
    requestAnimationFrame(() => { srStatus.textContent = text; });
  }, delay);
}

/* ---------- The Hugging Face page simulation ---------- */
const $ = (id) => document.getElementById(id);
const quantsEl = $("quants");
const toaster = $("toaster");
const barText = $("bar-text");
const factsEl = $("facts");
const ctx = $("ctx");
const ctxOut = $("ctx-out");
const more = $("more");
const tip = $("tip");
const hfModule = $("hf-module");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

let preset = PRESETS.gpu8;
let state = "idle"; // idle | reading | done
let runId = 0;      // bumps when another model is picked, so a running check stops
let chips = [];

// Files that ship next to a model and are not one (shared/hfAuxFiles.ts): Hugging Face's badge, no fit check.
const AUX = new Set(["MTP", "DFLASH"]);
const rowsHtml = (model) => model.groups.map(([bits, qs]) =>
    `<div class="lt-row"><span class="lt-bits">${bits}</span><div class="lt-chips">${qs.map((q) =>
      AUX.has(q[0])
        ? `<span class="hf-q mtp"><span class="mtp-b" aria-hidden="true">${q[0]}</span><span aria-hidden="true">${q[1]}</span><span class="sz" aria-hidden="true">${q[2]}</span><span class="sr-only">${q[0]} draft model ${q[1]}, ${q[2]}: no mark, it doesn’t run on its own</span></span>`
        : `<button type="button" class="hf-q" data-name="${q[0]}" data-gb="${q[1]}" tabindex="-1"><span class="lt-mark" aria-hidden="true"></span><span class="qn" aria-hidden="true">${q[0]}</span><span class="sz" aria-hidden="true">${q[1]} GB</span><span class="sr-only q-sr"></span><i class="prog" aria-hidden="true"></i></button>`
    ).join("")}</div></div>`
  ).join("");
/* The quant list keeps the height of the longest one whatever model is picked, so the demo
   doesn't jump. Measured off screen at the list's current width. Desktop only:
   on a phone the short lists keep their own height. */
const desktop = matchMedia("(min-width: 64rem)");
function lockQuantsHeight() {
  if (!desktop.matches) { quantsEl.style.minHeight = ""; return; }
  const probe = quantsEl.cloneNode(false);
  probe.removeAttribute("id");
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:${quantsEl.clientWidth}px;min-height:0`;
  quantsEl.after(probe);
  let h = 0;
  for (const m of Object.values(MODELS)) {
    probe.innerHTML = rowsHtml(m);
    for (const mk of probe.querySelectorAll(".lt-mark")) mk.innerHTML = uncheckedSvg();
    h = Math.max(h, probe.offsetHeight);
  }
  quantsEl.style.minHeight = `${h}px`;
  probe.remove();
}
new ResizeObserver(lockQuantsHeight).observe(quantsEl.parentElement);
desktop.addEventListener("change", lockQuantsHeight);
function buildHf() {
  chips = [];
  quantsEl.innerHTML = rowsHtml(MODEL);
  for (const el of quantsEl.querySelectorAll("button.hf-q")) {
    chips.push({ el, name: el.dataset.name, gb: Number(el.dataset.gb), read: false, fit: null });
  }
  if (chips[0]) chips[0].el.tabIndex = 0;   // one Tab stop for the list; arrow keys move inside it
  resetMarks();
}

function resetMarks() {
  for (const c of chips) {
    c.read = false;
    c.fit = null;
    c.el.classList.remove("reading", "done");
    c.el.style.removeProperty("--p");
    c.el.querySelector(".lt-mark").innerHTML = uncheckedSvg();
    c.el.querySelector(".q-sr").textContent = `${c.name}, ${c.gb} GB: not checked yet`;
  }
}

/* The context slider, as in the extension (src/ctxSlider.ts): continuous, 100 positions per
   doubling from 1k, the labelled anchors magnetic within 12 positions, capped at the model's
   maximum context. */
const CTX_MIN = 1024, PER_DOUBLING = 100, SNAP_RADIUS = 12;
function ctxFromSlider(pos) {
  const nearest = Math.round(pos / PER_DOUBLING);
  if (Math.abs(pos - nearest * PER_DOUBLING) <= SNAP_RADIUS) return CTX_MIN * 2 ** nearest;
  // Between two anchors' magnetic zones the doubling is stretched over what is left of it, so leaving
  // a zone moves on by one step instead of jumping past the values the zone covered.
  const from = Math.floor(pos / PER_DOUBLING);
  const t = (pos - from * PER_DOUBLING - SNAP_RADIUS) / (PER_DOUBLING - 2 * SNAP_RADIUS);
  const raw = CTX_MIN * 2 ** (from + t);
  const step = raw < 8192 ? 256 : raw < 65536 ? 1024 : 8192;
  return Math.max(CTX_MIN, Math.round(raw / step) * step);
}
// The inverse, as src/ctxSlider.ts: an anchor at its own position, any other value outside the zones.
function sliderFromCtx(c) {
  const x = Math.log2(Math.max(CTX_MIN, c) / CTX_MIN);
  const from = Math.floor(x + 1e-9);
  if (x - from < 1e-9) return from * PER_DOUBLING;
  return Math.round(from * PER_DOUBLING + SNAP_RADIUS + (x - from) * (PER_DOUBLING - 2 * SNAP_RADIUS));
}
const ctxLabel = (c) => c >= 1048576 ? `${+(c / 1048576).toFixed(2)}M` : `${+(c / 1024).toFixed(2)}k`;
let ctxTokens = 32768;
const ctxK = () => ctxTokens / 1024;
/* The number rolls to a new size instead of jumping (src/ctxTween.ts): it follows the target on a log
   scale, whole sizes on the way, the exact one on landing. Reduced motion skips the roll. */
function ctxRoller(render) {
  const TAU = 55, TAU_SETTLED = 18, SETTLE_MS = 60;
  const rollStep = (c) => { const K = 1024, M = 1048576; return c >= 1000 * K ? Math.max(1, Math.round(c / M)) * M : Math.max(1, Math.round(c / K)) * K; };
  let cur = null, target = 0, exact = 0, frame = 0, last = 0, setAt = 0;
  const tick = (now) => {
    const tau = performance.now() - setAt > SETTLE_MS ? TAU_SETTLED : TAU;
    const dt = Math.max(0, Math.min(64, now - last));
    const next = target + (cur - target) * Math.exp(-dt / tau);
    cur = Math.abs(next - target) < 0.004 ? target : next;
    last = now;
    if (cur === target) { frame = 0; render(exact); return; }
    render(rollStep(2 ** cur));
    frame = requestAnimationFrame(tick);
  };
  return (c) => {
    if (c !== exact) setAt = performance.now();
    exact = c;
    target = Math.log2(Math.max(1, c));
    if (cur == null || reduceMotion.matches) { if (frame) cancelAnimationFrame(frame); frame = 0; cur = target; render(c); return; }
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  };
}
/* The dots under the scale labels: lit up to the chosen context; the one the handle stands over hides.
   `edge` is the thumb's half-width: its centre runs edge … W - edge. */
function paintDots(ticksEl, slider, edge, on, under) {
  const ctxNow = ctxFromSlider(Number(slider.value));
  const knob = edge + (ticksEl.clientWidth - 2 * edge) * (Number(slider.value) / Number(slider.max || 1));
  for (const el of ticksEl.children) {
    el.classList.toggle(on, Number(el.dataset.ctx) <= ctxNow);
    el.classList.toggle(under, Math.abs(el.offsetLeft - knob) < edge);
  }
}
/* Ticks where the 22px thumb's centre sits: from 11px to W-11. */
function paintCtx() {
  const maxPos = sliderFromCtx(MODEL.maxCtxK * 1024);
  ctx.max = String(maxPos);
  ctxTokens = Math.min(ctxTokens, MODEL.maxCtxK * 1024);
  ctx.value = String(sliderFromCtx(ctxTokens));
  const ticks = [];
  for (let p = 0; p <= maxPos; p += PER_DOUBLING) ticks.push(`<span data-ctx="${CTX_MIN * 2 ** (p / PER_DOUBLING)}" style="left: calc(11px + (100% - 22px) * ${p / maxPos})">${ctxLabel(CTX_MIN * 2 ** (p / PER_DOUBLING))}</span>`);
  $("ctx-ticks").innerHTML = ticks.join("");
  paintCtxValue();
}
const rollCtx = ctxRoller((c) => { ctxOut.textContent = ctxLabel(c); });
function paintCtxValue() {
  rollCtx(ctxTokens);
  ctx.setAttribute("aria-valuetext", `${ctxLabel(ctxTokens)} tokens`);
  ctx.style.setProperty("--frac", Number(ctx.value) / Number(ctx.max));
  paintDots($("ctx-ticks"), ctx, 11, "lt-on", "lt-under");
}

function markChip(c, pop) {
  c.fit = fit(c.gb * GB_TO_GIB, ctxK(), preset);
  const mark = c.el.querySelector(".lt-mark");
  mark.innerHTML = markSvg(c.fit.grade, 15, hfDark(), c.fit.scale);
  if (pop) { mark.classList.remove("pop"); void mark.offsetWidth; mark.classList.add("pop"); }
  c.el.querySelector(".q-sr").textContent = `${c.name}, ${c.gb} GB: ${verdict(c.fit)}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The extension asks for the first 8 MiB, then 2 MiB at a time until the header ends.
function requests() {
  const out = [8];
  while (out[out.length - 1] < MODEL.headerMiB) out.push(out[out.length - 1] + 2);
  return out;
}

async function check() {
  if (state === "reading") return;
  state = "reading";
  updateHint();
  hideTip();
  resetMarks();
  toaster.classList.remove("lt-fire", "lt-fire-turn");
  toaster.classList.add("lt-spin");
  const total = chips.length;
  let done = 0;
  barText.textContent = `Toasting… read 0 of ${total} quants`;
  announce(`Checking ${total} quants for ${preset.caption}.`, 0);
  const fast = reduceMotion.matches;
  const queue = [...chips];
  const REQUESTS = requests();
  const FETCHED = REQUESTS[REQUESTS.length - 1];
  const run = runId;

  // Four headers at a time, as the extension reads them.
  const worker = async () => {
    while (queue.length && run === runId) {
      const c = queue.shift();
      c.el.classList.add("reading");
      for (const upTo of REQUESTS) {
        await sleep(fast ? 10 : 40 + Math.random() * 60);
        if (run !== runId) return;
        c.el.style.setProperty("--p", `${(upTo / FETCHED) * 100}%`);
      }
      c.el.classList.remove("reading");
      c.el.classList.add("done");
      c.read = true;
      if (done === 0) factsEl.textContent = MODEL.facts;
      markChip(c, !fast);
      done++;
      barText.textContent = `Toasting… read ${done} of ${total} quants`;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (run !== runId) return; // another model was picked meanwhile

  toaster.classList.remove("lt-spin");
  void toaster.offsetWidth;
  toaster.classList.add("lt-fire", "lt-fire-turn");
  barText.textContent = "Checked for this machine. Click to check again.";
  state = "done";
  announce(`Checked ${total} quants for ${preset.caption}. ${summary()}`, 0);
}

// How many quants get each verdict, best first: what a glance at the marks tells.
function summary() {
  const by = new Map();
  for (const c of [...chips].filter((x) => x.fit).sort((a, b) => b.fit.grade - a.fit.grade)) {
    const v = verdict(c.fit);
    by.set(v, (by.get(v) ?? 0) + 1);
  }
  return [...by].map(([v, n]) => `${n}: ${v}`).join(". ") + ".";
}

function remarkAll() {
  for (const c of chips) if (c.read) markChip(c, false);
}

toaster.addEventListener("click", check);
barText.addEventListener("click", check);

// Every chip is re-marked once per frame while dragging.
let ctxFrame = 0;
ctx.addEventListener("input", () => {
  ctxTokens = Math.min(ctxFromSlider(Number(ctx.value)), MODEL.maxCtxK * 1024);
  paintCtxValue();
  if (!ctxFrame) ctxFrame = requestAnimationFrame(() => { ctxFrame = 0; remarkAll(); });
  if (state === "done") announce(`At ${ctxLabel(ctxTokens)} context: ${summary()}`);
});
paintCtx();

for (const r of document.querySelectorAll('input[name="preset"]')) {
  r.addEventListener("change", () => {
    preset = PRESETS[r.value];
    $("cap-machine").textContent = preset.caption;
    remarkAll(); // the headers are cached: another machine re-marks at once
    if (state === "done") announce(`${preset.caption}: ${summary()}`);
  });
}

// A soft glow pulses under the toaster until it is first clicked, only while
// the tab is in front and the toaster is on screen.
let toasterInView = false;
function updateHint() {
  toaster.classList.toggle("hint", state === "idle" && toasterInView && document.visibilityState === "visible");
}
new IntersectionObserver((entries) => {
  toasterInView = entries.some((e) => e.isIntersecting);
  updateHint();
}).observe(toaster);
document.addEventListener("visibilitychange", updateHint);
// Most visitors never click the toaster, so the demo toasts once by itself when the toaster's box is in view,
// as the extension's Auto mode does. The click still checks again.
let autoRan = false;
new IntersectionObserver((entries, io) => {
  if (autoRan || !entries.some((e) => e.isIntersecting)) return;
  autoRan = true;
  io.disconnect();
  setTimeout(() => { if (state === "idle") check(); }, reduceMotion.matches ? 0 : 600);
}, { threshold: 0.9 }).observe(toaster.closest(".lt-box"));

/* ---------- Another sample model: the name on the page opens a short list ---------- */
const menu = $("model-menu");
const hfCard = document.querySelector('[data-m="card"]');
const gemmaCard = hfCard.innerHTML;
let menuFrom = null;
const setAll = (key, fn) => { for (const el of document.querySelectorAll(`[data-m="${key}"]`)) fn(el); };

for (const b of document.querySelectorAll(".hf-pick")) b.addEventListener("click", () => { menuFrom = b; });
menu.addEventListener("toggle", (e) => {
  for (const b of document.querySelectorAll(".hf-pick")) b.setAttribute("aria-expanded", String(e.newState === "open"));
  if (e.newState !== "open" || !menuFrom) return;
  const r = menuFrom.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(r.left, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${r.bottom + 6}px`;
  menu.querySelector('[aria-current="true"]')?.focus();
});
addEventListener("scroll", () => { if (menu.matches(":popover-open")) menu.hidePopover(); }, { passive: true });

function pickModel(key) {
  const m = MODELS[key];
  if (!m || m === MODEL) return;
  MODEL = m;
  const [org, name] = m.repo.split("/");
  const url = HF + m.repo;
  setAll("org", (el) => { el.textContent = org; });
  setAll("name", (el) => { el.textContent = name; });
  setAll("url", (el) => { el.textContent = url.replace("https://", ""); });
  setAll("likes", (el) => { el.textContent = m.likes; });
  setAll("dl", (el) => { el.textContent = m.dl; });
  setAll("size", (el) => { el.textContent = m.size; });
  setAll("arch", (el) => { el.textContent = m.arch; });
  setAll("tags", (el) => { el.innerHTML = m.tags.map((t) => `<span>${t}</span>`).join(""); });
  setAll("card-link", (el) => { el.href = url; });
  setAll("use-link", (el) => { el.href = url; });
  setAll("files-link", (el) => { el.href = `${url}/tree/main`; });
  setAll("community-link", (el) => { el.href = `${url}/discussions`; });
  hfCard.innerHTML = m.card ? `${m.card}<i style="--w:88%"></i><i style="--w:70%"></i><i style="--w:81%"></i><i style="--w:45%"></i><i style="--w:62%"></i>` : gemmaCard;
  for (const el of document.querySelectorAll(".hf-pick-sr")) el.textContent = `Sample model: ${m.repo}. Choose another`;
  for (const b of menu.querySelectorAll("[data-model]")) b.setAttribute("aria-current", String(b.dataset.model === key));
  $("cap-model").textContent = m.short;

  // A new page: nothing read yet.
  runId++;
  state = "idle";
  hideTip();
  toaster.classList.remove("lt-spin", "lt-fire", "lt-fire-turn");
  barText.textContent = "Will it fit? Click the toaster to check.";
  factsEl.textContent = "";
  paintCtx(); // the slider ends at this model's maximum context
  buildHf();
  updateHint();
  check(); // a picked model is checked straight away, as Auto mode would
}
menu.addEventListener("click", (e) => {
  const b = e.target.closest("[data-model]");
  if (!b) return;
  pickModel(b.dataset.model);
  menu.hidePopover();
  menuFrom?.focus();
});

/* ---------- Tooltips: black, as on Hugging Face and in the popup ---------- */
function placeTip(tipEl, box, el) {
  const b = box.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const t = tipEl.getBoundingClientRect();
  let left = r.left - b.left + r.width / 2 - t.width / 2;
  left = Math.max(4, Math.min(left, b.width - t.width - 4));
  let top = r.top - b.top - t.height - 10;
  tipEl.classList.toggle("below", top < -b.top + 4);
  if (top < -b.top + 4) top = r.bottom - b.top + 10;
  tipEl.style.left = `${left}px`;
  tipEl.style.top = `${top}px`;
  tipEl.style.setProperty("--arrow-x", `${r.left - b.left + r.width / 2 - left}px`);
}

function showTip(el) {
  const c = chips.find((x) => x.el === el);
  if (!c) return;
  tip.innerHTML = c.fit
    ? `<p class="tv">${verdict(c.fit)}</p>${more.checked ? `<p class="tf"><span>Model</span>${MODEL.layers + 1} layers · ${c.name}<span>Context</span>${(ctxK() * 1024).toLocaleString("en-US")} tokens</p>${detailTable(c.fit)}` : ""}`
    : `<p class="tv">Not checked yet. Click the toaster.</p>`;
  tip.hidden = false;
  placeTip(tip, hfModule, el);
}
function hideTip() { tip.hidden = true; }
quantsEl.addEventListener("pointerover", (e) => { const b = e.target.closest("button.hf-q"); if (b) showTip(b); });
quantsEl.addEventListener("pointerout", (e) => { if (!e.relatedTarget?.closest?.("button.hf-q")) hideTip(); });
quantsEl.addEventListener("focusin", (e) => { const b = e.target.closest("button.hf-q"); if (b) showTip(b); });
quantsEl.addEventListener("focusout", hideTip);
quantsEl.addEventListener("focusin", (e) => {
  const b = e.target.closest("button.hf-q");
  if (b) for (const c of chips) c.el.tabIndex = c.el === b ? 0 : -1;
});
quantsEl.addEventListener("keydown", (e) => {
  const list = chips.map((c) => c.el);
  const i = list.indexOf(document.activeElement);
  if (i < 0) return;
  const to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  list[Math.max(0, Math.min(list.length - 1, to))].focus();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { hideTip(); hideMemTip(); } });

buildHf();

/* ---------- Pillar 3: the memory bar and Keep free ---------- */
const VRAM = 24;
const APPS = [
  // Biggest at the right edge of "in use", as in the popup.
  { name: "Coding agent", gib: 1.8, cls: "a2" },
  { name: "Browser", gib: 1.4, cls: "a1" },
  { name: "OS", gib: 0.9, cls: "a0" },
  { name: "Other", gib: 0.5, cls: "" },
];
const USED = APPS.reduce((a, x) => a + x.gib, 0);
const memTip = $("mem-tip");
const membox = $("membox");
const membar = $("membar");
const keep = $("keep");
const pct = (g) => `${(g / VRAM) * 100}%`;

membar.insertAdjacentHTML("afterbegin",
  `<b class="m-free" tabindex="0" role="img" aria-label="Free ${n1(VRAM - USED)} GB" data-tip="Free ${n1(VRAM - USED)} GB" style="width:${pct(VRAM - USED)}"></b>`);
$("m-other").style.width = pct(USED);
$("m-other").innerHTML = APPS.map((a) =>
  `<b class="app ${a.cls}" tabindex="0" role="img" aria-label="${a.name} ${n1(a.gib)} GB" data-tip="${a.name} ${n1(a.gib)} GB" style="width:${(a.gib / USED) * 100}%"></b>`).join("");
$("m-llama").remove();

function showMemTip(el) {
  memTip.textContent = el.dataset.tip;
  memTip.hidden = false;
  placeTip(memTip, membox, el);
}
function hideMemTip() { memTip.hidden = true; }
membar.addEventListener("pointerover", (e) => { const b = e.target.closest("[data-tip]"); if (b) showMemTip(b); });
membar.addEventListener("pointerout", hideMemTip);
membar.addEventListener("focusin", (e) => { const b = e.target.closest("[data-tip]"); if (b) showMemTip(b); });
membar.addEventListener("focusout", hideMemTip);

function paintKeep() {
  const k = Number(keep.value);
  const now = Math.abs(k - USED) < 0.05;
  $("m-keep").style.width = pct(k);
  $("keep-out").textContent = `${n1(k)} GB`;
  keep.setAttribute("aria-valuetext", `${n1(k)} GB${now ? ", what apps hold now" : ""}`);
  keep.style.setProperty("--frac", k / VRAM);
  $("keep-now").classList.toggle("on", now);
  $("mem-count").textContent = `${n1(VRAM - k)} GB`;
  // As on Hugging Face: red while nothing is kept free, yellow while less is kept than apps hold.
  const which = k < 0.05 ? "none" : k + 0.05 >= USED ? "ok" : "short";
  for (const n of document.querySelectorAll("#notices .notice")) {
    n.classList.toggle("on", n.dataset.n === which);
    if (n.dataset.n === which) n.setAttribute("aria-current", "true"); else n.removeAttribute("aria-current");
  }
  return which;
}
keep.addEventListener("change", () => {
  const n = document.querySelector("#notices .notice.on");
  announce(`Keep free ${n1(Number(keep.value))} GB. ${n?.textContent.trim() ?? ""}`);
});
$("mem-free").textContent = `${n1(VRAM - USED)} GB`;
keep.value = String(USED);
keep.addEventListener("input", paintKeep);
$("keep-now").addEventListener("click", () => { keep.value = String(USED); paintKeep(); });
paintKeep();

/* ---------- Pillar 4: the context slider re-marks everything live ---------- */
const live = $("ctx-live");
const liveOut = $("ctx-live-out");
const liveChips = $("quants-live");
const detail = $("detail");
// A dense model (every layer whole, no experts to move) on a sample machine; its size is not shown,
// the point is how the marks move with the context.
const LIVE = DENSE;
// The same 24 GB card as Keep free above: what that lever keeps free is not the model's.
const DEMO = { vTotal: VRAM, vUsed: Number(keep.value), rTotal: 16, rUsed: 5 };
// The quant the breakdown shows; a click on another chip picks that one.
let LIVE_Q = ["Q4_K_M", 16.8];

liveChips.innerHTML = LIVE.groups.map(([, qs]) => qs.filter((q) => q[0] !== "MTP").map((q) =>
  `<button type="button" class="chip" data-q="${q[0]}" data-gb="${q[1]}" aria-pressed="${q[0] === LIVE_Q[0]}" aria-controls="detail"><span class="mark" aria-hidden="true"></span><span aria-hidden="true">${q[0]}</span><span class="size" aria-hidden="true">${q[1]} GB</span><span class="sr-only chip-sr"></span></button>`).join("")).join("");
const liveEls = [...liveChips.querySelectorAll(".chip")];
liveChips.addEventListener("click", (e) => {
  const b = e.target.closest("button.chip");
  if (!b || b.dataset.q === LIVE_Q[0]) return;
  LIVE_Q = [b.dataset.q, Number(b.dataset.gb)];
  for (const el of liveEls) el.setAttribute("aria-pressed", String(el === b));
  paintLive();
  announce(liveSummary(), 150);
});

// Where one quant's memory goes, drawn as two bars on one scale.
const SCALE_GIB = 24;
function partsBar(label, parts) {
  const sum = parts.reduce((a, p) => a + p[1], 0);
  return `<div class="pbar"><span class="pl">${label}</span><span class="pt">${parts.map(([cls, g, name]) =>
    `<i class="${cls}" style="width:${(g / SCALE_GIB) * 100}%" title="${name} ${n1(g)} GB"></i>`).join("")}</span><span class="pv mono">${n1(sum)} GB</span></div>`;
}

// The same continuous slider as the demo's, to this model's maximum context; labels every other doubling.
let liveTokens = 32768;
{
  const maxPos = sliderFromCtx(LIVE.maxCtxK * 1024);
  live.max = String(maxPos);
  live.value = String(sliderFromCtx(liveTokens));
  const ticks = [];
  for (let p = 0; p <= maxPos; p += 2 * PER_DOUBLING) ticks.push(`<span data-ctx="${CTX_MIN * 2 ** (p / PER_DOUBLING)}" style="left: calc(11px + (100% - 22px) * ${p / maxPos})">${ctxLabel(CTX_MIN * 2 ** (p / PER_DOUBLING))}</span>`);
  $("ctx-live-ticks").innerHTML = ticks.join("");
}
// The number over the slider rolls; "tokens" stays quiet beside it, as in the popup.
const rollLive = ctxRoller((c) => {
  let num = liveOut.querySelector(".num");
  if (!num) {
    num = Object.assign(document.createElement("span"), { className: "num" });
    liveOut.replaceChildren(num, " ", Object.assign(document.createElement("span"), { className: "unit", textContent: "tokens" }));
  }
  num.textContent = ctxLabel(c);
});
function paintLive() {
  const k = liveTokens / 1024;
  rollLive(liveTokens);
  live.setAttribute("aria-valuetext", `${ctxLabel(liveTokens)} tokens`);
  live.style.setProperty("--frac", Number(live.value) / Number(live.max));
  paintDots($("ctx-live-ticks"), live, 11, "on", "under");
  for (const el of liveEls) {
    const f = fit(Number(el.dataset.gb) * GB_TO_GIB, k, DEMO, LIVE);
    const g = String(f.grade);
    if (el.dataset.g !== g) {
      el.dataset.g = g;
      el.className = `chip g${g}`;
      const mark = el.querySelector(".mark");
      mark.innerHTML = markSvg(f.grade, 15, true);
      el.querySelector(".chip-sr").textContent = `${el.dataset.q}, ${el.dataset.gb} GB: ${verdict(f)}`;
      if (!reduceMotion.matches) { mark.classList.remove("pop"); void mark.offsetWidth; mark.classList.add("pop"); }
    }
  }
  const f = fit(LIVE_Q[1] * GB_TO_GIB, k, DEMO, LIVE);
  detail.innerHTML = `<p class="detail-h"><strong>${LIVE_Q[0]}</strong> <span class="muted">${verdict(f)} · ${ctxLabel(liveTokens)} context</span></p>
    <div class="pbars" aria-hidden="true">
      ${partsBar("GPU", [["w", f.wG, "Weights"], ["kvc", f.kvG, "KV cache"], ["c", COMPUTE, "Compute"]])}
      ${partsBar("RAM", [["w", f.wR, "Weights"], ["kvc", f.kvR, "KV cache"], ["c", HOST_BUF, "Buffers"]])}
      <p class="pkey muted"><span><i class="w"></i>weights</span><span><i class="kvc"></i>KV cache</span><span><i class="c"></i>compute and buffers</span></p>
    </div>
    ${detailTable(f, f.grade === 0)}`;
}
// The breakdown in one sentence, for the status line.
function liveSummary() {
  const f = fit(LIVE_Q[1] * GB_TO_GIB, liveTokens / 1024, DEMO, LIVE);
  return `${LIVE_Q[0]} at ${ctxLabel(liveTokens)} context: ${verdict(f)}. ${n1(f.wG + f.kvG + COMPUTE)} GB on the GPU, ${n1(f.wR + f.kvR + HOST_BUF)} GB in RAM.`;
}
let liveFrame = 0;
const repaintLive = () => { if (!liveFrame) liveFrame = requestAnimationFrame(() => { liveFrame = 0; paintLive(); }); };
live.addEventListener("input", () => {
  liveTokens = Math.min(ctxFromSlider(Number(live.value)), LIVE.maxCtxK * 1024);
  repaintLive();
  announce(liveSummary());
});
// Keep free (pillar 3) sets how much of the card the marks here may use.
function syncKeep() {
  DEMO.vUsed = Number(keep.value);
  $("ctx-vram").textContent = `${n1(VRAM - DEMO.vUsed)} GB`;
  $("ctx-keep").textContent = `${n1(DEMO.vUsed)} GB`;
  repaintLive();
}
keep.addEventListener("input", syncKeep);
$("keep-now").addEventListener("click", syncKeep);
syncKeep();
paintLive();

/* ---------- The scale legend (pillar 4) ---------- */
function drawScale() {
  const dark = document.documentElement.dataset.style === "toast";
  $("scale").innerHTML = [4, 3, 2, 1, 0]
    .map((g) => `<li><span class="n">${g}</span><span>${markSvg(g, 18, dark)}</span><span>${VERDICT[g]}${g === 3 ? " (MoE models only)" : ""}</span></li>`)
    .join("");
}
drawScale();

/* ---------- The thesis on the first screen: all of it or none of it ----------
   On a desktop window the first screen may end anywhere. Where it would cut through the thesis, the thesis
   moves down just past the bottom edge, so it never peeks in half. Runs before the glide below, which
   measures the thesis where it ends up. Phones are left alone: their bars come and go while scrolling. */
(() => {
  const section = document.querySelector(".thesis");
  const text = section?.querySelector("p");
  if (!text) return;
  const desk = matchMedia("(min-width: 64rem)");
  let width = 0, height = 0;
  const place = () => {
    if (innerWidth === width && innerHeight === height) return;
    width = innerWidth; height = innerHeight;
    section.style.marginTop = "";
    if (!desk.matches) return;
    const r = text.getBoundingClientRect();
    const top = r.top + scrollY, bottom = r.bottom + scrollY;
    if (top < innerHeight && bottom > innerHeight) section.style.marginTop = `${Math.ceil(innerHeight - top) + 16}px`;
  };
  addEventListener("resize", place);
  document.fonts?.ready.then(() => { width = 0; place(); });
  place();
})();

/* ---------- First scroll on Full HD: one smooth glide to the demo with the thesis under it ----------
   Toast on wide screens under 2K: the first wheel turn down from the top scrolls smoothly to where the
   thesis ends just above the bottom edge, with the demo still in view; a turn up from there goes back
   to the top. The headline column moves down by the same amount, so it stays where it was. */
(() => {
  const root = document.documentElement;
  const wide = matchMedia("(min-width: 90rem) and (max-height: 71.99rem)");
  const on = () => wide.matches && root.dataset.style === "toast";
  const target = () => {
    const t = document.querySelector(".thesis p");
    return t ? Math.max(0, Math.round(t.getBoundingClientRect().bottom + scrollY + 32 - innerHeight)) : 0;
  };
  // Where CSS can tie the slide to the scroll, it only needs the distance; else the script moves it.
  const linked = CSS.supports("animation-timeline: scroll()");
  const setEnd = () => root.style.setProperty("--glide-end", `${on() ? target() : 0}px`);
  let frame = 0;
  const glide = () => {
    frame = 0;
    root.style.setProperty("--glide", on() ? `${Math.min(scrollY, target())}px` : "0px");
  };
  if (!linked) addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(glide); }, { passive: true });
  addEventListener("resize", () => { setEnd(); if (!linked) glide(); });
  document.fonts?.ready.then(setEnd);
  setEnd();
  if (!linked) glide();
  addEventListener("wheel", (e) => {
    if (!on() || e.ctrlKey || e.shiftKey) return;
    const to = target();
    if (to < 8) return;
    const behavior = reduceMotion.matches ? "auto" : "smooth";
    if (e.deltaY > 0 && scrollY < to - 2) { e.preventDefault(); scrollTo({ top: to, behavior }); }
    else if (e.deltaY < 0 && scrollY > 2 && scrollY <= to + 2) { e.preventDefault(); scrollTo({ top: 0, behavior }); }
  }, { passive: false });
})();

/* ---------- Demo caption: one sentence a line, unless the first one wraps ----------
   When the first sentence takes more than one line, the second follows it on the same
   line if it fits there whole; otherwise it starts its own line. */
(() => {
  const cap = document.querySelector(".hero-demo figcaption");
  if (!cap) return;
  const [first, second] = cap.querySelectorAll(".cap-s");
  if (!first || !second) return;
  let lastW = -1;
  // Lines an inline element spans: its boxes split at inner elements too, so count distinct line tops.
  const lines = (el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size;
  const lay = () => {
    cap.classList.add("cap-flow");
    const flows = lines(first) > 1 && lines(second) === 1;
    if (!flows) cap.classList.remove("cap-flow");
  };
  new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width);
    if (w !== lastW) { lastW = w; lay(); }
  }).observe(cap);
  new MutationObserver(lay).observe(first, { childList: true, subtree: true, characterData: true });
  document.fonts?.ready.then(lay);
})();

/* ---------- Mascot: a click turns the steam over the toast on and off ---------- */
document.querySelector(".hero-mascot")?.addEventListener("click", (e) => e.currentTarget.classList.toggle("steaming"));

/* ---------- The header's page links follow the section in view ---------- */
(() => {
  const nav = document.querySelector(".nav[data-spy]");
  if (!nav) return;
  const links = [...nav.querySelectorAll('a[href^="#"]')];
  const pairs = links.map((a) => [a, document.querySelector(a.getAttribute("href"))]).filter(([, el]) => el);
  let frame = 0;
  // Every top-level section counts, so a section without a link (Keep free, the marks, the comparison)
  // clears the highlight instead of leaving it on the link above.
  const sections = [...document.querySelectorAll("main > section")];
  const pick = () => {
    frame = 0;
    const line = innerHeight * 0.35;
    let curSection = sections[0];
    for (const el of sections) if (el.getBoundingClientRect().top <= line) curSection = el;
    const cur = pairs.find(([, el]) => el === curSection)?.[0] ?? (curSection.classList.contains("thesis") ? pairs[0][0] : null);
    for (const a of links) a === cur ? a.setAttribute("aria-current", "location") : a.removeAttribute("aria-current");
  };
  addEventListener("scroll", () => { frame ||= requestAnimationFrame(pick); }, { passive: true });
  addEventListener("resize", pick);
  pick();
})();

/* ---------- Phones and tablets: the extension needs a desktop browser ----------
   On a touch device the store buttons share the link (or copy it), so it can be opened on a computer. */
(() => {
  const touch = matchMedia("(hover: none) and (pointer: coarse)");
  if (!touch.matches) return;
  for (const a of document.querySelectorAll("a[data-store]")) {
    const small = a.dataset.store === "small";
    if (small) {
      a.querySelector(".btn-label").textContent = "Send link";
      a.querySelector(".btn-sr").textContent = "Send the link to your computer";
    } else {
      a.textContent = "Send the link";
    }
    a.addEventListener("click", async (e) => {
      e.preventDefault();
      const url = a.href;
      try {
        if (navigator.share) { await navigator.share({ title: "LlamaToaster", text: "LlamaToaster for desktop Chrome, Edge and Brave", url }); return; }
        await navigator.clipboard.writeText(url);
        announce("Link copied. Open it on your computer.", 0);
        const label = small ? a.querySelector(".btn-label") : a;
        const was = label.textContent;
        label.textContent = "Link copied";
        setTimeout(() => { label.textContent = was; }, 2200);
      } catch { /* the share sheet was closed */ }
    });
  }
})();

/* ---------- Optional local helper install command ---------- */
(() => {
  const cmdEl = $("helper-cmd");
  const copyBtn = $("helper-copy");
  if (!cmdEl || !copyBtn) return;
  const CMDS = {
    win: "irm https://llamatoaster.com/helper.ps1 | iex",
    unix: "curl -fsSL https://llamatoaster.com/helper.sh | sh",
  };
  let cur = /Win/i.test(navigator.userAgent) ? "win" : "unix";
  const setOs = (os) => {
    cur = os === "unix" ? "unix" : "win";
    cmdEl.textContent = CMDS[cur];
    for (const b of document.querySelectorAll("[data-helper-os]")) {
      b.setAttribute("aria-selected", String(b.dataset.helperOs === cur));
    }
  };
  setOs(cur);
  for (const b of document.querySelectorAll("[data-helper-os]")) {
    b.addEventListener("click", () => setOs(b.dataset.helperOs));
  }
  let timer = null;
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(CMDS[cur]);
      copyBtn.textContent = "Copied";
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; copyBtn.textContent = "Copy"; }, 1800);
    } catch {}
  });
})();

// The dot under the handle is found from the scale's width, which changes with the window.
new ResizeObserver(() => paintDots($("ctx-ticks"), ctx, 11, "lt-on", "lt-under")).observe($("ctx-ticks"));
new ResizeObserver(() => paintDots($("ctx-live-ticks"), live, 11, "on", "under")).observe($("ctx-live-ticks"));
