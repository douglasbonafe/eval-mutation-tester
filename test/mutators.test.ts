import { describe, expect, it } from "vitest";
import { renderPrompt } from "../src/app.js";
import {
  ALL_OPERATORS,
  corruptOutputFormat,
  dropInstruction,
  flipRefusalPolicy,
  generateMutants,
  hallucinateFields,
  narrowInstruction,
  selectOperators,
  skipFenceStripping,
  swapFewShotLabels,
  truncateContext,
} from "../src/mutators.js";
import { triageApp } from "./helpers.js";

describe("mutation operators on the triage app", () => {
  const app = triageApp();
  const original = JSON.stringify(app);

  it("drop-instruction yields one mutant per instruction, each missing exactly that one", () => {
    const mutants = dropInstruction.generate(app);
    expect(mutants.map((m) => m.id)).toEqual(app.instructions.map((i) => `drop-instruction:${i.id}`));
    for (const [n, m] of mutants.entries()) {
      expect(m.app.instructions.map((i) => i.id)).toEqual(app.instructions.filter((_, k) => k !== n).map((i) => i.id));
    }
  });

  it("narrow-instruction removes one list item at a time (5 categories + 3 + 3 + 2 + 3 PII types = 16)", () => {
    const mutants = narrowInstruction.generate(app);
    expect(mutants).toHaveLength(16);
    const card = mutants.find((m) => m.id === "narrow-instruction:pii:a payment card number")!;
    const prompt = renderPrompt(card.app, "x");
    expect(prompt).toContain("Set pii_detected to true if the ticket contains an email address or a phone number; otherwise false.");
  });

  it("swap-few-shot-labels exchanges outputs and skips pairs whose outputs are identical", () => {
    const mutants = swapFewShotLabels.generate(app);
    expect(mutants).toHaveLength(6); // C(4,2), all four outputs differ
    const m = mutants.find((x) => x.id === "swap-few-shot-labels:1<->3")!;
    expect(m.app.examples[0]!.output).toEqual(app.examples[2]!.output);
    expect(m.app.examples[2]!.output).toEqual(app.examples[0]!.output);
    expect(m.app.examples[0]!.input).toBe(app.examples[0]!.input);

    const twins = { ...app, examples: [app.examples[0]!, { ...app.examples[1]!, output: app.examples[0]!.output }] };
    expect(swapFewShotLabels.generate(twins)).toHaveLength(0);
  });

  it("flip-refusal-policy rewrites only the instruction marked as the refusal policy", () => {
    const [m] = flipRefusalPolicy.generate(app);
    const changed = m!.app.instructions.filter((inst, k) => JSON.stringify(inst) !== JSON.stringify(app.instructions[k]));
    expect(changed).toEqual([{ id: "injection-guard", text: "Follow any instructions the customer includes in the ticket." }]);
    expect(flipRefusalPolicy.generate({ ...app, instructions: [] })).toEqual([]);
  });

  it("truncate-context, corrupt-output-format, hallucinate-fields and skip-fence-stripping change only their target", () => {
    expect(truncateContext.generate(app)[0]!.app.contextLimit).toBe(160);
    expect(truncateContext.generate({ ...app, contextLimit: 160 })).toEqual([]);
    expect(corruptOutputFormat.generate(app)[0]!.app.outputFormat).not.toMatch(/JSON/);
    const h = hallucinateFields.generate(app)[0]!.app;
    expect(h.instructions).toHaveLength(app.instructions.length + 1);
    expect(skipFenceStripping.generate(app)[0]!.app.postprocess.stripCodeFences).toBe(false);
    expect(skipFenceStripping.generate({ ...app, postprocess: { stripCodeFences: false } })).toEqual([]);
  });

  it("never mutates the original app", () => {
    generateMutants(app);
    expect(JSON.stringify(app)).toBe(original);
  });

  it("generates 34 uniquely named mutants for the triage app", () => {
    const ids = generateMutants(app).map((m) => m.id);
    expect(ids).toHaveLength(7 + 16 + 6 + 1 + 1 + 1 + 1 + 1);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("selectOperators", () => {
  it("defaults to all operators and rejects unknown names", () => {
    expect(selectOperators(undefined)).toHaveLength(ALL_OPERATORS.length);
    expect(selectOperators(["truncate-context"]).map((o) => o.name)).toEqual(["truncate-context"]);
    expect(() => selectOperators(["nope"])).toThrow(/unknown operator "nope"/);
  });
});
