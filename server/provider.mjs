import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ensureDir } from './store.mjs';

const fail = (message, status = 400, noRepair = true) => Object.assign(new Error(message), { status, noRepair });
const endpoints = { responses: 'https://api.openai.com/v1/responses', 'chat-completions': 'https://api.openai.com/v1/chat/completions' };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const providerPresets = {
  openai: { label: 'OpenAI', protocol: 'responses', endpoint: endpoints.responses, defaultModel: 'gpt-4o-mini', structuredOutputs: true },
  gemini: { label: 'Google Gemini', protocol: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/models', defaultModel: 'gemini-2.5-flash', structuredOutputs: true },
  anthropic: { label: 'Anthropic (Claude)', protocol: 'anthropic', endpoint: 'https://api.anthropic.com/v1/messages', defaultModel: 'claude-sonnet-4-20250514', structuredOutputs: false },
  groq: { label: 'Groq', protocol: 'chat-completions', endpoint: 'https://api.groq.com/openai/v1/chat/completions', defaultModel: 'llama-3.3-70b-versatile', structuredOutputs: false },
  openrouter: { label: 'OpenRouter', protocol: 'chat-completions', endpoint: 'https://openrouter.ai/api/v1/chat/completions', defaultModel: 'openrouter/auto', structuredOutputs: false },
  deepseek: { label: 'DeepSeek', protocol: 'chat-completions', endpoint: 'https://api.deepseek.com/chat/completions', defaultModel: 'deepseek-chat', structuredOutputs: false },
  mistral: { label: 'Mistral', protocol: 'chat-completions', endpoint: 'https://api.mistral.ai/v1/chat/completions', defaultModel: 'mistral-small-latest', structuredOutputs: false },
  ollama: { label: 'Ollama (Local)', protocol: 'chat-completions', endpoint: 'http://localhost:11434/v1/chat/completions', defaultModel: 'llama3.2', structuredOutputs: false },
};

const providers = [...Object.keys(providerPresets), 'custom'];
const protocols = ['responses', 'chat-completions', 'gemini', 'anthropic'];

export function detectProviderFromKey(apiKey) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key) return null;
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('sk-proj-')) return 'openai';
  return null;
}

export function parseJsonResponse(text) {
  const trimmed = String(text ?? '').trim();
  const stripped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(stripped); } catch {}
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch {}
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
  return JSON.parse(stripped);
}

function toGeminiSchema(node) {
  if (!object(node)) return node;
  const next = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'additionalProperties') continue;
    if (key === 'type' && Array.isArray(value)) {
      const types = value.filter(t => t !== 'null');
      next.type = types[0] || 'string';
      if (value.includes('null')) next.nullable = true;
      continue;
    }
    if (key === 'enum' && Array.isArray(value)) {
      const cleaned = value.filter(v => v !== null);
      if (cleaned.length) next.enum = cleaned;
      continue;
    }
    if (key === 'properties' && object(value)) {
      next.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toGeminiSchema(v)]));
      continue;
    }
    if (key === 'items') {
      next.items = toGeminiSchema(value);
      continue;
    }
    next[key] = value;
  }
  return next;
}

export function validateEndpoint(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) throw fail('Enter a complete provider endpoint URL.');
  let url;
  try { url = new URL(value.trim()); } catch { throw fail('The provider endpoint must be a valid URL.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash) throw fail('Provider URLs cannot contain credentials, query parameters, or fragments.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw fail('Use HTTPS for remote providers, or HTTP on localhost, 127.0.0.1, or [::1].');
  // Reject alternate numeric spellings that the URL parser normalizes into loopback.
  if (url.protocol === 'http:') {
    const authority = value.trim().match(/^http:\/\/([^/]+)/i)?.[1];
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(authority || '')) throw fail('HTTP is allowed only with an explicit supported localhost address.');
  }
  return url.href;
}

