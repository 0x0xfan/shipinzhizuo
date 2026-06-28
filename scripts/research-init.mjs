import path from "node:path";
import { ensureDir, parseArgs, writeJson } from "./workflow-lib.mjs";
import fs from "node:fs";

const args = parseArgs(process.argv.slice(2));
const topic = String(args._[0] || args.topic || "").trim();
if (!topic) {
  console.error('Usage: npm run research:init -- "主题"');
  process.exit(1);
}

const outputRoot = path.resolve(args.output || args.out || path.join("..", "素材采集", safeName(topic)));
const keywordPlan = buildKeywordPlan(topic);
const captureTasks = buildCaptureTasks(keywordPlan);

const dirs = [
  "01_keywords",
  "02_xianyu",
  "02_xianyu/search_results",
  "02_xianyu/listing_detail",
  "02_xianyu/shop_profile",
  "02_xianyu/chat_inquiry",
  "02_xianyu/order_payment",
  "03_search_demand",
  "03_search_demand/baidu_serp",
  "03_search_demand/google_serp",
  "03_search_demand/autocomplete_related",
  "03_search_demand/trends",
  "04_social_pain",
  "04_social_pain/xiaohongshu",
  "04_social_pain/zhihu",
  "04_social_pain/bilibili",
  "04_social_pain/wechat",
  "05_product_examples",
  "05_product_examples/package_contents",
  "05_product_examples/how_to_steps",
  "05_product_examples/tools_delivery",
  "06_risk_compliance",
  "90_rejected_or_low_confidence",
];
for (const dir of dirs) {
  ensureDir(path.join(outputRoot, dir));
}

writeJson(path.join(outputRoot, "01_keywords", "research_keywords.json"), keywordPlan);
writeJson(path.join(outputRoot, "capture_tasks.json"), captureTasks);
writeJson(path.join(outputRoot, "research_metadata.schema.json"), metadataSchema());
for (const dir of dirs.slice(1)) {
  writeJson(path.join(outputRoot, dir, "metadata.json"), { captures: [] });
}

fs.writeFileSync(path.join(outputRoot, "00_research_brief.md"), briefMarkdown(topic, outputRoot), "utf8");
fs.writeFileSync(path.join(outputRoot, "browser_capture_checklist.md"), checklistMarkdown(topic, captureTasks), "utf8");

console.log(`Research pack: ${outputRoot}`);
console.log(`Capture tasks: ${captureTasks.tasks.length}`);

function buildKeywordPlan(value) {
  const base = value.trim();
  const compact = base.replace(/\s+/g, "");
  const productTerms = unique([
    base,
    compact,
    `${compact}资料`,
    `${compact}教程`,
    `${compact}模板`,
    `${compact}资源`,
  ]);
  const xianyuTerms = unique([
    base,
    `${compact} 闲鱼`,
    `${compact} 资料`,
    `${compact} 教程`,
    `${compact} 代找`,
  ]);
  const demandTerms = unique([
    `${compact} 怎么办`,
    `${compact} 怎么恢复`,
    `${compact} 需求`,
    `${compact} 教程`,
    `${compact} 资料`,
    `${compact} 多少钱`,
  ]);
  const socialTerms = unique([
    `${compact} 求助`,
    `${compact} 经验`,
    `${compact} 避坑`,
    `${compact} 靠谱吗`,
  ]);
  return {
    topic: base,
    generated_at: new Date().toISOString(),
    product_terms: productTerms,
    xianyu_queries: xianyuTerms,
    demand_queries: demandTerms,
    social_queries: socialTerms,
    negative_or_risk_terms: unique([`${compact} 骗局`, `${compact} 违规`, `${compact} 风险`]),
  };
}

function buildCaptureTasks(plan) {
  const tasks = [];
  let index = 1;
  for (const query of plan.xianyu_queries.slice(0, 5)) {
    tasks.push(task(index++, "xianyu", query, "02_xianyu/search_results", "xianyu_search_supply", `https://www.goofish.com/search?q=${encodeURIComponent(query)}`));
  }
  for (const query of plan.demand_queries.slice(0, 5)) {
    tasks.push(task(index++, "baidu", query, "03_search_demand/baidu_serp", "baidu_keyword_interest", `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`));
    tasks.push(task(index++, "google", query, "03_search_demand/google_serp", "google_keyword_interest", `https://www.google.com/search?q=${encodeURIComponent(query)}`));
  }
  for (const query of plan.social_queries.slice(0, 4)) {
    tasks.push(task(index++, "zhihu", query, "04_social_pain/zhihu", "social_pain_point_comment", `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(query)}`));
    tasks.push(task(index++, "xiaohongshu", query, "04_social_pain/xiaohongshu", "social_pain_point_comment", `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(query)}`));
  }
  for (const query of plan.negative_or_risk_terms.slice(0, 3)) {
    tasks.push(task(index++, "baidu", query, "06_risk_compliance", "official_policy_reference", `https://www.baidu.com/s?wd=${encodeURIComponent(query)}`));
  }
  return {
    topic: plan.topic,
    preferred_browser: "codex @chrome bundled Chrome extension",
    chrome_extension_id: "hehggadaopoacecdllhhajmbjkdcmajg",
    capture_rules: [
      "优先使用 Codex 的 @chrome 插件访问网页和截图。",
      "不要优先使用本地 CDP 调试脚本，避免触发 remote debugging 授权弹窗。",
      "截图后必须按目录角色保存，并补 metadata.json。",
      "所有头像、昵称、手机号、订单号、聊天隐私默认打码。",
    ],
    tasks,
  };
}

