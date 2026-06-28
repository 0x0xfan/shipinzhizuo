import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  NUMBER_TEMPLATE_REQUIREMENT,
  summarizeNumberTemplateRequirement,
} from "./jianying-number-template-capacity.mjs";
import {
  readVisualEvidenceGateRows,
  visualEvidenceGateBlocksAnyUse,
  visualEvidenceGateSummary,
} from "./jianying-template-visual-evidence-gates.mjs";

const DEFAULT_TEMPLATE_CATALOG = resolve("jianying_template_catalog.json");
const DEFAULT_BIGTEXT_CONTRACTS = resolve("jianying_bigtext_contracts.json");
const DEFAULT_REPLACEMENT_VISUAL_ATLAS = resolve("jianying_template_replacement_visual_atlas.json");
const DEFAULT_SLOT_ADJUSTMENT_RULES = resolve("jianying_template_slot_adjustment_rules.json");
const DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES = resolve("jianying_template_visual_evidence_gates.json");
const DEFAULT_TEMPLATE_VISUAL_FEEDBACK = resolve("jianying_template_visual_feedback.json");
const DEFAULT_OUTPUT = resolve("jianying_number_template_capabilities.json");
const DEFAULT_REPORT = resolve("..", "docs", "libraries", "数字模板分型能力表_2026-06-26.md");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const byId = (items = [], key = "template_id") =>
  new Map(items.filter((item) => item?.[key]).map((item) => [item[key], item]));

const readArray = (data = {}, keys = []) => {
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return Array.isArray(data) ? data : [];
};

const tableCell = (value) => String(value ?? "").replace(/\|/g, "/");

const candidateConversionTemplates = ({
  contractsById = new Map(),
  replacementAtlasRows = [],
  slotRulesById = new Map(),
  visualEvidenceGatesById = new Map(),
  visualFeedbackById = new Map(),
} = {}) => {
  const rows = [];
  for (const atlasRow of replacementAtlasRows) {
    const templateId = atlasRow.template_id;
    const contract = contractsById.get(templateId);
    const slotRule = slotRulesById.get(templateId);
    const visualEvidenceGate = visualEvidenceGatesById.get(templateId);
    const visualFeedback = visualFeedbackById.get(templateId);
    const isAlreadyNumber = contract?.category === "number_emphasis" || atlasRow.category === "number_emphasis";
    if (isAlreadyNumber) continue;

    const metrics = atlasRow.metrics || {};
    const bbox = atlasRow.bbox || {};
    const policy = atlasRow.recommended_policy || {};
    const visualWeight = String(metrics.visual_weight || "");
    const useLevel = String(policy.use_level || "");
    const slotUseLevel = String(slotRule?.automatic_use_level || "");
    const mainSlots = Array.isArray(slotRule?.main_candidate_slots) ? slotRule.main_candidate_slots : [];
    const riskTags = [...new Set([...(atlasRow.risk_tags || []), ...(slotRule?.risk_tags || [])])];
    const visualOk = ["strong", "medium"].includes(visualWeight);
    const bboxOk = Number(bbox.width || 0) >= 0.3 && Number(bbox.height || 0) >= 0.18;
    const useOk = ["candidate", "limited"].includes(useLevel) && ["candidate", "limited"].includes(slotUseLevel);
    const slotOk = mainSlots.length > 0;
    if (!visualOk || !bboxOk || !useOk || !slotOk) continue;

    const hasMarginRisk = riskTags.includes("margin_risk") || riskTags.includes("margin_risk_window");
    const feedbackRiskTags = visualFeedback?.risk_tags || [];
    const replacementVisualReviewRequired =
      Boolean(policy.needs_manual_review) ||
      riskTags.includes("blank_frame_seen") ||
      riskTags.includes("weak_visual_weight") ||
      feedbackRiskTags.includes("blank_prone") ||
      feedbackRiskTags.includes("weak_visual_weight") ||
      feedbackRiskTags.includes("too_empty") ||
      feedbackRiskTags.includes("margin_risk");
    const blockedByVisualEvidence = visualEvidenceGateBlocksAnyUse(visualEvidenceGate, [
      "number_main_conversion",
      "strict_number_main",
      "production_number_template",
      "number_value",
    ]) || replacementVisualReviewRequired;
    const isMultiKeyword = String(contract?.category || atlasRow.category || "").includes("multi_keyword");
    const priority =
      blockedByVisualEvidence
        ? "Z_blocked_current_visual_evidence"
        : !hasMarginRisk && !isMultiKeyword
        ? "A_retest_first"
        : !hasMarginRisk
          ? "B_structure_review"
          : "C_margin_or_layout_review";
    rows.push({
      template_id: templateId,
      current_category: contract?.category || atlasRow.category || "",
      priority,
      suggested_next_test: blockedByVisualEvidence
        ? "external_state_change_required_before_retest"
        : "number_replacement_stress_then_slot_recheck",
      visual_weight: visualWeight,
      bbox: {
        width: Number(bbox.width || 0),
        height: Number(bbox.height || 0),
      },
      use_level: useLevel,
      slot_adjustment_use_level: slotUseLevel,
      main_candidate_slots: mainSlots,
      risk_tags: riskTags,
      feedback_risk_tags: feedbackRiskTags,
      original_text: atlasRow.original_text || "",
      visual_evidence_gate: visualEvidenceGateSummary(visualEvidenceGate),
      blocked_by_visual_evidence: blockedByVisualEvidence,
      replacement_visual_review_required: replacementVisualReviewRequired,
    });
  }
  return rows.sort((a, b) => a.priority.localeCompare(b.priority) || a.template_id.localeCompare(b.template_id));
};

