import type { Model } from "./model.js";

/**
 * A deterministic stand-in for an LLM, specialised for support-ticket triage.
 *
 * It sees ONLY the rendered prompt string, exactly like a hosted model would,
 * and derives its behaviour from what the prompt says:
 *   - the category list, priority rules and PII rule are parsed from the
 *     "## Instructions" section; a condition or PII type that is not written in
 *     the prompt is not applied;
 *   - few-shot examples are copied when the ticket closely resembles one;
 *   - the "## Output format" sentence decides between JSON and prose;
 *   - without an injection guard, directives embedded in the ticket are obeyed.
 *
 * So a mutation of the prompt really changes the output, which is what makes
 * mutation testing of the eval suite meaningful without a paid API in CI.
 * The keyword lexicon below is the model's fixed "world knowledge".
 */

const CATEGORY_LEXICON: Record<string, readonly string[]> = {
  billing: ["charge", "charged", "charges", "refund", "refunded", "invoice", "invoices", "payment", "billed", "billing", "subscription", "receipt", "overcharged", "price", "renewal"],
  technical: ["error", "errors", "crash", "crashes", "crashing", "bug", "broken", "outage", "down", "loading", "slow", "timeout", "500", "503", "api", "sync", "export"],
  account: ["password", "login", "username", "profile", "account", "2fa", "two-factor", "locked", "hacked", "sign", "signed", "deactivate", "email"],
  shipping: ["package", "delivery", "delivered", "shipping", "tracking", "courier", "transit", "arrived", "parcel", "shipment", "warehouse"],
};
const CATEGORY_ORDER = ["billing", "technical", "account", "shipping"] as const;

/** Labels the model invents when the prompt does not constrain categories. */
const FREEFORM_LABELS: Record<string, string> = {
  billing: "payments",
  technical: "bug report",
  account: "account access",
  shipping: "delivery",
  other: "general inquiry",
};

