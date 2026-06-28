import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  formatScriptTimelineContractError,
  validateScriptTimelineContract,
} from "./jianying-script-contract.mjs";
import { checkBigTextQuality, repairBigTextPhrase } from "./jianying-bigtext-quality.mjs";
import {
  NUMBER_TEMPLATE_REQUIREMENT,
  summarizeNumberTemplateRequirement as summarizeNumberTemplateRequirementFromEvidence,
} from "./jianying-number-template-capacity.mjs";
import {
  readVisualEvidenceGateRows,
  visualEvidenceGateBlocksAnyUse,
  visualEvidenceGateReasonsForUse,
  visualEvidenceGateSummary,
} from "./jianying-template-visual-evidence-gates.mjs";

const DEFAULT_REWRITE_ROOT = resolve("workbench_rewrites", "rewrite_20260619095658");
const DEFAULT_TTS_TIMELINE = join(DEFAULT_REWRITE_ROOT, "tts_current", "\u6587\u6848", "timeline.json");
const DEFAULT_TEMPLATE_CATALOG = resolve("jianying_template_catalog.json");
const DEFAULT_TEMPLATE_ACCEPTANCE = resolve("jianying_template_acceptance.json");
const DEFAULT_BIGTEXT_CONTRACTS = resolve("jianying_bigtext_contracts.json");
const DEFAULT_TEMPLATE_STABILITY = resolve("jianying_template_stability.json");
const DEFAULT_TEMPLATE_BEHAVIOR_CONTRACTS = resolve("jianying_template_behavior_contracts.json");
const DEFAULT_TEMPLATE_VISUAL_FEEDBACK = resolve("jianying_template_visual_feedback.json");
const DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS = resolve("jianying_template_replacement_visual_atlas.json");
const DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES = resolve("jianying_template_slot_adjustment_rules.json");
const DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES = resolve("jianying_template_visual_evidence_gates.json");
const DEFAULT_SEMANTIC_TEMPLATE_POOL = [
  "mb1",
  "mb2",
  "mb6",
  "mb7",
  "mb10",
  "mb11",
  "mb14",
  "mb16",
  "mb17",
  "mb18",
  "mb20",
  "mb24",
  "mb25",
  "mb26",
  "mb30",
  "mb33",
];
const MIN_FULL_VIDEO_UNIQUE_TEMPLATES = 12;
const MAX_FULL_VIDEO_TEMPLATE_USAGE_RATIO = 0.18;
const SEMANTIC_SCREEN_TARGET_SECONDS = 3.2;
const NUMBER_SCREEN_TARGET_SECONDS = 2.4;
const AUTO_STABILITY_GRADES = new Set(["stable_core", "limited_short_only"]);

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readCsvOption = (name, fallback = []) => {
  const raw = readOption(name, "");
  const values = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return values.length ? values : fallback;
};

const hasFlag = (name) => args.includes(`--${name}`);

const pad = (value) => String(value).padStart(2, "0");

const stamp = () => {
  const date = new Date();
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

const writeJson = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

const asArray = (value) => (Array.isArray(value) ? value : value ? [value] : []);

const latestSemanticBeatsPath = async (rewriteRoot) => {
  if (!existsSync(rewriteRoot)) return "";
  const entries = await readdir(rewriteRoot, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("semantic_beats_"))
    .map((entry) => join(rewriteRoot, entry.name, "semantic_beats.json"))
    .filter((file) => existsSync(file))
    .sort();
  return candidates.at(-1) || "";
};

const resolveSemanticBeatsPath = async ({ rewriteRoot, optionValue = "", semanticConservative = false, disabled = false }) => {
  if (disabled) return "";
  const value = String(optionValue || "").trim();
  if (value && value !== "latest") return resolve(value);
  if (value === "latest" || semanticConservative) return latestSemanticBeatsPath(rewriteRoot);
  return "";
};

const stripMeta = (value) =>
  String(value || "")
    .replace(/\[[^\]]{0,260}\]/g, "")
    .replace(/\s+/g, "")
    .trim();

const cleanForScreen = (value) => {
  const decimalToken = "DECIMALPOINT";
  return stripMeta(value)
    .replace(/(\d)\.(\d)/g, `$1${decimalToken}$2`)
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replaceAll(decimalToken, ".")
    .trim();
};

const visualChars = (value) => Array.from(cleanForScreen(value).replace(/\./g, "")).length;

const cleanExactDisplay = (value) =>
  stripMeta(value)
    .replace(/\s+/g, "")
    .replace(/[^\p{L}\p{N}.+%]+/gu, "")
    .trim();

