// Moving a bot to another of the human's machines (1.5.82).
//
// 12-01: the human told the main assistant to move two bots to a server. There was nothing to move a bot
// with, so it made two new bots of the same name there and had the old ones write a hand-over file. What
// arrived was an empty bot: no chat history, no routines, and the old ones stayed where they were. The human:
// 「为什么定时任务没有迁移过去，还有聊天记录为什么迁移过去也看不到」「这边也没有删除」.
//
// A move takes the bot as it is: its settings, its memory, its whole chat history, its routines (on or off
// as they were) and the files it made in the workspace, at the same paths. Then this machine's copy is put
// away the way a deleted bot is (kept in data/deleted-bots, nothing erased) and its routines here are removed,
// so nothing runs twice. If the other machine does not take it, nothing here has changed.
//
// What does not go, and is said: logins kept in this machine's browser, model keys (the other machine uses
// its own), programs installed here.
//
//   packBot(id, {routines, ownPaths})      -> pack   everything of the bot that is data
//   unpackBot(pack, {routines, createBot}) -> {bot, routines, messages, memoryFiles}   on the machine it arrives at
//   moveBot(id, peer, deps)                -> {machine, bot, messages, routines, files, skipped, notCarried}

import fsp from 'node:fs/promises';
import path from 'node:path';

import { P, readJson } from './store.mjs';
import { httpError } from './bots.mjs';
import { filesForMove, pathsIn, sendFilesKeepingPaths } from './crossmachine.mjs';

export const MOVE_FORMAT = 1;
/** What one request carries: settings, memory and chat history (files go one by one, beside it). */
export const MAX_PACK_BYTES = 48 * 1024 * 1024;
const MAX_MEMORY_FILES = 400;
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,60}$/i;
const safeId = (id) => String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
const AVATAR_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** The first version that takes a bot in. */
export const MOVE_SINCE = '1.5.82';
export function takesBots(version) {
  const n = (v) => String(v || '').split('.').map((x) => Number.parseInt(x, 10) || 0);
  const [a, b] = [n(version), n(MOVE_SINCE)];
  for (let i = 0; i < 3; i += 1) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]; }
  return true;
}

/** What a routine is, without what it did here (its runs, its next time). */
export function routineForMove(r) {
  return {
    name: String(r.name || ''), instruction: String(r.instruction || ''), schedule: String(r.schedule || ''),
    timezone: r.timezone || '', enabled: r.enabled !== false,
    ...(r.onlyChanges ? { onlyChanges: true } : {}), ...(r.pushFeishu ? { pushFeishu: true } : {}), ...(r.offPeak ? { offPeak: true } : {}),
  };
}

async function walkFiles(dir, rel = '', out = []) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walkFiles(path.join(dir, e.name), childRel, out);
    else if (e.isFile()) out.push(childRel);
  }
  return out;
}

/** Everything of the bot that is data. Throws PACK_TOO_BIG rather than leaving part of it behind. */
export async function packBot(id, { routines = [] } = {}) {
  const safe = safeId(id);
  const bot = await readJson(path.join(P.botsDir, `${safe}.json`), null);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${id}"`);
  const { primary: _primary, ...settings } = bot;

  const memory = [];
  const memoryDir = path.join(P.memoryDir, safe);
  for (const rel of (await walkFiles(memoryDir)).slice(0, MAX_MEMORY_FILES)) {
    memory.push({ path: rel, data: (await fsp.readFile(path.join(memoryDir, rel))).toString('base64') });
  }
  const session = await fsp.readFile(path.join(P.sessionsDir, `${safe}.jsonl`), 'utf8').catch(() => '');

  let avatar = null;
  for (const [ext, mime] of Object.entries(AVATAR_EXT)) {
    const bytes = await fsp.readFile(path.join(P.avatarsDir, `${safe}${ext}`)).catch(() => null);
    if (bytes) { avatar = { mime, data: bytes.toString('base64') }; break; }
  }

  const pack = { v: MOVE_FORMAT, bot: settings, memory, session, avatar, routines: routines.filter((r) => r.botId === id).map(routineForMove) };
  const size = Buffer.byteLength(JSON.stringify(pack));
  if (size > MAX_PACK_BYTES) throw httpError(413, 'PACK_TOO_BIG', `这个助手的记忆和聊天记录有 ${Math.ceil(size / 1024 / 1024)} MB，超过一次能搬的 ${MAX_PACK_BYTES / 1024 / 1024} MB`);
  return pack;
}

