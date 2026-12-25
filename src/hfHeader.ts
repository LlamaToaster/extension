// Reads a GGUF's header from Hugging Face with HTTP range requests (8 MiB, then 2 MiB
// steps), and turns it into the facts the fit simulation needs -- the same
// facts the LlamaToaster server stores per file (shared/gguf.ts), so the same
// header gives the same answer here as in the web UI.
//
// A split model ("name-00001-of-00003.gguf") keeps its metadata in shard 1 and
// a tensor list in every shard: every shard's header is read and the tensor
// sizes are summed over all of them. Only header bytes are downloaded, never
// weights: the read stops at the end of the tensor list.

import { buildTensorLayerBreakdown, parseGgufInfo, rowTableKind, rowTablesReadLazily, type TensorSize } from "../shared/gguf";
import type { KvLayout, TensorLayerBreakdown } from "../shared/vramEstimate";
import { shardNames } from "./fileMap";
import { rateLimitError } from "./rateLimit";

export const CHUNK_BYTES = 2 * 1024 * 1024;
// The first request is bigger: most current models (150k+ token vocabularies)
// have a 6-11 MiB header, so one request covers them; a header that is longer
// is finished in CHUNK_BYTES steps.
const FIRST_CHUNK_BYTES = 8 * 1024 * 1024;
// Parts after the first hold no vocabulary, only their tensor list (about
// 70 bytes a tensor).
const LATER_PART_CHUNK_BYTES = 256 * 1024;
const CHUNK_TIMEOUT_MS = 90_000;
// Same ceiling the worker uses (worker/src/headerFit.ts HEADER_MAX_BYTES).
const HEADER_MAX_BYTES = 64 * 1024 * 1024;

export interface ModelFacts {
  repo: string;
  file: string;
  shards: string[];
  /** Sum of every shard's size, bytes. */
  totalBytes: number;
  /** What reading the headers cost, bytes. */
  fetchedBytes: number;
  architecture: string | null;
  /** GGUF block_count: every block, the MTP head included when the file keeps one (see layers.ts). */
  nLayer: number;
  /** GGUF nextn_predict_layers: the MTP head blocks at the end; null when the key is absent. */
  mtpLayers: number | null;
  trainedCtx: number | null;
  /** Routed experts and how many each token uses; null for a dense model. */
  expertCount: number | null;
  expertUsedCount: number | null;
  paramCount: number | null;
  quant: string | null;
  breakdown: TensorLayerBreakdown;
  layout: KvLayout;
}

/** What a chip says for a file this extension cannot size: an architecture
 * llama.cpp does not know, or a GGUF written for another engine (DeepSeek-4.1
 * files for ds4, with config.json key names instead of llama.cpp's). */
export const UNSUPPORTED = "Not supported by LlamaToaster/llama.cpp";

/** The text to show for a failed read: UNSUPPORTED for every "cannot size"
 * error (its own message, the exact cause, goes to the console), the message
 * otherwise. */
export function shownError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof HeaderError && err.reason === "unsupported") {
    console.info(`LlamaToaster: ${message}`);
    return UNSUPPORTED;
  }
  return message;
}

export class HeaderError extends Error {
  constructor(message: string, readonly reason: "table" | "gated" | "not_found" | "not_gguf" | "too_large" | "http" | "unsupported" | "rate_limited") {
    super(message);
  }
}

const GGUF_TYPE_SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

class NeedMore extends Error {}

// More rows than any vocabulary has (the largest are a few hundred thousand
// tokens): only an n-gram hash table is this long. The published ones have
// 40 to 770 million rows.
const NGRAM_ROWS_MIN = 2 ** 21;
// What may lie beside a table: hash primes, offsets, a token map (129 280 entries).
const TABLE_HELPER_MAX = 2 ** 20;
const NETWORK_TENSOR = /^(?:blk\.|output|(?:model\.)?(?:language_model\.)?layers\.)/;

/** Whether a file holds lookup tables and no network: an engram or per-layer
 * embedding table kept apart from its model (llama.cpp's --ple). Some come with
 * the model's token_embd or a few small helper tensors; a model has blocks.
 * Judged by the tensors alone. File names don't tell ("…-Engram-Q2_K" is also a
 * whole model), nor does the metadata (some tables say general.type "model"
 * and carry its block_count), and the tensor's name differs by converter. */
export function onlyLookupTables(tensors: { name: string; dims: number[] }[]): boolean {
  const isTable = (t: { name: string; dims: number[] }) => rowTableKind(t.name, undefined, undefined) != null || (t.dims.length > 1 && Math.max(...t.dims) > NGRAM_ROWS_MIN);
  const besideTable = (t: { name: string; dims: number[] }) => t.name.startsWith("token_embd.") || (!NETWORK_TENSOR.test(t.name) && t.dims.reduce((n, d) => n * d, 1) <= TABLE_HELPER_MAX);
  return tensors.some(isTable) && tensors.every((t) => isTable(t) || besideTable(t));
}

