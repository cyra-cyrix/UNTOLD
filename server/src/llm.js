// Thin wrapper over the OpenAI Responses API.
// - askJSON: structured output (strict JSON schema), optionally with the built-in web_search tool.
// - Collects url_citation annotations so every research step returns the sources it actually read.
import OpenAI from 'openai';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './config.js';
import { netFetch } from './net.js';

const client = new OpenAI({ timeout: config.llmTimeoutMs, maxRetries: config.llmMaxRetries, fetch: netFetch });

// ---- background mode (relay hosts) ----
// A stage may be split across several short requests. Inside an LLM context, calls are created with background:true
// on the OpenAI side, polled until done, and — when the step's deadline arrives first — suspended: PendingLLM carries
// the response id back into the job state so the next request resumes polling instead of starting over. Finished
// results are cached in the same context so re-running a stage does not repeat earlier calls.
const als = new AsyncLocalStorage();
export class PendingLLM extends Error {
  constructor(key, id) { super(`LLM call ${key} still running in the background`); this.pending = true; this.key = key; this.id = id; }
}
/** store: { pending: {key: responseId}, completed: {key: {data, meta}}, startedAt: {key: epoch ms}, deadline: epoch ms } */
export const withLLMContext = (store, fn) => als.run({ ...store, seq: {} }, fn);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function createOrResume(request, key, st, onEvent) {
  let id = st.pending[key];
  if (!id) {
    const created = await client.responses.create({ ...request, background: true }, { timeout: 60_000, maxRetries: 2 });
    id = created.id;
    st.pending[key] = id;
    st.startedAt[key] = Date.now();
    // Control message for the browser: it stores the id with the research state so that a run interrupted mid-step
    // (locked phone, closed tab) resumes this very task instead of starting the stage over.
    onEvent?.({ type: 'llm_pending', key, id, startedAt: st.startedAt[key] });
  } else {
    onEvent?.({ type: 'info', message: 'Resuming the research task that is still running on the AI service…' });
  }
  for (;;) {
    const r = await client.responses.retrieve(id, {}, { timeout: 30_000, maxRetries: 2 });
    if (r.status === 'completed') { delete st.pending[key]; return r; } // startedAt[key] is kept for the timing
    if (r.status === 'failed' || r.status === 'cancelled' || r.status === 'incomplete') {
      delete st.pending[key];
      throw new Error(`The AI service did not complete this step (${r.status}${r.error?.message ? ': ' + r.error.message : ''}).`);
    }
    if (Date.now() >= st.deadline) throw new PendingLLM(key, id);
    await sleep(2000);
  }
}

/** Build a strict-mode object schema: all keys required, no extra properties. */
export function obj(properties, description) {
  const schema = {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
  if (description) schema.description = description;
  return schema;
}
export const str = (description) => (description ? { type: 'string', description } : { type: 'string' });
export const num = (description) => (description ? { type: 'number', description } : { type: 'number' });
export const bool = (description) => (description ? { type: 'boolean', description } : { type: 'boolean' });
export const arr = (items, description) => (description ? { type: 'array', items, description } : { type: 'array', items });
export const en = (values, description) => (description ? { type: 'string', enum: values, description } : { type: 'string', enum: values });

export const CLASSIFICATIONS = ['VERIFIED', 'REPORTED', 'UNKNOWN', 'INTERPRETATION', 'CREATIVE IDEA'];

function extractText(response) {
  if (typeof response.output_text === 'string' && response.output_text.length) return response.output_text;
  let text = '';
  for (const item of response.output || []) {
    if (item.type !== 'message') continue;
    for (const part of item.content || []) if (part.type === 'output_text') text += part.text;
  }
  return text;
}

function extractCitations(response) {
  const seen = new Map();
  for (const item of response.output || []) {
    if (item.type !== 'message') continue;
    for (const part of item.content || []) {
      for (const a of part.annotations || []) {
        if (a.type === 'url_citation' && a.url && !seen.has(a.url)) seen.set(a.url, { url: a.url, title: a.title || '' });
      }
    }
  }
  return [...seen.values()];
}

function countSearches(response) {
  return (response.output || []).filter((o) => o.type === 'web_search_call').length;
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Be tolerant of stray prose around the JSON.
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try { return JSON.parse(text.slice(start, end + 1)); } catch { /* fall through */ }
    }
    return null;
  }
}

/**
 * Ask the model for a JSON object matching `schema`.
 * @param {object} o
 * @param {string} o.name           schema name
 * @param {object} o.schema         strict JSON schema (use obj/str/arr helpers)
 * @param {string} o.instructions   system-level instructions (role definition)
 * @param {string} o.input          the user-turn content
 * @param {boolean} [o.webSearch]   enable the built-in web_search tool
 * @param {string} [o.model]
 * @param {'low'|'medium'|'high'} [o.reasoning]
 * @param {Array} [o.images]        optional array of data-URL strings to attach as images
 * @param {(e:object)=>void} [o.onEvent]  progress callback
 * @param {number} [o.timeoutMs]    per-call timeout (defaults to the configured LLM timeout)
 */
export async function askJSON(o) {
  const model = o.model || config.model;
  const content = [{ type: 'input_text', text: o.input }];
  for (const url of o.images || []) content.push({ type: 'input_image', image_url: url, detail: 'low' });

  const request = {
    model,
    instructions: o.instructions,
    input: [{ role: 'user', content }],
    text: { format: { type: 'json_schema', name: o.name, strict: true, schema: o.schema } },
  };
  if (o.reasoning) request.reasoning = { effort: o.reasoning };
  if (o.webSearch) {
    request.tools = [{ type: 'web_search', user_location: { type: 'approximate', country: 'IN', city: 'Kochi', region: 'Kerala' } }];
    request.tool_choice = 'auto';
  }

  const started = Date.now();
  const st = als.getStore();
  let key = null;
  if (st) {
    key = `${o.name}#${(st.seq[o.name] = (st.seq[o.name] || 0) + 1)}`;
    if (st.completed[key]) { o.onEvent?.({ type: 'llm', name: o.name, ...st.completed[key].meta, citations: st.completed[key].meta.citations.length, cached: true }); return st.completed[key]; }
  }
  const response = st
    ? await createOrResume(request, key, st, o.onEvent)
    : await client.responses.create(request, o.timeoutMs ? { timeout: o.timeoutMs } : undefined);
  const text = extractText(response);
  let data = tryParse(text);

  if (!data) {
    // Rare: convert the free text into the schema with a light model.
    const fix = await client.responses.create({
      model: config.fastModel,
      instructions: 'Convert the following content into the requested JSON schema faithfully. Do not add facts.',
      input: text.slice(0, 60000),
      text: { format: { type: 'json_schema', name: o.name, strict: true, schema: o.schema } },
    });
    data = tryParse(extractText(fix));
    if (!data) throw new Error(`Model returned unparseable output for ${o.name}`);
  }

  const meta = {
    model,
    searches: countSearches(response),
    citations: extractCitations(response),
    ms: Date.now() - (st?.startedAt?.[key] || started),
    usage: response.usage ? { input: response.usage.input_tokens, output: response.usage.output_tokens } : null,
  };
  o.onEvent?.({ type: 'llm', name: o.name, ...meta, citations: meta.citations.length });
  if (st) {
    st.completed[key] = { data, meta };
    // Control message: the finished result travels to the browser now, so a later resume of this stage reuses it.
    o.onEvent?.({ type: 'llm_done', key, result: st.completed[key] });
  }
  return { data, meta };
}
