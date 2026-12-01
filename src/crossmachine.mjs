// Working across the human's machines: asking a bot on another machine to do
// something (a hand-off, a turn in a group, a message from Feishu) with the
// files the request names carried over, and the files its answer names
// brought back. Workspaces are separate per machine, so without this every
// bot had to remember file_send / file_fetch by itself.
//
//   askPeerBot(peers, peer, {botId, text, handoff, workspaceDir})
//     -> {status, turnId, reply, sent:[{from,to}], fetched:[{from,to}]}
//   resolveRemoteMember(peers, "编剧@Ubuntu" | "bot-id@Ubuntu" | "编剧")
//     -> {id:"bot-id@Ubuntu", info:{botId, machine, name, role}} | null

import fsp from 'node:fs/promises';
import path from 'node:path';

import { readInside, saveInside } from './safefs.mjs';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const PATH_RE = /(?:^|[\s`'"(（「：:，,、；;])((?:[\w.\-一-鿿]+\/)+[\w.\-一-鿿]+\.[A-Za-z0-9]{1,6})(?=$|[\s`'")）」，。,;；:：、!！?？])/g;

/** Workspace-relative file paths a text names, in order, once each. */
export function pathsIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(PATH_RE)) {
    const rel = m[1].replace(/^\.\//, '').replace(/^workspace\//, '');
    if (!rel || rel.startsWith('/') || rel.includes('..') || out.includes(rel)) continue;
    out.push(rel);
  }
  return out;
}

const insideWorkspace = (workspaceDir, rel) => {
  const root = path.resolve(workspaceDir);
  const abs = path.resolve(root, rel);
  return abs.startsWith(root + path.sep) ? abs : null;
};

/** Upload the workspace files the text names to the peer. -> [{from, to}] */
export async function carryFilesOut(peers, peer, text, workspaceDir, { max = 8 } = {}) {
  const sent = [];
  if (!workspaceDir) return sent;
  for (const rel of pathsIn(text)) {
    if (sent.length >= max) break;
    const abs = insideWorkspace(workspaceDir, rel);
    if (!abs) continue;
    const st = await fsp.stat(abs).catch(() => null);
    if (!st?.isFile() || st.size > MAX_FILE_BYTES) continue;
    try {
      // Read through the checked open (1.5.60, the verifier F1): a link on the way does not send the data folder along.
      const bytes = await readInside(workspaceDir, abs);
      const out = await peers.json(peer, 'POST', '/api/uploads', { raw: bytes, headers: { 'x-file-name': encodeURIComponent(path.basename(abs)) }, timeoutMs: 120000 });
      if (out?.path) sent.push({ from: rel, to: out.path });
    } catch { /* that one stays behind; the bot can still file_send it */ }
  }
  return sent;
}

const CACHE_NAMES = new Set(['node_modules', '__pycache__', 'venv', '.venv', '.pytest_cache', '.mypy_cache']);

/**
 * The files a moved task takes along (1.2.167): the paths named (a folder
 * brings everything in it) and the workspace files its text names. Paths stay
 * workspace-relative so they mean the same thing on the other machine.
 * -> {files: [rel], missing: [rel], skipped: [rel]} (skipped: too big or over the cap)
 */
export async function filesForMove(workspaceDir, { paths = [], text = '', maxFiles = 300, maxBytes = 300 * 1024 * 1024 } = {}) {
  const files = [];
  const missing = [];
  const skipped = [];
  let total = 0;
  const add = async (rel, abs, st) => {
    if (files.includes(rel)) return;
    if (st.size > MAX_FILE_BYTES || files.length >= maxFiles || total + st.size > maxBytes) { skipped.push(rel); return; }
    total += st.size;
    files.push(rel);
  };
  const walk = async (rel, abs) => {
    const entries = await fsp.readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      // Caches and installed packages are rebuilt there, not carried (1.2.168).
      if (e.name.startsWith('.') || CACHE_NAMES.has(e.name) || /\.py[co]$/i.test(e.name)) continue;
      const childRel = `${rel}/${e.name}`;
      const childAbs = path.join(abs, e.name);
      if (e.isDirectory()) await walk(childRel, childAbs);
      else if (e.isFile()) await add(childRel, childAbs, await fsp.stat(childAbs));
    }
  };
  const wanted = [...(Array.isArray(paths) ? paths : []), ...pathsIn(text)].map((p) => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')).filter(Boolean);
  for (const rel of [...new Set(wanted)]) {
    const abs = insideWorkspace(workspaceDir, rel);
    if (!abs) continue;
    const st = await fsp.stat(abs).catch(() => null);
    if (!st) { missing.push(rel); continue; }
    if (st.isDirectory()) await walk(rel, abs);
    else if (st.isFile()) await add(rel, abs, st);
  }
  return { files, missing, skipped };
}

/** Send files to the same paths on the other machine. -> [{from, to, same?}] */
export async function sendFilesKeepingPaths(peers, peer, files, workspaceDir, { from = '' } = {}) {
  const sent = [];
  for (const rel of files) {
    const abs = insideWorkspace(workspaceDir, rel);
    if (!abs) continue;
    try {
      // Read through the checked open (1.5.60, the verifier F1): a link on the way does not send the data folder along.
      const bytes = await readInside(workspaceDir, abs);
      const out = await peers.json(peer, 'PUT', `/api/workspace/file?path=${encodeURIComponent(rel)}${from ? `&from=${encodeURIComponent(from)}` : ''}`, { raw: bytes, headers: { 'content-type': 'application/octet-stream' }, timeoutMs: 120000 });
      if (out?.path) sent.push({ from: rel, to: out.path, ...(out.same ? { same: true } : {}) });
    } catch { /* that one stays here; the task text still names it */ }
  }
  return sent;
}

/** What the bot over there is told about the files that came along. */
export function carriedNote(sent) {
  if (!sent.length) return '';
  return `\n\n（随这条消息带过来的文件，已经放在你这台机器的工作区里：\n${sent.map((f) => `- ${f.from} → ${f.to}`).join('\n')}\n上文写的是对方机器上的路径，请用箭头后面的路径。）`;
}

/**
 * Did the request ask for files back (1.5.67)? 「把稿子发我」「拿回来」「send me the file」, or a file_fetch. Then a file
 * the answer names comes back even when it was made before this turn.
 */
const ASKS_FOR_FILES = /(发|传|给|拿|取|拷|复制|带|送)(一?份|一下|过来|回来)?(给)?(我|过来|回来|到这|这边|这台)|把[^。！？\n]{0,40}(文件|稿|图|视频|表|报告|截图|文档)[^。！？\n]{0,10}(发|传|给|拿|取|拷|带)|\b(send|share|give|bring|copy)\b[^.!?\n]{0,30}\b(me|over|here|back)\b|file_fetch/i;
export function asksForFiles(text) {
  return ASKS_FOR_FILES.test(String(text || ''));
}

/**
 * Fetch the files the reply names from the peer into from-machines/<machine>/<day>/. -> [{from, to}]
 * `since` (1.5.67; the peer's own clock, its turn's start): only files changed in that turn come back - not one the
 * member names as context (11-24: an introduction named 口播稿.md and bank.md, and both were copied). A peer that
 * says nothing of times (older) keeps the old way. `asked`: paths the request named or asked for come back anyway.
 */
export async function bringFilesBack(peers, peer, reply, workspaceDir, { skip = [], max = 6, since = null, asked = [] } = {}) {
  const fetched = [];
  if (!workspaceDir) return fetched;
  const day = new Date().toISOString().slice(0, 10);
  const dir = path.posix.join('from-machines', String(peer.name).replace(/[\\/:*?"<>|]/g, '_'), day);
  for (const rel of pathsIn(reply)) {
    if (fetched.length >= max) break;
    // Pages are opened from that machine by the chat; what was just sent over is already here.
    if (skip.includes(rel) || /^pages\/[^/]+\.html$/.test(rel) || rel.startsWith('from-machines/')) continue;
    if (since != null && asked !== true && !asked.includes(rel)) {
      const st = await peers.json(peer, 'GET', `/api/workspace/stat?path=${encodeURIComponent(rel)}`, { timeoutMs: 15000 }).catch(() => null);
      // Changed before this turn began (a little slack for the clock's grain): named as context, stays there.
      if (st?.exists && Number.isFinite(st.mtimeMs) && st.mtimeMs < since - 2000) continue;
    }
    try {
      const res = await peers.call(peer, 'GET', `/api/workspace/file?path=${encodeURIComponent(rel)}`, { timeoutMs: 120000 });
      if (!res.ok) continue;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > MAX_FILE_BYTES) continue;
      const to = path.posix.join(dir, path.posix.basename(rel));
      // Folders made one level at a time and the file written through the checked open (1.5.60, the
      // verifier F1): from-machines/<machine>/<day> a link to the data folder writes nothing there.
      await saveInside(workspaceDir, path.join(workspaceDir, to), bytes);
      fetched.push({ from: rel, to });
    } catch { /* not a file there, or away: the path stays as written */ }
  }
  return fetched;
}

export function fetchedNote(fetched, machine) {
  if (!fetched.length) return '';
  return `\n\n（「${machine}」上的这些文件已经取回这台机器：${fetched.map((f) => `${f.from} → ${f.to}`).join('；')}）`;
}

/**
 * Run one turn of a bot on another machine and wait for its answer.
 * Files the text names go along; files the answer names come back - those it made or changed in this turn, or that
 * the request named or asked for (1.5.67). `bring: false`: nothing comes back (a group's introductions).
 * `askedText`: what was asked, when `text` carries more (a group's recent talk). `interrupted` (1.5.67): the
 * connection dropped while it worked and the turn did not finish there (that machine restarted, or stayed away).
 */
export async function askPeerBot(peers, peer, { botId, text, handoff, workspaceDir = '', signal = null, carry = true, bring = carry, askedText = text, timeoutMs = 30 * 60 * 1000, pollMs = 3000 } = {}) {
  const sent = carry ? await carryFilesOut(peers, peer, text, workspaceDir) : [];
  const started = await peers.json(peer, 'POST', `/api/bots/${encodeURIComponent(botId)}/message`, {
    body: { text: String(text || '') + carriedNote(sent), ...(handoff ? { handoff } : {}) },
    timeoutMs: 20000,
  });
  const deadline = Date.now() + timeoutMs;
  let lost = false;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    await new Promise((r) => setTimeout(r, pollMs));
    let msgs;
    try { msgs = await peers.json(peer, 'GET', `/api/bots/${encodeURIComponent(botId)}/messages?limit=60`, { timeoutMs: 15000, signal }); } catch { lost = true; continue; }
    const mine = (msgs.messages || msgs || []).filter((m) => m.turnId === started.turnId);
    const done = mine.find((m) => m.role === 'status');
    if (!done) continue;
    const reply = mine.filter((m) => m.role === 'assistant').map((m) => m.text).join('\n\n').trim() || done.summary || '';
    const since = Date.parse(done.startedAt || '');
    // Cut off there by a restart while out of reach (it says so; an older machine only marks the turn
    // needs_attention): nothing finished, nothing comes back.
    const interrupted = done.recovered === true || (lost && done.status === 'needs_attention');
    const fetched = bring && !interrupted ? await bringFilesBack(peers, peer, reply, workspaceDir, {
      skip: sent.map((f) => f.to), since: Number.isFinite(since) ? since : null, asked: asksForFiles(askedText) ? true : pathsIn(askedText),
    }) : [];
    // Stopped for the human there (1.5.66): a question, a takeover - older machines say nothing of it.
    const waiting = done.waitingFor ? { waitingFor: String(done.waitingFor), ...(done.waitingText ? { waitingText: String(done.waitingText).slice(0, 1000) } : {}) } : {};
    return { status: done.status || 'success', turnId: started.turnId, reply, sent, fetched, ...waiting, ...(interrupted ? { interrupted: true } : {}) };
  }
  throw Object.assign(new Error(`「${peer.name}」上的机器人 30 分钟还没做完`), { code: 'PEER_TIMEOUT', ...(lost ? { lost: true } : {}) });
}

/** A group member (or Feishu target) on another machine, from "name@machine", "id@machine" or a bare name. */
export async function resolveRemoteMember(peers, ref) {
  if (!peers) return null;
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const at = raw.lastIndexOf('@');
  const who = (at > 0 ? raw.slice(0, at) : raw).trim().toLowerCase();
  const where = at > 0 ? raw.slice(at + 1).trim().toLowerCase() : '';
  const hits = [];
  for (const m of await peers.rosters().catch(() => [])) {
    if (where && m.machine.toLowerCase() !== where) continue;
    for (const b of m.bots || []) {
      if (b.id.toLowerCase() === who || String(b.name).toLowerCase() === who) hits.push({ machine: m.machine, bot: b });
    }
  }
  // A bare name must be the only one of that name on the other machines.
  if (hits.length !== 1) return null;
  const { machine, bot } = hits[0];
  return { id: `${bot.id}@${machine}`, info: { botId: bot.id, machine, name: bot.name, role: bot.role || '' } };
}

export const isRemoteMember = (id) => String(id || '').includes('@');
