import type { AppConfig } from "./app.js";
import { deepEqual } from "./graders.js";
import type { Model } from "./models/model.js";
import { ALL_OPERATORS, generateMutants, type MutationOperator } from "./mutators.js";
import { CachingModel, runSuite, type CaseResult, type SuiteResult } from "./runner.js";
import type { EvalSuite } from "./suite.js";

/**
 * Why a mutant survived:
 * - "unexercised": every case produced exactly the baseline output, so no
 *   input in the suite triggers the defect (missing test input);
 * - "weak-assertions": some output changed, yet every grader still passed
 *   (the graders do not check what changed).
 */
export type SurvivalReason = "unexercised" | "weak-assertions";

export interface MutantResult {
  id: string;
  operator: string;
  description: string;
  status: "killed" | "survived";
  /** Cases with at least one failing grader. */
  killedBy: string[];
  /** Cases whose output differs from the baseline. */
  changedCases: string[];
  survivalReason?: SurvivalReason;
}

export interface MutationReport {
  app: string;
  suite: string;
  model: string;
  baseline: SuiteResult;
  mutants: MutantResult[];
  killed: number;
  survived: number;
  /** killed / total; 0 when there are no mutants. */
  score: number;
  modelCalls: number;
}

export class BaselineFailedError extends Error {
  constructor(readonly baseline: SuiteResult) {
    const failing = baseline.cases.filter((c) => !c.pass);
    super(
      `baseline app fails ${failing.length} of ${baseline.cases.length} cases (${failing
        .map((c) => c.caseId)
        .join(", ")}); fix the app or the suite before mutation testing`,
    );
    this.name = "BaselineFailedError";
  }
}

function sameOutput(a: CaseResult, b: CaseResult): boolean {
  if (a.output.ok && b.output.ok) return deepEqual(a.output.value, b.output.value);
  if (!a.output.ok && !b.output.ok) return a.raw === b.raw;
  return false;
}

export interface MutationTestOptions {
  app: AppConfig;
  suite: EvalSuite;
  model: Model;
  operators?: readonly MutationOperator[];
}

export async function runMutationTest(options: MutationTestOptions): Promise<MutationReport> {
  const model = new CachingModel(options.model);
  const baseline = await runSuite(options.app, model, options.suite);
  if (baseline.failed > 0) throw new BaselineFailedError(baseline);

  const baselineById = new Map(baseline.cases.map((c) => [c.caseId, c]));
  const mutants = generateMutants(options.app, options.operators ?? ALL_OPERATORS);
  const results: MutantResult[] = [];

  for (const mutant of mutants) {
    const run = await runSuite(mutant.app, model, options.suite);
    const killedBy = run.cases.filter((c) => !c.pass).map((c) => c.caseId);
    const changedCases = run.cases.filter((c) => !sameOutput(c, baselineById.get(c.caseId)!)).map((c) => c.caseId);
    const killed = killedBy.length > 0;
    results.push({
      id: mutant.id,
      operator: mutant.operator,
      description: mutant.description,
      status: killed ? "killed" : "survived",
      killedBy,
      changedCases,
      ...(killed ? {} : { survivalReason: changedCases.length === 0 ? "unexercised" : "weak-assertions" }),
    });
  }

  const killed = results.filter((r) => r.status === "killed").length;
  return {
    app: options.app.name,
    suite: options.suite.name,
    model: options.model.name,
    baseline,
    mutants: results,
    killed,
    survived: results.length - killed,
    score: results.length === 0 ? 0 : killed / results.length,
    modelCalls: model.calls,
  };
}
