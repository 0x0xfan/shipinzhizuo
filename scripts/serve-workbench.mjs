import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { basename, dirname, extname, join, normalize, resolve, relative, isAbsolute } from "node:path";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import {
  DEFAULT_CATALOG_PATH,
  DEFAULT_DRAFT_ROOT,
  buildJianyingPresetCatalog,
  buildJianyingStoryboard,
  checkJianyingStoryboard,
  generateJianyingDraftPackage,
  presetRoot,
} from "./jianying-lib.mjs";

const root = resolve("workbench-ui");
const importsRoot = resolve("workbench_imports");
const rewritesRoot = resolve("workbench_rewrites");
const jianyingDraftRoot = resolve(DEFAULT_DRAFT_ROOT);
const configFile = resolve("workbench_config.json");
const styleLibraryFile = resolve("workbench_style_library.json");
const jianyingCatalogFile = resolve(DEFAULT_CATALOG_PATH);
const chromeCaptureRequestFile = resolve("work", "chrome_capture_request.json");
const chromeCaptureStatusFile = resolve("work", "chrome_capture_status.json");
const localCaptureRoot = resolve("work", "chrome_captures");
const port = Number(process.env.PORT || 4177);
const execFileAsync = promisify(execFile);
const larkNodeBin = process.env.LARK_NODE_BIN || "E:\\DevTools\\Node22\\node.exe";
const larkCliEntry =
  process.env.LARK_CLI_ENTRY || "E:\\DevTools\\Node22\\node_modules\\@larksuite\\cli\\scripts\\run.js";

const envFile = resolve(".env.local");
if (existsSync(envFile)) {
  const envText = await import("node:fs/promises").then((fs) => fs.readFile(envFile, "utf8"));
  for (const line of envText.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".textpreset": "application/json; charset=utf-8",
};

const isPathInside = (file, base) => {
  const rel = relative(base, file);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

const sendJson = (response, status, body) => {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
};

const readJsonFile = async (file, fallback) => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
};

const readRequestBuffer = async (request, maxBytes = 80 * 1024 * 1024) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) throw new Error("上传文件超过 80MB。");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
};

const safeFilePart = (value, fallback = "upload") => {
  const cleaned = String(value || "")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 90);
  return cleaned || fallback;
};

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const fetchJsonWithTimeout = async (targetUrl, options = {}, timeoutMs = 10000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const result = await fetch(targetUrl, { ...options, signal: controller.signal });
    if (!result.ok) throw new Error(`HTTP ${result.status} ${result.statusText}`);
    return await result.json();
  } finally {
    clearTimeout(timer);
  }
};

const getFreePort = async () =>
  await new Promise((resolvePort, rejectPort) => {
    const server = createNetServer();
    server.once("error", rejectPort);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const selectedPort = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolvePort(selectedPort));
    });
  });

const findChromeExecutable = () => {
  const candidates = [
    process.env.LOCAL_CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
  ].filter(Boolean);
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error("没有找到 Google Chrome。请安装 Chrome，或设置 LOCAL_CHROME_PATH 指向 chrome.exe。");
  }
  return found;
};

const writeChromeCaptureStatus = async (status) => {
  await mkdir(dirname(chromeCaptureStatusFile), { recursive: true });
  const payload = {
    updated_at: new Date().toISOString(),
    ...status,
  };
  await writeFile(chromeCaptureStatusFile, JSON.stringify(payload, null, 2), "utf8");
  return payload;
};

const waitForChromeDebugPort = async (debugPort, timeoutMs = 15000) => {
  const startedAt = Date.now();
  let lastError = null;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      return await fetchJsonWithTimeout(`http://127.0.0.1:${debugPort}/json/version`, {}, 1500);
    } catch (error) {
      lastError = error;
      await sleep(250);
    }
  }
  throw new Error(`本地 Chrome 调试端口启动失败：${lastError instanceof Error ? lastError.message : "timeout"}`);
};

const createChromeTarget = async (debugPort, targetUrl = "about:blank") => {
  const endpoint = `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(targetUrl)}`;
  try {
    return await fetchJsonWithTimeout(endpoint, { method: "PUT" }, 5000);
  } catch {
    return await fetchJsonWithTimeout(endpoint, {}, 5000);
  }
};

const closeChromeTarget = async (debugPort, targetId) => {
  if (!targetId) return;
  try {
    await fetch(`http://127.0.0.1:${debugPort}/json/close/${encodeURIComponent(targetId)}`);
  } catch {
    // Closing a capture tab is best-effort.
  }
};

class ChromeDevToolsSession {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.eventWaiters = new Map();
  }

  async connect(timeoutMs = 10000) {
    if (typeof WebSocket !== "function") {
      throw new Error("当前 Node 版本没有 WebSocket，无法使用本地 Chrome 截图 worker。");
    }
    this.socket = new WebSocket(this.webSocketUrl);
    this.socket.onmessage = (event) => this.handleMessage(event.data);
    this.socket.onclose = () => this.rejectAll(new Error("Chrome DevTools 连接已关闭。"));
    this.socket.onerror = () => this.rejectAll(new Error("Chrome DevTools 连接异常。"));
    await new Promise((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error("连接 Chrome DevTools 超时。")), timeoutMs);
      this.socket.onopen = () => {
        clearTimeout(timer);
        resolveOpen();
      };
      this.socket.onerror = () => {
        clearTimeout(timer);
        rejectOpen(new Error("连接 Chrome DevTools 失败。"));
      };
    });
  }

  rejectAll(error) {
    for (const waiter of this.pending.values()) waiter.reject(error);
    this.pending.clear();
    for (const waiters of this.eventWaiters.values()) {
      for (const waiter of waiters) waiter.reject(error);
    }
    this.eventWaiters.clear();
  }

  handleMessage(data) {
    const raw = typeof data === "string" ? data : Buffer.from(data).toString("utf8");
    const message = JSON.parse(raw);
    if (message.id && this.pending.has(message.id)) {
      const waiter = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) waiter.reject(new Error(message.error.message || "Chrome DevTools command failed."));
      else waiter.resolve(message.result || {});
      return;
    }
    if (message.method && this.eventWaiters.has(message.method)) {
      const waiters = this.eventWaiters.get(message.method);
      this.eventWaiters.delete(message.method);
      for (const waiter of waiters) waiter.resolve(message.params || {});
    }
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Chrome DevTools 尚未连接。"));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectSend(new Error(`${method} 超时。`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolveSend(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          rejectSend(error);
        },
      });
      this.socket.send(payload);
    });
  }

  waitForEvent(method, timeoutMs = 12000) {
    return new Promise((resolveEvent, rejectEvent) => {
      let waiter;
      const timer = setTimeout(() => {
        const waiters = (this.eventWaiters.get(method) || []).filter((item) => item !== waiter);
        if (waiters.length) this.eventWaiters.set(method, waiters);
        else this.eventWaiters.delete(method);
        rejectEvent(new Error(`${method} 等待超时。`));
      }, timeoutMs);
      waiter = {
        resolve: (value) => {
          clearTimeout(timer);
          resolveEvent(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          rejectEvent(error);
        },
      };
      this.eventWaiters.set(method, [...(this.eventWaiters.get(method) || []), waiter]);
    });
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      // Closing a websocket is best-effort.
    }
  }
}

