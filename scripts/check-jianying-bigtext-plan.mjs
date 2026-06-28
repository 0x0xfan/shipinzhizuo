import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { checkBigTextQuality } from "./jianying-bigtext-quality.mjs";
import {
  NUMBER_TEMPLATE_REQUIREMENT,
  summarizeNumberTemplateRequirement as summarizeNumberTemplateRequirementFromEvidence,
} from "./jianying-number-template-capacity.mjs";
import {
  readVisualEvidenceGateRows,
  visualEvidenceGateBlocksAnyUse,
  visualEvidenceGateSummary,
} from "./jianying-template-visual-evidence-gates.mjs";

const DEFAULT_STORYBOARD = resolve(
  "workbench_rewrites",
  "rewrite_20260619095658",
  "planner_mvp_20260623_162658",
  "jianying_storyboard.json",
);
const DEFAULT_CONTRACTS = resolve("jianying_bigtext_contracts.json");
const DEFAULT_TEMPLATE_VISUAL_FEEDBACK = resolve("jianying_template_visual_feedback.json");
const DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS = resolve("jianying_template_replacement_visual_atlas.json");
const DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES = resolve("jianying_template_slot_adjustment_rules.json");
const DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES = resolve("jianying_template_visual_evidence_gates.json");
const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const hasFlag = (name) => args.includes(`--${name}`);

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const cleanForScreen = (value) =>
  String(value || "")
    .replace(/(\d)\.(\d)/g, "$1DECIMALPOINT$2")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replaceAll("DECIMALPOINT", ".")
    .trim();

const visualChars = (value) => Array.from(cleanForScreen(value).replace(/\./g, "")).length;

const containsCjk = (value) => /[\u3400-\u9fff]/u.test(String(value || ""));

const compact = (value, max = 28) => {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

const timecode = (seconds = 0) => {
  const total = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total - Math.floor(total)) * 10);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
};

const sameOrContained = (a, b) => {
  const left = cleanForScreen(a);
  const right = cleanForScreen(b);
  if (!left || !right) return false;
  if (left === right) return true;
  if (visualChars(left) < 4 || visualChars(right) < 4) return false;
  return left.includes(right) || right.includes(left);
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
  if (/^(后|以后|之后|时|的时候|就|再|再去|再把|的兄弟们?|的朋友们?)$/u.test(suffix)) return false;
  if (/^(这种东西|这些东西|也一样)$/u.test(suffix)) return false;
  if (/\d+\.\d+$/.test(shown)) return false;
  return true;
};

const addIssue = (issues, severity, rule, message, extra = {}) => {
  issues.push({ severity, rule, message, ...extra });
};

const sceneMainText = (scene) => scene.message_pack?.main_text || scene.screen_text || "";

const sceneIntent = (scene) => scene.message_pack?.visual_intent || "";

const requiresNumberTemplate = (sceneOrPack = {}) => {
  const pack = sceneOrPack.message_pack ? sceneOrPack.message_pack : sceneOrPack;
  if (pack.semantic_beat_mode && pack.visual_intent === "data_emphasis" && pack.number_value) {
    return true;
  }
  if (
    pack.semantic_beat_mode &&
    !pack.number_value &&
    !/\d/u.test(cleanForScreen(pack.main_text || ""))
  ) {
    return false;
  }
  const text = cleanForScreen(
    [
      pack.main_text,
      pack.source_text,
      pack.support_text,
      pack.tag_text,
      pack.number_value,
    ]
      .filter(Boolean)
      .join(""),
  );
  const hasNumber = /\d/u.test(text);
  return /\d+\.\d+/u.test(text) || (hasNumber && /标价|虚价|实际|成交价|价格|一单|收益|会员分成|块|元|人想要|次浏览|浏览/u.test(text));
};

const effectiveSceneIntent = (scene) => {
  const intent = sceneIntent(scene);
  return intent === "data_emphasis" && !requiresNumberTemplate(scene) ? "single_title" : intent;
};

const isDataScene = (scene) => requiresNumberTemplate(scene);

const categoryAllowsData = (category) => ["number_emphasis", "data_title"].includes(category);

