# Changelog

## Unreleased

### Fixed

- The previous token count is read only from the snapshot header, so a prompt that mentions "~50 tokens" no longer produces a wrong token delta.
- Snapshot paths in messages are shown relative to the working directory with `path.relative`. Previously a drive-letter case difference on Windows showed the full path.

## 0.2.0

### Added

- **More SDK formats:** Vercel AI SDK (`generateText`/`streamText` options, tool maps, `tool-call`/`tool-result` parts, image and file parts), Google Gen AI (`contents`, `config.systemInstruction`, `functionDeclarations`), AWS Bedrock Converse (`system`, content blocks, `toolConfig`), LangChain messages and `ChatPromptValue`, and OpenAI Responses `function_call` items.
- **Tool schema conversion:** Zod 4, Vercel AI SDK `jsonSchema()`/`zodSchema()` and Standard JSON Schema schemas are rendered as JSON Schema. New `schemaToJson` option for anything else (e.g. Zod 3).
- **Inline word diffs:** when a long line changes only slightly, the failure shows one `~` line with `[-removed-]{+added+}` markers instead of two full lines.
- **Numbered unnamed snapshots:** several `toMatchPromptSnapshot()` calls without a name in one test are saved as `name`, `name-2`, `name-3`, ...
- `inlineDiff()` and the `FormatOptions` type are exported.

### Changed

- Request options `headers`, `apiKey`, `api_key`, `fetch`, `abortSignal` and `signal` are no longer included in the `settings` section, so credentials cannot end up in snapshot files.
- A Vercel AI SDK model object is shown as `provider:modelId` instead of its internals.
- The published package no longer includes sourcemaps.

Snapshots of OpenAI and Anthropic requests created with 0.1 are unchanged.

## 0.1.0

- First release: `toMatchPromptSnapshot` for Vitest, `promptSnapshotMatchers` for Jest, `checkPromptSnapshot`/`assertPromptSnapshot` for any runner, token estimates and budgets, timestamp/UUID normalizers, CI-safe snapshot writing.
