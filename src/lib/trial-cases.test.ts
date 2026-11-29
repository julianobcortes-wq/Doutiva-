import { describe, expect, it } from "vitest";
import { FALLBACK_CASES } from "@/lib/daily-case";
import {
  arrangeTrialOptions,
  createTrialRateLimiter,
  gradeActiveTrialCase,
  pickBuiltInTrialCases,
  resolveTrialTheme,
  selectTrialCases,
  toPublicTrialCase,
  TRIAL_CASE_COUNT,
  TRIAL_CASE_KEYS,
  validateTrialGradeInput,
  type TrialCaseRecord,
} from "@/lib/trial-cases";

function fallbackPool(): TrialCaseRecord[] {
  return FALLBACK_CASES.map((item) => ({
    ...item,
    ...resolveTrialTheme(item),
  }));
}

/** The trial exactly as the server serves it: configured entry cases, options arranged. */
function entryTrial(): TrialCaseRecord[] {
  return arrangeTrialOptions(selectTrialCases(fallbackPool(), TRIAL_CASE_KEYS, TRIAL_CASE_COUNT));
}

describe("trial-cases selection and redaction", () => {
  it("selects 3 distinct general-clinical themes when TRIAL_CASE_KEYS is empty", () => {
    const selected = selectTrialCases(fallbackPool(), [], 3);
    expect(selected).toHaveLength(3);
    const themes = new Set(selected.map((c) => c.themeKey));
    expect(themes.size).toBe(3);
    // General clinical themes (priority 1) are prioritized over narrower themes
    expect(selected.every((c) => c.themePriority === 1)).toBe(true);
  });

  it("respects explicit TRIAL_CASE_KEYS order when configured", () => {
    const selected = selectTrialCases(fallbackPool(), ["static-9", "static-4", "static-2"], 3);
    expect(selected.map((c) => c.key)).toEqual(["static-9", "static-4", "static-2"]);
  });

  it("never leaks answer keys, rationales, or teaching in public trial payloads", () => {
    const selected = selectTrialCases(fallbackPool(), [], 3);
    const pub = selected.map(toPublicTrialCase);
    const serialized = JSON.stringify(pub);
    expect(serialized).not.toMatch(/"correct"|correctOption|rationale|teaching/i);
    for (const item of pub) {
      expect(item.key).toBeTruthy();
      expect(item.theme).toBeTruthy();
      expect(item.caseData.vignette).toBeTruthy();
      expect(item.caseData.options.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("trial-cases validation and grading", () => {
  it("grades active trial cases accurately and returns explanation", () => {
    const active = selectTrialCases(fallbackPool(), [], 3);
    const first = active[0];
    const correctIdx = first.c.options.findIndex((o) => o.correct);
    const wrongIdx = first.c.options.findIndex((o) => !o.correct);

    const rightRes = gradeActiveTrialCase(active, { caseKey: first.key, option: correctIdx });
    expect(rightRes.correct).toBe(true);
    expect(rightRes.correctOption).toBe(correctIdx);
    expect(rightRes.explanation.length).toBeGreaterThan(10);

    const wrongRes = gradeActiveTrialCase(active, { caseKey: first.key, option: wrongIdx });
    expect(wrongRes.correct).toBe(false);
    expect(wrongRes.correctOption).toBe(correctIdx);
    expect(wrongRes.explanation.length).toBeGreaterThan(10);
  });

  it("rejects any caseKey outside the 3 active trial cases", () => {
    const active = selectTrialCases(fallbackPool(), [], 3);
    const activeKeys = new Set(active.map((c) => c.key));
    const nonTrial = FALLBACK_CASES.find((c) => !activeKeys.has(c.key));
    expect(nonTrial).toBeDefined();

    expect(() => gradeActiveTrialCase(active, { caseKey: nonTrial!.key, option: 0 })).toThrow(
      /amostra/i,
    );

    expect(() =>
      gradeActiveTrialCase(active, { caseKey: "random-lesson-uuid", option: 0 }),
    ).toThrow(/amostra/i);
  });

  it("validates option bounds and caseKey length", () => {
    expect(() => validateTrialGradeInput({ caseKey: "", option: 0 })).toThrow();
    expect(() => validateTrialGradeInput({ caseKey: "a".repeat(101), option: 0 })).toThrow();
    expect(() => validateTrialGradeInput({ caseKey: "static-1", option: -1 })).toThrow();
    expect(() => validateTrialGradeInput({ caseKey: "static-1", option: 1.5 })).toThrow();
  });
});

describe("trial entry cases", () => {
  it("resolves every configured entry case among the built-in cases, in order", () => {
    const picked = pickBuiltInTrialCases(FALLBACK_CASES, TRIAL_CASE_KEYS, TRIAL_CASE_COUNT);
    expect(picked).not.toBeNull();
    expect(picked!.map((c) => c.key)).toEqual(TRIAL_CASE_KEYS.slice(0, TRIAL_CASE_COUNT));
  });

  it("does not use built-in cases when a key is unknown or the list is short", () => {
    expect(
      pickBuiltInTrialCases(FALLBACK_CASES, ["static-4", "lesson-uuid", "static-9"], 3),
    ).toBeNull();
    expect(pickBuiltInTrialCases(FALLBACK_CASES, ["static-4", "static-5"], 3)).toBeNull();
    expect(
      pickBuiltInTrialCases(FALLBACK_CASES, ["static-4", "static-4", "static-5"], 3),
    ).toBeNull();
    expect(pickBuiltInTrialCases(FALLBACK_CASES, [], 3)).toBeNull();
  });

  it("serves 3 entry cases with 3 distinct general-clinical themes", () => {
    const trial = entryTrial();
    expect(trial.map((c) => c.key)).toEqual(TRIAL_CASE_KEYS.slice(0, TRIAL_CASE_COUNT));
    expect(new Set(trial.map((c) => c.themeKey)).size).toBe(TRIAL_CASE_COUNT);
    expect(trial.every((c) => c.themePriority === 1)).toBe(true);
    expect(trial.map((c) => c.theme)).toEqual([
      "Risco cardiovascular",
      "Composição corporal e envelhecimento",
      "Metabolismo e função renal",
    ]);
  });
});

describe("trial option arrangement", () => {
  it("varies the slot of the correct option across the 3 cases", () => {
    const slots = entryTrial().map((c) => c.c.options.findIndex((o) => o.correct));
    expect(slots).toEqual([2, 0, 3]);
  });

  it("keeps every option text and exactly one correct option per case", () => {
    const original = selectTrialCases(fallbackPool(), TRIAL_CASE_KEYS, TRIAL_CASE_COUNT);
    const arranged = arrangeTrialOptions(original);
    arranged.forEach((item, idx) => {
      const before = original[idx].c.options;
      const after = item.c.options;
      expect(after).toHaveLength(before.length);
      expect([...after.map((o) => o.label)].sort()).toEqual([...before.map((o) => o.label)].sort());
      expect(after.filter((o) => o.correct)).toHaveLength(1);
      // Same option objects, only moved: label, rationale and answer key travel together.
      for (const option of after) expect(before).toContain(option);
      // Everything else in the case is untouched.
      expect(item.c.vignette).toBe(original[idx].c.vignette);
      expect(item.c.question).toBe(original[idx].c.question);
    });
  });

  it("does not mutate the built-in cases", () => {
    const snapshot = JSON.stringify(FALLBACK_CASES);
    entryTrial();
    expect(JSON.stringify(FALLBACK_CASES)).toBe(snapshot);
  });

  it("handles cases with fewer options than the target slot", () => {
    const base = fallbackPool()[0];
    const twoOptions: TrialCaseRecord = {
      ...base,
      c: {
        ...base.c,
        options: [base.c.options.find((o) => o.correct)!, base.c.options.find((o) => !o.correct)!],
      },
    };
    const arranged = arrangeTrialOptions([twoOptions, twoOptions, twoOptions]);
    for (const item of arranged) {
      expect(item.c.options).toHaveLength(2);
      expect(item.c.options.filter((o) => o.correct)).toHaveLength(1);
    }
  });

  it("grades against the arranged order and never leaks the key in the public payload", () => {
    const trial = entryTrial();
    const serialized = JSON.stringify(trial.map(toPublicTrialCase));
    expect(serialized).not.toMatch(/"correct"|correctOption|rationale|teaching/i);

    for (const item of trial) {
      const correctIdx = item.c.options.findIndex((o) => o.correct);
      item.c.options.forEach((option, idx) => {
        const res = gradeActiveTrialCase(trial, { caseKey: item.key, option: idx });
        expect(res.correct).toBe(idx === correctIdx);
        expect(res.correctOption).toBe(correctIdx);
        expect(res.explanation).toBe(item.c.options[correctIdx].rationale.trim());
        expect(res.explanationIsMarkdown).toBe(false);
        expect(res.pickedRationale).toBe(idx === correctIdx ? "" : option.rationale.trim());
      });
    }
  });

  it("falls back to the teaching note, flagged as markdown, when the correct option has no rationale", () => {
    const base = entryTrial()[0];
    const withoutRationale: TrialCaseRecord = {
      ...base,
      c: {
        ...base.c,
        options: base.c.options.map((o) => (o.correct ? { ...o, rationale: "  " } : o)),
      },
    };
    const correctIdx = withoutRationale.c.options.findIndex((o) => o.correct);
    const res = gradeActiveTrialCase([withoutRationale], {
      caseKey: withoutRationale.key,
      option: correctIdx,
    });
    expect(res.correct).toBe(true);
    expect(res.explanation).toBe(base.c.teaching.trim());
    expect(res.explanationIsMarkdown).toBe(true);
    expect(res.pickedRationale).toBe("");
  });

  it("rejects an option index beyond the case options", () => {
    const trial = entryTrial();
    expect(() => gradeActiveTrialCase(trial, { caseKey: trial[0].key, option: 99 })).toThrow();
  });
});

describe("trial rate limiter", () => {
  it("allows up to 30 gradings per IP in 10 minutes and blocks the 31st", () => {
    const limiter = createTrialRateLimiter(30, 10 * 60 * 1000);
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 30; i++) {
      expect(limiter.consume("203.0.113.10", t0 + i * 100)).toBe(true);
    }
    expect(limiter.consume("203.0.113.10", t0 + 3_500)).toBe(false);
    // Different IP is unaffected
    expect(limiter.consume("203.0.113.11", t0 + 3_500)).toBe(true);
    // Window expires after 10 minutes
    expect(limiter.consume("203.0.113.10", t0 + 10 * 60 * 1000 + 1)).toBe(true);
  });
});
