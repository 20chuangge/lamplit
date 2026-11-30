// Other machines this hub can work with directly ("peers"). The desktop client
// knows every machine and holds a pairing token for each; it hands each hub the
// list of the others (name, LAN and Tailscale address, token). Hubs then talk
// to each other without the client: a bot here can hand work to a bot there
// and move files, even while the laptop is closed.
//
// data/peers.json [{name, url, tailnetUrl, relay?, token}] - tokens never leave through
// any route. This computer's own hub listens on loopback only, so other
// machines cannot call into it; it can still call out to them.

import fsp from 'node:fs/promises';
import { readJson, writeJsonAtomic } from './store.mjs';
import { cleanDescriptor, relayFetch } from './relaylink.mjs';
import { createDirectDialer } from './direct.mjs';

const clean = (u) => String(u || '').trim().replace(/\/+$/, '');

/**
 * A machine nobody named, by its hostname: a VM's "ubuntu-VMware-Virtual-
 * Platform" becomes "ubuntu", and Windows' made-up "DESKTOP-…" / "LAPTOP-…"
 * becomes "Windows 电脑" (1.2.168: Rocky listed the computer as "LAPTOP-…").
 */
export function friendlyHostname(hostname) {
  const h = String(hostname || '').trim();
  if (/^(DESKTOP|LAPTOP)-[A-Z0-9]{4,}$/i.test(h)) return 'Windows 电脑';
  return /^(.*?)-(vmware|virtualbox|virtual|platform)/i.exec(h)?.[1] || h;
}

/**
 * A machine's own address that is plain http to a public IPv4 (the same rule as the desktop app's, 1.5.78): what
 * goes there - this machine's login for it, every question and answer - crosses the internet in the clear.
 */
export function inTheClear(url) {
  const m = /^http:\/\/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d+)?(?:\/|$)/.exec(String(url || ''));
  if (!m || m.slice(1).some((x) => Number(x) > 255)) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10 || a === 127 || a === 0 || a >= 224) return false;
  if ((a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)) return false;
  return true;
}

/**
 * The addresses one machine may be asked at (1.5.80). The machines asked each other at their own address first,
 * and for a server on the internet that was plain http: found 11-30 in the latency list, two days after the
 * desktop app had stopped doing it. With a Tailscale address or a relay address known, the plain one is left out.
 */
export function waysTo(peer, { noRelay = false } = {}) {
  const sealed = Boolean(peer?.tailnetUrl || peer?.relay);
  const own = sealed && inTheClear(peer?.url) ? '' : peer?.url;
  return [own, peer?.tailnetUrl, noRelay ? '' : relayBase(peer)].filter(Boolean);
}

/** A peer's relay address as a candidate base ("relay:<id>"), next to its URLs. */
const relayBase = (peer) => (peer?.relay ? `relay:${peer.relay.id}` : '');

