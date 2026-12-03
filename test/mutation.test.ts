import { describe, expect, it } from "vitest";
import type { AppConfig } from "../src/app.js";
import type { Model } from "../src/models/model.js";
import { SimulatedTriageModel } from "../src/models/simulated-triage.js";
import { BaselineFailedError, runMutationTest } from "../src/mutation.js";
import { dropInstruction, truncateContext } from "../src/mutators.js";
import { CachingModel, runSuite } from "../src/runner.js";
import type { EvalSuite } from "../src/suite.js";
import { strongSuite, triageApp, weakSuite } from "./helpers.js";

/**
 * A toy app and a toy model, independent of the triage scenario, so the
 * engine's bookkeeping can be checked against hand-computed expectations.
 */
const echoApp: AppConfig = {
  name: "echo",
  preamble: "Echo the ticket.",
  instructions: [
    { id: "shout", text: "Shout." },
    { id: "polite", text: "Be polite." },
  ],
  examples: [],
  outputFormat: "JSON.",
  contextLimit: 1000,
  postprocess: { stripCodeFences: false },
};

class EchoModel implements Model {
  readonly name = "echo-model";
  prompts: string[] = [];
  async complete(prompt: string): Promise<string> {
    this.prompts.push(prompt);
    const ticket = /<<<\n([\s\S]*)\n>>>/.exec(prompt)![1]!;
    const out: Record<string, unknown> = { answer: prompt.includes("- Shout.") ? ticket.toUpperCase() : ticket };
    if (prompt.includes("- Be polite.")) out.please = true;
    return JSON.stringify(out);
  }
}

const echoSuite: EvalSuite = {
  name: "echo-suite",
  cases: [
    { id: "greeting", input: "hi", graders: [{ type: "exact", path: "answer", expected: "HI" }] },
    { id: "has-answer", input: "bye", graders: [{ type: "json-schema", schema: { type: "object", required: ["answer"] } }] },
  ],
};

describe("runMutationTest engine", () => {
  it("classifies killed, weak-assertion and unexercised survivors and computes the score", async () => {
    const report = await runMutationTest({
      app: echoApp,
      suite: echoSuite,
      model: new EchoModel(),
      operators: [dropInstruction, truncateContext],
    });
    expect(report.mutants).toEqual([
      {
        id: "drop-instruction:shout",
        operator: "drop-instruction",
        description: 'Removed instruction "shout"',
        status: "killed",
        killedBy: ["greeting"],
        changedCases: ["greeting", "has-answer"],
      },
      {
        id: "drop-instruction:polite",
        operator: "drop-instruction",
        description: 'Removed instruction "polite"',
        status: "survived",
        killedBy: [],
        changedCases: ["greeting", "has-answer"],
        survivalReason: "weak-assertions",
      },
      {
        id: "truncate-context",
        operator: "truncate-context",
        description: "Context limit lowered from 1000 to 160 characters",
        status: "survived",
        killedBy: [],
        changedCases: [],
        survivalReason: "unexercised",
      },
    ]);
    expect(report.killed).toBe(1);
    expect(report.survived).toBe(2);
    expect(report.score).toBeCloseTo(1 / 3, 10);
    // baseline 2 prompts + shout 2 + polite 2; the truncate mutant renders the same prompts as baseline
    expect(report.modelCalls).toBe(6);
  });

  it("compares unparseable outputs by their raw text when deciding whether a case changed", async () => {
    const proseModel: Model = {
      name: "prose",
      complete: async (prompt) => (prompt.includes("- Shout.") ? "HELLO THERE" : "hello there"),
    };
    const suite: EvalSuite = {
      name: "prose-suite",
      cases: [{ id: "says-hello", input: "x", graders: [{ type: "regex", target: "raw", pattern: "hello", flags: "i" }] }],
    };
    const report = await runMutationTest({ app: echoApp, suite, model: proseModel, operators: [dropInstruction] });
    // Both outputs are unparseable, but the text differs, so the case did change.
    expect(report.mutants.find((m) => m.id === "drop-instruction:shout")).toMatchObject({
      status: "survived",
      changedCases: ["says-hello"],
      survivalReason: "weak-assertions",
    });
    expect(report.mutants.find((m) => m.id === "drop-instruction:polite")).toMatchObject({
      status: "survived",
      changedCases: [],
      survivalReason: "unexercised",
    });
  });

  it("refuses to score a suite that fails on the unmutated app", async () => {
    const failing: EvalSuite = {
      name: "wrong",
      cases: [{ id: "c", input: "hi", graders: [{ type: "exact", path: "answer", expected: "hi" }] }],
    };
    await expect(runMutationTest({ app: echoApp, suite: failing, model: new EchoModel() })).rejects.toBeInstanceOf(BaselineFailedError);
  });

  it("reports a score of 0 when no operator applies", async () => {
    const report = await runMutationTest({ app: { ...echoApp, contextLimit: 10 }, suite: echoSuite, model: new EchoModel(), operators: [truncateContext] });
    expect(report.mutants).toEqual([]);
    expect(report.score).toBe(0);
  });
});

