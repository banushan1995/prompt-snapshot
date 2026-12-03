# prompt-snapshot

Snapshot tests for LLM prompts. Render your prompt templates with fixed inputs, save the result as a readable file, and see every prompt change as a diff in code review. No model calls, no tokens spent.

```ts
import { expect, test } from 'vitest';
import 'prompt-snapshot/vitest';
import { buildSupportRequest } from '../src/prompts';

test('support prompt for gold customers', () => {
  expect(buildSupportRequest({ customer: 'Jane', tier: 'gold', question: 'Where is order 42?' }))
    .toMatchPromptSnapshot('support/gold-customer');
});
```

## Why

In an LLM app the prompt is usually assembled in code: a system message, rules, examples, tool definitions, retrieved context and the user's input. A small edit to that code, such as reordering a rule, changing one word, or a refactor that drops a line, can change the model's behaviour, and it is hard to spot when the reviewer only sees the template code.

`prompt-snapshot` renders the **final text the model will receive** and stores it next to your tests. When the prompt changes, the test fails with a diff. If the change is intended, you update the snapshot and the diff appears in the pull request, so reviewers see exactly what changed in the prompt.

It does **not** judge whether the model's answers are good. That needs evaluations (for example [promptfoo](https://www.promptfoo.dev/)). This package is the fast, deterministic check that runs on every commit.

## Install

```bash
npm install -D prompt-snapshot
```

## What a snapshot looks like

The test above writes `__prompts__/support/gold-customer.prompt.md` next to the test file:

````md
<!-- prompt-snapshot: ~143 tokens. Generated file: update it by re-running tests with -u or PROMPT_SNAPSHOT_UPDATE=1. -->

## system

You are the support assistant for Acme.

Rules:
- Answer in at most three sentences.
- Never invent order numbers or tracking links.
- This is a gold customer: offer a callback if the issue is not solved.

## user

Customer Jane asks: Where is order 42?

## tool: get_order

Look up an order by its number.

```json
{
  "properties": {
    "order_id": {
      "type": "string"
    }
  },
  "required": [
    "order_id"
  ],
  "type": "object"
}
```

## settings

```json
{
  "max_tokens": 512,
  "model": "claude-sonnet-5-5"
}
```
````

Commit these files. They are what reviewers read.

## When the prompt changes

```
FAIL  test/prompts.test.ts > support prompt for gold customers
Error: Prompt "support/gold-customer" changed (+8 tokens, ~143 → ~151).
Snapshot: ./test/__prompts__/support/gold-customer.prompt.md
If the change is intended, re-run with -u (Vitest/Jest) or PROMPT_SNAPSHOT_UPDATE=1.

- snapshot
+ current

@@ -3,7 +3,7 @@
  You are the support assistant for Acme.

  Rules:
- - Answer in at most three sentences.
+ - Answer in at most five sentences, and mention our new loyalty programme.
  - Never invent order numbers or tracking links.
  - This is a gold customer: offer a callback if the issue is not solved.
```

Accept the change with `vitest -u`, then commit the updated `.prompt.md` file.

## Features