const parseEnvText = (text) => {
  const values = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    values[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
  return values;
};

const maskSecret = (value) => {
  const text = String(value || "");
  if (!text) return "";
  if (text.length <= 8) return "********";
  return `${text.slice(0, 4)}...${text.slice(-4)}`;
};

const envValue = (name) => process.env[name] || "";

const readEnvFileValues = async () => {
  try {
    return parseEnvText(await readFile(envFile, "utf8"));
  } catch {
    return {};
  }
};

const quoteEnvValue = (value) => {
  const text = String(value || "");
  if (!/[#\s"'`]/.test(text)) return text;
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
};

const upsertEnvFile = async (updates) => {
  let lines = [];
  try {
    lines = (await readFile(envFile, "utf8")).split(/\r?\n/);
  } catch {
    lines = [];
  }

  const pending = { ...updates };
  const nextLines = lines.map((line) => {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (!match || !(match[1] in pending)) return line;
    const value = pending[match[1]];
    delete pending[match[1]];
    return `${match[1]}=${quoteEnvValue(value)}`;
  });

  for (const [key, value] of Object.entries(pending)) {
    nextLines.push(`${key}=${quoteEnvValue(value)}`);
  }

  await writeFile(envFile, `${nextLines.filter((line, index, all) => line || index < all.length - 1).join("\n")}\n`, "utf8");
  Object.assign(process.env, updates);
};

const defaultWorkbenchConfig = {
  pricing: {
    currency: "CNY",
    model_input_per_million: 0,
    model_output_per_million: 0,
    tts_per_10k_chars: 0,
    image_capture_per_run: 0,
    render_per_minute: 0,
  },
  providers: {
    rewrite: "openai-compatible",
    tts: "volcengine",
    image_capture: "chrome",
  },
  tts: {
    active_provider: "volcengine",
    volcengine: {
      endpoint: "https://openspeech.bytedance.com/api/v1/tts",
      app_id: "",
      cluster: "volcano_tts",
      voice_type: "zh_female_shuangkuaisisi_moon_bigtts",
      encoding: "mp3",
      sample_rate: 24000,
      speed_ratio: 1,
      volume_ratio: 1,
      pitch_ratio: 1,
      operation: "query",
    },
    minimax: {
      endpoint: "https://api.minimax.chat/v1/t2a_v2",
      group_id: "",
      model: "speech-02-turbo",
      voice_id: "male-qn-qingse",
      format: "mp3",
      sample_rate: 32000,
      speed: 1,
      vol: 1,
      pitch: 0,
      emotion: "neutral",
      subtitle_enable: true,
    },
  },
};

const supportedTtsProviders = new Set(["volcengine", "minimax"]);
const normalizeTtsProvider = (provider) => (supportedTtsProviders.has(String(provider || "")) ? String(provider) : "volcengine");
const numberConfig = (value, fallback) => {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
};
const normalizeTtsConfig = (config = {}) => {
  const active = normalizeTtsProvider(config.active_provider || config.provider || defaultWorkbenchConfig.tts.active_provider);
  const volc = { ...defaultWorkbenchConfig.tts.volcengine, ...(config.volcengine || {}) };
  const minimax = { ...defaultWorkbenchConfig.tts.minimax, ...(config.minimax || {}) };
  delete volc.access_token;
  delete minimax.api_key;
  return {
    active_provider: active,
    volcengine: {
      endpoint: String(volc.endpoint || defaultWorkbenchConfig.tts.volcengine.endpoint).trim(),
      app_id: String(volc.app_id || "").trim(),
      cluster: String(volc.cluster || defaultWorkbenchConfig.tts.volcengine.cluster).trim(),
      voice_type: String(volc.voice_type || defaultWorkbenchConfig.tts.volcengine.voice_type).trim(),
      encoding: String(volc.encoding || defaultWorkbenchConfig.tts.volcengine.encoding).trim(),
      sample_rate: numberConfig(volc.sample_rate, defaultWorkbenchConfig.tts.volcengine.sample_rate),
      speed_ratio: numberConfig(volc.speed_ratio, defaultWorkbenchConfig.tts.volcengine.speed_ratio),
      volume_ratio: numberConfig(volc.volume_ratio, defaultWorkbenchConfig.tts.volcengine.volume_ratio),
      pitch_ratio: numberConfig(volc.pitch_ratio, defaultWorkbenchConfig.tts.volcengine.pitch_ratio),
      operation: String(volc.operation || defaultWorkbenchConfig.tts.volcengine.operation).trim(),
    },
    minimax: {
      endpoint: String(minimax.endpoint || defaultWorkbenchConfig.tts.minimax.endpoint).trim(),
      group_id: String(minimax.group_id || "").trim(),
      model: String(minimax.model || defaultWorkbenchConfig.tts.minimax.model).trim(),
      voice_id: String(minimax.voice_id || defaultWorkbenchConfig.tts.minimax.voice_id).trim(),
      format: String(minimax.format || defaultWorkbenchConfig.tts.minimax.format).trim(),
      sample_rate: numberConfig(minimax.sample_rate, defaultWorkbenchConfig.tts.minimax.sample_rate),
      speed: numberConfig(minimax.speed, defaultWorkbenchConfig.tts.minimax.speed),
      vol: numberConfig(minimax.vol, defaultWorkbenchConfig.tts.minimax.vol),
      pitch: numberConfig(minimax.pitch, defaultWorkbenchConfig.tts.minimax.pitch),
      emotion: String(minimax.emotion || defaultWorkbenchConfig.tts.minimax.emotion).trim(),
      subtitle_enable: minimax.subtitle_enable !== false,
    },
  };
};

const qian17CopyPromptFromStyleProfile = `来源：内置钱十七闲鱼口播风格卡

钱十七闲鱼类文案是短视频口播式副业拆解：先用新手痛点、结果对比或反常识排雷把人拉住，再用明确编号讲操作路径，过程中提示截图、点赞、收藏，最后用资料包/表格/关键词承接流量。

适合闲鱼、二手电商、轻资产副业、资料领取型内容。结构优先按：钩子 -> 身份/立场 -> 痛点共鸣 -> 今天承诺 -> 框架预告 -> 排雷 -> 编号方法 -> 中段互动 -> 资料/表格/模板 CTA -> 总结 + 下期钩子 + 签名。

开头优先使用三类公式：1. 新手痛点开场；2. 数字/结果对比开场；3. 排雷开场。任何收入、订单、销量、利润数字都必须来自用户自己的证据，不能从样本文案复用。

正文要先避坑，再给方法，最后给资料。每个方法必须讲清“是什么、为什么、怎么做”，并且把抽象逻辑落到平台动作，比如搜什么词、看哪个数据、点哪个入口、建什么表。

素材不是装饰，必须证明一句话。每个素材标注都要回答：这个素材证明什么？观众看到它应该相信哪句话？它能不能被截图保存或照着操作？

口播推进词可用：今天、接下来、这里、重点、一定要、记住、最后一点、如果你看到这里。常用解释句：不是 A，而是 B；原因很简单；底层逻辑是；简单来说。

CTA 必须使用用户自己的资料、渠道和关键词，不得复用样本里的公众号名、回复关键词或资料承诺。`;

const qian17NegativePromptFromStyleProfile = `不要复用来源样本里的收益、订单、利润、学员案例、公众号名、回复关键词或资料包内容；不要编平台数据；不要承诺稳定赚、当天出单、躺赚、翻倍、月入；不要把禁售、引流、账号权重、好评、自动成交、多账号等高风险内容当作安全事实；不要写成官方说明书、论文提纲或 Markdown 小标题堆叠。`;

const remotionKnowledgeVisualStyle = {
  name: "Remotion 横屏知识卡片",
  source_project: "local-remotion-demo",
  remotion_composition: "RevisedNoAudioDemo",
  reference_video: "",
  reference_frame: "",
  background_image: "/style-assets/qian17-remotion-background.svg",
  background_recipe:
    "1920x1080 浅灰冷白渐变底，顶部 80px 安全区，下方 12px 黑黄绿横向进度条；页面整体留白充足，不使用装饰光斑。",
  canvas: "1920x1080 横屏，30fps，主体内容在左 80px/右 80px/上 42px/下 56px 安全区内。",
  palette: "背景 #f8f8f6/#eef2f5/#f7f7f7；主文字 #111/#171717；强调色 #ffcc3d、#12b886、#ef4444；卡片白底。",
  typography:
    "无衬线粗黑体；标题 70-86px、字重 900+；卡片标题 32-52px；字幕 34px 单行居中；letter-spacing 保持 0。",
  layout:
    "左侧放场景标题/核心判断，右侧放素材图、指标卡、流程卡或关键词卡；一屏只讲一个主判断，素材必须服务当前口播句。",
  material_rules:
    "素材图使用白底 8px 圆角卡片承载，带轻阴影；截图类素材优先 contain 完整展示，不做过度裁切；数据用指标卡放大，不把不相关文字放进画面。",
  motion:
    "元素逐个出现，标题晚于 kicker，卡片按 0.85-1.35 秒间隔依次 reveal；0.5 秒缓动，使用轻微位移/缩放，不一次性铺满整屏。",
  subtitle_rules:
    "底部只保留一行字幕，黑色半透明圆角条，居中显示，超长用省略而不是换两行。",
  prompt:
    "生成 1920x1080 横屏知识类 Remotion 画面：浅灰渐变底、顶部黑黄绿进度条、左标题右证据卡、白底 8px 卡片、粗黑标题、黄/绿/红强调色、底部单行居中字幕。所有画面文字必须从当前口播提炼，不能出现生成过程、素材槽说明或与观众无关的提示词。",
  negative_prompt:
    "不要两行字幕；不要把“AI补画面”“没有素材”“原商品页做证据”等内部规划文字放上屏；不要整屏一次性出现所有元素；不要使用紫蓝渐变、营销落地页 hero、圆形光斑或过度装饰。",
};

const calmTutorialVisualStyle = {
  ...remotionKnowledgeVisualStyle,
  name: "Remotion 冷静教程卡片",
  palette: "背景 #f8f8f6/#eef2f5；主文字 #111；强调色降低到黄绿为主，红色只用于风险提示。",
  layout:
    "左侧放步骤标题和一句解释，右侧放操作截图或流程卡；每屏只展示一个动作，减少大数字冲击。",
  motion: "元素逐个出现，间隔 1.1-1.5 秒，动画更慢更克制。",
  prompt:
    "生成 1920x1080 横屏教程类 Remotion 画面：浅灰渐变底、顶部细进度条、左侧步骤标题、右侧操作截图/流程卡、白底 8px 卡片、底部单行字幕。画面克制、清晰、少营销感。",
};

const defaultStyleLibrary = {
  active_style_id: "qian17_dense",
  styles: [
    {
      id: "qian17_dense",
      name: "钱十七密集口播",
      copy_style: {
        source: "内置钱十七闲鱼口播风格卡",
        prompt: qian17CopyPromptFromStyleProfile,
        negative_prompt: qian17NegativePromptFromStyleProfile,
      },
      visual_style: remotionKnowledgeVisualStyle,
      copy_prompt: qian17CopyPromptFromStyleProfile,
      negative_prompt: qian17NegativePromptFromStyleProfile,
      background_image: remotionKnowledgeVisualStyle.background_image,
      character_image: "",
      logo_image: "",
      bgm_file: "",
      sfx_dir: "",
      bgm_mood: "light_push",
      template_bias: "evidence_first",
      watermark: "off",
    },
    {
      id: "calm_tutorial",
      name: "冷静教程风",
      copy_style: {
        source: "",
        prompt: "步骤清晰、语气克制、少情绪；适合工具、教程、资料包讲解；一屏只讲一个动作。",
        negative_prompt: "不要夸张承诺；不要营销腔；不要用无证据收益图；不要把搜索需求当成交证明。",
      },
      visual_style: calmTutorialVisualStyle,
      copy_prompt: "步骤清晰、语气克制、少情绪；适合工具、教程、资料包讲解；一屏只讲一个动作。",
      negative_prompt: "不要夸张承诺；不要营销腔；不要用无证据收益图；不要把搜索需求当成交证明。",
      background_image: calmTutorialVisualStyle.background_image,
      character_image: "",
      logo_image: "",
      bgm_file: "",
      sfx_dir: "",
      bgm_mood: "calm_tutorial",
      template_bias: "step_first",
      watermark: "off",
    },
  ],
};

const loadWorkbenchConfig = async () => {
  const saved = await readJsonFile(configFile, {});
  const tts = normalizeTtsConfig(saved.tts || { active_provider: saved.providers?.tts });
  const providers = { ...defaultWorkbenchConfig.providers, ...(saved.providers || {}), tts: tts.active_provider };
  return {
    ...defaultWorkbenchConfig,
    ...saved,
    pricing: { ...defaultWorkbenchConfig.pricing, ...(saved.pricing || {}) },
    providers,
    tts,
  };
};

const textValue = (value, fallback = "") => String(value ?? fallback).trim();

const normalizeCopyStyle = (style = {}) => {
  const copy = style.copy_style && typeof style.copy_style === "object" ? style.copy_style : {};
  return {
    source: textValue(copy.source || style.copy_prompt_source),
    prompt: textValue(copy.prompt || style.copy_prompt),
    negative_prompt: textValue(copy.negative_prompt || style.negative_prompt),
  };
};

const normalizeVisualStyle = (style = {}) => {
  const visual = style.visual_style && typeof style.visual_style === "object" ? style.visual_style : {};
  return {
    name: textValue(visual.name || style.visual_style_name),
    source_project: textValue(visual.source_project || style.visual_source_project),
    remotion_composition: textValue(visual.remotion_composition || style.remotion_composition),
    reference_video: textValue(visual.reference_video || style.visual_reference_video),
    reference_frame: textValue(visual.reference_frame || style.visual_reference_frame),
    background_image: textValue(visual.background_image || style.background_image),
    background_recipe: textValue(visual.background_recipe || style.background_recipe),
    canvas: textValue(visual.canvas || style.visual_canvas),
    palette: textValue(visual.palette || style.visual_palette),
    typography: textValue(visual.typography || style.visual_typography),
    layout: textValue(visual.layout || style.visual_layout),
    material_rules: textValue(visual.material_rules || style.visual_material_rules),
    motion: textValue(visual.motion || style.visual_motion),
    subtitle_rules: textValue(visual.subtitle_rules || style.visual_subtitle_rules),
    prompt: textValue(visual.prompt || style.visual_prompt),
    negative_prompt: textValue(visual.negative_prompt || style.visual_negative_prompt),
  };
};

const normalizeStyle = (style = {}) => {
  const copyStyle = normalizeCopyStyle(style);
  const visualStyle = normalizeVisualStyle(style);
  return {
    id: textValue(style.id || "style") || "style",
    name: textValue(style.name || "未命名风格") || "未命名风格",
    copy_prompt: copyStyle.prompt,
    negative_prompt: copyStyle.negative_prompt,
    background_image: visualStyle.background_image,
    character_image: textValue(style.character_image),
    logo_image: textValue(style.logo_image),
    bgm_file: textValue(style.bgm_file),
    sfx_dir: textValue(style.sfx_dir),
    bgm_mood: textValue(style.bgm_mood || "light_push"),
    template_bias: textValue(style.template_bias || "evidence_first"),
    watermark: textValue(style.watermark || "off"),
    copy_style: copyStyle,
    visual_style: visualStyle,
  };
};

const loadStyleLibrary = async () => {
  const saved = await readJsonFile(styleLibraryFile, {});
  const styles = Array.isArray(saved.styles) && saved.styles.length
    ? saved.styles.map(normalizeStyle)
    : defaultStyleLibrary.styles.map(normalizeStyle);
  const activeStyleId = String(saved.active_style_id || styles[0]?.id || defaultStyleLibrary.active_style_id);
  return {
    ok: true,
    path: styleLibraryFile,
    active_style_id: styles.some((style) => style.id === activeStyleId) ? activeStyleId : styles[0]?.id,
    styles,
  };
};

const saveStyleLibrary = async (payload = {}) => {
  const current = await loadStyleLibrary();
  const incoming = normalizeStyle(payload.style || {});
  const styles = current.styles.filter((style) => style.id !== incoming.id);
  styles.unshift(incoming);
  const next = {
    active_style_id: incoming.id,
    styles,
    updated_at: new Date().toISOString(),
  };
  await writeFile(styleLibraryFile, JSON.stringify(next, null, 2), "utf8");
  return loadStyleLibrary();
};

const styleForRewrite = async (styleId = "") => {
  const library = await loadStyleLibrary();
  const requested = String(styleId || library.active_style_id || "").trim();
  return (
    library.styles.find((style) => style.id === requested) ||
    library.styles.find((style) => style.id === library.active_style_id) ||
    library.styles[0] ||
    normalizeStyle({ id: "qian17_dense", name: "qian17_dense" })
  );
};

const stylePromptForRewrite = (style) => [
  `style_id: ${style.id}`,
  `style_name: ${style.name}`,
  `copy_prompt: ${style.copy_style?.prompt || style.copy_prompt || "(empty)"}`,
  `negative_prompt: ${style.copy_style?.negative_prompt || style.negative_prompt || "(empty)"}`,
  `template_bias: ${style.template_bias || "evidence_first"}`,
  `visual_style: ${[
    style.visual_style?.name,
    style.visual_style?.layout,
    style.visual_style?.motion,
  ].filter(Boolean).join(" / ") || "(empty)"}`,
  `bgm_mood: ${style.bgm_mood || "light_push"}`,
  `watermark: ${style.watermark || "off"}`,
].join("\n");

const qian17StyleCardForRewrite = `钱十七闲鱼风格卡核心：
- 一句话风格：短视频口播式副业拆解。先用数字、痛点或反常识拉住新手，再承诺讲透路径，正文用“先排雷、再给方法、最后给资料”的节奏推进。
- 语气：直接、功利、口语化，像一个会搞钱的老手替新手省时间；不是审稿报告、不是官方说明、不是课程讲义。
- 开头：前两句优先使用结果数字、低门槛动作、痛点或反常识；数字必须来自输入材料，没有证据就用保守说法，但口播正文里绝对不要出现“原文”“原稿”。
- 正文：必须按项目拆解推进，不是泛泛介绍。优先顺序是“这个项目到底卖什么 -> 需求为什么急 -> 资源/资料从哪里来 -> 流量从哪里来 -> 怎么发布/成交 -> 怎么交付/放大 -> 有什么坑 -> 新手执行清单 -> 资料领取”。
- 框架预告：前 15% 必须给观众一个明确框架，例如“这期直接分成三个部分/四件事讲清楚”。如果原文不适合三部分，可以用四件事，但必须自然说出来。
- 句式：多用“说白了”“这里有个重点”“千万记住”“可能有人会说”“你想想”“接下来”；把抽象逻辑讲成平台动作，比如搜什么词、点哪个入口、看哪个数据、建什么表。
- 结构表达：不要用冷冰冰小标题顶在正文里，要把小标题变成口播句，例如“先说这个项目卖什么”“接下来讲资源从哪来”“最后给新手一个三天执行步骤”。
- 素材：需要素材的位置只用 [插图：...] 直接插在口播句子后面。素材只来自飞书文档原图和公开网页截图，只能证明它真实能证明的东西。
- CTA：资料领取必须承接正文刚讲完的流程、表格、违规点、货源渠道、话术或模板，不能空喊领取。
- 结尾：一句总结 + 身份签名 + 下期钩子。可用“这里谈钱不伤感情，我们下期见”。`;

const qian17ReferenceBlueprintForRewrite = `参考稿的可执行骨架（只学结构，不复制原句）：
1. 开场用具体平台信号钩住人：同行数据、想要数、浏览量、价格落差、急需求。没有可靠数字就说“我看到一个同行案例/搜索结果”，不要编数。
2. 紧接身份句和选题承诺：大家好，我是...；今天这期拆一个适合新手小成本测试的项目。
3. 先把视频路线说清楚：这期不讲虚的，直接分成三个部分/四件事：卖什么、资源和流量从哪来、怎么交付和避坑。
4. 第一段讲“卖什么/为什么有人买”：从用户急需求、使用场景、客单心理门槛展开，不要只解释产品名。
5. 第二段讲“资源从哪来/怎么准备”：强调先整理资源、授权边界、网盘/表格/话术，不要等出单再找。
6. 第三段讲“流量从哪来/同行怎么拆”：写清楚搜什么词、看想要数/浏览/评论/详情页/发布时间，学结构不照搬。
7. 第四段讲“成交和交付”：店铺包装、标题详情、客服边界、自动发货、售后风险。
8. 结尾给新手执行清单：第一天看数据，第二天整理资源，第三天上架测试；然后承接资料包/表格/关键词/话术 CTA。
9. 每个部分都要有画面可用的语义：段落标题、画面大字、重点词、素材位。`;

const rewriteQualityRules = `硬性禁止：
- 口播正文禁止 Markdown 标题和独立括号标题，例如“##”“###”“【先排雷】”“【项目是什么】”。需要标题感时，必须写成自然口播句。
- 禁止报告体措辞：原文、原稿、这个数据只能算观察、不能当成你也能做到、为什么有风险、建议核实/替换、风险点。
- 禁止把合规提醒写成审查意见。风险要自然融入口播，例如“这里千万别乱承诺”“这类资料先看授权和平台规则”。
- 禁止连续输出短促提纲。必须是能直接配音的完整口播。
- 禁止用“资料合规、链接整理、自动发货”这种冷冰冰并列词替代口播解释。`;

const qian17ScriptOnlyPrompt = `你是钱十七风格中文短视频口播改写器。

你只输出“能直接配音的口播正文”，不要 JSON，不要 Markdown，不要标题，不要列表，不要解释。

风格目标：
- 第一段直接用平台信号、价格落差、痛点或急需求开钩子。
- 前 15% 必须有身份句和框架预告，例如“这期直接分成三个部分/四件事讲清楚”。
- 正文像真人口播：先说、这里有个重点、说白了、接下来、注意、最后给新手一个执行步骤。
- 要像项目拆解，不像报告。每个段落都要说“是什么/为什么/怎么做/注意什么”里的至少两个。
- 需要素材时，只把 [插图：...] 直接插在对应句子后面；操作路径用多张公开网页截图表达，不要写录屏。
- 结尾要有资料领取 CTA 和一句签名式收尾。

改写边界：
- 这是“按用户飞书原稿改写”，不是按主题重新生成。
- 必须保留原稿的项目、案例、数据、资源包、CTA 和核心说法。
- 可以为了钱十七结构重组顺序，但重组只能围绕已提取的关键信息，不允许凭主题新增事实。
- 可以合并重复句、压缩啰嗦句、把标题改成自然口播过渡，但不能新增原稿没有的案例、渠道、工具、收益机制或执行动作。
- 如果需要补一句连接话，只能用于承接上下文，不能制造新的事实。

硬性禁止：
- 禁止“下面是/本文/项目核心/整理/拆解如下/风险标注”等报告口吻。
- 禁止 Markdown 标题、编号清单和项目符号。
- 禁止说“原文/原稿/资料中提到”。要直接改成口播事实。
- 禁止编造收益、成交、案例和平台数据。输入里有的数据可以保守引用。`;

const publicWorkbenchConfig = async () => {
  const saved = await loadWorkbenchConfig();
  const envValues = { ...(await readEnvFileValues()), ...process.env };
  const apiKey = envValues.OPENAI_API_KEY || envValues.AI_API_KEY || "";
  const minimaxApiKey = envValues.MINIMAX_API_KEY || envValues.MINIMAX_TTS_API_KEY || "";
  const volcAccessToken = envValues.VOLCENGINE_TTS_ACCESS_TOKEN || envValues.VOLCENGINE_ACCESS_TOKEN || "";
  return {
    ok: true,
    config_path: configFile,
    env_path: envFile,
    ai: {
      api_key_configured: Boolean(apiKey),
      api_key_masked: maskSecret(apiKey),
      base_url: envValues.OPENAI_BASE_URL || envValues.AI_BASE_URL || "https://api.openai.com/v1",
      model: envValues.OPENAI_MODEL || envValues.AI_MODEL || "gpt-4.1",
    },
    pricing: saved.pricing,
    providers: saved.providers,
    tts: saved.tts,
    tts_credentials: {
      minimax: {
        api_key_configured: Boolean(minimaxApiKey),
        api_key_masked: maskSecret(minimaxApiKey),
      },
      volcengine: {
        access_token_configured: Boolean(volcAccessToken),
        access_token_masked: maskSecret(volcAccessToken),
      },
    },
  };
};

const saveWorkbenchConfig = async (payload) => {
  const envUpdates = {};
  const ai = payload.ai || {};
  const incomingTts = payload.tts || {};
  if (typeof ai.api_key === "string" && ai.api_key.trim()) {
    envUpdates.OPENAI_API_KEY = ai.api_key.trim();
  }
  if (typeof ai.base_url === "string" && ai.base_url.trim()) {
    envUpdates.OPENAI_BASE_URL = ai.base_url.trim().replace(/\/+$/, "");
  }
  if (typeof ai.model === "string" && ai.model.trim()) {
    envUpdates.OPENAI_MODEL = ai.model.trim();
  }
  if (typeof incomingTts.minimax?.api_key === "string" && incomingTts.minimax.api_key.trim()) {
    envUpdates.MINIMAX_API_KEY = incomingTts.minimax.api_key.trim();
  }
  if (typeof incomingTts.volcengine?.access_token === "string" && incomingTts.volcengine.access_token.trim()) {
    envUpdates.VOLCENGINE_TTS_ACCESS_TOKEN = incomingTts.volcengine.access_token.trim();
  }
  if (Object.keys(envUpdates).length) {
    await upsertEnvFile(envUpdates);
  }

  const previous = await loadWorkbenchConfig();
  const pricing = { ...previous.pricing };
  for (const key of Object.keys(defaultWorkbenchConfig.pricing)) {
    if (payload.pricing?.[key] === undefined) continue;
    pricing[key] = key === "currency" ? String(payload.pricing[key] || "CNY") : Number(payload.pricing[key] || 0);
  }
  const tts = normalizeTtsConfig({
    ...previous.tts,
    ...incomingTts,
    active_provider: incomingTts.active_provider || payload.providers?.tts || previous.tts.active_provider,
    volcengine: { ...previous.tts.volcengine, ...(incomingTts.volcengine || {}) },
    minimax: { ...previous.tts.minimax, ...(incomingTts.minimax || {}) },
  });
  const providers = {
    ...previous.providers,
    ...(payload.providers || {}),
    tts: tts.active_provider,
  };
  const nextConfig = {
    pricing,
    providers,
    tts,
    updated_at: new Date().toISOString(),
  };
  await writeFile(configFile, JSON.stringify(nextConfig, null, 2), "utf8");
  return publicWorkbenchConfig();
};

const readRequestJson = (request) =>
  new Promise((resolveJson, rejectJson) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        resolveJson(body ? JSON.parse(body) : {});
      } catch (error) {
        rejectJson(error);
      }
    });
    request.on("error", rejectJson);
  });

const decodeEntities = (text) =>
  text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

const htmlToReadableText = (html) => {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return decodeEntities(cleaned)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 6)
    .filter((line, index, lines) => lines.indexOf(line) === index)
    .join("\n")
    .trim();
};

const parseLarkCliJson = (stdout) => {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("lark-cli did not return JSON.");
  }
  return JSON.parse(trimmed);
};

const normalizeDocText = (content) =>
  decodeEntities(String(content || ""))
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[[^\]]*]\([^)]*\)/g, (match) => match.replace(/^\[|\]\([^)]*\)$/g, ""))
    .replace(/<[^>]+>/g, "\n")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^#{1,6}\s*/, "")
        .replace(/^[-*+]\s+/, "")
        .replace(/^\d+[.)]\s+/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line.length >= 2)
    .join("\n")
    .trim();

const extractMarkdownImages = (content) => {
  const images = [];
  const pattern = /!\[([^\]]*)]\(([^)\s]+)[^)]*\)/g;
  let match;
  while ((match = pattern.exec(String(content || "")))) {
    images.push({ alt: match[1] || "", url: match[2] });
  }
  return images;
};

const extractMarkdownImagesWithContext = (content) => {
  const images = [];
  const source = String(content || "");
  const pattern = /!\[([^\]]*)]\(([^)\s]+)[^)]*\)/g;
  let match;
  while ((match = pattern.exec(source))) {
    const before = source
      .slice(Math.max(0, match.index - 260), match.index)
      .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const after = source
      .slice(pattern.lastIndex, Math.min(source.length, pattern.lastIndex + 260))
      .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    images.push({
      order: images.length + 1,
      alt: match[1] || "",
      url: match[2],
      context_before: before.slice(-220),
      context_after: after.slice(0, 220),
    });
  }
  return images;
};

const publicImportId = (value) => {
  const importId = String(value || "").trim();
  return /^feishu_\d{14}$/.test(importId) ? importId : "";
};

const loadImportAssetContext = async (importIdValue) => {
  const importId = publicImportId(importIdValue);
  if (!importId) return { import_id: "", assets: [], warnings: [] };
  const importRoot = resolve(importsRoot, importId);
  if (!isPathInside(importRoot, importsRoot)) {
    return { import_id: "", assets: [], warnings: ["invalid_import_path"] };
  }

  const assets = await readJsonFile(resolve(importRoot, "feishu_asset_index.json"), []);
  const manifest = await readJsonFile(resolve(importRoot, "import_manifest.json"), {});
  let sourceSnapshot = "";
  try {
    sourceSnapshot = await readFile(resolve(importRoot, "source_snapshot.md"), "utf8");
  } catch {
    sourceSnapshot = "";
  }
  const imageContexts = extractMarkdownImagesWithContext(sourceSnapshot);
  const normalized = (Array.isArray(assets) ? assets : [])
    .filter((asset) => asset && asset.download_status === "downloaded")
    .map((asset, index) => {
      const context = imageContexts[index] || {};
      return {
        asset_id: String(asset.asset_id || `asset_${String(index + 1).padStart(3, "0")}`),
        order: index + 1,
        alt: String(asset.alt || context.alt || ""),
        file: asset.file,
        local_url: asset.local_url,
        mime: asset.mime || "image/png",
        size: Number(asset.size || 0),
        sha1: asset.sha1 || "",
        context_before: context.context_before || "",
        context_after: context.context_after || "",
      };
    });

  return {
    import_id: importId,
    source_title: manifest.source?.title || "",
    assets: normalized,
    warnings: normalized.length ? [] : ["no_downloaded_feishu_assets"],
  };
};

const assetContextPrompt = (assetContext) => {
  const assets = Array.isArray(assetContext?.assets) ? assetContext.assets : [];
  if (!assets.length) return "No Feishu inline images were available.";
  return assets
    .map((asset) =>
      [
        `asset_id: ${asset.asset_id}`,
        `local_url: ${asset.local_url || ""}`,
        `mime: ${asset.mime || ""}`,
        `context_before: ${asset.context_before || "(empty)"}`,
        `context_after: ${asset.context_after || "(empty)"}`,
      ].join("\n"),
    )
    .join("\n\n");
};

const visionPartsForAssets = async (assets) => {
  const parts = [];
  for (const asset of assets.slice(0, 8)) {
    if (!asset.file || asset.size > 1_600_000) continue;
    const file = resolve(asset.file);
    if (!isPathInside(file, resolve(importsRoot))) continue;
    try {
      const bytes = await readFile(file);
      parts.push({
        type: "text",
        text: `Image ${asset.asset_id}. Use this image only if it truly supports the rewritten segment. Nearby source text before: ${asset.context_before || "(empty)"} After: ${asset.context_after || "(empty)"}`,
      });
      parts.push({
        type: "image_url",
        image_url: {
          url: `data:${asset.mime || "image/png"};base64,${bytes.toString("base64")}`,
          detail: "low",
        },
      });
    } catch {
      // Keep rewrite available even if an imported image cannot be attached.
    }
  }
  return parts;
};

const extFromContentType = (contentType) => {
  if (/png/i.test(contentType)) return ".png";
  if (/webp/i.test(contentType)) return ".webp";
  if (/gif/i.test(contentType)) return ".gif";
  return ".jpg";
};

const buildSegments = (text) =>
  splitText(text).map((rawText, index) => ({
    segment_id: `seg_${String(index + 1).padStart(3, "0")}`,
    order: index + 1,
    raw_text: rawText,
    normalized_text: rawText,
    rewrite_text: "",
    status: "imported",
    asset_slot_refs: [],
  }));

const extractJsonObject = (text) => {
  const raw = String(text || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // fall through
      }
    }
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(raw.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
};

const keywordCandidates = (text) => {
  const matches = String(text || "").match(/[\u4e00-\u9fa5A-Za-z0-9]{2,12}/g) || [];
  const stop = new Set(["这个", "就是", "不是", "所以", "然后", "如果", "因为", "但是", "一个", "不要", "不能", "需要"]);
  return [...new Set(matches.filter((item) => !stop.has(item) && !/^\d+$/.test(item)))].slice(0, 5);
};

const sectionRoleForText = (text, index) => {
  if (index === 0) return "hook";
  if (/风险|合规|隐私|不要|不能|承诺|百分百/.test(text)) return "warning";
  if (/步骤|方法|操作|怎么|先|再|最后|入口|资料包|工具/.test(text)) return "method_step";
  if (/领取|关注|评论|私信|资料/.test(text)) return "cta";
  return "supporting_detail";
};

const claimTypeForText = (text) => {
  if (/风险|合规|隐私|承诺|百分百/.test(text)) return "risk_claim";
  if (/需求|搜索|误删|想要|同行|闲鱼/.test(text)) return "demand_claim";
  if (/步骤|方法|操作|资料包|工具|入口/.test(text)) return "method_claim";
  if (/收益|成交|订单|收入|赚钱/.test(text)) return "result_claim";
  return "opinion_claim";
};

