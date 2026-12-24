// Talks to each LLM provider straight from the browser, with the player's own key.
// Every provider is reduced to two calls: listModels() and completeJSON().

export const PROVIDERS = {
  openai: {
    name: 'ChatGPT', company: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1',
    model: 'gpt-6.2-sol', suggested: ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna'],
    keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…', effort: true,
    filter: (id) => /^(gpt-|o\d|chatgpt)/.test(id) && !/audio|realtime|image|tts|transcribe|search|embedding|instruct|cyber|codex/.test(id),
  },
  anthropic: {
    name: 'Claude', company: 'Anthropic', kind: 'anthropic', base: 'https://api.anthropic.com/v1',
    model: 'claude-opus-5-6', suggested: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
    keyUrl: 'https://platform.claude.com/settings/keys', keyHint: 'sk-ant-…',
  },
  gemini: {
    name: 'Gemini', company: 'Google', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-4-neon', suggested: ['gemini-4-carbon', 'gemini-4-neon', 'gemini-helium', 'gemini-3.5-flash-lite'],
    keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AI Studio key',
    filter: (id) => /^gemini/.test(id) && !/image|tts|audio|live|embedding|computer|robotics/.test(id),
  },
  xai: {
    name: 'Grok', company: 'xAI', kind: 'openai', base: 'https://api.x.ai/v1',
    model: 'grok-4.7', suggested: ['grok-4.7', 'grok-4.3'], keyUrl: 'https://console.x.ai', keyHint: 'xai-…',
    filter: (id) => !/image|imagine|video|embedding/.test(id),
  },
  mistral: {
    name: 'Mistral', company: 'Mistral AI', kind: 'openai', base: 'https://api.mistral.ai/v1',
    model: 'mistral-medium-latest', suggested: ['mistral-medium-latest'],
    keyUrl: 'https://console.mistral.ai/api-keys', keyHint: 'API key',
    filter: (id) => !/embed|ocr|moderation|voxtral|transcribe|tts/.test(id),
  },
  deepseek: {
    name: 'DeepSeek', company: 'DeepSeek', kind: 'openai', base: 'https://api.deepseek.com',
    model: 'deepseek-flash', suggested: ['deepseek-flash', 'deepseek-v4-pro'], startLevel: 1,
    keyUrl: 'https://platform.deepseek.com/api_keys', keyHint: 'sk-…',
  },
  groq: {
    name: 'Groq', company: 'Groq (open models)', kind: 'openai', base: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b', suggested: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'],
    keyUrl: 'https://console.groq.com/keys', keyHint: 'gsk_…',
    filter: (id) => !/whisper|tts|orpheus|guard/.test(id),
  },
  openrouter: {
    name: 'OpenRouter', company: 'OpenRouter (hundreds of models)', kind: 'openai', base: 'https://openrouter.ai/api/v1',
    model: 'openrouter/auto', suggested: ['openrouter/auto'],
    keyUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-…', publicModels: true, // lists models without checking the key
  },
  custom: {
    name: 'Custom AI', company: 'Custom / local (OpenAI-compatible)', kind: 'openai', base: '',
    model: '', suggested: [], keyHint: 'Optional for local servers', keyOptional: true,
  },
};

export class AIError extends Error {
  constructor(message, { status = 0, canDegrade = false, retryable = false } = {}) {
    super(message);
    this.name = 'AIError';
    Object.assign(this, { status, canDegrade, retryable });
  }
}