const removeTrailingPartialLatinToken = (value = "", source = "") => {
  const text = cleanForScreen(value);
  const sourceText = cleanForScreen(source);
  const match = text.match(/[A-Za-z]+$/u);
  if (!match || match[0].length >= 3) return text;
  const prefix = text.slice(0, -match[0].length);
  if (!containsCjk(prefix)) return text;
  const escaped = `${prefix}${match[0]}`.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${escaped}[A-Za-z]`, "u").test(sourceText) ? prefix : text;
};

const normalizeNumberValue = (value = "", context = "") => {
  const raw = cleanExactDisplay(value);
  const scoped = cleanForScreen(`${value}${context}`);
  const combined =
    scoped.match(/一单(\d+\.\d+).*?(?:加上?|网盘拉新)(\d+)块/u) ||
    scoped.match(/(\d+\.\d+).*?(?:加上?|网盘拉新)(\d+)块/u);
  if (combined) return `${combined[1]}+${combined[2]}`;
  return raw ? cleanForScreen(raw) : "";
};

const fitNumberValue = (value, max = 5, context = "") => {
  const limit = Math.max(1, Number(max) || 1);
  const normalized = normalizeNumberValue(value, context);
  if (!normalized) return "";
  if (visualChars(normalized) <= limit) return normalized;
  const decimal = normalized.match(/\d+\.\d+/u)?.[0] || "";
  if (decimal && visualChars(decimal) <= limit) return decimal;
  return fitVisualPhrase(normalized, limit);
};

const isNumericValueEmphasisContext = (value = "") =>
  /\d+\.\d+|\d+万|标价|虚价|实际|成交价|价格|一单|收益|会员分成|块|元|人想要|次浏览|浏览/u.test(cleanForScreen(value));

const truncateVisual = (value, max = 8) =>
  Array.from(cleanForScreen(value)).slice(0, Math.max(1, max)).join("");

const splitClauses = (value) =>
  (String(value || "").match(/[^，。！？!?；;：:、]+[，。！？!?；;：:、]?/gu) || [String(value || "")])
    .map((item) => item.trim())
    .filter(Boolean);

const stripLeadWords = (value) =>
  cleanForScreen(value)
    .replace(/^(我是|我们|这个|这里|其实|因为|所以|但是|但|而且|然后|最后|先说|注意|你看|来看|再看)/u, "")
    .trim();

const isFillerPhrase = (value) => {
  const text = cleanForScreen(value);
  if (!text) return true;
  if (/^(这个|这里|其实|因为|所以|但是|而且|然后|最后|先说|来看|你看|注意|说白了|关键是)$/u.test(text)) return true;
  if (/^(去问|问了|问了一下|我去问|我去问了一下)$/u.test(text)) return true;
  return /我去问|问了一下/u.test(text) && visualChars(text) <= 8;
};

const fitVisualPhrase = (value, max = 8) => {
  const limit = Math.max(1, Number(max) || 1);
  const text = stripLeadWords(value) || cleanForScreen(value);
  if (visualChars(text) <= limit) return text;
  const rules = [
    [/而是在闲鱼开一个/u, ["闲鱼开店", "虚拟资料店"]],
    [/聊天记录这种东西/u, ["聊天记录"]],
    [/不是修手机/u, ["不是修手机"]],
    [/重要资料找不到/u, ["资料找不到", "资料丢了", "找不到"]],
    [/时候客户在意|客户在意的/u, ["客户在意", "在意什么"]],
    [/资料能不能找|资料能不能找回来/u, ["资料找回", "能不能找回"]],
    [/不要夸大成百分百/u, ["不要夸大"]],
    [/也不要承诺结果|不要承诺结果/u, ["不承诺结果"]],
    [/资料和工具路径|资料和工具/u, ["资料工具", "工具路径"]],
    [/不是保证包治百病|包治百病/u, ["不保证", "不包治病"]],
    [/原来的做法很简单/u, ["做法简单"]],
    [/平时没人天天用/u, ["平时不用", "没人天天用"]],
    [/不能直接拿别人/u, ["不能直搬", "别拿别人"]],
    [/都是你店铺的问题/u, ["店铺问题"]],
    [/自己可重复发货|可重复发货/u, ["重复发货"]],
    [/日常生活里用得到/u, ["生活用得到"]],
    [/职场里用得到/u, ["职场用得到"]],
    [/线上能提供/u, ["线上服务"]],
    [/放到闲鱼去测/u, ["闲鱼测试"]],
    [/新手一定要记住/u, ["新手记住"]],
    [/随便传一个资料/u, ["别乱传资料"]],
    [/手机应用商店下载闲鱼|下载闲鱼/u, ["下载闲鱼"]],
    [/芝麻信用分高/u, ["芝麻信用"]],
    [/店铺可信/u, ["店铺可信"]],
    [/不要急着上架/u, ["先别上架"]],
    [/店铺包装/u, ["店铺包装"]],
    [/个人资料.*设置好/u, ["资料设置好"]],
    [/为什么重要/u, ["为什么重要"]],
    [/再说开店和包装|开店和包装/u, ["开店包装"]],
    [/线上开店也一样/u, ["线上开店"]],
    [/第一眼觉得/u, ["第一眼信任"]],
    [/客户一眼能看懂/u, ["客户看懂"]],
    [/工具的价值/u, ["工具价值"]],
    [/重复动作省掉/u, ["省掉重复"]],
    [/常见问题/u, ["常见问题"]],
    [/基础信息批量处理/u, ["批量处理"]],
    [/继续测品/u, ["继续测品"]],
    [/实物产品.*成本低/u, ["成本低"]],
    [/效率会高很多/u, ["效率更高"]],
    [/通过网盘打开|网盘打开/u, ["网盘打开"]],
    [/出一单不只是/u, ["不只资料费"]],
    [/通过你的链接注册/u, ["链接注册"]],
    [/30.*会员分成/u, ["会员分成"]],
    [/不承诺每一单/u, ["不承诺收益"]],
    [/不是让你承诺每一/u, ["不承诺收益"]],
    [/不是你能控制/u, ["不能控制"]],
    [/计算器结果26.9/u, ["26.9结果"]],
    [/别只盯着这个数字/u, ["别盯数字"]],
    [/流程能不能闭环/u, ["流程闭环"]],
    [/价格有没有空间/u, ["价格空间"]],
    [/包装有没有信任感/u, ["信任感"]],
    [/网盘链接是不是自己的/u, ["自有链接"]],
    [/不侵权.*才能做/u, ["不侵权"]],
    [/成功包恢复/u, ["别写包恢复"]],
    [/交付什么就写什么/u, ["如实交付"]],
    [/不要直接搬别人的链接/u, ["别搬链接"]],
    [/自动回复可以提高效率/u, ["自动回复"]],
    [/不能替你处理所有售后/u, ["售后要管"]],
    [/虚拟资料不是没有售后/u, ["不是没售后"]],
    [/有需要的兄弟|有需要的朋友|有需要/u, ["有需要", "评论区"]],
    [/想要人数/u, ["想要人数"]],
    [/真实咨询价格/u, ["咨询价格"]],
    [/完善昵称头像简介/u, ["完善资料"]],
    [/闲鱼虚拟资料.*SOP|虚拟资料.*SOP/u, ["资料SOP", "虚拟资料"]],
    [/评论区直接领取|去评论区直接领取/u, ["评论区领取", "评论区"]],
    [/真实成交价/u, ["成交价", "真实成交"]],
    [/我是研究虚拟资料的圣矾|研究虚拟资料/u, ["虚拟资料", "我是圣矾"]],
    [/闲鱼上有个品/u, ["闲鱼上有个品"]],
    [/只给你一套课程|只给一套课程/u, ["只给一套课程", "一套课程"]],
    [/自己去弄|自己操作/u, ["自己操作"]],
    [/四件事/u, ["四件事"]],
    [/项目到底卖什么|到底卖什么/u, ["项目卖什么", "卖什么"]],
    [/需求会急/u, ["需求会急"]],
    [/资源和发货/u, ["资源发货"]],
    [/别把它想复杂/u, ["别想复杂", "不复杂"]],
    [/不是让你去卖手机|不是卖手机/u, ["不是卖手机"]],
    [/不是让你去修手机|不是修手机/u, ["不是修手机"]],
    [/虚拟资料店/u, ["虚拟资料店"]],
    [/解决问题的路径|解决问题路径/u, ["解决路径"]],
    [/资料链接/u, ["资料链接"]],
    [/真实成交价格|真实成交价/u, ["真实成交价"]],
    [/表面价格/u, ["表面价格"]],
    [/不要只看表面([0-9]+(?:\.[0-9]+)?)|表面([0-9]+(?:\.[0-9]+)?)/u, []],
    [/虚价([0-9]+(?:\.[0-9]+)?)/u, []],
    [/适用场景/u, ["适用场景"]],
    [/交付内容/u, ["交付内容"]],
    [/看它到底交付什么|到底交付什么|交付什么就写什么/u, ["交付什么"]],
    [/一单([0-9]+(?:\.[0-9]+)?).*网盘拉新([0-9]+)块/u, []],
    [/长期做/u, ["长期做"]],
    [/资源从哪来/u, ["资源从哪来"]],
    [/客户下单/u, ["客户下单"]],
    [/同行买一份|买一份/u, ["买一份"]],
    [/转存.*网盘|自己的网盘/u, ["转存网盘", "自己网盘"]],
    [/分享链接/u, ["分享链接"]],
    [/选品是核心|选品/u, ["选品核心", "选品"]],
    [/需求急/u, ["需求急"]],
    [/价格低/u, ["价格低"]],
    [/交付快/u, ["交付快"]],
    [/售后少/u, ["售后少"]],
    [/网盘拉新/u, ["网盘拉新", "拉新"]],
    [/新手执行/u, ["新手执行", "新手"]],
    [/数据恢复这类品/u, ["恢复类目", "恢复品类"]],
    [/手机数据恢复/u, ["手机数据恢复", "手机恢复", "恢复"]],
    [/聊天记录恢复/u, ["聊天记录恢复", "聊天恢复", "恢复"]],
    [/数据恢复/u, ["数据恢复", "恢复"]],
    [/圣矾工作室/u, ["圣矾工作室", "圣矾"]],
    [/项目本质/u, ["项目本质", "本质"]],
    [/虚拟类产品|虚拟产品/u, ["虚拟产品", "虚拟"]],
    [/自动发货/u, ["自动发货", "发货"]],
    [/开店流程/u, ["开店流程", "开店"]],
    [/选品/u, ["选品"]],
    [/交付/u, ["交付"]],
    [/隐私|合规|风险/u, ["合规风险", "风险"]],
    [/(\d+(?:\.\d+)?万?人想要)/u, []],
    [/(\d+(?:\.\d+)?万?次?浏览)/u, []],
    [/实际(?:问下来)?(?:是)?([0-9]+(?:\.[0-9]+)?)/u, []],
    [/标价(?:看着才)?([0-9]+(?:\.[0-9]+)?)/u, []],
  ];
  for (const [pattern, fallbacks] of rules) {
    const match = text.match(pattern);
    if (!match) continue;
    const dynamic = match[1]
      ? pattern.source.includes("一单") && match[2]
        ? [`${match[1]}+${match[2]}`, match[1], match[2]]
        : pattern.source.includes("表面")
          ? [`表面${match[1] || match[2]}`, match[1] || match[2]]
          : pattern.source.includes("实际")
        ? [`实际${match[1]}`, match[1]]
        : pattern.source.includes("标价")
          ? [`标价${match[1]}`, match[1]]
          : pattern.source.includes("虚价")
            ? [`虚价${match[1]}`, match[1]]
          : [match[1]]
      : [];
    for (const phrase of [...dynamic, ...fallbacks]) {
      if (phrase && visualChars(phrase) <= limit) return phrase;
    }
  }
  return Array.from(text).slice(0, limit).join("");
};

const semanticPhrases = ({ text = "", segment = {} } = {}) => {
  const source = cleanForScreen(text);
  const phrases = [];
  const add = (value) => {
    const phrase = stripLeadWords(value);
    if (phrase && visualChars(phrase) >= 2 && !isFillerPhrase(phrase)) phrases.push(phrase);
  };

  for (const pattern of [
    /闲鱼上有个品/u,
    /只给你一套课程/u,
    /一套课程/u,
    /自己去弄/u,
    /自己操作/u,
    /四件事/u,
    /项目到底卖什么/u,
    /需求会急/u,
    /资源和发货/u,
    /别把它想复杂/u,
    /不是让你去卖手机/u,
    /不是卖手机/u,
    /不是让你去修手机/u,
    /不是修手机/u,
    /虚拟资料店/u,
    /解决问题的路径/u,
    /解决路径/u,
    /资料链接/u,
    /真实成交价格/u,
    /真实成交价/u,
    /表面价格/u,
    /虚价[0-9]+(?:\.[0-9]+)?/u,
    /适用场景/u,
    /交付内容/u,
    /长期做/u,
    /资源从哪来/u,
    /客户下单/u,
    /同行买一份/u,
    /买一份/u,
    /转存到自己的网盘/u,
    /自己的网盘/u,
    /分享链接/u,
    /选品是核心/u,
    /选品/u,
    /需求急/u,
    /价格低/u,
    /交付快/u,
    /售后少/u,
    /标价(?:看着才)?[0-9]+(?:\.[0-9]+)?/u,
    /实际(?:问下来)?(?:是)?[0-9]+(?:\.[0-9]+)?/u,
    /\d+(?:\.\d+)?万?人想要/u,
    /\d+(?:\.\d+)?万?次?浏览/u,
    /手机数据恢复/u,
    /聊天记录恢复/u,
    /数据恢复/u,
    /网盘拉新/u,
    /新手执行/u,
    /自动发货/u,
    /项目本质/u,
    /虚拟类产品/u,
    /虚拟产品/u,
    /开店流程/u,
    /交付流程/u,
    /隐私风险/u,
    /合规边界/u,
    /圣矾工作室/u,
  ]) {
    const match = source.match(pattern);
    if (match) add(match[0]);
  }

  for (const keyword of segment.keywords || []) {
    if (source.includes(cleanForScreen(keyword))) add(keyword);
  }
  if (source.includes(cleanForScreen(segment.highlight_text))) add(segment.highlight_text);
  if (source.includes(cleanForScreen(segment.title))) add(segment.title);
  for (const clause of splitClauses(text)) {
    const cleaned = cleanForScreen(clause);
    if (/[0-9万]|闲鱼|手机|聊天|恢复|课程|操作|项目|需求|资源|发货|网盘|拉新|新手|本质|虚拟|资料|路径|交付|价格|成交|刚需|误删|分手|换手机|取证|合规|风险|选品|利润|店铺|下单|链接/u.test(cleaned)) {
      add(clause);
    }
  }
  return compactVisualPhrases(phrases);
};

const orderedVisualPhrases = ({ text = "", segment = {}, max = 8 } = {}) => {
  const result = [];
  for (const clause of splitClauses(text)) {
    const strong = semanticPhrases({ text: clause, segment });
    if (strong.length) {
      for (const phrase of strong) {
        const fitted = fitVisualPhrase(phrase, max);
        if (!isFillerPhrase(fitted)) result.push(fitted);
      }
      continue;
    }
    const fitted = fitVisualPhrase(clause, max);
    if (visualChars(fitted) >= 2 && !isFillerPhrase(fitted) && !isFillerPhrase(clause)) {
      result.push(fitted);
    }
  }
  return compactVisualPhrases(result);
};

const pickVisualPhrase = ({ text = "", segment = {}, max = 8 } = {}) => {
  const limit = Math.max(1, Number(max) || 8);
  const candidates = semanticPhrases({ text, segment });
  candidates.unshift(stripLeadWords(text) || cleanForScreen(text));
  const scored = uniqueClean(candidates)
    .map((phrase) => {
      const fitted = fitVisualPhrase(phrase, limit);
      const length = visualChars(fitted);
      const hasNumber = /[0-9万]/u.test(fitted);
      const hasKey = /恢复|拉新|发货|选品|交付|本质|虚拟|合规|风险|圣矾|想要|浏览/u.test(fitted);
      return {
        phrase: fitted,
        score: (hasNumber ? 18 : 0) + (hasKey ? 14 : 0) + Math.min(length, limit) - Math.abs(limit - length) * 0.25,
      };
    })
    .filter((item) => item.phrase)
    .sort((a, b) => b.score - a.score);
  return scored[0]?.phrase || fitVisualPhrase(text, limit);
};

const uniqueClean = (items) => {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const value = cleanForScreen(item);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
};

const uniqueRawByClean = (items) => {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const raw = String(item || "").trim();
    const key = cleanForScreen(raw);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(raw);
  }
  return result;
};

const compactVisualPhrases = (items) => {
  const result = [];
  for (const value of uniqueClean(items).filter((item) => !isFillerPhrase(item))) {
    const existingIndex = result.findIndex((item) => item.includes(value) || value.includes(item));
    if (existingIndex < 0) {
      result.push(value);
      continue;
    }
    if (visualChars(value) > visualChars(result[existingIndex])) result[existingIndex] = value;
  }
  return result;
};

const roleFromSegment = (segment = {}) => {
  const role = `${segment.section_role || ""} ${segment.display_role || ""} ${segment.claim_type || ""} ${segment.visual_task || ""} ${segment.template_hint || ""}`.toLowerCase();
  if (role.includes("hook") || role.includes("hero")) return "hook";
  if (role.includes("cta") || role.includes("lead") || role.includes("comment")) return "cta";
  if (role.includes("method") || role.includes("step") || role.includes("teach")) return "step";
  if (role.includes("risk") || role.includes("warning") || role.includes("compliance")) return "risk";
  if (role.includes("proof") || role.includes("claim") || role.includes("demand") || role.includes("evidence")) return "proof";
  return "problem";
};

const roleFromSemanticBeat = (beat = {}, fallbackSegment = {}) => {
  const role = `${beat.role_family || ""} ${beat.editorial_role || ""} ${beat.visual_structure || ""} ${beat.template_need || ""}`.toLowerCase();
  if (/cta|领取|结尾|承接/.test(role)) return "cta";
  if (/risk|warning|boundary|合规|风险|承诺/.test(role)) return "risk";
  if (/proof|demand|price|calculation|revenue|metric|验证|数据/.test(role)) return "proof";
  if (/flow|step|process|setup|execution|method|resource|delivery|traffic|操作|流程|执行/.test(role)) return "step";
  if (/hook|opening|开头/.test(role)) return "hook";
  return roleFromSegment(fallbackSegment);
};

const structureFrom = ({ sceneRole, materialPlan }) => {
  if (materialPlan.status === "placeholder") return "placeholder_image";
  if (materialPlan.status === "matched" && materialPlan.material_role === "proof") return "proof_image";
  if (materialPlan.status === "matched" && materialPlan.material_role !== "decoration") return "single_image";
  if (sceneRole === "step") return "step_text";
  if (sceneRole === "risk") return "risk_text";
  if (sceneRole === "hook") return "hook_title";
  return "text_only";
};

const templateTier = (template, acceptedMap) => {
  if (!template?.readable || template?.auto_use_level === "blocked") return "blocked";
  if (acceptedMap.has(template.id) && template.auto_use_level === "requires_jianying_open_test") {
    return "accepted_with_complex_risk";
  }
  if (acceptedMap.has(template.id)) return "accepted";
  if (template.auto_use_level === "safe_text_audio_candidate") return "file_safe_unopened";
  return "blocked";
};

const tierScore = (tier) =>
  ({
    accepted: 150,
    accepted_with_complex_risk: 110,
    file_safe_unopened: 92,
    blocked: -1000,
  })[tier] ?? 0;

const roleScore = (template, sceneRole) => {
  const roles = new Set(template.roles || []);
  if (sceneRole === "hook" && roles.has("title")) return 40;
  if (sceneRole === "proof" && (roles.has("explanation") || roles.has("caption") || roles.has("multi_text"))) return 35;
  if (sceneRole === "step" && (roles.has("multi_text") || roles.has("explanation") || roles.has("caption"))) return 35;
  if (sceneRole === "risk" && (roles.has("text_effect") || roles.has("emphasis_keyword") || roles.has("caption"))) return 28;
  if (sceneRole === "cta" && (roles.has("emphasis_keyword") || roles.has("title"))) return 28;
  if (roles.has("caption") || roles.has("multi_text")) return 12;
  return 0;
};

const containsCjk = (value) => /[\u3400-\u9fff]/u.test(String(value || ""));

const maxSlotChars = (template, desiredText = "") => {
  const slots = template.text_slots || [];
  const usableSlots = containsCjk(desiredText) ? slots.filter((slot) => slot.slot_kind !== "english_or_code") : slots;
  return Math.max(
    0,
    ...usableSlots.map((slot) => Number(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 0)),
  );
};

const primaryMainSlotCapacity = (bigtextContract = null) => {
  if (!bigtextContract) return 0;
  const slots = (bigtextContract.slot_contracts || []).filter((slot) => slot.allow_cjk_replacement !== false);
  if (!slots.length) return Number(bigtextContract.large_text_policy?.max_main_chars || 0);
  if (bigtextContract.category === "number_emphasis") {
    const numberSlot = slots.find((slot) => slot.contract_role === "number_value");
    return Number(numberSlot?.safe_max_chars || bigtextContract.large_text_policy?.max_main_chars || 0);
  }
  if (bigtextContract.category === "single_char_split") {
    if (bigtextContract.template_id === "mb8") return 3;
    if (bigtextContract.template_id === "mb32") return 1;
    return Number(bigtextContract.large_text_policy?.max_main_chars || 0);
  }
  if (bigtextContract.category === "question_title") {
    const supportSlot = slots.find((slot) => slot.contract_role === "support_text");
    const decorSlot = slots.find((slot) => slot.contract_role === "decor_or_optional_text");
    const splitCapacity = Number(supportSlot?.safe_max_chars || 0) + Number(decorSlot?.safe_max_chars || 0);
    if (splitCapacity) return splitCapacity;
  }
  const primarySlot =
    slots.find((slot) => slot.contract_role === "main_bigtext") ||
    slots.find((slot) => slot.contract_role === "keyword_item") ||
    slots.find((slot) => slot.contract_role === "support_text");
  return Number(primarySlot?.safe_max_chars || bigtextContract.large_text_policy?.max_main_chars || 0);
};

const semanticMainCapacity = (template = {}, bigtextContract = null) =>
  primaryMainSlotCapacity(bigtextContract) ||
  ({
    mb1: 5,
    mb10: 6,
    mb14: 4,
    mb17: 6,
    mb18: 5,
    mb25: 6,
  })[template.id] ||
  Math.min(maxSlotChars(template, "") || 8, 8);

const summarizeNumberTemplateRequirement = ({
  templates = [],
  bigtextContractsById = new Map(),
  templateReplacementVisualAtlasById = new Map(),
  templateSlotAdjustmentRulesById = new Map(),
  templateVisualEvidenceGatesById = new Map(),
} = {}) => {
  const templatesById = new Map(templates.map((template) => [template.id, template]));
  return summarizeNumberTemplateRequirementFromEvidence({
    templateIds: templates.map((template) => template.id),
    templatesById,
    contractsById: bigtextContractsById,
    replacementAtlasById: templateReplacementVisualAtlasById,
    slotAdjustmentRulesById: templateSlotAdjustmentRulesById,
    visualEvidenceGatesById: templateVisualEvidenceGatesById,
  });
};

const textDistinctFrom = (value, refs = []) => {
  const text = cleanForScreen(value);
  if (!text) return false;
  for (const ref of refs) {
    const other = cleanForScreen(ref);
    if (!other) continue;
    if (text === other) return false;
    if (visualChars(text) >= 3 && visualChars(other) >= 3 && (text.includes(other) || other.includes(text))) return false;
  }
  return true;
};

const looksLikeRawPrefixTruncation = (source, text) => {
  const full = cleanForScreen(source);
  const shown = cleanForScreen(text);
  if (!full || !shown) return false;
  if (full === shown) return false;
  if (!full.startsWith(shown)) return false;
  if (visualChars(full) - visualChars(shown) < 2) return false;
  const suffix = full.slice(shown.length);
  if (/^(核心)$/u.test(suffix)) return false;
  if (/^(这种东西|这些东西|也一样)$/u.test(suffix)) return false;
  if (/^(后|以后|之后|时|的时候|就|再|再去|再把|的兄弟们?|的朋友们?)$/u.test(suffix)) return false;
  if (/\d+\.\d+$/u.test(shown)) return false;
  return true;
};

const firstDistinctPhrase = (items, refs = [], max = 8) => {
  for (const item of items) {
    const phrase = fitVisualPhrase(item, max);
    if (textDistinctFrom(phrase, refs)) return phrase;
  }
  return "";
};

const textsOverlap = (a, b) => {
  const left = cleanForScreen(a);
  const right = cleanForScreen(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (visualChars(left) < 4 || visualChars(right) < 4) return false;
  return left.includes(right) || right.includes(left);
};

const duplicateAlternatives = (sourceText = "", voiceText = "") => {
  const source = cleanForScreen(`${sourceText}${voiceText}`);
  const rules = [
    [/为什么一定要转存|自己的网盘/u, ["自有网盘", "为什么转存"]],
    [/自动发货直接|网盘链接发给客户/u, ["发货工具", "自动交付"]],
    [/自动回复先接住/u, ["接住咨询", "先接咨询"]],
    [/接下来讲网盘拉新/u, ["拉新逻辑", "进入拉新"]],
    [/还有网盘拉新|网盘拉新一个是7块/u, ["拉新收益", "7块拉新"]],
    [/19\.9.*7块|一单19\.9.*7块/u, ["收益计算", "拉新收益", "计算展示"]],
    [/计算器结果26.9|果26/u, ["计算结果", "26.9结果"]],
    [/交付说明做清楚|关键页面和交付说明/u, ["交付说明", "说明清楚"]],
    [/闲鱼如何选品.*自动发货|自动发货.*SOP/u, ["发货SOP", "自动交付"]],
  ];
  const candidates = [];
  for (const [pattern, values] of rules) {
    if (pattern.test(source)) candidates.push(...values);
  }
  return compactVisualPhrases(candidates);
};

const avoidNearbyDuplicateBigtext = ({ text, sourceText, voiceText, recentScenes = [], max = 8 }) => {
  const recentTexts = recentScenes.slice(-8).map((scene) => scene.screen_text || scene.message_pack?.main_text || "");
  if (!recentTexts.some((recent) => textsOverlap(recent, text))) return text;
  for (const candidate of duplicateAlternatives(sourceText, voiceText)) {
    const fitted = repairBigTextPhrase(fitVisualPhrase(candidate, max), { sourceText, voiceText, maxChars: max });
    if (visualChars(fitted) <= max && !recentTexts.some((recent) => textsOverlap(recent, fitted))) return fitted;
  }
  return text;
};

const buildAssetPack = (materialPlan = {}) => {
  const materialRole = materialPlan.material_role || "decoration";
  const needsAsset = materialPlan.status === "placeholder" || (materialPlan.status === "matched" && materialRole !== "decoration");
  const assetRoles =
    materialRole === "proof"
      ? ["proof_screenshot"]
      : materialRole === "comparison"
        ? ["comparison_image"]
        : materialRole === "step"
          ? ["operation_screenshot"]
          : needsAsset
            ? ["supporting_image"]
            : [];
  return {
    required: Boolean(needsAsset),
    asset_count: materialPlan.asset_id ? 1 : 0,
    asset_roles: assetRoles,
    evidence_strength: materialPlan.evidence_strength || "none",
    privacy_level: materialPlan.privacy_level || "public",
    placeholder: materialPlan.status === "placeholder",
    display_policy: materialPlan.display_policy || "none",
  };
};

const priceLabelFor = (value = "") => {
  if (value.includes("标价")) return "标价";
  if (value.includes("虚价")) return "虚价";
  if (value.includes("实际")) return "实际价";
  return "价格";
};

const chineseCountToDigit = (value = "") =>
  ({
    一: "1",
    二: "2",
    两: "2",
    三: "3",
    四: "4",
    五: "5",
    六: "6",
    七: "7",
    八: "8",
    九: "9",
    十: "10",
  })[cleanForScreen(value)] || "";

const buildMessagePack = ({ rawText = "", screenText = "", voiceText = "", segment = {}, materialPlan = {}, visualPhrases = [] } = {}) => {
  const source = cleanForScreen(rawText || screenText || visualPhrases[0] || voiceText || segment.highlight_text || segment.title || "");
  const scopedText = cleanForScreen(`${rawText}${screenText}${voiceText}`);
  const inCurrentScope = (value) => {
    const text = cleanForScreen(value);
    return Boolean(text && (scopedText.includes(text) || source.includes(text) || text.includes(source)));
  };
  const scopedSegmentPhrases = [segment.highlight_text, segment.title, ...(segment.keywords || [])].filter(inCurrentScope);
  const phraseCandidates = compactVisualPhrases([
    ...visualPhrases,
    rawText,
    screenText,
    ...scopedSegmentPhrases,
    ...orderedVisualPhrases({ text: voiceText || rawText || screenText, segment, max: 12 }),
    ...semanticPhrases({ text: voiceText || rawText || screenText, segment }),
  ]);
  const baseMain = fitVisualPhrase(source, 8);
  let visualIntent = /为什么|怎么|能不能|到底|\?/u.test(source) ? "question" : "explanation";
  let mainText = fitVisualPhrase(baseMain, 8);
  let supportText = "";
  let numberValue = "";
  let numberUnit = "";
  let tagText = "";
  let decorText = "";
  const numericSource = /\d/u.test(source) ? cleanForScreen(`${source}${voiceText}`) : source;

  const demandMatch = numericSource.match(/(\d+(?:\.\d+)?万?)(人想要|次浏览|浏览|人|次)/u);
  if (demandMatch) {
    visualIntent = "data_emphasis";
    numberValue = demandMatch[1];
    numberUnit = demandMatch[2];
    mainText = `${numberValue}${numberUnit}`;
    tagText = numberUnit.includes("浏览") ? "浏览量" : numberUnit.includes("想要") ? "想要数" : "数据";
    supportText = numberUnit;
  }

  const priceMatch = numericSource.match(/((?:标价|虚价|实际)(?:问下来|看着才|是)?)(\d+(?:\.\d+)?)/u);
  if (!demandMatch && priceMatch) {
    visualIntent = "data_emphasis";
    numberValue = priceMatch[2];
    tagText = priceLabelFor(priceMatch[1]);
    mainText = `${tagText}${numberValue}`;
    supportText = priceMatch[1].includes("看着") ? "看着才" : priceMatch[1].includes("问下来") ? "问下来" : "";
  }

  const countMatch = source.match(/([一二两三四五六七八九十])(?:个)?(件事|步骤|步|点|天)/u);
  if (!numberValue && countMatch) {
    const digit = chineseCountToDigit(countMatch[1]);
    if (digit) {
      visualIntent = "data_emphasis";
      numberValue = digit;
      numberUnit = countMatch[2];
      tagText = "";
      mainText = `${countMatch[1]}${countMatch[2]}`;
      supportText = numberUnit;
    }
  }

  const combinedMoneyMatch = numericSource.match(/一单([0-9]+(?:\.[0-9]+)?).*网盘拉新([0-9]+)块/u);
  const looseDecimalMatch = numericSource.match(/(\d+\.\d+)/u);
  if (!numberValue && combinedMoneyMatch) {
    visualIntent = "data_emphasis";
    numberValue = `${combinedMoneyMatch[1]}+${combinedMoneyMatch[2]}`;
    tagText = "单价";
    mainText = numberValue;
    supportText = "网盘拉新";
  } else if (!numberValue && looseDecimalMatch) {
    visualIntent = "data_emphasis";
    numberValue = looseDecimalMatch[1];
    tagText = source.includes("表面") ? "表面" : source.includes("一单") ? "一单" : "数字";
    mainText = `${tagText}${numberValue}`;
    supportText = "";
  }

  if (numberValue) {
    const normalizedNumberValue = normalizeNumberValue(numberValue, numericSource);
    if (normalizedNumberValue) {
      numberValue = normalizedNumberValue;
      if (visualIntent === "data_emphasis" && isNumericValueEmphasisContext(`${source}${numericSource}${voiceText}`)) {
        mainText = numberValue;
      }
    }
  }

  if (!numberValue && visualChars(mainText) <= 7 && !supportText) {
    visualIntent = visualIntent === "question" ? visualIntent : "single_title";
  }

  if (supportText && !textDistinctFrom(supportText, [mainText]) && !numberUnit) supportText = "";
  if (tagText && !textDistinctFrom(tagText, [mainText]) && !numberValue) tagText = "";
  if (!decorText) decorText = firstDistinctPhrase([tagText, supportText], [mainText], 4);

  return {
    visual_intent: visualIntent,
    source_text: source,
    main_text: mainText,
    support_text: supportText,
    number_value: numberValue,
    number_unit: numberUnit,
    tag_text: tagText,
    decor_text: decorText,
    asset_pack: buildAssetPack(materialPlan),
  };
};

const semanticSupportForScreen = (value = "") =>
  String(value || "")
    .replace(/->|=>|→/g, "到")
    .replace(/[\/|]/g, " ")
    .trim();

const semanticTagForBeat = (beat = {}) => {
  const role = `${beat.editorial_role || ""} ${beat.role_family || ""}`.toLowerCase();
  if (/price|calculation/.test(role)) return "价格";
  if (/demand|proof/.test(role)) return "验证";
  if (/risk|warning|boundary/.test(role)) return "风险";
  if (/delivery|resource|flow|execution|step|setup|traffic|method/.test(role)) return "步骤";
  if (/cta/.test(role)) return "领取";
  return "";
};

const semanticIntentForBeat = (beat = {}, fallback = "") => {
  const role = `${beat.editorial_role || ""} ${beat.role_family || ""} ${beat.visual_structure || ""}`.toLowerCase();
  if (/risk|warning|boundary|cta|hook/.test(role)) return "single_title";
  if (/framework|flow|step|process|delivery|resource|execution|setup|traffic|method/.test(role)) return "explanation";
  return fallback || "single_title";
};

const enrichMessagePackWithSemanticBeat = (messagePack = {}, beat = null) => {
  if (!beat) return messagePack;
  const main = fitVisualPhrase(beat.display_keyword || messagePack.main_text || beat.source_segment_title || "", 8);
  const visualPhase = beat.visual_phase || null;
  const phaseRole = String(visualPhase?.phase_role || "");
  const numericPhase = Boolean(visualPhase && (phaseRole.includes("number") || /^\d+(?:\.\d+)?(?:万)?$/u.test(cleanForScreen(main))));
  const support = firstDistinctPhrase(
    [semanticSupportForScreen(beat.support_label), semanticSupportForScreen(beat.number_anchor), beat.main_claim],
    [main],
    8,
  );
  const tag = firstDistinctPhrase([semanticTagForBeat(beat), beat.role_family], [main, support], 4);
  const sourceText = cleanForScreen(beat.display_keyword || main);
  const editorialSourceText = cleanForScreen([beat.display_keyword, beat.support_label, beat.number_anchor, beat.main_claim].filter(Boolean).join(""));
  if (numericPhase) {
    const numberValue = cleanExactDisplay(main);
    const numberTag = firstDistinctPhrase([semanticTagForBeat(beat), messagePack.tag_text], [main], 4);
    return {
      ...messagePack,
      semantic_beat_mode: true,
      visual_phase: visualPhase,
      editorial_source_text: editorialSourceText,
      visual_intent: "data_emphasis",
      source_text: sourceText || messagePack.source_text,
      main_text: main || messagePack.main_text,
      support_text: "",
      number_value: numberValue,
      number_unit: messagePack.number_unit || "",
      tag_text: numberTag || "",
      decor_text: firstDistinctPhrase([numberTag], [main], 4),
    };
  }
  if (visualPhase) {
    return {
      ...messagePack,
      semantic_beat_mode: true,
      visual_phase: visualPhase,
      editorial_source_text: editorialSourceText,
      visual_intent: semanticIntentForBeat(beat, messagePack.visual_intent),
      source_text: sourceText || messagePack.source_text,
      main_text: main || messagePack.main_text,
      support_text: "",
      tag_text: "",
      decor_text: "",
    };
  }
  return {
    ...messagePack,
    semantic_beat_mode: true,
    visual_phase: null,
    editorial_source_text: editorialSourceText,
    visual_intent: semanticIntentForBeat(beat, messagePack.visual_intent),
    source_text: sourceText || messagePack.source_text,
    main_text: main || messagePack.main_text,
    support_text: support || messagePack.support_text,
    tag_text: tag || messagePack.tag_text,
    decor_text: firstDistinctPhrase([messagePack.decor_text, tag, support], [main], 4),
  };
};

const requiresNumberTemplate = (messagePack = {}) => {
  if (messagePack.semantic_beat_mode && messagePack.visual_intent === "data_emphasis" && messagePack.number_value) {
    return true;
  }
  if (
    messagePack.semantic_beat_mode &&
    !messagePack.number_value &&
    !/\d/u.test(cleanForScreen(messagePack.main_text || ""))
  ) {
    return false;
  }
  const text = cleanForScreen([
    messagePack.main_text,
    messagePack.source_text,
    messagePack.support_text,
    messagePack.tag_text,
    messagePack.number_value,
  ].filter(Boolean).join(""));
  const hasNumber = /\d/u.test(text);
  return /\d+\.\d+/u.test(text) || (hasNumber && /标价|虚价|实际|成交价|价格|一单|收益|会员分成|块|元|人想要|次浏览|浏览/u.test(text));
};

const isNumberEmphasisScene = (scene = {}, bigtextContractsById = new Map()) =>
  bigtextContractsById.get(scene.template_id)?.category === "number_emphasis" &&
  requiresNumberTemplate(scene.message_pack || {});

const withLimitedAutoPhaseAllowance = (messagePack = {}, targetDuration = 0) => {
  if (!messagePack?.semantic_beat_mode || !messagePack.visual_phase) return messagePack;
  if (requiresNumberTemplate(messagePack)) return messagePack;
  const main = cleanForScreen(messagePack.main_text || "");
  if (!main || visualChars(main) > 8) return messagePack;
  if (Number(targetDuration || 0) > 3.8) return messagePack;
  return {
    ...messagePack,
    allow_limited_auto_phase_template: true,
    limited_auto_phase_policy: {
      reason: "short_non_number_semantic_phase",
      max_duration_seconds: 3.8,
      blocked_uses: ["number_value", "single_static_keyword_hold", "long_hold"],
    },
  };
};

const semanticTemplateFit = (template = {}, messagePack = {}, bigtextContract = null) => {
  const mainChars = visualChars(messagePack.main_text || "");
  const numberChars = visualChars(messagePack.number_value || "");
  const supportChars = visualChars(messagePack.support_text || "");
  const hasNumber = Boolean(messagePack.number_value);
  const intent = messagePack.visual_intent || "";
  const strictNumberTemplate = requiresNumberTemplate(messagePack);
  const softDataScene = (intent === "data_emphasis" || hasNumber) && !strictNumberTemplate;
  const effectiveIntent = intent === "data_emphasis" && softDataScene ? "single_title" : intent;

  if (bigtextContract) {
    const policy = bigtextContract.large_text_policy || {};
    const category = bigtextContract.category || "";
    const maxMainChars = Number(policy.max_main_chars || 0);
    const minMainChars = Number(policy.min_main_chars || 0);
    const allowedIntents = new Set(policy.allowed_visual_intents || []);
    const dataScene = intent === "data_emphasis" || hasNumber;
    const capacityChars = category === "number_emphasis" && numberChars ? numberChars : mainChars;
    const primaryCapacity = primaryMainSlotCapacity(bigtextContract) || maxMainChars;
    if (effectiveIntent && allowedIntents.size && !allowedIntents.has(effectiveIntent)) return { ok: false, score: -820 };
    if (strictNumberTemplate && !policy.data_emphasis_allowed) return { ok: false, score: -780 };
    if (category === "number_emphasis" && numberChars > maxMainChars) return { ok: false, score: -760 - numberChars * 10 };
    if (messagePack.semantic_beat_mode && !strictNumberTemplate && mainChars > primaryCapacity) {
      return { ok: false, score: -740 - mainChars * 10 };
    }
    const capacityOverflow = Math.max(0, capacityChars - maxMainChars);
    const remaining = Math.max(0, maxMainChars - capacityChars);
    const fitScore = Math.max(0, 44 - remaining * 4);
    const overflowPenalty = capacityOverflow ? Math.min(220, 35 + capacityOverflow * 22) : 0;
    const tooShortPenalty = minMainChars && mainChars < minMainChars ? 28 : 0;
    const categoryScore =
      ({
        number_emphasis: strictNumberTemplate ? 120 : dataScene ? 72 : -300,
        long_title: effectiveIntent === "single_title" || effectiveIntent === "explanation" || effectiveIntent === "question" ? 72 : 10,
        standard_title: mainChars <= 4 ? 68 : 36,
        standard_title_effect: mainChars <= 4 ? 62 : 18,
        caption_title: mainChars <= 3 ? 64 : mainChars <= 5 ? 34 : 8,
        question_title: effectiveIntent === "question" ? 96 : -260,
        short_title_with_motion: mainChars <= 3 ? 58 : -220,
        short_impact: mainChars <= 3 ? 84 : -260,
        short_pair: mainChars <= 4 ? 46 : -160,
        single_char_split: mainChars === 4 ? 122 : -240,
        multi_keyword: effectiveIntent === "explanation" ? 44 + (supportChars ? 12 : 0) : -160,
      })[category] ?? 20;

    return {
      ok: categoryScore > -100,
      score:
        categoryScore +
        fitScore -
        overflowPenalty -
        tooShortPenalty +
        (bigtextContract.acceptance_status?.startsWith("accepted") ? 10 : 0),
    };
  }

  switch (template.id) {
    case "mb1":
      if (intent === "data_emphasis" && hasNumber) return { ok: true, score: 95 };
      return { ok: false, score: -500 };
    case "mb10":
      if (mainChars <= 6 && intent !== "data_emphasis") return { ok: true, score: 62 + (supportChars ? 8 : 0) };
      if (mainChars <= 8 && intent !== "data_emphasis") return { ok: true, score: 34 + (supportChars ? 6 : 0) };
      return { ok: false, score: -420 };
    case "mb14":
      if (mainChars <= 15) return { ok: true, score: intent === "single_title" || intent === "question" ? 58 : 34 };
      return { ok: false, score: -360 };
    case "mb17":
      if (mainChars <= 7) return { ok: true, score: 48 };
      if (mainChars <= 8) return { ok: true, score: 38 };
      return { ok: false, score: -320 };
    case "mb18":
      if (mainChars <= 6) return { ok: true, score: 52 };
      if (mainChars <= 8) return { ok: true, score: 36 };
      return { ok: false, score: -320 };
    case "mb25":
      if (mainChars <= 6 && (!supportChars || supportChars <= 7)) return { ok: true, score: 42 + (supportChars ? 10 : 0) };
      if (mainChars <= 8 && (!supportChars || supportChars <= 7)) return { ok: true, score: 34 + (supportChars ? 6 : 0) };
      return { ok: false, score: -320 };
    default:
      return { ok: true, score: 0 };
  }
};

const hasManyTinySlots = (template) =>
  (template.text_slots || []).filter((slot) => Number(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 1) <= 2).length >= 4;

const templateEffectCount = (template = {}) =>
  Number(template.material_counts?.effects || 0) +
  Number(template.material_counts?.video_effects || 0) +
  Number(template.material_counts?.audio_effects || 0);

const isJianying59ExportSafeTemplate = (template = {}) => templateEffectCount(template) === 0;

const isStabilityPlannerAllowed = (stabilityRow = null) =>
  Boolean(stabilityRow?.planner_policy?.automatic_planner_allowed && AUTO_STABILITY_GRADES.has(stabilityRow.grade));

const isReplacementAtlasPlannerAllowed = (atlasRow = null) => {
  if (!atlasRow) return false;
  const policy = atlasRow.recommended_policy || {};
  const useLevel = String(policy.use_level || "");
  const visualWeight = String(atlasRow.metrics?.visual_weight || "");
  const riskTags = new Set(atlasRow.risk_tags || []);
  if (!["candidate", "limited"].includes(useLevel)) return false;
  if (visualWeight === "weak" || riskTags.has("weak_visual_weight")) return false;
  return true;
};

const isTemplateAutoPlannerAllowed = ({ stabilityRow = null, replacementAtlasRow = null } = {}) =>
  isStabilityPlannerAllowed(stabilityRow) || isReplacementAtlasPlannerAllowed(replacementAtlasRow);

const isBehaviorPlannerAllowed = (behaviorContract = null) =>
  Boolean(behaviorContract?.planner_policy?.automatic_planner_allowed);

const isBehaviorPlannerAllowedForTemplate = ({ behaviorContract = null, replacementAtlasRow = null } = {}) =>
  isBehaviorPlannerAllowed(behaviorContract) ||
  Boolean(behaviorContract?.timing_contract?.relationship && isReplacementAtlasPlannerAllowed(replacementAtlasRow));

const hasAutomaticSlotUse = (templateRule = null, use = "main_text") => {
  if (!templateRule) return true;
  const key = use === "number_value"
    ? "number_candidate_slots"
    : use === "support_text"
      ? "support_candidate_slots"
      : "main_candidate_slots";
  return (templateRule[key] || []).length > 0;
};

const slotAdjustmentTemplatePenalty = ({ templateRule = null, messagePack = {}, semanticConservative = false } = {}) => {
  if (!templateRule) return { blocked: false, penalty: 0, reasons: [] };
  const reasons = [];
  let penalty = 0;
  const useLevel = String(templateRule.automatic_use_level || "");
  const numberPhase = requiresNumberTemplate(messagePack || {});
  const semanticMainPhase = Boolean(semanticConservative && (messagePack?.semantic_beat_mode || messagePack?.main_text));

  if (useLevel === "manual_review") {
    reasons.push("slot_adjustment_template_manual_review");
    return { blocked: true, penalty: 12000, reasons };
  }
  if (useLevel === "support_only" && (numberPhase || semanticMainPhase)) {
    reasons.push("slot_adjustment_template_support_only");
    return { blocked: true, penalty: 11000, reasons };
  }
  if (numberPhase && !hasAutomaticSlotUse(templateRule, "number_value")) {
    reasons.push("slot_adjustment_no_number_candidate_slot");
    return { blocked: true, penalty: 11000, reasons };
  }
  if (semanticMainPhase && !numberPhase && !hasAutomaticSlotUse(templateRule, "main_text")) {
    reasons.push("slot_adjustment_no_main_candidate_slot");
    return { blocked: true, penalty: 10000, reasons };
  }
  if (useLevel === "limited") {
    penalty += 90;
    reasons.push("slot_adjustment_limited_template");
  }
  if ((templateRule.risk_tags || []).includes("marker_not_ocr_verified")) {
    penalty += 45;
    reasons.push("slot_adjustment_partial_ocr_evidence");
  }
  return { blocked: false, penalty, reasons };
};

const countRecentTemplate = (recentTemplateIds, templateId, windowSize) =>
  recentTemplateIds.slice(-windowSize).filter((id) => id === templateId).length;

const templateFamilyKey = (template = {}, bigtextContract = null) => {
  const category = bigtextContract?.category || "";
  if (category) {
    if (category === "number_emphasis" || category === "data_title") return "number_emphasis";
    if (category === "single_char_split") return "split_character";
    if (category === "multi_keyword") return "multi_keyword";
    if (category === "caption_title") return "caption_title";
    if (category === "long_title") return "long_title";
    if (category === "question_title") return "question_title";
    if (category === "title_stack") return "title_stack";
    if (category === "standard_title_effect") return "title_effect";
    if (category === "standard_title") return "standard_title";
    if (category.includes("short")) return "short_impact";
    return category;
  }
  const roles = new Set(template.roles || []);
  if (roles.has("title") || roles.has("text_effect") || roles.has("emphasis_keyword")) return "impact_text";
  if (roles.has("multi_text") || roles.has("caption")) return "caption_block";
  if (roles.has("explanation")) return "explanation_text";
  if (template.visual_structure === "decorated_text_template") return "decorated_text";
  if (template.visual_structure === "text_only_template") return "plain_text";
  return "other";
};

const templateVisualFeedbackPenalty = ({ feedback = null, messagePack = {}, targetDuration = 0 } = {}) => {
  if (!feedback) return { blocked: false, penalty: 0, reasons: [] };
  const policy = feedback.planner_policy || {};
  const reasons = [];
  const numberPhase = requiresNumberTemplate(messagePack);
  const semanticTextPhase = Boolean(messagePack.semantic_beat_mode && !numberPhase);
  let penalty = 0;

  if (numberPhase && policy.forbid_number_phase) {
    return { blocked: true, penalty: 12000, reasons: ["mp4_feedback_forbid_number_phase"] };
  }
  if (semanticTextPhase && policy.forbid_main_phase) {
    return { blocked: true, penalty: 12000, reasons: ["mp4_feedback_forbid_main_phase"] };
  }

  if (numberPhase) {
    const value = Number(policy.number_phase_penalty || 0);
    if (value) {
      penalty += value;
      reasons.push("mp4_feedback_number_phase_penalty");
    }
  } else if (semanticTextPhase) {
    const value = Number(policy.main_phase_penalty || 0);
    if (value) {
      penalty += value;
      reasons.push("mp4_feedback_main_phase_penalty");
    }
  }

  const maxRecommended = Number(policy.max_recommended_scene_seconds || 0);
  if (maxRecommended && targetDuration > maxRecommended) {
    const longPenalty = Number(policy.long_scene_penalty || 120) + Math.max(0, targetDuration - maxRecommended) * 55;
    penalty += longPenalty;
    reasons.push("mp4_feedback_long_scene_penalty");
  }

  return { blocked: false, penalty, reasons };
};

const templateReplacementVisualAtlasPenalty = ({ atlasRow = null, messagePack = {}, targetDuration = 0 } = {}) => {
  if (!atlasRow) return { blocked: false, penalty: 0, reasons: [] };
  const policy = atlasRow.recommended_policy || {};
  const riskTags = new Set(atlasRow.risk_tags || []);
  const metrics = atlasRow.metrics || {};
  const useLevel = String(policy.use_level || "").trim();
  const visualWeight = String(metrics.visual_weight || "");
  const motionProfile = String(atlasRow.motion_profile || "");
  const numberPhase = requiresNumberTemplate(messagePack);
  const semanticPhase = Boolean(messagePack.semantic_beat_mode);
  const semanticMainPhase = semanticPhase && !numberPhase;
  const target = Number(targetDuration || 0);
  const reasons = [];
  let penalty = 0;

  if (["blocked", "manual_only"].includes(useLevel)) {
    return { blocked: true, penalty: 12000, reasons: ["replacement_atlas_not_auto_usable"] };
  }
  if (semanticPhase && useLevel === "support_only") {
    return { blocked: true, penalty: 12000, reasons: ["replacement_atlas_support_only"] };
  }
  if ((semanticMainPhase || numberPhase) && (visualWeight === "weak" || riskTags.has("weak_visual_weight"))) {
    return { blocked: true, penalty: 12000, reasons: ["replacement_atlas_weak_primary_visual"] };
  }
  if (numberPhase && riskTags.has("margin_risk")) {
    return { blocked: true, penalty: 12000, reasons: ["replacement_atlas_number_margin_risk"] };
  }

  if (semanticMainPhase && visualWeight === "light") {
    penalty += 420;
    reasons.push("replacement_atlas_light_main_visual");
  }

  const maxAutoHold = Number(policy.max_auto_hold_seconds || 0);
  if (maxAutoHold && target > maxAutoHold) {
    const over = Math.max(0, target - maxAutoHold);
    const motionSensitive = motionProfile === "short_motion" || riskTags.has("duration_too_long_for_motion");
    const visuallyFragile = motionSensitive || riskTags.has("blank_frame_seen") || riskTags.has("margin_risk");
    penalty += (motionSensitive ? 520 : 190) + over * (motionSensitive ? 130 : 70);
    reasons.push(motionSensitive ? "replacement_atlas_motion_hold_too_long" : "replacement_atlas_hold_exceeds_policy");
    if (numberPhase && over > 0.05) {
      return { blocked: true, penalty: 12000 + penalty, reasons };
    }
    if (semanticMainPhase && visuallyFragile && over > 0.05) {
      return { blocked: true, penalty: 12000 + penalty, reasons };
    }
    if (motionSensitive && over > 1.2) {
      return { blocked: true, penalty: 12000 + penalty, reasons };
    }
  }

  if (semanticMainPhase && riskTags.has("margin_risk")) {
    penalty += 260;
    reasons.push("replacement_atlas_margin_main_risk");
  }
  if (semanticMainPhase && riskTags.has("blank_frame_seen")) {
    penalty += 120;
    reasons.push("replacement_atlas_blank_prone_main");
  }
  if (riskTags.has("long_static_hold") && target > Math.max(3.5, maxAutoHold || 0)) {
    penalty += 180;
    reasons.push("replacement_atlas_long_static_hold_risk");
  }
  if (policy.needs_manual_review) {
    penalty += semanticMainPhase || numberPhase ? 90 : 40;
    reasons.push("replacement_atlas_manual_review");
  }

  return { blocked: false, penalty, reasons };
};

const templateVisualEvidenceGatePenalty = ({ gate = null, messagePack = {} } = {}) => {
  if (!gate) return { blocked: false, penalty: 0, reasons: [] };
  const numberPhase = requiresNumberTemplate(messagePack);
  const generalMainBlockedUses = ["automatic_main_screen"];
  if (visualEvidenceGateBlocksAnyUse(gate, generalMainBlockedUses)) {
    return {
      blocked: true,
      penalty: 12000,
      reasons: [
        "visual_evidence_gate_blocks_automatic_main_screen",
        ...generalMainBlockedUses.flatMap((use) => visualEvidenceGateReasonsForUse(gate, use)),
      ],
    };
  }
  if (
    visualEvidenceGateBlocksAnyUse(gate, ["single_static_keyword_hold"]) &&
    messagePack.allow_limited_auto_phase_template !== true
  ) {
    return {
      blocked: true,
      penalty: 12000,
      reasons: [
        "visual_evidence_gate_blocks_limited_auto_without_phase_policy",
        ...visualEvidenceGateReasonsForUse(gate, "single_static_keyword_hold"),
      ],
    };
  }
  const blockedUses = numberPhase
    ? ["strict_number_main", "production_number_template", "number_value", "number_main_conversion"]
    : [];
  if (!blockedUses.length || !visualEvidenceGateBlocksAnyUse(gate, blockedUses)) {
    return { blocked: false, penalty: 0, reasons: [] };
  }
  return {
    blocked: true,
    penalty: 12000,
    reasons: [
      "visual_evidence_gate_blocks_template_use",
      ...blockedUses.flatMap((use) => visualEvidenceGateReasonsForUse(gate, use)),
    ],
  };
};

const pickTemplate = ({
  templates,
  acceptedMap,
  sceneRole,
  desiredText,
  targetDuration,
  materialPlan,
  templateUsage,
  previousTemplateId,
  recentTemplateIds = [],
  recentTemplateFamilies = [],
  sceneIndex = 0,
  semanticConservative = false,
  messagePack = null,
  bigtextContractsById = new Map(),
  templateVisualFeedbackById = new Map(),
  templateReplacementVisualAtlasById = new Map(),
  templateReplacementVisualAtlasRequired = false,
  templateSlotAdjustmentRulesById = new Map(),
  templateVisualEvidenceGatesById = new Map(),
}) => {
  const desiredChars = visualChars(desiredText);
  const hasDecimalNumber = /\d\.\d/u.test(cleanForScreen(desiredText));
  const scored = templates
    .map((template) => {
      const tier = templateTier(template, acceptedMap);
      const capacity = maxSlotChars(template, desiredText);
      const shortSlotCount = (template.text_slots || []).filter(
        (slot) => Number(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 1) <= 3,
      ).length;
      const timing = template.timing || {};
      const minDuration = Number(timing.min_recommended_seconds || 0);
      const maxDuration = Number(timing.max_recommended_seconds || 999);
      const originalDuration = Number(template.duration_seconds || targetDuration);
      const bigtextContract = bigtextContractsById.get(template.id);
      const familyKey = templateFamilyKey(template, bigtextContract);
      const capacityDeficit = Math.max(0, desiredChars - capacity);
      const capacityScore = capacityDeficit === 0 ? 34 : -Math.min(220, 72 + capacityDeficit * 24);
      const slotScore = Math.min(Number(template.text_slot_count || 0), 8);
      const durationScore =
        targetDuration >= minDuration && targetDuration <= maxDuration
          ? 14
          : -Math.min(34, Math.abs(targetDuration - originalDuration) * 3);
      const compressionPenalty = targetDuration < minDuration ? Math.min(54, 14 + (minDuration - targetDuration) * 24) : 0;
      const longDurationScore =
        targetDuration >= 7 && originalDuration >= 5
          ? 34
          : targetDuration >= 7 && originalDuration < 2
            ? -44
            : targetDuration >= 5 && originalDuration < 1.6
              ? -28
              : targetDuration >= 4 && originalDuration < 1.6
                ? -18
                : targetDuration >= 5 && originalDuration >= 4
                ? 18
                : 0;
      const longCapacityPenalty = targetDuration >= 4 && capacity < 4 ? 90 : 0;
      const semanticFitPenalty = desiredChars <= 8 && capacityDeficit > 0 ? 80 : 0;
      const decimalShortSlotPenalty = hasDecimalNumber && shortSlotCount >= 4 ? 46 : 0;
      const decimalReadableBonus = hasDecimalNumber && capacity >= desiredChars && shortSlotCount <= 3 ? 24 : 0;
      const manyTinyShortPhrasePenalty = desiredChars <= 6 && shortSlotCount >= 6 ? 38 : 0;
      const compactTemplateBonus = desiredChars <= 6 && Number(template.text_slot_count || 0) <= 3 ? 22 : 0;
      const materialScore = materialPlan.status === "matched" && template.visual_structure === "text_only_template" ? -6 : 0;
      const currentTemplateUse = Number(templateUsage.get(template.id) || 0);
      const usagePenalty = Math.min(42, currentTemplateUse * 4);
      const consecutivePenalty = previousTemplateId === template.id ? 5000 : 0;
      const recent3Count = countRecentTemplate(recentTemplateIds, template.id, 3);
      const recent6Count = countRecentTemplate(recentTemplateIds, template.id, 6);
      const recentRepeatPenalty = recent3Count * 60 + recent6Count * 45 + (recent6Count >= 2 ? 180 : 0);
      const openingRepeatPenalty = sceneIndex < 16 && recent6Count > 0 ? 38 : 0;
      const family3Count = countRecentTemplate(recentTemplateFamilies, familyKey, 3);
      const family6Count = countRecentTemplate(recentTemplateFamilies, familyKey, 6);
      const semanticFit = semanticConservative
        ? semanticTemplateFit(template, messagePack || {}, bigtextContract)
        : { ok: true, score: 0 };
      const visualFeedback = templateVisualFeedbackPenalty({
        feedback: templateVisualFeedbackById.get(template.id),
        messagePack: messagePack || {},
        targetDuration,
      });
      const replacementAtlasRow = templateReplacementVisualAtlasById.get(template.id);
      const replacementVisualAtlasMissing = templateReplacementVisualAtlasRequired && !replacementAtlasRow;
      const replacementVisualAtlas = replacementVisualAtlasMissing
        ? { blocked: true, penalty: 12000, reasons: ["replacement_visual_atlas_missing"] }
        : templateReplacementVisualAtlasPenalty({
            atlasRow: replacementAtlasRow,
            messagePack: messagePack || {},
            targetDuration,
          });
      const slotAdjustment = slotAdjustmentTemplatePenalty({
        templateRule: templateSlotAdjustmentRulesById.get(template.id),
        messagePack: messagePack || {},
        semanticConservative,
      });
      const visualEvidenceGate = templateVisualEvidenceGatePenalty({
        gate: templateVisualEvidenceGatesById.get(template.id),
        messagePack: messagePack || {},
      });
      const familyRepeatPenalty =
        family3Count * 32 + family6Count * 22 + (family6Count >= 3 ? 80 : 0) + (sceneIndex < 16 && family6Count >= 2 ? 55 : 0);
      const semanticVarietyPenalty = semanticConservative
        ? Math.min(260, currentTemplateUse * 10) +
          Math.max(0, currentTemplateUse - 10) * 260 +
          Math.max(0, currentTemplateUse - 15) * 1200 +
          (currentTemplateUse >= 16 ? 5000 : 0) +
          recent3Count * 95 +
          recent6Count * 70 +
          (recent6Count >= 2 ? 7000 : 0) +
          family3Count * 34 +
          family6Count * 42 +
          (family6Count >= 4 ? 1800 : family6Count >= 3 ? 420 : 0)
        : 0;
      const strictNumberRepeat = bigtextContract?.category === "number_emphasis" && requiresNumberTemplate(messagePack || {});
      return {
        template,
        tier,
        semantic_blocked:
          (semanticConservative && !semanticFit.ok) ||
          (semanticConservative && recent6Count >= 2 && !strictNumberRepeat) ||
          replacementVisualAtlas.blocked ||
          visualFeedback.blocked ||
          slotAdjustment.blocked ||
          visualEvidenceGate.blocked,
        replacement_visual_atlas_reasons: replacementVisualAtlas.reasons,
        visual_feedback_reasons: visualFeedback.reasons,
        slot_adjustment_reasons: slotAdjustment.reasons,
        visual_evidence_gate_reasons: visualEvidenceGate.reasons,
        score:
          tierScore(tier) +
          roleScore(template, sceneRole) +
          semanticFit.score +
          capacityScore +
          slotScore +
          durationScore +
          longDurationScore +
          decimalReadableBonus +
          compactTemplateBonus +
          materialScore -
          compressionPenalty -
          longCapacityPenalty -
          semanticFitPenalty -
          decimalShortSlotPenalty -
          manyTinyShortPhrasePenalty -
          usagePenalty -
          consecutivePenalty -
          recentRepeatPenalty -
          openingRepeatPenalty -
          familyRepeatPenalty -
          semanticVarietyPenalty -
          replacementVisualAtlas.penalty -
          visualFeedback.penalty -
          slotAdjustment.penalty -
          visualEvidenceGate.penalty -
          (semanticFit.ok ? 0 : 10000) -
          (replacementVisualAtlas.blocked ? 10000 : 0) -
          (visualFeedback.blocked ? 10000 : 0) -
          (slotAdjustment.blocked ? 10000 : 0) -
          (visualEvidenceGate.blocked ? 10000 : 0),
      };
    })
    .filter((item) => item.tier !== "blocked")
    .sort((a, b) => b.score - a.score);
  const bestUnblocked = scored.find((item) => !item.semantic_blocked);
  return bestUnblocked || (semanticConservative ? null : scored[0]) || null;
};

const lineFitText = (value, slot) => {
  const policy = slot.replacement_policy || {};
  const max = Number(policy.safe_max_chars || slot.visual_chars || 1);
  const source = fitVisualPhrase(value, max);
  if (/\d\.\d/u.test(source)) return source;
  if (!policy.preserve_line_breaks) return source;
  const originalLineCount = Math.max(1, String(slot.original_text || "").split(/\r?\n/).length);
  const perLine = Math.max(1, Math.floor(max / originalLineCount));
  const chars = Array.from(source);
  return Array.from({ length: originalLineCount }, (_, index) => chars.slice(index * perLine, (index + 1) * perLine).join(""))
    .filter(Boolean)
    .join("\n");
};

const semanticSlotPlanEntry = (slot, entry = {}) => {
  const policy = slot.replacement_policy || {};
  const max = Number(policy.safe_max_chars || slot.visual_chars || 1);
  const raw = entry.preserveExact ? cleanExactDisplay(entry.text || "") : cleanForScreen(entry.text || "");
  const replacement = raw ? (entry.preserveExact ? raw : lineFitText(raw, slot)) : "";
  const safeMax = Math.max(max, Number(entry.safeMax || 0));
  return {
    slot_id: slot.slot_id,
    original_text: slot.original_text,
    safe_max_chars: safeMax,
    replacement_text: replacement,
    replacement_chars: visualChars(replacement),
    fit_status: visualChars(replacement) <= safeMax ? "fits" : "manual_review",
    preserve_line_breaks: Boolean(policy.preserve_line_breaks),
    preserve_style_ranges: Boolean(policy.preserve_style_ranges),
    reason: replacement ? entry.reason || "semantic_message_pack_slot" : "clear_unused_template_slot",
  };
};

const splitCompactTitle = (value) => {
  const chars = Array.from(cleanForScreen(value));
  if (chars.length <= 2) return [chars.join(""), ""];
  const firstLength = chars.length >= 5 ? Math.min(2, chars.length - 2) : Math.ceil(chars.length / 2);
  return [chars.slice(0, firstLength).join(""), chars.slice(firstLength).join("")];
};

const isAllowedSingleCharSlot = (slot = {}) => {
  const reason = String(slot.reason || "");
  return /single_char|number_value|main_screen_text/u.test(reason) || /^\d$/u.test(cleanForScreen(slot.replacement_text || ""));
};

const isWeakSingleCharSlot = (slot = {}) => {
  const text = cleanForScreen(slot.replacement_text || "");
  return Boolean(text && visualChars(text) === 1 && containsCjk(text) && !isAllowedSingleCharSlot(slot));
};

const sanitizeSlotPlan = (plan = []) =>
  plan.map((slot) => {
    if (!isWeakSingleCharSlot(slot)) return slot;
    return {
      ...slot,
      replacement_text: "",
      replacement_chars: 0,
      fit_status: "fits",
      reason: "clear_weak_single_char_slot",
    };
  });

const inferSlotAdjustmentUse = ({ slot = {}, messagePack = {}, screenText = "" } = {}) => {
  const text = cleanForScreen(slot.replacement_text || "");
  if (!text) return "";
  const reason = String(slot.reason || "");
  const main = cleanForScreen(messagePack.main_text || screenText);
  const number = cleanForScreen(messagePack.number_value || "");
  if (number && text.includes(number)) return "number_value";
  if (/number_value|price_value|data_value|金额|数字/i.test(reason)) return "number_value";
  if (main && (text === main || main.includes(text) || text.includes(main))) return "main_text";
  if (/main|bigtext|title|primary|caption|effect|phrase/i.test(reason)) return "main_text";
  if (/support|unit|label|tag|keyword|secondary/i.test(reason)) return "support_text";
  return "decor_text";
};

const applySlotAdjustmentRulesToSlotPlan = ({
  plan = [],
  templateRule = null,
  slotAdjustmentSlotsById = new Map(),
  messagePack = {},
  screenText = "",
} = {}) => {
  if (!slotAdjustmentSlotsById.size) return plan;
  const candidateKey = (use) => use === "number_value"
    ? "number_candidate_slots"
    : use === "support_text"
      ? "support_candidate_slots"
      : "main_candidate_slots";
  const ruleStatus = (slotId, use) => {
    const rule = slotAdjustmentSlotsById.get(slotId);
    if (!rule) return { rule: null, allowed: "manual_review", hardBlocks: ["slot_adjustment_rule_missing"] };
    const allowed = rule.allowed_use?.[use] || "manual_review";
    const hardBlocks = [...(rule.hard_blocks || [])];
    if (allowed === "avoid") hardBlocks.push(`slot_adjustment_${use}_avoid`);
    return { rule, allowed, hardBlocks };
  };
  const working = plan.map((slot) => ({ ...slot }));
  for (const slot of working) {
    const text = cleanForScreen(slot.replacement_text || "");
    if (!text) continue;
    const use = inferSlotAdjustmentUse({ slot, messagePack, screenText });
    const status = ruleStatus(slot.slot_id, use);
    if (!status.hardBlocks.length && status.allowed !== "manual_review") continue;
    const candidateIds = templateRule?.[candidateKey(use)] || [];
    const target = working.find((candidate) => {
      if (candidate.slot_id === slot.slot_id || !candidateIds.includes(candidate.slot_id)) return false;
      if (cleanForScreen(candidate.replacement_text || "")) return false;
      const candidateStatus = ruleStatus(candidate.slot_id, use);
      return candidateStatus.hardBlocks.length === 0 && ["allow", "short_hold_only"].includes(candidateStatus.allowed);
    });
    if (!target) continue;
    const movedText = use === "number_value"
      ? cleanExactDisplay(slot.replacement_text || "")
      : fitVisualPhrase(slot.replacement_text || "", target.safe_max_chars || slot.safe_max_chars || 4);
    target.replacement_text = movedText;
    target.replacement_chars = visualChars(movedText);
    target.fit_status = visualChars(movedText) <= Number(target.safe_max_chars || 1) ? "fits" : "manual_review";
    target.reason = `slot_adjustment_retarget_${use}`;
    slot.replacement_text = "";
    slot.replacement_chars = 0;
    slot.fit_status = "fits";
    slot.reason = `slot_adjustment_clear_blocked_${use}_moved_to_${target.slot_id}`;
  }

  return working.map((slot) => {
    const replacement = cleanForScreen(slot.replacement_text || "");
    const rule = slotAdjustmentSlotsById.get(slot.slot_id);
    const use = inferSlotAdjustmentUse({ slot, messagePack, screenText });
    if (!replacement) {
      return {
        ...slot,
        slot_adjustment: {
          enabled: true,
          status: rule ? "inactive" : "missing_rule_inactive",
          use: "",
        },
      };
    }
    if (!rule) {
      return {
        ...slot,
        fit_status: "manual_review",
        slot_adjustment: {
          enabled: true,
          status: "missing_rule",
          use,
          allowed: "manual_review",
          hard_blocks: ["slot_adjustment_rule_missing"],
          soft_warnings: [],
        },
      };
    }
    const allowed = rule.allowed_use?.[use] || "manual_review";
    const hardBlocks = [...(rule.hard_blocks || [])];
    if (allowed === "avoid") hardBlocks.push(`slot_adjustment_${use}_avoid`);
    const status = hardBlocks.length ? "blocked" : allowed === "manual_review" ? "manual_review" : "allowed";
    return {
      ...slot,
      fit_status: status === "blocked" || status === "manual_review" ? "manual_review" : slot.fit_status,
      slot_adjustment: {
        enabled: true,
        status,
        use,
        allowed,
        marker_ocr: rule.marker_ocr || {},
        hard_blocks: hardBlocks,
        soft_warnings: rule.soft_warnings || [],
        max_auto_hold_seconds: rule.limits?.max_auto_hold_seconds || 0,
        preserve_source_timing: Boolean(rule.limits?.preserve_source_timing),
        preserve_parallel_group: Boolean(rule.limits?.preserve_parallel_group),
      },
    };
  });
};

const activeSlotDisplayText = (scene = {}) =>
  cleanForScreen((scene.text_slot_plan || []).map((slot) => slot.replacement_text || "").filter(Boolean).join(""));

const buildContractSlotPlan = ({ template, screenText, messagePack, bigtextContract }) => {
  if (!bigtextContract) return null;
  const slots = template.text_slots || [];
  const slotContracts = new Map((bigtextContract.slot_contracts || []).map((slot) => [slot.slot_id, slot]));
  const main = messagePack.main_text || screenText;
  const support = messagePack.support_text || "";
  const tag = messagePack.tag_text || "";
  const number = messagePack.number_value || "";
  const unit = messagePack.number_unit || "";
  const decor = messagePack.decor_text || "";
  const distinctItems = compactVisualPhrases([main, support, tag, decor]).filter((item, index, arr) =>
    arr.findIndex((candidate) => cleanForScreen(candidate) === cleanForScreen(item)) === index,
  );
  const mainChars = Array.from(cleanForScreen(main));
  let keywordIndex = 0;
  let charIndex = 0;
  const category = bigtextContract.category || "";
  const titleParts = category === "question_title" ? splitCompactTitle(main) : [];

  const plan = slots.map((slot) => {
    const contractSlot = slotContracts.get(slot.slot_id);
    const role = contractSlot?.contract_role || "";
    let text = "";
    let reason = "contract_clear_unused_slot";

    if (role === "ignore_or_auto_transliteration") {
      text = "";
    } else if (role === "number_label") {
      text = tag;
      reason = "contract_number_label";
    } else if (role === "number_value") {
      text = number || main;
      reason = "contract_number_value";
    } else if (role === "number_unit" || role === "number_context") {
      text = unit || support || tag;
      reason = "contract_number_unit";
    } else if (category === "single_char_split") {
      text = mainChars[charIndex] || "";
      charIndex += 1;
      reason = "contract_single_char_bigtext";
    } else if (category === "multi_keyword") {
      text = distinctItems[keywordIndex] || "";
      keywordIndex += 1;
      reason = "contract_keyword_group";
    } else if (category === "question_title" && role === "main_bigtext" && Number(contractSlot?.safe_max_chars || 0) <= 1 && visualChars(main) > 1) {
      text = "";
      reason = "clear_question_mark_slot";
    } else if (category === "question_title" && role === "support_text") {
      text = titleParts[0] || main;
      reason = "contract_question_title_part_one";
    } else if (category === "question_title" && role === "decor_or_optional_text") {
      text = titleParts[1] || "";
      reason = "contract_question_title_part_two";
    } else if (role === "main_bigtext" || role === "keyword_item") {
      text = keywordIndex === 0 ? main : distinctItems[keywordIndex] || "";
      keywordIndex += 1;
      reason = "contract_main_bigtext";
    } else if (role === "support_text") {
      text = textDistinctFrom(support, [main]) ? support : textDistinctFrom(tag, [main]) ? tag : "";
      reason = "contract_support_text";
    } else if (role === "decor_or_optional_text") {
      text = firstDistinctPhrase([decor, tag, support], [main], Number(contractSlot?.safe_max_chars || 4));
      reason = "contract_optional_text";
    }

    return semanticSlotPlanEntry(slot, {
      text,
      reason,
      preserveExact: role === "number_value",
      safeMax: contractSlot?.safe_max_chars || 0,
    });
  });

  return sanitizeSlotPlan(plan);
};

const buildSemanticSlotPlan = ({ template, screenText, messagePack, bigtextContract = null }) => {
  const slots = template.text_slots || [];
  const entries = new Map();
  const slotBySuffix = (suffix) => slots.find((slot) => slot.slot_id.endsWith(suffix));
  const set = (suffix, text, reason, options = {}) => {
    const slot = slotBySuffix(suffix);
    if (!slot) return;
    entries.set(slot.slot_id, { text, reason, ...options });
  };
  const main = messagePack.main_text || screenText;
  const support = messagePack.support_text || "";
  const tag = messagePack.tag_text || "";
  const number = messagePack.number_value || "";
  const unit = messagePack.number_unit || "";
  const decor = messagePack.decor_text || "";
  const distinctSupport = textDistinctFrom(support, [main, tag]) ? support : "";
  const distinctTag = textDistinctFrom(tag, [main]) ? tag : "";
  const distinctDecor = textDistinctFrom(decor, [main, support, tag]) ? decor : "";

  switch (template.id) {
    case "mb1": {
      const numberText = number || fitVisualPhrase(main, 2);
      const unitText = unit || distinctSupport || distinctTag;
      set("text_1_0", distinctTag, "semantic_number_label");
      set("text_2_0", numberText, "semantic_number_value", {
        preserveExact: true,
        safeMax: visualChars(numberText),
      });
      set("text_3_0", unitText && textDistinctFrom(unitText, [distinctTag]) ? unitText : "", "semantic_number_unit");
      break;
    }
    case "mb10":
      set("text_1_0", main, "semantic_main_title");
      set("text_2_0", "", "clear_english_or_code_slot");
      set("text_3_0", distinctSupport || distinctTag || distinctDecor, "semantic_support_line");
      break;
    case "mb14":
      set("text_1_0", main, "semantic_main_effect_text");
      set("text_2_0", distinctTag || distinctDecor, "semantic_keyword_layer");
      set("text_3_0", distinctSupport && textDistinctFrom(distinctSupport, [distinctTag]) ? distinctSupport : "", "semantic_secondary_keyword_layer");
      break;
    case "mb17":
      set("text_1_0", distinctTag || distinctDecor, "semantic_short_label");
      set("text_2_0", main, "semantic_main_caption");
      break;
    case "mb18":
      set("text_1_0", distinctSupport || distinctTag, "semantic_support_prefix");
      set("text_2_0", main, "semantic_main_caption");
      set("text_3_0", distinctDecor && textDistinctFrom(distinctDecor, [distinctSupport, distinctTag]) ? distinctDecor : "", "semantic_decor_keyword");
      break;
    case "mb25":
      set("text_1_0", main, "semantic_main_phrase");
      set("text_2_0", distinctSupport || distinctTag || distinctDecor, "semantic_support_phrase");
      break;
    default:
      return buildContractSlotPlan({ template, screenText, messagePack, bigtextContract });
  }

  return sanitizeSlotPlan(slots.map((slot) => semanticSlotPlanEntry(slot, entries.get(slot.slot_id))));
};

const buildSlotPlan = ({
  template,
  screenText,
  segment,
  ttsText,
  visualPhrases = [],
  messagePack = null,
  semanticConservative = false,
  bigtextContract = null,
}) => {
  if (semanticConservative && messagePack) {
    const semanticPlan = buildSemanticSlotPlan({ template, screenText, messagePack, bigtextContract });
    if (semanticPlan) return semanticPlan;
  }
  const phraseSource = `${screenText}${ttsText || ""}`;
  const localPhrases = compactVisualPhrases([...visualPhrases, screenText]);
  const orderedPhrases = localPhrases.length
    ? localPhrases
    : compactVisualPhrases([
        ...orderedVisualPhrases({ text: ttsText || screenText, segment, max: 8 }),
        ...semanticPhrases({ text: ttsText || screenText, segment }),
        pickVisualPhrase({ text: phraseSource, segment, max: 8 }),
        screenText,
      ]);
  const candidates = orderedPhrases.length ? orderedPhrases : uniqueClean([screenText, pickVisualPhrase({ text: phraseSource, segment, max: 8 })]);
  const slotScore = (slot = {}) => {
    const max = Number(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 1);
    const scale = Math.min(3, Number(slot.clip?.scale?.x || 1) * Number(slot.clip?.scale?.y || slot.clip?.scale?.x || 1));
    const kindBonus = /phrase|styled|keyword/.test(slot.slot_kind || "") ? 1 : 0;
    const fitBonus = max >= visualChars(screenText) ? 5 : 0;
    const tinyPenalty = max <= 2 ? 7 : max <= 3 ? 2 : 0;
    const englishPenalty = slot.slot_kind === "english_or_code" ? (containsCjk(screenText) ? 50 : 6) : 0;
    return scale + Math.min(max, 12) * 0.45 + fitBonus + kindBonus - englishPenalty - tinyPenalty;
  };
  const primarySlotId = [...(template.text_slots || [])].sort((a, b) => slotScore(b) - slotScore(a))[0]?.slot_id || "";
  const chronologicalSlots = [...(template.text_slots || [])].sort((a, b) => {
    const startDiff = Number(a.target_timerange?.start || 0) - Number(b.target_timerange?.start || 0);
    if (startDiff) return startDiff;
    return slotScore(b) - slotScore(a);
  });
  const slotOrder = new Map(chronologicalSlots.map((slot, index) => [slot.slot_id, index]));
  const shortSlotCount = (template.text_slots || []).filter(
    (slot) => Number(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 1) <= 2,
  ).length;
  const splitPhrase = candidates[0] || pickVisualPhrase({ text: phraseSource, segment, max: Math.max(2, Math.min(8, shortSlotCount * 2)) });
  const slotLimit =
    hasManyTinySlots(template)
      ? Math.min(template.text_slots?.length || 0, visualChars(screenText) <= 3 ? 2 : 3)
      : Math.min(template.text_slots?.length || 0, Math.max(1, candidates.length + 1));
  const manyTinyTemplate = hasManyTinySlots(template);
  const tinyFillCount = manyTinyTemplate ? Math.min(shortSlotCount, Math.max(1, visualChars(screenText)), 5) : 0;
  let charCursor = 0;
  return (template.text_slots || []).map((slot) => {
    const policy = slot.replacement_policy || {};
    const max = Number(policy.safe_max_chars || slot.visual_chars || 1);
    const oneCharSlots = max <= 2 && visualChars(splitPhrase) >= shortSlotCount;
    const orderedIndex = Math.min(slotOrder.get(slot.slot_id) || 0, candidates.length - 1);
    const slotPhrase = candidates[orderedIndex] || candidates[0] || screenText;
    const slotRank = slotOrder.get(slot.slot_id) || 0;
    const contentSlot = max >= 3 && !oneCharSlots;
    const decorativeTinySlot = max <= 1 && !/^\d$/u.test(cleanForScreen(screenText));
    const baseShouldFill = manyTinyTemplate
      ? slotRank < tinyFillCount || contentSlot || slot.slot_id === primarySlotId
      : slotRank < slotLimit || slot.slot_id === primarySlotId;
    const shouldFill = baseShouldFill && !decorativeTinySlot;
    const raw = shouldFill
      ? oneCharSlots && (!manyTinyTemplate || slotRank < tinyFillCount)
        ? Array.from(cleanForScreen(splitPhrase)).slice(charCursor, charCursor + max).join("")
        : slotPhrase
      : "";
    if (shouldFill && oneCharSlots && (!manyTinyTemplate || slotRank < tinyFillCount)) charCursor += max;
    const replacement = lineFitText(raw || screenText, slot);
    const finalReplacement = shouldFill ? replacement : "";
    const replacementChars = visualChars(replacement);
    return {
      slot_id: slot.slot_id,
      original_text: slot.original_text,
      safe_max_chars: max,
      replacement_text: finalReplacement,
      replacement_chars: visualChars(finalReplacement),
      fit_status: visualChars(finalReplacement) <= max ? "fits" : "manual_review",
      preserve_line_breaks: Boolean(policy.preserve_line_breaks),
      preserve_style_ranges: Boolean(policy.preserve_style_ranges),
      reason: shouldFill
        ? slot.slot_id === primarySlotId
          ? "ordered_visual_phrase_primary_slot"
          : "ordered_visual_phrase_by_slot_timing"
        : "clear_unused_template_slot",
    };
  });
};

const behaviorSlotMap = (behaviorContract = null) =>
  new Map((behaviorContract?.text_slots || []).map((slot) => [slot.slot_id, slot]));

const behaviorGroupMap = (behaviorContract = null) => {
  const groups = new Map();
  for (const group of behaviorContract?.slot_groups || []) {
    for (const slotId of group.slot_ids || []) groups.set(slotId, group);
  }
  return groups;
};

const activeBehaviorGroups = (plan = [], behaviorContract = null) => {
  const groupBySlot = behaviorGroupMap(behaviorContract);
  const groups = new Map();
  for (const slot of plan) {
    if (!cleanForScreen(slot.replacement_text || "")) continue;
    const group = groupBySlot.get(slot.slot_id);
    const key = group?.group_id || "unknown";
    if (!groups.has(key)) groups.set(key, { group, slots: [] });
    groups.get(key).slots.push(slot);
  }
  return [...groups.values()];
};

const preferredBehaviorGroupId = ({ plan = [], behaviorContract = null, requiredText = "" }) => {
  const slotById = behaviorSlotMap(behaviorContract);
  const groups = activeBehaviorGroups(plan, behaviorContract);
  const required = cleanForScreen(requiredText);
  const scored = groups
    .map(({ group, slots }) => {
      const groupText = cleanForScreen(slots.map((slot) => slot.replacement_text || "").join(""));
      const requiredBonus = required && groupText.includes(required) ? 1000 : 0;
      const score = slots.reduce((sum, slot) => {
        const contractSlot = slotById.get(slot.slot_id) || {};
        const role = contractSlot.contract_role || "";
        const roleBonus =
          role === "main_bigtext"
            ? 100
            : role === "keyword_item"
              ? 72
              : role === "support_text"
                ? 38
                : role === "decor_or_optional_text"
                  ? 16
                  : 0;
        return sum + roleBonus + Number(contractSlot.scale || 1) * 12 + visualChars(slot.replacement_text || "");
      }, requiredBonus);
      return { group_id: group?.group_id || "unknown", order: Number(group?.order || 999), score };
    })
    .sort((a, b) => b.score - a.score || a.order - b.order);
  return scored[0]?.group_id || "";
};

const applyBehaviorContractToSlotPlan = ({ plan = [], behaviorContract = null, requiredText = "" }) => {
  if (!behaviorContract) return plan;
  if (behaviorContract.planner_policy?.sequence_ready) return plan;

  const activeGroups = activeBehaviorGroups(plan, behaviorContract);
  if (activeGroups.length <= 1) return plan;

  const groupBySlot = behaviorGroupMap(behaviorContract);
  const keepGroupId = preferredBehaviorGroupId({ plan, behaviorContract, requiredText });
  return plan.map((slot) => {
    const group = groupBySlot.get(slot.slot_id);
    const groupId = group?.group_id || "unknown";
    if (!cleanForScreen(slot.replacement_text || "") || groupId === keepGroupId) return slot;
    return {
      ...slot,
      replacement_text: "",
      replacement_chars: 0,
      fit_status: "fits",
      reason: "clear_non_sequence_behavior_group",
    };
  });
};

const materialRole = (material = {}) => {
  const text = `${material.role || ""} ${material.purpose || ""} ${material.capture_spec?.evidence_type || ""} ${material.capture_spec?.target_kind || ""}`.toLowerCase();
  if (/evidence|metric|demand|search|proof|xianyu/.test(text)) return "proof";
  if (/step|operation|path|tutorial|delivery|product/.test(text)) return "step";
  if (/comparison/.test(text)) return "comparison";
  if (/policy|rule|risk|compliance/.test(text)) return "risk_reference";
  return material.asset_id || material.task_id ? "demo" : "placeholder";
};

const materialStrength = (material = {}) => {
  if (!material || material.status !== "matched") return "none";
  const strength = material.capture_spec?.required_strength || "";
  if (strength === "strong") return "strong";
  if (strength === "medium") return "weak";
  return "strong";
};

const materialPlanFromRequirement = (material = {}, allowVisiblePlaceholders = false) => {
  if (material.status === "matched") {
    return {
      material_task_id: material.task_id || "",
      asset_id: material.asset_id || "",
      material_role: materialRole(material),
      source: material.acquisition_source || material.source || "local_upload",
      evidence_strength: materialStrength(material),
      status: "matched",
      required_for_video: Boolean(material.required_for_video),
      display_policy: "show_cropped_or_blurred_if_needed",
      privacy_level: material.privacy_level || "public",
      material,
    };
  }
  if (!allowVisiblePlaceholders) {
    return {
      material_task_id: material.task_id || "",
      asset_id: material.asset_id || "",
      material_role: "decoration",
      source: "missing_material_text_only_downgrade",
      evidence_strength: "missing",
      status: "deferred",
      required_for_video: false,
      original_required_for_video: Boolean(material.required_for_video),
      display_policy: "text_only_downgrade",
      privacy_level: material.privacy_level || "simulated",
      material,
    };
  }
  return {
    material_task_id: material.task_id || "",
    asset_id: material.asset_id || "",
    material_role: "placeholder",
    source: "generated_placeholder",
    evidence_strength: "none",
    status: "placeholder",
    required_for_video: Boolean(material.required_for_video),
    display_policy: "placeholder_visible",
    privacy_level: material.privacy_level || "simulated",
    material,
  };
};

const materialForScene = ({ segment, requirementsBySegment, seenMaterialSegments, allowVisiblePlaceholders = false }) => {
  const requirements = requirementsBySegment.get(segment.segment_id) || [];
  if (!requirements.length || seenMaterialSegments.has(segment.segment_id)) {
    return {
      material_role: "decoration",
      source: "none",
      evidence_strength: "not_required",
      status: "matched",
      required_for_video: false,
      display_policy: "none",
      privacy_level: "public",
    };
  }
  seenMaterialSegments.add(segment.segment_id);
  return materialPlanFromRequirement(requirements[0], allowVisiblePlaceholders);
};

const materialForSemanticBeat = ({ beat = {}, materialRequirementsByTask = new Map(), allowVisiblePlaceholders = false }) => {
  const need = beat.material_need || {};
  if (!need.required || need.status === "not_required") {
    return {
      material_role: "decoration",
      source: "none",
      evidence_strength: "not_required",
      status: "matched",
      required_for_video: false,
      display_policy: "none",
      privacy_level: "public",
    };
  }
  const material =
    materialRequirementsByTask.get(need.task_id || "") || {
      task_id: need.task_id || "",
      asset_id: need.asset_id || "",
      role: need.role || "",
      purpose: need.purpose || "",
      status: need.status === "matched" ? "matched" : need.status || "pending_capture",
      required_for_video: true,
      source: need.status || "semantic_beat_material_need",
      acquisition_source: need.status || "semantic_beat_material_need",
      privacy_level: need.privacy_level || "simulated",
      capture_spec: {
        target_label: need.purpose || need.role || need.task_id || "",
        required_strength: need.required ? "strong" : "",
      },
    };
  return materialPlanFromRequirement(material, allowVisiblePlaceholders);
};

const placeholderPlanFor = (materialPlan) => {
  if (materialPlan.status !== "placeholder") {
    return {
      needed: false,
      placeholder_type: "none",
      label: "",
      reason: "",
      replaced_material_task_id: "",
      must_replace_before_final: false,
    };
  }
  const label =
    materialPlan.material?.capture_spec?.target_label ||
    materialPlan.material?.purpose ||
    materialPlan.material?.query ||
    materialPlan.material_task_id ||
    "material";
  return {
    needed: true,
    placeholder_type: "image",
    label: `MISSING_MATERIAL:${label}`,
    reason: "required_material_is_not_matched_placeholder_keeps_planning_continuous_without_faking_evidence",
    replaced_material_task_id: materialPlan.material_task_id || "",
    must_replace_before_final: Boolean(materialPlan.required_for_video),
  };
};

const timingPolicyFor = ({ ttsSegment, template }) => {
  const ttsDuration = Number((Number(ttsSegment.end || 0) - Number(ttsSegment.start || 0)).toFixed(3));
  const timing = template.timing || {};
  let durationAction = "keep";
  if (ttsDuration > Number(timing.max_recommended_seconds || template.duration_seconds || ttsDuration) + 0.05) {
    durationAction = "extend_hold";
  }
  if (ttsDuration < Number(timing.min_recommended_seconds || 0) - 0.05) {
    durationAction = "compress";
  }
  return {
    tts_duration: ttsDuration,
    template_original_duration: Number(template.duration_seconds || 0),
    target_duration: ttsDuration,
    duration_action: durationAction,
    readability_status: durationAction === "keep" ? "readable" : "manual_review",
    frame_alignment: timing.frame_alignment || "30fps_recommended",
  };
};

const conflict = ({ id, sceneId, segmentId, type, severity = "warning", message, routeTo, fallbackUsed = false, fallbackDetail = "", requiredAction }) => ({
  conflict_id: id,
  scene_id: sceneId,
  source_segment_id: segmentId,
  type,
  severity,
  message,
  route_to: routeTo,
  fallback_used: fallbackUsed,
  fallback_detail: fallbackDetail,
  required_action: requiredAction,
});

const segmentLengths = (segments) => segments.map((segment) => Math.max(1, visualChars(segment.voice_text || segment.title)));

const assignTimelineSegments = (ttsSegments, rewriteSegments) => {
  const rewriteLengths = segmentLengths(rewriteSegments);
  const rewriteTotal = rewriteLengths.reduce((sum, value) => sum + value, 0) || rewriteSegments.length || 1;
  const rewriteCumulative = [];
  let rewriteCursor = 0;
  for (const length of rewriteLengths) {
    rewriteCursor += length;
    rewriteCumulative.push(rewriteCursor / rewriteTotal);
  }

  const ttsLengths = ttsSegments.map((segment) => Math.max(1, visualChars(segment.text)));
  const ttsTotal = ttsLengths.reduce((sum, value) => sum + value, 0) || ttsSegments.length || 1;
  let ttsCursor = 0;

  return ttsSegments.map((tts, ttsIndex) => {
    const midpoint = (ttsCursor + ttsLengths[ttsIndex] / 2) / ttsTotal;
    ttsCursor += ttsLengths[ttsIndex];
    const segmentIndex = Math.min(
      rewriteSegments.length - 1,
      rewriteCumulative.findIndex((boundary) => midpoint <= boundary),
    );
    const safeIndex = segmentIndex < 0 ? rewriteSegments.length - 1 : segmentIndex;
    return {
      tts,
      ttsIndex,
      segment: rewriteSegments[safeIndex] || rewriteSegments.at(-1),
      segmentIndex: safeIndex,
    };
  });
};

const expandTimelineAssignmentsForVisuals = (assignments) => {
  const expanded = [];
  for (const assignment of assignments) {
    const phrases = orderedVisualPhrases({ text: assignment.tts.text, segment: assignment.segment, max: 8 });
    const visualPhrases = phrases.length ? phrases : [fitVisualPhrase(assignment.tts.text, 8)];
    const start = Number(assignment.tts.start || 0);
    const end = Number(assignment.tts.end || start);
    const duration = Math.max(0, end - start);
    const weights = visualPhrases.map((phrase) => Math.max(1, visualChars(phrase)));
    const totalWeight = weights.reduce((sum, value) => sum + value, 0) || 1;
    let cursor = start;

    for (const [phraseIndex, phrase] of visualPhrases.entries()) {
      const phraseDuration = phraseIndex === visualPhrases.length - 1 ? end - cursor : (duration * weights[phraseIndex]) / totalWeight;
      const nextEnd = phraseIndex === visualPhrases.length - 1 ? end : cursor + phraseDuration;
      if (nextEnd > cursor) {
        expanded.push({
          ...assignment,
          tts: {
            ...assignment.tts,
            text: phrase,
            voice_text: assignment.tts.text,
            visual_phrase: phrase,
            visual_phrase_index: phraseIndex,
            visual_phrase_count: visualPhrases.length,
            original_start: assignment.tts.start,
            original_end: assignment.tts.end,
            start: Number(cursor.toFixed(3)),
            end: Number(nextEnd.toFixed(3)),
          },
        });
      }
      cursor = nextEnd;
    }
  }
  return expanded;
};

const sceneDuration = (item) => Number(item.tts.end || 0) - Number(item.tts.start || 0);

const groupTimelineAssignments = (assignments) => {
  const minVisualSeconds = 1.1;
  const maxGroupedSeconds = 3.2;
  const groups = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const text = current.items.map((item) => item.tts.text).join("");
    const voiceText = uniqueRawByClean(current.items.map((item) => item.tts.voice_text || item.tts.text)).join("");
    const visualPhrases = uniqueClean(current.items.flatMap((item) => item.tts.visual_phrase || orderedVisualPhrases({ text: item.tts.text, segment: current.segment, max: 8 })));
    groups.push({
      tts: {
        text,
        voice_text: voiceText || text,
        start: current.items[0].tts.start,
        end: current.items.at(-1).tts.end,
      },
      ttsIndexes: current.items.map((item) => item.ttsIndex),
      visual_phrases: visualPhrases,
      visual_phrase_indexes: current.items.map((item) => item.tts.visual_phrase_index).filter((value) => value !== undefined),
      segment: current.segment,
      segmentIndex: current.segmentIndex,
      grouped_count: current.items.length,
    });
    current = null;
  };

  for (const assignment of assignments) {
    if (!current) {
      current = {
        segment: assignment.segment,
        segmentIndex: assignment.segmentIndex,
        items: [assignment],
      };
      continue;
    }

    const sameSegment = current.segment?.segment_id === assignment.segment?.segment_id;
    const sameSourceTts = current.items.every((item) => item.ttsIndex === assignment.ttsIndex);
    const currentDuration = Number(current.items.at(-1).tts.end || 0) - Number(current.items[0].tts.start || 0);
    const wouldDuration = Number(assignment.tts.end || 0) - Number(current.items[0].tts.start || 0);
    const shouldMergeShortScene = sameSegment && sameSourceTts && currentDuration < minVisualSeconds && wouldDuration <= maxGroupedSeconds;
    const shouldMergeVeryShortNext =
      sameSegment &&
      sameSourceTts &&
      sceneDuration(assignment) < minVisualSeconds &&
      currentDuration + sceneDuration(assignment) <= maxGroupedSeconds;

    if (shouldMergeShortScene || shouldMergeVeryShortNext) {
      current.items.push(assignment);
      continue;
    }

    flush();
    current = {
      segment: assignment.segment,
      segmentIndex: assignment.segmentIndex,
      items: [assignment],
    };
  }

  flush();
  return groups;
};

const parseTtsIndex = (id = "") => {
  const match = String(id || "").match(/tts_(\d+)/u);
  return match ? Number(match[1]) - 1 : -1;
};

const splitSemanticList = (value = "") =>
  String(value || "")
    .replace(/->|=>|→/g, "/")
    .split(/[\/|、，,;；]/u)
    .map((item) => cleanForScreen(item))
    .filter((item) => visualChars(item) >= 2);

const compactClaimCandidate = (beat = {}, refs = []) => {
  const scoped = cleanForScreen(`${beat.main_claim || ""}${beat.voice_summary || ""}${beat.voice_text || ""}`);
  const role = `${beat.editorial_role || ""} ${beat.role_family || ""}`.toLowerCase();
  const rules = [
    [/标价.*?真实|真实.*?价|成交价/u, ["真实成交价", "问真实价"]],
    [/想要.*?浏览|浏览.*?想要/u, ["想要浏览", "需求信号"]],
    [/四件事|卖什么|怎么交付|怎么执行/u, ["卖什么", "怎么交付", "怎么执行"]],
    [/不是.*?修手机|不是.*?卖手机/u, ["不是修手机", "不是卖手机"]],
    [/资料链接|解决.*?路径/u, ["资料链接", "解决路径"]],
    [/误删|分手|换手机|取证/u, ["误删换机", "取证场景"]],
    [/百分百恢复|承诺结果|夸大/u, ["不承诺结果", "风险边界"]],
    [/资料和工具路径|工具路径/u, ["工具路径", "交付边界"]],
    [/网盘拉新|自动发货/u, ["网盘拉新", "自动发货"]],
  ];
  for (const [pattern, candidates] of rules) {
    if (pattern.test(scoped)) {
      const phrase = firstDistinctPhrase(candidates, refs, 6);
      if (phrase) return phrase;
    }
  }
  if (/risk|warning|boundary/.test(role)) return firstDistinctPhrase(["风险边界", "不承诺结果"], refs, 6);
  if (/proof|demand/.test(role)) return firstDistinctPhrase(["需求信号", "截图证明"], refs, 6);
  if (/method|flow|step|process|resource|delivery/.test(role)) return firstDistinctPhrase(["操作路径", "交付方式"], refs, 6);
  return firstDistinctPhrase([beat.main_claim], refs, 6);
};

const semanticPhaseCandidates = (beat = {}) => {
  const main = cleanForScreen(beat.display_keyword || beat.main_claim || "");
  const refs = [];
  const add = (items, role, max = 6) => {
    for (const item of asArray(items)) {
      const source = cleanForScreen(item);
      const fitted = fitVisualPhrase(source, max);
      if (!fitted || visualChars(fitted) < 2) continue;
      if (!textDistinctFrom(fitted, refs)) continue;
      refs.push(fitted);
      phases.push({ text: fitted, phase_role: role });
    }
  };
  const phases = [];
  add(main, "main", 8);

  const numberParts = splitSemanticList(beat.number_anchor);
  const supportParts = splitSemanticList(semanticSupportForScreen(beat.support_label));
  const role = `${beat.editorial_role || ""} ${beat.role_family || ""}`.toLowerCase();

  if (/price|calculation/.test(role)) {
    add(numberParts.slice(0, 2), "number_anchor", 6);
    add(compactClaimCandidate(beat, refs), "support_claim", 6);
  } else if (/demand|proof/.test(role)) {
    add(numberParts.slice(0, 2), "proof_number", 6);
    add(supportParts.slice(0, 2), "support_label", 6);
    add(compactClaimCandidate(beat, refs), "support_claim", 6);
  } else if (/framework|flow|step|process|method|resource|delivery|traffic|execution|setup/.test(role)) {
    add(supportParts.slice(0, 3), "support_label", 6);
    add(compactClaimCandidate(beat, refs), "support_claim", 6);
  } else if (/risk|warning|boundary|trust/.test(role)) {
    add(supportParts.slice(0, 4), "support_label", 6);
    add(compactClaimCandidate(beat, refs), "risk_boundary", 6);
  } else {
    add(supportParts.slice(0, 4), "support_label", 6);
    add(numberParts.slice(0, 4), "number_anchor", 6);
    add(compactClaimCandidate(beat, refs), "support_claim", 6);
  }
  add(orderedVisualPhrases({ text: [beat.main_claim, beat.voice_summary].filter(Boolean).join(" "), max: 6 }).slice(0, 8), "claim_phrase", 6);

  return phases.length ? phases : [{ text: main || cleanForScreen(beat.main_claim || ""), phase_role: "main" }].filter((item) => item.text);
};

const phaseCountForBeat = (duration, candidatesLength) => {
  const countByHold = Math.ceil(Math.max(0, Number(duration || 0)) / SEMANTIC_SCREEN_TARGET_SECONDS);
  const historicalCount =
    duration >= 15 && candidatesLength >= 4
      ? 4
      : duration >= 9 && candidatesLength >= 3
        ? 3
        : duration >= 7
          ? 2
          : 1;
  return Math.max(1, Math.min(candidatesLength, Math.max(historicalCount, countByHold)));
};

const isShortDataPhase = (phase = {}) =>
  String(phase.phase_role || "").includes("number") ||
  /^\d+(?:\.\d+)?(?:万)?$/u.test(cleanForScreen(phase.text || ""));

const maxPhaseDuration = (phase = {}) => {
  const role = String(phase.phase_role || "");
  if (isShortDataPhase(phase)) return NUMBER_SCREEN_TARGET_SECONDS;
  if (/support_label|support_claim|risk_boundary|claim_phrase|main/u.test(role)) return SEMANTIC_SCREEN_TARGET_SECONDS;
  return SEMANTIC_SCREEN_TARGET_SECONDS;
};

const splitBeatTiming = ({ start, end, phases = [] }) => {
  const duration = Math.max(0, Number(end || 0) - Number(start || 0));
  const safeCount = Math.max(1, phases.length || 1);
  const allocations = new Array(safeCount).fill(0);
  let remaining = duration;
  const flexible = new Set(Array.from({ length: safeCount }, (_, index) => index));
  while (flexible.size > 1) {
    const even = remaining / flexible.size;
    let changed = false;
    for (const index of [...flexible]) {
      const cap = maxPhaseDuration(phases[index]);
      if (cap && even > cap) {
        allocations[index] = cap;
        remaining -= cap;
        flexible.delete(index);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const even = flexible.size ? remaining / flexible.size : 0;
  for (const index of flexible) allocations[index] = even;

  const result = [];
  let cursor = Number(start || 0);
  for (let index = 0; index < safeCount; index += 1) {
    const nextEnd = index === safeCount - 1 ? Number(end || 0) : cursor + allocations[index];
    result.push({
      start: Number(cursor.toFixed(3)),
      end: Number(nextEnd.toFixed(3)),
    });
    cursor = nextEnd;
  }
  return result;
};

const buildSemanticBeatVisualPhases = (beat = {}) => {
  const start = Number(beat.start || 0);
  const end = Number(beat.end || start);
  const duration = Math.max(0, end - start);
  const candidates = semanticPhaseCandidates(beat);
  const count = phaseCountForBeat(duration, candidates.length);
  const selected = candidates.slice(0, count);
  const ranges = splitBeatTiming({ start, end, phases: selected });
  return selected.map((phase, index) => {
    const phaseId = `${beat.beat_id || "beat"}_phase_${String(index + 1).padStart(2, "0")}`;
    const phaseBeat = {
      ...beat,
      parent_beat_id: beat.beat_id || "",
      beat_id: phaseId,
      display_keyword: phase.text,
      support_label: index === 0 ? beat.support_label || "" : "",
      number_anchor: phase.phase_role.includes("number") ? phase.text : beat.number_anchor || "",
      start: ranges[index].start,
      end: ranges[index].end,
      source_beat_start: start,
      source_beat_end: end,
      visual_phase: {
        phase_id: phaseId,
        parent_beat_id: beat.beat_id || "",
        phase_index: index + 1,
        phase_count: selected.length,
        phase_role: phase.phase_role,
        phase_text: phase.text,
        parent_display_keyword: beat.display_keyword || "",
        screen_family: beat.role_family || beat.editorial_role || "",
      },
    };
    return phaseBeat;
  });
};

const buildVisualUnitsFromSemanticBeats = ({ semanticBeats = {}, rewriteSegments = [] } = {}) => {
  const segmentById = new Map(rewriteSegments.map((segment, index) => [segment.segment_id, { segment, index }]));
  return (semanticBeats.beats || [])
    .filter((beat) => Number(beat.end) > Number(beat.start))
    .flatMap((beat, index) => buildSemanticBeatVisualPhases(beat).map((phaseBeat) => ({ phaseBeat, index })))
    .map(({ phaseBeat: beat, index }) => {
      const segmentMatch = segmentById.get(beat.source_segment_id || "") || {
        segment: rewriteSegments[Math.min(index, rewriteSegments.length - 1)] || rewriteSegments[0] || {},
        index: Math.min(index, Math.max(0, rewriteSegments.length - 1)),
      };
      const visualPhrases = compactVisualPhrases([
        beat.display_keyword,
        semanticSupportForScreen(beat.support_label),
        semanticSupportForScreen(beat.number_anchor),
        beat.main_claim,
      ]);
      const ttsIndexes = (beat.source_sentence_ids || []).map(parseTtsIndex).filter((value) => value >= 0);
      return {
        tts: {
          text: beat.display_keyword || beat.main_claim || beat.voice_summary || beat.voice_text || segmentMatch.segment.title || "",
          voice_text: beat.voice_text || beat.voice_summary || "",
          start: Number(Number(beat.start || 0).toFixed(3)),
          end: Number(Number(beat.end || 0).toFixed(3)),
          visual_phrase: beat.display_keyword || "",
          semantic_beat_id: beat.beat_id || "",
        },
        ttsIndexes,
        source_sentence_ids: beat.source_sentence_ids || [],
        visual_phrases: visualPhrases.length ? visualPhrases : [beat.display_keyword || beat.main_claim || ""].filter(Boolean),
        segment: segmentMatch.segment,
        segmentIndex: segmentMatch.index,
        grouped_count: Math.max(1, ttsIndexes.length),
        semantic_beat: beat,
      };
    });
};

const validatePlannerOutput = ({
  storyboard,
  conflicts,
  catalogById,
  bigtextContractsById = new Map(),
  stabilityById = new Map(),
  behaviorContractsById = new Map(),
  templateVisualFeedbackById = new Map(),
  templateReplacementVisualAtlasById = new Map(),
  templateReplacementVisualAtlasRequired = false,
  templateSlotAdjustmentRulesById = new Map(),
  templateVisualEvidenceGatesById = new Map(),
}) => {
  const failedRules = [];
  const warnings = [];
  const manualReviewItems = [];
  const passedRules = [];
  const addPassed = (rule) => {
    if (!passedRules.includes(rule)) passedRules.push(rule);
  };
  const semanticStoryboard = storyboard.scenes.some((scene) => scene.semantic_beat);
  const strictNumberSceneCount = storyboard.scenes.filter((scene) => requiresNumberTemplate(scene.message_pack || {})).length;
  const numberTemplateRequirement = summarizeNumberTemplateRequirement({
    templates: Array.from(catalogById.values()),
    bigtextContractsById,
    templateReplacementVisualAtlasById,
    templateSlotAdjustmentRulesById,
    templateVisualEvidenceGatesById,
  });

  if (!storyboard.scenes.length) {
    failedRules.push({ rule: "non_empty_scenes", message: "No scenes generated." });
  } else {
    addPassed("non_empty_scenes");
  }

  if (strictNumberSceneCount && !numberTemplateRequirement.ok) {
    failedRules.push({
      rule: "number_template_pool_minimum",
      message: `Strict number screens exist (${strictNumberSceneCount}), but only ${numberTemplateRequirement.qualified_count} qualified number templates are available; required ${NUMBER_TEMPLATE_REQUIREMENT.required_count}.`,
      details: numberTemplateRequirement,
    });
  }

  const templateCounts = new Map();
  for (const scene of storyboard.scenes) {
    templateCounts.set(scene.template_id, (templateCounts.get(scene.template_id) || 0) + 1);
  }
  const minUniqueTemplates =
    storyboard.scenes.length >= 120
      ? MIN_FULL_VIDEO_UNIQUE_TEMPLATES
      : storyboard.scenes.length >= 60
        ? 10
        : storyboard.scenes.length >= 30
          ? 8
          : Math.min(4, storyboard.scenes.length);
  if (templateCounts.size < minUniqueTemplates) {
    failedRules.push({
      rule: "template_diversity_min",
      message: `Only ${templateCounts.size} unique templates used; required at least ${minUniqueTemplates} before draft generation.`,
      details: Object.fromEntries([...templateCounts.entries()].sort((a, b) => b[1] - a[1])),
    });
  }
  const maxTemplateUsageRatio = storyboard.scenes.length >= 60 ? MAX_FULL_VIDEO_TEMPLATE_USAGE_RATIO : 0.35;
  for (const [templateId, count] of templateCounts.entries()) {
    const ratio = storyboard.scenes.length ? count / storyboard.scenes.length : 0;
    if (ratio > maxTemplateUsageRatio) {
      failedRules.push({
        rule: "template_usage_ratio",
        template_id: templateId,
        message: `${templateId} is used ${count} times (${Number((ratio * 100).toFixed(1))}%), above ${Number((maxTemplateUsageRatio * 100).toFixed(1))}% limit.`,
      });
    }
  }

  for (const scene of storyboard.scenes) {
    const template = catalogById.get(scene.template_id);
    const bigtextContract = bigtextContractsById.get(scene.template_id);
    const stabilityRow = stabilityById.get(scene.template_id);
    const behaviorContract = behaviorContractsById.get(scene.template_id);
    const visualFeedbackRow = templateVisualFeedbackById.get(scene.template_id);
    const replacementAtlasRow = templateReplacementVisualAtlasById.get(scene.template_id);
    const visualEvidenceGate = templateVisualEvidenceGatesById.get(scene.template_id);
    if (!template) {
      failedRules.push({ rule: "template_exists", scene_id: scene.scene_id, message: "Template ID not found in catalog." });
      continue;
    }
    if (templateReplacementVisualAtlasRequired && !replacementAtlasRow) {
      failedRules.push({
        rule: "template_replacement_visual_atlas_exists",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `${scene.template_id} has no replacement-stress visual atlas evidence; automatic main-screen use is blocked.`,
      });
    }
    if (!stabilityRow) {
      failedRules.push({
        rule: "template_stability_contract_exists",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: "Template has no stability contract.",
      });
    } else if (!isTemplateAutoPlannerAllowed({ stabilityRow, replacementAtlasRow })) {
      failedRules.push({
        rule: "template_stability_gate",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `${scene.template_id} is not allowed by stability contract or replacement-stress visual atlas.`,
        details: {
          stability_grade: stabilityRow.grade,
          stability_auto_allowed: Boolean(stabilityRow.planner_policy?.automatic_planner_allowed),
          replacement_use_level: replacementAtlasRow?.recommended_policy?.use_level || "",
          replacement_visual_weight: replacementAtlasRow?.metrics?.visual_weight || "",
        },
      });
    }
    if (!behaviorContract) {
      failedRules.push({
        rule: "template_behavior_contract_exists",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: "Template has no behavior contract.",
      });
    } else {
      if (!isBehaviorPlannerAllowedForTemplate({ behaviorContract, replacementAtlasRow })) {
        failedRules.push({
          rule: "template_behavior_auto_gate",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} behavior contract and replacement-stress atlas do not allow automatic planner use.`,
          details: {
            behavior_auto_allowed: Boolean(behaviorContract.planner_policy?.automatic_planner_allowed),
            relationship: behaviorContract.timing_contract?.relationship || "",
            replacement_use_level: replacementAtlasRow?.recommended_policy?.use_level || "",
            replacement_visual_weight: replacementAtlasRow?.metrics?.visual_weight || "",
          },
        });
      }
      if (behaviorContract.planner_policy?.sequence_ready && behaviorContract.timing_contract?.relationship !== "staggered") {
        failedRules.push({
          rule: "template_behavior_sequence_contract_consistency",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: "Only original staggered templates may be sequence-ready.",
        });
      }
      const activeGroups = activeBehaviorGroups(scene.text_slot_plan || [], behaviorContract);
      if (activeGroups.length > 1 && !behaviorContract.planner_policy?.sequence_ready) {
        failedRules.push({
          rule: "template_behavior_multigroup_requires_sequence_ready",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} uses ${activeGroups.length} source timing groups but is not sequence-ready.`,
          details: activeGroups.map((item) => item.group?.group_id || "unknown"),
        });
      }
      if (behaviorContract.timing_contract?.relationship === "simultaneous" && behaviorContract.planner_policy?.sequence_ready) {
        failedRules.push({
          rule: "template_behavior_no_simultaneous_sequence",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: "Originally simultaneous templates must not be marked sequence-ready.",
        });
      }
    }
    if (!template.readable) {
      failedRules.push({ rule: "template_readable", scene_id: scene.scene_id, message: "Template is not readable." });
    }
    if (scene.template_tier === "blocked") {
      failedRules.push({ rule: "no_blocked_template", scene_id: scene.scene_id, message: "Blocked template used." });
    }
    if (scene.template_tier === "file_safe_unopened") {
      warnings.push({
        rule: "file_safe_unopened_template",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: "Template is file-level safe but not manually accepted.",
      });
      manualReviewItems.push({ scene_id: scene.scene_id, type: "template", message: "Open-test template before production use." });
    }
    if (scene.template_tier === "accepted_with_complex_risk") {
      warnings.push({
        rule: "accepted_complex_template",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: "Accepted template still has complex-risk tags; retest duration stretch later.",
      });
    }
    if (
      visualEvidenceGateBlocksAnyUse(visualEvidenceGate, ["automatic_main_screen"])
    ) {
      failedRules.push({
        rule: "template_visual_evidence_gate",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `${scene.template_id} is blocked for automatic main-screen use by current visual evidence gate.`,
        details: visualEvidenceGateSummary(visualEvidenceGate),
      });
    }
    if (
      visualEvidenceGateBlocksAnyUse(visualEvidenceGate, ["single_static_keyword_hold"]) &&
      scene.message_pack?.allow_limited_auto_phase_template !== true
    ) {
      failedRules.push({
        rule: "template_visual_evidence_gate",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `${scene.template_id} is limited-auto and blocked unless the scene explicitly allows phase-aware template use.`,
        details: visualEvidenceGateSummary(visualEvidenceGate),
      });
    }
    if (
      requiresNumberTemplate(scene.message_pack || {}) &&
      visualEvidenceGateBlocksAnyUse(visualEvidenceGate, [
        "strict_number_main",
        "production_number_template",
        "number_value",
        "number_main_conversion",
      ])
    ) {
      failedRules.push({
        rule: "template_visual_evidence_gate",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `${scene.template_id} is blocked for number/template-conversion use by current visual evidence gate.`,
        details: visualEvidenceGateSummary(visualEvidenceGate),
      });
    }
    if (!isJianying59ExportSafeTemplate(template)) {
      failedRules.push({
        rule: "jianying_5_9_effect_template_blocked",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `${scene.template_id} contains ${templateEffectCount(template)} effect material(s); 5.9 export probe fails on effect-bearing generated templates.`,
      });
    }
    if (visualFeedbackRow) {
      const feedbackCheck = templateVisualFeedbackPenalty({
        feedback: visualFeedbackRow,
        messagePack: scene.message_pack || {},
        targetDuration: Number(scene.duration || 0),
      });
      if (feedbackCheck.blocked) {
        failedRules.push({
          rule: "mp4_visual_feedback_template_blocked",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} is blocked for this phase by recent exported-MP4 visual feedback.`,
          details: {
            reasons: feedbackCheck.reasons,
            risk_tags: visualFeedbackRow.risk_tags || [],
            planner_policy: visualFeedbackRow.planner_policy || {},
          },
        });
      } else if (feedbackCheck.penalty >= 250) {
        warnings.push({
          rule: "mp4_visual_feedback_template_risk",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} has recent MP4 visual-risk penalty ${Number(feedbackCheck.penalty.toFixed(1))}.`,
          details: {
            reasons: feedbackCheck.reasons,
            risk_tags: visualFeedbackRow.risk_tags || [],
          },
        });
      }
    }
    if (replacementAtlasRow) {
      const atlasCheck = templateReplacementVisualAtlasPenalty({
        atlasRow: replacementAtlasRow,
        messagePack: scene.message_pack || {},
        targetDuration: Number(scene.duration || 0),
      });
      if (atlasCheck.blocked) {
        failedRules.push({
          rule: "replacement_visual_atlas_template_blocked",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} is blocked for this screen by replacement-stress visual atlas evidence.`,
          details: {
            reasons: atlasCheck.reasons,
            visual_weight: replacementAtlasRow.metrics?.visual_weight || "",
            motion_profile: replacementAtlasRow.motion_profile || "",
            risk_tags: replacementAtlasRow.risk_tags || [],
            recommended_policy: replacementAtlasRow.recommended_policy || {},
          },
        });
      } else if (atlasCheck.penalty >= 350) {
        warnings.push({
          rule: "replacement_visual_atlas_template_risk",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} has replacement-stress visual-risk penalty ${Number(atlasCheck.penalty.toFixed(1))}.`,
          details: {
            reasons: atlasCheck.reasons,
            visual_weight: replacementAtlasRow.metrics?.visual_weight || "",
            motion_profile: replacementAtlasRow.motion_profile || "",
            risk_tags: replacementAtlasRow.risk_tags || [],
          },
        });
      }
    }

    const slotTemplateRule = templateSlotAdjustmentRulesById.get(scene.template_id);
    if (templateSlotAdjustmentRulesById.size && !slotTemplateRule) {
      failedRules.push({
        rule: "template_slot_adjustment_exists",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: "Template has no slot adjustment rule row.",
      });
    } else if (slotTemplateRule) {
      const slotTemplateCheck = slotAdjustmentTemplatePenalty({
        templateRule: slotTemplateRule,
        messagePack: scene.message_pack || {},
        semanticConservative: semanticStoryboard,
      });
      if (slotTemplateCheck.blocked) {
        failedRules.push({
          rule: "template_slot_adjustment_auto_gate",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} is blocked by slot adjustment rules for this scene.`,
          reasons: slotTemplateCheck.reasons,
          automatic_use_level: slotTemplateRule.automatic_use_level || "",
        });
      }
    }

    const screenCapacity = semanticStoryboard
      ? semanticMainCapacity(template, bigtextContract)
      : Number(bigtextContract?.large_text_policy?.max_main_chars || 0) || maxSlotChars(template, scene.screen_text || "");
    if (visualChars(scene.screen_text || "") > screenCapacity) {
      failedRules.push({
        rule: "template_main_text_capacity",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `Screen text exceeds usable non-English text capacity: ${scene.screen_text}`,
      });
    }
    if (bigtextContract) {
      const policy = bigtextContract.large_text_policy || {};
      const mainText = scene.message_pack?.main_text || scene.screen_text || "";
      const mainChars = visualChars(mainText);
      const intent = scene.message_pack?.visual_intent || "";
      const strictNumberTemplate = requiresNumberTemplate(scene.message_pack || {});
      const effectiveIntent = intent === "data_emphasis" && !strictNumberTemplate ? "single_title" : intent;
      const primaryCapacity = primaryMainSlotCapacity(bigtextContract) || Number(policy.max_main_chars || 0);
      const contractMainCapacity = Math.max(Number(policy.max_main_chars || 0), primaryCapacity);
      if (mainChars > contractMainCapacity) {
        failedRules.push({
          rule: "bigtext_main_capacity",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} can show ${contractMainCapacity} main chars, but got ${mainChars}: ${mainText}`,
        });
      }
      if (scene.semantic_beat && !strictNumberTemplate && mainChars > primaryCapacity) {
        failedRules.push({
          rule: "semantic_main_slot_capacity",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} primary display slot can show ${primaryCapacity} chars, but semantic main text has ${mainChars}: ${mainText}`,
        });
      }
      const semanticMainText = cleanForScreen(scene.semantic_beat?.display_keyword || mainText);
      const renderedSlotText = activeSlotDisplayText(scene);
      const semanticNumberValueVisible =
        strictNumberTemplate &&
        scene.message_pack?.number_value &&
        renderedSlotText.includes(cleanForScreen(scene.message_pack.number_value));
      if (scene.semantic_beat && semanticMainText && !semanticNumberValueVisible && !renderedSlotText.includes(semanticMainText)) {
        failedRules.push({
          rule: "semantic_beat_main_text_visible",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `Semantic main text is not fully visible in planned slots: ${semanticMainText} -> ${renderedSlotText || "(empty)"}`,
        });
      }
      if (effectiveIntent && !(policy.allowed_visual_intents || []).includes(effectiveIntent)) {
        failedRules.push({
          rule: "bigtext_intent_allowed",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `${scene.template_id} does not allow visual intent ${effectiveIntent}.`,
        });
      }
      if (strictNumberTemplate && !policy.data_emphasis_allowed) {
        failedRules.push({
          rule: "data_bigtext_requires_number_template",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: "Data/number emphasis must use a number-capable template.",
        });
      }
      const intentionalNumberOnly =
        scene.message_pack?.number_value &&
        cleanForScreen(mainText) === cleanForScreen(scene.message_pack.number_value);
      if (!intentionalNumberOnly && looksLikeRawPrefixTruncation(scene.message_pack?.source_text || asArray(scene.visual_phrases)[0] || scene.voice_text, mainText)) {
        failedRules.push({
          rule: "bad_bigtext_prefix_truncation",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `Big text looks like a raw prefix cut: ${mainText}`,
        });
      }
      for (const qualityIssue of checkBigTextQuality(mainText, {
        sourceText: scene.message_pack?.source_text || asArray(scene.visual_phrases)[0] || "",
        voiceText: scene.voice_text || "",
        maxChars: policy.max_main_chars || 8,
      })) {
        failedRules.push({
          rule: qualityIssue.rule,
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: qualityIssue.message,
          suggestion: qualityIssue.suggestion || "",
        });
      }
    }

    const sourceVisualPhrase = cleanForScreen(scene.message_pack?.main_text || asArray(scene.visual_phrases)[0] || "");
    if (sourceVisualPhrase) {
      const sourceChars = visualChars(sourceVisualPhrase);
      const screenChars = visualChars(scene.screen_text || "");
      const minSemanticChars = sourceChars >= 5 && sourceChars <= 8 ? Math.ceil(sourceChars * 0.65) : 0;
      const expectedScreenText = cleanForScreen(scene.semantic_beat ? sourceVisualPhrase : fitVisualPhrase(sourceVisualPhrase, semanticMainCapacity(template, bigtextContract)));
      const semanticallyFitted = expectedScreenText && cleanForScreen(scene.screen_text || "") === expectedScreenText;
      if (minSemanticChars && screenChars < minSemanticChars && !semanticallyFitted) {
        failedRules.push({
          rule: "screen_text_semantic_length",
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          message: `Screen text lost too much semantic content: ${sourceVisualPhrase} -> ${scene.screen_text}`,
        });
      }
      for (const decimalMatch of sourceVisualPhrase.matchAll(/\d+\.\d+/gu)) {
        if (!cleanForScreen(scene.screen_text || "").includes(decimalMatch[0])) {
          failedRules.push({
            rule: "key_number_preserved",
            scene_id: scene.scene_id,
            template_id: scene.template_id,
            message: `Screen text lost decimal number ${decimalMatch[0]} from ${sourceVisualPhrase}.`,
          });
        }
      }
    }

    for (const slot of scene.text_slot_plan || []) {
      if (slot.replacement_chars > slot.safe_max_chars) {
        failedRules.push({
          rule: "slot_text_capacity",
          scene_id: scene.scene_id,
          slot_id: slot.slot_id,
          message: "Replacement text exceeds slot capacity.",
        });
      }
      if (isWeakSingleCharSlot(slot)) {
        failedRules.push({
          rule: "weak_single_char_slot",
          scene_id: scene.scene_id,
          slot_id: slot.slot_id,
          template_id: scene.template_id,
          message: `Weak single-character slot text should be cleared or replaced with a complete phrase: ${slot.replacement_text}`,
        });
      }
      const hasReplacement = Boolean(cleanForScreen(slot.replacement_text || ""));
      if (hasReplacement && templateSlotAdjustmentRulesById.size && !slot.slot_adjustment?.enabled) {
        failedRules.push({
          rule: "slot_adjustment_attached",
          scene_id: scene.scene_id,
          slot_id: slot.slot_id,
          template_id: scene.template_id,
          message: "Active text slot is missing slot adjustment evidence.",
        });
      }
      if (hasReplacement && slot.slot_adjustment?.status === "blocked") {
        failedRules.push({
          rule: "slot_adjustment_hard_block",
          scene_id: scene.scene_id,
          slot_id: slot.slot_id,
          template_id: scene.template_id,
          message: `Slot ${slot.slot_id} is blocked for ${slot.slot_adjustment.use}.`,
          hard_blocks: slot.slot_adjustment.hard_blocks || [],
          allowed: slot.slot_adjustment.allowed || "",
        });
      }
      if (hasReplacement && slot.slot_adjustment?.status === "manual_review") {
        failedRules.push({
          rule: "slot_adjustment_manual_review",
          scene_id: scene.scene_id,
          slot_id: slot.slot_id,
          template_id: scene.template_id,
          message: `Slot ${slot.slot_id} requires manual review for ${slot.slot_adjustment.use}.`,
          allowed: slot.slot_adjustment.allowed || "",
        });
      }
    }

    const hasPlaceholder = scene.material_plan?.status === "placeholder" || scene.placeholder_plan?.needed;
    if (hasPlaceholder && !scene.placeholder_plan?.needed) {
      failedRules.push({ rule: "placeholder_marked", scene_id: scene.scene_id, message: "Placeholder material is not marked." });
    }
    if (hasPlaceholder) {
      warnings.push({ rule: "placeholder_used", scene_id: scene.scene_id, message: scene.placeholder_plan?.label || "Placeholder used." });
      manualReviewItems.push({ scene_id: scene.scene_id, type: "material", message: scene.placeholder_plan?.label || "Replace placeholder before final." });
    }
    if (scene.material_plan?.status === "deferred") {
      warnings.push({
        rule: "missing_material_text_only_downgrade",
        scene_id: scene.scene_id,
        message: scene.material_plan?.material_task_id || "Missing material downgraded to text-only draft scene.",
      });
      manualReviewItems.push({
        scene_id: scene.scene_id,
        type: "material",
        message: "Upload the missing material before final production, or confirm this segment can stay text-only.",
      });
    }
    if (scene.timing_policy?.readability_status === "manual_review") {
      warnings.push({
        rule: "timing_manual_review",
        scene_id: scene.scene_id,
        message: `Timing action ${scene.timing_policy.duration_action} needs later stretch verification.`,
      });
      manualReviewItems.push({ scene_id: scene.scene_id, type: "timing", message: "Verify template duration behavior before draft generation." });
    }
  }

  for (let index = 1; index < storyboard.scenes.length; index += 1) {
    if (storyboard.scenes[index].template_id === storyboard.scenes[index - 1].template_id) {
      const current = storyboard.scenes[index];
      const previous = storyboard.scenes[index - 1];
      const strictNumberRepeat =
        isNumberEmphasisScene(current, bigtextContractsById) &&
        isNumberEmphasisScene(previous, bigtextContractsById);
      if (strictNumberRepeat) {
        warnings.push({
          rule: "strict_number_template_repeat",
          scene_id: current.scene_id,
          template_id: current.template_id,
          message: `Adjacent strict price/decimal scenes use ${current.template_id} because it is the matching number-emphasis template.`,
        });
        continue;
      }
      failedRules.push({
        rule: "no_adjacent_template_repeat",
        scene_id: current.scene_id,
        template_id: current.template_id,
        message: `Adjacent scenes ${index}-${index + 1} use the same template.`,
      });
    }
  }

  for (let index = 0; index < storyboard.scenes.length; index += 1) {
    const scene = storyboard.scenes[index];
    const adjacentTexts = [storyboard.scenes[index - 1], storyboard.scenes[index + 1]]
      .filter(Boolean)
      .flatMap((item) => [item.screen_text, item.message_pack?.main_text])
      .map(cleanForScreen)
      .filter(Boolean);
    const leakedTexts = [scene.message_pack?.support_text, scene.message_pack?.decor_text]
      .map(cleanForScreen)
      .filter(Boolean)
      .filter((text) => adjacentTexts.includes(text));
    if (leakedTexts.length && !scene.message_pack?.number_value) {
      failedRules.push({
        rule: "no_adjacent_support_reuse",
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        message: `Support/decor text reuses adjacent screen text: ${[...new Set(leakedTexts)].join(",")}`,
      });
    }
  }

  for (let index = 0; index < storyboard.scenes.length; index += 1) {
    const windowScenes = storyboard.scenes.slice(index, index + 6);
    const counts = new Map();
    const familyCounts = new Map();
    for (const scene of windowScenes) {
      counts.set(scene.template_id, (counts.get(scene.template_id) || 0) + 1);
      const template = catalogById.get(scene.template_id);
      const familyKey = scene.template_family || templateFamilyKey(template);
      familyCounts.set(familyKey, (familyCounts.get(familyKey) || 0) + 1);
    }
    for (const [templateId, count] of counts.entries()) {
      if (count > 2) {
        const strictNumberOnly =
          bigtextContractsById.get(templateId)?.category === "number_emphasis" &&
          windowScenes
            .filter((scene) => scene.template_id === templateId)
            .every((scene) => isNumberEmphasisScene(scene, bigtextContractsById));
        if (strictNumberOnly) {
          warnings.push({
            rule: "strict_number_template_density",
            scene_id: windowScenes[0]?.scene_id || "",
            template_id: templateId,
            message: `${templateId} appears ${count} times in scenes ${index + 1}-${index + windowScenes.length} for strict number-emphasis data.`,
          });
          continue;
        }
        failedRules.push({
          rule: "template_local_variety",
          scene_id: windowScenes[0]?.scene_id || "",
          template_id: templateId,
          message: `Template ${templateId} appears ${count} times in scenes ${index + 1}-${index + windowScenes.length}.`,
        });
      }
    }
    for (const [familyKey, count] of familyCounts.entries()) {
      const openingFamilyLimit = storyboard.planner_mode?.startsWith("semantic") ? 4 : 3;
      if (count > 4 || (index < 20 && count > openingFamilyLimit)) {
        failedRules.push({
          rule: "template_family_variety",
          scene_id: windowScenes[0]?.scene_id || "",
          template_family: familyKey,
          message: `Template family ${familyKey} appears ${count} times in scenes ${index + 1}-${index + windowScenes.length}.`,
        });
      } else if (count > 3) {
        warnings.push({
          rule: "template_family_density",
          scene_id: windowScenes[0]?.scene_id || "",
          template_family: familyKey,
          message: `Template family ${familyKey} appears ${count} times in scenes ${index + 1}-${index + windowScenes.length}; acceptable outside opening but should be reviewed for rhythm.`,
        });
      }
    }
  }

  if (!failedRules.some((item) => item.rule === "template_exists")) addPassed("template_exists");
  if (!failedRules.some((item) => item.rule === "template_stability_contract_exists")) addPassed("template_stability_contract_exists");
  if (!failedRules.some((item) => item.rule === "template_stability_gate")) addPassed("template_stability_gate");
  if (!failedRules.some((item) => item.rule === "template_behavior_contract_exists")) addPassed("template_behavior_contract_exists");
  if (!failedRules.some((item) => item.rule === "template_behavior_auto_gate")) addPassed("template_behavior_auto_gate");
  if (!failedRules.some((item) => item.rule === "template_behavior_sequence_contract_consistency")) addPassed("template_behavior_sequence_contract_consistency");
  if (!failedRules.some((item) => item.rule === "template_behavior_multigroup_requires_sequence_ready")) addPassed("template_behavior_multigroup_requires_sequence_ready");
  if (!failedRules.some((item) => item.rule === "template_behavior_no_simultaneous_sequence")) addPassed("template_behavior_no_simultaneous_sequence");
  if (!failedRules.some((item) => item.rule === "template_readable")) addPassed("template_readable");
  if (!failedRules.some((item) => item.rule === "no_blocked_template")) addPassed("no_blocked_template");
  if (!failedRules.some((item) => item.rule === "jianying_5_9_effect_template_blocked")) addPassed("jianying_5_9_effect_template_blocked");
  if (!failedRules.some((item) => item.rule === "mp4_visual_feedback_template_blocked")) addPassed("mp4_visual_feedback_template_blocked");
  if (!failedRules.some((item) => item.rule === "template_replacement_visual_atlas_exists")) addPassed("template_replacement_visual_atlas_exists");
  if (!failedRules.some((item) => item.rule === "replacement_visual_atlas_template_blocked")) addPassed("replacement_visual_atlas_template_blocked");
  if (!failedRules.some((item) => item.rule === "template_visual_evidence_gate")) addPassed("template_visual_evidence_gate");
  if (!failedRules.some((item) => item.rule === "template_slot_adjustment_exists")) addPassed("template_slot_adjustment_exists");
  if (!failedRules.some((item) => item.rule === "template_slot_adjustment_auto_gate")) addPassed("template_slot_adjustment_auto_gate");
  if (!failedRules.some((item) => item.rule === "no_adjacent_template_repeat")) addPassed("no_adjacent_template_repeat");
  if (!failedRules.some((item) => item.rule === "no_adjacent_support_reuse")) addPassed("no_adjacent_support_reuse");
  if (!failedRules.some((item) => item.rule === "template_main_text_capacity")) addPassed("template_main_text_capacity");
  if (!failedRules.some((item) => item.rule === "screen_text_semantic_length")) addPassed("screen_text_semantic_length");
  if (!failedRules.some((item) => item.rule === "key_number_preserved")) addPassed("key_number_preserved");
  if (!failedRules.some((item) => item.rule === "slot_text_capacity")) addPassed("slot_text_capacity");
  if (!failedRules.some((item) => item.rule === "slot_adjustment_attached")) addPassed("slot_adjustment_attached");
  if (!failedRules.some((item) => item.rule === "slot_adjustment_hard_block")) addPassed("slot_adjustment_hard_block");
  if (!failedRules.some((item) => item.rule === "slot_adjustment_manual_review")) addPassed("slot_adjustment_manual_review");
  if (!failedRules.some((item) => item.rule === "weak_single_char_slot")) addPassed("weak_single_char_slot");
  if (!failedRules.some((item) => item.rule === "placeholder_marked")) addPassed("placeholder_marked");
  if (!failedRules.some((item) => item.rule === "template_local_variety")) addPassed("template_local_variety");
  if (!failedRules.some((item) => item.rule === "template_family_variety")) addPassed("template_family_variety");
  if (!failedRules.some((item) => item.rule === "template_diversity_min")) addPassed("template_diversity_min");
  if (!failedRules.some((item) => item.rule === "template_usage_ratio")) addPassed("template_usage_ratio");
  if (!failedRules.some((item) => item.rule === "bigtext_main_capacity")) addPassed("bigtext_main_capacity");
  if (!failedRules.some((item) => item.rule === "bigtext_intent_allowed")) addPassed("bigtext_intent_allowed");
  if (!failedRules.some((item) => item.rule === "data_bigtext_requires_number_template")) addPassed("data_bigtext_requires_number_template");
  if (!failedRules.some((item) => item.rule === "number_template_pool_minimum")) addPassed("number_template_pool_minimum");
  if (!failedRules.some((item) => item.rule === "bad_bigtext_prefix_truncation")) addPassed("bad_bigtext_prefix_truncation");
  if (!failedRules.some((item) => item.rule === "bad_bigtext_incomplete_phrase")) addPassed("bad_bigtext_incomplete_phrase");
  if (!failedRules.some((item) => item.rule === "bad_bigtext_partial_latin_token")) addPassed("bad_bigtext_partial_latin_token");
  if (!failedRules.some((item) => item.rule === "bad_bigtext_decimal_loss")) addPassed("bad_bigtext_decimal_loss");
  if (!conflicts.some((item) => item.severity === "blocking")) addPassed("no_blocking_conflicts");

  return {
    ok: failedRules.length === 0 && !conflicts.some((item) => item.severity === "blocking"),
    checked_at: new Date().toISOString(),
    storyboard_path: "",
    scene_count: storyboard.scenes.length,
    passed_rules: passedRules,
    failed_rules: failedRules,
    warnings,
    manual_review_items: manualReviewItems,
    number_template_requirement: numberTemplateRequirement,
  };
};

