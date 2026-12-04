/**
 * OpenAI's Responses interface (1.5.110): what goes to POST /responses and what comes back, in this app's words.
 *
 * Why: OpenAI's models after gpt-4o / gpt-4.1 take tool calls only through this interface (its guides, read
 * 2026-12-04: "Chat Completions does not support function calling with" the newer ones), and the three older
 * names are served until 2027-01-14. Everything else in the app keeps one shape - the list of messages a chat
 * completion takes ({role, content, tool_calls, tool_call_id}) and the answer {content, toolCalls,
 * finishReason, usage} - and this module turns the one into the other. No network here: model.mjs sends.
 *
 * The differences that matter:
 *   - a conversation is a list of ITEMS: messages, function_call, function_call_output, reasoning
 *   - a tool is flat ({type, name, description, parameters}), not wrapped in {function: {...}}
 *   - the room for an answer is max_output_tokens (thinking counts in it), thinking less is reasoning.effort
 *   - a thinking model hands back reasoning items, and wants them again with the tool results that follow:
 *     the items of an answer are kept on the assistant message (response_items) and sent back as they came
 *   - nothing is kept at OpenAI (store: false): the whole conversation goes each time, as with chat
 *   - a stream is a run of typed events ({type: "response.output_text.delta", ...}), with no [DONE] at the end
 */

/** The address of OpenAI itself: there the Responses interface is spoken from the first request. */
export function officialOpenAi(baseUrl) {
  try { return new URL(String(baseUrl || '')).hostname.toLowerCase() === 'api.openai.com'; } catch { return false; }
}

/**
 * A chat-completions refusal that sends the model to this interface ("This model is only supported in
 * v1/responses...", "...use the Responses API"): worth asking again there.
 */
export function wantsResponses(err) {
  const m = String(err?.message || err || '');
  return /^model HTTP (400|404)\b/.test(m) && /\bresponses\b/i.test(m);
}

/** The older names that are not thinking models: they take a temperature and hand back no reasoning. */
export function plainOpenAiModel(model) {
  return /^(gpt-4|gpt-3\.5|chatgpt-4o)/i.test(String(model || '').trim());
}

/** Tools as chat completions takes them -> as Responses takes them. Never strict: the app's schemas leave fields optional. */
export function responsesTools(tools) {
  return (Array.isArray(tools) ? tools : []).map((t) => {
    const f = t?.function || t || {};
    return { type: 'function', name: String(f.name || ''), description: String(f.description || ''), parameters: f.parameters || { type: 'object', properties: {} }, strict: false };
  }).filter((t) => t.name);
}

/** The items of an answer that go back as they came: only when every piece of thinking among them can be read again. */
function replayable(items) {
  return Array.isArray(items) && items.length > 0
    && items.every((it) => it && typeof it === 'object' && ['reasoning', 'message', 'function_call'].includes(it.type))
    && items.every((it) => it.type !== 'reasoning' || (typeof it.encrypted_content === 'string' && it.encrypted_content));
}

/**
 * The app's messages -> the items of a Responses request.
 *   replay  send an answer's own items back as they came (reasoning included) where the message kept them
 * -> { input, replayed } - replayed: at least one answer went back that way
 */
export function responsesInput(messages, { replay = true } = {}) {
  const input = [];
  let replayed = false;
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: String(m.tool_call_id || ''), output: String(m.content ?? '') });
      continue;
    }
    if (m.role === 'assistant') {
      const calls = (Array.isArray(m.tool_calls) ? m.tool_calls : []).map((c) => ({
        type: 'function_call', call_id: String(c.id || ''), name: String(c.function?.name || ''),
        arguments: typeof c.function?.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function?.arguments ?? {}),
      })).filter((c) => c.call_id && c.name);
      if (replay && replayable(m.response_items)) {
        // As they came, in their order. A call the turn did not keep (it has no result to follow) is left out,
        // and one the items do not hold is added: every call here has its result further down, and only those.
        const kept = new Set(calls.map((c) => c.call_id));
        const there = new Set();
        for (const it of m.response_items) {
          if (it.type === 'function_call') { if (!kept.has(String(it.call_id || ''))) continue; there.add(String(it.call_id)); }
          input.push(it);
        }
        for (const c of calls) if (!there.has(c.call_id)) input.push(c);
        replayed = true;
        continue;
      }
      const text = typeof m.content === 'string' ? m.content : '';
      if (text) input.push({ role: 'assistant', content: text });
      input.push(...calls);
      continue;
    }
    const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');
    // Standing instructions are a developer message here (its guide for moving from chat completions).
    input.push({ role: m.role === 'system' ? 'developer' : 'user', content: text });
  }
  return { input, replayed };
}

/** What Responses counts -> the names the rest of the app reads (those of chat completions). */
export function responsesUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const prompt = Number(usage.input_tokens) || 0;
  const completion = Number(usage.output_tokens) || 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: Number(usage.total_tokens) || prompt + completion,
    prompt_tokens_details: { cached_tokens: Number(usage.input_tokens_details?.cached_tokens) || 0 },
    completion_tokens_details: { reasoning_tokens: Number(usage.output_tokens_details?.reasoning_tokens) || 0 },
  };
}

