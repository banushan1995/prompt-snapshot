type Obj = Record<string, unknown>;

export interface FormatOptions {
  /**
   * Converts a tool's input schema to JSON Schema. Zod 4, Standard JSON Schema libraries and
   * Vercel AI SDK schemas are converted automatically; use this for others (e.g. Zod 3 with
   * `zod-to-json-schema`). Return `undefined` to fall back to the built-in handling.
   */
  schemaToJson?: (schema: unknown) => unknown;
}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** JSON with sorted keys, so the same data always gives the same text. */
export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  const sort = (v: unknown): unknown => {
    if (typeof v === 'bigint') return v.toString();
    if (typeof v !== 'object' || v === null) return v;
    if (v instanceof Date) return v.toISOString();
    if (v instanceof URL) return v.toString();
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return `[${v.byteLength} bytes]`;
    if (seen.has(v)) return '[Circular]';
    seen.add(v);
    let out: unknown;
    if (Array.isArray(v)) out = v.map(sort);
    else {
      const o: Obj = {};
      for (const k of Object.keys(v).sort()) {
        const child = (v as Obj)[k];
        if (child !== undefined && typeof child !== 'function') o[k] = sort(child);
      }
      out = o;
    }
    seen.delete(v);
    return out;
  };
  return JSON.stringify(sort(value), null, 2) ?? 'undefined';
}

const fence = (value: unknown) => '```json\n' + stableStringify(value) + '\n```';

/** Parses JSON strings (e.g. OpenAI tool-call arguments) so they are shown pretty-printed. */
function jsonish(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function describeData(data: unknown, mediaType?: string): string {
  if (data instanceof URL) return data.toString();
  if (typeof data === 'string') {
    const m = /^data:([^;,]+)[^,]*,/.exec(data);
    if (m) return `data:${m[1]} (${data.length - m[0].length} chars)`;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(data)) return data;
    return `${mediaType ?? 'base64'} (${data.length} chars)`;
  }
  if (ArrayBuffer.isView(data) || data instanceof ArrayBuffer) return `${mediaType ?? 'binary'} (${data.byteLength} bytes)`;
  return mediaType ?? 'data';
}

const AI_SDK_SCHEMA = Symbol.for('vercel.ai.schema');

function withoutDialect(schema: unknown): unknown {
  if (!isObj(schema) || !('$schema' in schema)) return schema;
  const { $schema: _, ...rest } = schema;
  return rest;
}

/** Renders a tool input schema as JSON Schema where possible. */
function renderSchema(schema: unknown, opts: FormatOptions): string {
  const custom = opts.schemaToJson?.(schema);
  if (custom !== undefined) return fence(withoutDialect(custom));
  if (typeof schema !== 'object' || schema === null) return fence(schema);

  const s = schema as Obj & { [AI_SDK_SCHEMA]?: unknown };
  const std = s['~standard'];
  // Order matters: prefer the conversion SDKs themselves use, so the snapshot shows what the model receives.
  if (AI_SDK_SCHEMA in s && isObj(s.jsonSchema) && typeof s.jsonSchema.then !== 'function') {
    return fence(withoutDialect(s.jsonSchema));
  }
  if (typeof s.toJSONSchema === 'function') {
    try {
      return fence(withoutDialect((s.toJSONSchema as () => unknown)())); // Zod 4
    } catch {
      /* try the next option */
    }
  }
  if (isObj(std) && isObj(std.jsonSchema) && typeof std.jsonSchema.input === 'function') {
    try {
      return fence(withoutDialect((std.jsonSchema.input as (o: object) => unknown)({ target: 'draft-2020-12' })));
    } catch {
      /* fall through */
    }
  }
  if (isObj(std) || '_def' in s) {
    const vendor = isObj(std) && typeof std.vendor === 'string' ? std.vendor : 'unknown';
    return `[${vendor} schema: cannot convert it to JSON Schema automatically, pass the schemaToJson option]`;
  }
  return fence(schema);
}

function renderToolOutput(output: unknown): string {
  // AI SDK tool-result output: {type:'text'|'json'|'error-text'|'error-json'|'content', value}
  if (isObj(output) && 'value' in output && typeof output.type === 'string') {
    if (typeof output.value === 'string') return output.value;
    if (output.type === 'content') return renderContent(output.value);
    return fence(output.value);
  }
  return typeof output === 'string' ? output : fence(output);
}

