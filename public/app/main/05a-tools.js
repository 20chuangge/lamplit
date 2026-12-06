'use strict';
// Lamplit page, part 5a: a tool call in the chat (split from 05-chat.js at its cap, 1.5.104) - the plain names of tools (TOOL_TEXT), what a call is about (describeTool), the takeover card, the tool chip.
/* Plain-language naming for tool calls. The transcript is read by a person,
   not by the model: no `routine_create · 已拒绝` blocks. Unknown names fall
   back to the raw id so a newly added tool is never invisible. */
const TOOL_TEXT = {
  vault_list: { label: '查看保险箱', title: '想看看保险箱里有哪些登录信息', impact: '只看名字，看不到密码。' },
  request_login: { label: '请你登录', title: '需要你填写登录信息', impact: '密码只进保险箱，不进聊天。' },
  browser_fill_secret: { label: '填入登录信息', title: '想把保险箱里的登录信息填进网页', impact: '助手看不到密码本身。' },
  request_takeover: { label: '请你接管屏幕', title: '需要你接管屏幕', impact: '你来操作这一步。' },
  image_view: { label: '看图片', title: '想看一张图片', impact: '只读取，不改动。' },
  cli_agent_run: { label: '交给编程助手', title: '想把写代码的活交给 Claude Code / Codex / Cursor / Qoder', impact: '用你的订阅额度，在工作区的一个文件夹里写文件；勾了「运行命令」时还会运行命令。' },
  briefing_collect: { label: '汇总近况', title: '想汇总各台机器的近况', impact: '只读取，不改动。' },
  page_save: { label: '做页面', title: '想把结果做成一个页面', impact: '页面存进工作区的页面库。' },
  file_send: { label: '发文件到另一台机器', title: '想把一个文件发到另一台机器', impact: '那台机器的工作区里会多一个文件。' },
  file_fetch: { label: '从另一台机器取文件', title: '想从另一台机器取回一个文件', impact: '这台机器的工作区里会多一个文件。' },
  group_list: { label: '查看群', title: '想看看有哪些群', impact: '只读取名单。' },
  group_update: { label: '修改群', title: '想修改一个群', impact: '群的名字或成员会变。' },
  group_delete: { label: '删除群', title: '想删除一个群', impact: '群和它的聊天记录会被删掉。' },
  settings_get: { label: '查看设置', title: '想看看这台机器的设置', impact: '只读取，不改动。' },
  settings_update: { label: '修改设置', title: '想修改这台机器的设置', impact: '设置会改变，之后的对话按新设置来。' },
  ui_get: { label: '查看界面状态', title: '想看看界面现在的状态', impact: '只读取，不改动。' },
  ui_set: { label: '调整界面', title: '想调整界面', impact: '界面显示会变。' },
  image_generate: { label: '生成图片', title: '想生成图片', impact: '会调用生图服务，按张计费（通常几分钱）；图片存进工作区。' },
  video_generate: { label: '生成视频', title: '想生成一段视频', impact: '会调用生视频服务，按条计费，比图片贵；要等几分钟。' },
  shell: { label: '执行命令', title: '想在这台电脑上运行一条命令', impact: '命令会以你当前的用户身份运行，可能出现你没预料到的改动。' },
  phone: { label: '操作手机', title: '想在你的手机上做一步', impact: '会在手机上点、滑或输入；付款、删除、同意条款每次都会先问你。手机锁着时不会去解锁。' },
  desktop_ui: { label: '操作桌面程序', title: '想在后台操作一个桌面程序', impact: '会在那个窗口里按按钮或填文字，不动你的鼠标。' },
  fs_write: { label: '写入文件', title: '想写入一个文件', impact: '如果同名文件已经存在，里面的内容会被覆盖。' },
  machine_switch: { label: '交给另一台机器', title: '想把一件事交给另一台机器', impact: '窗口不动，那台上的助手接着做。' },
  machine_note: { label: '记下机器适合干什么', title: '想记下一台机器适合干什么', impact: '主助理以后按这一句挑机器。' },
  x_post: { label: '在 X 上发帖', title: '想在 X 上发一条帖子', impact: '直接发到 X，发完告诉你；在 设置 → 审批 里可以改成先给你看草稿。' },
  post_draft: { label: '定稿再发', title: '想先给你看要发出去的草稿', impact: '照定下的稿去发，一字不改；在 设置 → 审批 里打开「先给我看草稿」后，每一条先给你看。' },
  follow_up: { label: '约好回头看', title: '想约个时间回头看一眼', impact: '到时候它自己回来看，有新情况才告诉你。' },
  watch_folder: { label: '盯着一个文件夹', title: '想盯着一个文件夹', impact: '里面出现新文件时，它会自己来处理。' },
  bot_adjust: { label: '改助手', title: '想改一个助手', impact: '同意后马上生效，可以撤销。' },
  machine_list: { label: '查看机器', title: '想看看有哪些机器', impact: '只读取名单。' },
  fs_delete: { label: '删除文件', title: '想删除一个文件或文件夹', impact: '删掉之后，Lamplit 里没有撤销按钮。' },
  fs_mkdir: { label: '新建文件夹', title: '想新建一个文件夹', impact: '只会在工作区里加一个目录，不改动已有文件。' },
  fs_read: { label: '读取文件', title: '想读取一个文件', impact: '只会读取内容，不会改动它。' },
  fs_list: { label: '查看目录', title: '想看看目录里有什么', impact: '只会读取文件名，不会改动任何东西。' },
  routine_create: { label: '创建定时任务', title: '想创建一个会自己重复跑的任务', impact: '创建后会按计划一直自动运行，直到你把它停掉。' },
  routine_run: { label: '运行定时任务', title: '想立刻运行一个定时任务', impact: '它会马上在后台跑一轮，结果记进历史。' },
  routine_list: { label: '查看定时任务', title: '想看看有哪些定时任务', impact: '只读取列表，不会改动。' },
  memory_write: { label: '记住一件事', title: '想记住一条信息', impact: '会写进长期记忆，以后的对话都会带上它。' },
  memory_read: { label: '读取记忆', title: '想看看记住了什么', impact: '只读取，不会改动。' },
  http_fetch: { label: '访问网址', title: '想访问一个网址', impact: '会向这个地址发出请求，对方能看到请求来源。' },
  browser_open: { label: '打开网页', title: '想打开一个网页', impact: '只是打开，不会提交任何表单。' },
  browser_click: { label: '点击网页', title: '想点击网页上的一个位置', impact: '可能触发页面上的操作，例如提交或下载。' },
  browser_type: { label: '填写网页', title: '想在网页里输入文字', impact: '会填进当前页面获得焦点的输入框。' },
  browser_press: { label: '在网页上按键', title: '想在网页上按一个键', impact: '按回车可能会提交表单或选中一个选项。' },
  browser_steps: { label: '在网页上连着做几步', title: '想在网页上连着做几步', impact: '点击、输入、按键一个接一个做，可能触发页面上的操作，例如提交。' },
  browser_scroll: { label: '滚动网页', title: '想滚动网页上的一处', impact: '只是把页面或页面里的列表往下、往上滚，不会点任何东西。' },
  budget_extend: { label: '超出今天的预算', title: '今天花到了每日预算，想接着做', impact: '同意后这个助手今天再放行一份预算；不同意它就停在这里。' },
  phone_allow: { label: '申请手机操作不用问', title: '想在手机上的这个 App 里自己发送、发布', impact: '你同意后，这个助手在这个 App 上做这类操作不再问你；付款仍然每次问。' },
  browser_upload: { label: '往网页上传文件', title: '想把工作区里的文件传到网页上', impact: '文件会交给当前网页，比如发笔记的配图。' },
  browser_eval: { label: '运行网页脚本', title: '想在网页里运行一段脚本', impact: '脚本能读取或改动当前页面的内容。' },
  browser_download: { label: '下载文件', title: '想下载一个文件', impact: '文件会保存到这台电脑上。' },
  browser_screenshot: { label: '网页截图', title: '想给网页截一张图', impact: '只读取当前页面，不会改动。' },
  browser_snapshot: { label: '读取网页', title: '想读取网页上的内容', impact: '只读取页面结构，不会改动。' },
  browser_status: { label: '查看浏览器', title: '想看看浏览器是否打开着', impact: '只读取状态。' },
  browser_close: { label: '关闭浏览器', title: '想关上浏览器', impact: '会关闭当前打开的浏览器窗口。' },
  bot_message: { label: '转交给同事', title: '想把任务交给另一位助手', impact: '对方会用自己的工具和记忆独立完成，再回来汇报。' },
  bot_pass: { label: '交给下一位同事', title: '想把下一步交给另一位助手', impact: '对方接着做，这一位不等回复就结束。' },
  routine_update: { label: '改定时任务', title: '想修改一条定时任务', impact: '改的是别的助手名下的任务，所以先问你。' },
  routine_delete: { label: '删定时任务', title: '想删除一条定时任务', impact: '删的是别的助手名下的任务，所以先问你；删了就不会再跑。' },
  task_move: { label: '把任务搬到另一台机器', title: '想把这件事换到另一台机器上接着做', impact: '任务清单、进度和相关文件会传到那台机器；网站登录不会跟过去。' },
  group_handover: { label: '交给群里做', title: '想把整件事交给一个群', impact: '群里的协调者接手安排，结果发在群里。' },
  tell_human: { label: '请你拍板', title: '有件事需要你决定', impact: '在对话、手机和飞书里告诉你。' },
  tool_request: { label: '申请工具', title: '想申请加上一些工具', impact: '同意后这个助手一直能用这些工具，可以在助手设置里关掉；有风险的操作照样会先问你。' },
  bot_create: { label: '新建助手', title: '想新建一个助手', impact: '列表里会多一个成员，拥有你授予的工具。' },
  bot_update: { label: '修改助手', title: '想改一个助手的设置', impact: '会改名字、职责或它可用的工具。' },
  bot_delete: { label: '删除助手', title: '想删除一个助手', impact: '它的对话记录和群里的位置会一起消失，无法恢复。' },
  bot_move: { label: '搬助手', title: '想把一个助手搬到另一台机器', impact: '它的记忆、聊天记录、定时任务和文件一起过去，这台机器上的收进归档。' },
  bot_list: { label: '查看助手', title: '想看看有哪些助手', impact: '只读取名单。' },
  group_create: { label: '新建群组', title: '想新建一个群组', impact: '会把几位助手拉进同一个对话。' },
  group_post: { label: '在群里发言', title: '想在群里发一条消息', impact: '群里所有成员都会看到。' },
  skill_save: { label: '保存技能', title: '想把这套做法保存成技能', impact: '会写进共享技能库，之后可以重复使用。' },
  skill_list: { label: '查看技能', title: '想看看有哪些技能', impact: '只读取列表。' },
  skill_read: { label: '读取技能', title: '想读一个技能的步骤', impact: '只读取内容。' },
  task_finish: { label: '结束任务', title: '想结束这一轮', impact: '它会停下来，把结果交给你。' },
  mcp_find_tools: { label: '找应用里的工具', title: '想在连接的应用里找合适的工具', impact: '只是查找，不做任何改动。' },
  mcp_call: { label: '用连接的应用', title: '想用连接应用里的一个工具', impact: '和直接调用那个工具一样，该问你的照样会问。' },
};

