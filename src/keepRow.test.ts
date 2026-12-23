import { describe, expect, it } from "vitest";
import { placeKeepRow, type KeepRowSizes } from "./keepRow";

// The popup's track with its widest amounts, "124.0 GiB" and "in use · 24.0 GiB", beside "Use" and "Keep free".
const popup: KeepRowSizes = { width: 366, use: 52, keep: 92, useLabel: 20, keepLabel: 52 };
const narrow: KeepRowSizes = { ...popup, width: 270 };
const short: KeepRowSizes = { ...popup, use: 38, keep: 36 };

describe("placeKeepRow", () => {
  it("puts each amount on its own side of the lever, with both labels at full strength", () => {
    expect(placeKeepRow(popup, 0.5)).toEqual({ use: 183 - 8 - 52, keep: 183 + 8, useLabel: 1, keepLabel: 1 });
  });

  it("keeps the amounts inside the bar and apart, wherever the lever stands", () => {
    for (const s of [popup, narrow, short])
      for (let x = 0; x <= 1; x += 0.005) {
        const p = placeKeepRow(s, x);
        expect(p.use).toBeGreaterThanOrEqual(0);
        expect(p.keep + s.keep).toBeLessThanOrEqual(s.width + 1e-9);
        expect(p.keep - (p.use + s.use)).toBeGreaterThanOrEqual(10 - 1e-9);
      }
  });

  it("has a label at 20% wherever an amount lies over it", () => {
    for (const s of [popup, narrow, short]) {
      let covered = 0;
      for (let x = 0; x <= 1; x += 0.005) {
        const p = placeKeepRow(s, x);
        if (p.use < s.useLabel) covered++, expect(p.useLabel).toBeCloseTo(0.2);
        // Near the right end the "Use" amount can reach under "Keep free" as well.
        if (Math.max(p.keep + s.keep, p.use + s.use) > s.width - s.keepLabel) covered++, expect(p.keepLabel).toBeCloseTo(0.2);
      }
      expect(covered).toBeGreaterThan(0);
    }
  });

  it("fades gradually, and never both labels at once", () => {
    let last = placeKeepRow(popup, 0);
    for (let x = 0; x <= 1; x += 0.002) {
      const p = placeKeepRow(popup, x);
      expect(Math.abs(p.useLabel - last.useLabel)).toBeLessThan(0.1);
      expect(Math.abs(p.keepLabel - last.keepLabel)).toBeLessThan(0.1);
      expect(Math.max(p.useLabel, p.keepLabel)).toBe(1);
      last = p;
    }
  });
});
