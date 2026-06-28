import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatScriptTimelineContractError,
  validateScriptTimelineContract,
} from "./jianying-script-contract.mjs";
import {
  readVisualEvidenceGateRows,
  visualEvidenceGateBlocksAnyUse,
  visualEvidenceGateSummary,
} from "./jianying-template-visual-evidence-gates.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, "..");

const DEFAULT_STORYBOARD_PATH = join(
  appRoot,
  "workbench_rewrites",
  "rewrite_20260619095658",
  "planner_mvp_replacementatlas_20260626_0918",
  "jianying_storyboard.json",
);
const DEFAULT_CATALOG_PATH = join(appRoot, "jianying_template_catalog.json");
const DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES = join(appRoot, "jianying_template_slot_adjustment_rules.json");
const DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES = join(appRoot, "jianying_template_visual_evidence_gates.json");
const DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS = join(appRoot, "jianying_template_replacement_visual_atlas.json");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const firstPositional = () => {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("--")) {
      if (!arg.includes("=")) index += 1;
      continue;
    }
    return arg;
  }
  return "";
};

const hasFlag = (name) => args.includes(`--${name}`);

const readJson = async (file, fallback = null) => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
};

const writeJson = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

const deepClone = (value) => JSON.parse(JSON.stringify(value));

const toJianyingPath = (file) => resolve(file).replace(/\\/g, "/");

const defaultDraftMaterialsIndex = () => [0, 1, 2, 3, 6, 7, 8].map((type) => ({ type, value: [] }));

const normalizeBoolOption = (value, fallback = true) => {
  if (value === "") return fallback;
  return !["0", "false", "no", "off"].includes(String(value).toLowerCase());
};

const stamp = () => {
  const date = new Date();
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "_",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
};

const alignToFrameUs = (valueUs, fps = 30) => {
  if (Number(valueUs || 0) <= 0) return 0;
  const frameUs = 1_000_000 / fps;
  return Math.max(1, Math.round(Math.round(Number(valueUs || 0) / frameUs) * frameUs));
};

const toUs = (seconds) => Math.round(Number(seconds || 0) * 1_000_000);

const seconds = (us) => Number((Number(us || 0) / 1_000_000).toFixed(3));

const visibleChars = (text) => [...String(text || "").replace(/\s/g, "")].length;

const cleanForScreen = (value) =>
  String(value || "")
    .replace(/(\d)\.(\d)/g, "$1DECIMALPOINT$2")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replaceAll("DECIMALPOINT", ".")
    .trim();

const writerRequiresNumberTemplate = (scene = {}) => {
  const messagePack = scene.message_pack || {};
  if (messagePack.semantic_beat_mode && messagePack.visual_intent === "data_emphasis" && messagePack.number_value) {
    return true;
  }
  const text = cleanForScreen([
    messagePack.main_text,
    messagePack.source_text,
    messagePack.support_text,
    messagePack.tag_text,
    messagePack.number_value,
    scene.screen_text,
  ].filter(Boolean).join(""));
  const hasNumber = /\d/u.test(text);
  return /\d+\.\d+/u.test(text) || (hasNumber && /标价|虚价|实际|成交价|价格|一单|收益|会员分成|块|元|人想要|次浏览|浏览/u.test(text));
};

