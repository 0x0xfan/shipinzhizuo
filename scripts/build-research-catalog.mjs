import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  IMAGE_EXTS,
  VIDEO_EXTS,
  assetTypeFromPath,
  categoryFromPath,
  parseArgs,
  tagsFromPath,
  walkFiles,
  writeJson,
} from "./workflow-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const researchRoot = path.resolve(args._[0] || args.input || path.join("..", "素材采集"));
const output = path.resolve(args.output || path.join(researchRoot, "asset_research_catalog.json"));
const metadata = readFolderMetadata(researchRoot);
const supported = new Set([...IMAGE_EXTS, ...VIDEO_EXTS]);
const files = walkFiles(researchRoot)
  .filter((file) => supported.has(path.extname(file).toLowerCase()))
  .filter((file) => !/thumbs\.db$/i.test(file));

const assets = files.map((file, index) => {
  const relPath = path.relative(researchRoot, file).replaceAll("\\", "/");
  const meta = metadata.get(relPath) || metadata.get(path.basename(file)) || {};
  const evidenceRole = meta.evidence_role || roleFromPath(researchRoot, file);
  const claimScope = meta.claim_scope || claimScopeFor(evidenceRole);
  const legacyRole = legacyRoleFor(evidenceRole);
  const riskFlags = meta.risk_flags || riskFlagsFor(evidenceRole, meta);
  const readability = numberOr(meta.readability, readabilityFor(evidenceRole));
  const semanticConfidence = numberOr(meta.semantic_confidence, 0.76);
  const sourceReliability = numberOr(meta.source_reliability, sourceReliabilityFor(meta.source_platform || platformFromPath(relPath)));
  const confidence = numberOr(meta.confidence, round3(readability * semanticConfidence * sourceReliability));
  return {
    id: meta.id || `research-asset-${String(index + 1).padStart(3, "0")}`,
    research_id: meta.id || `research-asset-${String(index + 1).padStart(3, "0")}`,
    file,
    rel_path: relPath,
    sha1: sha1(file),
    type: assetTypeFromPath(file),
    role: legacyRole,
    evidence_role: evidenceRole,
    claim_scope: claimScope,
    source_platform: meta.source_platform || platformFromPath(relPath),
    source_url: meta.source_url || "",
    query: meta.query || "",
    page_type: meta.page_type || captureTypeFromPath(relPath),
    source_page_type: meta.page_type || meta.capture_type || captureTypeFromPath(relPath),
    capture_type: meta.capture_type || meta.page_type || captureTypeFromPath(relPath),
    category: categoryFromPath(researchRoot, file),
    tags: tagsFromPath(researchRoot, file),
    proves: meta.proves || provesFor(evidenceRole),
    does_not_prove: meta.does_not_prove || meta.forbidden_uses || avoidFor(evidenceRole),
    best_for: meta.best_for || bestFor(evidenceRole),
    avoid_for: meta.avoid_for || meta.forbidden_uses || avoidFor(evidenceRole),
    allowed_intents: allowedIntentsFor(evidenceRole),
    forbidden_intents: forbiddenIntentsFor(evidenceRole),
    ocr_text: meta.ocr_text || "",
    visible_metrics: meta.visible_metrics || {},
    metric_interpretation: meta.metric_interpretation || metricInterpretationFor(evidenceRole),
    privacy_level: meta.privacy_level || "public",
    redaction_required: Boolean(meta.redaction_required || /contains_/.test(meta.privacy_level || "")),
    redaction_status: meta.redaction_status || "none",
    privacy_actions: meta.privacy_actions || defaultPrivacyActions(evidenceRole),
    source_reliability: sourceReliability,
    semantic_confidence: semanticConfidence,
    risk_flags: riskFlags,
    approved_for_script: meta.approved_for_script !== false,
    approved_for_visual: meta.approved_for_visual !== false,
    notes: meta.notes || "",
    readability,
    confidence,
  };
});

writeJson(output, {
  research_root: researchRoot,
  generated_at: new Date().toISOString(),
  assets,
});

console.log(`Research asset catalog: ${output}`);
console.log(`Assets: ${assets.length}`);

