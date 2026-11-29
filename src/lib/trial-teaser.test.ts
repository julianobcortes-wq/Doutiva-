import { describe, expect, it } from "vitest";
import { FALLBACK_CASES } from "@/lib/daily-case";
import {
  arrangeTrialOptions,
  resolveTrialTheme,
  selectTrialCases,
  TRIAL_CASE_COUNT,
  TRIAL_CASE_KEYS,
} from "@/lib/trial-cases";
import { TRIAL_TEASER } from "@/lib/trial-teaser";

function entryTrial() {
  const pool = FALLBACK_CASES.map((item) => ({ ...item, ...resolveTrialTheme(item) }));
  return arrangeTrialOptions(selectTrialCases(pool, TRIAL_CASE_KEYS, TRIAL_CASE_COUNT));
}

describe("landing teaser of the first trial case", () => {
  const trial = entryTrial();
  const first = trial[0];

  it("is an excerpt of the case the physician actually gets first", () => {
    expect(first.key).toBe(TRIAL_TEASER.caseKey);
    expect(first.theme).toBe(TRIAL_TEASER.theme);
    expect(first.c.title).toBe(TRIAL_TEASER.title);
    expect(first.c.vignette.startsWith(TRIAL_TEASER.excerpt)).toBe(true);
    expect(first.c.question).toBe(TRIAL_TEASER.question);
    for (const row of TRIAL_TEASER.data) {
      expect(first.c.data).toContainEqual({ label: row.label, value: row.value });
    }
  });

  it("lists the three themes of the trial in order", () => {
    expect(TRIAL_TEASER.mapExample.map((row) => row.theme)).toEqual(trial.map((c) => c.theme));
  });

  it("carries no medication named anywhere in the trial cases", () => {
    // Palavras do teaser, comparadas com os nomes de fármacos que aparecem nos casos de entrada.
    const medications = [
      "aas",
      "ticagrelor",
      "rosuvastatina",
      "ramipril",
      "metoprolol",
      "semaglutida",
      "tirzepatida",
      "metformina",
      "gliclazida",
      "nph",
      "insulina",
      "isglt2",
      "glp-1",
      "colágeno",
    ];
    const text = [
      TRIAL_TEASER.theme,
      TRIAL_TEASER.title,
      TRIAL_TEASER.excerpt,
      TRIAL_TEASER.question,
      ...TRIAL_TEASER.data.flatMap((row) => [row.label, row.value]),
      ...TRIAL_TEASER.mapExample.map((row) => row.theme),
    ]
      .join(" ")
      .toLowerCase();
    const words = new Set(text.split(/[^a-z0-9áàâãéêíóôõúç-]+/i));
    expect(medications.filter((name) => words.has(name))).toEqual([]);
  });
});
