import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const MEDIA_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".mp4", ".mov", ".mkv", ".avi", ".webm"]);
export const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
export const VIDEO_EXTS = new Set([".mp4", ".mov", ".mkv", ".avi", ".webm"]);
export const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".aac"]);

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    if (!raw.startsWith("--")) {
      args._.push(raw);
      continue;
    }
    const eq = raw.indexOf("=");
    if (eq !== -1) {
      args[raw.slice(2, eq)] = raw.slice(eq + 1);
      continue;
    }
    const key = raw.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      args[key] = next;
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

export function round3(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}

export function hash(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex");
}

export function idFor(prefix, value, size = 10) {
  return `${prefix}-${hash(value).slice(0, size)}`;
}

export function cleanTerm(value) {
  return String(value || "")
    .replace(/\[[^\]]+\]/g, "")
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9.]/g, "")
    .trim();
}

export function normalize(value) {
  return cleanTerm(value).toLowerCase();
}

export function uniq(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const value = String(item || "").trim();
    const key = normalize(value);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(value);
  }
  return result;
}

export function trimText(value, max) {
  const text = String(value || "").trim();
  return text.length > max ? text.slice(0, max) : text;
}

export function splitScriptSentences(text) {
  return String(text || "")
    .replace(/\r/g, "")
    .split(/(?<=[，。！？；：,.!?;:])/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function textTokens(text) {
  const known = extractKnownPhrases(text);
  const raw = String(text || "")
    .replace(/[，。！？；：,.!?;:《》“”"()（）]/g, " ")
    .replace(/(给大家|揭秘|一个|这个|那个|然后|所以|但是|而是|就是|其实|大家|一下|可以|进行|已经|后续)/g, " ")
    .split(/\s+|、|\/|和|与|以及|还有|→|-/g)
    .map((item) => cleanTerm(item))
    .filter((item) => item.length >= 2 && item.length <= 12);
  return uniq([...known, ...raw]);
}

export function extractKnownPhrases(text) {
  const normalized = cleanTerm(text);
  const phrases = [
    "不用囤货",
    "不用囤实物",
    "全程零推广",
    "零推广",
    "零发货",
    "零成本投入",
    "零成本",
    "复制粘贴上架",
    "复制粘贴",
    "增收百元",
    "每天轻松增收百元",
    "专注副业",
    "虚拟产品",
    "虚拟类目需求大",
    "出单快",
    "无需手动发货",
    "系统自动发资源",
    "省心省事",
    "闲鱼虚拟赚钱36集",
    "易出单",
    "刚需足",
    "资源好找",
    "考研资料",
    "爆款考研资料",
    "考研刚需",
    "考研报名人数475万",
    "475万",
    "初试三个月",
    "黄金期",
    "学员实操案例",
    "成交993单",
    "993单",
    "单品定价2元",
    "2元",
    "无限复制",
    "自动发货工具",
    "资源获取渠道",
    "微信搜一搜",
    "网盘搜索工具",
    "电商平台",
    "账号注册",
    "静默养号",
    "人设包装",
    "芝麻信用授权",
    "上岸学长",
    "上岸学姐",
    "商品配图",
    "详情文案",
    "AI帮写",
    "拍下秒发资源",
    "上新节奏",
    "一键设置自动发货",
    "被动躺赚"
  ];
  return phrases.filter((phrase) => normalized.includes(cleanTerm(phrase)));
}

export function classifyIntent(text) {
  const normalized = normalize(text);
  if (/公屏.*保护|保护/.test(normalized)) {
    return "screen_directive";
  }
  if (/大家好|我是|博主/.test(normalized)) {
    return "identity";
  }
  if (/前几期|上期|上一期/.test(normalized)) {
    return "transition";
  }
  if (/点赞|关注|收藏|下期再见|一键三连|公众号|回复|想看|整套系列|避免后续|找不到更新/.test(normalized)) {
    return "cta";
  }
  if (/案例|成交|订单|收益|收入|付款|实测|证明|报名人数|475万|993单|2元/.test(normalized)) {
    return "proof";
  }
  if (/别|避坑|误区|异常账号|切记|不要|风险|违规|踩坑/.test(normalized)) {
    return "risk";
  }
  if (/对比|有人卖|有人买|差距|同款/.test(normalized)) {
    return "compare";
  }
  if (/第一|第二|第三|一、|二、|三、|四、|1、|2、|3、|步骤|打开|下载|登录|搜索|输入|上传|发布|设置|开通|绑定|授权|上架|配图|文案|注册|养号|包装/.test(text)) {
    return "step";
  }
  if (/不用|零|无需|省心|省事|需求大|出单快|刚需|火爆|黄金期|被动|自动/.test(normalized)) {
    return "benefit";
  }
  if (/本期|聚焦|分享|拆解|核心玩法|正式开讲/.test(normalized)) {
    return "claim";
  }
  return "claim";
}

export function sectionRoleForText(text, intent) {
  const raw = String(text || "");
  const normalized = normalize(raw);
  if (intent === "hook") {
    return "hook";
  }
  if (intent === "cta") {
    return "cta";
  }
  if (intent === "transition") {
    return "transition";
  }
  if (/^(第一|第二|第三|第四|第五|第六|第七|第八|第九|第十)[步点个条]?/.test(raw) || /^[一二三四五六七八九十][、.．]/.test(raw) || /^\d+[、.．]/.test(raw)) {
    return "numbered_step";
  }
  if (/^(先|再|然后|最后|接着)/.test(raw) && /看|做|搜|发|改|设置|判断|准备/.test(raw)) {
    return "method_step";
  }
  if (/记住|核心|重点|关键|总结|所以你/.test(normalized)) {
    return "main_point";
  }
  if (/比如|举个例子|你看|像这种/.test(normalized)) {
    return "example";
  }
  if (intent === "proof") {
    return "proof_caption";
  }
  if (intent === "risk") {
    return "warning";
  }
  return "supporting_detail";
}

export function claimTypeForText(text, intent) {
  const normalized = normalize(text);
  if (intent === "cta" || intent === "transition" || intent === "identity" || intent === "screen_directive") {
    return "non_claim";
  }
  if (/收益|收入|赚钱|利润|付款|支付金额|成交|订单|出单|卖了|赚了|回本/.test(normalized)) {
    return "result_claim";
  }
  if (/有人搜|会搜|搜索|需求|想要|浏览|会问|关键词|下拉|相关搜索/.test(normalized)) {
    return "demand_claim";
  }
  if (/同行|有人卖|有人买|闲鱼|商品页|挂着|卖家|同款|价格/.test(normalized)) {
    return "marketplace_claim";
  }
  if (/第一|第二|第三|步骤|先|再|然后|打开|登录|设置|搜索|发布|上架|发货|交付|资料包|工具/.test(normalized)) {
    return "method_claim";
  }
  if (/别|不要|避坑|风险|违规|隐私|破解|百分百|承诺|退款|封号/.test(normalized)) {
    return "risk_claim";
  }
  if (/因为|所以|判断|标准|看.*是不是|能不能|适不适合/.test(normalized)) {
    return "criterion_claim";
  }
  if (/我|自己|实测|经验|见过|做过/.test(normalized)) {
    return "experience_claim";
  }
  return intent === "benefit" ? "benefit_claim" : "opinion_claim";
}

export function evidenceStrengthForClaim(claimType, text) {
  const normalized = normalize(text);
  if (claimType === "non_claim" || /过渡|开场|正式开讲/.test(normalized)) {
    return "none";
  }
  if (claimType === "result_claim") {
    return "strong_required";
  }
  if (claimType === "risk_claim" && /违规|隐私|破解|百分百|承诺/.test(normalized)) {
    return "official_or_strong_required";
  }
  if (claimType === "demand_claim" || claimType === "marketplace_claim") {
    return "weak_ok";
  }
  if (claimType === "method_claim" || claimType === "criterion_claim") {
    return "context_required";
  }
  return "optional";
}

export function evidenceRequiredForClaim(claimType, text) {
  const normalized = normalize(text);
  const required = [];
  if (claimType === "demand_claim") {
    required.push("baidu_keyword_interest", "google_keyword_interest");
    if (/闲鱼/.test(normalized)) {
      required.push("xianyu_search_supply");
    }
  }
  if (claimType === "marketplace_claim") {
    required.push("xianyu_listing_interest", "xianyu_search_supply");
  }
  if (claimType === "result_claim") {
    if (/成交|订单|出单/.test(normalized)) {
      required.push("xianyu_order_transaction");
    }
    if (/收益|收入|赚钱|付款|支付金额|利润/.test(normalized)) {
      required.push("xianyu_payment_revenue");
    }
    if (!required.length) {
      required.push("transaction_case", "revenue_case");
    }
  }
  if (claimType === "method_claim") {
    if (/交付|资料包|发货|工具|网盘/.test(normalized)) {
      required.push("product_package_contents", "delivery_tool_backend");
    } else {
      required.push("operation_step", "how_to_step");
    }
  }
  if (claimType === "risk_claim") {
    required.push("official_policy_reference", "platform_rule");
  }
  if (claimType === "criterion_claim") {
    required.push("xianyu_listing_interest", "baidu_keyword_interest");
  }
  return uniq(required);
}

export function avoidAssetsForClaim(claimType, text) {
  const normalized = normalize(text);
  const avoid = [];
  if (!/网盘拉新|夸克|辅助收入|网盘收益|拉新收益/.test(normalized)) {
    avoid.push("netdisk_promo_revenue_case", "auxiliary_revenue_case", "auxiliary_income_case");
  }
  if (claimType !== "result_claim") {
    avoid.push("unrelated_revenue_case", "generic_income_screenshot", "payment_revenue");
  }
  if (claimType !== "demand_claim") {
    avoid.push("search_only_as_proof");
  }
  if (claimType !== "method_claim") {
    avoid.push("operation_screenshot_without_step");
  }
  return uniq(avoid);
}

export function relationToPreviousText(previousText, text) {
  const current = String(text || "");
  if (!previousText) {
    return "start";
  }
  if (/^(第一|第二|第三|第四|第五|第六|第七|第八|第九|第十)|^[一二三四五六七八九十][、.．]|^\d+[、.．]/.test(current)) {
    return "sequence";
  }
  if (/但是|但|不过|问题是|反过来|不是/.test(current)) {
    return "contrast";
  }
  if (/因为|所以|因此|这就是/.test(current)) {
    return "cause_effect";
  }
  if (/比如|举个例子|像这种/.test(current)) {
    return "example";
  }
  if (/总结|所以你记住|最后/.test(current)) {
    return "summary";
  }
  return "elaboration";
}

export function visualTaskForSemantics(intent, claimType, sectionRole) {
  if (sectionRole === "hook") {
    return "create_hook";
  }
  if (sectionRole === "numbered_step" || sectionRole === "method_step" || claimType === "method_claim") {
    return "teach_step";
  }
  if (claimType === "demand_claim" || claimType === "marketplace_claim" || intent === "proof") {
    return "prove_claim";
  }
  if (claimType === "risk_claim" || sectionRole === "warning") {
    return "warn_and_filter";
  }
  if (sectionRole === "section_title" || sectionRole === "main_point") {
    return "anchor_section";
  }
  if (claimType === "result_claim") {
    return "show_result_evidence";
  }
  if (intent === "cta") {
    return "drive_action";
  }
  return "explain_point";
}

export function emotionForSemantics(intent, claimType, sectionRole, text) {
  const normalized = normalize(text);
  if (sectionRole === "hook" || /离谱|直接|真的|重点|核心/.test(normalized)) {
    return "hard_punch";
  }
  if (claimType === "risk_claim" || intent === "risk") {
    return "warning";
  }
  if (claimType === "result_claim" || intent === "proof") {
    return "trust_building";
  }
  if (sectionRole === "numbered_step" || claimType === "method_claim") {
    return "calm_explain";
  }
  if (intent === "cta" || intent === "transition") {
    return "muted";
  }
  return "light_emphasis";
}

export function layoutHintForSemantics(intent, claimType, sectionRole, text) {
  const normalized = normalize(text);
  if (sectionRole === "hook") {
    return /吗|为什么|是不是|有没有/.test(normalized) ? "question_hit" : "hook_hit";
  }
  if (sectionRole === "numbered_step" || sectionRole === "method_step") {
    return "numbered_step";
  }
  if (claimType === "demand_claim") {
    return "proof_label_with_search";
  }
  if (claimType === "marketplace_claim") {
    return "proof_label_with_listing";
  }
  if (claimType === "result_claim") {
    return "result_proof";
  }
  if (claimType === "risk_claim") {
    return "warning_punch";
  }
  if (sectionRole === "main_point") {
    return "section_title";
  }
  return "explain_text";
}

export function visualTextForSemantics(text, intent, claimType, sectionRole) {
  const raw = String(text || "").trim();
  const normalized = normalize(raw);
  const numbered = raw.match(/^(第一|第二|第三|第四|第五|第六|第七|第八|第九|第十)[步点个条]?[，,：:、\s]*(.{0,18})/);
  if (numbered) {
    const tail = cleanVisualPhrase(numbered[2] || "");
    return trimText(`${numbered[1]}步${tail ? `：${tail}` : ""}`, 12);
  }
  const simpleNumbered = raw.match(/^([一二三四五六七八九十]|\d+)[、.．]\s*(.{2,18})/);
  if (simpleNumbered) {
    return trimText(`第${simpleNumbered[1]}点：${cleanVisualPhrase(simpleNumbered[2])}`, 12);
  }
  const quoted = raw.match(/[“「]([^”」]{2,10})[”」]/);
  if (quoted && intent === "screen_directive") {
    return trimText(quoted[1], 10);
  }
  if (sectionRole === "hook") {
    if (/不是.*而是/.test(raw)) {
      return trimText(raw.replace(/^.*不是/, "不是").replace(/，.*$/, ""), 10);
    }
    return trimText(cleanVisualPhrase(raw), 10);
  }
  if (claimType === "demand_claim") {
    if (/有人搜|会搜|搜索/.test(normalized)) return "看搜索词";
    return "看兴趣信号";
  }
  if (claimType === "marketplace_claim") {
    if (/价格/.test(normalized)) return "先看同行价格";
    return "闲鱼有人在卖";
  }
  if (claimType === "method_claim") {
    if (/先.*需求|判断.*需求/.test(normalized)) return "先验需求";
    if (/资料包|交付|发货/.test(normalized)) return "交付要说清";
    if (/包装|简介|账号/.test(normalized)) return "账号要包装";
    return "照步骤做";
  }
  if (claimType === "risk_claim") {
    if (/百分百|承诺/.test(normalized)) return "别承诺百分百";
    if (/隐私|别人手机/.test(normalized)) return "隐私别碰线";
    return "先排雷";
  }
  if (claimType === "result_claim") {
    if (/支付金额|付款/.test(normalized)) return "看支付金额";
    if (/订单|成交|出单/.test(normalized)) return "看真实订单";
    return "结果要有证据";
  }
  if (sectionRole === "main_point") {
    return trimText(cleanVisualPhrase(raw), 10);
  }
  return trimText(cleanVisualPhrase(raw), 12);
}

function cleanVisualPhrase(value) {
  return String(value || "")
    .replace(/^(其实|然后|所以|但是|这里|你会发现|大家记住|我跟你说)/, "")
    .replace(/[，。！？；：,.!?;:].*$/u, "")
    .replace(/(这个|那个|就是|一下|大家|我们|你们|他们)/g, "")
    .trim();
}

export function qaRulesForSemantics(claimType, evidenceStrength, sectionRole) {
  const rules = [];
  if (claimType === "result_claim") {
    rules.push("must_not_use_search_as_revenue_proof", "requires_transaction_or_payment_evidence");
  }
  if (claimType === "demand_claim") {
    rules.push("search_screenshot_only_proves_interest");
  }
  if (claimType === "marketplace_claim") {
    rules.push("listing_interest_not_transaction");
  }
  if (evidenceStrength === "official_or_strong_required") {
    rules.push("requires_official_or_strong_evidence");
  }
  if (sectionRole === "numbered_step") {
    rules.push("must_use_step_layout");
  }
  return rules;
}

export function importanceForIntent(intent, text) {
  const normalized = normalize(text);
  let score = {
    hook: 0.96,
    screen_directive: 0.82,
    identity: 0.34,
    benefit: 0.88,
    proof: 0.9,
    risk: 0.86,
    compare: 0.82,
    step: 0.78,
    claim: 0.7,
    transition: 0.32,
    cta: 0.24,
  }[intent] ?? 0.6;
  if (/不用|零成本|出单快|成交|993单|475万|黄金期|自动发货/.test(normalized)) {
    score += 0.08;
  }
  return Math.min(1, round3(score));
}

export function highlightCandidates(text, keywords = textTokens(text)) {
  const priority = [
    /零成本/,
    /出单快/,
    /不用发货|零发货|无需手动发货/,
    /不用囤货/,
    /成交.*单|993单/,
    /475万/,
    /黄金期/,
    /自动发货/,
    /被动躺赚/,
    /别|不要|误区/,
  ];
  for (const pattern of priority) {
    const hit = keywords.find((item) => pattern.test(item)) || (pattern.test(text) ? extractPatternText(text, pattern) : "");
    if (hit) {
      return [trimText(hit, 10)];
    }
  }
  const numeric = keywords.find((item) => /\d/.test(item) && item.length <= 8);
  return numeric ? [numeric] : keywords.slice(1, 2);
}

function extractPatternText(text, pattern) {
  const terms = textTokens(text);
  return terms.find((item) => pattern.test(item)) || "";
}

export function visualNeedsForIntent(intent, text) {
  const normalized = normalize(text);
  if (intent === "screen_directive") {
    return ["screen_text", "big_text"];
  }
  if (intent === "identity") {
    return ["identity_clip"];
  }
  if (intent === "cta") {
    return ctaNeedsVisual(text) ? ["big_text"] : ["muted"];
  }
  if (intent === "transition") {
    return ["muted"];
  }
  if (intent === "proof") {
    return ["proof", "screenshot"];
  }
  if (intent === "step") {
    return ["screenshot", "step"];
  }
  if (intent === "risk") {
    return ["big_text"];
  }
  if (/表情|惊讶|离谱|误区/.test(normalized)) {
    return ["meme", "big_text"];
  }
  if (textTokens(text).length >= 3) {
    return ["keyword_grid"];
  }
  return ["big_text"];
}

export function walkFiles(root) {
  const result = [];
  if (!fs.existsSync(root)) {
    return result;
  }
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        result.push(fullPath);
      }
    }
  }
  return result.sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
}

export function assetTypeFromPath(file) {
  const ext = path.extname(file).toLowerCase();
  const normalized = normalize(file);
  if (IMAGE_EXTS.has(ext)) {
    if (/表情|meme|emoji/.test(normalized)) {
      return "meme";
    }
    if (/人设|人物|avatar|persona/.test(normalized)) {
      return "persona";
    }
    if (/背景|background|texture/.test(normalized)) {
      return "background";
    }
    return "screenshot";
  }
  if (VIDEO_EXTS.has(ext)) {
    if (/自我介绍|自我|介绍|人设|identity|intro|persona/.test(normalized)) {
      return "identity_clip";
    }
    if (/背景|background|底层|base/.test(normalized)) {
      return "background";
    }
    return "clip";
  }
  if (AUDIO_EXTS.has(ext)) {
    return "sfx";
  }
  return "unknown";
}

export function categoryFromPath(materialRoot, file) {
  const rel = path.relative(materialRoot, file);
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (parts.length >= 2) {
    return cleanTerm(parts[0]) || cleanTerm(parts[parts.length - 2]);
  }
  return cleanTerm(path.basename(file, path.extname(file)));
}

export function tagsFromPath(materialRoot, file) {
  const rel = path.relative(materialRoot, file);
  const parts = rel.split(/[\\/]/).filter(Boolean);
  const base = path.basename(file, path.extname(file));
  return uniq([
    ...parts.slice(0, -1).map((item) => cleanTerm(item)),
    cleanTerm(base),
    ...textTokens(parts.join(" ")),
    ...textTokens(base),
  ]).filter(Boolean);
}

export function scoreAssetForBeat(asset, beat) {
  const haystack = normalize([
    asset.category,
    asset.file,
    asset.role,
    asset.evidence_role,
    asset.claim_scope,
    ...(asset.proves || []),
    ...(asset.tags || []),
    asset.ocr_text || "",
  ].join(" "));
  if (beat.intent === "screen_directive") {
    return asset.type === "meme" ? 18 : 0;
  }
  if (beat.intent === "identity") {
    return asset.type === "identity_clip" ? 100 : 0;
  }
  const terms = uniq([
    ...(beat.asset_query || []),
    ...(beat.main_keywords || []),
    beat.highlight_word,
    beat.summary,
    beat.intent,
  ])
    .flatMap((item) => textTokens(item))
    .filter(Boolean);
  let score = 0;
  for (const query of beat.asset_query || []) {
    const normalizedQuery = normalize(query);
    if (normalizedQuery && haystack.includes(normalizedQuery)) {
      score += 62;
    }
  }
  for (const term of terms) {
    const normalizedTerm = normalize(term);
    if (!normalizedTerm) {
      continue;
    }
    if (haystack.includes(normalizedTerm)) {
      score += normalizedTerm.length >= 3 ? 18 : 10;
    } else if (normalizedTerm.includes("考研") && haystack.includes("考研")) {
      score += 8;
    } else if (normalizedTerm.includes("资料") && haystack.includes("资料")) {
      score += 8;
    } else if (normalizedTerm.includes("自动") && haystack.includes("自动")) {
      score += 8;
    } else if (normalizedTerm.includes("恢复") && haystack.includes("恢复")) {
      score += 10;
    } else if (normalizedTerm.includes("备份") && haystack.includes("备份")) {
      score += 10;
    } else if (normalizedTerm.includes("风险") && haystack.includes("风险")) {
      score += 10;
    }
  }

  const text = normalize([beat.summary, beat.intent, ...(beat.main_keywords || [])].join(" "));
  const rules = [
    [/手机数据恢复|数据恢复|恢复问题|有人会搜|会点|会问/, /手机数据恢复|百度搜索|搜索需求|需求证明|同行页面|想要|浏览/],
    [/微信聊天记录|微信|聊天记录/, /微信聊天记录恢复|官方教程|恢复路径/],
    [/手机照片|照片误删|最近删除|云空间/, /手机照片恢复|最近删除|云空间|照片找回/],
    [/备份|icloud|本机备份|苹果|安卓|华为/, /官方教程|备份恢复|icloud|安卓备份|苹果|华为/],
    [/资料包|交付|工具清单|工具目录|网盘/, /资料包|网盘交付|工具目录|产品|交付/],
    [/隐私|违规|破解|别人手机|百分百恢复|排雷|账号做废|风险/, /隐私风险|风险边界|合规排雷|riskcompliance/],
    [/账号包装|简介|资料设置/, /账号包装|个人简介|资料设置/],
    [/测试数据|曝光|浏览|订单|支付金额/, /测试数据|曝光|订单|支付金额/],
    [/辅助收入|收益|网盘分发/, /网盘收益|辅助收入|收益案例/],
    [/报名|人数|475万/, /报名人数/],
    [/成交|993单|案例|学员|收益|2元/, /案例|账号案例|签到/],
    [/自动|发货|资源|秒发/, /自动发货/],
    [/微信|搜一搜/, /微信搜一搜/],
    [/电商|淘宝|拼多多|平台/, /电商平台|各大电商平台/],
    [/上架|商品|配图|发布/, /上商品|考研资料品/],
    [/考研|资料|英语|政治|数学|模拟|笔记/, /考研/],
    [/登录|注册|账号/, /登录账号|账号/],
    [/芝麻|信用|授权|实名/, /芝麻信用|设置芝麻信用分/],
    [/自用|搜盘|工具|网盘/, /自用app/],
  ];
  for (const [textPattern, assetPattern] of rules) {
    if (textPattern.test(text) && assetPattern.test(haystack)) {
      score += 42;
    }
  }
  if (beat.asset_need === "operation_screenshot" && /上商品|登录|设置|微信|自用|平台|自动发货/.test(haystack)) {
    score += 32;
  }
  if (beat.asset_need === "proof_screenshot" && /案例|报名|自动发货|账号|签到/.test(haystack)) {
    score += 32;
  }
  if (beat.asset_need === "semantic_screenshot" && /考研|资料|自动发货|上商品|手机数据恢复|微信聊天记录|手机照片|官方教程|备份恢复|最近删除|云空间|网盘交付|隐私风险|风险边界|同行页面|账号包装/.test(haystack)) {
    score += 24;
  }
  if (beat.intent === "proof" && /案例|报名|签到/.test(haystack)) {
    score += 18;
  }
  if (beat.intent === "step" && /上商品|登录|设置|微信|自用|平台/.test(haystack)) {
    score += 18;
  }
  if (beat.intent === "cta" || beat.intent === "transition") {
    score -= 80;
  }
  score += assetRoleAdjustment(asset, beat, haystack, text);
  return Math.max(0, score);
}

function assetRoleAdjustment(asset, beat, haystack, text) {
  let score = 0;
  const sourceText = normalize([beat.source_text, beat.summary, ...(beat.main_keywords || [])].join(" "));
  const role = normalize([asset.role || "", asset.evidence_role || "", asset.claim_scope || ""].join(" "));
  const isSearchProcess = /acquisitionsearch|搜索|搜一搜|微信搜|公众号|问一问|ai搜索/.test(haystack + role);
  const isProductProof = /product|listing|example|资料品|上商品|商品|笔记|模拟|数学|英语|政治|资料包/.test(haystack + role);
  const isDemandProof = /demand|报名人数|图表|475万|刚需|赛道|需求证明|搜索需求|keywordinterest|listinginterest/.test(haystack + role);
  const isResultProof = /result|案例|账号案例|成交|收益|993|签到/.test(haystack + role);
  const needsDemandOrProduct =
    /爆款|刚需|需求|火爆|赛道/.test(sourceText) || /爆款|刚需|需求|火爆|赛道/.test(text);
  const needsAcquisitionPath = /微信|搜一搜|搜索|渠道|哪里找|获取|有人会搜|会点|会问/.test(sourceText);

  if (needsDemandOrProduct) {
    if (isDemandProof || isProductProof || isResultProof) {
      score += 44;
    }
    if (isSearchProcess && !needsAcquisitionPath) {
      score -= 74;
    }
  }
  if (needsAcquisitionPath && isSearchProcess) {
    score += 58;
  }
  if (asset.type === "background" || asset.type === "identity_clip") {
    score -= 90;
  }
  return score;
}

export function confidenceFromScore(score) {
  return round3(Math.min(0.98, score / 100));
}

export function sceneTypeForBeat(beat, asset) {
  if (beat.layout_hint === "hook_hit" || beat.layout_hint === "question_hit") {
    return "big_text_hit";
  }
  if (beat.section_role === "numbered_step" || beat.layout_hint === "numbered_step") {
    return asset ? "phone_screenshot" : "step_focus";
  }
  if (beat.layout_hint === "warning_punch") {
    return "big_text_hit";
  }
  if (beat.layout_hint === "result_proof" && asset) {
    return "proof_stack";
  }
  if (beat.intent === "screen_directive") {
    return "screen_directive";
  }
  if (beat.intent === "identity") {
    return "identity_clip";
  }
  if (beat.intent === "cta") {
    return ctaNeedsVisual(beat.source_text || beat.summary) ? "big_text_hit" : "muted_transition";
  }
  if (beat.intent === "transition" || beat.importance < 0.4) {
    return "muted_transition";
  }
  if (beat.intent === "proof" && asset) {
    return "proof_stack";
  }
  if (beat.intent === "step" && asset) {
    return "phone_screenshot";
  }
  if (beat.intent === "step") {
    return "step_focus";
  }
  if (beat.intent === "compare") {
    return "compare_split";
  }
  if (beat.intent === "risk") {
    return "big_text_hit";
  }
  if ((beat.main_keywords || []).length >= 3) {
    return "keyword_grid";
  }
  if (asset) {
    return "phone_screenshot";
  }
  return "big_text_hit";
}

export function safePublicName(file) {
  const ext = path.extname(file).toLowerCase();
  const base = path.basename(file, ext)
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "asset";
  return `${base}-${hash(file).slice(0, 8)}${ext}`;
}

export function ctaNeedsVisual(text) {
  return /点赞|关注|收藏|找不到更新|一键三连|下期再见/.test(normalize(text));
}