const slotContractMap = (contract) => new Map((contract.slot_contracts || []).map((slot) => [slot.slot_id, slot]));

const primaryMainSlotCapacity = (contract = null) => {
  if (!contract) return 0;
  const slots = (contract.slot_contracts || []).filter((slot) => slot.allow_cjk_replacement !== false);
  if (!slots.length) return Number(contract.large_text_policy?.max_main_chars || 0);
  if (contract.category === "number_emphasis") {
    const numberSlot = slots.find((slot) => slot.contract_role === "number_value");
    return Number(numberSlot?.safe_max_chars || contract.large_text_policy?.max_main_chars || 0);
  }
  if (contract.category === "single_char_split") {
    if (contract.template_id === "mb8") return 3;
    if (contract.template_id === "mb32") return 1;
    return Number(contract.large_text_policy?.max_main_chars || 0);
  }
  if (contract.category === "question_title") {
    const supportSlot = slots.find((slot) => slot.contract_role === "support_text");
    const decorSlot = slots.find((slot) => slot.contract_role === "decor_or_optional_text");
    const splitCapacity = Number(supportSlot?.safe_max_chars || 0) + Number(decorSlot?.safe_max_chars || 0);
    if (splitCapacity) return splitCapacity;
  }
  const primarySlot =
    slots.find((slot) => slot.contract_role === "main_bigtext") ||
    slots.find((slot) => slot.contract_role === "keyword_item") ||
    slots.find((slot) => slot.contract_role === "support_text");
  return Number(primarySlot?.safe_max_chars || contract.large_text_policy?.max_main_chars || 0);
};

const summarizeNumberTemplateRequirement = ({
  contractsById = new Map(),
  replacementAtlasById = new Map(),
  slotAdjustmentRulesById = new Map(),
  visualEvidenceGatesById = new Map(),
} = {}) => {
  return summarizeNumberTemplateRequirementFromEvidence({
    contractsById,
    replacementAtlasById,
    slotAdjustmentRulesById,
    visualEvidenceGatesById,
  });
};

const activeSlotDisplayText = (scene = {}) =>
  cleanForScreen((scene.text_slot_plan || []).map((slot) => slot.replacement_text || "").filter(Boolean).join(""));

const templateVisualFeedbackCheck = ({ scene = {}, feedback = null } = {}) => {
  if (!feedback) return [];
  const issues = [];
  const policy = feedback.planner_policy || {};
  const numberPhase = requiresNumberTemplate(scene);
  const semanticTextPhase = Boolean(scene.message_pack?.semantic_beat_mode && !numberPhase);
  const targetDuration = Number(scene.duration || 0);

  if (numberPhase && policy.forbid_number_phase) {
    addIssue(
      issues,
      "fail",
      "mp4_feedback_number_phase_blocked",
      `${scene.template_id} is blocked for number phases by recent exported-MP4 feedback.`,
      { risk_tags: feedback.risk_tags || [], planner_policy: policy },
    );
  }
  if (semanticTextPhase && policy.forbid_main_phase) {
    addIssue(
      issues,
      "fail",
      "mp4_feedback_main_phase_blocked",
      `${scene.template_id} is blocked for semantic text phases by recent exported-MP4 feedback.`,
      { risk_tags: feedback.risk_tags || [], planner_policy: policy },
    );
  }

  const maxRecommended = Number(policy.max_recommended_scene_seconds || 0);
  if (maxRecommended && targetDuration > maxRecommended) {
    addIssue(
      issues,
      "warn",
      "mp4_feedback_long_scene_risk",
      `${scene.template_id} has recent visual-risk feedback; ${targetDuration}s exceeds recommended ${maxRecommended}s.`,
      { duration: targetDuration, max_recommended_scene_seconds: maxRecommended, risk_tags: feedback.risk_tags || [] },
    );
  }

  return issues;
};

