#!/usr/bin/env node
// Path C data-plane transform (docs/plans/2026-08-29-path-c-data-plane.md).
// Derives the PUBLIC catalog from the full draft: every field whose
// provenance origin is aa-api / aa / openrouter is nulled and its sources
// entry dropped, EXCEPT public-spec facts (modality, context_length) which
// are re-sourced to curated/provider. Private plane never runs this.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const FULL_PATH = join(ROOT, "data", "models.v0.draft.json");
export const PUBLIC_PATH = process.env.VIZ_PUBLIC_CATALOG_PATH ?? join(ROOT, "data", "generated", "public-catalog.json");

// Only documented internal citation suffixes are removed here. Any other
// internal tracking reference fails the public export check rather than
// publishing unknown wording or silently changing the licensing explanation.
const LEGAL_CITATION = /\s+\(Legal\s+t_[0-9a-f]{8}(?:\s+§\d+(?:\/§\d+)*)?\)/gi;
const INTERNAL_TASK_ID = /\bt_[0-9a-f]{8,}\b/i;

const STRIP_ORIGINS = new Set(["aa-api", "aa", "openrouter"]);
const RESOURCE_FIELDS = new Map([
  // kinds stay inside the catalog's provenance vocabulary ("list" = a
  // publicly listed spec fact, not a measurement).
  ["modality", { origin: "curated", kind: "list" }],
  ["context_length", { origin: "provider", kind: "list" }],
]);

export function buildPublicCatalog(rows) {
  return rows.map((row) => {
    const out = { ...row };
    if (typeof row.null_reason === "string") {
      out.null_reason = row.null_reason.replace(LEGAL_CITATION, "");
    }
    const sources = { ...(row.sources ?? {}) };
    let touched = false;
    for (const [field, prov] of Object.entries(sources)) {
      const origin = prov?.origin;
      if (RESOURCE_FIELDS.has(field) && STRIP_ORIGINS.has(origin)) {
        sources[field] = { ...RESOURCE_FIELDS.get(field) };
        touched = true;
      } else if (STRIP_ORIGINS.has(origin)) {
        if (field in out) out[field] = null;
        delete sources[field];
        touched = true;
      }
    }
    if (touched) {
      out.sources = sources;
      // null_reason tells the honesty-core UI why a value is absent.
      out.null_reason =
        (out.null_reason ? `${out.null_reason}; ` : "") +
        "public plane: not republished (source license)";
    }
    return out;
  });
}

export function assertPublicCatalogClean(rows) {
  const bad = [];
  for (const row of rows) {
    if (typeof row.null_reason === "string" && INTERNAL_TASK_ID.test(row.null_reason)) {
      // Don't echo the rejected value or identifier in build logs.
      throw new Error("public catalog contains an internal tracking reference in null_reason");
    }
    for (const [field, prov] of Object.entries(row.sources ?? {})) {
      if (STRIP_ORIGINS.has(prov?.origin)) bad.push(`${row.model}:${field}:${prov?.origin}`);
    }
  }
  if (bad.length) {
    throw new Error(`public catalog still carries stripped-origin provenance: ${bad.slice(0, 5).join(", ")}`);
  }
}

export function main() {
  const rows = JSON.parse(readFileSync(FULL_PATH, "utf8"));
  const pub = buildPublicCatalog(rows);
  assertPublicCatalogClean(pub);
  mkdirSync(dirname(PUBLIC_PATH), { recursive: true });
  writeFileSync(PUBLIC_PATH, JSON.stringify(pub, null, 2) + "\n");
  const measured = pub.filter((r) => r.aa_intelligence_index != null || r.tps != null || r.blended_price_per_M != null);
  console.log(`public catalog: ${pub.length} rows -> ${PUBLIC_PATH} (${measured.length} rows retain measured axis data)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