const TIMEOUT_MS = 90_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function explain(status, detail, provider) {
  const who = provider.company.replace(/ \(.*/, '');
  const tail = detail ? ` (${detail.slice(0, 200)})` : '';
  if (status === 401 || /api key not valid|(invalid|incorrect).*api key/i.test(detail)) return `${who} rejected the API key. Check it in Settings.${tail}`;
  if (status === 403) return `${who} says this key isn't allowed to do that.${tail}`;
  if (status === 404) return `${who} couldn't find that model. Pick another in Settings.${tail}`;
  if (status === 402 || /credit|billing|quota/i.test(detail)) return `${who} reports a billing or quota problem.${tail}`;
  if (status === 429) return `${who} is rate-limiting this key. Wait a moment and retry.${tail}`;
  if (status >= 500) return `${who} is having trouble right now.${tail}`;
  return `${who} returned an error ${status}.${tail}`;
}

async function request(provider, url, init, signal) {
  const signals = [AbortSignal.timeout(TIMEOUT_MS)];
  if (signal) signals.push(signal);
  const who = provider.company.replace(/ \(.*/, '');
  let res, text;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.any(signals), referrerPolicy: 'no-referrer', credentials: 'omit' });
    text = await res.text();
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e.name === 'TimeoutError') throw new AIError(`${who} took too long to answer.`);
    throw new AIError(`Couldn't reach ${who}. Check your connection${provider.kind === 'openai' && !provider.keyUrl ? ', the server address, and that the server allows requests from this site (CORS)' : ''}.`);
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  if (!res.ok) {
    const err = data?.error ?? data?.[0]?.error ?? data;
    const detail = String(err?.message ?? data?.message ?? data?.detail ?? (typeof err === 'string' ? err : ''));
    throw new AIError(explain(res.status, detail, provider), {
      status: res.status,
      canDegrade: (res.status === 400 || res.status === 422) && !/credit|billing|api key/i.test(detail),
      retryable: res.status === 429 || res.status >= 500,
    });
  }
  if (!data) throw new AIError(`${who} sent a reply that isn't JSON.`);
  return data;
}

function authHeaders(provider, key) {
  if (provider.kind === 'anthropic') {
    return { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' };
  }
  if (provider.kind === 'gemini') return { 'x-goog-api-key': key };
  return key ? { authorization: `Bearer ${key}` } : {};
}

// Models whose safety classifiers can decline; the API can hand those to a fallback model.
const CLAUDE_FALLBACK = /^claude-(opus-5(-[56])?|sonnet-5-[56]|fable-5-[12])$/;

/**
 * Builds a request. Level 0 asks for everything (schema-enforced JSON, effort);
 * higher levels drop optional features for models that don't support them.
 */
export function buildRequest(provider, { key, model, system, user, schema, effort, level = 0 }) {
  const headers = { 'content-type': 'application/json', ...authHeaders(provider, key) };
  const prompt = `${user}\n\nReply with only a JSON object matching this JSON Schema:\n${JSON.stringify(schema)}`;

  if (provider.kind === 'anthropic') {
    const body = { model, max_tokens: 16000, system, messages: [{ role: 'user', content: level < 2 ? user : prompt }] };
    if (level < 2) body.output_config = { format: { type: 'json_schema', schema } };
    if (level < 1) {
      body.output_config.effort = effort;
      if (CLAUDE_FALLBACK.test(model)) {
        body.fallbacks = 'default';
        headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      }
    }
    return { url: `${provider.base}/messages`, headers, body };
  }

  if (provider.kind === 'gemini') {
    const generationConfig = {};
    if (level < 2) generationConfig.responseMimeType = 'application/json';
    if (level < 2) generationConfig.responseJsonSchema = schema;
    if (level < 1) generationConfig.thinkingConfig = { thinkingLevel: effort.toUpperCase() };
    return {
      url: `${provider.base}/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`,
      headers,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: level < 2 ? user : prompt }] }],
        generationConfig,
      },
    };
  }

  const body = { model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }] };
  if (level === 0) {
    body.response_format = { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } };
    if (provider.effort) body.reasoning_effort = effort;
  } else if (level === 1) body.response_format = { type: 'json_object' };
  return { url: `${provider.base}/chat/completions`, headers, body };
}