- **Understands prompt shapes** from the major SDKs (see [Supported formats](#supported-formats)): system prompts, messages, images and files, tool calls and results, tool definitions, and settings such as `model` and `temperature`.
- **Converts tool schemas.** Zod 4 schemas, Vercel AI SDK `jsonSchema()`/`zodSchema()` and Standard JSON Schema libraries are shown as plain JSON Schema, the way the model receives them.
- **Readable diffs.** Each message is a section, JSON is pretty-printed with sorted keys, and base64 data is summarised (`[image: data:image/png (5000 chars)]`). When one word changes in a long line, the diff marks just that word: `~ …Answer in at most [-three-]{+five+} sentences…`. Whitespace changes are made visible (`··`).
- **Keeps secrets out.** `headers`, `apiKey`, `fetch` and `abortSignal` options are never written to snapshots.
- **Token tracking.** Every snapshot records an estimated token count, failures show how much a change adds, and `maxTokens` fails the test when a prompt grows past a budget.
- **Stable by default.** ISO timestamps and UUIDs are replaced with `<TIMESTAMP>` and `<UUID>` so snapshots don't break on every run. You can add your own normalizers.
- **CI-safe.** In CI a missing snapshot fails instead of being written silently. Snapshots saved with CRLF line endings (git `autocrlf`) still match.
- **Any test runner.** A Vitest matcher, a matcher object for Jest's `expect.extend`, and a plain function for `node:test` or anything else.
- **Zero runtime dependencies.**

## Supported formats

Pass the same object you send to the SDK. Anything else is shown as sorted JSON.

| SDK / API | What to snapshot |
|---|---|
| OpenAI Chat Completions | `{ model, messages, tools, ... }` |
| OpenAI Responses | `{ model, instructions, input, tools, ... }` (including `function_call` items) |
| Anthropic Messages | `{ model, system, messages, tools, ... }` |
| Vercel AI SDK | The options of `generateText` / `streamText` / `generateObject`: `{ model, system, prompt or messages, tools: { name: tool({...}) } }` |
| Google Gen AI (`@google/genai`) | `{ model, contents, config: { systemInstruction, tools, ... } }` |
| AWS Bedrock Converse | `{ modelId, system, messages, toolConfig, inferenceConfig }` |
| LangChain | An array of messages, or the `ChatPromptValue` returned by `ChatPromptTemplate.invoke()` |
| Anything | A plain string or an array of `{ role, content }` messages |

Tool schemas written with Zod 3 can't be converted automatically. Pass a converter:

```ts
import { zodToJsonSchema } from 'zod-to-json-schema';

expect(request).toMatchPromptSnapshot('agent', { schemaToJson: (s) => zodToJsonSchema(s as never) });
```

## Usage

### Vitest

```ts
import 'prompt-snapshot/vitest'; // once, in a test file or in your setupFiles

expect(prompt).toMatchPromptSnapshot();                    // name taken from the test name (2nd call in a test gets -2, and so on)
expect(prompt).toMatchPromptSnapshot('agent/refund');      // explicit name
expect(prompt).toMatchPromptSnapshot('agent/refund', { maxTokens: 2000 });
```

Snapshot mode follows Vitest's: new snapshots are written locally, `vitest -u` updates changed ones, and in CI missing snapshots fail.

<details>
<summary>Vitest 4 and older: add the matcher types yourself</summary>

The types bundled in `prompt-snapshot/vitest` target Vitest 5. The runtime works on older versions too; add this to a `.d.ts` file in your project:

```ts
import type { PromptSnapshotMatchers } from 'prompt-snapshot';

declare module 'vitest' {
  interface Matchers<T = any> extends PromptSnapshotMatchers<T> {}
}
```
</details>

### Jest (experimental)

```ts
import { promptSnapshotMatchers } from 'prompt-snapshot';

expect.extend(promptSnapshotMatchers);

declare global {
  namespace jest {
    interface Matchers<R> extends import('prompt-snapshot').PromptSnapshotMatchers<R> {}
  }
}
```

### node:test or any other runner

```ts
import { test } from 'node:test';
import { assertPromptSnapshot } from 'prompt-snapshot';

test('support prompt', () => {
  assertPromptSnapshot('support/basic', buildSupportRequest(fixture), { dir: 'test/__prompts__' });
});
```

Update snapshots with `PROMPT_SNAPSHOT_UPDATE=1 node --test`.

## Options

| Option | Default | Description |
|---|---|---|
| `dir` | `__prompts__` next to the test file (matcher) or in the working directory (functions) | Folder for snapshot files. A relative path is resolved from the working directory. |
| `maxTokens` | none | Fail when the prompt's estimated token count is above this number. |
| `schemaToJson` | built-in | Converts tool schemas the built-in handling can't (e.g. Zod 3). Return `undefined` to fall back. |
| `normalize` | `defaultNormalizers` | `{ pattern, replace }` pairs applied before comparing. `false` compares raw text. To add your own and keep the defaults: `[...defaultNormalizers, { pattern: /order #\d+/g, replace: 'order #<N>' }]`. |
| `update` | `PROMPT_SNAPSHOT_UPDATE` env var | Overwrite snapshots that differ (functions only; the matcher uses the runner's `-u`). |
| `ci` | `CI` env var | Fail instead of writing missing snapshots (functions only; the matcher follows the runner). |

## API

| Export | Description |
|---|---|
| `checkPromptSnapshot(name, prompt, options?)` | Compares and returns `{ pass, status, file, message, diff?, tokens }`. Never throws for a mismatch. |
| `assertPromptSnapshot(name, prompt, options?)` | Same, but throws when the prompt doesn't match. |
| `formatPrompt(prompt)` | The readable text used in snapshots. Handy for logging or debugging. |
| `estimateTokens(text)` | The token estimate used in headers and budgets. |
| `unifiedDiff(before, after, context?)` | The line diff used in failure messages. |
| `inlineDiff(before, after)` | The word-level marking of one changed line, or `undefined` when a line diff reads better. |
| `promptSnapshotMatchers` | Matcher object for `expect.extend` (Jest, or Vitest without the `/vitest` entry). |
| `defaultNormalizers` | The built-in timestamp and UUID normalizers. |

`status` is one of `matched`, `written`, `updated`, `changed`, `missing` or `over-budget`.

## Notes

- **Token counts are estimates**, based on word, number and punctuation counts. They are meant for spotting growth between versions, not for billing. They are not exact for any model.
- **Use fixed fixture inputs.** If your template includes the current date in a format other than ISO 8601, or random values, freeze them in the test or add a normalizer.
- **Several snapshots in one test.** Unnamed snapshots are numbered in call order (`my-test`, `my-test-2`, ...). If you reorder the calls, give them explicit names instead.

## License

MIT