const materialSlotsForText = (text) => {
  const slots = [];
  const materialMatches = [...String(text || "").matchAll(/\[素材[:：]([^\]]+)]/g)];
  for (const match of materialMatches) {
    slots.push({ role: "model_marked_asset", purpose: match[1].trim(), query: match[1].trim() });
  }
  const recordingMatches = [...String(text || "").matchAll(/\[录屏[:：]([^\]]+)]/g)];
  for (const match of recordingMatches) {
    const purpose = match[1].trim();
    slots.push({
      role: "step_screenshot_sequence",
      purpose,
      query: purpose,
      material_type: "screenshot_needed",
      acquisition_source: "chrome_capture",
      status: "pending_capture",
      required_for_video: true,
      fallback_plan: "用 3-5 张公开关键步骤截图序列替代：入口页、资料目录、官方/公开教程页、交付说明页。",
      capture_method: "web_screenshot",
      privacy_level: /账号|隐私|网盘|后台|订单|支付/.test(purpose) ? "contains_account" : "public",
    });
  }
  if (slots.length) return slots;
  if (!slots.length && /搜索|需求|误删|想要/.test(text)) {
    slots.push({ role: "search_demand_screenshot", purpose: "证明搜索需求或用户问题存在", query: "百度/闲鱼搜索截图" });
  }
  if (!slots.length && /步骤|操作|入口|工具|资料包/.test(text)) {
    slots.push({ role: "operation_or_product_screenshot", purpose: "展示交付形态或操作路径", query: "资料包/工具/操作步骤截图" });
  }
  if (!slots.length && /风险|合规|隐私|承诺|百分百/.test(text)) {
    slots.push({ role: "policy_or_boundary_reference", purpose: "证明合规边界和风险提醒", query: "官方规则/隐私风险截图" });
  }
  return slots;
};

const fallbackRewriteSegments = (script) =>
  splitText(script).map((line, index) => {
    const keywords = keywordCandidates(line);
    return {
      segment_id: `rewrite_seg_${String(index + 1).padStart(3, "0")}`,
      order: index + 1,
      title: keywords[0] || `段落 ${index + 1}`,
      voice_text: line,
      section_role: sectionRoleForText(line, index),
      claim_type: claimTypeForText(line),
      screen_text: [keywords[0] || line.slice(0, 12), ...keywords.slice(1, 3)].filter(Boolean),
      highlight_text: keywords[1] || keywords[0] || "",
      keywords,
      material_slots: materialSlotsForText(line),
      visual_task: /风险|合规|隐私/.test(line) ? "warn_and_filter" : /步骤|操作|入口/.test(line) ? "teach_step" : "explain_claim",
      template_hint: /风险|合规|隐私/.test(line) ? "risk_warning" : /步骤|操作|入口/.test(line) ? "step_focus" : "evidence_keyword_grid",
    };
  });

const normalizeRewriteSegments = (segments, script) => {
  const source = Array.isArray(segments) && segments.length ? segments : fallbackRewriteSegments(script);
  return source.map((segment, index) => {
    const voiceText = String(segment.voice_text || segment.text || segment.content || "").trim();
    const keywords = Array.isArray(segment.keywords) && segment.keywords.length ? segment.keywords.map(String).slice(0, 6) : keywordCandidates(voiceText);
    return {
      segment_id: String(segment.segment_id || `rewrite_seg_${String(index + 1).padStart(3, "0")}`),
      order: Number(segment.order || index + 1),
      title: String(segment.title || keywords[0] || `段落 ${index + 1}`).trim().slice(0, 18),
      voice_text: voiceText,
      section_role: String(segment.section_role || sectionRoleForText(voiceText, index)),
      claim_type: String(segment.claim_type || claimTypeForText(voiceText)),
      screen_text: (Array.isArray(segment.screen_text) ? segment.screen_text : [segment.title, ...keywords])
        .filter(Boolean)
        .map(String)
        .slice(0, 4),
      highlight_text: String(segment.highlight_text || keywords[1] || keywords[0] || "").slice(0, 12),
      keywords,
      material_slots: Array.isArray(segment.material_slots) && segment.material_slots.length ? segment.material_slots : materialSlotsForText(voiceText),
      visual_task: String(segment.visual_task || (/步骤|操作|入口/.test(voiceText) ? "teach_step" : /风险|合规|隐私/.test(voiceText) ? "warn_and_filter" : "explain_claim")),
      template_hint: String(segment.template_hint || (/步骤|操作|入口/.test(voiceText) ? "step_focus" : /风险|合规|隐私/.test(voiceText) ? "risk_warning" : "evidence_keyword_grid")),
    };
  });
};

const scriptWithSectionTitles = (segments, fallbackScript) => {
  const raw = String(fallbackScript || "").trim();
  if (raw) return cleanupRewriteScript(raw);
  return normalizeRewriteSegmentsForVideo(segments, fallbackScript)
    .map((segment) => segment.voice_text)
    .filter(Boolean)
    .join("\n\n")
    .trim();
};

const normalizeRewriteSegmentsForVideo = (segments, script) => {
  const baseSegments = normalizeRewriteSegments(segments, script);
  return baseSegments.map((segment, index) => {
    const sourceSegment = Array.isArray(segments) ? segments[index] || {} : {};
    const assetRefs = Array.isArray(sourceSegment.asset_refs)
      ? sourceSegment.asset_refs
          .filter(Boolean)
          .map((ref) => ({
            asset_id: String(ref.asset_id || "").trim(),
            reason: String(ref.reason || ref.proves || ref.purpose || "").trim(),
            insert_after: String(ref.insert_after || ref.insertion_point || "").trim(),
            placement: String(ref.placement || ref.position || "after_sentence").trim(),
          }))
          .filter((ref) => ref.asset_id)
      : [];
    const materialSlots = (Array.isArray(segment.material_slots) && segment.material_slots.length ? segment.material_slots : []).map((slot, slotIndex) => ({
      ...slot,
      asset_id: slot.asset_id || assetRefs[slotIndex]?.asset_id || "",
      source: slot.source || (assetRefs[slotIndex]?.asset_id ? "feishu_inline_image" : ""),
      purpose: slot.purpose || assetRefs[slotIndex]?.reason || "",
    })).map((slot, slotIndex) => normalizeMaterialSlot(slot, { ...segment, ...sourceSegment }, slotIndex));
    const role = String(segment.section_role || sourceSegment.section_role || "");
    return {
      ...segment,
      title_level: String(sourceSegment.title_level || segment.title_level || (index === 0 ? "h1" : role === "main_point" ? "h2" : "body")),
      display_role: String(sourceSegment.display_role || segment.display_role || (index === 0 ? "hero_title" : role === "main_point" ? "section_title" : "body")),
      parent_segment_id: String(sourceSegment.parent_segment_id || segment.parent_segment_id || ""),
      layout_intent: String(sourceSegment.layout_intent || segment.layout_intent || segment.template_hint || "auto"),
      material_slots: materialSlots.length ? materialSlots : segment.material_slots,
      asset_refs: assetRefs,
    };
  });
};