/** Pulls the reply text and token usage out of any provider's response. */
export function readReply(provider, data) {
  if (provider.kind === 'anthropic') {
    if (data.stop_reason === 'refusal') throw new AIError('Claude declined this one. Try again.');
    if (data.stop_reason === 'schema_enforcement_failed') throw new AIError('Claude returned a malformed reply. Try again.', { retryable: true });
    if (data.stop_reason === 'max_tokens') throw new AIError('Claude ran out of room before finishing its reply.');
    return {
      text: (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join(''),
      tokens: (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0),
    };
  }
  if (provider.kind === 'gemini') {
    const parts = data.candidates?.[0]?.content?.parts;
    if (!parts) throw new AIError(`Gemini returned no answer (${data.promptFeedback?.blockReason ?? data.candidates?.[0]?.finishReason ?? 'unknown reason'}).`);
    return { text: parts.filter((p) => !p.thought).map((p) => p.text ?? '').join(''), tokens: data.usageMetadata?.totalTokenCount ?? 0 };
  }
  const message = data.choices?.[0]?.message;
  if (message?.refusal) throw new AIError(`${provider.name} declined this one. Try again.`);
  const text = Array.isArray(message?.content)
    ? message.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
    : message?.content ?? '';
  return { text, tokens: data.usage?.total_tokens ?? 0 };
}

/** Accepts bare JSON, fenced JSON, or JSON with chatter around it. */
export function parseJSON(text) {
  const t = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  try { return JSON.parse(t); } catch { /* look for an embedded object */ }
  const start = t.indexOf('{'), end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch { /* give up below */ }
  }
  throw new AIError("The AI's reply couldn't be read. Try again, or pick another model.", { retryable: true });
}

const workingLevel = new Map(); // remembers which features each model turned out to support

export function resolve(conn) {
  const provider = PROVIDERS[conn.provider];
  if (!provider) throw new AIError('No AI is selected.');
  return conn.provider === 'custom' ? { ...provider, base: String(conn.baseUrl ?? '').trim().replace(/\/+$/, '') } : provider;
}

/** What is still missing before this connection can be used, or '' if it is ready. */
export function connectionProblem(conn) {
  const p = PROVIDERS[conn.provider];
  if (!p) return 'Choose an AI provider';
  if (!conn.key && !p.keyOptional) return `Add your ${p.company} API key`;
  if (conn.provider === 'custom' && !/^https?:\/\/\S+$/i.test(conn.baseUrl ?? '')) return 'Enter the server address';
  if (!conn.model) return 'Choose a model';
  return '';
}

/** @returns {Promise<{data: object, tokens: number, ms: number}>} */
export async function completeJSON(conn, { system, user, schema, effort = 'low', signal }) {
  const provider = resolve(conn);
  const cacheKey = `${conn.provider}|${provider.base}|${conn.model}`;
  const started = performance.now();
  let level = workingLevel.get(cacheKey) ?? provider.startLevel ?? 0;
  let retried = false, firstError = null;
  for (;;) {
    try {
      const { url, headers, body } = buildRequest(provider, { ...conn, system, user, schema, effort, level });
      const data = await request(provider, url, { method: 'POST', headers, body: JSON.stringify(body) }, signal);
      const reply = readReply(provider, data);
      const parsed = parseJSON(reply.text);
      workingLevel.set(cacheKey, level);
      return { data: parsed, tokens: reply.tokens, ms: Math.round(performance.now() - started) };
    } catch (e) {
      if (signal?.aborted || !(e instanceof AIError)) throw e;
      if (e.canDegrade && level < 2) { firstError ??= e; level++; continue; }
      if (e.retryable && !retried) { retried = true; await sleep(1500); signal?.throwIfAborted(); continue; }
      throw e.canDegrade && firstError ? firstError : e;
    }
  }
}

export async function listModels(conn, signal) {
  const provider = resolve(conn);
  const query = { anthropic: '?limit=1000', gemini: '?pageSize=1000' }[provider.kind] ?? '';
  const data = await request(provider, `${provider.base}/models${query}`, { headers: authHeaders(provider, conn.key) }, signal);
  let ids;
  if (provider.kind === 'gemini') {
    ids = (data.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes('generateContent') ?? true)
      .map((m) => m.name.replace(/^models\//, ''));
  } else ids = (Array.isArray(data) ? data : data.data ?? []).map((m) => m.id);
  ids = [...new Set(ids.filter((id) => typeof id === 'string'))];
  const filtered = provider.filter ? ids.filter(provider.filter) : ids;
  return provider.kind === 'anthropic' ? filtered : filtered.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}