/**
 * A response object -> the answer in this app's words. `calls` carry their arguments as the text that came
 * (model.mjs reads it, and says so when it was cut off); `items` are what goes back with the next request.
 */
export function readResponse(response) {
  const output = Array.isArray(response?.output) ? response.output : [];
  let content = '';
  let refusal = '';
  let reasoning = '';
  const calls = [];
  for (const it of output) {
    if (!it || typeof it !== 'object') continue;
    if (it.type === 'message') {
      for (const part of Array.isArray(it.content) ? it.content : []) {
        if (part?.type === 'output_text' && typeof part.text === 'string') content += part.text;
        else if (part?.type === 'refusal' && typeof part.refusal === 'string') refusal += part.refusal;
      }
    } else if (it.type === 'function_call') {
      calls.push({ id: String(it.call_id || it.id || ''), name: String(it.name || ''), arguments: typeof it.arguments === 'string' ? it.arguments : JSON.stringify(it.arguments ?? {}) });
    } else if (it.type === 'reasoning') {
      for (const part of [...(Array.isArray(it.summary) ? it.summary : []), ...(Array.isArray(it.content) ? it.content : [])]) {
        if (typeof part?.text === 'string' && part.text) reasoning += (reasoning ? '\n' : '') + part.text;
      }
    }
  }
  const why = response?.incomplete_details?.reason || '';
  const finishReason = response?.status === 'incomplete' || why
    ? (why === 'max_output_tokens' ? 'length' : why || 'length')
    : calls.length ? 'tool_calls' : 'stop';
  return {
    content: content || refusal,
    calls,
    reasoning,
    finishReason,
    usage: responsesUsage(response?.usage),
    items: output.filter((it) => it && ['reasoning', 'message', 'function_call'].includes(it.type)),
  };
}

/** What a failed response says, or '' when it did not fail. */
export function responseFailure(response) {
  if (response?.status !== 'failed' && !response?.error) return '';
  const e = response.error || {};
  return String(e.message || e.code || 'the response failed');
}

/**
 * A stream of Responses events, read one at a time.
 *   event(json) -> { text, work }: text to show now; work: a piece of the answer arrived (thinking counts) -
 *                  the events that only say a response was made or is under way are not one
 *   result()    -> what readResponse gives, from the finished response when the stream carried it and from
 *                  the items as they were finished when it did not
 * A stream that says it failed throws, as a line of chat completions with an error in it does.
 */
export function responseStream() {
  const items = new Map();
  let text = '';
  let final = null;
  return {
    event(json) {
      const type = String(json?.type || '');
      if (type === 'error' || (!type && json?.error)) {
        throw new Error(`model stream error: ${json.message || json.error?.message || JSON.stringify(json.error || json).slice(0, 300)}`);
      }
      if (type === 'response.failed') throw new Error(`model stream error: ${responseFailure({ status: 'failed', error: json.response?.error }) }`);
      if (type === 'response.output_text.delta') {
        const piece = typeof json.delta === 'string' ? json.delta : '';
        text += piece;
        return { text: piece, work: true };
      }
      if (type === 'response.output_item.done' && json.item) {
        items.set(Number.isInteger(json.output_index) ? json.output_index : items.size, json.item);
        return { text: '', work: true };
      }
      if (type === 'response.completed' || type === 'response.incomplete') {
        if (json.response && typeof json.response === 'object') final = json.response;
        return { text: '', work: true };
      }
      return { text: '', work: type === 'response.output_item.added' || /\.delta$/.test(type) };
    },
    result() {
      const collected = [...items.entries()].sort((a, b) => a[0] - b[0]).map(([, it]) => it);
      const whole = final && Array.isArray(final.output) && final.output.length ? final : { ...(final || {}), output: collected };
      const out = readResponse(whole);
      if (!out.content && text) out.content = text;
      return out;
    },
  };
}

/**
 * A 400 from /responses: change the request to what the model takes and say whether it is worth sending
 * again (the same idea as adaptBody for chat completions). What a model refused once is remembered on `cfg`.
 *   state.plainInput  a function giving the conversation without the answers' own items, or null when none
 *                     went back that way; used once
 */
export function adaptResponses(cfg, body, detail, state = {}) {
  const said = String(detail || '');
  // The room for the answer is another matter: the caller asks again with less (withOutputFallback).
  if (/max_output_tokens/i.test(said)) return false;
  if (body.temperature !== undefined && /temperature/i.test(said)) {
    delete body.temperature;
    cfg.noTemperature = true;
    return true;
  }
  if (body.include !== undefined && /include|encrypted/i.test(said)) {
    delete body.include;
    cfg.noInclude = true;
    return true;
  }
  if (body.reasoning !== undefined && /effort/i.test(said)) {
    delete body.reasoning;
    cfg.noEffort = true;
    return true;
  }
  // The answers' own items, sent back as they came, are a help and never a reason for an answer not to come.
  if (typeof state.plainInput === 'function') {
    body.input = state.plainInput();
    state.plainInput = null;
    if (/reasoning|encrypted|item/i.test(said)) cfg.noReplay = true;
    return true;
  }
  if (body.reasoning !== undefined) {
    delete body.reasoning;
    return true;
  }
  return false;
}
