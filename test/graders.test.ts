import { describe, expect, it } from "vitest";
import { deepEqual, describeGrader, getPath, grade, type GradeInput, type RubricGrader } from "../src/graders.js";

const ok = (value: Record<string, unknown>, raw = JSON.stringify(value)): GradeInput => ({ raw, output: { ok: true, value } });
const broken: GradeInput = { raw: "Sorry, I cannot help.", output: { ok: false, error: "output is not valid JSON" } };

describe("exact grader", () => {
  const g = { type: "exact" as const, path: "category", expected: "billing" };

  it("passes on equal value and fails on a different one", () => {
    expect(grade(g, ok({ category: "billing" })).pass).toBe(true);
    const r = grade(g, ok({ category: "shipping" }));
    expect(r.pass).toBe(false);
    expect(r.detail).toBe('expected "billing", got "shipping"');
  });

  it("does not confuse a missing field with undefined/null expectations", () => {
    expect(grade({ type: "exact", path: "x", expected: null }, ok({})).pass).toBe(false);
    expect(grade({ type: "exact", path: "x", expected: null }, ok({ x: null })).pass).toBe(true);
  });

  it("is type-strict (false is not 0, \"true\" is not true)", () => {
    expect(grade({ type: "exact", path: "pii", expected: true }, ok({ pii: "true" })).pass).toBe(false);
    expect(grade({ type: "exact", path: "pii", expected: false }, ok({ pii: 0 })).pass).toBe(false);
  });

  it("reads nested paths and fails on unparseable output", () => {
    expect(grade({ type: "exact", path: "a.b", expected: 2 }, ok({ a: { b: 2 } })).pass).toBe(true);
    expect(grade(g, broken).pass).toBe(false);
  });
});

describe("regex grader", () => {
  it("matches the raw text, independent of parsing", () => {
    const g = { type: "regex" as const, target: "raw" as const, pattern: "cannot help" };
    expect(grade(g, broken).pass).toBe(true);
    expect(grade(g, ok({ a: 1 })).pass).toBe(false);
  });

  it("supports flags and negative patterns on a field", () => {
    const g = { type: "regex" as const, target: { path: "category" }, pattern: "^BILL", flags: "i" };
    expect(grade(g, ok({ category: "billing" })).pass).toBe(true);
    const forbid = { type: "regex" as const, target: { path: "category" }, pattern: "bill", shouldMatch: false };
    expect(grade(forbid, ok({ category: "billing" })).pass).toBe(false);
    expect(grade(forbid, ok({ category: "shipping" })).pass).toBe(true);
  });

  it("fails when the target field is not a string", () => {
    const g = { type: "regex" as const, target: { path: "n" }, pattern: "1" };
    expect(grade(g, ok({ n: 1 })).pass).toBe(false);
    expect(grade(g, ok({})).pass).toBe(false);
  });
});

describe("json-schema grader", () => {
  const g = {
    type: "json-schema" as const,
    schema: { type: "object", required: ["p"], additionalProperties: false, properties: { p: { enum: ["low", "high"] } } },
  };

  it("enforces required keys, enums and no extra keys", () => {
    expect(grade(g, ok({ p: "low" })).pass).toBe(true);
    expect(grade(g, ok({ p: "medium" })).pass).toBe(false);
    expect(grade(g, ok({ p: "low", extra: 1 })).pass).toBe(false);
    expect(grade(g, ok({})).pass).toBe(false);
    expect(grade(g, broken).pass).toBe(false);
  });

  it("explains failures", () => {
    expect(grade(g, ok({ p: "medium" })).detail).toContain("must be equal to one of the allowed values");
  });
});

describe("rubric grader", () => {
  const rubric: RubricGrader = {
    type: "rubric",
    passThreshold: 0.75,
    criteria: [
      { description: "priority is not urgent", path: "priority", op: "notEquals", value: "urgent", weight: 2 },
      { description: "category is shipping or other", path: "category", op: "oneOf", value: ["shipping", "other"] },
      { description: "summary mentions a parcel", path: "summary", op: "matches", value: "parcel" },
    ],
  };

  it("weights criteria and compares against the threshold inclusively", () => {
    // 2 + 1 of 4 = 0.75 -> exactly at threshold passes
    const r = grade(rubric, ok({ priority: "low", category: "other", summary: "late order" }));
    expect(r.pass).toBe(true);
    expect(r.detail).toBe("score 0.75; unmet: summary mentions a parcel");
    // 1 + 1 of 4 = 0.5 -> fails (weight-2 criterion unmet)
    expect(grade(rubric, ok({ priority: "urgent", category: "other", summary: "parcel" })).pass).toBe(false);
  });

  it("treats missing fields as unmet, even for notEquals", () => {
    const r = grade(rubric, ok({ category: "other", summary: "parcel" }));
    expect(r.detail).toContain("priority is not urgent");
    expect(r.pass).toBe(false);
  });

  it("scores 0 on unparseable output", () => {
    expect(grade(rubric, broken)).toMatchObject({ pass: false, detail: expect.stringMatching(/^score 0\.00/) });
  });
});

describe("helpers", () => {
  it("getPath distinguishes absent keys", () => {
    expect(getPath({ a: { b: 0 } }, "a.b")).toBe(0);
    expect(typeof getPath({ a: 1 }, "a.b")).toBe("symbol");
  });

  it("deepEqual ignores key order but not values or extra keys", () => {
    expect(deepEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual([1, 2], [2, 1])).toBe(false);
  });

  it("describes graders for reports", () => {
    expect(describeGrader({ type: "regex", target: { path: "c" }, pattern: "x", shouldMatch: false })).toBe("regex(c, must not match)");
  });
});
