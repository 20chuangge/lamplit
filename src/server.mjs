/**
 * server.mjs - node:http, no framework, no dependencies.
 *
 * REST for state, SSE for liveness. Every route returns JSON (except the static
 * files) and every failure returns { error: { code, message } } with a real
 * status code, so the UI never has to guess.
 *
 * Start:  node src/server.mjs        (PORT=0 picks a free port)
 * Ready:  prints one line of JSON {"event":"ready","port":N,...} on stdout, which
 *         is what scripts/smoke.mjs parses. Human logging goes to stderr.
 */

import { explainModelError } from './modelerrors.mjs';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn as spawnChild, spawnSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { pathToFileURL, fileURLToPath } from 'node:url';

import {
  P,
  ensureDirs,
  uid,
  nowIso,
  EventBus,
  readAudit,
  readJsonl,
  readJsonSync,
  readJson,
  writeJsonAtomic,
  writeJsonSyncAtomic,
  appendJsonl,
  sessionFile,
  audit,
} from './store.mjs';
import {
  loadAssistantConfig,
  listBots,
  getBot,
  createBot,
  updateBot,
  deleteBot,
  deletedBotNames,
  setPrimaryBot,
  lastMessagePreview,
  findAvatarFile,
  avatarMimeForExt,
  saveAvatarImage,
  removeAvatarImage,
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  migrateSeedGrants,
  migrateBaseGrants,
  migrateBuiltinNames,
  migrateAppName,
  migrateDefaultAvatars,
  writeAssistantConfig,
} from './bots.mjs';
import { computerSnapshot, captureScreen } from './computer.mjs';
import { createRegistry } from './tools.mjs';
import { ApprovalQueue, effectivePolicy, APPROVAL_LEVELS, phraseToPattern, invalidDenyPatterns } from './approvals.mjs';
import { readUsageRecords, recentRecords, summarizeUsage, readUsageSettings, saveUsageSettings, readUsageAlert, localDay, forgetSpent, knownPrice, spendRate, fixHandPrices, noteUsage, noteBalance, balancePace } from './usage.mjs';
import { normalizeRule } from './rules.mjs';
import { RoutineStore } from './routines.mjs';
import { AgentRuntime, recoverInterruptedTurns, joinParts, machineClockNote } from './agent.mjs';
import { applyEdits as applyDraftEdits, cleanEdits as cleanDraftEdits } from './drafts.mjs';
import * as memory from './memory.mjs';
import * as skills from './skills.mjs';
import * as groups from './groups.mjs';
import * as settingsModule from './settings.mjs';
import { publicProviderCatalogue } from './providers.mjs';
import * as providersModule from './providers.mjs';
import { configure as configureDesktops, desktopInfo, desktopSupport, ensureDesktop, listDesktops, stopDesktop, setDesktopHooks, setDesktopMode, getDesktopMode, desktopViewerOpened, ensureViewer, DESKTOP_IDLE_MS, fullDesktopInstalled, desktopEnv, desktopViewerPassword, desktopViewerSocket } from './desktops.mjs';
import { loadPlan } from './plans.mjs';
import { setClipboard, getClipboard, CLIPBOARD_MAX_CHARS, sudoInstall } from './clipboard.mjs';
import { createMcpManager } from './mcp.mjs';
import { createProvisioner, derpMapFor, isPublicIpv4, parseNetcheckText } from './remote.mjs';
import { bridgeWebSocket } from './wsbridge.mjs';
import { connectViaRelay, createRelayLink, openRelayForwarder, relayFetch, relayServerName } from './relaylink.mjs';
import { isPrivateIp } from './netguard.mjs';
import { enableFunnel, disableFunnel, funnelView, funnelPublicUrl, restoreFunnel } from './funnel.mjs';
import * as voiceModule from './voice.mjs';
import * as visionModule from './vision.mjs';
import * as mediaModule from './media.mjs';
import * as backupModule from './backup.mjs';
import { createVideoJobs } from './videojobs.mjs';
import { createFeishu, loadFeishu } from './feishu.mjs';
import { createPeers, friendlyHostname } from './peers.mjs';
import { createPhone, findAdb, imageExt, albumFiles } from './phone.mjs';
import { createPhoneLink, makePhoneExec } from './phonelink.mjs';
import { createPages, PAGE_HEADERS } from './pages.mjs';
import { collectBriefing, briefingInstruction } from './briefing.mjs';
import { resolveRemoteMember, isRemoteMember, askPeerBot } from './crossmachine.mjs';
import { moveBot, unpackBot, checkPack, moveSummary, MAX_PACK_BYTES } from './botmove.mjs';
import { moveSeats } from './groups.mjs';
import { searchChats, termsOf } from './chatsearch.mjs';
import { createRoster, cleanBotId, safeAvatar } from './roster.mjs';
import { createXAccount, X_DEVELOPER_URL } from './xpost.mjs';
import { createMachineNotes, suggestNote, machinesPrompt } from './machinenotes.mjs';
import { readOrder, writeOrder } from './rosterorder.mjs';
import { createAdjustments, undoAdjust, undoNote } from './adjust.mjs';
import { buildNudge } from './nudge.mjs';
import { createInitiative } from './initiative.mjs';
import { createTailscale, authKeyProblem, safeLoginUrl } from './tailscale.mjs';
import { listVault, putVault, deleteVault, sealVaultKey } from './vault.mjs';
import { masterKey, sealSecretFiles, refusedPlainFiles, noteTrustedFiles, noteNow, clearOldHubTmp } from './store.mjs';
import { createAttention } from './attention.mjs';
import { toolWords } from './abilities.mjs';
import { checkSandbox, sandboxStatus, clearOldBotTmp } from './sandbox.mjs';
import { checkRunner, setupRunner, syncGrants, autoSetupOnHub, isElevated } from './winrunner.mjs';
import { undoChanges, pruneTrash } from './trash.mjs';
import * as modelsModule from './models.mjs';
import { applyUpdate, compareVersions, currentBuild, isUpdate, installedSetupVersion, shippedSetupVersion, UPDATE_MAX_BYTES, verifyUpdate, readSignedPackage } from './selfupdate.mjs';
import { packApp, cleanupPack } from './bundle.mjs';
import {
  evaluateAuth,
  isSameOriginRequest,
  isAuthExemptPath,
  isAuthorityRequest,
  carriesLocalKey,
  isHubCall,
  VIA_HEADER,
  localKey,
  isPublicShellPath,
  isLoopbackHost,
  isSecureRequest,
  isLoopbackAddress,
  clientIp,
  safeEqual,
  sessionCookieHeader,
  sessionCookieName,
  SESSION_COOKIE,
  readCookie,
  createRateLimiter,
  createPairLinkStore,
  loadOrCreateSecurity,
  listLanAddresses,
  preferredLanAddress,
  lanUrlFor,
  tailnetAddress,
  pairingCodeExpired,
  renewPairingCode,
} from './auth.mjs';
import { loadDeviceStore, describeAgent, deviceKind, mayPushUpdate } from './devices.mjs';
import { realPathOf } from './realpath.mjs';
import { statInside, mkdirInside, readInside, writeInside } from './safefs.mjs';
import { ATTACH_MAX_ITEMS, FOLDER_MAX_BYTES, FOLDER_MAX_FILES, checkRelPath, folderLines, isFolderUploadPath, isImageName, listFolderFiles, safeFolderName, sizeText, taken } from './folderupload.mjs';
import { createUpdateChecker } from './updates.mjs';
import { dropPwshModulePath } from './childenv.mjs';
import { chatWindow } from './chatwindow.mjs';

// Started from a PowerShell 7 window, every powershell.exe (5.1) the hub starts would fail to load
// its own modules (1.5.63): PowerShell 7's PSModulePath goes, before anything is started.
if (process.platform === 'win32') dropPwshModulePath(process.env);

// One version for the hub and the app: package.json (shipped with every hub).
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
})();
// The build of this code (1.5.19): set by the release build, '' when running from the repository.
const BUILD = currentBuild(VERSION);
const HOST = process.env.HOST || '127.0.0.1';
const DEFAULT_PORT = Number(process.env.PORT ?? 4390);
const MAX_BODY_BYTES = 1024 * 1024;

/** ASSIST_REQUIRE_HTTPS=1 refuses plain HTTP from anything but loopback. */
const REQUIRE_HTTPS = /^(1|true|yes)$/i.test(String(process.env.ASSIST_REQUIRE_HTTPS || ''));

/**
 * Origins a native app is allowed to call this hub from. A Capacitor WebView
 * serves the app from https://localhost (Android) or capacitor://localhost
 * (iOS), which is a different origin from the hub, so the app needs CORS. Only
 * these fixed origins are allowed, and only with `Authorization: Bearer` - no
 * cookies, so `Access-Control-Allow-Credentials` is never sent.
 */
const APP_ORIGINS = new Set(
  String(process.env.ASSIST_APP_ORIGINS || 'https://localhost,http://localhost,capacitor://localhost')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * A certificate the owner put there. Two ways: the env pair (ASSIST_TLS_CERT /
 * ASSIST_TLS_KEY, full paths) or data/tls/cert.pem + data/tls/key.pem. Nothing
 * is generated: a self-signed cert that the browser has never met is worse than
 * saying "put Caddy in front", and docs/HTTPS.md explains both.
 */
function loadTls() {
  const fromEnvCert = process.env.ASSIST_TLS_CERT;
  const fromEnvKey = process.env.ASSIST_TLS_KEY;
  const dir = path.join(P.dataDir, 'tls');
  const certPath = fromEnvCert ? path.resolve(fromEnvCert) : path.join(dir, 'cert.pem');
  const keyPath = fromEnvKey ? path.resolve(fromEnvKey) : path.join(dir, 'key.pem');
  try {
    if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) return null;
    return { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
  } catch (err) {
    console.error(`[assistant] TLS files could not be read (${err.message}); staying on http`);
    return null;
  }
}

/** ASSIST_ALLOW_REMOTE=1 is the only way to expose this beyond loopback. */
function remoteAccessAllowed() {
  const value = String(process.env.ASSIST_ALLOW_REMOTE || '').toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

// ---------------------------------------------------------------------------
// bootstrap
// ---------------------------------------------------------------------------

/** Wire every module together. Exported so scripts/smoke.mjs could embed it too. */
export async function createAssistant({ port = DEFAULT_PORT, host = HOST } = {}) {
  await ensureDirs();
  // A restore the human confirmed before the restart (1.5.54) goes in first,
  // before anything below reads a bot, a key or a routine.
  {
    const restored = await backupModule.applyPendingRestore().catch((err) => ({ ok: false, problems: [err.message] }));
    if (restored) console.error(`[assistant] restore from a backup applied (${restored.mode || '?'}): ${restored.ok ? 'ok' : 'with problems'}${restored.problems?.length ? ` - ${restored.problems.join('; ')}` : ''}`);
    await backupModule.cleanRestoreLeftovers().catch(() => {});
  }

  // New releases add tools; existing installs only get them through this
  // additive migration (config seeds are copy-if-missing).
  const renamed = await migrateBuiltinNames();
  if (renamed) console.log(`[assistant] renamed ${renamed} built-in bot(s)`);
  if (await migrateAppName().catch(() => false)) console.log('[assistant] app name updated to Lamplit');
  const grayed = await migrateDefaultAvatars().catch(() => 0);
  if (grayed) console.log(`[assistant] ${grayed} bot(s) moved from an old default colour to gray`);
  await migrateBaseGrants().catch((err) => console.error('[bots] base grants:', err.message));
  const migrated = await migrateSeedGrants();
  if (migrated) console.log(`[assistant] migrated seed grants for ${migrated} bot(s)`);

  const config = await loadAssistantConfig();
  const workspaceDir = P.workspaceDir;
  config.workspaceDir = workspaceDir;

  // The desktop app's master key is here: seal key files still in plain text (SEC-14).
  // 1.5.61 (F11): no browser of an earlier run (1.5.60's had a debugging port) is left on a bot profile.
  await (await import('./browser.mjs')).sweepLeftoverBrowsers().catch((err) => console.error('[assistant] could not look for leftover browsers:', err.message));
  // 1.5.61 (F8): the hub's own temporary files are in data/tmp; a crash's leftovers go.
  await clearOldHubTmp().catch(() => {});
  await clearOldBotTmp().catch(() => {}); // the bots' own /tmp (strict sandbox), before any command runs
  if (masterKey()) {
    const sealedNow = await sealSecretFiles(P.dataDir).catch((err) => { console.error('[assistant] could not seal key files:', err.message); return []; });
    const vaultOk = await sealVaultKey();
    if (sealedNow.length) console.error(`[assistant] key files encrypted: ${sealedNow.join(', ')}`);
    if (!vaultOk) console.error('[assistant] the vault key cannot be opened with this computer\'s key; the vault stays locked');
  }
  // 1.5.61 (F9): what Lamplit last wrote in the files that decide what it trusts (made from what is there at the first start).
  const notedNow = await noteTrustedFiles(P.dataDir).catch((err) => { console.error('[assistant] could not note the trusted files:', err.message); return []; });
  if (notedNow.length) console.error(`[assistant] trusted files noted: ${notedNow.join(', ')}`);
  // Settings + secret are read once at boot; PUT /api/settings rewrites both and
  // swaps the live model client without a restart.
  const settings = await settingsModule.loadSettings();
  const apiKey = await settingsModule.loadSecret();
  const voice = await voiceModule.loadVoice();
  const vision = await visionModule.loadVision();
  const media = await mediaModule.loadMedia();
  const security = await loadOrCreateSecurity();
  // A danger rule that does not compile never matches: say so instead of
  // silently skipping it (SEC-07).
  const brokenRules = invalidDenyPatterns(effectivePolicy(config.policy || {}).denyPatterns);
  for (const bad of brokenRules) console.error(`[assistant] danger rule does not compile, it never matches: ${bad.pattern} (${bad.error})`);
  if (brokenRules.length) void audit({ kind: 'policy.invalid-deny', patterns: brokenRules.map((b) => b.pattern) }).catch(() => {});
  // Phones that paired with this hub, and the single-use links a QR code carries.
  const devices = await loadDeviceStore();
  const pairLinks = createPairLinkStore();

  const bus = new EventBus();
  const attention = createAttention({ file: path.join(P.dataDir, 'attention.json'), bus, pending: () => approvals.pendingRecords() });
  await attention.load();
  const approvals = new ApprovalQueue({
    timeoutMs: Number(config.policy.approvalTimeoutMs) || 10 * 60 * 1000,
    onAudit: (record) => audit(record),
    // Durability over cleverness: the pending list is written synchronously so a
    // kill -9 between "card shown" and "human clicks" cannot lose the card.
    onPersist: (records) => {
      try {
        writeJsonSyncAtomic(P.pendingFile, { updatedAt: nowIso(), approvals: records });
      } catch (err) {
        console.error('[approvals] could not write pending file:', err.message);
      }
    },
  });

  // Late-bound references: the routine runner needs the runtime, the
  // bot_message tool needs the runtime, and the registry is needed to build it.
  const refs = { runtime: null, routines: null, app: null };
  // A machine this one sets up gets this one's model, so it works at once.
  const provisioner = createProvisioner({
    modelToShare: () => {
      const s = state?.settings;
      if (!s?.provider || s.provider === 'mock') return null;
      return { provider: s.provider, baseUrl: s.baseUrl, model: s.model, apiKey: state.apiKey || '' };
    },
    voiceToShare: () => {
      const v = state?.voice;
      return v?.apiKey ? { baseUrl: v.baseUrl, model: v.model, apiKey: v.apiKey } : null;
    },
    visionToShare: () => {
      const v = state?.vision;
      return v?.apiKey ? { baseUrl: v.baseUrl, model: v.model, apiKey: v.apiKey } : null;
    },
    // A relay just installed (or installed again): remembered here and turned
    // on (第 2 步: the human installed it to use it).
    onRelayTunnel: async ({ host, port, fingerprint, join }) => {
      if (!state?.relayLink) throw Object.assign(new Error('relay link not started'), { code: 'REMOTE_RELAY_FAILED' });
      state.relayLink.configure({ host, port, relayFingerprint: fingerprint, join, dial: '', enabled: true });
      await audit({ kind: 'relay.link', enabled: true, host, port, installed: true }).catch(() => {});
      state.bus?.emit({ type: 'settings.changed', section: 'network' });
      // The other machines on the same relay learn its new port (an install again may move it).
      setTimeout(() => shareRelayWithMachines(state, { onlyHost: host }).catch(() => {}), 1000).unref?.();
    },
    // The relay was uninstalled: this computer forgets it, and the machines that used it turn their link off.
    onRelayRemoved: async ({ host }) => {
      if (!state?.relayLink) return;
      if (state.relayLink.view().host === String(host || '').toLowerCase()) state.relayLink.forget();
      await audit({ kind: 'relay.link', enabled: false, host, removed: true }).catch(() => {});
      state.bus?.emit({ type: 'settings.changed', section: 'network' });
      await Promise.all(state.peers.list().filter((p) => p.relay?.host === String(host || '').toLowerCase()).map((p) => {
        const peer = state.peers.find(p.name);
        return state.peers.json(peer, 'PUT', '/api/relay-link', { body: { enabled: false }, timeoutMs: 8000, noRelay: true }).catch(() => null);
      }));
    },
    // A machine added here joins the relay this computer uses (第 2 步).
    relayToShare: () => (state?.relayLink?.view().enabled ? state.relayLink.shareable() : null),
  });

  // Per-bot desktops read the VNC password the installer stored, if any.
  configureDesktops({ dataDir: P.dataDir });
  // Light or full desktops for the bots (Linux), and stopping the idle ones:
  // a desktop counts as in use while its bot's browser works.
  setDesktopMode(readJsonSync(path.join(P.dataDir, 'desktop.json'), {})?.mode || process.env.DESK_DESKTOP_MODE || 'light');
  // Full desktop picked (in 添加机器, or before XFCE was there): install it now, in the background.
  if (getDesktopMode() === 'full') setTimeout(() => startFullDesktopInstall(state, { quiet: true }), 20000).unref?.();
  {
    const { browserManagers } = await import('./browser.mjs');
    const managerOf = (botId) => browserManagers().find((m) => m.key === botId);
    setDesktopHooks({
      busy: (botId) => {
        const m = managerOf(botId);
        return Boolean(m?.session && (m.inFlight > 0 || Date.now() - (m.lastActivity || 0) < DESKTOP_IDLE_MS));
      },
      beforeStop: async (botId) => {
        const m = managerOf(botId);
        if (m?.session) await m.close().catch(() => {});
      },
    });
  }

  // Reports and dashboards bots make as web pages (the page library).
  refs.pages = createPages({ workspaceDir });
  // 1.5.45 第四步「替你想」: X with the human's own app (sealed), what each machine is
  // good for, the changes made to bots by talking (for undo).
  refs.xAccount = createXAccount({ file: path.join(P.dataDir, 'x-account.json') });
  await refs.xAccount.load().catch(() => {});
  refs.machineNotes = createMachineNotes({ file: path.join(P.dataDir, 'machine-notes.json') });
  await refs.machineNotes.load().catch(() => {});
  refs.adjustments = createAdjustments({ file: path.join(P.dataDir, 'bot-adjustments.json') });
  await refs.adjustments.load().catch(() => {});
  // The initiative layer (1.5.45): when a bot speaks up by itself. Its callbacks reach the hub once it is up.
  refs.initiative = createInitiative({
    file: path.join(P.dataDir, 'initiative.json'),
    bus,
    primaryId: () => refs.primaryId || 'chief',
    say: (botId, text, meta) => initiativeSay(refs.state, botId, text, meta),
    runTurn: (o) => initiativeTurn(refs.state, o),
    waiting: () => collectWaiting(refs.state),
    listDir: async (rel) => {
      const abs = path.resolve(workspaceDir, String(rel || '.'));
      const inside = abs === path.resolve(workspaceDir) || abs.startsWith(path.resolve(workspaceDir) + path.sep);
      if (!inside) return [];
      return (await fsp.readdir(abs, { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile()).map((e) => e.name);
    },
  });
  await refs.initiative.load().catch(() => {});

  // The human's phone on this computer (1.3.0): adb where they said, else found.
  // ...and, without the cable, the phone whose Lamplit app has 「让机器人用这部手机」 on (1.4.0).
  // The local key for the human's own app (1.5.27), made before anything listens.
  localKey(P.dataDir);
  // Logins of phones and browsers unused for 30 days go (1.5.30); checked again every day.
  try { devices.prune(); } catch { /* the list stays */ }
  setInterval(() => { try { devices.prune(); } catch { /* next day */ } }, 24 * 3600 * 1000).unref();
  refs.phoneLink = createPhoneLink({ bus });
  const adbHere = () => findAdb({ configured: phoneConfig().adbPath });
  refs.phone = createPhone({ adb: () => adbHere() || 'lamplit', exec: makePhoneExec({ adbPath: adbHere, link: refs.phoneLink }), workspaceDir });
  const registry = createRegistry({
    workspaceDir,
    config,
    getPhone: () => refs.phone,
    getRuntime: () => {
      if (!refs.runtime) throw new Error('agent runtime is not ready yet');
      return refs.runtime;
    },
    getRoutines: () => {
      if (!refs.routines) throw new Error('routines are not ready yet');
      return refs.routines;
    },
    // Resolved at call time: settings, voice and vision keys can change live.
    getVision: () => (refs.getVision ? refs.getVision() : null),
    getMedia: (kind) => (refs.getMedia ? refs.getMedia(kind) : null),
    getVideoJobs: () => refs.videoJobs || null,
    serviceSeen: (kind, problem, where) => refs.app?.serviceWatch?.seen(kind, problem, where), // 1.5.96
    getPeers: () => refs.peers || null,
    getRoster: () => refs.roster || null,
    getPages: () => refs.pages || null,
    getBriefing: () => refs.collectBriefing || null,
    getXAccount: () => refs.xAccount || null,
    getMachineNotes: () => refs.machineNotes || null,
    getAdjustments: () => refs.adjustments || null,
    getInitiative: () => refs.initiative || null,
  });

  const model = settingsModule.createModelFromSettings(settings, apiKey);
  // The memory/skills modules are already exactly the surface the tools and the
  // agent need, so they are passed through as namespaces.
  const memoryApi = memory;
  const skillsApi = skills;

  const routines = new RoutineStore({
    config,
    tickMs: 20000,
    runner: async (routine, { attended = false } = {}) => {
      const NO_CHANGE = /^[「"]?(没有变化|无变化|NO_CHANGE)[」"]?[。.!！]?$/i;
      const changeNote = (strict) => (routine.onlyChanges
        ? `（只在有变化时提醒我。${strict ? '你上一轮没有真的去查就说了没有变化。' : ''}先用工具把这件事重新查一遍，不要凭聊天记录判断；再和上次的结果比较。上次的结果：「${routine.lastReport ? routine.lastReport.slice(0, 1500) : '（第一次运行，没有上次）'}」。如果和上次相比没有值得告诉我的新变化，只回复「没有变化」四个字，别的都不要写。）`
        : '');
      // One run; collects what the bot says (to tell "nothing new" apart and to
      // send it on) and whether it used any tool (a "no change" it did not check is no answer).
      const once = async (strict) => {
        const turnId = uid('turn');
        const texts = [];
        let tools = 0;
        const off = bus.subscribe((ev) => {
          if (ev.turnId !== turnId) return;
          if (ev.type === 'message' && ev.final && ev.text && !ev.system) texts.push(String(ev.text));
          if (ev.type === 'tool.call' && ev.name !== 'task_finish') tools += 1;
        });
        try {
          const result = await refs.runtime.runTurn({
            botId: routine.botId,
            text: routine.instruction,
            hiddenNote: [routineSlotNote(routine), changeNote(strict)].filter(Boolean).join('\n\n'),
            source: 'routine',
            routineId: routine.id,
            unattended: !attended,
            turnId,
          });
          return { result, tools, report: texts.join('\n\n').trim() || String(result?.summary || '').trim() };
        } finally { off(); }
      };
      let { result, tools, report } = await once(false);
      if (routine.onlyChanges && NO_CHANGE.test(report) && tools === 0) ({ result, tools, report } = await once(true));
      const quiet = routine.onlyChanges && result?.status === 'success' && NO_CHANGE.test(report) && tools > 0;
      if (quiet) {
        attention.quiet(`bot:${routine.botId}`);
      } else if (routine.pushFeishu && report && refs.feishu) {
        await refs.feishu.push(`【${routine.name}】\n${report}`).catch((err) => console.error('[routines] feishu push failed:', err.message));
      }
      // A run that did not go through (1.5.45): its bot says so, through the initiative layer.
      if (result && !['success', 'needs_approval', 'cancelled'].includes(result.status)) {
        refs.initiative?.push({ kind: 'routine_failed', botId: routine.botId, text: `定时任务「${routine.name}」这次没跑成：${String(result.summary || result.status || '').slice(0, 120)}`, key: `routine:${routine.id}:${new Date().toDateString()}` });
      }
      return { ...result, quiet, report };
    },
  });
  refs.routines = routines;

  // The agent's bot/group tools call exactly the same functions as the REST
  // routes, so a bot-created group and a UI-created group are the same thing.
  // Deleting a bot ends what it left behind (1.5.32): its running task, its
  // approval cards (the badge kept counting one nobody could open) and its
  // routines (switched off, not deleted). The primary assistant is never
  // deleted here - the page and the bot_delete tool already said so.
  const removeBot = async (id, cfg, { forget = false } = {}) => {
    if (cfg && cfg.primaryBotId === id) throw httpError(400, 'BOT_PRIMARY_PROTECTED', '这是主助理，不能删：先把另一个助手设为主助理，再删这个。');
    const turns = (refs.runtime?.activeTurns() || []).filter((t) => t.botId === id);
    for (const t of turns) refs.runtime.cancel(t.turnId);
    const cards = approvals.cancelForBot(id);
    for (const r of cards) bus.emit({ type: 'approval.decided', approvalId: r.id, botId: r.botId, turnId: r.turnId, status: r.status, note: r.note, late: Boolean(r.late) });
    let routinesOff = 0;
    for (const r of (refs.routines?.list() || [])) {
      if (r.botId === id && r.enabled) { await refs.routines.update(r.id, { enabled: false }); routinesOff += 1; }
    }
    const gone = await getBot(id).catch(() => null);
    const result = await deleteBot(id, cfg);
    if (gone?.name && !forget) rememberFormerName(id, gone.name);
    // 1.5.91: what it had arranged to come back for (follow-ups, watched folders) goes with it.
    const arranged = await refs.initiative?.forgetBot?.(id).catch(() => null);
    return { ...result, cleared: { turns: turns.length, approvals: cards.length, routinesOff, ...(arranged?.followUps ? { followUps: arranged.followUps } : {}), ...(arranged?.watches ? { watches: arranged.watches } : {}) } };
  };
  const botsApi = { listBots, getBot, createBot, updateBot, deleteBot: removeBot };
  botsApi.moveBot = (id, machine) => moveBotFrom(refs.state, id, machine); // 1.5.82: the bot_move tool and the route are one function
  const runtime = new AgentRuntime({
    config,
    registry,
    model,
    bots: botsApi,
    groups,
    memory: memoryApi,
    skills: skillsApi,
    approvals,
    bus,
    getApp: () => refs.app,
    getPeers: () => refs.peers || null,
    machineName: () => selfMachineName(),
    balanceNote: () => refs.app?.balanceWatch?.note() || refs.app?.serviceWatch?.note() || '',
    // The main assistant's 「你的机器」 (1.5.45): each machine, whether it answers, what it is good for, its bots.
    machineBrief: async () => {
      if (!refs.roster || !refs.peers?.list().length) return [];
      const roster = await refs.roster.list().catch(() => []);
      await fillMachineNotes(refs.machineNotes, roster, refs.peers);
      return machinesPrompt({ notes: refs.machineNotes.all(), roster, here: selfMachineName() });
    },
  });
  refs.runtime = runtime;
  // tell_human also reaches Feishu when it is connected (push returns 0 when it is not).
  runtime.pushOut = (text) => refs.feishu?.push?.(text);
  // group_handover: a group in the shape a group turn needs, or why it cannot run.
  runtime.groupForRun = async (idOrName) => {
    const wanted = String(idOrName || '').trim();
    const group = (await groups.getGroup(wanted)) || (await groups.listGroups()).find((g) => g.name === wanted) || null;
    if (!group) return null;
    const blocker = groups.groupRunBlocker(group);
    if (blocker) return { error: blocker.message };
    const byId = await botsById();
    if (!byId.get(group.coordinatorId)) return { error: `"${group.name}" has no coordinator bot` };
    return { group: { id: group.id, name: group.name, coordinatorId: group.coordinatorId, members: groupMemberList(group, byId).map(({ avatar, ...m }) => m) } };
  };
  // Tasks a bot was working through before the app stopped go on by themselves.
  runtime.resumeTasks().then((n) => { if (n) console.log(`[tasks] picking up ${n} open task(s) in a moment`); }).catch((err) => console.error('[tasks] resume:', err.message));
  // So do the groups' task boards; one that waits for an answer is shown again (the sidebar's 等你回复).
  runtime.resumeBoards().then((n) => { if (n) console.log(`[boards] picking up ${n} group task board(s) in a moment`); }).catch((err) => console.error('[boards] resume:', err.message));
  // Which coding assistants on the human's subscription are ready here: bots
  // offer big programming work to them. Checked shortly after start, then hourly.
  if (process.env.DESK_CLI_WATCH !== '0') {
    const checkCli = () => refreshCliAgents(runtime).catch(() => {});
    setTimeout(checkCli, 20000).unref?.();
    setInterval(checkCli, 60 * 60 * 1000).unref?.();
  }

  // --- crash recovery ------------------------------------------------------
  // Restore cards a human had not answered yet, and explain every turn the
  // previous process did not get to finish.
  const savedPending = readJsonSync(P.pendingFile, null);
  if (savedPending?.approvals?.length) {
    const restored = approvals.restore(savedPending.approvals);
    if (restored) console.error(`[assistant] restored ${restored} pending approval(s) from the previous run`);
  }
  const recoveredTurns = await recoverInterruptedTurns({ bus });
  if (recoveredTurns.length) {
    console.error(`[assistant] marked ${recoveredTurns.length} interrupted turn(s) as needs_attention`);
  }

  // A price saved by hand before 1.5.29 that is the site's own gets the site's
  // peak rule, in the file too (1.5.50, B1: the cloud counted every call at the peak price).
  try { if (await fixHandPrices()) console.error('[assistant] usage prices: the site\'s peak rule added to a hand-saved price'); } catch { /* the ledger is optional */ }

  await routines.load();
  routines.start();

  // Each bot may talk to its own model (Settings → 模型 → 其他模型).
  runtime.modelFor = (bot) => modelsModule.modelForBot(bot);

  const state = {
    config,
    bus,
    approvals,
    attention,
    routines,
    registry,
    runtime,
    model,
    settings,
    apiKey, // never projected into a response; only `hasKey` leaves this module
    voice, // speech-to-text config; its key is write-only too
    vision, // image-understanding config; same rules
    media, // image / video generation config; same rules
    security,
    devices,
    pairLinks,
    workspaceDir,
    startedAt: Date.now(),
    host,
    port,
    lanUrl: null,
    pairingUrl: null,
    requireAuth: true,
    pairLimiter: createRateLimiter({ limit: 5, windowMs: 60_000 }),
    recoveredTurns,
    provisioner,
    uiState: {
      theme: null,
      timezoneMode: null,
      timezone: '',
      machine: null,
      panelOpen: false,
      tab: 'activity',
      updatedAt: null,
    },
  };
  refs.getVision = () => visionModule.resolveVision(state.vision, { settings: state.settings, chatKey: state.apiKey, voice: state.voice });
  refs.getMedia = (kind) => mediaModule.resolveMedia(state.media, kind, { voice: state.voice });
  // 1.5.92: the bots are told which service and model make pictures and videos here (never the key).
  runtime.mediaNow = () => Object.fromEntries(['image', 'video'].map((kind) => {
    const s = refs.getMedia(kind);
    const preset = s ? (kind === 'image' ? mediaModule.IMAGE_SERVICES : mediaModule.VIDEO_SERVICES).find((x) => x.id === s.service) : null;
    return [kind, s ? { name: mediaModule.shortServiceName(preset || { id: s.service }), model: s.model } : null];
  }));

  // Videos finish in the background. 1.5.67 (11-24, TikTok: after its 15 s cut, four more turns, one per clip,
  // each told 「告诉用户」): the bot hears - into its running turn, or one turn once every clip of that request is
  // in and its work still waits on them, or nothing now when it has moved on (its next turn knows). Never 「告诉用户」 per clip.
  const groupFor = async (job, botId) => {
    if (!job.groupId) return null;
    const g = await groups.getGroup(job.groupId).catch(() => null);
    if (!g || !g.members.includes(botId)) return null;
    // A video asked for in a group is shown in that group, by the bot that made it.
    const byId = new Map((await listBots()).map((b) => [b.id, b]));
    return { id: g.id, name: g.name, coordinatorId: g.coordinatorId, members: g.members.filter((id) => byId.has(id)).map((id) => ({ id, name: byId.get(id).name, role: byId.get(id).role })) };
  };
  const jobLine = (j) => (j.state === 'done' ? `视频生成好了：${j.path}（内容：${j.prompt}）` : `视频没有生成成功：${j.error}（内容：${j.prompt}）`);
  const jobEnded = async (job) => {
    if (!job.botId) return;
    // The file is the bot's own: it may clean it up without asking (1.5.67).
    if (job.path) { try { runtime.ownFilesFor().note(job.botId, job.path); } catch { /* record only */ } }
    const all = refs.videoJobs?.list?.() || [];
    const same = job.turnId ? all.filter((j) => j.botId === job.botId && j.turnId === job.turnId) : [job];
    const pending = same.filter((j) => j.state === 'running').length;
    const batch = pending ? [job] : same.filter((j) => j.state !== 'running');
    const line = batch.length > 1 ? `你之前提交的 ${batch.length} 个视频都有结果了：\n${batch.map((j) => `- ${jobLine(j)}`).join('\n')}` : `你之前提交的${jobLine(job)}`;
    const how = await runtime.jobFinished({ botId: job.botId, createdAt: job.createdAt, pending, line: pending ? `你之前提交的${jobLine(job)}（同一批还有 ${pending} 个在生成）` : line, group: await groupFor(job, job.botId) }).catch(() => 'none');
    // Made for a teammate's task: the bot the human talks to hears about it the same way.
    if (job.reportTo && job.reportTo !== job.botId && !pending) {
      const maker = await getBot(job.botId).catch(() => null);
      await runtime.jobFinished({ botId: job.reportTo, createdAt: job.createdAt, line: `你交给团队的视频（由「${maker?.name || job.botId}」提交）：${batch.map(jobLine).join('；')}` }).catch(() => {});
    }
    await audit({ kind: 'video.reported', botId: job.botId, jobId: job.id, how }).catch(() => {});
  };
  refs.videoJobs = createVideoJobs({
    file: path.join(P.dataDir, 'video-jobs.json'),
    getKey: () => refs.getMedia('video')?.apiKey || '',
    workspaceDir,
    onDone: jobEnded,
    onFail: jobEnded,
  });
  await refs.videoJobs.load();
  state.videoJobs = refs.videoJobs;

  // Connected apps (MCP): their tools join the registry while connected.
  state.mcp = createMcpManager({ registry, workspaceDir, version: VERSION, readFeishu: () => loadFeishu(path.join(P.dataDir, 'feishu.json')), publicUrl: () => funnelPublicUrl(), emit: () => bus.emit({ type: 'settings.changed', section: 'mcp' }) });
  registry.mcpGate = (bot, name) => state.mcp.allowed(bot, name);
  registry.mcpTrust = (name) => state.mcp.trustFor(name);
  await state.mcp.load().catch((err) => console.error('[assistant] mcp.json:', err.message));
  // In the background: an npx server may take a while to download.
  state.mcp.startAll().catch(() => {});

  // Feishu: the assistant in the phone's chat app, over a connection this
  // machine opens (no public address needed). Off until set up in Settings.
  const feishuBase = {
    bus,
    runtime,
    approvals: {
      resolve: (id, decision) => {
        const record = approvals.decide(id, decision, '飞书', 'feishu');
        if (!record) throw new Error('找不到这个审批');
        if (record.error) throw new Error(record.error);
        // Answered in Feishu: the question that card was closes, as on the page (1.5.65).
        runtime.humanAnswered?.(record.botId, { turnId: record.turnId });
        bus.emit({ type: 'approval.decided', approvalId: record.id, botId: record.botId, turnId: record.turnId, status: record.status, note: record.note, late: Boolean(record.late) });
      },
    },
    getBots: () => state.botsCache || [],
    // "@name" in Feishu also reaches bots on the human's other machines.
    resolveRemote: (ref) => resolveRemoteMember(refs.peers, ref),
    listRemote: () => (refs.peers ? refs.peers.rosters() : []),
    askRemote: ({ machine, botId, text }) => askPeerBot(refs.peers, refs.peers.find(machine), {
      botId,
      text: `${text}\n\n（这条消息是用户在手机飞书里发的，由另一台机器转给你；你的回答会发回飞书。做出的图片、视频写出路径，会一起发过去。）`,
      // 1.5.102: the human's own words go with it (`said`) - they pass the one door on that machine as in its own chat.
      handoff: { depth: 1, chain: ['feishu', botId], budgetLeft: 6, from: { bot: '飞书里的用户' }, said: { text: String(text || '').slice(0, 2000), direct: true } },
      workspaceDir,
    }),
    workspaceDir,
    machineName: () => selfMachineName(),
    // Voice messages in and out, through this machine's voice service.
    transcribe: (bytes, mime) => voiceModule.transcribe(voiceModule.resolveVoice(state.voice, state.settings, state.apiKey), bytes, mime),
    speak: async (text, botId) => {
      const tts = voiceModule.ttsFor(voiceModule.resolveVoice(state.voice, state.settings, state.apiKey), { ttsVoice: await voiceForBot(state, botId) });
      const bytes = await voiceModule.speak(tts, voiceModule.speakableText(text, 500), { format: 'opus' });
      return { bytes, durationMs: voiceModule.oggDurationMs(bytes) };
    },
  };
  state.feishu = createFeishu({ ...feishuBase, file: path.join(P.dataDir, 'feishu.json') });
  listBots().then((b) => { state.botsCache = b; }).catch(() => {});
  bus.subscribe((ev) => { if (ev.type === 'roster.changed') listBots().then((b) => { state.botsCache = b; }).catch(() => {}); });
  // 1.5.76: the balance is looked at after work, not only when the human opens the checkup.
  state.balanceWatch = createBalanceWatch({
    read: () => readLowBalance(state),
    onLow: (text) => { bus.emit({ type: 'balance.low', text }); void audit({ kind: 'balance.low', text }).catch(() => {}); },
  });
  bus.subscribe((ev) => { if (ev.type === 'turn.end' && !ev.aside) state.balanceWatch.check().catch(() => {}); });
  // 1.5.96: looking at pictures, making pictures and videos - told once when such an account turns out empty.
  state.serviceWatch = createServiceWatch({
    onLow: (text) => { bus.emit({ type: 'balance.low', text }); void audit({ kind: 'balance.low', text }).catch(() => {}); },
  });
  // 1.5.79: memory and disk, read every 5 minutes; told once when it turns low.
  let memLowBefore = false;
  state.resourceWatch = createBalanceWatch({
    gapMs: 4 * 60 * 1000,
    read: async () => {
      const load = machineLoad();
      let disk = {};
      try { const st = fs.statfsSync(P.dataDir); disk = { diskFreeGB: (st.bavail * st.bsize) / 1073741824, diskTotalGB: (st.blocks * st.bsize) / 1073741824 }; } catch { /* no reading: memory only */ }
      const out = lowResourceText({ ...load, ...disk }, memLowBefore);
      memLowBefore = out.memLow;
      return out.text;
    },
    onLow: (text) => { bus.emit({ type: 'machine.low', text }); void audit({ kind: 'machine.low', text }).catch(() => {}); },
  });
  setInterval(() => state.resourceWatch.check().catch(() => {}), 5 * 60 * 1000).unref();
  // What this machine has to say about itself, for the pages that show it from another machine.
  state.machineNotices = () => [state.balanceWatch?.low, ...(state.serviceWatch?.lows || []), state.resourceWatch?.low].filter(Boolean).map((text) => String(text).slice(0, 300));
  await state.feishu.load();
  refs.feishu = state.feishu;

  // Feishu apps of their own, one per bot (Notion §97.6 I2). data/feishu-apps.json
  // lists them; each keeps its credentials, pairing and people in
  // data/feishu-app-<id>.json, because Feishu gives a person a different id in
  // every app - each app pairs on its own.
  state.feishuApps = new Map();
  state.feishuAppsFile = path.join(P.dataDir, 'feishu-apps.json');
  state.feishuAppFile = (id) => path.join(P.dataDir, `feishu-app-${id}.json`);
  state.resolveFeishuBot = async (ref) => {
    const want = String(ref || '').trim();
    if (!want) return null;
    if (want.includes('@')) {
      const far = await resolveRemoteMember(refs.peers, want).catch(() => null);
      return far ? { botId: far.info.botId, machine: far.info.machine, name: far.info.name } : null;
    }
    const bot = (await listBots()).find((b) => b.id === want);
    return bot ? { botId: bot.id, machine: '', name: bot.name } : null;
  };
  state.startFeishuApp = async (meta) => {
    const inst = createFeishu({ ...feishuBase, file: state.feishuAppFile(meta.id), pinned: { botId: meta.botId, machine: meta.machine || '', name: meta.name } });
    await inst.load();
    state.feishuApps.set(meta.id, { meta, inst });
    return inst;
  };
  state.saveFeishuApps = () => writeJsonSyncAtomic(state.feishuAppsFile, [...state.feishuApps.values()].map((a) => a.meta));
  for (const meta of readJsonSync(state.feishuAppsFile, []) || []) {
    if (meta?.id && meta.botId) await state.startFeishuApp(meta).catch((err) => console.error('[feishu] app', meta.id, err.message));
  }

  // The daily briefing's facts about this machine (other machines answer for themselves).
  refs.collectBriefing = (hours = 24) => collectBriefing({
    hours,
    machine: state.uiState?.machine?.name || os.hostname(),
    listBots,
    readSession: (botId) => readJsonl(sessionFile(botId)),
    approvals,
    attention,
    pages: refs.pages,
    videoJobs: refs.videoJobs,
    routines: state.routines,
  });
  state.collectBriefing = refs.collectBriefing;

  // The human's other machines, as the desktop client hands them over: bots
  // here can hand work to bots there and move files, machine to machine.
  // 直连 (1.5.46): machines reached through the relay are tried directly too,
  // while this computer's 「先试直连」 is on.
  refs.peers = createPeers({
    file: path.join(P.dataDir, 'peers.json'),
    // Not on the relay's own server (1.5.48): through its relay it reaches the others just as cheaply, and its direct link showed on the PC as 'a device connected directly'.
    directWanted: () => Boolean(state.relayLink?.view?.().direct?.enabled && state.relayLink.view().direct.applies),
    directOptions: process.env.LAMPLIT_DIRECT_ALLOW_LOOPBACK === '1' ? { allowLoopback: true, endpointOptions: { bindHost: process.env.LAMPLIT_DIRECT_BIND || '', ipv6: false } } : {},
  });
  await refs.peers.load();
  state.peers = refs.peers;
  // One roster (1.5.42): the other machines' bots in this window's sidebar,
  // talked to from here; a message for a machine that is off waits here.
  refs.roster = createRoster({
    peers: refs.peers,
    bus,
    cacheFile: path.join(P.dataDir, 'peer-rosters.json'),
    outboxFile: path.join(P.dataDir, 'peer-outbox.json'),
    readUpload: async (rel) => {
      const p = String(rel || '');
      if (!/^uploads\//.test(p)) throw httpError(400, 'BAD_ATTACHMENT', 'attachments must be uploaded first');
      const abs = workspaceFile(state, p);
      return { bytes: await fsp.readFile(abs), name: path.basename(abs) };
    },
    // A folder upload (1.5.64): its files, to send one by one keeping the layout; null for a file.
    listUpload: async (rel) => {
      const p = String(rel || '').replace(/\/$/, '');
      if (!isFolderUploadPath(p)) return null;
      const abs = workspaceFile(state, p);
      const st = await fsp.stat(abs).catch(() => null);
      if (!st?.isDirectory()) return null;
      return { name: path.basename(abs), files: await listFolderFiles(abs, { max: FOLDER_MAX_FILES }) };
    },
    audit: (record) => audit(record).catch(() => {}),
    selfName: () => selfMachineName(),
  });
  state.roster = refs.roster;
  setInterval(() => { refs.roster.flush().catch(() => {}); }, 30000).unref?.();
  state.xAccount = refs.xAccount;
  state.machineNotes = refs.machineNotes;
  state.adjustments = refs.adjustments;
  state.initiative = refs.initiative;
  refs.state = state;
  // The initiative layer, once a minute: the hub's own events, then the daily note, follow-ups,
  // watched folders and what waits to be said (1.5.45).
  const initiativeTick = async () => {
    try { refs.primaryId = (await listBots()).find((x) => x.primary)?.id || state.config.primaryBotId || 'chief'; } catch { /* keep */ }
    await initiativeEvents(state).catch(() => {});
    await state.initiative.tick().catch((err) => console.error('[initiative]', err.message));
  };
  setTimeout(() => { void initiativeTick(); }, 30000).unref?.();
  setInterval(() => { void initiativeTick(); }, 60000).unref?.();
  state.phone = refs.phone;
  state.phoneLink = refs.phoneLink;
  state.pages = refs.pages;

  // Badges of bots and groups deleted by an older version (which kept them).
  try {
    const [liveBots, liveGroups] = await Promise.all([listBots(), groups.listGroups()]);
    attention.prune([...liveBots.map((b) => `bot:${b.id}`), ...liveGroups.map((g) => `group:${g.id}`)]);
  } catch { /* never block startup on this */ }

  // -------------------------------------------------------------------------
  // product-state callbacks used by the primary bot's settings/ui tools
  // -------------------------------------------------------------------------

  state.settingsView = () => ({
    app: { name: state.config.name, version: VERSION },
    model: settingsModule.publicModel(state.settings, state.apiKey),
    timezone: state.settings.timezone || '',
  });

  state.updateSettings = async (patch = {}) => {
    const source = patch && typeof patch === 'object' ? patch : {};
    const clean = {};
    for (const key of ['provider', 'baseUrl', 'model', 'timezone']) {
      if (source[key] !== undefined) clean[key] = source[key];
    }
    const next = await settingsModule.saveSettings(clean);
    if (typeof source.apiKey === 'string') {
      state.apiKey = await settingsModule.saveSecret(source.apiKey);
    }
    state.settings = next;
    state.model = settingsModule.createModelFromSettings(state.settings, state.apiKey);
    state.runtime.setModel(state.model);
    state.bus.emit({
      type: 'settings.changed',
      section: 'model',
      settings: settingsModule.publicModel(state.settings, state.apiKey),
    });
    return state.settingsView();
  };

  const UI_THEMES = new Set(['dark', 'light', 'system']);
  const UI_TZ_MODES = new Set(['local', 'target', 'manual']);
  const UI_TABS = new Set(['activity', 'computer', 'skills', 'routines', 'memory']);

  function cleanUiPatch(patch = {}) {
    const clean = {};
    if (UI_THEMES.has(patch.theme)) clean.theme = patch.theme;
    if (patch.lang === 'en' || patch.lang === 'zh') clean.lang = patch.lang;
    if (UI_TZ_MODES.has(patch.timezoneMode)) clean.timezoneMode = patch.timezoneMode;
    if (typeof patch.timezone === 'string') clean.timezone = patch.timezone.slice(0, 64);
    if (typeof patch.panelOpen === 'boolean') clean.panelOpen = patch.panelOpen;
    if (UI_TABS.has(patch.tab)) clean.tab = patch.tab;
    if (Array.isArray(patch.machines)) {
      clean.machines = patch.machines.slice(0, 30).map((m) => ({
        name: String(m?.name || '').slice(0, 80),
        url: String(m?.url || '').slice(0, 200),
        current: Boolean(m?.current),
      })).filter((m) => m.name && m.url);
    }
    // A command only (machine_switch): never stored in uiState.
    if (patch.switchMachine && typeof patch.switchMachine === 'object') {
      clean.switchMachine = {
        target: String(patch.switchMachine.target || '').slice(0, 200),
        message: String(patch.switchMachine.message || '').slice(0, 4000),
      };
    }
    // Which machine the window is showing; reported by the UI, read by ui_get.
    if (patch.machine && typeof patch.machine === 'object') {
      clean.machine = {
        name: String(patch.machine.name || '').slice(0, 80),
        url: String(patch.machine.url || '').slice(0, 200),
        local: Boolean(patch.machine.local),
      };
    }
    return clean;
  }

  state.uiView = () => ({ ...state.uiState });
  state.reportUi = (patch = {}) => {
    const { switchMachine, ...clean } = cleanUiPatch(patch);
    state.uiState = { ...state.uiState, ...clean, updatedAt: nowIso() };
    return state.uiView();
  };
  state.applyUi = (patch = {}, meta = {}) => {
    // machine/machines are reported by the UI, never commanded.
    const { machine, machines, ...clean } = cleanUiPatch(patch);
    const eventPatch = clean;
    if (!Object.keys(eventPatch).length) return state.uiView();
    const { switchMachine, ...stored } = clean;
    if (Object.keys(stored).length) {
      state.uiState = { ...state.uiState, ...stored, updatedAt: nowIso() };
    }
    // Global event: every open window applies it, regardless of the chat it is
    // showing. The UI treats this as a command, not a transcript message.
    state.bus.emit({ type: 'ui.command', patch: eventPatch, by: meta.by || null });
    return state.uiView();
  };
  refs.app = state;

  // TLS: a cert/key pair is optional and never generated behind the owner's
  // back. With it the hub speaks https itself (ASSIST_TLS_CERT / ASSIST_TLS_KEY,
  // or data/tls/cert.pem + key.pem); without it, run a reverse proxy or use a
  // tunnel - see docs/HTTPS.md.
  const tls = loadTls();
  const server = tls
    ? https.createServer(tls, hubRequestHandler(state, false))
    : http.createServer(hubRequestHandler(state, false));
  if (tls) console.error('[assistant] TLS is on (HSTS + Secure cookies)');
  attachHubUpgrade(server, state, false);
  // 1.5.80: while the relay reaches this machine nothing comes in straight from the internet - hung up before a
  // byte is answered, so the port says nothing about what listens here. Home network and Tailscale are let in.
  server.on('connection', (socket) => {
    if (turnedAway(state.relayLink?.shutsDoor?.(), socket.remoteAddress)) { state.turnedAway = (state.turnedAway || 0) + 1; socket.destroy(); }
  });

  return {
    server,
    state,
    port,
    host,
    // A separate socket for the tunnel: same routes, but it never counts as
    // "the local human" no matter that it is bound to 127.0.0.1.
    makePublicServer: () => {
      const publicServer = http.createServer(hubRequestHandler(state, true));
      attachHubUpgrade(publicServer, state, true);
      return publicServer;
    },
    // The relay's connections (relaylink.mjs): TLS ends in this process, then
    // the same routes as the public socket - never local, whatever the address.
    makeRelayLink: () => {
      // Tests on one computer: loopback candidates, a loopback UDP socket (直连, 1.5.46).
      const directOptions = {
        ...(process.env.LAMPLIT_DIRECT_ALLOW_LOOPBACK === '1' ? { allowLoopback: true } : {}),
        ...(process.env.LAMPLIT_DIRECT_BIND ? { endpointOptions: { bindHost: process.env.LAMPLIT_DIRECT_BIND, ipv6: false } } : {}),
      };
      const link = createRelayLink({ dataDir: P.dataDir, handler: hubRequestHandler(state, true), directOptions });
      attachHubUpgrade(link.server, state, true);
      return link;
    },
  };
}

/** A connection straight from the internet while the door is shut (relaylink.mjs doorShutNow)? */
export function turnedAway(shut, address) {
  return Boolean(shut) && Boolean(address) && !isPrivateIp(address);
}

/** One request handler for both sockets; the public one carries a flag. */
/** The login cookie name through the relay: this machine's own (auth.mjs sessionCookieName, 1.5.39). */
function relayCookieName(state) {
  const id = String(state.relayLink?.view?.().id || '');
  return id ? `desk_session_${id.slice(0, 12)}` : 'desk_session_relay';
}

function hubRequestHandler(state, viaPublic) {
  return (req, res) => {
    if (viaPublic) req.viaPublic = true;
    // Through the relay (relaylink.mjs): remote like the public door, whatever the socket says.
    // 直连 (1.5.46) arrives at the same TLS end: the same, plus where it came from.
    if (req.socket?.viaRelay) { req.viaPublic = true; req.viaRelay = true; req.relayCookieName = relayCookieName(state); }
    if (req.socket?.viaDirect) req.viaDirect = true;
    handleRequest(req, res, state).catch((err) => {
      // Last-resort guard: no route may ever produce an unhandled rejection.
      console.error('[assistant] unhandled request error:', err);
      if (!res.headersSent) errorResponse(res, 500, 'INTERNAL', 'unexpected server error');
      else res.end();
    });
  };
}

/** Bot desktop websocket relay, shared by the normal and the public socket. */
function attachHubUpgrade(server, state, viaPublic) {
  server.on('upgrade', (req, socket, head) => {
    if (viaPublic) req.viaPublic = true;
    if (req.socket?.viaRelay) { req.viaPublic = true; req.viaRelay = true; req.relayCookieName = relayCookieName(state); }
    if (req.socket?.viaDirect) req.viaDirect = true;
    const refuse = (status, text) => {
      try { socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* gone */ }
    };
    socket.on('error', () => socket.destroy());
    let pathname = '';
    try { pathname = new URL(req.url || '/', 'http://hub').pathname; } catch { return refuse(400, 'Bad Request'); }
    // A bot's screen on another machine (1.5.42 一个花名册): through this hub.
    const far = /^\/api\/peers\/([^/]+)\/bots\/([^/]+)\/desktop\/ws$/.exec(pathname);
    if (far) { void bridgePeerDesktop(req, socket, head, state, far[1], far[2], refuse); return; }
    const match = /^\/api\/bots\/([^/]+)\/desktop\/ws$/.exec(pathname);
    if (!match) return refuse(404, 'Not Found');
    if (!evaluateAuth(req, state.security, state.devices).authorized) return refuse(401, 'Unauthorized');
    // WebSockets ignore the browser's cross-site rules, so a viewer must prove
    // it is the hub's own page (its Origin) or carry a token (SEC-03).
    const hasOrigin = Boolean(String(req.headers.origin || '').trim());
    const hasBearer = /^bearer\s+\S/i.test(String(req.headers.authorization || ''));
    if (!hasBearer && !(hasOrigin && isSameOriginRequest(req))) return refuse(401, 'Unauthorized');
    // A bot's screen is the human's to watch and use (1.5.53): a program here can name this page as its Origin.
    if (!carriesLocalKey(req, req.auth || evaluateAuth(req, state.security, state.devices), P.dataDir, state.devices, state.security)) return refuse(403, 'Forbidden');
    const info = desktopInfo(safeDecode(match[1]));
    if (!info.running) return refuse(404, 'Not Found');
    // Windows: no websockify; the hub speaks WebSocket to the VNC server itself.
    if (!info.webPort && info.vncPort) {
      // The hub signs in to TightVNC for the page (1.5.53); a view-only takeover policy signs in view-only.
      void vncSecretHere().catch(() => null).then(async (secret) => {
        // The password goes only to TightVNC itself (1.5.54): a program that took the port gets nothing.
        if (secret && (await import('./localvnc.mjs')).vncListenerTrusted(info.vncPort, { root: P.root }) !== 'trusted') { refuse(502, 'Bad Gateway'); return; }
        const view = state.config.policy?.takeover === 'view';
        const vnc = secret ? { password: view ? secret.viewOnly : secret.password } : null;
        if (!bridgeWebSocket(req, socket, head, { port: info.vncPort, vnc })) refuse(400, 'Bad Request');
      });
      return;
    }
    if (!info.webPort) return refuse(404, 'Not Found');
    // Someone watching keeps the desktop from being stopped as idle.
    const viewerDone = desktopViewerOpened(safeDecode(match[1]));
    socket.on('close', viewerDone);
    // The VNC part runs only while someone watches: start it now if needed.
    // 1.5.63: 接管桌面 「只能看」 - the VNC server itself takes no input then (x11vnc -viewonly,
    // wayvnc --disable-input), as TightVNC's view-only password does on Windows.
    const viewOnly = state.config.policy?.takeover === 'view';
    void ensureViewer(safeDecode(match[1]), { viewOnly }).catch(() => false).then((ok) => {
    if (!ok || socket.destroyed) { refuse(503, 'Service Unavailable'); return; }
    // 1.5.61 (F12): x11vnc asks for a password; the hub signs in and offers the page none.
    const viewerPassword = desktopViewerPassword(safeDecode(match[1]));
    if (viewerPassword) {
      if (!bridgeWebSocket(req, socket, head, { port: info.vncPort, vnc: { password: viewerPassword } })) refuse(400, 'Bad Request');
      return;
    }
    // 1.5.63: wayvnc (Rocky 10) on a unix socket in data/desktop-vnc/, which only the hub reaches.
    const viewerSocket = desktopViewerSocket(safeDecode(match[1]));
    if (viewerSocket) {
      if (!bridgeWebSocket(req, socket, head, { path: viewerSocket })) refuse(400, 'Bad Request');
      return;
    }
    // Nothing else is bridged: no screen server here listens on a port without a password any more.
    refuse(503, 'Service Unavailable');
    });
  });
}

/**
 * The screen of a bot on another machine, watched from this window (1.5.42):
 * this hub opens that machine's own desktop socket with that machine's token
 * and passes the bytes both ways. Only the human (like the chat itself), and
 * never for a call another hub passed on. A machine only the relay reaches
 * (1.5.58): the socket goes through the relay too - the same pinned TLS (and
 * direct channel when it is up) as every other call to it. 11-22: the cloud
 * machine's screen said 「无法连接到服务器」 in 全部机器, as this asked for its
 * address without the relay and refused the viewer.
 */
async function bridgePeerDesktop(req, socket, head, state, rawMachine, rawBot, refuse) {
  if (req.headers[VIA_HEADER]) return refuse(403, 'Forbidden');
  const auth = evaluateAuth(req, state.security, state.devices);
  if (!auth.authorized) return refuse(401, 'Unauthorized');
  const hasOrigin = Boolean(String(req.headers.origin || '').trim());
  if (hasOrigin && !isSameOriginRequest(req)) return refuse(401, 'Unauthorized');
  if (!carriesLocalKey(req, auth, P.dataDir, state.devices, state.security)) return refuse(403, 'Forbidden');
  const peer = exactPeer(state, rawMachine);
  const botId = cleanBotId(rawBot);
  if (!peer || !botId) return refuse(404, 'Not Found');
  // Which way that machine answers: its own address, or only the relay.
  let way = null;
  try {
    const res = await state.peers.call(peer, 'GET', '/api/health', { timeoutMs: 5000 });
    await res.body?.cancel?.().catch(() => {});
    way = res.viaRelay && peer.relay ? { relay: peer.relay } : { origin: new URL(res.url).origin };
  } catch {
    return refuse(502, 'Bad Gateway');
  }
  if (socket.destroyed) return undefined;
  const send = (upstream, host) => {
    const lines = [
      `GET /api/bots/${encodeURIComponent(botId)}/desktop/ws HTTP/1.1`,
      `Host: ${host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${String(req.headers['sec-websocket-key'] || '')}`,
      `Sec-WebSocket-Version: ${String(req.headers['sec-websocket-version'] || '13')}`,
      ...(req.headers['sec-websocket-protocol'] ? [`Sec-WebSocket-Protocol: ${String(req.headers['sec-websocket-protocol'])}`] : []),
      `Authorization: Bearer ${peer.token}`,
      `${VIA_HEADER}: 1`,
    ];
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head && head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  };
  if (way.relay) {
    // Its certificate is checked before anything of ours goes out (connectViaRelay).
    let upstream;
    try {
      upstream = await connectViaRelay(way.relay, { direct: state.peers.directDialer?.() || null });
    } catch {
      return refuse(502, 'Bad Gateway');
    }
    if (socket.destroyed) { upstream.destroy(); return undefined; }
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
    send(upstream, relayServerName(way.relay.id));
    return undefined;
  }
  const u = new URL(way.origin);
  const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  const upstream = u.protocol === 'https:' ? tls.connect({ host: u.hostname, port, servername: u.hostname }) : net.connect(port, u.hostname);
  upstream.once(u.protocol === 'https:' ? 'secureConnect' : 'connect', () => send(upstream, u.host));
  upstream.on('error', () => socket.destroy());
  socket.on('close', () => upstream.destroy());
  return undefined;
}

// ---------------------------------------------------------------------------
// route table
// ---------------------------------------------------------------------------

const routes = [];

function route(method, pattern, handler, options = {}) {
  // `rawBody: true` opts a route out of JSON body parsing - avatar uploads are
  // raw image bytes, and turning a PNG into UTF-8 would be the end of it.
  routes.push({ method, pattern, handler, ...options });
}

/**
 * Handlers receive (req, res, { params, query, body, state }).
 * They may return a value (sent as 200 JSON), or write to res themselves and
 * return undefined.
 */
async function handleRequest(req, res, state) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = safeDecode(url.pathname);
  const method = (req.method || 'GET').toUpperCase();

  if (req.viaPublic) {
    // The tunnel terminates TLS; tell the browser never to go back to http.
    res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }
  // Every answer (SEC-13): no guessing a file's type, no addresses leaking to other sites.
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');

  // The native app lives on its own origin (https://localhost in a Capacitor
  // WebView). It authenticates with a Bearer token, never a cookie, so the
  // cross-origin rules are simple: echo an allowed origin, allow the header.
  const origin = String(req.headers.origin || '').toLowerCase();
  const appOrigin = origin && APP_ORIGINS.has(origin) ? origin : '';
  if (appOrigin) {
    res.setHeader('access-control-allow-origin', appOrigin);
    res.setHeader('vary', 'origin');
    res.setHeader('access-control-allow-headers', 'authorization, content-type, x-file-name');
    res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('access-control-max-age', '600');
    if (method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
  }

  // ASSIST_REQUIRE_HTTPS=1: from anywhere but this computer, plain HTTP is
  // refused. The shell still has to be reachable so the message can be read.
  if (REQUIRE_HTTPS && !isSecureRequest(req) && !isLoopbackAddress(clientIp(req)) && !isPublicShellPath(pathname)) {
    return errorResponse(
      res,
      426,
      'HTTPS_REQUIRED',
      'this server only accepts https; open it through your https address (or turn ASSIST_REQUIRE_HTTPS off)',
    );
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    // Loopback is the local user. Everything else has to pair first - except the
    // two endpoints that exist precisely so an unauthenticated client can find
    // out it needs to pair and then do it.
    if (!isAuthExemptPath(method, pathname)) {
      const auth = evaluateAuth(req, state.security, state.devices);
      renewLoginCookie(req, res, auth, state);
      if (!auth.authorized) {
        return errorResponse(
          res,
          401,
          'AUTH_REQUIRED',
          'this device is not paired: POST /api/pair with the code shown in Settings, or send Authorization: Bearer <token>',
        );
      }
      req.auth = auth;
    }
    return dispatchApi(req, res, state, pathname, url);
  }

  // Static: the app shell has to load before a client can pair, so those files
  // are public. Anything else in public/ is treated like app data.
  const auth = evaluateAuth(req, state.security, state.devices);
  renewLoginCookie(req, res, auth, state);
  if (!auth.authorized && !isPublicShellPath(pathname)) {
    return errorResponse(res, 401, 'AUTH_REQUIRED', 'this device is not paired');
  }
  return serveStatic(req, res, pathname);
}

/**
 * A browser paired before 1.5.63 signs in with the plain cookie name (auth.mjs
 * sessionCookieNames): the answer gives it the same login again under this
 * hub's own name, so a second Lamplit on this computer pairing later no longer
 * logs it out. The old cookie stays (it still signs in if the port changes).
 */
function renewLoginCookie(req, res, auth, state) {
  if (!auth?.authorized || res.headersSent || res.getHeader?.('set-cookie')) return;
  const name = sessionCookieName(req);
  if (name === SESSION_COOKIE || readCookie(req.headers?.cookie, name)) return;
  let token = auth.renewCookie || '';
  // On this computer the page is the local user anyway; a browser paired with the code still carries its device's cookie (carriesLocalKey).
  if (!token && auth.mode === 'local') {
    const old = readCookie(req.headers?.cookie, SESSION_COOKIE);
    if (old && state.devices?.findBySession?.(old)) token = old;
  }
  if (!token) return;
  res.setHeader('set-cookie', sessionCookieHeader(token, { secure: (isSecureRequest(req) || Boolean(req.viaPublic)) && !req.viaRelay, name }));
}

async function dispatchApi(req, res, state, pathname, url) {
  const method = (req.method || 'GET').toUpperCase();

  for (const entry of routes) {
    if (entry.method !== method) continue;
    const match = pathname.match(entry.pattern);
    if (!match) continue;

    const params = match.groups || {};
    let body = {};
    if ((method === 'POST' || method === 'PATCH' || method === 'PUT') && !entry.rawBody) {
      // A page can send text/plain to any address without asking first; JSON
      // makes the browser ask (a CORS preflight), and we never say yes to
      // another site. Every client of ours already sends application/json.
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      const hasBody = Number(req.headers['content-length'] || 0) > 0 || Boolean(req.headers['transfer-encoding']);
      if (hasBody && type !== 'application/json') {
        req.resume();
        return errorResponse(res, 415, 'JSON_REQUIRED', 'send the body as application/json');
      }
      try {
        // `maxBody` lets a route take more than 1 MB (a phone's screenshot, 1.4.0).
        body = await readJsonBody(req, entry.maxBody || MAX_BODY_BYTES);
      } catch (err) {
        return errorResponse(res, err.status || 400, err.code || 'BAD_BODY', err.message);
      }
    }

    // Every route needs the human's own app, a paired device or another of the
    // human's hubs (1.5.53, default-deny; auth.mjs OPEN_ROUTES are the few that
    // do not): a bot's command on this computer reaches loopback too.
    if (isAuthorityRequest(method, pathname)) {
      const auth = req.auth || evaluateAuth(req, state.security, state.devices);
      if (!carriesLocalKey(req, auth, P.dataDir, state.devices, state.security) && !firstModelSetup(req, auth, method, pathname, body, state)) {
        return errorResponse(res, 403, 'LOCAL_KEY_REQUIRED', '这一步要你本人确认：请在 Lamplit 应用里操作，或者先把这个浏览器配对一次（配对码在 Lamplit 应用的 设置 → 手机和外网）。');
      }
    }

    try {
      const result = await entry.handler(req, res, { params, query: url.searchParams, body, state });
      if (result !== undefined && !res.headersSent) jsonResponse(res, 200, result);
      return undefined;
    } catch (err) {
      const status = err.status || 500;
      const code = err.code || (status === 500 ? 'INTERNAL' : 'REQUEST_FAILED');
      if (status >= 500) console.error(`[assistant] ${method} ${pathname} failed:`, err);
      return errorResponse(res, status, code, err.message || 'request failed');
    }
  }

  return errorResponse(res, 404, 'NOT_FOUND', `no route for ${method} ${pathname}`);
}

// --- health / config -------------------------------------------------------

// CPU use sampled every 15 s (os.loadavg is 0 on Windows); "busy" after a minute near 100%.
const loadSamples = [];
let lastCpu = null;
function sampleCpu() {
  const t = os.cpus().reduce((a, c) => { for (const [k, v] of Object.entries(c.times)) a[k] = (a[k] || 0) + v; return a; }, {});
  const total = Object.values(t).reduce((a, b) => a + b, 0);
  if (lastCpu) {
    const dt = total - lastCpu.total;
    const busy = dt - (t.idle - lastCpu.idle);
    if (dt > 0) loadSamples.push(Math.round((busy / dt) * 100));
    while (loadSamples.length > 4) loadSamples.shift();
  }
  lastCpu = { total, idle: t.idle };
}
sampleCpu();
setInterval(sampleCpu, 15000).unref();
function machineLoad() {
  const cpu = loadSamples.length ? loadSamples[loadSamples.length - 1] : null;
  const memFreeMB = Math.round(os.freemem() / 1048576);
  const memTotalMB = Math.round(os.totalmem() / 1048576);
  const cpuBusy = loadSamples.length >= 4 && loadSamples.every((x) => x >= 90);
  const memBusy = memFreeMB < Math.max(300, memTotalMB * 0.05);
  return { cpu, cores: os.cpus().length, memFreeMB, memTotalMB, busy: cpuBusy || memBusy, why: cpuBusy ? 'cpu' : memBusy ? 'memory' : null };
}

route('GET', /^\/api\/health$/, async (_req, _res, { state }) => {
  const bots = await listBots();
  return {
    ok: true,
    version: VERSION,
    now: nowIso(),
    uptimeSec: Math.round((Date.now() - state.startedAt) / 1000),
    model: { provider: state.model.provider, model: state.model.model },
    workspace: state.workspaceDir,
    dataDir: P.dataDir,
    bots: bots.length,
    primaryBotId: bots.find((b) => b.primary)?.id || null,
    routines: state.routines.list().length,
    pendingApprovals: state.approvals.list({ status: 'pending' }).length,
    activeTurns: state.runtime.activeTurns().length,
    requireAuth: Boolean(state.requireAuth),
    lanUrl: state.lanUrl,
    // Reachable from the owner's other devices anywhere (Tailscale), when on a tailnet.
    tailnetUrl: tailnetUrl(state),
    // What this machine is called in the owner's lists.
    name: selfMachineName(),
    recoveredTurns: state.recoveredTurns.length,
    // How busy the machine is (a one-core VM with Windows Update running made everything crawl).
    load: machineLoad(),
    // Self-update: what this machine was set up with, and what this build's
    // scripts would install (a client compares them before pushing an update).
    setupVersion: installedSetupVersion(),
    shippedSetupVersion: shippedSetupVersion(),
    selfUpdate: true,
    build: BUILD,
  };
});

route('GET', /^\/api\/config$/, async (_req, _res, { state }) => {
  const bots = await listBots();
  return {
    name: state.config.name,
    persona: state.config.persona,
    timezone: state.settings.timezone || state.config.timezone || '',
    primaryBotId: state.config.primaryBotId || bots.find((b) => b.primary)?.id || null,
    policy: {
      autoApproveMedium: Boolean(state.config.policy?.autoApproveMedium),
      denyPatterns: state.config.policy?.denyPatterns || [],
      approvalTimeoutMs: state.config.policy?.approvalTimeoutMs || 600000,
    },
    model: { provider: state.model.provider, model: state.model.model },
    workspace: state.workspaceDir,
    version: VERSION,
  };
});

route('GET', /^\/api\/events$/, async (_req, _res, { query, state }) => {
  return state.bus.recent(Number(query.get('limit')) || 60);
});

// --- settings / auth / pairing ---------------------------------------------
//
// Contract (the UI and the smoke test both depend on it):
//   GET  /api/settings       {app:{name,version}, model:{provider,baseUrl,model,hasKey},
//                             server:{host,port,lanUrl,requireAuth}, pairing:{url,code}}
//   PUT  /api/settings       {provider,baseUrl,model,apiKey?} -> {ok:true, model:{...}}
//   POST /api/settings/test  -> {ok, latencyMs, mode, error?}
//   GET  /api/auth           -> {required, authorized, mode:'local'|'token'|'cookie'|'none'}
//   POST /api/pair           {code} -> {ok:true} + Set-Cookie: desk_session_<port> (auth.mjs sessionCookieName)
//   GET  /api/pairing        -> {url, code}

/** http://100.x.y.z:port when this hub listens beyond loopback and the machine is on Tailscale. */
function tailnetUrl(state) {
  if (!state.lanUrl) return null; // loopback only: not reachable from other devices anyway
  const ip = tailnetAddress();
  return ip ? `http://${ip}:${state.port}` : null;
}

function pairingInfo(state) {
  const port = state.port;
  const url =
    state.pairingUrl ||
    state.lanUrl ||
    `http://${isLoopbackHost(state.host) ? '127.0.0.1' : state.host}:${port}`;
  // Addresses a phone could use. Empty when the hub only listens on loopback:
  // the UI then says "turn on 允许手机连接" instead of showing a dead link.
  const urls = [];
  const publicUrl = funnelPublicUrl();
  if (publicUrl) urls.push({ kind: 'public', url: publicUrl });
  if (state.lanUrl) {
    const lanAddress = preferredLanAddress();
    const tailnetIp = tailnetAddress();
    if (lanAddress) urls.push({ kind: 'lan', url: lanUrlFor(lanAddress, port) });
    if (tailnetIp) urls.push({ kind: 'tailnet', url: lanUrlFor(tailnetIp, port) });
  }
  // A code older than a day is replaced before anyone sees it (SEC-15).
  if (pairingCodeExpired(state.security)) void renewPairingCode(state.security);
  const relay = Boolean(state.relayLink?.descriptor());
  return { url, code: state.security.code, urls, remote: Boolean(state.lanUrl || publicUrl || relay), relay };
}

route('GET', /^\/api\/settings$/, async (req, _res, { state }) => ({
  app: { name: state.config.name, version: VERSION },
  timezone: state.settings.timezone || '',
  model: settingsModule.publicModel(state.settings, state.apiKey),
  server: {
    host: state.host,
    port: state.port,
    lanUrl: state.lanUrl,
    tailnetUrl: tailnetUrl(state),
    requireAuth: Boolean(state.requireAuth),
  },
  // The code is a key to this computer (1.5.32): a program here read it from this
  // reply and paired itself. Only the human's app and paired devices see it.
  pairing: mayDecide(req, state) ? pairingInfo(state) : { ...pairingInfo(state), code: '', hidden: true },
}));

/**
 * Getting started in a browser on this computer (1.5.33): the first model key
 * may be saved without the app's key. The page asked for pairing first and a
 * new user locked themselves out with another Lamplit's code. Nothing is set
 * up yet that a program could misuse (demo mode, no key), and it is the model
 * part only; once a model is set, changing it needs the app or a paired device.
 */
const FIRST_MODEL_FIELDS = new Set(['provider', 'baseUrl', 'model', 'apiKey']);
function firstModelSetup(req, auth, method, pathname, body, state) {
  if (auth?.mode !== 'local' || method !== 'PUT' || pathname !== '/api/settings') return false;
  if (state.apiKey || (state.settings?.provider && state.settings.provider !== 'mock')) return false;
  const model = body?.model && typeof body.model === 'object' ? body.model : body;
  const top = Object.keys(body || {});
  // At least one model field (1.5.53): an empty body is not a first setup.
  const fields = top.length === 1 && top[0] === 'model' ? Object.keys(model || {}) : top;
  return fields.length > 0 && fields.every((k) => FIRST_MODEL_FIELDS.has(k));
}

/** May this request do what only the human may (decide approvals, see the pairing code)? */
function mayDecide(req, state) {
  const auth = req.auth || evaluateAuth(req, state.security, state.devices);
  return carriesLocalKey(req, auth, P.dataDir, state.devices, state.security);
}

// Static catalogue of every model provider Desk can talk to. No secrets, so it
// is safe for any paired device; the UI uses it to fill the settings form.
route('GET', /^\/api\/providers$/, async () => ({ providers: publicProviderCatalogue() }));

// Per-bot desktops. `support` explains why it is off (non-Linux hub, missing
// Xvfb) so the UI can say something more useful than "failed".
route('GET', /^\/api\/desktops$/, async () => ({ support: desktopSupport(), desktops: listDesktops(), mode: getDesktopMode(), idleMinutes: Math.round(DESKTOP_IDLE_MS / 60000), fullInstalled: fullDesktopInstalled(), install: { ...fullInstall } }));

// XFCE for the full desktop, installed by the Hub itself (sudo -n, as other hub
// tasks): one click in Settings, or right after setup when 添加机器 chose it.
//   POST /api/desktops/install-full -> {fullInstalled, install:{state, detail}}
const fullInstall = { state: 'idle', detail: '', startedAt: 0 };
/** Can this machine have the XFCE desktop at all? (X11 screens; Rocky/RHEL 10 has none.) */
function fullDesktopPossible() {
  const s = desktopSupport();
  return process.platform === 'linux' && Boolean(s?.available) && !s?.shared && s?.backend !== 'wayland';
}
function startFullDesktopInstall(state, { quiet = false } = {}) {
  if (!fullDesktopPossible() || fullDesktopInstalled() || fullInstall.state === 'running') return;
  Object.assign(fullInstall, { state: 'running', detail: '正在下载安装 XFCE（几百 MB，通常 3–10 分钟）', startedAt: Date.now() });
  state.bus.emit({ type: 'settings.changed', section: 'machines' });
  sudoInstall('xfce4 xfce4-terminal dbus-x11', { timeoutMs: 30 * 60000, dnf: 'groupinstall -y -q Xfce' }).then((ok) => {
    const done = fullDesktopInstalled();
    Object.assign(fullInstall, done
      ? { state: 'done', detail: '' }
      : { state: 'failed', detail: ok ? '装完了但没找到 xfce4-session' : '没装上：要么这台机器的 sudo 需要密码，要么下载失败。可以再点一次，或者让助手帮你装。' });
    if (!quiet || !done) audit({ kind: 'desktop.install-full', ok: done }).catch(() => {});
    state.bus.emit({ type: 'settings.changed', section: 'machines' });
  });
}
route('POST', /^\/api\/desktops\/install-full$/, async (_req, _res, { state }) => {
  if (!fullDesktopPossible()) throw httpError(400, 'NO_FULL_DESKTOP', '这台机器没有可装的完整桌面（只有 X11 屏幕的 Linux 才有 XFCE）');
  await audit({ kind: 'desktop.install-full', started: true });
  startFullDesktopInstall(state);
  return { fullInstalled: fullDesktopInstalled(), install: { ...fullInstall } };
});

// Light (openbox only) or full (XFCE) desktops for the bots; new desktops use it.
route('PUT', /^\/api\/desktops\/mode$/, async (_req, _res, { body, state }) => {
  const mode = setDesktopMode(body?.mode);
  writeJsonSyncAtomic(path.join(P.dataDir, 'desktop.json'), { mode });
  await audit({ kind: 'desktop.mode', mode });
  state.bus.emit({ type: 'settings.changed', section: 'machines' });
  return { mode, fullInstalled: fullDesktopInstalled() };
});

// Which screen a Windows machine with several monitors shows (one at a time,
// the primary one by default; or all side by side). Kept in data/screen.json
// and applied again whenever TightVNC comes (back) up.
//   GET /api/desktop/screens -> {supported, screens:[{n,label,primary}], choice}
//   PUT /api/desktop/screen {screen:'primary'|'all'|n} -> {ok, choice}
const SCREEN_FILE = path.join(P.dataDir, 'screen.json');
const screenChoice = () => {
  const c = readJsonSync(SCREEN_FILE, null)?.screen;
  return c === 'all' || (Number.isInteger(c) && c >= 1 && c <= 16) ? c : 'primary';
};
route('GET', /^\/api\/desktop\/screens$/, async () => {
  if (process.platform !== 'win32' || !desktopSupport().available) return { supported: false, screens: [], choice: screenChoice() };
  const { listScreens } = await import('./localvnc.mjs');
  return { supported: true, screens: await listScreens(), choice: screenChoice() };
});
route('PUT', /^\/api\/desktop\/screen$/, async (_req, _res, { body }) => {
  const raw = body?.screen;
  const choice = raw === 'all' || raw === 'primary' ? raw : Number(raw);
  if (choice !== 'all' && choice !== 'primary' && !(Number.isInteger(choice) && choice >= 1 && choice <= 16)) throw httpError(400, 'BAD_SCREEN', 'screen must be "primary", "all" or a screen number');
  if (process.platform !== 'win32') throw httpError(409, 'SCREENS_UNSUPPORTED', '只有 Windows 电脑能选屏幕（Linux 上每个助手的桌面本来就只有一块屏）');
  const { shareScreen } = await import('./localvnc.mjs');
  const r = await shareScreen(choice, { dataDir: P.dataDir, key: masterKey() });
  if (!r.ok) throw httpError(502, 'SCREEN_FAILED', r.error);
  writeJsonSyncAtomic(SCREEN_FILE, { screen: choice, updatedAt: nowIso() });
  return { ok: true, choice };
});
if (process.platform === 'win32' && process.env.DESK_SCREEN_WATCH !== '0') {
  let vncWasUp = false;
  const watchScreen = async () => {
    const up = desktopSupport().available;
    if (up && !vncWasUp) {
      const { shareScreen } = await import('./localvnc.mjs');
      await shareScreen(screenChoice(), { dataDir: P.dataDir, key: masterKey() }).catch(() => {});
    }
    vncWasUp = up;
  };
  setTimeout(() => watchScreen().catch(() => {}), 5000).unref?.();
  setInterval(() => watchScreen().catch(() => {}), 15000).unref?.();
}

route('GET', /^\/api\/bots\/(?<botId>[^/]+)\/desktop$/, async (_req, _res, { params }) => {
  const botId = params.botId;
  try {
    const support = desktopSupport();
    if (!support.available) return { botId, support, desktop: { botId, running: false, url: null } };
    const desktop = await ensureDesktop(botId);
    return { botId, support, desktop };
  } catch (err) {
    return { botId, support: desktopSupport(), desktop: { botId, running: false, url: null }, error: err.message };
  }
});

route('POST', /^\/api\/bots\/(?<botId>[^/]+)\/desktop\/stop$/, async (_req, _res, { params }) => ({
  ok: stopDesktop(params.botId),
}));

// The screen's own clipboard, for text the VNC channel cannot carry (it is
// Latin-1, so Chinese turns into "?"). The person viewing asks for it; the
// answer says why not when this screen has no usable clipboard tool.
function screenClipEnv(botId) {
  return process.platform === 'win32' ? {} : desktopEnv(botId);
}
route('POST', /^\/api\/bots\/(?<botId>[^/]+)\/desktop\/clipboard$/, async (_req, _res, { params, body }) => {
  const text = body?.text;
  if (typeof text !== 'string') throw httpError(400, 'BAD_TEXT', 'body needs {text}');
  if (text.length > CLIPBOARD_MAX_CHARS) throw httpError(413, 'TEXT_TOO_LONG', `at most ${CLIPBOARD_MAX_CHARS} characters`);
  return setClipboard(screenClipEnv(params.botId), text);
});
route('GET', /^\/api\/bots\/(?<botId>[^/]+)\/desktop\/clipboard$/, async (_req, _res, { params }) => getClipboard(screenClipEnv(params.botId)));
// When the screen's clipboard cannot take it (a Wayland screen without a
// keyboard seat, a Windows hub in a service session): type it into the bot's
// browser, where the person's cursor is.
route('POST', /^\/api\/bots\/(?<botId>[^/]+)\/desktop\/type$/, async (_req, _res, { params, body }) => {
  const text = body?.text;
  if (typeof text !== 'string' || !text) throw httpError(400, 'BAD_TEXT', 'body needs {text}');
  if (text.length > 5000) throw httpError(413, 'TEXT_TOO_LONG', 'at most 5000 characters');
  const { getBrowserManager } = await import('./browser.mjs');
  return getBrowserManager(params.botId).insertAtFocus(text);
});

route('PUT', /^\/api\/settings$/, async (_req, _res, { body, state }) => {
  // The documented body is flat: {provider, baseUrl, model, apiKey?}.
  // Some clients (including our own UI) also try a nested {model:{...}} shape;
  // accept both instead of silently doing nothing on the nested one.
  const source = body && typeof body.model === 'object' && body.model !== null ? body.model : body || {};

  const patch = {};
  if (source.provider !== undefined) patch.provider = source.provider;
  if (source.baseUrl !== undefined) patch.baseUrl = source.baseUrl;
  if (source.model !== undefined) patch.model = source.model;
  if (source.timezone !== undefined) patch.timezone = source.timezone;

  const apiKeyInput = source.apiKey !== undefined ? source.apiKey : body?.apiKey;
  if (apiKeyInput !== undefined && typeof apiKeyInput !== 'string') {
    throw httpError(400, 'INVALID_API_KEY', 'apiKey must be a string (an empty string clears it)');
  }
  if (!Object.keys(patch).length && apiKeyInput === undefined) {
    throw httpError(400, 'SETTINGS_EMPTY', 'body needs {provider, baseUrl, model, apiKey?}');
  }

  if (typeof apiKeyInput === 'string') patch.apiKey = apiKeyInput;
  // Write-only secret: it never comes back out of this endpoint.
  await state.updateSettings(patch);

  return { ok: true, model: settingsModule.publicModel(state.settings, state.apiKey) };
});

// --- voice input --------------------------------------------------------------
//
//   GET  /api/voice              -> {available, source:'own'|'model'|null, baseUrl, model, hasKey, preset}
//   PUT  /api/voice              {baseUrl?, model?, apiKey?} -> same shape
//   POST /api/voice/transcribe   raw audio (content-type audio/webm…), ?lang=zh -> {text, latencyMs}
//   POST /api/voice/speak        {text, format?:'mp3'|'opus', botId?, voice?} -> the reply read aloud (audio bytes)
//                                botId: in that bot's voice; voice: this voice (试听 before saving)

// --- pages (the page library) --------------------------------------------------
//   GET    /api/pages              -> {pages:[{name, title, path, size, updatedAt, botName}]}
//   GET    /api/pages/:name        -> the page, sandboxed (?download=1 to save it)
//   DELETE /api/pages/:name

route('GET', /^\/api\/pages$/, async (_req, _res, { state }) => ({ pages: await state.pages.list() }));

route('GET', /^\/api\/pages\/(?<name>[a-z0-9-]{1,60})$/, async (_req, res, { params, state, query }) => {
  const html = await state.pages.read(params.name);
  if (html == null) return errorResponse(res, 404, 'PAGE_NOT_FOUND', 'no such page');
  const body = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    ...PAGE_HEADERS,
    'content-length': body.length,
    ...(query.get('download') ? { 'content-disposition': `attachment; filename="${params.name}.html"` } : {}),
  });
  res.end(body);
  return undefined;
});

route('DELETE', /^\/api\/pages\/(?<name>[a-z0-9-]{1,60})$/, async (_req, _res, { params, state }) => {
  if (!(await state.pages.remove(params.name))) throw httpError(404, 'PAGE_NOT_FOUND', 'no such page');
  return { ok: true, name: params.name, deleted: true };
});

// --- peers (the human's other machines) -----------------------------------------
//   GET /api/peers   -> {peers:[{name, url, tailnetUrl}]}   never the tokens
//   PUT /api/peers   {peers:[{name, url, tailnetUrl, token}]}   from the desktop client

route('GET', /^\/api\/peers$/, async (_req, _res, { state }) => ({ peers: state.peers.list() }));

//   GET /api/peers/bots -> {machines:[{machine, bots:[{id,name,role}]}]}   who works on the other machines
route('GET', /^\/api\/peers\/bots$/, async (_req, _res, { state }) => ({ machines: await state.peers.rosters().catch(() => []) }));

// The other machines' cost and pages, for one view of everything (1.5.10).
//   GET /api/peers/usage?days=7 -> {machines:[{machine, currency, totals, byBot, byModel, byDay}]}
//   GET /api/peers/pages        -> {machines:[{machine, pages:[...]}]}
// A machine that is off or away is left out (its name in "missing").
async function fromEveryPeer(state, apiPath) {
  const machines = [];
  const missing = [];
  await Promise.all(state.peers.list().map(async ({ name }) => {
    try { machines.push({ machine: name, ...(await state.peers.json(state.peers.find(name), 'GET', apiPath, { timeoutMs: 8000 })) }); } catch { missing.push(name); }
  }));
  machines.sort((a, b) => a.machine.localeCompare(b.machine));
  return { machines, missing };
}
route('GET', /^\/api\/peers\/usage$/, async (_req, _res, { state, query }) => {
  const days = Math.min(Math.max(Number(query.get('days')) || 7, 1), 365);
  const { machines, missing } = await fromEveryPeer(state, `/api/usage?days=${days}`);
  return { machines: machines.map((m) => ({ machine: m.machine, currency: m.currency, totals: m.totals, byBot: m.byBot, byModel: m.byModel, byDay: m.byDay, byRoutine: m.byRoutine || [],
    // 1.5.50: the kinds of call, evaluation apart, and that machine's recent pace.
    bySource: m.bySource || [], eval: m.eval || null, spendRate: m.spendRate || null })), missing };
});
// The names of the other machines' groups, bots and scheduled tasks (1.5.19):
// a reply here may name one by its id ("交给了 g-ab12cd"), and the page shows
// names, not ids. Ids and names only; kept five minutes.
//   GET /api/peers/names -> {groups:{id:name}, bots:{id:name}, routines:{id:name}, missing:[machine]}
export function namesFrom(lists) {
  const out = { groups: {}, bots: {}, routines: {} };
  for (const { groups = [], bots = [], routines = [] } of lists) {
    for (const g of groups) if (g?.id && g?.name) out.groups[g.id] = String(g.name).slice(0, 80);
    for (const b of bots) if (b?.id && b?.name) out.bots[b.id] = String(b.name).slice(0, 80);
    for (const r of routines) if (r?.id && r?.name) out.routines[r.id] = String(r.name).slice(0, 120);
  }
  return out;
}
const asList = (x, key) => (Array.isArray(x) ? x : Array.isArray(x?.[key]) ? x[key] : []);

// --- searching what was said (1.5.84, chatsearch.mjs) -----------------------------------------------
//   GET /api/search?q=        -> {hits:[{kind:'bot'|'group', id, name, ts, role, from, snippet, back}], more, terms}
//   GET /api/peers/search?q=  -> the same from this machine and every other one: each hit carries `machine`
//                                ('' here) and, on another machine, its id as "id@machine";
//                                missing: machines that did not answer, old: machines that cannot search yet
async function searchHere(q) {
  return searchChats({ q, bots: await listBots(), groups: await groups.listGroups(), sessionFile, groupFile: groups.groupMessagesFile });
}
route('GET', /^\/api\/search$/, async (_req, _res, { query }) => searchHere(query.get('q')));
route('GET', /^\/api\/peers\/search$/, async (req, _res, { state, query }) => {
  const q = String(query.get('q') || '');
  const here = await searchHere(q);
  const out = { hits: here.hits.map((h) => ({ ...h, machine: '' })), more: here.more, terms: here.terms, missing: [], old: [] };
  // Too little to look for, or a call another machine passed on: this machine only.
  if (!termsOf(q).length || req.headers[VIA_HEADER]) return out;
  await Promise.all(state.peers.list().map(async ({ name }) => {
    const peer = state.peers.find(name);
    try {
      const got = await passOn(state, peer, 'GET', `/api/search?q=${encodeURIComponent(q)}`, { timeoutMs: 6000 });
      for (const h of asList(got, 'hits')) out.hits.push({ ...h, id: `${h.id}@${name}`, machine: name });
      if (got?.more) out.more = true;
    } catch (err) {
      // A machine on a version before this one answers "no such route": said apart from one that is off.
      (err?.code === 'NOT_FOUND' || /404/.test(String(err?.message || '')) ? out.old : out.missing).push(name);
    }
  }));
  out.hits.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  return out;
});

route('GET', /^\/api\/peers\/names$/, async (_req, _res, { state }) => {
  const now = Date.now();
  if (state.peerNames && now - state.peerNames.at < 5 * 60 * 1000) return state.peerNames.value;
  // Older names are better than a wait (1.5.28: a machine that is off made this take 16 s):
  // answer with them at once and fetch new ones behind.
  if (state.peerNames) {
    if (!state.peerNamesLoading) state.peerNamesLoading = fetchPeerNames(state).finally(() => { state.peerNamesLoading = null; });
    return state.peerNames.value;
  }
  return fetchPeerNames(state);
});
async function fetchPeerNames(state) {
  const now = Date.now();
  const missing = [];
  const lists = await Promise.all(state.peers.list().map(async ({ name }) => {
    const peer = state.peers.find(name);
    // Names only: a machine that does not answer in 2.5 s is reported missing.
    const get = (p) => state.peers.json(peer, 'GET', p, { timeoutMs: 2500 });
    try {
      const [groups, bots, routines] = await Promise.all([get('/api/groups'), get('/api/bots'), get('/api/routines').catch(() => [])]);
      return { groups: asList(groups, 'groups'), bots: asList(bots, 'bots'), routines: asList(routines, 'routines') };
    } catch { missing.push(name); return {}; }
  }));
  const value = { ...namesFrom(lists), missing };
  state.peerNames = { at: now, value };
  return value;
}

// How fast this machine reaches each of the others (1.5.28, 网络诊断): three
// small requests each, the middle time. A proxy that sends Tailscale abroad
// shows up here as hundreds of milliseconds between machines in one city.
//   GET /api/peers/latency -> {machines:[{machine, ms, via:'lan'|'tailscale'|'relay'|'direct', error?}]}
export function middle(times) {
  const s = times.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
}
route('GET', /^\/api\/peers\/latency$/, async (_req, _res, { state }) => {
  const machines = await Promise.all(state.peers.list().map(async ({ name }) => {
    const peer = state.peers.find(name);
    const times = [];
    let via = '';
    let error = '';
    for (let i = 0; i < 3; i += 1) {
      const started = Date.now();
      try {
        const res = await state.peers.call(peer, 'GET', '/api/health', { timeoutMs: 3000 });
        await res.text().catch(() => '');
        times.push(Date.now() - started);
        via = res.viaDirect ? 'direct' : res.viaRelay ? 'relay' : res.url && peer.tailnetUrl && res.url.startsWith(String(peer.tailnetUrl).replace(/\/+$/, '')) ? 'tailscale' : 'lan';
      } catch (err) { error = err.message; break; }
    }
    return { machine: name, ms: middle(times), via, ...(times.length ? {} : { error }) };
  }));
  return { machines };
});

route('GET', /^\/api\/peers\/pages$/, async (_req, _res, { state }) => {
  const { machines, missing } = await fromEveryPeer(state, '/api/pages');
  return { machines: machines.map((m) => ({ machine: m.machine, pages: m.pages || [] })), missing };
});

route('PUT', /^\/api\/peers$/, async (_req, _res, { body, state }) => {
  // The computer that shares the list also says what this machine is called
  // (the name given in "添加机器"), so every list shows that name.
  if (typeof body?.self?.name === 'string' && body.self.name.trim()) setSelfMachineName(body.self.name);
  const peers = await state.peers.set(body?.peers);
  void state.peers.learnRelays().catch(() => {});
  state.bus.emit({ type: 'settings.changed', section: 'machines' });
  return { peers };
});

// --- files on the human's other machines -----------------------------------------
//   GET /api/peers/locate?path=pages/x.html     -> {machine}  (404 when no machine has it)
//   GET /api/peers/:machine/file?path=...       -> that file, fetched over the peer link
// A reply (a briefing) can name a page or picture that lives on another machine;
// the chat finds and shows it from there. Pages stay sandboxed.

const peerPath = (raw) => {
  const p = String(raw || '').replace(/^\.\//, '').replace(/^workspace\//, '');
  if (!p || p.startsWith('/') || /(^|\/)\.\.(\/|$)/.test(p) || /^[a-z]:/i.test(p) || p.length > 300) throw httpError(400, 'BAD_PATH', 'a workspace-relative path');
  return p;
};
const peerPagePath = (p) => /^pages\/([a-z0-9-]{1,60})\.html$/.exec(p)?.[1] || null;
const remoteFetch = (state, peer, p, { range = '', tag = '' } = {}) => {
  const page = peerPagePath(p);
  // A byte range goes along (1.5.49: videos from another machine seek, and show a frame without the whole file).
  const headers = !page && /^bytes=\d*-\d*$/.test(String(range || '')) ? { range: String(range) } : {};
  if (!page && !headers.range && /^"[a-z0-9-]{3,40}"$/.test(String(tag || ''))) headers['if-none-match'] = String(tag); // 1.5.96
  return state.peers.call(peer, 'GET', page ? `/api/pages/${page}` : `/api/workspace/file?path=${encodeURIComponent(p)}`, { timeoutMs: 60000, headers });
};
const locateCache = new Map(); // path -> {machine, at}

route('GET', /^\/api\/peers\/locate$/, async (_req, _res, { state, query }) => {
  const p = peerPath(query.get('path'));
  const hit = locateCache.get(p);
  if (hit && Date.now() - hit.at < 5 * 60 * 1000) {
    if (!hit.machine) throw httpError(404, 'NOT_ON_ANY_MACHINE', 'no machine has this file');
    return { machine: hit.machine, ...(hit.title ? { title: hit.title } : {}) };
  }
  for (const peer of state.peers.list()) {
    try {
      const res = await remoteFetch(state, state.peers.find(peer.name), p);
      res.body?.cancel?.().catch?.(() => {});
      if (res.ok) {
        // A page: its title there, for the card and the viewer.
        let title = '';
        const page = peerPagePath(p);
        if (page) {
          try { title = ((await state.peers.json(state.peers.find(peer.name), 'GET', '/api/pages', { timeoutMs: 8000 })).pages || []).find((x) => x.name === page)?.title || ''; } catch { /* name only */ }
        }
        locateCache.set(p, { machine: peer.name, title, at: Date.now() });
        return { machine: peer.name, ...(title ? { title } : {}) };
      }
    } catch { /* away: try the next */ }
  }
  locateCache.set(p, { machine: null, at: Date.now() });
  throw httpError(404, 'NOT_ON_ANY_MACHINE', 'no machine has this file');
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/file$/, async (req, res, { params, state, query }) => {
  // Only the human (isAuthorityRequest, 1.5.42); a call another hub passed on is not passed on again.
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const p = peerPath(query.get('path'));
  const peer = state.peers.find(params.machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', 'no such machine');
  let r;
  try { r = await remoteFetch(state, peer, p, { range: req.headers.range, tag: req.headers['if-none-match'] }); } catch (err) { throw httpError(502, err.code || 'PEER_UNREACHABLE', err.message); }
  // 1.5.96: unchanged over there - the copy the page holds is the file.
  if (r.status === 304) { await r.body?.cancel().catch(() => {}); res.writeHead(304, { etag: r.headers.get('etag') || '', 'cache-control': 'private, no-cache' }); res.end(); return undefined; }
  if (r.status === 416) { await r.body?.cancel().catch(() => {}); res.writeHead(416, { 'content-range': r.headers.get('content-range') || 'bytes */0' }); res.end(); return undefined; }
  if (!r.ok) return errorResponse(res, 404, 'FILE_NOT_FOUND', `「${peer.name}」上没有这个文件`);
  // A range answered as a range (206), streamed (1.5.49); a page as before, whole.
  const ranged = r.status === 206 && /^bytes \d+-\d+\/\d+$/.test(r.headers.get('content-range') || '');
  const bytes = ranged || !peerPagePath(p) ? null : Buffer.from(await r.arrayBuffer());
  const headers = peerPagePath(p)
    ? { ...PAGE_HEADERS }
    : {
      // Images and videos inline, everything else a download; never anything
      // that could run here (HTML, SVG, XML, script), whatever that machine says.
      'content-type': /html|svg|xml|javascript/i.test(r.headers.get('content-type') || '') ? 'text/plain; charset=utf-8' : (r.headers.get('content-type') || 'application/octet-stream'),
      'x-content-type-options': 'nosniff',
      'content-disposition': /^(image\/(png|jpe?g|gif|webp)|video\/)/i.test(r.headers.get('content-type') || '') || (query.get('inline') === '1' && /^application\/pdf/i.test(r.headers.get('content-type') || '')) ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(p.split('/').pop())}`,
      'cache-control': 'private, no-cache',
      ...(r.headers.get('etag') ? { etag: r.headers.get('etag') } : {}),
      'accept-ranges': 'bytes',
    };
  if (bytes) { res.writeHead(200, { ...headers, 'content-length': bytes.length }); res.end(bytes); return undefined; }
  const length = Number(r.headers.get('content-length'));
  res.writeHead(ranged ? 206 : 200, {
    ...headers,
    ...(ranged ? { 'content-range': r.headers.get('content-range') } : {}),
    ...(Number.isFinite(length) && length >= 0 ? { 'content-length': length } : {}),
  });
  const body = Readable.fromWeb(r.body);
  body.on('error', () => res.destroy());
  body.pipe(res);
  return undefined;
});

// --- Feishu --------------------------------------------------------------------
//   GET  /api/feishu          -> {enabled, appId, hasSecret, botId, pairCode, users, connected, error}
//   PUT  /api/feishu          {enabled?, appId?, appSecret?, botId?, newPairCode?, clearSecret?}
//   POST /api/feishu/unpair   {openId}

route('GET', /^\/api\/feishu$/, async (_req, _res, { state }) => state.feishu.view());

route('PUT', /^\/api\/feishu$/, async (_req, _res, { body, state }) => {
  const view = await state.feishu.update(body || {});
  await audit({ kind: 'feishu.changed', enabled: view.enabled, appId: view.appId });
  state.bus.emit({ type: 'settings.changed', section: 'feishu' });
  return view;
});

route('POST', /^\/api\/feishu\/unpair$/, async (_req, _res, { body, state }) => {
  const view = await state.feishu.unpair(String(body?.openId || ''));
  await audit({ kind: 'feishu.unpaired' });
  state.bus.emit({ type: 'settings.changed', section: 'feishu' });
  return view;
});

// --- Feishu apps of their own (one bot each) ------------------------------------
//   GET    /api/feishu/apps                -> {apps:[{id, botId, machine, name, ...the app's view}]}
//   POST   /api/feishu/apps                {bot:"botId" | "botId@machine", appId, appSecret}
//   PUT    /api/feishu/apps/:id            {enabled?, appId?, appSecret?, newPairCode?}
//   POST   /api/feishu/apps/:id/unpair     {openId}
//   DELETE /api/feishu/apps/:id

const feishuAppView = ({ meta, inst }) => ({ id: meta.id, botId: meta.botId, machine: meta.machine || '', name: meta.name, ...inst.view() });
const feishuAppOr404 = (state, id) => {
  const app = state.feishuApps?.get(id);
  if (!app) throw httpError(404, 'FEISHU_APP_NOT_FOUND', '没有这个飞书应用');
  return app;
};
const feishuAppsChanged = (state) => state.bus.emit({ type: 'settings.changed', section: 'feishu' });

route('GET', /^\/api\/feishu\/apps$/, async (_req, _res, { state }) => ({ apps: [...(state.feishuApps?.values() || [])].map(feishuAppView) }));

route('POST', /^\/api\/feishu\/apps$/, async (_req, _res, { body, state }) => {
  const target = await state.resolveFeishuBot(body?.bot);
  if (!target) throw httpError(400, 'FEISHU_APP_BAD_BOT', '找不到这个助手');
  const appId = String(body?.appId || '').trim();
  const appSecret = String(body?.appSecret || '').trim();
  if (!appId || !appSecret) throw httpError(400, 'FEISHU_APP_NEEDS_KEYS', '要填 App ID 和 App Secret');
  if (appId === state.feishu.view().appId || [...state.feishuApps.values()].some((a) => a.inst.view().appId === appId)) {
    throw httpError(409, 'FEISHU_APP_IN_USE', '这个飞书应用已经在用了：一个飞书应用只能对应一个入口');
  }
  const meta = { id: uid('fa'), ...target };
  const inst = await state.startFeishuApp(meta);
  state.saveFeishuApps();
  await inst.update({ appId, appSecret, enabled: true });
  await audit({ kind: 'feishu.app.added', bot: target.botId, machine: target.machine || '', appId });
  feishuAppsChanged(state);
  return feishuAppView(state.feishuApps.get(meta.id));
});

route('PUT', /^\/api\/feishu\/apps\/(?<id>[\w-]+)$/, async (_req, _res, { body, state, params }) => {
  const app = feishuAppOr404(state, params.id);
  const patch = {};
  for (const k of ['enabled', 'appId', 'appSecret', 'newPairCode']) if (body?.[k] !== undefined) patch[k] = body[k];
  await app.inst.update(patch);
  await audit({ kind: 'feishu.app.changed', id: app.meta.id, enabled: app.inst.view().enabled });
  feishuAppsChanged(state);
  return feishuAppView(app);
});

route('POST', /^\/api\/feishu\/apps\/(?<id>[\w-]+)\/unpair$/, async (_req, _res, { body, state, params }) => {
  const app = feishuAppOr404(state, params.id);
  await app.inst.unpair(String(body?.openId || ''));
  await audit({ kind: 'feishu.unpaired', app: app.meta.id });
  feishuAppsChanged(state);
  return feishuAppView(app);
});

route('DELETE', /^\/api\/feishu\/apps\/(?<id>[\w-]+)$/, async (_req, _res, { state, params }) => {
  const app = feishuAppOr404(state, params.id);
  app.inst.dispose();
  state.feishuApps.delete(app.meta.id);
  state.saveFeishuApps();
  await fsp.rm(state.feishuAppFile(app.meta.id), { force: true });
  await audit({ kind: 'feishu.app.removed', id: app.meta.id, bot: app.meta.botId });
  feishuAppsChanged(state);
  return { ok: true, id: app.meta.id };
});

// --- what a provider offers ----------------------------------------------------
//   POST /api/providers/models   {provider, baseUrl?, apiKey?} -> {models:[...], live:true} | {models: preset, live:false, error}
// Read from the provider itself, so the list is never out of date. Without a
// typed key, the saved key is used when it belongs to that provider.

const providerModelCache = new Map(); // provider|baseUrl|keyTail -> {at, models}
route('POST', /^\/api\/providers\/models$/, async (_req, _res, { body, state }) => {
  const provider = String(body?.provider || '');
  const preset = providersModule.providerPreset(provider);
  if (!preset) throw httpError(400, 'BAD_PROVIDER', 'unknown provider');
  const baseUrl = String(body?.baseUrl || preset.baseUrl || '');
  const savedFits = state.settings?.provider === provider;
  const apiKey = String(body?.apiKey || '') || (savedFits ? state.apiKey : '') || '';
  const fallback = { models: preset.models || [], live: false };
  if (!apiKey && providersModule.providerNeedsKey(provider)) return { ...fallback, error: '填上密钥后能读到它现在提供的全部模型' };
  const key = `${provider}|${baseUrl}|${apiKey.slice(-6)}`;
  const hit = providerModelCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return { models: hit.models, live: true };
  try {
    const { models } = await providersModule.fetchProviderModels({ provider, baseUrl, apiKey });
    if (!models.length) return { ...fallback, error: '服务商没有列出模型' };
    providerModelCache.set(key, { at: Date.now(), models });
    return { models, live: true };
  } catch (err) {
    return { ...fallback, error: err.message };
  }
});

// --- extra models (a bot can use its own) -------------------------------------
//   GET    /api/models           -> {default:{provider,model,...}, models:[{id,label,provider,baseUrl,model,hasKey}]}
//   POST   /api/models           {label?, provider, baseUrl?, model, apiKey}
//   PUT    /api/models/:id       same fields; empty apiKey keeps the old one
//   DELETE /api/models/:id       bots using it go back to the default
//   POST   /api/models/test      {id?} or {provider, baseUrl, model, apiKey}

route('GET', /^\/api\/models$/, async (_req, _res, { state }) => ({
  default: settingsModule.publicModel(state.settings, state.apiKey),
  models: await modelsModule.publicProfiles(),
}));

route('POST', /^\/api\/models$/, async (_req, _res, { body, state }) => {
  const model = await modelsModule.saveProfile({ ...body, id: undefined });
  await audit({ kind: 'model.saved', id: model.id, provider: model.provider, model: model.model });
  state.bus.emit({ type: 'settings.changed', section: 'model' });
  return { model };
});

//   POST   /api/models/sync      {models:[{id,label,provider,baseUrl,model,apiKey?}]}  同步到所有机器 (1.5.1)
route('POST', /^\/api\/models\/sync$/, async (_req, _res, { body, state }) => {
  // 1.5.107: `full` and `from` - the list is all the sender has, so what it deleted goes here too (models.mjs syncProfiles).
  const synced = await modelsModule.syncProfiles(body?.models, { full: body?.full === true, from: body?.from, gone: body?.gone });
  const models = synced.models;
  await audit({ kind: 'model.synced', count: Array.isArray(body?.models) ? body.models.length : 0, ...(synced.removed.length ? { removed: synced.removed } : {}), ...(synced.kept.length ? { kept: synced.kept } : {}), ...(synced.skipped.length ? { skipped: synced.skipped } : {}) });
  if (synced.removed.length) state.bus.emit({ type: 'roster.changed' });
  state.bus.emit({ type: 'settings.changed', section: 'model' });
  // 1.5.108: what became of the list is said to the sender too (its log keeps it).
  return { models, removed: synced.removed, kept: synced.kept, skipped: synced.skipped };
});

route('POST', /^\/api\/models\/test$/, async (_req, _res, { body }) => {
  const started = Date.now();
  try {
    const client = await modelsModule.testClient(body || {});
    if (client.provider === 'mock') return { ok: false, error: { message: '没有密钥' } };
    const r = await client.complete([{ role: 'user', content: 'Reply with the single word: ok' }], { maxTokens: 8, temperature: 0, timeoutMs: 20000 });
    noteUsage({ botId: '_app', botName: '应用本身', provider: client.provider || '', model: client.model || '', usage: r?.usage, source: 'check' }).catch(() => {});
    return { ok: true, latencyMs: Date.now() - started, reply: String(r?.content || '').slice(0, 80) };
  } catch (err) {
    const why = explainModelError(err);
    return { ok: false, latencyMs: Date.now() - started, error: { message: why.text, code: why.code, detail: why.detail } };
  }
});

route('PUT', /^\/api\/models\/(?<id>[^/]+)$/, async (_req, _res, { params, body, state }) => {
  const model = await modelsModule.saveProfile({ ...body, id: params.id });
  await audit({ kind: 'model.saved', id: model.id, provider: model.provider, model: model.model });
  state.bus.emit({ type: 'settings.changed', section: 'model' });
  return { model };
});

route('DELETE', /^\/api\/models\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  const result = await modelsModule.deleteProfile(params.id);
  await audit({ kind: 'model.deleted', id: params.id });
  state.bus.emit({ type: 'roster.changed' });
  state.bus.emit({ type: 'settings.changed', section: 'model' });
  return result;
});

// --- a newer Lamplit? (1.2.166) ----------------------------------------------
//   GET /api/update[?have=1.2.160] -> {current, latest, newer, page, setupUrl, apkUrl, notes}
//   `have`: the phone app's own version (its page is served by this machine).
let updateChecker = null;
route('GET', /^\/api\/update$/, async (_req, _res, { query }) => {
  updateChecker = updateChecker || createUpdateChecker({ current: VERSION });
  return updateChecker.check({ have: query.get('have') || '', fresh: query.get('fresh') === '1' });
});

// --- attention (sidebar status) ----------------------------------------------
//   GET  /api/attention        -> {items:{"bot:<id>"|"group:<id>": {working, needsYou, unread}}, needsYou, unread, working}
//   POST /api/attention/seen   {key}   the human is looking at that chat

// notices (1.5.79): this machine's own warnings (balance, memory, disk) - the roster carries them to the page that shows every machine.
// bots (1.5.107): how many bots this machine has, counted here. The machine menu shows this number - not what another machine remembers of this one.
route('GET', /^\/api\/attention$/, async (_req, _res, { state }) => ({ ...state.attention.snapshot(), notices: state.machineNotices?.() || [], ...(await ownBotCount()) }));
async function ownBotCount() {
  try { return { bots: (await listBots()).filter((b) => b && b.id).length }; } catch { return {}; }
}

route('POST', /^\/api\/attention\/seen$/, async (_req, _res, { body, state }) => {
  if (!state.attention.seen(body?.key)) throw httpError(400, 'BAD_KEY', 'key must be bot:<id> or group:<id>');
  return { ok: true };
});

// --- vault -------------------------------------------------------------------
//   GET    /api/vault            -> {entries:[{id,name,site,fields:[labels]}]}   never values
//   POST   /api/vault            {name, site?, values:{label: value}}  create or update by name
//   PUT    /api/vault/:id        {name?, site?, values?}                empty value = keep
//   DELETE /api/vault/:id
// Values go in and never come out through any route.

route('GET', /^\/api\/vault$/, async () => ({ entries: await listVault() }));

route('POST', /^\/api\/vault$/, async (_req, _res, { body, state }) => {
  const entry = await putVault({ name: body?.name, site: body?.site, values: body?.values });
  await audit({ kind: 'vault.saved', name: entry.name, fields: entry.fields });
  state.bus.emit({ type: 'vault.changed' });
  return { entry };
});

route('PUT', /^\/api\/vault\/(?<id>[^/]+)$/, async (_req, _res, { params, body, state }) => {
  const entry = await putVault({ id: params.id, name: body?.name, site: body?.site, values: body?.values });
  await audit({ kind: 'vault.saved', name: entry.name, fields: entry.fields });
  state.bus.emit({ type: 'vault.changed' });
  return { entry };
});

route('DELETE', /^\/api\/vault\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  const result = await deleteVault(params.id);
  await audit({ kind: 'vault.deleted', id: params.id });
  state.bus.emit({ type: 'vault.changed' });
  return result;
});

// --- vision (image_view) --------------------------------------------------
//   GET /api/vision -> {available, source:'own'|'voice'|'model'|null, baseUrl, model, hasKey, providers}
//   PUT /api/vision {baseUrl?, model?, apiKey?}

const visionCtx = (state) => ({ settings: state.settings, chatKey: state.apiKey, voice: state.voice });

// Coding CLIs on the human's subscription (cli_agent_run): installed? logged in?
// Only each tool's own status command is asked; their login files are never read.
//   GET /api/cliagents -> {agents:[{id, label, plan, installed, loggedIn, install, login, model, models}]}
//   PUT /api/cliagents {agent, model} -> the human's default model for that tool ('' = the tool's own)
let cliAgentsCache = { at: 0, agents: null };
/** The ready ones, for the bots' instructions: [{id, label, model}]. */
function shareCliReady(runtime) {
  if (runtime) runtime.cliReady = (cliAgentsCache.agents || []).filter((a) => a.installed && a.loggedIn).map((a) => ({ id: a.id, label: a.label, model: a.model || '' }));
}
async function refreshCliAgents(runtime) {
  const { detectCliAgents } = await import('./cliagents.mjs');
  cliAgentsCache = { at: Date.now(), agents: await detectCliAgents() };
  shareCliReady(runtime);
  return cliAgentsCache.agents;
}
route('GET', /^\/api\/cliagents$/, async (_req, _res, { query, state }) => {
  if (!cliAgentsCache.agents || query.get('refresh') || Date.now() - cliAgentsCache.at > 60000) await refreshCliAgents(state.runtime);
  return { agents: cliAgentsCache.agents };
});
route('PUT', /^\/api\/cliagents$/, async (_req, _res, { body, state }) => {
  const { saveCliModel } = await import('./cliagents.mjs');
  const config = await saveCliModel(String(body?.agent || ''), body?.model);
  if (cliAgentsCache.agents) cliAgentsCache.agents = cliAgentsCache.agents.map((a) => ({ ...a, model: config.models[a.id] || '' }));
  shareCliReady(state.runtime);
  return { ok: true, models: config.models };
});

// Connected apps (MCP). Secret values go in as {secrets:{名字: 值}} and land in
// the vault; nothing here ever answers with one.
//   GET    /api/mcp            -> {servers, presets}
//   POST   /api/mcp            {name, transport, command, args, env, url, headers, secrets, trust, bots}
//   PATCH  /api/mcp/:id        same fields, any subset
//   DELETE /api/mcp/:id
//   POST   /api/mcp/:id/test   connect again now, answer with the state and tools
route('GET', /^\/api\/mcp$/, async (_req, _res, { state }) => ({ servers: state.mcp.list(), presets: state.mcp.presets() }));
route('POST', /^\/api\/mcp$/, async (_req, _res, { state, body }) => {
  const server = await state.mcp.add(body || {});
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  return { server };
});
route('PATCH', /^\/api\/mcp\/(?<id>[A-Za-z0-9_-]+)$/, async (_req, _res, { state, body, params }) => {
  const server = await state.mcp.update(params.id, body || {});
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  return { server };
});
//   DELETE /api/mcp/:id?everywhere=1   a catalog app: disconnect it on the other machines too
route('DELETE', /^\/api\/mcp\/(?<id>[A-Za-z0-9_-]+)$/, async (_req, _res, { state, params, query }) => {
  const catalogId = state.mcp.list().find((s) => s.id === params.id)?.catalogId || '';
  const out = await state.mcp.remove(params.id);
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  if (catalogId && query.get('everywhere') === '1') {
    out.peers = await Promise.all(state.peers.list().map(async (p) => {
      const peer = state.peers.find(p.name);
      try {
        const cat = await state.peers.json(peer, 'GET', '/api/mcp/catalog', { timeoutMs: 8000 });
        const there = (cat.apps || []).find((a) => a.id === catalogId)?.server;
        if (!there) return { machine: p.name, ok: true, already: true };
        await state.peers.json(peer, 'DELETE', `/api/mcp/${encodeURIComponent(there.id)}`, { timeoutMs: 20000 });
        return { machine: p.name, ok: true };
      } catch (err) {
        return { machine: p.name, ok: false, message: err.message };
      }
    }));
  }
  return out;
});
route('POST', /^\/api\/mcp\/(?<id>[A-Za-z0-9_-]+)\/test$/, async (_req, _res, { state, params }) => ({ server: await state.mcp.test(params.id) }));

// The app catalog: 「连接」 per app.
//   GET  /api/mcp/catalog               -> {apps:[{id, name, category, auth, help, server}]}
//   POST /api/mcp/catalog/:id/connect   {origin?, relay?, token?, appId?, appSecret?, everywhere?}
//                                       -> {server, authorizeUrl?, peers?:[{machine, ok, authorizeUrl?, already?, message?}]}
//   POST /api/mcp/catalog/:id/sync      {relay?} -> {peers:[...]}   connect it on the other machines too
//   GET  /api/mcp/oauth/callback        the app's sign-in page comes back here (no session needed)
//   POST /api/mcp/oauth/finish          {state, code, error?} a callback another machine received for this one
// `relay` is the loopback hub of the computer whose browser signs in: apps only
// send the browser back to https or loopback, so a machine on a LAN address
// gets its answer through that hub.
const mcpRelay = (body) => {
  for (const u of [body?.relay, body?.origin]) if (/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/i.test(String(u || ''))) return String(u);
  return '';
};

/** Connect a catalog app that is connected here on every other machine too. */
async function syncMcpToPeers(state, catalogId, { relay = '' } = {}) {
  const payload = await state.mcp.syncPayload(catalogId);
  if (!payload) return [];
  return Promise.all(state.peers.list().map(async (p) => {
    const peer = state.peers.find(p.name);
    try {
      const cat = await state.peers.json(peer, 'GET', '/api/mcp/catalog', { timeoutMs: 8000 });
      const there = (cat.apps || []).find((a) => a.id === catalogId);
      if (!there) return { machine: p.name, ok: false, message: '那台机器的 Lamplit 版本较旧，更新后再同步' };
      // 邮箱 always gets the whole list: a mailbox added here must reach a machine that is already connected.
      if (catalogId !== 'email' && there.server && ['ready', 'connecting'].includes(there.server.state)) return { machine: p.name, ok: true, already: true };
      const body = { origin: p.url, relay, token: payload.token, appId: payload.appId, appSecret: payload.appSecret, ...(payload.fields ? { fields: payload.fields } : {}) };
      const out = await state.peers.json(peer, 'POST', `/api/mcp/catalog/${encodeURIComponent(catalogId)}/connect`, { body, timeoutMs: 60000 });
      return { machine: p.name, ok: true, authorizeUrl: out.authorizeUrl || '' };
    } catch (err) {
      return { machine: p.name, ok: false, message: err.message };
    }
  }));
}

route('GET', /^\/api\/mcp\/catalog$/, async (_req, _res, { state }) => ({ apps: state.mcp.catalog() }));
//   POST /api/mcp/mailbox/remove {email, everywhere?}   take one mailbox out of 邮箱 (here, and on the other machines)
route('POST', /^\/api\/mcp\/mailbox\/remove$/, async (_req, _res, { state, body }) => {
  const out = await state.mcp.removeMailbox(body?.email);
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  if (body?.everywhere) {
    out.peers = await Promise.all(state.peers.list().map(async (p) => {
      try {
        await state.peers.json(state.peers.find(p.name), 'POST', '/api/mcp/mailbox/remove', { body: { email: body.email }, timeoutMs: 20000 });
        return { machine: p.name, ok: true };
      } catch (err) { return { machine: p.name, ok: false, message: err.message }; }
    }));
  }
  return out;
});
route('POST', /^\/api\/mcp\/catalog\/(?<id>[A-Za-z0-9_-]+)\/connect$/, async (_req, _res, { state, body, params }) => {
  const out = await state.mcp.connectCatalog(params.id, { ...(body || {}), relay: mcpRelay(body) });
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  // An app of this computer's own (Obsidian, Docker, Godot…) is not set up on the others.
  const local = state.mcp.catalog().find((a) => a.id === params.id)?.local;
  if (body?.everywhere && !local) out.peers = await syncMcpToPeers(state, params.id, { relay: mcpRelay(body) });
  return out;
});
route('POST', /^\/api\/mcp\/catalog\/(?<id>[A-Za-z0-9_-]+)\/sync$/, async (_req, _res, { state, body, params }) => {
  if (!(await state.mcp.syncPayload(params.id))) throw httpError(400, 'MCP_NOT_CONNECTED', '这台机器上还没有连这个应用');
  return { peers: await syncMcpToPeers(state, params.id, { relay: mcpRelay(body) }) };
});
route('POST', /^\/api\/mcp\/oauth\/finish$/, async (_req, _res, { state, body }) => {
  const q = { state: String(body?.state || ''), code: String(body?.code || ''), error: String(body?.error || ''), error_description: String(body?.error_description || '') };
  if (!state.mcp.hasPending(q.state)) return { known: false };
  const out = await state.mcp.oauthCallback(q);
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  return { known: true, ...out };
});
route('GET', /^\/api\/mcp\/oauth\/callback$/, async (req, res, { state, query }) => {
  const q = Object.fromEntries(query.entries());
  let out = null;
  // A sign-in another machine started (through this computer's browser): pass it on.
  // Only a browser on this computer can hand one over (the relay address is loopback).
  const fromHere = /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || ''));
  if (fromHere && !state.mcp.hasPending(q.state) && q.state) {
    const answers = await Promise.all(state.peers.list().map(async (p) => {
      try {
        const a = await state.peers.json(state.peers.find(p.name), 'POST', '/api/mcp/oauth/finish', { body: q, timeoutMs: 60000 });
        return a.known ? { ...a, machine: p.name } : null;
      } catch { return null; }
    }));
    out = answers.find(Boolean) || null;
  }
  if (!out) out = await state.mcp.oauthCallback(q);
  state.bus.emit({ type: 'settings.changed', section: 'mcp' });
  const esc = (t) => String(t || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const title = out.ok ? `已连接「${esc(out.name)}」${out.machine ? `（${esc(out.machine)}）` : ''}` : '没有连上';
  const text = out.ok ? '可以关掉这个页面，回到 Lamplit。助手现在就能用它的工具了（默认每次先问你）。' : esc(out.message);
  res.writeHead(out.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/icons/icon-32.png"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;line-height:1.6;color:#222"><h2>${title}</h2><p>${text}</p></body>`);
});

route('GET', /^\/api\/vision$/, async (_req, _res, { state }) => ({ ...visionModule.publicVision(state.vision, visionCtx(state)), low: state.serviceWatch?.of('vision') || '' })); // 1.5.96: + low

route('PUT', /^\/api\/vision$/, async (_req, _res, { body, state }) => {
  const patch = {};
  for (const k of ['baseUrl', 'model', 'apiKey']) if (body?.[k] !== undefined) patch[k] = body[k];
  if (!Object.keys(patch).length) throw httpError(400, 'SETTINGS_EMPTY', 'body needs {baseUrl?, model?, apiKey?}');
  state.vision = await visionModule.saveVision(state.vision, patch);
  state.bus.emit({ type: 'settings.changed', section: 'vision' });
  return visionModule.publicVision(state.vision, visionCtx(state));
});

// --- image / video generation ------------------------------------------------
//   GET /api/media                -> {image:{available, source, service, baseUrl, model, hasKey, services}, video:{...}}
//   PUT /api/media/(image|video)  {service?, baseUrl?, model?, apiKey?}

route('GET', /^\/api\/media$/, async (_req, _res, { state }) => mediaModule.publicMedia(state.media, { voice: state.voice }));

route('PUT', /^\/api\/media\/(?<kind>image|video)$/, async (_req, _res, { params, body, state }) => {
  const patch = {};
  for (const k of ['service', 'baseUrl', 'model', 'apiKey']) if (body?.[k] !== undefined) patch[k] = body[k];
  if (!Object.keys(patch).length) throw httpError(400, 'SETTINGS_EMPTY', 'body needs {service?, baseUrl?, model?, apiKey?}');
  state.media = await mediaModule.saveMedia(state.media, params.kind, patch);
  state.bus.emit({ type: 'settings.changed', section: 'media' });
  return mediaModule.publicMedia(state.media, { voice: state.voice });
});

route('GET', /^\/api\/voice$/, async (_req, _res, { state }) => voiceModule.publicVoice(state.voice, state.settings, state.apiKey));

route('PUT', /^\/api\/voice$/, async (_req, _res, { body, state }) => {
  const patch = {};
  for (const k of ['baseUrl', 'model', 'apiKey', 'ttsVoice']) if (body?.[k] !== undefined) patch[k] = body[k];
  if (!Object.keys(patch).length) throw httpError(400, 'SETTINGS_EMPTY', 'body needs {baseUrl?, model?, apiKey?, ttsVoice?}');
  state.voice = await voiceModule.saveVoice(state.voice, patch);
  state.bus.emit({ type: 'settings.changed', section: 'voice' });
  return voiceModule.publicVoice(state.voice, state.settings, state.apiKey);
});

route(
  'POST',
  /^\/api\/voice\/transcribe$/,
  async (req, _res, { state, query }) => {
    const bytes = await readRawBody(req, voiceModule.VOICE_MAX_BYTES, {
      code: 'AUDIO_TOO_LARGE',
      message: '一段语音最多 10 MB（约 10 分钟）',
    });
    const service = voiceModule.resolveVoice(state.voice, state.settings, state.apiKey);
    const lang = String(query.get('lang') || '').trim();
    return voiceModule.transcribe(service, bytes, req.headers['content-type'], {
      language: /^[a-z]{2}$/.test(lang) ? lang : undefined,
    });
  },
  { rawBody: true },
);

// Replies read aloud. The same reply is often played twice (replay, another
// window): a small cache saves paying for it again.
const speechCache = new Map(); // hash -> bytes

/** The voice a bot speaks with: its own choice, else the machine's (Settings → 模型 → 朗读回复). */
async function voiceForBot(state, botId) {
  if (botId) {
    const bot = await getBot(String(botId)).catch(() => null);
    if (bot?.voice) return bot.voice;
  }
  return state.voice?.ttsVoice || '';
}

// Translate a piece of selected text with the machine's model: Chinese to
// English, anything else to Simplified Chinese (or to `to`). No tools, no chat.
export function translatePrompt(text, to = '') {
  const target = to || (/[㐀-鿿]/.test(text) && (text.match(/[㐀-鿿]/g) || []).length >= text.replace(/\s/g, '').length * 0.3 ? 'English' : '简体中文');
  return {
    target,
    messages: [
      { role: 'system', content: `You are a translator. Translate the user's text into ${target}. Reply with the translation only: no notes, no quotes, keep line breaks, code and names as they are.` },
      { role: 'user', content: text },
    ],
  };
}

route('POST', /^\/api\/translate$/, async (_req, _res, { body, state }) => {
  const text = String(body?.text || '').trim();
  if (!text) throw httpError(400, 'TEXT_REQUIRED', 'body needs { text }');
  if (text.length > 6000) throw httpError(413, 'TEXT_TOO_LONG', 'select less text (6000 characters at most)');
  const { target, messages } = translatePrompt(text, String(body?.to || ''));
  const r = await state.model.complete(messages, { temperature: 0, maxTokens: 2000, timeoutMs: 60000 });
  // On the ledger like every other call (1.5.50, B5).
  noteUsage({ botId: '_app', botName: '应用本身', provider: state.model.provider || '', model: state.model.model || '', usage: r?.usage, source: 'translate' }, { audit, bus: state.bus }).catch(() => {});
  return { target, text: String(r?.content || '').trim() };
});

route('POST', /^\/api\/voice\/speak$/, async (_req, res, { body, state }) => {
  const format = body?.format === 'opus' ? 'opus' : 'mp3';
  const text = voiceModule.speakableText(body?.text, Math.min(Number(body?.max) || 600, 1500));
  const service = voiceModule.resolveVoice(state.voice, state.settings, state.apiKey);
  const tts = voiceModule.ttsFor(service, { ttsVoice: body?.voice ? String(body.voice) : await voiceForBot(state, body?.botId) });
  const key = crypto.createHash('sha256').update(`${tts?.model}|${tts?.voice}|${format}|${text}`).digest('hex');
  let bytes = speechCache.get(key);
  if (!bytes) {
    bytes = await voiceModule.speak(tts, text, { format });
    speechCache.set(key, bytes);
    while (speechCache.size > 40) speechCache.delete(speechCache.keys().next().value);
  }
  res.writeHead(200, { 'content-type': format === 'opus' ? 'audio/ogg' : 'audio/mpeg', 'content-length': bytes.length, 'cache-control': 'no-store' });
  res.end(bytes);
  return undefined;
});

route('POST', /^\/api\/settings\/test$/, async (_req, _res, { body, state }) => {
  // Accept optional unsaved overrides so the UI can test before it saves.
  const source = body && typeof body.model === 'object' && body.model !== null ? body.model : body || {};
  let settings = state.settings;
  let apiKey = state.apiKey;
  if (source.provider !== undefined || source.baseUrl !== undefined || source.model !== undefined) {
    settings = settingsModule.validateSettings({
      provider: source.provider ?? state.settings.provider,
      baseUrl: source.baseUrl ?? state.settings.baseUrl,
      model: source.model ?? state.settings.model,
    });
  }
  if (typeof source.apiKey === 'string') apiKey = source.apiKey.trim();

  const result = await settingsModule.testConnection({ settings, apiKey, timeoutMs: 20000 });
  return {
    ok: result.ok,
    latencyMs: result.latencyMs,
    mode: result.mode,
    ...(result.reply ? { reply: result.reply } : {}),
    ...(result.error ? { error: result.error } : {}),
  };
});

route('GET', /^\/api\/auth$/, async (req, res, { state }) => {
  const auth = evaluateAuth(req, state.security, state.devices);
  renewLoginCookie(req, res, auth, state);
  // authority: whether this client may decide approvals (1.5.32): a browser on
  // this computer without the app's key is told so before the human clicks.
  // codeAllowed (1.5.47): through the relay, direct or the public door the 8-digit code is refused, so the page does not offer it.
  return { required: auth.required, authorized: auth.authorized, mode: auth.mode, authority: auth.authorized && carriesLocalKey(req, auth, P.dataDir, state.devices, state.security), codeAllowed: !req.viaPublic && !pairCodePaused().paused };
});

route('POST', /^\/api\/pair$/, async (req, res, { body, state }) => {
  if (req.viaPublic) {
    const paused = publicPairPaused();
    if (paused.paused) {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil(paused.retryAfterMs / 1000))));
      throw httpError(429, 'PAIR_PAUSED_PUBLIC', 'too many failed public pairing attempts; try again later');
    }
  }
  // Two ways in: the 8-digit code a human types, and the one-time token a QR code carries.
  const code = String(body?.code ?? body?.token ?? '').trim();
  if (!code) throw httpError(400, 'PAIR_CODE_REQUIRED', 'body needs { code }');
  const typed = /^\d{8}$/.test(code);

  // The 8-digit code can be guessed; the one-time token (256 bits) cannot. The
  // code gets a limit per address and a budget for everyone (1.5.53 review N1:
  // loopback is all of 127/8, so a program here took 5 fresh tries from each of
  // 127.0.0.2, 127.0.0.3, ... - about 1100 a second). The public port takes no
  // code at all and has its own budget for tokens (below).
  if (typed && !req.viaPublic) {
    const paused = pairCodePaused();
    if (paused.paused) {
      res.setHeader('retry-after', String(Math.max(1, Math.ceil(paused.retryAfterMs / 1000))));
      throw httpError(429, 'PAIR_CODE_PAUSED', '配对码试错太多次，8 位配对码暂停 15 分钟，也换了新码。现在可以扫设置里的二维码配对，或稍后用新码。');
    }
    const ip = clientIp(req);
    const limit = state.pairLimiter.check(isLoopbackAddress(ip) ? 'loopback' : ip);
    if (!limit.allowed) {
      await notePairCodeFailure(state);
      res.setHeader('retry-after', String(Math.max(1, Math.ceil((limit.retryAfterMs || 0) / 1000))));
      throw httpError(429, 'PAIR_RATE_LIMITED', 'too many pairing attempts; wait a minute and try again');
    }
  }
  // A typed code is a shared secret that can be guessed; the public port only
  // takes the one-time token a QR code carries.
  if (req.viaPublic && typed) {
    await notePublicPairFailure(state);
    throw httpError(403, 'PAIR_CODE_NOT_ALLOWED_PUBLIC', 'the 8-digit code cannot be used on the public address; scan the QR code instead');
  }
  let link = null;
  if (!typed) {
    link = state.pairLinks.consume(code);
    if (!link) {
      if (req.viaPublic) await notePublicPairFailure(state);
      throw httpError(401, 'PAIR_INVALID_LINK', 'that code was already used or has expired; scan the code again');
    }
  } else if (!safeEqual(code, state.security.code)) {
    await notePairCodeFailure(state);
    throw httpError(401, 'PAIR_INVALID_CODE', 'that pairing code is not valid');
  } else if (pairingCodeExpired(state.security)) {
    void renewPairingCode(state.security);
    throw httpError(401, 'PAIR_CODE_EXPIRED', '这个配对码已经过期（一天换一次），到 设置 → 手机和外网 看新的');
  } else {
    // A typed code is spent once: whoever reads it off the screen later cannot reuse it (SEC-15).
    void renewPairingCode(state.security);
  }

  // Every paired client gets its own session, so Settings can list the phones
  // and remove one without logging the others out.
  // A client may name its device (the computer's entry for the other machines).
  const deviceName = String(body?.deviceName || '').trim().slice(0, 40);
  const userAgent = req?.headers?.['user-agent'];
  const { device, sessionToken } = state.devices.add({ name: deviceName || describeAgent(userAgent), ip: clientIp(req), kind: deviceKind(userAgent), parent: link?.parent || '' });
  // Through the relay the phone app's page is http://127.0.0.1 (its own TLS
  // forwarder does the encryption), where a Secure cookie may not stick.
  res.setHeader('set-cookie', sessionCookieHeader(sessionToken, { secure: (isSecureRequest(req) || Boolean(req.viaPublic)) && !req.viaRelay, name: sessionCookieName(req) }));
  // A native app has no cookie jar it trusts across origins: when it says so, it
  // gets the per-device token in the body and sends it as `Authorization`.
  if (String(body?.client || '') === 'app') return { ok: true, device, token: sessionToken };
  return { ok: true, device };
});

// --- public pairing guard -----------------------------------------------------
// The public port only accepts one-time tokens; 20 failures within an hour
// pause public pairing for 15 minutes (audited once), so a scanner cannot
// grind tokens from the whole internet.

const publicPairLog = { fails: [], pausedUntil: 0 };

function publicPairPaused() {
  const now = Date.now();
  if (publicPairLog.pausedUntil > now) return { paused: true, retryAfterMs: publicPairLog.pausedUntil - now };
  return { paused: false };
}

async function notePublicPairFailure(state) {
  const now = Date.now();
  publicPairLog.fails = publicPairLog.fails.filter((t) => now - t < 60 * 60 * 1000);
  publicPairLog.fails.push(now);
  if (publicPairLog.fails.length >= 20 && publicPairLog.pausedUntil < now) {
    publicPairLog.pausedUntil = now + 15 * 60 * 1000;
    await audit({
      kind: 'public.pair.paused',
      failures: publicPairLog.fails.length,
      until: new Date(publicPairLog.pausedUntil).toISOString(),
    }).catch(() => {});
    state.bus.emit({ type: 'attention.changed' });
  }
}

// --- the 8-digit code's budget (1.5.53 review N1) -------------------------------
// 20 wrong (or over-the-limit) tries with the code within an hour, from anyone:
// a new code, and the code is refused for 15 minutes (audited once). The QR
// code's one-time links still pair. An address cannot get fresh tries by
// changing its source: every loopback address is one ('loopback').

const pairCodeLog = { fails: [], pausedUntil: 0 };

function pairCodePaused() {
  const now = Date.now();
  if (pairCodeLog.pausedUntil > now) return { paused: true, retryAfterMs: pairCodeLog.pausedUntil - now };
  return { paused: false };
}

async function notePairCodeFailure(state) {
  const now = Date.now();
  pairCodeLog.fails = pairCodeLog.fails.filter((t) => now - t < 60 * 60 * 1000);
  pairCodeLog.fails.push(now);
  if (pairCodeLog.fails.length >= 20 && pairCodeLog.pausedUntil < now) {
    pairCodeLog.pausedUntil = now + 15 * 60 * 1000;
    pairCodeLog.fails = [];
    await renewPairingCode(state.security);
    await audit({ kind: 'pair.code.paused', until: new Date(pairCodeLog.pausedUntil).toISOString() }).catch(() => {});
    state.bus.emit({ type: 'attention.changed' });
    state.bus.emit({ type: 'settings.changed', section: 'network' });
  }
}

route('GET', /^\/api\/pairing$/, async (_req, _res, { state }) => pairingInfo(state));

// A QR code in Settings: a URL that pairs the phone by itself, once, in ten
// minutes. Only the machine owner (or an already-paired device) can ask.
/** `<lan>/?pair=T&alt=<tailnet>&alt=<public>`; null when there is no address. */
function combinedPairUrl(links, token, relay = null) {
  const order = { lan: 0, tailnet: 1, public: 2 };
  const sorted = [...(links || [])].filter((l) => l && l.url).sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3));
  // Relay only: a placeholder origin the app knows to skip; relay= is the address.
  if (!sorted.length && !relay) return null;
  const [first, ...rest] = sorted.length ? sorted : [{ url: `https://${relay.id}.relay.invalid` }];
  const url = new URL(`${String(first.url).replace(/\/+$/, '')}/`);
  url.searchParams.set('pair', token);
  for (const link of rest) url.searchParams.append('alt', new URL(link.url).origin);
  // The relay (第 1 步原型): where, which computer, and the fingerprint the app
  // pins - the certificate is this computer's own, not a public CA's.
  if (relay) {
    url.searchParams.set('relay', `${relay.host}:${relay.port}`);
    url.searchParams.set('rid', relay.id);
    url.searchParams.set('rfp', relay.fp);
  }
  // Relay only (第 2 步): words first, then the link. An app from before the
  // relay cannot read this as an address, so it says the code is not one and
  // saves nothing (it used to keep a dead `…relay.invalid` row); a phone's
  // camera shows the words. The app that knows the relay takes the link.
  if (!sorted.length) return `${RELAY_ONLY_QR_NOTE} ${url.toString()}`;
  return url.toString();
}
export const RELAY_ONLY_QR_NOTE = 'Lamplit：这台电脑要经过中转连接，旧版 App 不支持，请先更新 Lamplit App 再扫。';
/** The link inside a pairing code, without the words a relay-only code starts with. */
const linkInCode = (qr) => /https?:\/\/\S+/i.exec(String(qr || ''))?.[0] || null;

route('POST', /^\/api\/pairing\/link$/, async (req, _res, { state }) => {
  const publicUrl = funnelPublicUrl();
  const relay = state.relayLink?.descriptor() || null;
  if (!state.lanUrl && !publicUrl && !relay) {
    throw httpError(
      409,
      'REMOTE_DISABLED',
      'this hub only listens on 127.0.0.1 - turn on "允许手机连接" in Settings → 手机和外网 first',
    );
  }
  const port = state.port;
  const lanAddress = preferredLanAddress();
  const tailnetIp = tailnetAddress();
  const links = [];
  // Public first: a phone without Tailscale can only use this one.
  if (publicUrl) links.push({ kind: 'public', url: publicUrl });
  if (state.lanUrl) {
    if (lanAddress) links.push({ kind: 'lan', url: lanUrlFor(lanAddress, port) });
    if (tailnetIp) links.push({ kind: 'tailnet', url: lanUrlFor(tailnetIp, port) });
  }

  // One token, every address: the phone scans whichever it can reach.
  // Asked by a paired device (the phone app opening this machine): its page's next login replaces its last one.
  const auth = req.auth || evaluateAuth(req, state.security, state.devices);
  const { token, expiresAt } = state.pairLinks.create(undefined, { parent: auth?.deviceId || '' });
  const withToken = links.map((link) => ({ ...link, url: `${link.url}/?pair=${token}` }));
  const preferred = withToken[0] || null;
  return {
    links: withToken,
    url: preferred?.url || null,
    // One code for every address: LAN first (what a phone at home opens), the
    // others as alt=. The Nightshift app tries them all and keeps the one that
    // answers - LAN when it is on the same network, Tailscale when it is not.
    qr: combinedPairUrl(links, token, relay),
    // Through the relay the app builds the address itself (its local forwarder).
    ...(relay ? { relay, token } : {}),
    expiresAt: new Date(expiresAt).toISOString(),
    expiresInSec: Math.round((expiresAt - Date.now()) / 1000),
  };
});

/**
 * This computer's relay settings to the other machines (join secret included,
 * over the machines' own link; never through the relay itself), and their
 * link turned on. Each machine keeps its own id, key and certificate.
 * onlyHost: just the machines already on that relay (an install again moved its port).
 * The relay server's own Lamplit keeps dialing 127.0.0.1.
 */
async function shareRelayWithMachines(state, { onlyHost = '' } = {}) {
  const mine = state.relayLink?.shareable?.();
  if (!mine) return [];
  const peers = state.peers.list().filter((p) => !onlyHost || p.relay?.host === String(onlyHost).toLowerCase());
  const machines = await Promise.all(peers.map(async (p) => {
    const peer = state.peers.find(p.name);
    const onServer = [peer.url, peer.tailnetUrl].some((u) => { try { return new URL(u).hostname === mine.host; } catch { return false; } });
    // Already on this very relay (same address and port): nothing to send (1.5.38:
    // it used to try anyway and said 「没成功」 when only the relay reached it).
    if (peer.relay && peer.relay.host === String(mine.host).toLowerCase() && Number(peer.relay.port) === Number(mine.port)) {
      return { machine: peer.name, ok: true, already: true, state: 'online' };
    }
    try {
      // Any route, the relay included: the settings travel inside TLS that ends
      // on that machine (its pinned certificate), so the relay cannot read them.
      const view = await state.peers.json(peer, 'PUT', '/api/relay-link', { body: { ...mine, enabled: true, ...(onServer ? { dial: '127.0.0.1' } : {}) }, timeoutMs: 10000 });
      return { machine: peer.name, ok: true, state: view.state || '' };
    } catch (err) {
      return { machine: peer.name, ok: false, error: err.message };
    }
  }));
  setTimeout(() => state.peers.learnRelays().catch(() => {}), 5000).unref();
  return machines;
}

/**
 * The relay link's view for Settings, with WHO is connected directly named
 * (1.5.48: the PC said one device was direct while the phone said 中转 - it
 * was another machine). By device name and kind, never by address.
 */
function namedRelayView(state, view) {
  const devices = state.devices.list();
  const holders = (view.direct?.holders || []).map((who) => {
    const d = devices.find((x) => x.id === who);
    if (d) return { kind: d.kind || 'device', name: d.name || '一台设备' };
    return who === 'token' ? { kind: 'machine', name: '另一台机器' } : { kind: 'device', name: '一台设备' };
  });
  return { ...view, direct: view.direct ? { ...view.direct, holders } : view.direct, descriptor: state.relayLink.descriptor() };
}

// 「通过中转连接」 (relaylink.mjs). Off by default; on once a relay is installed from here.
//   GET /api/relay-link -> {enabled, host, port, relayFingerprint, id, fingerprint, state, error, …, descriptor}
//   PUT /api/relay-link {enabled?, host?, port?, relayFingerprint?, join?} -> the same (the human only)
route('GET', /^\/api\/relay-link$/, async (_req, _res, { state, query }) => {
  if (!state.relayLink) throw httpError(503, 'RELAY_NOT_READY', 'the relay link starts with the server');
  // ?probe=1 (1.5.47): the card was just opened - ask the relay's STUN again rather than show an old answer.
  if (query.get('probe') === '1') await state.relayLink.probeStun().catch(() => {});
  return namedRelayView(state, state.relayLink.view());
});
// Can this computer reach its relay's port right now (第 2 步: after opening it in the cloud console)?
//   POST /api/relay-link/test -> {ok, ms?, code?, message?, view}
route('POST', /^\/api\/relay-link\/test$/, async (_req, _res, { state }) => {
  if (!state.relayLink) throw httpError(503, 'RELAY_NOT_READY', 'the relay link starts with the server');
  const result = await state.relayLink.check();
  await state.relayLink.probeStun().catch(() => {}); // UDP may have just been opened too (1.5.47)
  // The port just opened: do not wait out the backoff to reconnect.
  const view = state.relayLink.view();
  if (result.ok && view.enabled && view.state !== 'online') state.relayLink.retryNow();
  return { ...result, view: namedRelayView(state, state.relayLink.view()) };
});
// The same relay for the other machines (3.6): this computer hands its relay
// settings - join secret included - to each machine it holds a token for, and
// turns their link on. Each machine still gets its own id, key and certificate.
//   POST /api/relay-link/share -> {machines:[{machine, ok, state?, error?}]}
route('POST', /^\/api\/relay-link\/share$/, async (req, _res, { state }) => {
  if (!mayDecide(req, state)) throw httpError(403, 'AUTHORITY_REQUIRED', 'only you can change how the machines are reached');
  if (!state.relayLink?.shareable?.()) throw httpError(409, 'RELAY_NOT_CONFIGURED', 'set up the relay on this computer first');
  return { machines: await shareRelayWithMachines(state) };
});
route('PUT', /^\/api\/relay-link$/, async (req, _res, { body, state }) => {
  if (!state.relayLink) throw httpError(503, 'RELAY_NOT_READY', 'the relay link starts with the server');
  if (!mayDecide(req, state)) throw httpError(403, 'AUTHORITY_REQUIRED', 'only you can change how this computer is reached');
  let view;
  try {
    view = state.relayLink.configure(body || {});
  } catch (err) {
    throw httpError(400, err.code || 'RELAY_BAD_SETTINGS', err.message);
  }
  await audit({ kind: 'relay.link', enabled: view.enabled, host: view.host, port: view.port });
  state.bus.emit({ type: 'settings.changed', section: 'network' });
  return namedRelayView(state, view);
});

// 直连 (1.5.46, src/direct.mjs). A paired device (its token: the relay cannot
// introduce strangers) sends its addresses and half a key, inside the TLS
// pinned to this computer; this computer answers with its own and starts
// punching. Refused (409) when 「先试直连」 is off or no relay is in use.
//   POST /api/direct/offer {v:1, sid, half, cands:[{a, p}]} -> {v:1, sid, half, cands}
//   GET  /api/direct/route -> {route:'direct'|'relay'|'other'}  how THIS request arrived
route('POST', /^\/api\/direct\/offer$/, async (req, _res, { body, state }) => {
  if (!state.relayLink) throw httpError(503, 'RELAY_NOT_READY', 'the relay link starts with the server');
  const who = req.auth?.deviceId || req.auth?.mode || 'device';
  try {
    return await state.relayLink.offer(body || {}, who);
  } catch (err) {
    if (err.code === 'DIRECT_OFF') throw httpError(409, err.code, err.message);
    if (err.code === 'DIRECT_BAD_OFFER') throw httpError(400, err.code, err.message);
    if (err.code === 'DIRECT_BUSY') throw httpError(429, err.code, err.message);
    throw httpError(503, err.code || 'DIRECT_FAILED', err.message);
  }
});
// relayHere (1.5.48): this machine is the relay's own server - through the relay is
// the road on purpose there (direct saves nothing), said so instead of a plain 「中转」.
route('GET', /^\/api\/direct\/route$/, async (req, _res, { state }) => {
  const link = state.relayLink?.view?.();
  return { route: req.viaDirect ? 'direct' : req.viaRelay ? 'relay' : 'other', relayHere: Boolean(link?.enabled && link.direct && link.direct.applies === false) };
});

route('GET', /^\/api\/devices$/, async (_req, _res, { state }) => ({ devices: state.devices.list() }));
// Old logins of phones and browsers, not used for a while (1.5.30): the one asking stays.
//   POST /api/devices/prune {olderThanHours?=24} -> {removed}
route('POST', /^\/api\/devices\/prune$/, async (req, _res, { body, state }) => {
  const hours = Math.max(1, Number(body?.olderThanHours) || 24);
  const auth = req.auth || evaluateAuth(req, state.security, state.devices);
  const removed = state.devices.prune({ olderThanMs: hours * 3600 * 1000, keep: auth?.deviceId ? [auth.deviceId] : [] });
  if (removed) await audit({ kind: 'devices.pruned', removed, olderThanHours: hours });
  return { removed, devices: state.devices.list() };
});

// Public HTTPS door. Off by default; enabling runs the real Tailscale CLI and
// persists the choice so a restart brings it back.
route('GET', /^\/api\/funnel$/, async (_req, _res, { state }) => funnelView(state.publicPort));

route('POST', /^\/api\/funnel$/, async (_req, _res, { body, state }) => {
  if (typeof body?.enabled !== 'boolean') throw httpError(400, 'BAD_FUNNEL', 'body needs {enabled}');
  if (body.enabled) await enableFunnel(state.publicPort);
  else await disableFunnel();
  state.bus.emit({ type: 'settings.changed', section: 'network' });
  return funnelView(state.publicPort);
});

route('GET', /^\/api\/machines\/(?<name>[^/]+)\/funnel$/, async (_req, _res, { params, state }) => {
  const peer = state.peers.find(params.name);
  if (!peer) throw httpError(404, 'MACHINE_NOT_FOUND', `no machine called "${params.name}"`);
  const view = await state.peers.json(peer, 'GET', '/api/funnel', { timeoutMs: 15000 });
  return { ok: true, machine: peer.name, funnel: view };
});

route('POST', /^\/api\/machines\/(?<name>[^/]+)\/funnel$/, async (_req, _res, { params, body, state }) => {
  if (typeof body?.enabled !== 'boolean') throw httpError(400, 'BAD_FUNNEL', 'body needs {enabled}');
  const peer = state.peers.find(params.name);
  if (!peer) throw httpError(404, 'MACHINE_NOT_FOUND', `no machine called "${params.name}"`);
  const view = await state.peers.json(peer, 'POST', '/api/funnel', { body: { enabled: body.enabled }, timeoutMs: 60000 });
  state.bus.emit({ type: 'settings.changed', section: 'machines' });
  return { ok: true, machine: peer.name, funnel: view };
});

route('DELETE', /^\/api\/devices\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  const removed = state.devices.remove(params.id);
  if (!removed) throw httpError(404, 'DEVICE_NOT_FOUND', 'no such device');
  // What it had open stops now: a chat it was showing gets nothing new (1.5.44 test).
  closeStreamsOf(params.id);
  state.bus.emit({ type: 'settings.changed', section: 'network' });
  return { ok: true };
});

// Probe results are reused briefly: the machine list is opened often, and every
// probe costs a round trip to a machine that may be asleep (a phone waits for
// the whole answer).
const machineProbeCache = new Map(); // name -> { at, online }
const MACHINE_PROBE_TTL_MS = 15000;
const MACHINE_PROBE_TIMEOUT_MS = 900;
// A phone that is paired with this hub may want to look at another machine.
// It must NOT receive that machine's credential: instead the hub asks the other
// machine for a one-time pairing link (it already holds a bearer token there)
// and hands that back. The phone follows it, pairs there, and the link dies.
//
//   GET  /api/machines                  [{name, url, online, self}]
//   POST /api/machines/:name/handoff    {url} - a one-time link into that machine

/** Where adb is, when the human said (Settings → 机器 → 手机). data/phone.json {adbPath} */
let phoneConfigCache;
function phoneConfig() {
  if (phoneConfigCache === undefined) {
    phoneConfigCache = {};
    try { phoneConfigCache = JSON.parse(fs.readFileSync(path.join(P.dataDir, 'phone.json'), 'utf8')) || {}; } catch { /* not set */ }
  }
  return phoneConfigCache;
}

// --- the human's phone on this computer (1.3.0) ----------------------------------
//   GET /api/phone                 -> {adb:{found, path, configured}, devices:[{serial, model, state, locked, app, appName}], error?}
//   PUT /api/phone {adbPath}       -> same; the desktop app on this computer only (it names a program to run)
//   GET /api/phone/screen?device=  -> PNG of the phone's screen now
//                         &watch=1  the human's live view (1.5.0): the phone logs it once, the bots' phone choice stays
route('GET', /^\/api\/phone$/, async (_req, _res, { state }) => phoneView(state));

route('PUT', /^\/api\/phone$/, async (req, _res, { body, state }) => {
  if (req.viaPublic || !isLoopbackHost(clientIp(req)) || req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) {
    throw httpError(403, 'LOCAL_ONLY', 'where adb is can only be set in Lamplit on this computer');
  }
  const want = String(body?.adbPath || '').trim().replace(/^"|"$/g, '');
  if (want && !/^adb(\.exe)?$/i.test(path.basename(want))) throw httpError(400, 'NOT_ADB', 'that is not adb (adb.exe in Android platform-tools)');
  if (want && !fs.existsSync(want)) throw httpError(400, 'NOT_FOUND', `no file at ${want}`);
  phoneConfigCache = { ...phoneConfig(), adbPath: want };
  writeJsonSyncAtomic(path.join(P.dataDir, 'phone.json'), phoneConfigCache);
  return phoneView(state);
});

route('GET', /^\/api\/phone\/screen$/, async (_req, res, { state, query }) => {
  let bytes;
  try { bytes = await state.phone.screenshotBytes({ device: query.get('device') || '', watch: query.get('watch') === '1' }); } catch (err) { throw httpError(409, err.code || 'PHONE_FAILED', err.message); }
  res.writeHead(200, { 'content-type': imageExt(bytes) === '.jpg' ? 'image/jpeg' : 'image/png', 'content-length': bytes.length, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(bytes);
  return undefined;
});

async function phoneView(state) {
  const configured = phoneConfig().adbPath || '';
  const found = findAdb({ configured });
  const out = { adb: { found: Boolean(found), path: found, configured }, devices: [], app: state.phoneLink.list().map((p) => ({ model: p.model, name: p.name })) };
  // A phone with the Lamplit app is paired here (1.5.67: the PC's page says where 「让机器人用这部手机」 is).
  out.phonePaired = out.app.length > 0 || state.devices.list().some((d) => d.kind === 'phone');
  if (!found && !out.app.length) return out;
  try {
    out.devices = (await state.phone.status()).devices.map((d) => ({ ...d, via: String(d.serial || '').startsWith('lamplit:') ? 'app' : 'adb' }));
  } catch (err) { out.error = err.message; }
  return out;
}

// --- the phone without the cable (1.4.0) -------------------------------------------
//   POST /api/phone/agent {enabled, model, sdk}        the Lamplit app on a paired phone: may it be used?
//   POST /api/phone/jobs/:id {ok, result|code,message} that phone's answer to a step sent to it
// Only a paired phone (its device token) may call these; a step is answered only
// by the phone it went to (phonelink.mjs).
function phoneDevice(req, state) {
  const deviceId = req.auth?.deviceId || '';
  if (!deviceId) throw httpError(403, 'NOT_A_PHONE', 'only the Lamplit app on a paired phone can do this');
  const device = state.devices.list().find((d) => d.id === deviceId);
  if (!device) throw httpError(403, 'NOT_A_PHONE', 'this phone is not paired here');
  return device;
}

route('POST', /^\/api\/phone\/agent$/, async (req, _res, { body, state }) => {
  const device = phoneDevice(req, state);
  state.phoneLink.register(device.id, { enabled: Boolean(body?.enabled), listed: body?.listed === true, updated: body?.updated === true, model: String(body?.model || ''), name: device.name || '', sdk: body?.sdk, phoneId: String(body?.phoneId || ''), caps: Array.isArray(body?.caps) ? body.caps : [] });
  return { ok: true };
});

// POST /api/phone/mine {hashes:[sha256 hex]} -> {mine:[bool]} (1.5.67): which of the phone's other
// logins are this machine's. The phone held one at an address this machine no longer has and kept
// trying it; now it learns that is this machine and uses the way that works. Only a paired phone may
// ask, at most 20 at a time; a hash is not a login.
route('POST', /^\/api\/phone\/mine$/, async (req, _res, { body, state }) => {
  phoneDevice(req, state);
  const hashes = Array.isArray(body?.hashes) ? body.hashes.slice(0, 20) : [];
  return { mine: hashes.map((h) => Boolean(state.devices.ownsHash?.(h))) };
});

route('POST', /^\/api\/phone\/jobs\/(?<id>[\w-]+)$/, async (req, _res, { params, body, state }) => {
  const device = phoneDevice(req, state);
  const taken = state.phoneLink.resolve(params.id, device.id, body || {});
  return { ok: taken };
}, { maxBody: 16 * 1024 * 1024 });

// --- workspace files into the phone's album (1.5.65) -----------------------------
//   GET  /api/phone/files/:token    the paired phone a save_media step went to fetches one file
//                                   (the token is made for that phone and that file, and goes when the step ends)
//   POST /api/phone/album {paths, device?}  another of the human's machines asks: put these files
//                                   (just sent here with /api/uploads) on the phone connected here
route('GET', /^\/api\/phone\/files\/(?<token>[\w-]+)$/, async (req, res, { params, state }) => {
  const device = phoneDevice(req, state);
  const file = state.phoneLink.staged(params.token, device.id);
  if (!file) return errorResponse(res, 404, 'FILE_NOT_FOUND', 'no such file for this phone (the step is over)');
  // Opened through the checked open, now: a link swapped in since the bot named the file is refused.
  const opened = await statInside(file.root, file.abs).catch(() => null);
  if (!opened?.stat?.isFile()) { await opened?.fh.close().catch(() => {}); return errorResponse(res, 404, 'FILE_NOT_FOUND', 'the file is gone'); }
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': opened.stat.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  const stream = opened.fh.createReadStream();
  stream.on('error', () => res.destroy());
  stream.pipe(res);
  return undefined;
});

route('POST', /^\/api\/phone\/album$/, async (req, _res, { body, state }) => {
  if (!fromAnotherMachine(req, state)) throw httpError(403, 'NOT_A_MACHINE', 'only another of your machines can ask this');
  try {
    const files = await albumFiles(state.workspaceDir, Array.isArray(body?.paths) ? body.paths : []);
    return await state.phone.saveToAlbum({ files, device: String(body?.device || '') });
  } catch (err) {
    const asked = ['PHONE_BAD_ARGS', 'PHONE_TOO_MANY_FILES', 'PHONE_FILES_TOO_LARGE', 'PHONE_OUTSIDE_WORKSPACE', 'PHONE_FILE_NOT_FOUND'].includes(err.code);
    throw httpError(asked ? 400 : 409, err.code || 'PHONE_FAILED', err.message);
  }
});

/**
 * This machine's name in the owner's lists: the one given when it was added
 * (pushed by the computer that added it), else the hostname - with a VM
 * hostname like "ubuntu-VMware-Virtual-Platform" cut down to "ubuntu". Never
 * the product name: every hub is "Nightshift".
 */
let selfNameCache;
function selfMachineName() {
  if (selfNameCache === undefined) {
    selfNameCache = '';
    try { selfNameCache = String(JSON.parse(fs.readFileSync(path.join(P.dataDir, 'machine.json'), 'utf8')).name || '').trim(); } catch { /* not named */ }
  }
  if (selfNameCache) return selfNameCache;
  return friendlyHostname(os.hostname());
}
function setSelfMachineName(name) {
  const clean = String(name).trim().slice(0, 40);
  if (!clean || clean === selfNameCache) return;
  selfNameCache = clean;
  try { writeJsonSyncAtomic(path.join(P.dataDir, 'machine.json'), { name: clean }); } catch { /* still applies until a restart */ }
}

route('GET', /^\/api\/machines$/, async (_req, _res, { state, query }) => {
  const peers = state.peers.list();
  // Its Tailscale address too: a phone that refreshes this row from here must not lose it.
  const selfTailnet = tailnetUrl(state);
  const selfRelay = state.relayLink?.descriptor() || null;
  const self = { name: selfMachineName(), url: state.pairingUrl || null, ...(selfTailnet && selfTailnet !== state.pairingUrl ? { tailnetUrl: selfTailnet } : {}), ...(selfRelay ? { relay: selfRelay } : {}), ...(state.relayLink?.shutsDoor?.() ? { doorShut: true } : {}), online: true, self: true };
  // ?self=1: this machine only, at once - the page's title must not wait for
  // the other machines to be probed (1.5.39: the phone showed 127.0.0.1 meanwhile).
  if (query.get('self') === '1') return { machines: [self] };
  const rest = await Promise.all(
    peers.map(async (peer) => {
      // list() deliberately hides tokens; the probe needs the real record, or it
      // would authenticate with nothing and report every machine as offline.
      const full = state.peers.find(peer.name) || peer;
      const cached = machineProbeCache.get(peer.name);
      let online;
      if (cached && Date.now() - cached.at < MACHINE_PROBE_TTL_MS) {
        online = cached.online;
      } else {
        // Both addresses at once: a LAN address that hangs must not hide a
        // Tailscale address that answers.
        const probe = (base) =>
          base
            ? state.peers
                .call(full, 'GET', '/api/health', { timeoutMs: MACHINE_PROBE_TIMEOUT_MS, base })
                .then((res) => res.ok)
                .catch(() => false)
            : Promise.resolve(false);
        online = (await Promise.all([probe(peer.url), probe(peer.tailnetUrl || ''), probe(peer.relay ? { relay: peer.relay } : '')])).some(Boolean);
        machineProbeCache.set(peer.name, { at: Date.now(), online });
      }
      return { name: peer.name, url: peer.url, tailnetUrl: peer.tailnetUrl || '', ...(peer.relay ? { relay: peer.relay } : {}), online, self: false };
    }),
  );
  return { machines: [self, ...rest] };
});

route('POST', /^\/api\/machines\/(?<name>[^/]+)\/handoff$/, async (_req, _res, { params, state }) => {
  const peer = state.peers.find(params.name);
  if (!peer) throw httpError(404, 'MACHINE_NOT_FOUND', `no machine called "${params.name}"`);
  let made;
  try {
    made = await state.peers.json(peer, 'POST', '/api/pairing/link', { timeoutMs: 8000 });
  } catch (err) {
    if (err.code === 'REMOTE_DISABLED') {
      // Any device, not only phones (1.5.54: said on a PC it read wrong).
      throw httpError(409, 'MACHINE_REMOTE_DISABLED', `「${peer.name}」现在不让别的设备连进来。到那台电脑上，在 设置 → 手机和外网 里打开「允许手机连接」（电脑、手机都靠它），再试。`);
    }
    throw err;
  }
  // Only the relay (第 1 步原型): the QR form is the door (pair= and relay= in one URL).
  if (!made?.url && !made?.relay) throw httpError(409, 'MACHINE_NO_ADDRESS', `「${peer.name}」没有可用的手机地址`);
  // Every address the machine has (public, LAN, Tailscale): the phone opens the
  // first one it can reach. A VM's LAN address is often the computer's internal
  // network, while its Tailscale one works from the phone.
  const links = Array.isArray(made.links) ? made.links.filter((l) => l && typeof l.url === 'string') : [];
  return { ok: true, machine: peer.name, url: made.url || linkInCode(made.qr), links, qr: made.qr || null, ...(made.relay ? { relay: made.relay } : {}), expiresAt: made.expiresAt };
});

// --- UI state / remote machines -------------------------------------------
//
// The browser owns localStorage (theme, timezone mode). It pushes a small
// projection here so the primary bot can read what the human sees and change
// it over chat.

route('GET', /^\/api\/ui\/state$/, async (_req, _res, { state }) => state.uiView());

route('POST', /^\/api\/ui\/state$/, async (_req, _res, { body, state }) => ({
  ok: true,
  ui: state.reportUi(body?.patch || body || {}),
}));

// --- 体检 (1.5.30): is this machine ready to work? -------------------------------
//   GET /api/checkup?deep=1 -> {items:[{id, title, state:'ok'|'warn'|'bad'|'info', text, action?}]}
// One list a new user can read top to bottom: each item says how it is and,
// when it is not right, what to do (action: {kind:'settings', target, label}).
// deep=1 also asks the model provider (a few tokens) and the balance where the
// provider has an API for it. The page adds what only it can see (this device's
// distance to the machine, Windows Firewall, Tailscale's relay).
async function deepseekBalance(baseUrl, apiKey) {
  const root = String(baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '').replace(/\/v1$/, '');
  const res = await fetch(`${root}/user/balance`, { headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  const info = (json.balance_infos || []).find((b) => b.currency === 'CNY') || (json.balance_infos || [])[0] || null;
  return { available: Boolean(json.is_available), amount: info ? Number(info.total_balance) : null, currency: info?.currency || 'CNY' };
}
/**
 * The line for a balance about to run out, or '' (1.5.76). On 11-27 the account ran dry in the middle of a
 * change on the phone: the bot stopped with 「余额不足」 and never reported. The reading was there, but only
 * when the human opened the checkup.
 */
export function lowBalanceText(b, verdict = null) {
  if (!b) return '';
  const left = b.amount != null ? `¥${Number(b.amount).toFixed(2)}` : '';
  if (!b.available) return `DeepSeek 账户不能用了${left ? `（余额 ${left}）` : ''}：充值之前助手做不了事。`;
  if (verdict?.state === 'bad') return verdict.text;
  if (b.amount != null && b.amount < 2) return `DeepSeek 余额只剩 ${left}，随时可能用完：用完后助手会停在半路。`;
  return '';
}

/**
 * Looks at the balance now and then (after a turn, at most every gapMs) and tells once when it turns low:
 * onLow(text) the moment it does, note() for the next turn the human starts (again after remindMs while it
 * stays low). A top-up clears it.
 */
export function createBalanceWatch({ read, onLow = () => {}, now = Date.now, gapMs = 15 * 60 * 1000, remindMs = 6 * 3600 * 1000 }) {
  let last = -Infinity;
  let low = '';
  let alerted = false;
  let saidAt = -Infinity;
  let busy = false;
  return {
    async check(force = false) {
      if (busy || (!force && now() - last < gapMs)) return low;
      busy = true;
      last = now();
      try {
        const text = String((await read()) || '');
        if (text && !alerted) { alerted = true; try { onLow(text); } catch { /* optional */ } }
        if (!text) { alerted = false; saidAt = -Infinity; }
        low = text;
      } catch { /* the balance API is optional: what was known stays */ } finally { busy = false; }
      return low;
    },
    note() {
      if (!low || now() - saidAt < remindMs) return '';
      saidAt = now();
      return low;
    },
    get low() { return low; },
  };
}

const SERVICE_WORDS = { vision: ['看图服务', '助手看不了图，画面它没法自己检查'], image: ['生成图片的服务', '助手生成不了图片'], video: ['生成视频的服务', '助手生成不了视频'] };
/** The line for a side service whose account is empty (1.5.96), with where it lives when that is known. */
export function serviceLowText(kind, where = '') {
  const w = SERVICE_WORDS[kind];
  if (!w) return '';
  return `${w[0]}${where ? `（${String(where).slice(0, 60)}）` : ''}的账户余额不足：充值之前${w[1]}。充值后它再用一次成功，这条提醒就消失。`;
}
/**
 * Side services that said "no money" (1.5.96; 12-02: the vision account ran dry at 22:23 and only the bot knew).
 * seen(kind, problem, where): a problem turns it low and tells once (onLow), '' - it worked - clears it.
 * note() for the next turn the human starts, again after remindMs while it stays low.
 */
export function createServiceWatch({ onLow = () => {}, now = Date.now, remindMs = 6 * 3600 * 1000 } = {}) {
  const low = new Map();
  let saidAt = -Infinity;
  return {
    seen(kind, problem = '', where = '') {
      if (!SERVICE_WORDS[kind]) return;
      if (!problem) { if (low.delete(kind) && !low.size) saidAt = -Infinity; return; }
      if (low.has(kind)) return;
      const text = serviceLowText(kind, where);
      low.set(kind, text);
      try { onLow(text, kind); } catch { /* optional */ }
    },
    note() {
      if (!low.size || now() - saidAt < remindMs) return '';
      saidAt = now();
      return [...low.values()].join('');
    },
    of(kind) { return low.get(kind) || ''; },
    get lows() { return [...low.values()]; },
  };
}

/**
 * The line for a machine running out of room (1.5.79), or ''. Memory counts when it was low on two readings
 * in a row (one busy moment is not a shortage); the disk under the workspace when under 2 GB or 3 %.
 */
export function lowResourceText({ memFreeMB, memTotalMB, diskFreeGB = null, diskTotalGB = null } = {}, lowBefore = false) {
  const memLow = Number.isFinite(memFreeMB) && Number.isFinite(memTotalMB) && memFreeMB < Math.max(300, memTotalMB * 0.05);
  const diskLow = Number.isFinite(diskFreeGB) && (diskFreeGB < 2 || (Number.isFinite(diskTotalGB) && diskTotalGB > 0 && diskFreeGB / diskTotalGB < 0.03));
  const parts = [];
  if (memLow && lowBefore) parts.push(`内存快用完了（剩 ${memFreeMB} MB）`);
  if (diskLow) parts.push(`磁盘快满了（剩 ${Number(diskFreeGB).toFixed(1)} GB）`);
  return { text: parts.length ? `${parts.join('，')}：助手会变慢甚至做到一半停下，关掉不用的程序或清一些文件。` : '', memLow };
}

/** This machine's own reading, as the checkup makes it. Only a real DeepSeek account is asked. */
async function readLowBalance(state) {
  const provider = settingsModule.effectiveProvider ? settingsModule.effectiveProvider(state.settings, state.apiKey) : (state.apiKey ? state.settings.provider : 'mock');
  const key = String(state.apiKey || '');
  if (provider === 'mock' || !/^sk-[A-Za-z0-9]{24,}$/.test(key)) return '';
  const base = String(state.settings.baseUrl || '');
  if (!(/deepseek/i.test(provider) && !base) && !/^https:\/\/api\.deepseek\.com(\/|$)/i.test(base)) return '';
  const b = await deepseekBalance(state.settings.baseUrl, state.apiKey);
  const cny = b.currency === 'CNY' ? b.amount : null;
  const byBalance = cny != null ? balancePace(noteBalance(cny)) : null;
  const ledgerPace = spendRate(recentRecords(await readUsageRecords(), 7), readUsageSettings()).perDay;
  const verdict = cny == null ? null : byBalance ? balanceVerdict(cny, byBalance.perDay, 'balance', ledgerPace) : balanceVerdict(cny, ledgerPace);
  return lowBalanceText(b, verdict);
}

export function checkupItem(id, title, state, text, action = null) {
  return { id, title, state, text, ...(action ? { action } : {}) };
}
/** What a day costs lately, every machine together (they share one provider account): each machine's pace, added. */
async function dailySpend(state) {
  const own = spendRate(recentRecords(await readUsageRecords(), 7), readUsageSettings()).perDay;
  const { machines } = await fromEveryPeer(state, '/api/usage?days=7').catch(() => ({ machines: [] }));
  return own + machines.reduce((sum, m) => sum + (Number(m.spendRate?.perDay) || 0), 0);
}
/**
 * The balance said with how long it lasts at that pace (1.5.30: ¥14 read as fine while a day cost ¥25).
 * basis 'balance' (1.5.50): the pace is the account balance's own drop - every key and app on it.
 */
export function balanceVerdict(amount, perDay, basis = 'ledger', ledgerPerDay = 0) {
  const money = (n) => `¥${Number(n).toFixed(2)}`;
  if (amount == null) return { state: 'ok', text: 'DeepSeek 账户可用。' };
  if (!(perDay > 0)) return amount < 5 ? { state: 'warn', text: `DeepSeek 余额只剩 ${money(amount)}，快用完了。` } : { state: 'ok', text: `DeepSeek 余额 ${money(amount)}。` };
  const days = amount / perDay;
  // 1.5.50: evaluation runs are not the human's own use (B2): the ledger's pace leaves them out, and says so;
  // the balance's own drop counts everything that spends from the account (other apps and keys too).
  // The cost page says Lamplit's own number: when the balance drops faster, say what the rest is.
  const gap = basis === 'balance' && ledgerPerDay > 0 && perDay > ledgerPerDay * 1.15 + 0.1
    ? `（Lamplit 自己记的是每天约 ${money(ledgerPerDay)}，多出来的是同一个账户上别的应用、别的密钥或评测花的）` : '';
  const pace = basis === 'balance' ? `按账户余额最近每天约 ${money(perDay)} 的下降${gap}` : `按最近每天约 ${money(perDay)} 的花费（不含评测）`;
  if (days < 1) return { state: 'bad', text: `DeepSeek 余额 ${money(amount)}，${pace}，今天就可能用完：用完后助手都会停下。` };
  if (days < 3) return { state: 'warn', text: `DeepSeek 余额 ${money(amount)}，${pace}，大约还能用 ${Math.floor(days)} 天。` };
  return { state: 'ok', text: `DeepSeek 余额 ${money(amount)}，${pace}，大约还能用 ${days >= 60 ? '两个月以上' : `${Math.floor(days)} 天`}。` };
}
route('GET', /^\/api\/checkup$/, async (_req, _res, { state, query }) => {
  const deep = query.get('deep') === '1';
  const items = [];
  const provider = settingsModule.effectiveProvider ? settingsModule.effectiveProvider(state.settings, state.apiKey) : (state.apiKey ? state.settings.provider : 'mock');
  const toModel = { kind: 'settings', target: 'sec-model', label: '去设置模型' };
  if (provider === 'mock' || !state.apiKey) {
    items.push(checkupItem('model', '模型', 'bad', '还没接模型：现在的回答是演示脚本生成的。选一家服务商、填上密钥就能正经干活。', toModel));
  } else if (deep) {
    const test = await settingsModule.testConnection({ settings: state.settings, apiKey: state.apiKey, timeoutMs: 20000 });
    items.push(test.ok
      ? checkupItem('model', '模型', 'ok', `${state.settings.model || provider} 能用，一来一回 ${test.latencyMs} 毫秒。`)
      : checkupItem('model', '模型', 'bad', test.error?.message || '模型没有回应。', toModel));
    if (/deepseek/i.test(provider) || /deepseek\.com/i.test(state.settings.baseUrl || '')) {
      try {
        const b = await deepseekBalance(state.settings.baseUrl, state.apiKey);
        const topUp = { kind: 'link', url: 'https://platform.deepseek.com/top_up', label: '去充值' };
        if (!b.available) {
          items.push(checkupItem('balance', '余额', 'bad', `DeepSeek 账户不能用了${b.amount != null ? `（余额 ¥${b.amount.toFixed(2)}）` : ''}：到 DeepSeek 开放平台充值。`, topUp));
        } else {
          // The balance's own drop once two readings are a day apart (1.5.50: the bill had other keys
          // and evaluation runs the ledger leaves out); before that, the ledger's pace.
          const cny = b.currency === 'CNY' ? b.amount : null;
          const byBalance = cny != null ? balancePace(noteBalance(cny)) : null;
          const ledgerPace = await dailySpend(state).catch(() => 0);
          const v = byBalance
            ? balanceVerdict(cny, byBalance.perDay, 'balance', ledgerPace)
            : balanceVerdict(cny, ledgerPace);
          items.push(checkupItem('balance', '余额', v.state, v.text, v.state === 'ok' ? null : topUp));
        }
      } catch { /* the balance API is optional */ }
    }
  } else {
    items.push(checkupItem('model', '模型', 'info', `已接入 ${state.settings.model || provider}。`));
  }
  // Voice and pictures: optional, said as such.
  try {
    const v = voiceModule.publicVoice(state.voice, state.settings, state.apiKey);
    items.push(v?.available
      ? checkupItem('voice', '语音输入', 'ok', '能用：输入框旁的麦克风可以说话转文字。')
      : checkupItem('voice', '语音输入', 'info', '没配（可选）：想说话代替打字，在「设置 → 模型」里填一个硅基流动的密钥。', toModel));
  } catch { /* older voice module */ }
  // Phones: optional too. A paired phone with 「让机器人用这部手机」 off is said as such (1.5.30).
  const phones = state.phoneLink.list();
  const week = Date.now() - 7 * 24 * 3600 * 1000;
  const pairedPhone = state.devices.list().some((d) => d.kind === 'phone' && Date.parse(d.lastSeenAt) > week);
  // On in the phone's settings but not connected yet (1.5.67: after an update): not "turn it on".
  const reconnecting = (state.phoneLink.off?.() || []).some((p) => p.listed);
  items.push(phones.length
    ? checkupItem('phone', '手机', 'ok', `已连 ${phones.length} 部：${phones.map((p) => p.model || p.name).filter(Boolean).join('、')}，助手可以操作它。`)
    : reconnecting
      ? checkupItem('phone', '手机', 'info', '手机上「让助手用这部手机」还开着，只是还没重新接上（Lamplit 刚更新或重启过）。在手机上打开一次 Lamplit 就好，开关不用动。')
    : pairedPhone
      ? checkupItem('phone', '手机', 'info', '手机已经配对，能在手机上用 Lamplit；要让助手帮你操作手机，在手机 App 的「设置 → 机器 → 手机」里打开「让助手用这部手机」。')
      : checkupItem('phone', '手机', 'info', '还没连手机（可选）：装上 Lamplit 手机 App，扫一下二维码，在外面也能用，助手也能帮你操作手机。', { kind: 'settings', target: 'sec-pair', label: '连手机' }));
  // The screen's password (Windows, 1.5.53).
  await refreshVncGuard().catch(() => {});
  const screenItem = vncCheckupItem();
  if (screenItem) items.push(screenItem);
  // This machine: memory and processor.
  const load = machineLoad();
  items.push(load.busy
    ? checkupItem('load', '这台机器', 'warn', load.why === 'memory' ? `内存快用完了（剩 ${load.memFreeMB} MB）：关掉一些程序，或少开几个浏览器。` : '处理器一直很忙：助手会变慢。')
    : checkupItem('load', '这台机器', 'ok', `内存还剩 ${(load.memFreeMB / 1024).toFixed(1)} GB，处理器不忙。`));
  // The bots' commands in an account of their own (1.5.32): without it a command
  // runs as the human and could read the key that lets a program decide for them.
  const sb = sandboxStatus(state.config.policy);
  if (sb.mode === 'windows') {
    // 1.5.63 (F11): on a desktop of their own, not the human's; when that desktop cannot be made, nothing runs.
    items.push(sb.state === 'on'
      ? checkupItem('isolation', '命令隔离', 'ok', '助手执行的命令用单独的账户 lamplit-runner 来跑，在它自己的隐藏桌面上：碰不到你的个人文件夹和 Lamplit 的密钥，也看不到你的窗口、剪贴板和键盘。')
      : sb.state === 'blocked'
        ? checkupItem('isolation', '命令隔离', 'bad', `助手的命令现在都不会运行：${sb.reason || '给助手单独开的桌面建不起来'}。不会改用你的账户或你的桌面去跑。重启电脑通常就好了。`)
        : checkupItem('isolation', '命令隔离', 'warn', '助手跑命令时用的是你的账户。点一下，让它用一个单独的账户，更安全（要点一次管理员确认）。', { kind: 'runner', label: '设置单独账户' }));
  } else if (sb.state === 'on') {
    // Linux with the sandbox working (1.5.33): said as it is, in green.
    // 1.5.61 (F8): strict mode gives each bot a /tmp of its own; no screen is reachable from inside.
    if (sb.mode === 'strict') {
      items.push(checkupItem('isolation', '命令隔离', 'ok', '助手执行的命令在沙箱里跑，看不到 Lamplit 自己的数据（密钥、配对凭据、保险箱），也看不到你的 /tmp、你的屏幕和登录会话。每个助手有自己的 /tmp；图形程序只能开在它自己的屏幕上，这台机器没给助手开屏幕时就打不开图形窗口。'));
      // 1.5.63: no helper for a network of its own - the bots' commands share this machine's.
      if (sb.net?.state === 'shared') items.push(checkupItem('sandbox-net', '沙箱网络', 'warn', `助手的命令和这台机器共用网络${sb.net.reason ? `（${sb.net.reason}）` : ''}：它们连得到这台机器上只对本机开放的端口（比如数据库、开发服务器），也连得到你屏幕的 X 服务器。装上 passt（sudo apt install passt，或 sudo dnf install passt）再重启 Lamplit，沙箱就有自己的网络，上网照常。`));
    } else items.push(checkupItem('isolation', '命令隔离', 'ok', '助手执行的命令在沙箱里跑，看不到 Lamplit 自己的数据（密钥、配对凭据、保险箱）。'));
  } else if (sb.state === 'off') {
    items.push(checkupItem('isolation', '命令隔离', 'warn', `沙箱没有生效${sb.reason ? `（${sb.reason}）` : ''}：助手执行的命令看得到 Lamplit 自己的数据。`, { kind: 'settings', target: 'sec-bounds', label: '看看' }));
  }
  // 1.5.60 (F6): a key file that is not encrypted although this computer's key covers it was not
  // written by Lamplit (something put it in the data folder): it is not used, and said here.
  const refusedBy = (reason) => [...refusedPlainFiles].filter(([, v]) => (v.reason || 'plain') === reason).map(([n]) => n).join('、');
  if (refusedBy('plain')) {
    items.push(checkupItem('sealed-files', '密钥文件', 'bad', `数据文件夹里的 ${refusedBy('plain')} 没有加密，不是 Lamplit 写的（Lamplit 有了这台电脑的密钥以后，只会加密保存它们），所以没有用它。可能是有程序或助手把它放进了数据文件夹。相关的设置如果不见了，重新设一次就会加密保存；那个文件还留在原处，可以交给懂行的人看看。`));
  }
  // 1.5.61 (F9): a file that decides what Lamplit trusts, other than what Lamplit last wrote there.
  if (refusedBy('changed')) {
    items.push(checkupItem('trusted-files', '关键文件', 'bad', `数据文件夹里的 ${refusedBy('changed')} 不是 Lamplit 最后一次写下的样子，可能是有程序或助手放进去或改过，所以没有用它。相关的设置（模型和应用的钥匙、连接的应用、工作区）如果不见了，在设置里重新设一次就好；那个文件还留在原处，可以交给懂行的人看看。`));
  }
  // The other machines: answering, and how far.
  const machines = await Promise.all(state.peers.list().map(async ({ name }) => {
    const started = Date.now();
    try {
      const res = await state.peers.call(state.peers.find(name), 'GET', '/api/health', { timeoutMs: 4000 });
      await res.text().catch(() => '');
      return { name, ms: Date.now() - started };
    } catch { return { name, ms: null }; }
  }));
  for (const m of machines) {
    items.push(m.ms == null
      ? checkupItem(`machine:${m.name}`, `机器「${m.name}」`, 'warn', '连不上：它可能关机了，或者网络不通。', { kind: 'settings', target: 'sec-machines', label: '看看机器' })
      : m.ms >= 150
        ? checkupItem(`machine:${m.name}`, `机器「${m.name}」`, 'warn', `连得上，但很慢（${m.ms} 毫秒）：多半是代理软件让网络绕了远路。`, { kind: 'settings', target: 'sec-machines', label: '网络诊断' })
        : checkupItem(`machine:${m.name}`, `机器「${m.name}」`, 'ok', `在线，${m.ms} 毫秒。`));
  }
  // 直连 (1.5.46): only with this computer's own relay in use. Never red or
  // yellow: when direct does not work, the relay does.
  const item = await directCheckupItem(state).catch(() => null);
  if (item) items.push(item);
  const updating = relayUpdateCheckupItem(state);
  if (updating) items.push(updating);
  return { items, at: nowIso() };
});

/** The relay updating itself (1.5.47): one line while the tunnel is up; a note, never a problem. */
function relayUpdateCheckupItem(state) {
  const link = state.relayLink?.view?.();
  if (!link?.enabled || link.state !== 'online') return null;
  const r = link.relay;
  const toPair = { kind: 'settings', target: 'sec-pair', label: '去设置' };
  if ((!r && link.relayOld) || (r && !r.auto)) return checkupItem('relay-update', '中转更新', 'info', '这个中转还不会自己更新：在「设置 → 手机和外网」再点一次「重装 / 换端口」（最后一次手动），以后它会跟着 Lamplit 自己更新。', toPair);
  if (!r) return null;
  // As the relay card (1.5.51): a failure counts only for a version newer than what runs -
  // 11-21 this line said 「1.5.49 没能正常启动」 while 1.5.50 ran, and the user could not tell it worked.
  const newer = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number); for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  const offer = link.relayUpdate?.version;
  const failed = r.last && !r.last.ok && newer(r.last.version, r.version) ? r.last : null;
  const movedOn = r.last && (r.last.ok ? r.last.version === r.version : !failed);
  if (failed && !(offer && newer(offer, failed.version))) return checkupItem('relay-update', '中转更新', 'info', `中转这次没有更新：${failed.reason}。现在用的是 ${r.version}，照常能用。`);
  if (offer && newer(offer, r.version)) return checkupItem('relay-update', '中转更新', 'ok', r.fetching ? `中转正在更新到 ${offer}…` : `中转会自己更新到 ${offer}（几分钟内）。`);
  if (movedOn) return checkupItem('relay-update', '中转更新', 'ok', `中转已更新到 ${r.version}，以后也会自己更新。`);
  return checkupItem('relay-update', '中转更新', 'ok', `中转会跟着 Lamplit 自己更新，现在是 ${r.version}。`);
}

async function directCheckupItem(state) {
  const link = state.relayLink?.view?.();
  if (!link?.enabled || !link.direct?.applies) return null;
  const d = link.direct;
  const toPair = { kind: 'settings', target: 'sec-pair', label: '去设置' };
  if (!d.enabled) return checkupItem('direct', '直连', 'info', '「先试直连」关着：手机在外面都走中转。打开后，能直连时数据不经过你的服务器，也不占它的流量。', toPair);
  // Asked again on every run (1.5.47): the human may have just opened UDP in the
  // cloud firewall, and an old 'no' must not stay. One small UDP question, 1.5 s at most.
  const stun = await state.relayLink.probeStun().catch(() => 'no');
  if (stun === 'no') {
    // An old relay, or a new one whose UDP port the cloud firewall still drops (probeStun found out which; the card says the same).
    if (state.relayLink.view().direct?.stunCause === 'firewall') return checkupItem('direct', '直连', 'info', `现在都走中转，能用。想直连，还差一步：到云服务器控制台的「防火墙」（或「安全组」）加一条 UDP ${link.port} 的规则。`, toPair);
    return checkupItem('direct', '直连', 'info', `现在都走中转，能用。想直连，中转要更新一次：在「设置 → 手机和外网」点「重装 / 换端口」，装完再到云服务器控制台加一条 UDP ${link.port} 的规则。`, { ...toPair, label: '去更新中转' });
  }
  if (d.active > 0) return checkupItem('direct', '直连', 'ok', `现在有 ${d.active} 台设备直连这台电脑：数据不经过你的服务器，也不占它的流量。`);
  // What this computer can see in the way (1.5.49): a proxy's TUN adapter, the last try's own account.
  // One thing to do, not the same cause said three ways (1.5.49 beginner test). A proxy first:
  // off for now, or by process name first in the rules - what worked for Tailscale's UDP on the user's PC (11-17).
  const hints = [];
  const tun = (d.tun || []).length ? `（${d.tun.join('、')}）` : '';
  if (tun || d.addressHint === 'differ') hints.push(`这台电脑开着代理${tun}，直连的 UDP 会被它绕走：暂时关掉 Clash 的 TUN 模式；要一直开着的话，在 Clash 规则的最前面加一条 PROCESS-NAME,Lamplit.exe,DIRECT，保存后重启 Lamplit。`);
  else if (d.last === 'failed' && /no probe arrived/.test(d.lastFailure || '')) hints.push('对方的探测包一个也没到这台电脑：多半是防火墙挡住了 UDP，看「Windows 防火墙（直连）」那一行。');
  const more = hints.length ? ` ${hints.join(' ')}` : '';
  // The latest try first (1.5.46 beginner test): a failure after an earlier success is said.
  if (d.last === 'failed') return checkupItem('direct', '直连', 'info', `直连没打通，正在走中转：能用，只是看屏幕慢一点，也占服务器流量。${hints.length ? '' : '多半是两边的网络不让直接连（手机流量常见），换个网络会再试。'}${more}`);
  if (d.up > 0) return checkupItem('direct', '直连', 'ok', `手机在外面直连过这台电脑：数据不经过你的服务器，也不占它的流量。${more}`);
  return checkupItem('direct', '直连', 'info', `准备好了：手机下次在外面连这台电脑时会先试直连，打不通就走中转。${more}`);
}

// The Tailscale relay in China (1.5.29).
//   POST /api/remote/relay {host, sshPort?, username, password, publicIp?} -> {job}   install it over SSH
//   GET  /api/relay        -> {relay:{state, message, host, port, stunPort, certName, at}|null, derpMap}
//   GET  /api/peers/relays -> {machines:[{machine, relay, derpMap}]}
route('POST', /^\/api\/remote\/relay$/, async (_req, _res, { body, state }) => ({ job: state.provisioner.startRelay(body || {}) }));
// Lamplit's own relay, no Tailscale (第 1 步原型): install it over SSH; it lands in this computer's relay settings.
//   POST /api/remote/relay-tunnel {host, sshPort?, username, password, publicIp?, port?} -> {job}
//   body.mode 'uninstall' (第 2 步): removes it from that server; this computer forgets it.
route('POST', /^\/api\/remote\/relay-tunnel$/, async (req, _res, { body, state }) => {
  if (!mayDecide(req, state)) throw httpError(403, 'AUTHORITY_REQUIRED', 'only you can set up a relay');
  return { job: state.provisioner.startRelayTunnel(body || {}) };
});
function readRelay() {
  try {
    const relay = JSON.parse(fs.readFileSync(path.join(P.dataDir, 'relay.json'), 'utf8'));
    return relay && typeof relay === 'object' ? relay : null;
  } catch { return null; }
}
route('GET', /^\/api\/relay$/, async () => {
  const relay = readRelay();
  return { relay, derpMap: relay?.state === 'ready' ? derpMapFor(relay) : '' };
});
/** Does a relay answer on its TLS port from here? (only relays the machines reported; 1.5.29) */
function relayAnswers(host, port) {
  return new Promise((resolve) => {
    const socket = tls.connect({ host, port: Number(port) || 33445, rejectUnauthorized: false, timeout: 4000 }, () => { socket.destroy(); resolve(true); });
    socket.on('error', () => resolve(false));
    socket.on('timeout', () => { socket.destroy(); resolve(false); });
  });
}
/**
 * Is the relay in use by this machine's Tailscale (region "lamplit" in its
 * netcheck)? Asked here, so a phone sees it too (1.5.29); at most every 5 min.
 */
let netcheckCache = { at: 0, value: null };
function tailscaleCli() {
  if (process.platform !== 'win32') return 'tailscale';
  const exe = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
  return fs.existsSync(exe) ? exe : 'tailscale';
}
function relayInUse() {
  if (Date.now() - netcheckCache.at < 5 * 60 * 1000) return Promise.resolve(netcheckCache.value);
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawnChild(tailscaleCli(), ['netcheck'], { windowsHide: true }); } catch { resolve(null); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 15000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => {
      clearTimeout(timer);
      const ours = parseNetcheckText(out).find((r) => r.code === 'lamplit') || null;
      netcheckCache = { at: Date.now(), value: ours };
      resolve(ours);
    });
  });
}
route('GET', /^\/api\/peers\/relays$/, async (_req, _res, { state, query }) => {
  if (query.get('fresh') === '1') netcheckCache.at = 0;
  const { machines } = await fromEveryPeer(state, '/api/relay');
  const own = readRelay();
  const list = machines.filter((m) => m.relay).map((m) => ({ machine: m.machine, relay: m.relay, derpMap: m.derpMap || '' }));
  if (own) list.unshift({ machine: selfMachineName(), relay: own, derpMap: own.state === 'ready' ? derpMapFor(own) : '' });
  await Promise.all(list.map(async (m) => {
    if (m.relay?.state === 'ready' && isPublicIpv4(m.relay.host)) m.reachable = await relayAnswers(m.relay.host, m.relay.port);
  }));
  const inUse = list.some((m) => m.relay?.state === 'ready') ? await relayInUse() : null;
  return { machines: list, inUse };
});

route('GET', /^\/api\/remote\/provision$/, async (_req, _res, { state }) => ({
  jobs: state.provisioner.list(),
}));

route('POST', /^\/api\/remote\/provision$/, async (_req, _res, { body, state }) => ({
  ok: true,
  job: state.provisioner.start(body || {}),
}));

route('GET', /^\/api\/remote\/provision\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  const job = state.provisioner.get(params.id);
  if (!job) throw httpError(404, 'PROVISION_NOT_FOUND', `no provisioning job "${params.id}"`);
  return job;
});

// --- self-update ------------------------------------------------------------

const sha256Hex = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
//
//   POST /api/system/update        raw .tar.gz (the same package setup installs)
//        -> {ok, from, to, restarting}; then this process exits and its
//           supervisor (systemd / the Windows launcher loop) starts the new code
//   POST /api/remote/push-update   {url, cookie}  loopback only: this computer
//        packs itself and updates that machine, then waits for the new version

route(
  'POST',
  /^\/api\/system\/update$/,
  async (req, _res, { state }) => {
    // New code runs with every right this machine has (SEC-06): the master token,
    // another computer's Lamplit, or the desktop app here (no Origin: not a page).
    // Never a phone, a browser, or a web page.
    const auth = req.auth || {};
    const device = auth.deviceId ? state.devices.list().find((d) => d.id === auth.deviceId) : null;
    const allowed = auth.mode === 'local' ? !req.headers.origin : auth.deviceId ? mayPushUpdate(device) : auth.mode === 'token' || auth.mode === 'cookie';
    if (!allowed) throw httpError(403, 'UPDATE_NOT_ALLOWED', 'only another computer running Lamplit (or the master token) can update this machine');
    const expected = String(req.headers['x-nightshift-sha256'] || '').trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(expected)) throw httpError(400, 'UPDATE_HASH_REQUIRED', 'send the package SHA-256 in x-nightshift-sha256');
    if (state.runtime.activeTurns().length) {
      throw httpError(409, 'UPDATE_BUSY', '这台机器上有任务正在进行，等它做完再更新');
    }
    const bytes = await readRawBody(req, UPDATE_MAX_BYTES, { code: 'UPDATE_TOO_LARGE', message: '更新包太大' });
    if (!safeEqual(sha256Hex(bytes), expected)) throw httpError(400, 'UPDATE_HASH_MISMATCH', '更新包和它的校验值对不上（传输中损坏或被改过）');
    // Only Lamplit's own releases (1.5.5, SEC-06 step 2): a paired phone or a
    // stolen token can no longer put code here.
    if (!verifyUpdate(bytes, String(req.headers['x-nightshift-signature'] || ''))) throw httpError(400, 'UPDATE_BAD_SIGNATURE', '更新包没有 Lamplit 发版签名，或签名不对：这台机器只装正式发布的版本');
    const result = await applyUpdate({ bytes, currentVersion: VERSION, currentBuild: BUILD, log: (line) => console.error(line) });
    if (process.env.ASSIST_UPDATE_NO_EXIT !== '1') {
      setTimeout(() => process.exit(0), 800).unref?.();
    }
    return { ok: true, ...result, restarting: true };
  },
  { rawBody: true },
);

// How the desktop app learns a machine's version when none of its own
// addresses answer (第 2 步): this hub asks it by every route it knows - LAN,
// Tailscale, then the relay - with its login for that machine.
//   GET /api/remote/reach?url=<machine address>  loopback only -> {via:'direct'|'relay', health}
route('GET', /^\/api\/remote\/reach$/, async (req, _res, { query, state }) => {
  if (req.viaPublic || !isLoopbackHost(clientIp(req))) throw httpError(403, 'LOCAL_ONLY', 'only the desktop app on this computer can ask this');
  const originOf = (u) => { try { return new URL(u).origin.toLowerCase(); } catch { return ''; } };
  const target = originOf(String(query.get('url') || ''));
  const listed = target && state.peers.list().find((p) => [p.url, p.tailnetUrl].some((u) => u && originOf(u) === target));
  if (!listed) throw httpError(404, 'NOT_A_MACHINE', 'not a machine in the list');
  const peer = state.peers.find(listed.name);
  const res = await state.peers.call(peer, 'GET', '/api/health', { timeoutMs: 15000 }).catch((err) => { throw httpError(502, 'MACHINE_UNREACHABLE', err.message); });
  if (!res.ok) throw httpError(502, 'MACHINE_UNREACHABLE', `HTTP ${res.status}`);
  const health = await res.json();
  return { via: res.viaRelay ? 'relay' : 'direct', health };
});

// The desktop window on a machine that only the relay reaches (1.5.36): a
// loopback door to it (openRelayForwarder), one per machine, kept while this
// hub runs. Its own address and Tailscale are tried by the app first.
//   POST /api/remote/relay-door {url: <machine address>}  loopback only -> {url: 'http://127.0.0.N:port', cookieName}
const relayDoors = new Map(); // relay id -> {url, fp, host, close}
route('POST', /^\/api\/remote\/relay-door$/, async (req, _res, { body, state }) => {
  if (req.viaPublic || !isLoopbackHost(clientIp(req))) throw httpError(403, 'LOCAL_ONLY', 'only the desktop app on this computer can ask this');
  const originOf = (u) => { try { return new URL(u).origin.toLowerCase(); } catch { return ''; } };
  const target = originOf(String(body?.url || ''));
  const listed = target && state.peers.list().find((p) => [p.url, p.tailnetUrl].some((u) => u && originOf(u) === target));
  if (!listed) throw httpError(404, 'NOT_A_MACHINE', 'not a machine in the list');
  const relay = state.peers.find(listed.name)?.relay;
  if (!relay) throw httpError(409, 'NO_RELAY', `「${listed.name}」没有中转地址`);
  const had = relayDoors.get(relay.id);
  // Same machine, same certificate and relay: the same door (and the same cookies).
  // Through the relay that machine names its login cookie after its id (sessionCookieName, 1.5.39).
  const cookieName = `desk_session_${relay.id.slice(0, 12)}`;
  if (had && had.fp === relay.fp && had.relayAt === `${relay.host}:${relay.port}`) return { url: had.url, cookieName };
  had?.close();
  const used = new Set([...relayDoors.values()].map((d) => d.host));
  let n = 2;
  while (used.has(`127.0.0.${n}`) && n < 250) n += 1;
  // 直连 (1.5.47): the door's connections go direct when they can, like the machines' own calls.
  const door = await openRelayForwarder(relay, { host: `127.0.0.${n}`, direct: () => state.peers.directDialer() });
  relayDoors.set(relay.id, { ...door, fp: relay.fp, relayAt: `${relay.host}:${relay.port}` });
  return { url: door.url, cookieName };
});

route('POST', /^\/api\/remote\/push-update$/, async (req, _res, { body, state }) => {
  if (req.viaPublic || !isLoopbackHost(clientIp(req))) throw httpError(403, 'LOCAL_ONLY', 'only the desktop app on this computer can push updates');
  const url = String(body?.url || '').replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(url)) throw httpError(400, 'BAD_URL', 'url must be a machine address like http://host:4390');
  // ENG-08: the whole package goes only to a machine in the list (its address
  // or its Tailscale address), never to whatever address a request names.
  const originOf = (u) => { try { return new URL(u).origin.toLowerCase(); } catch { return ''; } };
  const target = originOf(url);
  const listedPeer = state.peers.list().find((p) => [p.url, p.tailnetUrl].some((u) => u && originOf(u) === target));
  if (!listedPeer) throw httpError(403, 'NOT_A_MACHINE', 'updates go only to machines in the list');
  // Away from home with neither LAN nor Tailscale (第 2 步): the same package
  // through the relay, to the machine whose certificate the relay address pins,
  // with this computer's login for it. Tried only when the address does not answer.
  const peer = state.peers.find(listedPeer.name);
  let viaRelay = false;
  const headers = body?.cookie ? { cookie: String(body.cookie) } : {};
  const send = (p, init = {}) => (viaRelay
    ? relayFetch(peer.relay, p, { ...init, headers: { ...(init.headers || {}), authorization: `Bearer ${peer.token}` } })
    : fetch(`${url}${p}`, { ...init, headers: { ...(init.headers || {}), ...headers } }));
  const health = async () => {
    const res = await send('/api/health', { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  let before = await health().catch((err) => err);
  if (before instanceof Error && peer?.relay && peer.token) {
    viaRelay = true;
    before = await health().catch((err) => err);
  }
  if (before instanceof Error) throw httpError(502, 'MACHINE_UNREACHABLE', `连不上这台机器：${before.message}`);
  if (!isUpdate({ version: VERSION, build: BUILD }, before)) return { ok: true, updated: false, version: before.version };
  if (!before.selfUpdate) {
    // Installed before self-update existed: one last manual add, automatic after that.
    return { ok: false, needsSetup: true, version: before.version, message: `这台机器还是 ${before.version}，不支持自动更新：重新添加一次，以后就会自动更新了` };
  }
  if (shippedSetupVersion() > Number(before.setupVersion || 1)) {
    return { ok: false, needsSetup: true, version: before.version, message: '这次更新需要改动系统组件，请重新添加一次这台机器' };
  }
  // The signed package that came with the installer (1.5.5); a build without
  // one (running from the repository) packs itself, which 1.5.5+ machines refuse.
  const signed = readSignedPackage(VERSION);
  const packed = signed ? null : await packApp();
  try {
    const packageBytes = signed ? signed.bytes : fs.readFileSync(packed.file);
    const res = await send('/api/system/update', {
      method: 'POST',
      headers: { 'content-type': 'application/gzip', 'x-nightshift-version': VERSION, 'x-nightshift-sha256': sha256Hex(packageBytes), ...(signed ? { 'x-nightshift-signature': signed.signature } : {}) },
      body: packageBytes,
      // The machine test-starts the new version (up to 2 min) before answering;
      // through the relay the upload itself takes minutes (a small cloud server).
      signal: AbortSignal.timeout(viaRelay ? 900000 : 300000),
    });
    const reply = await res.json().catch(() => ({}));
    if (!res.ok) {
      const code = reply?.error?.code;
      return { ok: false, busy: code === 'UPDATE_BUSY', needsSetup: code === 'UPDATE_NEEDS_SETUP', version: before.version, message: reply?.error?.message || `HTTP ${res.status}` };
    }
  } finally {
    if (packed) cleanupPack(packed.file);
  }
  // It restarts on its own; wait until it answers with the new version.
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    const now = await health().catch(() => null);
    if (now && (compareVersions(now.version, VERSION) > 0 || (now.version === VERSION && (!BUILD || now.build === BUILD)))) return { ok: true, updated: true, from: before.version, to: now.version, ...(viaRelay ? { via: 'relay' } : {}) };
  }
  return { ok: false, version: before.version, message: '新版本已经装上，但 90 秒内没有重新连上，稍后再看' };
});

// --- bots ------------------------------------------------------------------

route('GET', /^\/api\/bots$/, async () => {
  const bots = await listBots();
  // The sidebar wants the last thing each bot said. That costs one tail read per
  // bot; a broken or unreadable log degrades to preview:null instead of failing
  // the roster (lastMessagePreview never throws).
  return Promise.all(
    bots.map(async (bot) => ({ ...publicBot(bot), preview: await lastMessagePreview(bot.id) })),
  );
});

route('POST', /^\/api\/bots$/, async (_req, _res, { body, state }) => {
  const bot = await createBot(body || {});
  state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'create', botId: bot.id });
  return { bot: publicBot(bot) };
});

route('PATCH', /^\/api\/bots\/(?<id>[^/]+)$/, async (_req, _res, { params, body, state }) => {
  const before = await getBot(params.id);
  const bot = await updateBot(params.id, body || {});
  if (before && (Array.isArray(body?.tools) || body?.policy?.autoApproveMedium !== undefined)) {
    const had = new Set(before.tools || []);
    const has = new Set(bot.tools || []);
    const added = [...has].filter((t) => !had.has(t));
    const removed = [...had].filter((t) => !has.has(t));
    const trust = Boolean(before.policy?.autoApproveMedium) !== Boolean(bot.policy?.autoApproveMedium) ? Boolean(bot.policy?.autoApproveMedium) : undefined;
    if (added.length || removed.length || trust !== undefined) {
      await audit({ kind: 'bot.abilities', botId: bot.id, added, removed, ...(trust !== undefined ? { trusted: trust } : {}) });
    }
  }
  if (body?.primary === true) {
    await setPrimaryBot(bot.id, state.config);
  }
  const fresh = await getBot(bot.id);
  state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'update', botId: bot.id });
  return { bot: publicBot(fresh) };
});

route('DELETE', /^\/api\/bots\/(?<id>[^/]+)$/, async (_req, _res, { params, query, state }) => {
  const result = await state.runtime.bots.deleteBot(params.id, state.config, { forget: query.get('forget') === '1' });
  state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'delete', botId: params.id });
  return result;
});

// --- a bot moves to another of the human's machines (1.5.82, botmove.mjs) ----------
//   POST /api/bots/:id/move {machine} -> {machine, bot, messages, routines, files, skipped, notCarried, summary}
//   POST /api/bots/arrive {pack} | {check:true, pack:{v, bot:{id, name}}} -> {bot, routines, messages, memoryFiles}
// The first is asked on the machine the bot is on; the second is what that machine asks the other one.
/** The paths a bot made in the workspace that are still there (own-files.json keeps two weeks). */
async function ownPathsOf(botId) {
  const all = await readJson(path.join(P.dataDir, 'own-files.json'), {}).catch(() => ({}));
  return Object.keys((all && all[botId]) || {});
}
async function moveBotFrom(state, id, machine) {
  const name = String(machine || '').trim();
  if (!name) throw httpError(400, 'MACHINE_REQUIRED', '搬到哪台机器？');
  const peer = exactPeer(state, name);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', `没有「${name}」这台机器（在 设置 → 机器 里能看到的才能搬过去）`);
  let result;
  try {
    result = await moveBot(id, peer, {
      getBot,
      primaryBotId: state.config.primaryBotId,
      activeTurns: () => state.runtime.activeTurns(),
      routines: state.routines,
      removeBot: (botId) => state.runtime.bots.deleteBot(botId, state.config),
      moveSeats,
      peers: state.peers,
      workspaceDir: state.workspaceDir,
      ownPaths: ownPathsOf,
      selfName: selfMachineName(),
      call: (method, p, opts = {}) => passOn(state, peer, method, p, opts),
    });
  } catch (err) {
    if (err.code === 'BOT_EXISTS' || err.code === 'BOT_NAME_TAKEN') throw httpError(409, 'BOT_EXISTS_THERE', `「${peer.name}」上已经有一个同名的助手，没有搬。先在那台机器上把它改名或删掉，再搬`);
    if (err.status && err.status < 500 && err.code !== 'PEER_ERROR') throw err;
    throw peerFailure(err, peer);
  }
  state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'delete', botId: id });
  await audit({ kind: 'bot.move', botId: id, machine: peer.name, messages: result.messages, routines: result.routines, files: result.files });
  return { ...result, summary: moveSummary(result) };
}
route('POST', /^\/api\/bots\/arrive$/, async (_req, _res, { body, state }) => {
  if (body?.check === true) {
    const id = String(body?.pack?.bot?.id || '');
    const name = String(body?.pack?.bot?.name || '').trim().toLowerCase();
    const bots = await listBots();
    if (bots.some((b) => b.id === id)) throw httpError(409, 'BOT_EXISTS', `a bot with id "${id}" already exists`);
    if (bots.some((b) => String(b.name || '').trim().toLowerCase() === name)) throw httpError(409, 'BOT_NAME_TAKEN', 'a bot of that name already exists');
    return { ok: true };
  }
  checkPack(body?.pack);
  const out = await unpackBot(body.pack, { createBot, deleteBot: (id) => deleteBot(id, state.config), saveAvatar: saveAvatarImage, routines: state.routines });
  state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'create', botId: out.bot.id });
  await audit({ kind: 'bot.arrive', botId: out.bot.id, messages: out.messages, routines: out.routines });
  return { bot: publicBot(out.bot), routines: out.routines, messages: out.messages, memoryFiles: out.memoryFiles };
}, { maxBody: MAX_PACK_BYTES + 16 * 1024 * 1024 });
route('POST', /^\/api\/bots\/(?<id>[^/]+)\/move$/, async (req, _res, { params, body, state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  return moveBotFrom(state, params.id, body?.machine);
});

route('POST', /^\/api\/bots\/(?<id>[^/]+)\/primary$/, async (_req, _res, { params, state }) => {
  const bot = await setPrimaryBot(params.id, state.config);
  state.config.primaryBotId = params.id;
  return { bot: publicBot(bot) };
});

route('GET', /^\/api\/bots\/(?<id>[^/]+)\/messages$/, async (_req, _res, { params, query }) => {
  const bot = await getBot(params.id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);
  const records = await readJsonl(sessionFile(bot.id));
  const limit = Math.min(Number(query.get('limit')) || 200, CHAT_LINES_MAX);
  // `limit` lines of the conversation, with the steps between them (1.5.68): the last 200 records of a
  // long task were all steps, and the chat opened empty.
  const items = chatWindow(records, limit, { keepStep: drawnStep }).map((record, index) => toMessageItem(record, index));
  // compact=1: the chat with its steps hidden. Long tool output and arguments
  // only start there; the page asks for everything when steps are shown. On a
  // phone over a slow link the full list (392 KB for a long chat) took 4 s.
  // Steps the chat does not show (every tool row but the two cards the human
  // acts on) are left out altogether: they were most of the bytes.
  // A file the bot wrote or deleted stays as a slim row (1.5.33): the line
  // 「这一轮改了 N 个文件 · 撤销」 is drawn from them, and it was missing by default.
  return query.get('compact') === '1' ? compactChat(items) : items;
});

/** How many lines of one chat a page may ask for (1.5.79: 「加载更早的消息」; the file on the machine keeps them all). */
export const CHAT_LINES_MAX = 5000;

/** The members of a group with a turn in progress, one line each (a turn at work before a chat-only one). */
export function groupWorking(active, memberIds, names = new Map(), now = Date.now()) {
  const by = new Map();
  for (const info of (active?.values?.() || [])) {
    if (!memberIds.has(info.botId)) continue;
    const old = by.get(info.botId);
    if (old && (old.working || !info.working)) continue;
    by.set(info.botId, info);
  }
  return [...by.values()].map((info) => ({
    botId: info.botId,
    name: names.get(info.botId) || info.botId,
    tool: info.step?.name || '', // the page says it in words (its TOOL_TEXT)
    steps: Number(info.steps) || 0,
    since: Math.max(0, Math.round((now - (info.startedAt || now)) / 1000)),
    // 1.5.95: how long the step it is on has taken - the board says so when one step takes very long.
    stepSince: info.step?.startedAt ? Math.max(0, Math.round((now - info.step.startedAt) / 1000)) : 0,
  }));
}

/** A step record the chat draws even with steps hidden: kept when a long window drops old steps. */
export function drawnStep(record, prev) {
  return (prev?.kind === 'approval' && prev.toolName === record.name && prev.turnId === record.turnId)
    || ACTION_CARD_TOOLS.has(record.name) || Boolean(record.output?.undo)
    || (record.name === 'bot_message' && Boolean(record.output?.machine));
}

/** The chat with its steps hidden (compact=1): only the tool rows it draws, slim. */
export function compactChat(items) {
  // The step right after a card you answered (1.5.58): kept, slim, so the card's receipt can say
  // what it did after a reload (「没做成：…」, 「已经发到…」). Display only; nothing here decides anything.
  const afterCard = new Set(items.filter((m, i) => m.role === 'tool' && items[i - 1]?.role === 'approval' && items[i - 1].tool === m.name && items[i - 1].turnId === m.turnId));
  return items.map((m) => {
    if (afterCard.has(m) && !m.output?.undo && !ACTION_CARD_TOOLS.has(m.name) && !(m.name === 'bot_message' && m.output?.machine)) {
      const o = m.output && typeof m.output === 'object' ? m.output : {};
      const err = m.ok ? null : String(o.error?.message || o.message || String(o.stderr || '').trim().split('\n')[0] || (o.exitCode != null ? `exit code ${o.exitCode}` : '')).trim().slice(0, 300);
      return { id: m.id, role: 'tool', name: m.name, ok: Boolean(m.ok), turnId: m.turnId, ts: m.ts, afterCard: true, output: err === null ? {} : { error: { ...(o.error?.code ? { code: String(o.error.code).slice(0, 40) } : {}), message: err } } };
    }
    if (m.role !== 'tool' || ACTION_CARD_TOOLS.has(m.name) || !m.ok) return m;
    if (m.output?.undo) return { id: m.id, role: 'tool', name: m.name, ok: true, turnId: m.turnId, ts: m.ts, output: { undo: m.output.undo, path: m.output.path || '' } };
    // Work handed to another machine, back (1.5.52 beginner test): who, and its answer.
    if (m.name === 'bot_message' && m.output?.machine) {
      const reply = String(m.output.reply || '');
      return { id: m.id, role: 'tool', name: m.name, ok: true, turnId: m.turnId, ts: m.ts, args: {}, handoff: true,
        output: { machine: m.output.machine, botId: m.output.botId, botName: m.output.botName, status: m.output.status, reply: reply.length > 4000 ? `${reply.slice(0, 4000)}…` : reply } };
    }
    return m;
  }).filter((m) => m.role !== 'tool' || ACTION_CARD_TOOLS.has(m.name) || m.output?.undo || m.handoff || m.afterCard).map((m) => (m.handoff || m.afterCard ? m : compactToolItem(m)));
}

/** Tool rows the chat shows even with its steps hidden: the human acts on them. */
const ACTION_CARD_TOOLS = new Set(['request_takeover', 'request_login', 'bot_adjust']);

/** A tool row with its long parts cut to a preview (the steps the chat does not show). */
export function compactToolItem(item) {
  if (item.role !== 'tool') return item;
  const long = (v) => typeof v === 'string' && v.length > 600;
  const args = item.args && typeof item.args === 'object' && !Array.isArray(item.args)
    ? Object.fromEntries(Object.entries(item.args).map(([k, v]) => [k, long(v) ? `${v.slice(0, 600)}…（共 ${v.length} 字）` : v]))
    : item.args;
  const text = typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? null);
  const output = text && text.length > 1500 ? { preview: text.slice(0, 1500), length: text.length, cut: true } : item.output;
  return { ...item, args, output };
}

export const VOICE_CALL_NOTE = '(The human is talking to you in a voice call inside Lamplit: this message was spoken and turned into text, and your answer is read aloud. "通话" here means this call, not a phone call. Answer in short spoken sentences: no lists, tables, headings, links or code; say file paths only when asked. If the text looks garbled, it was misheard: ask them to say it again.)';
route('POST', /^\/api\/bots\/(?<id>[^/]+)\/message$/, async (_req, res, { params, body, state }) => {
  const bot = await getBot(params.id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);

  const text = withAttachments(String(body?.text ?? '').trim(), await checkAttachments(state, body?.attachments));
  if (!text) throw httpError(400, 'EMPTY_MESSAGE', 'text is required');
  if (text.length > 20000) throw httpError(400, 'MESSAGE_TOO_LONG', 'text is limited to 20000 characters');

  // Answer immediately with the turn id; the turn streams over SSE.
  const turnId = uid('turn');
  // Work handed over by a bot on another machine: keep the chain's limits.
  const h = body?.handoff && typeof body.handoff === 'object' ? body.handoff : null;
  const handoff = h ? {
    depth: Math.min(3, Math.max(1, Number(h.depth) || 1)),
    chain: (Array.isArray(h.chain) ? h.chain : []).slice(0, 10).map((c) => String(c).slice(0, 120)),
    handoffBudget: { left: Math.min(12, Math.max(0, Number(h.budgetLeft) || 0)) },
  } : null;
  // Who handed it over, and from which machine: the chat shows one hand-over line
  // (「客厅电脑的助理 → 助理：…」, 1.5.42 test); how to work with it goes to the bot
  // only, never into what the human reads (no tool names in the chat).
  const fromBot = h ? String(h.from?.bot || '队友').slice(0, 40) : '';
  const fromMachine = h ? String(h.from?.machine || '').slice(0, 40) : '';
  const fromLabel = h ? (fromMachine ? `${fromMachine}的${fromBot}` : `${fromBot}（另一台机器）`) : '';
  const fromNote = h ? `（${fromMachine ? `「${fromMachine}」` : '另一台机器'}上的「${fromBot}」派给你的活；你的最终回答会传回给它。需要的文件可能在那台机器上，让它用 file_send 发过来，或在回答里写明你产出的文件路径。）` : '';
  // The bot is busy with something the human asked: answer now (no second
  // turn racing the first), and hand the message to the running turn.
  // Also when the work is a teammate's hand-off or a routine (1.2.165).
  // A group on another machine passes on the human's answer to what this bot asked (1.5.65): the question closes.
  if (h?.answered === true) state.runtime.humanSpoke?.(bot.id);
  // 1.5.102: the human's own words came with the hand-over - typed in Feishu on that machine for this bot
  // (direct), or said in a group there that this bot is a member of: they go through the one door here too.
  const saidAfar = h?.said && typeof h.said === 'object' ? String(h.said.text || '').slice(0, 2000).trim() : '';
  const heardAfar = saidAfar ? await state.runtime.humanSaid?.({ botId: bot.id, text: saidAfar, cards: h.said.direct === true }).catch(() => null) : null;
  const afarNote = heardAfar?.line ? `（系统）有几份草稿在卡片上等他，他这句话看不出说的是哪一份：不要替他挑，把下面这句话原样告诉他，别的不要做。\n${heardAfar.line}` : '';
  // Its item on a group's task board waits on the human (1.5.66): this is the answer; the item goes on there.
  if (!h && body?.voiceCall !== true) {
    const toBoard = await state.runtime.answerInChat?.(bot.id, text, { turnId, source: 'chat' }).catch(() => null);
    if (toBoard) return { turnId: toBoard.turnId, botId: bot.id, board: true };
  }
  const busyNow = !h && state.runtime.busyTurn?.(bot.id, { any: true });
  // Said to a member that has work on a group's task board (1.5.65): the row keeps it and the coordinator hears it.
  if (!h) state.runtime.noteDirectWord?.(bot.id, text, { turnId: busyNow ? null : turnId }).catch(() => {});
  if (busyNow) {
    state.runtime.aside({ botId: bot.id, text, turnId, source: 'chat', busy: busyNow })
      .catch((err) => state.bus.emit({ type: 'error', botId: bot.id, turnId, message: err.message }));
    return { turnId, botId: bot.id, aside: true };
  }
  // 1.5.102: the message goes through the one door (humanSaid) - 「发」 and 「删掉重发」 stand for the bots they reach;
  // a card of this bot that no turn waits on any more closes (1.5.40: the human moved on); a draft a scheduled run
  // left is answered by it (1.5.95, 1.5.101). Several such drafts and only 「发」: which one is not said - nothing
  // closes, one line says to press the card. (A bot at work: aside() above takes it through the same door.)
  const heard = !h ? await state.runtime.humanSaid({ botId: bot.id, text }) : null;
  if (heard?.line) {
    await state.runtime.sayOnce({ botId: bot.id, turnId, said: text, answer: heard.line });
    return { turnId, botId: bot.id, aside: true };
  }
  const start = (parts, id) => {
    // Work came in while these were held (a hand-off, a routine; 1.5.65): they go to that turn, not beside it.
    const busyThen = !h && state.runtime.busyTurn?.(bot.id, { any: true });
    if (busyThen) {
      return state.runtime.aside({ botId: bot.id, text: parts.length > 1 ? joinParts(parts) : parts[0], ...(parts.length > 1 ? { parts } : {}), turnId: id, source: 'chat', busy: busyThen, ...(heard ? { heard } : {}) })
        .catch((err) => state.bus.emit({ type: 'error', botId: bot.id, turnId: id, message: err.message }));
    }
    return startTurn(parts, id);
  };
  const startTurn = (parts, id) => state.runtime
    .runTurn({
      botId: bot.id, text: parts.length > 1 ? joinParts(parts) : parts[0], ...(parts.length > 1 ? { parts } : {}), source: h ? 'peer' : 'chat', turnId: id, ...(handoff || {}),
      ...(h ? { hiddenNote: [fromNote, afarNote].filter(Boolean).join('\n\n'), fromBotId: fromLabel } : {}),
      ...(heardAfar && h?.said?.direct === true && !heardAfar.line ? { heard: heardAfar } : {}),
      // A group's introduction asked from another machine (1.5.63): not work for the human here either. Older peers send no flag.
      ...(h?.kickoff === true ? { kickoff: true } : {}),
      // Said in a voice call (1.5.22): the bot knows it is spoken to and answers for the ear.
      ...(body?.voiceCall === true && !h ? { hiddenNote: VOICE_CALL_NOTE } : {}),
      // 1.5.102: what the one door made of the message (1.5.101: a typed 「发」 to the one draft that waited is the
      // press on its send button; other words read what it held).
      ...(heard ? { heard } : {}),
    })
    .catch((err) => {
      state.bus.emit({ type: 'error', botId: bot.id, turnId: id, message: err.message });
    });
  // Several messages in a row start one turn (1.5.64): a few seconds while more keep coming.
  // Not a hand-off from another machine, and not a voice call (spoken, it waits for nobody).
  if (!h && body?.voiceCall !== true) {
    const held = state.runtime.holdHuman(`bot:${bot.id}`, { text, turnId, files: Array.isArray(body?.attachments) && body.attachments.length > 0 }, start);
    return { turnId: held.turnId, botId: bot.id, ...(held.folded ? { folded: true } : {}) };
  }
  start([text], turnId);

  return { turnId, botId: bot.id };
});

// --- attachments -----------------------------------------------------------
//
//   POST /api/uploads   raw bytes, header x-file-name (URI-encoded)
//                       -> {path:"uploads/2026-11-07/a.png", name, size, mime}
//   GET  /api/workspace/file?path=uploads/…   -> the bytes (thumbnails, downloads)
//
// Files land in the shared workspace, so every bot can open them with its
// normal file tools. A message carries them as a "[附件]" block the bot reads
// and the UI renders as thumbnails / file cards.

const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.json': 'application/json', '.zip': 'application/zip',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};
const mimeOf = (name) => MIME_BY_EXT[path.extname(String(name)).toLowerCase()] || 'application/octet-stream';

function safeUploadName(raw) {
  const base = path.basename(String(raw || 'file')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return (base || 'file').slice(0, 120);
}

/** A workspace-relative path that must stay inside the workspace. */
function workspaceFile(state, rel) {
  const root = path.resolve(state.workspaceDir);
  const abs = path.resolve(root, String(rel || ''));
  if (abs !== root && !abs.startsWith(root + path.sep)) throw httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'path must stay inside the workspace');
  // ...and a link inside it must not lead out (SEC-18).
  const realRoot = realPathOf(root);
  const real = realPathOf(abs);
  const cmp = (s) => (process.platform === 'win32' ? s.toLowerCase() : s);
  if (cmp(real) !== cmp(realRoot) && !cmp(real).startsWith(cmp(realRoot + path.sep))) throw httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'path must stay inside the workspace');
  return abs;
}

route(
  'POST',
  /^\/api\/uploads$/,
  async (req, _res, { state }) => {
    let name = 'file';
    try { name = decodeURIComponent(String(req.headers['x-file-name'] || 'file')); } catch { /* keep default */ }
    name = safeUploadName(name);
    const bytes = await readRawBody(req, UPLOAD_MAX_BYTES, {
      code: 'UPLOAD_TOO_LARGE',
      message: `an attachment must be ${UPLOAD_MAX_BYTES / (1024 * 1024)} MB or smaller`,
    });
    // A file of a folder upload (1.5.64): x-folder is the folder POST /api/uploads/folder made,
    // x-rel-path its place inside it ("素材/a.png"); both checked before anything is written.
    if (req.headers['x-folder'] !== undefined || req.headers['x-rel-path'] !== undefined) return folderFileUpload(req, state, bytes);
    const day = new Date().toISOString().slice(0, 10);
    const dir = workspaceFile(state, path.join('uploads', day));
    // 1.5.60 (the verifier's F1): uploads/<day> made one level at a time and the file written through
    // the checked open - a bot's link there must not put an upload (another machine's file, named over
    // there) into the data folder. A name is free only if nothing is there, not even a dangling link.
    await mkdirInside(state.workspaceDir, dir).catch((err) => { throw err.code === 'PATH_OUTSIDE_WORKSPACE' ? httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'the uploads folder leads outside the workspace') : err; });
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    let candidate = name;
    for (let i = 1; fs.existsSync(path.join(dir, candidate)) || (await fsp.lstat(path.join(dir, candidate)).catch(() => null)); i += 1) candidate = `${stem}-${i}${ext}`;
    await writeInside(state.workspaceDir, path.join(dir, candidate), bytes).catch((err) => { throw err.code === 'PATH_OUTSIDE_WORKSPACE' ? httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'path must stay inside the workspace') : err; });
    return { path: `uploads/${day}/${candidate}`, name: candidate, size: bytes.length, mime: mimeOf(candidate) };
  },
  { rawBody: true },
);

// --- folder upload (1.5.64) ------------------------------------------------------
//   POST /api/uploads/folder {name}  -> {path:"uploads/2026-11-23/视频", name}
//        A new, empty folder for one upload: a name already used today gets a
//        suffix ("视频-1"), as files do; an earlier upload is never written into.
//   POST /api/uploads  + x-folder: that path, x-rel-path: "素材/a.png" (URI-encoded)
//        -> {path:"uploads/2026-11-23/视频/素材/a.png", name, size, mime}
// An older Lamplit answers the first with 404: the sender then falls back (roster.mjs).
const outsideWorkspace = (err) => (err.code === 'PATH_OUTSIDE_WORKSPACE' ? httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'path must stay inside the workspace') : err);
const folderReserving = new Set(); // names being taken right now, between the look and the mkdir

route('POST', /^\/api\/uploads\/folder$/, async (_req, _res, { state, body }) => {
  const name = safeFolderName(body?.name);
  const day = new Date().toISOString().slice(0, 10);
  const dayDir = workspaceFile(state, path.join('uploads', day));
  await mkdirInside(state.workspaceDir, dayDir).catch((err) => { throw outsideWorkspace(err); });
  let candidate = name;
  for (let i = 1; ; i += 1) {
    const key = path.join(dayDir, candidate).toLowerCase();
    if (!folderReserving.has(key) && !(await taken(path.join(dayDir, candidate))) && !folderReserving.has(key)) { folderReserving.add(key); break; }
    candidate = `${name}-${i}`;
  }
  const key = path.join(dayDir, candidate).toLowerCase();
  try {
    await mkdirInside(state.workspaceDir, path.join(dayDir, candidate)).catch((err) => { throw outsideWorkspace(err); });
  } finally {
    setTimeout(() => folderReserving.delete(key), 1000).unref?.();
  }
  return { path: `uploads/${day}/${candidate}`, name: candidate };
});

async function folderFileUpload(req, state, bytes) {
  const decode = (v) => { try { return decodeURIComponent(String(v ?? '')); } catch { return '\u0000'; } };
  const folder = decode(req.headers['x-folder']);
  if (!isFolderUploadPath(folder)) throw httpError(400, 'BAD_FOLDER', 'x-folder must be a folder made by POST /api/uploads/folder');
  const rel = checkRelPath(decode(req.headers['x-rel-path']));
  const folderAbs = workspaceFile(state, folder);
  const st = await fsp.lstat(folderAbs).catch(() => null);
  if (!st?.isDirectory()) throw httpError(400, 'BAD_FOLDER', 'no such upload folder');
  // The folder's limits, counted from what is there (another file of it may be on its way meanwhile).
  const have = await listFolderFiles(folderAbs, { max: FOLDER_MAX_FILES });
  const haveBytes = have.reduce((s, f) => s + f.size, 0);
  if (have.length + 1 > FOLDER_MAX_FILES) throw httpError(400, 'FOLDER_TOO_MANY_FILES', `a folder may hold at most ${FOLDER_MAX_FILES} files`);
  if (haveBytes + bytes.length > FOLDER_MAX_BYTES) throw httpError(400, 'FOLDER_TOO_LARGE', `a folder may hold at most ${FOLDER_MAX_BYTES / (1024 * 1024)} MB`);
  const abs = workspaceFile(state, `${folder}/${rel}`);
  await mkdirInside(state.workspaceDir, path.dirname(abs)).catch((err) => { throw outsideWorkspace(err); });
  // Never over a file already there (A.txt and a.txt on Windows, or a file sent twice): a suffix, as for files.
  const ext = path.extname(abs);
  const stem = abs.slice(0, abs.length - ext.length);
  let target = abs;
  for (let i = 1; await taken(target); i += 1) target = `${stem}-${i}${ext}`;
  await writeInside(state.workspaceDir, target, bytes).catch((err) => { throw outsideWorkspace(err); });
  const out = path.relative(path.resolve(state.workspaceDir), target).replace(/\\/g, '/');
  return { path: out, name: path.basename(target), size: bytes.length, mime: mimeOf(target) };
}

//   GET /api/workspace/stat?path=… -> {exists, size}   is a file a reply names here (1.5.11)
route('GET', /^\/api\/workspace\/stat$/, async (_req, _res, { state, query }) => {
  const abs = workspaceFile(state, query.get('path'));
  const st = await fsp.stat(abs).catch(() => null);
  // mtimeMs (1.5.67): a machine that asked one of this machine's bots for work brings back only what that turn made.
  return st && st.isFile() ? { exists: true, size: st.size, mtimeMs: Math.round(st.mtimeMs) } : { exists: false };
});

/**
 * One byte range of a file of `size` (1.5.49: a video's first frame and
 * seeking without the whole file; some phone WebViews play only with ranges).
 * -> null (no range, or several: the whole file), 'bad' (416), or {start, end}.
 */
export function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start;
  let end;
  if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1; } // the last N bytes
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  if (!(start <= end) || start >= size) return 'bad';
  return { start, end };
}

/** A file's version for the browser's cache: its size and when it was last written. */
export const fileTag = (st) => `"${Number(st.size).toString(36)}-${Math.round(Number(st.mtimeMs)).toString(36)}"`;

route('GET', /^\/api\/workspace\/file$/, async (req, res, { state, query }) => {
  const abs = workspaceFile(state, query.get('path'));
  // Opened first, then checked that what was opened is in the workspace (1.5.54, review M7):
  // a link swapped in between a check and the read led the hub into its data folder.
  const opened = await statInside(state.workspaceDir, abs).catch(() => null);
  const st = opened?.stat;
  if (!st?.isFile()) { await opened?.fh.close().catch(() => {}); return errorResponse(res, 404, 'FILE_NOT_FOUND', 'no such file in the workspace'); }
  const mime = mimeOf(abs);
  // A PDF may be shown in the app's viewer (?inline=1, 1.5.11); pictures and videos (1.5.49) inline; the rest downloads.
  const inline = (mime.startsWith('image/') && mime !== 'image/svg+xml') || mime.startsWith('video/') || (mime === 'application/pdf' && query.get('inline') === '1');
  const headers = {
    // Never let an uploaded HTML/SVG run as part of the app.
    'content-type': mime === 'image/svg+xml' ? 'text/plain; charset=utf-8' : mime,
    'x-content-type-options': 'nosniff',
    'content-disposition': inline ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}`,
    // 1.5.96 (12-02: a redo saved under the same name showed the first version's preview for ten minutes - the human
    // said 「这不还是一样」 at pictures that were the old ones): the page asks each time, the bytes go again only when the file changed.
    'cache-control': 'private, no-cache',
    etag: fileTag(st),
    'accept-ranges': 'bytes',
  };
  if (!req.headers.range && req.headers['if-none-match'] === headers.etag) { await opened.fh.close().catch(() => {}); res.writeHead(304, { etag: headers.etag, 'cache-control': headers['cache-control'] }); res.end(); return undefined; }
  const range = byteRange(req.headers.range, st.size);
  if (range === 'bad') { await opened.fh.close().catch(() => {}); res.writeHead(416, { 'content-range': `bytes */${st.size}` }); res.end(); return undefined; }
  if (range) res.writeHead(206, { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${st.size}`, 'content-length': range.end - range.start + 1 });
  else res.writeHead(200, { ...headers, 'content-length': st.size });
  // Streamed, not read whole into memory (videos are tens of MB); from the checked handle, closed at the end.
  const stream = opened.fh.createReadStream(range ? { start: range.start, end: range.end } : {});
  stream.on('error', () => res.destroy());
  stream.pipe(res);
  return undefined;
});

/**
 * Another Lamplit machine (or this computer's desktop app, or the master
 * token) - never a phone, a browser or a web page. Moving a task writes files
 * and starts work here, like a push-update does (1.2.167).
 */
function fromAnotherMachine(req, state) {
  const auth = req.auth || {};
  const device = auth.deviceId ? state.devices.list().find((d) => d.id === auth.deviceId) : null;
  return auth.mode === 'local' ? !req.headers.origin : auth.deviceId ? mayPushUpdate(device) : auth.mode === 'token';
}

// --- a task moved here from another machine (1.2.167) ---------------------------
//   PUT  /api/workspace/file?path=rel[&from=machine]  raw bytes -> {path, same?}
//        Same path as on the other machine. A different file already there is
//        kept: the new one is saved as "name（来自 machine）.ext".
//   POST /api/tasks/import {botId, goal, request, steps:[{title,status,result}], from:{machine,bot}, files, note, start?}
route(
  'PUT',
  /^\/api\/workspace\/file$/,
  async (req, _res, { state, query }) => {
    if (!fromAnotherMachine(req, state)) throw httpError(403, 'NOT_A_MACHINE', 'only another computer running Lamplit can put files here');
    const rel = String(query.get('path') || '').replace(/\\/g, '/');
    if (!rel || rel.startsWith('/') || rel.split('/').includes('..')) throw httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'path must stay inside the workspace');
    const abs = workspaceFile(state, rel);
    const bytes = await readRawBody(req, UPLOAD_MAX_BYTES, { code: 'UPLOAD_TOO_LARGE', message: `a file must be ${UPLOAD_MAX_BYTES / (1024 * 1024)} MB or smaller` });
    // 1.5.60 (the verifier's F1): folders one level at a time, the old file read and the new one
    // written through the checked open; the name finally written to is checked again there.
    const outsideErr = (err) => (err.code === 'PATH_OUTSIDE_WORKSPACE' ? httpError(400, 'PATH_OUTSIDE_WORKSPACE', 'path must stay inside the workspace') : err);
    await mkdirInside(state.workspaceDir, path.dirname(abs)).catch((err) => { throw outsideErr(err); });
    const old = await readInside(state.workspaceDir, abs).catch((err) => { if (err.code === 'ENOENT') return null; throw outsideErr(err); });
    if (old && old.equals(bytes)) return { path: rel, same: true };
    let target = abs;
    if (old) {
      const from = safeUploadName(String(query.get('from') || '另一台机器')).slice(0, 40);
      const ext = path.extname(abs);
      const stem = abs.slice(0, abs.length - ext.length);
      target = `${stem}（来自 ${from}）${ext}`;
      // Free only if nothing is there at all: a dangling link planted under the new name is not free.
      for (let i = 2; fs.existsSync(target) || (await fsp.lstat(target).catch(() => null)); i += 1) target = `${stem}（来自 ${from}-${i}）${ext}`;
    }
    await writeInside(state.workspaceDir, target, bytes).catch((err) => { throw outsideErr(err); });
    return { path: path.relative(path.resolve(state.workspaceDir), target).replace(/\\/g, '/') };
  },
  { rawBody: true },
);

route('POST', /^\/api\/tasks\/import$/, async (req, _res, { state, body }) => {
  if (!fromAnotherMachine(req, state)) throw httpError(403, 'NOT_A_MACHINE', 'only another computer running Lamplit can hand a task here');
  return state.runtime.importTask(body || {});
});

/** Attachments named in a message must be files we stored. */
async function checkAttachments(state, list) {
  if (!Array.isArray(list) || !list.length) return [];
  // 1.5.64: 20 (was 10); a folder is one item.
  if (list.length > ATTACH_MAX_ITEMS) throw httpError(400, 'TOO_MANY_ATTACHMENTS', `at most ${ATTACH_MAX_ITEMS} attachments per message`);
  const out = [];
  for (const item of list) {
    const rel = String(item?.path || '').replace(/\\/g, '/').replace(/\/$/, '');
    if (!/^uploads\//.test(rel)) throw httpError(400, 'BAD_ATTACHMENT', 'attachments must be uploaded first');
    const abs = workspaceFile(state, rel);
    let st = null;
    try { st = await fsp.stat(abs); } catch { throw httpError(400, 'BAD_ATTACHMENT', `no uploaded file at ${rel}`); }
    if (st.isDirectory()) {
      // A folder upload (1.5.64): only one made for an upload, and within its limits.
      if (!isFolderUploadPath(rel)) throw httpError(400, 'BAD_ATTACHMENT', `${rel} is not an uploaded folder`);
      const files = await listFolderFiles(abs, { max: FOLDER_MAX_FILES });
      if (!files.length) throw httpError(400, 'BAD_ATTACHMENT', `the folder ${rel} is empty`);
      if (files.length > FOLDER_MAX_FILES) throw httpError(400, 'FOLDER_TOO_MANY_FILES', `a folder may hold at most ${FOLDER_MAX_FILES} files`);
      const size = files.reduce((s, f) => s + f.size, 0);
      out.push({ path: rel, folder: true, files, size, mime: 'inode/directory' });
      continue;
    }
    out.push({ path: rel, mime: mimeOf(rel), size: st.size });
  }
  return out;
}

/** The text the bot sees: what you wrote, then where each attachment is (a folder: its path and a short list). */
function withAttachments(text, attachments) {
  if (!attachments.length) return text;
  const lines = attachments.flatMap((a) => (a.folder ? folderLines(a.path, a.files) : [`- ${a.path}（${a.mime.startsWith('image/') ? '图片' : '文件'}，${sizeText(a.size)}）`]));
  // The chat model reads text only: point it at image_view for the pictures (in a folder too).
  const hint = attachments.some((a) => a.mime.startsWith('image/') || (a.folder && a.files.some((f) => isImageName(f.rel)))) ? '\n（图片的内容要用 image_view 工具看。）' : '';
  return `${text || '（见附件）'}\n\n[附件] 都在共享工作区里：\n${lines.join('\n')}${hint}`;
}

// --- bot avatars -----------------------------------------------------------
//
// The contract the UI codes against:
//   POST   /api/bots/:id/avatar        raw image bytes -> {ok:true, imageUrl}
//   DELETE /api/bots/:id/avatar        -> {ok:true}
//   GET    /api/bots/:id/avatar?v=N    -> the bytes (immutable when ?v= is given)
// One image per bot, stored at data/avatars/<botId>.<ext>; the bot JSON only
// records shape and colour, so hasImage/imageUrl can never drift from the disk.

route(
  'POST',
  /^\/api\/bots\/(?<id>[^/]+)\/avatar$/,
  async (req, _res, { params }) => {
    const bot = await getBot(params.id);
    if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);

    const declared = avatarMimeFromHeader(req.headers['content-type']);
    if (!declared) {
      throw httpError(400, 'AVATAR_BAD_TYPE', `content-type must be one of: ${AVATAR_MIME_TYPES.join(', ')}`);
    }

    // 2 MB is the limit from the contract; anything bigger is a clear 400, not a
    // generic 413, so the UI can explain it.
    const bytes = await readRawBody(req, AVATAR_MAX_BYTES, {
      code: 'AVATAR_TOO_LARGE',
      message: `an avatar image must be ${AVATAR_MAX_BYTES / (1024 * 1024)} MB or smaller`,
    });

    // Trust but verify: the image has to actually start with PNG/JPEG/WebP magic
    // bytes matching the declared type. Otherwise "avatar.png" containing HTML
    // would be served back as image/png.
    const sniffed = sniffImageType(bytes);
    if (!sniffed) {
      throw httpError(400, 'AVATAR_BAD_TYPE', 'body is not a PNG, JPEG or WebP image');
    }
    if (sniffed !== declared) {
      throw httpError(400, 'AVATAR_BAD_TYPE', `content-type says ${declared} but the bytes look like ${sniffed}`);
    }

    const imageUrl = await saveAvatarImage(bot.id, bytes, sniffed);
    return { ok: true, imageUrl };
  },
  { rawBody: true },
);

route('DELETE', /^\/api\/bots\/(?<id>[^/]+)\/avatar$/, async (_req, _res, { params }) => {
  const bot = await getBot(params.id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);
  // Idempotent on purpose: "make this bot have no image" is a state, not a
  // transition, and the UI may have raced itself.
  await removeAvatarImage(bot.id);
  return { ok: true };
});

route('GET', /^\/api\/bots\/(?<id>[^/]+)\/avatar$/, async (_req, res, { params, query }) => {
  const bot = await getBot(params.id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);

  const found = await findAvatarFile(bot.id);
  if (!found) {
    return errorResponse(res, 404, 'AVATAR_NOT_FOUND', `bot "${bot.id}" has no avatar image`);
  }

  const data = await fsp.readFile(found.file);
  // Cacheability is the client's call: with ?v=<anything> the URL is effectively
  // content-addressed, so it can be cached for a year; without one it has to be
  // revalidated every time.
  const immutable = query.has('v');
  res.writeHead(200, {
    'content-type': avatarMimeForExt(found.ext),
    'content-length': data.length,
    'cache-control': immutable ? 'private, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(data);
  return undefined;
});

route('GET', /^\/api\/bots\/(?<id>[^/]+)\/memory$/, async (_req, _res, { params }) => {
  const bot = await getBot(params.id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);
  const snapshot = await memory.memorySnapshot(bot.id);
  return {
    botId: bot.id,
    memoryFile: relativeToRoot(memory.memoryFileFor(bot.id)),
    sharedFile: relativeToRoot(memory.memoryFileFor('shared')),
    memory: snapshot.memory,
    shared: snapshot.shared,
    entries: snapshot.entries.map((e) => ({ text: e.text, when: e.ts ? new Date(e.ts).toISOString() : null })),
  };
});

route('GET', /^\/api\/bots\/(?<id>[^/]+)$/, async (_req, _res, { params }) => {
  const bot = await getBot(params.id);
  if (!bot) throw httpError(404, 'BOT_NOT_FOUND', `no bot with id "${params.id}"`);
  return { bot: publicBot(bot) };
});

// --- groups ----------------------------------------------------------------
//
// Contract (the UI codes against these shapes; do not rename fields):
//   GET    /api/groups                [{...group, members:[{id,name,role,avatar}], preview}]
//   POST   /api/groups                {name, members:[ids], coordinatorId?} -> {group}
//   GET    /api/groups/:id            -> {group}
//   PATCH  /api/groups/:id            {name?, members?, coordinatorId?} -> {group}
//   DELETE /api/groups/:id            -> {ok:true, id, deleted:true}
//   GET    /api/groups/:id/messages   [{id, ts, kind:'user'|'assistant'|'tool'|'status', from, text?, name?, status?}]
//   POST   /api/groups/:id/message    {text} -> {turnId}   (the coordinator runs; results go over SSE)
//
// Members are stored as bot ids but every response projects them to objects, so
// the UI never has to join the roster itself.

async function botsById() {
  return new Map((await listBots()).map((bot) => [bot.id, bot]));
}

/** Resolve a bot reference (id or display name) to an id, or null. */
async function resolveBotRef(ref, bots = null) {
  const key = String(ref ?? '').trim().toLowerCase();
  if (!key) return null;
  const list = bots || (await listBots());
  const bot = list.find((b) => b.id.toLowerCase() === key || b.name.toLowerCase() === key);
  return bot ? bot.id : null;
}

/** Resolve POST/PATCH members. Unknown references are a 400, not silently dropped. */
async function resolveMemberIds(input, bots, peers = null, known = {}) {
  const list = bots || (await listBots());
  const ids = [];
  const unknown = [];
  // ids.remotes: what is known of the members on other machines ("botId@machine").
  ids.remotes = {};
  for (const ref of groups.normalizeMemberIds(input)) {
    const id = isRemoteMember(ref) ? null : await resolveBotRef(ref, list);
    // Already a member from another machine: stays, also while that machine is off.
    const far = id ? null : (known[ref] ? { id: ref, info: known[ref] } : await resolveRemoteMember(peers, ref));
    if (id) { if (!ids.includes(id)) ids.push(id); }
    else if (far) { if (!ids.includes(far.id)) ids.push(far.id); ids.remotes[far.id] = far.info; }
    else unknown.push(ref);
  }
  if (unknown.length) {
    throw httpError(400, 'GROUP_UNKNOWN_MEMBER', `no bot matches: ${unknown.join(', ')}`);
  }
  return ids;
}

/** A group's members as the chat and the runtime need them: local bots, and the ones on other machines. */
function groupMemberList(group, byId) {
  const taken = new Set(group.members.map((id) => byId.get(id)?.name).filter(Boolean));
  return group.members.map((id) => {
    const bot = byId.get(id);
    if (bot) return { id, name: bot.name, role: bot.role, avatar: bot.avatar, tools: bot.tools || [] };
    const far = group.remotes?.[id];
    if (!far) return null;
    // Two members of the same name: the far one says where it is.
    const name = taken.has(far.name) ? `${far.name}@${far.machine}` : far.name;
    taken.add(name);
    return { id, name, role: far.role, machine: far.machine, remote: { machine: far.machine, botId: far.botId } };
  }).filter(Boolean);
}

async function publicGroup(group, bots) {
  const byId = bots instanceof Map ? bots : await botsById();
  return {
    id: group.id,
    name: group.name,
    members: groupMemberList(group, byId).map(({ remote, ...m }) => m),
    coordinatorId: group.coordinatorId,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    preview: await groups.lastGroupPreview(group.id),
  };
}

route('GET', /^\/api\/groups$/, async () => {
  const [all, byId] = await Promise.all([groups.listGroups(), botsById()]);
  return Promise.all(all.map((group) => publicGroup(group, byId)));
});

route('POST', /^\/api\/groups$/, async (_req, _res, { body, state }) => {
  // Size check before name resolution: "too few members" is the useful answer
  // for a one-member request, even when that one reference is also unknown.
  groups.assertMemberCount(groups.normalizeMemberIds(body?.members));

  const bots = await listBots();
  const memberIds = await resolveMemberIds(body?.members, bots, state.peers);

  let coordinatorId;
  if (body?.coordinatorId !== undefined && String(body.coordinatorId ?? '').trim() !== '') {
    coordinatorId = await resolveBotRef(body.coordinatorId, bots);
    if (!coordinatorId) {
      throw httpError(400, 'GROUP_UNKNOWN_MEMBER', `no bot matches "${body.coordinatorId}"`);
    }
  }

  const group = await groups.createGroup({ name: body?.name, members: memberIds, coordinatorId, remotes: memberIds.remotes });
  state.bus.emit({ type: 'roster.changed', scope: 'groups', action: 'create', groupId: group.id });
  // Members introduce themselves (job, progress, next step) right away.
  state.runtime.kickoffGroup(group.id).catch((err) => console.error('[group] kickoff failed:', err.message));
  return { group: await publicGroup(group, bots) };
});

//   GET /api/groups/:id/working -> {working: [{botId, name, tool, steps, since}]}   (1.5.69)
// Which members are at work right now, wherever the turn runs: a hand-off is done in the member's own chat,
// so the group's stream never heard of it and the group looked idle until the result came (11-25).
route('GET', /^\/api\/groups\/(?<id>[^/]+)\/working$/, async (_req, _res, { params, state }) => {
  const group = await groups.getGroup(params.id);
  if (!group) throw httpError(404, 'GROUP_NOT_FOUND', `no group with id "${params.id}"`);
  const ids = new Set((group.members || []).map((m) => (typeof m === 'string' ? m : m?.id)).filter(Boolean));
  const names = new Map((await listBots()).map((b) => [b.id, b.name]));
  return { working: groupWorking(state.runtime.active, ids, names) };
});

route('GET', /^\/api\/groups\/(?<id>[^/]+)\/messages$/, async (_req, _res, { params, query }) => {
  const group = await groups.getGroup(params.id);
  if (!group) throw httpError(404, 'GROUP_NOT_FOUND', `no group with id "${params.id}"`);
  const limit = Math.min(Number(query.get('limit')) || 200, CHAT_LINES_MAX);
  // Lines of the conversation, not records: a member's long task does not push them out (1.5.68).
  const messages = chatWindow(await groups.readGroupMessages(group.id, { limit: 0 }), limit);
  // A member deleted since keeps its name in the history (1.5.41), not its id.
  const live = new Set((await listBots()).map((b) => b.id));
  const gone = await deletedBotNames();
  return messages.map((m) => {
    const out = groups.publicGroupMessage(m);
    if (!out.name && out.from && out.from !== 'user' && !live.has(out.from) && gone[out.from]) out.name = gone[out.from];
    return out;
  });
});

//   GET /api/groups/:id/plans/:planId -> {plan}   a task board (the group card shows it)
route('GET', /^\/api\/groups\/(?<id>[^/]+)\/plans\/(?<planId>[\w-]+)$/, async (_req, _res, { params, state }) => {
  const live = await state.runtime.groupPlan?.(params.id);
  const plan = live?.id === params.planId ? live : await loadPlan(params.planId);
  if (!plan || plan.groupId !== params.id) throw httpError(404, 'PLAN_NOT_FOUND', 'no such task board');
  return { plan };
});

//   GET /api/bots/:id/plans/:planId -> {plan}   a bot's task (the checklist card in its chat)
route('GET', /^\/api\/bots\/(?<id>[^/]+)\/plans\/(?<planId>[\w-]+)$/, async (_req, _res, { params, state }) => {
  const live = state.runtime.tasks?.get(params.id);
  const plan = live?.id === params.planId ? live : await loadPlan(params.planId);
  if (!plan || plan.kind !== 'task' || plan.botId !== params.id) throw httpError(404, 'PLAN_NOT_FOUND', 'no such task');
  return { plan };
});

//   GET /api/peers/:machine/bots/:id/plans/:planId -> {plan}   a task moved to that
//   machine, as it is there now (the "已搬走" card here shows its live progress, 1.2.168)
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/plans\/(?<planId>[\w-]+)$/, async (_req, _res, { params, state }) => {
  const peer = state.peers.find(params.machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', `no machine called "${params.machine}"`);
  try {
    return await state.peers.json(peer, 'GET', `/api/bots/${encodeURIComponent(params.id)}/plans/${encodeURIComponent(params.planId)}`, { timeoutMs: 10000 });
  } catch (err) {
    throw httpError(502, err.code || 'PEER_ERROR', err.message);
  }
});

route('POST', /^\/api\/groups\/(?<id>[^/]+)\/message$/, async (_req, _res, { params, body, state }) => {
  const group = await groups.getGroup(params.id);
  if (!group) throw httpError(404, 'GROUP_NOT_FOUND', `no group with id "${params.id}"`);

  const text = withAttachments(String(body?.text ?? '').trim(), await checkAttachments(state, body?.attachments));
  if (!text) throw httpError(400, 'EMPTY_MESSAGE', 'text is required');
  if (text.length > 20000) throw httpError(400, 'MESSAGE_TOO_LONG', 'text is limited to 20000 characters');

  // A group can be left in a state it cannot run in (a member was deleted). Say
  // so plainly instead of failing inside the turn.
  const blocker = groups.groupRunBlocker(group);
  if (blocker) throw httpError(blocker.status, blocker.code, blocker.message);

  const bots = await listBots();
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const coordinator = byId.get(group.coordinatorId);
  if (!coordinator) throw httpError(409, 'GROUP_NO_COORDINATOR', `"${group.name}" has no coordinator bot`);
  const members = groupMemberList(group, byId).map(({ avatar, ...m }) => m);

  // Answer immediately with the turn id; the turn streams over SSE and its
  // transcript lands in data/groups/<id>.jsonl.
  const turnId = uid('turn');
  // A task on the group's board asked the human something: this is the answer.
  if (await state.runtime.answerBoard?.({ id: group.id, name: group.name, coordinatorId: group.coordinatorId, members }, text)) return { turnId, board: true };
  // Someone in the group is still working on the last message: they answer
  // now, and the message reaches their running turn (as in a 1:1 chat).
  // Someone in the group is still working on the last message: they answer
  // in passing, unless the human @mentions a member who is free (it answers now).
  // 1.5.64: while its board runs, the coordinator hears it; several in a row start one turn.
  const routed = await state.runtime.routeGroupMessage({
    group: { id: group.id, name: group.name, coordinatorId: group.coordinatorId, members },
    text,
    turnId,
    fromHuman: true,
    files: Array.isArray(body?.attachments) && body.attachments.length > 0,
  });
  return { turnId: routed?.turnId || turnId, ...(routed?.aside ? { aside: true } : {}), ...(routed?.folded ? { folded: true } : {}), ...(routed?.plan ? { plan: true } : {}) };
});

route('PATCH', /^\/api\/groups\/(?<id>[^/]+)$/, async (_req, _res, { params, body, state }) => {
  const current = await groups.getGroup(params.id);
  if (!current) throw httpError(404, 'GROUP_NOT_FOUND', `no group with id "${params.id}"`);

  const bots = await listBots();
  const patch = {};
  if (body?.name !== undefined) patch.name = body.name;
  if (body?.members !== undefined) {
    groups.assertMemberCount(groups.normalizeMemberIds(body.members));
    patch.members = await resolveMemberIds(body.members, bots, state.peers, current.remotes || {});
    patch.remotes = patch.members.remotes;
  }
  if (body?.coordinatorId !== undefined) {
    const coordinatorId = await resolveBotRef(body.coordinatorId, bots);
    if (!coordinatorId) {
      throw httpError(400, 'GROUP_UNKNOWN_MEMBER', `no bot matches "${body.coordinatorId}"`);
    }
    patch.coordinatorId = coordinatorId;
  }

  const updated = await groups.updateGroup(current.id, patch);
  state.bus.emit({ type: 'roster.changed', scope: 'groups', action: 'update', groupId: updated.id });
  return { group: await publicGroup(updated, bots) };
});

route('DELETE', /^\/api\/groups\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  const removed = await groups.deleteGroup(params.id);
  state.bus.emit({ type: 'roster.changed', scope: 'groups', action: 'delete', groupId: params.id });
  return { ok: true, id: removed.id, deleted: true, name: removed.name };
});

route('GET', /^\/api\/groups\/(?<id>[^/]+)$/, async (_req, _res, { params }) => {
  const group = await groups.getGroup(params.id);
  if (!group) throw httpError(404, 'GROUP_NOT_FOUND', `no group with id "${params.id}"`);
  return { group: await publicGroup(group) };
});

// --- computer (watch and manage the hub box) --------------------------------

const SHOT_FILE = () => path.join(P.dataDir, 'screen.png');

route('GET', /^\/api\/computer$/, async (req, _res, { state, query }) => {
  const shot = fs.existsSync(SHOT_FILE()) ? SHOT_FILE() : null;
  const snap = await computerSnapshot({ screenshotPath: shot });

  // Bot-scoped desktops: when ?botId= is given and that bot has its own X
  // display, the viewer must show THAT desktop, not the machine's shared one.
  let botId = String(query?.get?.('botId') || '').trim();
  if (!botId && desktopSupport().available && state.config?.primaryBotId) {
    botId = state.config.primaryBotId;
  }
  let perBot = null;
  if (botId) {
    try {
      perBot = desktopInfo(botId);
      if (!perBot.running && desktopSupport().available) perBot = await ensureDesktop(botId);
    } catch (err) {
      perBot = { botId, running: false, error: err.message };
    }
    if (perBot?.url) {
      snap.desktop = { url: perBot.url, botId, perBot: true, display: perBot.display, mode: perBot.mode || 'full' };
    }
    snap.perBotDesktop = { ...perBot, support: desktopSupport() };
  }
  // A fresh Linux machine installs its desktop and browser in the background
  // after the Hub is up (setup-linux.sh); say how far that is.
  const setup = readJsonSync(path.join(P.dataDir, 'desktop-setup.json'), null);
  // Elapsed time is worked out here, on this machine's own clock: a restored
  // VM snapshot can be days off, and the viewer's clock is not this one.
  if (setup?.state && setup.state !== 'done') {
    // Prefer the install script's own count of seconds (a restored VM often
    // sets its clock mid-install), plus the time since it last wrote.
    let elapsedSec = null;
    if (Number.isFinite(setup.elapsed)) {
      let since = 0;
      try { since = (Date.now() - fs.statSync(path.join(P.dataDir, 'desktop-setup.json')).mtimeMs) / 1000; } catch { /* none */ }
      elapsedSec = Math.round(setup.elapsed + (since > 0 && since < 3600 ? since : 0));
    } else {
      const started = Date.parse(setup.startedAt || '');
      const s = Number.isFinite(started) ? Math.round((Date.now() - started) / 1000) : NaN;
      elapsedSec = s >= 0 && s < 6 * 3600 ? s : null; // nonsense after a clock jump: say nothing
    }
    snap.desktopSetup = { state: setup.state, detail: setup.detail || '', startedAt: setup.startedAt || null, elapsedSec };
  }
  // noVNC asks for the VNC password every single time, which is unbearable when
  // the viewer opens in a panel. Hand it the password once via the URL.
  // Source: DESK_VNC_PASSWORD, or data/vnc.json written by the installer.
  let vncPass = process.env.DESK_VNC_PASSWORD || '';
  if (!vncPass) {
    try {
      vncPass = JSON.parse(fs.readFileSync(path.join(P.dataDir, 'vnc.json'), 'utf8')).password || '';
    } catch { /* not configured */ }
  }
  if (vncPass && snap.desktop?.url && !snap.desktop.perBot) {
    snap.desktop.url += `&password=${encodeURIComponent(vncPass)}`;
    snap.desktop.hasPassword = true;
  }
  let browser = null;
  try {
    const { getBrowserManager, browserSupport } = await import('./browser.mjs');
    const manager = getBrowserManager();
    const support = browserSupport();
    browser = {
      supported: support.supported,
      transport: support.transport || null,
      running: Boolean(manager?.isRunning?.()),
      pid: manager?.pid || null,
      url: manager?.currentUrl || null,
    };
  } catch (err) {
    browser = { supported: false, error: err.message };
  }
  return { ...snap, browser, server: { version: VERSION, port: state.port, host: state.host } };
});

route('GET', /^\/api\/computer\/screenshot$/, async (_req, res) => {
  const target = SHOT_FILE();
  const shot = await captureScreen(target);
  if (!shot.ok) {
    res.writeHead(501, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: { code: 'SCREENSHOT_UNAVAILABLE', message: shot.reason } }));
    return;
  }
  const buf = await fsp.readFile(target);
  res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'content-length': buf.length });
  res.end(buf);
});

// --- workspace location ----------------------------------------------------
// The bots' shared folder can live anywhere the human likes (another drive,
// a synced folder). Read once at start (store.mjs), so a change restarts the
// hub the way an update does; files already there are not moved.
//   GET /api/workspace -> {path, defaultPath, custom}
//   PUT /api/workspace {path} ('' = back to the default) -> {ok, path, restarting}

route('GET', /^\/api\/workspace$/, async (_req, _res, { state }) => {
  const { DEFAULT_WORKSPACE_DIR } = await import('./store.mjs');
  return { path: state.workspaceDir, defaultPath: DEFAULT_WORKSPACE_DIR, custom: path.resolve(state.workspaceDir) !== path.resolve(DEFAULT_WORKSPACE_DIR) };
});
route('PUT', /^\/api\/workspace$/, async (_req, _res, { body, state }) => {
  const { DEFAULT_WORKSPACE_DIR, WORKSPACE_FILE } = await import('./store.mjs');
  const raw = String(body?.path ?? '').trim();
  const target = raw ? checkWorkspacePath(raw, { dataDir: P.dataDir }) : { ok: true, path: DEFAULT_WORKSPACE_DIR };
  if (!target.ok) throw httpError(400, 'BAD_WORKSPACE', target.error);
  if (state.runtime.activeTurns().length) throw httpError(409, 'WORKSPACE_BUSY', '有助手正在干活，等它做完再换工作区');
  // It must exist (or be made) and take a file.
  try {
    fs.mkdirSync(target.path, { recursive: true });
    const probe = path.join(target.path, `.lamplit-write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (err) {
    throw httpError(400, 'WORKSPACE_NOT_WRITABLE', `这个文件夹建不了或写不进去：${err.message}`);
  }
  if (raw) writeJsonSyncAtomic(WORKSPACE_FILE, { path: target.path, updatedAt: nowIso() });
  else { try { fs.unlinkSync(WORKSPACE_FILE); } catch { /* already default */ } noteNow(WORKSPACE_FILE); }
  const same = path.resolve(target.path) === path.resolve(state.workspaceDir);
  if (!same && process.env.ASSIST_UPDATE_NO_EXIT !== '1') setTimeout(() => process.exit(0), 800).unref?.();
  return { ok: true, path: target.path, restarting: !same };
});

// --- the Windows screen's password (1.5.53, security review N2) -----------------
// TightVNC on 127.0.0.1:5900 had no password: a bot's own command on the machine
// is loopback too. Now it has one (localvnc.mjs secureTightVnc), the hub signs in
// for the page (wsbridge.mjs), and 体检 says when a screen still has none.
//   POST /api/desktop/secure-vnc -> {state, reason?}   (the human: 体检's 「设好密码」)

const SCREEN_VNC_PORT = Number(process.env.DESK_VNC_PORT) || 5900;
/** How this machine's screen is protected: 'secured' | 'open' | 'wrong' | 'failed' | 'down' | 'unknown'. */
const vncGuard = { state: 'unknown', reason: '' };

async function vncSecretHere() {
  const { readVncSecret } = await import('./localvnc.mjs');
  return readVncSecret(P.dataDir, { key: masterKey() });
}

async function refreshVncGuard() {
  if (process.platform !== 'win32' && !process.env.DESK_VNC_PORT) return vncGuard;
  const { checkVncAuth, vncListenerTrusted } = await import('./localvnc.mjs');
  const secret = await vncSecretHere();
  // 1.5.54: a password answer goes only to TightVNC itself, never to a program that took the port.
  const who = vncListenerTrusted(SCREEN_VNC_PORT, { root: P.root });
  if (who !== 'trusted') { vncGuard.state = who === 'down' ? 'down' : 'squatted'; return vncGuard; }
  const seen = await checkVncAuth(SCREEN_VNC_PORT, secret?.password || '');
  // No password of Lamplit's, and TightVNC asks for one: the human set their own (kept; the page asks for it).
  vncGuard.state = seen === 'ok' ? 'secured' : !secret && seen === 'wrong' ? 'own' : seen;
  if (seen === 'ok') vncGuard.reason = '';
  return vncGuard;
}

/**
 * Give this machine's TightVNC its passwords. elevate: ask Windows for
 * administrator rights (the UAC prompt is the human's yes) when the service
 * needs them and this hub has none; the values go through a file in the data
 * folder (the bots' account cannot read it), gone afterwards.
 */
async function secureVncHere({ elevate = false } = {}) {
  const VNC = await import('./localvnc.mjs');
  const service = VNC.hasVncService();
  const admin = process.platform === 'win32' ? await isElevated().catch(() => false) : false;
  let options = {};
  if (service && !admin) {
    if (!elevate) return { state: 'failed', reason: '要管理员权限才能给 TightVNC 服务设密码' };
    const runPs = (script, env) => {
      const file = path.join(P.dataDir, `vnc-secure-${crypto.randomBytes(6).toString('hex')}.ps1`);
      const done = `${file}.done`;
      const quote = (v) => `'${String(v).replace(/'/g, "''")}'`;
      const body = [...Object.entries(env).map(([k, v]) => `$env:${k} = ${quote(v)}`), `$out = & { ${script} }`, 'Restart-Service tvnserver -Force', `Set-Content -LiteralPath ${quote(done)} -Value ($out -join ' ')`].join('\r\n');
      try {
        fs.writeFileSync(file, body, { mode: 0o600 });
        // Windows' own PowerShell by its full path, for both the asking and the elevated copy (1.5.54, review L7).
        const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', "try { $p = Start-Process $env:DESK_PS -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',$env:DESK_VNC_FILE; exit $p.ExitCode } catch { exit 5 }"], { windowsHide: true, timeout: 180000, env: { ...process.env, DESK_VNC_FILE: file, DESK_PS: powershell } });
        return fs.existsSync(done) ? fs.readFileSync(done, 'utf8') : '';
      } finally {
        for (const f of [file, done]) { try { fs.unlinkSync(f); } catch { /* gone */ } }
      }
    };
    options = { runPs, restart: async () => {} };
  }
  const r = await VNC.secureTightVnc({ dataDir: P.dataDir, service, key: masterKey(), port: SCREEN_VNC_PORT, root: P.root, ...options });
  if (r.state !== 'secured') vncGuard.reason = r.reason || '';
  await refreshVncGuard();
  return { state: vncGuard.state, ...(vncGuard.reason ? { reason: vncGuard.reason } : {}) };
}

route('POST', /^\/api\/desktop\/secure-vnc$/, async (req, _res, { body }) => {
  if (process.platform !== 'win32' && !process.env.DESK_VNC_PORT) throw httpError(400, 'NOT_WINDOWS', '只有 Windows 机器的屏幕用 TightVNC');
  // UAC appears on the screen of this computer: only its own app may ask for it.
  const here = !req.viaPublic && isLoopbackAddress(clientIp(req));
  // The human's own TightVNC password is replaced only when they said so (1.5.54).
  if ((await refreshVncGuard()).state === 'own' && body?.replace !== true) throw httpError(409, 'VNC_OWN_PASSWORD', 'TightVNC 有你自己设的密码：要换成 Lamplit 管的随机密码，请确认（会换掉你现在的密码）');
  const r = await secureVncHere({ elevate: here });
  await audit({ kind: 'desktop.vnc.secured', state: r.state }).catch(() => {});
  return r;
});

/** The checkup line for this machine's screen password (Windows), or null. */
function vncCheckupItem() {
  if (process.platform !== 'win32' && !process.env.DESK_VNC_PORT) return null;
  const fix = { kind: 'vnc', label: '设好密码' };
  if (vncGuard.state === 'secured') return checkupItem('vnc', '屏幕密码', 'ok', '这台电脑的屏幕有密码：只有经过 Lamplit 才能看和操作，助手自己的命令连不上。');
  if (vncGuard.state === 'open') return checkupItem('vnc', '屏幕密码', 'warn', '这台电脑的屏幕服务（TightVNC）没有密码：助手在这台电脑上跑的命令能直接看到并操作桌面。点「设好密码」，Lamplit 给它设一个随机密码，以后看屏幕时由 Lamplit 替你输入。', fix);
  if (vncGuard.state === 'wrong') return checkupItem('vnc', '屏幕密码', 'warn', '屏幕服务的密码和 Lamplit 记的不一样，看屏幕可能会要你输密码。点「设好密码」重新设一次。', fix);
  if (vncGuard.state === 'failed') return checkupItem('vnc', '屏幕密码', 'warn', `没能给屏幕服务设密码${vncGuard.reason ? `（${vncGuard.reason}）` : ''}。点「设好密码」再试一次。`, fix);
  // 1.5.54: the human's own TightVNC password stays; a program in the screen's port is said, never signed in to.
  if (vncGuard.state === 'own') return checkupItem('vnc', '屏幕密码', 'ok', 'TightVNC 用的是你自己设的密码，看屏幕时会问你。想让 Lamplit 替你输入，可以换成 Lamplit 管的随机密码（会换掉你现在的密码）。', { kind: 'vnc', label: '换成 Lamplit 的密码', replace: true });
  if (vncGuard.state === 'squatted') return checkupItem('vnc', '屏幕密码', 'bad', '屏幕的端口（5900）被一个不是 TightVNC 的程序占着：Lamplit 不会把密码交给它，所以暂时看不到屏幕。重启电脑或 TightVNC 后再体检；如果还这样，看看是哪个程序占了 5900。');
  return null;
}

// --- backup and restore (1.5.54) ---------------------------------------------
// One file with everything this machine knows, locked with a password the
// human sets; restored here or on another computer (keys sealed again there).
// Every route is the human's (auth.mjs default-deny; none is on OPEN_ROUTES). See src/backup.mjs.
//   GET  /api/backup -> {machine, lastBackup, lastRestore, schedule, workspace, notIncluded, peers, defaultFolder}
//   POST /api/backup {password, includeWorkspace, to?} -> the file (a download), or {ok, file, bytes} (to: the desktop app's save dialog)
//   POST /api/backup/schedule {enabled, folder, keep, everyHours, includeWorkspace, password?} -> {schedule}
//   POST /api/backup/schedule/run -> {ok, file, bytes, removed}   「现在备份一次」
//   POST /api/restore/upload (the file, application/octet-stream) -> {uploadId, backup}
//   POST /api/restore/peek {from} -> {backup}                        (a path from the desktop app's open dialog)
//   POST /api/restore/inspect {uploadId|from, password} -> {id, backup, contents, current, notIncluded}
//   POST /api/restore/apply {id, mode: replace|merge, includeWorkspace, confirm: true} -> {ok, preBackup, restarting}
//   POST /api/restore/cancel {id} -> {ok}
//   POST /api/peers/:m/backup {password, includeWorkspace} -> that machine's own backup, through its link

let backupBusy = false;
async function oneBackupAtATime(fn) {
  if (backupBusy) throw httpError(409, 'BACKUP_BUSY', '正在做另一个备份或恢复，等它做完再试');
  backupBusy = true;
  try { return await fn(); } finally { backupBusy = false; }
}
function publicSchedule(st, hasPassword) {
  const s = st.schedule || {};
  return { enabled: Boolean(s.enabled), folder: s.folder || '', keep: s.keep || 7, everyHours: s.everyHours || 24, includeWorkspace: Boolean(s.includeWorkspace), hasPassword, lastAuto: s.lastAuto || null };
}
const restoreSource = (body) => {
  const up = backupModule.uploadFile(body?.uploadId);
  if (up) return up;
  const from = String(body?.from || '').trim();
  if (from && path.isAbsolute(from)) return path.resolve(from);
  throw httpError(400, 'BACKUP_NO_FILE', body?.uploadId ? '上传的备份已经不在了，重新选一次文件' : '先选一个备份文件');
};
function sendBackupFile(res, file, name, bytes) {
  res.writeHead(200, withSecurityHeaders(res.req, {
    'content-type': 'application/octet-stream',
    'content-length': bytes,
    'content-disposition': `attachment; filename="lamplit-backup${backupModule.BACKUP_EXT}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'cache-control': 'no-store',
  }));
  return pipelineAsync(fs.createReadStream(file), res);
}
const pipelineAsync = (...s) => import('node:stream/promises').then((m) => m.pipeline(...s));

route('GET', /^\/api\/backup$/, async (_req, _res, { state, query }) => {
  const st = await backupModule.loadState();
  // ?brief=1: what the page asks at every start (did a restore just happen?) - no walk through the workspace.
  if (query.get('brief') === '1') return { lastBackup: st.lastBackup || null, lastRestore: st.lastRestore || null };
  return {
    format: backupModule.BACKUP_FORMAT,
    machine: selfMachineName(),
    lastBackup: st.lastBackup || null,
    lastRestore: st.lastRestore || null,
    schedule: publicSchedule(st, Boolean(await backupModule.keptKeys())),
    workspace: await backupModule.workspaceSize(),
    notIncluded: backupModule.NOT_INCLUDED,
    peers: state.peers.list().map((p) => p.name),
    defaultFolder: backupModule.defaultBackupDir(),
  };
});

route('POST', /^\/api\/backup$/, async (_req, res, { body }) => {
  const keys = await backupModule.newKeys(body?.password);
  return oneBackupAtATime(async () => {
    const machine = selfMachineName();
    const workspace = Boolean(body?.includeWorkspace);
    const name = `${backupModule.manualName(machine)}${backupModule.BACKUP_EXT}`;
    const note = async (out, file) => {
      await backupModule.saveState({ lastBackup: { at: nowIso(), bytes: out.bytes, kind: 'manual', file, workspace } });
      await audit({ kind: 'backup.create', workspace, bytes: out.bytes, counts: out.counts, toFile: Boolean(file) });
    };
    if (body?.to) {
      const to = backupModule.checkSavePath(body.to);
      const out = await backupModule.writeBackup({ to, keys, workspace, kind: 'manual', appVersion: VERSION, machine });
      await note(out, out.file);
      return { ok: true, file: out.file, bytes: out.bytes, counts: out.counts, warnings: out.warnings.slice(0, 20) };
    }
    const { file: tmp } = await backupModule.uploadTarget();
    try {
      const out = await backupModule.writeBackup({ to: tmp, keys, workspace, kind: 'manual', appVersion: VERSION, machine });
      await note(out, '');
      await sendBackupFile(res, tmp, name, out.bytes);
    } finally {
      await fsp.rm(tmp, { force: true }).catch(() => {});
    }
    return undefined;
  });
});

route('POST', /^\/api\/backup\/schedule$/, async (_req, _res, { body }) => {
  const st = await backupModule.loadState();
  const prev = st.schedule || {};
  if (!body?.enabled) {
    await backupModule.forgetKeys();
    const next = await backupModule.saveState({ schedule: { ...prev, enabled: false } });
    await audit({ kind: 'backup.schedule', enabled: false });
    return { schedule: publicSchedule(next, false) };
  }
  const folder = backupModule.checkFolder(body.folder);
  let hasKey = Boolean(await backupModule.keptKeys());
  if (body.password) {
    await backupModule.keepKeys(await backupModule.newKeys(body.password));
    hasKey = true;
  }
  if (!hasKey) throw httpError(400, 'BACKUP_PASSWORD_REQUIRED', '自动备份也要设一个密码（恢复时用）。');
  const keep = Math.max(1, Math.min(100, Math.round(Number(body.keep) || 7)));
  const everyHours = Math.max(1, Math.min(24 * 30, Math.round(Number(body.everyHours) || 24)));
  const next = await backupModule.saveState({ schedule: { ...prev, enabled: true, folder, keep, everyHours, includeWorkspace: Boolean(body.includeWorkspace) } });
  await audit({ kind: 'backup.schedule', enabled: true, keep, everyHours, includeWorkspace: Boolean(body.includeWorkspace) });
  return { schedule: publicSchedule(next, true) };
});

route('POST', /^\/api\/backup\/schedule\/run$/, async () => oneBackupAtATime(async () => {
  const out = await backupModule.runAutoBackup({ appVersion: VERSION, machine: selfMachineName() });
  await audit({ kind: 'backup.create', auto: true, bytes: out.bytes });
  return out;
}));

route('POST', /^\/api\/restore\/upload$/, async (req) => {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/octet-stream') {
    req.resume();
    throw httpError(415, 'FILE_REQUIRED', 'send the backup file as application/octet-stream');
  }
  const { id, file } = await backupModule.uploadTarget();
  try {
    await pipelineAsync(req, fs.createWriteStream(file));
    const { header } = await backupModule.readHeader(file);
    return { uploadId: id, backup: backupModule.summary(header) };
  } catch (err) {
    await fsp.rm(file, { force: true }).catch(() => {});
    throw err;
  }
}, { rawBody: true });

route('POST', /^\/api\/restore\/peek$/, async (_req, _res, { body }) => {
  const { header } = await backupModule.readHeader(restoreSource(body));
  return { backup: backupModule.summary(header) };
});

route('POST', /^\/api\/restore\/inspect$/, async (_req, _res, { body }) => oneBackupAtATime(async () => {
  const file = restoreSource(body);
  const out = await backupModule.inspect(file, body?.password);
  // Staged and checked: an upload is not needed any more.
  if (backupModule.uploadFile(body?.uploadId)) await fsp.rm(file, { force: true }).catch(() => {});
  return out;
}));

route('POST', /^\/api\/restore\/cancel$/, async (_req, _res, { body }) => backupModule.cancel(String(body?.id || '')));

route('POST', /^\/api\/restore\/apply$/, async (_req, _res, { body, state }) => {
  if (body?.confirm !== true) throw httpError(400, 'RESTORE_CONFIRM_REQUIRED', '恢复会改掉这台现在的数据，要你确认一次');
  if (!['replace', 'merge'].includes(body?.mode)) throw httpError(400, 'RESTORE_BAD_MODE', '选「换成备份里的」还是「合并」');
  if (state.runtime.activeTurns().length) throw httpError(409, 'RESTORE_BUSY', '有助手正在干活，等它做完（或者先停下）再恢复');
  return oneBackupAtATime(async () => {
    const out = await backupModule.prepareApply(String(body.id || ''), { mode: body.mode, workspace: Boolean(body.includeWorkspace), appVersion: VERSION, machine: selfMachineName() });
    await audit({ kind: 'backup.restore', mode: body.mode, workspace: Boolean(body.includeWorkspace) });
    // Put in place at the next start, before anything is loaded; the desktop app
    // (or systemd on a server) starts the hub again, like after an update.
    const restarting = process.env.ASSIST_UPDATE_NO_EXIT !== '1';
    if (restarting) setTimeout(() => process.exit(0), 800).unref?.();
    return { ok: true, ...out, restarting };
  });
});

// Another machine backs itself up; the file comes here through its link (the human only).
route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/backup$/, async (req, res, { params, body, state }) => {
  backupModule.checkPassword(body?.password);
  const peer = remoteMachine(req, state, params.machine);
  let far;
  try {
    far = await state.peers.call(peer, 'POST', '/api/backup', { body: { password: body.password, includeWorkspace: Boolean(body.includeWorkspace) }, headers: { [VIA_HEADER]: '1' }, timeoutMs: 60 * 60 * 1000 });
  } catch (err) { throw peerFailure(err, peer); }
  if (!far.ok || !/octet-stream/.test(far.headers.get('content-type') || '')) {
    const data = await far.json().catch(() => ({}));
    if (far.status === 404) throw httpError(409, 'PEER_TOO_OLD', `「${peer.name}」上的 Lamplit 还不会备份：先把它更新到最新版`);
    throw httpError(far.status >= 400 && far.status < 500 ? far.status : 502, data?.error?.code || 'PEER_ERROR', data?.error?.message || `「${peer.name}」没做成备份`);
  }
  const name = `${backupModule.manualName(peer.name)}${backupModule.BACKUP_EXT}`;
  res.writeHead(200, withSecurityHeaders(req, {
    'content-type': 'application/octet-stream',
    ...(far.headers.get('content-length') ? { 'content-length': far.headers.get('content-length') } : {}),
    'content-disposition': `attachment; filename="lamplit-backup${backupModule.BACKUP_EXT}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'cache-control': 'no-store',
  }));
  await pipelineAsync(Readable.fromWeb(far.body), res);
  await audit({ kind: 'backup.peer', machine: peer.name });
  return undefined;
});

// --- policy ----------------------------------------------------------------

//   GET /api/policy -> {mode, level, autoApproveAll, builtinDeny:n, extraDeny:[{id,text}]}
//   PUT /api/policy {level?} | {addDeny: "git push"} | {removeDeny: id} | {autoApproveAll} (older clients)

function publicPolicy(policy) {
  const eff = effectivePolicy(policy);
  return {
    mode: eff.mode,
    level: eff.level,
    // kept for older clients and the machine checks
    autoApproveAll: eff.autonomous,
    autoApproveMedium: Boolean(policy?.autoApproveMedium),
    builtinDeny: eff.builtinDeny.length,
    extraDeny: eff.extraDeny.map((e) => ({ id: e.id, text: e.text })),
    rules: (policy?.rules || []).map((r) => ({ id: r.id, text: r.text, action: r.action })),
    // Desktop takeover on this machine: 'control' (see and use) or 'view' (see only).
    takeover: policy?.takeover === 'view' ? 'view' : 'control',
    // Making pictures and videos (costs money): 'level' follows the approval level, 'ask' always asks, 'auto' never does.
    generate: ['ask', 'auto'].includes(policy?.generate) ? policy.generate : 'level',
    denyPatterns: eff.denyPatterns.length,
    // What the bots may touch on this machine (src/boundary.mjs).
    workspace: P.workspaceDir,
    folders: (policy?.folders || []).map((f) => ({ id: f.id, path: f.path, write: Boolean(f.write) })),
    outside: policy?.outside === 'deny' ? 'deny' : 'ask',
    sudo: policy?.sudo === 'allow' ? 'allow' : 'ask',
    // The primary bot past the machine boundary (sudo, places outside the
    // workspace); the dangerous-command list still asks.
    trustPrimary: Boolean(policy?.trustPrimary),
    // After a web page, an email or the phone screen, sending out asks (1.5.2).
    // Off unless turned on (1.5.67): an unset value is off, on every machine.
    readGuard: policy?.readGuard === true,
    // Are the bots' commands in a sandbox here (1.5.3)?
    sandbox: sandboxStatus(policy),
    platform: process.platform,
  };
}

route('GET', /^\/api\/policy$/, async (_req, _res, { state }) => publicPolicy(state.config.policy));

route('PUT', /^\/api\/policy$/, async (_req, _res, { body, state }) => {
  const next = { ...(state.config.policy || {}) };
  if (body?.level !== undefined) {
    if (!APPROVAL_LEVELS.includes(body.level)) throw httpError(400, 'BAD_LEVEL', `level must be one of ${APPROVAL_LEVELS.join(', ')}`);
    next.level = body.level;
  }
  if (typeof body?.autoApproveAll === 'boolean') {
    next.level = body.autoApproveAll ? 'auto' : 'standard';
    if (effectivePolicy(next).mode === 'remote') next.remoteAutonomy = body.autoApproveAll;
    else next.autoApproveAll = body.autoApproveAll;
  }
  if (typeof body?.autoApproveMedium === 'boolean') next.autoApproveMedium = body.autoApproveMedium;
  if (body?.addDeny !== undefined) {
    const text = String(body.addDeny || '').trim().slice(0, 80);
    const pattern = phraseToPattern(text);
    if (!pattern) throw httpError(400, 'BAD_DENY', '填一个命令或词，比如 git push');
    next.extraDeny = [...(next.extraDeny || []).filter((e) => e.text !== text), { id: uid('deny'), text, pattern }];
  }
  if (body?.removeDeny !== undefined) {
    next.extraDeny = (next.extraDeny || []).filter((e) => e.id !== body.removeDeny);
  }
  if (body?.takeover !== undefined) {
    if (!['view', 'control'].includes(body.takeover)) throw httpError(400, 'BAD_TAKEOVER', "takeover must be 'view' or 'control'");
    next.takeover = body.takeover;
  }
  if (body?.generate !== undefined) {
    if (!['level', 'ask', 'auto'].includes(body.generate)) throw httpError(400, 'BAD_GENERATE', "generate must be 'level', 'ask' or 'auto'");
    next.generate = body.generate;
  }
  if (body?.addRule !== undefined) {
    const rule = normalizeRule(body.addRule);
    if (!rule) throw httpError(400, 'BAD_RULE', '写一句规则，比如「发邮件先问我」');
    if ((next.rules || []).length >= 30) throw httpError(400, 'TOO_MANY_RULES', '规则最多 30 条');
    next.rules = [...(next.rules || []).filter((r) => r.text !== rule.text), { id: uid('rule'), ...rule }];
  }
  if (body?.removeRule !== undefined) {
    next.rules = (next.rules || []).filter((r) => r.id !== body.removeRule);
  }
  if (body?.addFolder !== undefined) {
    const raw = String(body.addFolder?.path || '').trim();
    if (!raw || !path.isAbsolute(raw)) throw httpError(400, 'BAD_FOLDER', '填这台机器上的完整路径，比如 D:\\资料 或 /home/me/docs');
    const abs = path.resolve(raw);
    const st = await fsp.stat(abs).catch(() => null);
    if (!st?.isDirectory()) throw httpError(400, 'BAD_FOLDER', `这台机器上没有这个文件夹：${abs}`);
    if (abs === path.parse(abs).root) throw httpError(400, 'BAD_FOLDER', '不能开放整个磁盘的根目录');
    if ((next.folders || []).length >= 30) throw httpError(400, 'TOO_MANY_FOLDERS', '最多开放 30 个文件夹');
    next.folders = [...(next.folders || []).filter((f) => f.path !== abs), { id: uid('dir'), path: abs, write: Boolean(body.addFolder?.write) }];
  }
  if (body?.removeFolder !== undefined) {
    next.folders = (next.folders || []).filter((f) => f.id !== body.removeFolder);
  }
  if (body?.folderWrite !== undefined) {
    next.folders = (next.folders || []).map((f) => (f.id === body.folderWrite?.id ? { ...f, write: Boolean(body.folderWrite?.write) } : f));
  }
  if (body?.outside !== undefined) {
    if (!['ask', 'deny'].includes(body.outside)) throw httpError(400, 'BAD_OUTSIDE', "outside must be 'ask' or 'deny'");
    next.outside = body.outside;
  }
  if (body?.sudo !== undefined) {
    if (!['ask', 'allow'].includes(body.sudo)) throw httpError(400, 'BAD_SUDO', "sudo must be 'ask' or 'allow'");
    next.sudo = body.sudo;
  }
  if (body?.trustPrimary !== undefined) next.trustPrimary = Boolean(body.trustPrimary);
  if (body?.readGuard !== undefined) next.readGuard = Boolean(body.readGuard);
  state.config.policy = next;
  await writeAssistantConfig({ ...state.config, workspaceDir: undefined });
  // The Windows account follows the opened folders (1.5.7).
  if (body?.addFolder !== undefined || body?.removeFolder !== undefined || body?.folderWrite !== undefined) {
    syncGrants(next, { workspaceDir: state.config.workspaceDir }).catch((err) => console.error('[runner] grants:', err.message));
  }
  const change = {};
  for (const k of ['level', 'takeover', 'generate', 'addDeny', 'removeDeny', 'addRule', 'removeRule', 'autoApproveAll', 'addFolder', 'removeFolder', 'folderWrite', 'outside', 'sudo', 'trustPrimary', 'readGuard']) {
    if (body?.[k] !== undefined) change[k] = body[k];
  }
  await audit({ kind: 'policy.changed', change });
  const pub = publicPolicy(next);
  state.bus.emit({ type: 'policy.changed', autoApproveAll: pub.autoApproveAll, level: pub.level });
  state.bus.emit({ type: 'settings.changed', section: 'policy' });
  return pub;
});

//   POST /api/undo {ids:[...]} -> {results:[{id, ok, path, error}]}   put back what a bot's
//        fs_write / fs_delete changed in the workspace (1.5.8), newest first.
route('POST', /^\/api\/undo$/, async (_req, _res, { body, state }) => {
  const ids = (Array.isArray(body?.ids) ? body.ids : []).map(String).slice(0, 200);
  if (!ids.length) throw httpError(400, 'NO_CHANGES', '没有要撤销的改动');
  const results = await undoChanges(state.config.workspaceDir, ids);
  await audit({ kind: 'files.undo', count: results.filter((r) => r.ok).length, paths: results.filter((r) => r.ok).map((r) => r.path).slice(0, 20) });
  return { results };
});

//   POST /api/runner/setup -> {state}   Windows: make the lamplit-runner account (a UAC
//        prompt on this computer) and run the bots' commands as it (1.5.7). This computer only.
route('POST', /^\/api\/runner\/setup$/, async (req, _res, { state }) => {
  if (req.viaPublic || !isLoopbackHost(clientIp(req)) || req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) {
    throw httpError(403, 'LOCAL_ONLY', '只能在这台电脑上的 Lamplit 里设置（会弹出管理员确认）');
  }
  if (process.platform !== 'win32') throw httpError(400, 'NOT_WINDOWS', '只有 Windows 用单独的账户');
  setupRunner(state.config.policy || {}, { workspaceDir: state.config.workspaceDir });
  await audit({ kind: 'runner.setup' });
  return sandboxStatus(state.config.policy);
});

// --- usage / cost -----------------------------------------------------------
//
//   GET /api/usage?days=30  -> today + window totals, by bot / day / model
//   PUT /api/usage {currency?, prices?, dailyAlert?, botDailyBudget?} -> saved settings
//   (prices: {model: {in, out, cached?}}; the budget is the human's: local key, 1.5.28)
//
// Prices are per million tokens and optional: an unpriced model counts tokens
// but no money. The daily threshold is audited once per day (src/usage.mjs).

route('GET', /^\/api\/usage$/, async (_req, _res, { query }) => {
  const days = Math.min(Math.max(Number(query.get('days')) || 30, 1), 365);
  const settings = readUsageSettings();
  const all = await readUsageRecords();
  const records = recentRecords(all, days);
  const summary = summarizeUsage(records, settings);
  const today = summarizeUsage(records.filter((r) => r.day === localDay()), settings).totals;
  // The recent pace from the last 7 days with cache data (1.5.30, for the checkup's "how long the balance lasts").
  // 1.5.50: from the last 7 days whatever range the page shows (「今天」 read ¥0.03 for ¥0.98), the checkup's number.
  summary.spendRate = spendRate(recentRecords(all, 7), settings);
  // The site's prices for models it knows (offered on the cost page, saved only by the human).
  const suggested = Object.fromEntries(summary.byModel.map((m) => [m.key, knownPrice(m.key)]).filter(([, p]) => p));
  return { currency: settings.currency, days, today, alert: settings.dailyAlert ? readUsageAlert() : null, settings, suggested, ...summary };
});

route('PUT', /^\/api\/usage$/, async (_req, _res, { body, state }) => {
  const settings = await saveUsageSettings(body || {});
  forgetSpent();
  await audit({ kind: 'usage.settings', currency: settings.currency, models: Object.keys(settings.prices), dailyAlert: settings.dailyAlert, botDailyBudget: settings.botDailyBudget });
  state.bus.emit({ type: 'settings.changed', section: 'usage' });
  return { settings };
});

// --- one inbox (1.5.41 第二步「一个待办箱」) -------------------------------------
//   GET  /api/inbox -> {items:[{machine, botName, ...card}], missing:[machine]}
//        the cards waiting on the human's other machines, whole: what a card
//        here shows (tool, full arguments, the commands of a batch, why it asks).
//        This machine's own cards are not repeated: they are in their chats.
//   POST /api/inbox/:machine/:id {decision, note?, always?, chain?} -> {approval, ...}
//        the human answers here; this hub passes the answer on with that
//        machine's token and says where it was answered. Only the human may
//        (isAuthorityRequest), a call another hub passed on is never passed on
//        again, and a machine that cannot be reached is said so: nothing is
//        reported answered that was not.
/**
 * Which run of a scheduled task this is, by the task's own clock (1.5.95). 12-02: a task with four runs a day chose
 * its subject from `date` on a server in another timezone - the 20:30 run wrote the 11:00 subject.
 */
export function routineSlotNote(routine, now = new Date()) {
  try {
    const zone = routine?.timezone || undefined;
    const at = new Intl.DateTimeFormat('zh-CN', { timeZone: zone, month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
    return `（这是定时任务${routine?.name ? `「${routine.name}」` : ''}在 ${at}${zone ? `（${zone}）` : ''} 的这一轮。要按时间点决定做什么时以这个时间为准，不要用机器上的 date 命令：这台机器的时钟可能在别的时区。${machineClockNote(zone || '', now)}）`;
  } catch { return ''; }
}

const INBOX_FIELDS = ['id', 'turnId', 'botId', 'toolName', 'args', 'risk', 'reason', 'status', 'createdAt', 'unattended', 'restored', 'remember', 'batch', 'lookTurn', 'look', 'draft', 'adjust', 'handoff'];
const inboxNames = new Map(); // machine -> {at, names:{botId:name}}
async function peerBotNames(state, peer) {
  const hit = inboxNames.get(peer.name);
  if (hit && Date.now() - hit.at < 2 * 60 * 1000) return hit.names;
  const names = {};
  try {
    const data = await state.peers.json(peer, 'GET', '/api/bots', { timeoutMs: 5000 });
    for (const b of asList(data, 'bots')) if (b?.id && b?.name) names[b.id] = String(b.name).slice(0, 80);
    inboxNames.set(peer.name, { at: Date.now(), names });
  } catch { /* the ids then; the card still shows what it asks */ }
  return names;
}
/** The machine a decision is for: its exact name, never a guess (peers.find also takes part of a name). */
function exactPeer(state, raw) {
  let name = String(raw || '');
  try { name = decodeURIComponent(name); } catch { /* as it came */ }
  return state.peers.list().some((p) => p.name === name) ? state.peers.find(name) : null;
}
route('GET', /^\/api\/inbox$/, async (_req, _res, { state }) => collectInbox(state));
async function collectInbox(state) {
  const items = [];
  const missing = [];
  await Promise.all(state.peers.list().map(async ({ name }) => {
    const peer = state.peers.find(name);
    let cards;
    try { cards = await state.peers.json(peer, 'GET', '/api/approvals?status=pending&limit=50', { timeoutMs: 5000 }); } catch { missing.push(name); return; }
    if (!Array.isArray(cards) || !cards.length) return;
    const names = await peerBotNames(state, peer);
    for (const card of cards) {
      if (!card?.id) continue;
      const out = { machine: name, botName: names[card.botId] || '' };
      for (const k of INBOX_FIELDS) if (card[k] !== undefined) out[k] = card[k];
      items.push(out);
    }
  }));
  items.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  missing.sort();
  return { items, missing };
}
route('POST', /^\/api\/inbox\/(?<machine>[^/]+)\/(?<id>[^/]+)$/, async (req, _res, { params, body, state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的批准不会再转给第三台机器');
  const peer = exactPeer(state, params.machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', '没有这台机器（可能已经从「机器」里删掉了）');
  const decision = String(body?.decision || '').toLowerCase();
  if (!['approve', 'deny', 'rerun', 'dismiss', 'send'].includes(decision)) throw httpError(400, 'DECISION_REQUIRED', 'body needs { decision: "approve" | "deny" | "rerun" | "dismiss" | "send" }');
  let id = String(params.id);
  try { id = decodeURIComponent(id); } catch { /* as it came */ }
  const here = selfMachineName();
  // The human's edits to a draft over there (1.5.45): only text, only for the card's own fields (that machine checks them again).
  const edits = body?.edits && typeof body.edits === 'object' && !Array.isArray(body.edits)
    ? Object.fromEntries(Object.entries(body.edits).filter(([k, v]) => typeof k === 'string' && k.length <= 80 && typeof v === 'string').slice(0, 8).map(([k, v]) => [k, v.slice(0, 20000)]))
    : null;
  const forward = { decision, note: String(body?.note || '').slice(0, 500), ...(body?.always === true ? { always: true } : {}), ...(body?.chain === true ? { chain: true } : {}), ...(edits && Object.keys(edits).length ? { edits } : {}), via: { machine: here } };
  let out = null;
  let failure = null;
  try {
    out = await state.peers.json(peer, 'POST', `/api/approvals/${encodeURIComponent(id)}`, { body: forward, headers: { [VIA_HEADER]: '1' }, timeoutMs: 15000 });
  } catch (err) {
    failure = err;
  }
  await audit({ kind: 'approval.forwarded', machine: peer.name, approvalId: id, botId: out?.approval?.botId || body?.botId || null, toolName: out?.approval?.toolName || null, decision, ok: !failure, ...(failure ? { error: failure.message } : {}) });
  if (failure) {
    const code = failure.code || 'PEER_ERROR';
    if (code === 'APPROVAL_CONFLICT') throw httpError(409, code, failure.message);
    if (code === 'APPROVAL_NOT_FOUND') throw httpError(404, code, `「${peer.name}」上已经没有这张卡了（可能已经处理过，或者那台机器重启过）`);
    if (code === 'DRAFT_INVALID') throw httpError(400, code, failure.message);
    if (code === 'LOCAL_KEY_REQUIRED') throw httpError(502, code, `「${peer.name}」没有接受从这台转过去的批准（那台的 Lamplit 可能需要更新），这一步没有批。`);
    if (code === 'PEER_UNAUTHORIZED') throw httpError(502, code, `「${peer.name}」不认这台机器的凭据，这一步没有批。在 Lamplit 应用的「机器」里重新配对那台机器后再试。`);
    throw httpError(502, 'PEER_UNREACHABLE', `连不上「${peer.name}」，这一步没有批，它那边还在等你。那台机器连上后再点一次。`);
  }
  state.bus.emit({ type: 'inbox.changed', machine: peer.name, approvalId: id, status: out?.approval?.status || '' });
  return { machine: peer.name, ...out };
});

// --- 第四步「替你想」 (1.5.45) ------------------------------------------------------
// Open live streams by the paired device that holds them: removing the device ends them.
const deviceStreams = new Map(); // deviceId -> Set(res)
function trackStream(req, res) {
  const id = req.auth?.deviceId;
  if (!id) return;
  if (!deviceStreams.has(id)) deviceStreams.set(id, new Set());
  deviceStreams.get(id).add(res);
  res.on('close', () => { deviceStreams.get(id)?.delete(res); if (!deviceStreams.get(id)?.size) deviceStreams.delete(id); });
}
export function closeStreamsOf(deviceId) {
  for (const res of deviceStreams.get(deviceId) || []) { try { res.destroy(); } catch { /* gone */ } }
  deviceStreams.delete(deviceId);
}

// X with the human's own developer app.
//   GET    /api/x            -> {configured, connected, username, bots, callback, developerUrl} (never a key or token)
//   PUT    /api/x/app        {clientId, clientSecret?}       the human's (isAuthorityRequest)
//   POST   /api/x/login      -> {url}  X's own sign-in page  the human's
//   GET    /api/x/callback   X sends the browser back here (no session; the one-time state is the check)
//   PUT    /api/x/bots       {bots:[id]} who may post        the human's
//   DELETE /api/x            sign out here (?forget=1 also forgets the app)
// The callback X sends the browser to (1.5.52): the device the human uses - this computer, or,
// when its desktop app shows another machine, its own hub (relay: http://127.0.0.1:<port>). That
// hub hands the code to the machine that started the sign-in (POST /api/x/finish). Only a loopback
// address is ever used: X sends a code to it, never to an address on the network.
const X_LOOPBACK = /^http:\/\/127\.0\.0\.1:\d{1,5}$/;
const xCallback = (state, relay = '') => `${X_LOOPBACK.test(String(relay || '')) ? String(relay) : `http://127.0.0.1:${state.port}`}/api/x/callback`;
const xView = (state, relay = '') => ({ ...state.xAccount.view(), callback: xCallback(state, relay), developerUrl: X_DEVELOPER_URL });
route('GET', /^\/api\/x$/, async (_req, _res, { state, query }) => xView(state, query.get('relay') || ''));
route('PUT', /^\/api\/x\/app$/, async (_req, _res, { body, state }) => {
  try { await state.xAccount.setApp({ clientId: body?.clientId, clientSecret: body?.clientSecret }); } catch (err) { throw httpError(err.status || 400, err.code || 'X_BAD_APP', err.message); }
  await audit({ kind: 'x.app', withSecret: Boolean(body?.clientSecret) });
  state.bus.emit({ type: 'settings.changed', section: 'x' });
  return xView(state);
});
route('POST', /^\/api\/x\/login$/, async (_req, _res, { state, body }) => {
  try { return await state.xAccount.beginLogin({ redirectUri: xCallback(state, body?.relay || '') }); } catch (err) { throw httpError(err.status || 400, err.code || 'X_LOGIN', err.message); }
});
// A callback another machine's browser got for a sign-in this machine started (1.5.52). Only
// another of the human's hubs may hand one over (its token); the one-time state and PKCE do the rest.
route('POST', /^\/api\/x\/finish$/, async (req, _res, { state, body }) => {
  if (!isHubCall(req, state.security)) throw httpError(403, 'HUB_ONLY', '只有你的另一台机器能把 X 的登录交过来');
  if (!state.xAccount.hasPending(body?.state)) return { known: false };
  try {
    const r = await state.xAccount.finishLogin({ state: body?.state, code: body?.code, error: body?.error });
    await audit({ kind: 'x.connected', via: 'peer' });
    state.bus.emit({ type: 'settings.changed', section: 'x' });
    return { known: true, ok: true, username: r.username || '' };
  } catch (err) {
    return { known: true, ok: false, message: err.code && /^X_/.test(err.code) ? err.message : '登录没有完成。' };
  }
});
route('GET', /^\/api\/x\/callback$/, async (req, res, { state, query }) => {
  let out;
  // A sign-in another machine started, through this computer's browser (1.5.52): handed to it.
  // Only a browser on this computer can hand one over; a call another hub passed on is not passed on again.
  const fromHere = /^(127\.|::1$|::ffff:127\.)/.test(String(req.socket?.remoteAddress || ''));
  const st = query.get('state') || '';
  if (st && !state.xAccount.hasPending(st) && fromHere && !req.headers[VIA_HEADER]) {
    const q = { state: st, code: query.get('code') || '', error: query.get('error') || '' };
    for (const p of state.peers.list()) {
      let a = null;
      try { a = await state.peers.json(state.peers.find(p.name), 'POST', '/api/x/finish', { body: q, headers: { [VIA_HEADER]: '1' }, timeoutMs: 30000 }); } catch { /* the next one */ }
      if (a?.known) {
        out = a.ok
          ? { ok: true, title: a.username ? `「${p.name}」已连接 X：@${a.username}` : `「${p.name}」已连接 X`, text: '可以关掉这个页面，回到 Lamplit。那台的助手要发帖时，会先给你一张能改的草稿卡。' }
          : { ok: false, title: '没有连上 X', text: a.message || '登录没有完成。' };
        break;
      }
    }
  }
  if (!out) try {
    const r = await state.xAccount.finishLogin({ state: query.get('state'), code: query.get('code'), error: query.get('error') });
    out = { ok: true, title: r.username ? `已连接 X：@${r.username}` : '已连接 X', text: '可以关掉这个页面，回到 Lamplit。助手要发帖时，会先给你一张能改的草稿卡，你点「发送」才发。' };
    await audit({ kind: 'x.connected' });
  } catch (err) {
    out = { ok: false, title: '没有连上 X', text: err.code && /^X_/.test(err.code) ? err.message : '登录没有完成。回到 Lamplit 重新点「去 X 登录授权」。' };
  }
  state.bus.emit({ type: 'settings.changed', section: 'x' });
  const esc = (t) => String(t || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.writeHead(out.ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/icons/icon-32.png"><title>${esc(out.title)}</title><body style="font-family:system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;line-height:1.6;color:#222"><h2>${esc(out.title)}</h2><p>${esc(out.text)}</p></body>`);
  return undefined;
});
route('PUT', /^\/api\/x\/bots$/, async (_req, _res, { body, state }) => {
  const ids = new Set((await listBots()).map((b) => b.id));
  await state.xAccount.setBots((Array.isArray(body?.bots) ? body.bots : []).filter((id) => ids.has(id)));
  state.bus.emit({ type: 'settings.changed', section: 'x' });
  return xView(state);
});
route('DELETE', /^\/api\/x$/, async (_req, _res, { query, state }) => {
  await state.xAccount.disconnect({ forgetApp: query.get('forget') === '1' });
  await audit({ kind: 'x.disconnected' });
  state.bus.emit({ type: 'settings.changed', section: 'x' });
  return xView(state);
});

// What each machine is good for.
//   GET /api/machine-notes -> {notes:{machine:{note, by, confirmed?}}, here}
//   PUT /api/machine-notes {machine, note}   the human's words (empty: written from what is known again)
/** Machines without a line get one written from their bots (never over the human's). */
/**
 * Is this machine a server rather than the human's own computer (1.5.51 test: a cloud
 * server called itself 「你的电脑，有你的个人文件」)? Set up for the bots, a Linux box,
 * or a name that says so.
 */
function selfIsServer(name) {
  return process.env.DESK_MACHINE_MODE === 'remote' || process.platform === 'linux' || /云|服务器|server|cloud|vps|ubuntu|linux|主机/i.test(String(name || ''));
}
let peersForNotes = null;
const refsPeerByName = (name) => (peersForNotes?.list?.() || []).find((p) => p.name === name) || null;
async function fillMachineNotes(notes, roster, peers = null) {
  if (peers) peersForNotes = peers;
  if (!notes) return;
  for (const m of roster || []) {
    if (notes.get(m.machine)?.by && notes.get(m.machine).by !== 'auto') continue;
    await notes.autoFill(m.machine, suggestNote({ alwaysOn: /云|服务器|server|cloud|vps|ubuntu|linux|主机/i.test(m.machine) }));
  }
  // The facts of each profile: always on (a server's name says so), how it is reached.
  for (const m of roster || []) {
    const peer = refsPeerByName(m.machine);
    await notes.setFacts(m.machine, {
      ...(/云|服务器|server|cloud|vps|ubuntu|linux|主机/i.test(m.machine) ? { alwaysOn: true, kind: 'bots' } : {}),
      ...(peer ? { reach: peer.tailnetUrl ? 'Tailscale' : '局域网或直连' } : {}),
    }).catch(() => {});
  }
  // This machine too: the human's own computer has their files; one given to the bots stays on.
  const here = selfMachineName();
  // Renamed since (1.5.52, F9): the old name's line goes, or moves when the human wrote it.
  if (here) await notes.claimSelf(here).catch(() => {});
  if (here && !(notes.get(here)?.by && notes.get(here).by !== 'auto')) {
    await notes.autoFill(here, suggestNote({ alwaysOn: selfIsServer(here), personal: !selfIsServer(here) }), { self: true });
  }
  if (here) await notes.setFacts(here, { alwaysOn: selfIsServer(here), kind: selfIsServer(here) ? 'bots' : 'yours' }).catch(() => {});
}
route('GET', /^\/api\/machine-notes$/, async (_req, _res, { state }) => {
  await fillMachineNotes(state.machineNotes, await state.roster.list().catch(() => []), state.peers);
  return { notes: state.machineNotes.all(), here: selfMachineName() };
});
route('PUT', /^\/api\/machine-notes$/, async (_req, _res, { body, state }) => {
  const machine = String(body?.machine || '').trim();
  if (!machine) throw httpError(400, 'MACHINE_REQUIRED', 'body needs {machine, note}');
  const saved = await state.machineNotes.set(machine, body?.note, 'human');
  state.bus.emit({ type: 'settings.changed', section: 'machines' });
  return { machine, note: saved, notes: state.machineNotes.all() };
});

// The sidebar's pins (1.5.61): pinned chats and their order, kept here so every device
// shows the same (src/rosterorder.mjs); the rest go by latest activity, in the page.
//   GET /api/roster-order -> {pinned:[key], unpinned:[key], order:{section:[key]}}
//   PUT /api/roster-order {pinned, unpinned, order} -> the same, cleaned
route('GET', /^\/api\/roster-order$/, async () => readOrder());
route('PUT', /^\/api\/roster-order$/, async (_req, _res, { body, state }) => {
  const saved = await writeOrder(body || {});
  state.bus.emit({ type: 'settings.changed', section: 'roster-order' });
  return saved;
});

// A change made to a bot by talking: the list, and undo (the human's).
//   GET  /api/adjustments -> {items}
//   POST /api/adjustments/:id/undo -> {ok, adjustment}
route('GET', /^\/api\/adjustments$/, async (_req, _res, { state }) => ({ items: state.adjustments.list().slice(0, 20) }));
route('POST', /^\/api\/adjustments\/(?<id>[^/]+)\/undo$/, async (req, _res, { params, state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const a = state.adjustments.get(params.id);
  if (!a) throw httpError(404, 'ADJUST_NOT_FOUND', '找不到这次修改了（只留最近 50 次）。');
  const peer = a.machine ? exactPeer(state, a.machine) : null;
  if (a.machine && !peer) throw httpError(404, 'PEER_NOT_FOUND', `没有「${a.machine}」这台机器了，没法撤销。`);
  const where = peer
    ? {
      getBot: async (id) => (await passOn(state, peer, 'GET', `/api/bots/${encodeURIComponent(id)}`))?.bot || null,
      updateBot: (id, patch) => passOn(state, peer, 'PATCH', `/api/bots/${encodeURIComponent(id)}`, { body: patch }),
      listRoutines: async (botId) => ((await passOn(state, peer, 'GET', '/api/routines')) || []).filter((r) => r.botId === botId),
      updateRoutine: (id, patch) => passOn(state, peer, 'PATCH', `/api/routines/${encodeURIComponent(id)}`, { body: patch }),
    }
    : {
      getBot,
      updateBot,
      listRoutines: async (botId) => state.routines.list().filter((r) => r.botId === botId),
      updateRoutine: (id, patch) => state.routines.update(id, patch),
    };
  let out;
  try { out = await undoAdjust(state.adjustments, params.id, where); } catch (err) {
    if (err.code === 'PEER_UNREACHABLE' || err.code === 'PEER_PROXY_ERROR') throw httpError(502, 'PEER_UNREACHABLE', `「${a.machine}」现在连不上，没有撤销。连上后再点一次。`);
    throw httpError(err.status || 400, err.code || 'ADJUST_FAILED', err.message);
  }
  await audit({ kind: 'bot.adjust_undone', botId: a.botId, machine: a.machine || null, adjustmentId: a.id });
  // The assistant that proposed it is told, in its chat (1.5.52, F4): it went on from the change.
  if (a.by && await getBot(a.by).catch(() => null)) {
    const note = undoNote(a);
    const turnId = uid('undo');
    await state.runtime.record(a.by, { kind: 'assistant', text: note, turnId, source: 'undo', system: true });
    state.bus.emit({ type: 'message', botId: a.by, turnId, text: note, final: true, system: true, source: 'undo', ts: nowIso() });
  }
  if (!peer) state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'update', botId: a.botId });
  return out;
});

// The initiative layer (1.5.45, 「要可复用的呀」): one place for when a bot speaks up.
//   GET  /api/initiative -> {…settings, followUps, watches}
//   PUT  /api/initiative {bots?, quiet?, maxPerDay?, notify?, events?, cardWaitMinutes?, daily?}   the human's
//   GET  /api/nudge, PUT /api/nudge {enabled?, time?}   the daily note's part of it (kept for older pages)
//   GET  /api/nudge/preview -> {text}  what the daily note would say now ('' when nothing waits)
const initiativeView = (state) => ({ ...state.initiative.settings(), followUps: state.initiative.followUps().filter((f) => !f.done), watches: state.initiative.watches() });
route('GET', /^\/api\/initiative$/, async (_req, _res, { state }) => initiativeView(state));
route('PUT', /^\/api\/initiative$/, async (_req, _res, { body, state }) => {
  try { await state.initiative.update(body || {}); } catch (err) { throw httpError(err.status || 400, err.code || 'INITIATIVE_BAD', err.message); }
  state.bus.emit({ type: 'settings.changed', section: 'initiative' });
  return initiativeView(state);
});
route('DELETE', /^\/api\/initiative\/(?<kind>followups|watches)\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  if (params.kind === 'followups') await state.initiative.cancelFollowUp(params.id);
  else await state.initiative.removeWatch(params.id);
  return initiativeView(state);
});
route('GET', /^\/api\/nudge$/, async (_req, _res, { state }) => ({ ...state.initiative.settings().daily }));
route('PUT', /^\/api\/nudge$/, async (_req, _res, { body, state }) => {
  const daily = {};
  if (typeof body?.enabled === 'boolean') daily.enabled = body.enabled;
  if (body?.time !== undefined) daily.time = body.time;
  try { await state.initiative.update({ daily }); } catch (err) { throw httpError(400, err.code || 'NUDGE_BAD_TIME', err.message); }
  state.bus.emit({ type: 'settings.changed', section: 'initiative' });
  return { ...state.initiative.settings().daily };
});
route('GET', /^\/api\/nudge\/preview$/, async (_req, _res, { state }) => ({ text: buildNudge(await collectWaiting(state)) }));

/** One line for a card: what it asks, in plain words. */
function cardWhat(c) {
  if (c.draft) return `发${c.draft.channel === '邮件' ? '一封邮件' : `到${c.draft.channel}`}`;
  if (c.adjust) return `改「${c.adjust.botName}」`;
  if (c.handoff) return `把事情交给「${c.handoff.machine}」`;
  if (c.toolName === 'shell') return '运行一条命令';
  return toolWords(c.toolName) || '一个操作';
}

const FRESH_CARD_MS = 5 * 60 * 1000;
/** What is waiting for the human right now, on every machine: the daily note's facts. */
async function collectWaiting(state) {
  const byId = new Map((await listBots()).map((b) => [b.id, b]));
  const primary = [...byId.values()].find((b) => b.primary)?.id || state.config.primaryBotId || 'chief';
  // A card that only just came up is not 「in waiting」: the human is likely looking at it (1.5.52, F8).
  const settled = (c) => Date.now() - Date.parse(c.createdAt || 0) > FRESH_CARD_MS;
  const cards = state.approvals.list({ status: 'pending' }).filter(settled).map((c) => ({ botName: byId.get(c.botId)?.name || '助手', what: cardWhat(c) }));
  const inbox = state.peers.list().length ? await collectInbox(state).catch(() => ({ items: [] })) : { items: [] };
  for (const c of inbox.items.filter(settled)) cards.push({ machine: c.machine, botName: c.botName || '助手', what: cardWhat(c) });
  const unread = [];
  const snap = state.attention.snapshot();
  // A new group's self-introductions are not work done for the human (1.5.62: a new machine's first note counted them).
  for (const [key, item] of Object.entries(snap.items || {})) {
    if (!item.unread || item.working || item.needsYou || item.intro) continue;
    const m = /^bot:(.+)$/.exec(key);
    if (m && m[1] !== primary && byId.has(m[1])) unread.push({ name: byId.get(m[1]).name });
  }
  const roster = state.peers.list().length ? await state.roster.list().catch(() => []) : [];
  for (const r of roster) {
    for (const [key, item] of Object.entries(r.attention || {})) {
      if (!item.unread || item.working || item.needsYou || item.intro) continue;
      const m = /^bot:(.+)@/.exec(key);
      const b = m && (r.bots || []).find((x) => x.id === m[1]);
      if (b && !b.primary) unread.push({ machine: r.machine, name: b.name });
    }
  }
  const queued = Object.entries((await state.roster.outbox.list().catch(() => [])).reduce((acc, i) => ({ ...acc, [i.machine]: (acc[i.machine] || 0) + 1 }), {})).map(([machine, count]) => ({ machine, count }));
  return { cards, unread, queued };
}

/** A bot speaks up: a message in its chat (the sidebar marks it), and a notification where a window is open. */
/** What the app says about its machines and queues, as against what a bot says about its work. */
export const APP_NOTICES = new Set(['machine_back', 'outbox_sent']);
async function initiativeSay(state, botId, text, { kind = '', notify = true } = {}) {
  const bot = await getBot(botId).catch(() => null);
  if (!bot) return;
  const turnId = uid('nudge');
  const ts = nowIso();
  // 1.5.87: a notice about the machines is the app speaking, not the bot: drawn as one (no 朗读 beside it).
  // 1.5.86 took 朗读 off the app's own notices, and this one was not marked as such - seen on the real window.
  const notice = APP_NOTICES.has(kind) ? { system: true } : {};
  await state.runtime.record(bot.id, { kind: 'assistant', text, turnId, source: 'nudge', final: true, ...notice });
  state.bus.emit({ type: 'message', botId: bot.id, botName: bot.name, turnId, text, final: true, source: 'nudge', ts, ...notice });
  state.bus.emit({ type: 'turn.end', botId: bot.id, botName: bot.name, turnId, status: 'success', source: 'nudge', ts });
  if (notify) state.bus.emit({ type: 'initiative.say', botId: bot.id, botName: bot.name, text: String(text).split('\n').slice(0, 3).join(' ').slice(0, 200), kind, ts });
  await audit({ kind: 'initiative.said', botId: bot.id, what: kind, lines: String(text).split('\n').length });
}

/** A follow-up or a watched folder: a short turn of that bot; nothing new, nothing shown as new. */
async function initiativeTurn(state, { botId, text, source }) {
  const NO_CHANGE = /^[「"]?(没有变化|无变化|NO_CHANGE)[」"]?[。.!！]?$/i;
  const texts = [];
  const turnId = uid('turn');
  const off = state.bus.subscribe((ev) => { if (ev.turnId === turnId && ev.type === 'message' && ev.final && ev.text) texts.push(String(ev.text)); });
  try {
    const result = await state.runtime.runTurn({ botId, text, source, turnId });
    // 1.5.68: 「没有变化」 is no longer a message in the chat - the turn's summary has it.
    if (NO_CHANGE.test(texts.join('\n').trim() || String(result?.summary || '').trim())) state.attention.quiet(`bot:${botId}`);
    else if (texts.length && state.initiative.settings().notify) {
      const bot = await getBot(botId).catch(() => null);
      state.bus.emit({ type: 'initiative.say', botId, botName: bot?.name || '', text: texts.join(' ').slice(0, 200), kind: source, ts: nowIso() });
    }
    return result;
  } finally { off(); }
}

/**
 * Is a machine's coming back worth a notice (1.5.90)? Every release the servers restart to update and are away
 * for a minute or two; each of them then said 「…又连上了」, a notice about nothing. Away for less than five
 * minutes is a restart or a blip and is not said; a machine that was really gone is.
 */
export const BACK_NOTICE_AFTER_MS = 5 * 60 * 1000;
export function backWorthSaying(awaySince, now = Date.now(), afterMs = BACK_NOTICE_AFTER_MS) {
  return Number.isFinite(awaySince) && now - awaySince >= afterMs;
}
const machineAwaySince = new Map();

/**
 * A card that has waited longer than the human set is said by the machine it waits on, and by no other (1.5.105).
 * Until then every machine read the others' cards too, so each machine's main assistant said the same card: two or
 * three lines in two or three chats for one card (seen 12-04, three machines). The other machines still show the
 * card itself where the human is, and that machine's main assistant as having something new.
 * -> how many cards were said now
 */
export async function sayCardsWaitingLong(state, now = Date.now()) {
  const s = state.initiative.settings();
  if (!s.events.card_waiting) return 0;
  const byId = new Map((await listBots()).map((b) => [b.id, b]));
  const old = (c) => now - Date.parse(c.createdAt || 0) > s.cardWaitMinutes * 60 * 1000;
  const cards = state.approvals.list({ status: 'pending' }).filter(old).map((c) => ({ id: c.id, who: byId.get(c.botId)?.name || '助手', what: cardWhat(c) }));
  let said = 0;
  for (const c of cards) {
    if (state.initiative.cardSaid(c.id)) continue;
    await state.initiative.markCardSaid(c.id);
    const mins = s.cardWaitMinutes >= 60 ? `${Math.round(s.cardWaitMinutes / 60)} 个多小时` : `${s.cardWaitMinutes} 多分钟`;
    if (state.initiative.push({ kind: 'card_waiting', text: `「${c.who}」有一张卡等了${mins}：${c.what}`, key: `card:${c.id}` })) said += 1;
  }
  return said;
}

/** Events only the hub sees, checked once a minute: cards waiting long, machines back. */
const machineWasOnline = new Map();
let lastCardCheck = 0;
async function initiativeEvents(state) {
  const s = state.initiative.settings();
  const now = Date.now();
  // A card of this machine waiting longer than the human set (every 5 minutes).
  if (s.events.card_waiting && now - lastCardCheck > 5 * 60 * 1000) {
    lastCardCheck = now;
    await sayCardsWaitingLong(state, now);
  }
  // A machine that answers again.
  if (state.peers.list().length) {
    for (const m of await state.roster.list().catch(() => [])) {
      const was = machineWasOnline.get(m.machine);
      machineWasOnline.set(m.machine, m.online);
      if (!m.online && !machineAwaySince.has(m.machine) && was !== undefined) machineAwaySince.set(m.machine, now);
      const awaySince = machineAwaySince.get(m.machine);
      if (m.online) machineAwaySince.delete(m.machine);
      if (was === false && m.online && backWorthSaying(awaySince, now)) state.initiative.push({ kind: 'machine_back', text: `「${m.machine}」又连上了`, key: `back:${m.machine}` });
    }
  }
}

// --- one roster (1.5.42 第三步「一个花名册」) ------------------------------------
//   GET  /api/peers/roster?fresh=1|quick=1 -> {machines:[{machine, online, bots:[{id, name, role,
//        (quick: kept 3 s, not 15 s - the page while something works there, 1.5.62)
//        primary, preview}], attention:{"bot:id@machine": item}, queued?}]}
//        every other machine and its bots; one that is off keeps the bots it had.
// A bot over there, talked to from here (only the human: isAuthorityRequest).
// Its chat stays on its machine; this hub reads it from there and passes on:
//   GET  /api/peers/:m/bots/:id/messages?limit=&compact=1
//   POST /api/peers/:m/bots/:id/message {text, attachments?} -> {turnId}
//        | {queued, queueId, message:"它那台电脑现在连不上，开机后我接着做"} when it is off
//   GET  /api/peers/:m/bots/:id/stream            its events, live (SSE), as "id@machine"
//   GET  /api/peers/:m/bots/:id/turns             its running turns
//   POST /api/peers/:m/bots/:id/turns/:turnId/cancel
//   POST /api/peers/:m/bots/:id/undo {ids}        「撤销」 of a turn there
//   POST /api/peers/:m/bots/:id/seen              its new result was seen
//   GET  /api/peers/:m/bots/:id/stat?path=        is a file a reply names there
//   GET  /api/peers/:m/bots/:id/desktop           its screen; the viewer connects through here
//   GET  /api/peers/outbox  ·  DELETE /api/peers/outbox/:id  ·  POST /api/peers/outbox/flush
// Its cards are answered through the inbox above, nowhere else. What another
// hub passed on is never passed on again.
function remoteTarget(req, state, params) {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const peer = exactPeer(state, params.machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', '没有这台机器（可能已经从「机器」里删掉了）');
  const botId = cleanBotId(params.id);
  if (!botId) throw httpError(400, 'BAD_BOT_ID', '没有这个助手');
  return { peer, botId };
}
function peerFailure(err, peer) {
  const code = err?.code || 'PEER_ERROR';
  if (code === 'PEER_UNREACHABLE' || code === 'PEER_PROXY_ERROR') return httpError(502, 'PEER_UNREACHABLE', `「${peer.name}」现在连不上`);
  if (code === 'PEER_UNAUTHORIZED') return httpError(502, code, `「${peer.name}」不认这台机器的凭据。在 Lamplit 应用的「机器」里重新配对那台机器后再试。`);
  if (code === 'BOT_NOT_FOUND') return httpError(404, code, `「${peer.name}」上没有这个助手了`);
  if (code === 'TURN_NOT_FOUND') return httpError(404, code, '这一轮已经结束了');
  return httpError(502, code, err?.message || `「${peer.name}」出错了`);
}
const passOn = (state, peer, method, p, opts = {}) => state.peers.json(peer, method, p, { timeoutMs: 15000, ...opts, headers: { [VIA_HEADER]: '1', ...(opts.headers || {}) } });

route('GET', /^\/api\/peers\/roster$/, async (_req, _res, { state, query }) => ({ machines: await state.roster.list({ fresh: query.get('fresh') === '1', quick: query.get('quick') === '1' }) }));

// --- the 任务 panel for a chat on another machine (1.5.63) ------------------------
//   GET    /api/peers/:m/routines              that machine's routines, each bot as "id@machine"
//   POST   /api/peers/:m/routines              {name, instruction, botId, schedule, onlyChanges, pushFeishu, offPeak}
//   PATCH  /api/peers/:m/routines/:id          {enabled?, schedule?, offPeak?}: what the panel's buttons send
//   DELETE /api/peers/:m/routines/:id
//   POST   /api/peers/:m/routines/:id/test     {watched?}: 立即运行 / the briefing's 现在试一次
//   GET    /api/peers/:m/briefing  ·  PUT {enabled, time, feishu}: that machine's 每日简报
// The same rules as 管理助手 there: only the human, only a paired machine, never a call
// another hub passed on (no hop to a third machine); changes audited here as peer.routine.
function peerOnly(req, state, params) {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const peer = exactPeer(state, params.machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', '没有这台机器（可能已经从「机器」里删掉了）');
  if (params.id !== undefined && !/^[\w.-]{1,80}$/.test(params.id)) throw httpError(400, 'BAD_ROUTINE_ID', '没有这个定时任务');
  return peer;
}
const pickFields = (body, keys) => Object.fromEntries(keys.filter((k) => body?.[k] !== undefined).map((k) => [k, body[k]]));
/** That machine's routine as the panel draws it: its own fields, its bot as "id@machine". */
function farRoutine(r, machine) {
  const x = r && typeof r === 'object' ? r : {};
  return {
    id: farStr(x.id, 80), botId: `${farStr(x.botId, 80)}@${machine}`, machine, name: farStr(x.name, 120), instruction: farStr(x.instruction, 4000),
    schedule: farStr(x.schedule, 120), kind: farStr(x.kind, 20), timezone: farStr(x.timezone, 60), enabled: Boolean(x.enabled),
    lastRun: x.lastRun ? farStr(x.lastRun, 40) : null, nextRun: x.nextRun ? farStr(x.nextRun, 40) : null, lastStatus: x.lastStatus ? farStr(x.lastStatus, 40) : null,
    runs: (Array.isArray(x.runs) ? x.runs : []).slice(-10).map((u) => ({ startedAt: farStr(u?.startedAt, 40), status: farStr(u?.status, 40), summary: farStr(u?.summary, 300), ...(u?.quiet ? { quiet: true } : {}) })),
    onlyChanges: Boolean(x.onlyChanges), pushFeishu: Boolean(x.pushFeishu), offPeak: Boolean(x.offPeak), preset: x.preset ? farStr(x.preset, 40) : null,
  };
}
const farBriefing = (b) => ({ enabled: Boolean(b?.enabled), time: farStr(b?.time || '08:30', 5), feishu: Boolean(b?.feishu), lastRun: b?.lastRun ? farStr(b.lastRun, 40) : null, lastStatus: b?.lastStatus ? farStr(b.lastStatus, 40) : null, nextRun: b?.nextRun ? farStr(b.nextRun, 40) : null, routineId: b?.routineId ? farStr(b.routineId, 80) : null });

// --- the service-key card of a bot on another machine (1.5.92) --------------------
//   GET /api/peers/:m/media               -> {image, video: {available, service, model, hasKey, services:[{id, label, model}]}}
//   PUT /api/peers/:m/media/(image|video) {service?, baseUrl?, model?, apiKey?} -> the same view, saved THERE
// The key of the picture / video service a bot there asked for: it is that machine's setting. It passes
// through once and is neither kept nor written down here: the record has the service and the model.
const farMediaView = (v) => ({
  available: Boolean(v?.available), service: farStr(v?.service, 40), model: farStr(v?.model, 200), hasKey: Boolean(v?.hasKey),
  services: (Array.isArray(v?.services) ? v.services : []).slice(0, 40).map((s) => ({ id: farStr(s?.id, 40), label: farStr(s?.label, 120), model: farStr(s?.model, 200) })),
});
const farMedia = (out) => ({ image: farMediaView(out?.image), video: farMediaView(out?.video) });

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/media$/, async (req, _res, { params, state }) => {
  const peer = peerOnly(req, state, params);
  let out;
  try { out = await passOn(state, peer, 'GET', '/api/media', { timeoutMs: 10000 }); } catch (err) { throw peerFailure(err, peer); }
  if (!out?.image || !out?.video) throw httpError(502, 'PEER_BAD_ANSWER', `「${peer.name}」没有回它的图片和视频服务`);
  return farMedia(out);
});

route('PUT', /^\/api\/peers\/(?<machine>[^/]+)\/media\/(?<kind>image|video)$/, async (req, _res, { params, body, state }) => {
  const peer = peerOnly(req, state, params);
  const fields = pickFields(body, ['service', 'baseUrl', 'model', 'apiKey']);
  if (!Object.keys(fields).length) throw httpError(400, 'SETTINGS_EMPTY', 'body needs {service?, baseUrl?, model?, apiKey?}');
  let out;
  try { out = await passOn(state, peer, 'PUT', `/api/media/${params.kind}`, { body: fields }); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.media', machine: peer.name, action: 'save', what: params.kind, service: farStr(fields.service, 40) || null, model: farStr(fields.model, 200) || null, key: fields.apiKey !== undefined });
  return farMedia(out);
});

// --- the login form of a bot on another machine (1.5.91) -------------------------
//   GET  /api/peers/:m/vault -> {entries:[{name, site, fields:[labels], updatedAt}]}   never values
//   POST /api/peers/:m/vault {name, site?, values:{label: value}} -> saved in THAT machine's vault
// 12-02: a bot on another machine asked for a login three times. The form in this window saved what
// was typed into this machine's vault, where that bot never looks; its second and third card found
// the name here and said 已存 without saving anything. The values pass through once, to the machine
// named, and are neither kept nor written down here: the record has the entry's name and its labels.
const farVaultEntry = (e) => ({ name: farStr(e?.name, 60), site: farStr(e?.site, 300), fields: (Array.isArray(e?.fields) ? e.fields : []).slice(0, 20).map((f) => farStr(f, 30)), updatedAt: e?.updatedAt ? farStr(e.updatedAt, 40) : null });

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/vault$/, async (req, _res, { params, state }) => {
  const peer = peerOnly(req, state, params);
  let out;
  try { out = await passOn(state, peer, 'GET', '/api/vault', { timeoutMs: 10000 }); } catch (err) { throw peerFailure(err, peer); }
  if (!Array.isArray(out?.entries)) throw httpError(502, 'PEER_BAD_ANSWER', `「${peer.name}」没有回它的保险箱条目`);
  return { entries: out.entries.slice(0, 500).map(farVaultEntry) };
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/vault$/, async (req, _res, { params, body, state }) => {
  const peer = peerOnly(req, state, params);
  const values = body?.values && typeof body.values === 'object' && !Array.isArray(body.values) ? body.values : {};
  if (!String(body?.name || '').trim() || !Object.keys(values).length) throw httpError(400, 'NOTHING_TO_SAVE', 'body needs name and values');
  let out;
  try { out = await passOn(state, peer, 'POST', '/api/vault', { body: { name: body.name, site: body.site || '', values } }); } catch (err) { throw peerFailure(err, peer); }
  const entry = farVaultEntry(out?.entry);
  await audit({ kind: 'peer.vault', machine: peer.name, action: 'save', name: entry.name, fields: entry.fields });
  return { entry };
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/routines$/, async (req, _res, { params, state }) => {
  const peer = peerOnly(req, state, params);
  let list;
  try { list = await passOn(state, peer, 'GET', '/api/routines', { timeoutMs: 10000 }); } catch (err) { throw peerFailure(err, peer); }
  if (!Array.isArray(list)) throw httpError(502, 'PEER_BAD_ANSWER', `「${peer.name}」没有回它的定时任务`);
  return list.slice(0, 500).map((r) => farRoutine(r, peer.name));
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/routines$/, async (req, _res, { params, body, state }) => {
  const peer = peerOnly(req, state, params);
  const fields = pickFields(body, ['name', 'instruction', 'botId', 'schedule', 'onlyChanges', 'pushFeishu', 'offPeak']);
  // The panel names that machine's bot as "id@machine": there it is just the id (never another machine's).
  if (fields.botId !== undefined) {
    const at = String(fields.botId).lastIndexOf('@');
    if (at > 0 && String(fields.botId).slice(at + 1) !== peer.name) throw httpError(400, 'ROUTINE_OTHER_MACHINE', '这个助手不在那台机器上');
    fields.botId = at > 0 ? String(fields.botId).slice(0, at) : String(fields.botId);
  }
  let out;
  try { out = await passOn(state, peer, 'POST', '/api/routines', { body: fields }); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.routine', machine: peer.name, action: 'create', routineId: out?.routine?.id || null });
  return { routine: farRoutine(out?.routine, peer.name) };
});

route('PATCH', /^\/api\/peers\/(?<machine>[^/]+)\/routines\/(?<id>[^/]+)$/, async (req, _res, { params, body, state }) => {
  const peer = peerOnly(req, state, params);
  const fields = pickFields(body, ['enabled', 'schedule', 'offPeak']);
  if (!Object.keys(fields).length) throw httpError(400, 'NOTHING_TO_SAVE', 'body needs one of: enabled, schedule, offPeak');
  let out;
  try { out = await passOn(state, peer, 'PATCH', `/api/routines/${encodeURIComponent(params.id)}`, { body: fields }); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.routine', machine: peer.name, action: 'update', routineId: params.id, fields: Object.keys(fields) });
  return { routine: farRoutine(out?.routine, peer.name) };
});

route('DELETE', /^\/api\/peers\/(?<machine>[^/]+)\/routines\/(?<id>[^/]+)$/, async (req, _res, { params, state }) => {
  const peer = peerOnly(req, state, params);
  try { await passOn(state, peer, 'DELETE', `/api/routines/${encodeURIComponent(params.id)}`); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.routine', machine: peer.name, action: 'delete', routineId: params.id });
  return { ok: true };
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/routines\/(?<id>[^/]+)\/test$/, async (req, _res, { params, body, state }) => {
  const peer = peerOnly(req, state, params);
  let out;
  // An unattended test run waits for its answer (the briefing's 现在试一次): give it the time it takes there.
  try { out = await passOn(state, peer, 'POST', `/api/routines/${encodeURIComponent(params.id)}/test`, { body: body?.watched === true ? { watched: true } : {}, timeoutMs: body?.watched === true ? 15000 : 10 * 60 * 1000 }); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.routine', machine: peer.name, action: 'run', routineId: params.id });
  return { ...(out?.started ? { started: true } : {}), routine: farRoutine(out?.routine, peer.name), ...(out?.run ? { run: { status: farStr(out.run.status, 40), summary: farStr(out.run.summary, 2000) } } : {}) };
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/briefing$/, async (req, _res, { params, state }) => {
  const peer = peerOnly(req, state, params);
  try { return farBriefing(await passOn(state, peer, 'GET', '/api/briefing', { timeoutMs: 10000 })); } catch (err) { throw peerFailure(err, peer); }
});

route('PUT', /^\/api\/peers\/(?<machine>[^/]+)\/briefing$/, async (req, _res, { params, body, state }) => {
  const peer = peerOnly(req, state, params);
  let out;
  try { out = await passOn(state, peer, 'PUT', '/api/briefing', { body: pickFields(body, ['enabled', 'time', 'feishu']) }); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.routine', machine: peer.name, action: 'briefing' });
  return farBriefing(out);
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/messages$/, async (req, _res, { params, state, query }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  const limit = Math.min(Number(query.get('limit')) || 200, CHAT_LINES_MAX);
  try {
    return await passOn(state, peer, 'GET', `/api/bots/${encodeURIComponent(botId)}/messages?limit=${limit}${query.get('compact') === '1' ? '&compact=1' : ''}`, { timeoutMs: 20000 });
  } catch (err) { throw peerFailure(err, peer); }
});

/** The page's name for one send, so its 「正在传 12/40…」 line hears its own progress (1.5.64). */
const uploadTag = (body) => (typeof body?.uploadTag === 'string' && /^[\w-]{1,40}$/.test(body.uploadTag) ? body.uploadTag : '');

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/message$/, async (req, _res, { params, body, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  // Only what the human wrote: no hand-off or voice-call flags ride along.
  const text = String(body?.text ?? '').trim();
  const attachments = await checkAttachments(state, body?.attachments);
  if (!text && !attachments.length) throw httpError(400, 'EMPTY_MESSAGE', 'text is required');
  if (text.length > 20000) throw httpError(400, 'MESSAGE_TOO_LONG', 'text is limited to 20000 characters');
  try {
    const out = await state.roster.deliver({ machine: peer.name, botId, text, attachments: attachments.map((a) => ({ path: a.path })), tag: uploadTag(body) });
    if (!out.queued) await audit({ kind: 'peer.message', machine: peer.name, botId, turnId: out.turnId || null });
    return out.queued ? out : { turnId: out.turnId, botId: `${botId}@${peer.name}`, machine: peer.name, ...(out.aside ? { aside: true } : {}) };
  } catch (err) {
    if (err.code === 'OUTBOX_FULL') throw httpError(429, err.code, err.message);
    if (err.status) throw err;
    throw peerFailure(err, peer);
  }
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/stream$/, async (req, res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  trackStream(req, res);
  await state.roster.pipeStream(peer, botId, req, res);
  return undefined;
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/turns$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  try {
    const turns = await passOn(state, peer, 'GET', '/api/turns', { timeoutMs: 8000 });
    return (Array.isArray(turns) ? turns : []).filter((t) => t?.botId === botId).map((t) => ({ ...t, botId: `${botId}@${peer.name}`, machine: peer.name }));
  } catch (err) { throw peerFailure(err, peer); }
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/turns\/(?<turnId>[\w-]{1,80})\/cancel$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  try {
    // Only a turn of this bot: the link is to this chat, not to the whole machine.
    const turns = await passOn(state, peer, 'GET', '/api/turns', { timeoutMs: 8000 });
    if (!(Array.isArray(turns) ? turns : []).some((t) => t?.turnId === params.turnId && t?.botId === botId)) {
      throw Object.assign(new Error('no such turn'), { code: 'TURN_NOT_FOUND' });
    }
    return await passOn(state, peer, 'POST', `/api/turns/${encodeURIComponent(params.turnId)}/cancel`, { body: {} });
  } catch (err) { throw peerFailure(err, peer); }
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/undo$/, async (req, _res, { params, body, state }) => {
  const { peer } = remoteTarget(req, state, params);
  const ids = (Array.isArray(body?.ids) ? body.ids : []).map(String).filter((x) => /^[\w.-]{1,120}$/.test(x)).slice(0, 200);
  if (!ids.length) throw httpError(400, 'IDS_REQUIRED', 'body needs { ids: [...] }');
  try {
    return await passOn(state, peer, 'POST', '/api/undo', { body: { ids } });
  } catch (err) { throw peerFailure(err, peer); }
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/seen$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  try {
    return await passOn(state, peer, 'POST', '/api/attention/seen', { body: { key: `bot:${botId}` }, timeoutMs: 6000 });
  } catch (err) { throw peerFailure(err, peer); }
});

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/stat$/, async (req, _res, { params, state, query }) => {
  const { peer } = remoteTarget(req, state, params);
  const p = peerPath(query.get('path'));
  try {
    return await passOn(state, peer, 'GET', `/api/workspace/stat?path=${encodeURIComponent(p)}`, { timeoutMs: 8000 });
  } catch (err) { throw peerFailure(err, peer); }
});

/** The noVNC address for a bot's screen on another machine: its socket comes through this hub. */
export function remoteViewerUrl(url, machine, botId) {
  if (!url) return null;
  const q = new URLSearchParams(String(url).split('?')[1] || '');
  q.set('path', `/api/peers/${encodeURIComponent(machine)}/bots/${encodeURIComponent(botId)}/desktop/ws`);
  return `/novnc/vnc.html?${q.toString()}`;
}
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/desktop$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  try {
    const out = await passOn(state, peer, 'GET', `/api/bots/${encodeURIComponent(botId)}/desktop`, { timeoutMs: 20000 });
    const desktop = out?.desktop && typeof out.desktop === 'object' ? { ...out.desktop, url: remoteViewerUrl(out.desktop.url, peer.name, botId) } : { running: false, url: null };
    return { botId: `${botId}@${peer.name}`, machine: peer.name, support: out?.support || null, desktop };
  } catch (err) { throw peerFailure(err, peer); }
});

// --- 管理助手 for a bot on another machine (1.5.63) ------------------------------
//   GET    /api/peers/:m/bots/:id         -> {machine, bot, models, tts}: the bot as that machine
//          has it (tools, policy, model, voice), and that machine's models and voices
//   PATCH  /api/peers/:m/bots/:id         {name?, role?, tools?, policy?, model?, voice?, avatar?}
//          -> {bot}: the same body as a save here, applied (and audited) there
//   POST   /api/peers/:m/bots/:id/avatar  raw image bytes (same limits as here) -> {ok, imageUrl}
//   DELETE /api/peers/:m/bots/:id/avatar  -> {ok}
// Only the human (isAuthorityRequest), only a paired machine (exactPeer), never a
// call another hub passed on (remoteTarget): no hop to a third machine. Deleting
// it or making it the main assistant there is not passed on.
const PEER_BOT_FIELDS = ['name', 'role', 'tools', 'policy', 'model', 'voice', 'avatar'];
const farStr = (v, n) => String(v ?? '').slice(0, n);
/** That machine's bot as this page may draw it: its own fields, the id as "id@machine", the picture through this hub. */
function farBot(raw, machine) {
  const b = raw && typeof raw === 'object' ? raw : {};
  const policy = b.policy && typeof b.policy === 'object' ? b.policy : {};
  const avatar = safeAvatar(b.avatar, machine, b.id);
  return {
    id: `${farStr(b.id, 80)}@${machine}`,
    name: farStr(b.name || b.id, 80),
    role: farStr(b.role, 200),
    primary: Boolean(b.primary),
    tools: (Array.isArray(b.tools) ? b.tools : []).map((t) => farStr(t, 60)).slice(0, 200),
    policy: {
      autoApproveMedium: Boolean(policy.autoApproveMedium),
      allowed: (Array.isArray(policy.allowed) ? policy.allowed : []).slice(0, 200).map((a) => ({ ...a, key: farStr(a?.key, 300), label: farStr(a?.label, 300) })),
      phoneGrants: (Array.isArray(policy.phoneGrants) ? policy.phoneGrants : []).slice(0, 50).map((g) => ({ app: farStr(g?.app, 60), kind: farStr(g?.kind, 20), until: farStr(g?.until, 40), at: farStr(g?.at, 40) })),
    },
    model: farStr(b.model, 80),
    voice: farStr(b.voice, 80),
    ...(avatar ? { avatar } : {}),
    remote: { machine, botId: farStr(b.id, 80), online: true },
  };
}
function farModels(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw.default && typeof raw.default === 'object' ? raw.default : null;
  return {
    default: d ? { provider: farStr(d.provider, 40), model: farStr(d.model, 120) } : null,
    models: (Array.isArray(raw.models) ? raw.models : []).slice(0, 100).map((m) => ({ id: farStr(m?.id, 80), label: farStr(m?.label, 80), provider: farStr(m?.provider, 40), model: farStr(m?.model, 120), hasKey: Boolean(m?.hasKey) })),
  };
}
function farTts(raw) {
  const t = raw?.tts;
  if (!t || typeof t !== 'object') return null;
  return { available: Boolean(t.available), voice: farStr(t.voice, 80), voices: (Array.isArray(t.voices) ? t.voices : []).slice(0, 100).map((v) => ({ id: farStr(v?.id, 80), label: farStr(v?.label, 80) })) };
}

route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  let got;
  try { got = await passOn(state, peer, 'GET', `/api/bots/${encodeURIComponent(botId)}`, { timeoutMs: 10000 }); } catch (err) { throw peerFailure(err, peer); }
  if (!got?.bot || got.bot.id !== botId) throw httpError(502, 'PEER_BAD_ANSWER', `「${peer.name}」没有回这个助手的设置`);
  // Its machine's choices, not this one's; an older machine without them: the drawer says what it can.
  const [models, voiceStatus] = await Promise.all([
    passOn(state, peer, 'GET', '/api/models', { timeoutMs: 8000 }).catch(() => null),
    passOn(state, peer, 'GET', '/api/voice', { timeoutMs: 8000 }).catch(() => null),
  ]);
  return { machine: peer.name, bot: farBot(got.bot, peer.name), models: farModels(models), tts: farTts(voiceStatus) };
});

route('PATCH', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)$/, async (req, _res, { params, body, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  const patch = {};
  for (const k of PEER_BOT_FIELDS) if (body?.[k] !== undefined) patch[k] = body[k];
  if (!Object.keys(patch).length) throw httpError(400, 'NOTHING_TO_SAVE', `body needs one of: ${PEER_BOT_FIELDS.join(', ')}`);
  let out;
  try { out = await passOn(state, peer, 'PATCH', `/api/bots/${encodeURIComponent(botId)}`, { body: patch }); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.bot.update', machine: peer.name, botId, fields: Object.keys(patch) });
  // The sidebar shows the new name / face on its next look, not the one kept for 15 s.
  state.roster.list({ fresh: true }).catch(() => {});
  return { bot: farBot(out?.bot, peer.name) };
});

route(
  'POST',
  /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/avatar$/,
  async (req, _res, { params, state }) => {
    const { peer, botId } = remoteTarget(req, state, params);
    // The same checks as a picture for a bot here (POST /api/bots/:id/avatar), before anything goes out.
    const declared = avatarMimeFromHeader(req.headers['content-type']);
    if (!declared) throw httpError(400, 'AVATAR_BAD_TYPE', `content-type must be one of: ${AVATAR_MIME_TYPES.join(', ')}`);
    const bytes = await readRawBody(req, AVATAR_MAX_BYTES, { code: 'AVATAR_TOO_LARGE', message: `an avatar image must be ${AVATAR_MAX_BYTES / (1024 * 1024)} MB or smaller` });
    const sniffed = sniffImageType(bytes);
    if (!sniffed) throw httpError(400, 'AVATAR_BAD_TYPE', 'body is not a PNG, JPEG or WebP image');
    if (sniffed !== declared) throw httpError(400, 'AVATAR_BAD_TYPE', `content-type says ${declared} but the bytes look like ${sniffed}`);
    try {
      await passOn(state, peer, 'POST', `/api/bots/${encodeURIComponent(botId)}/avatar`, { raw: bytes, headers: { 'content-type': sniffed }, timeoutMs: 20000 });
    } catch (err) { throw peerFailure(err, peer); }
    await audit({ kind: 'peer.bot.update', machine: peer.name, botId, fields: ['avatarImage'] });
    state.roster.list({ fresh: true }).catch(() => {});
    return { ok: true, imageUrl: `/api/peers/${encodeURIComponent(peer.name)}/avatar/${encodeURIComponent(botId)}` };
  },
  { rawBody: true },
);

route('DELETE', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)\/avatar$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  try { await passOn(state, peer, 'DELETE', `/api/bots/${encodeURIComponent(botId)}/avatar`); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.bot.update', machine: peer.name, botId, fields: ['avatarImage'] });
  state.roster.list({ fresh: true }).catch(() => {});
  return { ok: true };
});

// --- the collaboration eval on another machine (1.5.65) -----------------------------------
//   DELETE /api/peers/:m/bots/:id      remove an evaluation bot made there through POST /api/peers/:m/bots
//   POST   /api/peers/:m/pause {seconds}  act as if that machine were unreachable for a while (≤ 300 s; 0 resumes)
// Both: the human only (not another hub's token), never passed on again, paired machines only.
// The delete takes nothing but an evaluation bot (eval: true AND named 「评测-…」), whatever the caller says;
// any other bot is removed on its own machine. The pause is memory only and cuts the calls in flight.
const EVAL_BOT_NAME = /^评测-/;
route('DELETE', /^\/api\/peers\/(?<machine>[^/]+)\/bots\/(?<id>[^/]+)$/, async (req, _res, { params, state }) => {
  const { peer, botId } = remoteTarget(req, state, params);
  if (isHubCall(req, state.security)) throw httpError(403, 'HUMAN_ONLY', '别的机器上的助手只有你自己能删');
  let got;
  try { got = await passOn(state, peer, 'GET', `/api/bots/${encodeURIComponent(botId)}`, { timeoutMs: 10000 }); } catch (err) { throw peerFailure(err, peer); }
  const bot = got?.bot;
  if (!bot || bot.id !== botId) throw httpError(502, 'PEER_BAD_ANSWER', `「${peer.name}」没有回这个助手`);
  if (bot.eval !== true || !EVAL_BOT_NAME.test(String(bot.name || ''))) {
    throw httpError(403, 'NOT_EVAL_BOT', `「${peer.name}」上的「${String(bot.name || botId).slice(0, 40)}」不是评测用的助手：这里只删评测助手，别的请到那台机器上删`);
  }
  try { await passOn(state, peer, 'DELETE', `/api/bots/${encodeURIComponent(botId)}?forget=1`); } catch (err) { throw peerFailure(err, peer); }
  await audit({ kind: 'peer.bot.delete', machine: peer.name, botId, eval: true });
  state.roster.list({ fresh: true }).catch(() => {});
  return { ok: true, machine: peer.name, botId: `${botId}@${peer.name}` };
});

route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/pause$/, async (req, _res, { params, body, state }) => {
  const peer = remoteMachine(req, state, params.machine);
  if (isHubCall(req, state.security)) throw httpError(403, 'HUMAN_ONLY', '只有你自己能暂停和别的机器的连接');
  const seconds = Math.max(0, Math.min(Math.round(Number(body?.seconds) || 0), 300));
  const until = state.peers.pause(peer.name, seconds * 1000);
  if (until === null) throw httpError(404, 'PEER_NOT_FOUND', '没有这台机器（可能已经从「机器」里删掉了）');
  await audit({ kind: 'peer.pause', machine: peer.name, seconds });
  return { machine: peer.name, paused: Boolean(until), until: until ? new Date(until).toISOString() : null };
});

// --- another machine's groups (1.5.43): the same as its bots, by the human only ---------
//   GET  /api/peers/:m/groups/:gid/messages?limit=   that group's chat, read from there
//   POST /api/peers/:m/groups/:gid/message {text, attachments?} -> {turnId} | {queued, message}
//   GET  /api/peers/:m/groups/:gid/stream            its events, live (SSE), as "gid@machine"
//   GET  /api/peers/:m/groups/:gid/plans/:planId     its task board
//   POST /api/peers/:m/groups/:gid/seen              its new result was seen
function remoteGroupTarget(req, state, params) {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const peer = exactPeer(state, params.machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', '没有这台机器（可能已经从「机器」里删掉了）');
  const groupId = cleanBotId(params.gid);
  if (!groupId) throw httpError(400, 'BAD_GROUP_ID', '没有这个群');
  return { peer, groupId };
}
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/messages$/, async (req, _res, { params, state, query }) => {
  const { peer, groupId } = remoteGroupTarget(req, state, params);
  const limit = Math.min(Number(query.get('limit')) || 200, CHAT_LINES_MAX);
  try {
    return await passOn(state, peer, 'GET', `/api/groups/${encodeURIComponent(groupId)}/messages?limit=${limit}`, { timeoutMs: 20000 });
  } catch (err) { throw peerFailure(err, peer); }
});
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/working$/, async (req, _res, { params, state }) => {
  const { peer, groupId } = remoteGroupTarget(req, state, params);
  try {
    return await passOn(state, peer, 'GET', `/api/groups/${encodeURIComponent(groupId)}/working`, { timeoutMs: 8000 });
  } catch (err) { throw peerFailure(err, peer); }
});
route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/message$/, async (req, _res, { params, body, state }) => {
  const { peer, groupId } = remoteGroupTarget(req, state, params);
  const text = String(body?.text ?? '').trim();
  const attachments = await checkAttachments(state, body?.attachments);
  if (!text && !attachments.length) throw httpError(400, 'EMPTY_MESSAGE', 'text is required');
  if (text.length > 20000) throw httpError(400, 'MESSAGE_TOO_LONG', 'text is limited to 20000 characters');
  try {
    const out = await state.roster.deliver({ machine: peer.name, botId: '', groupId, text, attachments: attachments.map((a) => ({ path: a.path })), tag: uploadTag(body) });
    if (!out.queued) await audit({ kind: 'peer.group.message', machine: peer.name, groupId, turnId: out.turnId || null });
    return out.queued ? out : { turnId: out.turnId, groupId: `${groupId}@${peer.name}`, machine: peer.name };
  } catch (err) {
    if (err.code === 'OUTBOX_FULL') throw httpError(429, err.code, err.message);
    if (err.status) throw err;
    throw peerFailure(err, peer);
  }
});
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/stream$/, async (req, res, { params, state }) => {
  const { peer, groupId } = remoteGroupTarget(req, state, params);
  trackStream(req, res);
  await state.roster.pipeStream(peer, '', req, res, { groupId });
  return undefined;
});
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/plans\/(?<planId>[\w-]+)$/, async (req, _res, { params, state }) => {
  const { peer, groupId } = remoteGroupTarget(req, state, params);
  try {
    return await passOn(state, peer, 'GET', `/api/groups/${encodeURIComponent(groupId)}/plans/${encodeURIComponent(params.planId)}`, { timeoutMs: 10000 });
  } catch (err) { throw peerFailure(err, peer); }
});
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/stat$/, async (req, _res, { params, state, query }) => {
  const { peer } = remoteGroupTarget(req, state, params);
  const p = peerPath(query.get('path'));
  try {
    return await passOn(state, peer, 'GET', `/api/workspace/stat?path=${encodeURIComponent(p)}`, { timeoutMs: 8000 });
  } catch (err) { throw peerFailure(err, peer); }
});
route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/groups\/(?<gid>[^/]+)\/seen$/, async (req, _res, { params, state }) => {
  const { peer, groupId } = remoteGroupTarget(req, state, params);
  try {
    return await passOn(state, peer, 'POST', '/api/attention/seen', { body: { key: `group:${groupId}` }, timeoutMs: 6000 });
  } catch (err) { throw peerFailure(err, peer); }
});

// --- a new bot or group on another machine (1.5.44 「建在哪台？」) -------------------
//   POST /api/peers/:m/bots   {name, role, persona} -> {bot:{id:"id@m", ...}, machine}
//   POST /api/peers/:m/groups {name, members, coordinatorId} -> {group:{id:"gid@m", ...}, machine}
// By the human only (isAuthorityRequest); a call another hub passed on is not
// passed on again. Only the name, the job and the persona go over: never an
// id, tools or a policy, so it starts as plain as one made over there.
// A group lives on the chosen machine; its members are named here as this hub
// names them ("x" for this machine's, "y@m2" for another's) and are told to
// that machine as it names them, found by id and name in its own roster.
function remoteMachine(req, state, machine) {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const peer = exactPeer(state, machine);
  if (!peer) throw httpError(404, 'PEER_NOT_FOUND', '没有这台机器（可能已经从「机器」里删掉了）');
  return peer;
}
const shortText = (v, max) => String(v ?? '').trim().slice(0, max);
route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/bots$/, async (req, _res, { params, body, state }) => {
  const peer = remoteMachine(req, state, params.machine);
  const name = shortText(body?.name, 60);
  if (!name) throw httpError(400, 'NAME_REQUIRED', '先给助手起个名字');
  // eval: an evaluation bot (1.5.65, the collaboration eval): its calls count apart there, and only such a bot
  // may be removed from here (DELETE /api/peers/:m/bots/:id).
  const out = { name, role: shortText(body?.role, 200), persona: shortText(body?.persona, 4000), ...(body?.eval === true ? { eval: true } : {}) };
  let made;
  try {
    made = await passOn(state, peer, 'POST', '/api/bots', { body: out });
  } catch (err) {
    if (err.code === 'BOT_EXISTS') throw httpError(409, err.code, `「${peer.name}」上已经有叫这个名字的助手了，换个名字`);
    throw peerFailure(err, peer);
  }
  const bot = made?.bot || {};
  await audit({ kind: 'peer.bot.create', machine: peer.name, botId: bot.id || null });
  return { machine: peer.name, bot: { ...bot, id: `${bot.id}@${peer.name}`, machine: peer.name } };
});

/**
 * The name the other machine (target) gives a machine this hub calls `where`,
 * or '' when it cannot be told: the same address in its list of machines, else
 * the same name, else the same bots (ids and names) as this hub sees there.
 * Not by one bot alone: every machine's main assistant tends to share its id and name.
 */
export function machineThere(where, { target, self, selfUrls = [], hubPeers = [], targetPeers = [], ownBots = [], hubRoster = [], targetRoster = [] }) {
  const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
  const peer = hubPeers.find((p) => p.name === where);
  const urls = (where === self ? selfUrls : peer ? [peer.url, peer.tailnetUrl] : []).map(origin).filter(Boolean);
  const byUrl = targetPeers.filter((p) => p?.name && p.name !== target && [p.url, p.tailnetUrl].map(origin).some((o) => o && urls.includes(o)));
  if (byUrl.length === 1) return byUrl[0].name;
  const others = targetRoster.filter((m) => m?.machine && m.machine !== target);
  if (others.some((m) => m.machine === where)) return where;
  const key = (bots) => (bots || []).map((b) => `${b.id}\u0000${b.name}`).sort().join('\u0001');
  const mine = key(where === self ? ownBots : hubRoster.find((m) => m.machine === where)?.bots);
  const same = mine ? others.filter((m) => key(m.bots) === mine) : [];
  return same.length === 1 ? same[0].machine : '';
}

/** One member as the other machine names it, or null when it does not know that bot. */
export function memberThere(ref, ctx) {
  const { target, self, ownBots = [], hubRoster = [], targetRoster = [] } = ctx;
  const raw = String(ref || '').trim();
  const at = raw.lastIndexOf('@');
  const id = at > 0 ? raw.slice(0, at) : raw;
  const where = at > 0 ? raw.slice(at + 1) : self;
  if (where === target) return id;
  const there = machineThere(where, ctx);
  if (there) {
    const row = targetRoster.find((m) => m.machine === there);
    return !row || (row.bots || []).some((b) => b.id === id) ? `${id}@${there}` : null;
  }
  // Its name, as this hub knows it: to tell two bots of the same id apart.
  const name = where === self
    ? ownBots.find((b) => b.id === id)?.name
    : hubRoster.find((m) => m.machine === where)?.bots?.find((b) => b.id === id)?.name;
  const hits = (targetRoster || []).filter((m) => m.machine !== target && (m.bots || []).some((b) => b.id === id && (!name || b.name === name)));
  if (hits.length > 1) {
    const same = hits.filter((m) => m.machine === where);
    if (same.length === 1) return `${id}@${same[0].machine}`;
    return null;
  }
  return hits.length === 1 ? `${id}@${hits[0].machine}` : null;
}
route('POST', /^\/api\/peers\/(?<machine>[^/]+)\/groups$/, async (req, _res, { params, body, state }) => {
  const peer = remoteMachine(req, state, params.machine);
  const refs = groups.normalizeMemberIds(body?.members);
  groups.assertMemberCount(refs);
  const self = selfMachineName();
  const ownBots = await listBots();
  const hubRoster = await state.roster.list().catch(() => []);
  // Who that machine can reach, and by which names: its own roster.
  let targetRoster = [];
  let targetPeers = [];
  const needsFar = refs.some((r) => { const at = r.lastIndexOf('@'); return at <= 0 || r.slice(at + 1) !== peer.name; });
  if (needsFar) {
    try {
      [targetRoster, targetPeers] = await Promise.all([
        passOn(state, peer, 'GET', '/api/peers/roster', { timeoutMs: 15000 }).then((r) => r?.machines || []),
        passOn(state, peer, 'GET', '/api/peers', { timeoutMs: 8000 }).then((r) => r?.peers || []).catch(() => []),
      ]);
    } catch (err) { throw peerFailure(err, peer); }
  }
  const selfUrls = [state.pairingUrl, tailnetUrl(state)].filter(Boolean);
  const ctx = { target: peer.name, self, selfUrls, hubPeers: state.peers.list(), targetPeers, ownBots, hubRoster, targetRoster };
  const members = [];
  const missing = [];
  for (const ref of refs) {
    const there = memberThere(ref, ctx);
    if (there) members.push(there); else missing.push(ref);
  }
  if (missing.length) {
    const names = missing.map((r) => {
      const at = r.lastIndexOf('@');
      const id = at > 0 ? r.slice(0, at) : r;
      const where = at > 0 ? r.slice(at + 1) : self;
      const name = where === self ? ownBots.find((b) => b.id === id)?.name : hubRoster.find((m) => m.machine === where)?.bots?.find((b) => b.id === id)?.name;
      return `「${name || id}」（${where}）`;
    });
    throw httpError(400, 'MEMBER_NOT_REACHABLE', `「${peer.name}」还连不上 ${names.join('、')}：在「${peer.name}」的「机器」里加上那台机器后再建，或者只选「${peer.name}」自己的助手。`);
  }
  const coordinator = String(body?.coordinatorId ?? '').trim();
  const coordinatorThere = coordinator ? memberThere(coordinator, ctx) : '';
  const out = { name: shortText(body?.name, 60), members, ...(coordinatorThere ? { coordinatorId: coordinatorThere } : {}) };
  let made;
  try {
    made = await passOn(state, peer, 'POST', '/api/groups', { body: out, timeoutMs: 30000 });
  } catch (err) {
    if (/^GROUP_/.test(err.code || '')) throw httpError(400, err.code, err.message);
    throw peerFailure(err, peer);
  }
  const group = made?.group || {};
  await audit({ kind: 'peer.group.create', machine: peer.name, groupId: group.id || null });
  return { machine: peer.name, group: { ...group, id: `${group.id}@${peer.name}`, machine: peer.name } };
});

// A bot's avatar picture on another machine (1.5.43): fetched there with that
// machine's token, passed on only as a picture (png, jpeg, webp, gif - never
// svg or html), so the sidebar shows each bot's own face. A face is not a
// chat: any signed-in page of this hub may show it.
//   GET /api/peers/:m/avatar/:botId -> the picture
const AVATAR_TYPES = /^image\/(png|jpeg|webp|gif)$/i;
route('GET', /^\/api\/peers\/(?<machine>[^/]+)\/avatar\/(?<id>[^/]+)$/, async (req, res, { params, state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const peer = exactPeer(state, params.machine);
  const botId = cleanBotId(params.id);
  if (!peer || !botId) throw httpError(404, 'AVATAR_NOT_FOUND', 'no such avatar');
  let r;
  try { r = await state.peers.call(peer, 'GET', `/api/bots/${encodeURIComponent(botId)}/avatar?v=1`, { timeoutMs: 8000, headers: { [VIA_HEADER]: '1' } }); } catch { throw httpError(502, 'PEER_UNREACHABLE', `「${peer.name}」现在连不上`); }
  const type = String(r.headers.get('content-type') || '').split(';')[0].trim();
  if (!r.ok || !AVATAR_TYPES.test(type)) { await r.body?.cancel?.().catch(() => {}); throw httpError(404, 'AVATAR_NOT_FOUND', 'no picture'); }
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length > 2 * 1024 * 1024) throw httpError(413, 'AVATAR_TOO_LARGE', 'picture too large');
  res.writeHead(200, { 'content-type': type, 'content-length': bytes.length, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=600', 'content-security-policy': "default-src 'none'" });
  res.end(bytes);
  return undefined;
});

route('GET', /^\/api\/peers\/outbox$/, async (req, _res, { state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  return { items: await state.roster.outbox.list() };
});
route('DELETE', /^\/api\/peers\/outbox\/(?<id>[\w-]{1,60})$/, async (req, _res, { params, state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const gone = await state.roster.outbox.remove(params.id);
  if (!gone) throw httpError(404, 'NOT_QUEUED', '这条消息已经发出去了，或者已经取消了');
  await audit({ kind: 'peer.unqueued', machine: gone.machine, botId: gone.botId, queueId: gone.id });
  return { ok: true, removed: gone.id };
});
route('POST', /^\/api\/peers\/outbox\/flush$/, async (req, _res, { state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  return state.roster.outbox.flush();
});

// --- approvals -------------------------------------------------------------

route('GET', /^\/api\/approvals$/, async (_req, _res, { query, state }) => {
  return state.approvals.list({
    status: query.get('status') || undefined,
    botId: query.get('botId') || undefined,
    limit: Number(query.get('limit')) || 100,
  });
});

route('POST', /^\/api\/approvals\/(?<id>[^/]+)$/, async (req, _res, { params, body, state }) => {
  const decision = body?.decision;
  if (!decision) throw httpError(400, 'DECISION_REQUIRED', 'body needs { decision: "approve" | "deny" }');
  // A device token means the answer came from the phone (a notification action
  // or the app's own card); a loopback browser is the person at this computer.
  // Another of the human's machines passing on the human's answer (1.5.41 一个待办箱):
  // it says where it was answered. Only a call with this hub's own token may say that.
  const viaMachine = body?.via?.machine && isHubCall(req, state.security) ? String(body.via.machine).trim().slice(0, 60) : '';
  const by = viaMachine ? 'peer' : req.auth?.deviceId ? 'device' : 'human';
  const edits = body?.edits && typeof body.edits === 'object' && !Array.isArray(body.edits) ? body.edits : null;
  // 1.5.95: 「发到…」 on the draft a scheduled run left - the card closes and a turn sends what is in its boxes.
  const sendDraft = String(decision).toLowerCase() === 'send';
  let sendPost = null;
  if (sendDraft) {
    const parked = state.approvals.get(params.id);
    if (!parked) throw httpError(404, 'APPROVAL_NOT_FOUND', '这张卡已经不在了（可能已经处理过，或者那台机器重启过）');
    if (parked.status === 'awaiting_human') {
      if (parked.draft?.kind !== 'post') throw httpError(400, 'NOT_A_DRAFT', '这张卡不是要发的草稿，不能直接发');
      if (state.runtime.isWorking(parked.botId)) throw httpError(400, 'BOT_BUSY', '它正在做别的事，等它做完再点一次');
      // Checked before the card closes: a text too long leaves the card open to fix.
      let args = {};
      try { args = JSON.parse(parked.args || '{}'); } catch { /* cut by a crash: nothing to send */ }
      const clean = edits ? cleanDraftEdits(parked.draft, edits) : null;
      const applied = clean ? applyDraftEdits(args, parked.draft, clean) : { args };
      if (applied.error) throw httpError(400, 'DRAFT_INVALID', applied.error);
      sendPost = { channel: applied.args.channel || parked.draft.channel, title: applied.args.title, body: applied.args.body ?? applied.args.text, topics: applied.args.topics, files: applied.args.files };
      if (!String(sendPost.body || '').trim()) throw httpError(400, 'DRAFT_INVALID', '草稿是空的，没有发');
    }
  }
  const record = sendDraft
    ? state.approvals.decide(params.id, 'rerun', '照草稿发', by, { decidedOn: viaMachine })
    : state.approvals.decide(params.id, decision, body?.note || '', by, { decidedOn: viaMachine, edits, chain: body?.chain === true, always: body?.always === true });
  if (!record) throw httpError(404, 'APPROVAL_NOT_FOUND', '这张卡已经不在了（可能已经处理过，或者那台机器重启过）');
  // A draft the human made too long (1.5.45): said so, the card stays open.
  if (record.editError) throw httpError(400, 'DRAFT_INVALID', record.error);
  if (record.error) throw httpError(409, 'APPROVAL_CONFLICT', record.error);
  // The card a stopped run left open was the question to the human (1.5.65): answered here (this page, the phone,
  // another machine passing it on), the next job for that bot no longer waits on it.
  state.runtime.humanAnswered?.(record.botId, { turnId: record.turnId });
  // A routine's card (1.3.2): "现在跑一次（我看着）" runs that routine now, attended,
  // so the same step asks again and waits for the human; "不用了" just puts it away.
  if (record.status === 'dismissed') {
    state.bus.emit({ type: 'approval.decided', approvalId: record.id, botId: record.botId, turnId: record.turnId, status: record.status, note: record.note, late: true, ...(record.decidedOn ? { decidedOn: record.decidedOn } : {}) });
    if (sendDraft && sendPost) {
      state.runtime.sendParkedDraft({ botId: record.botId, args: sendPost }).catch((err) => state.bus.emit({ type: 'error', botId: record.botId, message: err.message }));
      return { approval: record, sent: { botId: record.botId } };
    }
    if (decision === 'rerun') {
      const routine = state.routines?.findByTurn?.(record.turnId) || null;
      if (!routine) return { approval: record, rerun: null, message: '找不到这个定时任务了（可能已删除）' };
      state.routines.runNow(routine.id, { trigger: 'watched' }).catch((err) => console.error('[routines] watched run failed:', err.message));
      return { approval: record, rerun: { routineId: routine.id, botId: routine.botId } };
    }
    return { approval: record };
  }
  // "以后都允许" (1.2.164): the same kind of step runs unasked for this bot from now on.
  let remembered = null;
  if (body?.always === true && record.status === 'approved' && record.remember) {
    const bot = await getBot(record.botId);
    if (bot) {
      const allowed = [...(bot.policy?.allowed || []).filter((a) => a.key !== record.remember.key), { ...record.remember, at: nowIso() }];
      await updateBot(bot.id, { policy: { ...(bot.policy || {}), allowed } });
      await audit({ kind: 'bot.allowed', botId: bot.id, key: record.remember.key, label: record.remember.label });
      remembered = record.remember;
      state.bus.emit({ type: 'roster.changed', scope: 'bots', action: 'update', botId: bot.id });
    }
  }

  state.bus.emit({
    type: 'approval.decided',
    approvalId: record.id,
    botId: record.botId,
    turnId: record.turnId,
    status: record.status,
    note: record.note,
    late: Boolean(record.late),
    restored: Boolean(record.restored),
    ...(record.decidedOn ? { decidedOn: record.decidedOn } : {}),
  });

  // A card restored after a restart has no live turn behind it. The human's
  // answer still has to mean something, so:
  //   - a live-chat card that was approved replays the one tool call the human
  //     actually approved (it provably had not run yet: pending cards never run);
  //   - an unattended (routine) card is recorded but never replayed - those runs
  //     were already reported as needs_attention, and "approve & re-run a whole
  //     routine" would be a different, bigger promise.
  // Either way the transcript says exactly what happened.
  if (record.restored) {
    const ts = nowIso();
    let note;
    let replay = null;
    // Said in the chat's language and in words, not 「Denied "shell" … Nothing ran.」 (1.5.41 test).
    const what = `「${toolWords(record.toolName) || '这一步'}」`;

    if (record.status === 'approved') {
      replay = await replayRestoredApproval(state, record);
      if (replay.ran) {
        note = replay.ok
          ? `这张卡是应用重启前留下的。你允许了，${what}已经做了；那一轮没有接着往下做，还要做别的就再跟我说一次。`
          : `这张卡是应用重启前留下的。你允许了，${what}做了但没成功：${replay.error || '原因不明'}。那一轮没有接着往下做。`;
        try {
          await appendJsonl(sessionFile(record.botId || 'unknown'), {
            ts,
            kind: 'tool',
            name: record.toolName,
            args: replay.args || {},
            ok: replay.ok,
            risk: record.risk || null,
            output: replay.result ?? null,
            turnId: record.turnId || null,
            restored: true,
          });
        } catch (err) {
          console.error('[approvals] could not append the replayed tool result:', err.message);
        }
        state.bus.emit({
          type: 'tool.result',
          botId: record.botId,
          turnId: record.turnId,
          callId: `restored_${record.id}`,
          name: record.toolName,
          ok: replay.ok,
          risk: record.risk,
          result: replay.result,
          restored: true,
        });
        await audit({
          kind: 'tool.run',
          botId: record.botId,
          turnId: record.turnId,
          tool: record.toolName,
          risk: record.risk,
          decision: 'restored_approval',
          ok: replay.ok,
          args: replay.args || {},
          result: safeJson(replay.result, 1200),
          restored: true,
        });
      } else if (replay.skipped === 'unattended') {
        note = `这张定时任务的卡是应用重启前留下的。你允许了，但那次运行当时没人在，早就停了，所以什么也没做。还需要的话，让这个定时任务再跑一次。`;
      } else {
        note = `这张卡是应用重启前留下的。你允许了，但这一步没法再做（${replay.error}），什么也没做。`;
      }
    } else {
      note = `这张卡是应用重启前留下的。你没有允许，${what}没有做。`;
    }

    if (record.botId) {
      try {
        await appendJsonl(sessionFile(record.botId), {
          ts,
          kind: 'approval',
          approvalId: record.id,
          toolName: record.toolName,
          risk: record.risk,
          reason: record.reason || '',
          decision: record.status,
          note: record.note || '',
          args: record.args || '{}',
          turnId: record.turnId || null,
          restored: true,
        });
        await appendJsonl(sessionFile(record.botId), {
          ts,
          kind: 'assistant',
          text: note,
          system: true,
          restored: true,
          turnId: record.turnId || null,
          source: 'system',
        });
      } catch (err) {
        console.error('[approvals] could not append the restored decision:', err.message);
      }
      state.bus.emit({
        type: 'message',
        botId: record.botId,
        turnId: record.turnId,
        text: note,
        final: true,
        system: true,
        restored: true,
      });
    }
  }
  return { approval: record, ...(remembered ? { remembered } : {}) };
});

/**
 * Replay the single tool call behind a restored, approved live-chat card.
 * Returns {ran, ok, result} or {ran:false, skipped|error}.
 */
async function replayRestoredApproval(state, record) {
  if (record.unattended) return { ran: false, skipped: 'unattended' };
  const tool = state.registry.get(record.toolName);
  if (!tool) return { ran: false, error: `the tool "${record.toolName}" no longer exists` };

  const bot = await getBot(record.botId);
  if (!bot) return { ran: false, error: 'the bot that asked no longer exists' };
  if (!state.registry.isGranted(bot, record.toolName)) {
    return { ran: false, error: `"${record.toolName}" is no longer granted to ${bot.name}` };
  }

  let args;
  try {
    args = JSON.parse(record.args || '{}');
  } catch {
    return { ran: false, error: 'the stored arguments were truncated by the crash' };
  }

  const ctx = {
    bot,
    config: state.config,
    workspaceDir: state.workspaceDir,
    turnId: record.turnId,
    unattended: false,
    depth: 0,
    signal: new AbortController().signal,
    memory,
    skills,
    bots: { listBots, getBot },
    emit: (event) => state.bus.emit({ ...event, botId: bot.id, turnId: record.turnId, restored: true }),
  };

  try {
    const result = await tool.run(args, ctx);
    const ok = result?.ok !== false && !result?.error;
    return {
      ran: true,
      ok,
      result,
      args,
      error: ok ? null : result?.error?.message || 'the tool reported a failure',
    };
  } catch (err) {
    return {
      ran: true,
      ok: false,
      args,
      result: { error: { code: err.code || 'TOOL_FAILED', message: err.message } },
      error: err.message,
    };
  }
}

/** JSON for the audit log, bounded like the agent's own audit records. */
function safeJson(value, max = 1200) {
  try {
    const json = JSON.stringify(value);
    return json.length > max ? `${json.slice(0, max)}...` : json;
  } catch {
    return '(unserialisable)';
  }
}

// --- routines --------------------------------------------------------------

route('GET', /^\/api\/routines$/, async (_req, _res, { state }) => {
  return state.routines.list().map(publicRoutine);
});

route('POST', /^\/api\/routines$/, async (_req, _res, { body, state }) => {
  const created = await state.routines.create(body || {});
  state.bus.emit({ type: 'settings.changed', section: 'routines' });
  return { routine: publicRoutine(created) };
});

route('PATCH', /^\/api\/routines\/(?<id>[^/]+)$/, async (_req, _res, { params, body, state }) => {
  const updated = await state.routines.update(params.id, body || {});
  state.bus.emit({ type: 'settings.changed', section: 'routines' });
  return { routine: publicRoutine(updated) };
});

route('DELETE', /^\/api\/routines\/(?<id>[^/]+)$/, async (_req, _res, { params, state }) => {
  const result = state.routines.remove(params.id);
  state.bus.emit({ type: 'settings.changed', section: 'routines' });
  return result;
});

route('POST', /^\/api\/routines\/(?<id>[^/]+)\/test$/, async (_req, _res, { params, body, state }) => {
  // 「立即运行」 in the app (1.5.41): you pressed it, so you are there - a step that
  // needs your OK waits for you as in a chat, not 「当时没人在，它就先停了」.
  // Not awaited: an answer can take minutes. Without `watched`: the unattended test run.
  if (body?.watched === true) {
    const routine = state.routines.get(params.id);
    if (!routine) throw httpError(404, 'ROUTINE_NOT_FOUND', '找不到这个定时任务了（可能已删除）');
    state.routines.runNow(routine.id, { trigger: 'watched' }).catch((err) => console.error('[routines] watched run failed:', err.message));
    return { started: true, routine: publicRoutine(routine), botId: routine.botId };
  }
  const result = await state.routines.runNow(params.id, { trigger: 'test' });
  return { routine: publicRoutine(result.routine), run: result.run };
});

// --- background videos ----------------------------------------------------------
//   GET /api/media/jobs?botId=&groupId=   -> {jobs:[{id, state, prompt, createdAt, doneAt, path, error}], typicalSec}
// For the "视频生成中 · 已等 3 分 · 通常约 6 分钟" card in the chat that asked.

route('GET', /^\/api\/media\/jobs$/, async (_req, _res, { query, state }) => {
  const all = state.videoJobs ? state.videoJobs.list() : [];
  const botId = query.get('botId') || '';
  const groupId = query.get('groupId') || '';
  const mine = all.filter((j) => (groupId ? j.groupId === groupId : (j.botId === botId || j.reportTo === botId) && !j.groupId));
  // How long videos took here lately (the last ten that finished).
  const took = all.filter((j) => j.state === 'done' && j.doneAt && j.createdAt).slice(-10).map((j) => (j.doneAt - j.createdAt) / 1000);
  const typicalSec = took.length ? Math.round(took.sort((a, b) => a - b)[Math.floor(took.length / 2)]) : null;
  const recent = mine.filter((j) => j.state === 'running' || Date.now() - (j.doneAt || j.createdAt) < 10 * 60 * 1000).slice(-5);
  return {
    jobs: recent.map((j) => ({ id: j.id, state: j.state, prompt: j.prompt, createdAt: j.createdAt, doneAt: j.doneAt || null, path: j.path || '', error: j.error || '' })),
    typicalSec,
  };
});

// --- Tailscale, the way the relay card works (1.5.43) ---------------------------------
//   GET  /api/tailscale            -> {installed, state, address, loginUrl, job, can, url}
//   POST /api/tailscale/install    {authKey?}  install here, then log in (the link, or the key once)
//   POST /api/tailscale/login      -> {loginUrl}   a new login link
//   POST /api/tailscale/uninstall  remove it from this machine
//   POST /api/tailscale/share      {authKey?, machines?}  ask the other machines to install it
//   GET  /api/tailscale/machines   -> {machines:[{machine, installed, state, address, loginUrl, error?}]}
// Installing, logging in, removing and sharing are the human's only (auth.mjs
// isAuthorityRequest), like the relay's. A pasted key is used once: it goes to
// a file Tailscale reads; it is never stored, logged or put in a URL.
// DESK_TAILSCALE_SIMULATE=1 (tests only) walks the card through without installing anything.

let tailscaleMod = null;
function tailscaleHere(state) {
  if (!tailscaleMod) {
    tailscaleMod = createTailscale({
      hubDir: fileURLToPath(new URL('../hub/', import.meta.url)),
      cli: () => tailscaleCli(),
      name: () => selfMachineName(),
    });
  }
  return tailscaleMod;
}

route('GET', /^\/api\/tailscale$/, async (_req, _res, { state }) => {
  const ts = tailscaleHere(state);
  const [st, can] = await Promise.all([ts.status(), ts.can()]);
  // Lamplit's own address on it, once it is up: the way the other devices come in.
  return { ...st, can, url: tailnetUrl(state) || '', address: st.address || '' };
});

route('POST', /^\/api\/tailscale\/install$/, async (req, _res, { body, state }) => {
  const key = String(body?.authKey || '').trim();
  try {
    const job = await tailscaleHere(state).install({ authKey: key });
    await audit({ kind: 'tailscale.install', withKey: Boolean(key), by: req.headers[VIA_HEADER] ? 'peer' : 'human' });
    return { ok: true, job };
  } catch (err) {
    if (err.code === 'TS_BY_HAND') throw httpError(409, err.code, err.command ? `${err.message}\n${err.command}` : err.message);
    throw httpError(err.code === 'TS_RUNNING' ? 409 : 400, err.code || 'TS_FAILED', err.message);
  }
});

route('POST', /^\/api\/tailscale\/login$/, async (_req, _res, { state }) => {
  const out = await tailscaleHere(state).login();
  if (out.error) throw httpError(502, 'TS_LOGIN_FAILED', `没能开始登录：${out.error}`);
  await audit({ kind: 'tailscale.login' });
  return { loginUrl: out.loginUrl || '' };
});

route('POST', /^\/api\/tailscale\/uninstall$/, async (_req, _res, { state }) => {
  try {
    const job = await tailscaleHere(state).uninstall();
    await audit({ kind: 'tailscale.uninstall' });
    return { ok: true, job };
  } catch (err) {
    if (err.code === 'TS_BY_HAND') throw httpError(409, err.code, err.command ? `${err.message}\n${err.command}` : err.message);
    throw httpError(err.code === 'TS_RUNNING' ? 409 : 400, err.code || 'TS_FAILED', err.message);
  }
});

route('POST', /^\/api\/tailscale\/share$/, async (req, _res, { body, state }) => {
  if (req.headers[VIA_HEADER]) throw httpError(403, 'NOT_PASSED_ON', '别的机器转来的请求不会再转给第三台机器');
  const key = String(body?.authKey || '').trim();
  if (key && authKeyProblem(key)) throw httpError(400, 'TS_BAD_KEY', authKeyProblem(key));
  const only = Array.isArray(body?.machines) ? body.machines.map(String) : null;
  const machines = await Promise.all(state.peers.list().filter((p) => !only || only.includes(p.name)).map(async ({ name }) => {
    const peer = state.peers.find(name);
    try {
      const out = await state.peers.json(peer, 'POST', '/api/tailscale/install', { body: key ? { authKey: key } : {}, headers: { [VIA_HEADER]: '1' }, timeoutMs: 20000 });
      return { machine: name, ok: true, state: out?.job?.state || 'running' };
    } catch (err) {
      return { machine: name, ok: false, error: err.code === 'PEER_UNREACHABLE' ? '现在连不上' : err.code === 'NOT_FOUND' ? '那台的 Lamplit 太旧，先更新它' : err.message };
    }
  }));
  await audit({ kind: 'tailscale.share', withKey: Boolean(key), machines: machines.map((m) => ({ machine: m.machine, ok: m.ok })) });
  return { machines };
});

route('GET', /^\/api\/tailscale\/machines$/, async (_req, _res, { state }) => {
  const machines = await Promise.all(state.peers.list().map(async ({ name }) => {
    const peer = state.peers.find(name);
    try {
      const t = await state.peers.json(peer, 'GET', '/api/tailscale', { timeoutMs: 8000 });
      return {
        machine: name,
        installed: t.installed !== undefined ? Boolean(t.installed) : Boolean(t.address),
        state: String(t.state || (t.address ? 'running' : 'missing')),
        address: /^100\.\d+\.\d+\.\d+$/.test(String(t.address || '')) ? t.address : (String(t.address || '').match(/100\.\d+\.\d+\.\d+/)?.[0] || ''),
        loginUrl: safeLoginUrl(t.loginUrl),
        job: t.job && typeof t.job === 'object' ? { state: String(t.job.state || ''), detail: String(t.job.detail || '').slice(0, 200) } : null,
      };
    } catch {
      return { machine: name, error: '现在连不上' };
    }
  }));
  return { machines };
});

// --- daily briefing -----------------------------------------------------------
//   GET /api/briefing           -> {enabled, time, feishu, botId, routineId, lastRun, lastStatus, nextRun}
//   PUT /api/briefing           {enabled, time:"08:30", feishu, botId}   one routine with preset "briefing"
//   GET /api/briefing/data?hours=24   this machine's facts (peers ask for these)

function briefingView(state) {
  const r = state.routines.list().find((x) => x.preset === 'briefing');
  if (!r) return { enabled: false, time: '08:30', feishu: false, botId: null, routineId: null };
  const [m, h] = String(r.schedule).split(' ');
  return {
    enabled: r.enabled,
    time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    feishu: Boolean(r.pushFeishu),
    botId: r.botId,
    routineId: r.id,
    lastRun: r.lastRun,
    lastStatus: r.lastStatus,
    nextRun: r.nextRun,
  };
}

route('GET', /^\/api\/briefing$/, async (_req, _res, { state }) => briefingView(state));

route('PUT', /^\/api\/briefing$/, async (_req, _res, { body, state }) => {
  const time = String(body?.time || '08:30');
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) throw httpError(400, 'BRIEFING_BAD_TIME', 'time is HH:MM, e.g. 08:30');
  const bots = await listBots();
  const botId = bots.some((b) => b.id === body?.botId) ? body.botId : (bots.find((b) => b.primary)?.id || 'chief');
  const fields = {
    name: '每日简报',
    instruction: briefingInstruction(),
    schedule: `${Number(m[2])} ${Number(m[1])} * * *`,
    botId,
    enabled: Boolean(body?.enabled),
    pushFeishu: Boolean(body?.feishu),
  };
  const existing = state.routines.list().find((x) => x.preset === 'briefing');
  if (existing) await state.routines.update(existing.id, fields);
  else await state.routines.create({ ...fields, preset: 'briefing' });
  return briefingView(state);
});

route('GET', /^\/api\/briefing\/data$/, async (_req, _res, { query, state }) => state.collectBriefing(Number(query.get('hours')) || 24));

// --- skills ----------------------------------------------------------------

route('GET', /^\/api\/skills$/, async (_req, _res, { query }) => {
  const botId = query.get('botId');
  const bot = botId ? await getBot(botId) : null;
  const list = bot ? await skills.listSkillsForBot(bot.skills) : await skills.listSkills();
  return list;
});

route('GET', /^\/api\/skills\/(?<name>[^/]+)$/, async (_req, _res, { params }) => {
  const skill = await skills.readSkill(params.name);
  if (!skill) throw httpError(404, 'SKILL_NOT_FOUND', `no skill named "${params.name}"`);
  return { skill: { ...skill, raw: skill.raw } };
});

// --- audit / turns ---------------------------------------------------------

//   GET /api/audit[?limit=&view=important|all|approvals|blocked|takeover|changes]
//   POST /api/audit/takeover {botId, mode}  (the UI reports a takeover)
const AUDIT_VIEWS = {
  important: (r) => (r.kind === 'tool.run' ? r.risk && r.risk !== 'LOW' : r.kind !== 'approval.requested'),
  approvals: (r) => r.kind === 'approval.resolved' || r.kind === 'tool.approval_denied',
  blocked: (r) => r.kind === 'tool.denied' || (r.kind === 'approval.resolved' && r.status !== 'approved'),
  takeover: (r) => r.kind === 'desktop.takeover',
  changes: (r) => r.kind === 'policy.changed' || r.kind === 'bot.abilities',
  all: () => true,
};

// A deleted bot's name (1.5.33): its old records showed bot-x2swd5 instead.
const formerNamesFile = () => path.join(P.dataDir, 'former-bot-names.json');
function rememberFormerName(id, name) {
  try {
    const all = readJsonSync(formerNamesFile(), {}) || {};
    all[id] = String(name).slice(0, 80);
    writeJsonSyncAtomic(formerNamesFile(), all);
  } catch (err) { console.error('[bots] could not keep a deleted bot\'s name:', err.message); }
}
export function formerBotNames() {
  try { return readJsonSync(formerNamesFile(), {}) || {}; } catch { return {}; }
}

route('GET', /^\/api\/audit$/, async (_req, _res, { query }) => {
  const limit = Math.min(Number(query.get('limit')) || 100, 500);
  const view = AUDIT_VIEWS[query.get('view')];
  if (!view) return readAudit({ limit }); // older clients: the raw tail
  const former = formerBotNames();
  return (await readAudit({ limit: 5000 })).filter(view).slice(0, limit)
    .map((r) => (r.botId && former[r.botId] && !r.botName ? { ...r, botName: `${former[r.botId]}（已删除）` } : r));
});

route('POST', /^\/api\/audit\/takeover$/, async (req, _res, { body }) => {
  await audit({
    kind: 'desktop.takeover',
    botId: String(body?.botId || '').slice(0, 80) || null,
    mode: body?.mode === 'view' ? 'view' : 'control',
    from: clientIp(req),
  });
  return { ok: true };
});

route('GET', /^\/api\/turns$/, async (_req, _res, { state }) => {
  return state.runtime.activeTurns();
});

route('POST', /^\/api\/turns\/(?<id>[^/]+)\/cancel$/, async (_req, _res, { params, state }) => {
  const cancelled = state.runtime.cancel(params.id);
  if (!cancelled) throw httpError(404, 'TURN_NOT_FOUND', `no active turn "${params.id}"`);
  return { cancelled: true, turnId: params.id };
});

// --- SSE -------------------------------------------------------------------

route('GET', /^\/api\/stream$/, async (req, res, { query, state }) => {
  const botId = query.get('botId') || '';
  // Your page is open here, not through another machine: the daily note may come from here (1.5.54).
  if (!isHubCall(req, state.security)) state.initiative?.seenHere?.()?.catch?.(() => {});
  // A group stream carries only events tagged with that groupId. Turn events of
  // the coordinator's group turn set it; private bot_message replies do not.
  const groupId = query.get('groupId') || '';
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(`retry: 2000\n: connected ${nowIso()}\n\n`);

  let closed = false;
  // A phone step (1.4.0) goes to the one phone it is for, nowhere else.
  const streamDevice = req.auth?.deviceId || '';
  // Roster edits are global: every window needs them regardless of which bot
  // or group it happens to be looking at.
  const GLOBAL_EVENTS = new Set(['roster.changed', 'ui.command', 'settings.changed', 'attention.changed', 'feishu.changed', 'initiative.say', 'peer.upload']); // peer.upload: 「正在传 12/40…」 for the page that sent it (1.5.64)
  const send = (event) => {
    if (closed) return;
    if (event.to && event.to !== streamDevice) return;
    if (!GLOBAL_EVENTS.has(event.type)) {
      if (botId && event.botId && event.botId !== botId) return;
      if (groupId && event.groupId !== groupId) return;
    }
    try {
      // One `data:` line per event; the UI reads event.type from the payload.
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      closed = true;
    }
  };

  const unsubscribe = state.bus.subscribe(send);
  trackStream(req, res);

  // Heartbeat keeps proxies and idle TCP connections from dropping the stream.
  const heartbeat = setInterval(() => {
    if (closed) return;
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      closed = true;
    }
  }, 15000);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    unsubscribe();
  };
  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('close', cleanup);

  // Never return: this response is owned by the stream until the client leaves.
  return undefined;
});

// ---------------------------------------------------------------------------
// response helpers
// ---------------------------------------------------------------------------

/**
 * A phone on Tailscale away from home goes through a DERP relay, where every
 * byte and every round trip shows. gzip and an ETag turn the 500 KB shell into
 * ~90 KB, and a reload into a 304 with no body at all.
 */
function acceptsGzip(req) {
  return /\bgzip\b/i.test(String(req?.headers?.['accept-encoding'] || ''));
}

function jsonResponse(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const gzip = body.length > 1024 && acceptsGzip(res.req);
  const out = gzip ? zlib.gzipSync(body) : body;
  const headers = withSecurityHeaders(res.req, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': out.length,
    'cache-control': 'no-store',
    vary: 'accept-encoding',
  });
  if (gzip) headers['content-encoding'] = 'gzip';
  res.writeHead(status, headers);
  res.end(out);
}

/** HSTS only over TLS: sending it on plain HTTP would break later http visits. */
function withSecurityHeaders(req, headers) {
  if (isSecureRequest(req)) headers['strict-transport-security'] = 'max-age=15552000; includeSubDomains';
  return headers;
}

function errorResponse(res, status, code, message) {
  if (res.headersSent) {
    res.end();
    return;
  }
  jsonResponse(res, status, { error: { code, message } });
}

/**
 * A folder the human may make the workspace: a full path, not a drive root
 * or the whole system, not Windows' or the OS's own folders, not Nightshift's
 * data folder. -> {ok, path} | {ok:false, error}
 */
export function checkWorkspacePath(raw, { dataDir, platform = process.platform } = {}) {
  const text = String(raw || '').trim().replace(/^"(.*)"$/, '$1');
  const win = platform === 'win32';
  const abs = win ? /^[a-zA-Z]:[\\/]/.test(text) : text.startsWith('/');
  if (!abs) return { ok: false, error: win ? '要填完整路径，比如 D:\\Lamplit 工作区' : '要填完整路径，比如 /home/me/workspace' };
  const p = win ? path.win32.resolve(text) : path.posix.resolve(text);
  const norm = (s) => (win ? s.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() : s.replace(/\/+$/, ''));
  const n = norm(p);
  if (win ? /^[a-z]:$/.test(n) : n === '') return { ok: false, error: '不能把整个磁盘当工作区，选磁盘里的一个文件夹' };
  const system = win
    ? ['c:\\windows', 'c:\\program files', 'c:\\program files (x86)', 'c:\\programdata']
    : ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib64', '/proc', '/root', '/sbin', '/sys', '/usr', '/var'];
  if (system.some((s) => n === s || n.startsWith(`${s}${win ? '\\' : '/'}`))) return { ok: false, error: '不能放在系统文件夹里' };
  if (dataDir) {
    const d = norm(win ? path.win32.resolve(dataDir) : path.posix.resolve(dataDir));
    if (n === d || n.startsWith(`${d}${win ? '\\' : '/'}`) || d.startsWith(`${n}${win ? '\\' : '/'}`)) return { ok: false, error: '不能和 Lamplit 自己的数据文件夹放在一起' };
  }
  return { ok: true, path: p };
}

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error(`request body exceeds ${maxBytes} bytes`);
      err.status = 413;
      err.code = 'BODY_TOO_LARGE';
      throw err;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('request body is not valid JSON');
    err.status = 400;
    err.code = 'BAD_JSON';
    throw err;
  }
}

/**
 * Read a request body as raw bytes, for uploads that are not JSON.
 *
 * An oversized body is drained (without being buffered) before the error is
 * returned: if we stopped reading the moment the limit was passed, a browser
 * uploading 3 MB would usually see a connection reset instead of a JSON
 * AVATAR_TOO_LARGE. Dropping the chunks keeps memory bounded; the socket only
 * carries bytes the client chose to send.
 */
async function readRawBody(req, maxBytes, { code = 'BODY_TOO_LARGE', message } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= maxBytes) chunks.push(chunk);
  }
  if (size > maxBytes) {
    const err = new Error(message || `request body exceeds ${maxBytes} bytes`);
    err.status = 400;
    err.code = code;
    throw err;
  }
  return Buffer.concat(chunks);
}

/** `image/jpg` is what some clients send; treat it as jpeg. */
function avatarMimeFromHeader(value) {
  const declared = String(value || '').split(';')[0].trim().toLowerCase();
  if (declared === 'image/jpg') return 'image/jpeg';
  return AVATAR_MIME_TYPES.includes(declared) ? declared : null;
}

/** The first few bytes are enough to tell these three formats apart. */
function sniffImageType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// ---------------------------------------------------------------------------
// static files
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return errorResponse(res, 405, 'METHOD_NOT_ALLOWED', 'static files are GET/HEAD only');
  }

  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = path.resolve(P.publicDir, relative);

  // Path traversal guard: the resolved file must stay inside public/.
  const publicRoot = P.publicDir.endsWith(path.sep) ? P.publicDir : P.publicDir + path.sep;
  if (target !== P.publicDir && !target.startsWith(publicRoot)) {
    return errorResponse(res, 403, 'FORBIDDEN', 'path escapes the public directory');
  }

  // ENG-06: look at the file first; a browser that already has it costs no read.
  let info;
  try {
    info = await fsp.stat(target);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
      return errorResponse(res, 404, 'NOT_FOUND', `no file at ${pathname}`);
    }
    throw err;
  }
  if (!info.isFile()) return errorResponse(res, 404, 'NOT_FOUND', `no file at ${pathname}`);

  const ext = path.extname(target).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const stamp = `${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}`;
  const etag = `W/"${stamp}"`;

  // The service worker carries this version (and build) in its cache name (1.5.55): a new version is
  // a new worker, and activating it drops the older cache. Small, so always sent whole.
  if (relative === 'sw.js') {
    const body = Buffer.from((await fsp.readFile(target, 'utf8')).replaceAll('__LAMPLIT_VERSION__', VERSION + (BUILD ? `-${BUILD}` : '')), 'utf8');
    res.writeHead(200, withSecurityHeaders(req, { 'content-type': type, 'content-length': body.length, 'cache-control': 'no-cache' }));
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  // Revalidation is the cheap path over a relayed phone link: no body at all.
  if (String(req.headers['if-none-match'] || '') === etag) {
    res.writeHead(304, { etag, 'cache-control': 'no-cache' });
    return res.end();
  }

  const compressible = COMPRESSIBLE_TYPES.has(ext) && info.size > 1024 && acceptsGzip(req);
  const cached = compressible ? gzipCache.get(target) : null;
  let payload;
  if (cached && cached.stamp === stamp) {
    payload = cached.buffer; // already compressed for this version of the file
  } else {
    let data;
    try {
      data = await fsp.readFile(target);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR') {
        return errorResponse(res, 404, 'NOT_FOUND', `no file at ${pathname}`);
      }
      throw err;
    }
    payload = data;
    if (compressible) {
      payload = zlib.gzipSync(data);
      gzipCache.set(target, { stamp, buffer: payload });
      if (gzipCache.size > 40) gzipCache.delete(gzipCache.keys().next().value);
    }
  }

  const headers = withSecurityHeaders(req, {
    'content-type': type,
    'content-length': payload.length,
    'cache-control': 'no-cache',
    vary: 'accept-encoding',
  });
  if (SHELL_PAGES.has(relative)) Object.assign(headers, SHELL_PAGE_HEADERS);
  if (etag) headers.etag = etag;
  if (compressible) headers['content-encoding'] = 'gzip';
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  return res.end(payload);
}

/**
 * The app page itself (SEC-13): no other site may frame it (click-jacking),
 * and the page may only run its own scripts: the page is split into files
 * (ENG-04), so no inline script is allowed at all. Pictures, sounds, other machines'
 * desktops and the reachability probe may come from any http(s) address.
 * Bot-made pages and the desktop viewer keep their own rules: other machines
 * show them in a frame.
 */
const SHELL_PAGES = new Set(['index.html', 'offline.html']);
const SHELL_PAGE_HEADERS = {
  'x-frame-options': 'SAMEORIGIN',
  'cross-origin-opener-policy': 'same-origin',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: http: https:",
    "media-src 'self' data: blob: http: https:",
    "font-src 'self' data:",
    "connect-src 'self' data: blob: http: https: ws: wss:",
    "frame-src 'self' blob: http: https:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; '),
};

/** One cached gzip buffer per static file, keyed by size+mtime. */
const gzipCache = new Map();
const COMPRESSIBLE_TYPES = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md']);

// ---------------------------------------------------------------------------
// projections (what the UI is allowed to see)
// ---------------------------------------------------------------------------

function publicBot(bot) {
  return {
    id: bot.id,
    name: bot.name,
    avatarColor: bot.avatarColor,
    avatar: bot.avatar,
    role: bot.role,
    persona: bot.persona,
    primary: bot.primary,
    tools: bot.tools,
    skills: bot.skills,
    policy: bot.policy,
    model: bot.model || '',
    voice: bot.voice || '',
    ...(bot.eval ? { eval: true } : {}),
    createdAt: bot.createdAt,
  };
}

function publicRoutine(routine) {
  return {
    id: routine.id,
    botId: routine.botId,
    name: routine.name,
    instruction: routine.instruction,
    schedule: routine.schedule,
    kind: routine.kind,
    timezone: routine.timezone,
    enabled: routine.enabled,
    lastRun: routine.lastRun,
    nextRun: routine.nextRun,
    lastStatus: routine.lastStatus,
    runs: routine.runs.slice(-10),
    onlyChanges: Boolean(routine.onlyChanges),
    pushFeishu: Boolean(routine.pushFeishu),
    offPeak: Boolean(routine.offPeak),
    preset: routine.preset || null,
  };
}

/** Session record -> one chat bubble / chip. */
export function toMessageItem(record, index) {
  const base = { id: `${record.turnId || 'turn'}-${index}`, ts: record.ts, turnId: record.turnId || null };
  switch (record.kind) {
    case 'user':
      return { ...base, role: 'user', text: record.text, source: record.source || 'chat', fromBot: record.from || null };
    case 'assistant':
      return { ...base, role: 'assistant', text: record.text, system: Boolean(record.system), source: record.source || 'chat' };
    case 'tool':
      return {
        ...base,
        role: 'tool',
        name: record.name,
        args: record.args || {},
        ok: Boolean(record.ok),
        risk: record.risk || null,
        denied: Boolean(record.denied),
        needsApproval: Boolean(record.needsApproval),
        reason: record.reason || null,
        output: record.output ?? null,
      };
    case 'approval':
      return {
        ...base,
        role: 'approval',
        approvalId: record.approvalId || null,
        tool: record.toolName,
        risk: record.risk || null,
        reason: record.reason || '',
        decision: record.decision || null,
        note: record.note || '',
        args: record.args || '{}',
        // One card for several look-only commands (1.5.40): each one in full.
        ...(record.batch?.commands?.length > 1 ? { batch: record.batch } : {}),
        ...(record.look ? { look: true } : {}),
        // A draft (and the human's edits), a change to a bot, a first hand-off (1.5.45): drawn again from here.
        ...(record.draft ? { draft: record.draft } : {}),
        ...(record.edits ? { edits: record.edits, edited: true } : {}),
        ...(record.adjust ? { adjust: record.adjust } : {}),
        ...(record.handoff ? { handoff: record.handoff } : {}),
        // 1.5.65: what leaves and where (a send), and 「这一轮都允许」 - offered, and whether it was the answer.
        ...(record.send?.text ? { send: record.send } : {}),
        ...(record.chainScope?.keys?.length ? { chainScope: record.chainScope } : {}),
        ...(record.chainAllowed ? { chainAllowed: true } : {}),
      };
    case 'turn':
      return { ...base, role: 'status', status: record.status, summary: record.summary, steps: record.steps,
        // 1.5.67: when it began (what it made is what changed since), and a turn cut off by a restart says so.
        ...(record.startedAt ? { startedAt: record.startedAt } : {}), ...(record.recovered ? { recovered: true } : {}),
        // 1.5.66: stopped for the human (a question, a takeover): the machine that handed it over keeps its board item waiting.
        ...(record.waitingFor ? { waitingFor: record.waitingFor, ...(record.waitingText ? { waitingText: record.waitingText } : {}) } : {}) };
    case 'plan':
      return { ...base, role: 'plan', planId: record.planId, text: record.text || '' };
    default:
      return { ...base, role: 'system', text: record.text || record.kind };
  }
}

function relativeToRoot(file) {
  return path.relative(P.root, file).split(path.sep).join('/');
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

export async function startServer({ port = DEFAULT_PORT, host = HOST } = {}) {
  // Binding beyond loopback is a deliberate, loud decision. Refusing by default
  // is the whole security posture: "no authentication" used to be safe because
  // the socket was local, and now that auth exists it is still opt-in.
  if (!isLoopbackHost(host) && !remoteAccessAllowed()) {
    const err = new Error(
      `refusing to bind ${host}: remote access is disabled. ` +
        'Set ASSIST_ALLOW_REMOTE=1 to expose this assistant to your network (pairing is still required).',
    );
    err.code = 'REMOTE_NOT_ALLOWED';
    throw err;
  }

  const { server, state, makePublicServer, makeRelayLink } = await createAssistant({ port, host });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  // Linux: check once that the bots' commands can run in the sandbox (1.5.3).
  checkSandbox({ workspaceDir: state.config.workspaceDir }).catch((err) => console.error('[sandbox] check failed:', err.message));
  // Undo copies older than 7 days go (1.5.8); once a day after this.
  const prune = () => pruneTrash(state.config.workspaceDir).catch(() => {});
  prune();
  setInterval(prune, 24 * 3600 * 1000).unref();
  // Windows: the bots' commands as lamplit-runner, once it is set up (1.5.7).
  // An added Windows machine's screen gets its password (1.5.53, N2): at every start, so an update brings it to
  // machines set up before; the hub there runs with administrator rights. Elsewhere 体检 says how it stands.
  if (process.platform === 'win32' && process.env.DESK_VNC_SECURE !== '0') {
    (async () => {
      const VNC = await import('./localvnc.mjs');
      if (process.env.DESK_MACHINE_MODE === 'remote' && VNC.hasVncService() && await isElevated()) {
        const r = await secureVncHere();
        console.error(`[desktop] screen password: ${r.state}${r.reason ? ` (${r.reason})` : ''}`);
      } else await refreshVncGuard();
    })().catch((err) => console.error('[desktop] screen password:', err.message));
  }
  if (process.platform === 'win32') {
    // A Windows machine added for the bots makes the account itself (1.5.9).
    autoSetupOnHub(state.config.policy || {}, { workspaceDir: state.config.workspaceDir }).catch((err) => console.error('[runner] setup on this machine:', err.message));
    syncGrants(state.config.policy || {}, { workspaceDir: state.config.workspaceDir, onlyIfChanged: true })
      .then(() => checkRunner({ workspaceDir: state.config.workspaceDir }))
      .catch((err) => console.error('[runner] check failed:', err.message));
  }

  const actualPort = server.address().port;
  const url = `http://${host}:${actualPort}`;
  const remote = !isLoopbackHost(host);
  // A wildcard bind has no address of its own; pick the LAN interface a phone
  // would plausibly be on. A specific bind knows its own address.
  const wildcard = ['0.0.0.0', '::', '[::]', ''].includes(String(host));
  const lanAddress = wildcard ? preferredLanAddress() : host;
  const lanUrl = remote ? lanUrlFor(lanAddress, actualPort) : null;

  // Routes need the real port to build pairing URLs; state is shared by closure.
  state.port = actualPort;
  state.host = host;
  state.lanUrl = lanUrl;
  state.pairingUrl = lanUrl || `http://${isLoopbackHost(host) ? '127.0.0.1' : host}:${actualPort}`;

  // Tunnel-only socket. It stays on 127.0.0.1 and every request on it is
  // flagged non-local, so the tunnel can never inherit "the human's computer".
  const publicStart = Math.min(Math.max(Number(process.env.ASSIST_PUBLIC_PORT) || 4391, 1), 65531);
  let publicPort = null;
  for (let attempt = 0; attempt <= 10 && publicPort == null; attempt += 1) {
    const candidate = publicStart + attempt;
    try {
      const publicServer = makePublicServer();
      await new Promise((resolve, reject) => {
        publicServer.once('error', reject);
        publicServer.listen(candidate, '127.0.0.1', () => {
          publicServer.removeListener('error', reject);
          resolve();
        });
      });
      publicPort = candidate;
      state.publicServer = publicServer;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') {
        console.error('[assistant] public port failed:', err.message);
        break;
      }
    }
  }
  state.publicPort = publicPort;
  if (publicPort) {
    writeJsonSyncAtomic(path.join(P.dataDir, 'public-port.json'), { port: publicPort, updatedAt: nowIso() });
    console.error(`[assistant] public port: http://127.0.0.1:${publicPort} (tunnel only; never local-trusted)`);
  }
  // 「通过中转连接」 (off unless turned on): the tunnel to the relay comes back by itself.
  state.relayLink = makeRelayLink();
  state.relayLink.start();
  // The other machines' relay addresses, learned while they answer another way (3.6).
  const learnRelays = () => state.peers.learnRelays().catch(() => {});
  setTimeout(learnRelays, 15000).unref();
  setInterval(learnRelays, 10 * 60 * 1000).unref();
  // Automatic backups to the folder the human picked (1.5.54), when they are due.
  state.backupScheduler = backupModule.startScheduler({ info: () => ({ appVersion: VERSION, machine: selfMachineName() }), log: (m) => console.error(`[backup] ${m}`) });

  // A funnel the human left on comes back after a restart; failure is logged,
  // never fatal (the tunnel is optional).
  if (publicPort) {
    restoreFunnel(publicPort)
      .then((view) => {
        if (view?.enabled && view.address) console.error(`[assistant] funnel: ${view.address}`);
      })
      .catch((err) => console.error('[assistant] funnel restore failed:', err.message));
  }

  // Machine-readable readiness line (parsed by the smoke test); human logs go
  // to stderr so stdout stays clean.
  console.log(
    JSON.stringify({
      event: 'ready',
      port: actualPort,
      publicPort,
      url,
      provider: state.model.provider,
      workspace: state.workspaceDir,
      lanUrl,
      requireAuth: Boolean(state.requireAuth),
    }),
  );
  console.error(`[assistant] listening on ${url} (model: ${state.model.provider}/${state.model.model})`);
  console.error(`[assistant] workspace: ${state.workspaceDir}`);
  console.error(`[assistant] data:      ${P.dataDir}`);

  // Always print where a phone should connect to, and say plainly whether that
  // is actually reachable. The requirement is "print the LAN URL on boot".
  const candidates = listLanAddresses();
  const shownAddress = remote ? lanAddress : preferredLanAddress();
  if (remote) {
    console.error(
      `[assistant] WARNING: remote access enabled (ASSIST_ALLOW_REMOTE=1). ` +
        'Anyone on this network who pairs with the code can use this assistant.',
    );
    if (lanUrl) {
      console.error(`[assistant] LAN URL: ${lanUrl}`);
    } else {
      console.error(`[assistant] LAN URL: (bound to ${host}, but no non-internal IPv4 address was found)`);
    }
  } else {
    const wouldBe = shownAddress ? lanUrlFor(shownAddress, actualPort) : '(no LAN address found)';
    console.error(`[assistant] LAN URL: ${wouldBe} (not listening there - set ASSIST_ALLOW_REMOTE=1 and HOST=0.0.0.0)`);
  }
  if (candidates.length > 1) {
    const others = candidates.filter((entry) => entry.address !== shownAddress);
    if (others.length) {
      console.error(
        `[assistant] other interfaces: ${others.map((entry) => lanUrlFor(entry.address, actualPort)).join(', ')}`,
      );
    }
  }
  // Only to a person at a terminal (1.5.32): the desktop app writes the hub's
  // output to startup.log, which any program on this computer can read.
  console.error(process.stderr.isTTY
    ? `[assistant] pairing code: ${state.security.code} (also shown in Settings)`
    : '[assistant] pairing code: shown in Settings -> 手机和外网 (not written to logs)');

  let closing = false;
  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    console.error(`[assistant] ${signal} received - shutting down`);
    try {
      state.routines.stop();
      state.runtime.cancelAll('server shutting down');
      state.approvals.shutdown('server shutting down');
      state.mcp?.stopAll();
    } catch (err) {
      console.error('[assistant] shutdown cleanup failed:', err.message);
    }
    server.close(() => {
      console.error('[assistant] closed');
      process.exit(0);
    });
    try { state.publicServer?.close(); } catch { /* already gone */ }
    // SSE connections are long-lived by design: close them so server.close()
    // can actually finish instead of waiting for a browser tab to go away.
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    if (typeof state.publicServer?.closeAllConnections === 'function') state.publicServer.closeAllConnections();
    // If a socket refuses to close, leave anyway.
    const force = setTimeout(() => process.exit(0), 3000);
    if (typeof force.unref === 'function') force.unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[assistant] unhandled rejection:', reason);
  });

  return { server, state, port: actualPort, url };
}

/**
 * A mistake in one connection's handler does not end every task (1.5.81): it is written down and the process
 * stays. More than `limit` of them within `windowMs` is no longer one connection: then it leaves, and
 * whatever started it starts it afresh, as before.
 */
export function crashGuard({ limit = 5, windowMs = 60_000, now = Date.now } = {}) {
  const seen = [];
  return () => {
    const t = now();
    seen.push(t);
    while (seen.length && t - seen[0] > windowMs) seen.shift();
    return seen.length > limit ? 'leave' : 'stay';
  };
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const guard = crashGuard();
  process.on('uncaughtException', (err) => {
    console.error('[assistant] uncaught exception, still running:', err);
    if (guard() === 'leave') {
      console.error('[assistant] too many uncaught exceptions in a minute, leaving to be started afresh');
      process.exit(1);
    }
  });
  startServer().catch((err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[assistant] port ${DEFAULT_PORT} is already in use. Set PORT to a free port (PORT=0 picks one).`);
    } else if (err.code === 'REMOTE_NOT_ALLOWED') {
      console.error(`[assistant] ${err.message}`);
    } else {
      console.error('[assistant] failed to start:', err);
    }
    process.exit(1);
  });
}
