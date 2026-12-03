import { readFile } from "node:fs/promises";
import { Ajv } from "ajv";
import type { AppConfig } from "./app.js";
import type { Grader } from "./graders.js";

export interface EvalCase {
  id: string;
  input: string;
  graders: Grader[];
}

export interface EvalSuite {
  name: string;
  description?: string;
  /** Graders applied to every case, in addition to the case's own graders. */
  defaultGraders?: Grader[];
  cases: EvalCase[];
}

const graderSchema = {
  oneOf: [
    {
      type: "object",
      required: ["type", "path", "expected"],
      properties: { type: { const: "exact" }, path: { type: "string", minLength: 1 }, expected: {} },
      additionalProperties: false,
    },
    {
      type: "object",
      required: ["type", "target", "pattern"],
      properties: {
        type: { const: "regex" },
        target: {
          oneOf: [
            { const: "raw" },
            { type: "object", required: ["path"], properties: { path: { type: "string", minLength: 1 } }, additionalProperties: false },
          ],
        },
        pattern: { type: "string" },
        flags: { type: "string" },
        shouldMatch: { type: "boolean" },
      },
      additionalProperties: false,
    },
    {
      type: "object",
      required: ["type", "schema"],
      properties: { type: { const: "json-schema" }, schema: { type: "object" } },
      additionalProperties: false,
    },
    {
      type: "object",
      required: ["type", "criteria", "passThreshold"],
      properties: {
        type: { const: "rubric" },
        passThreshold: { type: "number", minimum: 0, maximum: 1 },
        criteria: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            required: ["description", "path", "op", "value"],
            properties: {
              description: { type: "string" },
              path: { type: "string", minLength: 1 },
              op: { enum: ["equals", "notEquals", "oneOf", "matches"] },
              value: {},
              weight: { type: "number", exclusiveMinimum: 0 },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  ],
};

const suiteSchema = {
  type: "object",
  required: ["name", "cases"],
  properties: {
    name: { type: "string", minLength: 1 },
    description: { type: "string" },
    defaultGraders: { type: "array", items: graderSchema },
    cases: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: ["id", "input", "graders"],
        properties: {
          id: { type: "string", minLength: 1 },
          input: { type: "string", minLength: 1 },
          graders: { type: "array", items: graderSchema },
        },
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

const appSchema = {
  type: "object",
  required: ["name", "preamble", "instructions", "examples", "outputFormat", "contextLimit", "postprocess"],
  properties: {
    name: { type: "string", minLength: 1 },
    preamble: { type: "string" },
    instructions: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "text"],
        properties: {
          id: { type: "string", minLength: 1 },
          text: { type: "string", minLength: 1 },
          items: { type: "array", items: { type: "string", minLength: 1 } },
          role: { const: "refusal-policy" },
        },
        additionalProperties: false,
      },
    },
    examples: {
      type: "array",
      items: {
        type: "object",
        required: ["input", "output"],
        properties: { input: { type: "string" }, output: { type: "object" } },
        additionalProperties: false,
      },
    },
    outputFormat: { type: "string", minLength: 1 },
    contextLimit: { type: "integer", minimum: 1 },
    postprocess: {
      type: "object",
      required: ["stripCodeFences"],
      properties: { stripCodeFences: { type: "boolean" } },
      additionalProperties: false,
    },
  },
  additionalProperties: false,
};

const ajv = new Ajv({ allErrors: true, strict: false });
const validateSuiteShape = ajv.compile(suiteSchema);
const validateAppShape = ajv.compile(appSchema);

export function parseSuite(data: unknown, source = "suite"): EvalSuite {
  if (!validateSuiteShape(data)) throw new Error(`invalid ${source}: ${ajv.errorsText(validateSuiteShape.errors)}`);
  const suite = data as unknown as EvalSuite;
  const seen = new Set<string>();
  for (const c of suite.cases) {
    if (seen.has(c.id)) throw new Error(`invalid ${source}: duplicate case id "${c.id}"`);
    seen.add(c.id);
    if (c.graders.length === 0 && (suite.defaultGraders ?? []).length === 0) {
      throw new Error(`invalid ${source}: case "${c.id}" has no graders`);
    }
  }
  return suite;
}

export function parseApp(data: unknown, source = "app"): AppConfig {
  if (!validateAppShape(data)) throw new Error(`invalid ${source}: ${ajv.errorsText(validateAppShape.errors)}`);
  const app = data as unknown as AppConfig;
  const ids = new Set<string>();
  for (const instruction of app.instructions) {
    if (ids.has(instruction.id)) throw new Error(`invalid ${source}: duplicate instruction id "${instruction.id}"`);
    ids.add(instruction.id);
    if (instruction.items && !instruction.text.includes("{items}")) {
      throw new Error(`invalid ${source}: instruction "${instruction.id}" has items but no {items} placeholder`);
    }
  }
  return app;
}

export async function loadSuite(path: string): Promise<EvalSuite> {
  return parseSuite(JSON.parse(await readFile(path, "utf8")), path);
}

export async function loadApp(path: string): Promise<AppConfig> {
  return parseApp(JSON.parse(await readFile(path, "utf8")), path);
}
