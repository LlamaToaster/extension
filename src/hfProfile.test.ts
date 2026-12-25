import { describe, expect, it } from "vitest";
import { HF_CHECK_EVERY_MS, fetchHfHardware, hfCheckDue, hfRamMib, hfVramMib, matchHfCard, matchHfMaker, signedInUsername, skuCore, type HfHardwareItem } from "./hfProfile";

const ITEMS: HfHardwareItem[] = [
  { sku: ["GPU", "NVIDIA", "RTX 3090"], mem: 24, num: 2 },
  { sku: ["GPU", "NVIDIA", "RTX 3060"], mem: 12 },
  { sku: ["GPU", "NVIDIA", "RTX 3060 Laptop"], mem: 6 },
  { sku: ["GPU", "AMD", "RX 6600 XT"], mem: 8, isPrimary: true },
  { sku: ["GPU", "AMD", "RX 6600 XT"], mem: 8 },
  { sku: ["Apple Silicon", "-", "Apple M4"], mem: 16 },
];

/** A fake fetch that answers by URL: the signed-in name, the profile, or an error. */
function site(routes: Record<string, { status?: number; body: unknown }>, seen: { url: string; init?: RequestInit }[] = []) {
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    seen.push({ url: u, init });
    const hit = Object.entries(routes).find(([path]) => u.endsWith(path));
    if (!hit) return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    return new Response(JSON.stringify(hit[1].body), { status: hit[1].status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetchFn, seen };
}

describe("skuCore", () => {
  it("gives the same core for the profile's name and the browser's name", () => {
    expect(skuCore("RTX 3060")).toBe(skuCore("NVIDIA GeForce RTX 3060"));
    expect(skuCore("RX 6600 XT")).toBe(skuCore("AMD Radeon RX 6600 XT"));
    expect(skuCore("Arc B580")).toBe(skuCore("Intel(R) Arc(TM) B580 Graphics"));
  });
  it("keeps laptop cards apart from desktop cards", () => {
    expect(skuCore("RTX 3060 Laptop")).not.toBe(skuCore("NVIDIA GeForce RTX 3060"));
  });
});

describe("matchHfCard", () => {
  it("finds the user's card by name, and the primary entry when there are several", () => {
    expect(matchHfCard(ITEMS, "NVIDIA GeForce RTX 3060")?.mem).toBe(12);
    expect(matchHfCard(ITEMS, "AMD Radeon RX 6600 XT")?.isPrimary).toBe(true);
  });
  it("skips CPUs and Apple chips, and cards the profile doesn't list", () => {
    expect(matchHfCard(ITEMS, "Apple M4")).toBeNull();
    expect(matchHfCard(ITEMS, "NVIDIA GeForce RTX 4090")).toBeNull();
    expect(matchHfCard(ITEMS, "")).toBeNull();
  });
});

describe("matchHfMaker: the browser hides the model (Firefox)", () => {
  it("takes the maker's primary GPU, or the only one", () => {
    expect(matchHfMaker(ITEMS, "AMD graphics card")?.sku[2]).toBe("RX 6600 XT");
    expect(matchHfMaker(ITEMS.slice(0, 1), "NVIDIA graphics card")?.mem).toBe(24);
  });
  it("does not choose between several, or take another maker's", () => {
    expect(matchHfMaker(ITEMS, "NVIDIA graphics card")).toBeNull();
    expect(matchHfMaker(ITEMS, "Intel graphics card")).toBeNull();
  });
});

describe("hfVramMib", () => {
  it("gives the card's memory in MiB, by its name or, where the browser hides that, by its maker", () => {
    expect(hfVramMib(ITEMS, "NVIDIA GeForce RTX 3060")).toBe(12 * 1024);
    expect(hfVramMib(ITEMS, "AMD graphics card", true)).toBe(8 * 1024);
    expect(hfVramMib(ITEMS, "AMD graphics card")).toBeNull();
    expect(hfVramMib(ITEMS, "NVIDIA GeForce RTX 4090")).toBeNull();
  });
});

describe("hfRamMib", () => {
  const cpu = (mem: number, isPrimary?: boolean): HfHardwareItem => ({ sku: ["CPU", "AMD", "Ryzen Zen 3 5000 (Ryzen 5)"], mem, num: 1, isPrimary });
  it("reads the RAM picked with the processor, never a card's or a Mac's memory", () => {
    expect(hfRamMib([...ITEMS, cpu(32, true)], false)).toBe(32 * 1024);
    expect(hfRamMib(ITEMS, false)).toBeNull();
  });
  it("reads a Mac's unified memory on Apple silicon", () => {
    expect(hfRamMib([...ITEMS, cpu(32, true)], true)).toBe(16 * 1024);
  });
  it("takes the primary processor, or the size several share, and does not choose otherwise", () => {
    expect(hfRamMib([cpu(64), cpu(32, true)], false)).toBe(32 * 1024);
    expect(hfRamMib([cpu(64), cpu(64)], false)).toBe(64 * 1024);
    expect(hfRamMib([cpu(64), cpu(32)], false)).toBeNull();
  });
});

describe("fetchHfHardware", () => {
  it("reads the list from a public profile, without cookies", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const { fetchFn } = site({ "/api/users/some-user/overview": { body: { hardwareItems: ITEMS } } }, seen);
    expect(await fetchHfHardware("some-user", fetchFn)).toEqual(ITEMS);
    expect(seen[0]?.url).toBe("https://huggingface.co/api/users/some-user/overview");
    expect(seen[0]?.init?.credentials).toBe("omit");
  });
  it("is empty for a profile without a list, or an error", async () => {
    expect(await fetchHfHardware("some-user", site({ "/overview": { body: {} } }).fetchFn)).toEqual([]);
    expect(await fetchHfHardware("some-user", site({ "/overview": { status: 404, body: {} } }).fetchFn)).toEqual([]);
    expect(await fetchHfHardware("some-user", (async () => { throw new Error("offline"); }) as typeof fetch)).toEqual([]);
  });
  it("sends nothing for an invalid username", async () => {
    const seen: { url: string }[] = [];
    const { fetchFn } = site({}, seen);
    expect(await fetchHfHardware("bad user/../x", fetchFn)).toEqual([]);
    expect(await fetchHfHardware("", fetchFn)).toEqual([]);
    expect(seen).toHaveLength(0);
  });
});