const summarizeIssues = (issues = []) =>
  issues.reduce((acc, issue) => {
    const key = `${issue.severity}:${issue.rule}`;
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

const activeReplacementSlots = (scene = {}) =>
  (scene.text_slot_plan || []).filter((slot) => String(slot.replacement_text || "").trim());

const buildWriterVisualPreflight = ({
  storyboard = {},
  storyboardPath = "",
  selectedScenes = [],
  slotAdjustmentRules = {},
  slotAdjustmentRulesPath = "",
  visualEvidenceGates = {},
  visualEvidenceGatesPath = "",
  replacementVisualAtlas = {},
  replacementVisualAtlasPath = "",
} = {}) => {
  const slotRulesById = new Map((slotAdjustmentRules.templates || []).map((item) => [item.template_id, item]));
  const visualGatesById = new Map(readVisualEvidenceGateRows(visualEvidenceGates).map((item) => [item.template_id, item]));
  const replacementAtlasById = new Map((replacementVisualAtlas.templates || []).map((item) => [item.template_id, item]));
  const issues = [];
  const addIssue = (severity, rule, message, details = {}) => issues.push({ severity, rule, message, ...details });

  if (storyboard.ok === false) {
    addIssue("fail", "storyboard_validation_failed", "Storyboard is not ok; draft writer must not generate a normal draft from it.", {
      failed_rules: storyboard.validation_summary?.failed_rules || [],
    });
  }

  for (const scene of selectedScenes) {
    const activeSlots = activeReplacementSlots(scene);
    const templateRule = slotRulesById.get(scene.template_id);
    if (activeSlots.length && slotRulesById.size && !templateRule) {
      addIssue("fail", "template_slot_adjustment_rule_missing", "Active scene template has no slot adjustment rule row.", {
        scene_id: scene.scene_id,
        template_id: scene.template_id,
      });
    }

    for (const slot of activeSlots) {
      if (slotRulesById.size && !slot.slot_adjustment?.enabled) {
        addIssue("fail", "slot_adjustment_attached", "Active text slot is missing planner-attached slot adjustment evidence.", {
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          slot_id: slot.slot_id,
        });
      }
      if (slot.slot_adjustment?.status === "blocked") {
        addIssue("fail", "slot_adjustment_hard_block", "Active text slot is blocked by visual slot-adjustment rules.", {
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          slot_id: slot.slot_id,
          use: slot.slot_adjustment.use || "",
          hard_blocks: slot.slot_adjustment.hard_blocks || [],
        });
      }
      if (slot.slot_adjustment?.status === "manual_review") {
        addIssue("fail", "slot_adjustment_manual_review", "Active text slot requires manual review before writer use.", {
          scene_id: scene.scene_id,
          template_id: scene.template_id,
          slot_id: slot.slot_id,
          use: slot.slot_adjustment.use || "",
          allowed: slot.slot_adjustment.allowed || "",
        });
      }
    }

    if (replacementAtlasById.size && !replacementAtlasById.has(scene.template_id)) {
      addIssue("fail", "template_replacement_visual_atlas_exists", "Scene template has no replacement-stress visual atlas evidence.", {
        scene_id: scene.scene_id,
        template_id: scene.template_id,
      });
    }

    const gate = visualGatesById.get(scene.template_id);
    if (visualEvidenceGateBlocksAnyUse(gate, ["automatic_main_screen"])) {
      addIssue("fail", "template_visual_evidence_gate", "Scene is blocked for automatic main-screen use by current visual evidence gate.", {
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        visual_evidence_gate: visualEvidenceGateSummary(gate),
      });
    }
    if (
      visualEvidenceGateBlocksAnyUse(gate, ["single_static_keyword_hold"]) &&
      scene.message_pack?.allow_limited_auto_phase_template !== true
    ) {
      addIssue("fail", "template_visual_evidence_gate", "Scene uses a limited-auto template without explicit phase-aware allowance.", {
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        visual_evidence_gate: visualEvidenceGateSummary(gate),
      });
    }
    if (
      writerRequiresNumberTemplate(scene) &&
      visualEvidenceGateBlocksAnyUse(gate, [
        "strict_number_main",
        "production_number_template",
        "number_value",
        "number_main_conversion",
      ])
    ) {
      addIssue("fail", "template_visual_evidence_gate", "Scene is blocked for number/template-conversion use by current visual evidence gate.", {
        scene_id: scene.scene_id,
        template_id: scene.template_id,
        visual_evidence_gate: visualEvidenceGateSummary(gate),
      });
    }
  }

  return {
    ok: issues.filter((issue) => issue.severity === "fail").length === 0,
    checked_at: new Date().toISOString(),
    storyboard_path: storyboardPath,
    selected_scene_count: selectedScenes.length,
    inputs: {
      template_slot_adjustment_rules_path: slotAdjustmentRulesPath,
      template_visual_evidence_gates_path: visualEvidenceGatesPath,
      template_replacement_visual_atlas_path: replacementVisualAtlasPath,
      slot_adjustment_rules_enabled: Boolean(slotRulesById.size),
      visual_evidence_gates_enabled: Boolean(visualGatesById.size),
      replacement_visual_atlas_enabled: Boolean(replacementAtlasById.size),
      visual_evidence_gated_templates: Array.from(visualGatesById.keys()),
    },
    issue_count: issues.length,
    failed_issue_count: issues.filter((issue) => issue.severity === "fail").length,
    rule_summary: summarizeIssues(issues),
    issues,
  };
};

const materialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(draft.materials || {}).filter(([, value]) => Array.isArray(value)));

const ensureMaterialArray = (draft, key) => {
  draft.materials ||= {};
  if (!Array.isArray(draft.materials[key])) draft.materials[key] = [];
  return draft.materials[key];
};

const buildMaterialIndex = (draft = {}, index = new Map()) => {
  for (const [kind, list] of Object.entries(materialArrays(draft))) {
    for (const material of list) {
      if (material?.id) index.set(material.id, { kind, material });
      if (material?.draft && typeof material.draft === "object") buildMaterialIndex(material.draft, index);
    }
  }
  return index;
};

const collectDraftIdsForRemap = (draft = {}, map = new Map()) => {
  const add = (id) => {
    if (typeof id === "string" && id && !map.has(id)) map.set(id, randomUUID().toUpperCase());
  };

  add(draft.id);
  for (const list of Object.values(materialArrays(draft))) {
    for (const material of list) {
      add(material?.id);
      if (material?.draft && typeof material.draft === "object") collectDraftIdsForRemap(material.draft, map);
    }
  }
  for (const track of draft.tracks || []) {
    add(track?.id);
    for (const segment of track.segments || []) {
      add(segment?.id);
      for (const keyframe of segment?.common_keyframes || []) add(keyframe?.id);
    }
  }
  for (const list of Object.values(draft.keyframes || {})) {
    if (!Array.isArray(list)) continue;
    for (const item of list) add(item?.id);
  }
  return map;
};

const remapDraftStrings = (value, map) => {
  if (typeof value === "string") return map.get(value) || value;
  if (Array.isArray(value)) return value.map((item) => remapDraftStrings(item, map));
  if (!value || typeof value !== "object") return value;
  for (const [key, child] of Object.entries(value)) value[key] = remapDraftStrings(child, map);
  return value;
};

const parseTextPayload = (material = {}) => {
  const fallback = material.base_content || material.text || material.content || "";
  try {
    const parsed = JSON.parse(material.content || "{}");
    return {
      parsed,
      text: String(parsed.text ?? fallback ?? ""),
      isJson: true,
    };
  } catch {
    return {
      parsed: null,
      text: String(fallback ?? ""),
      isJson: false,
    };
  }
};

const resizeStyleRanges = (styles = [], oldText = "", newText = "") => {
  if (!Array.isArray(styles) || styles.length === 0) return styles;
  const oldLength = Math.max(1, String(oldText || "").length);
  const newLength = Math.max(0, String(newText || "").length);
  if (newLength === 0) return styles.map((style) => ({ ...style, range: [0, 0] }));

  const sorted = styles
    .map((style, index) => ({ style, index }))
    .sort((a, b) => {
      const aStart = Array.isArray(a.style.range) ? Number(a.style.range[0] || 0) : a.index;
      const bStart = Array.isArray(b.style.range) ? Number(b.style.range[0] || 0) : b.index;
      return aStart - bStart;
    });

  let cursor = 0;
  const resized = sorted.map(({ style, index }, sortedIndex) => {
    const range = Array.isArray(style.range) ? style.range : [0, oldLength];
    const sourceLength = Math.max(0, Number(range[1] || 0) - Number(range[0] || 0));
    const remainingStyles = sorted.length - sortedIndex;
    const remainingChars = newLength - cursor;
    let nextLength = sortedIndex === sorted.length - 1
      ? remainingChars
      : Math.round((sourceLength / oldLength) * newLength);
    if (newLength >= sorted.length) {
      nextLength = Math.max(1, Math.min(nextLength, remainingChars - (remainingStyles - 1)));
    } else {
      nextLength = Math.max(0, Math.min(nextLength, remainingChars));
    }
    const start = cursor;
    const end = Math.min(newLength, start + nextLength);
    cursor = end;
    return { index, style: { ...style, range: [start, end] } };
  });

  return resized.sort((a, b) => a.index - b.index).map((item) => item.style);
};

const updateWords = (words, replacement, durationUs = 0) => {
  if (!words || typeof words !== "object") return words;
  const clean = String(replacement || "").replace(/\s+/g, "");
  return {
    ...words,
    text: clean ? [clean] : [],
    start_time: clean ? [0] : [],
    end_time: clean ? [Math.max(1, Math.round(durationUs / 1000))] : [],
  };
};

const replaceTextMaterial = (material, replacement, durationUs = 0) => {
  const payload = parseTextPayload(material);
  const original = payload.text;
  if (payload.isJson) {
    const parsed = {
      ...payload.parsed,
      text: replacement,
    };
    if (Array.isArray(parsed.styles)) {
      parsed.styles = resizeStyleRanges(parsed.styles, original, replacement);
    }
    material.content = JSON.stringify(parsed);
  } else {
    material.content = replacement;
  }

  material.base_content = replacement;
  material.text = replacement;
  if ("recognize_text" in material) material.recognize_text = replacement;
  if ("translate_original_text" in material) material.translate_original_text = replacement;
  if ("ssml_content" in material) material.ssml_content = "";
  if ("current_words" in material) material.current_words = updateWords(material.current_words, replacement, durationUs);
  if ("words" in material) material.words = updateWords(material.words, replacement, durationUs);
  return { original, replacement };
};

const slotReplacementsForScene = (scene = {}) => {
  const replacements = new Map();
  for (const slot of scene.text_slot_plan || []) {
    if (!slot?.slot_id) continue;
    replacements.set(slot.slot_id, {
      text: String(slot.replacement_text || ""),
      reason: slot.reason || "planned_replacement",
      placeholderMarker: false,
    });
  }

  if (scene.placeholder_plan?.needed) {
    const candidates = [...(scene.text_slot_plan || [])]
      .filter((slot) => slot.reason !== "main_screen_text")
      .sort((a, b) => Number(b.safe_max_chars || 0) - Number(a.safe_max_chars || 0));
    const target = candidates.find((slot) => Number(slot.safe_max_chars || 0) >= 2) || candidates[0];
    if (target?.slot_id) {
      const capacity = Number(target.safe_max_chars || 0);
      const marker = target.preserve_line_breaks && capacity >= 4
        ? "\u5f85\u8865\n\u622a\u56fe"
        : capacity >= 3
          ? "\u5f85\u8865\u56fe"
          : "\u5f85\u8865";
      replacements.set(target.slot_id, {
        text: marker,
        reason: "visible_placeholder_marker",
        placeholderMarker: true,
      });
    }
  }

  return replacements;
};

const textSegmentsByMaterialId = (draft = {}) => {
  const byMaterialId = new Map();
  const bySegmentId = new Map();
  for (const track of draft.tracks || []) {
    if (track.type !== "text" || !Array.isArray(track.segments)) continue;
    for (const segment of track.segments) {
      if (segment?.material_id) byMaterialId.set(segment.material_id, segment);
      if (segment?.id) bySegmentId.set(segment.id, segment);
    }
  }
  return { byMaterialId, bySegmentId };
};

const findTextSegmentForSlot = ({ draft, slot, idMap }) => {
  const { byMaterialId, bySegmentId } = textSegmentsByMaterialId(draft);
  const segmentId = idMap.get(slot.segment_id) || slot.segment_id;
  const materialId = idMap.get(slot.material_id) || slot.material_id;
  return bySegmentId.get(segmentId) || byMaterialId.get(materialId) || null;
};

const segmentDurationForSlot = ({ draft, slot, idMap, fallbackDurationUs }) => {
  const segment = findTextSegmentForSlot({ draft, slot, idMap });
  return Math.max(1, Number(segment?.target_timerange?.duration || fallbackDurationUs || 0));
};

const replacePlannedTexts = ({ draft, template, scene, idMap, durationUs }) => {
  const replacementsBySlot = slotReplacementsForScene(scene);
  const materials = buildMaterialIndex(draft);
  const changes = [];
  let placeholderMarker = false;

  for (const slot of template.text_slots || []) {
    const planned = replacementsBySlot.get(slot.slot_id);
    if (!planned) continue;
    const remappedMaterialId = idMap.get(slot.material_id) || slot.material_id;
    const material = materials.get(remappedMaterialId)?.material;
    if (!material) {
      changes.push({
        ok: false,
        slot_id: slot.slot_id,
        original_material_id: slot.material_id,
        material_id: remappedMaterialId,
        reason: "text_material_not_found",
      });
      continue;
    }
    const slotDurationUs = segmentDurationForSlot({ draft, slot, idMap, fallbackDurationUs: durationUs });
    const change = replaceTextMaterial(material, planned.text, slotDurationUs);
    placeholderMarker ||= planned.placeholderMarker;
    changes.push({
      ok: true,
      slot_id: slot.slot_id,
      original_material_id: slot.material_id,
      material_id: remappedMaterialId,
      original_text: change.original,
      replacement_text: change.replacement,
      replacement_chars: visibleChars(change.replacement),
      target_duration_seconds: seconds(slotDurationUs),
      safe_max_chars: slot.replacement_policy?.safe_max_chars || slot.safe_max_chars || 0,
      reason: planned.reason,
      placeholder_marker: planned.placeholderMarker,
    });
  }

  return { changes, placeholderMarker };
};

const segmentRangeEnds = (draft = {}) => {
  const ranges = [];
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      const range = segment.target_timerange || {};
      ranges.push({
        start: Number(range.start || 0),
        duration: Number(range.duration || 0),
        end: Number(range.start || 0) + Number(range.duration || 0),
      });
    }
  }
  return ranges;
};