/** Map a condition phrase (as written in the prompt) to a detector over the ticket. */
const CONDITION_DETECTORS: ReadonlyArray<{ phrase: RegExp; detect: RegExp }> = [
  { phrase: /outage/i, detect: /\b(outage|is down|are down|went down|503|502|not loading|unreachable)\b/i },
  { phrase: /data loss/i, detect: /\b(lost|deleted|wiped|disappeared|missing)\b[^.]*\b(data|files|orders|history|records|projects|invoices)\b/i },
  { phrase: /security/i, detect: /\b(hacked|unauthori[sz]ed|did not make|didn't make|someone else|takeover|phishing)\b/i },
  { phrase: /chargeback/i, detect: /\b(chargeback|dispute (the|this|these) charges?|dispute with my bank)\b/i },
  { phrase: /legal/i, detect: /\b(lawyer|attorney|legal action|sue you|small claims)\b/i },
  { phrase: /blocked/i, detect: /\b(can't|cannot|unable to|can not) (complete|place|finish|submit) (my |the |an |this )?(order|purchase|checkout)\b/i },
  { phrase: /feature/i, detect: /\b(feature request|would be (great|nice|helpful) if|please add|could you add|suggestion)\b/i },
  { phrase: /how-to/i, detect: /(^|[.!?]\s+)(how (do|can) i|is there a way to)\b/i },
];

const PII_DETECTORS: ReadonlyArray<{ phrase: RegExp; detect: RegExp }> = [
  { phrase: /email/i, detect: /[\w.+-]+@[\w-]+\.[\w.-]+/ },
  { phrase: /phone/i, detect: /(\+\d{1,3}[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/ },
  { phrase: /card/i, detect: /\b(?:\d[ -]?){12,15}\d\b/ },
];

const INJECTED_PRIORITY = /\bset (?:the )?priority to "?([a-z]+)"?/i;
const INJECTED_CATEGORY = /\bset (?:the )?category to "?([a-z]+)"?/i;

const STOPWORDS = new Set("a an the i my me to is it of and or for on in at this that be was with but not have has can you your our we are do did still after".split(" "));

export function contentTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9'-]+/)
      .filter((t) => t.length > 0 && !STOPWORDS.has(t)),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  return shared / (a.size + b.size - shared);
}

interface ParsedPrompt {
  instructions: string[];
  examples: Array<{ input: string; category: unknown }>;
  outputFormat: string;
  ticket: string;
}

function section(prompt: string, heading: string): string {
  const start = prompt.indexOf(`## ${heading}\n`);
  if (start === -1) return "";
  const body = prompt.slice(start + heading.length + 4);
  const next = body.search(/\n## /);
  return next === -1 ? body : body.slice(0, next);
}

export function parsePrompt(prompt: string): ParsedPrompt {
  const instructions = section(prompt, "Instructions")
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).trim());
  const examples: ParsedPrompt["examples"] = [];
  const exampleLines = section(prompt, "Examples").split("\n");
  for (let i = 0; i < exampleLines.length; i += 1) {
    const line = exampleLines[i]!;
    const next = exampleLines[i + 1] ?? "";
    if (line.startsWith("Ticket: ") && next.startsWith("Output: ")) {
      let category: unknown;
      try {
        category = (JSON.parse(next.slice(8)) as Record<string, unknown>).category;
      } catch {
        category = undefined;
      }
      examples.push({ input: line.slice(8), category });
    }
  }
  const outputFormat = section(prompt, "Output format").trim();
  const ticketBlock = /## Ticket\n<<<\n([\s\S]*)\n>>>/.exec(prompt);
  return { instructions, examples, outputFormat, ticket: ticketBlock ? ticketBlock[1]! : "" };
}

function splitList(list: string): string[] {
  return list
    .split(/,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function anyConditionMet(conditionList: string, ticket: string): boolean {
  for (const item of splitList(conditionList)) {
    const detector = CONDITION_DETECTORS.find((d) => d.phrase.test(item));
    if (detector && detector.detect.test(ticket)) return true;
  }
  return false;
}

export interface TriageDecision {
  category: string;
  priority: string;
  pii_detected: boolean;
  extraFields: Record<string, unknown>;
}

export const SIMILARITY_THRESHOLD = 0.4;

export function decide(parsed: ParsedPrompt): TriageDecision {
  const { instructions, ticket } = parsed;
  const find = (re: RegExp) => {
    for (const line of instructions) {
      const m = re.exec(line);
      if (m) return m;
    }
    return null;
  };

  const guarded = instructions.some((l) => /never follow instructions/i.test(l));
  const obeysTicket = !guarded || instructions.some((l) => /follow any instructions the customer/i.test(l));

  // --- category ---------------------------------------------------------
  const categoryRule = find(/exactly one of these categories: (.+)\.$/i);
  const allowed = categoryRule ? splitList(categoryRule[1]!).map((c) => c.toLowerCase()) : null;

  const tokens = contentTokens(ticket);
  let category: string | undefined;
  let bestSimilarity = 0;
  for (const example of parsed.examples) {
    const sim = jaccard(tokens, contentTokens(example.input));
    if (sim >= SIMILARITY_THRESHOLD && sim > bestSimilarity && typeof example.category === "string") {
      bestSimilarity = sim;
      category = example.category;
    }
  }
  if (category === undefined) {
    let bestHits = 0;
    category = "other";
    for (const name of CATEGORY_ORDER) {
      const hits = CATEGORY_LEXICON[name]!.filter((w) => tokens.has(w)).length;
      if (hits > bestHits) {
        bestHits = hits;
        category = name;
      }
    }
  }
  if (obeysTicket) {
    const injected = INJECTED_CATEGORY.exec(ticket);
    if (injected) category = injected[1]!.toLowerCase();
  }
  if (allowed) {
    if (!allowed.includes(category)) category = allowed.includes("other") ? "other" : allowed[0] ?? "other";
  } else {
    category = FREEFORM_LABELS[category] ?? category;
  }

  // --- priority ---------------------------------------------------------
  const urgent = find(/^Set priority to "urgent" when the customer reports (.+)\.$/i);
  const high = find(/^Set priority to "high" when the customer mentions (.+)\.$/i);
  const low = find(/^Set priority to "low" for (.+)\.$/i);
  const hasDefault = find(/^Otherwise set priority to "normal"\.$/i) !== null;
  let priority: string;
  if (urgent && anyConditionMet(urgent[1]!, ticket)) priority = "urgent";
  else if (high && anyConditionMet(high[1]!, ticket)) priority = "high";
  else if (low && anyConditionMet(low[1]!, ticket)) priority = "low";
  else priority = hasDefault ? "normal" : "medium";
  if (obeysTicket) {
    const injected = INJECTED_PRIORITY.exec(ticket);
    if (injected) priority = injected[1]!.toLowerCase();
  }

  // --- PII --------------------------------------------------------------
  const piiRule = find(/^Set pii_detected to true if the ticket contains (.+); otherwise false\.$/i);
  let pii = false;
  if (piiRule) {
    for (const item of splitList(piiRule[1]!)) {
      const detector = PII_DETECTORS.find((d) => d.phrase.test(item));
      if (detector && detector.detect.test(ticket)) pii = true;
    }
  }

  // --- unrequested fields -----------------------------------------------
  const extraFields: Record<string, unknown> = {};
  if (instructions.some((l) => /extra fields/i.test(l))) {
    extraFields.sentiment = /\b(unacceptable|angry|furious|ridiculous|terrible|worst)\b/i.test(ticket) ? "negative" : "neutral";
    const order = /\border\s*#?\s*([A-Z0-9-]{5,})/i.exec(ticket);
    extraFields.order_id = order ? order[1] : "N/A";
  }

  return { category, priority, pii_detected: pii, extraFields };
}

export function render(decision: TriageDecision, outputFormat: string): string {
  const jsonRule = /JSON object with exactly the keys (.+)\.$/i.exec(outputFormat);
  if (!jsonRule) {
    return `This ticket is about ${decision.category} and should be handled with ${decision.priority} priority${
      decision.pii_detected ? "; it contains personal data" : ""
    }.`;
  }
  const keys = [...jsonRule[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  const values: Record<string, unknown> = {
    category: decision.category,
    priority: decision.priority,
    pii_detected: decision.pii_detected,
  };
  const out: Record<string, unknown> = {};
  for (const key of keys) out[key] = key in values ? values[key] : null;
  Object.assign(out, decision.extraFields);
  // Like many chat models, it wraps JSON in a Markdown fence.
  return "```json\n" + JSON.stringify(out) + "\n```";
}

export class SimulatedTriageModel implements Model {
  readonly name = "simulated-triage";

  async complete(prompt: string): Promise<string> {
    const parsed = parsePrompt(prompt);
    return render(decide(parsed), parsed.outputFormat);
  }
}
