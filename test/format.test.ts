import { describe, expect, it } from 'vitest';
import { formatPrompt, stableStringify } from '../src/index.js';

describe('formatPrompt', () => {
  it('keeps a plain string as-is, normalising line endings', () => {
    expect(formatPrompt('line 1\r\nline 2')).toBe('line 1\nline 2');
  });

  it('renders chat messages as sections', () => {
    expect(
      formatPrompt([
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Hi' },
      ]),
    ).toBe('## system\n\nBe brief.\n\n## user\n\nHi');
  });

  it('renders an Anthropic request with system blocks, tools and settings', () => {
    const out = formatPrompt({
      model: 'claude-sonnet-5-5',
      max_tokens: 1024,
      system: [{ type: 'text', text: 'You are a support agent.', cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Where is order 42?' }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'get_order', input: { id: 42 } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'Shipped' }] },
      ],
      tools: [
        {
          name: 'get_order',
          description: 'Look up an order.',
          input_schema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
        },
      ],
    });

    expect(out).toBe(
      [
        '## system',
        '',
        'You are a support agent.',
        '',
        '## user',
        '',
        'Where is order 42?',
        '',
        '## assistant',
        '',
        '[tool call: get_order (tu_1)]',
        '```json',
        '{\n  "id": 42\n}',
        '```',
        '',
        '## user',
        '',
        '[tool result for tu_1]',
        'Shipped',
        '',
        '## tool: get_order',
        '',
        'Look up an order.',
        '',
        '```json',
        '{\n  "properties": {\n    "id": {\n      "type": "number"\n    }\n  },\n  "required": [\n    "id"\n  ],\n  "type": "object"\n}',
        '```',
        '',
        '## settings',
        '',
        '```json',
        '{\n  "max_tokens": 1024,\n  "model": "claude-sonnet-5-5"\n}',
        '```',
      ].join('\n'),
    );
  });

  it('renders OpenAI chat tool calls with parsed arguments and tool messages', () => {
    const out = formatPrompt({
      messages: [
        {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'search', arguments: '{"q":"refunds"}' } }],
        },
        { role: 'tool', tool_call_id: 'call_1', content: '3 results' },
      ],
      tools: [{ type: 'function', function: { name: 'search', description: 'Search docs', parameters: { type: 'object' } } }],
    });
    expect(out).toContain('## assistant\n\n[tool call: search (call_1)]\n```json\n{\n  "q": "refunds"\n}\n```');
    expect(out).toContain('## tool (call_1)\n\n3 results');
    expect(out).toContain('## tool: search\n\nSearch docs\n\n```json\n{\n  "type": "object"\n}\n```');
  });

  it('renders OpenAI Responses API requests', () => {
    const out = formatPrompt({ instructions: 'Answer in French.', input: 'Hello' });
    expect(out).toBe('## instructions\n\nAnswer in French.\n\n## user\n\nHello');
  });

  it('describes images without dumping base64 data', () => {
    const out = formatPrompt([
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: 'data:image/png;base64,' + 'A'.repeat(5000) } },
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'xyz' } },
          { type: 'text', text: 'What is this?' },
        ],
      },
    ]);
    expect(out).toBe('## user\n\n[image: data:image/png (5000 chars)]\n\n[image: image/jpeg]\n\nWhat is this?');
  });

  it('shows empty content explicitly', () => {
    expect(formatPrompt([{ role: 'user', content: '' }])).toBe('## user\n\n(empty)');
  });

  it('falls back to stable JSON for unknown shapes', () => {
    expect(formatPrompt({ b: 1, a: 2 })).toBe('```json\n{\n  "a": 2,\n  "b": 1\n}\n```');
  });
});

describe('stableStringify', () => {
  it('sorts keys, drops undefined and handles cycles', () => {
    const o: Record<string, unknown> = { z: 1, a: undefined, m: [3, { y: 1, x: 2 }] };
    o.self = o;
    expect(JSON.parse(stableStringify(o))).toEqual({ m: [3, { x: 2, y: 1 }], self: '[Circular]', z: 1 });
    expect(stableStringify(o).indexOf('"m"')).toBeLessThan(stableStringify(o).indexOf('"z"'));
  });
});