const sourceDurationForDraft = (draft = {}) => {
  const ranges = segmentRangeEnds(draft);
  if (!ranges.length) return Math.max(1, Number(draft.duration || 0));
  const minStart = Math.min(...ranges.map((range) => range.start));
  const maxEnd = Math.max(...ranges.map((range) => range.end));
  return Math.max(1, maxEnd - minStart, Number(draft.duration || 0));
};

const minStartForDraft = (draft = {}) => {
  const ranges = segmentRangeEnds(draft);
  return ranges.length ? Math.min(...ranges.map((range) => range.start)) : 0;
};

const scaleCommonKeyframes = (segment, scale) => {
  for (const keyframe of segment.common_keyframes || []) {
    if (typeof keyframe.time_offset === "number") keyframe.time_offset = Math.round(keyframe.time_offset * scale);
  }
};

const remappedSlotRangeKey = (slot = {}) => {
  const range = slot.target_timerange || {};
  return `${Number(range.start || 0)}:${Number(range.duration || 0)}`;
};

const plannedSlotById = (scene = {}) => {
  const map = new Map();
  for (const slot of scene.text_slot_plan || []) {
    if (slot?.slot_id) map.set(slot.slot_id, slot);
  }
  return map;
};

const plannedSlotOrderById = (scene = {}) => {
  const map = new Map();
  (scene.text_slot_plan || []).forEach((slot, index) => {
    if (slot?.slot_id) map.set(slot.slot_id, index);
  });
  return map;
};

const hasNumberLikeTiming = (scene = {}, activePlans = []) => {
  if (scene.message_pack?.number_value || scene.message_pack?.number_unit) return true;
  const text = activePlans.map((slot) => `${slot.reason || ""} ${slot.replacement_text || ""}`).join(" ");
  return /number|price|value|unit|digit|amount|percent|数字|价格|金额|单位/i.test(text);
};

const slotScaleScore = (slot = {}) => {
  const x = Math.abs(Number(slot.clip?.scale?.x || 1));
  const y = Math.abs(Number(slot.clip?.scale?.y || x || 1));
  return Math.sqrt(Math.max(0.01, x * y));
};

const textSlotsAreSameVisualLevel = (pairs = []) => {
  if (!pairs.length) return { ok: false, reason: "no_active_slots" };
  const blockedKinds = pairs
    .filter((pair) => /english_or_code/i.test(pair.slot?.slot_kind || ""))
    .map((pair) => pair.slot.slot_id);
  if (blockedKinds.length) {
    return {
      ok: false,
      reason: "english_or_code_slot_not_sequential_text",
      blocked_slots: blockedKinds,
    };
  }

  const scores = pairs.map((pair) => slotScaleScore(pair.slot)).filter((score) => Number.isFinite(score) && score > 0);
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const ratio = max > 0 ? min / max : 1;
  if (ratio < 0.65) {
    return {
      ok: false,
      reason: "mixed_text_slot_visual_levels",
      scale_ratio: Number(ratio.toFixed(3)),
      scale_scores: scores.map((score) => Number(score.toFixed(3))),
    };
  }

  return {
    ok: true,
    scale_ratio: Number(ratio.toFixed(3)),
    scale_scores: scores.map((score) => Number(score.toFixed(3))),
  };
};

const activeTextSlotPairs = ({ template, scene, draft, idMap }) => {
  const plans = plannedSlotById(scene);
  const planOrder = plannedSlotOrderById(scene);
  return (template.text_slots || [])
    .map((slot, originalIndex) => {
      const plan = plans.get(slot.slot_id);
      const text = String(plan?.replacement_text || "").trim();
      if (!plan || !text || plan.reason === "clear_unused_template_slot") return null;
      const segment = findTextSegmentForSlot({ draft, slot, idMap });
      if (!segment) return null;
      return { slot, plan, segment, originalIndex, planIndex: planOrder.get(slot.slot_id) ?? originalIndex };
    })
    .filter(Boolean);
};

const slotVisualOrder = (a, b) => {
  if (a.planIndex !== b.planIndex) return a.planIndex - b.planIndex;
  const aY = Number(a.slot?.clip?.transform?.y ?? 0);
  const bY = Number(b.slot?.clip?.transform?.y ?? 0);
  if (aY !== bY) return aY - bY;
  const aX = Number(a.slot?.clip?.transform?.x ?? 0);
  const bX = Number(b.slot?.clip?.transform?.x ?? 0);
  if (aX !== bX) return aX - bX;
  return a.originalIndex - b.originalIndex;
};

