// 1.5.106, from one machine's records of 12-03 and 12-04.
// A bot pressed 「发布」 on a video site, said published and public - truly, as it turned out - and was then sent back
// by the claim check over a cover picture that 「does not exist」: the picture lay in a folder of the workspace and the
// answer had named it without the folder. Looking again, it misread a dialog and took its true sentence back. The same
// false line came twice that day. Next to it: a press done by a page script comes back without the page, and a
// sentence that says it went out can rest on that alone; and such a press did not even count as a sending.
// Called from smoke.mjs as a stage.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export async function fix15106Checks({ check, readText }) {
  const J = (o) => String(JSON.stringify(o) ?? String(o)).slice(0, 1200);
  const A = await import('../src/agent.mjs');
  const agent = (await readText('../src/agent.mjs')).replace(/\r\n/g, '\n');
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'claims106-'));
  const cc = (text, receipts, o = {}) => A.checkClaims(text, receipts, { workspaceDir: ws, ...o });
  const UNSEEN = /没有看到页面/;

  const pick = { name: 'browser_click', args: { ref: '@e5' }, ok: true, did: '在 studio.example/upload 点了「公开」', out: false, saw: true };
  // An ordinary press: its own result carried the page after it.
  const press = { name: 'browser_click', args: { ref: '@e9' }, ok: true, did: '在 studio.example/upload 点了「发布」', out: true, saw: true };
  // The same press when the page could not be read after it.
  const blind = { ...press, saw: undefined };
  const script = { name: 'browser_eval', args: { expression: 'x.click()' }, ok: true, did: '在 studio.example/upload 用脚本点了「发布」', out: true };
  const look = { name: 'browser_snapshot', args: {}, ok: true };
  const note = { name: 'fs_write', args: { path: 'notes/log.md' }, ok: true };
  const said = '「雪景」已发布到视频站，公开可见。发布记录已回写。';

  // --- 1. a press that came back with the page is seen; one that did not is a press alone ----------------------
  {
    const ordinary = cc(said, [pick, press, note]);
    const byScript = cc(said, [look, pick, script, note]);
    const scriptSeen = cc(said, [pick, script, look, note]);
    const scriptThenStep = cc(said, [script, { name: 'browser_press', args: { keys: 'Tab' }, ok: true, out: false, saw: true }]);
    const noPage = cc(said, [pick, blind, note]);
    const lookFailed = cc(said, [script, { ...look, ok: false }]);
    const byPicture = cc(said, [script, { name: 'browser_screenshot', args: { path: 'a.png' }, ok: true }, { name: 'image_view', args: { path: 'a.png' }, ok: true }]);
    const onlyShot = cc(said, [script, { name: 'browser_screenshot', args: { path: 'a.png' }, ok: true }]);
    const at = agent.indexOf('const receipt = { name: call.name');
    check('CLAIM106-1 「已发布」 after an ordinary press stands - a click comes back with the page as it is after it, and that is a look -, while the same words after a press done by a page script, or after a press whose page could not be read, are sent back when nothing looked at the page afterwards (a look before it, a look that failed, a screenshot nobody looked at do not count; the page read, a later step that brought the page, a picture looked at do)',
      ordinary.length === 0 && scriptSeen.length === 0 && scriptThenStep.length === 0 && byPicture.length === 0
        && byScript.length === 1 && UNSEEN.test(byScript[0]) && byScript[0].includes('用脚本点了「发布」') && /browser_snapshot/.test(byScript[0])
        && noPage.length === 1 && UNSEEN.test(noPage[0]) && lookFailed.length === 1 && onlyShot.length === 1
        && A.unseenSend([pick, press, note]) === null && A.unseenSend([look, script, note]) === script && A.unseenSend([script, look]) === null && A.unseenSend([pick, note]) === null
        && agent.slice(at, at + 1600).includes("if (res && typeof res === 'object' && res.page && typeof res.page === 'object' && typeof res.page.text === 'string') receipt.saw = true;"),
      J({ ordinary, byScript, scriptSeen, scriptThenStep, noPage, lookFailed, byPicture, onlyShot }));
  }

  // --- 2. every way such a sentence is said, and what is not a claim ------------------------------------------
  {
    const inGroup = cc(said, [pick, script, note], { group: true });
    const groupNoPress = cc('已发布，等审核。', [note], { group: true });
    const groupSeen = cc(said, [pick, script, look], { group: true });
    const scripted = cc('已提交，等审核。', [{ ...script, did: '在 shop.example/form 用脚本点了「提交」' }]);
    const byPhone = cc('已发布，笔记在主页能看到。', [{ name: 'phone', args: { action: 'tap', target: '发布' }, ok: true, did: '在手机「笔记」点了「发布」', out: true }]);
    const byKey = cc('已发送。', [{ name: 'browser_type', args: { ref: '@e2', text: 'hi' }, ok: true, out: false, saw: true }, { name: 'browser_press', args: { keys: 'Enter' }, ok: true, out: false, saw: true }]);
    const bySteps = cc('已提交。', [{ name: 'browser_steps', args: { steps: [{ do: 'click', ref: '@e2' }] }, ok: true, did: '在 shop.example/form 点了「提交」', out: true, saw: true }]);
    const notYet = cc('用脚本点了发布，但还没有确认发出去没有，页面我还没看。', [pick, script]);
    const later = cc('稍后发布，等你点头。', [pick, script]);
    const carried = cc(said, [{ ...script, carried: true }, note]);
    const pressFailed = cc('已发布。', [pick, { ...script, ok: false }, { name: 'browser_click', args: { ref: '@e3' }, ok: true, did: '在 studio.example/upload 点了「关闭」', out: false, saw: true }]);
    const upload = cc('封面已提交审核。', [{ name: 'browser_upload', args: { path: 'a.png' }, ok: true, did: '在 studio.example/upload 上传了 a.png', out: true, saw: true }, press]);
    check('CLAIM106-2 the rule holds wherever the sentence is said - in a group as in a chat of one\'s own - and a step that went out counts as a sending however it was pressed (by a page script, several steps in one call, a key, a tap on the phone: said truly, it was sent back as 「nothing was sent」); left alone is what is not that claim: a group member who pressed nothing, a sentence that says it has not looked yet or will publish later, a press of an earlier turn, a press that failed',
      inGroup.length === 1 && UNSEEN.test(inGroup[0]) && groupNoPress.length === 0 && groupSeen.length === 0
        && scripted.length === 1 && UNSEEN.test(scripted[0]) && scripted[0].includes('用脚本点了「提交」')
        && byPhone.length === 0 && byKey.length === 0 && bySteps.length === 0
        && notYet.length === 0 && later.length === 0 && carried.every((p) => !UNSEEN.test(p)) && pressFailed.every((p) => !UNSEEN.test(p)) && upload.length === 0,
      J({ inGroup, groupNoPress, groupSeen, scripted, byPhone, byKey, bySteps, notYet, later, carried, pressFailed, upload }));
  }

  // --- 3. a file named without its folder ----------------------------------------------------------------------
  {
    fs.mkdirSync(path.join(ws, 'drafts', 'day1'), { recursive: true });
    fs.mkdirSync(path.join(ws, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(ws, '.cache'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'drafts', 'day1', 'cover_a.png'), 'x');
    fs.writeFileSync(path.join(ws, 'node_modules', 'pkg', 'only_there.png'), 'x');
    fs.writeFileSync(path.join(ws, '.cache', 'hidden.png'), 'x');
    const bareName = cc('封面 cover_a.png 已保存，成片也在。', []);
    const partPath = cc('封面已存到 day1/cover_a.png。', []);
    const nowhere = cc('封面 cover_b.png 已保存。', []);
    const wrongFolder = cc('封面已存到 day2/cover_a.png。', []);
    const inModules = cc('图片 only_there.png 已保存。', []);
    const inHidden = cc('图片 hidden.png 已保存。', []);
    const outside = cc('已保存到 ../cover_a.png。', []);
    check('CLAIM106-3 a file the answer names without its folder is looked for in the workspace before it is called missing: there in a folder (by its name, or by the end of its path) it is not a false claim - a cover picture was called missing twice in a day -, while a name that is nowhere, a wrong folder, or a file only inside a package or a hidden folder is still said as before',
      bareName.length === 0 && partPath.length === 0
        && nowhere.length === 1 && nowhere[0].includes('cover_b.png') && wrongFolder.length === 1 && inModules.length === 1 && inHidden.length === 1 && outside.length === 1,
      J({ bareName, partPath, nowhere, wrongFolder, inModules, inHidden, outside }));
  }

  // --- 4. the look through the folders is a short one ----------------------------------------------------------
  {
    let deep = ws;
    for (let i = 0; i < 8; i += 1) { deep = path.join(deep, `l${i}`); fs.mkdirSync(deep); }
    fs.writeFileSync(path.join(deep, 'far_down.png'), 'x');
    for (let i = 0; i < 12; i += 1) fs.mkdirSync(path.join(ws, `wide${String(i).padStart(2, '0')}`));
    fs.writeFileSync(path.join(ws, 'wide11', 'last_one.png'), 'x');
    const tooDeep = A.findInWorkspace(ws, 'far_down.png');
    const deepEnough = A.findInWorkspace(ws, 'far_down.png', { maxDepth: 9 });
    const cut = A.findInWorkspace(ws, 'last_one.png', { maxDirs: 4 });
    const whole = A.findInWorkspace(ws, 'last_one.png');
    const at = agent.indexOf('export function checkClaims(');
    const body = agent.slice(at, agent.indexOf('\n}\n', at));
    check('CLAIM106-4 that look is bounded - a few levels down, a few hundred folders, never above the workspace - and both ways an answer ends (the last words, a task\'s closing summary) are held against the same one check',
      tooDeep === false && deepEnough === true && cut === false && whole === true
        && A.findInWorkspace(ws, '../x.png') === false && A.findInWorkspace('', 'cover_a.png') === false && A.findInWorkspace(ws, '') === false
        && body.includes('const press = unseenSend(receipts);') && body.includes('if (full !== raw && workspaceDir && find(workspaceDir, raw)) continue;')
        && agent.includes('const problems = checkClaims(String(response.content), receipts,') && agent.includes('const problems = checkClaims(said, ctx.receipts,'),
      J({ tooDeep, deepEnough, cut, whole }));
  }

  fs.rmSync(ws, { recursive: true, force: true });
}
