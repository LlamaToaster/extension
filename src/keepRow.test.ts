import { describe, expect, it } from "vitest";
import { placeKeepRow, type KeepRowSizes } from "./keepRow";

// The popup's track with its widest amounts, "124.0 GiB" and "in use · 24.0 GiB", beside "Use" and "Keep free".
const popup: KeepRowSizes = { width: 366, use: 52, keep: 92, useLabel: 20, keepLabel: 52 };
const narrow: KeepRowSizes = { ...popup, width: 270 };

describe("placeKeepRow", () => {
  it("puts each amount on its own side of the lever", () => {
    expect(placeKeepRow(popup, 0.5)).toEqual({ use: 183 - 8 - 52, keep: 183 + 8 });
  });

  it("stops each amount beside its label at the ends", () => {
    expect(placeKeepRow(popup, 0).use).toBe(20 + 6);
    const end = placeKeepRow(popup, 1);
    expect(end.keep + popup.keep).toBe(366 - 52 - 6);
  });

  it("never lets an amount touch a label or the other amount, wherever the lever stands", () => {
    for (const s of [popup, narrow])
      for (let x = 0; x <= 1; x += 0.005) {
        const p = placeKeepRow(s, x);
        expect(p.use).toBeGreaterThanOrEqual(s.useLabel + 6);
        expect(p.keep - (p.use + s.use)).toBeGreaterThanOrEqual(12 - 1e-9);
        expect(p.keep + s.keep).toBeLessThanOrEqual(s.width - s.keepLabel - 6 + 1e-9);
      }
  });
});
