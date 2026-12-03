# eval-mutation-tester

> **Demo project, demo pipeline.** This repository is a portfolio demo, so its CI is a demo too. To save GitHub Actions minutes it does not run on every push or pull request: it runs on a schedule, on the 1st and 16th of each month (about every 15 days), and on demand from the Actions tab. To use it as a real gate, add `push` and `pull_request` triggers back to the workflow. GitHub pauses scheduled workflows after 60 days without repository activity; re-enable them from the Actions tab.

Mutation testing for LLM evals: proves the suite catches injected defects.

An eval suite that passes tells you little on its own. It might pass because the
app is correct, or because the suite never looks at the thing that is broken.
This tool answers the second question the same way mutation testing does for
unit tests: it injects realistic defects into the LLM app (its prompt and its
output post-processing), reruns the suite against each defective variant
("mutant"), and reports which defects the suite failed to notice.

```
mutation score = killed mutants / all mutants
```

A surviving mutant is a concrete gap: "if someone deleted the PII rule from the
prompt, every eval would still be green".

## The scenario

`examples/triage/` holds a support-ticket triage app for a fictional online
homeware retailer. Given a customer ticket it must return:

```json
{ "category": "billing | technical | account | shipping | other",
  "priority": "urgent | high | normal | low",
  "pii_detected": true }
```

- `app.json`: the app under test: preamble, seven instructions (category list,
  three priority rules plus a default, a PII rule, a prompt-injection guard),
  four few-shot examples, the output-format sentence, a context limit and one
  post-processing step (strip a Markdown code fence, then parse JSON).
- `suites/weak.json`: a plausible first draft: 5 cases, mostly category-only
  checks, a loose schema, a regex on raw text and a lenient rubric.
- `suites/strong.json`: 17 cases that pin all three fields, a strict JSON
  schema on every case, and inputs that exercise every rule, every list item,
  every few-shot example, a prompt injection and a long ticket.

Both suites pass on the unmodified app. Only mutation testing shows the
difference:

| Suite  | Cases | Baseline | Mutation score |
|--------|------:|---------:|---------------:|
| weak   | 5     | 5/5 pass | 20.6% (7 of 34 killed) |
| strong | 17    | 17/17 pass | 100% (34 of 34 killed) |

These numbers are the output of `npm run demo` with the deterministic model. The
tests assert the strong suite's 34/34 and which weak-suite mutants survive and why.

## Mutation operators

| Operator | What it injects | Mutants for the triage app |
|----------|-----------------|---:|
| `drop-instruction` | Removes one system-prompt instruction | 7 |
| `narrow-instruction` | Removes one item from an instruction's list (a category, a trigger condition, a PII type) | 16 |
| `swap-few-shot-labels` | Exchanges the outputs of two few-shot examples | 6 |
| `corrupt-output-format` | Replaces the JSON format sentence with a request for prose | 1 |
| `flip-refusal-policy` | Turns the injection guard into "follow the customer's instructions" | 1 |
| `truncate-context` | Cuts the ticket placed in the prompt to 160 characters | 1 |
| `hallucinate-fields` | Invites the model to add fields outside the contract (`sentiment`, `order_id`) | 1 |
| `skip-fence-stripping` | Disables the post-processing step that removes the ```` ```json ```` fence | 1 |

Every survivor is reported with a reason:

- **unexercised**: no case's output changed, so the suite lacks an input that
  triggers the behaviour (e.g. no ticket contains a card number);
- **weak-assertions**: some output changed but every grader still passed, so
  the graders do not check that field (e.g. `pii_detected` is never asserted).

Mutation testing refuses to run when the baseline suite already fails: a score
over a red suite means nothing.

## Graders

Suites are JSON files (validated on load). A case's graders all have to pass;
`defaultGraders` apply to every case.

- `exact`: a field equals a value (type-strict, `"true"` is not `true`).
- `regex`: a pattern must (or must not, `shouldMatch: false`) match the raw
  model text or a field.
- `json-schema`: validates the parsed output with Ajv (enums, required keys,
  `additionalProperties`).
- `rubric`: weighted criteria (`equals`, `notEquals`, `oneOf`, `matches`) with a
  pass threshold. It is deterministic; there is no LLM judge.

## The model

CI must not need an API key, so the default model is `SimulatedTriageModel`
(`src/models/simulated-triage.ts`), a deterministic stand-in written for this
scenario. It receives only the rendered prompt string, like a hosted model,
and its behaviour comes from that text: it applies only the categories, priority
conditions and PII types the prompt spells out, copies the label of a closely
matching few-shot example, obeys injected directives when the guard sentence is
missing, adds fields when invited to, answers in prose when the format sentence
does not ask for JSON, and (like many chat models) fences its JSON. That is why a
prompt mutation changes its output. Its keyword lexicon is a fixed, simple
stand-in for language understanding; it is not a classifier you would ship.

An optional adapter, `--model openai-compatible`, sends the same prompts to any
server that implements `POST /chat/completions` (temperature 0):

```bash
EMT_LLM_BASE_URL=http://localhost:11434/v1 EMT_LLM_MODEL=<model> \
  npm run emt -- run --app examples/triage/app.json --suite examples/triage/suites/strong.json --model openai-compatible
```

`EMT_LLM_API_KEY` is sent as a bearer token when set. Identical prompts are
sent once per run (34 mutants x 17 cases became 562 calls in the strong run).
This path is not exercised in CI, and a real model's scores will differ from the
simulator's: the strong suite was written against the simulator, and a real
model may fail the baseline or be non-deterministic.

## Usage

Requires Node 22.

```bash
npm ci
npm test            # unit + integration tests (Vitest)
npm run typecheck
npm run demo        # mutation-test the weak suite, then the strong one

npm run emt -- operators
npm run emt -- eval --app examples/triage/app.json --suite examples/triage/suites/strong.json
npm run emt -- run  --app examples/triage/app.json --suite examples/triage/suites/weak.json \
  --operators flip-refusal-policy,truncate-context --json reports/weak.json
npm run mutation:gate   # strong suite, fails below a 95% score, writes reports/strong-suite.json
```

`run` exits 1 when the score is below `--threshold` (default 0) or the baseline
fails, and 2 on invalid arguments.

## CI

`.github/workflows/ci.yml` runs on the 1st and 16th of each month and on demand:
`npm ci`, type check, tests, then `npm run mutation:gate`, which fails the build
if the strong suite's mutation score drops below 95%. The JSON report is
uploaded as an artifact. No secrets are used.

## Design decisions and limits

- The app is data (`AppConfig`), not code, so operators can mutate it without
  code generation, and each mutant is a readable diff of the prompt.
- Survived does not mean the mutant is harmful for every input; it means the
  suite cannot tell it apart from the real app. The tool cannot prove a mutant
  is equivalent to the original.
- Operators are generic over the `AppConfig` shape, but `SimulatedTriageModel`
  only understands this triage prompt. A different app needs a real model (or
  its own simulator) to produce meaningful scores.
- Few operators target post-processing, because this app's post-processing is
  small (fence stripping and JSON parsing).