function task(index, platform, query, folder, evidenceRole, url) {
  return {
    id: `research-${String(index).padStart(3, "0")}`,
    platform,
    query,
    url,
    save_to: folder,
    evidence_role: evidenceRole,
    expected_captures: expectedCapturesFor(evidenceRole),
  };
}

function expectedCapturesFor(role) {
  return {
    xianyu_search_supply: ["搜索结果页", "高想要/高浏览同行列表", "典型同行详情页", "价格区间"],
    baidu_keyword_interest: ["搜索结果页", "下拉词/相关搜索", "趋势或需求数据图"],
    google_keyword_interest: ["搜索结果页", "autocomplete/related search", "趋势或需求数据图"],
    social_pain_point_comment: ["用户提问", "评论痛点", "避坑讨论"],
    official_policy_reference: ["平台规则", "风险讨论", "敏感边界"],
  }[role] || ["可证明当前主题的页面"];
}

function metadataSchema() {
  return {
    captures: [
      {
        id: "research-001",
        file: "截图文件名.png",
        topic_id: "topic slug",
        topic: "主题",
        subtopic: "子主题",
        captured_at: "2026-06-10T00:00:00.000Z",
        captured_by: "codex",
        capture_method: "chrome",
        source_platform: "xianyu|baidu|google|zhihu|xiaohongshu|bilibili|other",
        source_url: "https://...",
        query: "搜索词",
        page_type: "search_result|autocomplete|related_search|listing_detail|order_detail|payment_receipt|income_dashboard|chat|comment_thread|trend_chart|official_rule|product_package|how_to_step|tool_backend",
        capture_type: "search_result|listing|detail|related_search|comment|rule|chart|product_page",
        evidence_role: "xianyu_search_supply|xianyu_listing_interest|baidu_keyword_interest|google_keyword_interest|social_pain_point_comment|product_package_contents|official_policy_reference",
        claim_scope: "keyword_interest|marketplace_supply|listing_interest|user_pain|product_shape|operation_step|delivery_method|price_reference|revenue_case|transaction_case|platform_rule|trend_reference|peer_example",
        proves: ["这张图能证明什么"],
        does_not_prove: ["这张图不能证明什么"],
        forbidden_uses: ["兼容字段：这张图不能证明什么"],
        best_for: ["适合的文案/画面段落"],
        avoid_for: ["不适合的文案/画面段落"],
        ocr_text: "",
        visible_metrics: {
          wants: null,
          views: null,
          price: null,
          sales: null,
          comments: null,
          likes: null,
          date_range: "",
          result_count: null
        },
        metric_interpretation: "只解释页面可见指标，不扩写成收益或效果承诺",
        privacy_level: "public|contains_account|contains_chat|contains_order|contains_payment",
        privacy_actions: ["打码昵称", "打码头像"],
        redaction_required: false,
        redaction_status: "none|pending|done",
        readability: 0.8,
        source_reliability: 0.75,
        semantic_confidence: 0.75,
        risk_flags: ["search_only"],
        approved_for_script: true,
        approved_for_visual: true,
        notes: "",
      },
    ],
  };
}

function briefMarkdown(value, root) {
  return `# ${value} 素材采集简报

## 目标

先采集真实市场与需求证据，再生成钱十七风格口播文案和视频画面计划。

## 输出目录

\`${root}\`

## 采集原则

- 闲鱼截图证明同行、价格、标题、包装方式，不直接证明收益。
- 百度/Google 搜索页证明搜索需求，不直接证明成交。
- 社媒/问答截图证明痛点和疑问，不直接证明产品有效。
- 结果/收益/成交类截图必须来源清楚，不能伪造或夸大。
- 个人信息默认打码。
`;
}

function checklistMarkdown(value, captureTasks) {
  const lines = [
    `# ${value} 浏览器采集清单`,
    "",
    "## 浏览器要求",
    "",
    "- 优先使用 Codex 的 `@chrome` 插件，也就是 bundled Chrome 扩展 `hehggadaopoacecdllhhajmbjkdcmajg`。",
    "- 如果当前会话没有直接暴露 `chrome` 插件入口，先说明不可用；不要把 `browser-use` 或本地 CDP 当成同一个入口。",
    "- 不要优先调用本地 `chrome-cdp` 脚本。",
    "",
    "## 任务",
    "",
  ];
  for (const item of captureTasks.tasks) {
    lines.push(`- [ ] ${item.id} ${item.platform} / ${item.query} / ${item.evidence_role}`);
    lines.push(`  - URL: ${item.url}`);
    lines.push(`  - 保存到: \`${item.save_to}\``);
    lines.push(`  - 建议截图: ${item.expected_captures.join("、")}`);
  }
  return `${lines.join("\n")}\n`;
}

function safeName(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "-").replace(/\s+/g, "-").slice(0, 64) || "research-topic";
}

function unique(items) {
  return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))];
}
