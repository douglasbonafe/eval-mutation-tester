import { describe, expect, it } from "vitest";
import type { MutationReport } from "../src/mutation.js";
import { formatMutationReport, formatPercent, formatSuiteResult } from "../src/report.js";

const baseline = {
  suite: "s",
  passed: 1,
  failed: 1,
  cases: [
    { caseId: "ok-case", raw: "{}", output: { ok: true as const, value: {} }, graderResults: [{ grader: "exact(a)", pass: true, detail: "ok" }], pass: true },
    { caseId: "bad-case", raw: "{}", output: { ok: true as const, value: {} }, graderResults: [{ grader: "exact(b)", pass: false, detail: "expected 1, got <missing>" }], pass: false },
  ],
};

const report: MutationReport = {
  app: "app",
  suite: "s",
  model: "m",
  baseline: { ...baseline, passed: 2, failed: 0 },
  modelCalls: 9,
  killed: 1,
  survived: 2,
  score: 1 / 3,
  mutants: [
    { id: "k", operator: "op-a", description: "killed one", status: "killed", killedBy: ["c1"], changedCases: ["c1"] },
    { id: "u", operator: "op-a", description: "untouched", status: "survived", killedBy: [], changedCases: [], survivalReason: "unexercised" },
    { id: "w", operator: "op-b", description: "weak", status: "survived", killedBy: [], changedCases: ["c2", "c3"], survivalReason: "weak-assertions" },
  ],
};

describe("report formatting", () => {
  it("formats percentages with one decimal", () => {
    expect(formatPercent(1 / 3)).toBe("33.3%");
    expect(formatPercent(1)).toBe("100.0%");
  });

  it("summarises the score, per-operator kills and the reason each survivor survived", () => {
    const text = formatMutationReport(report);
    expect(text).toContain("Mutation score: 33.3% (1 killed / 3 mutants, 2 survived)");
    expect(text).toContain("op-a                     1/2 killed");
    expect(text).toContain("op-b                     0/1 killed");
    expect(text).toContain("untouched; no case's output changed -> add an input that triggers this behaviour");
    expect(text).toContain("weak; output changed in [c2, c3] but every grader passed -> assert on the changed field");
    expect(text).not.toContain("- k\n");
  });

  it("lists failing graders under failing cases only", () => {
    const text = formatSuiteResult(baseline);
    expect(text).toContain('Suite "s": 1/2 cases passed');
    expect(text).toContain("FAIL  bad-case\n        exact(b): expected 1, got <missing>");
    expect(text).not.toContain("exact(a)");
  });
});
