import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

const DEFAULT_REVIEW_PATH = resolve("workbench_trials", "slot_ocr_review_number_candidates_20260626_1.json");
const DEFAULT_OUTPUT_PATH = resolve("workbench_trials", "slot_review_decisions_number_candidates_20260626_1.json");
const DEFAULT_REPORT_PATH = resolve(
  "..",
  "docs",
  "libraries",
  `number_candidate_slot_review_decisions_${new Date().toISOString().slice(0, 10)}.md`,
);

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readJson = async (file) => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const compact = (items) => [...new Set(items.filter(Boolean))];

const countBy = (items, fn) => {
  const counts = {};
  for (const item of items) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const templateSort = (a, b) => {
  const ai = Number(String(a).match(/\d+/)?.[0] || 0);
  const bi = Number(String(b).match(/\d+/)?.[0] || 0);
  return ai - bi || String(a).localeCompare(String(b));
};

const pathForMarkdown = (file, reportPath) => {
  if (!file) return "";
  return relative(dirname(reportPath), file).replace(/\\/g, "/");
};

const rowsByTemplate = (rows) => {
  const byTemplate = new Map();
  for (const row of rows) {
    const templateId = row.template_id || "";
    if (!byTemplate.has(templateId)) byTemplate.set(templateId, []);
    byTemplate.get(templateId).push(row);
  }
  return byTemplate;
};

const reviewTemplateRows = (review = {}) => {
  if (Array.isArray(review.templates)) return review.templates;
  return [];
};

const contactSheetFor = (review, templateId) =>
  (review.contact_sheets || []).find((item) => item.template_id === templateId)?.path || "";

const templateDecisionFor = ({ template, rows }) => {
  const slotCount = rows.length;
  const unmatched = rows.filter((row) => !row.marker_matched);
  const unmatchedRatio = slotCount ? unmatched.length / slotCount : 0;
  const unmatchedDiagnoses = new Set(unmatched.map((row) => row.diagnosis));
  const riskTags = new Set(unmatched.flatMap((row) => row.risk_tags || []));
  const reasons = [];

  if (!unmatched.length) {
    return {
      template_decision: "slot_mapping_verified",
      automatic_mapping_allowed: true,
      automatic_planner_allowed: true,
      recommended_next_step: "keep_as_verified_mapping_evidence",
      reasons: ["all_slots_marker_ocr_matched"],
    };
  }

  if (unmatchedRatio >= 0.75 && riskTags.has("margin_risk_window")) {
    reasons.push("high_unmatched_ratio", "margin_risk_window");
    return {
      template_decision: "manual_visual_confirmation_required",
      automatic_mapping_allowed: false,
      automatic_planner_allowed: false,
      recommended_next_step: "manual_frame_check_or_new_template_before_auto_use",
      reasons,
    };
  }

  if (unmatchedRatio >= 0.75) {
    reasons.push("high_unmatched_ratio");
    if (unmatchedDiagnoses.has("roi_overlap_or_wrong_text")) reasons.push("roi_overlap_or_wrong_text");
    if (riskTags.has("very_short_visible_window")) reasons.push("very_short_visible_window");
    return {
      template_decision: "template_recalibration_required",
      automatic_mapping_allowed: false,
      automatic_planner_allowed: false,
      recommended_next_step: "rerun_slot_calibration_with_tighter_or_slot_specific_roi",
      reasons,
    };
  }

  if (unmatchedDiagnoses.has("roi_overlap_or_wrong_text")) {
    reasons.push("roi_overlap_or_wrong_text");
    return {
      template_decision: "roi_repair_candidate",
      automatic_mapping_allowed: false,
      automatic_planner_allowed: false,
      recommended_next_step: "repair_roi_or_best_frame_selection_then_rerun_marker_ocr",
      reasons,
    };
  }

  if (unmatchedDiagnoses.has("partial_or_normalization_miss")) {
    reasons.push("partial_or_normalization_miss");
    return {
      template_decision: "ocr_normalization_retest_candidate",
      automatic_mapping_allowed: false,
      automatic_planner_allowed: false,
      recommended_next_step: "improve_ocr_normalization_then_rerun_review",
      reasons,
    };
  }

  if (template?.unmatched_count) reasons.push("unmatched_slots_remaining");
  return {
    template_decision: "manual_review_before_auto_use",
    automatic_mapping_allowed: false,
    automatic_planner_allowed: false,
    recommended_next_step: "manual_slot_visual_review_before_planner_use",
    reasons: compact(reasons),
  };
};

const slotDecisionFor = ({ row, templateDecision }) => {
  const riskTags = row.risk_tags || [];
  const reasons = [];
  const strictNumberAllowed = row.suitability?.number_value && row.suitability.number_value !== "avoid";

  if (row.marker_matched) {
    return {
      visual_decision: "marker_ocr_verified",
      slot_mapping_status: "verified",
      automatic_mapping_allowed: true,
      strict_number_planner_allowed: Boolean(strictNumberAllowed && templateDecision.automatic_planner_allowed),
      recommended_next_step: strictNumberAllowed
        ? "eligible_for_downstream_number_gate_checks"
        : "do_not_use_as_strict_number_value_slot",
      reasons: compact([
        "marker_ocr_matched",
        strictNumberAllowed ? "" : "number_value_suitability_avoid",
      ]),
    };
  }

  if (templateDecision.template_decision === "template_recalibration_required") {
    return {
      visual_decision: "blocked_by_template_recalibration",
      slot_mapping_status: "blocked_until_template_recalibration",
      automatic_mapping_allowed: false,
      strict_number_planner_allowed: false,
      recommended_next_step: "rerun_template_level_slot_calibration",
      reasons: compact(["template_recalibration_required", ...(row.diagnosis_reasons || [])]),
    };
  }

  if (templateDecision.template_decision === "manual_visual_confirmation_required") {
    return {
      visual_decision: "manual_visual_confirmation_required",
      slot_mapping_status: "manual_review",
      automatic_mapping_allowed: false,
      strict_number_planner_allowed: false,
      recommended_next_step: "manual_frame_check_or_new_visual_evidence",
      reasons: compact(["manual_template_gate", ...(row.diagnosis_reasons || [])]),
    };
  }

  if (row.diagnosis === "partial_or_normalization_miss") {
    return {
      visual_decision: riskTags.includes("weak_visual_weight")
        ? "ocr_normalization_retest_but_weak_visual"
        : "ocr_normalization_retest_candidate",
      slot_mapping_status: "blocked_until_ocr_retest",
      automatic_mapping_allowed: false,
      strict_number_planner_allowed: false,
      recommended_next_step: "normalize_decimal_and_decorative_text_then_rerun_marker_ocr",
      reasons: compact(["partial_marker_visible", ...(row.diagnosis_reasons || [])]),
    };
  }

  if (row.diagnosis === "roi_overlap_or_wrong_text") {
    return {
      visual_decision: "roi_repair_candidate",
      slot_mapping_status: "blocked_until_roi_repair",
      automatic_mapping_allowed: false,
      strict_number_planner_allowed: false,
      recommended_next_step: "tighten_roi_or_choose_cleaner_sample_frame_then_rerun_marker_ocr",
      reasons: compact(["roi_overlap_or_wrong_text", ...(row.diagnosis_reasons || [])]),
    };
  }

  if (riskTags.includes("weak_visual_weight")) {
    return {
      visual_decision: "manual_review_weak_visual",
      slot_mapping_status: "manual_review",
      automatic_mapping_allowed: false,
      strict_number_planner_allowed: false,
      recommended_next_step: "avoid_for_main_text_or_confirm_with_manual_frame_review",
      reasons: compact(["weak_visual_weight", ...(row.diagnosis_reasons || [])]),
    };
  }

  if (riskTags.includes("margin_risk_window")) {
    return {
      visual_decision: "manual_review_margin_risk",
      slot_mapping_status: "manual_review",
      automatic_mapping_allowed: false,
      strict_number_planner_allowed: false,
      recommended_next_step: "manual_margin_check_before_any_auto_use",
      reasons: compact(["margin_risk_window", ...(row.diagnosis_reasons || [])]),
    };
  }

  return {
    visual_decision: "roi_or_ocr_retest_candidate",
    slot_mapping_status: "blocked_until_retest",
    automatic_mapping_allowed: false,
    strict_number_planner_allowed: false,
    recommended_next_step: "rerun_marker_extraction_with_tighter_roi_or_alternate_sample",
    reasons: compact(["ocr_returned_no_text", ...(row.diagnosis_reasons || [])]),
  };
};

const buildDecisions = (review) => {
  const rows = Array.isArray(review.rows) ? review.rows : [];
  const templateRows = new Map(reviewTemplateRows(review).map((template) => [template.template_id, template]));
  const byTemplate = rowsByTemplate(rows);
  const templates = [];
  const slotDecisions = [];

  for (const [templateId, templateSlots] of [...byTemplate.entries()].sort((a, b) => templateSort(a[0], b[0]))) {
    const sourceTemplate = templateRows.get(templateId) || {};
    const templateDecision = {
      template_id: templateId,
      slot_count: templateSlots.length,
      matched_count: templateSlots.filter((row) => row.marker_matched).length,
      unmatched_count: templateSlots.filter((row) => !row.marker_matched).length,
      contact_sheet: contactSheetFor(review, templateId),
      ...templateDecisionFor({ template: sourceTemplate, rows: templateSlots }),
    };
    templates.push(templateDecision);
    for (const row of templateSlots) {
      const slotDecision = slotDecisionFor({ row, templateDecision });
      slotDecisions.push({
        template_id: row.template_id || "",
        scene_id: row.scene_id || "",
        slot_id: row.slot_id || "",
        role: row.role || "",
        marker: row.marker || "",
        marker_matched: Boolean(row.marker_matched),
        review_diagnosis: row.diagnosis || "",
        review_reasons: row.diagnosis_reasons || [],
        visual_weight: row.visual_weight || "",
        window_position: row.window_position || "",
        risk_tags: row.risk_tags || [],
        suitability: row.suitability || {},
        ocr_text: row.ocr_text || "",
        ocr_normalized_text: row.ocr_normalized_text || "",
        ...slotDecision,
      });
    }
  }

  return { templates, slots: slotDecisions };
};

const reportMarkdown = ({ decisions, reportPath }) => {
  const lines = [
    "# Number Candidate Slot Review Decisions",
    "",
    `- Source review: \`${decisions.inputs.review_path}\``,
    `- JSON: \`${decisions.inputs.output_path}\``,
    `- Slots: ${decisions.summary.slot_count}`,
    `- Automatic mapping allowed: ${decisions.summary.automatic_mapping_allowed_count}`,
    `- Strict number planner allowed: ${decisions.summary.strict_number_planner_allowed_count}`,
    "",
    "## Template Decisions",
    "",
    "| Template | Decision | Matched | Unmatched | Auto mapping | Next step | Contact sheet |",
    "| --- | --- | ---: | ---: | --- | --- | --- |",
    ...decisions.templates.map((template) => {
      const sheet = template.contact_sheet ? `[open](${pathForMarkdown(template.contact_sheet, reportPath)})` : "";
      return `| ${template.template_id} | ${template.template_decision} | ${template.matched_count} | ${template.unmatched_count} | ${template.automatic_mapping_allowed ? "yes" : "no"} | ${template.recommended_next_step} | ${sheet} |`;
    }),
    "",
    "## Slot Decisions",
    "",
    "| Template | Slot | Marker | Review Diagnosis | Decision | Mapping Status | Next Step |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...decisions.slots.map((slot) => `| ${slot.template_id} | ${slot.slot_id} | ${String(slot.marker || "").replace(/\n/g, "<br>")} | ${slot.review_diagnosis} | ${slot.visual_decision} | ${slot.slot_mapping_status} | ${slot.recommended_next_step} |`),
    "",
    "## Boundary",
    "",
    "- This file is a review gate, not proof of production readiness.",
    "- `strict_number_planner_allowed=0` means none of these slots can currently satisfy the strict number-template requirement.",
    "- Any slot marked `blocked_until_*` must be re-extracted and rechecked before planner use.",
    "- Any slot marked `manual_review` requires real visual evidence or explicit manual confirmation before automatic use.",
    "",
  ];
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const reviewPath = resolve(readOption("review", DEFAULT_REVIEW_PATH));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));
  if (!existsSync(reviewPath)) throw new Error(`Slot OCR review not found: ${reviewPath}`);

  const review = await readJson(reviewPath);
  const { templates, slots } = buildDecisions(review);
  const decisions = {
    ok: true,
    generated_at: new Date().toISOString(),
    decision_source: "ocr_review_plus_contact_sheet_visual_inspection_rules",
    inputs: {
      review_path: reviewPath,
      output_path: outputPath,
      report_path: reportPath,
    },
    summary: {
      slot_count: slots.length,
      template_count: templates.length,
      automatic_mapping_allowed_count: slots.filter((slot) => slot.automatic_mapping_allowed).length,
      strict_number_planner_allowed_count: slots.filter((slot) => slot.strict_number_planner_allowed).length,
      template_decision_counts: countBy(templates, (template) => template.template_decision),
      slot_decision_counts: countBy(slots, (slot) => slot.visual_decision),
      slot_mapping_status_counts: countBy(slots, (slot) => slot.slot_mapping_status),
    },
    templates,
    slots,
  };

  await writeJson(outputPath, decisions);
  await writeText(reportPath, reportMarkdown({ decisions, reportPath }));
  console.log(JSON.stringify({
    ok: true,
    output: outputPath,
    report: reportPath,
    slot_count: decisions.summary.slot_count,
    automatic_mapping_allowed: decisions.summary.automatic_mapping_allowed_count,
    strict_number_planner_allowed: decisions.summary.strict_number_planner_allowed_count,
    template_decision_counts: decisions.summary.template_decision_counts,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