interface TensorWalk {
  /** Byte length of the header (metadata + tensor info, padded to alignment). */
  headerEnd: number;
  architecture: string | null;
  tensors: { name: string; offset: number; rows: number; dims: number[] }[];
}

/** Walks the header in `buf`; "more" when the buffer ends inside it. */
function walkHeader(buf: Uint8Array): TensorWalk | "more" | null {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const utf8 = new TextDecoder();
  let o = 0;
  const need = (n: number) => {
    if (o + n > buf.length) throw new NeedMore();
  };
  const u32 = () => {
    need(4);
    const v = view.getUint32(o, true);
    o += 4;
    return v;
  };
  const u64 = () => {
    need(8);
    const v = view.getBigUint64(o, true);
    o += 8;
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("u64 out of range");
    return Number(v);
  };
  const skip = (n: number) => {
    need(n);
    o += n;
  };
  const str = () => {
    const len = u64();
    need(len);
    const s = utf8.decode(buf.subarray(o, o + len));
    o += len;
    return s;
  };
  try {
    if (u32() !== 0x46554747) return null; // "GGUF"
    const version = u32();
    if (version < 2) return null;
    const nTensors = u64();
    const nKv = u64();
    if (nTensors > 10_000_000 || nKv > 1_000_000) return null;
    let alignment = 32;
    let architecture: string | null = null;
    for (let i = 0; i < nKv; i++) {
      const key = str();
      const t = u32();
      if (t === 8) {
        const v = str();
        if (key === "general.architecture") architecture = v;
      } else if (t === 9) {
        const et = u32();
        const n = u64();
        if (et === 8) for (let j = 0; j < n; j++) skip(u64());
        else {
          const sz = GGUF_TYPE_SIZE[et];
          if (sz == null) return null;
          skip(sz * n);
        }
      } else {
        const sz = GGUF_TYPE_SIZE[t];
        if (sz == null) return null;
        need(sz);
        if (key === "general.alignment" && t === 4) alignment = view.getUint32(o, true) || 32;
        o += sz;
      }
    }
    const tensors: TensorWalk["tensors"] = [];
    for (let i = 0; i < nTensors; i++) {
      const name = str();
      const nd = u32();
      if (nd > 8) return null;
      // The last dimension is the row count (rowTableKind compares it).
      const dims: number[] = [];
      for (let d = 0; d < nd; d++) dims.push(u64());
      skip(4);
      tensors.push({ name, offset: u64(), rows: dims.at(-1) ?? 0, dims });
    }
    return { headerEnd: Math.ceil(o / alignment) * alignment, architecture, tensors };
  } catch (err) {
    if (err instanceof NeedMore) return "more";
    return null;
  }
}

export function resolveUrl(repo: string, file: string, revision = "main"): string {
  const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
  return `https://huggingface.co/${enc(repo)}/resolve/${encodeURIComponent(revision)}/${enc(file)}`;
}

interface ShardHeader {
  bytes: Uint8Array;
  walk: TensorWalk;
  size: number;
  fetched: number;
}

/** Range-reads one shard until its header ends: `firstChunk` bytes, then 2 MiB steps. */
async function fetchShardHeader(url: string, firstChunk: number, onBytes: (n: number) => void, signal?: AbortSignal): Promise<ShardHeader> {
  let held = new Uint8Array(0);
  let size = NaN;
  let fetched = 0;
  // Hugging Face redirects /resolve/ to its CDN (us.aws.cdn.hf.co), and the
  // CDN's CORS reply does not allow credentialed requests: with cookies the
  // browser blocks the redirect and fetch() throws "Failed to fetch". Public
  // files need no cookies, so go without; only a 401/403 (gated or private
  // repo) is retried with the user's Hugging Face session.
  let credentials: RequestCredentials = "omit";
  for (;;) {
    const start = held.length;
    const end = start + (start === 0 ? firstChunk : CHUNK_BYTES) - 1;
    // A request that stalls without failing would hold the whole check; give each chunk its own deadline.
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const deadline = setTimeout(stop, CHUNK_TIMEOUT_MS);
    const get = () => fetch(url, { headers: { range: `bytes=${start}-${end}` }, credentials, signal: ctl.signal });
    let body: Uint8Array;
    try {
      let res = await get();
      if ((res.status === 401 || res.status === 403) && credentials === "omit") {
        credentials = "include";
        try {
          res = await get();
        } catch (err) {
          if (err instanceof TypeError) throw new HeaderError("Gated or private repo: accept its terms on Hugging Face while signed in", "gated");
          throw err;
        }
      }
      if (res.status === 401 || res.status === 403) throw new HeaderError("Gated or private repo: accept its terms on Hugging Face while signed in", "gated");
      if (res.status === 404) throw new HeaderError("File not found", "not_found");
      if (res.status === 429) throw new HeaderError(rateLimitError(res.headers), "rate_limited");
      if (res.status !== 206 && res.status !== 200) throw new HeaderError(`HTTP ${res.status}`, "http");
      if (res.status === 200) {
        // The server ignored the range and is sending the whole file: stop it.
        await res.body?.cancel().catch(() => {});
        throw new HeaderError("The server does not accept range requests", "http");
      }
      const range = res.headers.get("content-range");
      const total = range ? Number(/\/(\d+)\s*$/.exec(range)?.[1]) : NaN;
      if (Number.isFinite(total) && total > 0) size = total;
      body = new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (ctl.signal.aborted && !signal?.aborted) throw new HeaderError("Hugging Face did not answer in time", "http");
      throw err;
    } finally {
      clearTimeout(deadline);
      signal?.removeEventListener("abort", stop);
    }
    fetched += body.length;
    onBytes(body.length);
    const next = new Uint8Array(held.length + body.length);
    next.set(held, 0);
    next.set(body, held.length);
    held = next;
    const walk = walkHeader(held);
    if (walk === null) throw new HeaderError("Not a GGUF this reader can walk", "not_gguf");
    if (walk !== "more") {
      if (!Number.isFinite(size)) throw new HeaderError("No file size in the response", "http");
      return { bytes: held, walk, size, fetched };
    }
    if (body.length === 0 || (Number.isFinite(size) && held.length >= size)) throw new HeaderError("File ends inside its own header", "not_gguf");
    if (held.length >= HEADER_MAX_BYTES) throw new HeaderError(`Header is over ${HEADER_MAX_BYTES >> 20} MiB`, "too_large");
  }
}