/** How many records a chat history holds in all: what was said and every step that was taken. */
export function recordsIn(session) {
  return String(session || '').split('\n').filter((line) => line.trim()).length;
}

/** How many messages a chat history holds (the lines a person would see: theirs and the bot's). */
export function messagesIn(session) {
  let n = 0;
  for (const line of String(session || '').split('\n')) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); if (r.role === 'user' || r.role === 'assistant' || r.kind === 'user' || r.kind === 'assistant') n += 1; } catch { /* a broken line */ }
  }
  return n;
}

/** A pack as it may be taken in: its shape checked, every path inside the bot's own memory folder. */
export function checkPack(pack) {
  if (!pack || pack.v !== MOVE_FORMAT || !pack.bot || typeof pack.bot !== 'object') throw httpError(400, 'PACK_INVALID', '这不是一个搬过来的助手');
  const id = String(pack.bot.id || '');
  if (!ID_RE.test(id)) throw httpError(400, 'PACK_INVALID', '搬过来的助手没有可用的 id');
  if (!String(pack.bot.name || '').trim()) throw httpError(400, 'PACK_INVALID', '搬过来的助手没有名字');
  const memory = [];
  for (const m of Array.isArray(pack.memory) ? pack.memory.slice(0, MAX_MEMORY_FILES) : []) {
    const rel = String(m?.path || '').replace(/\\/g, '/');
    if (!rel || rel.startsWith('/') || /^[a-z]:/i.test(rel) || rel.split('/').some((s) => !s || s === '.' || s === '..')) throw httpError(400, 'PACK_INVALID', '搬过来的记忆里有一个放不进记忆文件夹的路径');
    memory.push({ path: rel, data: String(m.data || '') });
  }
  const avatar = pack.avatar && Object.values(AVATAR_EXT).includes(pack.avatar.mime) ? { mime: pack.avatar.mime, data: String(pack.avatar.data || '') } : null;
  const routines = (Array.isArray(pack.routines) ? pack.routines : []).filter((r) => r && String(r.instruction || '').trim()).slice(0, 200).map(routineForMove);
  return { id, bot: { ...pack.bot, id, primary: false }, memory, session: typeof pack.session === 'string' ? pack.session : '', avatar, routines };
}

/**
 * Take a bot in. Either all of it is here afterwards or none of it: what was written is taken away again
 * when a later step fails. `deps`: createBot, deleteBot, saveAvatar (bots.mjs), routines (the RoutineStore).
 */
export async function unpackBot(rawPack, { createBot, deleteBot, saveAvatar, routines } = {}) {
  const pack = checkPack(rawPack);
  const safe = safeId(pack.id);
  const memoryDir = path.join(P.memoryDir, safe);
  const sessionFile = path.join(P.sessionsDir, `${safe}.jsonl`);
  // createBot refuses an id or a name that is taken, and puts away what an older bot of that id left.
  const bot = await createBot({ ...pack.bot, id: pack.id });
  const made = [];
  try {
    for (const m of pack.memory) {
      const file = path.join(memoryDir, m.path);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, Buffer.from(m.data, 'base64'));
    }
    if (pack.session) { await fsp.mkdir(P.sessionsDir, { recursive: true }); await fsp.writeFile(sessionFile, pack.session); }
    if (pack.avatar && saveAvatar) await saveAvatar(pack.id, Buffer.from(pack.avatar.data, 'base64'), pack.avatar.mime).catch(() => {});
    for (const r of pack.routines) made.push(await routines.create({ ...r, botId: pack.id }));
  } catch (err) {
    for (const r of made) await routines.remove(r.id).catch(() => {});
    await fsp.rm(memoryDir, { recursive: true, force: true }).catch(() => {});
    await fsp.rm(sessionFile, { force: true }).catch(() => {});
    await deleteBot(pack.id).catch(() => {});
    throw err;
  }
  return { bot, routines: made.length, messages: messagesIn(pack.session), memoryFiles: pack.memory.length };
}

/** What a move never takes, in the human's words. */
export const NOT_CARRIED = [
  '浏览器里的登录状态：要用到的网站，在那台机器上重新登录一次',
  '模型密钥：用那台机器自己的；那边没配这个助手用的模型时，它用那边的默认模型',
  '这台机器上装的软件：那边没有的要另装',
];

