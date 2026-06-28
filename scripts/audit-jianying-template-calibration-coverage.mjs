import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  readVisualEvidenceGateRows,
  visualEvidenceGateBlocksAnyUse,
  visualEvidenceGateSummary,
} from "./jianying-template-visual-evidence-gates.mjs";

const DEFAULT_TEMPLATE_CATALOG = resolve("jianying_template_catalog.json");
const DEFAULT_TEMPLATE_STABILITY = resolve("jianying_template_stability.json");
const DEFAULT_ORIGINAL_VISUAL_ATLAS = resolve("jianying_template_visual_atlas.json");
const DEFAULT_SLOT_VISUAL_CAPABILITIES = resolve("jianying_template_slot_visual_capabilities.json");
const DEFAULT_SLOT_ADJUSTMENT_RULES = resolve("jianying_template_slot_adjustment_rules.json");
const DEFAULT_REPLACEMENT_VISUAL_ATLAS = resolve("jianying_template_replacement_visual_atlas.json");
const DEFAULT_VISUAL_FEEDBACK = resolve("jianying_template_visual_feedback.json");
const DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES = resolve("jianying_template_visual_evidence_gates.json");
const DEFAULT_MANUAL_VISUAL_REVIEW = resolve("jianying_template_manual_visual_review.json");
const DEFAULT_NUMBER_CAPABILITIES = resolve("jianying_number_template_capabilities.json");
const DEFAULT_RETEST_QUEUE = resolve("jianying_number_template_retest_queue.json");
const DEFAULT_SLOT_REVIEW_DECISIONS = [
  resolve("workbench_trials", "slot_review_decisions_number_candidates_20260626_1.json"),
  resolve("workbench_trials", "slot_review_decisions_number_candidates_20260626_2.json"),
];
const DEFAULT_OUTPUT = resolve("jianying_template_calibration_coverage.json");
const DEFAULT_REPORT = resolve("..", "docs", "libraries", "模板校准覆盖审计_2026-06-26.md");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readRepeatedOption = (name) => {
  const values = [];
  const prefix = `--${name}=`;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith(prefix)) values.push(arg.slice(prefix.length));
    if (arg === `--${name}` && args[index + 1]) {
      values.push(args[index + 1]);
      index += 1;
    }
  }
  return values;
};

const readJsonIfExists = async (file) => (existsSync(file) ? JSON.parse(await readFile(file, "utf8")) : null);

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const readArray = (data = {}, keys = []) => {
  if (!data) return [];
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return Array.isArray(data) ? data : [];
};

const idOf = (row = {}) => row.template_id || row.id || "";

const byId = (items = []) => new Map(items.filter((item) => idOf(item)).map((item) => [idOf(item), item]));

const groupByTemplate = (items = []) => {
  const groups = new Map();
  for (const item of items) {
    const templateId = idOf(item);
    if (!templateId) continue;
    if (!groups.has(templateId)) groups.set(templateId, []);
    groups.get(templateId).push(item);
  }
  return groups;
};

const sortTemplateIds = (ids = []) =>
  [...ids].sort((a, b) => String(a).localeCompare(String(b), "en", { numeric: true }));

