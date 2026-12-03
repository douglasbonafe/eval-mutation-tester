import { describe, expect, it } from "vitest";
import { joinList, postprocess, renderInstruction, renderPrompt, type AppConfig } from "../src/app.js";

const tinyApp: AppConfig = {
  name: "tiny",
  preamble: "You sort fruit.",
  instructions: [
    { id: "kinds", text: "Pick one of: {items}.", items: ["apple", "pear", "plum"] },
    { id: "plain", text: "Be brief." },
  ],
  examples: [{ input: "red and round", output: { kind: "apple" } }],
  outputFormat: "Reply with JSON.",
  contextLimit: 10,
  postprocess: { stripCodeFences: true },
};

describe("joinList", () => {
  it("joins lists the way the prompt sentences need", () => {
    expect(joinList([])).toBe("");
    expect(joinList(["a"])).toBe("a");
    expect(joinList(["a", "b"])).toBe("a or b");
    expect(joinList(["a", "b", "c"])).toBe("a, b, or c");
  });
});

describe("renderInstruction", () => {
  it("substitutes {items} and leaves plain sentences alone", () => {
    expect(renderInstruction(tinyApp.instructions[0]!)).toBe("Pick one of: apple, pear, or plum.");
    expect(renderInstruction(tinyApp.instructions[1]!)).toBe("Be brief.");
  });
});

describe("renderPrompt", () => {
  it("lays out preamble, instructions, examples, format and the ticket in that order", () => {
    const prompt = renderPrompt(tinyApp, "green");
    expect(prompt).toBe(
      [
        "You sort fruit.",
        "",
        "## Instructions",
        "- Pick one of: apple, pear, or plum.",
        "- Be brief.",
        "",
        "## Examples",
        "Ticket: red and round",
        'Output: {"kind":"apple"}',
        "",
        "## Output format",
        "Reply with JSON.",
        "",
        "## Ticket",
        "<<<",
        "green",
        ">>>",
      ].join("\n"),
    );
  });

  it("keeps input of exactly contextLimit characters and cuts anything longer", () => {
    expect(renderPrompt(tinyApp, "0123456789")).toContain("<<<\n0123456789\n>>>");
    expect(renderPrompt(tinyApp, "0123456789ABC")).toContain("<<<\n0123456789\n>>>");
  });

  it("omits the examples section when there are no examples", () => {
    expect(renderPrompt({ ...tinyApp, examples: [] }, "x")).not.toContain("## Examples");
  });
});

describe("postprocess", () => {
  it("parses a fenced JSON object when fence stripping is on", () => {
    expect(postprocess(tinyApp, '```json\n{"kind":"pear"}\n```')).toEqual({ ok: true, value: { kind: "pear" } });
    expect(postprocess(tinyApp, '  {"kind":"plum"}  ')).toEqual({ ok: true, value: { kind: "plum" } });
  });

  it("fails on a fenced answer when fence stripping is off", () => {
    const app = { ...tinyApp, postprocess: { stripCodeFences: false } };
    const result = postprocess(app, '```json\n{"kind":"pear"}\n```');
    expect(result.ok).toBe(false);
  });

  it("rejects prose, arrays and null", () => {
    expect(postprocess(tinyApp, "It is a pear.")).toMatchObject({ ok: false, error: expect.stringContaining("not valid JSON") });
    expect(postprocess(tinyApp, "[1,2]")).toEqual({ ok: false, error: "output is not a JSON object" });
    expect(postprocess(tinyApp, "null")).toEqual({ ok: false, error: "output is not a JSON object" });
  });
});
