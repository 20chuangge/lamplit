// 1.5.115, from the records of 12-07 and 12-08.
// A connected app's sign-in ran out in the middle of a bot's work. The bot was told 「正在续期，等几秒再试一次」, tried
// again and got 「there is no tool named …」: the reconnect had first taken the app's tools away. The next day the
// network to that app failed five times in a row under plain reads. Here: the renewal happens inside the call and
// the call is made once more, the tools stay while an app reconnects, a read is tried once more after the network
// failed - a step that changes something is not.
// And a PC that had been off for two days was started at 18:36: the morning note, the morning list and the evening
// review of the day before all ran within two minutes. Here: a run at a time of day whose time passed more than
// three hours ago while the scheduler was not running is not made up; it is kept as 'missed' and the daily note
// names it. A single run is still made, and so is one that is only late because others were ahead of it.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const J = (v) => String(JSON.stringify(v) ?? String(v)).slice(0, 1500);

export async function fix15115Checks({ check }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fix115-'));
  if (!process.env.ASSIST_DATA_DIR) { process.env.ASSIST_HOME = home; process.env.ASSIST_DATA_DIR = path.join(home, 'data'); fs.mkdirSync(process.env.ASSIST_DATA_DIR, { recursive: true }); }
  const M = await import('../src/mcp.mjs');
  const R = await import('../src/routines.mjs');
  const B = await import('../src/briefing.mjs');
  const T = await import('../src/tools.mjs');
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const tried = async (fn) => { try { return await fn(); } catch (err) { return { threw: err?.code || 'ERR', message: String(err?.message || err).slice(0, 300) }; } };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // --- 1. a connected app --------------------------------------------------------------------------------------------
  // The app's file is this test's own for its time and put back after (other stages read the same folder).
  const Store = await import('../src/store.mjs');
  const dataDir = Store.P.dataDir; // where the program itself looks (the whole run's folder)
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'mcp.json');
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try {
    const TOOLS = [
      { name: 'fetch-page', description: 'read a page', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
      { name: 'create-page', description: 'make a page', inputSchema: { type: 'object', properties: {} } },
    ];
    // plan: what the app does, connection by connection and call by call
    const rig = async ({ plan, renewWaitMs = 3000 }) => {
      // written the way the program writes it (the whole run keeps this file sealed)
      await Store.writeJsonAtomic(file, [{ id: 'a115', name: '示例应用', transport: 'http', url: 'http://127.0.0.1:9/mcp', enabled: true, trust: 'always', bots: 'all', oauth: { tokenEndpoint: 'http://127.0.0.1:9/token', clientId: 'c' } }]);
      const reg = T.createRegistry({ workspaceDir: home, config: {} });
      const log = { connects: 0, calls: [], closed: 0 };
      const clients = [];
      const mm = M.createMcpManager({
        registry: reg, workspaceDir: home, renewWaitMs, netRetryMs: 5,
        makeClient: (_cfg, opts) => {
          const n = clients.length;
          const c = {
            serverInfo: null, opts,
            connect: async () => { log.connects += 1; await plan.connect?.(n, log); return {}; },
            listTools: async () => TOOLS,
            callTool: async (name) => { log.calls.push(`${n}:${name}`); return plan.call(n, name, log); },
            close() { log.closed += 1; },
          };
          clients.push(c);
          return c;
        },
      });
      const cfgs = await mm.load();
      cfgs[0].secretRef = 'none115'; // signed in once (the vault entry itself is not needed here)
      await mm.startAll();
      const names = () => [...reg.tools.keys()].filter((k) => k.startsWith('mcp__')).sort();
      const tool = (short) => reg.tools.get(names().find((k) => k.endsWith(short)));
      const state = () => mm.list()[0]?.state;
      return { mm, reg, log, clients, names, tool, state };
    };
    const ok = (text) => ({ content: [{ type: 'text', text }] });
    const expired = () => { throw Object.assign(new Error('HTTP 401'), { code: 'MCP_HTTP', status: 401 }); };
    const noNet = () => { throw new TypeError('fetch failed'); };

    // the sign-in runs out mid-session: the first connection answers 401, the next one works
    const a = await rig({ plan: { call: (n) => (n === 0 ? expired() : ok('the page')) } });
    const namesBefore = a.names();
    const got = await tried(() => a.tool('fetch-page').run({}, { workspaceDir: home }));
    check('APP115-1 (12-07) a connected app\'s sign-in runs out in the middle of work: the call renews it, makes the call once more on the new connection and gives the answer - the bot is not told to wait and try again',
      namesBefore.length === 2 && !got.threw && /the page/.test(J(got)) && J(a.log.calls) === J(['0:fetch-page', '1:fetch-page']) && a.log.connects === 2 && a.state() === 'ready' && J(a.names()) === J(namesBefore),
      J({ got, log: a.log, state: a.state(), names: a.names() }));

    // while it reconnects the tools are still there, and a call says why it cannot run
    let release;
    const gate = new Promise((r) => { release = r; });
    const b = await rig({ renewWaitMs: 40, plan: { connect: async (n) => { if (n === 1) await gate; }, call: (n) => (n === 0 ? expired() : ok('late')) } });
    const first = await tried(() => b.tool('fetch-page').run({}, { workspaceDir: home }));
    const during = b.names();
    const second = await tried(() => b.tool('fetch-page').run({}, { workspaceDir: home }));
    release();
    await wait(30);
    const after = await tried(() => b.tool('fetch-page').run({}, { workspaceDir: home }));
    check('APP115-2 a renewal that takes longer than a call waits: the call says the sign-in is not renewed yet and that the tool is still there under its name; the app\'s tools stay registered while it reconnects (12-07: 「there is no tool named …」), a call meanwhile says the app is reconnecting, and once it is back the call works - one reconnect for all of them',
      first.threw === 'MCP_REAUTH' && /工具还在、名字没变/.test(first.message) && during.length === 2 && second.threw === 'MCP_NOT_CONNECTED' && /正在重新连接/.test(second.message)
      && !after.threw && /late/.test(J(after)) && b.log.connects === 2,
      J({ first, during, second, after, log: b.log }));

    // the renewal cannot be made: the human has to sign in again - said so, and not as "try again"
    const c = await rig({ plan: { connect: async (n) => { if (n >= 1) expired(); }, call: () => expired() } });
    const dead = await tried(() => c.tool('fetch-page').run({}, { workspaceDir: home }));
    const again = await tried(() => c.tool('fetch-page').run({}, { workspaceDir: home }));
    check('APP115-3 the sign-in cannot be renewed: the call says the human must sign in again in Settings and not to keep trying; the tools are still there and the next call says the same, without another reconnect',
      dead.threw === 'MCP_REAUTH' && /重新授权/.test(dead.message) && /不要反复重试/.test(dead.message) && c.state() === 'needs_auth' && c.names().length === 2
      && again.threw === 'MCP_NOT_CONNECTED' && /重新授权/.test(again.message) && /不要反复重试/.test(again.message) && c.log.calls.length === 1,
      J({ dead, again, state: c.state(), log: c.log }));

    // the network fails under a read: once more; under a step that changes something: not
    let fails = 0;
    const d = await rig({ plan: { call: (_n, name) => { if (fails < 1) { fails += 1; noNet(); } return ok(`done ${name}`); } } });
    const readAgain = await tried(() => d.tool('fetch-page').run({}, { workspaceDir: home }));
    fails = 0;
    const writeOnce = await tried(() => d.tool('create-page').run({}, { workspaceDir: home }));
    let always = 0;
    const e = await rig({ plan: { call: () => { always += 1; noNet(); } } });
    const stillDown = await tried(() => e.tool('fetch-page').run({}, { workspaceDir: home }));
    check('APP115-4 (12-08: five reads in a row failed on the network) a read whose request failed on the network is made once more after a pause and answers; a step that changes something is not repeated - it may have arrived; a network that stays down fails after the second try, not a third',
      !readAgain.threw && /done fetch-page/.test(J(readAgain)) && d.log.calls.filter((x) => x.endsWith('fetch-page')).length === 2
      && Boolean(writeOnce.threw) && /fetch failed/.test(writeOnce.message) && d.log.calls.filter((x) => x.endsWith('create-page')).length === 1
      && Boolean(stillDown.threw) && always === 2
      && M.netDown(new TypeError('fetch failed')) && M.netDown(Object.assign(new Error('x'), { cause: { code: 'ECONNRESET' } })) && !M.netDown(Object.assign(new Error('HTTP 500'), { status: 500 })) && !M.netDown(new Error('bad arguments')),
      J({ readAgain, writeOnce, stillDown, always, calls: d.log.calls }));

    // a connection that drops: the tools stay; taking the app away removes them
    const f = await rig({ plan: { call: () => ok('x') } });
    f.clients[0].opts.onNotify({ type: 'closed', error: '连接断了' });
    const dropped = f.names();
    const whileDown = await tried(() => f.tool('fetch-page').run({}, { workspaceDir: home }));
    const removed = await tried(() => f.mm.remove('a115'));
    check('APP115-5 a connection that drops keeps the app\'s tools - a call says the app is not connected, with why; removing the app takes its tools away',
      dropped.length === 2 && whileDown.threw === 'MCP_NOT_CONNECTED' && /连接断了/.test(whileDown.message) && !removed?.threw && f.names().length === 0,
      J({ dropped, whileDown, removed, left: f.names() }));
  } finally {
    if (before) fs.writeFileSync(file, before); else fs.rmSync(file, { force: true });
  }

  // --- 2. runs whose time passed while the machine was off ---------------------------------------------------------
  const H = 3600000;
  const base = Date.parse('2026-12-08T10:36:00Z'); // 18:36 in Asia/Shanghai
  const mk = (over) => ({ id: 'r', name: 'n', botId: 'b', schedule: '30 21 * * *', timezone: 'Asia/Shanghai', enabled: true, runs: [], ...over });
  const cases = [
    R.missedRun(mk(), { due: base - 21 * H, now: base, aliveSince: base }),                 // a day late, machine was off
    R.missedRun(mk(), { due: base - 2 * H, now: base, aliveSince: base }),                  // two hours late: made
    R.missedRun(mk(), { due: base - 4 * H, now: base, aliveSince: base - 6 * H }),          // late behind other runs: made
    R.missedRun(mk({ schedule: 'every 30 minutes' }), { due: base - 21 * H, now: base, aliveSince: base }), // an interval: made
    R.missedRun(mk({ kind: 'once' }), { due: base - 21 * H, now: base, aliveSince: base }), // a single run: made
    R.missedRun(mk({ schedule: '???' }), { due: base - 21 * H, now: base, aliveSince: base }),
    R.missedRun(null, { due: base - 21 * H, now: base, aliveSince: base }),
  ];
  check('LATE115-1 a run at a time of day is not made up when its time passed more than three hours ago while the scheduler was not running; two hours late it is made; late only because others ran ahead of it (the scheduler was up at its time) it is made; an interval and a single run are made; a schedule that cannot be read is not judged',
    J(cases) === J([true, false, false, false, false, false, false]) && R.LATE_SKIP_MS === 3 * H, J(cases));

  // the scheduler itself: started at 18:36 after two days off
  const ran = [];
  const S = new R.RoutineStore({ config: {}, runner: async (r) => { ran.push(r.id); return { status: 'success', summary: 'ok' }; } });
  S.persist = async () => {};
  S.routines = [
    mk({ id: 'morning', schedule: '0 9 * * *', nextRun: new Date(base - 9.6 * H).toISOString(), lastRun: '2026-12-06T01:00:00.000Z', lastStatus: 'success' }),
    mk({ id: 'evening', schedule: '30 21 * * *', nextRun: new Date(base - 21.1 * H).toISOString() }),
    mk({ id: 'soon', schedule: '0 18 * * *', nextRun: new Date(base - 0.6 * H).toISOString() }),
    mk({ id: 'often', schedule: 'every 30 minutes', nextRun: new Date(base - 40 * H).toISOString() }),
    mk({ id: 'remind', kind: 'once', schedule: 'once 2026-12-07 10:00', nextRun: new Date(base - 32.6 * H).toISOString() }),
  ];
  const out = await tried(() => S.tick(base));
  const by = (id) => S.routines.find((r) => r.id === id);
  const morning = by('morning');
  check('LATE115-2 (12-08: a PC off for two days, started at 18:36) on the first tick the morning run and the evening run of the day before are not made - each is kept as a run 「missed」 with the hour it was due, and waits for its next time; the run due half an hour ago, the interval and the single reminder are made; a missed run does not become the routine\'s last run',
    J(ran) === J(['soon', 'often', 'remind']) && morning.runs.length === 1 && morning.runs[0].status === 'missed' && morning.runs[0].turnId === null && /没有补跑/.test(morning.runs[0].summary)
    && morning.runs[0].startedAt === new Date(base - 9.6 * H).toISOString() && Date.parse(morning.nextRun) > base && Date.parse(morning.nextRun) - base < 24 * H
    && morning.lastRun === '2026-12-06T01:00:00.000Z' && morning.lastStatus === 'success'
    && by('evening').runs[0]?.status === 'missed' && Date.parse(by('evening').nextRun) - base < 4 * H
    && by('soon').runs[0]?.status === 'success' && by('remind').enabled === false,
    J({ out: Array.isArray(out) ? out.length : out, ran, morning: { runs: morning.runs, nextRun: morning.nextRun, lastRun: morning.lastRun }, evening: by('evening').runs }));

  // the scheduler was up all along: a run that waited behind others is made, however late
  const ran2 = [];
  const S2 = new R.RoutineStore({ config: {}, runner: async (r) => { ran2.push(r.id); return { status: 'success', summary: 'ok' }; } });
  S2.persist = async () => {};
  S2.routines = [];
  await S2.tick(base - 5 * H);
  for (let t = base - 5 * H + 60000; t < base; t += 4 * 60000) await S2.tick(t); // ticking all along
  S2.routines = [mk({ id: 'queued', nextRun: new Date(base - 4 * H).toISOString() })];
  await S2.tick(base);
  // ... and after a gap in the ticks (the machine slept) the same lateness is a missed run
  const S3 = new R.RoutineStore({ config: {}, runner: async (r) => { ran2.push(`slept:${r.id}`); return { status: 'success', summary: 'ok' }; } });
  S3.persist = async () => {};
  S3.routines = [];
  await S3.tick(base - 5 * H);
  S3.routines = [mk({ id: 'queued', nextRun: new Date(base - 4 * H).toISOString() })];
  await S3.tick(base);
  check('LATE115-3 the scheduler was ticking when the time came and the run is four hours late behind other work: it is made; the same lateness after a gap in the ticks (the machine slept) is a missed run',
    J(ran2) === J(['queued']) && S3.routines[0].runs[0]?.status === 'missed', J({ ran2, slept: S3.routines[0].runs }));

  // the daily note names what was missed and does not count it as a run
  const brief = await tried(() => B.collectBriefing({
    routines: { list: () => [{ ...morning, name: '早上的清单' }, { ...by('soon'), name: '傍晚那个', runs: by('soon').runs.map((x) => ({ ...x, startedAt: new Date(base).toISOString(), endedAt: new Date(base).toISOString() })) }] },
    bots: { listBots: async () => [{ id: 'b', name: '测' }] }, now: base + 60000,
  }));
  const names = Object.keys(B).join(',');
  const listed = brief?.routines || [];
  const src = read('../src/briefing.mjs');
  const live = read('../public/app/main/06-live.js');
  check('LATE115-4 the daily note is given, for each routine, how many runs were missed while the machine was off - not counted as runs, and the last result is that of a real run; its instruction says to name them; the page calls such a run 「错过了，没补跑」',
    (brief?.threw ? src.includes("missed: runs.filter((x) => x.status === 'missed').length,") && src.includes("ranInWindow: runs.filter((x) => x.status !== 'missed').length,")
      : listed.find((r) => r.name === '早上的清单')?.missed === 1 && listed.find((r) => r.name === '早上的清单')?.ranInWindow === 0 && listed.find((r) => r.name === '傍晚那个')?.missed === 0 && listed.find((r) => r.name === '傍晚那个')?.ranInWindow === 1)
    && /missed 不是 0 的/.test(B.briefingInstruction()) && live.includes("missed: '错过了，没补跑',"),
    J({ brief: brief?.threw ? brief : listed, names }));

  fs.rmSync(home, { recursive: true, force: true });
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  let bad = 0;
  await fix15115Checks({ check: (name, ok, detail) => { if (!ok) bad += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n      ${String(detail).slice(0, 1500)}`}`); } });
  console.log(`DONE ${bad} failed`);
  process.exit(bad ? 1 : 0);
}