const cleanupRewriteScript = (script) =>
  String(script || "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*【([^】]{1,24})】\s*$/gm, "")
    .replace(/原文里/g, "资料里")
    .replace(/原文中/g, "资料中")
    .replace(/原文提到/g, "资料提到")
    .replace(/原稿里/g, "资料里")
    .replace(/原稿中/g, "资料中")
    .replace(/\[录屏[:：]([^\]]+)]/g, "[插图：公开网页截图序列：$1]")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const rewriteQualityIssues = (script) => {
  const text = String(script || "");
  const issues = [];
  const bannedPatterns = [
    [/^\s*#{1,6}\s+/m, "口播正文含 Markdown 标题"],
    [/^\s*【[^】]{1,24}】\s*$/m, "口播正文含报告式小标题"],
    [/原文|原稿/, "口播正文引用“原文/原稿”"],
    [/\[录屏[:：]/, "口播正文含录屏素材标记"],
    [/这个数据只能算观察|不能当成你也能做到|不能直接等于你也能|为什么有风险|建议核实\/替换|风险点/, "口播正文含审稿报告措辞"],
  ];
  for (const [pattern, message] of bannedPatterns) {
    if (pattern.test(text)) issues.push(message);
  }
  const paragraphs = splitText(text);
  if (paragraphs.length < 8) issues.push("口播段落过少，不像完整短视频稿");
  if (!/第一|第二|第三|三部分|三个|四个|六个|接下来|先.*再|最后/.test(text)) {
    issues.push("缺少钱十七式框架推进");
  }
  if (!/大家好|我是|这期|今天/.test(text)) {
    issues.push("缺少身份句或本期承诺");
  }
  if (!/卖什么|做什么|到底|资源从哪|流量从哪|交付|执行步骤|执行清单/.test(text)) {
    issues.push("缺少项目拆解骨架");
  }
  const spokenMoves = ["先说", "接下来", "这里有个重点", "说白了", "千万", "注意", "看到这里", "最后"];
  const moveCount = spokenMoves.filter((move) => text.includes(move)).length;
  if (moveCount < 4) issues.push("钱十七口播过渡词不足");
  return issues;
};

const normalizeIncomingCopyText = (value) => {
  if (typeof value === "string") return value.trim();
  if (value == null) return "";
  if (Array.isArray(value)) {
    return value.map(normalizeIncomingCopyText).filter(Boolean).join("\n\n").trim();
  }
  if (typeof value === "object") {
    for (const key of ["text", "content", "markdown", "body", "value", "raw"]) {
      if (typeof value[key] === "string" && value[key].trim()) return value[key].trim();
    }
    return "";
  }
  return String(value).trim();
};

const hasAny = (text, patterns) => patterns.some((pattern) => pattern.test(text));

const uniquePush = (list, value, limit = 12) => {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || list.includes(text) || list.length >= limit) return;
  list.push(text);
};

const extractSourceBrief = (sourceText, assetContext = {}) => {
  const lines = splitText(sourceText);
  const brief = {
    topic: "",
    market_signals: [],
    product_or_offer: [],
    demand_reasons: [],
    operation_steps: [],
    resource_assets: [],
    monetization_points: [],
    compliance_risks: [],
    cta: [],
    imported_assets: (assetContext.assets || []).slice(0, 12).map((asset) => ({
      asset_id: asset.asset_id,
      caption: asset.caption || asset.alt || "",
      context_before: asset.context_before || "",
      context_after: asset.context_after || "",
    })),
  };

  for (const line of lines) {
    if (!brief.topic && /项目|闲鱼|虚拟|资料|数据恢复|聊天记录/.test(line)) {
      brief.topic = line.slice(0, 80);
    }
    if (hasAny(line, [/\d+\s*万.*想要/, /浏览.*\d+\s*万/, /标价|虚价|实际.*\d/, /\d+(\.\d+)?\s*元/, /\d+%/, /一单/])) {
      uniquePush(brief.market_signals, line);
    }
    if (hasAny(line, [/卖虚拟/, /虚拟类/, /手机数据恢复/, /聊天记录恢复/, /课程|教程|工具|资料包|电子资料|线上.*服务/])) {
      uniquePush(brief.product_or_offer, line);
    }
    if (hasAny(line, [/误删|换手机|分手|取证|资料.*丢|刚需|需求量|重要资料/])) {
      uniquePush(brief.demand_reasons, line);
    }
    if (hasAny(line, [/客户下单|同行买一份|整理到.*网盘|自动发货|注册|支付宝|芝麻信用|包装|昵称|简介|头像|上架|选品|养号|发布/])) {
      uniquePush(brief.operation_steps, line);
    }
    if (hasAny(line, [/知识库|违规词|自动发货工具|SOP|sop|相关资源|入门版|全集|资料|https?:\/\//i])) {
      uniquePush(brief.resource_assets, line, 16);
    }
    if (hasAny(line, [/网盘拉新|收益|7块|会员分成|30%|利润|成本|无限.*售卖|没有.*成本|两份收益/])) {
      uniquePush(brief.monetization_points, line);
    }
    if (hasAny(line, [/违规|侵权|隐私|恢复|聊天记录|承诺|规则|售后|自动化工具/])) {
      uniquePush(brief.compliance_risks, line);
    }
    if (hasAny(line, [/一键三连|评论|666|3个6|领取|下期|咱们下期|需要.*兄弟/])) {
      uniquePush(brief.cta, line);
    }
  }

  return brief;
};

const formatBriefList = (items) => (items?.length ? items.map((item) => `- ${item}`).join("\n") : "- （未提取到，勿自行编造）");

const sourceBriefPrompt = (brief) => `从飞书原稿提取出的关键信息，改写时必须优先使用这些信息：

主题/项目：
- ${brief.topic || "（未提取到明确主题，按原稿整体判断）"}

市场数据/证据：
${formatBriefList(brief.market_signals)}

卖什么/交付什么：
${formatBriefList(brief.product_or_offer)}

需求为什么存在：
${formatBriefList(brief.demand_reasons)}

实操流程/动作：
${formatBriefList(brief.operation_steps)}

资源清单/资料包：
${formatBriefList(brief.resource_assets)}

收益/网盘拉新/成本相关：
${formatBriefList(brief.monetization_points)}

风险边界：
${formatBriefList(brief.compliance_risks)}

CTA/结尾：
${formatBriefList(brief.cta)}

已导入图片上下文：
${brief.imported_assets?.length
    ? brief.imported_assets.map((asset) => `- ${asset.asset_id}: ${[asset.caption, asset.context_before, asset.context_after].filter(Boolean).join(" / ").slice(0, 180)}`).join("\n")
    : "- （没有可用图片上下文）"}`;

const persistRewrite = async ({ sourceText, script, segments, materialRequirements, model, style, assetContext, sourceBrief }) => {
  const rewriteId = `rewrite_${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
  const rewriteRoot = resolve(rewritesRoot, rewriteId);
  await mkdir(rewriteRoot, { recursive: true });
  const manifest = {
    rewrite_id: rewriteId,
    model,
    style_id: style?.id || "",
    style_name: style?.name || "",
    import_id: assetContext?.import_id || "",
    feishu_asset_count: assetContext?.assets?.length || 0,
    template_bias: style?.template_bias || "",
    bgm_mood: style?.bgm_mood || "",
    source_paragraph_count: splitText(sourceText).length,
    paragraph_count: splitText(script).length,
    segment_count: segments.length,
    material_requirement_count: materialRequirements?.length || 0,
    source_brief_counts: sourceBrief ? {
      market_signals: sourceBrief.market_signals?.length || 0,
      product_or_offer: sourceBrief.product_or_offer?.length || 0,
      operation_steps: sourceBrief.operation_steps?.length || 0,
      resource_assets: sourceBrief.resource_assets?.length || 0,
      monetization_points: sourceBrief.monetization_points?.length || 0,
      compliance_risks: sourceBrief.compliance_risks?.length || 0,
      cta: sourceBrief.cta?.length || 0,
    } : {},
    created_at: new Date().toISOString(),
  };
  await writeFile(resolve(rewriteRoot, "source.txt"), sourceText, "utf8");
  await writeFile(resolve(rewriteRoot, "source_brief.json"), JSON.stringify(sourceBrief || {}, null, 2), "utf8");
  await writeFile(resolve(rewriteRoot, "rewritten_script.txt"), script, "utf8");
  await writeFile(resolve(rewriteRoot, "voice_script.txt"), segments.map((segment) => segment.voice_text).filter(Boolean).join("\n\n"), "utf8");
  await writeFile(resolve(rewriteRoot, "rewrite_segments.json"), JSON.stringify(segments, null, 2), "utf8");
  await writeFile(resolve(rewriteRoot, "material_requirements.json"), JSON.stringify(materialRequirements || [], null, 2), "utf8");
  await writeFile(resolve(rewriteRoot, "import_asset_context.json"), JSON.stringify(assetContext || { assets: [] }, null, 2), "utf8");
  await writeFile(resolve(rewriteRoot, "rewrite_manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  return { rewriteId, rewriteRoot, manifest };
};

const inlineAssetIdFromText = (text = "") => {
  const match = String(text || "").match(/\basset_\d{1,4}\b/i);
  return match ? match[0].toLowerCase() : "";
};

const captureTextForSpec = (item = {}) =>
  [
    item.role,
    item.purpose,
    item.query,
    item.claim_text,
    item.insert_after,
    item.voice_text,
    item.capture_spec?.claim_text,
    item.capture_spec?.evidence_goal,
    item.capture_spec?.validation_hint,
  ]
    .filter(Boolean)
    .join(" ");

const uniqueStrings = (values = []) =>
  [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];

const evidenceStrengthRank = {
  none: 0,
  weak: 1,
  medium: 2,
  strong: 3,
};

const normalizeEvidenceStrength = (value = "none") =>
  Object.prototype.hasOwnProperty.call(evidenceStrengthRank, value) ? value : "none";

const evidenceStrengthMeets = (actual, required) =>
  evidenceStrengthRank[normalizeEvidenceStrength(actual)] >= evidenceStrengthRank[normalizeEvidenceStrength(required || "weak")];

const captureClaimText = (item = {}) =>
  String(item.claim_text || item.insert_after || item.purpose || item.query || item.voice_text || item.role || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

const demandKeywordFromText = (text = "", fallback = "公开需求") => {
  const source = String(text || "");
  if (/手机数据|聊天记录|照片|文件|误删|恢复/.test(source)) return "手机数据恢复 聊天记录恢复";
  if (/闲鱼|虚拟|资料/.test(source)) return "闲鱼 虚拟资料";
  if (/网盘|拉新/.test(source)) return "网盘拉新";
  if (/自动发货|自动回复/.test(source)) return "自动发货";
  const cleaned = String(fallback || source || "公开需求")
    .replace(/\[插图[^\]]*]/g, " ")
    .replace(/[^\p{Script=Han}A-Za-z0-9]+/gu, " ")
    .trim();
  return cleaned.split(/\s+/).slice(0, 4).join(" ") || "公开需求";
};

const deriveCaptureSearchTerms = (text, fallback = "闲鱼虚拟资料 公开截图") => {
  const source = String(text || "");
  const terms = [];
  const add = (value) => {
    if (value && !terms.includes(value)) terms.push(value);
  };

  if (/手机数据|聊天记录|照片|文件|误删|恢复/.test(source)) add("手机数据恢复 聊天记录恢复 误删");
  if (/闲鱼|同行|选品|虚拟|商品页|详情页/.test(source)) add("闲鱼 虚拟资料 商品页");
  if (/2万人|2万|6万|浏览|想要|价格|标价|问价|需求|搜索/.test(source)) add("需求 浏览 想要 价格");
  if (/资料包|课程|教程|SOP|入口|步骤|路径/.test(source)) add("资料包 教程 SOP 入口");
  if (/自动发货|自动回复|工具|AI|交付/.test(source)) add("自动发货 工具 交付");
  if (/网盘|拉新|会员|分成/.test(source)) add("网盘拉新 收益 教程");
  if (/违规词|侵权|合规|隐私|规则|平台规则/.test(source)) add("闲鱼 违规词 合规 规则");
  if (!terms.length) add(String(fallback || source || "公开网页截图").slice(0, 80));

  return terms.slice(0, 4).join(" ");
};

const buildQueryPlan = (evidenceType, text, fallback = "") => {
  const keyword = demandKeywordFromText(text, fallback);
  if (evidenceType === "demand_strength") {
    return uniqueStrings([
      `${keyword} 百度指数 搜索指数 搜索量 趋势 热度`,
      `${keyword} 下拉词 相关搜索 联想词`,
      `${keyword} 怎么办 怎么恢复 问答 用户问题`,
    ]).slice(0, 3);
  }
  if (evidenceType === "xianyu_metric") {
    return uniqueStrings([
      `${keyword} 闲鱼 商品页 想要 浏览 价格`,
      `${keyword} 闲鱼 同行 问价 商品数据`,
      `${keyword} 闲鱼 虚拟资料 价格`,
    ]).slice(0, 3);
  }
  if (evidenceType === "tutorial_path") {
    return uniqueStrings([
      `${keyword} 教程 入口 步骤`,
      `${keyword} 资料包 SOP 交付 网盘`,
      `${keyword} 自动发货 工具 使用说明`,
    ]).slice(0, 3);
  }
  if (evidenceType === "compliance_rule") {
    return uniqueStrings([
      `${keyword} 官方 规则 合规`,
      `${keyword} 违规词 隐私 平台规则`,
      `${keyword} 帮助中心 风险 提醒`,
    ]).slice(0, 3);
  }
  return uniqueStrings([
    deriveCaptureSearchTerms(text, fallback),
    `${keyword} 说明 教程`,
    `${keyword} 问答`,
  ]).slice(0, 3);
};

const visibleTermsForEvidence = (evidenceType, text, fallback = "") => {
  const keyword = demandKeywordFromText(text, fallback);
  const base = keyword.split(/\s+/).filter((term) => term.length >= 2);
  if (evidenceType === "demand_strength") return uniqueStrings([...base, "搜索", "指数", "搜索量", "热度", "相关搜索", "怎么恢复"]);
  if (evidenceType === "xianyu_metric") return uniqueStrings(["闲鱼", "想要", "浏览", "价格", "¥", ...base]);
  if (evidenceType === "tutorial_path") return uniqueStrings(["教程", "资料", "入口", "步骤", "网盘", "自动发货", "工具", ...base]);
  if (evidenceType === "compliance_rule") return uniqueStrings(["规则", "违规", "合规", "隐私", "风险", "帮助中心", ...base]);
  return uniqueStrings(base.length ? base : [String(fallback || "").slice(0, 20)]).filter((term) => term.length >= 2);
};

const legacyEvidenceTypeFromTargetKind = (targetKind = "") => {
  const kind = String(targetKind || "");
  if (kind === "keyword_demand_serp") return "demand_strength";
  if (kind === "xianyu_listing_metric") return "xianyu_metric";
  if (kind === "public_tutorial_or_delivery_page") return "tutorial_path";
  if (kind === "official_rule_or_risk_reference") return "compliance_rule";
  if (kind === "public_reference_page") return "public_reference";
  return "";
};

const buildCaptureSpec = (item = {}) => {
  const text = captureTextForSpec(item);
  const claimText = captureClaimText(item);
  const fallbackQuery = String(item.query || item.purpose || "公开网页截图").slice(0, 80);
  const publicQueryPlan = buildQueryPlan("public_reference", text, fallbackQuery);
  const base = {
    target_kind: "public_reference_page",
    target_label: "公开网页证据截图",
    evidence_type: "public_reference",
    claim_text: claimText,
    evidence_goal: "找到能证明当前段落说法的公开网页，并截取可读页面。",
    capture_strategy: "open_result_page",
    required_strength: "weak",
    accepted_sources: ["public_reference_page", "real_user_question", "public_tutorial_page"],
    query_plan: publicQueryPlan,
    search_query: publicQueryPlan[0],
    must_visible: visibleTermsForEvidence("public_reference", text, fallbackQuery),
    required_visible_text: visibleTermsForEvidence("public_reference", text, fallbackQuery),
    reject_if: ["login_page", "ad_page", "empty_page", "generic_search_result"],
    forbidden_page_type: ["generic_search_result"],
    validation_hint: "优先进入公开文章、教程、说明或规则页面；不要只截搜索结果页。",
  };

  if (/闲鱼/.test(text) && /(想要|浏览|标价|问价|价格|商品页|详情页|同行|选品|2\s*万|6\s*万|0\.?2)/.test(text)) {
    const queryPlan = buildQueryPlan("xianyu_metric", text, fallbackQuery);
    return {
      ...base,
      target_kind: "xianyu_listing_metric",
      target_label: "闲鱼商品指标截图",
      evidence_type: "xianyu_metric",
      evidence_goal: "闲鱼商品卡片或详情页里可见想要数、浏览量、价格、问价或同行商品线索。",
      capture_strategy: "manual_or_feishu_first",
      required_strength: "strong",
      accepted_sources: ["feishu_inline_image", "real_xianyu_page", "logged_in_chrome_page"],
      query_plan: queryPlan,
      search_query: queryPlan[0],
      must_visible: visibleTermsForEvidence("xianyu_metric", text, fallbackQuery),
      required_visible_text: visibleTermsForEvidence("xianyu_metric", text, fallbackQuery),
      reject_if: ["generic_search_result", "login_page", "missing_metric_number"],
      validation_hint: "必须看到闲鱼商品/搜索结果里的指标；普通搜索引擎结果页不合格，优先使用飞书原图或已登录 Chrome 页面截图。",
    };
  }

  if (/很多人|不少人|第一反应.*搜|会搜|搜索需求|需求很|需求大|搜索热度|搜索量|搜索指数|有人问|经常有人问|搜怎么|怎么恢复|误删.*恢复/.test(text)) {
    const queryPlan = buildQueryPlan("demand_strength", text, fallbackQuery);
    const strongClaim = /很多人|不少人|第一反应|搜索需求|需求很|需求大|搜索热度|搜索量|搜索指数/.test(text);
    return {
      ...base,
      target_kind: "demand_strength",
      target_label: "需求强度截图",
      evidence_type: "demand_strength",
      evidence_goal: "证明这个关键词有人搜索或有需求强度，优先找搜索量、指数、趋势、热度、下拉词或相关搜索。",
      capture_strategy: "evidence_search",
      required_strength: strongClaim ? "strong" : "medium",
      accepted_sources: ["keyword_index", "trend_chart", "search_volume", "search_suggestion", "related_search", "real_user_question"],
      query_plan: queryPlan,
      search_query: queryPlan[0],
      must_visible: visibleTermsForEvidence("demand_strength", text, fallbackQuery),
      required_visible_text: visibleTermsForEvidence("demand_strength", text, fallbackQuery),
      reject_if: ["generic_search_result_without_suggestion", "login_page", "ad_page", "empty_page"],
      forbidden_page_type: [],
      validation_hint: "优先找搜索指数、搜索量、趋势或热度图；下拉词/相关搜索只能算中证据，普通搜索结果页不能支撑“很多人搜索”。",
    };
  }

  if (/违规词|侵权|合规|隐私|规则|平台规则|不能乱承诺|风险/.test(text)) {
    const queryPlan = buildQueryPlan("compliance_rule", text, fallbackQuery);
    return {
      ...base,
      target_kind: "official_rule_or_risk_reference",
      target_label: "规则/合规依据截图",
      evidence_type: "compliance_rule",
      evidence_goal: "公开规则、官方说明或可信风险提示页面，能支撑合规提醒。",
      required_strength: "medium",
      accepted_sources: ["official_rule_page", "help_center_page", "credible_rule_reference"],
      query_plan: queryPlan,
      search_query: queryPlan[0],
      must_visible: visibleTermsForEvidence("compliance_rule", text, fallbackQuery),
      required_visible_text: visibleTermsForEvidence("compliance_rule", text, fallbackQuery),
      reject_if: ["generic_search_result", "login_page", "ad_page", "empty_page"],
      validation_hint: "优先打开官方规则、帮助中心或可信说明页面；搜索结果页只作为线索，不直接入视频。",
    };
  }

  if (/资料包|课程|教程|SOP|入口|步骤|路径|操作|自动发货|网盘|交付|分享链接|工具/.test(text)) {
    const queryPlan = buildQueryPlan("tutorial_path", text, fallbackQuery);
    return {
      ...base,
      target_kind: "public_tutorial_or_delivery_page",
      target_label: "教程/交付路径截图",
      evidence_type: "tutorial_path",
      evidence_goal: "公开教程、资料目录、工具入口或交付说明页面，能证明操作路径存在。",
      required_strength: "medium",
      accepted_sources: ["public_tutorial_page", "delivery_instruction_page", "tool_entry_page"],
      query_plan: queryPlan,
      search_query: queryPlan[0],
      must_visible: visibleTermsForEvidence("tutorial_path", text, fallbackQuery),
      required_visible_text: visibleTermsForEvidence("tutorial_path", text, fallbackQuery),
      reject_if: ["generic_search_result", "login_page", "ad_page", "empty_page"],
      validation_hint: "应打开教程、工具或交付说明页面截图；不要只截搜索结果页。",
    };
  }

  return base;
};

const completeCaptureSpec = (item = {}) => {
  const existing = item.capture_spec && typeof item.capture_spec === "object" ? item.capture_spec : {};
  const forcedEvidenceType = existing.evidence_type || legacyEvidenceTypeFromTargetKind(existing.target_kind);
  const base = buildCaptureSpec({ ...item, capture_spec: forcedEvidenceType ? { evidence_type: forcedEvidenceType } : null });
  const evidenceType = forcedEvidenceType || base.evidence_type || "public_reference";
  const queryPlan = uniqueStrings([
    ...(Array.isArray(existing.query_plan) ? existing.query_plan : []),
    existing.search_query,
    ...(base.evidence_type === evidenceType ? base.query_plan || [] : buildQueryPlan(evidenceType, captureTextForSpec(item), item.query || item.purpose || "")),
  ]).slice(0, 3);
  const mustVisible = uniqueStrings([
    ...(Array.isArray(existing.must_visible) ? existing.must_visible : []),
    ...(Array.isArray(existing.required_visible_text) ? existing.required_visible_text : []),
    ...(base.evidence_type === evidenceType ? base.must_visible || [] : visibleTermsForEvidence(evidenceType, captureTextForSpec(item), item.query || item.purpose || "")),
  ]);
  const legacySpec = !existing.evidence_type;
  return {
    ...base,
    ...existing,
    evidence_type: evidenceType,
    target_kind: existing.target_kind || base.target_kind,
    target_label: existing.target_label || base.target_label,
    claim_text: existing.claim_text || base.claim_text || captureClaimText(item),
    evidence_goal: existing.evidence_goal || base.evidence_goal,
    required_strength: existing.required_strength || base.required_strength || "weak",
    accepted_sources: uniqueStrings([
      ...(Array.isArray(existing.accepted_sources) ? existing.accepted_sources : []),
      ...(Array.isArray(base.accepted_sources) ? base.accepted_sources : []),
    ]),
    query_plan: queryPlan,
    search_query: queryPlan[0] || existing.search_query || base.search_query,
    must_visible: mustVisible,
    required_visible_text: mustVisible,
    reject_if: uniqueStrings([
      ...(Array.isArray(existing.reject_if) ? existing.reject_if : []),
      ...(Array.isArray(base.reject_if) ? base.reject_if : []),
    ]),
    capture_strategy: legacySpec ? base.capture_strategy : (existing.capture_strategy || base.capture_strategy),
    validation_hint: legacySpec ? base.validation_hint : (existing.validation_hint || base.validation_hint),
  };
};

const isSearchResultUrl = (url = "") =>
  /(^|\/\/)(www\.)?(bing\.com\/search|google\.[^/]+\/search|baidu\.com\/s|so\.com\/s|sogou\.com\/web)/i.test(String(url || ""));

const auditMaterialCaptureSlot = (slot = {}) => {
  const spec = completeCaptureSpec(slot);
  const source = slot.acquisition_source || slot.source || "";
  const status = slot.status || "";
  if (
    status === "captured" &&
    source === "local_browser_capture" &&
    slot.evidence_strength &&
    !evidenceStrengthMeets(slot.evidence_strength, spec.required_strength)
  ) {
    const finalStatus = finalCaptureStatusForRejected(spec, { evidence_strength: slot.evidence_strength, source_type: slot.source_type || "" });
    return {
      ...slot,
      status: finalStatus,
      capture_spec: spec,
      match_status: finalStatus,
      capture_review_reason: `这张截图证据强度为 ${slot.evidence_strength}，低于需要的 ${spec.required_strength}，不能直接用于视频。`,
      next_action: nextActionForStatus(finalStatus),
    };
  }
  if (status === "captured" && source === "local_browser_capture" && isSearchResultUrl(slot.source_url) && spec.evidence_type !== "public_reference") {
    const finalStatus = spec.evidence_type === "demand_strength" ? "weak_evidence" : "needs_review";
    return {
      ...slot,
      status: finalStatus,
      capture_spec: spec,
      match_status: finalStatus,
      evidence_strength: slot.evidence_strength || "weak",
      capture_review_reason: spec.evidence_type === "demand_strength"
        ? "普通搜索结果页只能证明有相关网页，不能证明搜索人数或搜索次数。"
        : "这张截图是搜索结果页，但当前素材目标需要具体页面或真实指标，不能直接用于视频。",
      next_action: nextActionForStatus(finalStatus),
    };
  }
  if ((status === "needs_review" || status === "pending_capture") && spec.evidence_type === "xianyu_metric") {
    return {
      ...slot,
      status: "needs_real_page_capture",
      capture_spec: spec,
      match_status: "needs_real_page_capture",
      capture_review_reason: "这个素材要证明闲鱼真实指标，需要飞书原图或已登录闲鱼页面截图。",
      next_action: nextActionForStatus("needs_real_page_capture"),
    };
  }
  if (["weak_evidence", "needs_metric_source", "needs_real_page_capture", "needs_feishu_asset", "failed"].includes(status)) {
    return {
      ...slot,
      capture_spec: spec,
      next_action: nextActionForStatus(status),
    };
  }
  return { ...slot, capture_spec: spec };
};

const latestRewriteSnapshot = async () => {
  let entries = [];
  try {
    entries = await readdir(rewritesRoot, { withFileTypes: true });
  } catch {
    return null;
  }

  const rewriteDirs = (
    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && entry.name.startsWith("rewrite_"))
        .map(async (entry) => {
          const dir = resolve(rewritesRoot, entry.name);
          try {
            const info = await stat(dir);
            return { id: entry.name, dir, mtimeMs: info.mtimeMs };
          } catch {
            return null;
          }
        }),
    )
  )
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const latest = rewriteDirs[0];
  if (!latest) return null;
  const importAssetContext = await readJsonFile(resolve(latest.dir, "import_asset_context.json"), { assets: [] });
  const segments = await readJsonFile(resolve(latest.dir, "rewrite_segments.json"), []);
  const materialRequirements = await readJsonFile(resolve(latest.dir, "material_requirements.json"), []);
  return {
    rewrite_id: latest.id,
    paths: {
      rewrite_root: latest.dir,
      rewrite_segments: resolve(latest.dir, "rewrite_segments.json"),
      material_requirements: resolve(latest.dir, "material_requirements.json"),
      import_asset_context: resolve(latest.dir, "import_asset_context.json"),
      rewritten_script: resolve(latest.dir, "rewritten_script.txt"),
    },
    segments: segments.map((segment) => ({
      ...segment,
      material_slots: Array.isArray(segment.material_slots) ? segment.material_slots.map(auditMaterialCaptureSlot) : segment.material_slots,
    })),
    material_requirements: materialRequirements.map(auditMaterialCaptureSlot),
    import_asset_context: importAssetContext,
    import_id: importAssetContext.import_id || "",
    feishu_assets: Array.isArray(importAssetContext.assets) ? importAssetContext.assets : [],
  };
};

const resolveRewriteForMaterialUpload = async (url) => {
  const rewriteRootParam = url.searchParams.get("rewrite_root") || "";
  const rewriteIdParam = url.searchParams.get("rewrite_id") || "";
  if (rewriteRootParam) {
    const rewriteRoot = normalize(resolve(rewriteRootParam));
    if (!isPathInside(rewriteRoot, rewritesRoot) || !existsSync(rewriteRoot)) {
      throw new Error("上传目标不在 workbench_rewrites 内。");
    }
    return { rewriteRoot, rewriteId: basename(rewriteRoot) };
  }
  if (rewriteIdParam) {
    const rewriteRoot = normalize(resolve(join(rewritesRoot, safeFilePart(rewriteIdParam, "rewrite"))));
    if (!isPathInside(rewriteRoot, rewritesRoot) || !existsSync(rewriteRoot)) {
      throw new Error("找不到指定改写记录。");
    }
    return { rewriteRoot, rewriteId: basename(rewriteRoot) };
  }
  const snapshot = await latestRewriteSnapshot();
  if (!snapshot?.paths?.rewrite_root) throw new Error("还没有改写记录，不能上传素材。");
  return { rewriteRoot: snapshot.paths.rewrite_root, rewriteId: snapshot.rewrite_id };
};

const uploadMaterialForTask = async (request, url) => {
  const taskId = safeFilePart(url.searchParams.get("task_id") || "", "");
  if (!taskId) {
    return { ok: false, code: "MISSING_TASK_ID", message: "缺少素材任务 ID。" };
  }

  const { rewriteRoot, rewriteId } = await resolveRewriteForMaterialUpload(url);
  const materialFile = resolve(rewriteRoot, "material_requirements.json");
  const segmentsFile = resolve(rewriteRoot, "rewrite_segments.json");
  const materialRequirements = await readJsonFile(materialFile, []);
  const segments = await readJsonFile(segmentsFile, []);
  const taskExists =
    materialRequirements.some((slot) => slot.task_id === taskId) ||
    segments.some((segment) => Array.isArray(segment.material_slots) && segment.material_slots.some((slot) => slot.task_id === taskId));
  if (!taskExists) {
    return { ok: false, code: "TASK_NOT_FOUND", message: `没有找到素材任务：${taskId}` };
  }

  const contentType = request.headers["content-type"] || url.searchParams.get("mime") || "application/octet-stream";
  const originalName = safeFilePart(url.searchParams.get("filename") || "upload");
  const ext = extname(originalName) || (String(contentType).includes("png") ? ".png" : String(contentType).includes("jpeg") ? ".jpg" : "");
  const baseName = safeFilePart(originalName.replace(new RegExp(`${ext.replace(".", "\\.")}$`, "i"), ""), taskId);
  const fileName = `${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}_${baseName}${ext}`;
  const uploadDir = resolve(rewriteRoot, "material_uploads", taskId);
  const filePath = resolve(uploadDir, fileName);
  if (!isPathInside(filePath, rewriteRoot)) {
    return { ok: false, code: "BAD_UPLOAD_PATH", message: "上传路径非法。" };
  }

  const bytes = await readRequestBuffer(request);
  if (!bytes.length) {
    return { ok: false, code: "EMPTY_UPLOAD", message: "上传文件为空。" };
  }
  await mkdir(uploadDir, { recursive: true });
  await writeFile(filePath, bytes);

  const publicUrl = `/rewrite-assets/${encodeURIComponent(rewriteId)}/material_uploads/${encodeURIComponent(taskId)}/${encodeURIComponent(fileName)}`;
  const uploadedAt = new Date().toISOString();
  const updateSlot = (slot) => {
    if (slot.task_id !== taskId) return slot;
    return {
      ...slot,
      asset_id: slot.asset_id || `upload_${taskId}`,
      source: "manual_upload",
      acquisition_source: "manual_upload",
      status: "uploaded",
      capture_method: "manual_upload",
      match_status: "pending_review",
      final_status: "uploaded",
      local_url: publicUrl,
      local_path: filePath,
      mime: contentType,
      upload_original_name: originalName,
      uploaded_at: uploadedAt,
      capture_review_reason: "员工已上传素材，等待复核是否对应文案和必须可见信息。",
      next_action: "检查素材清晰度、隐私信息和文案证明力。",
    };
  };

  const nextMaterialRequirements = materialRequirements.map(updateSlot);
  const nextSegments = segments.map((segment) => ({
    ...segment,
    material_slots: Array.isArray(segment.material_slots) ? segment.material_slots.map(updateSlot) : segment.material_slots,
  }));
  await writeFile(materialFile, JSON.stringify(nextMaterialRequirements, null, 2), "utf8");
  await writeFile(segmentsFile, JSON.stringify(nextSegments, null, 2), "utf8");

  return {
    ok: true,
    message: "素材已上传，并绑定到当前文案任务。",
    rewrite_id: rewriteId,
    paths: { rewrite_root: rewriteRoot },
    uploaded_asset: {
      task_id: taskId,
      local_url: publicUrl,
      local_path: filePath,
      mime: contentType,
      original_name: originalName,
      uploaded_at: uploadedAt,
    },
    material_requirements: nextMaterialRequirements,
    segments: nextSegments,
  };
};

const createChromeCaptureRequest = async () => {
  const snapshot = await latestRewriteSnapshot();
  if (!snapshot) {
    return {
      ok: false,
      code: "NO_REWRITE",
      message: "还没有改写记录，先完成文案改写再抓公开截图。",
    };
  }

  const tasks = (Array.isArray(snapshot.material_requirements) ? snapshot.material_requirements : [])
    .filter((item) => {
      const status = item.status || "pending_capture";
      const source = item.acquisition_source || item.source || "";
      return status !== "matched" && status !== "captured" && source !== "feishu_inline_image";
    })
    .map((item, index) => {
      const captureSpec = completeCaptureSpec(item);
      return {
        task_id: item.task_id || `chrome_capture_${String(index + 1).padStart(2, "0")}`,
        order: index + 1,
        purpose: item.purpose || item.role || "补充公开网页截图",
        query: item.query || item.purpose || "公开网页截图",
        insert_after: item.insert_after || "",
        privacy_level: item.privacy_level || "public",
        capture_method: "local_chrome_cdp",
        capture_spec: captureSpec,
        output_hint: `work/chrome_captures/${snapshot.rewrite_id}/${String(index + 1).padStart(2, "0")}.png`,
      };
    });

  const requestPayload = {
    ok: true,
    request_id: `chrome_capture_${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`,
    created_at: new Date().toISOString(),
    rewrite_id: snapshot.rewrite_id,
    rewrite_root: snapshot.paths?.rewrite_root || "",
    source: "workbench_button",
    feishu_asset_count: Array.isArray(snapshot.feishu_assets) ? snapshot.feishu_assets.length : 0,
    task_count: tasks.length,
    tasks,
    note: "页面已生成待本地 Chrome 抓取的公开截图任务；本地后端会直接执行截图。",
  };

  await mkdir(dirname(chromeCaptureRequestFile), { recursive: true });
  await writeFile(chromeCaptureRequestFile, JSON.stringify(requestPayload, null, 2), "utf8");
  return {
    ...requestPayload,
    request_path: chromeCaptureRequestFile,
    message: tasks.length
      ? `已生成 ${tasks.length} 条本地 Chrome 公开截图任务；每条都会先按素材目标校验。`
      : "当前没有待抓取的公开截图：飞书原图和已抓截图已经覆盖当前素材。",
  };
};

const deriveCaptureSearchQuery = (task) => {
  const spec = completeCaptureSpec(task);
  return spec.search_query || spec.query_plan?.[0] || deriveCaptureSearchTerms(captureTextForSpec(task), task.query || task.purpose || "公开网页截图");
};

const captureSearchUrlForTask = (task) => {
  const query = deriveCaptureSearchQuery(task);
  return {
    query,
    url: `https://www.bing.com/search?setlang=zh-CN&cc=cn&q=${encodeURIComponent(query)}`,
  };
};

const captureSearchUrlForQuery = (query) => ({
  query,
  url: `https://www.bing.com/search?setlang=zh-CN&cc=cn&q=${encodeURIComponent(query)}`,
});

const capturePublicUrl = (file) => {
  const rel = relative(localCaptureRoot, file).replace(/\\/g, "/");
  return `/captures/${rel.split("/").map(encodeURIComponent).join("/")}`;
};

const boundedCaptureNumber = (value, fallback, min, max) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
};

const CAPTURE_MAX_QUERIES = boundedCaptureNumber(process.env.WORKBENCH_CAPTURE_MAX_QUERIES, 3, 1, 3);
const CAPTURE_MAX_CANDIDATES_PER_QUERY = boundedCaptureNumber(process.env.WORKBENCH_CAPTURE_MAX_CANDIDATES_PER_QUERY, 5, 1, 5);
const CAPTURE_MAX_ATTEMPTS_PER_TASK = boundedCaptureNumber(process.env.WORKBENCH_CAPTURE_MAX_ATTEMPTS_PER_TASK, 8, 3, 18);
const CAPTURE_NAVIGATION_TIMEOUT_MS = boundedCaptureNumber(process.env.WORKBENCH_CAPTURE_NAVIGATION_TIMEOUT_MS, 8000, 4000, 18000);
const CAPTURE_PAGE_SETTLE_MS = boundedCaptureNumber(process.env.WORKBENCH_CAPTURE_PAGE_SETTLE_MS, 800, 200, 1800);

const navigateCapturePage = async (session, url, timeoutMs = CAPTURE_NAVIGATION_TIMEOUT_MS) => {
  const loadPromise = session.waitForEvent("Page.loadEventFired", timeoutMs).catch(() => null);
  await session.send("Page.navigate", { url }, Math.min(timeoutMs, 15000));
  await loadPromise;
  await sleep(CAPTURE_PAGE_SETTLE_MS);
  await session.send("Runtime.evaluate", {
    expression: "window.scrollTo(0, 0);",
    returnByValue: true,
  });
  await sleep(Math.min(300, CAPTURE_PAGE_SETTLE_MS));
};

const readCapturePageInfo = async (session) => {
  const pageInfo = await session
    .send("Runtime.evaluate", {
      expression:
        "({ title: document.title, url: location.href, text: (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 5000) })",
      returnByValue: true,
    })
    .catch(() => ({ result: { value: {} } }));
  return pageInfo.result?.value || {};
};

const captureScreenshotToFile = async (session, outputPath) => {
  const screenshot = await session.send("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  });
  if (!screenshot.data) throw new Error("Chrome 没有返回截图数据。");
  await writeFile(outputPath, Buffer.from(screenshot.data, "base64"));
};

const searchResultCandidates = async (session) => {
  const candidates = await session
    .send("Runtime.evaluate", {
      expression: `(() => {
        const ignored = /(bing\\.com\\/(search|images|videos|aclick)|microsoft\\.com|go\\.microsoft\\.com|javascript:|^#)/i;
        return Array.from(document.querySelectorAll('a[href]'))
          .map((a) => ({ href: a.href, text: (a.innerText || a.textContent || '').replace(/\\s+/g, ' ').trim() }))
          .filter((item) => item.href && !ignored.test(item.href) && item.text.length >= 4)
          .slice(0, 20);
      })()`,
      returnByValue: true,
    })
    .catch(() => ({ result: { value: [] } }));
  return Array.isArray(candidates.result?.value) ? candidates.result.value : [];
};

const rankCaptureCandidates = (candidates = [], spec = {}) => {
  const required = Array.isArray(spec.must_visible) ? spec.must_visible.filter(Boolean) : [];
  const queryTerms = String(spec.search_query || "")
    .split(/\s+/)
    .filter((term) => term.length >= 2)
    .slice(0, 8);
  return candidates
    .map((candidate, index) => {
      const haystack = `${candidate.text || ""} ${candidate.href || ""}`.toLowerCase();
      const score =
        required.reduce((sum, term) => sum + (haystack.includes(String(term).toLowerCase()) ? 4 : 0), 0) +
        queryTerms.reduce((sum, term) => sum + (haystack.includes(term.toLowerCase()) ? 1 : 0), 0) -
        index * 0.05;
      return { ...candidate, score };
    })
    .sort((a, b) => b.score - a.score);
};

const chooseCaptureCandidate = (candidates = [], spec = {}) => rankCaptureCandidates(candidates, spec)[0] || null;

const hostFromUrl = (url = "") => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

const matchedVisibleTerms = (text = "", terms = []) => {
  const lower = String(text || "").toLowerCase();
  return uniqueStrings((terms || []).filter((term) => lower.includes(String(term || "").toLowerCase())));
};

const isLoginLikePage = (pageInfo = {}) => {
  const text = `${pageInfo.title || ""} ${pageInfo.url || ""} ${pageInfo.text || ""}`;
  return /登录|登陆|login|sign in|请先登录|验证码|扫码登录|账号密码/i.test(text);
};

const classifyEvidencePage = (pageInfo = {}, spec = {}) => {
  const url = String(pageInfo.url || "");
  const title = String(pageInfo.title || "");
  const bodyText = String(pageInfo.text || "");
  const allText = `${title} ${url} ${bodyText}`;
  const lower = allText.toLowerCase();
  const host = hostFromUrl(url);
  const matched_terms = matchedVisibleTerms(allText, spec.must_visible || spec.required_visible_text || []);
  const hasCoreTerms = !spec.must_visible?.length || matched_terms.length > 0;
  const genericSearch = isSearchResultUrl(url);
  const emptyPage = bodyText.trim().length < 40;

  if (isLoginLikePage(pageInfo)) {
    return {
      page_type: "login_page",
      source_type: "login_page",
      evidence_strength: "none",
      matched_terms,
      reject_reason: "页面要求登录或验证码，不能作为公开视频证据。",
      next_action: spec.evidence_type === "xianyu_metric" ? "打开已登录闲鱼页面截图，或使用飞书原图。" : "换下一个公开页面。",
    };
  }

  if (emptyPage) {
    return {
      page_type: "empty_page",
      source_type: "empty_page",
      evidence_strength: "none",
      matched_terms,
      reject_reason: "页面正文太少，无法判断是否包含需要的证据。",
      next_action: "换下一个候选页面。",
    };
  }

  if (!hasCoreTerms && spec.evidence_type !== "public_reference") {
    return {
      page_type: genericSearch ? "generic_search_result" : "public_page",
      source_type: "missing_required_terms",
      evidence_strength: "none",
      matched_terms,
      reject_reason: `页面没有看到关键证据词：${(spec.must_visible || []).join(" / ") || "未设置"}`,
      next_action: "换搜索词或打开下一个候选页面。",
    };
  }

  if (spec.evidence_type === "xianyu_metric") {
    const hasMetric = /想要|浏览|¥|￥|价格|标价|问价|人想要|浏览量/.test(allText);
    if ((/闲鱼|goofish|xianyu/.test(lower) || /goofish|xianyu/.test(host)) && hasMetric) {
      return {
        page_type: "real_xianyu_page",
        source_type: "real_xianyu_page",
        evidence_strength: "strong",
        matched_terms,
        reject_reason: "",
        next_action: "",
      };
    }
    return {
      page_type: genericSearch ? "generic_search_result" : "public_page",
      source_type: "missing_xianyu_metric",
      evidence_strength: "none",
      matched_terms,
      reject_reason: "没有看到闲鱼真实商品指标，比如想要数、浏览量、价格或问价。",
      next_action: "使用飞书原图或打开已登录闲鱼页面截图。",
    };
  }

  if (spec.evidence_type === "demand_strength") {
    if (/百度指数|微信指数|巨量算数|指数|搜索指数|搜索量|关键词规划师|趋势|热度|需求图谱|人群画像|相关词/.test(allText)) {
      return {
        page_type: genericSearch ? "search_result_with_metric_terms" : "keyword_index_page",
        source_type: /指数|搜索量|趋势|热度/.test(allText) ? "keyword_index" : "search_volume",
        evidence_strength: "strong",
        matched_terms,
        reject_reason: "",
        next_action: "",
      };
    }
    if (/相关搜索|大家还在搜|相关词|搜索建议|下拉|联想|猜你想搜|people also ask/i.test(allText)) {
      return {
        page_type: genericSearch ? "search_result_with_suggestions" : "suggestion_page",
        source_type: genericSearch ? "related_search" : "search_suggestion",
        evidence_strength: "medium",
        matched_terms,
        reject_reason: "",
        next_action: "",
      };
    }
    if (/问答|知乎|百度知道|贴吧|论坛|小红书|怎么.*恢复|怎么办|还能.*恢复|误删.*恢复|求助|问题/.test(allText)) {
      return {
        page_type: genericSearch ? "search_result_with_user_questions" : "real_user_question_page",
        source_type: "real_user_question",
        evidence_strength: "weak",
        matched_terms,
        reject_reason: "",
        next_action: "如果文案说“很多人搜索”，建议继续找指数/搜索量；找不到就把文案软化成“有人会搜/经常有人问”。",
      };
    }
    return {
      page_type: genericSearch ? "generic_search_result" : "public_page",
      source_type: genericSearch ? "generic_search_result" : "public_reference_page",
      evidence_strength: genericSearch ? "weak" : "none",
      matched_terms,
      reject_reason: genericSearch ? "普通搜索结果页只能证明有相关网页，不能证明搜索人数或搜索次数。" : "页面没有搜索量、指数、趋势、下拉词或真实问题证据。",
      next_action: "继续找关键词指数、搜索量、趋势图、下拉词或真实用户问题截图。",
    };
  }

  if (spec.evidence_type === "tutorial_path") {
    if (genericSearch) {
      return {
        page_type: "generic_search_result",
        source_type: "generic_search_result",
        evidence_strength: "none",
        matched_terms,
        reject_reason: "教程/交付路径素材不能只用搜索结果页。",
        next_action: "打开具体教程、工具入口或交付说明页面。",
      };
    }
    const hitCount = matched_terms.length;
    return {
      page_type: "tutorial_or_delivery_page",
      source_type: /入口|工具|自动发货/.test(allText) ? "tool_entry_page" : /交付|网盘|分享/.test(allText) ? "delivery_instruction_page" : "public_tutorial_page",
      evidence_strength: hitCount >= 3 ? "strong" : "medium",
      matched_terms,
      reject_reason: "",
      next_action: "",
    };
  }

  if (spec.evidence_type === "compliance_rule") {
    if (genericSearch) {
      return {
        page_type: "generic_search_result",
        source_type: "generic_search_result",
        evidence_strength: "none",
        matched_terms,
        reject_reason: "规则/合规素材需要具体规则或说明页面，搜索结果页不够。",
        next_action: "打开官方规则、帮助中心或可信说明页面。",
      };
    }
    const official = /help|rule|service|goofish|xianyu|taobao|alibaba|aliyun|gov/.test(host) || /官方|帮助中心|规则中心|平台规则/.test(allText);
    return {
      page_type: official ? "official_rule_page" : "credible_rule_reference",
      source_type: official ? "official_rule_page" : "credible_rule_reference",
      evidence_strength: official ? "strong" : "medium",
      matched_terms,
      reject_reason: "",
      next_action: "",
    };
  }

  if (genericSearch) {
    return {
      page_type: "generic_search_result",
      source_type: "generic_search_result",
      evidence_strength: "weak",
      matched_terms,
      reject_reason: "普通搜索结果页只是弱证据，不能替代具体公开页面。",
      next_action: "打开具体公开页面。",
    };
  }

  return {
    page_type: "public_reference_page",
    source_type: "public_reference_page",
    evidence_strength: hasCoreTerms ? "weak" : "none",
    matched_terms,
    reject_reason: hasCoreTerms ? "" : "页面主题和素材目标不够匹配。",
    next_action: hasCoreTerms ? "" : "换搜索词或换候选页面。",
  };
};

const captureMatchesSpec = (pageInfo = {}, spec = {}) => {
  if (spec.capture_strategy === "manual_or_feishu_first") {
    return {
      accepted: false,
      evidence_strength: "none",
      source_type: "manual_or_feishu",
      page_type: "manual_required",
      matched_terms: [],
      reason: "这个素材要证明闲鱼真实指标，必须使用飞书原图或已登录 Chrome/闲鱼页面截图，公开搜索页不能替代。",
      next_action: "使用飞书原图或打开已登录闲鱼页面截图。",
    };
  }

  const analysis = classifyEvidencePage(pageInfo, spec);
  const accepted = !analysis.reject_reason && evidenceStrengthMeets(analysis.evidence_strength, spec.required_strength);
  const tooWeak = !accepted && evidenceStrengthRank[normalizeEvidenceStrength(analysis.evidence_strength)] > 0;
  return {
    accepted,
    evidence_strength: normalizeEvidenceStrength(analysis.evidence_strength),
    source_type: analysis.source_type,
    page_type: analysis.page_type,
    matched_terms: analysis.matched_terms || [],
    reason: accepted
      ? ""
      : tooWeak
        ? `证据强度为 ${analysis.evidence_strength}，低于需要的 ${spec.required_strength}。${analysis.reject_reason || ""}`.trim()
        : analysis.reject_reason || "页面没有通过素材目标校验。",
    next_action: accepted ? "" : analysis.next_action || "换搜索词或人工复核。",
  };
};

const finalCaptureStatusForRejected = (spec = {}, match = {}) => {
  if (spec.evidence_type === "xianyu_metric") return "needs_real_page_capture";
  if (spec.evidence_type === "demand_strength") {
    const rank = evidenceStrengthRank[normalizeEvidenceStrength(match.evidence_strength)];
    if (rank > 0) return "weak_evidence";
    return "needs_metric_source";
  }
  if (match.source_type === "login_page" && spec.evidence_type === "tutorial_path") return "needs_review";
  if (match.source_type === "missing_required_terms") return "needs_review";
  if (match.evidence_strength === "weak" && !evidenceStrengthMeets(match.evidence_strength, spec.required_strength)) return "weak_evidence";
  return "needs_review";
};

const nextActionForStatus = (status = "") => {
  if (status === "weak_evidence") return "继续找指数/搜索量/趋势/相关搜索；找不到就软化文案表达。";
  if (status === "needs_metric_source") return "需要关键词指数、搜索量、趋势或平台热度来源。";
  if (status === "needs_real_page_capture") return "需要飞书原图或真实登录页面截图。";
  if (status === "needs_feishu_asset") return "需要检查飞书原图是否已导入并绑定素材编号。";
  if (status === "failed") return "检查网络或稍后重试。";
  return "换搜索词、换候选页面，或人工复核。";
};

const launchLocalCaptureChrome = async () => {
  const chromePath = findChromeExecutable();
  const debugPort = await getFreePort();
  const profileDir = resolve("work", "local_capture_chrome_profile");
  await mkdir(profileDir, { recursive: true });
  const chromeProcess = spawn(
    chromePath,
    [
      `--remote-debugging-port=${debugPort}`,
      "--remote-allow-origins=*",
      `--user-data-dir=${profileDir}`,
      "--headless=new",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-popup-blocking",
      "--lang=zh-CN",
      "--window-size=1365,900",
      "about:blank",
    ],
    {
      stdio: "ignore",
      windowsHide: true,
    },
  );

  await waitForChromeDebugPort(debugPort);
  return { chromeProcess, debugPort, chromePath };
};

const captureOnePublicPage = async ({ debugPort, task, requestId, rewriteId, index }) => {
  const outputPath = resolve(localCaptureRoot, rewriteId, `${String(index + 1).padStart(2, "0")}.png`);
  const spec = completeCaptureSpec(task);
  const queryPlan = uniqueStrings(Array.isArray(spec.query_plan) && spec.query_plan.length ? spec.query_plan : [deriveCaptureSearchQuery({ ...task, capture_spec: spec })]).slice(0, CAPTURE_MAX_QUERIES);
  const firstSearch = captureSearchUrlForQuery(queryPlan[0] || spec.search_query || task.query || "公开网页截图");
  let target = null;
  let session = null;

  if (spec.capture_strategy === "manual_or_feishu_first") {
    return {
      ok: false,
      match_status: "needs_real_page_capture",
      final_status: "needs_real_page_capture",
      evidence_strength: "none",
      source_type: "manual_or_feishu",
      request_id: requestId,
      task_id: task.task_id,
      order: task.order || index + 1,
      source_url: firstSearch.url,
      search_query: firstSearch.query,
      capture_attempts: [],
      capture_spec: spec,
      message: "这个素材需要飞书原图或已登录 Chrome/闲鱼页面截图，不能用公开搜索结果自动替代。",
      next_action: "使用飞书原图，或打开已登录闲鱼页面后截图。",
    };
  }

  try {
    await mkdir(dirname(outputPath), { recursive: true });
    target = await createChromeTarget(debugPort);
    if (!target.webSocketDebuggerUrl) throw new Error("Chrome 没有返回可截图的调试地址。");
    session = new ChromeDevToolsSession(target.webSocketDebuggerUrl);
    await session.connect();
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Network.enable");
    await session.send("Network.setUserAgentOverride", {
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
      acceptLanguage: "zh-CN,zh;q=0.9,en;q=0.8",
      platform: "Windows",
    });
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1365,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const attempts = [];
    let bestRejected = null;
    const rememberAttempt = ({ query, queryIndex, candidateIndex, pageInfo, match, candidate = null }) => {
      const attempt = {
        query,
        query_index: queryIndex + 1,
        candidate_index: candidateIndex,
        url: pageInfo.url || "",
        title: pageInfo.title || "",
        candidate_text: candidate?.text || "",
        page_type: match.page_type || "",
        source_type: match.source_type || "",
        evidence_strength: match.evidence_strength || "none",
        matched_terms: match.matched_terms || [],
        reject_reason: match.reason || "",
        next_action: match.next_action || "",
      };
      attempts.push(attempt);
      if (!match.accepted) {
        const currentRank = evidenceStrengthRank[normalizeEvidenceStrength(match.evidence_strength)];
        const bestRank = evidenceStrengthRank[normalizeEvidenceStrength(bestRejected?.match?.evidence_strength)];
        if (!bestRejected || currentRank > bestRank) bestRejected = { pageInfo, match, attempt };
      }
      return attempt;
    };

    for (let queryIndex = 0; queryIndex < queryPlan.length && attempts.length < CAPTURE_MAX_ATTEMPTS_PER_TASK; queryIndex += 1) {
      const query = queryPlan[queryIndex];
      const search = captureSearchUrlForQuery(query);
      await navigateCapturePage(session, search.url);

      const searchPageInfo = await readCapturePageInfo(session);
      const searchMatch = captureMatchesSpec(searchPageInfo, spec);
      rememberAttempt({
        query,
        queryIndex,
        candidateIndex: 0,
        pageInfo: searchPageInfo,
        match: searchMatch,
      });
      if (searchMatch.accepted) {
        await captureScreenshotToFile(session, outputPath);
        return {
          ok: true,
          match_status: "accepted",
          final_status: "captured",
          evidence_strength: searchMatch.evidence_strength,
          source_type: searchMatch.source_type,
          page_type: searchMatch.page_type,
          request_id: requestId,
          task_id: task.task_id,
          order: task.order || index + 1,
          asset_id: `capture_${String(index + 1).padStart(3, "0")}`,
          local_path: outputPath,
          local_url: capturePublicUrl(outputPath),
          source_url: searchPageInfo.url || search.url,
          search_result_url: search.url,
          opened_candidate_url: "",
          title: searchPageInfo.title || "",
          search_query: query,
          query_plan: queryPlan,
          capture_attempts: attempts,
          capture_spec: spec,
          message: "截图已通过素材目标校验。",
          next_action: "",
          captured_at: new Date().toISOString(),
        };
      }

      if (attempts.length >= CAPTURE_MAX_ATTEMPTS_PER_TASK) break;
      const candidates = rankCaptureCandidates(await searchResultCandidates(session), { ...spec, search_query: query }).slice(0, CAPTURE_MAX_CANDIDATES_PER_QUERY);
      for (let candidateIndex = 0; candidateIndex < candidates.length && attempts.length < CAPTURE_MAX_ATTEMPTS_PER_TASK; candidateIndex += 1) {
        const candidate = candidates[candidateIndex];
        if (!candidate?.href) continue;
        await navigateCapturePage(session, candidate.href);
        const pageInfo = await readCapturePageInfo(session);
        const match = captureMatchesSpec(pageInfo, spec);
        rememberAttempt({
          query,
          queryIndex,
          candidateIndex: candidateIndex + 1,
          pageInfo,
          match,
          candidate,
        });
        if (match.accepted) {
          await captureScreenshotToFile(session, outputPath);
          return {
            ok: true,
            match_status: "accepted",
            final_status: "captured",
            evidence_strength: match.evidence_strength,
            source_type: match.source_type,
            page_type: match.page_type,
            request_id: requestId,
            task_id: task.task_id,
            order: task.order || index + 1,
            asset_id: `capture_${String(index + 1).padStart(3, "0")}`,
            local_path: outputPath,
            local_url: capturePublicUrl(outputPath),
            source_url: pageInfo.url || candidate.href,
            search_result_url: search.url,
            opened_candidate_url: candidate.href,
            title: pageInfo.title || "",
            search_query: query,
            query_plan: queryPlan,
            capture_attempts: attempts,
            capture_spec: spec,
            message: "截图已通过素材目标校验。",
            next_action: "",
            captured_at: new Date().toISOString(),
          };
        }
      }
    }

    const bestPage = bestRejected?.pageInfo || {};
    if (bestPage.url) {
      await navigateCapturePage(session, bestPage.url).catch(() => null);
      await captureScreenshotToFile(session, outputPath).catch(() => null);
    }
    const bestMatch = bestRejected?.match || {
      evidence_strength: "none",
      source_type: "not_found",
      page_type: "not_found",
      reason: "没有找到可用候选页面。",
      next_action: "换搜索词、使用飞书原图，或人工打开真实页面截图。",
    };
    const finalStatus = finalCaptureStatusForRejected(spec, bestMatch);

    return {
      ok: false,
      match_status: finalStatus,
      final_status: finalStatus,
      evidence_strength: bestMatch.evidence_strength || "none",
      source_type: bestMatch.source_type || "",
      page_type: bestMatch.page_type || "",
      request_id: requestId,
      task_id: task.task_id,
      order: task.order || index + 1,
      asset_id: `capture_${String(index + 1).padStart(3, "0")}`,
      local_path: existsSync(outputPath) ? outputPath : "",
      local_url: existsSync(outputPath) ? capturePublicUrl(outputPath) : "",
      source_url: bestPage.url || firstSearch.url,
      search_result_url: firstSearch.url,
      opened_candidate_url: bestRejected?.attempt?.candidate_index ? bestPage.url || "" : "",
      title: bestPage.title || "",
      search_query: bestRejected?.attempt?.query || firstSearch.query,
      query_plan: queryPlan,
      capture_attempts: attempts,
      capture_spec: spec,
      message: bestMatch.reason || "没有通过素材目标校验。",
      next_action: nextActionForStatus(finalStatus),
      captured_at: new Date().toISOString(),
    };
  } catch (error) {
    return {
      ok: false,
      match_status: "failed",
      final_status: "failed",
      evidence_strength: "none",
      source_type: "capture_failed",
      request_id: requestId,
      task_id: task.task_id,
      order: task.order || index + 1,
      source_url: firstSearch.url,
      search_query: firstSearch.query,
      query_plan: queryPlan,
      capture_attempts: [],
      capture_spec: spec,
      message: error instanceof Error ? error.message : "截图失败。",
      next_action: "检查网络或稍后重试。",
    };
  } finally {
    session?.close();
    await closeChromeTarget(debugPort, target?.id);
  }
};

const mergeCaptureResultsIntoRewrite = async (requestPayload, results) => {
  const rewriteRoot = requestPayload.rewrite_root || resolve(rewritesRoot, requestPayload.rewrite_id || "");
  if (!requestPayload.rewrite_id || !isPathInside(rewriteRoot, rewritesRoot)) return null;

  const attempts = new Map(results.map((item) => [item.task_id, item]));
  const successful = new Map(
    results
      .filter((item) => item.ok && item.final_status === "captured")
      .map((item) => [item.task_id, item]),
  );
  const updateSlot = (slot) => {
    const capture = successful.get(slot.task_id);
    const attempt = attempts.get(slot.task_id);
    if (!capture && !attempt) return slot;
    if (!capture && attempt) {
      const finalStatus = attempt.final_status || attempt.match_status || "needs_review";
      return {
        ...slot,
        status: finalStatus,
        capture_spec: attempt.capture_spec || completeCaptureSpec(slot),
        match_status: finalStatus,
        capture_attempt_status: finalStatus,
        evidence_strength: attempt.evidence_strength || "none",
        source_type: attempt.source_type || "",
        page_type: attempt.page_type || "",
        capture_review_reason: attempt.message || "截图没有通过素材目标校验。",
        next_action: attempt.next_action || nextActionForStatus(finalStatus),
        capture_attempts: attempt.capture_attempts || [],
        query_plan: attempt.query_plan || attempt.capture_spec?.query_plan || [],
        last_capture_query: attempt.search_query || slot.search_query || "",
        source_url: attempt.source_url || slot.source_url || "",
        local_url: attempt.local_url || slot.local_url || "",
        local_path: attempt.local_path || slot.local_path || "",
        captured_at: attempt.captured_at || slot.captured_at || "",
      };
    }
    return {
      ...slot,
      asset_id: capture.asset_id,
      source: "local_browser_capture",
      acquisition_source: "local_browser_capture",
      status: "captured",
      capture_method: "local_chrome_cdp",
      capture_spec: capture.capture_spec || completeCaptureSpec(slot),
      match_status: "accepted",
      final_status: "captured",
      evidence_strength: capture.evidence_strength || "weak",
      source_type: capture.source_type || "",
      page_type: capture.page_type || "",
      capture_review_reason: "",
      next_action: "",
      capture_attempts: capture.capture_attempts || [],
      query_plan: capture.query_plan || capture.capture_spec?.query_plan || [],
      local_url: capture.local_url,
      local_path: capture.local_path,
      source_url: capture.source_url,
      search_query: capture.search_query,
      captured_at: capture.captured_at,
    };
  };

  const materialRequirements = (await readJsonFile(resolve(rewriteRoot, "material_requirements.json"), [])).map(updateSlot);
  const segments = (await readJsonFile(resolve(rewriteRoot, "rewrite_segments.json"), [])).map((segment) => ({
    ...segment,
    material_slots: Array.isArray(segment.material_slots) ? segment.material_slots.map(updateSlot) : segment.material_slots,
  }));
  await writeFile(resolve(rewriteRoot, "material_requirements.json"), JSON.stringify(materialRequirements, null, 2), "utf8");
  await writeFile(resolve(rewriteRoot, "rewrite_segments.json"), JSON.stringify(segments, null, 2), "utf8");
  return { material_requirements: materialRequirements, segments };
};

const captureResultCounts = (results = []) => ({
  success_count: results.filter((item) => item.final_status === "captured").length,
  weak_evidence_count: results.filter((item) => item.final_status === "weak_evidence").length,
  needs_real_page_count: results.filter((item) => item.final_status === "needs_real_page_capture").length,
  needs_metric_source_count: results.filter((item) => item.final_status === "needs_metric_source").length,
  needs_feishu_asset_count: results.filter((item) => item.final_status === "needs_feishu_asset").length,
  needs_review_count: results.filter((item) => item.final_status === "needs_review").length,
  failure_count: results.filter((item) => item.final_status === "failed").length,
});

const runLocalBrowserCapture = async () => {
  const requestPayload = await createChromeCaptureRequest();
  if (!requestPayload.ok) return requestPayload;
  const tasks = Array.isArray(requestPayload.tasks) ? requestPayload.tasks : [];
  if (!tasks.length) return { ...requestPayload, success_count: 0, failure_count: 0, results: [] };

  await writeChromeCaptureStatus({
    state: "running",
    request_id: requestPayload.request_id,
    rewrite_id: requestPayload.rewrite_id,
    task_count: tasks.length,
    message: "正在用本地 Chrome 抓取公开截图。",
  });

  let chrome = null;
  const results = [];
  try {
    chrome = await launchLocalCaptureChrome();
    for (let index = 0; index < tasks.length; index += 1) {
      const result = await captureOnePublicPage({
        debugPort: chrome.debugPort,
        task: tasks[index],
        requestId: requestPayload.request_id,
        rewriteId: requestPayload.rewrite_id,
        index,
      });
      results.push(result);
      const counts = captureResultCounts(results);
      await writeChromeCaptureStatus({
        state: "running",
        request_id: requestPayload.request_id,
        rewrite_id: requestPayload.rewrite_id,
        task_count: tasks.length,
        completed_count: results.length,
        ...counts,
        message: `正在抓取公开截图：${results.length}/${tasks.length}`,
      });
    }

    const merged = await mergeCaptureResultsIntoRewrite(requestPayload, results);
    const counts = captureResultCounts(results);
    const finalMessage = `公开截图完成：可直接使用 ${counts.success_count} 条，弱证据 ${counts.weak_evidence_count} 条，需真实页面 ${counts.needs_real_page_count} 条，需指数/搜索量来源 ${counts.needs_metric_source_count} 条，完全失败 ${counts.failure_count} 条。`;
    const manifest = {
      ...requestPayload,
      completed_at: new Date().toISOString(),
      capture_root: resolve(localCaptureRoot, requestPayload.rewrite_id),
      ...counts,
      results,
    };
    await mkdir(manifest.capture_root, { recursive: true });
    await writeFile(resolve(manifest.capture_root, "capture_manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
    await writeChromeCaptureStatus({
      state: manifest.failure_count || manifest.needs_review_count || manifest.weak_evidence_count || manifest.needs_real_page_count || manifest.needs_metric_source_count ? "partial_success" : "success",
      request_id: requestPayload.request_id,
      rewrite_id: requestPayload.rewrite_id,
      task_count: tasks.length,
      ...counts,
      capture_root: manifest.capture_root,
      message: finalMessage,
    });
    return {
      ...manifest,
      ok: true,
      message: finalMessage,
      ...(merged || {}),
    };
  } catch (error) {
    const counts = captureResultCounts(results);
    await writeChromeCaptureStatus({
      state: "failed",
      request_id: requestPayload.request_id,
      rewrite_id: requestPayload.rewrite_id,
      task_count: tasks.length,
      ...counts,
      message: error instanceof Error ? error.message : "本地 Chrome 截图失败。",
    });
    return {
      ok: false,
      code: "LOCAL_BROWSER_CAPTURE_FAILED",
      message: error instanceof Error ? error.message : "本地 Chrome 截图失败。",
      results,
    };
  } finally {
    if (chrome?.chromeProcess && !chrome.chromeProcess.killed) {
      chrome.chromeProcess.kill();
    }
  }
};

const splitText = (text) =>
  String(text || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

const modelConfig = async () => {
  const envValues = { ...process.env, ...(await readEnvFileValues()) };
  return {
    apiKey: envValues.OPENAI_API_KEY || envValues.AI_API_KEY || "",
    baseUrl: (envValues.OPENAI_BASE_URL || envValues.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: envValues.OPENAI_MODEL || envValues.AI_MODEL || "gpt-4.1",
    responseFormat: envValues.WORKBENCH_AI_RESPONSE_FORMAT || "",
    serviceTier: envValues.WORKBENCH_AI_SERVICE_TIER || envValues.OPENAI_SERVICE_TIER || "",
    reasoningEffort: envValues.WORKBENCH_AI_REASONING_EFFORT || envValues.OPENAI_REASONING_EFFORT || "",
    maxTokens: Number(envValues.WORKBENCH_AI_MAX_TOKENS || envValues.OPENAI_MAX_TOKENS || 3500),
  };
};

const shouldUseJsonResponseFormat = (cfg) => {
  const preference = String(cfg.responseFormat || "").trim().toLowerCase();
  if (["1", "true", "json", "json_object"].includes(preference)) return true;
  if (["0", "false", "off", "none"].includes(preference)) return false;
  return !/localhost:48760|127\.0\.0\.1:48760|\[::1\]:48760/i.test(cfg.baseUrl || "");
};

const isCodexManagerBaseUrl = (cfg) => /localhost:48760|127\.0\.0\.1:48760|\[::1\]:48760/i.test(cfg.baseUrl || "");

const shouldAutoRepairRewrite = (cfg) => {
  const preference = String(process.env.WORKBENCH_AI_AUTO_REPAIR || "").trim().toLowerCase();
  if (["1", "true", "on"].includes(preference)) return true;
  if (["0", "false", "off"].includes(preference)) return false;
  return !isCodexManagerBaseUrl(cfg);
};

const qian17SystemPrompt = `你是钱十七风格短视频文案改写助手。
任务：只基于用户给的原文做改写，不新增事实、不编收益、不编案例、不编截图数据。
风格：口播感强、短句、高密度、先排雷再给方法，像在直接提醒新手少踩坑。
结构：开头必须有钩子；中段按清晰逻辑拆段；需要素材处用 [素材：...] 标注；结尾给下一步动作或资料领取提示。
合规：收益、成交、浏览、想要数只能写成“观察/案例/需要截图证明”，不能写成保证。数据恢复类表达必须强调合规边界，不承诺百分百恢复，不触碰他人隐私。
${qian17StyleCardForRewrite}
${rewriteQualityRules}
输出：只输出改写后的完整口播文案，不要解释，不要小标题。`;

const rewriteWithModel = async (text) => {
  const cfg = await modelConfig();
  if (!cfg.apiKey) {
    return {
      ok: false,
      code: "AI_NOT_CONFIGURED",
      message:
        "模型改写未配置 API Key。请在 xianyu-style-demo/.env.local 配置 OPENAI_API_KEY，也可配置 OPENAI_BASE_URL 和 OPENAI_MODEL。",
    };
  }

  const userPrompt = `请把下面原文改成钱十七风格口播文案。保留事实，不要编造；把风险表达压稳；把需要配图的位置标出来。\n\n原文：\n${text}`;
  const response = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: "system", content: qian17SystemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.55,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false,
      code: "AI_REQUEST_FAILED",
      message: payload.error?.message || `模型接口请求失败：HTTP ${response.status}`,
    };
  }

  const rewritten = payload.choices?.[0]?.message?.content?.trim();
  if (!rewritten) {
    return { ok: false, code: "AI_EMPTY_RESPONSE", message: "模型没有返回改写文案。" };
  }

  return {
    ok: true,
    text: rewritten,
    paragraphCount: splitText(rewritten).length,
    source: "model",
    model: cfg.model,
  };
};

const qian17ModelPrompt = `你是“钱十七风格”的中文短视频口播文案改写助手，也是视频语义分镜标注员。

你的任务：
1. 只基于用户给的原文改写，不新增事实、不编收益、不编案例、不编平台数据、不编截图内容。
2. 把生硬说明改成更像短视频口播的表达：短句、直接、密度高，先排雷，再讲判断，再给操作。
3. 保留原文的真实信息和顺序逻辑，但可以重组段落，让开头更有钩子，中段更适合画面拆分。
4. 在需要配图或截图的位置插入素材标记，格式固定为：[插图：说明这张图证明什么]。不要输出录屏需求。
5. 对收益、成交、浏览、想要数、恢复效果等敏感表述必须压稳，但要自然融入口播，不能写成审稿报告。
6. 数据恢复相关内容必须强调合规边界：不承诺百分百恢复，不处理他人隐私，不鼓励违规获取数据。
7. 必须像直接给观众讲的一条完整口播，不要像拆解报告、审核意见或课程大纲。
8. 必须先套用“项目拆解型脚本骨架”，让观众能听到清晰段落推进，而不是普通说明文。

${qian17StyleCardForRewrite}

${qian17ReferenceBlueprintForRewrite}

${rewriteQualityRules}

输出要求：
- 只输出一个 JSON 对象，不要输出 Markdown，不要解释。
- JSON 顶层必须是：{"script": string, "segments": array}。
- script 是给人配音的完整口播稿，只能是自然段正文，可以包含 [插图：...] 素材标记；不要任何小标题，不要 [录屏：...]。
- script 必须包含自然口播式结构句，例如“这期分成三个部分”“先说这个项目卖什么”“接下来讲资源从哪来”“最后给一个执行步骤”。
- segments 是给剪映分镜和素材抓取用的结构化分段，每段必须有：
  segment_id, order, title, voice_text, section_role, claim_type, screen_text, highlight_text, keywords, material_slots, visual_task, template_hint。
- section_role 只能用：hook / main_point / method_step / warning / proof / cta / supporting_detail。
- claim_type 只能用：demand_claim / marketplace_claim / method_claim / risk_claim / result_claim / opinion_claim / non_claim。
- screen_text 是画面大字，1-4 条，短句，不要整段复制。
- highlight_text 是这一段最该放大的重点词，12 字以内。
- keywords 是 2-6 个关键词。
- material_slots 是数组，每项包含 role、purpose、query。没有素材也要给空数组。
- 不要使用“第一、第二、第三”堆排版，除非原文明确要求编号。
- 可以使用“第一/第二/第三”做口播推进，但每一条后面必须展开原因、动作、注意事项和素材位，不能只列目录。
- 不要把文案改成广告腔、课程腔或官方说明书。`;

const semanticLayoutContractForRewrite = `视频语义结构必须输出给后续剪映分镜/剪映草稿使用：
- 每个 segments[] 除了原字段，还必须包含 title_level、display_role、parent_segment_id、layout_intent、asset_refs。
- title_level 只能用 h1 / h2 / h3 / body：h1 是开头总钩子或总主题，h2 是大段小标题，h3 是步骤/风险/证明点，body 是普通口播。
- display_role 只能用 hero_title / section_title / beat_title / proof_caption / body / cta。
- screen_text 是画面大字，必须短，不要整段口播；highlight_text 是最该放大的词。
- asset_refs 是数组。只有当某张飞书图片真的能证明这一段时才引用，格式为 {asset_id, reason, insert_after, placement}。
- material_slots 要同步写 asset_id/source/purpose；source 可用 feishu_inline_image / needed_capture / local_material。
- 不要把“网盘拉新收益图”插入与网盘拉新无关的段落；任何图片只能放在它语义匹配的句子后面。
- 如果图片只是在原文里出现但和改写后的段落无关，asset_refs 留空，不要硬塞。`;

const assetAcquisitionContractForRewrite = `素材位只允许两类来源：飞书文档原图、公开网页截图。
- material_slots[].material_type 只能用 existing_image / screenshot_needed / generated_visual / local_asset。
- material_slots[].acquisition_source 只能用 feishu_inline_image / chrome_capture / local_library / generated / missing。
- material_slots[].status 只能用 matched / pending_capture / fallback_available / blocked。
- 不要输出录屏需求，不要要求用户上传素材；所有操作路径都用 3-5 张关键步骤截图序列替代。
- 如果需要证明操作路径，fallback_plan 写“用公开网页截图序列替代：入口页、资料目录、网盘/教程页面、分享或交付说明页面”。
- material_slots[].required_for_video 用 true/false 表示是否没有它就不适合渲染。
- material_slots[].privacy_level 用 public / contains_account / contains_private_data / simulated 表示隐私风险。
- material_slots[].capture_method 用 feishu_import / web_screenshot / generated_image / local_library / none。
- material_slots[].purpose/query 必须写清楚截图要证明的可见内容，例如“闲鱼商品卡片里可见想要数、浏览量和价格”，不要写“百度/闲鱼搜索截图”这类泛目标。
- 如果文案说“很多人搜/搜索需求大/第一反应是搜”，素材目标必须是“需求强度证据”：优先搜索量、指数、趋势、热度、下拉词或相关搜索；普通搜索结果页只能算弱证据，不能支撑强表达。
- 如果找不到搜索量或指数证据，文案表达应软化成“有人会搜/经常有人问”，不要保留具体人数、次数或强需求承诺。
- 如果 script 里已经写了 [插图：asset_001]，material_slots 或 asset_refs 必须绑定同一个 asset_id，不要再把它改成公开截图任务。
- 飞书原图只在 asset_id 非空且语义匹配时使用；其他素材必须生成清晰的待办任务，不能在 script 里假装已经有。`;

const normalizeMaterialSlot = (slot = {}, segment = {}, slotIndex = 0) => {
  const purpose = String(slot.purpose || slot.reason || slot.query || "").trim();
  const role = String(slot.role || "supporting_asset").trim();
  const query = String(slot.query || purpose || role).trim();
  const text = [role, purpose, query, slot.insert_after || "", segment.voice_text || ""].join(" ");
  const inlineAssetId = inlineAssetIdFromText([slot.asset_id, text].filter(Boolean).join(" "));
  const assetId = String(slot.asset_id || inlineAssetId || "").trim();
  const normalizeSourceAlias = (value) => {
    const source = String(value || "").trim();
    if (source === "needed_capture") return "chrome_capture";
    if (source === "local_material") return "local_library";
    if (source === "model_marked_asset") return "missing";
    return source;
  };
  const explicitSource = normalizeSourceAlias(slot.acquisition_source || slot.source || "");
  const isStepSequence = /录屏|recording|screen\s*record|演示|路径|转存|分享链接|操作过程|步骤|流程/i.test(text);
  const isScreenshot = /截图|screenshot|搜索|闲鱼|百度|Google|详情页|页面|规则/i.test(text);
  const isGenerated = /生成|模拟|流程图|示意|图标|清单|表格|generated/i.test(text);
  const containsPrivate = /账号|隐私|聊天|订单|支付|收益|后台|网盘/i.test(text);

  let materialType = String(slot.material_type || "").trim();
  if (!materialType) {
    if (assetId) materialType = "existing_image";
    else if (isStepSequence || isScreenshot) materialType = "screenshot_needed";
    else if (isGenerated) materialType = "generated_visual";
    else materialType = "screenshot_needed";
  }
  if (materialType === "recording_needed" || materialType === "user_upload_needed") {
    materialType = "screenshot_needed";
  }

  let acquisitionSource = explicitSource;
  if (acquisitionSource === "user_provided") acquisitionSource = "chrome_capture";
  if (!acquisitionSource) {
    if (assetId) acquisitionSource = "feishu_inline_image";
    else if (materialType === "screenshot_needed") acquisitionSource = "chrome_capture";
    else if (materialType === "generated_visual") acquisitionSource = "generated";
    else acquisitionSource = "chrome_capture";
  }

  let status = String(slot.status || "").trim();
  if (status === "pending_user_upload") status = "pending_capture";
  if (!status) {
    if (assetId) status = "matched";
    else if (acquisitionSource === "chrome_capture") status = "pending_capture";
    else if (acquisitionSource === "generated") status = "fallback_available";
    else status = "pending_capture";
  }

  const fallbackPlan = String(slot.fallback_plan || "").trim() ||
    (materialType === "screenshot_needed"
      ? "如果抓不到指定页面，用同主题公开搜索结果、官方说明或公开教程页面截图替代。"
      : "");

  return {
    role,
    purpose,
    query,
    asset_id: assetId,
    source: acquisitionSource,
    material_type: materialType,
    acquisition_source: acquisitionSource,
    status,
    required_for_video: slot.required_for_video !== undefined ? Boolean(slot.required_for_video) : materialType !== "generated_visual",
    fallback_plan: fallbackPlan,
    capture_method: String(slot.capture_method || (
      assetId ? "feishu_import" :
        acquisitionSource === "chrome_capture" ? "web_screenshot" :
          acquisitionSource === "generated" ? "generated_image" : "none"
    ))
      .replace(/^chrome_screenshot$/, "web_screenshot")
      .replace(/^chrome_recording$/, "web_screenshot")
      .replace(/^user_upload$/, "web_screenshot"),
    privacy_level: String(slot.privacy_level || (containsPrivate ? "contains_account" : materialType === "generated_visual" ? "simulated" : "public")),
    insert_after: String(slot.insert_after || segment.voice_text || "").slice(0, 120),
    segment_id: String(segment.segment_id || ""),
    segment_order: Number(segment.order || 0),
    task_id: String(slot.task_id || `mat_${String(segment.order || 0).padStart(3, "0")}_${String(slotIndex + 1).padStart(2, "0")}`),
    capture_spec: completeCaptureSpec({ ...slot, role, purpose, query, insert_after: slot.insert_after || segment.voice_text || "" }),
  };
};

const buildMaterialRequirements = (segments = []) =>
  segments.flatMap((segment) =>
    (Array.isArray(segment.material_slots) ? segment.material_slots : []).map((slot, index) =>
      normalizeMaterialSlot(slot, segment, index),
    ),
  );

const configuredRewriteTimeoutMs = Number(process.env.WORKBENCH_AI_TIMEOUT_MS || 120000);
const MODEL_REWRITE_TIMEOUT_MS = Number.isFinite(configuredRewriteTimeoutMs) && configuredRewriteTimeoutMs > 0
  ? configuredRewriteTimeoutMs
  : 120000;

const fallbackRewriteResult = async ({ sourceText, cfg, style, assetContext, code, message }) => {
  const sourceBrief = extractSourceBrief(sourceText, assetContext);
  const segments = normalizeRewriteSegmentsForVideo(fallbackRewriteSegments(sourceText), sourceText);
  const script = scriptWithSectionTitles(segments, sourceText);
  const materialRequirements = buildMaterialRequirements(segments);
  const persisted = await persistRewrite({ sourceText, script, segments, materialRequirements, model: cfg.model, style, assetContext, sourceBrief });
  return {
    ok: true,
    code,
    message,
    source: "model_timeout_fallback",
    model: cfg.model,
    text: script,
    paragraphCount: splitText(script).length,
    segments,
    rewrite_id: persisted.rewriteId,
    paths: {
      rewrite_root: persisted.rewriteRoot,
      rewrite_segments: resolve(persisted.rewriteRoot, "rewrite_segments.json"),
      source_brief: resolve(persisted.rewriteRoot, "source_brief.json"),
      material_requirements: resolve(persisted.rewriteRoot, "material_requirements.json"),
      rewritten_script: resolve(persisted.rewriteRoot, "rewritten_script.txt"),
      voice_script: resolve(persisted.rewriteRoot, "voice_script.txt"),
      import_asset_context: resolve(persisted.rewriteRoot, "import_asset_context.json"),
    },
    material_requirements: materialRequirements,
    source_brief: sourceBrief,
    import_id: assetContext.import_id,
    feishu_assets: assetContext.assets?.map((asset) => ({
      asset_id: asset.asset_id,
      local_url: asset.local_url,
      context_before: asset.context_before,
      context_after: asset.context_after,
    })) || [],
  };
};

const rewriteWithModelOnly = async (text, styleId = "", importId = "", useImageVision = false) => {
  const sourceText = normalizeIncomingCopyText(text);
  if (!sourceText) {
    return {
      ok: false,
      code: "EMPTY_COPY",
      message: "左侧原文为空，无法改写。请先导入飞书正文或粘贴原文案。",
    };
  }

  const cfg = await modelConfig();
  if (!cfg.apiKey) {
    return {
      ok: false,
      code: "AI_NOT_CONFIGURED",
      message:
        "模型改写未配置 API Key。请在 xianyu-style-demo/.env.local 配置 OPENAI_API_KEY，也可配置 OPENAI_BASE_URL 和 OPENAI_MODEL。当前不会使用本地规则硬改。",
      source: "model",
      model: cfg.model,
    };
  }

  const style = await styleForRewrite(styleId);
  const stylePrompt = stylePromptForRewrite(style);
  const assetContext = await loadImportAssetContext(importId);
  const assetPrompt = assetContextPrompt(assetContext);
  const sourceBrief = extractSourceBrief(sourceText, assetContext);
  const sourceBriefText = sourceBriefPrompt(sourceBrief);
  const visionAssetParts = useImageVision ? await visionPartsForAssets(assetContext.assets || []) : [];

  const buildUserMessage = (userPrompt, withVision = true) => {
    if (!withVision || !visionAssetParts.length) return userPrompt;
    return [{ type: "text", text: userPrompt }, ...visionAssetParts];
  };

  const fetchChatCompletion = async (requestBody) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), MODEL_REWRITE_TIMEOUT_MS);
    try {
      return await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });
    } catch (error) {
      if (error?.name === "AbortError") {
        const timeoutError = new Error(`模型接口超过 ${Math.round(MODEL_REWRITE_TIMEOUT_MS / 1000)} 秒未返回。`);
        timeoutError.code = "AI_TIMEOUT";
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  };

  const requestModelRewrite = async (userPrompt, temperature = 0.55, withVision = true, mode = "script_only") => {
    const systemContent = mode === "script_only"
      ? `${qian17ScriptOnlyPrompt}\n\nActive style config:\n${stylePrompt}`
      : `${qian17ModelPrompt}\n\n${semanticLayoutContractForRewrite}\n\n${assetAcquisitionContractForRewrite}\n\nActive style config:\n${stylePrompt}`;
    let requestBody = {
      model: cfg.model,
      messages: [
        { role: "system", content: systemContent },
        { role: "user", content: buildUserMessage(userPrompt, withVision) },
      ],
      temperature,
    };
    const serviceTier = String(cfg.serviceTier || (isCodexManagerBaseUrl(cfg) ? "fast" : "")).trim();
    const reasoningEffort = String(cfg.reasoningEffort || (isCodexManagerBaseUrl(cfg) ? "low" : "")).trim();
    if (serviceTier) requestBody.service_tier = serviceTier;
    if (reasoningEffort) requestBody.reasoning_effort = reasoningEffort;
    if (Number.isFinite(cfg.maxTokens) && cfg.maxTokens > 0) requestBody.max_tokens = Math.floor(cfg.maxTokens);
    if (mode !== "script_only" && shouldUseJsonResponseFormat(cfg)) {
      requestBody.response_format = { type: "json_object" };
    }

    let modelResponse;
    let payload;
    try {
      modelResponse = await fetchChatCompletion(requestBody);
      payload = await modelResponse.json().catch(() => ({}));
      if (!modelResponse.ok && /response_format|json_object/i.test(payload.error?.message || "")) {
        const { response_format: _responseFormat, ...fallbackBody } = requestBody;
        requestBody = fallbackBody;
        modelResponse = await fetchChatCompletion(requestBody);
        payload = await modelResponse.json().catch(() => ({}));
      }
    } catch (error) {
      return {
        ok: false,
        code: error?.code || "AI_REQUEST_EXCEPTION",
        message: error instanceof Error ? error.message : "模型接口请求异常。",
      };
    }

    if (!modelResponse.ok && withVision && visionAssetParts.length) {
      return requestModelRewrite(userPrompt, temperature, false);
    }

    if (!modelResponse.ok) {
      return {
        ok: false,
        code: "AI_REQUEST_FAILED",
        message: payload.error?.message || `模型接口请求失败：HTTP ${modelResponse.status}`,
      };
    }

    const modelText = payload.choices?.[0]?.message?.content?.trim();
    if (!modelText) {
      return { ok: false, code: "AI_EMPTY_RESPONSE", message: "模型没有返回改写文案。" };
    }
    return { ok: true, text: modelText };
  };

  const userPrompt = `请先使用“关键信息提取结果”，再按钱十七前 10 期风格重组一条短视频口播正文。

关键约束：
- 只基于关键信息提取结果、原文和已导入图片上下文，不编收益、成交、案例、数据。
- 不要按原文原来的小标题顺序机械改写；要把提取到的事实重组为钱十七式结构。
- 推荐结构：开头数据钩子 -> 身份句 -> 这期分三/四部分 -> 第一讲项目本质和排雷 -> 第二讲需求和资源 -> 第三讲流量、开店、自动发货 -> 第四讲网盘拉新和风险 -> 新手执行清单 -> 资料 CTA。
- 必须保留关键信息里的：平台数据、实际价格、手机数据恢复/聊天记录恢复、资源清单、网盘拉新、开店包装、选品、自动发货、CTA。
- 可以改变顺序和表达，但不能新增关键信息里没有的动作、案例、收益机制。
- 若需要画面素材，把 [插图：...] 直接插在口播句子后面；操作路径用公开网页截图序列替代，不要输出录屏。
- 若使用飞书图片，在插图说明里写清楚它证明什么；不相关图片不要硬塞。
- 不要输出 JSON、Markdown、标题、列表或解释，只输出口播正文自然段。

风格配置摘要：
${stylePrompt}

关键信息提取结果：
${sourceBriefText}

飞书图片原始上下文：
${assetPrompt}

完整原文（只作为核对，不要照原结构机械复述）：
${sourceText}`;

  let modelResult = await requestModelRewrite(userPrompt, 0.45, true, "script_only");
  if (!modelResult.ok) {
    if (modelResult.code === "AI_TIMEOUT") {
      return fallbackRewriteResult({
        sourceText,
        cfg,
        style,
        assetContext,
        code: "AI_TIMEOUT_FALLBACK",
        message: `${modelResult.message} 已先按原文生成结构化素材任务，避免页面卡死；你可以稍后再次点击模型改写。`,
      });
    }
    return {
      ok: false,
      code: modelResult.code,
      message: modelResult.message,
      source: "model",
      model: cfg.model,
    };
  }

  let structured = null;
  let firstScript = cleanupRewriteScript(String(extractJsonObject(modelResult.text)?.script || modelResult.text).trim());
  let issues = rewriteQualityIssues(firstScript);
  let qualityWarning = "";
  if (issues.length && shouldAutoRepairRewrite(cfg)) {
    const previousStructured = structured;
    const previousScript = firstScript;
    const previousIssues = issues;
    const repairPrompt = `上一次改写不合格，问题如下：
${issues.map((issue) => `- ${issue}`).join("\n")}

请重新改写。必须严格遵守：
${rewriteQualityRules}

风格卡：
${qian17StyleCardForRewrite}

项目拆解骨架：
${qian17ReferenceBlueprintForRewrite}

只输出可以直接配音的自然口播正文，不要 JSON，不要 Markdown，不要方括号标题；必须用自然口播句说出分段，例如“先说...”“接下来...”“最后...”。

原文：
${sourceText}`;
    modelResult = await requestModelRewrite(repairPrompt, 0.4, true, "script_only");
    if (!modelResult.ok) {
      structured = previousStructured;
      firstScript = previousScript;
      issues = previousIssues;
      qualityWarning = `模型已完成初稿，但二次风格修复未完成：${modelResult.message}`;
    } else {
      structured = null;
      firstScript = cleanupRewriteScript(String(extractJsonObject(modelResult.text)?.script || modelResult.text).trim());
      issues = rewriteQualityIssues(firstScript);
    }
  }

  if (issues.length) {
    qualityWarning = qualityWarning || `模型改写仍需人工审一眼：${issues.join("；")}`;
  }

  const rawScript = firstScript;
  const segments = normalizeRewriteSegmentsForVideo(structured?.segments, rawScript);
  const script = scriptWithSectionTitles(segments, rawScript);
  const materialRequirements = buildMaterialRequirements(segments);
  const persisted = await persistRewrite({ sourceText, script, segments, materialRequirements, model: cfg.model, style, assetContext, sourceBrief });

  return {
    ok: true,
    text: script,
    paragraphCount: splitText(script).length,
    segments,
    rewrite_id: persisted.rewriteId,
    paths: {
      rewrite_root: persisted.rewriteRoot,
      source_brief: resolve(persisted.rewriteRoot, "source_brief.json"),
      rewrite_segments: resolve(persisted.rewriteRoot, "rewrite_segments.json"),
      material_requirements: resolve(persisted.rewriteRoot, "material_requirements.json"),
      rewritten_script: resolve(persisted.rewriteRoot, "rewritten_script.txt"),
      voice_script: resolve(persisted.rewriteRoot, "voice_script.txt"),
      import_asset_context: resolve(persisted.rewriteRoot, "import_asset_context.json"),
    },
    material_requirements: materialRequirements,
    source_brief: sourceBrief,
    import_id: assetContext.import_id,
    feishu_assets: assetContext.assets?.map((asset) => ({
      asset_id: asset.asset_id,
      local_url: asset.local_url,
      context_before: asset.context_before,
      context_after: asset.context_after,
    })) || [],
    source: "model",
    model: cfg.model,
    style_id: style.id,
    style_name: style.name,
    message: qualityWarning,
    quality_warnings: issues,
  };
};

const testAiConfig = async () => {
  const cfg = await modelConfig();
  if (!cfg.apiKey) {
    return {
      ok: false,
      code: "AI_NOT_CONFIGURED",
      message: "未检测到 OPENAI_API_KEY。请在价格/API 配置页填写 API Key 并保存。",
      source: "model",
      model: cfg.model,
    };
  }

  const modelResponse = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: "system", content: "你只用于连通性测试。" },
        { role: "user", content: "回复两个字：正常" },
      ],
      temperature: 0,
      max_tokens: 16,
    }),
  });

  const payload = await modelResponse.json().catch(() => ({}));
  if (!modelResponse.ok) {
    return {
      ok: false,
      code: "AI_REQUEST_FAILED",
      message: payload.error?.message || `模型接口请求失败：HTTP ${modelResponse.status}`,
      source: "model",
      model: cfg.model,
    };
  }

  const sample = payload.choices?.[0]?.message?.content?.trim() || "";
  return {
    ok: true,
    source: "model",
    model: cfg.model,
    sampleLength: sample.length,
  };
};