const countBy = (items = [], getter = (item) => item) => {
  const counts = {};
  for (const item of items) {
    const key = getter(item) || "unknown";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const tableCell = (value) => String(value ?? "").replace(/\|/g, "/");

const unique = (values = []) => [...new Set(values.filter(Boolean))];

const includesAny = (values = [], candidates = []) => candidates.some((candidate) => values.includes(candidate));

const gateBlocksReplacementStress = (gate = null) =>
  visualEvidenceGateBlocksAnyUse(gate, [
    "replacement_stress_visual_pass",
  ]);

const gateBlocksNumberUse = (gate = null) =>
  visualEvidenceGateBlocksAnyUse(gate, [
    "strict_number_main",
    "production_number_template",
    "number_value",
    "number_main_conversion",
    "replacement_stress_visual_pass",
  ]);

const latestDecisionFor = (templateId = "", decisionRows = []) => {
  const matches = decisionRows.filter((row) => row.template_id === templateId);
  return matches.length ? matches[matches.length - 1] : null;
};

const plannerStatusFor = ({
  hasCatalogEntry,
  catalogReadable,
  hasOriginalVisualAtlas,
  hasReplacementVisualEvidence,
  hasSlotCapabilities,
  hasAdjustmentRules,
  adjustmentRule,
  replacementVisual,
  visualFeedback,
  visualGate,
  manualVisualReview,
  latestDecision,
} = {}) => {
  const autoUseLevel = adjustmentRule?.automatic_use_level || "";
  const decision = latestDecision?.template_decision || "";
  const decisionAllowsPlanner = latestDecision ? Boolean(latestDecision.automatic_planner_allowed) : true;
  const gateBlocksReplacement = gateBlocksReplacementStress(visualGate);
  const gateBlocksNumber = gateBlocksNumberUse(visualGate);
  const gateBlocksAutoMain = visualEvidenceGateBlocksAnyUse(visualGate, ["automatic_main_screen"]);
  const replacementPolicy = replacementVisual?.recommended_policy || {};
  const replacementWeight = replacementVisual?.metrics?.visual_weight || "";
  const replacementRiskTags = replacementVisual?.risk_tags || [];
  const feedbackRiskTags = visualFeedback?.risk_tags || [];
  const manualPlannerStatus = manualVisualReview?.planner_status || "";
  const hasTextCandidateSlots =
    Number(adjustmentRule?.main_candidate_slots?.length || 0) > 0 ||
    Number(adjustmentRule?.support_candidate_slots?.length || 0) > 0;
  if (!hasCatalogEntry) return "missing_current_catalog_entry";
  if (!catalogReadable) return "unreadable_current_template";
  if (manualPlannerStatus === "blocked") return "manual_visual_blocked";
  if (manualPlannerStatus === "support_only") return "manual_visual_support_only";
  if (manualPlannerStatus === "manual_review_required") return "manual_visual_review_required";
  const hardReplacementReviewRequired =
    Boolean(replacementPolicy.needs_manual_review) ||
    replacementWeight === "weak" ||
    includesAny(replacementRiskTags, ["blank_frame_seen", "weak_visual_weight", "margin_risk"]) ||
    includesAny(feedbackRiskTags, ["blank_prone", "weak_visual_weight", "too_empty", "margin_risk"]);
  const lightVisualLimited = replacementWeight === "light";
  const replacementReviewRequired = hardReplacementReviewRequired || lightVisualLimited;

  if (gateBlocksReplacement) return "blocked_by_replacement_visual_gate";
  if (manualPlannerStatus === "limited_auto") return "limited_auto_after_manual_review";
  if (!hasOriginalVisualAtlas) return "needs_original_visual_atlas";
  if (!hasSlotCapabilities || !hasAdjustmentRules) return "needs_slot_mapping";
  if (hardReplacementReviewRequired) return "replacement_visual_review_required";
  if (
    gateBlocksNumber &&
    !gateBlocksAutoMain &&
    hasReplacementVisualEvidence &&
    hasTextCandidateSlots &&
    ["candidate", "limited"].includes(autoUseLevel)
  ) {
    return lightVisualLimited ? "text_limited_ready_number_blocked" : "text_auto_ready_number_blocked";
  }
  if (gateBlocksNumber) return "limited_by_number_visual_gate";
  if (!decisionAllowsPlanner || includesAny([decision], [
    "manual_visual_confirmation_required",
    "template_recalibration_required",
    "roi_repair_candidate",
    "ocr_normalization_retest_candidate",
  ])) {
    return "manual_review_or_recalibration";
  }
  if (["manual_review", "support_only"].includes(autoUseLevel)) return "manual_review_or_support_only";
  if (!hasReplacementVisualEvidence) return "needs_replacement_stress_export";
  if (replacementReviewRequired) return "replacement_visual_review_required";
  if (["candidate", "limited"].includes(autoUseLevel)) return "auto_ready_after_current_evidence";
  return "manual_review";
};

const nextActionFor = (row = {}) => {
  switch (row.planner_status) {
    case "auto_ready_after_current_evidence":
      return "allow_limited_planner_use_with_existing_slot_rules";
    case "blocked_by_replacement_visual_gate":
      return "external_visual_state_change_or_manual_confirmation_before_reuse";
    case "limited_by_number_visual_gate":
      return "allow_non_number_use_only_until_number_gate_clears";
    case "text_auto_ready_number_blocked":
      return "allow_non_number_main_text_use_only";
    case "text_limited_ready_number_blocked":
      return "allow_short_non_number_main_text_with_penalty";
    case "missing_current_catalog_entry":
      return "restore_template_or_remove_stale_evidence_from_tracking";
    case "unreadable_current_template":
      return "fix_template_readability_before_calibration";
    case "needs_original_visual_atlas":
      return "export_original_template_reel_and_build_visual_atlas";
    case "needs_slot_mapping":
      return "build_slot_capabilities_and_adjustment_rules";
    case "needs_replacement_stress_export":
      return "build_replacement_stress_reel_then_export_mp4_analyze";
    case "replacement_visual_review_required":
      return "manual_review_or_add_gate_before_auto_planner_use";
    case "limited_auto_after_manual_review":
      return "allow_only_with_phase_aware_slot_mapping";
    case "manual_visual_review_required":
      return "manual_visual_review_before_auto_planner_use";
    case "manual_visual_support_only":
      return "use_as_support_only_not_main_screen";
    case "manual_visual_blocked":
      return "exclude_from_default_auto_planner";
    case "manual_review_or_recalibration":
      return "manual_visual_confirmation_or_template_recalibration";
    case "manual_review_or_support_only":
      return "use_as_manual_or_support_template_only";
    default:
      return "manual_review_before_planner";
  }
};

const renderReport = (audit) => {
  const lines = [
    "# 模板校准覆盖审计",
    "",
    `- 生成时间：${audit.generated_at}`,
    `- 模板总数：${audit.summary.template_count}`,
    `- 原模板视觉图谱覆盖：${audit.summary.original_visual_atlas_count}`,
    `- 替换压力视觉证据覆盖：${audit.summary.replacement_visual_evidence_count}`,
    `- 槽位能力覆盖：${audit.summary.slot_capability_template_count}`,
    `- 槽位调整规则覆盖：${audit.summary.slot_adjustment_template_count}`,
    `- 视觉门禁阻断模板：${audit.summary.visual_gate_template_count}`,
    `- 人工视觉复核模板：${audit.summary.manual_visual_review_template_count}`,
    `- 自动可用模板：${audit.summary.auto_ready_count}`,
    `- 有限自动模板：${audit.summary.limited_auto_count}`,
    `- 自动规划覆盖达标：${audit.summary.calibration_coverage_ready ? "yes" : "no"}`,
    "",
    "## 状态分布",
    "",
    "| 状态 | 数量 |",
    "| --- | ---: |",
  ];

  for (const [status, count] of Object.entries(audit.summary.planner_status_counts)) {
    lines.push(`| \`${tableCell(status)}\` | ${count} |`);
  }

  lines.push(
    "",
    "## 当前结论",
    "",
    "- `auto_ready_after_current_evidence` 才表示可以进入自动 planner 的受限候选；只看原模板视觉不算。",
    "- `needs_replacement_stress_export` 表示模板自身已有一定证据，但替换后的视觉安全还没验证。",
    "- `replacement_visual_review_required` 表示替换后已经导出验证，但视觉权重、空白风险或复核标记还不能直接放给自动 planner。",
    "- `limited_auto_after_manual_review` 表示人工看过后可有限自动使用，但必须遵守阶段/槽位限制。",
    "- `blocked_by_replacement_visual_gate` 表示已有真实导出、OCR 或诊断证据说明当前不能作为替换压力合格模板自动复用。",
    "- `limited_by_number_visual_gate` 表示普通文字用途仍可继续校准，但数字主视觉用途已被门禁挡住。",
    "",
    "## 全库明细",
    "",
    "| 模板 | 名称 | 分类 | 稳定性 | 原图谱 | 替换证据 | 槽位 | 规则 | 门禁 | OCR/槽位决策 | 人工视觉 | planner 状态 | 下一步 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );

  for (const row of audit.templates) {
    lines.push(
      `| \`${tableCell(row.template_id)}\` | ${tableCell(row.template_name)} | ${tableCell(row.category)} | ${tableCell(row.stability_grade)} | ${row.has_original_visual_atlas ? "yes" : "no"} | ${row.has_replacement_visual_evidence ? "yes" : "no"} | ${row.slot_count} | ${row.has_adjustment_rules ? row.automatic_use_level || "yes" : "no"} | ${row.visual_gate_blocked_uses.length ? tableCell(row.visual_gate_blocked_uses.join("<br>")) : ""} | ${tableCell(row.latest_decision)} | ${tableCell(row.manual_visual_review_status)} | \`${tableCell(row.planner_status)}\` | ${tableCell(row.next_action)} |`,
    );
  }

  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const catalogPath = resolve(readOption("template-catalog", DEFAULT_TEMPLATE_CATALOG));
  const stabilityPath = resolve(readOption("template-stability", DEFAULT_TEMPLATE_STABILITY));
  const originalAtlasPath = resolve(readOption("original-visual-atlas", DEFAULT_ORIGINAL_VISUAL_ATLAS));
  const slotCapabilitiesPath = resolve(readOption("slot-visual-capabilities", DEFAULT_SLOT_VISUAL_CAPABILITIES));
  const slotRulesPath = resolve(readOption("slot-adjustment-rules", DEFAULT_SLOT_ADJUSTMENT_RULES));
  const replacementAtlasPath = resolve(readOption("replacement-visual-atlas", DEFAULT_REPLACEMENT_VISUAL_ATLAS));
  const feedbackPath = resolve(readOption("visual-feedback", DEFAULT_VISUAL_FEEDBACK));
  const gatesPath = resolve(readOption("template-visual-evidence-gates", DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES));
  const manualReviewPath = resolve(readOption("manual-visual-review", DEFAULT_MANUAL_VISUAL_REVIEW));
  const numberCapabilitiesPath = resolve(readOption("number-capabilities", DEFAULT_NUMBER_CAPABILITIES));
  const retestQueuePath = resolve(readOption("number-retest-queue", DEFAULT_RETEST_QUEUE));
  const slotReviewDecisionPaths = readRepeatedOption("slot-review-decisions").length
    ? readRepeatedOption("slot-review-decisions").map((item) => resolve(item))
    : DEFAULT_SLOT_REVIEW_DECISIONS;
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));

  const catalog = await readJsonIfExists(catalogPath);
  const stability = await readJsonIfExists(stabilityPath);
  const originalAtlas = await readJsonIfExists(originalAtlasPath);
  const slotCapabilities = await readJsonIfExists(slotCapabilitiesPath);
  const slotRules = await readJsonIfExists(slotRulesPath);
  const replacementAtlas = await readJsonIfExists(replacementAtlasPath);
  const feedback = await readJsonIfExists(feedbackPath);
  const gates = await readJsonIfExists(gatesPath);
  const manualReview = await readJsonIfExists(manualReviewPath);
  const numberCapabilities = await readJsonIfExists(numberCapabilitiesPath);
  const retestQueue = await readJsonIfExists(retestQueuePath);

  const slotReviewPayloads = [];
  for (const file of slotReviewDecisionPaths) {
    const payload = await readJsonIfExists(file);
    if (payload) slotReviewPayloads.push({ file, payload });
  }

  const catalogRows = readArray(catalog, ["templates", "items"]);
  const stabilityRows = readArray(stability, ["templates", "items"]);
  const originalAtlasRows = readArray(originalAtlas, ["templates", "items", "rows"]);
  const slotCapabilityRows = readArray(slotCapabilities, ["slots"]);
  const slotRuleRows = readArray(slotRules, ["templates"]);
  const replacementAtlasRows = readArray(replacementAtlas, ["templates", "items", "rows"]);
  const feedbackRows = readArray(feedback, ["templates"]);
  const visualGateRows = readVisualEvidenceGateRows(gates || {});
  const manualReviewRows = readArray(manualReview, ["templates"]);
  const decisionRows = slotReviewPayloads.flatMap(({ payload }) => readArray(payload, ["templates"]));

  const catalogById = byId(catalogRows);
  const stabilityById = byId(stabilityRows);
  const originalAtlasById = byId(originalAtlasRows);
  const replacementAtlasById = byId(replacementAtlasRows);
  const feedbackById = byId(feedbackRows);
  const visualGatesById = byId(visualGateRows);
  const manualReviewById = byId(manualReviewRows);
  const slotCapabilitiesById = groupByTemplate(slotCapabilityRows);
  const slotRulesById = byId(slotRuleRows);

  const allTemplateIds = sortTemplateIds(
    unique([
      ...catalogRows.map(idOf),
      ...stabilityRows.map(idOf),
      ...originalAtlasRows.map(idOf),
      ...slotCapabilityRows.map(idOf),
      ...slotRuleRows.map(idOf),
      ...replacementAtlasRows.map(idOf),
      ...feedbackRows.map(idOf),
      ...visualGateRows.map(idOf),
    ]).filter((id) => /^mb\d+$/i.test(id)),
  );

  const templateRows = allTemplateIds.map((templateId) => {
    const catalogRow = catalogById.get(templateId) || {};
    const stabilityRow = stabilityById.get(templateId) || {};
    const originalVisual = originalAtlasById.get(templateId) || null;
    const replacementVisual = replacementAtlasById.get(templateId) || null;
    const visualFeedback = feedbackById.get(templateId) || null;
    const visualGate = visualGatesById.get(templateId) || null;
    const slots = slotCapabilitiesById.get(templateId) || [];
    const adjustmentRule = slotRulesById.get(templateId) || null;
    const latestDecision = latestDecisionFor(templateId, decisionRows);
    const hasCatalogEntry = Boolean(catalogById.has(templateId));
    const catalogReadable = Boolean(catalogRow.readable);
    const plannerStatus = plannerStatusFor({
      hasCatalogEntry,
      catalogReadable,
      hasOriginalVisualAtlas: Boolean(originalVisual),
      hasReplacementVisualEvidence: Boolean(replacementVisual),
      hasSlotCapabilities: Boolean(slots.length),
      hasAdjustmentRules: Boolean(adjustmentRule),
      adjustmentRule,
      replacementVisual,
      visualFeedback,
      visualGate,
      manualVisualReview: manualReviewById.get(templateId) || null,
      latestDecision,
    });
    const visualGateSummary = visualEvidenceGateSummary(visualGate);

    return {
      template_id: templateId,
      template_name: catalogRow.name || stabilityRow.template_name || originalVisual?.template_name || "",
      has_current_catalog_entry: hasCatalogEntry,
      category: stabilityRow.category || originalVisual?.category || replacementVisual?.category || "",
      stability_grade: stabilityRow.grade || originalVisual?.stability_grade || "",
      accepted_status: stabilityRow.accepted_status || "",
      readable: hasCatalogEntry ? catalogReadable : false,
      has_original_visual_atlas: Boolean(originalVisual),
      has_replacement_visual_evidence: Boolean(replacementVisual),
      has_visual_feedback: Boolean(visualFeedback),
      has_slot_capabilities: Boolean(slots.length),
      has_adjustment_rules: Boolean(adjustmentRule),
      slot_count: slots.length || adjustmentRule?.slot_count || 0,
      main_candidate_slot_count: adjustmentRule?.main_candidate_slots?.length || 0,
      support_candidate_slot_count: adjustmentRule?.support_candidate_slots?.length || 0,
      number_candidate_slot_count: adjustmentRule?.number_candidate_slots?.length || 0,
      automatic_use_level: adjustmentRule?.automatic_use_level || "",
      adjustment_risk_tags: adjustmentRule?.risk_tags || [],
      visual_atlas_risk_tags: originalVisual?.risk_tags || [],
      replacement_risk_tags: replacementVisual?.risk_tags || [],
      feedback_risk_tags: visualFeedback?.risk_tags || [],
      visual_gate: visualGateSummary,
      visual_gate_blocked_uses: visualGateSummary?.blocked_uses || [],
      latest_decision: latestDecision?.template_decision || "",
      latest_decision_allows_planner: latestDecision ? Boolean(latestDecision.automatic_planner_allowed) : null,
      manual_visual_review_status: manualReviewById.get(templateId)?.planner_status || "",
      manual_visual_review_reasons: manualReviewById.get(templateId)?.reasons || [],
      manual_visual_review_allowed_uses: manualReviewById.get(templateId)?.allowed_uses || [],
      manual_visual_review_blocked_uses: manualReviewById.get(templateId)?.blocked_uses || [],
      planner_status: plannerStatus,
      next_action: nextActionFor({ planner_status: plannerStatus }),
    };
  });

  const autoReadyCount = templateRows.filter((row) => row.planner_status === "auto_ready_after_current_evidence").length;
  const textReadyNumberBlockedCount = templateRows.filter((row) =>
    ["text_auto_ready_number_blocked", "text_limited_ready_number_blocked"].includes(row.planner_status),
  ).length;
  const unresolvedPlannerStatuses = new Set([
    "blocked_by_replacement_visual_gate",
    "needs_original_visual_atlas",
    "needs_slot_mapping",
    "needs_replacement_stress_export",
    "manual_review_or_recalibration",
    "replacement_visual_review_required",
    "manual_visual_blocked",
    "manual_visual_support_only",
    "manual_visual_review_required",
    "limited_auto_after_manual_review",
    "unreadable_current_template",
  ]);
  const calibrationCoverageReady =
    autoReadyCount > 0 && templateRows.every((row) => !unresolvedPlannerStatuses.has(row.planner_status));

  const audit = {
    ok: calibrationCoverageReady,
    generated_at: new Date().toISOString(),
    inputs: {
      template_catalog_path: catalogPath,
      template_stability_path: stabilityPath,
      original_visual_atlas_path: originalAtlasPath,
      slot_visual_capabilities_path: slotCapabilitiesPath,
      slot_adjustment_rules_path: slotRulesPath,
      replacement_visual_atlas_path: replacementAtlasPath,
      visual_feedback_path: feedbackPath,
      template_visual_evidence_gates_path: gatesPath,
      manual_visual_review_path: manualReviewPath,
      number_capabilities_path: numberCapabilitiesPath,
      number_retest_queue_path: retestQueuePath,
      slot_review_decision_paths: slotReviewDecisionPaths,
    },
    summary: {
      template_count: templateRows.length,
      catalog_template_count: catalogRows.length,
      stale_or_missing_catalog_count: templateRows.filter((row) => !row.has_current_catalog_entry).length,
      unreadable_current_template_count: templateRows.filter((row) => row.has_current_catalog_entry && !row.readable).length,
      stability_template_count: stabilityRows.length,
      original_visual_atlas_count: templateRows.filter((row) => row.has_original_visual_atlas).length,
      replacement_visual_evidence_count: templateRows.filter((row) => row.has_replacement_visual_evidence).length,
      slot_capability_template_count: templateRows.filter((row) => row.has_slot_capabilities).length,
      slot_adjustment_template_count: templateRows.filter((row) => row.has_adjustment_rules).length,
      visual_gate_template_count: templateRows.filter((row) => row.visual_gate).length,
      manual_visual_review_template_count: templateRows.filter((row) => row.manual_visual_review_status).length,
      calibration_coverage_ready: calibrationCoverageReady,
      auto_ready_count: autoReadyCount,
      text_ready_number_blocked_count: textReadyNumberBlockedCount,
      limited_auto_count: templateRows.filter((row) => row.planner_status === "limited_auto_after_manual_review").length,
      planner_status_counts: countBy(templateRows, (row) => row.planner_status),
      automatic_use_level_counts: countBy(templateRows, (row) => row.automatic_use_level || "none"),
      number_template_summary: numberCapabilities?.summary || {},
      number_retest_queue_summary: retestQueue?.summary || {},
    },
    templates: templateRows,
  };

  await writeJson(outputPath, audit);
  await writeText(reportPath, renderReport(audit));
  console.log(JSON.stringify({
    ok: audit.ok,
    output: outputPath,
    report: reportPath,
    summary: audit.summary,
  }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
