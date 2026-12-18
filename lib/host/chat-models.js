import { completionOptions, dmxApiSite, DEFAULT_SETTINGS } from './settings.js';

const OPENAI = /^(?:openai|openai-completions|chat\/completions)$/i;
const ANTHROPIC = /^(?:anthropic|anthropic-messages|messages)$/i;
const GEMINI = /^(?:gemini|google|generatecontent)$/i;
const RESPONSES = /^(?:openai-responses?|responses)$/i;
const SIX_EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'];
const GEMINI_EFFORT = ['low', 'medium', 'high'];
const DEEPSEEK_EFFORT = ['none', 'low', 'high', 'max'];

export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    response: { type: 'string' },
    reviews: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          decision: { type: 'string', enum: ['modified', 'declined', 'clarify'] },
          reply: { type: 'string' },
          originalLatex: { type: 'string' },
          proposedLatex: { type: 'string' },
          proposedZh: { type: 'string' },
        },
        required: ['id', 'decision', 'reply'],
      },
    },
    reads: {
      type: 'array',
      items: {
        type: 'object',
        properties: { file: { type: 'string' }, start: { type: 'integer' }, end: { type: 'integer' } },
        required: ['file', 'start', 'end'],
      },
    },
  },
};

export const FINAL_REVIEW_SCHEMA = {
  ...REVIEW_SCHEMA,
  properties: { response: REVIEW_SCHEMA.properties.response, reviews: REVIEW_SCHEMA.properties.reviews },
  required: ['reviews'],
};

/** Accept one JSON object even when a gateway wraps it in Markdown or an introduction. */
export function parseReviewJson(content) {
  const text = String(content || '').trim();
  const fence = /\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\x60{3}/i.exec(text);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  for (const candidate of new Set([text, fence?.[1], start >= 0 && end > start ? text.slice(start, end + 1) : ''])) {
    if (!candidate) continue;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // Try the next wrapper. Never repair escaped LaTeX by guessing.
    }
  }
  return null;
}

export function chatModelProfile(id, apiBase, entry = {}) {
  const dmx = Boolean(dmxApiSite(apiBase));
  const endpoints = Array.isArray(entry?.supported_endpoint_types) ? entry.supported_endpoint_types : [];
  const allows = (pattern) => !endpoints.length || endpoints.some((endpoint) =>
    pattern.test(String(endpoint).trim().replace(/_/g, '-')));
  const provider = /^deepseek/i.test(id) ? 'deepseek' : /^(?:gpt-|o[134](?:-|$))/i.test(id) ? 'openai' :
    /^claude-/i.test(id) ? 'anthropic' : /^gemini-/i.test(id) ? 'gemini' : 'other';
  let route = allows(OPENAI) ? 'completions' : '';
  let efforts = [];
  if (provider === 'deepseek' && (dmx || apiBase === DEFAULT_SETTINGS.apiBase) &&
      /^deepseek-(?:v4(?:[.-]|$)|flash(?:-|$))/i.test(id)) {
    efforts = DEEPSEEK_EFFORT;
  } else if (provider === 'openai' && dmx && /^gpt-(?:5|6)(?:[.-]|$)/i.test(id)) {
    if (!route && allows(RESPONSES)) route = 'responses';
    efforts = /^gpt-6(?:[.-]|$)/i.test(id) ? SIX_EFFORT : SIX_EFFORT.filter((level) => level !== 'max');
  } else if (dmx && provider === 'anthropic' && allows(ANTHROPIC)) {
    route = 'anthropic';
    if (/^claude-(?:(?:opus|sonnet|haiku)-5(?:[.-]|$)|(?:fable|mythos)-5(?:[.-]|$)|opus-4-[678](?:-|$)|sonnet-4-6(?:-|$))/i.test(id)) {
      efforts = /(?:sonnet|opus)-4-6/i.test(id) ? ['low', 'medium', 'high', 'max'] : SIX_EFFORT;
    }
  } else if (dmx && provider === 'gemini' && allows(GEMINI) && /^gemini-(?:4-(?:neon|hydrogen|carbon|argon)|3\.\d+-flash)/i.test(id)) {
    route = 'gemini';
    efforts = /^gemini-4-(?:neon|hydrogen)(?:-|$)/i.test(id) ? [...GEMINI_EFFORT, 'xhigh'] : GEMINI_EFFORT;
  }
  const declared = entry?.effort?.supported_levels;
  if (Array.isArray(declared)) efforts = efforts.filter((level) => level === 'none' || declared.includes(level));
  return { provider, route, efforts: route ? efforts : [] };
}