const renderReport = (audit) => {
  const lines = [
    "# 数字模板分型能力表",
    "",
    `- 生成时间：${audit.generated_at}`,
    `- 合格主数字模板：${audit.summary.qualified_count} / ${audit.requirement.required_count}`,
    `- 候选模板数：${audit.summary.candidate_count}`,
    `- 输入：`,
    `  - bigtext: \`${audit.inputs.bigtext_contracts_path}\``,
    `  - replacement atlas: \`${audit.inputs.replacement_visual_atlas_path}\``,
    `  - slot adjustment: \`${audit.inputs.slot_adjustment_rules_path}\``,
    `  - visual feedback: \`${audit.inputs.template_visual_feedback_path}\``,
    `  - visual evidence gates: \`${audit.inputs.template_visual_evidence_gates_path || "(disabled)"}\``,
    "",
    "## 分型说明",
    "",
    "| 分型 | planner 用途 | 含义 |",
    "| --- | --- | --- |",
    "| `strict_number_main` | `automatic_main_number` | 可自动承载主数字屏，计入最低 `3` 套门槛。 |",
    "| `manual_short_flash_number` | `manual_review_short_flash_only` | 视觉强但槽位/OCR/贴边风险高，只能人工短闪复核，不计入主数字池。 |",
    "| `support_number_badge` | `support_only_not_main_number` | 小数字贴片或辅助数字，不适合当主屏。 |",
    "| `unverified_number_candidate` | `do_not_use_until_evidence_complete` | 缺少当前视觉/槽位证据。 |",
    "| `visual_evidence_blocked` | `blocked_until_visual_evidence_complete` | 已有真实视觉验证失败或证据不足门禁，外部状态变化前不能自动使用。 |",
    "| `rejected_number_template` | `do_not_use_for_number` | 有证据但不满足任何自动或辅助分型。 |",
    "",
    "## 当前模板",
    "",
    "| 模板 | 分型 | 自动用途 | 严格合格 | 主失败原因 | 槽位 | 视觉 | bbox | hold |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];

  for (const item of audit.candidates) {
    lines.push(
      `| \`${tableCell(item.template_id)}\` | \`${tableCell(item.capability_profile)}\` | \`${tableCell(item.planner_use)}\` | ${item.qualified ? "是" : "否"} | ${tableCell((item.reasons || []).join("<br>"))} | ${tableCell((item.number_candidate_slots || []).join("<br>"))} | ${tableCell(item.visual_weight)} | ${item.bbox.width} x ${item.bbox.height} | ${item.max_auto_hold_seconds}s |`,
    );
  }

  lines.push(
    "",
    "## 结论",
    "",
    audit.summary.qualified_count >= audit.requirement.required_count
      ? "- 数字主模板池已满足最低数量门槛。"
      : `- 数字主模板池仍不满足最低门槛：需要 ${audit.requirement.required_count} 套，目前 ${audit.summary.qualified_count} 套。`,
    "- `manual_short_flash_number` 和 `support_number_badge` 可以作为人工或辅助视觉参考，但不能让 planner 当作主数字模板自动复用。",
    "- 进入完整业务草稿前，`plan:jianying-agent` 和 `check:jianying-bigtext-plan` 仍必须通过 `number_template_pool_minimum`。",
    "",
    "## 非数字模板改造候选",
    "",
    "这些模板当前不计入数字模板池，只表示它们已有较强的可见主槽，下一步可以专门做数字替换压力测试。",
    "",
    "| 模板 | 优先级 | 当前分类 | 视觉 | bbox | 主槽 | 视觉门禁 | 风险 | 下一步 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const item of audit.conversion_candidates) {
    lines.push(
      `| \`${tableCell(item.template_id)}\` | \`${tableCell(item.priority)}\` | ${tableCell(item.current_category)} | ${tableCell(item.visual_weight)} | ${item.bbox.width} x ${item.bbox.height} | ${tableCell(item.main_candidate_slots.join("<br>"))} | ${item.blocked_by_visual_evidence ? "blocked" : ""} | ${tableCell(item.risk_tags.join("<br>"))} | ${tableCell(item.suggested_next_test)} |`,
    );
  }
  if (!audit.conversion_candidates.length) {
    lines.push("| - | - | - | - | - | - | - | - | - |");
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const catalogPath = resolve(readOption("template-catalog", DEFAULT_TEMPLATE_CATALOG));
  const contractsPath = resolve(readOption("bigtext-contracts", DEFAULT_BIGTEXT_CONTRACTS));
  const atlasPath = resolve(readOption("replacement-visual-atlas", DEFAULT_REPLACEMENT_VISUAL_ATLAS));
  const slotRulesPath = resolve(readOption("slot-adjustment-rules", DEFAULT_SLOT_ADJUSTMENT_RULES));
  const feedbackPath = resolve(readOption("template-visual-feedback", DEFAULT_TEMPLATE_VISUAL_FEEDBACK));
  const gatesOption = readOption("template-visual-evidence-gates", "");
  const gatesPath =
    !args.includes("--disable-template-visual-evidence-gates") &&
    (gatesOption || existsSync(DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES))
      ? resolve(gatesOption || DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES)
      : "";
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));

  const catalog = existsSync(catalogPath) ? await readJson(catalogPath) : {};
  const contracts = existsSync(contractsPath) ? await readJson(contractsPath) : {};
  const atlas = existsSync(atlasPath) ? await readJson(atlasPath) : {};
  const slotRules = existsSync(slotRulesPath) ? await readJson(slotRulesPath) : {};
  const feedback = existsSync(feedbackPath) ? await readJson(feedbackPath) : {};
  const gates = gatesPath && existsSync(gatesPath) ? await readJson(gatesPath) : {};

  const templates = readArray(catalog, ["templates", "items"]);
  const templateIds = templates.map((template) => template.id || template.template_id).filter(Boolean);
  const contractRows = readArray(contracts, ["contracts"]);
  const replacementAtlasRows = readArray(atlas, ["templates", "items", "rows"]);
  const slotRuleRows = readArray(slotRules, ["templates"]);
  const feedbackRows = readArray(feedback, ["templates", "items", "rows"]);
  const visualEvidenceGateRows = readVisualEvidenceGateRows(gates);
  const contractsById = byId(contractRows);
  const slotRulesById = byId(slotRuleRows);
  const visualFeedbackById = byId(feedbackRows);
  const visualEvidenceGatesById = byId(visualEvidenceGateRows);
  const summary = summarizeNumberTemplateRequirement({
    templateIds,
    templatesById: new Map(templates.map((template) => [template.id || template.template_id, template])),
    contractsById,
    replacementAtlasById: byId(replacementAtlasRows),
    slotAdjustmentRulesById: slotRulesById,
    visualEvidenceGatesById,
  });
  const conversionCandidates = candidateConversionTemplates({
    contractsById,
    replacementAtlasRows,
    slotRulesById,
    visualEvidenceGatesById,
    visualFeedbackById,
  });

  const audit = {
    ok: summary.ok,
    generated_at: new Date().toISOString(),
    inputs: {
      template_catalog_path: catalogPath,
      bigtext_contracts_path: contractsPath,
      replacement_visual_atlas_path: atlasPath,
      slot_adjustment_rules_path: slotRulesPath,
      template_visual_feedback_path: feedbackPath,
      template_visual_evidence_gates_path: gatesPath,
    },
    requirement: NUMBER_TEMPLATE_REQUIREMENT,
    summary: {
      ok: summary.ok,
      qualified_count: summary.qualified_count,
      candidate_count: summary.candidate_count,
      profile_counts: summary.profile_counts,
      qualified_templates: summary.qualified_templates,
      conversion_candidate_count: conversionCandidates.length,
    },
    candidates: summary.candidates,
    conversion_candidates: conversionCandidates,
  };

  await writeJson(outputPath, audit);
  await writeText(reportPath, renderReport(audit));
  console.log(JSON.stringify({
    ok: audit.ok,
    output: outputPath,
    report: reportPath,
    summary: audit.summary,
  }, null, 2));
  if (!audit.ok) process.exitCode = 1;
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