function readFolderMetadata(root) {
  const result = new Map();
  for (const file of walkFiles(root).filter((item) => path.basename(item).toLowerCase() === "metadata.json")) {
    const dir = path.dirname(file);
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const item of data.captures || []) {
        if (!item.file) {
          continue;
        }
        const full = path.resolve(dir, item.file);
        const rel = path.relative(root, full).replaceAll("\\", "/");
        result.set(rel, item);
        result.set(path.basename(item.file), item);
      }
    } catch (error) {
      console.warn(`Invalid metadata skipped: ${file} (${error.message})`);
    }
  }
  return result;
}

function roleFromPath(root, file) {
  const text = path.relative(root, file).replaceAll("\\", "/");
  if (/order_payment|订单|付款|payment|income|收益/i.test(text)) {
    return "xianyu_order_transaction";
  }
  if (/chat_inquiry|聊天|咨询|chat/i.test(text)) {
    return "xianyu_chat_inquiry";
  }
  if (/listing_detail|详情|listing|商品详情/i.test(text)) {
    return "xianyu_listing_interest";
  }
  if (/02_xianyu|闲鱼|同行|竞品|competitor/i.test(text)) {
    return "xianyu_search_supply";
  }
  if (/trends|指数|趋势|trend/i.test(text)) {
    return /google/i.test(text) ? "google_trend_reference" : "baidu_trend_reference";
  }
  if (/google|03_search_demand\/google/i.test(text)) {
    return "google_keyword_interest";
  }
  if (/baidu|百度|03_search_demand|需求|下拉|相关搜索|search/i.test(text)) {
    return "baidu_keyword_interest";
  }
  if (/04_social_pain|痛点|求助|知乎|小红书|评论|pain|question/i.test(text)) {
    return "social_pain_point_comment";
  }
  if (/05_product_examples|产品|资料包|模板|示例|product/i.test(text)) {
    return "product_package_contents";
  }
  if (/06_risk_compliance|风险|规则|违规|risk|rule/i.test(text)) {
    return "official_policy_reference";
  }
  if (/价格|price/i.test(text)) {
    return "price_reference";
  }
  if (/成交|收益|订单|result/i.test(text)) {
    return "xianyu_payment_revenue";
  }
  return "research_reference";
}

function platformFromPath(relPath) {
  const text = relPath.toLowerCase();
  if (/xianyu|闲鱼|goofish/.test(text)) return "xianyu";
  if (/baidu|百度/.test(text)) return "baidu";
  if (/google/.test(text)) return "google";
  if (/zhihu|知乎/.test(text)) return "zhihu";
  if (/xiaohongshu|小红书|xhs/.test(text)) return "xiaohongshu";
  if (/bilibili|b站/.test(text)) return "bilibili";
  return "unknown";
}

function captureTypeFromPath(relPath) {
  if (/搜索|search|下拉|相关/.test(relPath)) return "search_result";
  if (/详情|detail/.test(relPath)) return "detail";
  if (/价格|price/.test(relPath)) return "price";
  if (/评论|comment|求助/.test(relPath)) return "comment";
  if (/规则|rule|risk|风险/.test(relPath)) return "rule";
  return "screenshot";
}

function provesFor(role) {
  return {
    xianyu_search_supply: ["闲鱼存在供给", "同行标题包装方式", "价格区间"],
    xianyu_listing_interest: ["同行商品详情", "商品想要/浏览等公开兴趣指标", "价格参考"],
    xianyu_chat_inquiry: ["用户咨询意向", "用户疑问"],
    xianyu_order_transaction: ["交易案例"],
    xianyu_payment_revenue: ["收入或付款案例"],
    baidu_keyword_interest: ["存在搜索需求", "相关搜索词", "用户关注方向"],
    google_keyword_interest: ["存在搜索需求", "相关搜索词", "用户关注方向"],
    baidu_trend_reference: ["趋势参考", "时间范围内热度变化"],
    google_trend_reference: ["趋势参考", "时间范围内热度变化"],
    social_pain_point_comment: ["用户痛点", "真实疑问", "使用场景"],
    social_content_interest: ["内容互动兴趣", "话题讨论热度"],
    price_reference: ["价格区间", "竞品定价"],
    product_package_contents: ["产品内容", "资料包形态", "可展示素材"],
    delivery_tool_backend: ["交付工具", "自动化后台", "发货方式"],
    process_step: ["操作步骤"],
    official_policy_reference: ["风险边界", "平台规则", "合规限制"],
  }[role] || ["调研参考"];
}

