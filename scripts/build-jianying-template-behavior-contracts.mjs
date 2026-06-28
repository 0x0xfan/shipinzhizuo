import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DEFAULT_CATALOG_PATH = resolve("jianying_template_catalog.json");
const DEFAULT_BIGTEXT_CONTRACTS_PATH = resolve("jianying_bigtext_contracts.json");
const DEFAULT_STABILITY_PATH = resolve("jianying_template_stability.json");
const DEFAULT_OUTPUT_PATH = resolve("jianying_template_behavior_contracts.json");
const DEFAULT_REPORT_PATH = resolve(
  "..",
  "docs",
  "libraries",
  `模板行为契约表_${new Date().toISOString().slice(0, 10)}.md`,
);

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

const safeNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const seconds = (microseconds) => Number((safeNumber(microseconds) / 1000000).toFixed(3));

const compact = (items) => [...new Set(items.filter(Boolean))];

const sortTemplateId = (a, b) => String(a).localeCompare(String(b), "en", { numeric: true });

const slotScale = (slot = {}) => {
  const x = safeNumber(slot.clip?.scale?.x, 1);
  const y = safeNumber(slot.clip?.scale?.y, x);
  return Number(((Math.abs(x) + Math.abs(y)) / 2).toFixed(3));
};

const slotRange = (slot = {}) => {
  const start = safeNumber(slot.target_timerange?.start);
  const duration = safeNumber(slot.target_timerange?.duration);
  return {
    start,
    duration,
    end: start + duration,
    start_seconds: seconds(start),
    duration_seconds: seconds(duration),
    end_seconds: seconds(start + duration),
  };
};

const rangeKey = (range) => `${range.start}:${range.duration}`;

const groupTimingRanges = (slots) => {
  const byKey = new Map();
  for (const slot of slots) {
    const range = slotRange(slot);
    const key = rangeKey(range);
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        start: range.start,
        duration: range.duration,
        end: range.end,
        start_seconds: range.start_seconds,
        duration_seconds: range.duration_seconds,
        end_seconds: range.end_seconds,
        slots: [],
      });
    }
    byKey.get(key).slots.push(slot);
  }
  return [...byKey.values()].sort((a, b) => a.start - b.start || a.duration - b.duration);
};

const classifyTimingRelationship = (slots) => {
  const groups = groupTimingRanges(slots);
  if (slots.length <= 1) return "single_slot";
  if (groups.length === 1) return "simultaneous";

  let hasOverlap = false;
  for (let index = 1; index < groups.length; index += 1) {
    if (groups[index].start < groups[index - 1].end) {
      hasOverlap = true;
      break;
    }
  }
  return hasOverlap ? "overlap_staggered" : "staggered";
};

const timingLabel = (relationship) =>
  ({
    single_slot: "单槽",
    simultaneous: "原生并列/同时出现",
    staggered: "原生错峰/前后出现",
    overlap_staggered: "原生重叠错峰",
  })[relationship] || relationship;

const behaviorType = (relationship) =>
  ({
    single_slot: "single_text_slot",
    simultaneous: "parallel_text_group",
    staggered: "native_staggered_text_group",
    overlap_staggered: "native_overlap_timed_text_group",
  })[relationship] || "unknown_text_group";

const sequenceMode = (relationship) =>
  ({
    single_slot: "not_supported_single_slot",
    simultaneous: "not_supported_parallel_source_slots",
    staggered: "source_proportional_stagger_only",
    overlap_staggered: "manual_review_overlap_proportional_only",
  })[relationship] || "not_supported_unknown";

const durationPolicy = (relationship) =>
  ({
    single_slot: "scale_single_slot_with_scene_duration",
    simultaneous: "scale_all_source_parallel_slots_together",
    staggered: "scale_source_slot_timeranges_proportionally",
    overlap_staggered: "scale_source_overlap_timeranges_proportionally_with_manual_review",
  })[relationship] || "manual_review_required";

