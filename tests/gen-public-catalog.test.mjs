import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import {
  buildPublicCatalog,
  assertPublicCatalogClean,
  FULL_PATH,
} from "../scripts/gen-public-catalog.mjs";

const row = (over = {}) => ({
  model: "Test Model",
  provider: "TestLab",
  openness: "open",
  modality: "text",
  aa_intelligence_index: 42,
  tps: 99,
  blended_price_per_M: 1.5,
  arena_elo: 1300,
  sources: {
    aa_intelligence_index: { origin: "aa-api", kind: "measured" },
    tps: { origin: "aa-api", kind: "measured" },
    blended_price_per_M: { origin: "aa", kind: "measured" },
    arena_elo: { origin: "arena", kind: "leaderboard" },
    modality: { origin: "aa-api", kind: "meta" },
  },
  ...over,
});

describe("gen-public-catalog transform", () => {
  it("nulls aa-api/aa/openrouter-origin fields and drops their provenance", () => {
    const [out] = buildPublicCatalog([row()]);
    expect(out.aa_intelligence_index).toBeNull();
    expect(out.tps).toBeNull();
    expect(out.blended_price_per_M).toBeNull();
    expect(out.sources.aa_intelligence_index).toBeUndefined();
    expect(out.sources.tps).toBeUndefined();
    expect(out.sources.blended_price_per_M).toBeUndefined();
  });

  it("strips openrouter-origin pricing the same as aa", () => {
    const r = row();
    r.price_in_per_M = 0.5;
    r.sources.price_in_per_M = { origin: "openrouter", kind: "measured" };
    const [out] = buildPublicCatalog([r]);
    expect(out.price_in_per_M).toBeNull();
    expect(out.sources.price_in_per_M).toBeUndefined();
  });

  it("keeps public-spec facts (modality/context_length) but re-sources them", () => {
    const r = row();
    r.context_length = 131072;
    r.sources.context_length = { origin: "openrouter", kind: "measured" };
    const [out] = buildPublicCatalog([r]);
    expect(out.modality).toBe("text");
    expect(out.context_length).toBe(131072);
    expect(out.sources.modality).toEqual({ origin: "curated", kind: "list" });
    expect(out.sources.context_length).toEqual({ origin: "provider", kind: "list" });
  });

  it("keeps arena/provider/curated origins untouched", () => {
    const [out] = buildPublicCatalog([row()]);
    expect(out.arena_elo).toBe(1300);
    expect(out.sources.arena_elo).toEqual({ origin: "arena", kind: "leaderboard" });
  });

  it("records a null_reason when stripping occurs, and not otherwise", () => {
    const untouched = row({
      aa_intelligence_index: null,
      tps: null,
      blended_price_per_M: null,
      sources: { modality: { origin: "provider", kind: "meta" } },
    });
    const [clean] = buildPublicCatalog([untouched]);
    expect(clean.null_reason).toBeUndefined();
    const [stripped] = buildPublicCatalog([row()]);
    expect(stripped.null_reason).toContain("public plane");
  });

  it("removes internal legal citations from existing public reasons, including untouched rows", () => {
    const input = "price: not yet measured from a cleared source (Legal t_deadbeef §1/§5); intelligence: not published (Legal t_deadbeef §4)";
    const original = row({ null_reason: input, sources: { modality: { origin: "provider", kind: "list" } } });
    const [out] = buildPublicCatalog([original]);
    expect(out.null_reason).toBe("price: not yet measured from a cleared source; intelligence: not published");
    expect(original.null_reason).toBe(input);
    expect(() => assertPublicCatalogClean([out])).not.toThrow();
    const [stripped] = buildPublicCatalog([row({ null_reason: input })]);
    expect(stripped.null_reason).toBe(out.null_reason + "; public plane: not republished (source license)");
    expect(stripped.tps).toBeNull();
    expect(stripped.blended_price_per_M).toBeNull();
    expect(stripped.aa_intelligence_index).toBeNull();
  });

  it("rejects unrecognized tracking references without echoing them", () => {
    const [out] = buildPublicCatalog([row({
      null_reason: "internal ruling t_deadbeef",
      sources: { modality: { origin: "provider", kind: "list" } },
    })]);
    expect(() => assertPublicCatalogClean([out])).toThrow("public catalog contains an internal tracking reference in null_reason");
  });

  it("is idempotent over its own output", () => {
    const once = buildPublicCatalog([row()]);
    const twice = buildPublicCatalog(once);
    expect(twice).toEqual(once);
  });

  it("assertPublicCatalogClean throws on leaked origins", () => {
    expect(() => assertPublicCatalogClean([row()])).toThrow();
    expect(() => assertPublicCatalogClean(buildPublicCatalog([row()]))).not.toThrow();
  });

  it("real catalog: output carries zero aa/openrouter origins AND passes validateModels (when draft exists)", async () => {
    if (!existsSync(FULL_PATH)) return;
    const { readFileSync } = await import("node:fs");
    const rows = JSON.parse(readFileSync(FULL_PATH, "utf8"));
    const pub = buildPublicCatalog(rows);
    assertPublicCatalogClean(pub);
    const serialized = JSON.stringify(pub);
    // concat so this file never matches the OSS scrub red-line pattern itself
    const aaOrigin = '"origin":"' + "aa-api" + '"';
    expect(serialized).not.toContain(aaOrigin);
    expect(serialized).not.toContain('"origin":"openrouter"');
    const { validateModels } = await import("../src/data/models");
    expect(() => validateModels(pub)).not.toThrow();
  });
});