const applyTextSlotTiming = ({ draft, template, scene, idMap, sceneStartUs, sceneDurationUs, sourceDurationUs }) => {
  const activePairs = activeTextSlotPairs({ template, scene, draft, idMap });
  const activePlans = activePairs.map((item) => item.plan);

  if (activePairs.length === 1) {
    const pair = activePairs[0];
    pair.segment.target_timerange = {
      ...(pair.segment.target_timerange || {}),
      start: sceneStartUs,
      duration: sceneDurationUs,
    };
    if (pair.segment.source_timerange) {
      pair.segment.source_timerange = {
        ...pair.segment.source_timerange,
        start: Number(pair.segment.source_timerange.start || 0),
        duration: Math.max(Number(pair.segment.source_timerange.duration || 0), sceneDurationUs),
      };
    }
    return {
      strategy: "single_active_text_full_scene_hold",
      applied: true,
      active_slots: activePairs.length,
    };
  }

  if (activePairs.length < 1) {
    return {
      strategy: "single_or_no_active_text_slot",
      applied: false,
      active_slots: activePairs.length,
    };
  }

  const originalRangeKeys = new Set(activePairs.map((item) => remappedSlotRangeKey(item.slot)));
  if (originalRangeKeys.size > 1) {
    return {
      strategy: "source_proportional_slot_timing",
      applied: false,
      active_slots: activePairs.length,
      original_range_groups: originalRangeKeys.size,
    };
  }

  const visualLevel = textSlotsAreSameVisualLevel(activePairs);
  for (const pair of activePairs) {
    pair.segment.target_timerange = {
      ...(pair.segment.target_timerange || {}),
      start: sceneStartUs,
      duration: sceneDurationUs,
    };
    if (pair.segment.source_timerange) {
      pair.segment.source_timerange = {
        ...pair.segment.source_timerange,
        start: Number(pair.segment.source_timerange.start || 0),
        duration: Math.max(Number(pair.segment.source_timerange.duration || 0), sceneDurationUs),
      };
    }
  }
  return {
    strategy: hasNumberLikeTiming(scene, activePlans)
      ? "parallel_number_or_unit_full_scene_hold"
      : "parallel_original_simultaneous_full_scene_hold",
    applied: true,
    active_slots: activePairs.length,
    reason: "source_template_slots_start_together_preserve_parallel_relationship",
    visual_level: visualLevel,
  };
};

const retimeDraftTracks = ({ draft, sceneStartUs, sceneDurationUs }) => {
  const sourceDurationUs = sourceDurationForDraft(draft);
  const minStartUs = minStartForDraft(draft);
  const scale = sceneDurationUs / sourceDurationUs;
  const trackSummaries = [];

  for (const track of draft.tracks || []) {
    if (!Array.isArray(track.segments)) continue;
    for (const segment of track.segments) {
      const originalTarget = segment.target_timerange || { start: 0, duration: sourceDurationUs };
      const localStartUs = Number(originalTarget.start || 0) - minStartUs;
      const scaledStartUs = Math.max(0, Math.round(localStartUs * scale));
      const newStartUs = sceneStartUs + scaledStartUs;
      let newDurationUs;
      if (track.type === "audio") {
        newDurationUs = Math.min(
          Number(originalTarget.duration || sourceDurationUs),
          Math.max(1, sceneDurationUs - scaledStartUs),
        );
      } else {
        newDurationUs = Math.max(1, Math.round(Number(originalTarget.duration || sourceDurationUs) * scale));
      }

      segment.target_timerange = {
        start: newStartUs,
        duration: newDurationUs,
      };
      if (segment.source_timerange) {
        segment.source_timerange = {
          ...segment.source_timerange,
          start: Number(segment.source_timerange.start || 0),
          duration: track.type === "audio"
            ? Math.min(Number(segment.source_timerange.duration || newDurationUs), newDurationUs)
            : Number(segment.source_timerange.duration || newDurationUs),
        };
      }
      if ("is_loop" in segment) segment.is_loop = false;
      if ("loop" in segment) segment.loop = false;
      if (track.type !== "audio") scaleCommonKeyframes(segment, scale);
    }
    trackSummaries.push({
      type: track.type || "unknown",
      segments: track.segments.length,
    });
  }

  draft.duration = sceneDurationUs;
  return {
    source_duration_us: sourceDurationUs,
    target_duration_us: sceneDurationUs,
    scale: Number(scale.toFixed(6)),
    tracks: trackSummaries,
  };
};