const relationshipHardRules = (relationship) => {
  const rules = ["preserve_source_slot_time_relationships"];
  if (relationship === "simultaneous") {
    rules.push("do_not_change_parallel_source_slots_to_sequential_slots");
  }
  if (relationship === "staggered" || relationship === "overlap_staggered") {
    rules.push("scale_original_start_and_duration_proportionally");
  }
  if (relationship === "overlap_staggered") {
    rules.push("manual_review_before_using_as_multi_step_sentence");
  }
  return rules;
};

const roleByContract = (bigtextContract) =>
  new Map((bigtextContract?.slot_contracts || []).map((slot) => [slot.slot_id, slot]));

const fallbackRole = (slot, index) => {
  if (slot.slot_kind === "english_or_code") return "decor_english_or_code";
  if (safeNumber(slot.replacement_policy?.safe_max_chars) <= 2) return "short_keyword_or_decor";
  return index === 0 ? "main_bigtext" : "support_or_optional_text";
};

const buildTextSlots = ({ template, bigtextContract }) => {
  const contractBySlot = roleByContract(bigtextContract);
  return (template.text_slots || []).map((slot, index) => {
    const range = slotRange(slot);
    const contract = contractBySlot.get(slot.slot_id);
    const replacement = slot.replacement_policy || {};
    return {
      slot_id: slot.slot_id,
      original_text: slot.original_text || "",
      slot_kind: slot.slot_kind || "unknown",
      contract_role: contract?.contract_role || fallbackRole(slot, index),
      scope: slot.scope || "root",
      original_visual_chars: safeNumber(slot.visual_chars),
      safe_max_chars: safeNumber(contract?.safe_max_chars ?? replacement.safe_max_chars ?? slot.visual_chars),
      safe_max_line_chars: safeNumber(replacement.safe_max_line_chars ?? replacement.safe_max_chars ?? slot.visual_chars),
      allow_cjk_replacement: contract?.allow_cjk_replacement ?? slot.slot_kind !== "english_or_code",
      preserve_line_breaks: Boolean(contract?.preserve_line_breaks ?? replacement.preserve_line_breaks),
      preserve_style_ranges: Boolean(contract?.preserve_style_ranges ?? replacement.preserve_style_ranges),
      scale: slotScale(slot),
      transform: {
        x: Number(safeNumber(slot.clip?.transform?.x).toFixed(3)),
        y: Number(safeNumber(slot.clip?.transform?.y).toFixed(3)),
      },
      source_timerange: {
        start_seconds: range.start_seconds,
        duration_seconds: range.duration_seconds,
        end_seconds: range.end_seconds,
      },
    };
  });
};

const buildSlotGroups = ({ sourceSlots, textSlots }) => {
  const textById = new Map(textSlots.map((slot) => [slot.slot_id, slot]));
  return groupTimingRanges(sourceSlots).map((group, index) => {
    const slots = group.slots.map((slot) => textById.get(slot.slot_id)).filter(Boolean);
    return {
      group_id: `g${index + 1}`,
      order: index + 1,
      start_seconds: group.start_seconds,
      duration_seconds: group.duration_seconds,
      end_seconds: group.end_seconds,
      slot_ids: slots.map((slot) => slot.slot_id),
      roles: compact(slots.map((slot) => slot.contract_role)),
      replacement_summary: compact(
        slots.map((slot) => {
          if (!slot.allow_cjk_replacement) return "non_cjk_decor_or_code";
          if (slot.safe_max_chars <= 2) return "very_short_keyword";
          return "cjk_text";
        }),
      ),
    };
  });
};

