// 1.5.80: a server on the internet that the relay reaches still answered anyone on its own port (the pairing
// page, a 401). The human, 11-28: 「那后面他不会自己关吗？如果用户也这样，那还要用户自己关吗？如果用户不知道怎么办呢」.
// So it closes by itself: once the relay link has been up for ten minutes, a connection straight from the
// internet is hung up before a byte is answered; the home network and Tailscale are let in; and when the
// relay has been down for ten minutes the door opens again, so a dead relay locks nobody out.
// Called from smoke.mjs as a stage.
export async function fix1580Checks({ check, readText }) {
  const L = await import('../src/relaylink.mjs');
  const SV = await import('../src/server.mjs');
  const link = await readText('../src/relaylink.mjs');
  const server = await readText('../src/server.mjs');
  const page = await readText('../public/app/main/11a-network.js');
  const index = await readText('../public/index.html');
  const desk = await readText('../desktop/main.mjs');
  const machinesPage = await readText('../public/app/main/11-machines.js');
  const PE = await import('../src/peers.mjs');

  const G = L.DOOR_GRACE_MS;
  const t0 = 1_000_000_000;
  const d = { since: 0, lost: 0, shut: false };
  const at = (ms, o) => L.doorShutNow(d, { want: true, online: true, connectedAt: t0, now: t0 + ms, ...o });
  const steps = [
    at(0), // just connected: still open (the computer that added it may still be pairing on its address)
    at(G - 1),
    at(G), // up for ten minutes: shut
    at(G + 60_000, { online: false }), // the link drops: stays shut
    at(G + 60_000 + G - 1, { online: false }),
    at(G + 90_000, { online: true }), // back within the ten minutes: never opened
  ];
  const lost = { since: t0, lost: 0, shut: true };
  const down = [
    L.doorShutNow(lost, { want: true, online: false, now: t0 + G }),
    L.doorShutNow(lost, { want: true, online: false, now: t0 + G + G }), // down for ten minutes: open again
    L.doorShutNow(lost, { want: true, online: true, connectedAt: t0 + 3 * G, now: t0 + 3 * G }), // a new link starts its ten minutes anew
    L.doorShutNow(lost, { want: true, online: true, connectedAt: t0 + 3 * G, now: t0 + 4 * G }),
  ];
  const restarted = { since: 1, lost: 0, shut: true }; // what createRelayLink starts from when it was shut before
  const afterRestart = [
    L.doorShutNow(restarted, { want: true, online: false, now: t0 }), // connecting: shut from the first second
    L.doorShutNow(restarted, { want: true, online: true, connectedAt: t0 + 4000, now: t0 + 4000 }),
  ];
  const off = { since: t0, lost: 0, shut: true };
  check('DOOR80-1 a machine the relay reaches closes its own port to the internet by itself: open for the first ten minutes of a link, shut after; a link that drops keeps it shut for ten minutes and opens it after that (nobody is locked out by a dead relay), and a new link waits its ten minutes again; after a restart it is shut from the first second; with the relay off, or 「公网上也能直接连」 on, it is open at once',
    G === 10 * 60 * 1000 && JSON.stringify(steps) === JSON.stringify([false, false, true, true, true, true])
    && JSON.stringify(down) === JSON.stringify([true, false, false, true])
    && JSON.stringify(afterRestart) === JSON.stringify([true, true])
    && L.doorShutNow(off, { want: false, online: true, connectedAt: t0, now: t0 + 5 * G }) === false && off.since === 0
    && link.includes("want: Boolean(cfg.enabled) && configured() && !cfg.openDoor, online: status.state === 'online'")
    && link.includes("const door = { since: cfg.doorShut ? 1 : 0, lost: 0, shut: Boolean(cfg.doorShut) };")
    && link.includes('if (patch.openDoor !== undefined) next.openDoor = Boolean(patch.openDoor);'));

  check('DOOR80-2 shut means: a connection from a public address is hung up before anything is answered; this computer, the home network (10/8, 172.16/12, 192.168/16) and Tailscale (100.64/10) come in as before, IPv4-mapped too; open means everyone is let in to the pairing as before',
    SV.turnedAway(true, '203.0.113.9') === true && SV.turnedAway(true, '::ffff:203.0.113.9') === true && SV.turnedAway(true, '2001:db8::1') === true
    && [/* let in */ '127.0.0.1', '::1', '192.168.1.20', '10.0.0.7', '172.20.1.1', '100.101.102.103', '::ffff:192.168.1.20', '::ffff:127.0.0.1'].every((a) => SV.turnedAway(true, a) === false)
    && SV.turnedAway(false, '203.0.113.9') === false && SV.turnedAway(true, undefined) === false
    && server.includes("if (turnedAway(state.relayLink?.shutsDoor?.(), socket.remoteAddress)) { state.turnedAway = (state.turnedAway || 0) + 1; socket.destroy(); }"));

  check('DOOR80-3 the page says how it stands in 设置 → 手机和外网 (closed by itself / closes after ten minutes / open for everyone), and one switch lets the human keep the direct way in',
    index.includes('<input type="checkbox" id="tunnel-open-door" /> 公网上也能直接连这台机器（不经中转）') && index.includes('id="tunnel-door-status"')
    && page.includes("if (event.target?.id === 'tunnel-open-door') setOpenDoor(event.target.checked);")
    && page.includes("await api('/api/relay-link', { method: 'PUT', body: { openDoor: on } });")
    && page.includes('if (view.doorShut) return ') && link.includes('doorShut: shutsDoor(),') && link.includes('openDoor: Boolean(cfg.openDoor),'));

  check('DOOR80-4 with no way to a server on the internet answering, the desktop app sends it neither the machine list (the other machines\' logins) nor settings (keys) on its plain address - it used to fall back to that address',
    desk.includes("if (!t.local && base === t.url && openInternetAddress(t.url) && !openSaid.has(t.url)) { bootLog(`share peers with ${t.url}: no encrypted way to it now, not sent`); continue; }")
    && desk.includes('for (const m of machines) { const d = relays.get(m.name); if (d) m.relay = d; }')
    && desk.includes("if (base === url && openInternetAddress(url) && !openSaid.has(String(url).replace(/\\/+$/, ''))) return { ok: false, error: L('连不上', 'unreachable') };"));

  // --- two servers that only the relay joins ------------------------------------------------------------
  const os = await import('node:os');
  const fsp = await import('node:fs/promises');
  const path = await import('node:path');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'door80-'));
  const relay = { host: 'relay.example', port: 34443, id: 'a'.repeat(32), fp: 'b'.repeat(64) };
  const peers = PE.createPeers({ file: path.join(dir, 'peers.json'), fetchImpl: async () => { throw new Error('unreachable'); }, relayFetchImpl: async () => { throw new Error('unreachable'); } });
  await peers.set([{ name: 'far', url: 'http://203.0.113.9:4390', token: 'tokentoken12', relay }]);
  const kept = peers.list()[0]?.relay;
  await peers.set([{ name: 'far', url: 'http://203.0.113.9:4390', token: 'tokentoken12' }]);
  check('DOOR80-5 the machine list the desktop app shares carries each machine\'s relay address, and a hub takes it from the list: two servers that only the relay joins could never ask each other for it, and one showed the other as 离线; a list without it keeps what was known',
    kept?.host === 'relay.example' && kept?.id === relay.id && peers.list()[0]?.relay?.fp === relay.fp
    && desk.includes('const relays = await knownRelays();'));
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});

  check('DOOR80-6 in 设置 → 机器 the first row is the computer in front of the human, also on another machine\'s page (it carried that machine\'s name, address and 「这台」, so the machine stood there twice and the computer not at all); 「这台」 goes to the machine whose page it is',
    machinesPage.includes("name: machineBridge.localName || (machineBridge.local ? machineDisplayName() : '') || '这台电脑', self: Boolean(machineBridge.local)")
    && machinesPage.includes('self: !machineBridge.local && m.url === machineBridge.current'));

  // --- more video services ------------------------------------------------------------------------------
  // The human, 11-28: 「生视频的视频为什么这么少呀，Grok的视频模型没有呀，还有其他的可不可以加一个自定义格式的」.
  const MD = await import('../src/media.mjs');
  const calls = [];
  const answers = [{ request_id: 'r-1' }, { status: 'pending' }, { status: 'done', video: { url: 'https://v.test/a.mp4' } }, { request_id: 'r-2' }, { status: 'failed', error: { code: 'invalid_argument', message: 'no' } }];
  const fetchImpl = async (url, init = {}) => { calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.authorization || init.headers?.Authorization || '' }); return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const grok = MD.resolveMedia({ video: { service: 'xai', apiKey: 'k-test' } }, 'video', {});
  const task = await MD.submitVideo(grok, { prompt: '一只猫', size: '720x1280' }, { fetchImpl });
  const first = await MD.checkVideo(task, 'k-test', { fetchImpl });
  const second = await MD.checkVideo(task, 'k-test', { fetchImpl });
  const withPicture = await MD.submitVideo(grok, { prompt: '动起来', imageDataUrl: 'data:image/png;base64,AAAA' }, { fetchImpl });
  const failed = await MD.checkVideo(withPicture, 'k-test', { fetchImpl }).catch((err) => err);
  check('VID80-1 Grok makes videos: its own address and three models, the size asked becomes the nearest ratio, a first picture goes along as it is (the video takes its shape), and pending / done / failed are read the way xAI says them',
    grok?.kind === 'xai' && grok.baseUrl === 'https://api.x.ai/v1' && grok.model === 'grok-imagine-video-1.5' && MD.VIDEO_SERVICES.find((x) => x.id === 'xai').models.length === 3
    && calls[0].url === 'https://api.x.ai/v1/videos/generations' && calls[0].method === 'POST' && calls[0].body.aspect_ratio === '9:16' && calls[0].body.resolution === '720p' && calls[0].body.model === 'grok-imagine-video-1.5' && /k-test/.test(calls[0].auth)
    && task.taskId === 'r-1' && calls[1].url === 'https://api.x.ai/v1/videos/r-1' && calls[1].method === 'GET' && first.done === false && second.done === true && second.url === 'https://v.test/a.mp4'
    && calls[3].body.image?.url === 'data:image/png;base64,AAAA' && calls[3].body.aspect_ratio === undefined
    && failed?.code === 'MEDIA_FAILED' && /no/.test(failed.message), JSON.stringify(calls).slice(0, 400));

  const custom = MD.VIDEO_SERVICES.filter((x) => x.id.startsWith('custom-'));
  const mine = MD.resolveMedia({ video: { service: 'custom-ark', apiKey: 'k', baseUrl: 'https://relay.test/api/v3', model: 'some-new-video-model' } }, 'video', {});
  check('VID80-2 any video model at any address: video services share no one format, so a custom entry names whose format the address speaks (OpenRouter, Grok, 火山方舟, 硅基流动, 阿里云百炼, MiniMax, 智谱); it is not used until the address and the model are filled in, and then called in that format',
    custom.length === 7 && custom.every((x) => !x.baseUrl && !x.model && x.label.startsWith('自定义地址和模型（接口格式同 '))
    && custom.map((x) => x.kind).join() === 'openrouter,xai,ark,siliconflow,dashscope,minimax,zhipu'
    && MD.resolveMedia({ video: { service: 'custom-ark', apiKey: 'k' } }, 'video', {}) === null
    && mine?.kind === 'ark' && mine.baseUrl === 'https://relay.test/api/v3' && mine.model === 'some-new-video-model');

  // The human: 「openrouter」.
  const seen = [];
  const replies = [
    { id: 'j1', polling_url: 'https://openrouter.ai/api/v1/videos/j1', status: 'pending' },
    { id: 'j1', status: 'in_progress' },
    { id: 'j1', status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/j1/content?index=0'] },
    { id: 'j1', status: 'completed', urls: ['https://cdn.test/signed.mp4'], unsigned_urls: ['https://openrouter.ai/api/v1/videos/j1/content?index=0'] },
    { id: 'j1', status: 'completed', unsigned_urls: ['https://elsewhere.test/v.mp4'] },
    { id: 'j1', status: 'failed', error: 'Content policy violation' },
  ];
  const orFetch = async (url, init = {}) => { seen.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.authorization || '' }); return new Response(JSON.stringify(replies.shift()), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const or = MD.resolveMedia({ video: { service: 'openrouter', apiKey: 'or-key', model: 'bytedance/seedance-2.0' } }, 'video', {});
  const orTask = await MD.submitVideo(or, { prompt: '海边', size: '1280x720', imageDataUrl: 'data:image/png;base64,BBBB' }, { fetchImpl: orFetch });
  const o1 = await MD.checkVideo(orTask, 'or-key', { fetchImpl: orFetch });
  const o2 = await MD.checkVideo(orTask, 'or-key', { fetchImpl: orFetch });
  const o3 = await MD.checkVideo(orTask, 'or-key', { fetchImpl: orFetch });
  const o4 = await MD.checkVideo(orTask, 'or-key', { fetchImpl: orFetch });
  const o5 = await MD.checkVideo(orTask, 'or-key', { fetchImpl: orFetch }).catch((err) => err);
  const dir2 = await fsp.mkdtemp(path.join(os.tmpdir(), 'vid80-'));
  const got = [];
  const saved = await MD.saveVideo(o2.url, { workspaceDir: dir2, fetchImpl: async (url, init = {}) => { got.push({ url: String(url), auth: init.headers?.authorization || '' }); return new Response(Buffer.from('mp4'), { status: 200, headers: { 'content-type': 'video/mp4' } }); } });
  await fsp.rm(dir2, { recursive: true, force: true }).catch(() => {});
  check('VID80-3 OpenRouter makes videos with one key for many makers (Veo, Seedance, Wan, Hailuo; any id from its list can be typed): the job is started and asked about the way its docs say, a first picture goes as the first frame, a signed address is taken when there is one, and its own address is downloaded with the key - which goes to OpenRouter only, never to another host',
    or?.kind === 'openrouter' && or.model === 'bytedance/seedance-2.0' && seen[0].url === 'https://openrouter.ai/api/v1/videos' && seen[0].method === 'POST'
    && seen[0].body.frame_images?.[0]?.frame_type === 'first_frame' && seen[0].body.frame_images[0].image_url.url === 'data:image/png;base64,BBBB' && seen[0].body.aspect_ratio === undefined && seen[0].auth === 'Bearer or-key'
    && orTask.taskId === 'j1' && seen[1].url === 'https://openrouter.ai/api/v1/videos/j1' && o1.done === false && o1.status === 'in_progress'
    && o2.done === true && o2.url?.url === 'https://openrouter.ai/api/v1/videos/j1/content?index=0' && o2.url.apiKey === 'or-key'
    && o3.url === 'https://cdn.test/signed.mp4' && o4.url === 'https://elsewhere.test/v.mp4'
    && o5?.code === 'MEDIA_FAILED' && /Content policy/.test(o5.message)
    && /^generated\/.+\.mp4$/.test(saved) && got[0].auth === 'Bearer or-key' && got[0].url.includes('/videos/j1/content'), JSON.stringify({ seen: seen[0], o2, got }).slice(0, 500));

  // --- the machines among themselves: nothing in the clear --------------------------------------------
  const asked = [];
  const plainFetch = async (url) => { asked.push(String(url)); return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const sealedFetch = async (_desc, p) => { asked.push('relay' + p); return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const dir3 = await fsp.mkdtemp(path.join(os.tmpdir(), 'door80c-'));
  const hubs = PE.createPeers({ file: path.join(dir3, 'peers.json'), fetchImpl: plainFetch, relayFetchImpl: sealedFetch });
  await hubs.set([
    { name: 'far', url: 'http://203.0.113.9:4390', token: 'tokentoken12', relay },
    { name: 'tail', url: 'http://203.0.113.10:4390', tailnetUrl: 'http://100.64.0.9:4390', token: 'tokentoken13' },
    { name: 'home', url: 'http://192.168.1.9:4390', token: 'tokentoken14', relay },
    { name: 'bare', url: 'http://203.0.113.11:4390', token: 'tokentoken15' },
  ]);
  for (const n of ['far', 'tail', 'home', 'bare']) await hubs.call(hubs.find(n), 'GET', '/api/health');
  const probe = await hubs.call(hubs.find('far'), 'GET', '/api/health', { base: 'http://203.0.113.9:4390' }).then(() => 'sent', (err) => err.code);
  await fsp.rm(dir3, { recursive: true, force: true }).catch(() => {});
  check('DOOR80-7 the machines among themselves send nothing in the clear: a server on the internet with a relay or a Tailscale address is asked there and never at its plain http address (its login for that machine went along with every question - 11-30, the latency list said so), a probe of that one address is refused too; an address at home is used as before, and a machine with no other way is still reached at the one it has',
    PE.inTheClear('http://203.0.113.9:4390') && !PE.inTheClear('http://192.168.1.9:4390') && !PE.inTheClear('http://100.64.0.9:4390') && !PE.inTheClear('https://203.0.113.9') && !PE.inTheClear('http://example.test:4390')
    && asked.join() === 'relay/api/health,http://100.64.0.9:4390/api/health,http://192.168.1.9:4390/api/health,http://203.0.113.11:4390/api/health'
    && probe === 'PEER_UNREACHABLE', JSON.stringify({ asked, probe }));
}
