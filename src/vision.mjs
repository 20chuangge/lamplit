/**
 * vision.mjs - let a text-only chat model (DeepSeek) see images.
 *
 * The bot calls the image_view tool with a workspace image (an attachment, a
 * screenshot it took) and a question; this module sends the picture to an
 * OpenAI-compatible vision model and returns what it sees as text.
 *
 * Which vision service, in order:
 *   1. its own settings  data/vision.json {baseUrl, model, apiKey}
 *   2. the voice service when that is SiliconFlow (same key, a VL model)
 *   3. the chat model's provider when it has a vision model (SiliconFlow,
 *      OpenAI, DashScope, Zhipu)
 * So someone who set up voice input with SiliconFlow gets vision for free.
 * The key is write-only: publicVision() reports hasKey only.
 */

import fsp from 'node:fs/promises';
import path from 'node:path';
import { P, readJson, writeJsonAtomic } from './store.mjs';

/** 「（api.example.com）」 for a service's address, '' when it has none. */
export function hostNote(url) {
  try { return `（${new URL(String(url)).hostname}）`; } catch { return ''; }
}
/** A paid service saying the account has no money left (1.5.96): HTTP 402, or its own words for it. */
export function outOfMoney(status, detail = '') {
  return Number(status) === 402
    || /insufficient.{0,20}(balance|credit|quota|fund)|余额不足|账户欠费|已欠费|额度(已经?)?用(完|尽)|exceeded your current quota/i.test(String(detail || ''));
}

const VISION_FILE = path.join(P.dataDir, 'vision.json');