const deriveVisualLevel = (textSlots) => {
  const scales = textSlots.map((slot) => slot.scale).filter((scale) => scale > 0);
  const max = Math.max(...scales, 0);
  const min = Math.min(...scales, max || 0);
  const ratio = max ? Number((min / max).toFixed(3)) : 1;
  return {
    min_scale: Number(min.toFixed(3)),
    max_scale: Number(max.toFixed(3)),
    min_to_max_ratio: ratio,
    mixed_visual_levels: textSlots.length > 1 && ratio > 0 && ratio < 0.6,
  };
};

const buildForbiddenTransformations = ({ relationship, textSlots, stabilityRow, bigtextContract }) => {
  const forbidden = [
    "do_not_loop_template_to_fill_voice_duration",
    "do_not_reorder_text_slots_across_source_timing_groups",
    "do_not_replace_template_sfx_by_default",
  ];

  if (relationship === "simultaneous") forbidden.push("do_not_turn_parallel_text_slots_into_sequential_sentence");
  if (relationship === "single_slot") forbidden.push("do_not_force_multi_sentence_content_into_single_slot");
  if (relationship === "overlap_staggered") forbidden.push("do_not_use_overlap_slots_as_clean_two_step_sentence_without_review");
  if (textSlots.some((slot) => !slot.allow_cjk_replacement)) forbidden.push("do_not_put_chinese_copy_into_english_or_code_slots");
  if (textSlots.some((slot) => slot.preserve_style_ranges)) forbidden.push("do_not_ignore_style_range_boundaries");
  if (stabilityRow?.grade === "blocked_export_unsafe") forbidden.push("do_not_use_in_default_jianying_5_9_auto_generation");
  if (bigtextContract?.timing_policy?.long_hold_risk) forbidden.push("do_not_extend_as_long_static_hold");

  return compact(forbidden);
};

const deriveAllowedSceneShapes = ({ relationship, bigtextContract }) => {
  const category = bigtextContract?.category || "unknown";
  const base = compact([category, ...(bigtextContract?.large_text_policy?.allowed_visual_intents || [])]);
  if (relationship === "staggered") return compact([...base, "native_timed_two_or_multi_step_text"]);
  if (relationship === "simultaneous") return compact([...base, "parallel_keywords_or_title_stack"]);
  if (relationship === "single_slot") return compact([...base, "single_keyword_or_short_title"]);
  return compact([...base, "overlap_timed_effect_text_manual_review"]);
};

const buildPlannerPolicy = ({ relationship, stabilityRow, bigtextContract, visualLevel }) => {
  const stabilityAllows = Boolean(stabilityRow?.planner_policy?.automatic_planner_allowed);
  const sequenceReady = relationship === "staggered";
  const requireManualReview = Boolean(stabilityRow?.planner_policy?.require_manual_review);

  return {
    automatic_planner_allowed: stabilityAllows,
    stability_gate_allows_auto: stabilityAllows,
    sequence_ready: sequenceReady,
    sequence_mode: sequenceMode(relationship),
    require_manual_review: requireManualReview,
    allowed_scene_shapes: deriveAllowedSceneShapes({ relationship, bigtextContract }),
    forbidden_scene_shapes: compact([
      ...(bigtextContract?.large_text_policy?.forbidden_use || []),
      ...(relationship === "simultaneous" ? ["sequential_sentence_split"] : []),
      ...(relationship === "single_slot" ? ["multi_step_sentence"] : []),
      ...(visualLevel.mixed_visual_levels ? ["same_weight_multi_line_sentence"] : []),
    ]),
    required_checks: compact([
      ...(stabilityRow?.planner_policy?.required_checks || []),
      "text_capacity_check",
      "source_timing_relationship_check",
      ...(relationship === "staggered" ? ["proportional_slot_timing_check"] : []),
      ...(relationship === "simultaneous" ? ["parallel_slot_preservation_check"] : []),
      ...(relationship === "overlap_staggered" ? ["manual_review_before_using_as_sequential_text"] : []),
      ...(visualLevel.mixed_visual_levels ? ["slot_role_and_visual_level_check"] : []),
    ]),
  };
};