/** A connected app's tool (mcp__<server>__<tool>) as people read it (1.5.67): 「Notion · 更新页面」 (its title, or its name made readable), not mcp__m2c4a5__notion-update-page. */
function mcpToolHuman(name) {
  const m = String(name || '').match(/^mcp__([^_]+(?:_[^_]+)*)__(.+)$/); if (!m) return null;
  let servers = []; try { servers = mcpUi.servers || []; } catch { /* before the settings code ran */ }
  const server = servers.find((x) => x.id === m[1]), app = server?.name || '连接的应用', what = String((server?.tools || []).find((t) => t.name === m[2])?.title || '').trim() || m[2].replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { app, what, label: `${app} · ${what}` };
}
function mcpToolText(name) {
  const h = mcpToolHuman(name); return h ? { label: `「${h.label}」`, title: `想用「${h.app}」：${h.what}`, impact: '连接应用里的工具；在「设置 → 连接应用」里设成「始终允许」后就不再问你。' } : null;
}

function toolNameLabel(name) {
  return (TOOL_TEXT[name] && TOOL_TEXT[name].label) || mcpToolText(name)?.label || INTERNAL_TOOL_WORDS[name] || (/^[a-z]+(_[a-z]+)+$/.test(name || '') ? '处理' : name) || '操作';
}

