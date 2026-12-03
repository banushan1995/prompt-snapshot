import { expect } from 'vitest';
import { promptSnapshotMatchers, type PromptSnapshotMatchers } from './matchers.js';

expect.extend(promptSnapshotMatchers);

// Types for Vitest 5+. On Vitest 1-4, see "Vitest 4 and older" in the README.
declare module 'vitest' {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>
    extends PromptSnapshotMatchers<R> {}
}

export type { PromptSnapshotMatcherOptions, PromptSnapshotMatchers } from './matchers.js';
