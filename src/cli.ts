import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import type { Model } from "./models/model.js";
import { openAICompatibleFromEnv } from "./models/openai-compatible.js";
import { SimulatedTriageModel } from "./models/simulated-triage.js";
import { BaselineFailedError, runMutationTest } from "./mutation.js";
import { ALL_OPERATORS, selectOperators } from "./mutators.js";
import { formatMutationReport, formatPercent, formatSuiteResult } from "./report.js";
import { runSuite } from "./runner.js";
import { loadApp, loadSuite } from "./suite.js";

const USAGE = `Usage:
  emt run  --app <app.json> --suite <suite.json> [--threshold 0..1] [--json <out.json>] [--operators a,b] [--model sim|openai-compatible]
  emt eval --app <app.json> --suite <suite.json> [--model sim|openai-compatible]
  emt operators

  run        mutation-test the suite: exit 1 if the score is below --threshold (default 0)
  eval       run the suite once against the unmutated app: exit 1 if any case fails
  operators  list the mutation operators

Model: --model or EMT_MODEL; default "sim" (deterministic, no network).
"openai-compatible" reads EMT_LLM_BASE_URL, EMT_LLM_MODEL and optional EMT_LLM_API_KEY.`;

export interface CliIO {
  out: (text: string) => void;
  err: (text: string) => void;
  env: NodeJS.ProcessEnv;
}

function pickModel(flag: string | undefined, env: NodeJS.ProcessEnv): Model {
  const name = flag ?? env.EMT_MODEL ?? "sim";
  if (name === "sim") return new SimulatedTriageModel();
  if (name === "openai-compatible") return openAICompatibleFromEnv(env);
  throw new Error(`unknown model "${name}" (expected sim or openai-compatible)`);
}

export async function main(argv: string[], io: CliIO): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: "string" },
      suite: { type: "string" },
      threshold: { type: "string" },
      json: { type: "string" },
      operators: { type: "string" },
      model: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const command = positionals[0];
  if (values.help || !command) {
    io.out(USAGE);
    return command || values.help ? 0 : 2;
  }

  if (command === "operators") {
    for (const op of ALL_OPERATORS) io.out(`${op.name.padEnd(24)} ${op.summary}`);
    return 0;
  }
  if (command !== "run" && command !== "eval") {
    io.err(`unknown command "${command}"\n\n${USAGE}`);
    return 2;
  }
  if (!values.app || !values.suite) {
    io.err(`--app and --suite are required\n\n${USAGE}`);
    return 2;
  }

  const app = await loadApp(values.app);
  const suite = await loadSuite(values.suite);
  const model = pickModel(values.model, io.env);

  if (command === "eval") {
    const result = await runSuite(app, model, suite);
    io.out(formatSuiteResult(result));
    return result.failed === 0 ? 0 : 1;
  }

  const threshold = values.threshold === undefined ? 0 : Number(values.threshold);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    io.err(`--threshold must be a number between 0 and 1, got "${values.threshold}"`);
    return 2;
  }
  const operators = selectOperators(values.operators?.split(",").map((s) => s.trim()).filter(Boolean));

  let report;
  try {
    report = await runMutationTest({ app, suite, model, operators });
  } catch (error) {
    if (error instanceof BaselineFailedError) {
      io.err(`${error.message}\n\n${formatSuiteResult(error.baseline)}`);
      return 1;
    }
    throw error;
  }

  io.out(formatMutationReport(report));
  if (values.json) {
    await mkdir(dirname(values.json), { recursive: true });
    await writeFile(values.json, JSON.stringify(report, null, 2) + "\n");
    io.out(`\nJSON report written to ${values.json}`);
  }
  if (report.score < threshold) {
    io.err(`\nFAIL: mutation score ${formatPercent(report.score)} is below the threshold ${formatPercent(threshold)}`);
    return 1;
  }
  if (values.threshold !== undefined) io.out(`\nOK: mutation score ${formatPercent(report.score)} meets the threshold ${formatPercent(threshold)}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2), {
    out: (t) => console.log(t),
    err: (t) => console.error(t),
    env: process.env,
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 2;
    },
  );
}
