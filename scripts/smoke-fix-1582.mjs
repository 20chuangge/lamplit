// 1.5.82: a bot moves to another of the human's machines with everything it has.
// 12-01: asked to move two bots to a server, the main assistant made new bots of the same name there and had
// the old ones write a hand-over file. The human: 「为什么定时任务没有迁移过去，还有聊天记录为什么迁移过去也看不到」
// 「这边也没有删除」. Called from smoke.mjs as a stage.
import fsSync from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export async function fix1582Checks({ check, readText, base, keyDir }) {
  const M = await import('../src/botmove.mjs');
  const B = await import('../src/bots.mjs');
  const { P } = await import('../src/store.mjs');
  const tools = await readText('../src/tools.mjs');
  const botsSrc = await readText('../src/bots.mjs');
  const abilities = await readText('../src/abilities.mjs');
  const page = await readText('../public/app/main/04-bots.js');
  const index = await readText('../public/index.html');

  // --- what a pack may be -----------------------------------------------------------------------------
  const bad = (pack) => { try { M.checkPack(pack); return 'taken'; } catch (err) { return err.code; } };
  const okPack = { v: 1, bot: { id: 'mv82-x', name: '搬家甲' }, memory: [{ path: 'MEMORY.md', data: '' }], session: '', routines: [] };
  check('MOVE82-1 what arrives is checked before anything is written: a pack of another format, a bot with no usable id or no name, and a memory path that leaves the bot\'s own memory folder (.., an absolute path, a drive letter) are refused; a routine comes without what it did on the old machine (its runs, its next time); a machine older than 1.5.82 is not asked to take a bot',
    bad(okPack) === 'taken' && bad({ ...okPack, v: 2 }) === 'PACK_INVALID' && bad({ ...okPack, bot: { id: '../x', name: 'a' } }) === 'PACK_INVALID'
    && bad({ ...okPack, bot: { id: 'ok', name: ' ' } }) === 'PACK_INVALID'
    && ['../a.md', '/etc/a', 'C:/a', 'a/../../b', 'a//b'].every((p) => bad({ ...okPack, memory: [{ path: p, data: '' }] }) === 'PACK_INVALID')
    && JSON.stringify(M.routineForMove({ id: 'rt_1', name: 'n', instruction: 'i', schedule: '0 8 * * *', timezone: 'Asia/Shanghai', enabled: false, runs: [1], nextRun: 'x', lastRun: 'y', offPeak: true }))
      === JSON.stringify({ name: 'n', instruction: 'i', schedule: '0 8 * * *', timezone: 'Asia/Shanghai', enabled: false, offPeak: true })
    && M.takesBots('1.5.82') && M.takesBots('1.6.0') && M.takesBots('2.0.0') && !M.takesBots('1.5.81') && !M.takesBots('') && !M.takesBots(undefined),
    JSON.stringify([bad(okPack), bad({ ...okPack, v: 2 })]));

  // --- a bot with a memory, a history, routines and a file of its own ------------------------------
  const id = 'mv82-bot';
  const cleanup = async () => {
    await B.deleteBot(id).catch(() => {});
    await fsp.rm(path.join(P.memoryDir, id), { recursive: true, force: true }).catch(() => {});
    await fsp.rm(path.join(P.sessionsDir, `${id}.jsonl`), { force: true }).catch(() => {});
    await fsp.rm(path.join(P.workspaceDir, 'mv82'), { recursive: true, force: true }).catch(() => {});
  };
  await cleanup();
  const history = [
    { ts: '2026-12-01T00:00:00.000Z', kind: 'user', text: '每天 8 点出一份草稿' },
    { ts: '2026-12-01T00:00:01.000Z', kind: 'tool', name: 'fs_write', args: { path: 'mv82/notes.md' }, ok: true },
    { ts: '2026-12-01T00:00:02.000Z', kind: 'assistant', text: '好，草稿放在 mv82/notes.md' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n';
  const seed = async () => {
    await B.createBot({ id, name: '搬家乙', role: '出草稿', persona: '只出草稿，不发布', tools: ['fs_read', 'fs_write'] });
    await fsp.mkdir(path.join(P.memoryDir, id, 'notes'), { recursive: true });
    await fsp.writeFile(path.join(P.memoryDir, id, 'MEMORY.md'), '账号基线在 mv82/notes.md\n');
    await fsp.writeFile(path.join(P.memoryDir, id, 'notes', 'pitfalls.md'), '八条踩过的坑\n');
    await fsp.mkdir(P.sessionsDir, { recursive: true });
    await fsp.writeFile(path.join(P.sessionsDir, `${id}.jsonl`), history);
    await fsp.mkdir(path.join(P.workspaceDir, 'mv82'), { recursive: true });
    await fsp.writeFile(path.join(P.workspaceDir, 'mv82', 'notes.md'), '基线\n');
  };
  const fakeRoutines = () => {
    let list = [
      { id: 'rt_a', botId: id, name: '发帖草稿', instruction: '出一份草稿', schedule: '30 8 * * *', timezone: 'Asia/Shanghai', enabled: true, runs: [{ id: 'r' }] },
      { id: 'rt_b', botId: id, name: '周快照', instruction: '记一次数据', schedule: '0 10 * * 1', timezone: 'Asia/Shanghai', enabled: false },
      { id: 'rt_c', botId: 'someone-else', name: '别人的', instruction: 'x', schedule: '0 9 * * *', enabled: true },
    ];
    return {
      list: () => list,
      update: async (rid, patch) => { list = list.map((r) => (r.id === rid ? { ...r, ...patch } : r)); },
      remove: async (rid) => { list = list.filter((r) => r.id !== rid); },
      create: async (input) => { if (!String(input.instruction || '').trim() || input.schedule === 'never') throw Object.assign(new Error('bad routine'), { code: 'ROUTINE_INVALID' }); const r = { id: `rt_new${list.length}`, ...input }; list.push(r); return r; },
    };
  };
  const peer = { name: '远处的服务器' };
  const depsFor = ({ routines, version = '1.5.82', arrive = null, busy = false, primaryBotId = 'chief', asked, removed, puts }) => ({
    getBot: B.getBot,
    primaryBotId,
    activeTurns: () => (busy ? [{ botId: id }] : []),
    routines,
    removeBot: async (botId) => { removed.push(botId); await B.deleteBot(botId); },
    peers: { json: async (_p, method, p) => { puts.push(decodeURIComponent(/path=([^&]+)/.exec(p)?.[1] || '')); return { path: decodeURIComponent(/path=([^&]+)/.exec(p)?.[1] || '') }; } },
    workspaceDir: P.workspaceDir,
    ownPaths: async () => ['mv82'],
    selfName: '这台电脑',
    call: async (method, p, opts = {}) => {
      asked.push(`${method} ${p}${opts.body?.check ? ' check' : ''}`);
      if (p === '/api/health') return { version };
      if (opts.body?.check) return { ok: true };
      if (arrive) return arrive(opts.body.pack);
      return { bot: { id }, routines: opts.body.pack.routines.length, messages: M.messagesIn(opts.body.pack.session), memoryFiles: opts.body.pack.memory.length };
    },
  });
  const tryMove = (deps, botId = id) => M.moveBot(botId, peer, deps).then((r) => ({ ok: r }), (err) => ({ code: err.code, message: err.message }));

  // refused before anything changes
  await seed();
  const refusals = [];
  for (const o of [{ busy: true }, { version: '1.5.81' }, { primaryBotId: id }]) {
    const routines = fakeRoutines();
    const asked = []; const removed = []; const puts = [];
    const out = await tryMove(depsFor({ routines, asked, removed, puts, ...o }));
    refusals.push({ code: out.code, on: routines.list().filter((r) => r.enabled).length, left: routines.list().length, removed: removed.length, puts: puts.length, arrived: asked.filter((a) => a.includes('arrive')).length, here: Boolean(await B.getBot(id)) });
  }
  check('MOVE82-2 a move that cannot happen changes nothing: a bot in the middle of a task, a machine that is still on an older version and a machine\'s main assistant are each refused in words, before a routine is switched off, a file is sent or the other machine is asked to take anything',
    refusals.map((r) => r.code).join() === 'BOT_BUSY,PEER_TOO_OLD,BOT_PRIMARY_PROTECTED'
    && refusals.every((r) => r.on === 2 && r.left === 3 && r.removed === 0 && r.puts === 0 && r.arrived === 0 && r.here), JSON.stringify(refusals));

  // the other machine does not take it
  {
    const routines = fakeRoutines();
    const asked = []; const removed = []; const puts = [];
    const during = [];
    const out = await tryMove(depsFor({ routines, asked, removed, puts, arrive: async () => { during.push(routines.list().filter((r) => r.botId === id && r.enabled).length); throw Object.assign(new Error('disk full'), { code: 'PEER_ERROR' }); } }));
    check('MOVE82-3 when the other machine does not take the bot, this machine is as it was: its routines were off while it was on the way (none starts in the middle, none runs on both), and the ones that were on are on again; the bot, its memory and its history are still here',
      out.code === 'PEER_ERROR' && during.join() === '0' && routines.list().filter((r) => r.botId === id).map((r) => r.enabled).join() === 'true,false'
      && removed.length === 0 && Boolean(await B.getBot(id)) && fsSync.existsSync(path.join(P.sessionsDir, `${id}.jsonl`)) && fsSync.existsSync(path.join(P.memoryDir, id, 'MEMORY.md')),
      JSON.stringify({ out, during, list: routines.list() }));
  }

  // it goes
  let carried = null;
  {
    const routines = fakeRoutines();
    const asked = []; const removed = []; const puts = [];
    const out = await tryMove(depsFor({ routines, asked, removed, puts, arrive: async (pack) => { carried = JSON.parse(JSON.stringify(pack)); return { bot: { id }, routines: pack.routines.length, messages: M.messagesIn(pack.session), memoryFiles: pack.memory.length }; } }));
    const r = out.ok || {};
    check('MOVE82-4 a bot moves with what it has: the other machine is asked its version and whether the bot can come before anything is sent, then the files the bot made go to the same paths and one pack carries its settings, every memory file, the whole chat history and its routines as they were (on or off); after that its routines here are gone, another bot\'s routine is not touched, and the bot here is put away the way a deleted one is - history and memory kept in the archive, not erased; the answer says how much went and what a move never takes',
      asked.join(' | ') === 'GET /api/health | POST /api/bots/arrive check | POST /api/bots/arrive'
      && puts.join() === 'mv82/notes.md' && r.files === 1 && r.messages === 2 && r.routines === 2 && r.memoryFiles === 2 && r.skipped?.length === 0 && r.machine === peer.name
      && carried?.bot?.id === id && carried.bot.persona === '只出草稿，不发布' && carried.bot.primary === undefined && carried.session === history
      && carried.memory.map((m) => m.path).sort().join() === 'MEMORY.md,notes/pitfalls.md'
      && carried.routines.map((x) => `${x.name}:${x.enabled}`).join() === '发帖草稿:true,周快照:false' && carried.routines.every((x) => !('runs' in x) && !('id' in x) && !('botId' in x))
      && routines.list().map((x) => x.id).join() === 'rt_c' && removed.join() === id && !(await B.getBot(id))
      && !fsSync.existsSync(path.join(P.sessionsDir, `${id}.jsonl`))
      && fsSync.readdirSync(path.join(P.dataDir, 'deleted-bots')).some((d) => d.startsWith(`${id}-`))
      && r.notCarried?.length === 3 && /登录/.test(r.notCarried[0]) && /搬到「远处的服务器」/.test(M.moveSummary(r)) && /聊天记录全部 3 条（其中对话 2 条，其余是操作记录）、定时任务 2 条、文件 1 个/.test(M.moveSummary(r)),
      JSON.stringify({ out, asked, puts, left: routines.list().map((x) => x.id) }));
  }

  // --- arriving ---------------------------------------------------------------------------------------
  {
    const routines = fakeRoutines();
    const before = routines.list().length;
    const deps = { createBot: B.createBot, deleteBot: (botId) => B.deleteBot(botId), saveAvatar: B.saveAvatarImage, routines };
    const first = await M.unpackBot(carried, deps).then((r) => r, (err) => ({ code: err.code }));
    const there = await B.getBot(id);
    const session = await fsp.readFile(path.join(P.sessionsDir, `${id}.jsonl`), 'utf8').catch(() => '');
    const memory = await fsp.readFile(path.join(P.memoryDir, id, 'notes', 'pitfalls.md'), 'utf8').catch(() => '');
    const madeRoutines = routines.list().slice(before);
    const second = await M.unpackBot(carried, deps).then(() => 'taken twice', (err) => err.code);
    const afterSecond = routines.list().length;
    // a pack whose last routine cannot be made: nothing of it stays
    await B.deleteBot(id).catch(() => {});
    await fsp.rm(path.join(P.memoryDir, id), { recursive: true, force: true }).catch(() => {});
    await fsp.rm(path.join(P.sessionsDir, `${id}.jsonl`), { force: true }).catch(() => {});
    const r3 = fakeRoutines();
    const n3 = r3.list().length;
    const broken = { ...carried, routines: [...carried.routines, { name: '坏的', instruction: 'x', schedule: 'never' }] };
    const third = await M.unpackBot(broken, { ...deps, routines: r3 }).then(() => 'taken', (err) => err.code);
    check('MOVE82-5 on the machine it arrives at the bot is the same bot: same id, name, job and persona, its memory files where they were, the chat history whole, its routines made for it with on and off as they were; a second arrival of the same bot is refused and adds nothing; and when a later step fails nothing of it stays behind - no bot, no memory, no history, no routine',
      first.messages === 2 && first.routines === 2 && first.memoryFiles === 2 && there?.id === id && there.name === '搬家乙' && there.persona === '只出草稿，不发布' && there.primary !== true
      && session === history && memory === '八条踩过的坑\n'
      && madeRoutines.map((x) => `${x.botId}:${x.name}:${x.enabled}`).join() === `${id}:发帖草稿:true,${id}:周快照:false`
      && second === 'BOT_EXISTS' && afterSecond === before + 2
      && third === 'ROUTINE_INVALID' && r3.list().length === n3 && !(await B.getBot(id))
      && !fsSync.existsSync(path.join(P.sessionsDir, `${id}.jsonl`)) && !fsSync.existsSync(path.join(P.memoryDir, id)),
      JSON.stringify({ first, second, third, madeRoutines, left: r3.list().length - n3 }));
  }
  await cleanup();

  // --- the routes and what the human and the main assistant reach it by -------------------------
  const key = (() => { try { return fsSync.readFileSync(path.join(keyDir || process.env.ASSIST_DATA_DIR || '', 'local-key'), 'utf8').trim(); } catch { return ''; } })();
  const ask = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(key ? { 'x-lamplit-local': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, code: j?.error?.code || '', body: j };
  };
  const hid = 'mv82-http';
  await ask('DELETE', `/api/bots/${hid}`);
  const arrived = await ask('POST', '/api/bots/arrive', { pack: { v: 1, bot: { id: hid, name: '搬家丙', role: '看数据' }, memory: [{ path: 'MEMORY.md', data: Buffer.from('记着的事\n').toString('base64') }], session: history, routines: [{ name: '周快照', instruction: '记一次数据', schedule: '0 10 * * 1', timezone: 'Asia/Shanghai', enabled: false }] } });
  const again = await ask('POST', '/api/bots/arrive', { check: true, pack: { v: 1, bot: { id: hid, name: '搬家丙' } } });
  const allRoutines = (await ask('GET', '/api/routines')).body;
  const mine = (Array.isArray(allRoutines) ? allRoutines : allRoutines.routines || []).filter((r) => r.botId === hid);
  const nowhere = await ask('POST', `/api/bots/${hid}/move`, { machine: '没有这台机器' });
  const noMachine = await ask('POST', `/api/bots/${hid}/move`, {});
  for (const r of mine) await ask('DELETE', `/api/routines/${r.id}`);
  await ask('DELETE', `/api/bots/${hid}`);
  check('MOVE82-6 over the wire: a machine takes a bot in with its history and its routine (off stays off), says no to the same bot coming again, and a move to a machine that is not in the list - or to none - is refused with the bot still here',
    arrived.status === 200 && arrived.body.messages === 2 && arrived.body.routines === 1 && arrived.body.bot?.id === hid
    && again.status === 409 && again.code === 'BOT_EXISTS' && mine.length === 1 && mine[0].enabled === false && mine[0].name === '周快照'
    && nowhere.status === 404 && nowhere.code === 'PEER_NOT_FOUND' && noMachine.status === 400 && noMachine.code === 'MACHINE_REQUIRED',
    JSON.stringify({ arrived: [arrived.status, arrived.code], again: [again.status, again.code], mine: mine.length, nowhere: [nowhere.status, nowhere.code], noMachine: [noMachine.status, noMachine.code] }));

  check('MOVE82-7 how it is reached: the main assistant has a bot_move tool (it asks the human once, and its description says never to rebuild a bot on the other machine by hand), existing main assistants get it with the next start, no other bot can ask for it; in a bot\'s settings the human picks the machine and confirms once, and the page says what does not go along',
    /name: 'bot_move',[\s\S]{0,1500}risk: RISK\.HIGH/.test(tools) && /never rebuild a bot there by hand/.test(tools)
    && /chief: \{\s+version: 7,[\s\S]{0,200}'bot_move'/.test(botsSrc) && /'bot_delete', 'bot_move',/.test(abilities)
    && index.includes('id="botedit-move-row" hidden') && index.includes('id="botedit-move-to"')
    && page.includes("/move`, { method: 'POST', body: { machine } }") && page.includes('浏览器里的登录状态、模型密钥、这台机器上装的软件') && page.includes("if (bot.primary || remote) return;"), '');
}