const templateReplacementVisualAtlasCheck = ({ scene = {}, atlasRow = null, required = false } = {}) => {
  const issues = [];
  if (!atlasRow) {
    if (required) {
      addIssue(
        issues,
        "fail",
        "template_replacement_visual_atlas_exists",
        `${scene.template_id} has no replacement-stress visual atlas evidence; automatic main-screen use is blocked.`,
      );
    }
    return issues;
  }
  const policy = atlasRow.recommended_policy || {};
  const riskTags = new Set(atlasRow.risk_tags || []);
  const visualWeight = String(atlasRow.metrics?.visual_weight || "");
  const motionProfile = String(atlasRow.motion_profile || "");
  const useLevel = String(policy.use_level || "").trim();
  const numberPhase = requiresNumberTemplate(scene);
  const semanticPhase = Boolean(scene.message_pack?.semantic_beat_mode);
  const semanticMainPhase = semanticPhase && !numberPhase;
  const targetDuration = Number(scene.duration || 0);

  if (["blocked", "manual_only"].includes(useLevel)) {
    addIssue(
      issues,
      "fail",
      "replacement_atlas_not_auto_usable",
      `${scene.template_id} is not auto-usable according to replacement-stress visual atlas.`,
      { use_level: useLevel, risk_tags: atlasRow.risk_tags || [] },
    );
    return issues;
  }
  if (semanticPhase && useLevel === "support_only") {
    addIssue(
      issues,
      "fail",
      "replacement_atlas_support_only",
      `${scene.template_id} is support-only in replacement-stress visual atlas but is used as a standalone screen.`,
      { use_level: useLevel, visual_weight: visualWeight, risk_tags: atlasRow.risk_tags || [] },
    );
    return issues;
  }
  if ((semanticMainPhase || numberPhase) && (visualWeight === "weak" || riskTags.has("weak_visual_weight"))) {
    addIssue(
      issues,
      "fail",
      "replacement_atlas_weak_primary_visual",
      `${scene.template_id} is visually weak after replacement and should not carry the primary screen message.`,
      { visual_weight: visualWeight, risk_tags: atlasRow.risk_tags || [] },
    );
  }
  if (numberPhase && riskTags.has("margin_risk")) {
    addIssue(
      issues,
      "fail",
      "replacement_atlas_number_margin_risk",
      `${scene.template_id} has replacement-stress margin risk and should not be used for number emphasis.`,
      { visual_weight: visualWeight, risk_tags: atlasRow.risk_tags || [] },
    );
  }

  const maxAutoHold = Number(policy.max_auto_hold_seconds || 0);
  if (maxAutoHold && targetDuration > maxAutoHold) {
    const over = targetDuration - maxAutoHold;
    const motionSensitive = motionProfile === "short_motion" || riskTags.has("duration_too_long_for_motion");
    const visuallyFragile = motionSensitive || riskTags.has("blank_frame_seen") || riskTags.has("margin_risk");
    addIssue(
      issues,
      numberPhase && over > 0.05
        ? "fail"
        : semanticMainPhase && visuallyFragile && over > 0.05
          ? "fail"
          : motionSensitive && over > 1.2
            ? "fail"
            : "warn",
      motionSensitive ? "replacement_atlas_motion_hold_too_long" : "replacement_atlas_hold_exceeds_policy",
      `${scene.template_id} replacement-stress max auto hold is ${maxAutoHold}s; scene duration is ${targetDuration}s.`,
      { duration: targetDuration, max_auto_hold_seconds: maxAutoHold, motion_profile: motionProfile, risk_tags: atlasRow.risk_tags || [] },
    );
  }

  if (semanticMainPhase && visualWeight === "light") {
    addIssue(
      issues,
      "warn",
      "replacement_atlas_light_main_visual",
      `${scene.template_id} has light visual weight after replacement; review before using as a main semantic screen.`,
      { visual_weight: visualWeight },
    );
  }
  if (semanticMainPhase && riskTags.has("margin_risk")) {
    addIssue(
      issues,
      "warn",
      "replacement_atlas_margin_main_risk",
      `${scene.template_id} has replacement-stress margin risk for a main semantic screen.`,
      { risk_tags: atlasRow.risk_tags || [] },
    );
  }

  return issues;
};