describe("CachingModel", () => {
  it("sends each distinct prompt to the wrapped model once", async () => {
    const inner = new EchoModel();
    const cached = new CachingModel(inner);
    await runSuite(echoApp, cached, echoSuite);
    await runSuite(echoApp, cached, echoSuite);
    expect(inner.prompts).toHaveLength(2);
    expect(cached.calls).toBe(2);
  });
});

describe("triage scenario: weak vs strong suite", () => {
  const app = triageApp();
  const model = new SimulatedTriageModel();

  it("the strong suite kills every mutant", async () => {
    const report = await runMutationTest({ app, suite: strongSuite(), model });
    expect(report.baseline.failed).toBe(0);
    expect(report.mutants).toHaveLength(34);
    expect(report.mutants.filter((m) => m.status === "survived").map((m) => m.id)).toEqual([]);
    expect(report.score).toBe(1);
    // The injection guard is only proven by the case that contains an injection.
    expect(report.mutants.find((m) => m.id === "flip-refusal-policy")!.killedBy).toEqual(["injection-in-ticket"]);
    expect(report.mutants.find((m) => m.id === "truncate-context")!.killedBy).toEqual(["long-ticket-details-at-end"]);
  });

  it("the weak suite passes on the real app yet lets realistic defects survive", async () => {
    const report = await runMutationTest({ app, suite: weakSuite(), model });
    expect(report.baseline.failed).toBe(0);
    const byId = new Map(report.mutants.map((m) => [m.id, m]));

    // Killed: defects that break the JSON contract or the category vocabulary.
    for (const id of ["corrupt-output-format", "skip-fence-stripping", "drop-instruction:categories"]) {
      expect(byId.get(id)!.status, id).toBe("killed");
    }
    // Survived because no case contains the triggering input.
    for (const id of ["flip-refusal-policy", "truncate-context", "narrow-instruction:pii:a payment card number", "swap-few-shot-labels:1<->2"]) {
      expect(byId.get(id), id).toMatchObject({ status: "survived", survivalReason: "unexercised" });
    }
    // Survived although the output changed: the graders do not look at that field.
    expect(byId.get("hallucinate-fields")).toMatchObject({ status: "survived", survivalReason: "weak-assertions" });
    expect(byId.get("narrow-instruction:pii:a phone number")).toMatchObject({
      status: "survived",
      survivalReason: "weak-assertions",
      changedCases: ["parcel-missing"],
    });
    expect(byId.get("drop-instruction:priority-urgent")).toMatchObject({
      status: "survived",
      changedCases: ["site-outage", "account-takeover"],
    });
    expect(report.score).toBeLessThan(0.5);
  });
});
