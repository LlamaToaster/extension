// What a GGUF is, told by its header: a model, or one of the files that only
// work next to a model. Names don't settle it -- "…-imatrix.gguf" and
// "…-MTP-Q4_K_M.gguf" are often whole models, a draft can be called
// "drafter.gguf" -- so the name only picks the wording (DSpark drafts are
// written with DFlash's architecture).

import { rowTableKind } from "../shared/gguf";

export type NotModelKind = "table" | "mtp" | "dflash" | "dspark" | "eagle3" | "draft" | "adapter" | "cvector" | "mmproj" | "imatrix" | "part";

export interface HeaderFacts {
  architecture: string | null;
  /** general.type */
  type: string | null;
  /** <arch>.block_count */
  blocks: number | null;
  /** <arch>.nextn_predict_layers: the MTP head's blocks, the last ones. */
  mtpBlocks: number | null;
  /** Of every part of the file. */
  tensors: { name: string; dims: number[] }[];
}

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
 * Judged by the tensors alone: some tables say general.type "model" and carry
 * its block_count, and the tensor's name differs by converter. */
export function onlyLookupTables(tensors: { name: string; dims: number[] }[]): boolean {
  const isTable = (t: { name: string; dims: number[] }) => rowTableKind(t.name, undefined, undefined) != null || (t.dims.length > 1 && Math.max(...t.dims) > NGRAM_ROWS_MIN);
  const besideTable = (t: { name: string; dims: number[] }) => t.name.startsWith("token_embd.") || (!NETWORK_TENSOR.test(t.name) && t.dims.reduce((n, d) => n * d, 1) <= TABLE_HELPER_MAX);
  return tensors.some(isTable) && tensors.every((t) => isTable(t) || besideTable(t));
}

/** The part of a network the file holds when it is not the whole of it: null
 * when every block of the model and its token embeddings are there. */
function partKind(h: HeaderFacts): NotModelKind | null {
  const inFile = new Set(h.tensors.flatMap((t) => /^blk\.(\d+)\./.exec(t.name)?.[1] ?? []).map(Number));
  const own = h.blocks != null ? h.blocks - (h.mtpBlocks ?? 0) : null;
  const ownInFile = own == null ? inFile.has(0) : [...inFile].some((i) => i < own);
  if (!ownInFile) {
    if (h.tensors.some((t) => /^dspark\./.test(t.name))) return "dspark";
    if (h.tensors.some((t) => /^mtp\.|\.nextn\.|(?:^|\.)eh_proj\./.test(t.name)) || (own != null && inFile.size > 0)) return "mtp";
  }
  // No block count: nothing says how much of it should be here. Other engines
  // (acestep, VAEs) name their tensors their own way: nothing to count.
  if (own == null || own <= 0 || !h.tensors.some((t) => /^(?:blk\.\d+|token_embd)\./.test(t.name))) return null;
  let missing = 0;
  for (let i = 0; i < own; i++) if (!inFile.has(i)) missing++;
  return missing > 0 || !h.tensors.some((t) => t.name.startsWith("token_embd.")) ? "part" : null;
}

/** Null for a model (or anything this can't tell from one). */
export function notModelKind(h: HeaderFacts, path = ""): NotModelKind | null {
  const arch = (h.architecture ?? "").toLowerCase();
  const type = (h.type ?? "").toLowerCase();
  if (type === "imatrix" || arch === "imatrix") return "imatrix";
  if (/^(?:mmproj|projector|clip-vision)$/.test(type) || arch === "clip" || /(?:^|[-_])(?:mmproj|projector)$/.test(arch)) return "mmproj";
  if (type === "adapter") return "adapter";
  if (arch === "controlvector") return "cvector";
  if (/dspark/.test(arch)) return "dspark";
  if (/dflash|dfly/.test(arch)) return /dspark/i.test(path) ? "dspark" : "dflash";
  if (/^eagle-?3/.test(arch)) return "eagle3";
  if (type === "mtp" || /[-_]mtp(?:[-_]|$)/.test(arch) || /-assistant$/.test(arch)) return "mtp";
  if (type === "drafter" || type === "draft" || /[-_]draft(?:er)?$/.test(arch)) return "draft";
  if (onlyLookupTables(h.tensors)) return "table";
  return partKind(h);
}
