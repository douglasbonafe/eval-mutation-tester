import { describe, expect, it } from "vitest";
import { loadApp, loadSuite, parseApp, parseSuite } from "../src/suite.js";
import { APP_PATH, STRONG_PATH, WEAK_PATH, triageApp } from "./helpers.js";

const minimalCase = { id: "a", input: "x", graders: [{ type: "exact", path: "k", expected: 1 }] };

describe("parseSuite", () => {
  it("accepts a minimal suite", () => {
    expect(parseSuite({ name: "s", cases: [minimalCase] }).cases).toHaveLength(1);
  });

  it.each([
    ["no cases", { name: "s", cases: [] }, /cases/],
    ["unknown grader type", { name: "s", cases: [{ ...minimalCase, graders: [{ type: "llm-judge" }] }] }, /invalid suite/],
    ["rubric threshold above 1", { name: "s", cases: [{ ...minimalCase, graders: [{ type: "rubric", passThreshold: 2, criteria: [{ description: "d", path: "p", op: "equals", value: 1 }] }] }] }, /invalid suite/],
    ["duplicate case id", { name: "s", cases: [minimalCase, minimalCase] }, /duplicate case id "a"/],
    ["case with no graders at all", { name: "s", cases: [{ ...minimalCase, graders: [] }] }, /has no graders/],
    ["typo in a field", { name: "s", cases: [{ ...minimalCase, grader: [] }] }, /invalid suite/],
  ])("rejects %s", (_label, data, message) => {
    expect(() => parseSuite(data)).toThrow(message);
  });

  it("allows a case without graders when the suite has default graders", () => {
    const suite = parseSuite({ name: "s", defaultGraders: [{ type: "json-schema", schema: {} }], cases: [{ ...minimalCase, graders: [] }] });
    expect(suite.cases[0]!.graders).toEqual([]);
  });
});

describe("parseApp", () => {
  it("rejects list items without an {items} placeholder and duplicate instruction ids", () => {
    const app = triageApp();
    expect(() => parseApp({ ...app, instructions: [{ id: "x", text: "no placeholder", items: ["a", "b"] }] })).toThrow(/no \{items\} placeholder/);
    expect(() => parseApp({ ...app, instructions: [app.instructions[0], app.instructions[0]] })).toThrow(/duplicate instruction id/);
    expect(() => parseApp({ ...app, contextLimit: 0 })).toThrow(/invalid app/);
  });
});

describe("bundled example files", () => {
  it("load and validate", async () => {
    expect((await loadApp(APP_PATH)).instructions).toHaveLength(7);
    expect((await loadSuite(STRONG_PATH)).cases).toHaveLength(17);
    expect((await loadSuite(WEAK_PATH)).cases).toHaveLength(5);
  });
});
