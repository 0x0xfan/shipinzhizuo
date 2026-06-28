import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  formatScriptTimelineContractError,
  validateScriptTimelineContract,
} from "./jianying-script-contract.mjs";

const DEFAULT_REWRITE_ROOT = resolve("workbench_rewrites", "rewrite_20260619095658");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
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

const compactText = (value) =>
  String(value || "")
    .replace(/\[[^\]]{0,260}\]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const textPreview = (value, max = 90) => {
  const text = compactText(value);
  return Array.from(text).length > max ? `${Array.from(text).slice(0, max).join("")}...` : text;
};

const unique = (items) => Array.from(new Set(items.filter(Boolean)));

const seconds = (value) => Number(Number(value || 0).toFixed(3));

const findTimelineFile = async (root) => {
  const explicit = readOption("tts-timeline", "");
  if (explicit) return resolve(explicit);
  const candidates = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name === "timeline.json") {
        candidates.push(full);
      }
    }
  };
  await walk(root);
  const preferred = candidates.find((file) => file.includes("tts_current")) || candidates[0];
  if (!preferred) throw new Error(`No timeline.json found under ${root}`);
  return preferred;
};

const normalizeRewriteSegments = (value) => (Array.isArray(value) ? value : value?.segments || []);

const cumulativeBoundaries = (lengths) => {
  const total = lengths.reduce((sum, value) => sum + value, 0) || 1;
  let cursor = 0;
  return lengths.map((length) => {
    cursor += length;
    return cursor / total;
  });
};

const assignTtsToRewriteSegments = (ttsSegments, rewriteSegments) => {
  const rewriteLengths = rewriteSegments.map((segment) => Math.max(1, cleanForScreen(segment.voice_text || segment.text || segment.title).length));
  const ttsLengths = ttsSegments.map((segment) => Math.max(1, cleanForScreen(segment.text).length));
  const rewriteBoundaries = cumulativeBoundaries(rewriteLengths);
  const ttsTotal = ttsLengths.reduce((sum, value) => sum + value, 0) || 1;
  let ttsCursor = 0;
  return ttsSegments.map((tts, ttsIndex) => {
    const midpoint = (ttsCursor + ttsLengths[ttsIndex] / 2) / ttsTotal;
    ttsCursor += ttsLengths[ttsIndex];
    const segmentIndex = rewriteBoundaries.findIndex((boundary) => midpoint <= boundary);
    const safeIndex = segmentIndex < 0 ? rewriteSegments.length - 1 : segmentIndex;
    return {
      tts,
      ttsIndex,
      segment: rewriteSegments[safeIndex] || rewriteSegments.at(-1),
      segmentIndex: safeIndex,
    };
  });
};

const classifySentence = ({ text = "", segment = {} }) => {
  const scoped = cleanForScreen(text);
  if (/评论|领取|一键三连|下期|SOP|整理好了/u.test(scoped)) return "cta";
  if (/三天|第一天|第二天|第三天|执行步骤|选品和对标|上架和发货/u.test(scoped)) return "execution_steps";
  if (/风险边界|不违规|不侵权|成功包恢复|直接搬|所有售后/u.test(scoped)) return "risk_boundary";
  if (/计算器|26.9|流程能不能闭环|别只盯/u.test(scoped)) return "calculation_context";
  if (/网盘拉新|会员分成|注册了会员|推广入口/u.test(scoped)) return "netdisk_revenue";
  if (segment.section_role === "hook" && /项目到底卖什么|为什么这个需求会急|资源和发货|步骤怎么做/u.test(scoped)) return "framework_preview";
  if (/真实成交|成交价格|表面价格|标价|虚价|实际|0.2|19.9|只给你一套课程|一套课程自己|自己去弄|自己操作/u.test(scoped)) return "price_gap";
  if (/2万人想要|6万次浏览|想要|浏览|需求量|同行页面/u.test(scoped)) return "demand_proof";
  if (segment.section_role === "hook" && /手机数据恢复|聊天记录恢复|虚拟资料/u.test(scoped)) return "demand_proof";
  if (/项目本质|不是让你去卖手机|不是让你去修手机|虚拟资料店|解决问题的路径|资料链接|客户买的是|卖手机数据恢复|聊天记录恢复|资料和课程/u.test(scoped)) return "project_model";
  if (/自动发货|不用囤货|不用打包|不用快递|交付/u.test(scoped)) return "delivery_flow";
  if (/自动回复|自动选品|批量处理|重复动作|AI工具/u.test(scoped)) return "automation_support";
  if (/流量怎么跑|标题|客户一眼能看懂|发布和选品/u.test(scoped)) return "traffic_packaging";
  if (/下载闲鱼|支付宝注册|芝麻信用|昵称|头像|简介|店铺包装|临时号/u.test(scoped)) return "shop_setup";
  if (/选品是核心|80%|需求急|价格低|交付快|售后少/u.test(scoped)) return "selection_rules";
  if (/虚拟产品的范围|不只手机数据恢复|日常生活|职场|线上能提供/u.test(scoped)) return "product_scope";
  if (/资源从哪来|同行买一份|转存|自己的网盘|分享链接|链接失效|内容变动|资料包/u.test(scoped)) return "resource_flow";
  if (/不要夸大|不要承诺|百分百恢复|包治百病|适用场景|长期做/u.test(scoped)) return "risk_boundary";
  if (/误删|分手|换手机|取证|刚需|资料找不到|需求会急|平时没人天天用/u.test(scoped)) return "urgent_need";
  if (/四件事|讲清楚|项目到底卖什么|怎么跑|执行步骤/u.test(scoped)) return "framework_preview";
  if (/我是圣矾|工作室|阿铨/u.test(scoped)) return "identity";
  return segment.section_role || "explanation";
};