/**
 * Move bot `id` to `peer`. `deps`:
 *   getBot, primaryBotId, activeTurns() -> [{botId}], routines (RoutineStore), removeBot(id) (what 删除 does),
 *   peers ({json}), workspaceDir, ownPaths(id) -> [rel], selfName, call(method, path, opts) -> json at the peer
 */
export async function moveBot(id, peer, deps) {
  const { getBot, primaryBotId, activeTurns, routines, removeBot, peers, workspaceDir, ownPaths = async () => [], selfName = '', call, moveSeats = async () => [] } = deps;
  const bot = await getBot(id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', '没有这个助手');
  if (bot.primary || primaryBotId === id) throw httpError(400, 'BOT_PRIMARY_PROTECTED', `「${bot.name}」是这台机器的主助理，不能搬走：每台机器都要留一个`);
  if ((activeTurns() || []).some((t) => t.botId === id)) throw httpError(409, 'BOT_BUSY', `「${bot.name}」正在干活，等它做完再搬`);

  let health;
  try { health = await call('GET', '/api/health'); } catch (err) { throw httpError(502, 'PEER_UNREACHABLE', `「${peer.name}」现在连不上，没有搬`); }
  if (!takesBots(health?.version)) throw httpError(409, 'PEER_TOO_OLD', `「${peer.name}」是 ${health?.version || '旧版本'}，要先更新到 ${MOVE_SINCE} 才能接收助手`);

  const mine = routines.list().filter((r) => r.botId === id);
  const pack = await packBot(id, { routines: mine });
  // Ask first whether it can come at all: nothing is switched off or sent for a move that will be refused.
  await call('POST', '/api/bots/arrive', { body: { check: true, pack: { v: pack.v, bot: { id: pack.bot.id, name: pack.bot.name } } } });

  const memoryText = pack.memory.map((m) => { try { return Buffer.from(m.data, 'base64').toString('utf8'); } catch { return ''; } }).join('\n');
  const wanted = await filesForMove(workspaceDir, { paths: [...(await ownPaths(id)), ...pathsIn(memoryText)] });

  // From here on its routines are off on this machine: no run starts in the middle, and none runs twice.
  const wasOn = mine.filter((r) => r.enabled);
  for (const r of wasOn) await routines.update(r.id, { enabled: false });
  const backOn = async () => { for (const r of wasOn) await routines.update(r.id, { enabled: true }).catch(() => {}); };

  let sent = [];
  let arrived;
  try {
    sent = await sendFilesKeepingPaths(peers, peer, wanted.files, workspaceDir, { from: selfName });
    arrived = await call('POST', '/api/bots/arrive', { body: { pack }, timeoutMs: 120000 });
  } catch (err) {
    await backOn();
    throw err;
  }

  for (const r of mine) await routines.remove(r.id).catch(() => {});
  // Its seats first: what removeBot does to a group (the member taken out) then finds nothing to do.
  const seats = await moveSeats(id, `${id}@${peer.name}`).catch(() => []);
  await removeBot(id);
  const sentPaths = new Set(sent.map((s) => s.from));
  return {
    machine: peer.name,
    bot: { id: arrived?.bot?.id || id, name: bot.name },
    messages: arrived?.messages ?? messagesIn(pack.session),
    records: recordsIn(pack.session),
    groups: seats.map((g) => g.name),
    memoryFiles: pack.memory.length,
    routines: arrived?.routines ?? pack.routines.length,
    files: sent.length,
    skipped: [...wanted.skipped, ...wanted.files.filter((f) => !sentPaths.has(f))],
    notCarried: NOT_CARRIED,
  };
}

/** One line a person reads after a move. */
export function moveSummary(r) {
  // 12-01: 「聊天记录 154 条」 for a history of 1 038 records read as most of it lost. Both are said.
  const parts = [r.records > r.messages ? `聊天记录全部 ${r.records} 条（其中对话 ${r.messages} 条，其余是操作记录）` : `聊天记录 ${r.messages} 条`, `定时任务 ${r.routines} 条`, `文件 ${r.files} 个`];
  const seats = (r.groups || []).length ? `它在群「${r.groups.join('」「')}」里的位置还在，以后从那台机器上答话。` : '';
  return `「${r.bot.name}」已经搬到「${r.machine}」：${parts.join('、')}。${r.skipped.length ? `有 ${r.skipped.length} 个文件没带过去（太大或没传成）：${r.skipped.slice(0, 5).join('、')}${r.skipped.length > 5 ? ' 等' : ''}。` : ''}${seats}这台机器上的已经收起来，它的定时任务改在那边跑。`;
}
