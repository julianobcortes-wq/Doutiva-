import { describe, expect, it } from "vitest";
import {
  buildSavedTrialResult,
  parseSavedTrialResult,
  TRIAL_RESULT_META_KEY,
} from "@/lib/trial-result";

const ITEMS = [
  { theme: "Risco cardiovascular", mastered: false },
  { theme: "Composição corporal e envelhecimento", mastered: true },
  { theme: "Metabolismo e função renal", mastered: true },
];

describe("saved trial result", () => {
  it("builds a compact, versioned payload with only theme and mastered", () => {
    const now = new Date("2026-11-29T19:00:00.000Z");
    const built = buildSavedTrialResult(ITEMS, now);
    expect(built).toEqual({ v: 1, at: "2026-11-29T19:00:00.000Z", items: ITEMS });
    expect(JSON.stringify(built).length).toBeLessThan(400);
    expect(TRIAL_RESULT_META_KEY).toBe("lp_trial");
  });

  it("drops anything beyond theme and mastered (no answers, no option picked)", () => {
    const noisy = ITEMS.map((item, idx) => ({
      ...item,
      option: idx,
      caseKey: `static-${idx}`,
      explanation: "texto",
    }));
    const built = buildSavedTrialResult(noisy);
    expect(built!.items).toEqual(ITEMS);
    for (const item of built!.items)
      expect(Object.keys(item).sort()).toEqual(["mastered", "theme"]);
  });

  it("returns null when there is nothing valid to save", () => {
    expect(buildSavedTrialResult([])).toBeNull();
    expect(buildSavedTrialResult([{ theme: "   ", mastered: true }])).toBeNull();
  });

  it("round-trips through the account metadata", () => {
    const built = buildSavedTrialResult(ITEMS)!;
    const stored = JSON.parse(JSON.stringify({ [TRIAL_RESULT_META_KEY]: built }));
    expect(parseSavedTrialResult(stored[TRIAL_RESULT_META_KEY])).toEqual(built);
  });

  it("ignores malformed or tampered metadata instead of throwing", () => {
    expect(parseSavedTrialResult(undefined)).toBeNull();
    expect(parseSavedTrialResult(null)).toBeNull();
    expect(parseSavedTrialResult("x")).toBeNull();
    expect(parseSavedTrialResult({ v: 2, items: ITEMS })).toBeNull();
    expect(parseSavedTrialResult({ v: 1, items: "nope" })).toBeNull();
    expect(parseSavedTrialResult({ v: 1, items: [{ theme: 3, mastered: "yes" }] })).toBeNull();
  });

  it("caps the list at 3 themes, trims long labels and removes duplicates", () => {
    const many = [
      ...ITEMS,
      { theme: "Quarto tema", mastered: true },
      { theme: "Quinto tema", mastered: false },
    ];
    expect(parseSavedTrialResult({ v: 1, at: "", items: many })!.items).toHaveLength(3);

    const long = parseSavedTrialResult({
      v: 1,
      items: [{ theme: "a".repeat(500), mastered: true }],
    });
    expect(long!.items[0].theme).toHaveLength(80);

    const dup = parseSavedTrialResult({
      v: 1,
      items: [ITEMS[0], { ...ITEMS[0], mastered: true }, ITEMS[1]],
    });
    expect(dup!.items).toEqual([ITEMS[0], ITEMS[1]]);
  });
});