export interface FactsProgress {
  shard: number;
  shards: number;
  fetchedBytes: number;
}

export async function readModelFacts(
  repo: string,
  file: string,
  opts: { revision?: string; /** The model's files when they are not simply its shards (fileMap.ts modelParts). */ parts?: string[]; onProgress?: (p: FactsProgress) => void; signal?: AbortSignal } = {}
): Promise<ModelFacts> {
  const shards = opts.parts ?? shardNames(file);
  let fetched = 0;
  let totalBytes = 0;
  const allTensors: TensorSize[] = [];
  const walked: TensorWalk["tensors"] = [];
  let first: ShardHeader | null = null;

  for (const [i, shard] of shards.entries()) {
    opts.onProgress?.({ shard: i + 1, shards: shards.length, fetchedBytes: fetched });
    const h = await fetchShardHeader(
      resolveUrl(repo, shard, opts.revision),
      i === 0 ? FIRST_CHUNK_BYTES : LATER_PART_CHUNK_BYTES,
      (n) => {
        fetched += n;
        opts.onProgress?.({ shard: i + 1, shards: shards.length, fetchedBytes: fetched });
      },
      opts.signal
    );
    if (i === 0) first = h;
    totalBytes += h.size;
    walked.push(...h.walk.tensors);
    // Each tensor's stored length is the gap to the next offset; the last one
    // runs to the end of this shard's data section.
    const dataBytes = h.size - h.walk.headerEnd;
    const sorted = h.walk.tensors.toSorted((a, b) => a.offset - b.offset);
    for (let k = 0; k < sorted.length; k++) {
      const next = k + 1 < sorted.length ? sorted[k + 1].offset : dataBytes;
      allTensors.push({ name: sorted[k].name, size: Math.max(0, next - sorted[k].offset), rows: sorted[k].rows });
    }
  }
  if (!first) throw new HeaderError("No shards", "not_gguf");
  if (onlyLookupTables(walked)) throw new HeaderError("A lookup table, not a model", "table");

  // The app's own parser on shard 1's bytes, served from memory.
  let pos = 0;
  const bytes = first.bytes;
  const info = await parseGgufInfo(
    {
      size: async () => first!.size,
      read: async (into, length) => {
        if (pos >= bytes.length) return 0;
        const n = Math.min(length, bytes.length - pos);
        into.set(bytes.subarray(pos, pos + n), 0);
        pos += n;
        return n;
      },
    },
    CHUNK_BYTES
  );
  if (info.n_layer == null || info.n_layer <= 0) throw new HeaderError(`Cannot size this model (${info.debugReason ?? "no layer count"})`, "unsupported");
  if (!info.kv_layout) throw new HeaderError("Cannot read this model's attention layout", "unsupported");
  const breakdown = shards.length > 1 ? buildTensorLayerBreakdown(allTensors, info.n_layer, info.mtp_layers ?? 0, rowTablesReadLazily(first.walk.architecture)) : info.tensor_layer_bytes;
  if (!breakdown) throw new HeaderError("Cannot read this model's tensor list", "unsupported");

  return {
    repo,
    file,
    shards,
    totalBytes,
    fetchedBytes: fetched,
    architecture: first.walk.architecture,
    nLayer: info.n_layer,
    mtpLayers: info.mtp_layers,
    trainedCtx: info.trained_ctx,
    expertCount: info.expert_count ?? (breakdown.moe?.some((b) => b > 0) ? 0 : null),
    expertUsedCount: info.expert_used_count,
    paramCount: info.param_count,
    quant: info.quant,
    breakdown,
    layout: info.kv_layout,
  };
}
