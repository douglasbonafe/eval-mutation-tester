import { postprocess, renderPrompt, type AppConfig, type PostprocessResult } from "./app.js";
import { grade, type GraderResult } from "./graders.js";
import type { Model } from "./models/model.js";
import type { EvalSuite } from "./suite.js";

export interface CaseResult {
  caseId: string;
  raw: string;
  output: PostprocessResult;
  graderResults: GraderResult[];
  pass: boolean;
}

export interface SuiteResult {
  suite: string;
  cases: CaseResult[];
  passed: number;
  failed: number;
}

/**
 * Wraps a model so identical prompts are only sent once per run. Many mutants
 * leave most prompts unchanged (e.g. a post-processing mutant changes no
 * prompt at all), which matters when the model is a paid API.
 */
export class CachingModel implements Model {
  readonly name: string;
  private readonly cache = new Map<string, Promise<string>>();
  calls = 0;

  constructor(private readonly inner: Model) {
    this.name = inner.name;
  }

  complete(prompt: string): Promise<string> {
    let pending = this.cache.get(prompt);
    if (!pending) {
      this.calls += 1;
      pending = this.inner.complete(prompt);
      this.cache.set(prompt, pending);
    }
    return pending;
  }
}

export async function runSuite(app: AppConfig, model: Model, suite: EvalSuite): Promise<SuiteResult> {
  const cases: CaseResult[] = [];
  for (const evalCase of suite.cases) {
    const raw = await model.complete(renderPrompt(app, evalCase.input));
    const output = postprocess(app, raw);
    const graders = [...(suite.defaultGraders ?? []), ...evalCase.graders];
    const graderResults = graders.map((g) => grade(g, { raw, output }));
    cases.push({ caseId: evalCase.id, raw, output, graderResults, pass: graderResults.every((r) => r.pass) });
  }
  const passed = cases.filter((c) => c.pass).length;
  return { suite: suite.name, cases, passed, failed: cases.length - passed };
}