function renderBlock(block: unknown): string | null {
  if (typeof block === 'string') return block;
  if (!isObj(block)) return fence(block);

  switch (block.type) {
    case 'text':
    case 'input_text':
    case 'output_text':
      return typeof block.text === 'string' ? block.text : fence(block);
    case 'thinking':
      return `[thinking]\n${String(block.thinking ?? '')}`;
    case 'reasoning':
      return `[reasoning]\n${String(block.text ?? '')}`;
    case 'image': {
      if (isObj(block.source)) {
        const src = block.source;
        return `[image: ${src.type === 'url' ? describeData(src.url) : String(src.media_type ?? src.type ?? 'image')}]`;
      }
      return `[image: ${describeData(block.image, str(block.mediaType) ?? str(block.mimeType))}]`;
    }
    case 'image_url':
      return `[image: ${describeData(isObj(block.image_url) ? block.image_url.url : block.image_url)}]`;
    case 'input_image':
      return `[image: ${describeData(block.image_url ?? block.file_id)}]`;
    case 'document':
    case 'file':
    case 'input_file': {
      const file = isObj(block.file) ? block.file : {};
      const what = str(block.title) ?? str(block.filename) ?? str(file.filename) ?? str(block.file_id) ?? str(block.mediaType) ?? '';
      return `[${block.type}: ${what}]`;
    }
    case 'tool_use':
      return `[tool call: ${String(block.name)}${block.id ? ` (${String(block.id)})` : ''}]\n${fence(block.input ?? {})}`;
    case 'tool_result':
      return `[tool result${block.tool_use_id ? ` for ${String(block.tool_use_id)}` : ''}${block.is_error ? ', error' : ''}]\n${renderContent(block.content)}`;
    case 'tool-call': // Vercel AI SDK
      return `[tool call: ${String(block.toolName)}${block.toolCallId ? ` (${String(block.toolCallId)})` : ''}]\n${fence(jsonish(block.input ?? block.args ?? {}))}`;
    case 'tool-result':
      return `[tool result for ${String(block.toolCallId)}${block.toolName ? ` (${String(block.toolName)})` : ''}]\n${renderToolOutput(block.output ?? block.result)}`;
  }

  if (block.type !== undefined) return fence(block);

  // Blocks identified by key rather than `type`: Google Gemini parts and AWS Bedrock Converse.
  if (typeof block.text === 'string') return block.text;
  if (isObj(block.inlineData)) return `[inline data: ${describeData(block.inlineData.data, str(block.inlineData.mimeType))}]`;
  if (isObj(block.fileData)) return `[file: ${String(block.fileData.fileUri ?? block.fileData.mimeType ?? '')}]`;
  if (isObj(block.functionCall)) {
    const call = block.functionCall;
    return `[tool call: ${String(call.name)}${call.id ? ` (${String(call.id)})` : ''}]\n${fence(call.args ?? {})}`;
  }
  if (isObj(block.functionResponse)) {
    const res = block.functionResponse;
    return `[tool result for ${String(res.name)}]\n${fence(res.response ?? {})}`;
  }
  if (isObj(block.toolUse)) {
    const use = block.toolUse;
    return `[tool call: ${String(use.name)}${use.toolUseId ? ` (${String(use.toolUseId)})` : ''}]\n${fence(use.input ?? {})}`;
  }
  if (isObj(block.toolResult)) {
    const res = block.toolResult;
    return `[tool result for ${String(res.toolUseId)}${res.status === 'error' ? ', error' : ''}]\n${renderContent(res.content)}`;
  }
  if ('json' in block && Object.keys(block).length === 1) return fence(block.json);
  if (isObj(block.image)) return `[image: ${String(block.image.format ?? 'image')}]`;
  if (isObj(block.document)) return `[document: ${String(block.document.name ?? block.document.format ?? '')}]`;
  if ('cachePoint' in block) return null;
  return fence(block);
}

function renderContent(content: unknown): string {
  if (content === undefined || content === null || content === '') return '(empty)';
  if (typeof content === 'string') return content;
  const parts = (Array.isArray(content) ? content : [content]).map(renderBlock).filter((p): p is string => p !== null);
  return parts.length ? parts.join('\n\n') : '(empty)';
}

const LANGCHAIN_ROLES: Record<string, string> = { human: 'user', ai: 'assistant', system: 'system', tool: 'tool', function: 'function' };

/** Returns the role of a message, including LangChain message instances. */
function roleOf(msg: Obj): string | undefined {
  const getType = msg.getType ?? msg._getType;
  if (typeof getType === 'function') {
    const type = String(getType.call(msg));
    return type === 'generic' ? str(msg.role) : (LANGCHAIN_ROLES[type] ?? type);
  }
  return str(msg.role);
}

