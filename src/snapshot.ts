import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { unifiedDiff } from './diff.js';
import { formatPrompt, type FormatOptions } from './format.js';
import { estimateTokens } from './tokens.js';

export interface Normalizer {
  pattern: RegExp;
  replace: string;
}

/** Replaces values that change on every run, so snapshots stay stable. */
export const defaultNormalizers: Normalizer[] = [
  {
    pattern: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g,
    replace: '<TIMESTAMP>',
  },
  {
    pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    replace: '<UUID>',
  },
];

export interface SnapshotOptions extends FormatOptions {
  /** Folder for snapshot files. Default: `__prompts__` in the current working directory. */
  dir?: string;
  /** Overwrite snapshots that differ. Default: `true` when `PROMPT_SNAPSHOT_UPDATE=1`. */
  update?: boolean;
  /** Fail instead of writing when a snapshot is missing. Default: `true` when the `CI` env var is set. */
  ci?: boolean;
  /**
   * Replacements applied before comparing. Default: `defaultNormalizers` (timestamps and UUIDs).
   * Pass `false` to compare the raw text, or your own list (spread `defaultNormalizers` to keep them).
   */
  normalize?: false | Normalizer[];
  /** Fail when the prompt's estimated token count goes above this number. */
  maxTokens?: number;
}

export type SnapshotStatus = 'matched' | 'written' | 'updated' | 'changed' | 'missing' | 'over-budget';

export interface SnapshotResult {
  pass: boolean;
  status: SnapshotStatus;
  /** Absolute path of the snapshot file. */
  file: string;
  /** Human-readable explanation, including the diff when the prompt changed. */
  message: string;
  /** Unified diff from the saved snapshot to the current prompt, when they differ. */
  diff?: string;
  tokens: { current: number; previous?: number };
}

const HEADER = /^<!-- prompt-snapshot[^\n]*-->\n\n?/;
const EXT = '.prompt.md';

const header = (tokens: number) =>
  `<!-- prompt-snapshot: ~${tokens} tokens. Generated file: update it by re-running tests with -u or PROMPT_SNAPSHOT_UPDATE=1. -->\n\n`;

function envFlag(name: string): boolean | undefined {
  const v = process.env[name];
  if (v === undefined || v === '') return undefined;
  return !['0', 'false', 'no'].includes(v.toLowerCase());
}

/** Turns a snapshot name like `support/Refund request` into a safe relative file path. */
export function snapshotPath(name: string, dir: string): string {
  const segments = name
    .split(/[/\\]/)
    .map((s) => s.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean);
  if (segments.length === 0 || segments.some((s) => /^\.+$/.test(s))) {
    throw new Error(`prompt-snapshot: invalid snapshot name "${name}"`);
  }
  return join(resolve(dir), ...segments) + EXT;
}

/** `./path/from/cwd` for files under the working directory, the absolute path otherwise. */
function displayPath(file: string): string {
  const rel = relative(process.cwd(), file);
  const shown = rel === '' || rel.startsWith('..') || isAbsolute(rel) ? file : `./${rel}`;
  return shown.replace(/\\/g, '/');
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

/**
 * Compares a prompt with its saved snapshot, writing the snapshot if it doesn't exist yet
 * (or if `update` is on). Never throws for a mismatch: check `result.pass`.
 */
export function checkPromptSnapshot(name: string, prompt: unknown, options: SnapshotOptions = {}): SnapshotResult {
  const update = options.update ?? envFlag('PROMPT_SNAPSHOT_UPDATE') ?? false;
  const ci = options.ci ?? envFlag('CI') ?? false;
  const normalizers = options.normalize === false ? [] : (options.normalize ?? defaultNormalizers);

  let text = formatPrompt(prompt, options);
  for (const { pattern, replace } of normalizers) {
    const global = pattern.global ? pattern : new RegExp(pattern.source, pattern.flags + 'g');
    text = text.replace(global, replace);
  }
  text = text.replace(/\n*$/, '\n');

  const file = snapshotPath(name, options.dir ?? join(process.cwd(), '__prompts__'));
  const current = estimateTokens(text);
  const rel = displayPath(file);

  const raw = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n?/g, '\n') : undefined;
  // Only trust the count in the header: the prompt itself may contain text like "~50 tokens".
  const prevMatch = raw ? /^<!-- prompt-snapshot: ~(\d+) tokens/.exec(raw) : null;
  const previous = prevMatch ? Number(prevMatch[1]) : undefined;
  const tokens = { current, previous };
  const result = (pass: boolean, status: SnapshotStatus, message: string, diff?: string): SnapshotResult => ({
    pass,
    status,
    file,
    message,
    diff,
    tokens,
  });

  if (options.maxTokens !== undefined && current > options.maxTokens) {
    return result(
      false,
      'over-budget',
      `Prompt "${name}" is ~${current} tokens, over its budget of ${options.maxTokens} (${signed(current - options.maxTokens)}).`,
    );
  }

  const write = () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, header(current) + text);
  };

  if (raw === undefined) {
    if (ci && !update) {
      return result(
        false,
        'missing',
        `Prompt snapshot "${name}" is missing (${rel}). Snapshots are not written in CI: run the tests locally and commit the file.`,
      );
    }
    write();
    return result(true, 'written', `Wrote prompt snapshot "${name}" (${rel}, ~${current} tokens).`);
  }

  const saved = raw.replace(HEADER, '');
  if (saved === text) return result(true, 'matched', `Prompt "${name}" matches its snapshot.`);

  const diff = unifiedDiff(saved, text);
  const delta =
    previous === undefined
      ? `~${current} tokens`
      : current === previous
        ? `no token change, ~${current}`
        : `${signed(current - previous)} tokens, ~${previous} → ~${current}`;

  if (update) {
    write();
    return result(true, 'updated', `Updated prompt snapshot "${name}" (${delta}).`, diff);
  }

  return result(
    false,
    'changed',
    `Prompt "${name}" changed (${delta}).\n` +
      `Snapshot: ${rel}\n` +
      `If the change is intended, re-run with -u (Vitest/Jest) or PROMPT_SNAPSHOT_UPDATE=1.\n\n` +
      `- snapshot\n+ current\n${diff.includes('\n~ ') || diff.startsWith('~ ') ? '~ changed within a line: [-removed-] {+added+}\n' : ''}\n${diff}`,
    diff,
  );
}

/** Like `checkPromptSnapshot`, but throws an `Error` when the prompt doesn't match. Handy with `node:test`. */
export function assertPromptSnapshot(name: string, prompt: unknown, options?: SnapshotOptions): SnapshotResult {
  const res = checkPromptSnapshot(name, prompt, options);
  if (!res.pass) throw new Error(res.message);
  return res;
}