const downloadImages = async (images, importId) => {
  const assetDir = resolve(importsRoot, importId, "assets");
  await mkdir(assetDir, { recursive: true });
  const assets = [];

  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    const assetId = `asset_${String(index + 1).padStart(3, "0")}`;
    try {
      const response = await fetch(image.url);
      if (!response.ok) {
        assets.push({
          asset_id: assetId,
          source_url: image.url,
          alt: image.alt,
          download_status: "failed",
          error: `HTTP ${response.status}`,
        });
        continue;
      }
      const contentType = response.headers.get("content-type") || "image/jpeg";
      const bytes = Buffer.from(await response.arrayBuffer());
      const sha1 = createHash("sha1").update(bytes).digest("hex");
      const ext = extFromContentType(contentType);
      const fileName = `${assetId}_${sha1.slice(0, 10)}${ext}`;
      const filePath = resolve(assetDir, fileName);
      await writeFile(filePath, bytes);
      assets.push({
        asset_id: assetId,
        source_url: image.url,
        alt: image.alt,
        file: filePath,
        local_url: `/imports/${importId}/assets/${fileName}`,
        mime: contentType,
        size: bytes.length,
        sha1,
        download_status: "downloaded",
      });
    } catch (error) {
      assets.push({
        asset_id: assetId,
        source_url: image.url,
        alt: image.alt,
        download_status: "failed",
        error: error instanceof Error ? error.message : "download failed",
      });
    }
  }

  return assets;
};