export function createPeers({ file, fetchImpl = fetch, relayFetchImpl = relayFetch, directWanted = () => false, directOptions = {} } = {}) {
  let peers = [];
  const rosters = new Map(); // name -> {at, bots}

  // 直连 (1.5.46): a machine reached through the relay is tried directly too,
  // asked with this machine's token for it (only paired machines punch).
  const dialer = createDirectDialer({
    ...directOptions,
    offer: async (desc, body) => {
      const peer = peers.find((p) => p.relay?.id === desc.id);
      if (!peer) throw Object.assign(new Error('not one of ours'), { code: 'DIRECT_OFF' });
      const res = await relayFetchImpl(desc, '/api/direct/offer', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${peer.token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(data?.error?.message || `HTTP ${res.status}`), { code: data?.error?.code || 'DIRECT_OFFER_FAILED' });
      return data;
    },
  });

  async function save() {
    await writeJsonAtomic(file, peers);
    try { await fsp.chmod(file, 0o600); } catch { /* Windows */ }
  }

  /** The peer a bot means: by machine name (any case, partial ok) or address. */
  function find(ref) {
    const r = String(ref || '').trim().toLowerCase();
    if (!r) return null;
    return peers.find((p) => p.name.toLowerCase() === r || clean(p.url).toLowerCase() === clean(r))
      || peers.find((p) => p.name.toLowerCase().includes(r) || r.includes(p.name.toLowerCase()))
      || null;
  }

  // A paused link (1.5.65): for a few minutes this hub acts as if that machine were unreachable - every call
  // in flight is cut and new ones fail at once. Memory only, gone with a restart. The collaboration eval uses
  // it to drop a machine it may not switch off (the human's cloud server).
  const paused = new Map(); // name -> until (ms)
  const epochs = new Map(); // name -> AbortController of the calls since the last pause
  const epochOf = (name) => { let c = epochs.get(name); if (!c || c.signal.aborted) { c = new AbortController(); epochs.set(name, c); } return c; };
  function linkCut(name) {
    const until = paused.get(name) || 0;
    if (until <= Date.now()) { paused.delete(name); return null; }
    return Object.assign(new Error(`连不上「${name}」（这条连接暂停了，还有 ${Math.ceil((until - Date.now()) / 1000)} 秒）`), { code: 'PEER_UNREACHABLE', paused: true });
  }

  // The address that answered last, per machine (1.5.28): tried first next
  // time. A LAN address that cannot be reached from here (another network) made
  // every call wait for its timeout before trying the Tailscale one.
  const lastGood = new Map();
  // And how it went (1.5.61, the machine menu): that address, or through the relay - directly or not.
  const lastWay = new Map();

  /** How this machine reached a peer last: {kind: lan|tailscale|public, address} | {kind: direct|relay}; null before any answer. */
  function way(name) {
    const w = lastWay.get(name);
    if (!w) return null;
    if (w.base.startsWith('relay:')) return { kind: w.direct ? 'direct' : 'relay' };
    let host = '';
    try { host = new URL(w.base).hostname; } catch { return null; }
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || /\.ts\.net$/i.test(host)) return { kind: 'tailscale', address: host };
    if (/^(10|127)\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|\.local$|^localhost$/i.test(host)) return { kind: 'lan', address: host };
    return { kind: 'public', address: host };
  }

  /** One request to a peer: the address that worked last, else its LAN address, then its Tailscale address.
   *  `base` forces a single address (the machine list probes both in parallel). */
  async function call(peer, method, path, { body, raw, headers = {}, timeoutMs = 20000, signal, base, noRelay = false } = {}) {
    const cut = linkCut(peer.name);
    if (cut) throw cut;
    // Every call (and a stream's body) also ends when the link is paused (1.5.65, pause()).
    const epoch = epochOf(peer.name).signal;
    signal = signal ? AbortSignal.any([signal, epoch]) : epoch;
    let lastErr = null;
    // The relay comes last (第 1 步原型): it works from anywhere, but it is the long way.
    const known = waysTo(peer, { noRelay });
    if (base && typeof base === 'object') base = relayBase(peer) || undefined;
    // A probe of one address: not the plain one either, when there is a sealed way.
    if (typeof base === 'string' && inTheClear(base) && (peer.tailnetUrl || peer.relay)) throw Object.assign(new Error(`连不上「${peer.name}」（它的公网地址不加密，不走这条路）`), { code: 'PEER_UNREACHABLE' });
    const good = lastGood.get(peer.name);
    const bases = base ? [base] : (good && known.includes(good) ? [good, ...known.filter((b) => b !== good)] : known);
    for (const candidate of bases) {
      try {
        const send = candidate.startsWith('relay:') ? (_u, init) => relayFetchImpl(peer.relay, path, { ...init, direct: directWanted() ? dialer : null }) : fetchImpl;
        const res = await send(`${clean(candidate)}${path}`, {
          method,
          headers: { authorization: `Bearer ${peer.token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
          body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        });
        if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`「${peer.name}」不认这台机器的凭据（需要在 Lamplit 客户端里重新配对那台机器）`), { code: 'PEER_UNAUTHORIZED' });
        // 502/503/504 that is not Lamplit's own JSON came from something in the
        // way (a proxy such as Clash answering for an address it cannot reach):
        // that address is not the machine; try the next one, the relay last (1.5.36).
        if (res.status >= 502 && res.status <= 504 && !candidate.startsWith('relay:') && !/json/i.test(res.headers.get('content-type') || '')) {
          await res.body?.cancel().catch(() => {});
          throw Object.assign(new Error(`HTTP ${res.status}（不是那台机器回的，多半是代理）`), { code: 'PEER_PROXY_ERROR' });
        }
        if (known.includes(candidate)) lastGood.set(peer.name, candidate);
        lastWay.set(peer.name, { base: candidate, direct: Boolean(res.viaDirect) });
        // Which way it went (第 2 步: the desktop app says "through the relay").
        if (candidate.startsWith('relay:')) {
          try { Object.defineProperty(res, 'viaRelay', { value: true }); } catch { /* frozen */ }
        }
        return res;
      } catch (err) {
        if (epoch.aborted) throw linkCut(peer.name) || Object.assign(new Error(`连不上「${peer.name}」（连接断了）`), { code: 'PEER_UNREACHABLE' });
        if (err.code === 'PEER_UNAUTHORIZED' || signal?.aborted) throw err;
        lastErr = err;
      }
    }
    throw Object.assign(new Error(`连不上「${peer.name}」（${lastErr?.message || '没有可用地址'}）`), { code: 'PEER_UNREACHABLE' });
  }

  async function json(peer, method, path, opts) {
    const res = await call(peer, method, path, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data?.error?.message || `「${peer.name}」返回 ${res.status}`), { code: data?.error?.code || 'PEER_ERROR' });
    return data;
  }

  return {
    /** Pause the link to a machine for `ms` (at most 5 minutes; 0 resumes it). Returns the time it ends, 0, or null (no such machine). */
    pause(name, ms) {
      if (!peers.some((p) => p.name === name)) return null;
      const wait = Math.max(0, Math.min(Number(ms) || 0, 5 * 60 * 1000));
      if (!wait) { paused.delete(name); return 0; }
      const until = Date.now() + wait;
      paused.set(name, until);
      epochs.get(name)?.abort();
      rosters.delete(name);
      return until;
    },
    /** When a paused link resumes (ms), or 0. */
    pausedUntil(name) { return linkCut(name) ? paused.get(name) : 0; },

    async load() {
      const raw = await readJson(file, []);
      peers = Array.isArray(raw)
        ? raw.filter((p) => p && p.name && p.url && p.token).map((p) => {
          const relay = cleanDescriptor(p.relay);
          const { relay: _drop, ...rest } = p;
          return relay ? { ...rest, relay } : rest;
        })
        : [];
    },

    /** Replace the list (the desktop client sends it). */
    async set(list) {
      const before = new Map(peers.map((p) => [p.name, p]));
      peers = (Array.isArray(list) ? list : []).slice(0, 30).map((p) => {
        const name = String(p?.name || '').trim().slice(0, 60);
        // A relay address learned earlier stays when the list does not carry one.
        const relay = cleanDescriptor(p?.relay) || before.get(name)?.relay || null;
        return { name, url: clean(p?.url), tailnetUrl: clean(p?.tailnetUrl), ...(relay ? { relay } : {}), token: String(p?.token || '').trim() };
      }).filter((p) => p.name && /^https?:\/\//.test(p.url) && /^[A-Za-z0-9._~-]{8,200}$/.test(p.token));
      rosters.clear();
      await save();
      return this.list();
    },

    /** What a route or a bot may see: never the tokens. */
    list() {
      return peers.map((p) => ({ name: p.name, url: p.url, tailnetUrl: p.tailnetUrl || '', ...(p.relay ? { relay: p.relay } : {}) }));
    },

    /**
     * Ask every machine for its relay address while it is reachable (at home,
     * on Tailscale), so it can still be reached through the relay later. A
     * machine that turned its relay off is forgotten there too.
     */
    async learnRelays() {
      let changed = false;
      await Promise.all(peers.map(async (p) => {
        try {
          const res = await call(p, 'GET', '/api/relay-link', { timeoutMs: 6000 });
          if (!res.ok) return;
          const view = await res.json().catch(() => null);
          if (!view || typeof view !== 'object' || !('descriptor' in view)) return;
          const relay = cleanDescriptor(view.descriptor);
          if (JSON.stringify(relay || null) !== JSON.stringify(p.relay || null)) {
            if (relay) p.relay = relay; else delete p.relay;
            changed = true;
          }
        } catch { /* off or away: keep what we knew */ }
      }));
      if (changed) await save();
      return changed;
    },

    find,
    call,
    json,
    way,
    /** The direct dialer while 「先试直连」 is on, else null (1.5.47: the desktop window's relay door uses it too). */
    directDialer: () => (directWanted() ? dialer : null),
    /** 直连 (1.5.46): 'direct' | 'relay' for a machine's relay address. */
    directRoute: (peer) => (peer?.relay ? dialer.route(peer.relay.id) : 'relay'),
    /** The network or the setting changed: drop direct links to the machines. */
    resetDirect: () => dialer.reset(),

    /** The bots on every peer (cached 5 min; unreachable peers are skipped). */
    async rosters({ fresh = false } = {}) {
      const out = [];
      await Promise.all(peers.map(async (p) => {
        const hit = rosters.get(p.name);
        if (!fresh && hit && Date.now() - hit.at < 5 * 60 * 1000) { out.push({ machine: p.name, bots: hit.bots }); return; }
        try {
          const data = await json(p, 'GET', '/api/bots', { timeoutMs: 5000 });
          const bots = (data.bots || data || []).map((b) => ({ id: b.id, name: b.name, role: b.role || '', primary: Boolean(b.primary) }));
          rosters.set(p.name, { at: Date.now(), bots });
          out.push({ machine: p.name, bots });
        } catch { /* off or away */ }
      }));
      return out;
    },
  };
}