const checkScene = ({
  scene,
  contract,
  previousScenes,
  visualFeedback,
  replacementAtlas,
  replacementAtlasRequired = false,
  visualEvidenceGate,
  slotAdjustmentEnabled = false,
}) => {
  const issues = [];
  const mainText = sceneMainText(scene);
  const mainChars = visualChars(mainText);
  const screenChars = visualChars(scene.screen_text || "");
  const policy = contract?.large_text_policy || {};
  const intent = effectiveSceneIntent(scene);

  if (!contract) {
    addIssue(issues, "fail", "bigtext_contract_exists", "Template has no big-text contract.");
    return { issues, mainText, mainChars, screenChars };
  }

  const primaryCapacity = primaryMainSlotCapacity(contract) || Number(policy.max_main_chars || 0);
  const contractMainCapacity = Math.max(Number(policy.max_main_chars || 0), primaryCapacity);
  if (mainChars > contractMainCapacity) {
    addIssue(
      issues,
      "fail",
      "bigtext_main_capacity",
      `Main text '${mainText}' has ${mainChars} chars; ${scene.template_id} allows ${contractMainCapacity}.`,
      { main_chars: mainChars, max_main_chars: contractMainCapacity },
    );
  }

  if (scene.semantic_beat && !requiresNumberTemplate(scene) && mainChars > primaryCapacity) {
    addIssue(
      issues,
      "fail",
      "semantic_main_slot_capacity",
      `Semantic main text '${mainText}' has ${mainChars} chars; ${scene.template_id} primary slot allows ${primaryCapacity}.`,
      { main_chars: mainChars, primary_capacity: primaryCapacity },
    );
  }

  const semanticMainText = cleanForScreen(scene.semantic_beat?.display_keyword || mainText);
  const renderedSlotText = activeSlotDisplayText(scene);
  const semanticNumberValueVisible =
    requiresNumberTemplate(scene) &&
    scene.message_pack?.number_value &&
    renderedSlotText.includes(cleanForScreen(scene.message_pack.number_value));
  if (scene.semantic_beat && semanticMainText && !semanticNumberValueVisible && !renderedSlotText.includes(semanticMainText)) {
    addIssue(
      issues,
      "fail",
      "semantic_beat_main_text_visible",
      `Semantic main text '${semanticMainText}' is not fully visible in planned slots '${renderedSlotText || "(empty)"}'.`,
      { semantic_main_text: semanticMainText, rendered_slot_text: renderedSlotText },
    );
  }

  if (mainChars < Number(policy.min_main_chars || 0)) {
    addIssue(
      issues,
      "warn",
      "bigtext_too_short_for_template",
      `Main text '${mainText}' may be too short for ${scene.template_id}.`,
      { main_chars: mainChars, min_main_chars: policy.min_main_chars },
    );
  }

  if (intent && !(policy.allowed_visual_intents || []).includes(intent)) {
    addIssue(
      issues,
      "fail",
      "bigtext_intent_allowed",
      `${scene.template_id} does not allow visual intent '${intent}'.`,
      { intent, allowed_visual_intents: policy.allowed_visual_intents || [] },
    );
  }

  if (requiresNumberTemplate(scene) && !categoryAllowsData(contract.category)) {
    addIssue(
      issues,
      "fail",
      "data_bigtext_requires_number_template",
      `Data text '${mainText}' is using ${contract.category}; use a number/data template instead.`,
      { category: contract.category, number_value: scene.message_pack?.number_value || "" },
    );
  }
  if (
    visualEvidenceGateBlocksAnyUse(visualEvidenceGate, ["automatic_main_screen"])
  ) {
    addIssue(
      issues,
      "fail",
      "template_visual_evidence_gate",
      `${scene.template_id} is blocked for automatic main-screen use by current visual evidence gate.`,
      { visual_evidence_gate: visualEvidenceGateSummary(visualEvidenceGate) },
    );
  }
  if (
    visualEvidenceGateBlocksAnyUse(visualEvidenceGate, ["single_static_keyword_hold"]) &&
    scene.message_pack?.allow_limited_auto_phase_template !== true
  ) {
    addIssue(
      issues,
      "fail",
      "template_visual_evidence_gate",
      `${scene.template_id} is limited-auto and blocked unless the scene explicitly allows phase-aware template use.`,
      { visual_evidence_gate: visualEvidenceGateSummary(visualEvidenceGate) },
    );
  }

  if (
    requiresNumberTemplate(scene) &&
    visualEvidenceGateBlocksAnyUse(visualEvidenceGate, [
      "strict_number_main",
      "production_number_template",
      "number_value",
      "number_main_conversion",
    ])
  ) {
    addIssue(
      issues,
      "fail",
      "template_visual_evidence_gate",
      `${scene.template_id} is blocked for number/template-conversion use by current visual evidence gate.`,
      { visual_evidence_gate: visualEvidenceGateSummary(visualEvidenceGate) },
    );
  }

  if (screenChars > Number(policy.max_main_chars || 0) + 2) {
    addIssue(
      issues,
      "warn",
      "screen_text_longer_than_main_contract",
      `Screen text '${scene.screen_text}' is longer than the template's large-text contract.`,
      { screen_chars: screenChars, max_main_chars: policy.max_main_chars },
    );
  }

  const intentionalNumberOnly =
    scene.message_pack?.number_value &&
    cleanForScreen(mainText) === cleanForScreen(scene.message_pack.number_value);
  if (!intentionalNumberOnly && looksLikeRawPrefixTruncation(scene.message_pack?.source_text || scene.visual_phrases?.[0] || scene.voice_text, mainText)) {
    addIssue(
      issues,
      "fail",
      "bad_bigtext_prefix_truncation",
      `Big text '${mainText}' looks like a raw prefix cut from '${scene.message_pack?.source_text || ""}'.`,
      { source_text: scene.message_pack?.source_text || "" },
    );
  }

  for (const qualityIssue of checkBigTextQuality(mainText, {
    sourceText: scene.message_pack?.source_text || scene.visual_phrases?.[0] || "",
    voiceText: scene.voice_text || "",
    maxChars: policy.max_main_chars || 8,
  })) {
    addIssue(
      issues,
      qualityIssue.severity || "fail",
      qualityIssue.rule,
      qualityIssue.message,
      { suggestion: qualityIssue.suggestion || "" },
    );
  }

  const slotMap = slotContractMap(contract);
  for (const slot of scene.text_slot_plan || []) {
    const slotContract = slotMap.get(slot.slot_id);
    if (!slotContract) {
      addIssue(issues, "warn", "slot_contract_exists", `Slot ${slot.slot_id} is not in the contract.`);
      continue;
    }
    const replacement = slot.replacement_text || "";
    const replacementChars = visualChars(replacement);
    if (replacementChars > Number(slotContract.safe_max_chars || 0)) {
      addIssue(
        issues,
        "fail",
        "slot_bigtext_capacity",
        `Slot ${slot.slot_id} receives '${replacement}' (${replacementChars} chars), above ${slotContract.safe_max_chars}.`,
        { slot_id: slot.slot_id, replacement_chars: replacementChars, safe_max_chars: slotContract.safe_max_chars },
      );
    }
    if (!slotContract.allow_cjk_replacement && containsCjk(replacement)) {
      addIssue(
        issues,
        "fail",
        "no_cjk_in_english_slot",
        `English/code slot ${slot.slot_id} receives Chinese text '${replacement}'.`,
        { slot_id: slot.slot_id },
      );
    }
    if (replacement && slotAdjustmentEnabled && !slot.slot_adjustment?.enabled) {
      addIssue(
        issues,
        "fail",
        "slot_adjustment_attached",
        `Active slot ${slot.slot_id} is missing slot adjustment evidence.`,
        { slot_id: slot.slot_id },
      );
    }
    if (replacement && slot.slot_adjustment?.status === "blocked") {
      addIssue(
        issues,
        "fail",
        "slot_adjustment_hard_block",
        `Slot ${slot.slot_id} is blocked for ${slot.slot_adjustment.use}.`,
        {
          slot_id: slot.slot_id,
          allowed: slot.slot_adjustment.allowed || "",
          hard_blocks: slot.slot_adjustment.hard_blocks || [],
        },
      );
    }
    if (replacement && slot.slot_adjustment?.status === "manual_review") {
      addIssue(
        issues,
        "fail",
        "slot_adjustment_manual_review",
        `Slot ${slot.slot_id} requires manual review for ${slot.slot_adjustment.use}.`,
        { slot_id: slot.slot_id, allowed: slot.slot_adjustment.allowed || "" },
      );
    }
  }

  const recent = previousScenes.slice(-8);
  const duplicated = recent.find((item) => sameOrContained(sceneMainText(item), mainText));
  const duplicateAllowed =
    duplicated &&
    contract.category === "number_emphasis" &&
    requiresNumberTemplate(scene) &&
    requiresNumberTemplate(duplicated);
  if (duplicated && !duplicateAllowed) {
    addIssue(
      issues,
      scene.semantic_beat ? "warn" : "fail",
      "nearby_bigtext_duplicate",
      `Nearby scene ${duplicated.scene_id} already uses overlapping big text '${sceneMainText(duplicated)}'.`,
      { duplicate_scene_id: duplicated.scene_id },
    );
  }

  if ((scene.visual_phrases || []).length > 1 && ["single_title_only", "main_title"].includes(contract.message_shape)) {
    addIssue(
      issues,
      "warn",
      "multi_phrase_in_single_title_template",
      `Scene has ${scene.visual_phrases.length} visual phrases but template is single-title oriented.`,
      { visual_phrases: scene.visual_phrases },
    );
  }

  issues.push(...templateVisualFeedbackCheck({ scene, feedback: visualFeedback }));
  issues.push(...templateReplacementVisualAtlasCheck({ scene, atlasRow: replacementAtlas, required: replacementAtlasRequired }));

  return { issues, mainText, mainChars, screenChars };
};

