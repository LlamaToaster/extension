// Which GGUF file each of Hugging Face's quant chips stands for.

import { auxKind, auxTags, type AuxTag } from "../shared/hfAuxFiles";

function stem(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/-\d{5}-of-\d{5}\.gguf$/i, "").replace(/\.gguf$/i, "");
}

const NOT_A_QUANT = /mmproj|imatrix/i;

/** Not a model by name: a projector, an importance matrix, an MTP head or a
 * DFlash/DSpark/EAGLE3 draft. For lists that only show models (web/app.ts). */
export function isAuxiliary(path: string): boolean {
  const kind = auxKind(path);
  // "…-MTP-Q4_K_M" mid-name is a model that keeps its head; a lone head is "mtp-…" or in "MTP/".
  return NOT_A_QUANT.test(path) || (kind === "mtp" ? /(^|\/)mtp[-_.]/i.test(path) : kind != null);
}

const LATER_SHARD = /-0000[2-9]-of-|-000[1-9]\d-of-|-00[1-9]\d\d-of-/i;

type RepoFile = { path: string; size?: number | null };

/** Every shard of a split GGUF, else the file itself. */
export function shardNames(file: string): string[] {
  const m = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i.exec(file);
  if (!m) return [file];
  const total = Number(m[3]);
  if (!(total >= 1 && total <= 1000)) return [file];
  return Array.from({ length: total }, (_, i) => `${m[1]}-${String(i + 1).padStart(5, "0")}-of-${m[3]}.gguf`);
}

/** A badge for a chip that is not a model by itself: a draft's (shared/hfAuxFiles.ts) or TABLE_TAG. */
export type ChipTag = Pick<AuxTag, "label" | "tooltip">;
export const TABLE_TAG: ChipTag = {
  label: "N-GRAM",
  tooltip: "N-gram table: a lookup table the models in this repo read row by row from the SSD. It is their last part, not a standalone model.",
};

const TABLE_NAME = /(?:^|[-_./])(?:n-?gram|engram|ple)(?:[-_./]|$)/i;

/** Lookup tables a repo stores once for all its quants, largest (closest to the
 * checkpoint) first. ISTA-DASLab's Qwen4 repo has "…-Q4_K_S-00001-of-00002.gguf"
 * with no part 2 beside it: part 2 is the n-gram table, the same for every
 * quant, kept in "ngram/" for the user to link under that name. Only a repo with
 * such a gap has any: elsewhere "ngram" in a name says nothing. */
export function tableFiles(files: RepoFile[]): string[] {
  const have = new Set(files.map((f) => f.path));
  const gap = files.some((f) => /-00001-of-\d{5}\.gguf$/i.test(f.path) && shardNames(f.path).some((s) => !have.has(s)));
  if (!gap) return [];
  return files
    .filter((f) => /\.gguf$/i.test(f.path) && !/-\d{5}-of-\d{5}\.gguf$/i.test(f.path) && !NOT_A_QUANT.test(f.path) && TABLE_NAME.test(f.path))
    .toSorted((a, b) => (b.size ?? 0) - (a.size ?? 0))
    .map((f) => f.path);
}

/** The files a model is made of: its shards, with the one the repo lacks
 * replaced by the shared lookup table (tableFiles). */
export function modelParts(file: string, files: RepoFile[]): string[] {
  const names = shardNames(file);
  const have = new Set(files.map((f) => f.path));
  const missing = names.filter((n) => !have.has(n));
  const table = missing.length === 1 ? tableFiles(files)[0] : undefined;
  return table ? names.map((n) => (n === missing[0] ? table : n)) : names;
}

export interface ChipFiles {
  /** Chip label to the model file it stands for. */
  models: Map<string, string>;
  /** Chip labels that stand for an MTP head or a DFlash/DSpark/EAGLE3 draft
   * Hugging Face shows without a badge, or for a lookup table kept apart
   * (tableFiles): they get our badge (worded like Hugging Face's) instead of a
   * mark and no fit check of their own. */
  drafts: Map<string, ChipTag>;
}

/** Splits a repo's GGUFs into models and drafts (shared/hfAuxFiles.ts) and
 * maps each chip label to one of them. A chip's label (BF16, Q8_0) must never
 * resolve to a projector, an importance matrix or a draft: they share the quant
 * names but are a few hundred MB. Chips Hugging Face badges itself never get
 * here (content.ts skips them). */
export function mapChipFiles(labels: string[], files: { path: string; size?: number | null }[]): ChipFiles {
  const ggufs = files.filter((f) => /\.gguf$/i.test(f.path) && !NOT_A_QUANT.test(f.path) && !LATER_SHARD.test(f.path));
  const tags = auxTags(ggufs.map((f) => ({ path: f.path, sizeBytes: f.size ?? 0, level: "" })));
  const tables = tableFiles(files);
  const paths = ggufs.map((f) => f.path).filter((p) => !tables.includes(p));
  const models = matchLabels(labels, paths.filter((p) => !tags.has(p)));
  const drafts = new Map<string, ChipTag>();
  for (const [label, path] of matchLabels(labels, paths.filter((p) => tags.get(p)?.byHf === false))) {
    if (!models.has(label)) drafts.set(label, tags.get(path)!);
  }
  for (const label of matchLabels(labels, tables).keys()) {
    if (!models.has(label) && !drafts.has(label)) drafts.set(label, TABLE_TAG);
  }
  return { models, drafts };
}

