import { describe, expect, it } from "vitest";
import { mapChipFiles, mapChipsBySize } from "./fileMap";

const f = (path: string, size = 1000) => ({ path, size });

describe("mapChipFiles", () => {
  it("never points a quant chip at an MTP head, a draft, a projector or an imatrix", () => {
    const files = [f("gemma-Q8_0.gguf", 9000), f("MTP/mtp-gemma-Q8_0.gguf", 400), f("dspark-gemma-Q4_0.gguf", 200), f("gemma-Q4_0.gguf", 5000), f("gemma-dflash-BF16.gguf", 300), f("mmproj-F32.gguf"), f("imatrix_unsloth.gguf")];
    const { models, drafts } = mapChipFiles(["Q8_0", "Q4_0", "BF16"], files);
    expect(models.get("Q8_0")).toBe("gemma-Q8_0.gguf");
    expect(models.get("Q4_0")).toBe("gemma-Q4_0.gguf");
    expect(models.has("BF16")).toBe(false);
    // Hugging Face badges those itself: nothing of ours.
    expect(drafts.size).toBe(0);
  });

  it("a quant glued to a prefix letter (PTQ1_0, PQ2_0) still maps, without stealing other labels' files", () => {
    const files = [f("m-Ternary-Bonsai-PTQ1_0.gguf"), f("m-Ternary-Bonsai-PQ2_0.gguf"), f("m-UD-IQ2_S.gguf"), f("m-Q2_K.gguf")];
    const { models } = mapChipFiles(["TQ1_0", "Q2_0", "UD-IQ2_S", "Q2_K", "Q2_S"], files);
    expect(models.get("TQ1_0")).toBe("m-Ternary-Bonsai-PTQ1_0.gguf");
    expect(models.get("Q2_0")).toBe("m-Ternary-Bonsai-PQ2_0.gguf");
    expect(models.get("UD-IQ2_S")).toBe("m-UD-IQ2_S.gguf");
    expect(models.has("Q2_S")).toBe(false);
  });

  it("same-named chips are told apart by the size on the chip", () => {
    const GB = 1e9;
    const files = [f("m-UD-DW-IQ3_S.gguf", 12.3 * GB), f("m-GSQ-RCO-IQ3_S.gguf", 11.8 * GB), f("m-Swift-GSQ-RCO-IQ3_S.gguf", 12.1 * GB), f("m-UD-IQ3_S.gguf", 12 * GB), f("m-Q4_K-00001-of-00002.gguf", 5 * GB), f("m-Q4_K-00002-of-00002.gguf", 4 * GB)];
    const chips = [{ label: "IQ3_S", gb: 12.1 }, { label: "IQ3_S", gb: 12.3 }, { label: "IQ3_S", gb: 11.8 }, { label: "UD-IQ3_S", gb: 12 }, { label: "Q4_K", gb: 9 }, { label: "IQ3_S", gb: 30 }, { label: "Q4_K", gb: null }];
    expect(mapChipsBySize(chips, files)).toEqual(["m-Swift-GSQ-RCO-IQ3_S.gguf", "m-UD-DW-IQ3_S.gguf", "m-GSQ-RCO-IQ3_S.gguf", "m-UD-IQ3_S.gguf", "m-Q4_K-00001-of-00002.gguf", null, null]);
  });

  it("a repo of drafts only, which Hugging Face shows without a badge, gets our badge on every chip", () => {
    const { models, drafts } = mapChipFiles(["Q4_0", "Q8_0"], [f("dspark-MiniCPM-Q4_0.gguf"), f("dspark-MiniCPM-Q8_0.gguf"), f("README.md")]);
    expect(models.size).toBe(0);
    expect([...drafts.values()].map((t) => t.label)).toEqual(["DSPARK", "DSPARK"]);
  });

  it("EAGLE3 drafts get our badge; a model named -MTP- stays a model", () => {
    expect(mapChipFiles(["F16"], [f("Qwen3-8B-speculator.eagle3-F16.gguf")]).drafts.get("F16")?.label).toBe("EAGLE3");
    expect(mapChipFiles(["Q4_K_M"], [f("Qwen3.6-27B-MTP-Q4_K_M.gguf")]).models.get("Q4_K_M")).toBe("Qwen3.6-27B-MTP-Q4_K_M.gguf");
  });
});