const summarizeByRule = (sceneRows, globalIssues = []) => {
  const summary = {};
  for (const row of sceneRows) {
    for (const issue of row.issues) {
      const key = `${issue.severity}:${issue.rule}`;
      summary[key] = (summary[key] || 0) + 1;
    }
  }
  for (const issue of globalIssues) {
    const key = `${issue.severity}:${issue.rule}`;
    summary[key] = (summary[key] || 0) + 1;
  }
  return Object.entries(summary)
    .map(([key, count]) => {
      const [severity, rule] = key.split(":");
      return { severity, rule, count };
    })
    .sort((a, b) => b.count - a.count || a.rule.localeCompare(b.rule));
};

const addWindowChecks = ({ rows, scenes, contractsById }) => {
  for (let index = 0; index < scenes.length; index += 1) {
    const windowScenes = scenes.slice(index, index + 6);
    const categoryCounts = new Map();
    for (const scene of windowScenes) {
      const category = contractsById.get(scene.template_id)?.category || "unknown";
      categoryCounts.set(category, (categoryCounts.get(category) || 0) + 1);
    }
    for (const [category, count] of categoryCounts.entries()) {
      if (count > 4) {
        addIssue(
          rows[index].issues,
          "warn",
          "local_bigtext_category_density",
          `Category '${category}' appears ${count} times in scenes ${index + 1}-${index + windowScenes.length}.`,
          { category, count },
        );
      }
    }
  }

  const byVoiceText = new Map();
  for (const scene of scenes) {
    const key = cleanForScreen(scene.voice_text || "");
    if (!key) continue;
    if (!byVoiceText.has(key)) byVoiceText.set(key, []);
    byVoiceText.get(key).push(scene.scene_id);
  }
  for (const [voice, sceneIds] of byVoiceText.entries()) {
    if (sceneIds.length <= 4) continue;
    const first = rows.find((row) => sceneIds.includes(row.scene_id));
    if (!first) continue;
    addIssue(
      first.issues,
      "warn",
      "voice_sentence_over_fragmented",
      `One voice sentence is split into ${sceneIds.length} visual scenes; consider larger visual beats.`,
      { voice_text: voice, scene_ids: sceneIds },
    );
  }
};

