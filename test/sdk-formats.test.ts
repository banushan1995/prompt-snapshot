import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { jsonSchema, tool } from 'ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { formatPrompt } from '../src/index.js';

const lines = (...l: string[]) => l.join('\n');

describe('Vercel AI SDK', () => {
  // Shaped like the options passed to generateText() / streamText().
  const request = () => ({
    model: { specificationVersion: 'v3', provider: 'openai.chat', modelId: 'gpt-5', doGenerate: async () => ({}) },
    system: 'You are a weather bot.',
    messages: [
      { role: 'user' as const, content: 'Weather in Oslo?' },
      {
        role: 'assistant' as const,
        content: [{ type: 'tool-call' as const, toolCallId: 'c1', toolName: 'weather', input: { city: 'Oslo' } }],
      },
      {
        role: 'tool' as const,
        content: [{ type: 'tool-result' as const, toolCallId: 'c1', toolName: 'weather', output: { type: 'json' as const, value: { temp: 3 } } }],
      },
    ],
    tools: {
      weather: tool({
        description: 'Get the weather for a city.',
        inputSchema: z.object({ city: z.string().describe('City name') }),
        execute: async () => ({ temp: 3 }),
      }),
      search: tool({
        description: 'Search the web.',
        inputSchema: jsonSchema<{ q: string }>({ type: 'object', properties: { q: { type: 'string' } } }),
      }),
    },
    temperature: 0.2,
    headers: { Authorization: 'Bearer do-not-leak' },
    abortSignal: new AbortController().signal,
    onFinish: () => {},
  });

  it('renders messages, Zod tool schemas and settings', () => {
    expect(formatPrompt(request())).toBe(
      lines(
        '## system',
        '',
        'You are a weather bot.',
        '',
        '## user',
        '',
        'Weather in Oslo?',
        '',
        '## assistant',
        '',
        '[tool call: weather (c1)]',
        '```json',
        '{\n  "city": "Oslo"\n}',
        '```',
        '',
        '## tool',
        '',
        '[tool result for c1 (weather)]',
        '```json',
        '{\n  "temp": 3\n}',
        '```',
        '',
        '## tool: weather',
        '',
        'Get the weather for a city.',
        '',
        '```json',
        '{\n  "additionalProperties": false,\n  "properties": {\n    "city": {\n      "description": "City name",\n      "type": "string"\n    }\n  },\n  "required": [\n    "city"\n  ],\n  "type": "object"\n}',
        '```',
        '',
        '## tool: search',
        '',
        'Search the web.',
        '',
        '```json',
        '{\n  "properties": {\n    "q": {\n      "type": "string"\n    }\n  },\n  "type": "object"\n}',
        '```',
        '',
        '## settings',
        '',
        '```json',
        '{\n  "model": "openai.chat:gpt-5",\n  "temperature": 0.2\n}',
        '```',
      ),
    );
  });

  it('never puts headers, API keys or abort signals in the snapshot', () => {
    const out = formatPrompt({ ...request(), apiKey: 'sk-secret' });
    expect(out).not.toContain('do-not-leak');
    expect(out).not.toContain('sk-secret');
    expect(out).not.toContain('abortSignal');
  });

  it('renders a plain `prompt` string and model id strings', () => {
    expect(formatPrompt({ model: 'anthropic/claude-sonnet-5-5', prompt: 'Write a haiku.' })).toBe(
      lines('## user', '', 'Write a haiku.', '', '## settings', '', '```json', '{\n  "model": "anthropic/claude-sonnet-5-5"\n}', '```'),
    );
  });

  it('describes image and file parts', () => {
    const out = formatPrompt([
      {
        role: 'user',
        content: [
          { type: 'image', image: new URL('https://example.com/cat.png') },
          { type: 'image', image: new Uint8Array(1024), mediaType: 'image/png' },
          { type: 'file', data: 'AAAA', mediaType: 'application/pdf', filename: 'invoice.pdf' },
        ],
      },
    ]);
    expect(out).toBe(lines('## user', '', '[image: https://example.com/cat.png]', '', '[image: image/png (1024 bytes)]', '', '[file: invoice.pdf]'));
  });
});

describe('tool schemas', () => {
  it('shows a hint for schemas it cannot convert, and uses schemaToJson when given', () => {
    const zod3Like = { _def: { typeName: 'ZodObject' }, '~standard': { vendor: 'zod', version: 1, validate: () => ({}) } };
    const req = { tools: [{ name: 'lookup', description: 'Look up.', parameters: zod3Like }] };
    expect(formatPrompt(req)).toContain('[zod schema: cannot convert it to JSON Schema automatically, pass the schemaToJson option]');
    expect(formatPrompt(req, { schemaToJson: () => ({ type: 'object' }) })).toContain('```json\n{\n  "type": "object"\n}\n```');
  });
});

describe('LangChain', () => {
  it('renders message instances, including tool calls', () => {
    const out = formatPrompt([
      new SystemMessage('Be brief.'),
      new HumanMessage('Weather in Oslo?'),
      new AIMessage({ content: '', tool_calls: [{ id: 'c1', name: 'weather', args: { city: 'Oslo' } }] }),
      new ToolMessage({ content: '3 degrees', tool_call_id: 'c1' }),
    ]);
    expect(out).toBe(
      lines(
        '## system',
        '',
        'Be brief.',
        '',
        '## user',
        '',
        'Weather in Oslo?',
        '',
        '## assistant',
        '',
        '[tool call: weather (c1)]',
        '```json',
        '{\n  "city": "Oslo"\n}',
        '```',
        '',
        '## tool (c1)',
        '',
        '3 degrees',
      ),
    );
  });

  it('renders the output of a ChatPromptTemplate', async () => {
    const template = ChatPromptTemplate.fromMessages([
      ['system', 'You help {name} with {topic}.'],
      ['human', '{question}'],
    ]);
    const value = await template.invoke({ name: 'Jane', topic: 'billing', question: 'Why was I charged twice?' });
    expect(formatPrompt(value)).toBe(lines('## system', '', 'You help Jane with billing.', '', '## user', '', 'Why was I charged twice?'));
  });
});