const mergeKeyframes = (target, source) => {
  target.keyframes ||= {};
  for (const [key, list] of Object.entries(source.keyframes || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    if (!Array.isArray(target.keyframes[key])) target.keyframes[key] = [];
    target.keyframes[key].push(...list);
  }
  if (Array.isArray(source.keyframe_graph_list) && source.keyframe_graph_list.length) {
    target.keyframe_graph_list ||= [];
    target.keyframe_graph_list.push(...source.keyframe_graph_list);
  }
};

const appendDraftIntoOutput = (output, source) => {
  output.materials ||= {};
  for (const [key, list] of Object.entries(materialArrays(source))) {
    if (!list.length) continue;
    ensureMaterialArray(output, key).push(...list);
  }
  output.tracks ||= [];
  for (const track of source.tracks || []) {
    if (Array.isArray(track.segments) && track.segments.length > 0) output.tracks.push(track);
  }
  mergeKeyframes(output, source);
};

const collectEffectIds = (draft = {}, ids = new Set()) => {
  for (const effect of draft.materials?.effects || []) {
    if (effect?.id) ids.add(effect.id);
  }
  for (const nested of draft.materials?.drafts || []) {
    if (nested?.draft && typeof nested.draft === "object") collectEffectIds(nested.draft, ids);
  }
  return ids;
};

const stripExportUnsafeEffects = (draft = {}) => {
  const effectIds = collectEffectIds(draft);
  const summary = {
    removed_effect_materials: 0,
    removed_effect_segment_refs: 0,
    removed_effect_segments: 0,
  };
  if (effectIds.size === 0) return summary;

  const stripDraft = (target = {}) => {
    if (Array.isArray(target.materials?.effects)) {
      summary.removed_effect_materials += target.materials.effects.length;
      target.materials.effects = [];
    }

    for (const track of target.tracks || []) {
      if (!Array.isArray(track.segments)) continue;
      const kept = [];
      for (const segment of track.segments) {
        if (effectIds.has(segment?.material_id)) {
          summary.removed_effect_segments += 1;
          continue;
        }
        for (const key of ["extra_material_refs", "keyframe_refs"]) {
          if (!Array.isArray(segment[key])) continue;
          const before = segment[key].length;
          segment[key] = segment[key].filter((ref) => !effectIds.has(ref));
          summary.removed_effect_segment_refs += before - segment[key].length;
        }
        kept.push(segment);
      }
      track.segments = kept;
    }

    for (const nested of target.materials?.drafts || []) {
      if (nested?.draft && typeof nested.draft === "object") stripDraft(nested.draft);
    }
  };

  stripDraft(draft);
  return summary;
};

const videoTrackSkeleton = (baseDraft = {}) => {
  const source = (baseDraft.tracks || []).find((track) => track?.type === "video");
  if (source) {
    return {
      ...deepClone(source),
      id: randomUUID().toUpperCase(),
      segments: [],
    };
  }
  return {
    attribute: 0,
    flag: 0,
    id: randomUUID().toUpperCase(),
    is_default_name: true,
    name: "video",
    segments: [],
    type: "video",
  };
};

const makeEmptyOutputDraft = (baseDraft, draftName, durationUs) => {
  const output = deepClone(baseDraft);
  output.id = randomUUID().toUpperCase();
  output.name = draftName;
  output.duration = durationUs;
  output.create_time = Math.floor(Date.now() / 1000);
  output.update_time = Math.floor(Date.now() / 1000);
  output.canvas_config = {
    ...(output.canvas_config || {}),
    width: 1920,
    height: 1080,
    ratio: "16:9",
  };
  output.tracks = [videoTrackSkeleton(baseDraft)];
  output.materials = Object.fromEntries(Object.keys(output.materials || {}).map((key) => [key, []]));
  output.keyframes = Object.fromEntries(Object.keys(output.keyframes || {}).map((key) => [key, []]));
  output.keyframe_graph_list = [];
  return output;
};

const listAuxiliaryEntries = async (sourceDir) => {
  const entries = await readdir(sourceDir, { withFileTypes: true });
  return entries.filter((entry) => {
    if (entry.name.startsWith(".") || entry.name === "draft_content.json" || entry.name === "draft_meta_info.json") return false;
    if (entry.name === "template-2.tmp" || entry.name === "template.tmp") return false;
    return true;
  });
};

const mergeAuxiliaryFiles = async ({ sourceDir, targetDir }) => {
  const copied = [];
  const conflicts = [];
  for (const entry of await listAuxiliaryEntries(sourceDir)) {
    const sourcePath = join(sourceDir, entry.name);
    const targetPath = join(targetDir, entry.name);
    if (!existsSync(targetPath)) {
      await cp(sourcePath, targetPath, { recursive: true, force: false });
      copied.push(entry.name);
      continue;
    }
    try {
      const sourceInfo = await stat(sourcePath);
      const targetInfo = await stat(targetPath);
      if (sourceInfo.isFile() && targetInfo.isFile() && sourceInfo.size !== targetInfo.size) {
        conflicts.push(entry.name);
      }
    } catch {
      conflicts.push(entry.name);
    }
  }
  return { copied, conflicts };
};

const addVoiceTrack = async ({ outputDraft, draftRoot, voiceAudioPath, sourceStartUs, targetDurationUs, fullDurationUs }) => {
  if (!existsSync(voiceAudioPath)) {
    return { ok: false, reason: "voice_audio_missing", voice_audio_path: voiceAudioPath };
  }
  const resourcesDir = join(draftRoot, "Resources");
  await mkdir(resourcesDir, { recursive: true });
  const voiceTarget = join(resourcesDir, "voiceover.mp3");
  await copyFile(voiceAudioPath, voiceTarget);

  const speed = {
    curve_speed: null,
    id: randomUUID().toUpperCase(),
    mode: 0,
    speed: 1,
    type: "speed",
  };
  const beat = {
    ai_beats: {
      beat_speed_infos: [],
      beats_path: "",
      beats_url: "",
      melody_path: "",
      melody_percents: [0],
      melody_url: "",
    },
    enable_ai_beats: false,
    gear: 404,
    gear_count: 0,
    id: randomUUID().toUpperCase(),
    mode: 404,
    type: "beats",
    user_beats: [],
    user_delete_ai_beats: null,
  };
  const soundChannel = {
    audio_channel_mapping: 0,
    id: randomUUID().toUpperCase(),
    is_config_open: false,
    type: "none",
  };
  const vocalSeparation = {
    choice: 0,
    id: randomUUID().toUpperCase(),
    production_path: "",
    time_range: null,
    type: "vocal_separation",
  };
  ensureMaterialArray(outputDraft, "speeds").push(speed);
  ensureMaterialArray(outputDraft, "beats").push(beat);
  ensureMaterialArray(outputDraft, "sound_channel_mappings").push(soundChannel);
  ensureMaterialArray(outputDraft, "vocal_separations").push(vocalSeparation);

  const audioMaterial = {
    app_id: 1775,
    category_id: "",
    category_name: "",
    check_flag: 1,
    duration: fullDurationUs,
    effect_id: "",
    formula_id: "",
    id: "",
    intensifies_path: "",
    is_ai_clone_tone: false,
    is_text_edit_overdub: false,
    is_ugc: false,
    local_material_id: "",
    music_id: "",
    name: "",
    path: "",
    query: "",
    request_id: "",
    resource_id: "",
    search_id: "",
    source_from: "",
    source_platform: 1,
    team_id: "",
    text_id: "",
    tone_category_id: "",
    tone_category_name: "",
    tone_effect_id: "",
    tone_effect_name: "",
    tone_platform: "",
    tone_second_category_id: "",
    tone_second_category_name: "",
    tone_speaker: "",
    tone_type: "",
    type: "music",
    video_id: "",
    wave_points: [],
  };
  audioMaterial.id = randomUUID().toUpperCase();
  audioMaterial.name = "voiceover_agent_storyboard";
  audioMaterial.path = toJianyingPath(voiceTarget);
  audioMaterial.duration = fullDurationUs;
  ensureMaterialArray(outputDraft, "audios").push(audioMaterial);

  const voiceSegment = {
    caption_info: null,
    cartoon: false,
    clip: null,
    common_keyframes: [],
    enable_adjust: false,
    enable_color_correct_adjust: false,
    enable_color_curves: true,
    enable_color_match_adjust: false,
    enable_color_wheels: true,
    enable_lut: false,
    enable_smart_color_adjust: false,
    extra_material_refs: [speed.id, beat.id, soundChannel.id, vocalSeparation.id],
    group_id: "",
    hdr_settings: null,
    id: randomUUID().toUpperCase(),
    intensifies_audio: false,
    is_placeholder: false,
    is_tone_modify: false,
    keyframe_refs: [],
    last_nonzero_volume: 1,
    material_id: audioMaterial.id,
    render_index: 0,
    responsive_layout: {
      enable: false,
      horizontal_pos_layout: 0,
      size_layout: 0,
      target_follow: "",
      vertical_pos_layout: 0,
    },
    reverse: false,
    source_timerange: { start: sourceStartUs, duration: targetDurationUs },
    speed: 1,
    target_timerange: { start: 0, duration: targetDurationUs },
    template_id: "",
    template_scene: "default",
    track_attribute: 0,
    track_render_index: 0,
    uniform_scale: null,
    visible: true,
    volume: 1,
  };

  outputDraft.tracks.unshift({
    attribute: 0,
    flag: 0,
    id: randomUUID().toUpperCase(),
    is_default_name: true,
    name: "voiceover",
    segments: [voiceSegment],
    type: "audio",
  });

  return {
    ok: true,
    voice_audio_path: voiceAudioPath,
    copied_to: voiceTarget,
    material_id: audioMaterial.id,
    material_type: audioMaterial.type,
    material_path: audioMaterial.path,
    material_path_exists: existsSync(voiceTarget),
    material_effect_id: audioMaterial.effect_id,
    segment_id: voiceSegment.id,
    source_start_us: sourceStartUs,
    target_duration_us: targetDurationUs,
    extra_refs: voiceSegment.extra_material_refs,
  };
};

const collectMaterialIds = (draft = {}, ids = new Set()) => {
  for (const list of Object.values(materialArrays(draft))) {
    for (const material of list) {
      if (material?.id) ids.add(material.id);
      if (material?.draft && typeof material.draft === "object") collectMaterialIds(material.draft, ids);
    }
  }
  return ids;
};

const collectSegmentRefs = (draft = {}, refs = []) => {
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      if (segment?.material_id) refs.push(segment.material_id);
      for (const ref of segment?.extra_material_refs || []) refs.push(ref);
      for (const ref of segment?.keyframe_refs || []) refs.push(ref);
    }
  }
  for (const nested of draft.materials?.drafts || []) {
    if (nested?.draft && typeof nested.draft === "object") collectSegmentRefs(nested.draft, refs);
  }
  return refs;
};

const collectSegments = (draft = {}) => {
  const segments = [];
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) segments.push({ track, segment });
  }
  return segments;
};