const roleFamily = (role) => {
  if (["price_gap", "demand_proof", "framework_preview", "identity"].includes(role)) return "hook";
  if (["project_model", "resource_flow", "delivery_flow"].includes(role)) return "method";
  if (["urgent_need", "risk_boundary"].includes(role)) return "trust";
  if (["product_scope", "selection_rules"].includes(role)) return "selection";
  if (["shop_setup", "traffic_packaging", "automation_support"].includes(role)) return "operation";
  if (["netdisk_revenue", "calculation_context"].includes(role)) return "money";
  return role;
};

const materialBySegmentId = (materials) => {
  const map = new Map();
  for (const material of materials) {
    const key = material.segment_id || `order_${material.segment_order}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(material);
  }
  return map;
};

const materialForBeat = ({ segmentId, role, materialsBySegment }) => {
  const rows = materialsBySegment.get(segmentId) || [];
  const wantsProof = /proof|price|demand|shop|traffic|netdisk|calculation|execution|risk|delivery|resource/u.test(role);
  const matched = rows.find((item) => item.status === "matched") || null;
  const pending = rows.find((item) => item.status && item.status !== "matched") || null;
  const selected = matched || pending || rows[0] || null;
  return {
    required: Boolean(wantsProof || selected?.required_for_video),
    status: selected?.status || (wantsProof ? "missing_requirement" : "not_required"),
    task_id: selected?.task_id || "",
    asset_id: selected?.asset_id || "",
    role: selected?.role || "",
    purpose: selected?.purpose || "",
    privacy_level: selected?.privacy_level || "",
  };
};

const ruleForBeat = ({ role, text, segment }) => {
  const scoped = cleanForScreen(`${segment.title || ""}${text}`);
  const title = segment.title || "";
  const fallback = {
    main_claim: textPreview(text, 42),
    display_keyword: title && visualChars(title) <= 8 ? title : "观点承接",
    support_label: "",
    number_anchor: "",
    visual_structure: "title_body_card",
    template_need: "one claim screen, optional subtitle",
  };
  const table = {
    price_gap: {
      main_claim: "标价0.2不是成交价，真实问价是19.9。",
      display_keyword: "别看标价",
      support_label: "0.2 -> 19.9",
      number_anchor: "0.2 / 19.9",
      visual_structure: "price_compare",
      template_need: "price/number contrast with proof screenshot",
    },
    demand_proof: {
      main_claim: "这个品有明确需求信号，重点看想要数和浏览量。",
      display_keyword: "需求验证",
      support_label: "2万人想要 / 6万浏览",
      number_anchor: "2万 / 6万",
      visual_structure: "proof_screenshot",
      template_need: "screenshot proof plus metric callouts",
    },
    framework_preview: {
      main_claim: "先把项目拆成四件事，给观众一个观看框架。",
      display_keyword: "四件事讲清",
      support_label: "卖什么 / 为啥急 / 怎么交付 / 怎么执行",
      number_anchor: "4",
      visual_structure: "directory",
      template_need: "4-item directory or active-list template",
    },
    identity: {
      main_claim: "建立讲解者身份，承接后面的项目拆解。",
      display_keyword: "圣矾工作室",
      support_label: "项目拆解",
      number_anchor: "",
      visual_structure: "identity_title",
      template_need: "short identity or presenter card",
    },
    project_model: {
      main_claim: "这个项目不是修手机，而是在闲鱼卖虚拟资料和解决路径。",
      display_keyword: scoped.includes("解决问题") || scoped.includes("资料链接") ? "解决路径" : "虚拟资料店",
      support_label: "不是卖手机，是卖资料链接",
      number_anchor: "",
      visual_structure: "contrast_title",
      template_need: "contrast big text or title/body card",
    },
    urgent_need: {
      main_claim: "手机数据和聊天记录平时不用，一旦出事就是急需求。",
      display_keyword: "急需场景",
      support_label: "误删 / 换机 / 取证",
      number_anchor: "",
      visual_structure: "scenario_list",
      template_need: "3-item scenario list or proof card",
    },
    risk_boundary: {
      main_claim: "不能夸大恢复结果，要把适用场景和交付边界说清楚。",
      display_keyword: "别承诺恢复",
      support_label: "只交付资料和工具路径",
      number_anchor: "",
      visual_structure: "warning_card",
      template_need: "warning title plus 2-4 rule items",
    },
    resource_flow: {
      main_claim: "资源整理的本质是把同行零散交付变成自己的可重复资料包。",
      display_keyword: "转存网盘",
      support_label: "买样本 -> 整理 -> 自有链接",
      number_anchor: "",
      visual_structure: "process_steps",
      template_need: "3-step process or directory template",
    },
    product_scope: {
      main_claim: "虚拟产品不只手机数据恢复，前提是不违规、不侵权、真实有用。",
      display_keyword: "合规资料",
      support_label: "日常 / 职场 / 线上服务",
      number_anchor: "",
      visual_structure: "category_grid",
      template_need: "keyword grid or category list",
    },
    selection_rules: {
      main_claim: "新手选品不要乱传资料，要按需求、价格、交付和售后筛。",
      display_keyword: "选品核心",
      support_label: "需求急 / 价格低 / 交付快 / 售后少",
      number_anchor: scoped.includes("80") ? "80%" : "",
      visual_structure: "four_keywords",
      template_need: "4-keyword grid or checklist",
    },
    shop_setup: {
      main_claim: "开店前先做账号和店铺包装，提升基本信任感。",
      display_keyword: "店铺包装",
      support_label: "昵称 / 头像 / 简介 / 信用",
      number_anchor: "",
      visual_structure: "operation_screenshot",
      template_need: "screenshot plus checklist callouts",
    },
    traffic_packaging: {
      main_claim: "流量靠发布和选品，标题要让客户一眼看懂解决什么问题。",
      display_keyword: "标题看懂",
      support_label: "发布 + 选品 + 需求词",
      number_anchor: "",
      visual_structure: "title_example",
      template_need: "listing/title screenshot with highlight",
    },
    automation_support: {
      main_claim: "AI和自动化工具的价值是省重复动作，不是替你躺赚。",
      display_keyword: "省重复动作",
      support_label: "发货 / 回复 / 批量上架",
      number_anchor: "",
      visual_structure: "three_point_emphasis",
      template_need: "3-item operation list",
    },
    delivery_flow: {
      main_claim: "虚拟资料的优势是低成本和轻交付，但交付说明必须清楚。",
      display_keyword: "交付说清",
      support_label: "低成本 / 不囤货 / 自动发货",
      number_anchor: "",
      visual_structure: "process_steps",
      template_need: "process or benefit list",
    },
    netdisk_revenue: {
      main_claim: "网盘拉新是可能的附加收益，但不能承诺每单都有。",
      display_keyword: "网盘拉新",
      support_label: "注册/会员分成看实际转化",
      number_anchor: scoped.includes("30") ? "7 / 30%" : "7",
      visual_structure: "proof_screenshot",
      template_need: "proof screenshot plus conservative number callout",
    },
    calculation_context: {
      main_claim: "26.9只是计算展示，真正要看交付和流程能不能闭环。",
      display_keyword: "流程闭环",
      support_label: "需求 / 价格 / 交付 / 信任",
      number_anchor: scoped.includes("26.9") ? "26.9" : "",
      visual_structure: "summary_checklist",
      template_need: "checklist or calculation proof screen",
    },
    execution_steps: {
      main_claim: "新手按三天拆执行：选品对标、包装资源、上架发货。",
      display_keyword: "三天执行",
      support_label: "选品 / 包装 / 上架",
      number_anchor: "3",
      visual_structure: "timeline_steps",
      template_need: "3-step timeline or process template",
    },
    cta: {
      main_claim: "把闲鱼虚拟资料 SOP 作为领取物承接结尾。",
      display_keyword: "领取SOP",
      support_label: "选品 / 上架 / 养号 / 发货",
      number_anchor: "",
      visual_structure: "cta_card",
      template_need: "CTA title with resource list",
    },
  };
  return table[role] || fallback;
};

const bannedDisplayKeywords = new Set([
  "闲鱼上有个品",
  "自己去弄",
  "自己操作",
  "修手机",
  "换手机了",
  "客户在意",
  "一步",
  "交付",
  "有个重点",
  "这里有个重点",
  "但我去问了一下",
]);

const MAX_DISPLAY_KEYWORD_CHARS = 6;

const normalizeDisplayKeyword = (value = "") => {
  let text = String(value || "")
    .replace(/^(再说|接下来讲|接下来|然后讲|然后说|再讲|先说|这里讲|这里说)/u, "")
    .replace(/和/u, "")
    .trim();
  const clean = cleanForScreen(text);
  if (/开店.*包装/u.test(clean)) return "开店包装";
  if (/网盘.*拉新/u.test(clean)) return "网盘拉新";
  if (/资料.*链接/u.test(clean)) return "资料链接";
  if (/交付.*边界/u.test(clean)) return "交付边界";
  if (/交付.*流程/u.test(clean)) return "交付流程";
  if (/发货.*说明/u.test(clean)) return "发货说明";
  if (/别.*承诺.*收益/u.test(clean)) return "别承诺收益";
  text = clean || text;
  return text;
};

const allowedPrefixKeywords = new Set([
  "虚拟资料店",
  "需求验证",
  "四件事讲清",
  "急需场景",
  "风险边界",
  "三天执行",
  "领取SOP",
]);

const qaBeat = (beat, previousBeat = null) => {
  const failures = [];
  const warnings = [];
  const keyword = cleanForScreen(beat.display_keyword);
  const voice = cleanForScreen(beat.voice_text);
  if (!keyword || visualChars(keyword) < 2) failures.push("display_keyword_too_short");
  if (visualChars(keyword) > MAX_DISPLAY_KEYWORD_CHARS) failures.push("display_keyword_too_long");
  if (bannedDisplayKeywords.has(keyword)) failures.push("raw_or_fragment_keyword");
  if (previousBeat && cleanForScreen(previousBeat.display_keyword) === keyword) warnings.push("adjacent_duplicate_keyword_review");
  if (voice.startsWith(keyword) && visualChars(keyword) <= 8 && !allowedPrefixKeywords.has(keyword)) {
    warnings.push("display_keyword_is_voice_prefix_review");
  }
  if (!/[证明验证别看急需风险边界路径资料店包装标题核心拉新闭环执行领取省合规说清转存网盘三天SOP真实成交价自动发货轻交付说明收益计算附加工具咨询刚需误删取证流程链接条件标准]/u.test(keyword)) {
    warnings.push("display_keyword_may_not_express_editorial_judgement");
  }
  if (beat.material_need.required && !["matched", "not_required"].includes(beat.material_need.status)) {
    warnings.push("material_needed_before_final_video");
  }
  if (beat.duration < 4) warnings.push("beat_duration_short");
  if (beat.duration > 30) warnings.push("beat_duration_long_review");
  const riskyText = cleanForScreen(beat.voice_text);
  const hasRiskWord = /稳定月入|一定能赚|躺赚|百分百恢复|成功包恢复/u.test(riskyText);
  const riskIsNegated = /不要.{0,12}(百分百恢复|成功包恢复)|不是.{0,12}躺赚|不能.{0,12}承诺/u.test(riskyText);
  if (hasRiskWord && !riskIsNegated) {
    failures.push("unsafe_or_guaranteed_claim");
  }
  return {
    ok: failures.length === 0,
    failures,
    warnings,
  };
};

const keywordAlternativesByRole = {
  price_gap: ["问真实价", "看成交价", "别看虚价", "价格核实", "成交价"],
  demand_proof: ["想要数", "浏览量", "需求信号", "数据证明"],
  framework_preview: ["拆成四件", "观看框架", "先讲框架"],
  project_model: ["资料链接", "不是修机", "卖路径", "资料店", "项目本质"],
  urgent_need: ["刚需场景", "误删取证", "出事才急", "急需求"],
  risk_boundary: ["交付边界", "别夸大", "适用场景", "风险边界", "不包恢复"],
  resource_flow: ["自有网盘", "整理资料", "资料链接", "转存流程", "资源整理"],
  product_scope: ["合规边界", "真实有用", "不违规"],
  selection_rules: ["筛选标准", "四个条件", "选品规则"],
  shop_setup: ["账号包装", "信任包装", "包装先做"],
  traffic_packaging: ["需求词", "标题包装", "一眼看懂"],
  automation_support: ["发货工具", "自动回复", "接住咨询", "省动作"],
  delivery_flow: ["交付边界", "自动发货", "轻交付", "资料链接", "发货说明", "不囤货", "说明清楚", "交付流程"],
  netdisk_revenue: ["拉新收益", "附加收益", "别承诺收益", "会员分成"],
  calculation_context: ["收益计算", "计算展示", "闭环判断"],
  execution_steps: ["第一天", "第二天", "第三天", "执行拆解", "三步跑通"],
  cta: ["领取清单", "评论领取", "领取资料", "资料包"],
  warning: ["交付边界", "开店包装", "网盘拉新", "别夸大", "风险边界"],
};

const keywordUsedRecently = (keyword, previousBeats, windowSize = 999) => {
  const clean = cleanForScreen(keyword);
  return previousBeats.slice(-windowSize).some((beat) => cleanForScreen(beat.display_keyword) === clean);
};

const uniqueKeywordForBeat = ({ rule, role, previousBeats }) => {
  const primaryKeyword = normalizeDisplayKeyword(rule.display_keyword);
  if (
    primaryKeyword &&
    visualChars(primaryKeyword) <= MAX_DISPLAY_KEYWORD_CHARS &&
    !bannedDisplayKeywords.has(cleanForScreen(primaryKeyword)) &&
    !keywordUsedRecently(primaryKeyword, previousBeats)
  ) {
    return {
      keyword: primaryKeyword,
      changed: cleanForScreen(primaryKeyword) !== cleanForScreen(rule.display_keyword),
      original: rule.display_keyword,
    };
  }
  const candidates = [
    ...(keywordAlternativesByRole[role] || []),
    ...String(rule.support_label || "")
      .split(/[\/+]|->|→|，|、/u)
      .map((item) => item.trim())
      .filter((item) => visualChars(item) >= 2 && visualChars(item) <= 8),
  ].map(normalizeDisplayKeyword);
  for (const candidate of candidates) {
    if (
      candidate &&
      visualChars(candidate) <= MAX_DISPLAY_KEYWORD_CHARS &&
      !bannedDisplayKeywords.has(cleanForScreen(candidate)) &&
      !keywordUsedRecently(candidate, previousBeats)
    ) {
      return { keyword: candidate, changed: true, original: rule.display_keyword };
    }
  }
  return { keyword: "观点承接", changed: true, original: rule.display_keyword };
};

const buildBeat = ({ items, beatIndex, materialsBySegment, previousBeats = [] }) => {
  const first = items[0];
  const last = items.at(-1);
  const segment = first.segment || {};
  const roleCounts = new Map();
  for (const item of items) roleCounts.set(item.role, (roleCounts.get(item.role) || 0) + 1);
  let role = items.at(-1)?.role || "explanation";
  let bestCount = roleCounts.get(role) || 0;
  for (const [candidate, count] of roleCounts.entries()) {
    if (count > bestCount) {
      role = candidate;
      bestCount = count;
    }
  }
  const voiceText = items.map((item) => item.tts.text).join("");
  const rule = ruleForBeat({ role, text: voiceText, segment });
  const keywordChoice = uniqueKeywordForBeat({ rule, role, previousBeats });
  const materialNeed = materialForBeat({
    segmentId: segment.segment_id || "",
    role,
    materialsBySegment,
  });
  const beat = {
    beat_id: `beat_${String(beatIndex + 1).padStart(3, "0")}`,
    source_segment_id: segment.segment_id || "",
    source_segment_title: segment.title || "",
    source_sentence_ids: items.map((item) => item.tts.id || `tts_${String(item.ttsIndex + 1).padStart(3, "0")}`),
    start: seconds(first.tts.start),
    end: seconds(last.tts.end),
    duration: seconds(Number(last.tts.end || 0) - Number(first.tts.start || 0)),
    editorial_role: role,
    role_family: roleFamily(role),
    voice_text: voiceText,
    voice_summary: textPreview(voiceText, 70),
    main_claim: rule.main_claim,
    display_keyword: keywordChoice.keyword,
    original_display_keyword: keywordChoice.original,
    display_keyword_revision: keywordChoice.changed ? "deduplicated_editorial_label" : "",
    support_label: rule.support_label,
    number_anchor: rule.number_anchor,
    proof_anchor: materialNeed.asset_id || materialNeed.task_id || "",
    material_need: materialNeed,
    visual_structure: rule.visual_structure,
    template_need: rule.template_need,
    planner_status: "review_before_template_selection",
  };
  beat.qa = qaBeat(beat, previousBeats.at(-1) || null);
  return beat;
};

const groupAssignmentsIntoBeats = ({ assignments, materialsBySegment, minSeconds, maxSeconds }) => {
  const beats = [];
  let current = [];
  const flush = () => {
    if (!current.length) return;
    const beat = buildBeat({
      items: current,
      beatIndex: beats.length,
      materialsBySegment,
      previousBeats: beats,
    });
    beats.push(beat);
    current = [];
  };

  for (const assignment of assignments) {
    const role = classifySentence({ text: assignment.tts.text, segment: assignment.segment });
    const item = { ...assignment, role };
    if (!current.length) {
      current.push(item);
      continue;
    }
    const currentStart = Number(current[0].tts.start || 0);
    const currentEnd = Number(current.at(-1).tts.end || currentStart);
    const nextEnd = Number(item.tts.end || currentEnd);
    const currentRole = current.at(-1).role;
    const roleChanged = role !== currentRole;
    const familyChanged = roleFamily(role) !== roleFamily(currentRole);
    const currentDuration = currentEnd - currentStart;
    const nextDuration = nextEnd - currentStart;
    const shouldBreak =
      nextDuration > maxSeconds ||
      (roleChanged && currentDuration >= minSeconds) ||
      (familyChanged && currentDuration >= Math.max(4, minSeconds * 0.6));
    if (shouldBreak) flush();
    current.push(item);
  }
  flush();
  return beats;
};

const markdownTable = (beats) => {
  const rows = [
    "| Beat | Time | Role | Display | Support | Claim | Material | QA |",
    "|---|---:|---|---|---|---|---|---|",
  ];
  for (const beat of beats) {
    const qa = beat.qa.failures.length ? `FAIL:${beat.qa.failures.join(",")}` : beat.qa.warnings.length ? `WARN:${beat.qa.warnings.join(",")}` : "OK";
    rows.push(
      `| ${beat.beat_id} | ${beat.start}-${beat.end}s | ${beat.editorial_role} | ${beat.display_keyword} | ${beat.support_label || "-"} | ${beat.main_claim} | ${beat.material_need.status}:${beat.material_need.asset_id || beat.material_need.task_id || "-"} | ${qa} |`,
    );
  }
  return rows.join("\n");
};

const writeReviewMarkdown = async ({ file, beats, reviewBeats, input }) => {
  const blocking = beats.flatMap((beat) => beat.qa.failures.map((failure) => ({ beat_id: beat.beat_id, failure })));
  const warnings = beats.flatMap((beat) => beat.qa.warnings.map((warning) => ({ beat_id: beat.beat_id, warning })));
  const content = `# Semantic Beat Review

Generated: ${new Date().toISOString()}

## Input

- Rewrite root: \`${input.rewriteRoot}\`
- TTS timeline: \`${input.ttsTimelinePath}\`
- Review seconds: \`${input.reviewSeconds}\`
- Beat count: \`${beats.length}\`
- Review beat count: \`${reviewBeats.length}\`
- Blocking QA: \`${blocking.length}\`
- Warnings: \`${warnings.length}\`

## Review Slice

${markdownTable(reviewBeats)}

## Full Beat Table

${markdownTable(beats)}

## Notes

- This file is a review artifact before Jianying template selection.
- Do not generate another Jianying draft from raw phrase-level storyboard output until the review slice is accepted.
- \`display_keyword\` must be an editorial label: claim, proof, action, risk, process, or CTA. It should not be a raw transcript fragment.
`;
  await writeFile(file, content, "utf8");
};

const main = async () => {
  const rewriteRoot = resolve(readOption("rewrite", DEFAULT_REWRITE_ROOT));
  const outputDir = resolve(readOption("output-dir", join(rewriteRoot, `semantic_beats_${stamp()}`)));
  const reviewSeconds = Number(readOption("review-seconds", "90")) || 90;
  const minSeconds = Number(readOption("min-beat-seconds", "6")) || 6;
  const maxSeconds = Number(readOption("max-beat-seconds", "18")) || 18;
  const ttsTimelinePath = await findTimelineFile(rewriteRoot);

  const requiredFiles = [
    join(rewriteRoot, "rewrite_segments.json"),
    join(rewriteRoot, "voice_script.txt"),
    join(rewriteRoot, "material_requirements.json"),
    ttsTimelinePath,
  ];
  const missing = requiredFiles.filter((file) => !existsSync(file));
  if (missing.length) throw new Error(`Missing semantic beat input files:\n${missing.join("\n")}`);

  const rewriteSegments = normalizeRewriteSegments(await readJson(join(rewriteRoot, "rewrite_segments.json")));
  const materialRequirements = await readJson(join(rewriteRoot, "material_requirements.json"));
  const ttsTimeline = await readJson(ttsTimelinePath);
  const scriptContract = await validateScriptTimelineContract({
    rewriteRoot,
    timeline: ttsTimeline,
    timelinePath: ttsTimelinePath,
  });
  if (!scriptContract.ok && !hasFlag("allow-tts-script-mismatch")) {
    throw new Error(formatScriptTimelineContractError(scriptContract));
  }

  const rawTtsSegments = (ttsTimeline.segments || []).filter((segment) => Number(segment.end) > Number(segment.start));
  const materialsBySegment = materialBySegmentId(materialRequirements);
  const assignments = assignTtsToRewriteSegments(rawTtsSegments, rewriteSegments);
  const beats = groupAssignmentsIntoBeats({ assignments, materialsBySegment, minSeconds, maxSeconds });
  const reviewBeats = beats.filter((beat) => beat.start < reviewSeconds);
  const qa = {
    ok: beats.every((beat) => beat.qa.ok),
    checked_at: new Date().toISOString(),
    beat_count: beats.length,
    review_beat_count: reviewBeats.length,
    blocking_failures: beats.flatMap((beat) =>
      beat.qa.failures.map((failure) => ({
        beat_id: beat.beat_id,
        source_segment_id: beat.source_segment_id,
        display_keyword: beat.display_keyword,
        failure,
      })),
    ),
    warnings: beats.flatMap((beat) =>
      beat.qa.warnings.map((warning) => ({
        beat_id: beat.beat_id,
        source_segment_id: beat.source_segment_id,
        display_keyword: beat.display_keyword,
        warning,
      })),
    ),
  };

  await mkdir(outputDir, { recursive: true });
  await writeJson(join(outputDir, "semantic_beats.json"), {
    ok: qa.ok,
    run_id: `semantic_beats_${stamp()}`,
    generated_at: new Date().toISOString(),
    source_rewrite_root: rewriteRoot,
    tts_timeline_path: ttsTimelinePath,
    review_seconds: reviewSeconds,
    min_beat_seconds: minSeconds,
    max_beat_seconds: maxSeconds,
    script_tts_contract: scriptContract,
    beat_count: beats.length,
    review_beat_count: reviewBeats.length,
    beats,
  });
  await writeJson(join(outputDir, "semantic_keyword_qa.json"), qa);
  await writeReviewMarkdown({
    file: join(outputDir, "semantic_beats_review.md"),
    beats,
    reviewBeats,
    input: { rewriteRoot, ttsTimelinePath, reviewSeconds },
  });

  console.log(
    JSON.stringify(
      {
        ok: qa.ok,
        output_dir: outputDir,
        beats: beats.length,
        review_beats: reviewBeats.length,
        blocking_failures: qa.blocking_failures.length,
        warnings: qa.warnings.length,
        review_markdown: join(outputDir, "semantic_beats_review.md"),
      },
      null,
      2,
    ),
  );
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
