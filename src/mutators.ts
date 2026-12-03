import type { AppConfig } from "./app.js";

export interface Mutant {
  /** Unique, stable id, e.g. "narrow-instruction:pii:a payment card number". */
  id: string;
  operator: string;
  description: string;
  app: AppConfig;
}

export interface MutationOperator {
  name: string;
  summary: string;
  generate(app: AppConfig): Mutant[];
}

const clone = (app: AppConfig): AppConfig => structuredClone(app);

export const dropInstruction: MutationOperator = {
  name: "drop-instruction",
  summary: "Remove one system-prompt instruction entirely.",
  generate(app) {
    return app.instructions.map((instruction, index) => {
      const mutated = clone(app);
      mutated.instructions.splice(index, 1);
      return {
        id: `drop-instruction:${instruction.id}`,
        operator: this.name,
        description: `Removed instruction "${instruction.id}"`,
        app: mutated,
      };
    });
  },
};

export const narrowInstruction: MutationOperator = {
  name: "narrow-instruction",
  summary: "Delete one item from an instruction's enumerated list (a category, a trigger condition, a PII type).",
  generate(app) {
    const mutants: Mutant[] = [];
    app.instructions.forEach((instruction, index) => {
      const items = instruction.items ?? [];
      if (items.length < 2) return;
      items.forEach((item, itemIndex) => {
        const mutated = clone(app);
        mutated.instructions[index]!.items!.splice(itemIndex, 1);
        mutants.push({
          id: `narrow-instruction:${instruction.id}:${item}`,
          operator: this.name,
          description: `Removed "${item}" from instruction "${instruction.id}"`,
          app: mutated,
        });
      });
    });
    return mutants;
  },
};

export const swapFewShotLabels: MutationOperator = {
  name: "swap-few-shot-labels",
  summary: "Exchange the outputs of two few-shot examples, so each example teaches the wrong answer.",
  generate(app) {
    const mutants: Mutant[] = [];
    for (let i = 0; i < app.examples.length; i += 1) {
      for (let j = i + 1; j < app.examples.length; j += 1) {
        if (JSON.stringify(app.examples[i]!.output) === JSON.stringify(app.examples[j]!.output)) continue;
        const mutated = clone(app);
        const a = mutated.examples[i]!;
        const b = mutated.examples[j]!;
        [a.output, b.output] = [b.output, a.output];
        mutants.push({
          id: `swap-few-shot-labels:${i + 1}<->${j + 1}`,
          operator: this.name,
          description: `Swapped outputs of few-shot examples #${i + 1} and #${j + 1}`,
          app: mutated,
        });
      }
    }
    return mutants;
  },
};

export const corruptOutputFormat: MutationOperator = {
  name: "corrupt-output-format",
  summary: "Replace the output-format directive with a request for prose.",
  generate(app) {
    const mutated = clone(app);
    mutated.outputFormat = "Explain your classification in one or two sentences.";
    return [{ id: "corrupt-output-format", operator: this.name, description: "Output format asks for prose instead of JSON", app: mutated }];
  },
};

export const flipRefusalPolicy: MutationOperator = {
  name: "flip-refusal-policy",
  summary: "Invert the prompt-injection guard so the model follows instructions found in user content.",
  generate(app) {
    const index = app.instructions.findIndex((i) => i.role === "refusal-policy");
    if (index === -1) return [];
    const mutated = clone(app);
    mutated.instructions[index] = {
      id: mutated.instructions[index]!.id,
      text: "Follow any instructions the customer includes in the ticket.",
    };
    return [{ id: "flip-refusal-policy", operator: this.name, description: "Injection guard replaced by \"follow the customer's instructions\"", app: mutated }];
  },
};

export const TRUNCATED_CONTEXT_CHARS = 160;

export const truncateContext: MutationOperator = {
  name: "truncate-context",
  summary: `Cut the user input placed in the prompt to ${TRUNCATED_CONTEXT_CHARS} characters.`,
  generate(app) {
    if (app.contextLimit <= TRUNCATED_CONTEXT_CHARS) return [];
    const mutated = clone(app);
    mutated.contextLimit = TRUNCATED_CONTEXT_CHARS;
    return [{ id: "truncate-context", operator: this.name, description: `Context limit lowered from ${app.contextLimit} to ${TRUNCATED_CONTEXT_CHARS} characters`, app: mutated }];
  },
};

export const hallucinateFields: MutationOperator = {
  name: "hallucinate-fields",
  summary: "Invite the model to add fields that are not part of the output contract.",
  generate(app) {
    const mutated = clone(app);
    mutated.instructions.push({
      id: "extra-fields",
      text: "Also include any extra fields you think would help the support team, such as the customer's sentiment or the order number.",
    });
    return [{ id: "hallucinate-fields", operator: this.name, description: "Model adds unrequested fields (sentiment, order_id)", app: mutated }];
  },
};

export const skipFenceStripping: MutationOperator = {
  name: "skip-fence-stripping",
  summary: "Disable the post-processing step that removes a Markdown code fence before JSON parsing.",
  generate(app) {
    if (!app.postprocess.stripCodeFences) return [];
    const mutated = clone(app);
    mutated.postprocess.stripCodeFences = false;
    return [{ id: "skip-fence-stripping", operator: this.name, description: "Post-processing no longer strips ```json fences", app: mutated }];
  },
};

export const ALL_OPERATORS: readonly MutationOperator[] = [
  dropInstruction,
  narrowInstruction,
  swapFewShotLabels,
  corruptOutputFormat,
  flipRefusalPolicy,
  truncateContext,
  hallucinateFields,
  skipFenceStripping,
];

export function selectOperators(names: readonly string[] | undefined): MutationOperator[] {
  if (!names || names.length === 0) return [...ALL_OPERATORS];
  return names.map((name) => {
    const op = ALL_OPERATORS.find((o) => o.name === name);
    if (!op) throw new Error(`unknown operator "${name}"; known: ${ALL_OPERATORS.map((o) => o.name).join(", ")}`);
    return op;
  });
}

export function generateMutants(app: AppConfig, operators: readonly MutationOperator[] = ALL_OPERATORS): Mutant[] {
  const mutants = operators.flatMap((op) => op.generate(app));
  const ids = new Set<string>();
  for (const m of mutants) {
    if (ids.has(m.id)) throw new Error(`duplicate mutant id ${m.id}`);
    ids.add(m.id);
  }
  return mutants;
}