function renderMessage(msg: unknown): string {
  if (typeof msg === 'string') return `## user\n\n${msg}`;
  // OpenAI Responses API input items for tool calls.
  if (isObj(msg) && msg.type === 'function_call') {
    const id = msg.call_id ? ` (${String(msg.call_id)})` : '';
    return `## assistant\n\n[tool call: ${String(msg.name)}${id}]\n${fence(jsonish(msg.arguments ?? {}))}`;
  }
  if (isObj(msg) && msg.type === 'function_call_output') {
    return `## tool (${String(msg.call_id)})\n\n${renderToolOutput(jsonish(msg.output))}`;
  }
  const role = isObj(msg) ? roleOf(msg) : undefined;
  if (!isObj(msg) || !role) return `## message\n\n${fence(msg)}`;

  let heading = role;
  if (typeof msg.name === 'string' && msg.name) heading += ` (${msg.name})`;
  if (typeof msg.tool_call_id === 'string') heading += ` (${msg.tool_call_id})`;

  const parts: string[] = [];
  const content = msg.content ?? msg.parts; // `parts`: Google Gemini
  const hasToolCalls = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0;
  if (content !== undefined && content !== null && !(content === '' && hasToolCalls)) parts.push(renderContent(content));
  if (hasToolCalls) {
    for (const call of msg.tool_calls as unknown[]) {
      if (!isObj(call)) continue;
      const fn = isObj(call.function) ? call.function : call; // OpenAI nests under `function`; LangChain doesn't
      const id = call.id ? ` (${String(call.id)})` : '';
      parts.push(`[tool call: ${String(fn.name)}${id}]\n${fence(jsonish(fn.arguments ?? fn.args ?? {}))}`);
    }
  }
  return `## ${heading}\n\n${parts.length ? parts.join('\n\n') : '(empty)'}`;
}

function renderMessages(value: unknown): string[] {
  if (typeof value === 'string') return [`## user\n\n${value}`];
  if (!Array.isArray(value)) return [renderMessage(value)];
  // An array of bare parts (e.g. Gemini `contents: ['text', {inlineData}]`) is one user message.
  const isBarePart = (v: unknown) =>
    typeof v === 'string' || (isObj(v) && !roleOf(v) && !('parts' in v) && !String(v.type ?? '').startsWith('function_call'));
  if (value.length && value.every(isBarePart)) {
    return [`## user\n\n${renderContent(value)}`];
  }
  return value.map(renderMessage);
}

interface ToolDef {
  name: string;
  description?: unknown;
  schema?: unknown;
  extra: Obj;
}

/** Flattens the tool formats of the different SDKs into one shape. */
function collectTools(tools: unknown): Array<ToolDef | { raw: unknown }> {
  const out: Array<ToolDef | { raw: unknown }> = [];
  const add = (name: unknown, def: Obj, schemaKeys: string[]) => {
    if (typeof name !== 'string') return out.push({ raw: def });
    const { name: _name, description, type: _type, function: _fn, execute: _exec, ...rest } = def;
    let schema: unknown;
    for (const key of schemaKeys) {
      if (rest[key] !== undefined) {
        schema = rest[key];
        delete rest[key];
        break;
      }
    }
    if (isObj(schema) && Object.keys(schema).length === 1 && 'json' in schema) schema = schema.json; // Bedrock
    return out.push({ name, description, schema, extra: rest });
  };
  const schemaKeys = ['input_schema', 'inputSchema', 'parameters', 'parametersJsonSchema'];

  if (Array.isArray(tools)) {
    for (const tool of tools) {
      if (!isObj(tool)) out.push({ raw: tool });
      else if (Array.isArray(tool.functionDeclarations)) {
        for (const decl of tool.functionDeclarations) if (isObj(decl)) add(decl.name, decl, schemaKeys);
      } else if (isObj(tool.toolSpec)) add(tool.toolSpec.name, tool.toolSpec, schemaKeys);
      else if (isObj(tool.function)) add(tool.function.name, tool.function, schemaKeys);
      else if (typeof tool.name === 'string') add(tool.name, tool, schemaKeys);
      else out.push({ raw: tool });
    }
  } else if (isObj(tools)) {
    // Vercel AI SDK: { toolName: tool({ description, inputSchema, execute }) }
    for (const [name, def] of Object.entries(tools)) {
      if (isObj(def)) add(name, def, schemaKeys);
      else out.push({ raw: { [name]: def } });
    }
  }
  return out;
}

