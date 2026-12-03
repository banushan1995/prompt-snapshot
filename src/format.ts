type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON with sorted keys, so the same data always gives the same text. */
export function stableStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  const sort = (v: unknown): unknown => {
    if (typeof v === 'bigint') return v.toString();
    if (typeof v !== 'object' || v === null) return v;
    if (seen.has(v)) return '[Circular]';
    seen.add(v);
    let out: unknown;
    if (Array.isArray(v)) out = v.map(sort);
    else if (v instanceof Date) out = v.toISOString();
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

function describeUrl(url: unknown): string {
  if (typeof url !== 'string') return stableStringify(url);
  const m = /^data:([^;,]+)[^,]*,/.exec(url);
  return m ? `data:${m[1]} (${url.length - m[0].length} chars)` : url;
}

function renderBlock(block: unknown): string {
  if (typeof block === 'string') return block;
  if (!isObj(block)) return fence(block);

  switch (block.type) {
    case 'text':
    case 'input_text':
    case 'output_text':
      return typeof block.text === 'string' ? block.text : fence(block);
    case 'thinking':
      return `[thinking]\n${String(block.thinking ?? '')}`;
    case 'image': {
      const src = isObj(block.source) ? block.source : {};
      const what = src.type === 'url' ? describeUrl(src.url) : String(src.media_type ?? src.type ?? 'image');
      return `[image: ${what}]`;
    }
    case 'image_url':
      return `[image: ${describeUrl(isObj(block.image_url) ? block.image_url.url : block.image_url)}]`;
    case 'input_image':
      return `[image: ${describeUrl(block.image_url ?? block.file_id)}]`;
    case 'document':
    case 'file':
    case 'input_file':
      return `[${block.type}: ${String(block.title ?? block.filename ?? block.file_id ?? (isObj(block.file) ? block.file.filename : '') ?? '')}]`;
    case 'tool_use':
      return `[tool call: ${String(block.name)}${block.id ? ` (${String(block.id)})` : ''}]\n${fence(block.input ?? {})}`;
    case 'tool_result':
      return `[tool result${block.tool_use_id ? ` for ${String(block.tool_use_id)}` : ''}${block.is_error ? ', error' : ''}]\n${renderContent(block.content)}`;
    default:
      return fence(block);
  }
}

function renderContent(content: unknown): string {
  if (content === undefined || content === null || content === '') return '(empty)';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(renderBlock).join('\n\n');
  return renderBlock(content);
}

function renderMessage(msg: unknown): string {
  if (!isObj(msg) || typeof msg.role !== 'string') return `## message\n\n${fence(msg)}`;

  let heading = msg.role;
  if (typeof msg.name === 'string') heading += ` (${msg.name})`;
  if (typeof msg.tool_call_id === 'string') heading += ` (${msg.tool_call_id})`;

  const parts: string[] = [];
  if (msg.content !== undefined && msg.content !== null) parts.push(renderContent(msg.content));
  if (Array.isArray(msg.tool_calls)) {
    for (const call of msg.tool_calls) {
      const fn = isObj(call) && isObj(call.function) ? call.function : {};
      const id = isObj(call) && call.id ? ` (${String(call.id)})` : '';
      parts.push(`[tool call: ${String(fn.name)}${id}]\n${fence(jsonish(fn.arguments))}`);
    }
  }
  return `## ${heading}\n\n${parts.length ? parts.join('\n\n') : '(empty)'}`;
}

function renderTool(tool: unknown): string {
  if (!isObj(tool)) return `## tool\n\n${fence(tool)}`;
  // Anthropic: {name, description, input_schema}; OpenAI Chat: {type:'function', function:{...}};
  // OpenAI Responses: {type:'function', name, description, parameters}
  const def = isObj(tool.function) ? tool.function : tool;
  if (typeof def.name !== 'string') return `## tool: ${String(tool.type ?? 'unknown')}\n\n${fence(tool)}`;

  const { name, description, input_schema, parameters, ...rest } = def;
  const parts = [`## tool: ${name}`];
  if (typeof description === 'string') parts.push(description);
  const schema = input_schema ?? parameters;
  if (schema !== undefined) parts.push(fence(schema));
  const extra = Object.fromEntries(Object.entries(rest).filter(([k]) => k !== 'type'));
  if (Object.keys(extra).length) parts.push(fence(extra));
  return parts.join('\n\n');
}

const REQUEST_KEYS = ['system', 'instructions', 'messages', 'input', 'tools'];

function renderRequest(req: Obj): string {
  const sections: string[] = [];
  if (req.system !== undefined) sections.push(`## system\n\n${renderContent(req.system)}`);
  if (req.instructions !== undefined) sections.push(`## instructions\n\n${renderContent(req.instructions)}`);
  if (Array.isArray(req.messages)) sections.push(...req.messages.map(renderMessage));
  if (typeof req.input === 'string') sections.push(`## user\n\n${req.input}`);
  else if (Array.isArray(req.input)) sections.push(...req.input.map(renderMessage));
  if (Array.isArray(req.tools)) sections.push(...req.tools.map(renderTool));

  const settings = Object.fromEntries(Object.entries(req).filter(([k]) => !REQUEST_KEYS.includes(k)));
  if (Object.keys(settings).length) sections.push(`## settings\n\n${fence(settings)}`);
  return sections.join('\n\n');
}

/**
 * Turns a prompt into stable, human-readable text for snapshots and diffs.
 *
 * Accepts a plain string, an array of chat messages (OpenAI or Anthropic shape), or a full
 * request object with `system` / `instructions`, `messages` / `input`, `tools` and settings.
 */
export function formatPrompt(prompt: unknown): string {
  let text: string;
  if (typeof prompt === 'string') text = prompt;
  else if (Array.isArray(prompt)) text = prompt.map(renderMessage).join('\n\n');
  else if (isObj(prompt) && REQUEST_KEYS.some((k) => k in prompt)) text = renderRequest(prompt);
  else text = fence(prompt);
  return text.replace(/\r\n?/g, '\n');
}
