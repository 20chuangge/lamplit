/**
 * providers.mjs - the catalogue of model providers Desk can talk to.
 *
 * There are only two wire formats in the world that matter here:
 *
 *   openai     /chat/completions with tools - covers almost everything worth
 *              using (OpenAI itself is spoken to through /responses since
 *              1.5.110 - same kind, see model.mjs): OpenAI, DeepSeek, Kimi, 智谱 GLM, 通义千问, MiniMax,
 *              混元, 讯飞星火, 硅基流动, OpenRouter, Groq, Together, Grok,
 *              Ollama / LM Studio / vLLM 本地, and even Gemini's
 *              OpenAI-compatibility endpoint.
 *   anthropic  /messages with tool_use blocks - Claude, which is the one big
 *              provider that is NOT OpenAI-compatible.
 *
 * Adding a provider is therefore a data change, not a code change: append an
 * entry here. `kind` decides which client model.mjs builds.
 *
 *   baseUrl  the value the settings form pre-fills (still editable - gateways,
 *            proxies and self-hosted deployments all change it)
 *   models   suggestions for the model field; free text always wins
 *   keyUrl   where a human actually gets a key (shown in the UI)
 *
 * 1.5.100: every list below was read against the service's own public page on 2026-12-03 (a name written
 * from memory is a guess). What a service no longer lists is gone from here; what could not be told from
 * its pages was left as it was.
 */