export function providerFromEnv(env = process.env) {
  const trim = v => typeof v === 'string' ? v.trim() : '';
  if (trim(env.OPENAI_API_KEY)) {
    return { provider: 'openai', protocol: 'responses', endpoint: endpoints.responses,
      model: trim(env.AI_MODEL), apiKey: trim(env.OPENAI_API_KEY), structuredOutputs: true, source: 'environment' };
  }
  const envPresets = [
    ['GEMINI_API_KEY', 'gemini'],
    ['GOOGLE_API_KEY', 'gemini'],
    ['ANTHROPIC_API_KEY', 'anthropic'],
    ['GROQ_API_KEY', 'groq'],
    ['OPENROUTER_API_KEY', 'openrouter'],
    ['DEEPSEEK_API_KEY', 'deepseek'],
    ['MISTRAL_API_KEY', 'mistral'],
  ];
  for (const [envVar, name] of envPresets) {
    const apiKey = trim(env[envVar]);
    if (!apiKey) continue;
    const preset = providerPresets[name];
    return { provider: name, protocol: preset.protocol, endpoint: preset.endpoint,
      model: trim(env.AI_MODEL) || preset.defaultModel, apiKey, structuredOutputs: preset.structuredOutputs, source: 'environment' };
  }
  const genericKey = trim(env.AI_API_KEY);
  const customEndpoint = trim(env.AI_ENDPOINT);
  if (genericKey || customEndpoint) {
    const guessed = trim(env.AI_PROVIDER) || (customEndpoint ? 'custom' : detectProviderFromKey(genericKey) || 'openai');
    const preset = providerPresets[guessed];
    const protocol = trim(env.AI_PROTOCOL) || preset?.protocol || 'chat-completions';
    const endpoint = customEndpoint || (guessed === 'openai' ? endpoints[protocol] : preset?.endpoint) || '';
    return { provider: guessed, protocol, endpoint,
      model: trim(env.AI_MODEL) || preset?.defaultModel || '', apiKey: genericKey,
      structuredOutputs: preset ? preset.structuredOutputs : false, source: 'environment' };
  }
  return { provider: 'openai', protocol: 'responses', endpoint: endpoints.responses,
    model: trim(env.AI_MODEL), apiKey: '', structuredOutputs: true, source: 'environment' };
}

export function normalizeProvider(raw, previous = null) {
  if (!object(raw)) throw fail('Provider settings must be a JSON object.');
  const permitted = ['provider', 'protocol', 'endpoint', 'model', 'apiKey', 'structuredOutputs', 'source', 'clearApiKey'];
  if (Object.keys(raw).some(key => !permitted.includes(key))) throw fail('Provider settings contain unsupported fields.');
  if (!providers.includes(raw.provider)) throw fail('Choose a supported AI provider or custom.');
  if (!protocols.includes(raw.protocol)) throw fail('Choose responses, chat-completions, gemini, or anthropic protocol.');
  if (typeof raw.model !== 'string' || raw.model.length > 200 || /[\r\n]/.test(raw.model)) throw fail('Model must be a short model identifier.');
  if (typeof raw.structuredOutputs !== 'boolean') throw fail('structuredOutputs must be true or false.');
  if (raw.apiKey !== undefined && (typeof raw.apiKey !== 'string' || raw.apiKey.length > 4096 || /[\r\n]/.test(raw.apiKey))) throw fail('API key must be a single-line string.');
  const preset = providerPresets[raw.provider];
  const defaultEndpoint = raw.provider === 'openai' ? endpoints[raw.protocol] : preset?.endpoint || '';
  const endpoint = validateEndpoint(raw.endpoint || defaultEndpoint);
  if (raw.provider === 'openai' && endpoint !== endpoints[raw.protocol]) throw fail('The OpenAI preset uses its official endpoint. Choose Custom for a different service.');
  const sameDestination = previous && previous.provider === raw.provider && previous.endpoint === endpoint;
  if (raw.clearApiKey !== undefined && typeof raw.clearApiKey !== 'boolean') throw fail('clearApiKey must be true or false.');
  const apiKey = raw.clearApiKey ? '' : raw.apiKey?.trim() || (sameDestination ? previous.apiKey : '') || '';
  return { provider: raw.provider, protocol: raw.protocol, endpoint, model: raw.model.trim(), apiKey,
    structuredOutputs: raw.structuredOutputs, source: 'local-settings' };
}