function safeArgs(raw) {
  if (!raw) return {};
  if (typeof raw === 'string') {
    const parsed = safeParse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  }
  return typeof raw === 'object' ? raw : {};
}

function humanSchedule(schedule) {
  const s = String(schedule || '').trim();
  if (!s) return '';
  const every = /^every\s+(\d+)\s*(minutes?|hours?|seconds?|days?)$/i.exec(s);
  if (every) {
    const unit = /^m/i.test(every[2]) ? '分钟' : /^h/i.test(every[2]) ? '小时' : /^s/i.test(every[2]) ? '秒' : '天';
    return `每 ${Number(every[1])} ${unit}`;
  }
  const parts = s.split(/\s+/);
  if (parts.length === 5) {
    const [min, hour, dom, mon, dow] = parts;
    const hhmm = /^\d+$/.test(min) && /^\d+$/.test(hour)
      ? `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}` : '';
    if (hhmm && dom === '*' && mon === '*') {
      if (dow === '*') return `每天 ${hhmm}`;
      if (dow === '1-5') return `工作日 ${hhmm}`;
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      if (/^\d$/.test(dow)) return `每${names[Number(dow)]} ${hhmm}`;
    }
    if (/^\*\/\d+$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
      return `每 ${min.slice(2)} 分钟`;
    }
    return `按计划运行（${s}）`;
  }
  return s;
}