const segmentStartUs = (segment = {}) => Number(segment.target_timerange?.start || 0);
const segmentEndUs = (segment = {}) => segmentStartUs(segment) + Number(segment.target_timerange?.duration || 0);
const segmentsOverlap = (a = {}, b = {}) => segmentStartUs(a) < segmentEndUs(b) && segmentStartUs(b) < segmentEndUs(a);

const trackCanAcceptSegment = (track = {}, segment = {}) =>
  (track.segments || []).every((existing) => !segmentsOverlap(existing, segment));

const compactDraftTracks = (draft = {}) => {
  const preserved = [];
  const compactable = [];
  for (const track of draft.tracks || []) {
    if (!Array.isArray(track.segments) || track.segments.length === 0) {
      if ((track.type || "") === "video") preserved.push(track);
      continue;
    }
    if (track.name === "voiceover") {
      preserved.push(track);
      continue;
    }
    compactable.push(track);
  }

  const lanesByType = new Map();
  for (const track of compactable.sort((a, b) => segmentStartUs(a.segments[0]) - segmentStartUs(b.segments[0]))) {
    const type = track.type || "unknown";
    if (!lanesByType.has(type)) lanesByType.set(type, []);
    const lanes = lanesByType.get(type);
    for (const segment of track.segments || []) {
      let lane = lanes.find((candidate) => trackCanAcceptSegment(candidate, segment));
      if (!lane) {
        lane = {
          ...deepClone(track),
          id: randomUUID().toUpperCase(),
          segments: [],
        };
        lanes.push(lane);
      }
      lane.segments.push(segment);
    }
  }

  const compacted = [];
  for (const lane of lanesByType.values()) {
    for (const track of lane) {
      track.segments.sort((a, b) => segmentStartUs(a) - segmentStartUs(b));
      compacted.push(track);
    }
  }
  draft.tracks = [...preserved, ...compacted];
  return draft;
};