describe("signedInUsername", () => {
  it("asks who is signed in from the site itself, so the session cookies go with it", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const { fetchFn } = site({ "/api/whoami-v2": { body: { type: "user", name: "some-user" } } }, seen);
    expect(await signedInUsername(fetchFn)).toBe("some-user");
    expect(seen[0]?.url).toBe("https://huggingface.co/api/whoami-v2");
    expect(seen[0]?.init?.credentials).toBe("same-origin");
  });
  it("is null when nobody is signed in, the answer has no usable name, or the request fails", async () => {
    expect(await signedInUsername(site({ "/api/whoami-v2": { status: 401, body: { error: "Invalid username or password." } } }).fetchFn)).toBeNull();
    expect(await signedInUsername(site({ "/api/whoami-v2": { body: { type: "user", name: "bad name/../x" } } }).fetchFn)).toBeNull();
    expect(await signedInUsername((async () => { throw new Error("offline"); }) as typeof fetch)).toBeNull();
  });
});

describe("hfCheckDue", () => {
  const now = 10_000_000_000;
  const base = { readingKnown: false, saved: null, lastCheckedAt: null, now };
  it("asks when no reading and no remembered size covers the card, and it was never asked", () => {
    expect(hfCheckDue(base)).toBe(true);
  });
  it("does not ask when the browser or a worker already reads the card", () => {
    expect(hfCheckDue({ ...base, readingKnown: true })).toBe(false);
    expect(hfCheckDue({ ...base, saved: { source: "worker" } })).toBe(false);
    expect(hfCheckDue({ ...base, saved: { source: "browser" } })).toBe(false);
    expect(hfCheckDue({ ...base, saved: { source: "hf" } })).toBe(false);
  });
  it("still asks when only a typed size is remembered, since the profile outranks it", () => {
    expect(hfCheckDue({ ...base, saved: { source: "manual" } })).toBe(true);
  });
  it("asks for a missing RAM size even when the card is known", () => {
    expect(hfCheckDue({ ...base, saved: { source: "hf" }, ramNeeded: true })).toBe(true);
    expect(hfCheckDue({ ...base, readingKnown: true, ramNeeded: true, lastCheckedAt: now - 1000 })).toBe(false);
  });
  it("asks at most once per hour", () => {
    expect(hfCheckDue({ ...base, lastCheckedAt: now - 1000 })).toBe(false);
    expect(hfCheckDue({ ...base, lastCheckedAt: now - HF_CHECK_EVERY_MS })).toBe(true);
  });
});
