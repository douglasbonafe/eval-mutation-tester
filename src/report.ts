import type { MutationReport } from "./mutation.js";
import type { SuiteResult } from "./runner.js";

export function formatPercent(score: number): string {
  return `${(score * 100).toFixed(1)}%`;
}

export function formatSuiteResult(result: SuiteResult): string {
  const lines = [`Suite "${result.suite}": ${result.passed}/${result.cases.length} cases passed`];
  for (const c of result.cases) {
    lines.push(`  ${c.pass ? "PASS" : "FAIL"}  ${c.caseId}`);
    for (const r of c.graderResults) if (!r.pass) lines.push(`        ${r.grader}: ${r.detail}`);
  }
  return lines.join("\n");
}

export function formatMutationReport(report: MutationReport): string {
  const total = report.mutants.length;
  const lines = [
    `App: ${report.app}   Suite: ${report.suite}   Model: ${report.model}`,
    `Baseline: ${report.baseline.passed}/${report.baseline.cases.length} cases pass`,
    `Mutation score: ${formatPercent(report.score)} (${report.killed} killed / ${total} mutants, ${report.survived} survived)`,
    `Model calls: ${report.modelCalls} (identical prompts are cached)`,
    "",
  ];

  const operators = [...new Set(report.mutants.map((m) => m.operator))];
  lines.push("By operator:");
  for (const op of operators) {
    const ms = report.mutants.filter((m) => m.operator === op);
    const k = ms.filter((m) => m.status === "killed").length;
    lines.push(`  ${op.padEnd(24)} ${k}/${ms.length} killed`);
  }

  const survivors = report.mutants.filter((m) => m.status === "survived");
  lines.push("");
  if (survivors.length === 0) {
    lines.push("No surviving mutants: every injected defect made at least one case fail.");
  } else {
    lines.push("Surviving mutants (gaps in the eval suite):");
    for (const m of survivors) {
      const why =
        m.survivalReason === "unexercised"
          ? "no case's output changed -> add an input that triggers this behaviour"
          : `output changed in [${m.changedCases.join(", ")}] but every grader passed -> assert on the changed field`;
      lines.push(`  - ${m.id}`);
      lines.push(`      ${m.description}; ${why}`);
    }
  }
  return lines.join("\n");
}