function bestFor(role) {
  return {
    xianyu_search_supply: ["同行证明", "供给证明", "标题拆解"],
    xianyu_listing_interest: ["同行详情", "价格对比", "市场兴趣"],
    xianyu_chat_inquiry: ["用户咨询", "痛点补充"],
    xianyu_order_transaction: ["交易证明"],
    xianyu_payment_revenue: ["收益案例"],
    baidu_keyword_interest: ["需求证明", "选题依据"],
    google_keyword_interest: ["需求证明", "选题依据"],
    baidu_trend_reference: ["趋势证明"],
    google_trend_reference: ["趋势证明"],
    social_pain_point_comment: ["痛点开场", "风险提醒", "用户疑问"],
    price_reference: ["价格区间", "竞品对比"],
    product_package_contents: ["产品展示", "资料包展示"],
    delivery_tool_backend: ["交付展示", "工具后台"],
    process_step: ["操作教学"],
    official_policy_reference: ["合规提醒", "避坑说明"],
  }[role] || ["调研参考"];
}

function avoidFor(role) {
  return {
    xianyu_search_supply: ["收益证明", "平台背书", "真实成交证明"],
    xianyu_listing_interest: ["收益证明", "平台背书", "真实成交证明"],
    xianyu_chat_inquiry: ["成交证明", "收益证明", "泛化需求"],
    xianyu_order_transaction: ["保证成交", "泛化收益"],
    xianyu_payment_revenue: ["保证收益", "泛化承诺"],
    baidu_keyword_interest: ["成交证明", "收益证明", "产品效果证明"],
    google_keyword_interest: ["成交证明", "收益证明", "产品效果证明"],
    baidu_trend_reference: ["成交证明", "收益证明"],
    google_trend_reference: ["成交证明", "收益证明"],
    social_pain_point_comment: ["成交证明", "价格证明", "平台背书"],
    price_reference: ["需求证明", "收益证明"],
    product_package_contents: ["需求证明", "收益证明"],
    delivery_tool_backend: ["需求证明", "收益证明"],
    process_step: ["需求证明", "收益证明"],
    official_policy_reference: ["卖点证明", "收益证明"],
  }[role] || ["核心证据"];
}

function allowedIntentsFor(role) {
  return {
    xianyu_search_supply: ["claim", "compare", "proof"],
    xianyu_listing_interest: ["claim", "compare", "proof"],
    xianyu_chat_inquiry: ["claim", "risk", "compare"],
    xianyu_order_transaction: ["proof"],
    xianyu_payment_revenue: ["proof"],
    baidu_keyword_interest: ["hook", "claim", "benefit", "proof"],
    google_keyword_interest: ["hook", "claim", "benefit", "proof"],
    baidu_trend_reference: ["claim", "proof"],
    google_trend_reference: ["claim", "proof"],
    social_pain_point_comment: ["hook", "risk", "claim", "compare"],
    price_reference: ["compare", "proof", "claim"],
    product_package_contents: ["benefit", "claim", "step"],
    delivery_tool_backend: ["step", "proof"],
    process_step: ["step"],
    official_policy_reference: ["risk"],
  }[role] || ["claim"];
}

function forbiddenIntentsFor(role) {
  return {
    xianyu_search_supply: ["revenue_claim", "income_claim"],
    xianyu_listing_interest: ["revenue_claim", "income_claim"],
    baidu_keyword_interest: ["revenue_claim", "income_claim"],
    google_keyword_interest: ["revenue_claim", "income_claim"],
    social_pain_point_comment: ["revenue_claim", "income_claim"],
    price_reference: ["demand_proof", "income_claim"],
    product_package_contents: ["demand_proof", "income_claim"],
    official_policy_reference: ["benefit_proof", "income_claim"],
  }[role] || [];
}