function matches(file: string, label: string): boolean {
  const s = stem(file).toLowerCase();
  const l = label.toLowerCase();
  const folder = file.includes("/") ? file.split("/").slice(-2, -1)[0].toLowerCase() : "";
  return s === l || s.endsWith(`-${l}`) || s.endsWith(`_${l}`) || s.endsWith(`.${l}`) || folder === l;
}

/** Real size of a model: all parts summed for a split one (shard 1 stands for it). */
function modelBytes(path: string, files: { path: string; size?: number | null }[]): number | null {
  const m = /^(.*)-00001-of-(\d{5})\.gguf$/i.exec(path);
  if (!m) return files.find((f) => f.path === path)?.size ?? null;
  const parts = files.filter((f) => f.path.startsWith(`${m[1]}-`) && f.path.endsWith(`-of-${m[2]}.gguf`));
  return parts.some((f) => f.size == null) ? null : parts.reduce((n, f) => n + (f.size ?? 0), 0);
}

/** Several files can end in the same label (…-UD-DW-IQ3_S, …-GSQ-RCO-IQ3_S) and
 * Hugging Face then shows several chips with that label, told apart only by
 * size. Pairs each chip with the file whose size matches the chip's size
 * (Hugging Face rounds to 3 digits, GB = 1e9). Chips without a size or a
 * close-enough file are null: the caller keeps the name-based pick. */
export function mapChipsBySize(chips: { label: string; gb: number | null }[], files: { path: string; size?: number | null }[]): (string | null)[] {
  const ggufs = files.filter((f) => /\.gguf$/i.test(f.path) && !NOT_A_QUANT.test(f.path) && !LATER_SHARD.test(f.path));
  const tags = auxTags(ggufs.map((f) => ({ path: f.path, sizeBytes: f.size ?? 0, level: "" })));
  const tables = tableFiles(files);
  const paths = ggufs.map((f) => f.path).filter((p) => !tags.has(p) && !tables.includes(p));
  const labels = [...new Set(chips.map((c) => c.label))];
  const byLen = [...labels].sort((a, b) => b.length - a.length);
  // A file belongs to the longest label it ends with, else (quant glued to a letter) the longest it ends with plain.
  const owner = (p: string) => byLen.find((l) => matches(p, l)) ?? byLen.find((l) => stem(p).toLowerCase().endsWith(l.toLowerCase()));
  const result: (string | null)[] = chips.map(() => null);
  for (const label of labels) {
    const idx = chips.flatMap((c, i) => (c.label === label && c.gb != null ? [i] : []));
    const cands = paths.filter((p) => owner(p) === label);
    const pairs: { i: number; p: string; d: number }[] = [];
    for (const i of idx) {
      for (const p of cands) {
        const b = modelBytes(p, files);
        if (b == null) continue;
        const d = Math.abs(b / 1e9 - chips[i].gb!);
        if (d <= 0.06 + 0.01 * chips[i].gb!) pairs.push({ i, p, d });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const used = new Set<string>();
    for (const { i, p } of pairs) {
      if (result[i] || used.has(p)) continue;
      result[i] = p;
      used.add(p);
    }
  }
  return result;
}

/** Each chip label to one GGUF: the file whose name (or folder) ends with that
 * label. A file goes to the longest label it matches, so "flint-UD-Q4_K_M"
 * is UD-Q4_K_M's and never Q4_K_M's. Shard 1 stands for a split model. */
function matchLabels(labels: string[], ggufs: string[]): Map<string, string> {
  const byLen = [...new Set(labels)].sort((a, b) => b.length - a.length);
  const out = new Map<string, string>();
  const sorted = ggufs.toSorted((a, b) => a.length - b.length);
  for (const f of sorted) {
    const label = byLen.find((l) => matches(f, l));
    if (label && !out.has(label)) out.set(label, f);
  }
  // Second pass, only for labels still without a file: names like "…-PTQ1_0" or
  // "…-PQ2_0" carry the quant glued to a prefix letter (no separator). Hugging
  // Face still shows the chip TQ1_0 / Q2_0 for them. Files already taken by
  // another label are left alone, so "IQ2_S" never becomes "Q2_S".
  const taken = new Set(out.values());
  for (const l of byLen) {
    if (out.has(l)) continue;
    const g = sorted.find((f) => !taken.has(f) && stem(f).toLowerCase().endsWith(l.toLowerCase()));
    if (g) {
      out.set(l, g);
      taken.add(g);
    }
  }
  return out;
}
