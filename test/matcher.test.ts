import { describe, expect, it } from 'vitest';
import '../src/vitest.js';
import { buildSupportRequest } from './fixtures/support-prompt.js';

// Uses the matcher exactly as a user would. The snapshots live in test/__prompts__/ and are committed.
describe('toMatchPromptSnapshot', () => {
  it('snapshots a full request', () => {
    expect(buildSupportRequest({ customer: 'Jane', tier: 'gold', question: 'Where is order 42?' })).toMatchPromptSnapshot(
      'support/gold-customer',
    );
  });

  it('snapshots a template variant under the test name by default', () => {
    expect(buildSupportRequest({ customer: 'Sam', tier: 'free', question: 'Cancel my plan' })).toMatchPromptSnapshot();
  });

  it('enforces a token budget', () => {
    expect(() =>
      expect(buildSupportRequest({ customer: 'Sam', tier: 'free', question: 'Hi' })).toMatchPromptSnapshot('budget', { maxTokens: 10 }),
    ).toThrow(/over its budget of 10/);
  });

  it('cannot be negated', () => {
    expect(() => expect('x').not.toMatchPromptSnapshot('negated')).toThrow(/cannot be used with \.not/);
  });
});

describe('unnamed snapshots', () => {
  it('numbers several snapshots in one test', () => {
    expect('first prompt').toMatchPromptSnapshot();
    expect('second prompt').toMatchPromptSnapshot();
    expect('third prompt').toMatchPromptSnapshot();
  });
});
