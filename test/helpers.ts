import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AppConfig } from "../src/app.js";
import { parseApp, parseSuite, type EvalSuite } from "../src/suite.js";

const root = fileURLToPath(new URL("..", import.meta.url));

export const APP_PATH = `${root}examples/triage/app.json`;
export const STRONG_PATH = `${root}examples/triage/suites/strong.json`;
export const WEAK_PATH = `${root}examples/triage/suites/weak.json`;

export function triageApp(): AppConfig {
  return parseApp(JSON.parse(readFileSync(APP_PATH, "utf8")));
}

export function strongSuite(): EvalSuite {
  return parseSuite(JSON.parse(readFileSync(STRONG_PATH, "utf8")));
}

export function weakSuite(): EvalSuite {
  return parseSuite(JSON.parse(readFileSync(WEAK_PATH, "utf8")));
}
