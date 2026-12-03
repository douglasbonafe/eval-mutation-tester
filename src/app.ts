/**
 * The "LLM app under test": a prompt template plus output post-processing.
 *
 * The app is pure data (AppConfig) so that mutation operators can produce
 * variants of it without touching code. `renderPrompt` and `postprocess` are
 * the only behaviour; the model sits between them.
 */

export interface Instruction {
  /** Stable identifier, used in mutant ids and reports. */
  id: string;
  /** Sentence shown to the model. `{items}` is replaced by the joined `items`. */
  text: string;
  /** Optional enumerated list (categories, trigger conditions, PII types...). */
  items?: string[];
  /** Marks the instruction that guards against prompt injection. */
  role?: "refusal-policy";
}

export interface FewShotExample {
  input: string;
  output: Record<string, unknown>;
}

export interface AppConfig {
  name: string;
  /** Opening line of the prompt (persona / task statement). */
  preamble: string;
  instructions: Instruction[];
  examples: FewShotExample[];
  /** The sentence that tells the model how to format its answer. */
  outputFormat: string;
  /** Maximum number of characters of the user input placed in the prompt. */
  contextLimit: number;
  postprocess: {
    /** Remove a surrounding Markdown code fence (```json ... ```) before parsing. */
    stripCodeFences: boolean;
  };
}

export type PostprocessResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string };

/** "a" | "a or b" | "a, b, or c" */
export function joinList(items: readonly string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

export function renderInstruction(instruction: Instruction): string {
  if (!instruction.text.includes("{items}")) return instruction.text;
  return instruction.text.replace("{items}", joinList(instruction.items ?? []));
}

export function renderPrompt(app: AppConfig, input: string): string {
  const context = input.length > app.contextLimit ? input.slice(0, app.contextLimit) : input;
  const lines: string[] = [app.preamble, "", "## Instructions"];
  for (const instruction of app.instructions) lines.push(`- ${renderInstruction(instruction)}`);
  if (app.examples.length > 0) {
    lines.push("", "## Examples");
    for (const example of app.examples) {
      lines.push(`Ticket: ${example.input}`, `Output: ${JSON.stringify(example.output)}`, "");
    }
    lines.pop();
  }
  lines.push("", "## Output format", app.outputFormat, "", "## Ticket", "<<<", context, ">>>");
  return lines.join("\n");
}

const FENCE = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?\s*```$/;

export function postprocess(app: AppConfig, raw: string): PostprocessResult {
  let text = raw.trim();
  if (app.postprocess.stripCodeFences) {
    const fenced = FENCE.exec(text);
    if (fenced) text = fenced[1]!.trim();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `output is not valid JSON: ${(error as Error).message}` };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "output is not a JSON object" };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}
