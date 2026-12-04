// 1.5.107, from what the human saw on their own machines on 12-04.
// A bot on a server offered three Ollama models the computer no longer had: 「同步到所有机器」 only ever added, so a
// model deleted on the computer stayed on every other machine, and it copied models whose address is the computer
// itself, where on a server nothing answers. And the machine menu counted this computer's bots as 0 on one server's
// page and as an old number on the other's: the number was what the machine on screen remembered of it.
// Called from smoke.mjs as a stage.
import path from 'node:path';
import fsp from 'node:fs/promises';

function fnSource(src, name) {
  const m = new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(src);
  return m ? m[0] : '';
}

export async function fix15107Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1400);
  const lf = async (rel) => (await readText(rel)).replace(/\r\n/g, '\n');
  const G = await import('../desktop/guard.mjs');
  const PR = await import('../src/providers.mjs');
  const M = await import('../src/models.mjs');
  const S = await import('../src/store.mjs');
  const B = await import('../src/bots.mjs');
  const main = await lf('../desktop/main.mjs');
  const side = await lf('../public/app/main/04b-sidebar.js');
  const machines = await lf('../public/app/main/11-machines.js');
  const settings = await lf('../public/app/main/08-settings.js');
  const settingsHome = await lf('../public/app/main/08b-settings-home.js');
  const apps = await lf('../public/app/main/09-apps.js');
  const server = await lf('../src/server.mjs');

  // --- 1. which address is the machine itself: the hub and the desktop shell say the same ---------------------
  {
    const OWN = ['http://127.0.0.1:11434/v1', 'http://localhost:1234/v1', 'http://LOCALHOST:1234', 'http://[::1]:8080/v1', 'http://0.0.0.0:11434', 'http://127.8.9.1/x',
      'http://host.docker.internal:11434/v1', 'http://box.localhost/v1', 'localhost:11434/v1', '127.0.0.1:11434', 'http://[::ffff:127.0.0.1]:11434'];
    const NOT = ['https://api.example.com/v1', 'http://192.168.1.5:11434/v1', 'http://100.64.1.2:11434', 'http://10.0.0.8:1234/v1', 'http://127.example.com/v1',
      'http://localhost.example.com/v1', 'https://ollama.example.com/v1', '', 'not an address', null];
    const wrong = [...OWN.map((u) => [u, true]), ...NOT.map((u) => [u, false])].filter(([u, want]) => G.ownAddress(u) !== want || PR.ownAddress(u) !== want).map(([u]) => u);
    check('OWN107-1 an address that is the machine itself - localhost, 127.x, ::1, 0.0.0.0, a container\'s host - is told from one on the network or the internet, the same in the hub and in the desktop shell',
      wrong.length === 0, J(wrong));
    // No address given: the provider's own. Every provider the hub knows, asked of both.
    const rows = PR.PROVIDER_NAMES.map((id) => ({ id, preset: PR.ownAddress(PR.PROVIDER_PRESETS[id]?.baseUrl || ''), hub: PR.localOnlyModel({ provider: id }), shell: G.localOnlyModel({ provider: id }) }));
    const local = rows.filter((r) => r.preset).map((r) => r.id).sort();
    check('OWN107-2 a model with no address of its own is local when its provider\'s address is the machine (Ollama, LM Studio), for every provider the hub knows - hub and shell agree; an address given decides over the provider',
      rows.every((r) => r.hub === r.preset && r.shell === r.preset) && local.join() === 'lmstudio,ollama'
      && [G, PR].every((x) => x.localOnlyModel({ provider: 'ollama', baseUrl: 'http://192.168.1.5:11434/v1' }) === false
        && x.localOnlyModel({ provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1' }) === true && x.localOnlyModel({ provider: 'OLLAMA' }) === true && x.localOnlyModel() === false),
      J({ local, off: rows.filter((r) => r.hub !== r.preset || r.shell !== r.preset) }));
  }

  // --- 2. what the computer sends -----------------------------------------------------------------------------
  const LIST = [
    { id: 'deepseek-fast', label: '快的', provider: 'deepseek', baseUrl: 'https://api.deepseek.example/v1', model: 'fast' },
    { id: 'ollama-qwen', label: '本地千问', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen' },
    { id: 'lmstudio-phi', label: '', provider: 'lmstudio', baseUrl: '', model: 'phi' },
    { id: 'openai-strong', label: '强的', provider: 'openai', baseUrl: 'https://api.openai.example/v1', model: 'strong' },
    { id: 'broken', provider: 'openai' },
  ];
  const AUDIT = [
    { ts: 't1', kind: 'model.saved', id: 'ollama-old' },
    { ts: 't2', kind: 'model.deleted', id: 'ollama-old' },
    { ts: 't3', kind: 'model.deleted', id: 'openai-strong' }, // deleted once, added again: it is in the list
    { ts: 't4', kind: 'tool.run', note: 'said "model.deleted" in passing', id: 'not-a-model' },
    { ts: 't5', kind: 'model.deleted', id: 'gone-cloud' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n{"ts":"t6","kind":"model.deleted","id":"torn';
  {
    const plan = G.modelSyncPlan({ list: LIST, keys: { 'deepseek-fast': 'K1', 'ollama-qwen': 'K2', 'openai-strong': '' }, audit: AUDIT });
    check('PLAN107-1 of the computer\'s other models the ones that live on it (Ollama, LM Studio) are not sent; the others go as before, each with its own key when it has one',
      plan.models.map((m) => m.id).join() === 'deepseek-fast,openai-strong' && plan.models[0].apiKey === 'K1' && !('apiKey' in plan.models[1])
      && plan.models[0].baseUrl === 'https://api.deepseek.example/v1' && plan.own.join() === '本地千问,phi', J(plan));
    check('PLAN107-2 it names what the other machine should let go: the models that stay here alone and the ones this computer\'s own audit log says were deleted here - not one that is in the list again, not a line that only mentions the word, not a torn line',
      [...plan.gone].sort().join() === 'gone-cloud,lmstudio-phi,ollama-old,ollama-qwen', J(plan.gone));
    const none = G.modelSyncPlan({});
    check('PLAN107-3 nothing to read is an empty plan, not an error', none.models.length === 0 && none.gone.length === 0 && none.own.length === 0, J(none));
  }

  // --- 3. the desktop shell's own handler, run with stand-ins for the disk and the network --------------------
  {
    const at = main.indexOf("handle('desk:sync-model', async () => {");
    const src = at >= 0 ? main.slice(at, main.indexOf('\n});\n', at) + 5) : '';
    const run = async ({ settings: st = { provider: 'deepseek', baseUrl: 'https://api.deepseek.example/v1', model: 'main' }, models = LIST, audit = AUDIT, name = '书房电脑', voice = null, vision = null, media = null } = {}) => {
      const calls = [];
      let fn = null;
      const files = { 'settings.json': JSON.stringify(st), 'models.json': models === null ? undefined : (typeof models === 'string' ? models : JSON.stringify(models)), 'audit.jsonl': audit };
      const secrets = { 'secrets.json': { apiKey: 'DEFAULT-KEY' }, 'model-keys.json': { 'deepseek-fast': 'K1' }, 'voice.json': voice, 'vision.json': vision, 'media.json': media };
      const fs = { readFileSync: (file) => { const text = files[path.basename(file)]; if (text === undefined) throw Object.assign(new Error('no such file'), { code: 'ENOENT' }); return text; } };
      new Function('handle', 'fs', 'path', 'HOME', 'readSecretJson', 'masterKey', 'L', 'readMachines', 'putToMachine', 'localMachineName', 'modelSyncPlan', 'localOnlyModel', 'ownAddress', 'bootLog', 'syncLogLine', src)(
        (_name, f) => { fn = f; }, fs, path, '/home', (file) => secrets[path.basename(file)] || null, () => 'mk', (zh) => zh,
        () => [{ name: '远处的机器', url: 'http://far.example:14390' }],
        async (url, apiPath, body, method = 'PUT') => { calls.push({ url, apiPath, body, method }); return { ok: true, error: '' }; },
        async () => name, G.modelSyncPlan, G.localOnlyModel, G.ownAddress, () => {}, G.syncLogLine);
      const result = await fn();
      return { result, calls, at: (p) => calls.filter((c) => c.apiPath === p) };
    };
    const usual = src ? await run() : null;
    const sync = usual?.at('/api/models/sync')[0];
    check('SEND107-1 「同步到所有机器」 sends the whole list under this computer\'s name - so what was deleted here can go there too - without the models that live on this computer, and says which stayed',
      Boolean(usual) && usual.at('/api/settings').length === 1 && usual.at('/api/settings')[0].body.model === 'main' && sync?.method === 'POST'
      && sync.body.full === true && sync.body.from === '书房电脑' && sync.body.models.map((m) => m.id).join() === 'deepseek-fast,openai-strong' && sync.body.models[0].apiKey === 'K1'
      && [...sync.body.gone].sort().join() === 'gone-cloud,lmstudio-phi,ollama-old,ollama-qwen' && usual.result.ok === true && (usual.result.ownModels || []).join() === '本地千问,phi' && !usual.result.ownDefault,
      J({ calls: usual?.calls.map((c) => [c.apiPath, c.method, c.apiPath === '/api/settings' ? c.body.model : c.body]), result: usual?.result }));

    const ownDef = src ? await run({ settings: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen' }, voice: { baseUrl: 'https://voice.example/v1', model: 'v', apiKey: 'VK' } }) : null;
    const presetOnly = src ? await run({ settings: { provider: 'lmstudio', baseUrl: '', model: 'phi' } }) : null;
    check('SEND107-2 a default model that lives on this computer (Ollama, LM Studio, 127.x) is not put on the other machines - each keeps the one it has - while the rest still goes, and the answer says so',
      Boolean(ownDef) && ownDef.at('/api/settings').length === 0 && ownDef.at('/api/voice').length === 1 && ownDef.at('/api/models/sync').length === 1 && ownDef.result.ownDefault === true && ownDef.result.results[0].ok === true
      && presetOnly.at('/api/settings').length === 0 && presetOnly.result.ownDefault === true,
      J({ own: ownDef?.calls.map((c) => c.apiPath), result: ownDef?.result, preset: presetOnly?.calls.map((c) => c.apiPath) }));

    const unread = src ? await run({ models: '{ not json' }) : null;
    const noFile = src ? await run({ models: null }) : null;
    const noName = src ? await run({ name: '' }) : null;
    const emptied = src ? await run({ models: [] }) : null;
    check('SEND107-3 the list is called whole only when it was read: a file that cannot be read sends nothing about models (it says nothing about what was deleted), no file or an empty list is a whole empty list, and with no name for this computer it goes the old way (add only)',
      Boolean(unread) && unread.at('/api/models/sync').length === 0 && unread.at('/api/settings').length === 1
      && noFile.at('/api/models/sync')[0]?.body.full === true && noFile.at('/api/models/sync')[0].body.models.length === 0
      && emptied.at('/api/models/sync')[0]?.body.full === true && emptied.at('/api/models/sync')[0].body.models.length === 0 && emptied.at('/api/models/sync')[0].body.gone.includes('ollama-old')
      && noName.at('/api/models/sync').length === 1 && !('full' in noName.at('/api/models/sync')[0].body) && !('gone' in noName.at('/api/models/sync')[0].body) && noName.at('/api/models/sync')[0].body.models.length === 2,
      J({ unread: unread?.calls.map((c) => c.apiPath), noFile: noFile?.at('/api/models/sync')[0]?.body, noName: noName?.at('/api/models/sync')[0]?.body && Object.keys(noName.at('/api/models/sync')[0].body) }));

    const ownVoice = src ? await run({ voice: { baseUrl: 'http://127.0.0.1:9000/v1', model: 'whisper', apiKey: 'VK' }, vision: { baseUrl: 'http://localhost:8080/v1', model: 'see', apiKey: 'SK' },
      media: { image: { service: 's', baseUrl: 'http://127.0.0.1:7860', model: 'draw', apiKey: 'IK' }, video: { service: 's', baseUrl: 'https://video.example/v1', model: 'film', apiKey: 'FK' } } }) : null;
    const farVoice = src ? await run({ voice: { baseUrl: '', model: 'v', apiKey: 'VK' }, vision: { baseUrl: 'https://see.example/v1', model: 'see', apiKey: 'SK' } }) : null;
    check('SEND107-4 the same for voice, vision, pictures and video: a service at an address that is this computer stays here, one out on the network goes along as before - also from the two handlers that send one key at once',
      Boolean(ownVoice) && ownVoice.at('/api/voice').length === 0 && ownVoice.at('/api/vision').length === 0 && ownVoice.at('/api/media/image').length === 0 && ownVoice.at('/api/media/video').length === 1
      && ownVoice.result.voice === false && farVoice.at('/api/voice').length === 1 && farVoice.at('/api/vision').length === 1,
      J({ own: ownVoice?.calls.map((c) => c.apiPath), far: farVoice?.calls.map((c) => c.apiPath) }));

    // The two handlers that send one key the moment it is saved: this computer first, then the others.
    const single = async (channel, arg) => {
      const from = main.indexOf(`handle('${channel}', async (`);
      const code = from >= 0 ? main.slice(from, main.indexOf('\n});\n', from) + 5) : '';
      const calls = [];
      let fn = null;
      new Function('handle', 'L', 'localUrl', 'readMachines', 'putToMachine', 'ownAddress', code)(
        (_name, f2) => { fn = f2; }, (zh) => zh, () => 'http://127.0.0.1:14390', () => [{ name: '远处的机器', url: 'http://far.example:14390/' }],
        async (url, apiPath, body) => { calls.push(`${url}${apiPath}`); return { ok: true, error: '' }; }, G.ownAddress);
      const result = fn ? await fn(null, arg) : null;
      return { result, calls };
    };
    const cfgOwn = await single('desk:sync-config', { path: '/api/vision', body: { baseUrl: 'http://localhost:8080/v1', model: 'see', apiKey: 'SK' } });
    const cfgFar = await single('desk:sync-config', { path: '/api/media/image', body: { baseUrl: 'https://draw.example/v1', model: 'draw', apiKey: 'IK' } });
    const voiceOwn = await single('desk:sync-voice', { baseUrl: 'http://127.0.0.1:9000/v1', model: 'whisper', apiKey: 'VK' });
    const voiceFar = await single('desk:sync-voice', { baseUrl: '', model: 'v', apiKey: 'VK' });
    check('SEND107-5 a key saved for a service at an address that is this computer is saved on this computer alone; for one out on the network it goes to every machine as before',
      cfgOwn.calls.join() === 'http://127.0.0.1:14390/api/vision' && cfgFar.calls.join() === 'http://127.0.0.1:14390/api/media/image,http://far.example:14390/api/media/image'
      && voiceOwn.calls.join() === 'http://127.0.0.1:14390/api/voice' && voiceFar.calls.join() === 'http://127.0.0.1:14390/api/voice,http://far.example:14390/api/voice',
      J({ cfgOwn: cfgOwn.calls, cfgFar: cfgFar.calls, voiceOwn: voiceOwn.calls, voiceFar: voiceFar.calls }));
  }

  // --- 4. the receiving machine: the real files of this run's own home, put back afterwards -------------------
  {
    const dir = path.dirname(S.P.settingsFile);
    const files = [path.join(dir, 'models.json'), path.join(S.P.dataDir, 'model-keys.json')];
    const before = await Promise.all(files.map((f) => fsp.readFile(f).catch(() => null)));
    const bot = (await B.listBots())[0];
    const botModel = bot?.model || '';
    const A = { id: 't107-a', label: '甲', provider: 'deepseek', baseUrl: 'https://api.deepseek.example/v1', model: 'a', apiKey: 'KEY-A' };
    const C = { id: 't107-c', label: '丙', provider: 'openai', baseUrl: 'https://api.openai.example/v1', model: 'c' };
    const O = { id: 't107-o', label: '本地', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'o' };
    const O2 = { id: 't107-o2', label: '本地二', provider: 'lmstudio', baseUrl: '', model: 'o2' };
    const ids = async () => (await M.listProfiles()).map((p) => p.id).filter((id) => id.startsWith('t107-')).sort().join();
    const one = async (id) => (await M.listProfiles()).find((p) => p.id === id) || null;
    const pub = async (id) => (await M.publicProfiles()).find((p) => p.id === id) || null;
    const PC = '书房电脑';
    try {
      // --- what comes is marked; a model that lives on the sender is not taken
      const first = await M.syncProfiles([A, C, O, O2], { full: true, from: PC });
      check('RECV107-1 a machine takes the models sent to it and marks whose they are; one whose address is the sender itself (Ollama, LM Studio) is not taken - from an older computer that still sends it either',
        (await ids()) === 't107-a,t107-c' && (await one('t107-a'))?.syncedFrom === PC && (await pub('t107-a'))?.hasKey === true && first.skipped.join() === 't107-o,t107-o2' && first.removed.length === 0
        && (await M.upsertProfiles([O])).every((p) => p.id !== 't107-o') && (await ids()) === 't107-a,t107-c',
        J({ ids: await ids(), first: { ...first, models: first.models.length } }));

      // --- a model added on this machine itself, and one synced from another computer
      const mine = await M.saveProfile({ label: '这台自己的', provider: 'openai', baseUrl: 'https://api.openai.example/v1', model: 't107-mine' });
      await S.audit({ kind: 'model.saved', id: mine.id, provider: 'openai', model: 't107-mine' });
      await M.syncProfiles([{ id: 't107-other', label: '别的电脑的', provider: 'openai', baseUrl: 'https://api.openai.example/v1', model: 'x' }], { full: true, from: '客厅电脑' });
      const second = await M.syncProfiles([C], { full: true, from: PC, gone: ['t107-a', mine.id, 't107-other'] });
      const back = await M.syncProfiles([C, { ...A, apiKey: '' }], { full: true, from: PC });
      check('RECV107-2 the next whole list no longer has a model: the copy marked as that computer\'s is deleted here too, with its key - a model added on this machine and one synced from another computer stay, even when named as gone',
        second.removed.join() === 't107-a' && second.kept.length === 0 && Boolean(await one(mine.id)) && Boolean(await one('t107-other')) && (await one('t107-other')).syncedFrom === '客厅电脑'
        && back.removed.length === 0 && (await pub('t107-a'))?.hasKey === false && (await one('t107-c'))?.syncedFrom === PC,
        J({ second: { ...second, models: second.models.length }, mine: mine.id, key: (await pub('t107-a'))?.hasKey }));

      // --- a bot here uses it: it stays until the bot lets go
      let used = null; let free = null;
      if (bot) {
        await B.updateBot(bot.id, { model: 't107-a' });
        used = await M.syncProfiles([C], { full: true, from: PC });
        const still = Boolean(await one('t107-a'));
        await B.updateBot(bot.id, { model: botModel });
        free = await M.syncProfiles([C], { full: true, from: PC });
        check('RECV107-3 a model a bot on this machine uses is not taken away under it: it stays, and goes with the first whole list after the bot has let go',
          used.removed.length === 0 && used.kept.join() === 't107-a' && still && free.removed.join() === 't107-a' && !(await one('t107-a')),
          J({ used: { removed: used.removed, kept: used.kept }, still, free: { removed: free.removed, kept: free.kept } }));
      } else check('RECV107-3 a model a bot on this machine uses is not taken away under it', false, 'no bot in this home');

      // --- only a whole list under a name deletes
      await M.syncProfiles([A], { from: PC });
      const oldForm = await M.syncProfiles([C, { ...C, id: 't107-u0' }]);
      const markAfterOld = (await one('t107-c'))?.syncedFrom;
      const noName = await M.syncProfiles([C], { full: true, gone: ['t107-u0'] });
      const notTrue = await M.syncProfiles([C], { full: 'yes', from: PC, gone: ['t107-a'] });
      check('RECV107-4 nothing is deleted by a list that is not said to be whole, by one without a sender\'s name, or by anything but a plain yes for 「whole」 - an older computer\'s sync adds and updates as it always did, and keeps the mark a model has',
        [oldForm, noName, notTrue].every((r) => r.removed.length === 0 && r.kept.length === 0) && Boolean(await one('t107-a')) && Boolean(await one('t107-u0')) && markAfterOld === PC,
        J({ ids: await ids(), markAfterOld }));
      await M.syncProfiles([C], { full: true, from: PC });

      // --- models that came before there were marks
      await M.syncProfiles([{ ...A, id: 't107-u1' }, { ...C, id: 't107-u2' }, { ...C, id: 't107-u3' }]);
      const unmarked = [await one('t107-u1'), await one('t107-u2'), await one('t107-u3')].every((p) => p && !p.syncedFrom);
      await S.audit({ kind: 'model.saved', id: 't107-u3', provider: 'openai', model: 'c' }); // its key was changed here
      const legacy = await M.syncProfiles([C], { full: true, from: PC, gone: ['t107-u1', 't107-u3', 'T107 U1', 'no-such'] });
      check('RECV107-5 a copy from before there were marks goes only when the sender names it as deleted or its own alone, and this machine\'s audit log never saw it added or changed here: the named one goes, the one not named stays, the one changed here stays',
        unmarked && legacy.removed.join() === 't107-u1' && !(await one('t107-u1')) && Boolean(await one('t107-u2')) && Boolean(await one('t107-u3')),
        J({ unmarked, legacy: { removed: legacy.removed, kept: legacy.kept }, ids: await ids() }));
      check('RECV107-6 the route hands the sender\'s words on and writes down what went and what stayed; the old name still gives the list',
        server.includes("await modelsModule.syncProfiles(body?.models, { full: body?.full === true, from: body?.from, gone: body?.gone });")
        && server.includes("...(synced.removed.length ? { removed: synced.removed } : {})") && Array.isArray(await M.upsertProfiles([])),
        '');
    } finally {
      if (bot) await B.updateBot(bot.id, { model: botModel }).catch(() => {});
      for (let i = 0; i < files.length; i += 1) {
        if (before[i]) await fsp.writeFile(files[i], before[i]);
        else await fsp.rm(files[i], { force: true });
      }
      // The clients are cached by what is on disk: one more write of nothing through the module starts it over.
      await M.upsertProfiles([]).catch(() => {});
      if (!before[0]) await fsp.rm(files[0], { force: true });
    }
  }

  // --- 5. the machine menu: each machine's number from that machine itself ------------------------------------
  {
    const items = { 'bot:a': { needsYou: 1 }, 'bot:b': { working: true }, 'bot:f1@云': { needsYou: 1 }, 'bot:f2@云': { needsYou: 1 }, 'bot:f3@云': { working: true } };
    const make = ({ roster, others }) => new Function('rosterChats', 'attentionItem', 'state', 'escapeHtml',
      `${fnSource(side, 'chatWaits')}${fnSource(side, 'chatWorks')}${fnSource(side, 'machineTally')}${fnSource(side, 'machineMenuMeta')}; return machineMenuMeta;`)(
      () => roster, (k) => items[k] || null, { otherMachines: others }, (s) => s);
    const words = (html) => String(html).replace(/<[^>]+>/g, '');
    const bots = (n, at = '') => Array.from({ length: n }, (_, i) => ({ key: `bot:x${i}${at}` }));
    // The window shows a server. This computer is one of that server's other machines: off, as a server sees it.
    const onServer = (pc) => [{ machine: '云上的机器', self: true, online: true, groups: [], bots: [{ key: 'bot:a' }, { key: 'bot:b' }, { key: 'bot:c' }] }, ...(pc ? [pc] : [])];
    const remembered = { machine: '书房电脑', self: false, online: false, groups: [], bots: bots(5, '@书房电脑') };
    const neverSeen = { machine: '书房电脑', self: false, online: false, groups: [], bots: [] };
    const answered = [{ name: '书房电脑', url: 'local', reachable: true, needsYou: 0, unread: 0, working: 0, bots: 4 }];
    const a = words(make({ roster: onServer(remembered), others: answered })('书房电脑', '', false));
    const b = words(make({ roster: onServer(neverSeen), others: answered })('书房电脑', '', false));
    const c = words(make({ roster: onServer(null), others: answered })('书房电脑', '', false));
    check('MENU107-1 on a server\'s page this computer\'s row shows what this computer itself counts - the same whichever server is on screen: not the old number one server remembers, not the 0 of one that never saw it',
      a === '4 个助手' && b === '4 个助手' && c === '4 个助手', J({ a, b, c }));

    const quiet = words(make({ roster: onServer(remembered), others: [] })('书房电脑', '', false));
    const zero = words(make({ roster: onServer(neverSeen), others: [] })('书房电脑', '', false));
    const down = words(make({ roster: [{ machine: '书房电脑', self: true, online: true, groups: [], bots: bots(2) }, { machine: '云上的机器', self: false, online: true, groups: [], bots: bots(9, '@云上的机器') }],
      others: [{ name: '云上的机器', url: 'http://far.example:14390', reachable: false }] })('云上的机器', 'http://far.example:14390', false));
    check('MENU107-2 a machine that did not answer has no number: not 「0 个助手」, not what is remembered of it - also when the machine on screen still lists it',
      quiet === '' && zero === '' && down === '', J({ quiet, zero, down }));

    // The machine on screen counts from its own page - under whatever name this computer's list gives it.
    const shown = words(make({ roster: onServer(remembered), others: [...answered, { name: '我给它起的名字', url: 'http://far.example:14390', reachable: true, bots: 99 }] })('我给它起的名字', 'http://far.example:14390', true));
    check('MENU107-3 the machine on screen counts from its own page, with what waits and works there, also when this computer calls it by another name',
      shown === '3 个助手 · 1 件等你 · 1 个在做', J({ shown }));

    // This computer's own window: another machine's number is its own answer; what waits there is still read from the list on screen.
    const far = { machine: '云', self: false, online: true, groups: [], bots: [{ key: 'bot:f1@云' }, { key: 'bot:f2@云' }, { key: 'bot:f3@云' }] };
    const home = [{ machine: '书房电脑', self: true, online: true, groups: [], bots: bots(2) }, far];
    const own = words(make({ roster: home, others: [{ name: '云', url: 'http://far.example:14390', reachable: true, bots: 13 }] })('云', 'http://far.example:14390', false));
    const older = words(make({ roster: home, others: [{ name: '云', url: 'http://far.example:14390', reachable: true }] })('云', 'http://far.example:14390', false));
    const noShell = words(make({ roster: home, others: undefined })('云', 'http://far.example:14390', false));
    check('MENU107-4 in this computer\'s own window another machine\'s number is that machine\'s own answer; a machine on an older version, which does not say, is counted from the list as before',
      own === '13 个助手 · 2 件等你 · 1 个在做' && older === '3 个助手 · 2 件等你 · 1 个在做' && noShell === '3 个助手 · 2 件等你 · 1 个在做', J({ own, older, noShell }));

    check('MENU107-5 the menu\'s rows ask that way, the desktop shell hands each machine\'s own count on, and a machine says its count where it is asked how it is',
      machines.includes("machineMenuMeta(m.name, m.url, m.url ? m.url === machineBridge.current : Boolean(machineBridge.local))")
      && main.includes("...(Number.isFinite(a.bots) ? { bots: a.bots } : {}) };")
      && server.includes("notices: state.machineNotices?.() || [], ...(await ownBotCount()) }));") && server.includes("return { bots: (await listBots()).filter((b) => b && b.id).length };"),
      '');
  }

  // --- 6. the page: a deletion goes along, and it says what stayed --------------------------------------------
  {
    const share = fnSource(settingsHome, 'shareModelList');
    let calls = 0;
    const tryShare = (bridge, desk) => { new Function('machineBridge', 'window', `${share}; shareModelList();`)(bridge, { desk }); };
    const desk = { syncModel: async () => { calls += 1; return { ok: true }; } };
    tryShare({ local: true, machines: [{ name: '云', url: 'http://far.example:14390' }] }, desk);
    const afterLocal = calls;
    tryShare({ local: false, machines: [{ name: '云', url: 'http://far.example:14390' }] }, desk); // another machine's page: its list is its own
    tryShare({ local: true, machines: [] }, desk);
    tryShare(null, desk);
    check('PAGE107-1 deleting a model on this computer sends the list again, so the copies go; on another machine\'s page, or with no other machine, nothing is sent',
      Boolean(share) && afterLocal === 1 && calls === 1 && settings.includes("toast(`已删除「${m.label}」`); loadModels(); shareModelList(); } catch (err)"),
      J({ afterLocal, calls }));
    const noteSrc = fnSource(settingsHome, 'syncNoteWords');
    const words = noteSrc ? new Function(`${noteSrc}; return syncNoteWords;`)() : () => '';
    const usual = words({ model: 'deepseek · main', voice: true }, ['云'], []);
    const ownDef = words({ model: 'ollama · qwen', voice: true, ownDefault: true, ownModels: ['本地千问', 'phi'] }, ['云', '书房'], []);
    const mixed = words({ model: 'deepseek · main', ownModels: ['本地千问'] }, ['云'], ['书房（连不上）']);
    const allFailed = words({ model: 'ollama · qwen', ownDefault: true }, [], ['云（连不上）']);
    check('PAGE107-2 the line under 「同步到所有机器」 says what stayed on this computer - a default model that lives here, the local models by name - next to where the rest went and what failed; with nothing local it reads as before',
      usual === '已同步 deepseek · main 和语音密钥到：云'
      && ownDef === '默认模型 ollama · qwen 是这台电脑自己的，没有同步给别的机器；其余设置已同步到：云、书房；只留在这台电脑的本机模型：本地千问、phi'
      && mixed === '已同步 deepseek · main 到：云；只留在这台电脑的本机模型：本地千问；没同步上：书房（连不上）' && allFailed === '没同步上：云（连不上）'
      && settings.includes('    note.textContent = syncNoteWords(res, done, failed);'),
      J({ usual, ownDef, mixed, allFailed }));
    check('PAGE107-3 the same is said after adding models and after saving a default model that lives here',
      settings.includes("res.ownModels?.length ? '，并同步到了所有机器（本机模型只留在这台电脑）' : '，并同步到了所有机器'")
      && settings.includes("(res.ownDefault ? '本机模型只留在这台电脑，其余已同步' : '模型已同步到所有机器')")
      && apps.includes("res.ownDefault ? '已保存。这个模型是这台电脑自己的，没有同步给别的机器。' : '已保存，并同步到所有机器。'"),
      '');
  }
}