function describeTool(name, rawArgs) {
  const args = safeArgs(rawArgs);
  const base = TOOL_TEXT[name] || mcpToolText(name) || { label: name || '操作', title: `想使用「${name || '工具'}」`, impact: '' };
  const out = { label: base.label, title: base.title, impact: base.impact, detail: '', facts: [] };
  const set = (key, label, value) => {
    if (value === undefined || value === null || value === '') return;
    out.facts.push([label, String(value)]);
  };

  switch (name) {
    case 'shell':
      // What it does in plain words leads; the code is one click away (1.5.54, walkthrough 2.2).
      if (args.purpose) {
        out.title = String(args.purpose).trim().slice(0, 120);
        out.command = String(args.command || '').trim();
        out.impact = ''; // the why-line says what happens; 「可能出现你没预料到的改动」 under a plain headline only scared (1.5.54)
        break;
      }
      out.detail = String(args.command || '').trim();
      set('命令', '命令', out.detail);
      break;
    case 'fs_write': {
      const bytes = typeof args.content === 'string' ? args.content.length : 0;
      out.detail = args.path || '';
      if (args.mode === 'append') out.impact = '内容会追加到文件末尾，不会覆盖原有内容。';
      set('文件', '文件', args.path);
      if (bytes) set('大小', '写入大小', `${bytes} 个字符`);
      break;
    }
    case 'fs_delete':
      out.detail = args.path || '';
      set('文件', '文件', args.path);
      if (args.recursive) out.impact = '会连同文件夹里的所有东西一起删除，删掉之后没有撤销。';
      break;
    case 'fs_mkdir':
    case 'fs_read':
    case 'fs_list':
      out.detail = args.path || '';
      set('位置', '位置', args.path);
      break;
    case 'http_fetch':
      out.detail = args.url || '';
      set('地址', '网址', args.url);
      set('方法', '方式', (args.method || 'GET').toUpperCase());
      break;
    case 'browser_open':
    case 'browser_download':
      out.detail = args.url || '';
      set('地址', '网址', args.url);
      break;
    case 'browser_click': case 'browser_scroll':
      out.detail = args.selector || args.ref || args.text || '';
      set('目标', '目标', out.detail);
      break;
    case 'browser_type':
      out.detail = args.text ? `输入「${truncate(args.text, 60)}」` : '';
      set('内容', '输入内容', args.text ? truncate(args.text, 160) : '');
      break;
    case 'browser_press':
      out.detail = args.keys ? `按「${truncate(args.keys, 40)}」` : '';
      set('按键', '按键', args.keys || '');
      break;
    case 'browser_eval':
      out.detail = args.script || args.code || '';
      break;
    case 'routine_create': {
      const when = humanSchedule(args.schedule);
      out.detail = when;
      out.title = '想创建一个会自己重复跑的任务';
      set('做什么', '每次做什么', truncate(args.instruction || '', 160));
      if (args.name) set('名字', '任务名', args.name);
      break;
    }
    case 'routine_run':
      out.detail = args.id || '';
      set('任务', '任务编号', args.id);
      break;
    case 'memory_write':
      out.detail = truncate(args.text || '', 72);
      set('记住', '要记住的内容', truncate(args.text || '', 240));
      out.impact = args.scope === 'shared'
        ? '会写进所有助手共用的记忆。'
        : '只会写进这位助手自己的记忆，以后的对话都会带上它。';
      break;
    case 'bot_message': {
      const target = chatBotById(args.botId);
      out.detail = target ? target.name : (args.botId || '');
      out.title = `想把任务交给${target ? `「${target.name}」` : '另一位助手'}`;
      set('交给', '交给', target ? target.name : args.botId);
      set('任务', '要它做什么', truncate(args.text || '', 200));
      break;
    }
    case 'bot_create':
    case 'bot_update':
    case 'bot_delete':
      out.detail = args.name || args.id || '';
      set('助手', '助手', args.name || args.id);
      if (Array.isArray(args.tools) && args.tools.length) {
        set('工具', '可用的工具', args.tools.map(toolNameLabel).join('、'));
      }
      break;
    case 'group_create':
      out.detail = args.name || '';
      set('群名', '群名', args.name);
      if (Array.isArray(args.members)) set('成员', '成员', `${args.members.length} 位`);
      break;
    case 'group_post':
      out.detail = truncate(args.text || '', 72);
      set('内容', '要发的内容', truncate(args.text || '', 200));
      break;
    case 'phone': if (args.action === 'save_to_album') albumStepText(out, args, set); break; // files into the album (1.5.65), 07b-cards.js
    case 'skill_save':
      out.detail = args.name || '';
      set('技能', '技能名', args.name);
      break;
    default:
      break;
  }
  return out;
}