function defaultPrivacyActions(role) {
  return ["打码头像", "打码昵称", "打码手机号/订单号/聊天隐私"].filter((item) => !/keyword_interest|trend_reference/.test(role) || !item.includes("聊天"));
}

function readabilityFor(role) {
  return /keyword_interest|trend_reference|policy/.test(role) ? 0.76 : 0.82;
}

function legacyRoleFor(evidenceRole) {
  if (/keyword_interest|trend_reference/.test(evidenceRole)) {
    return "demand_chart";
  }
  if (/xianyu_search_supply|xianyu_listing_interest|price_reference/.test(evidenceRole)) {
    return "listing_product";
  }
  if (/product_package_contents/.test(evidenceRole)) {
    return "product_example";
  }
  if (/operation_step|delivery_tool_backend/.test(evidenceRole)) {
    return "operation_or_platform";
  }
  if (/order_transaction|payment_revenue|result/.test(evidenceRole)) {
    return "result_proof";
  }
  if (/policy|risk/.test(evidenceRole)) {
    return "risk_warning";
  }
  if (/social_pain/.test(evidenceRole)) {
    return "general_screenshot";
  }
  return "general_screenshot";
}

function claimScopeFor(evidenceRole) {
  if (/keyword_interest/.test(evidenceRole)) return "keyword_interest";
  if (/trend_reference/.test(evidenceRole)) return "trend_reference";
  if (/xianyu_search_supply/.test(evidenceRole)) return "marketplace_supply";
  if (/xianyu_listing_interest/.test(evidenceRole)) return "listing_interest";
  if (/chat_inquiry|pain_point/.test(evidenceRole)) return "user_pain";
  if (/product_package/.test(evidenceRole)) return "product_shape";
  if (/delivery_tool/.test(evidenceRole)) return "delivery_method";
  if (/operation_step/.test(evidenceRole)) return "operation_step";
  if (/order_transaction/.test(evidenceRole)) return "transaction_case";
  if (/payment_revenue/.test(evidenceRole)) return "revenue_case";
  if (/policy|risk/.test(evidenceRole)) return "platform_rule";
  return "peer_example";
}

function riskFlagsFor(evidenceRole, meta) {
  const flags = [];
  if (/keyword_interest|search_supply|trend_reference/.test(evidenceRole)) flags.push("search_only");
  if (/social_/.test(evidenceRole)) flags.push("social_anecdote");
  if (/payment_revenue/.test(evidenceRole)) flags.push("unverifiable_income");
  if (/xianyu_/.test(evidenceRole)) flags.push("competitor_case");
  if (/policy|risk/.test(evidenceRole)) flags.push("policy_sensitive");
  if (meta.redaction_required || /contains_/.test(meta.privacy_level || "")) flags.push("privacy");
  if (Number(meta.readability || 1) < 0.62) flags.push("low_readability");
  return flags;
}

function metricInterpretationFor(evidenceRole) {
  if (/xianyu_listing_interest/.test(evidenceRole)) {
    return "想要、浏览、价格等只表示公开页面兴趣或定价参考，不等于成交或收益。";
  }
  if (/keyword_interest|trend_reference/.test(evidenceRole)) {
    return "搜索结果和趋势只表示关键词关注，不等于成交、收益或产品效果。";
  }
  if (/social_/.test(evidenceRole)) {
    return "社媒内容只表示个体讨论或内容兴趣，不等于普遍市场规模。";
  }
  return "";
}

function sourceReliabilityFor(platform) {
  if (/official/.test(platform)) return 0.92;
  if (/baidu|google/.test(platform)) return 0.78;
  if (/xianyu/.test(platform)) return 0.76;
  if (/zhihu|xiaohongshu|bilibili/.test(platform)) return 0.68;
  return 0.62;
}

function numberOr(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function round3(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}

function sha1(file) {
  return crypto.createHash("sha1").update(fs.readFileSync(file)).digest("hex");
}
