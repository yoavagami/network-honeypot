import { describe, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkParity, listBundles, loadBundle, scoreFeatures, trainingSummary } from "../src/ml/bundle.js";
import { apiModel, MlRuntime } from "../src/ml/runtime.js";

const FIXTURES = fileURLToPath(new URL("./fixtures/ml-bundle", import.meta.url));
const VERSION = "m-20261130-00148ea6";
const copy = () => { const d = mkdtempSync(path.join(tmpdir(), "uh-ml-")); cpSync(FIXTURES, d, { recursive: true }); return d; };

describe("ML bundle scorer (port of uhoney-ml's reference scorer)", () => {
  it("reproduces every parity case uhoney-ml exported", () => {
    const b = loadBundle(path.join(FIXTURES, VERSION), "f1");
    expect(checkParity(b)).toBeGreaterThan(5);
    expect(Object.keys(b.meta.heads).sort()).toEqual(["L1", "L2", "L3", "L3b"]);
  });

  it("scores any feature object, including an empty one, and gives reasons", () => {
    const b = loadBundle(path.join(FIXTURES, VERSION), "f1");
    const empty = scoreFeatures(b, {});
    expect(empty.p_automated).toBeGreaterThanOrEqual(0);
    expect(empty.p_automated).toBeLessThanOrEqual(1);
    const agent = scoreFeatures(b, { click_centred_share: 0.95, beh_mouseMoves: 1 });
    const human = scoreFeatures(b, { click_centred_share: 0.05, beh_mouseMoves: 200 });
    expect(agent.p_automated!).toBeGreaterThan(human.p_automated!);
    expect(agent.reasons!.length).toBeGreaterThan(0);
    expect(scoreFeatures(b, { click_centred_share: "x" as any }).p_automated).toBe(empty.p_automated);  // non-numbers = not measured
  });

  it("refuses a bundle for other features, or one that doesn't match its parity cases", () => {
    expect(() => loadBundle(path.join(FIXTURES, VERSION), "f2")).toThrow(/features f1/);
    const d = copy();
    const file = path.join(d, VERSION, "parity.json");
    const p = JSON.parse(readFileSync(file, "utf8"));
    p.cases[0].expected.p_automated = 0.123456;
    writeFileSync(file, JSON.stringify(p));
    expect(() => loadBundle(path.join(d, VERSION), "f1")).toThrow(/parity/);
  });

  it("lists bundles and ignores anything else in the folder", () => {
    const d = copy();
    writeFileSync(path.join(d, "sync.log"), "x");
    expect(listBundles(d).map((b) => b.version)).toEqual([VERSION]);
    expect(listBundles(path.join(d, "missing"))).toEqual([]);
  });
});

describe("ML runtime switches", () => {
  it("is inert unless enabled, scoring on, and a bundle loaded", () => {
    const off = new MlRuntime(false, FIXTURES);
    expect(off.active).toBeNull();
    expect(off.apiOn).toBe(false);
    expect(off.score({})).toBeNull();
    expect(off.versions()).toEqual([]);
    const on = new MlRuntime(true, FIXTURES);
    expect(on.active).toBeNull();           // no settings read yet = off
    expect(on.tryLoad(VERSION)).toBeNull();
    expect(on.tryLoad("../etc")).toBe("not a model version");
  });

  it("puts a small, decision-free model object in the API", () => {
    const m = apiModel({ version: VERSION, p_automated: 0.9, agent: "comet", location: "cloud", reasons: [{ feature: "a", value: 1, contribution: 2 }, { feature: "b", value: null, contribution: -1 }] });
    expect(m).toEqual({ version: VERSION, status: "shadow", score: 0.9, agent: "comet", location: "cloud", reasons: [{ feature: "a", direction: "automated" }, { feature: "b", direction: "human" }] });
    expect(apiModel({ version: VERSION, p_automated: 0.2, agent: "comet", location: "cloud" })).toMatchObject({ agent: null, location: null });
    expect(apiModel(null)).toBeUndefined();
  });
});

describe("ML training summary (shown next to the score)", () => {
  const base = { schema: "uhoney-model/1", version: VERSION, status: "shadow" as const, feature_version: "f1", features: [], heads: {} };
  const labels = { usable_visits: 29, runs: 20, groups: 14, by_tier: [{ y_kind: "ai_agent", visits: 19 }, { y_kind: "human", visits: 10 }] };
  it("reads have/need from an older bundle's gate lines", () => {
    const t = trainingSummary({ ...base, trained_on: { snapshot: "2026-11-30", labels, gates: { passed: false, failed: ["L1 human runs: 6/150", "L1 human visits: 10/300", "L1 agent runs: 14/150", "human FPR 1.0% not measurable (indicative only)"] } } });
    expect(t).toMatchObject({ enough: false, visits: 29, human_visits: 10, automated_visits: 19, runs: 20 });
    expect(t.requirements).toEqual([
      { what: "L1 human runs", have: 6, need: 150, ok: false }, { what: "L1 human visits", have: 10, need: 300, ok: false }, { what: "L1 agent runs", have: 14, need: 150, ok: false },
    ]);
    expect(t.other_gaps).toEqual(["human FPR 1.0% not measurable (indicative only)"]);
  });
  it("prefers a newer bundle's structured sufficiency and validation", () => {
    const t = trainingSummary({ ...base, trained_on: { labels, gates: { passed: true, failed: [] }, sufficiency: [{ what: "L1 human visits", have: 320, need: 300, ok: true }, { what: "L3 runs: comet", have: 3, need: 30, ok: false }],
      validation: { method: "out-of-fold", folds: 5, roc_auc: 0.97, live_roc_auc: 0.9, human_visits: 320, automated_visits: 400 } } });
    expect(t).toMatchObject({ enough: true, human_visits: 320, validation: { folds: 5, roc_auc: 0.97 } });
    expect(t.requirements).toEqual([{ what: "L1 human visits", have: 320, need: 300, ok: true }]);   // only the human/agent (L1) minimums
  });
});