/** A bot handing its screen to the human: what to do, and two buttons. */
function takeoverCard(item) {
  const args = safeArgs(item.args) || {};
  const card = el('div', 'takeover-card');
  card.appendChild(el('div', 'takeover-title', '需要你接管屏幕'));
  card.appendChild(el('div', 'takeover-reason', String(args.reason || '完成这一步')));
  const row = el('div', 'btn-row');
  const go = el('button', 'btn primary', '接管屏幕');
  go.type = 'button';
  go.addEventListener('click', () => popupTakeover(item.from || '', true)); // 1.5.79: the one that asked, no second question
  const done = el('button', 'btn', '我弄好了，继续');
  done.type = 'button';
  done.addEventListener('click', async () => {
    if (desktopTakeover()) closeDesktopViewer();
    const input = $('composer');
    input.value = '我弄好了，继续';
    await send();
  });
  row.appendChild(go);
  row.appendChild(done);
  card.appendChild(row);
  card.appendChild(el('div', 'row-note', state.policy?.takeover === 'view'
    ? '这台机器的接管设成了「只能看」：要操作的话，先在 设置 → 审批 里改成「能看能控」。'
    : '密码、验证码只在屏幕上输入，不要发在聊天里。'));
  return card;
}

/**
 * Copy and paste between this computer and the remote desktop. noVNC only
 * offers a hidden side panel for it; here text copied over there lands in
 * this clipboard, and Ctrl/Cmd+V in the viewer pastes this clipboard there.
 */
function openClipDrawer() {
  const remote = document.querySelector('#pc-vnc-wrap iframe')?.contentDocument?.getElementById('noVNC_clipboard_text');
  if (remote?.value) $('clip-text').value = remote.value;
  if ($('clip-mine')) $('clip-mine').hidden = typeof window.desk?.clipboardRead !== 'function' && !(navigator.clipboard?.readText && window.isSecureContext);
  $('clip-scrim').classList.add('show');
  $('clip-drawer').hidden = false;
  setTimeout(() => $('clip-text').focus(), 60);
}

function closeClipDrawer() {
  $('clip-scrim').classList.remove('show');
  $('clip-drawer').hidden = true;
}

function bridgeClipboard(frame) {
  const win = frame.contentWindow;
  if (!win || win.__nsClipboard) return;
  win.__nsClipboard = true;
  const tick = setInterval(() => {
    if (!frame.isConnected) { clearInterval(tick); return; }
    const rfb = win.UI && win.UI.rfb;
    if (!rfb || rfb.__nsBridged) return; // noVNC makes a new one on reconnect
    rfb.__nsBridged = true;
    rfb.addEventListener('clipboard', async (event) => {
      const got = event.detail && event.detail.text;
      if (!got) return;
      const text = await pullRemoteClip(got);
      // The drawer shows it too, for when this device's clipboard is out of reach.
      const box = document.getElementById('clip-text');
      if (box) box.value = text;
      phoneClipWrite(text);
    });
  }, 1000);
  win.document.addEventListener('keydown', async (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || String(event.key).toLowerCase() !== 'v') return;
    const rfb = win.UI && win.UI.rfb;
    if (!rfb || rfb.viewOnly) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const mine = await phoneClipRead();
    const text = mine || document.getElementById('clip-text')?.value || '';
    const res = text ? await pushRemoteClip(rfb, text, { paste: true }) : null;
    if (res?.typed) return;
    // Ctrl is already down over there; send the V once the clipboard arrived.
    setTimeout(() => { rfb.sendKey(0x76, 'KeyV', true); rfb.sendKey(0x76, 'KeyV', false); }, 80);
  }, true);
}

