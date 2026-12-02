// 1.5.92: what a day with a bot on another machine showed on 12-02 - it never offered the form by itself,
// a key filled into the vault made no clip, it made the clip with the model that was set without a word,
// and a reply with a picture or a video left the reader above it. Called from smoke.mjs as a stage.
export async function fix1592Checks({ check, readText }) {
  const A = await import('../src/agent.mjs');
  const M = await import('../src/media.mjs');
  const T = await import('../src/tools.mjs');
  const agent = await readText('../src/agent.mjs');
  const tools = await readText('../src/tools.mjs');
  const server = await readText('../src/server.mjs');
  const apps = await readText('../public/app/main/09-apps.js');
  const bots = await readText('../public/app/main/04-bots.js');
  const css = await readText('../public/app/style.css');

  // --- 1: the bot offers, the human agrees ----------------------------------------------------------------------
  const login = A.loginAskLines({ name: '某站', reason: '要进后台看数据。' });
  const plain = A.loginAskLines({});
  check('ASK92-1 a bot that needs a secret offers the form itself and the human agrees with one tap: the rules say to call request_login at once for any password, key or token, never to ask for it pasted into the chat or saved in a file, and not to build a form page of its own; the chat line says what is needed and what for, and that 「填写」 opens the form and 「不用」 declines; the card is an offer first (填写 / 不用), then the form, then saved with 「重新填写」',
    login.summary === '等你填写「某站」的登录信息' && login.text.startsWith('需要「某站」的登录信息：要进后台看数据。') && login.text.includes('点下面卡片里的「填写」打开表单') && login.text.includes('不想填就点「不用」')
    && plain.text.startsWith('需要「这个网站」的登录信息。')
    && agent.includes('Never ask them to paste a secret into the chat or to save it in a file, and do not build a form page of your own.')
    && tools.includes('Call it yourself as soon as you need one: do not wait to be asked, and never ask them to paste a password, key or token into the chat or to put it in a file.')
    && apps.includes("const open = el('button', 'btn primary', '填写');") && apps.includes("const no = el('button', 'btn', '不用');") && apps.includes("const again = el('button', 'link-btn', '重新填写');")
    && apps.includes("const show = (which) => { ask.hidden = which !== 'ask'; form.hidden = which !== 'form'; saved.hidden = which !== 'saved'; };")
    && apps.includes('form.hidden = true;') && css.includes('.login-card [hidden] { display: none !important; }')
    // 1.5.91's lines are still there: where it saves, and where it looks.
    && apps.includes("await api(vaultUrl, { method: 'POST', body: { name, site: args.site || '', values } });"),
    JSON.stringify({ login, plain }));

  // --- 2: a service key goes where it is used -------------------------------------------------------------------
  const key = A.loginAskLines({ service_kind: 'video', service: 'openrouter', model: 'a/b', reason: '你点名要用它' });
  const group = A.loginCardArgs({ name: '某站', site: 'https://login.example.com', fields: ['账号', '密码'], reason: 'x', values: { 密码: 'never' }, service_kind: 'video', service: 'openrouter', model: 'a/b' });
  const fn = apps.match(/function serviceKeySet\(view, service, model\) \{[\s\S]*?\n\}/)?.[0] || '';
  let set = () => null;
  try { set = new Function(`${fn}; return serviceKeySet;`)(); } catch { /* shown below */ }
  const sets = [
    set({ hasKey: true, service: 'openrouter', model: 'a/b' }, 'openrouter', 'a/b'),
    set({ hasKey: true, service: 'openrouter', model: 'other' }, 'openrouter', 'a/b'),
    set({ hasKey: true, service: 'minimax', model: 'a/b' }, 'openrouter', 'a/b'),
    set({ hasKey: false, service: 'openrouter', model: 'a/b' }, 'openrouter', 'a/b'),
    set({ hasKey: true, service: 'openrouter', model: 'x' }, 'openrouter', ''),
    set(null, 'openrouter', ''),
  ];
  const far = server.slice(server.indexOf('// --- the service-key card of a bot on another machine (1.5.92)'), server.indexOf('// --- the login form of a bot on another machine (1.5.91)'));
  check('KEY92-2 the key of the service that makes pictures or videos is asked for on the same card and saved as the picture / video setting of the machine the bot works on - where its tools use it - not in the vault, whose values no tool can read (12-02: a key filled into the vault three times never made one clip); request_login takes service_kind, service and model and refuses a service it does not know; a bot on another machine: the key passes through once, the record has the service and the model, never the key; in a group the card knows what it asks for, and never carries a value',
    key.summary === '等你填写「OpenRouter」的密钥' && key.text.startsWith('需要「OpenRouter」的密钥，用来做视频：你点名要用它。') && key.text.includes('密钥直接存进这台机器的视频服务设置')
    && M.serviceName('video', 'openrouter') === 'OpenRouter' && M.serviceName('video', 'nope') === '' && M.shortServiceName({ label: 'xAI Grok Imagine（需要海外网络）' }) === 'xAI Grok Imagine'
    && JSON.stringify(group) === '{"name":"某站","site":"https://login.example.com","service_kind":"video","service":"openrouter","model":"a/b","fields":["账号","密码"]}'
    && JSON.stringify(sets) === '[true,false,false,false,true,false]'
    && tools.includes("service_kind: { type: 'string', enum: ['image', 'video'], description: 'A service key: which kind of making it is for.' },")
    && tools.includes("const svc = kind ? list.find((s) => s.id === String(args.service || '') && !s.id.startsWith('custom')) : null;")
    && tools.includes("if (!svc) throw toolError('BAD_SERVICE',")
    && agent.includes("if (name === 'request_login') Object.assign(ask.args, loginCardArgs(args));")
    && apps.includes("if (args.service_kind === 'image' || args.service_kind === 'video') return serviceKeyCard(item, args);")
    && apps.includes("const mediaUrl = machine ? `/api/peers/${encodeURIComponent(machine)}/media` : '/api/media';")
    && apps.includes("await api(`${mediaUrl}/${kind}`, { method: 'PUT', body });")
    && (far.match(/const peer = peerOnly\(req, state, params\);/g) || []).length === 2
    && far.includes("passOn(state, peer, 'PUT', `/api/media/${params.kind}`, { body: fields })")
    && far.includes("key: fields.apiKey !== undefined });") && !/audit\(\{[^}]*apiKey:/.test(far) && !/console\./.test(far)
    && !/apiKey/.test(far.slice(far.indexOf('const farMediaView'), far.indexOf('const farMedia = '))),
    JSON.stringify({ key, group, sets, far: far.length }));

  // --- 3: the bot knows what is set -----------------------------------------------------------------------------
  const granted = { isGranted: () => true };
  const lines = A.AgentRuntime.prototype.mediaLines.call({ mediaNow: () => ({ image: null, video: { name: 'MiniMax', model: 'm-1' } }), registry: granted }, {});
  const none = A.AgentRuntime.prototype.mediaLines.call({ mediaNow: () => ({ image: null, video: null }), registry: { isGranted: () => false } }, {});
  const base = { service: 'openrouter', model: 'a/b', imageModel: 'a/i2v', apiKey: 'k' };
  const other = T.modelOfSameService(base, 'c/d');
  check('SET92-3 a bot is told which service and model make pictures and videos on its machine, and what to do when the human names another: another model of the same service goes in the tool\'s model argument (the same key), a different service is asked for on a card - it does not make the clip with the one that is set without saying so (12-02: asked for one model, it used the one set and then asked for the key in the chat); a bot without those tools is told nothing',
    lines.join('\n').includes('Videos (video_generate): MiniMax, model m-1.') && lines.join('\n').includes('Pictures (image_generate): no service set yet.')
    && lines.join('\n').includes('Do not make it with the one set instead without saying so, and do not ask for the key in the chat.')
    && none.length === 0
    && other.model === 'c/d' && other.apiKey === 'k' && other.imageModel === undefined
    && T.modelOfSameService(base, '') === base && T.modelOfSameService(base, 'a/b') === base && T.modelOfSameService(null, 'c/d') === null
    && tools.includes("const service = modelOfSameService(typeof deps.getMedia === 'function' ? deps.getMedia('video') : null, args?.model);")
    && tools.includes("const service = modelOfSameService(typeof deps.getMedia === 'function' ? deps.getMedia('image') : null, args?.model);")
    && server.includes('runtime.mediaNow = () => Object.fromEntries(') && agent.includes('...this.mediaLines(bot),'),
    JSON.stringify({ lines, none: none.length, other }));

  // --- 4: the reply is followed down ----------------------------------------------------------------------------
  const grab = (name) => bots.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0] || '';
  let J = {};
  try { J = new Function(`const CHAT_HAND_MS = 1000; ${bots.match(/function readerScrolled\([^)]*\) \{[^\n]*\}/)?.[0] || ''}; ${grab('lastTimeIn')}; ${grab('repliesAfter')}; return { readerScrolled, lastTimeIn, repliesAfter };`)(); } catch { /* shown below */ }
  const list = [{ role: 'assistant', ts: 't1' }, { role: 'assistant', ts: 't2' }, { role: 'status' }];
  const got = J.readerScrolled ? {
    hand: [J.readerScrolled(5000, 4500), J.readerScrolled(5000, 3999), J.readerScrolled(5000, 0)],
    last: [J.lastTimeIn(list), J.lastTimeIn([{ role: 'status' }]), J.lastTimeIn(null)],
    fresh: [J.repliesAfter(list, J.lastTimeIn(list), false), J.repliesAfter(list, '', false), J.repliesAfter(list, 't1', false)],
  } : {};
  check('FOLLOW92-4 a reply with a picture or a video is followed down: only the reader\'s own hand (a wheel, a finger, a key, the scroll bar, within a second) takes them off the bottom - a list made taller by something that loaded, between the page\'s jump and that jump\'s scroll event, no longer counts as their doing (the human, 12-02: 「一出图或视频他就在最上面」) - and whatever makes a reply taller after it was drawn is followed while they are at the bottom; the button\'s count starts from the last line that has a time (a status line has none and everything counted as new: 「79」)',
    JSON.stringify(got) === '{"hand":[true,false,false],"last":["t2","",""],"fresh":[0,0,1]}'
    && bots.includes('else if (readerScrolled(now, chatHandAt)) { chatStick = false; chatHandAt = now; }')
    && bots.includes('if (nearBottom()) chatStick = true;')
    && !bots.includes("messagesEl?.addEventListener('scroll', () => { chatStick = nearBottom(); }, { passive: true });")
    && bots.includes("for (const type of ['wheel', 'touchstart', 'touchmove']) messagesEl?.addEventListener(type, chatHand, { passive: true });")
    && bots.includes('new ResizeObserver(() => { if (chatStick) jumpChat(messagesEl.scrollHeight); })')
    && bots.includes('if (chatGrowth) for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) chatGrowth.observe(n);')
    && bots.includes('jumpBase = { key, ts: lastTimeIn(list) }; jumpLive = 0; }'),
    JSON.stringify(got));
}
