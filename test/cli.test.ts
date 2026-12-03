import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/cli.js";
import { APP_PATH, STRONG_PATH, WEAK_PATH } from "./helpers.js";

async function cli(args: string[], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, { out: (t) => out.push(t), err: (t) => err.push(t), env });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("cli", () => {
  it("passes the gate when the strong suite meets the threshold and writes a JSON report", async () => {
    const json = join(mkdtempSync(join(tmpdir(), "emt-")), "nested", "report.json");
    const r = await cli(["run", "--app", APP_PATH, "--suite", STRONG_PATH, "--threshold", "0.95", "--json", json]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Mutation score: 100.0% (34 killed / 34 mutants, 0 survived)");
    const report = JSON.parse(readFileSync(json, "utf8"));
    expect(report.score).toBe(1);
    expect(report.mutants).toHaveLength(34);
  });

  it("fails the gate when the weak suite is below the threshold and names the survivors", async () => {
    const r = await cli(["run", "--app", APP_PATH, "--suite", WEAK_PATH, "--threshold", "0.95"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/FAIL: mutation score \d+\.\d% is below the threshold 95\.0%/);
    expect(r.out).toContain("- flip-refusal-policy");
    expect(r.out).toContain("- hallucinate-fields");
  });

  it("restricts the run to the requested operators", async () => {
    const r = await cli(["run", "--app", APP_PATH, "--suite", WEAK_PATH, "--operators", "truncate-context,skip-fence-stripping"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Mutation score: 50.0% (1 killed / 2 mutants, 1 survived)");
  });

  it("eval exits 0 when the unmutated app passes", async () => {
    const r = await cli(["eval", "--app", APP_PATH, "--suite", STRONG_PATH]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('Suite "triage-strong": 17/17 cases passed');
  });

  it("rejects bad input with exit code 2", async () => {
    expect((await cli(["run", "--app", APP_PATH])).code).toBe(2);
    expect((await cli(["run", "--app", APP_PATH, "--suite", STRONG_PATH, "--threshold", "95"])).code).toBe(2);
    expect((await cli(["frobnicate"])).code).toBe(2);
    await expect(cli(["eval", "--app", APP_PATH, "--suite", STRONG_PATH], { EMT_MODEL: "gpt-magic" })).rejects.toThrow(/unknown model/);
    await expect(cli(["eval", "--app", APP_PATH, "--suite", STRONG_PATH, "--model", "openai-compatible"])).rejects.toThrow(/EMT_LLM_BASE_URL/);
  });

  it("lists operators", async () => {
    const r = await cli(["operators"]);
    expect(r.code).toBe(0);
    expect(r.out.split("\n")).toHaveLength(8);
  });
});
