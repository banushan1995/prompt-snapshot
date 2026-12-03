const WORD_CHARS = '\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{M}';
const PIECES = new RegExp(`[${WORD_CHARS}]+|\\p{Nd}+|\\p{L}|[^\\s\\p{L}\\p{Nd}]+`, 'gu');
const WORD = new RegExp(`^[${WORD_CHARS}]`, 'u');

/**
 * Rough token estimate from word, number and punctuation counts.
 * It is meant for spotting prompt growth between versions, not as an exact count for any model.
 *
 * - Latin, Cyrillic and Greek words: one token per 8 letters (most common words are one token).
 * - Numbers: one token per 3 digits.
 * - Punctuation and symbols: one token per 2 characters in a run (tokenizers merge `": {` and similar).
 * - Letters of other scripts (CJK, Arabic, Devanagari, ...): one token each.
 */
export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const [s] of text.matchAll(PIECES)) {
    if (WORD.test(s)) tokens += Math.ceil(s.length / 8);
    else if (/^\p{Nd}/u.test(s)) tokens += Math.ceil(s.length / 3);
    else if (/^\p{L}/u.test(s)) tokens += 1;
    else tokens += Math.ceil(s.length / 2);
  }
  return tokens;
}
