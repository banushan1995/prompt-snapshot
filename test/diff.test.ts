import { describe, expect, it } from 'vitest';
import { estimateTokens, unifiedDiff } from '../src/index.js';

describe('unifiedDiff', () => {
  it('shows a changed line with context', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].join('\n');
    const after = ['a', 'b', 'c', 'D', 'e', 'f', 'g'].join('\n');
    expect(unifiedDiff(before, after, 1)).toBe(['@@ -3,3 +3,3 @@', '  c', '- d', '+ D', '  e'].join('\n'));
  });

  it('splits distant changes into separate hunks', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
    const changed = [...lines];
    changed[1] = 'CHANGED 2';
    changed[17] = 'CHANGED 18';
    const diff = unifiedDiff(lines.join('\n'), changed.join('\n'));
    expect(diff.match(/^@@/gm)).toHaveLength(2);
    expect(diff).toContain('@@ -1,5 +1,5 @@');
    expect(diff).toContain('@@ -15,6 +15,6 @@');
  });

  it('handles insertions and deletions', () => {
    expect(unifiedDiff('a\nb\nc', 'a\nx\nb\nc', 0)).toBe('@@ -2,0 +2,1 @@\n+ x');
    expect(unifiedDiff('a\nb\nc', 'a\nc', 0)).toBe('@@ -2,1 +2,0 @@\n- b');
  });

  it('makes trailing whitespace visible', () => {
    expect(unifiedDiff('rule one', 'rule one  ', 0)).toBe('@@ -1,1 +1,1 @@\n- rule one\n+ rule one··');
  });

  it('copes with very large inputs', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n');
    const diff = unifiedDiff(a, b);
    expect(diff.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(3000);
  });
});

describe('estimateTokens', () => {
  it('gives a plausible estimate', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('Hello, world!')).toBe(4);
    const paragraph = 'You are a helpful support agent. Answer briefly and politely, and never invent order numbers.';
    expect(estimateTokens(paragraph)).toBeGreaterThan(15);
    expect(estimateTokens(paragraph)).toBeLessThan(30);
  });

  it('counts accented words as words and other scripts per character', () => {
    expect(estimateTokens('café résumé')).toBe(2);
    expect(estimateTokens('你好世界')).toBe(4);
    expect(estimateTokens('order 1234567')).toBe(4);
  });
});
