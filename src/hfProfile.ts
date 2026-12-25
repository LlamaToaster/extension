// The card and the RAM size a user picked in their Hugging Face hardware settings. On a Hugging
// Face page the extension asks Hugging Face who is signed in (the same request
// the site makes, sent with the browser's own Hugging Face cookies), then reads
// that user's public profile: GET /api/users/<name>/overview, field hardwareItems,
// sent without cookies. The sizes are what the user gave on Hugging Face, not a
// measurement.

import { gpuKey } from "./gpuName";
import type { VramSource } from "./vramMemory";

/** Hugging Face usernames: letters, digits, "-", "_" and ".". */
const HF_USERNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

/** How often a page may ask Hugging Face again while no size is known. */
export const HF_CHECK_EVERY_MS = 60 * 60 * 1000;

export interface HfHardwareItem {
  /** Kind ("GPU", "CPU" or "Apple Silicon"), maker, model. */
  sku: string[];
  /** GB: a card's own memory, the RAM picked with a processor, or a Mac's unified memory. */
  mem?: number;
  num?: number;
  isPrimary?: boolean;
}

/** A card name reduced to what both lists share: "NVIDIA GeForce RTX 3060" and "RTX 3060" give "rtx 3060". */
export function skuCore(name: string): string {
  return gpuKey(name)
    .replace(/^(geforce|radeon) /, "")
    .replace(/ graphics$/, "");
}

/** The GPU entry on the user's list for this card, the primary one first. Null when none matches. */
export function matchHfCard(items: HfHardwareItem[], gpuName: string): HfHardwareItem | null {
  const want = skuCore(gpuName);
  if (!want) return null;
  const hits = items.filter((i) => Array.isArray(i.sku) && i.sku[0] === "GPU" && typeof i.mem === "number" && i.mem > 0 && skuCore(i.sku[2] ?? "") === want);
  return hits.find((i) => i.isPrimary) ?? hits[0] ?? null;
}

/** For a browser that tells the maker but not the model (Firefox): the user's GPU of that maker, when the
 * list leaves no choice: the primary one, or the only one. */
export function matchHfMaker(items: HfHardwareItem[], gpuName: string): HfHardwareItem | null {
  const maker = gpuName.split(" ")[0].toLowerCase();
  const own = items.filter((i) => Array.isArray(i.sku) && i.sku[0] === "GPU" && typeof i.mem === "number" && i.mem > 0 && String(i.sku[1] ?? "").toLowerCase() === maker);
  return own.find((i) => i.isPrimary) ?? (new Set(own.map((i) => `${i.sku[2]}|${i.mem}`)).size === 1 ? own[0] : null);
}

/** This card's memory in MiB from the user's list, or null when the list doesn't settle it. */
export function hfVramMib(items: HfHardwareItem[], gpuName: string, modelHidden = false): number | null {
  const hit = modelHidden ? matchHfMaker(items, gpuName) : matchHfCard(items, gpuName);
  return hit ? Math.round((hit.mem ?? 0) * 1024) : null;
}

/** The computer's RAM in MiB from the user's list: the size picked with the processor, or with the Mac on
 * Apple silicon. With several, the primary one, or the size they share; null when that leaves a choice. */
export function hfRamMib(items: HfHardwareItem[], apple: boolean): number | null {
  const own = items.filter((i) => Array.isArray(i.sku) && i.sku[0] === (apple ? "Apple Silicon" : "CPU") && typeof i.mem === "number" && i.mem > 0);
  const hit = own.find((i) => i.isPrimary) ?? (new Set(own.map((i) => i.mem)).size === 1 ? own[0] : null);
  return hit ? Math.round((hit.mem ?? 0) * 1024) : null;
}

/** The name of the user signed in to Hugging Face in this browser, or null when nobody is. Sent from a huggingface.co page, so the browser attaches the session cookies. */
export async function signedInUsername(fetchFn: typeof fetch = fetch): Promise<string | null> {
  let res: Response;
  try {
    res = await fetchFn("https://huggingface.co/api/whoami-v2", { credentials: "same-origin", cache: "no-store" });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { name?: unknown } | null;
  return typeof body?.name === "string" && HF_USERNAME.test(body.name) ? body.name : null;
}

/** The hardware list on a user's public Hugging Face profile; empty when there is none or it can't be read. */
export async function fetchHfHardware(username: string, fetchFn: typeof fetch = fetch): Promise<HfHardwareItem[]> {
  const user = username.trim();
  if (!HF_USERNAME.test(user)) return [];
  let res: Response;
  try {
    res = await fetchFn(`https://huggingface.co/api/users/${encodeURIComponent(user)}/overview`, { credentials: "omit", cache: "no-store" });
  } catch {
    return [];
  }
  if (!res.ok) return [];
  const body = (await res.json().catch(() => null)) as { hardwareItems?: unknown } | null;
  return Array.isArray(body?.hardwareItems) ? (body.hardwareItems as HfHardwareItem[]) : [];
}

/** Whether a page should ask Hugging Face now: only while the card's size or the RAM's (ramNeeded) is
 * missing, and at most once per HF_CHECK_EVERY_MS. The card's is not when a reading of its own memory
 * exists, or a size better than one typed by hand is remembered. */
export function hfCheckDue(p: { readingKnown: boolean; saved: { source: VramSource } | null; ramNeeded?: boolean; lastCheckedAt: number | null; now: number }): boolean {
  const vramNeeded = !p.readingKnown && (!p.saved || p.saved.source === "manual");
  if (!vramNeeded && !p.ramNeeded) return false;
  return p.lastCheckedAt == null || p.now - p.lastCheckedAt >= HF_CHECK_EVERY_MS;
}
