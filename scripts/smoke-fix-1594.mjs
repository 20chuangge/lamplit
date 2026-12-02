// 1.5.94: three of the design questions that waited - how many chats wait shows in the tab's title, what is being
// written stays with the chat it was written for, and 「禁止的命令」 is named for what it does (those commands ask
// every time; they were never forbidden). The group's 「上一步停」 is checked with a scripted runtime in smoke.mjs
// (STOP94-1, STOP94-2). Called from smoke.mjs as a stage.
export async function fix1594Checks({ check, readText }) {
  const side = await readText('../public/app/main/04b-sidebar.js');
  const bots = await readText('../public/app/main/04-bots.js');
  const live = await readText('../public/app/main/06-live.js');
  const apps = await readText('../public/app/main/09-apps.js');
  const page = await readText('../public/index.html');
  const en = await readText('../public/i18n-en.js');

  const grab = (name) => side.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))?.[0] || '';
  let F = {};
  try { F = new Function(`const DRAFT_MAX = 4000; const DRAFTS_KEEP = 40; ${grab('titleWithCount')}; ${grab('draftsWith')}; return { titleWithCount, draftsWith };`)(); } catch { /* shown below */ }

  const titles = F.titleWithCount ? [F.titleWithCount('Lamplit · 个人助理', 0), F.titleWithCount('Lamplit · 个人助理', 2), F.titleWithCount('(2) Lamplit · 个人助理', 5), F.titleWithCount('(5) Lamplit', 0), F.titleWithCount('Lamplit', 120)] : [];
  check('TITLE94-3 how many chats wait on the human is in the tab\'s title - 「(2) Lamplit …」 - so a tab in the background shows it; no count when nothing waits, the old count is replaced and not stacked, and it is drawn whenever the list is',
    JSON.stringify(titles) === JSON.stringify(['Lamplit · 个人助理', '(2) Lamplit · 个人助理', '(5) Lamplit · 个人助理', 'Lamplit', '(99+) Lamplit'])
    && side.includes("document.title = titleWithCount(document.title, countWaiting(list));")
    && side.includes("return keys.filter((k) => rosterFilterMatch(k, 'needs')).length;")
    && bots.includes('  rosterDrawn(list); // 1.5.94'),
    JSON.stringify(titles));

  let drafts = {};
  const steps = [];
  if (F.draftsWith) {
    drafts = F.draftsWith(drafts, 'bot:a', '写到一半', 1); steps.push(drafts['bot:a']?.text);
    drafts = F.draftsWith(drafts, 'group:g', '另一段', 2); steps.push(Object.keys(drafts).length);
    drafts = F.draftsWith(drafts, 'bot:a', '   ', 3); steps.push('bot:a' in drafts);
    drafts = F.draftsWith(drafts, '', '没有聊天', 4); steps.push(Object.keys(drafts).length);
    let many = {};
    for (let i = 0; i < 45; i += 1) many = F.draftsWith(many, `bot:${i}`, 'x', i);
    steps.push(Object.keys(many).length, 'bot:44' in many, 'bot:0' in many, F.draftsWith({}, 'bot:a', 'y'.repeat(5000), 1)['bot:a'].text.length);
  }
  check('DRAFT94-4 what is being written stays with the chat it was written for: another chat has its own box and the first one\'s words come back with it, a reload keeps them, sending clears them; an empty box keeps nothing, only the latest 40 are kept and a draft is cut at 4000 characters; words already in the box when the page starts are left alone',
    JSON.stringify(steps) === JSON.stringify(['写到一半', 2, false, 1, 40, true, false, 4000])
    && side.includes('if (draftChat) draftKeep(draftChat, box.value);') && side.includes("box.value = draftsRead()[key]?.text || '';")
    && side.includes('if (!key || (first && box.value)) return;')
    && side.includes("document.addEventListener('input', (event) => { if (event.target?.id === 'composer') draftKeep(); });")
    && live.includes('  draftForget(); // 1.5.94') && side.includes('draftsSync();'),
    JSON.stringify(steps));

  const old = ['禁止的命令', '禁止命令']; // the old names, by code points: a rename over this file must not turn them into the new one
  check('NAME94-5 「禁止的命令」 is called 「每次都要先问的命令」 - a command with one of those words asks every time, it was never forbidden (the built-in dangerous ones are still stopped, and the note says so); the settings page, the home row, the line a change leaves and the English all use the new name',
    page.includes('>每次都要先问的命令</div>') && page.includes('你写的规则和每次都要先问的命令。') && page.includes('内置的危险命令始终会拦下')
    && apps.includes("['每次都要先问的命令', `${(policy.extraDeny || []).length} 条自定义`, false],") && apps.includes("parts.push('删了一条每次都要先问的命令');") && apps.includes('parts.push(`以后「${c.addDeny}」每次都先问`);')
    && en.includes('"每次都要先问的命令": "Commands that always ask first",')
    && ![page, apps, en].some((t) => old.some((w) => t.includes(w))));
}