export function buildChatRequest({ settings, keyInfo, model, messages, profile, effort, stream, outputLimit, structured, finalReview, responseSchema }) {
  const { apiBase } = settings;
  const origin = new URL(apiBase).origin;
  const active = profile.efforts.includes(effort) ? effort : '';
  const tokenLimit = outputLimit || (['xhigh', 'max'].includes(active) ? 16384 :
    active && active !== 'none' ? 8192 : profile.route === 'completions' ? 2048 : 8192);
  const bearer = { 'content-type': 'application/json', authorization: `Bearer ${keyInfo.key}` };
  const [system, ...turns] = messages;
  if (profile.route === 'anthropic') {
    return {
      url: apiBase + '/messages',
      headers: { 'content-type': 'application/json', 'x-api-key': keyInfo.key, 'anthropic-version': '2023-06-01' },
      body: { model, system: system.content, messages: turns, max_tokens: tokenLimit, stream,
        ...(active ? { output_config: { effort: active } } : {}) },
    };
  }
  if (profile.route === 'gemini') {
    const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const thinkingLevel = /^gemini-4-/i.test(model) ? active.toUpperCase() : active;
    return {
      url: `${origin}/v1beta/models/${encodeURIComponent(model)}:${method}`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': keyInfo.key },
      body: {
        systemInstruction: { parts: [{ text: system.content }] },
        contents: turns.map(({ role, content }) => ({ role: role === 'assistant' ? 'model' : role, parts: [{ text: content }] })),
        generationConfig: { maxOutputTokens: tokenLimit,
          ...(structured ? { responseMimeType: 'application/json',
            responseJsonSchema: responseSchema || (finalReview ? FINAL_REVIEW_SCHEMA : REVIEW_SCHEMA) } : {}),
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}) },
      },
    };
  }
  if (profile.route === 'responses') {
    return {
      url: apiBase + '/responses', headers: bearer,
      body: { model, instructions: system.content, input: turns, max_output_tokens: tokenLimit, stream, store: false,
        ...(structured ? { text: { format: { type: 'json_object' } } } : {}),
        ...(active ? { reasoning: { effort: active } } : {}) },
    };
  }
  const generation = profile.provider === 'openai' && /^gpt-6(?:[.-]|$)/i.test(model) ?
    { max_completion_tokens: tokenLimit } : completionOptions(apiBase, model, tokenLimit, 0.3);
  let reasoning = active ? { reasoning_effort: active } : {};
  if (active && profile.provider === 'deepseek') {
    reasoning = active === 'none' ? { thinking: { type: 'disabled' } } :
      { thinking: { type: 'enabled' }, reasoning_effort: active };
  }
  return {
    url: apiBase + '/chat/completions', headers: bearer,
    body: { model, messages, stream, ...generation, ...reasoning,
      ...(stream && /^https:\/\/api\.deepseek\.com(?:\/|$)/i.test(apiBase) ? { stream_options: { include_usage: true } } : {}),
      ...(structured ? { response_format: { type: 'json_object' } } : {}) },
  };
}

function plainText(parts, kind) {
  return (Array.isArray(parts) ? parts : [])
    .filter((part) => !part?.thought && (!kind || part?.type === kind))
    .map((part) => typeof part?.text === 'string' ? part.text : '').join('');
}

function usageTotals(input, output, total) {
  if (input == null && output == null && total == null) return null;
  return { ...(input == null ? {} : { prompt_tokens: input }),
    ...(output == null ? {} : { completion_tokens: output }), ...(total == null ? {} : { total_tokens: total }) };
}

export function nativeChatResponse(payload, route, streaming) {
  if (route === 'anthropic') {
    const usage = payload.usage || payload.message?.usage;
    return { text: streaming ? payload.delta?.type === 'text_delta' ? payload.delta.text : '' : plainText(payload.content, 'text'),
      model: payload.model || payload.message?.model, done: payload.type === 'message_stop',
      usage: usageTotals(usage?.input_tokens, usage?.output_tokens) };
  }
  if (route === 'gemini') {
    const usage = payload.usageMetadata;
    return { text: plainText(payload.candidates?.[0]?.content?.parts), model: payload.modelVersion,
      usage: usageTotals(usage?.promptTokenCount, usage?.candidatesTokenCount, usage?.totalTokenCount) };
  }
  if (route === 'responses') {
    const usage = payload.usage || payload.response?.usage;
    return { text: streaming ? (payload.type === 'response.output_text.delta' ? payload.delta : '') :
      (payload.output || []).filter((item) => item.type === 'message').map((item) => plainText(item.content, 'output_text')).join(''),
      done: payload.type === 'response.completed' || payload.type === 'response.incomplete',
      error: payload.type === 'response.failed' ? payload.response?.error?.message || 'Response failed' : undefined,
      model: payload.model || payload.response?.model,
      usage: usageTotals(usage?.input_tokens, usage?.output_tokens, usage?.total_tokens) };
  }
  return null;
}