const buildImageContract = (template) => ({
  current_user_image_slots: safeNumber(template.media_requirements?.user_images),
  current_user_video_slots: safeNumber(template.media_requirements?.user_videos),
  current_image_replacement_policy: template.replacement?.image_replacement || "unknown",
  future_template_fields_required: [
    "image_slot_count",
    "image_slot_roles",
    "crop_policy",
    "privacy_mask_policy",
    "placeholder_policy",
    "text_image_occlusion_notes",
  ],
});

const buildContract = ({ template, bigtextContract, stabilityRow }) => {
  const sourceSlots = template.text_slots || [];
  const textSlots = buildTextSlots({ template, bigtextContract });
  const slotGroups = buildSlotGroups({ sourceSlots, textSlots });
  const relationship = classifyTimingRelationship(sourceSlots);
  const visualLevel = deriveVisualLevel(textSlots);
  const sourceDuration = safeNumber(template.duration_seconds || bigtextContract?.source_duration_seconds);
  const recommendedMax = safeNumber(
    stabilityRow?.duration_rule?.recommended_max_seconds ??
      bigtextContract?.timing_policy?.max_extend_without_manual_review_seconds ??
      template.timing?.max_recommended_seconds ??
      sourceDuration,
  );

  return {
    template_id: template.id,
    template_name: template.name,
    source_duration_seconds: Number(sourceDuration.toFixed(3)),
    behavior_type: behaviorType(relationship),
    source_contract: {
      category: bigtextContract?.category || stabilityRow?.category || "unknown",
      message_shape: bigtextContract?.message_shape || stabilityRow?.message_shape || "unknown",
      grade: stabilityRow?.grade || "unknown",
      grade_label: stabilityRow?.grade_label || stabilityRow?.grade || "unknown",
      accepted_status: stabilityRow?.accepted_status || bigtextContract?.acceptance_status || "unknown",
      visual_structure: template.visual_structure || stabilityRow?.visual_structure || "unknown",
    },
    text_slots: textSlots,
    slot_groups: slotGroups,
    visual_level_contract: visualLevel,
    timing_contract: {
      relationship,
      relationship_label: timingLabel(relationship),
      source_text_slot_count: textSlots.length,
      unique_timerange_count: slotGroups.length,
      sequence_ready: relationship === "staggered",
      preserve_rule: "Use the source template's own text-slot start/duration relationships. Never invent a new order.",
      hard_rules: relationshipHardRules(relationship),
    },
    duration_adaptation: {
      policy: durationPolicy(relationship),
      source_duration_seconds: Number(sourceDuration.toFixed(3)),
      recommended_max_seconds: Number(recommendedMax.toFixed(3)),
      can_extend_to_voice_duration: relationship === "staggered" ? "limited_by_proportional_slot_timing" : "only_as_parallel_hold_with_review",
      forbidden: compact([
        "repeat_template_loop_to_fill_time",
        ...(relationship === "simultaneous" ? ["split_parallel_source_slots_into_sequential_timing"] : []),
        ...(bigtextContract?.timing_policy?.long_hold_risk ? ["long_static_hold_without_manual_review"] : []),
      ]),
    },
    planner_policy: buildPlannerPolicy({ relationship, stabilityRow, bigtextContract, visualLevel }),
    material_contract: buildImageContract(template),
    forbidden_transformations: buildForbiddenTransformations({ relationship, textSlots, stabilityRow, bigtextContract }),
    risks: compact([
      ...(template.risks || []).map((risk) => risk.code),
      ...(stabilityRow?.warnings || []),
      ...(stabilityRow?.blockers || []),
      ...(visualLevel.mixed_visual_levels ? ["mixed_visual_level_slots"] : []),
    ]),
    notes: compact([
      bigtextContract?.notes,
      stabilityRow?.use_case,
      relationship === "simultaneous" ? "多个文字槽原本同时出现，只能并列替换，不能拆成前后文案。" : "",
      relationship === "staggered" ? "多个文字槽原本错峰出现，可以按原比例缩放到目标时长。" : "",
      relationship === "overlap_staggered" ? "文字槽存在重叠错峰，自动规划前需要人工确认语义是否适合。" : "",
    ]),
  };
};