const main = async () => {
  const rewriteRoot = resolve(readOption("rewrite", DEFAULT_REWRITE_ROOT));
  const ttsTimelinePath = resolve(readOption("tts-timeline", DEFAULT_TTS_TIMELINE));
  const templateCatalogPath = resolve(readOption("template-catalog", DEFAULT_TEMPLATE_CATALOG));
  const templateAcceptancePath = resolve(readOption("template-acceptance", DEFAULT_TEMPLATE_ACCEPTANCE));
  const bigtextContractsPath = resolve(readOption("bigtext-contracts", DEFAULT_BIGTEXT_CONTRACTS));
  const templateStabilityPath = resolve(readOption("template-stability", DEFAULT_TEMPLATE_STABILITY));
  const templateBehaviorContractsPath = resolve(readOption("template-behavior-contracts", DEFAULT_TEMPLATE_BEHAVIOR_CONTRACTS));
  const templateVisualFeedbackOption = readOption("template-visual-feedback", "");
  const templateVisualFeedbackPath = hasFlag("disable-template-visual-feedback")
    ? ""
    : resolve(templateVisualFeedbackOption || DEFAULT_TEMPLATE_VISUAL_FEEDBACK);
  const templateReplacementVisualAtlasOption = readOption("template-replacement-visual-atlas", "");
  const templateReplacementVisualAtlasPath = hasFlag("disable-template-replacement-visual-atlas")
    ? ""
    : resolve(templateReplacementVisualAtlasOption || DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS);
  const templateSlotAdjustmentRulesOption = readOption("template-slot-adjustment-rules", "");
  const templateSlotAdjustmentRulesPath = hasFlag("disable-template-slot-adjustment-rules")
    ? ""
    : (templateSlotAdjustmentRulesOption || existsSync(DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES))
      ? resolve(templateSlotAdjustmentRulesOption || DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES)
      : "";
  const templateVisualEvidenceGatesOption = readOption("template-visual-evidence-gates", "");
  const templateVisualEvidenceGatesPath = hasFlag("disable-template-visual-evidence-gates")
    ? ""
    : (templateVisualEvidenceGatesOption || existsSync(DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES))
      ? resolve(templateVisualEvidenceGatesOption || DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES)
      : "";
  const outputDir = resolve(readOption("output-dir", join(rewriteRoot, `planner_mvp_${stamp()}`)));
  const semanticConservative = hasFlag("semantic-conservative");
  const semanticBeatsPath = await resolveSemanticBeatsPath({
    rewriteRoot,
    optionValue: readOption("semantic-beats", ""),
    semanticConservative,
    disabled: hasFlag("disable-semantic-beats"),
  });
  const requireJianying59ExportSafe = !hasFlag("allow-jianying-effect-templates");
  const allowVisiblePlaceholders = hasFlag("allow-visible-placeholders");
  const templateAllowlist = new Set(readCsvOption("template-allowlist", []));

  const requiredFiles = [
    join(rewriteRoot, "rewrite_segments.json"),
    join(rewriteRoot, "voice_script.txt"),
    join(rewriteRoot, "material_requirements.json"),
    ttsTimelinePath,
    templateCatalogPath,
    templateAcceptancePath,
    bigtextContractsPath,
    templateStabilityPath,
    templateBehaviorContractsPath,
    ...(templateVisualFeedbackOption ? [templateVisualFeedbackPath] : []),
    ...(templateReplacementVisualAtlasOption ? [templateReplacementVisualAtlasPath] : []),
    ...(templateSlotAdjustmentRulesOption ? [templateSlotAdjustmentRulesPath] : []),
    ...(templateVisualEvidenceGatesOption ? [templateVisualEvidenceGatesPath] : []),
    ...(semanticBeatsPath ? [semanticBeatsPath] : []),
  ];
  const missing = requiredFiles.filter((file) => !existsSync(file));
  if (missing.length) {
    throw new Error(`Missing planner input files:\n${missing.join("\n")}`);
  }

  const rewriteSegments = await readJson(join(rewriteRoot, "rewrite_segments.json"));
  const materialRequirements = await readJson(join(rewriteRoot, "material_requirements.json"));
  const ttsTimeline = await readJson(ttsTimelinePath);
  const templateCatalog = await readJson(templateCatalogPath);
  const templateAcceptance = await readJson(templateAcceptancePath);
  const bigtextContracts = await readJson(bigtextContractsPath);
  const templateStability = await readJson(templateStabilityPath);
  const templateBehaviorContracts = await readJson(templateBehaviorContractsPath);
  const templateVisualFeedback = templateVisualFeedbackPath && existsSync(templateVisualFeedbackPath)
    ? await readJson(templateVisualFeedbackPath)
    : { templates: [] };
  const templateReplacementVisualAtlas = templateReplacementVisualAtlasPath && existsSync(templateReplacementVisualAtlasPath)
    ? await readJson(templateReplacementVisualAtlasPath)
    : { templates: [] };
  const templateSlotAdjustmentRules = templateSlotAdjustmentRulesPath && existsSync(templateSlotAdjustmentRulesPath)
    ? await readJson(templateSlotAdjustmentRulesPath)
    : { templates: [], slots: [] };
  const templateVisualEvidenceGates = templateVisualEvidenceGatesPath && existsSync(templateVisualEvidenceGatesPath)
    ? await readJson(templateVisualEvidenceGatesPath)
    : { templates: [] };
  const semanticBeats = semanticBeatsPath ? await readJson(semanticBeatsPath) : null;
  if (semanticBeats && !semanticBeats.ok) {
    throw new Error(`Semantic beats input is not ok: ${semanticBeatsPath}`);
  }
  const scriptContract = await validateScriptTimelineContract({
    rewriteRoot,
    timeline: ttsTimeline,
    timelinePath: ttsTimelinePath,
  });
  if (!scriptContract.ok && !hasFlag("allow-tts-script-mismatch")) {
    throw new Error(formatScriptTimelineContractError(scriptContract));
  }

  const acceptedMap = new Map((templateAcceptance.accepted_templates || []).map((item) => [item.id, item]));
  const bigtextContractsById = new Map((bigtextContracts.contracts || []).map((item) => [item.template_id, item]));
  const stabilityById = new Map((templateStability.templates || []).map((item) => [item.template_id, item]));
  const behaviorContractsById = new Map((templateBehaviorContracts.contracts || []).map((item) => [item.template_id, item]));
  const templateVisualFeedbackById = new Map((templateVisualFeedback.templates || []).map((item) => [item.template_id, item]));
  const templateReplacementVisualAtlasById = new Map(
    (templateReplacementVisualAtlas.templates || []).map((item) => [item.template_id, item]),
  );
  const templateReplacementVisualAtlasRequired = Boolean(templateReplacementVisualAtlasById.size);
  const templateSlotAdjustmentRulesById = new Map(
    (templateSlotAdjustmentRules.templates || []).map((item) => [item.template_id, item]),
  );
  const templateVisualEvidenceGatesById = new Map(
    readVisualEvidenceGateRows(templateVisualEvidenceGates).map((item) => [item.template_id, item]),
  );
  const slotAdjustmentSlotsById = new Map(
    (templateSlotAdjustmentRules.slots || []).map((item) => [item.slot_id, item]),
  );
  let templates = (templateCatalog.templates || []).filter((template) => template.readable);
  if (templateAllowlist.size) {
    templates = templates.filter((template) => templateAllowlist.has(template.id));
  }
  const excludedReplacementVisualAtlasTemplates = templateReplacementVisualAtlasRequired
    ? templates
        .filter((template) => !templateReplacementVisualAtlasById.has(template.id))
        .map((template) => ({
          template_id: template.id,
          template_name: template.name,
          reason: "missing_replacement_stress_visual_atlas",
        }))
    : [];
  if (templateReplacementVisualAtlasRequired) {
    templates = templates.filter((template) => templateReplacementVisualAtlasById.has(template.id));
  }
  const excludedStabilityTemplates = templates
    .filter((template) =>
      !isTemplateAutoPlannerAllowed({
        stabilityRow: stabilityById.get(template.id),
        replacementAtlasRow: templateReplacementVisualAtlasById.get(template.id),
      }),
    )
    .map((template) => ({
      template_id: template.id,
      template_name: template.name,
      grade: stabilityById.get(template.id)?.grade || "missing",
      automatic_planner_allowed: Boolean(stabilityById.get(template.id)?.planner_policy?.automatic_planner_allowed),
      replacement_use_level: templateReplacementVisualAtlasById.get(template.id)?.recommended_policy?.use_level || "",
      replacement_visual_weight: templateReplacementVisualAtlasById.get(template.id)?.metrics?.visual_weight || "",
    }));
  templates = templates.filter((template) =>
    isTemplateAutoPlannerAllowed({
      stabilityRow: stabilityById.get(template.id),
      replacementAtlasRow: templateReplacementVisualAtlasById.get(template.id),
    }),
  );
  const excludedBehaviorTemplates = templates
    .filter((template) =>
      !isBehaviorPlannerAllowedForTemplate({
        behaviorContract: behaviorContractsById.get(template.id),
        replacementAtlasRow: templateReplacementVisualAtlasById.get(template.id),
      }),
    )
    .map((template) => ({
      template_id: template.id,
      template_name: template.name,
      relationship: behaviorContractsById.get(template.id)?.timing_contract?.relationship || "missing",
      automatic_planner_allowed: Boolean(behaviorContractsById.get(template.id)?.planner_policy?.automatic_planner_allowed),
      replacement_use_level: templateReplacementVisualAtlasById.get(template.id)?.recommended_policy?.use_level || "",
      replacement_visual_weight: templateReplacementVisualAtlasById.get(template.id)?.metrics?.visual_weight || "",
    }));
  templates = templates.filter((template) =>
    isBehaviorPlannerAllowedForTemplate({
      behaviorContract: behaviorContractsById.get(template.id),
      replacementAtlasRow: templateReplacementVisualAtlasById.get(template.id),
    }),
  );
  const excludedEffectTemplates = templates.filter((template) => !isJianying59ExportSafeTemplate(template));
  if (requireJianying59ExportSafe) {
    templates = templates.filter(isJianying59ExportSafeTemplate);
  }
  if (!templates.length) {
    throw new Error(`No readable templates remain after allowlist filtering: ${Array.from(templateAllowlist).join(",")}`);
  }
  const catalogById = new Map(templates.map((template) => [template.id, template]));
  const requirementsBySegment = new Map();
  const materialRequirementsByTask = new Map();
  for (const material of materialRequirements) {
    const key = material.segment_id || `order_${material.segment_order}`;
    if (!requirementsBySegment.has(key)) requirementsBySegment.set(key, []);
    requirementsBySegment.get(key).push(material);
    if (material.task_id) materialRequirementsByTask.set(material.task_id, material);
  }

  const rawTtsSegments = (ttsTimeline.segments || []).filter((segment) => Number(segment.end) > Number(segment.start));
  const visualUnits = semanticBeats
    ? buildVisualUnitsFromSemanticBeats({ semanticBeats, rewriteSegments })
    : groupTimelineAssignments(expandTimelineAssignmentsForVisuals(assignTimelineSegments(rawTtsSegments, rewriteSegments)));
  const seenMaterialSegments = new Set();
  const localSceneCounts = new Map();
  const templateUsage = new Map();
  const recentTemplateIds = [];
  const recentTemplateFamilies = [];
  let previousTemplateId = "";
  const conflicts = [];
  const scenes = [];

  for (const [unitIndex, assignment] of visualUnits.entries()) {
    const { tts, ttsIndexes, segment, semantic_beat: semanticBeat = null, visual_phrases: visualPhrases = [] } = assignment;
    const sceneId = `scene_${String(unitIndex + 1).padStart(3, "0")}`;
    const localIndex = localSceneCounts.get(segment.segment_id) || 0;
    localSceneCounts.set(segment.segment_id, localIndex + 1);

    const sceneRole = semanticBeat ? roleFromSemanticBeat(semanticBeat, segment) : roleFromSegment(segment);
    const materialPlan = semanticBeat
      ? materialForSemanticBeat({ beat: semanticBeat, materialRequirementsByTask, allowVisiblePlaceholders })
      : materialForScene({ segment, requirementsBySegment, seenMaterialSegments, allowVisiblePlaceholders });
    const targetDuration = Number(tts.end || 0) - Number(tts.start || 0);
    const screenTexts = semanticBeat ? [] : asArray(segment.screen_text);
    const configuredScreen = localIndex < screenTexts.length ? screenTexts[localIndex] : "";
    const configuredInCurrent =
      configuredScreen && cleanForScreen(tts.voice_text || tts.text).includes(cleanForScreen(configuredScreen));
    const usableConfiguredScreen =
      configuredInCurrent && !(targetDuration >= 4 && visualChars(configuredScreen) < 4) ? configuredScreen : "";
    const fallbackKeywordIndex = Math.max(0, localIndex - screenTexts.length);
    const rawScreenText =
      semanticBeat?.display_keyword || visualPhrases[0] || usableConfiguredScreen || tts.text || segment.keywords?.[fallbackKeywordIndex] || segment.title;
    const messagePack = withLimitedAutoPhaseAllowance(enrichMessagePackWithSemanticBeat(buildMessagePack({
      rawText: rawScreenText,
      screenText: usableConfiguredScreen,
      voiceText: tts.voice_text || tts.text,
      segment,
      materialPlan,
      visualPhrases,
    }), semanticBeat), targetDuration);
    const desiredText = semanticConservative ? messagePack.main_text || rawScreenText : rawScreenText;
    const materialStructure = semanticBeat?.visual_structure || structureFrom({ sceneRole, materialPlan });
    const pick = pickTemplate({
      templates,
      acceptedMap,
      sceneRole,
      desiredText,
      targetDuration,
      materialPlan,
      templateUsage,
      previousTemplateId,
      recentTemplateIds,
      recentTemplateFamilies,
      sceneIndex: unitIndex,
      semanticConservative,
      messagePack,
      bigtextContractsById,
      templateVisualFeedbackById,
      templateReplacementVisualAtlasById,
      templateReplacementVisualAtlasRequired,
      templateSlotAdjustmentRulesById,
      templateVisualEvidenceGatesById,
    });

    if (!pick) {
      conflicts.push(
        conflict({
          id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
          sceneId,
          segmentId: segment.segment_id,
          type: "template",
          severity: "blocking",
          message: "No usable template candidate found.",
          routeTo: "template_builder",
          requiredAction: "Add or repair a readable template.",
        }),
      );
      continue;
    }

    const { template, tier } = pick;
    const bigtextContract = bigtextContractsById.get(template.id);
    const stabilityRow = stabilityById.get(template.id);
    const behaviorContract = behaviorContractsById.get(template.id);
    const visualFeedbackRow = templateVisualFeedbackById.get(template.id);
    const replacementAtlasRow = templateReplacementVisualAtlasById.get(template.id);
    const templateFamily = templateFamilyKey(template, bigtextContract);
    const mainCapacity = semanticConservative
      ? semanticMainCapacity(template, bigtextContract)
      : Math.min(maxSlotChars(template, rawScreenText) || 8, 8);
    const semanticFullMain = cleanForScreen(messagePack.semantic_beat_mode ? messagePack.main_text || desiredText : "");
    let screenText = semanticFullMain;
    if (!screenText) {
      const fittedScreenText = repairBigTextPhrase(fitVisualPhrase(desiredText, mainCapacity), {
        sourceText: messagePack.source_text,
        voiceText: tts.voice_text || tts.text,
        maxChars: mainCapacity,
      });
      screenText = repairBigTextPhrase(avoidNearbyDuplicateBigtext({
        text: fittedScreenText,
        sourceText: messagePack.source_text,
        voiceText: tts.voice_text || tts.text,
        recentScenes: scenes,
        max: mainCapacity,
      }), {
        sourceText: messagePack.source_text,
        voiceText: tts.voice_text || tts.text,
        maxChars: mainCapacity,
      });
    }
    if (bigtextContract?.category === "number_emphasis" && messagePack.number_value) {
      screenText = fitNumberValue(messagePack.number_value, mainCapacity, `${messagePack.source_text}${tts.voice_text || tts.text}`);
    }
    screenText = removeTrailingPartialLatinToken(screenText, `${messagePack.source_text}${messagePack.editorial_source_text || ""}${tts.voice_text || tts.text}`);
    const sceneMessagePack = semanticConservative
      ? withLimitedAutoPhaseAllowance({ ...messagePack, main_text: screenText }, targetDuration)
      : messagePack;
    const rawTextSlotPlan = buildSlotPlan({
      template,
      screenText,
      segment,
      ttsText: tts.voice_text || tts.text,
      visualPhrases,
      messagePack: sceneMessagePack,
      semanticConservative,
      bigtextContract,
    });
    const behaviorAdjustedTextSlotPlan = applyBehaviorContractToSlotPlan({
      plan: rawTextSlotPlan,
      behaviorContract,
      requiredText: sceneMessagePack.main_text || screenText,
    });
    const textSlotPlan = applySlotAdjustmentRulesToSlotPlan({
      plan: behaviorAdjustedTextSlotPlan,
      templateRule: templateSlotAdjustmentRulesById.get(template.id),
      slotAdjustmentSlotsById,
      messagePack: sceneMessagePack,
      screenText,
    });
    const placeholderPlan = placeholderPlanFor(materialPlan);
    const timingPolicy = timingPolicyFor({ ttsSegment: tts, template });
    const templateRisks = (template.risks || []).map((risk) => risk.code || risk);

    if (screenText !== cleanForScreen(rawScreenText)) {
      conflicts.push(
        conflict({
          id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
          sceneId,
          segmentId: segment.segment_id,
          type: "copy",
          message: `Screen text was condensed to fit template capacity: ${screenText}`,
          routeTo: "visual_planner",
          fallbackUsed: true,
          fallbackDetail: "visual_keyword_extracted_from_longer_script_text",
          requiredAction: "Review whether the condensed keyword preserves meaning.",
        }),
      );
    }

    if (materialPlan.status === "placeholder") {
      conflicts.push(
        conflict({
          id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
          sceneId,
          segmentId: segment.segment_id,
          type: "placeholder",
          message: placeholderPlan.label,
          routeTo: "material_review_and_upload",
          fallbackUsed: true,
          fallbackDetail: "generated_placeholder_screen_allowed_by_mvp_contract",
          requiredAction: "Upload or capture the real material before final production.",
        }),
      );
    }

    if (materialPlan.status === "deferred") {
      conflicts.push(
        conflict({
          id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
          sceneId,
          segmentId: segment.segment_id,
          type: "material",
          severity: "warning",
          message: `Missing material deferred for text-only draft: ${materialPlan.material_task_id || segment.segment_id}`,
          routeTo: "material_review_and_upload",
          fallbackUsed: true,
          fallbackDetail: "missing_required_material_downgraded_to_text_only_scene_no_visible_placeholder",
          requiredAction: "Upload the real asset or mark this segment as text-only before final production.",
        }),
      );
    }

    if (tier === "file_safe_unopened") {
      conflicts.push(
        conflict({
          id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
          sceneId,
          segmentId: segment.segment_id,
          type: "template",
          message: `${template.id} is readable and file-safe but not manually accepted.`,
          routeTo: "template_builder",
          requiredAction: "Run replacement smoke test and Jianying-open check before production.",
        }),
      );
    }

    if (timingPolicy.readability_status === "manual_review") {
      conflicts.push(
        conflict({
          id: `conf_${String(conflicts.length + 1).padStart(3, "0")}`,
          sceneId,
          segmentId: segment.segment_id,
          type: "tts",
          message: `TTS duration ${timingPolicy.tts_duration}s needs ${timingPolicy.duration_action} for template ${template.id}.`,
          routeTo: "jianying_draft_writer",
          fallbackUsed: true,
          fallbackDetail: "planner_records_timing_action_draft_writer_must_stretch_hold_not_loop_template",
          requiredAction: "Verify duration stretch behavior before producing final draft.",
        }),
      );
    }

    scenes.push({
      scene_id: sceneId,
      source_segment_id: segment.segment_id || "",
      source_sentence_ids:
        assignment.source_sentence_ids?.length
          ? assignment.source_sentence_ids
          : ttsIndexes.map((ttsIndex) => `tts_${String(ttsIndex + 1).padStart(3, "0")}`),
      semantic_beat: semanticBeat
        ? {
            beat_id: semanticBeat.beat_id || "",
            parent_beat_id: semanticBeat.parent_beat_id || semanticBeat.beat_id || "",
            editorial_role: semanticBeat.editorial_role || "",
            role_family: semanticBeat.role_family || "",
            display_keyword: semanticBeat.display_keyword || "",
            support_label: semanticBeat.support_label || "",
            main_claim: semanticBeat.main_claim || "",
            number_anchor: semanticBeat.number_anchor || "",
            proof_anchor: semanticBeat.proof_anchor || "",
            material_need: semanticBeat.material_need || {},
            visual_phase: semanticBeat.visual_phase || null,
            qa: semanticBeat.qa || {},
          }
        : null,
      voice_text: tts.voice_text || tts.text,
      visual_phrases: visualPhrases,
      start: Number(Number(tts.start || 0).toFixed(3)),
      duration: Number(targetDuration.toFixed(3)),
      end: Number(Number(tts.end || 0).toFixed(3)),
      scene_role: sceneRole,
      visual_goal:
        materialPlan.status === "placeholder"
          ? placeholderPlan.label
          : materialPlan.status === "deferred"
            ? `show_key_phrase:${screenText}`
          : materialPlan.status === "matched" && materialPlan.material_role === "proof"
            ? "show_proof_material_while_keeping_key_phrase_readable"
            : `show_key_phrase:${screenText}`,
      visual_structure: materialStructure,
      template_id: template.id,
      template_name: template.name,
      template_family: templateFamily,
      template_tier: tier,
      template_stability: {
        grade: stabilityRow?.grade || "",
        planner_allowed: Boolean(stabilityRow?.planner_policy?.automatic_planner_allowed),
      },
      template_behavior: {
        behavior_type: behaviorContract?.behavior_type || "",
        relationship: behaviorContract?.timing_contract?.relationship || "",
        sequence_ready: Boolean(behaviorContract?.planner_policy?.sequence_ready),
        duration_policy: behaviorContract?.duration_adaptation?.policy || "",
      },
      template_risks: templateRisks,
      template_visual_feedback: visualFeedbackRow
        ? {
            risk_tags: visualFeedbackRow.risk_tags || [],
            metrics: visualFeedbackRow.metrics || {},
            planner_policy: visualFeedbackRow.planner_policy || {},
          }
        : null,
      template_replacement_visual_atlas: replacementAtlasRow
        ? {
            visual_weight: replacementAtlasRow.metrics?.visual_weight || "",
            composition_position: replacementAtlasRow.metrics?.composition_position || "",
            motion_profile: replacementAtlasRow.motion_profile || "",
            active_window_seconds: replacementAtlasRow.active_window_seconds || {},
            risk_tags: replacementAtlasRow.risk_tags || [],
            recommended_policy: replacementAtlasRow.recommended_policy || {},
            contact_sheet: replacementAtlasRow.contact_sheet || "",
          }
        : null,
      template_slot_adjustment: templateSlotAdjustmentRulesById.get(template.id)
        ? {
            automatic_use_level: templateSlotAdjustmentRulesById.get(template.id)?.automatic_use_level || "",
            main_candidate_slots: templateSlotAdjustmentRulesById.get(template.id)?.main_candidate_slots || [],
            support_candidate_slots: templateSlotAdjustmentRulesById.get(template.id)?.support_candidate_slots || [],
            number_candidate_slots: templateSlotAdjustmentRulesById.get(template.id)?.number_candidate_slots || [],
            blocked_slots: templateSlotAdjustmentRulesById.get(template.id)?.blocked_slots || [],
            risk_tags: templateSlotAdjustmentRulesById.get(template.id)?.risk_tags || [],
          }
        : null,
      template_visual_evidence_gate: visualEvidenceGateSummary(templateVisualEvidenceGatesById.get(template.id)),
      screen_text: screenText,
      message_pack: sceneMessagePack,
      asset_pack: messagePack.asset_pack,
      text_slot_plan: textSlotPlan,
      material_plan: {
        material_task_id: materialPlan.material_task_id || "",
        asset_id: materialPlan.asset_id || "",
        material_role: materialPlan.material_role,
        source: materialPlan.source,
        evidence_strength: materialPlan.evidence_strength,
        status: materialPlan.status,
        required_for_video: materialPlan.required_for_video,
        original_required_for_video: Boolean(materialPlan.original_required_for_video),
        display_policy: materialPlan.display_policy,
        privacy_level: materialPlan.privacy_level,
      },
      placeholder_plan: placeholderPlan,
      timing_policy: timingPolicy,
      fallback_policy: placeholderPlan.needed
        ? "use_visible_placeholder_and_route_real_asset_back_to_material_upload"
        : materialPlan.status === "deferred"
          ? "missing_material_deferred_to_text_only_scene"
        : timingPolicy.readability_status === "manual_review"
          ? "stretch_hold_or_split_scene_in_draft_writer_do_not_loop_template"
          : "none",
      requires_manual_review: tier !== "accepted" || placeholderPlan.needed || materialPlan.status === "deferred" || timingPolicy.readability_status === "manual_review",
    });
    templateUsage.set(template.id, (templateUsage.get(template.id) || 0) + 1);
    recentTemplateIds.push(template.id);
    recentTemplateFamilies.push(templateFamily);
    previousTemplateId = template.id;
  }

  const runId = `planner_mvp_${stamp()}`;
  const storyboardPath = join(outputDir, "jianying_storyboard.json");
  const conflictPath = join(outputDir, "conflict_report.json");
  const validationPath = join(outputDir, "planner_validation.json");
  const totalDuration = scenes.length ? Math.max(...scenes.map((scene) => scene.end)) : 0;
  const numberTemplateRequirement = summarizeNumberTemplateRequirement({
    templates,
    bigtextContractsById,
    templateReplacementVisualAtlasById,
    templateSlotAdjustmentRulesById,
    templateVisualEvidenceGatesById,
  });
  const storyboard = {
    ok: true,
    run_id: runId,
    planner_mode: semanticBeats ? "semantic_beat_conservative" : semanticConservative ? "semantic_conservative" : "legacy_mvp",
    generated_at: new Date().toISOString(),
    source_rewrite_root: rewriteRoot,
    tts_timeline_path: ttsTimelinePath,
    semantic_beats_path: semanticBeatsPath || "",
    semantic_beats_summary: semanticBeats
      ? {
          run_id: semanticBeats.run_id || "",
          beat_count: semanticBeats.beat_count || semanticBeats.beats?.length || 0,
          review_beat_count: semanticBeats.review_beat_count || 0,
          min_beat_seconds: semanticBeats.min_beat_seconds || 0,
          max_beat_seconds: semanticBeats.max_beat_seconds || 0,
        }
      : null,
    script_tts_contract: scriptContract,
    template_catalog_path: templateCatalogPath,
    template_acceptance_path: templateAcceptancePath,
    bigtext_contracts_path: bigtextContractsPath,
    template_stability_path: templateStabilityPath,
    template_behavior_contracts_path: templateBehaviorContractsPath,
    template_visual_feedback_path: templateVisualFeedbackPath && existsSync(templateVisualFeedbackPath) ? templateVisualFeedbackPath : "",
    template_replacement_visual_atlas_path:
      templateReplacementVisualAtlasPath && existsSync(templateReplacementVisualAtlasPath) ? templateReplacementVisualAtlasPath : "",
    template_slot_adjustment_rules_path:
      templateSlotAdjustmentRulesPath && existsSync(templateSlotAdjustmentRulesPath) ? templateSlotAdjustmentRulesPath : "",
    template_visual_evidence_gates_path:
      templateVisualEvidenceGatesPath && existsSync(templateVisualEvidenceGatesPath) ? templateVisualEvidenceGatesPath : "",
    total_duration: Number(totalDuration.toFixed(3)),
    scene_count: scenes.length,
    template_pool_summary: {
      readable_templates: templates.length,
      allowlist: Array.from(templateAllowlist),
      stability_gate_required: true,
      replacement_visual_atlas_stability_override_count: templates.filter(
        (template) =>
          !isStabilityPlannerAllowed(stabilityById.get(template.id)) &&
          isReplacementAtlasPlannerAllowed(templateReplacementVisualAtlasById.get(template.id)),
      ).length,
      behavior_gate_required: true,
      replacement_visual_atlas_behavior_override_count: templates.filter(
        (template) =>
          !isBehaviorPlannerAllowed(behaviorContractsById.get(template.id)) &&
          isBehaviorPlannerAllowedForTemplate({
            behaviorContract: behaviorContractsById.get(template.id),
            replacementAtlasRow: templateReplacementVisualAtlasById.get(template.id),
          }),
      ).length,
      visual_feedback_enabled: Boolean(templateVisualFeedbackById.size),
      replacement_visual_atlas_enabled: Boolean(templateReplacementVisualAtlasById.size),
      replacement_visual_atlas_required_for_auto_main: templateReplacementVisualAtlasRequired,
      slot_adjustment_rules_enabled: Boolean(templateSlotAdjustmentRulesById.size && slotAdjustmentSlotsById.size),
      visual_evidence_gates_enabled: Boolean(templateVisualEvidenceGatesById.size),
      visual_evidence_gated_templates: Array.from(templateVisualEvidenceGatesById.keys()),
      slot_adjustment_rules_evidence_status: templateSlotAdjustmentRules.evidence_status || "",
      slot_adjustment_rules_marker_ocr: templateSlotAdjustmentRules.summary?.marker_ocr || null,
      number_template_requirement: numberTemplateRequirement,
      jianying_5_9_export_safe_required: requireJianying59ExportSafe,
      visible_placeholders_allowed: allowVisiblePlaceholders,
      excluded_replacement_visual_atlas_templates: excludedReplacementVisualAtlasTemplates,
      excluded_stability_templates: excludedStabilityTemplates,
      excluded_behavior_templates: excludedBehaviorTemplates,
      excluded_effect_templates: excludedEffectTemplates.map((template) => ({
        template_id: template.id,
        template_name: template.name,
        effect_materials: templateEffectCount(template),
      })),
      accepted_templates: acceptedMap.size,
      file_safe_unopened: templates.filter((template) => templateTier(template, acceptedMap) === "file_safe_unopened").length,
      accepted_with_complex_risk: templates.filter((template) => templateTier(template, acceptedMap) === "accepted_with_complex_risk").length,
      blocked: templates.filter((template) => templateTier(template, acceptedMap) === "blocked").length,
    },
    scenes,
    conflict_report_path: conflictPath,
    validation_path: validationPath,
  };
  const conflictReport = {
    ok: !conflicts.some((item) => item.severity === "blocking"),
    generated_at: new Date().toISOString(),
    run_id: runId,
    conflict_count: conflicts.length,
    blocking_count: conflicts.filter((item) => item.severity === "blocking").length,
    warning_count: conflicts.filter((item) => item.severity === "warning").length,
    conflicts,
  };
  const validation = validatePlannerOutput({
    storyboard,
    conflicts,
    catalogById,
    bigtextContractsById,
    stabilityById,
    behaviorContractsById,
    templateVisualFeedbackById,
    templateReplacementVisualAtlasById,
    templateReplacementVisualAtlasRequired,
    templateSlotAdjustmentRulesById,
    templateVisualEvidenceGatesById,
  });
  validation.storyboard_path = storyboardPath;
  storyboard.ok = validation.ok;
  storyboard.validation_summary = {
    ok: validation.ok,
    failed_rule_count: validation.failed_rules.length,
    warning_count: validation.warnings.length,
    manual_review_count: validation.manual_review_items.length,
    failed_rules: validation.failed_rules.map((item) => item.rule),
  };

  await writeJson(storyboardPath, storyboard);
  await writeJson(conflictPath, conflictReport);
  await writeJson(validationPath, validation);

  console.log(
    JSON.stringify(
      {
        ok: validation.ok,
        output_dir: outputDir,
        storyboard: storyboardPath,
        conflict_report: conflictPath,
        validation: validationPath,
        scenes: scenes.length,
        conflicts: conflicts.length,
        warnings: validation.warnings.length,
        manual_review_items: validation.manual_review_items.length,
      },
      null,
      2,
    ),
  );
  if (!validation.ok && !args.includes("--allow-fail")) process.exitCode = 1;
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