export const PROVIDER_PRESETS = {
  mock: {
    label: '演示模式（无需密钥）',
    kind: 'mock',
    baseUrl: '',
    models: [],
    note: '回答是写好的脚本，不联网、不花钱，用来先看看它怎么干活。',
  },
  openai: {
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    // o4-mini was shut down on 2026-10-23. The first three are served until 2027-01-14 (its deprecations page);
    // the four after them are what its models page lists (read 2026-12-04) - they take function calls through
    // the Responses interface alone, which this app speaks since 1.5.110. Not tried with a real key yet: the
    // old names stay first until one of the new ones has been.
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'],
    keyUrl: 'https://platform.openai.com/api-keys',
    blurb: 'ChatGPT 那家；国内要能连上它',
  },
  deepseek: {
    label: 'DeepSeek 深度求索',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    // What DeepSeek's /models lists (2026-11); the form reads the live list when it can.
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  moonshot: {
    label: '月之暗面 Kimi',
    kind: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'],
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    blurb: 'Kimi：长文章读得多',
  },
  zhipu: {
    label: '智谱 GLM',
    kind: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-5.4', 'glm-5.3-flash', 'glm-4.7-flash', 'glm-4-plus'],
    keyUrl: 'https://bigmodel.cn/usercenter/apikeys',
    blurb: '智谱：国内的，中文好',
  },
  qwen: {
    label: '阿里通义千问',
    kind: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen3-235b-a22b'],
    keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
    blurb: '通义：阿里的，国内稳',
  },
  // 1.5.54: the site has always said 豆包 works; Volcengine Ark speaks OpenAI's format (its own docs:
  // base URL https://ark.cn-beijing.volces.com/api/v3, a model ID such as doubao-seed-2-0-lite-260428, or an
  // endpoint ID 「ep-…」 from the Ark console).
  doubao: {
    label: '字节豆包（火山方舟）',
    kind: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seed-2-0-lite-260428', 'doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915', 'doubao-seed-2-0-mini-260428'],
    keyUrl: 'https://console.volcengine.com/ark',
    note: '在火山方舟控制台开通模型、建一个 API Key。模型填控制台里的模型 ID，或者接入点 ID（ep- 开头）。',
    blurb: '豆包：字节的，在火山方舟开通',
  },
  minimax: {
    label: 'MiniMax',
    kind: 'openai',
    baseUrl: 'https://api.minimax.chat/v1',
    models: ['MiniMax-M3.1-Flash', 'MiniMax-M3'],
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    blurb: 'MiniMax：国内的，能读很长的文字',
  },
  hunyuan: {
    label: '腾讯混元',
    kind: 'openai',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: ['hunyuan-turbos-latest', 'hunyuan-lite'],
    keyUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    blurb: '混元：腾讯的',
  },
  spark: {
    label: '讯飞星火',
    kind: 'openai',
    baseUrl: 'https://spark-api-open.xf-yun.com/v1',
    models: ['4.0Ultra', 'generalv3.5', 'lite'],
    keyUrl: 'https://console.xfyun.cn/services/bmx1',
    blurb: '星火：讯飞的',
  },
  siliconflow: {
    label: '硅基流动 SiliconFlow',
    kind: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'],
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    blurb: '硅基流动：一个账号用好几家开源模型',
  },
  openrouter: {
    label: 'OpenRouter（聚合）',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-5.5', 'google/gemini-3.8-flash', 'deepseek/deepseek-v4.1-flash'],
    keyUrl: 'https://openrouter.ai/keys',
    blurb: '一个账号用国外很多家模型；国内要能连上它',
  },
  groq: {
    label: 'Groq（极快推理）',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
    keyUrl: 'https://console.groq.com/keys',
  },
  together: {
    label: 'Together AI',
    kind: 'openai',
    baseUrl: 'https://api.together.xyz/v1',
    models: ['deepseek-ai/DeepSeek-V4.1-Flash', 'moonshotai/Kimi-K3', 'Qwen/Qwen3.8-Flash'],
    keyUrl: 'https://api.together.ai/settings/api-keys',
  },
  mistral: {
    label: 'Mistral',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    models: ['mistral-large-latest', 'mistral-small-latest'],
    keyUrl: 'https://console.mistral.ai/api-keys',
  },
  xai: {
    label: 'xAI Grok',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    models: ['grok-4.7', 'grok-4.6', 'grok-4.3'],
    keyUrl: 'https://console.x.ai',
  },
  gemini: {
    label: 'Google Gemini（OpenAI 兼容口）',
    kind: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-4-neon'],
    keyUrl: 'https://aistudio.google.com/apikey',
    blurb: '谷歌的；国内要能连上它',
  },
  anthropic: {
    label: 'Anthropic Claude',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'],
    keyUrl: 'https://console.anthropic.com/settings/keys',
    blurb: 'Claude 那家；国内要能连上它',
  },
  ollama: {
    label: 'Ollama（本机模型）',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: ['qwen3:8b', 'llama3.2:3b', 'deepseek-r1:7b'],
    note: '本机跑模型，不需要密钥；先 ollama serve。',
    needsKey: false,
  },
  lmstudio: {
    label: 'LM Studio（本机模型）',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    models: ['local-model'],
    note: 'LM Studio 开 Local Server 后可用，不需要密钥。',
    needsKey: false,
  },
  custom: {
    label: '自定义（OpenAI 兼容）',
    kind: 'openai',
    baseUrl: '',
    models: [],
    note: '任何兼容 /chat/completions 的服务，填地址和模型名即可。',
  },
};

/** Providers the settings API accepts (mock + everything above). */
export const PROVIDER_NAMES = Object.keys(PROVIDER_PRESETS);

export function isKnownProvider(name) {
  return PROVIDER_NAMES.includes(String(name || '').toLowerCase());
}

/** Preset for a provider, falling back to the custom entry. */
export function providerPreset(name) {
  return PROVIDER_PRESETS[String(name || '').toLowerCase()] || PROVIDER_PRESETS.custom;
}

/** Which wire format a provider speaks. */
export function providerKind(name) {
  return providerPreset(name).kind;
}

/** Whether the provider needs an API key at all. */
export function providerNeedsKey(name) {
  const preset = providerPreset(name);
  return preset.needsKey !== false;
}

/**
 * What the UI shows. Deliberately no secrets and no environment state - this is
 * a static catalogue, so it is safe to serve to any paired device.
 */
export function publicProviderCatalogue() {
  return PROVIDER_NAMES.map((name) => {
    const p = PROVIDER_PRESETS[name];
    return {
      name,
      label: p.label,
      kind: p.kind,
      baseUrl: p.baseUrl,
      models: p.models || [],
      keyUrl: p.keyUrl || '',
      note: p.note || '',
      // A few plain words for the first screen (1.5.54, walkthrough 2.1): not a model name.
      blurb: p.blurb || '',
      needsKey: p.needsKey !== false,
    };
  });
}

/**
 * The models a provider offers right now, from its own /models endpoint (with
 * the key). Chat models only, newest names as the provider gives them.
 * -> {models: [...ids]}; throws with a readable message when it cannot tell.
 */
export async function fetchProviderModels({ provider, baseUrl, apiKey, fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  const preset = providerPreset(provider);
  const base = String(baseUrl || preset?.baseUrl || '').replace(/\/+$/, '');
  if (!base || !/^https?:\/\//.test(base)) throw new Error('没有接口地址');
  const kind = providerKind(provider);
  const headers = kind === 'anthropic'
    ? { 'x-api-key': apiKey || '', 'anthropic-version': '2023-06-01' }
    : (apiKey ? { authorization: `Bearer ${apiKey}` } : {});
  const res = await fetchImpl(`${base}/models`, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (res.status === 401 || res.status === 403) throw new Error('密钥不对或没有权限');
  if (!res.ok) throw new Error(`服务商返回 ${res.status}`);
  const data = await res.json().catch(() => ({}));
  const raw = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  // Not chat models: embeddings, speech, images, moderation, rerankers.
  const NOT_CHAT = /embed|whisper|tts|speech|audio|transcri|dall-e|image|moderation|rerank|bge-|sensevoice|cosyvoice|flux|stable-diffusion|kolors|wan-|video/i;
  const ids = raw.map((m) => String(m?.id || m?.name || '').replace(/^models\//, '')).filter((id) => id && !NOT_CHAT.test(id));
  return { models: [...new Set(ids)].slice(0, 300) };
}

/**
 * 1.5.107: is this address the machine itself - localhost, 127.x.x.x, ::1, 0.0.0.0, a container's host?
 * (desktop/guard.mjs holds the same words for the desktop shell; smoke-fix-15107 keeps the two alike.)
 */
export function ownAddress(url) {
  const text = String(url || '').trim();
  if (!text) return false;
  let host = '';
  try { host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`).hostname.toLowerCase(); } catch { return false; }
  host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'host.docker.internal') return true;
  if (host === '::1' || host === '::' || host === '0.0.0.0' || /^::ffff:7f[0-9a-f]{2}:/.test(host)) return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return Boolean(m && m.slice(1).every((x) => Number(x) <= 255));
}

/**
 * 1.5.107: a model that lives on the machine it was set up on (Ollama, LM Studio, anything at an address
 * that is the machine itself). It is not another machine's to have: there the same address is that other
 * machine, where nothing of the kind answers. No address given: the provider's own.
 */
export function localOnlyModel({ provider = '', baseUrl = '' } = {}) {
  return ownAddress(String(baseUrl || '').trim() || PROVIDER_PRESETS[String(provider || '').trim().toLowerCase()]?.baseUrl || '');
}
