// Searching what was said (1.5.84).
//
// The search box found bots and groups by name, job and last message. What was said three weeks ago -
// 「那个基线数字是多少」「上次封面怎么定的」 - could only be found by scrolling up chat by chat. Now the same box
// also looks through every chat on this machine and, asked through /api/peers/search, on the others.
//
// What is searched: what the human and the bots said (kind user / assistant) in a bot's chat and in a group.
// Steps (tool calls, their output) are not: they hold file contents and page dumps, and a hit there cannot
// be shown in the chat anyway. Nothing is indexed or copied: the logs are read where they are, newest first.
//
//   termsOf(q)                 -> ['基线', 'x']         the words that must all be there
//   snippetOf(text, terms)     -> '…前后各一段…'        one line around the first of them
//   searchLog(file, terms, o)  -> [{ts, role, from, snippet, back}]   back: lines from the end, for opening it
//   searchChats({q, bots, groups, sessionFile, groupFile}) -> {hits: [...], more}

import fsp from 'node:fs/promises';

export const SEARCH_MIN_CHARS = 2;
export const SEARCH_PER_CHAT = 4;
export const SEARCH_MAX_HITS = 60;
const MAX_TERMS = 6;
const SNIPPET_BEFORE = 24;
const SNIPPET_AFTER = 72;

/** The words of a query: split on spaces, lower case, at most six; [] when there is too little to look for. */
export function termsOf(q) {
  const terms = [...new Set(String(q || '').toLowerCase().split(/\s+/).map((t) => t.trim()).filter(Boolean))].slice(0, MAX_TERMS);
  return terms.join('').length >= SEARCH_MIN_CHARS ? terms : [];
}

/** One line of the text around the first word found, with … where it was cut. */
export function snippetOf(text, terms) {
  // As it reads in the chat: without the marks of bold, code and headings.
  const flat = String(text || '').replace(/\*\*|`+|^#{1,6}\s+/gm, '').replace(/\s+/g, ' ').trim();
  const low = flat.toLowerCase();
  let at = -1;
  for (const t of terms) { const i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) at = 0;
  const from = Math.max(0, at - SNIPPET_BEFORE);
  const to = Math.min(flat.length, at + SNIPPET_AFTER);
  return `${from > 0 ? '…' : ''}${flat.slice(from, to)}${to < flat.length ? '…' : ''}`;
}

const said = (r) => (r?.kind === 'user' || r?.kind === 'assistant') && typeof r.text === 'string' && r.text;

/**
 * One chat's log, newest first. `back` is how many lines of the conversation the hit is from the end
 * (the chat is opened with that many lines, chatwindow.mjs counts the same way: everything but a step).
 */
export async function searchLog(file, terms, { perChat = SEARCH_PER_CHAT } = {}) {
  if (!terms.length) return [];
  let raw = '';
  try { raw = await fsp.readFile(file, 'utf8'); } catch { return []; }
  // A log with none of the first word in it is not parsed at all.
  if (!raw.toLowerCase().includes(terms[0])) return [];
  const lines = raw.split('\n');
  const hits = [];
  let back = 0;
  for (let i = lines.length - 1; i >= 0 && hits.length < perChat; i -= 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.kind !== 'tool') back += 1;
    if (!said(r) || r.system) continue;
    const low = r.text.toLowerCase();
    if (!terms.every((t) => low.includes(t))) continue;
    hits.push({ ts: r.ts || '', role: r.kind, from: r.from || '', snippet: snippetOf(r.text, terms), back });
  }
  return hits;
}

/**
 * Every chat on this machine. bots: [{id, name}], groups: [{id, name}]; sessionFile(id) / groupFile(id) give
 * the logs. -> {hits: [{kind:'bot'|'group', id, name, ts, role, from, snippet, back}], more}  newest first.
 */
export async function searchChats({ q, bots = [], groups = [], sessionFile, groupFile, limit = SEARCH_MAX_HITS } = {}) {
  const terms = termsOf(q);
  if (!terms.length) return { hits: [], more: false, terms };
  const all = [];
  for (const b of bots) for (const h of await searchLog(sessionFile(b.id), terms)) all.push({ kind: 'bot', id: b.id, name: b.name, ...h });
  for (const g of groups) for (const h of await searchLog(groupFile(g.id), terms)) all.push({ kind: 'group', id: g.id, name: g.name, ...h });
  all.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return { hits: all.slice(0, limit), more: all.length > limit, terms };
}