export function publicProvider(settings) {
  let local = false;
  try { local = settings.provider !== 'openai' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(settings.endpoint).hostname); } catch {}
  return { provider: settings.provider, protocol: settings.protocol, endpoint: settings.endpoint, model: settings.model,
    structuredOutputs: settings.structuredOutputs, configured: Boolean(settings.model && (settings.apiKey || local)),
    hasApiKey: Boolean(settings.apiKey), apiKeyMasked: settings.apiKey ? '••••••••' : '', source: settings.source || 'local-settings' };
}

export async function openProviderStore(directory, env = process.env) {
  await ensureDir(directory);
  const filename = join(directory, 'ai-settings.json');
  let saved = null;
  try { saved = normalizeProvider(JSON.parse(await readFile(filename, 'utf8'))); }
  catch (error) { if (error.code !== 'ENOENT') throw fail('Local AI settings could not be read. Repair data/ai-settings.json; the file has not been overwritten.', 500); }
  const read = () => structuredClone(saved || providerFromEnv(env));
  return { read, public: () => publicProvider(read()), save: async raw => {
    const next = normalizeProvider(raw, read());
    const temporary = join(directory, `ai-settings-${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(next, null, 2), { mode: 0o600 });
    await rename(temporary, filename);
    saved = next;
    return publicProvider(next);
  } };
}

function readChatContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter(part => typeof part?.text === 'string').map(part => part.text).join('\n');
  return '';
}

/** Supports OpenAI Responses, OpenAI-compatible Chat Completions, Google Gemini, and Anthropic Claude. */
export async function requestProvider({ provider, env = process.env, fetchImpl = fetch, instructions, input, schema, schemaName = 'result', structured = true, maxOutputTokens = 16000, attachments = [] }) {
  const settings = provider ? normalizeProvider(provider) : providerFromEnv(env);
  const status = publicProvider(settings);
  if (!status.configured) throw fail('AI is not configured. Save provider settings, or add an API key in .env. The local constraint engine is available now.', 503);
  const label = providerPresets[settings.provider]?.label || 'AI provider';
  const useSchema = Boolean(structured && schema && settings.structuredOutputs);
  const system = instructions + (structured && schema && !useSchema ? `\nReturn only JSON matching this schema:\n${JSON.stringify(schema)}` : '');
  const files = Array.isArray(attachments) ? attachments : [];

  let url = settings.endpoint;
  let headers = { 'Content-Type': 'application/json' };
  let body;

  if (settings.protocol === 'gemini') {
    const base = settings.endpoint.replace(/\/+$/, '');
    url = /:generateContent$/i.test(base) ? base : `${base}/${encodeURIComponent(settings.model)}:generateContent`;
    if (settings.apiKey) headers['x-goog-api-key'] = settings.apiKey;
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: input }, ...files.map(att => ({ inlineData: { mimeType: att.mimeType, data: att.base64 } }))] }],
      generationConfig: {
        maxOutputTokens,
        ...(structured && schema ? {
          responseMimeType: 'application/json',
          ...(useSchema ? { responseSchema: toGeminiSchema(schema) } : {}),
        } : {}),
      },
    };
  } else if (settings.protocol === 'anthropic') {
    if (settings.apiKey) headers['x-api-key'] = settings.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const userContent = files.length
      ? [{ type: 'text', text: input }, ...files.map(att => ({ type: att.mimeType === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: att.mimeType, data: att.base64 } }))]
      : input;
    body = {
      model: settings.model,
      max_tokens: Math.min(maxOutputTokens, 8192),
      system,
      messages: [{ role: 'user', content: userContent }],
    };
  } else if (settings.protocol === 'responses') {
    if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
    const responseInput = files.length
      ? [{ role: 'user', content: [{ type: 'input_text', text: input }, ...files.map(att => att.mimeType === 'application/pdf'
          ? { type: 'input_file', filename: att.filename || 'document.pdf', file_data: `data:application/pdf;base64,${att.base64}` }
          : { type: 'input_image', image_url: `data:${att.mimeType};base64,${att.base64}` })] }]
      : input;
    body = {
      model: settings.model, store: false, instructions: system, input: responseInput, max_output_tokens: maxOutputTokens,
      ...(useSchema ? { text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } } } : {}),
    };
  } else {
    if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;
    const userContent = files.length
      ? [{ type: 'text', text: input }, ...files.map(att => ({ type: 'image_url', image_url: { url: `data:${att.mimeType};base64,${att.base64}` } }))]
      : input;
    body = {
      model: settings.model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: userContent }],
      ...(settings.provider === 'openai' ? { max_completion_tokens: maxOutputTokens, store: false } : { max_tokens: Math.min(maxOutputTokens, 8192) }),
      ...(useSchema ? { response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } } } : {}),
    };
  }

  let response;
  let result;
  try {
    response = await fetchImpl(url, { method: 'POST', redirect: 'error', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    if (!response.ok) {
      const hint = response.status === 401 || response.status === 403 ? 'Check the API key and provider permissions.' : response.status === 429 ? 'Check the account quota or try again later.' : response.status === 400 || response.status === 404 ? 'Check the endpoint, model and structured-output support.' : 'Try again later.';
      throw fail(`${label} returned HTTP ${response.status}. ${hint}`, 502);
    }
    result = await response.json();
  } catch (error) {
    if (error.status) throw error;
    throw fail(error.name === 'TimeoutError' || error.name === 'AbortError' ? `${label} timed out. Try a smaller request.` : `${label} could not be reached or returned unreadable data. Check the endpoint and connection.`, 502);
  }

  let rawOutput;
  let usageSource = result.usage;
  if (settings.protocol === 'gemini') {
    const candidate = result.candidates?.[0];
    if (candidate?.finishReason && candidate.finishReason !== 'STOP') throw fail(`${label} returned an incomplete or declined response. Try a smaller request.`, 502, false);
    rawOutput = (candidate?.content?.parts || []).filter(p => typeof p?.text === 'string').map(p => p.text).join('\n');
    usageSource = result.usageMetadata;
  } else if (settings.protocol === 'anthropic') {
    if (result.stop_reason && !['end_turn', 'stop_sequence'].includes(result.stop_reason)) throw fail(`${label} returned an incomplete or declined response. Try a smaller request.`, 502, false);
    rawOutput = Array.isArray(result.content) ? result.content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
  } else if (settings.protocol === 'responses') {
    if (result.status && result.status !== 'completed') throw fail(`${label} returned an incomplete response. Try a smaller request.`, 502, false);
    rawOutput = Array.isArray(result.output) ? result.output.flatMap(item => item.content || []).filter(item => item.type === 'output_text').map(item => item.text).join('\n') : '';
  } else {
    const choice = result.choices?.[0];
    if (choice?.finish_reason && choice.finish_reason !== 'stop') throw fail(`${label} returned an incomplete or declined response. Try a smaller request.`, 502, false);
    rawOutput = readChatContent(choice?.message?.content);
  }

  if (typeof rawOutput !== 'string' || !rawOutput.trim() || rawOutput.length > 2_000_000) throw fail(`${label} returned no usable text or declined this request.`, 502, false);
  const usage = object(usageSource) ? Object.fromEntries(Object.entries(usageSource).filter(([, value]) => typeof value === 'number' && Number.isFinite(value))) : null;
  return { rawOutput, usage, provider: settings.provider, model: settings.model };
}

export async function testProvider(provider, { fetchImpl = fetch } = {}) {
  const started = performance.now();
  const result = await requestProvider({ provider, fetchImpl, instructions: 'This is a connectivity test. Reply with the word OK.', input: 'Reply OK.', maxOutputTokens: 32, structured: false });
  return { ok: true, message: 'The provider returned a usable text response. Timetable and chat outputs will still be validated independently.', latencyMs: Math.round(performance.now() - started), provider: result.provider, model: result.model };
}