const countTracksByType = (draft = {}) => {
  const counts = {};
  for (const track of draft.tracks || []) {
    const key = track.type || "unknown";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const templateEffectCount = (template = {}) =>
  Number(template.material_counts?.effects || 0) +
  Number(template.material_counts?.video_effects || 0) +
  Number(template.material_counts?.audio_effects || 0);

const localPlaceholderPath = (draftRoot, value) => {
  const text = String(value || "");
  const marker = text.match(/^##_draftpath_placeholder_[^#]+_##\/(.+)$/);
  if (!marker) return "";
  return join(draftRoot, marker[1].replace(/\//g, "\\"));
};

const collectMissingLocalPaths = (draft, draftRoot) => {
  const missing = [];
  const walk = (value) => {
    if (typeof value === "string") {
      const local = localPlaceholderPath(draftRoot, value);
      if (local && !existsSync(local)) missing.push(local);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== "object") return;
    Object.values(value).forEach(walk);
  };
  walk(draft);
  return [...new Set(missing)];
};

const validateOutputDraft = ({ draft, draftRoot, sceneResults, voiceResult, expectedDurationUs }) => {
  const materialIds = collectMaterialIds(draft);
  const refs = collectSegmentRefs(draft);
  const missingRefs = refs.filter((id) => id && !materialIds.has(id));
  const segments = collectSegments(draft);
  const maxEnd = Math.max(
    0,
    ...segments.map(({ segment }) => Number(segment.target_timerange?.start || 0) + Number(segment.target_timerange?.duration || 0)),
  );
  const loops = segments
    .filter(({ segment }) => segment.is_loop === true || segment.loop === true)
    .map(({ track, segment }) => ({ track_type: track.type || "", segment_id: segment.id || "" }));
  const trackTypes = {};
  for (const { track } of segments) trackTypes[track.type || "unknown"] = (trackTypes[track.type || "unknown"] || 0) + 1;
  const trackCountByType = countTracksByType(draft);
  const missingLocalPaths = collectMissingLocalPaths(draft, draftRoot);
  const voicePath = String(voiceResult.material_path || "");
  const voicePathExists = Boolean(voiceResult.material_path_exists);
  const voiceLooksLocal = Boolean(voicePath) && !/[\\/]Cache[\\/]music[\\/]/i.test(voicePath);
  const voiceMaterialUsable = voiceResult.ok
    && voiceResult.material_type === "music"
    && voiceResult.material_effect_id === ""
    && voicePathExists
    && voiceLooksLocal;
  const exportSafety = sceneResults.reduce((total, scene) => {
    const safety = scene.export_safety || {};
    return {
      removed_effect_materials: total.removed_effect_materials + Number(safety.removed_effect_materials || 0),
      removed_effect_segment_refs: total.removed_effect_segment_refs + Number(safety.removed_effect_segment_refs || 0),
      removed_effect_segments: total.removed_effect_segments + Number(safety.removed_effect_segments || 0),
    };
  }, {
    removed_effect_materials: 0,
    removed_effect_segment_refs: 0,
    removed_effect_segments: 0,
  });
  const remainingEffectMaterials = Array.isArray(draft.materials?.effects) ? draft.materials.effects.length : 0;
  const hasVideoTrack = (draft.tracks || []).some((track) => track?.type === "video");

  return {
    ok: missingRefs.length === 0
      && loops.length === 0
      && missingLocalPaths.length === 0
      && voiceMaterialUsable
      && remainingEffectMaterials === 0
      && hasVideoTrack
      && Math.abs(maxEnd - expectedDurationUs) <= 1_000,
    duration_us: draft.duration,
    expected_duration_us: expectedDurationUs,
    timeline_max_end_us: maxEnd,
    duration_seconds: seconds(draft.duration),
    canvas: {
      width: draft.canvas_config?.width || 0,
      height: draft.canvas_config?.height || 0,
      ratio: draft.canvas_config?.ratio || "",
    },
    scene_count: sceneResults.length,
    placeholders: sceneResults.filter((scene) => scene.placeholder_needed).length,
    placeholder_markers: sceneResults.filter((scene) => scene.placeholder_visible_marker).length,
    manual_review_scenes: sceneResults.filter((scene) => scene.requires_manual_review).length,
    extend_hold_scenes: sceneResults.filter((scene) => scene.duration_action === "extend_hold").length,
    track_types: trackTypes,
    track_count: (draft.tracks || []).length,
    track_count_by_type: trackCountByType,
    has_video_track: hasVideoTrack,
    material_ref_count: refs.length,
    missing_material_refs: [...new Set(missingRefs)],
    missing_local_paths: missingLocalPaths,
    export_safety: {
      ...exportSafety,
      remaining_effect_materials: remainingEffectMaterials,
    },
    loops,
    voice: {
      ...voiceResult,
      material_path_exists: voicePathExists,
      material_path_is_local: voiceLooksLocal,
      material_usable_for_voiceover: voiceMaterialUsable,
    },
  };
};

const updateDraftMeta = async ({ draftRoot, draftName, durationUs }) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const meta = await readJson(metaPath, {});
  const nowUs = Date.now() * 1000;
  const updated = {
    ...meta,
    cloud_draft_cover: false,
    cloud_draft_sync: false,
    draft_cover: existsSync(join(draftRoot, "draft_cover.jpg")) ? "draft_cover.jpg" : meta.draft_cover || "",
    draft_fold_path: toJianyingPath(draftRoot),
    draft_id: randomUUID().toUpperCase(),
    draft_materials: Array.isArray(meta.draft_materials) && meta.draft_materials.length ? meta.draft_materials : defaultDraftMaterialsIndex(),
    draft_materials_copied_info: Array.isArray(meta.draft_materials_copied_info) ? meta.draft_materials_copied_info : [],
    draft_name: draftName,
    draft_need_rename_folder: false,
    draft_root_path: toJianyingPath(dirname(draftRoot)),
    draft_removable_storage_device: `${resolve(draftRoot).slice(0, 2)}`,
    tm_draft_create: nowUs,
    tm_draft_modified: nowUs,
    tm_draft_removed: 0,
    tm_duration: durationUs,
  };
  await writeJson(metaPath, updated);
  return updated;
};

const updateMaterialSize = async (draftRoot) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const contentPath = join(draftRoot, "draft_content.json");
  const meta = await readJson(metaPath, {});
  const info = await stat(contentPath);
  meta.draft_timeline_materials_size_ = info.size;
  await writeJson(metaPath, meta);
  return info.size;
};

const maybeWriteContentMirror = async (draftRoot, draft) => {
  for (const name of ["template-2.tmp"]) {
    const file = join(draftRoot, name);
    if (existsSync(file)) await writeJson(file, draft);
  }
};

const main = async () => {
  const storyboardPath = resolve(firstPositional() || readOption("storyboard", DEFAULT_STORYBOARD_PATH));
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const slotAdjustmentRulesOption = readOption("template-slot-adjustment-rules", "");
  const slotAdjustmentRulesPath = hasFlag("disable-template-slot-adjustment-rules")
    ? ""
    : (slotAdjustmentRulesOption || existsSync(DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES))
      ? resolve(slotAdjustmentRulesOption || DEFAULT_TEMPLATE_SLOT_ADJUSTMENT_RULES)
      : "";
  const visualEvidenceGatesOption = readOption("template-visual-evidence-gates", "");
  const visualEvidenceGatesPath = hasFlag("disable-template-visual-evidence-gates")
    ? ""
    : (visualEvidenceGatesOption || existsSync(DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES))
      ? resolve(visualEvidenceGatesOption || DEFAULT_TEMPLATE_VISUAL_EVIDENCE_GATES)
      : "";
  const replacementVisualAtlasOption = readOption("template-replacement-visual-atlas", "");
  const replacementVisualAtlasPath = hasFlag("disable-template-replacement-visual-atlas")
    ? ""
    : (replacementVisualAtlasOption || existsSync(DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS))
      ? resolve(replacementVisualAtlasOption || DEFAULT_TEMPLATE_REPLACEMENT_VISUAL_ATLAS)
      : "";
  const requestedVoiceAudioPath = readOption("voice-audio", "");
  const limit = Math.max(1, Number(readOption("limit", "8")) || 8);
  const startIndex = Math.max(0, Number(readOption("start-index", "0")) || 0);
  const markPlaceholders = normalizeBoolOption(readOption("mark-placeholders", "false"), false);

  const storyboard = await readJson(storyboardPath, null);
  if (!storyboard?.scenes?.length) throw new Error(`Invalid planner storyboard: ${storyboardPath}`);
  const catalog = await readJson(catalogPath, null);
  if (!catalog?.templates?.length) throw new Error(`Invalid template catalog: ${catalogPath}`);
  const rewriteRoot = storyboard.source_rewrite_root ? resolve(storyboard.source_rewrite_root) : "";
  if (!rewriteRoot) throw new Error(`Storyboard is missing source_rewrite_root: ${storyboardPath}`);
  const ttsTimelinePath = storyboard.tts_timeline_path ? resolve(storyboard.tts_timeline_path) : "";
  if (!ttsTimelinePath) throw new Error(`Storyboard is missing tts_timeline_path: ${storyboardPath}`);
  const ttsTimeline = await readJson(ttsTimelinePath, null);
  if (!ttsTimeline) throw new Error(`Invalid TTS timeline: ${ttsTimelinePath}`);
  const scriptContract = await validateScriptTimelineContract({
    rewriteRoot,
    timeline: ttsTimeline,
    timelinePath: ttsTimelinePath,
  });
  if (!scriptContract.ok && !hasFlag("allow-tts-script-mismatch")) {
    throw new Error(formatScriptTimelineContractError(scriptContract));
  }
  const voiceAudioPath = requestedVoiceAudioPath
    ? resolve(requestedVoiceAudioPath)
    : scriptContract.voice_audio_path;
  if (!voiceAudioPath) {
    throw new Error(`Storyboard TTS timeline has no voice_audio path: ${ttsTimelinePath}`);
  }

  const scenes = storyboard.scenes.slice(startIndex, startIndex + limit);
  if (!markPlaceholders) {
    for (const scene of scenes) scene.placeholder_plan = { ...(scene.placeholder_plan || {}), needed: false };
  }
  if (!scenes.length) throw new Error(`No scenes selected from ${storyboardPath}`);

  const slotAdjustmentRules = slotAdjustmentRulesPath && existsSync(slotAdjustmentRulesPath)
    ? await readJson(slotAdjustmentRulesPath, { templates: [] })
    : { templates: [] };
  const visualEvidenceGates = visualEvidenceGatesPath && existsSync(visualEvidenceGatesPath)
    ? await readJson(visualEvidenceGatesPath, { templates: [] })
    : { templates: [] };
  const replacementVisualAtlas = replacementVisualAtlasPath && existsSync(replacementVisualAtlasPath)
    ? await readJson(replacementVisualAtlasPath, { templates: [] })
    : { templates: [] };
  const writerPreflight = buildWriterVisualPreflight({
    storyboard,
    storyboardPath,
    selectedScenes: scenes,
    slotAdjustmentRules,
    slotAdjustmentRulesPath,
    visualEvidenceGates,
    visualEvidenceGatesPath,
    replacementVisualAtlas,
    replacementVisualAtlasPath,
  });
  const writerPreflightPath = resolve(
    readOption("writer-preflight-output", join(dirname(storyboardPath), "draft_writer_visual_preflight.json")),
  );
  await writeJson(writerPreflightPath, writerPreflight);
  if (hasFlag("preflight-only")) {
    console.log(JSON.stringify({
      ok: writerPreflight.ok,
      preflight: writerPreflightPath,
      selected_scene_count: writerPreflight.selected_scene_count,
      failed_issue_count: writerPreflight.failed_issue_count,
      rule_summary: writerPreflight.rule_summary,
    }, null, 2));
    if (!writerPreflight.ok && !hasFlag("allow-fail")) process.exitCode = 1;
    return;
  }
  if (!writerPreflight.ok && !hasFlag("allow-visual-evidence-preflight-fail")) {
    throw new Error(
      `Draft writer visual preflight failed (${writerPreflight.failed_issue_count} failures): ${writerPreflightPath}. ` +
      "Fix planner/template visual evidence, or pass --allow-visual-evidence-preflight-fail for explicit debug only.",
    );
  }

  const templateById = new Map(catalog.templates.map((template) => [template.id, template]));
  const templates = scenes.map((scene) => templateById.get(scene.template_id));
  const missingTemplates = scenes.filter((scene, index) => !templates[index]).map((scene) => scene.template_id);
  if (missingTemplates.length) throw new Error(`Templates not found in catalog: ${[...new Set(missingTemplates)].join(", ")}`);
  const effectTemplates = templates
    .filter((template) => template && templateEffectCount(template) > 0)
    .map((template) => `${template.id}(${templateEffectCount(template)})`);
  if (effectTemplates.length && !hasFlag("allow-jianying-effect-templates")) {
    throw new Error(
      `Refusing to generate Jianying 5.9 export-unsafe effect template(s): ${[...new Set(effectTemplates)].join(", ")}. ` +
      "Regenerate the storyboard without effect-bearing templates, or pass --allow-jianying-effect-templates for explicit debug only.",
    );
  }

  const outputRoot = resolve(readOption("output-root", catalog.template_root || dirname(templates[0].folder_path)));
  const draftName = readOption("name", `agent_storyboard_sample_${stamp()}`);
  const draftRoot = join(outputRoot, draftName);
  if (existsSync(draftRoot)) throw new Error(`Target draft already exists: ${draftRoot}`);

  const firstTemplate = templates[0];
  await cp(firstTemplate.folder_path, draftRoot, {
    recursive: true,
    force: false,
    filter: (src) => !/[\\/]\\.locked$/.test(src) && !/[\\/]\\.DS_Store$/.test(src),
  });

  const baseDraft = await readJson(join(firstTemplate.folder_path, "draft_content.json"), null);
  if (!baseDraft) throw new Error(`First template draft is unreadable: ${firstTemplate.folder_path}`);

  const sceneDurationsUs = scenes.map((scene) => alignToFrameUs(toUs(scene.duration || scene.timing_policy?.target_duration || 0)));
  const totalDurationUs = sceneDurationsUs.reduce((sum, duration) => sum + duration, 0);
  const fullVoiceDurationUs = alignToFrameUs(toUs(storyboard.total_duration || scenes.at(-1).end || seconds(totalDurationUs)));
  const voiceSourceStartUs = alignToFrameUs(toUs(scenes[0].start || 0));
  const outputDraft = makeEmptyOutputDraft(baseDraft, draftName, totalDurationUs);

  const sceneResults = [];
  let cursorUs = 0;
  for (const [index, scene] of scenes.entries()) {
    const template = templates[index];
    const templateDraft = await readJson(template.draft_content_path || join(template.folder_path, "draft_content.json"), null);
    if (!templateDraft) throw new Error(`Template draft unreadable: ${template.folder_path}`);
    const aux = index === 0 ? { copied: [], conflicts: [] } : await mergeAuxiliaryFiles({ sourceDir: template.folder_path, targetDir: draftRoot });
    const clonedDraft = deepClone(templateDraft);
    const idMap = collectDraftIdsForRemap(clonedDraft);
    remapDraftStrings(clonedDraft, idMap);
    const exportSafety = stripExportUnsafeEffects(clonedDraft);
    const sceneDurationUs = sceneDurationsUs[index];
    const timing = retimeDraftTracks({
      draft: clonedDraft,
      sceneStartUs: cursorUs,
      sceneDurationUs,
    });
    const textSlotTiming = applyTextSlotTiming({
      draft: clonedDraft,
      template,
      scene,
      idMap,
      sceneStartUs: cursorUs,
      sceneDurationUs,
      sourceDurationUs: timing.source_duration_us,
    });
    const text = replacePlannedTexts({
      draft: clonedDraft,
      template,
      scene,
      idMap,
      durationUs: sceneDurationUs,
    });
    appendDraftIntoOutput(outputDraft, clonedDraft);
    sceneResults.push({
      scene_id: scene.scene_id,
      source_segment_id: scene.source_segment_id || "",
      template_id: scene.template_id,
      template_name: scene.template_name || template.name,
      template_tier: scene.template_tier || template.auto_use_level,
      target_start_us: cursorUs,
      target_duration_us: sceneDurationUs,
      target_start_seconds: seconds(cursorUs),
      target_duration_seconds: seconds(sceneDurationUs),
      planner_start_seconds: scene.start,
      planner_duration_seconds: scene.duration,
      duration_action: scene.timing_policy?.duration_action || "",
      placeholder_needed: Boolean(scene.placeholder_plan?.needed),
      placeholder_label: scene.placeholder_plan?.label || "",
      placeholder_visible_marker: text.placeholderMarker,
      requires_manual_review: Boolean(scene.requires_manual_review),
      timing,
      text_slot_timing: textSlotTiming,
      text_replacements: text.changes,
      export_safety: exportSafety,
      auxiliary_files: aux,
    });
    cursorUs += sceneDurationUs;
  }

  outputDraft.duration = totalDurationUs;
  const voice = await addVoiceTrack({
    outputDraft,
    draftRoot,
    voiceAudioPath,
    sourceStartUs: voiceSourceStartUs,
    targetDurationUs: totalDurationUs,
    fullDurationUs: fullVoiceDurationUs,
  });
  compactDraftTracks(outputDraft);

  const draftPath = join(draftRoot, "draft_content.json");
  await writeJson(draftPath, outputDraft);
  await maybeWriteContentMirror(draftRoot, outputDraft);
  const meta = await updateDraftMeta({ draftRoot, draftName, durationUs: totalDurationUs });
  await updateMaterialSize(draftRoot);

  const validation = validateOutputDraft({
    draft: outputDraft,
    draftRoot,
    sceneResults,
    voiceResult: voice,
    expectedDurationUs: totalDurationUs,
  });
  const manifest = {
    ok: validation.ok,
    generated_at: new Date().toISOString(),
    draft_name: draftName,
    draft_root: draftRoot,
    draft_id: meta.draft_id,
    storyboard_path: storyboardPath,
    catalog_path: catalogPath,
    writer_visual_preflight_path: writerPreflightPath,
    writer_visual_preflight: writerPreflight,
    voice_audio_path: voiceAudioPath,
    script_tts_contract: scriptContract,
    source_scene_range: {
      start_index: startIndex,
      limit,
      selected: scenes.length,
      first_scene_id: scenes[0].scene_id,
      last_scene_id: scenes.at(-1).scene_id,
    },
    policy: {
      preserve_template_layout: true,
      text_replacement_scope: "planned_text_slots_only",
      visual_timing: "scale_source_template_timing_to_scene_duration",
      text_slot_timing_policy: "preserve_source_slot_time_relationships_never_sequence_originally_simultaneous_slots",
      template_audio_policy: "keep_template_sfx_materials_and_do_not_stretch_audio_duration",
      export_safety_policy: "strip_text_effect_materials_from_generated_drafts_for_jianying_5_9_export_stability",
      jianying_5_9_export_policy: "preserve_or_add_empty_video_track_for_export_dialog_stability",
      voice_audio_policy: "insert_one_full_length_voiceover_track",
      loop_policy: "never_loop_template_segments",
      track_policy: "compact_non_overlapping_same_type_tracks",
      placeholder_policy: markPlaceholders ? "mark_inside_existing_text_slot_when_possible" : "manifest_only",
      frame_alignment: "30fps",
      visual_evidence_preflight: "require_storyboard_ok_slot_adjustment_evidence_and_visual_evidence_gates_before_writing_draft",
    },
    duration_us: totalDurationUs,
    duration_seconds: seconds(totalDurationUs),
    scenes: sceneResults,
    validation,
    manual_check: {
      status: "pending_jianying_open",
      check: "Open the generated draft in Jianying and verify it appears, does not crash, voice plays, template layouts match the source templates, and placeholder markers are visible where expected.",
    },
  };

  await writeJson(join(draftRoot, "agent_storyboard_draft_manifest.json"), manifest);
  await writeJson(join(draftRoot, "agent_storyboard_draft_validation.json"), validation);

  console.log(JSON.stringify({
    ok: validation.ok,
    draft_name: draftName,
    draft_root: draftRoot,
    duration_seconds: seconds(totalDurationUs),
    scene_count: sceneResults.length,
    placeholders: validation.placeholders,
    placeholder_markers: validation.placeholder_markers,
    extend_hold_scenes: validation.extend_hold_scenes,
    missing_material_refs: validation.missing_material_refs.length,
    missing_local_paths: validation.missing_local_paths.length,
    loops: validation.loops.length,
    export_safety: validation.export_safety,
    voice_ok: voice.ok,
    manual_check: manifest.manual_check.status,
    manifest: join(draftRoot, "agent_storyboard_draft_manifest.json"),
    validation: join(draftRoot, "agent_storyboard_draft_validation.json"),
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
