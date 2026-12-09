// Thin wrapper over the OpenAI Responses API.
// - askJSON: structured output (strict JSON schema), optionally with the built-in web_search tool.
// - Collects url_citation annotations so every research step returns the sources it actually read.
import OpenAI from 'openai';
import { config } from './config.js';
import { netFetch } from './net.js';

const client = new OpenAI({ timeout: 10 * 60 * 1000, maxRetries: 2, fetch: netFetch });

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
  const response = await client.responses.create(request);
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
    ms: Date.now() - started,
    usage: response.usage ? { input: response.usage.input_tokens, output: response.usage.output_tokens } : null,
  };
  o.onEvent?.({ type: 'llm', name: o.name, ...meta, citations: meta.citations.length });
  return { data, meta };
}