function renderTools(tools: unknown, opts: FormatOptions): string[] {
  return collectTools(tools).map((tool) => {
    if ('raw' in tool) {
      const label = isObj(tool.raw) ? String(tool.raw.type ?? Object.keys(tool.raw)[0] ?? 'unknown') : 'unknown';
      return `## tool: ${label}\n\n${fence(tool.raw)}`;
    }
    const parts = [`## tool: ${tool.name}`];
    if (typeof tool.description === 'string') parts.push(tool.description);
    if (tool.schema !== undefined) parts.push(renderSchema(tool.schema, opts));
    if (Object.keys(tool.extra).length) parts.push(fence(tool.extra));
    return parts.join('\n\n');
  });
}

/** Keys that hold prompt content; everything else in a request is shown under "settings". */
const CONTENT_KEYS = ['system', 'instructions', 'systemInstruction', 'messages', 'contents', 'input', 'prompt', 'tools', 'toolConfig'];
/** Runtime-only or sensitive request options that never belong in a snapshot. */
const OMITTED_KEYS = ['headers', 'apiKey', 'api_key', 'abortSignal', 'signal', 'fetch'];

function describeModel(model: unknown): unknown {
  if (isObj(model) && typeof model.modelId === 'string') {
    return typeof model.provider === 'string' ? `${model.provider}:${model.modelId}` : model.modelId;
  }
  return model;
}

function renderRequest(input: Obj, opts: FormatOptions): string {
  let req = input;
  // Google Gen AI SDK keeps systemInstruction and tools inside `config`.
  if (isObj(req.config) && ('systemInstruction' in req.config || 'tools' in req.config)) {
    const { systemInstruction, tools, ...config } = req.config;
    req = { ...req, systemInstruction: req.systemInstruction ?? systemInstruction, tools: req.tools ?? tools, config };
    if (Object.keys(config).length === 0) delete req.config;
  }

  const sections: string[] = [];
  if (req.system !== undefined) sections.push(`## system\n\n${renderContent(req.system)}`);
  if (req.instructions !== undefined) sections.push(`## instructions\n\n${renderContent(req.instructions)}`);
  if (req.systemInstruction !== undefined) {
    const si = req.systemInstruction;
    sections.push(`## system\n\n${renderContent(isObj(si) && 'parts' in si ? si.parts : si)}`);
  }
  for (const key of ['messages', 'contents', 'input', 'prompt']) {
    if (req[key] !== undefined) sections.push(...renderMessages(req[key]));
  }
  if (req.tools !== undefined) sections.push(...renderTools(req.tools, opts));
  const settings: Obj = {};
  if (isObj(req.toolConfig)) {
    // AWS Bedrock Converse: { tools: [{ toolSpec }], toolChoice }
    const { tools, ...rest } = req.toolConfig;
    if (tools !== undefined) sections.push(...renderTools(tools, opts));
    if (Object.keys(rest).length) settings.toolConfig = rest;
  }

  for (const [key, value] of Object.entries(req)) {
    if (CONTENT_KEYS.includes(key) || OMITTED_KEYS.includes(key) || typeof value === 'function') continue;
    settings[key] = key === 'model' ? describeModel(value) : value;
  }
  if (Object.keys(settings).length) sections.push(`## settings\n\n${fence(settings)}`);
  return sections.join('\n\n');
}

/**
 * Turns a prompt into stable, human-readable text for snapshots and diffs.
 *
 * Accepts a plain string, an array of chat messages, or a request object for the OpenAI (Chat
 * Completions and Responses), Anthropic, Vercel AI SDK, Google Gemini or AWS Bedrock Converse APIs.
 * LangChain messages and prompt values work too.
 */
export function formatPrompt(prompt: unknown, options: FormatOptions = {}): string {
  let value = prompt;
  if (isObj(value) && typeof value.toChatMessages === 'function') value = (value.toChatMessages as () => unknown)(); // LangChain ChatPromptValue

  let text: string;
  if (typeof value === 'string') text = value;
  else if (Array.isArray(value)) text = renderMessages(value).join('\n\n');
  else if (isObj(value) && CONTENT_KEYS.some((k) => k in value)) text = renderRequest(value, options);
  else if (isObj(value) && roleOf(value)) text = renderMessage(value);
  else text = fence(value);
  return text.replace(/\r\n?/g, '\n');
}