export const VISION_PROVIDERS = [
  // 8B first: on a phone screenshot it read the text as well as 32B and answered about 3x faster
  // (7.7 s vs 24 s for the default question, 19 s vs 68 s for a full transcription).
  { id: 'siliconflow', label: '硅基流动 Qwen3-VL-8B（快，截图和文字够用）', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3-VL-8B-Instruct', keyUrl: 'https://cloud.siliconflow.cn/account/ak' },
  { id: 'siliconflow-32b', label: '硅基流动 Qwen3-VL-32B（更准，慢约 3 倍）', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3-VL-32B-Instruct', keyUrl: 'https://cloud.siliconflow.cn/account/ak' },
  { id: 'dashscope', label: '阿里云百炼 通义千问 VL', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-vl-max', keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1' },
  { id: 'zhipu', label: '智谱 GLM-4V（有免费模型）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4v-flash', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys' },
  { id: 'openai', label: 'OpenAI GPT-4o mini', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys' },
  // 1.5.96: one account for looking, pictures and videos.
  // 1.5.98: the model named in 1.5.96 (google/gemini-2.5-flash) was no longer served there - checked against its public list.
  // 1.5.99: and its maker refuses some accounts by where they are (12-03: 「prohibited due to a violation of provider
  // Terms Of Service」 on every look) - the listed choice is a model whose maker does not.
  { id: 'openrouter', label: 'OpenRouter Qwen 3.8 Flash（需要海外网络）', baseUrl: 'https://openrouter.ai/api/v1', model: 'qwen/qwen3.8-flash', keyUrl: 'https://openrouter.ai/settings/keys' },
  { id: 'custom', label: '自定义（OpenAI 兼容）', baseUrl: '', model: '', keyUrl: '' },
];
export const VISION_PRESET = VISION_PROVIDERS[0];

/** Chat providers whose key also opens a vision model. */
const FROM_CHAT_PROVIDER = {
  siliconflow: 'Qwen/Qwen3-VL-8B-Instruct',
  openai: 'gpt-4o-mini',
  qwen: 'qwen-vl-max',
  dashscope: 'qwen-vl-max',
  zhipu: 'glm-4v-flash',
};

export const IMAGE_MAX_BYTES = 12 * 1024 * 1024;
const MIME_BY_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' };

function visionError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

const trimUrl = (v) => String(v || '').trim().replace(/\/+$/, '');

export async function loadVision() {
  const raw = await readJson(VISION_FILE, null);
  if (!raw || typeof raw !== 'object') return { baseUrl: '', model: '', apiKey: '' };
  return { baseUrl: trimUrl(raw.baseUrl), model: String(raw.model || '').trim(), apiKey: String(raw.apiKey || '').trim() };
}

/** Patch {baseUrl?, model?, apiKey?}; apiKey "" clears it. */
export async function saveVision(current, patch = {}) {
  const next = { ...current };
  if (patch.baseUrl !== undefined) {
    const url = trimUrl(patch.baseUrl);
    if (url && !/^https?:\/\//i.test(url)) throw visionError(400, 'INVALID_BASE_URL', 'baseUrl must start with http:// or https://');
    next.baseUrl = url;
  }
  if (patch.model !== undefined) next.model = String(patch.model || '').trim().slice(0, 200);
  if (patch.apiKey !== undefined) {
    if (typeof patch.apiKey !== 'string') throw visionError(400, 'INVALID_API_KEY', 'apiKey must be a string');
    next.apiKey = patch.apiKey.trim();
  }
  await writeJsonAtomic(VISION_FILE, { ...next, updatedAt: new Date().toISOString() });
  try { await fsp.chmod(VISION_FILE, 0o600); } catch { /* Windows */ }
  return next;
}

/**
 * The service image_view will use, or null.
 * @param {object} vision  own settings
 * @param {object} ctx     {settings, chatKey, voice} for the fallbacks
 */
export function resolveVision(vision, { settings, chatKey, voice } = {}) {
  if (vision?.apiKey) {
    return { source: 'own', baseUrl: vision.baseUrl || VISION_PRESET.baseUrl, model: vision.model || VISION_PRESET.model, apiKey: vision.apiKey };
  }
  const voiceBase = trimUrl(voice?.baseUrl || 'https://api.siliconflow.cn/v1');
  if (voice?.apiKey && /siliconflow\.cn/.test(voiceBase)) {
    return { source: 'voice', baseUrl: voiceBase, model: vision?.model || VISION_PRESET.model, apiKey: voice.apiKey };
  }
  const fromChat = FROM_CHAT_PROVIDER[settings?.provider];
  if (fromChat && chatKey) {
    return { source: 'model', baseUrl: trimUrl(settings.baseUrl), model: vision?.model || fromChat, apiKey: chatKey };
  }
  return null;
}

export function publicVision(vision, ctx) {
  const active = resolveVision(vision, ctx);
  return {
    available: Boolean(active),
    source: active?.source || null,
    baseUrl: active?.baseUrl || vision.baseUrl || '',
    model: active?.model || vision.model || '',
    hasKey: Boolean(vision.apiKey),
    preset: VISION_PRESET,
    providers: VISION_PROVIDERS,
  };
}

export function imageMime(file) {
  return MIME_BY_EXT[path.extname(String(file)).toLowerCase()] || null;
}

/**
 * 1.5.98: a model name a service has stopped serving is sent as the one that took its place - a saved setting
 * (or the name typed without its maker) keeps working instead of failing every look with 「模型名不对」.
 */
const RETIRED_MODELS = { 'openrouter.ai': { 'google/gemini-2.5-flash': 'google/gemini-3.8-flash', 'gemini-2.5-flash': 'google/gemini-3.8-flash' } };
/**
 * 1.5.99: a service that passes many makers' models on: when one maker refuses this account (not the key,
 * not the money - where the account is), the look is asked of the next model instead of failing.
 */
const NEXT_MODELS = { 'openrouter.ai': ['qwen/qwen3.8-flash', 'x-ai/grok-4.3'] };
const REFUSED = new Set();
export const makerRefuses = (status, detail) => status === 403 && /terms of service|not available in your (region|country)|unsupported (region|country)|地区|地域/i.test(String(detail || ''));
export function modelsToTry(baseUrl, model) {
  let host = '';
  try { host = new URL(String(baseUrl || '')).hostname; } catch { /* not an address */ }
  const first = servedModel(baseUrl, model);
  return [first, ...(NEXT_MODELS[host] || []).filter((m) => m !== first)];
}
export function servedModel(baseUrl, model) {
  let host = '';
  try { host = new URL(String(baseUrl || '')).hostname; } catch { /* not an address */ }
  return RETIRED_MODELS[host]?.[String(model || '').trim()] || model;
}

/** Room for the answer; the second ask after an empty one gets more (1.5.104). */
export const VISION_MAX_TOKENS = 1500;
export const VISION_MAX_TOKENS_AGAIN = 4000;
/** 1.5.112: the first answer was cut before a word (all of it thinking): 4000 was cut the same way (12-05, twice). */
export const VISION_MAX_TOKENS_CUT = 12000;
export const VISION_STRAIGHT = '\n\n（直接回答，只写看到的，不要长时间思考。）';

/** Ask the vision model about one image. -> {text, model, latencyMs} */
export async function describeImage(service, bytes, mime, question, { timeoutMs = 150000, fetchImpl = fetch } = {}) {
  if (!service) {
    throw visionError(409, 'VISION_NOT_CONFIGURED', '还没有配置看图模型：在「设置 → 模型 → 看图」里选一个服务并填密钥（硅基流动的密钥就能用）');
  }
  if (!bytes?.length) throw visionError(400, 'EMPTY_IMAGE', '图片是空的');
  if (bytes.length > IMAGE_MAX_BYTES) throw visionError(400, 'IMAGE_TOO_LARGE', '图片超过 12 MB，先缩小再看');
  const prompt = String(question || '').trim()
    || '简要说明这张图片：是什么（界面截图的话是什么页面、处于什么状态），以及最重要的信息和文字（文字原样写出）。不要逐项罗列所有图标，不要分析和总结，300 字以内。用中文回答。';
  const started = Date.now();
  let res;
  let raw = '';
  let detail = '';
  let used = service.model;
  const queue = modelsToTry(service.baseUrl, service.model);
  const ask = async (model, maxTokens, words = prompt) => {
    try {
      return await fetchImpl(`${service.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${service.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          temperature: 0.2,
          messages: [{
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}` } },
              { type: 'text', text: words },
            ],
          }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw visionError(502, 'VISION_UNREACHABLE', `连不上看图模型：${err.name === 'TimeoutError' ? '超时' : err.message}`);
    }
  };
  for (const [at, model] of queue.entries()) {
  // What a maker refused once is not asked again while this hub runs (each look would pay the round trip).
  if (REFUSED.has(`${service.baseUrl}|${model}`) && at < queue.length - 1) continue;
  used = model;
  res = await ask(model, VISION_MAX_TOKENS);
  raw = await res.text();
  if (res.ok) break;
  detail = raw.slice(0, 200);
  try { const j = JSON.parse(raw); detail = j.error?.message || j.message || detail; } catch { /* text */ }
  if (!makerRefuses(res.status, detail)) break;
  REFUSED.add(`${service.baseUrl}|${model}`);
  if (at >= queue.length - 1) break;
  }
  if (!res.ok) {
    // 1.5.96: an account with no money left is its own answer - the human has to top it up, a retry does not help.
    // Which service, by name: the human had money at another one and looked there (12-02).
    if (outOfMoney(res.status, detail)) throw visionError(502, 'VISION_NO_MONEY', `看图服务${hostNote(service.baseUrl)}的账户余额不足，充值之前看不了图（服务原话：${detail}）`);
    // 1.5.99: refused by the model's maker is not a bad key (12-03: 「密钥无效或没有权限」 sent the human to a key that was fine).
    const hint = makerRefuses(res.status, detail) ? `模型 ${used} 的提供方不对这个账户或所在地区开放，在「设置 → 模型 → 看图」换一个模型`
      : res.status === 401 || res.status === 403 ? '密钥无效或没有权限' : res.status === 404 ? '模型名不对，或这个服务不支持看图' : `HTTP ${res.status}`;
    throw visionError(502, 'VISION_FAILED', `看图失败（${hint}）：${detail}`);
  }
  let text = '';
  let usage = null;
  let cut = false;
  const readAnswer = () => {
    try {
      const json = JSON.parse(raw);
      text = String(json.choices?.[0]?.message?.content || '');
      // Out of room before a word of the answer (a model that thinks first spends the room on thinking).
      cut = json.choices?.[0]?.finish_reason === 'length';
      // Its tokens, for the cost page (1.5.50, B5): both asks when it was asked twice.
      const u = json.usage && typeof json.usage === 'object' ? json.usage : null;
      if (u && usage) { usage = { ...usage }; for (const k of Object.keys(u)) if (typeof u[k] === 'number') usage[k] = (Number(usage[k]) || 0) + u[k]; } else usage = u || usage;
    } catch { text = ''; }
  };
  readAnswer();
  // 1.5.104: an answer with nothing in it is asked for once more, with more room (12-03, twice in one day on two
  // machines: 「看图模型没有返回内容」 and the bot went on without having seen the page). A second empty one is said.
  if (!text.trim()) {
    // 1.5.112: cut before a word -> three times the room and the words to answer straight; a second ask that
    // does not get through leaves it at 「没有返回内容」 (it said 「连不上」 of a service that had just answered).
    const wasCut = cut;
    let again = null;
    try { again = await ask(used, wasCut ? VISION_MAX_TOKENS_CUT : VISION_MAX_TOKENS_AGAIN, wasCut ? prompt + VISION_STRAIGHT : prompt); } catch { again = null; }
    if (again?.ok) { raw = await again.text(); readAnswer(); }
  }
  if (!text.trim()) throw visionError(502, 'VISION_EMPTY', `看图模型没有返回内容（问了两次${cut ? '，都是输出上限用完了还没开始回答' : ''}）`);
  return { text: text.trim(), model: used === servedModel(service.baseUrl, service.model) ? service.model : used, latencyMs: Date.now() - started, usage };
}