const countBy = (items, getter) => {
  const counts = {};
  for (const item of items) {
    const key = getter(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })));
};

const validateContracts = ({ sourceTemplateCount, contracts }) => {
  const errors = [];
  const requiredTopLevel = [
    "template_id",
    "template_name",
    "behavior_type",
    "text_slots",
    "slot_groups",
    "timing_contract",
    "duration_adaptation",
    "planner_policy",
    "forbidden_transformations",
  ];

  if (contracts.length !== sourceTemplateCount) {
    errors.push(`contract_count_mismatch:${contracts.length}/${sourceTemplateCount}`);
  }

  for (const contract of contracts) {
    for (const field of requiredTopLevel) {
      if (contract[field] === undefined) errors.push(`${contract.template_id || "unknown"}:missing_${field}`);
    }
    if (!contract.timing_contract?.relationship) errors.push(`${contract.template_id}:missing_timing_relationship`);
    if (!contract.duration_adaptation?.policy) errors.push(`${contract.template_id}:missing_duration_policy`);
    if (!Array.isArray(contract.text_slots) || !contract.text_slots.length) errors.push(`${contract.template_id}:missing_text_slots`);
    if (contract.timing_contract?.relationship === "simultaneous" && contract.planner_policy?.sequence_ready) {
      errors.push(`${contract.template_id}:simultaneous_marked_sequence_ready`);
    }
    if (contract.planner_policy?.sequence_ready && contract.timing_contract?.relationship !== "staggered") {
      errors.push(`${contract.template_id}:sequence_ready_without_source_stagger`);
    }
    if (!contract.timing_contract?.hard_rules?.includes("preserve_source_slot_time_relationships")) {
      errors.push(`${contract.template_id}:missing_preserve_source_timing_rule`);
    }
  }

  return errors;
};

