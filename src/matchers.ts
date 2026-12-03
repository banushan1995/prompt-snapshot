import { dirname, join } from 'node:path';
import { checkPromptSnapshot, type SnapshotOptions } from './snapshot.js';

export type PromptSnapshotMatcherOptions = Omit<SnapshotOptions, 'update' | 'ci'>;

/** Matcher types, for adding `toMatchPromptSnapshot` to your runner's `Matchers` interface. */
export interface PromptSnapshotMatchers<R = unknown> {
  /**
   * Compares the prompt with `__prompts__/<name>.prompt.md` next to the test file.
   * The name defaults to the test's name. Update snapshots with `-u`.
   */
  toMatchPromptSnapshot(name?: string, options?: PromptSnapshotMatcherOptions): R;
  toMatchPromptSnapshot(options: PromptSnapshotMatcherOptions): R;
}

/**
 * The parts of the Vitest/Jest matcher context this matcher uses. `snapshotState` is typed loosely
 * because its `_updateSnapshot` field is private in the runners' own types.
 */
interface MatcherContext {
  isNot?: boolean;
  testPath?: string;
  currentTestName?: string;
  snapshotState?: unknown;
}

type UpdateMode = 'all' | 'new' | 'none' | undefined;

function updateMode(snapshotState: unknown): UpdateMode {
  const mode = (snapshotState as { _updateSnapshot?: unknown } | undefined)?._updateSnapshot;
  return mode === 'all' || mode === 'new' || mode === 'none' ? mode : undefined;
}

/**
 * How many unnamed snapshots each test has taken so far. Keyed by the runner's snapshot state,
 * which is created fresh for every run of a test file, so counts restart on each (watch) run.
 */
const unnamedCounts = new WeakMap<object, Map<string, number>>();
const fallbackCounts = new Map<string, number>();

/**
 * Turns "describe > test name" (Vitest) or "describe test name" (Jest) into a snapshot name.
 * The second unnamed snapshot in the same test gets `-2`, the third `-3`, and so on.
 */
function nameFromTest(ctx: MatcherContext): string {
  const testName = ctx.currentTestName;
  if (!testName) {
    throw new Error('toMatchPromptSnapshot: no test name available, pass a snapshot name: toMatchPromptSnapshot("my-prompt")');
  }
  const base = testName.split(' > ').join('/');

  let counts = fallbackCounts;
  if (typeof ctx.snapshotState === 'object' && ctx.snapshotState !== null) {
    counts = unnamedCounts.get(ctx.snapshotState) ?? new Map();
    unnamedCounts.set(ctx.snapshotState, counts);
  }
  const key = `${ctx.testPath ?? ''}::${base}`;
  const n = (counts.get(key) ?? 0) + 1;
  counts.set(key, n);
  return n === 1 ? base : `${base}-${n}`;
}

/**
 * Matchers for `expect.extend()`. Works with Vitest and Jest.
 * With Vitest you can instead `import 'prompt-snapshot/vitest'`, which registers it and adds the types.
 */
export const promptSnapshotMatchers = {
  toMatchPromptSnapshot(
    this: MatcherContext,
    received: unknown,
    nameOrOptions?: string | PromptSnapshotMatcherOptions,
    maybeOptions?: PromptSnapshotMatcherOptions,
  ) {
    if (this.isNot) throw new Error('toMatchPromptSnapshot cannot be used with .not');

    const name = typeof nameOrOptions === 'string' ? nameOrOptions : nameFromTest(this);
    const options = (typeof nameOrOptions === 'object' ? nameOrOptions : maybeOptions) ?? {};

    // Follow the runner's own snapshot mode: -u => 'all', CI => 'none', otherwise 'new'.
    const mode = updateMode(this.snapshotState);
    const result = checkPromptSnapshot(name, received, {
      ...options,
      dir: options.dir ?? (this.testPath ? join(dirname(this.testPath), '__prompts__') : undefined),
      update: mode === 'all' ? true : undefined,
      ci: mode === 'none' ? true : mode === 'new' ? false : undefined,
    });

    return { pass: result.pass, message: () => result.message };
  },
};