/** Tool calls that put something in front of the human to act on. */
function isActionCard(name, item = null) {
  if (name === 'bot_message') return peerHandoffDone(item);
  return name === 'request_takeover' || name === 'request_login' || name === 'bot_adjust';
}

/** A hand-off to another machine that came back (its card shows in the chat). */
function peerHandoffDone(item) {
  return Boolean(item && item.name === 'bot_message' && !item.pending && item.ok && item.output?.machine);
}

function toolChip(item) {
  // A change made to a bot by talking (1.5.45): what changed, and 「撤销」.
  if (item.name === 'bot_adjust' && !item.pending && item.ok && item.output?.changed) return adjustDoneCard(item);
  if (item.name === 'bot_message' && !item.pending && item.ok && item.output?.machine) return handoffDoneCard(item);
  if (item.name === 'request_takeover' && !item.pending) return takeoverCard(item);
  if (item.name === 'request_login' && !item.pending) return loginCard(item);
  const info = describeTool(item.name, item.args);
  if (item.name === 'phone' && item.ok && !item.pending && Array.isArray(item.output?.saved)) info.detail = albumReceiptText(item.output); // what reached the phone (1.5.65)
  const details = el('details', 'chip');
  const summary = el('summary');

  // 「没有要改的」 is not a failure (1.5.58 beginner test: it showed red 「没成功」).
  const nothing = !item.pending && !item.ok && item.output?.error?.code === 'ADJUST_NOTHING';
  const state = item.pending ? 'pending' : item.ok || nothing ? 'ok' : 'fail';
  const icon = item.pending ? '⋯' : nothing ? '–' : item.ok ? '✓' : '✕';
  summary.appendChild(el('span', `chip-icon ${state}`, icon));

  const text = el('span', 'chip-text');
  text.appendChild(el('span', 'chip-name', info.label));
  if (info.detail) text.appendChild(el('span', 'chip-detail', truncate(info.detail, 64)));
  summary.appendChild(text);

  if (item.pending) summary.appendChild(el('span', 'chip-state', '进行中'));
  else if (item.denied) summary.appendChild(el('span', 'chip-state bad', '已拒绝'));
  else if (item.needsApproval) summary.appendChild(el('span', 'chip-state warn', '等你确认'));
  else if (item.ok) summary.appendChild(el('span', 'chip-state', '完成'));
  else if (nothing) summary.appendChild(el('span', 'chip-state', '没有要改的'));
  else summary.appendChild(el('span', 'chip-state bad', '没成功'));

  const args = safeArgs(item.args);
  const hasOutput = item.output !== undefined && item.output !== null && item.output !== '';
  const hasBody = Boolean(item.reason || info.facts.length || hasOutput);
  if (hasBody) {
    const more = el('span', 'chip-more');
    more.appendChild(el('span', 'when-closed', '详情'));
    more.appendChild(el('span', 'when-open', '收起'));
    summary.appendChild(more);
  }
  details.appendChild(summary);
  if (!hasBody) return details;

  const body = el('div', 'body');
  if (info.impact) body.appendChild(el('div', 'chip-impact', info.impact));
  if (item.reason) body.appendChild(el('div', 'muted tiny', reasonLabel(item.reason)));
  for (const [label, value] of info.facts) {
    const line = el('div', 'chip-fact');
    line.appendChild(el('span', 'chip-fact-k', label));
    line.appendChild(el('span', 'chip-fact-v', value));
    body.appendChild(line);
  }

  const raw = {};
  if (Object.keys(args).length) raw['参数'] = args;
  if (hasOutput) raw['结果'] = item.output;
  if (Object.keys(raw).length) {
    const tech = el('details', 'tech');
    tech.appendChild(el('summary', null, '技术细节'));
    tech.appendChild(el('pre', 'tech-pre', JSON.stringify(raw, null, 2)));
    body.appendChild(tech);
  }
  details.appendChild(body);
  return details;
}
