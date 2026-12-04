import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertPromptSnapshot, checkPromptSnapshot, defaultNormalizers, snapshotPath } from '../src/index.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prompt-snapshot-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const base = () => ({ dir, ci: false, update: false });
const prompt = (rule: string) => [
  { role: 'system', content: `You are a support agent.\n${rule}\nBe polite.` },
  { role: 'user', content: 'Where is my order?' },
];

describe('checkPromptSnapshot', () => {
  it('writes a new snapshot with a token header', () => {
    const res = checkPromptSnapshot('support/basic', prompt('Answer briefly.'), base());
    expect(res).toMatchObject({ pass: true, status: 'written' });
    expect(res.file).toBe(join(dir, 'support', 'basic.prompt.md'));
    const file = readFileSync(res.file, 'utf8');
    expect(file).toMatch(/^<!-- prompt-snapshot: ~\d+ tokens\./);
    expect(file).toContain('## system\n\nYou are a support agent.\nAnswer briefly.\nBe polite.\n\n## user\n\nWhere is my order?\n');
  });

  it('matches an unchanged prompt', () => {
    checkPromptSnapshot('p', prompt('Answer briefly.'), base());
    expect(checkPromptSnapshot('p', prompt('Answer briefly.'), base())).toMatchObject({ pass: true, status: 'matched' });
  });

  it('fails with a diff and token delta when the prompt changes', () => {
    checkPromptSnapshot('p', prompt('Answer briefly.'), base());
    const res = checkPromptSnapshot('p', prompt('Answer briefly, and always offer a discount code.'), base());
    expect(res.pass).toBe(false);
    expect(res.status).toBe('changed');
    expect(res.diff).toContain('- Answer briefly.');
    expect(res.diff).toContain('+ Answer briefly, and always offer a discount code.');
    expect(res.tokens.current).toBeGreaterThan(res.tokens.previous!);
    expect(res.message).toMatch(/changed \(\+\d+ tokens, ~\d+ → ~\d+\)/);
  });

  it('reads the previous token count only from the header', () => {
    const res = checkPromptSnapshot('p', 'Keep answers under ~50 tokens.', base());
    writeFileSync(res.file, 'Keep answers under ~50 tokens, please.\n');
    const changed = checkPromptSnapshot('p', 'Keep answers under ~50 tokens.', base());
    expect(changed.tokens.previous).toBeUndefined();
    expect(changed.message).toMatch(/changed \(~\d+ tokens\)/);
  });

  it('shows snapshot paths relative to the working directory', () => {
    const cwd = process.cwd();
    const spy = vi.spyOn(process, 'cwd').mockReturnValue(dir);
    try {
      const res = checkPromptSnapshot('support/basic', 'hello', { ...base(), dir: join(dir, 'prompts') });
      expect(res.message).toContain('(./prompts/support/basic.prompt.md,');
    } finally {
      spy.mockRestore();
    }
    expect(process.cwd()).toBe(cwd);
  });

  it('overwrites the snapshot in update mode', () => {
    checkPromptSnapshot('p', prompt('A'), base());
    const res = checkPromptSnapshot('p', prompt('B'), { ...base(), update: true });
    expect(res).toMatchObject({ pass: true, status: 'updated' });
    expect(checkPromptSnapshot('p', prompt('B'), base()).status).toBe('matched');
  });

  it('refuses to write missing snapshots in CI', () => {
    const res = checkPromptSnapshot('p', 'hello', { ...base(), ci: true });
    expect(res).toMatchObject({ pass: false, status: 'missing' });
    expect(() => readFileSync(res.file)).toThrow();
  });

  it('reads the update and CI flags from the environment', () => {
    try {
      vi.stubEnv('CI', 'true');
      vi.stubEnv('PROMPT_SNAPSHOT_UPDATE', '');
      expect(checkPromptSnapshot('env', 'x', { dir }).status).toBe('missing');
      vi.stubEnv('PROMPT_SNAPSHOT_UPDATE', '1');
      expect(checkPromptSnapshot('env', 'x', { dir }).status).toBe('written');
      vi.stubEnv('CI', 'false');
      vi.stubEnv('PROMPT_SNAPSHOT_UPDATE', '0');
      expect(checkPromptSnapshot('env', 'y', { dir }).status).toBe('changed');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('ignores CRLF line endings in the saved file (git autocrlf)', () => {
    const res = checkPromptSnapshot('p', 'line 1\nline 2', base());
    writeFileSync(res.file, readFileSync(res.file, 'utf8').replace(/\n/g, '\r\n'));
    expect(checkPromptSnapshot('p', 'line 1\nline 2', base()).status).toBe('matched');
  });

  it('normalises timestamps and UUIDs by default', () => {
    const at = (ts: string, id: string) => `Now: ${ts}. Request ${id}.`;
    checkPromptSnapshot('p', at('2026-12-03T10:00:00Z', '3f1c2b9e-8a7d-4e6f-9b0a-1c2d3e4f5a6b'), base());
    const res = checkPromptSnapshot('p', at('2027-01-01T23:59:59.123+05:30', '00000000-1111-4222-8333-444444444444'), base());
    expect(res.status).toBe('matched');
    expect(readFileSync(res.file, 'utf8')).toContain('Now: <TIMESTAMP>. Request <UUID>.');
  });

  it('supports custom normalizers and turning them off', () => {
    const options = { ...base(), normalize: [...defaultNormalizers, { pattern: /order #\d+/, replace: 'order #<N>' }] };
    checkPromptSnapshot('custom', 'See order #123', options);
    expect(checkPromptSnapshot('custom', 'See order #999', options).status).toBe('matched');

    checkPromptSnapshot('raw', 'at 2026-12-03T10:00:00Z', { ...base(), normalize: false });
    expect(checkPromptSnapshot('raw', 'at 2026-12-04T10:00:00Z', { ...base(), normalize: false }).status).toBe('changed');
  });

  it('fails when the prompt is over its token budget', () => {
    const res = checkPromptSnapshot('p', 'word '.repeat(500), { ...base(), maxTokens: 100 });
    expect(res).toMatchObject({ pass: false, status: 'over-budget' });
    expect(res.message).toContain('over its budget of 100');
  });

  it('throws from assertPromptSnapshot on mismatch', () => {
    assertPromptSnapshot('p', 'one', base());
    expect(() => assertPromptSnapshot('p', 'two', base())).toThrow(/changed/);
  });
});

describe('snapshotPath', () => {
  it('turns names into safe paths', () => {
    expect(snapshotPath('Support agent/Refund: request?', '/x')).toBe(join(resolve('/x'), 'Support-agent', 'Refund-request') + '.prompt.md');
  });

  it('rejects names that escape the folder or are empty', () => {
    expect(() => snapshotPath('../secrets', '/x')).toThrow(/invalid snapshot name/);
    expect(() => snapshotPath('  /  ', '/x')).toThrow(/invalid snapshot name/);
  });
});