const reportMarkdown = ({ validation, outputJson }) => {
  const lines = [
    "# Jianying Big-Text Preflight",
    "",
    `- Storyboard: \`${validation.storyboard_path}\``,
    `- Contracts: \`${validation.contracts_path}\``,
    `- JSON: \`${outputJson}\``,
    `- OK: \`${validation.ok}\``,
    `- Scenes: ${validation.scene_count}`,
    `- Failures: ${validation.failed_issue_count}`,
    `- Warnings: ${validation.warning_count}`,
    "",
    "## Rule Summary",
    "",
    "| Severity | Rule | Count |",
    "| --- | --- | ---: |",
  ];
  for (const item of validation.rule_summary) {
    lines.push(`| ${item.severity} | ${item.rule} | ${item.count} |`);
  }
  if (validation.global_issues?.length) {
    lines.push("", "## Global Issues", "", "| Severity | Rule | Message |", "| --- | --- | --- |");
    for (const issue of validation.global_issues) {
      lines.push(`| ${issue.severity} | ${issue.rule} | ${issue.message} |`);
    }
  }
  lines.push("", "## Scene Check Table", "", "| Time | Scene | Big Text | Template | Category | Result | Issues |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const row of validation.scene_rows) {
    const failures = row.issues.filter((issue) => issue.severity === "fail").length;
    const warnings = row.issues.filter((issue) => issue.severity === "warn").length;
    const result = failures ? "fail" : warnings ? "warn" : "pass";
    const issues = row.issues.map((issue) => `${issue.severity}:${issue.rule}`).join("<br>");
    lines.push(
      `| ${row.start_timecode} | ${row.scene_id} | ${row.main_text} | ${row.template_id} | ${row.category} | ${result} | ${issues || ""} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const storyboardPath = resolve(readOption("storyboard", DEFAULT_STORYBOARD));
  const contractsPath = resolve(readOption("contracts", DEFAULT_CONTRACTS));
  const visualFeedbackOption = readOption("template-visual-feedback", "");
  const visualFeedbackPath = (visualFeedbackOption || existsSync(DEFAULT_TEMPLATE_VISUAL_FEEDBACK))
    ? resolve(visualFeedbackOption || DEFAULT_TEMPLATE_VISUAL_FEEDBACK)
    : "";
  const replacementAtlasOption = readOption("template-replacement-visual-atlas", "");
  const replacementAtlasPath =
    !hasFlag("disable-template-replacement-visual-atlas") &&
    (replacementAtlasOption || existsSync(DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS))
      ? resolve(replacementAtlasOption || DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS)
      : "";
  const slotAdjustmentOption = readOption("template-slot-adjustment-rules", "");
  const slotAdjustmentPath =
    !hasFlag("disable-template-slot-adjustment-rules") &&
    (slotAdjustmentOption || existsSync(DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES))
      ? resolve(slotAdjustmentOption || DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES)
      : "";
  const visualEvidenceGatesOption = readOption("template-visual-evidence-gates", "");
  const visualEvidenceGatesPath =
    !hasFlag("disable-template-visual-evidence-gates") &&
    (visualEvidenceGatesOption || existsSync(DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES))
      ? resolve(visualEvidenceGatesOption || DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES)
      : "";
  const outputJson = resolve(readOption("output", join(dirname(storyboardPath), "bigtext_preflight.json")));
  const outputMd = resolve(readOption("report", join(dirname(storyboardPath), "bigtext_preflight.md")));
  const storyboard = await readJson(storyboardPath);
  const contractsPayload = await readJson(contractsPath);
  const visualFeedbackPayload = visualFeedbackPath && existsSync(visualFeedbackPath) ? await readJson(visualFeedbackPath) : { templates: [] };
  const replacementAtlasPayload = replacementAtlasPath && existsSync(replacementAtlasPath) ? await readJson(replacementAtlasPath) : { templates: [] };
  const slotAdjustmentPayload = slotAdjustmentPath && existsSync(slotAdjustmentPath) ? await readJson(slotAdjustmentPath) : { templates: [] };
  const visualEvidenceGatesPayload =
    visualEvidenceGatesPath && existsSync(visualEvidenceGatesPath) ? await readJson(visualEvidenceGatesPath) : { templates: [] };
  const contractsById = new Map((contractsPayload.contracts || []).map((item) => [item.template_id, item]));
  const visualFeedbackById = new Map((visualFeedbackPayload.templates || []).map((item) => [item.template_id, item]));
  const replacementAtlasById = new Map((replacementAtlasPayload.templates || []).map((item) => [item.template_id, item]));
  const replacementAtlasRequired = Boolean(replacementAtlasById.size);
  const slotAdjustmentRulesById = new Map((slotAdjustmentPayload.templates || []).map((item) => [item.template_id, item]));
  const visualEvidenceGatesById = new Map(
    readVisualEvidenceGateRows(visualEvidenceGatesPayload).map((item) => [item.template_id, item]),
  );
  const scenes = storyboard.scenes || [];
  const rows = [];

  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index];
    const contract = contractsById.get(scene.template_id);
    const result = checkScene({
      scene,
      contract,
      previousScenes: scenes.slice(0, index),
      visualFeedback: visualFeedbackById.get(scene.template_id),
      replacementAtlas: replacementAtlasById.get(scene.template_id),
      replacementAtlasRequired,
      visualEvidenceGate: visualEvidenceGatesById.get(scene.template_id),
      slotAdjustmentEnabled: Boolean(slotAdjustmentRulesById.size),
    });
    rows.push({
      scene_id: scene.scene_id,
      index: index + 1,
      start: scene.start,
      start_timecode: timecode(scene.start),
      duration: scene.duration,
      voice_text: compact(scene.voice_text, 80),
      template_id: scene.template_id,
      template_name: scene.template_name,
      category: contract?.category || "missing_contract",
      visual_intent: sceneIntent(scene),
      main_text: result.mainText,
      main_chars: result.mainChars,
      screen_text: scene.screen_text || "",
      screen_chars: result.screenChars,
      issues: result.issues,
    });
  }

  addWindowChecks({ rows, scenes, contractsById });
  const globalIssues = [];
  const strictNumberSceneCount = scenes.filter((scene) => requiresNumberTemplate(scene)).length;
  const numberTemplateRequirement = summarizeNumberTemplateRequirement({
    contractsById,
    replacementAtlasById,
    slotAdjustmentRulesById,
    visualEvidenceGatesById,
  });
  if (strictNumberSceneCount && !numberTemplateRequirement.ok) {
    addIssue(
      globalIssues,
      "fail",
      "number_template_pool_minimum",
      `Strict number screens exist (${strictNumberSceneCount}), but only ${numberTemplateRequirement.qualified_count} qualified number templates are available; required ${NUMBER_TEMPLATE_REQUIREMENT.required_count}.`,
      { details: numberTemplateRequirement },
    );
  }

  const failedIssueCount =
    rows.reduce((sum, row) => sum + row.issues.filter((issue) => issue.severity === "fail").length, 0) +
    globalIssues.filter((issue) => issue.severity === "fail").length;
  const warningCount =
    rows.reduce((sum, row) => sum + row.issues.filter((issue) => issue.severity === "warn").length, 0) +
    globalIssues.filter((issue) => issue.severity === "warn").length;
  const validation = {
    ok: failedIssueCount === 0,
    checked_at: new Date().toISOString(),
    storyboard_path: storyboardPath,
    contracts_path: contractsPath,
    template_visual_feedback_path: visualFeedbackPath,
    template_replacement_visual_atlas_path: replacementAtlasPath,
    template_replacement_visual_atlas_required_for_auto_main: replacementAtlasRequired,
    template_slot_adjustment_rules_path: slotAdjustmentPath,
    template_visual_evidence_gates_path: visualEvidenceGatesPath,
    scene_count: scenes.length,
    failed_issue_count: failedIssueCount,
    warning_count: warningCount,
    global_issues: globalIssues,
    number_template_requirement: numberTemplateRequirement,
    rule_summary: summarizeByRule(rows, globalIssues),
    scene_rows: rows,
  };

  await writeJson(outputJson, validation);
  await writeText(outputMd, reportMarkdown({ validation, outputJson }));

  console.log(
    JSON.stringify(
      {
        ok: validation.ok,
        scenes: validation.scene_count,
        failed_issue_count: validation.failed_issue_count,
        warning_count: validation.warning_count,
        output: outputJson,
        report: outputMd,
      },
      null,
      2,
    ),
  );

  if (!validation.ok && !hasFlag("allow-fail")) process.exitCode = 1;
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
