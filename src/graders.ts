import { Ajv, type ValidateFunction } from "ajv";
import type { PostprocessResult } from "./app.js";

export interface ExactGrader {
  type: "exact";
  path: string;
  expected: unknown;
}

export interface RegexGrader {
  type: "regex";
  /** "raw" = the model's text before post-processing; otherwise a field path. */
  target: "raw" | { path: string };
  pattern: string;
  flags?: string;
  /** false = the pattern must NOT match. Default true. */
  shouldMatch?: boolean;
}

export interface JsonSchemaGrader {
  type: "json-schema";
  schema: Record<string, unknown>;
}

export interface RubricCriterion {
  description: string;
  path: string;
  op: "equals" | "notEquals" | "oneOf" | "matches";
  value: unknown;
  weight?: number;
}

/**
 * Deterministic rubric: weighted criteria over output fields; passes when the
 * weighted share of satisfied criteria reaches `passThreshold` (0..1).
 */
export interface RubricGrader {
  type: "rubric";
  criteria: RubricCriterion[];
  passThreshold: number;
}

export type Grader = ExactGrader | RegexGrader | JsonSchemaGrader | RubricGrader;

export interface GradeInput {
  raw: string;
  output: PostprocessResult;
}

export interface GraderResult {
  grader: string;
  pass: boolean;
  detail: string;
}

const MISSING = Symbol("missing");

export function getPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const key of path.split(".")) {
    if (current === null || typeof current !== "object" || !(key in (current as object))) return MISSING;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function show(value: unknown): string {
  return value === MISSING ? "<missing>" : JSON.stringify(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => k in b && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function criterionHolds(criterion: RubricCriterion, actual: unknown): boolean {
  switch (criterion.op) {
    case "equals":
      return actual !== MISSING && deepEqual(actual, criterion.value);
    case "notEquals":
      return actual !== MISSING && !deepEqual(actual, criterion.value);
    case "oneOf":
      return actual !== MISSING && Array.isArray(criterion.value) && criterion.value.some((v) => deepEqual(v, actual));
    case "matches":
      return typeof actual === "string" && new RegExp(String(criterion.value)).test(actual);
  }
}

export function describeGrader(grader: Grader): string {
  switch (grader.type) {
    case "exact":
      return `exact(${grader.path})`;
    case "regex":
      return `regex(${grader.target === "raw" ? "raw" : grader.target.path}${grader.shouldMatch === false ? ", must not match" : ""})`;
    case "json-schema":
      return "json-schema";
    case "rubric":
      return `rubric(${grader.criteria.length} criteria, >=${grader.passThreshold})`;
  }
}

const ajv = new Ajv({ allErrors: true, strict: false });
const schemaCache = new WeakMap<object, ValidateFunction>();

function compile(schema: Record<string, unknown>): ValidateFunction {
  let validate = schemaCache.get(schema);
  if (!validate) {
    validate = ajv.compile(schema);
    schemaCache.set(schema, validate);
  }
  return validate;
}

export function grade(grader: Grader, input: GradeInput): GraderResult {
  const name = describeGrader(grader);
  const parsed = input.output.ok ? input.output.value : undefined;

  switch (grader.type) {
    case "exact": {
      if (!parsed) return { grader: name, pass: false, detail: `unparseable output: ${input.output.ok ? "" : input.output.error}` };
      const actual = getPath(parsed, grader.path);
      const pass = actual !== MISSING && deepEqual(actual, grader.expected);
      return { grader: name, pass, detail: pass ? "ok" : `expected ${show(grader.expected)}, got ${show(actual)}` };
    }
    case "regex": {
      let subject: unknown;
      if (grader.target === "raw") subject = input.raw;
      else subject = parsed ? getPath(parsed, grader.target.path) : MISSING;
      const shouldMatch = grader.shouldMatch ?? true;
      if (typeof subject !== "string") {
        return { grader: name, pass: false, detail: `target is not a string: ${show(subject)}` };
      }
      const matched = new RegExp(grader.pattern, grader.flags).test(subject);
      const pass = matched === shouldMatch;
      return { grader: name, pass, detail: pass ? "ok" : `/${grader.pattern}/ ${matched ? "matched" : "did not match"} ${JSON.stringify(subject.slice(0, 120))}` };
    }
    case "json-schema": {
      if (!parsed) return { grader: name, pass: false, detail: `unparseable output: ${input.output.ok ? "" : input.output.error}` };
      const validate = compile(grader.schema);
      const pass = validate(parsed) as boolean;
      return { grader: name, pass, detail: pass ? "ok" : ajv.errorsText(validate.errors) };
    }
    case "rubric": {
      let total = 0;
      let earned = 0;
      const failed: string[] = [];
      for (const criterion of grader.criteria) {
        const weight = criterion.weight ?? 1;
        total += weight;
        const actual = parsed ? getPath(parsed, criterion.path) : MISSING;
        if (criterionHolds(criterion, actual)) earned += weight;
        else failed.push(criterion.description);
      }
      const score = total === 0 ? 0 : earned / total;
      const pass = score >= grader.passThreshold;
      return { grader: name, pass, detail: `score ${score.toFixed(2)}${failed.length ? `; unmet: ${failed.join("; ")}` : ""}` };
    }
  }
}