const persistImport = async ({ docUrl, title, text, content, finalUrl, source }) => {
  const importId = `feishu_${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
  const importRoot = resolve(importsRoot, importId);
  await mkdir(importRoot, { recursive: true });
  const images = extractMarkdownImages(content);
  const assets = await downloadImages(images, importId);
  const segments = buildSegments(text);
  const manifest = {
    import_id: importId,
    source: {
      type: "feishu",
      url: docUrl,
      final_url: finalUrl || docUrl,
      title,
      reader: source,
    },
    stats: {
      segment_count: segments.length,
      image_count: images.length,
      downloaded_count: assets.filter((asset) => asset.download_status === "downloaded").length,
      failed_count: assets.filter((asset) => asset.download_status === "failed").length,
    },
    created_at: new Date().toISOString(),
  };

  await writeFile(resolve(importRoot, "import_manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  await writeFile(resolve(importRoot, "source_snapshot.md"), content, "utf8");
  await writeFile(resolve(importRoot, "normalized_script.txt"), text, "utf8");
  await writeFile(resolve(importRoot, "script_segments.json"), JSON.stringify(segments, null, 2), "utf8");
  await writeFile(resolve(importRoot, "feishu_asset_index.json"), JSON.stringify(assets, null, 2), "utf8");

  return { importId, importRoot, assets, segments, manifest };
};

const extractLarkError = (output) => {
  try {
    const parsed = JSON.parse(String(output || "").trim());
    return parsed.error || parsed;
  } catch {
    return { message: String(output || "").trim() };
  }
};

const fetchFeishuWithLarkCli = async (docUrl) => {
  try {
    const { stdout } = await execFileAsync(
      larkNodeBin,
      [
        larkCliEntry,
        "docs",
        "+fetch",
        "--api-version",
        "v2",
        "--as",
        "user",
        "--doc",
        docUrl,
        "--doc-format",
        "markdown",
        "--format",
        "json",
      ],
      { windowsHide: true, maxBuffer: 20 * 1024 * 1024 },
    );
    const result = parseLarkCliJson(stdout);
    if (!result.ok) {
      return { ok: false, larkError: result.error || result };
    }

    const document = result.data?.document || {};
    const content = document.content || "";
    const text = normalizeDocText(content);
    if (!text) {
      return {
        ok: false,
        code: "NO_READABLE_TEXT",
        message: "飞书 API 已返回文档，但没有解析到正文。",
        lark: result,
      };
    }
    const title = document.title || splitText(text)[0] || "飞书文档";
    const persisted = await persistImport({
      docUrl,
      title,
      text,
      content,
      finalUrl: docUrl,
      source: "lark-cli",
    });

    return {
      ok: true,
      title,
      finalUrl: docUrl,
      text,
      paragraphCount: text.split(/\n+/).filter(Boolean).length,
      source: "lark-cli",
      import_id: persisted.importId,
      paths: {
        import_root: persisted.importRoot,
        import_manifest: resolve(persisted.importRoot, "import_manifest.json"),
        script_segments: resolve(persisted.importRoot, "script_segments.json"),
        feishu_asset_index: resolve(persisted.importRoot, "feishu_asset_index.json"),
        normalized_script: resolve(persisted.importRoot, "normalized_script.txt"),
      },
      stats: persisted.manifest.stats,
      assets: persisted.assets.map((asset) => ({
        asset_id: asset.asset_id,
        local_url: asset.local_url,
        mime: asset.mime,
        size: asset.size,
        sha1: asset.sha1,
        download_status: asset.download_status,
        alt: asset.alt,
      })),
      segments: persisted.segments.slice(0, 12).map((segment) => ({
        segment_id: segment.segment_id,
        order: segment.order,
        text_preview: segment.raw_text.slice(0, 120),
        status: segment.status,
      })),
    };
  } catch (error) {
    const larkError = extractLarkError(`${error.stdout || ""}${error.stderr || ""}`);
    return {
      ok: false,
      larkError,
      message: larkError.message || error.message || "lark-cli 读取飞书失败。",
    };
  }
};

const larkErrorToResponse = (larkError) => {
  const missing = larkError?.missing_scopes || [];
  if (larkError?.subtype === "missing_scope" || missing.length) {
    return {
      ok: false,
      code: "AUTH_REQUIRED",
      message: `飞书授权缺少 scope：${missing.join(" ") || "unknown"}。请完成飞书授权后再读取。`,
      missing_scopes: missing,
      auth_hint: larkError.hint,
    };
  }

  return {
    ok: false,
    code: "LARK_CLI_FAILED",
    message: larkError?.message || "lark-cli 读取飞书失败。",
    lark_error: larkError,
  };
};

const importFeishu = async (url) => {
  const parsed = new URL(url);
  if (!/^https?:$/.test(parsed.protocol)) {
    return { ok: false, code: "INVALID_URL", message: "只支持 http/https 飞书链接。" };
  }

  const larkResult = await fetchFeishuWithLarkCli(parsed.href);
  if (larkResult.ok) {
    return larkResult;
  }
  if (larkResult.larkError) {
    const response = larkErrorToResponse(larkResult.larkError);
    if (response.code !== "LARK_CLI_FAILED") {
      return response;
    }
    return response;
  }

  const result = await fetch(parsed, {
    redirect: "follow",
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125 Safari/537.36",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
  });
  const html = await result.text();
  const finalUrl = result.url || parsed.href;

  if (/accounts\.feishu\.cn|accounts\.larksuite\.com/i.test(finalUrl) || /suite-passport|login_redirect/i.test(html)) {
    return {
      ok: false,
      code: "AUTH_REQUIRED",
      finalUrl,
      message:
        "飞书要求登录或授权，本地后端暂时拿不到正文。需要接入 lark-cli/飞书 API 授权后才能自动抽取正文和内嵌图片。",
    };
  }

  const title =
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() || "飞书文档";
  const text = htmlToReadableText(html);

  if (!text || text.length < 40) {
    return {
      ok: false,
      code: "NO_READABLE_TEXT",
      finalUrl,
      message: "已访问链接，但没有解析到足够正文内容。可能是权限、动态渲染或文档格式限制。",
    };
  }

  return {
    ok: true,
    title: decodeEntities(title),
    finalUrl,
    text,
    paragraphCount: text.split(/\n+/).filter(Boolean).length,
  };
};

const draftMaterialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(draft.materials || {}).filter(([, value]) => Array.isArray(value)));

const buildMaterialMap = (draft = {}, map = new Map()) => {
  for (const [kind, list] of Object.entries(draftMaterialArrays(draft))) {
    for (const material of list) {
      if (material?.id) map.set(material.id, { kind, material });
      if (material?.draft && typeof material.draft === "object") buildMaterialMap(material.draft, map);
    }
  }
  return map;
};

const secondsFromUs = (value) => Number((Number(value || 0) / 1_000_000).toFixed(3));

const parseTextMaterialForPreview = (material = {}) => {
  const fallback = material.base_content || material.text || material.content || material.recognize_text || "";
  try {
    const parsed = JSON.parse(material.content || "{}");
    return {
      text: String(parsed.text ?? fallback ?? ""),
      styles: Array.isArray(parsed.styles) ? parsed.styles : [],
    };
  } catch {
    return {
      text: String(fallback ?? ""),
      styles: [],
    };
  }
};

const latestDraftPreviewName = async () => {
  const entries = await readdir(jianyingDraftRoot, { withFileTypes: true });
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const draftDir = join(jianyingDraftRoot, entry.name);
    const draftPath = join(draftDir, "draft_content.json");
    if (!existsSync(draftPath)) continue;
    const info = await stat(draftPath);
    candidates.push({ name: entry.name, mtimeMs: info.mtimeMs });
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0]?.name || "";
};

const resolveDraftPreviewDir = async (draftName) => {
  const name = safeFilePart(draftName || (await latestDraftPreviewName()), "");
  if (!name) throw new Error("没有找到可预览的剪映草稿。");
  const draftDir = normalize(resolve(join(jianyingDraftRoot, name)));
  if (!isPathInside(draftDir, jianyingDraftRoot)) throw new Error("草稿路径越界。");
  if (!existsSync(join(draftDir, "draft_content.json"))) throw new Error(`草稿不存在或缺少 draft_content.json: ${name}`);
  return { name, draftDir };
};

const buildDraftPreview = async (draftName) => {
  const { name, draftDir } = await resolveDraftPreviewDir(draftName);
  const draftPath = join(draftDir, "draft_content.json");
  const metaPath = join(draftDir, "draft_meta_info.json");
  const manifestPath = join(draftDir, "agent_storyboard_draft_manifest.json");
  const validationPath = join(draftDir, "agent_storyboard_draft_validation.json");
  const draft = await readJsonFile(draftPath, null);
  if (!draft) throw new Error(`无法读取草稿 JSON: ${draftPath}`);
  const meta = await readJsonFile(metaPath, {});
  const manifest = await readJsonFile(manifestPath, null);
  const validation = await readJsonFile(validationPath, null);
  const materialMap = buildMaterialMap(draft);
  const tracks = [];
  const textSegments = [];
  const allSegments = [];

  for (const [trackIndex, track] of (draft.tracks || []).entries()) {
    const segments = [];
    for (const [segmentIndex, segment] of (track.segments || []).entries()) {
      const materialRecord = materialMap.get(segment.material_id || "");
      const material = materialRecord?.material || null;
      const textPayload = track.type === "text" ? parseTextMaterialForPreview(material || {}) : { text: "", styles: [] };
      const startUs = Number(segment.target_timerange?.start || 0);
      const durationUs = Number(segment.target_timerange?.duration || 0);
      const clip = segment.clip || {};
      const item = {
        id: segment.id || "",
        track_index: trackIndex,
        segment_index: segmentIndex,
        track_type: track.type || "unknown",
        track_name: track.name || "",
        material_id: segment.material_id || "",
        material_kind: materialRecord?.kind || "",
        start: secondsFromUs(startUs),
        duration: secondsFromUs(durationUs),
        end: secondsFromUs(startUs + durationUs),
        render_index: Number(segment.render_index || 0),
        track_render_index: Number(segment.track_render_index || 0),
        visible: segment.visible !== false,
        text: textPayload.text,
        text_color: material?.text_color || "#ffffff",
        font_size: Number(material?.font_size || material?.text_size || 28),
        alignment: material?.alignment ?? null,
        clip: {
          alpha: Number(clip.alpha ?? 1),
          rotation: Number(clip.rotation || 0),
          scale_x: Number(clip.scale?.x ?? 1),
          scale_y: Number(clip.scale?.y ?? clip.scale?.x ?? 1),
          x: Number(clip.transform?.x || 0),
          y: Number(clip.transform?.y || 0),
        },
      };
      segments.push(item);
      allSegments.push(item);
      if (track.type === "text" && item.text) textSegments.push(item);
    }
    tracks.push({
      index: trackIndex,
      id: track.id || "",
      name: track.name || "",
      type: track.type || "unknown",
      segment_count: segments.length,
      segments,
    });
  }

  const scenes = (manifest?.scenes || []).map((scene) => ({
    scene_id: scene.scene_id || "",
    template_id: scene.template_id || "",
    template_name: scene.template_name || "",
    start: Number(scene.target_start_seconds ?? scene.planner_start_seconds ?? 0),
    duration: Number(scene.target_duration_seconds ?? scene.planner_duration_seconds ?? 0),
    end: Number((Number(scene.target_start_seconds ?? 0) + Number(scene.target_duration_seconds ?? 0)).toFixed(3)),
    duration_action: scene.duration_action || "",
    placeholder_needed: Boolean(scene.placeholder_needed),
    requires_manual_review: Boolean(scene.requires_manual_review),
    replacements: (scene.text_replacements || []).map((item) => ({
      slot_id: item.slot_id || "",
      text: item.replacement_text || "",
      reason: item.reason || "",
      placeholder: Boolean(item.placeholder_marker),
    })),
  }));

  const templateCounts = new Map();
  for (const scene of scenes) templateCounts.set(scene.template_id, (templateCounts.get(scene.template_id) || 0) + 1);
  const trackCounts = {};
  for (const track of tracks) trackCounts[track.type] = (trackCounts[track.type] || 0) + 1;

  return {
    ok: true,
    draft_name: name,
    draft_root: draftDir,
    draft_path: draftPath,
    meta: {
      draft_name: meta.draft_name || name,
      duration: secondsFromUs(draft.duration),
      canvas: {
        width: draft.canvas_config?.width || 1920,
        height: draft.canvas_config?.height || 1080,
        ratio: draft.canvas_config?.ratio || "16:9",
      },
    },
    summary: {
      track_count: tracks.length,
      track_count_by_type: trackCounts,
      segment_count: allSegments.length,
      text_segment_count: textSegments.length,
      scene_count: scenes.length,
      template_count: templateCounts.size,
      template_usage: [...templateCounts.entries()].sort((a, b) => b[1] - a[1]).map(([template_id, count]) => ({ template_id, count })),
      validation_ok: validation?.ok ?? null,
      manifest_ok: manifest?.ok ?? null,
    },
    scenes,
    tracks,
    text_segments: textSegments,
    validation,
  };
};

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://localhost:${port}`);

  if (url.pathname === "/api/workbench-config") {
    if (request.method === "GET") {
      sendJson(response, 200, await publicWorkbenchConfig());
      return;
    }

    if (request.method === "POST") {
      try {
        const payload = await readRequestJson(request);
        sendJson(response, 200, await saveWorkbenchConfig(payload));
      } catch (error) {
        sendJson(response, 400, {
          ok: false,
          code: "CONFIG_SAVE_FAILED",
          message: error instanceof Error ? error.message : "配置保存失败。",
        });
      }
      return;
    }

    sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." });
    return;
  }

  if (url.pathname === "/api/style-library") {
    if (request.method === "GET") {
      sendJson(response, 200, await loadStyleLibrary());
      return;
    }

    if (request.method === "POST") {
      try {
        const payload = await readRequestJson(request);
        sendJson(response, 200, await saveStyleLibrary(payload));
      } catch (error) {
        sendJson(response, 400, {
          ok: false,
          code: "STYLE_SAVE_FAILED",
          message: error instanceof Error ? error.message : "风格保存失败。",
        });
      }
      return;
    }

    sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." });
    return;
  }

  if (url.pathname === "/api/import-feishu") {
    const target = url.searchParams.get("url") || "";
    if (!target.trim()) {
      sendJson(response, 400, { ok: false, code: "MISSING_URL", message: "缺少飞书链接。" });
      return;
    }

    try {
      sendJson(response, 200, await importFeishu(target));
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "IMPORT_FAILED",
        message: error instanceof Error ? error.message : "飞书读取失败。",
      });
    }
    return;
  }

  if (url.pathname === "/api/test-ai-config") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    try {
      sendJson(response, 200, await testAiConfig());
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "AI_TEST_FAILED",
        message: error instanceof Error ? error.message : "模型连接测试失败。",
        source: "model",
      });
    }
    return;
  }

  if (url.pathname === "/api/jianying-presets") {
    if (request.method === "GET") {
      const refresh = url.searchParams.get("refresh") === "1";
      const catalog = refresh || !existsSync(jianyingCatalogFile)
        ? await buildJianyingPresetCatalog({ root: presetRoot(), output: jianyingCatalogFile })
        : await readJsonFile(jianyingCatalogFile, null);
      sendJson(response, 200, catalog?.ok ? catalog : await buildJianyingPresetCatalog({ root: presetRoot(), output: jianyingCatalogFile }));
      return;
    }

    if (request.method === "POST") {
      try {
        sendJson(response, 200, await buildJianyingPresetCatalog({ root: presetRoot(), output: jianyingCatalogFile }));
      } catch (error) {
        sendJson(response, 200, {
          ok: false,
          code: "JIANYING_CATALOG_FAILED",
          message: error instanceof Error ? error.message : "剪映预设索引失败。",
        });
      }
      return;
    }

    sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET or POST." });
    return;
  }

  if (url.pathname === "/api/plan-jianying-storyboard") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    try {
      const payload = await readRequestJson(request);
      sendJson(
        response,
        200,
        await buildJianyingStoryboard({
          rewriteRoot: payload.rewrite_root || payload.rewriteRoot || "",
          catalogPath: jianyingCatalogFile,
          maxDuration: Number(payload.max_duration || payload.maxDuration || 30),
        }),
      );
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "JIANYING_STORYBOARD_FAILED",
        message: error instanceof Error ? error.message : "剪映分镜生成失败。",
      });
    }
    return;
  }

  if (url.pathname === "/api/check-jianying-storyboard") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    try {
      const payload = await readRequestJson(request);
      const storyboardPath = payload.storyboard || payload.storyboard_path || "";
      sendJson(response, 200, await checkJianyingStoryboard(storyboardPath));
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "JIANYING_STORYBOARD_CHECK_FAILED",
        message: error instanceof Error ? error.message : "剪映分镜检查失败。",
      });
    }
    return;
  }

  if (url.pathname === "/api/generate-jianying-draft") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    try {
      const payload = await readRequestJson(request);
      sendJson(
        response,
        200,
        await generateJianyingDraftPackage({
          storyboardPath: payload.storyboard || payload.storyboard_path || "",
          catalogPath: jianyingCatalogFile,
          outputRoot: jianyingDraftRoot,
        }),
      );
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "JIANYING_DRAFT_FAILED",
        message: error instanceof Error ? error.message : "剪映草稿包生成失败。",
      });
    }
    return;
  }

  if (url.pathname === "/api/draft-preview") {
    if (request.method !== "GET") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET." });
      return;
    }

    try {
      sendJson(response, 200, await buildDraftPreview(url.searchParams.get("draft") || ""));
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "DRAFT_PREVIEW_FAILED",
        message: error instanceof Error ? error.message : "草稿预览读取失败。",
      });
    }
    return;
  }

  if (url.pathname === "/api/rewrite-copy") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      (async () => {
        const payload = body ? JSON.parse(body) : {};
        sendJson(
          response,
          200,
          await rewriteWithModelOnly(
            payload.text || "",
            payload.style || payload.style_id || "",
            payload.import_id || payload.importId || "",
            Boolean(payload.use_image_vision),
          ),
        );
      })().catch((error) => {
        sendJson(response, 400, {
          ok: false,
          code: body ? "BAD_JSON_OR_AI_ERROR" : "AI_ERROR",
          message: error instanceof Error ? error.message : "模型改写失败。",
        });
      });
    });
    return;
  }

  if (url.pathname === "/api/latest-rewrite") {
    if (request.method !== "GET") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET." });
      return;
    }

    const snapshot = await latestRewriteSnapshot();
    if (!snapshot) {
      sendJson(response, 200, { ok: false, code: "NO_REWRITE", message: "还没有改写记录。" });
      return;
    }
    sendJson(response, 200, { ok: true, ...snapshot });
    return;
  }

  if (url.pathname === "/api/upload-material") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    try {
      sendJson(response, 200, await uploadMaterialForTask(request, url));
    } catch (error) {
      sendJson(response, 200, {
        ok: false,
        code: "MATERIAL_UPLOAD_FAILED",
        message: error instanceof Error ? error.message : "素材上传失败。",
      });
    }
    return;
  }

  if (url.pathname === "/api/chrome-capture-request") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    sendJson(response, 200, await createChromeCaptureRequest());
    return;
  }

  if (url.pathname === "/api/run-local-capture") {
    if (request.method !== "POST") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use POST." });
      return;
    }

    sendJson(response, 200, await runLocalBrowserCapture());
    return;
  }

  if (url.pathname === "/api/chrome-capture-status") {
    if (request.method !== "GET") {
      sendJson(response, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "Use GET." });
      return;
    }

    sendJson(response, 200, await readJsonFile(chromeCaptureStatusFile, { state: "idle" }));
    return;
  }

  if (url.pathname.startsWith("/imports/")) {
    const rel = decodeURIComponent(url.pathname.replace(/^\/imports\//, ""));
    const file = normalize(resolve(join(importsRoot, rel)));
    if (!isPathInside(file, importsRoot) || !existsSync(file)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": mime[extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(file).pipe(response);
    return;
  }

  if (url.pathname.startsWith("/captures/")) {
    const rel = decodeURIComponent(url.pathname.replace(/^\/captures\//, ""));
    const file = normalize(resolve(join(localCaptureRoot, rel)));
    if (!isPathInside(file, localCaptureRoot) || !existsSync(file)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": mime[extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(file).pipe(response);
    return;
  }

  if (url.pathname.startsWith("/rewrite-assets/")) {
    const rel = decodeURIComponent(url.pathname.replace(/^\/rewrite-assets\//, ""));
    const file = normalize(resolve(join(rewritesRoot, rel)));
    if (!isPathInside(file, rewritesRoot) || !existsSync(file)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": mime[extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(file).pipe(response);
    return;
  }

  if (url.pathname.startsWith("/jianying-presets/")) {
    const base = presetRoot();
    const rel = decodeURIComponent(url.pathname.replace(/^\/jianying-presets\//, ""));
    const file = normalize(resolve(join(base, rel)));
    if (!isPathInside(file, base) || !existsSync(file)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": mime[extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(file).pipe(response);
    return;
  }

  if (url.pathname.startsWith("/jianying-drafts/")) {
    const rel = decodeURIComponent(url.pathname.replace(/^\/jianying-drafts\//, ""));
    const file = normalize(resolve(join(jianyingDraftRoot, rel)));
    if (!isPathInside(file, jianyingDraftRoot) || !existsSync(file)) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "content-type": mime[extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    createReadStream(file).pipe(response);
    return;
  }

  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const file = normalize(resolve(join(root, requested)));

  if (!isPathInside(file, root) || !existsSync(file)) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  response.writeHead(200, {
    "content-type": mime[extname(file)] || "application/octet-stream",
    "cache-control": "no-store",
  });
  createReadStream(file).pipe(response);
});

server.listen(port, () => {
  console.log(`Qian17 workbench UI: http://localhost:${port}`);
});