describe('Google Gemini', () => {
  it('renders a @google/genai generateContent request', () => {
    const out = formatPrompt({
      model: 'gemini-3-pro',
      contents: [
        { role: 'user', parts: [{ text: 'What is in this picture?' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }] },
        { role: 'model', parts: [{ functionCall: { name: 'identify', args: { hint: 'animal' } } }] },
        { role: 'user', parts: [{ functionResponse: { name: 'identify', response: { label: 'cat' } } }] },
      ],
      config: {
        systemInstruction: 'Answer in one sentence.',
        temperature: 0.1,
        tools: [
          { functionDeclarations: [{ name: 'identify', description: 'Identify an object.', parametersJsonSchema: { type: 'object' } }] },
          { googleSearch: {} },
        ],
      },
    });
    expect(out).toBe(
      lines(
        '## system',
        '',
        'Answer in one sentence.',
        '',
        '## user',
        '',
        'What is in this picture?',
        '',
        '[inline data: image/png (4 chars)]',
        '',
        '## model',
        '',
        '[tool call: identify]',
        '```json',
        '{\n  "hint": "animal"\n}',
        '```',
        '',
        '## user',
        '',
        '[tool result for identify]',
        '```json',
        '{\n  "label": "cat"\n}',
        '```',
        '',
        '## tool: identify',
        '',
        'Identify an object.',
        '',
        '```json',
        '{\n  "type": "object"\n}',
        '```',
        '',
        '## tool: googleSearch',
        '',
        '```json',
        '{\n  "googleSearch": {}\n}',
        '```',
        '',
        '## settings',
        '',
        '```json',
        '{\n  "config": {\n    "temperature": 0.1\n  },\n  "model": "gemini-3-pro"\n}',
        '```',
      ),
    );
  });

  it('renders string contents and a system instruction given as Content', () => {
    expect(formatPrompt({ contents: 'Hello', systemInstruction: { parts: [{ text: 'Be nice.' }] } })).toBe(
      lines('## system', '', 'Be nice.', '', '## user', '', 'Hello'),
    );
  });
});

describe('AWS Bedrock Converse', () => {
  it('renders a Converse request', () => {
    const out = formatPrompt({
      modelId: 'anthropic.claude-sonnet-5-5',
      system: [{ text: 'You are a travel agent.' }, { cachePoint: { type: 'default' } }],
      messages: [
        { role: 'user', content: [{ text: 'Flights to Oslo?' }] },
        { role: 'assistant', content: [{ toolUse: { toolUseId: 't1', name: 'flights', input: { to: 'OSL' } } }] },
        { role: 'user', content: [{ toolResult: { toolUseId: 't1', content: [{ json: { count: 2 } }] } }] },
      ],
      toolConfig: {
        tools: [{ toolSpec: { name: 'flights', description: 'Find flights.', inputSchema: { json: { type: 'object' } } } }],
        toolChoice: { auto: {} },
      },
      inferenceConfig: { maxTokens: 300 },
    });
    expect(out).toBe(
      lines(
        '## system',
        '',
        'You are a travel agent.',
        '',
        '## user',
        '',
        'Flights to Oslo?',
        '',
        '## assistant',
        '',
        '[tool call: flights (t1)]',
        '```json',
        '{\n  "to": "OSL"\n}',
        '```',
        '',
        '## user',
        '',
        '[tool result for t1]',
        '```json',
        '{\n  "count": 2\n}',
        '```',
        '',
        '## tool: flights',
        '',
        'Find flights.',
        '',
        '```json',
        '{\n  "type": "object"\n}',
        '```',
        '',
        '## settings',
        '',
        '```json',
        '{\n  "inferenceConfig": {\n    "maxTokens": 300\n  },\n  "modelId": "anthropic.claude-sonnet-5-5",\n  "toolConfig": {\n    "toolChoice": {\n      "auto": {}\n    }\n  }\n}',
        '```',
      ),
    );
  });
});

describe('OpenAI Responses API', () => {
  it('renders function call items in the input', () => {
    const out = formatPrompt({
      instructions: 'Use tools when needed.',
      input: [
        { role: 'user', content: [{ type: 'input_text', text: 'Weather?' }] },
        { type: 'function_call', call_id: 'fc1', name: 'weather', arguments: '{"city":"Oslo"}' },
        { type: 'function_call_output', call_id: 'fc1', output: '{"temp":3}' },
      ],
    });
    expect(out).toBe(
      lines(
        '## instructions',
        '',
        'Use tools when needed.',
        '',
        '## user',
        '',
        'Weather?',
        '',
        '## assistant',
        '',
        '[tool call: weather (fc1)]',
        '```json',
        '{\n  "city": "Oslo"\n}',
        '```',
        '',
        '## tool (fc1)',
        '',
        '```json',
        '{\n  "temp": 3\n}',
        '```',
      ),
    );
  });
});