const buildReport = ({ data }) => {
  const lines = [];
  lines.push("# 模板行为契约表");
  lines.push("");
  lines.push(`生成时间：${data.generated_at}`);
  lines.push("");
  lines.push("## 结论");
  lines.push("");
  lines.push(`- 模板数：${data.summary.template_count}`);
  lines.push(`- 原生并列/同时出现：${data.summary.timing_relationship_counts.simultaneous || 0}`);
  lines.push(`- 原生错峰/前后出现：${data.summary.timing_relationship_counts.staggered || 0}`);
  lines.push(`- 原生重叠错峰：${data.summary.timing_relationship_counts.overlap_staggered || 0}`);
  lines.push(`- 单槽：${data.summary.timing_relationship_counts.single_slot || 0}`);
  lines.push(`- 可顺序承载的模板：${data.summary.sequence_ready_templates}`);
  lines.push(`- 自动规划可用模板：${data.summary.automatic_planner_allowed}`);
  lines.push("");
  lines.push("## 硬规则");
  lines.push("");
  lines.push("- 原模板同时出现的文字槽，后续必须继续同时出现，不能被改成前后出现。");
  lines.push("- 原模板错峰出现的文字槽，才允许按原始 start/duration 比例缩放到配音时长。");
  lines.push("- 模板不能通过循环重复来填满配音时长。");
  lines.push("- 英文、代码、装饰槽不能直接塞中文主文案。");
  lines.push("- 未来单图、多图模板入库时，必须补图片槽数量、角色、裁切、遮挡、隐私和占位策略。");
  lines.push("");
  lines.push("## 模板明细");
  lines.push("");
  lines.push("| 模板 | 行为 | 时序关系 | 槽数 | 可顺序承载 | 自动规划 | 时长策略 | 备注 |");
  lines.push("|---|---|---:|---:|---:|---:|---|---|");
  for (const contract of data.contracts) {
    lines.push(
      [
        `| ${contract.template_id} ${contract.template_name}`,
        contract.behavior_type,
        contract.timing_contract.relationship_label,
        String(contract.text_slots.length),
        contract.planner_policy.sequence_ready ? "是" : "否",
        contract.planner_policy.automatic_planner_allowed ? "是" : "否",
        contract.duration_adaptation.policy,
        contract.notes.slice(0, 2).join("；").replace(/\|/g, "/"),
      ].join(" | ") + " |",
    );
  }
  lines.push("");
  lines.push("## 后续接入要求");
  lines.push("");
  lines.push("- 画面规划 Agent 选模板前必须先读 `jianying_template_behavior_contracts.json`。");
  lines.push("- 需要承载前后两段或多段文案时，只能选择 `planner_policy.sequence_ready=true` 的模板。");
  lines.push("- 需要并列关键词、标题组、数字组时，可以选择并列模板，但必须保持原并列时间关系。");
  lines.push("- 如果模板有 `require_manual_review=true`，不能进入默认全自动长视频生成。");
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const bigtextPath = resolve(readOption("bigtext", DEFAULT_BIGTEXT_CONTRACTS_PATH));
  const stabilityPath = resolve(readOption("stability", DEFAULT_STABILITY_PATH));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));

  const catalog = await readJson(catalogPath);
  const bigtextContracts = await readJson(bigtextPath);
  const stability = await readJson(stabilityPath);

  const bigtextById = new Map((bigtextContracts.contracts || []).map((item) => [item.template_id, item]));
  const stabilityById = new Map((stability.templates || []).map((item) => [item.template_id, item]));
  const templates = (catalog.templates || [])
    .filter((template) => template.id?.startsWith("mb") && template.readable !== false)
    .sort((a, b) => sortTemplateId(a.id, b.id));

  const contracts = templates.map((template) =>
    buildContract({
      template,
      bigtextContract: bigtextById.get(template.id),
      stabilityRow: stabilityById.get(template.id),
    }),
  );

  const validation_errors = validateContracts({ sourceTemplateCount: templates.length, contracts });
  const data = {
    ok: validation_errors.length === 0,
    generated_at: new Date().toISOString(),
    inputs: {
      catalog_path: catalogPath,
      bigtext_contracts_path: bigtextPath,
      stability_path: stabilityPath,
    },
    output_path: outputPath,
    report_path: reportPath,
    summary: {
      template_count: contracts.length,
      timing_relationship_counts: countBy(contracts, (contract) => contract.timing_contract.relationship),
      behavior_type_counts: countBy(contracts, (contract) => contract.behavior_type),
      grade_counts: countBy(contracts, (contract) => contract.source_contract.grade),
      sequence_ready_templates: contracts.filter((contract) => contract.planner_policy.sequence_ready).length,
      automatic_planner_allowed: contracts.filter((contract) => contract.planner_policy.automatic_planner_allowed).length,
      manual_review_required: contracts.filter((contract) => contract.planner_policy.require_manual_review).length,
      image_slot_templates: contracts.filter((contract) => contract.material_contract.current_user_image_slots > 0).length,
    },
    validation_errors,
    contracts,
  };

  await writeJson(outputPath, data);
  await writeText(reportPath, buildReport({ data }));

  console.log(
    JSON.stringify(
      {
        ok: data.ok,
        contracts: data.summary.template_count,
        timing_relationship_counts: data.summary.timing_relationship_counts,
        sequence_ready_templates: data.summary.sequence_ready_templates,
        automatic_planner_allowed: data.summary.automatic_planner_allowed,
        output_path: outputPath,
        report_path: reportPath,
        validation_errors,
      },
      null,
      2,
    ),
  );

  if (!data.ok) process.exitCode = 1;
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
