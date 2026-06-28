import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

const DEFAULT_BASELINE = resolve(
  "workbench_trials",
  "slot_marker_frames_number_candidates_20260626_1",
  "slot_marker_frame_manifest.json",
);
const DEFAULT_REEXTRACT = resolve(
  "workbench_trials",
  "slot_marker_frames_number_candidates_targeted_reextract_20260626_1",
  "slot_marker_frame_manifest.json",
);
const DEFAULT_DECISIONS = resolve("workbench_trials", "slot_review_decisions_number_candidates_20260626_1.json");
const DEFAULT_OUTPUT = resolve("workbench_trials", "slot_reextract_comparison_number_candidates_20260626_1.json");
const DEFAULT_REPORT = resolve(
  "..",
  "docs",
  "libraries",
  `number_candidate_slot_reextract_comparison_${new Date().toISOString().slice(0, 10)}.md`,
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

const markerRows = (manifest = {}) => {
  if (Array.isArray(manifest.rows)) return manifest.rows;
  if (Array.isArray(manifest.slots)) return manifest.slots;
  return [];
};

const slotKey = (row = {}) => `${row.template_id || ""}:${row.slot_id || ""}`;

const pathForMarkdown = (file, reportPath) =>
  file ? relative(dirname(reportPath), file).replace(/\\/g, "/") : "";

const decisionFor = (decisions = {}, row = {}) =>
  (decisions.slots || []).find((slot) => slot.template_id === row.template_id && slot.slot_id === row.slot_id) || null;

const statusFor = ({ oldMatch, newMatch, decision }) => {
  if (!oldMatch && newMatch) {
    return {
      status: "improved_to_marker_match",
      recommended_action: decision?.strict_number_planner_allowed
        ? "eligible_for_number_gate_recheck"
        : "keep_limited_and_recheck_downstream_gates",
      reasons: ["targeted_reextract_or_normalization_fixed_marker_match"],
    };
  }
  if (oldMatch && newMatch) {
    return {
      status: "still_matched",
      recommended_action: "keep_existing_marker_evidence",
      reasons: ["marker_match_preserved"],
    };
  }
  if (oldMatch && !newMatch) {
    return {
      status: "regressed",
      recommended_action: "do_not_replace_baseline_with_this_reextract",
      reasons: ["targeted_reextract_lost_marker_match"],
    };
  }
  if (decision?.visual_decision === "roi_repair_candidate" || decision?.visual_decision === "roi_or_ocr_retest_candidate") {
    return {
      status: "still_unmatched_after_tight_roi",
      recommended_action: "requires_non_ocr_visual_check_or_manual_confirmation",
      reasons: ["tight_roi_did_not_make_windows_ocr_match"],
    };
  }
  if (decision?.visual_decision === "manual_review_weak_visual") {
    return {
      status: "still_manual_weak_visual",
      recommended_action: "avoid_as_main_text_without_manual_visual_confirmation",
      reasons: ["weak_visual_slot_still_unmatched"],
    };
  }
  return {
    status: "still_unmatched",
    recommended_action: "manual_review_or_new_evidence_required",
    reasons: ["marker_match_still_false"],
  };
};

const buildRows = ({ baseline, reextract, decisions }) => {
  const oldBySlot = new Map(markerRows(baseline).map((row) => [slotKey(row), row]));
  return markerRows(reextract).map((row) => {
    const oldRow = oldBySlot.get(slotKey(row)) || {};
    const decision = decisionFor(decisions, row);
    const oldMatch = Boolean(oldRow.ocr?.marker_match);
    const newMatch = Boolean(row.ocr?.marker_match);
    const status = statusFor({ oldMatch, newMatch, decision });
    return {
      template_id: row.template_id || "",
      slot_id: row.slot_id || "",
      marker: row.marker || "",
      old_marker_match: oldMatch,
      new_marker_match: newMatch,
      old_ocr_text: oldRow.ocr?.text || "",
      new_ocr_text: row.ocr?.text || "",
      new_ocr_normalized_text: row.ocr?.normalized_text || "",
      matched_sample_index: row.ocr?.matched_sample_index ?? null,
      sample_count: row.ocr?.sample_count || 0,
      baseline_roi: oldRow.roi?.pixel || null,
      reextract_roi: row.roi?.pixel || null,
      previous_visual_decision: decision?.visual_decision || "",
      previous_slot_mapping_status: decision?.slot_mapping_status || "",
      strict_number_planner_allowed: Boolean(decision?.strict_number_planner_allowed && newMatch),
      ...status,
    };
  });
};

const reportMarkdown = ({ comparison, reportPath }) => {
  const lines = [
    "# Number Candidate Slot Re-extract Comparison",
    "",
    `- Baseline: \`${comparison.inputs.baseline_marker_manifest_path}\``,
    `- Re-extract: \`${comparison.inputs.reextract_marker_manifest_path}\``,
    `- Decisions: \`${comparison.inputs.decisions_path}\``,
    `- JSON: \`${comparison.inputs.output_path}\``,
    `- Target slots: ${comparison.summary.target_slot_count}`,
    `- Improved to match: ${comparison.summary.improved_to_match_count}`,
    `- Still unmatched: ${comparison.summary.still_unmatched_count}`,
    `- Strict number planner allowed after re-extract: ${comparison.summary.strict_number_planner_allowed_count}`,
    "",
    "## Rows",
    "",
    "| Template | Slot | Marker | Old Match | New Match | Old OCR | New OCR | Status | Next Action |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...comparison.rows.map((row) => `| ${row.template_id} | ${row.slot_id} | ${String(row.marker || "").replace(/\n/g, "<br>")} | ${row.old_marker_match ? "yes" : "no"} | ${row.new_marker_match ? "yes" : "no"} | ${row.old_ocr_text || ""} | ${row.new_ocr_text || ""} | ${row.status} | ${row.recommended_action} |`),
    "",
    "## Boundary",
    "",
    "- This comparison only evaluates targeted ROI/OCR re-extraction against an already exported MP4.",
    "- A newly matched slot is not automatically production-ready; it still needs downstream suitability, visual feedback, and number-template gates.",
    "- Slots still unmatched after tight ROI should not be repeatedly hard-tried with the same Windows OCR path.",
    "",
  ];
  if (comparison.inputs.targeted_review_report_path) {
    lines.splice(4, 0, `- Targeted review report: [open](${pathForMarkdown(comparison.inputs.targeted_review_report_path, reportPath)})`);
  }
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const baselinePath = resolve(readOption("baseline", DEFAULT_BASELINE));
  const reextractPath = resolve(readOption("reextract", DEFAULT_REEXTRACT));
  const decisionsPath = resolve(readOption("decisions", DEFAULT_DECISIONS));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));
  const targetedReviewReportPath = readOption("targeted-review-report", "");
  for (const file of [baselinePath, reextractPath, decisionsPath]) {
    if (!existsSync(file)) throw new Error(`Required input missing: ${file}`);
  }
  const baseline = await readJson(baselinePath);
  const reextract = await readJson(reextractPath);
  const decisions = await readJson(decisionsPath);
  const rows = buildRows({ baseline, reextract, decisions });
  const comparison = {
    ok: true,
    generated_at: new Date().toISOString(),
    inputs: {
      baseline_marker_manifest_path: baselinePath,
      reextract_marker_manifest_path: reextractPath,
      decisions_path: decisionsPath,
      targeted_review_report_path: targetedReviewReportPath ? resolve(targetedReviewReportPath) : "",
      output_path: outputPath,
      report_path: reportPath,
    },
    summary: {
      target_slot_count: rows.length,
      old_match_count: rows.filter((row) => row.old_marker_match).length,
      new_match_count: rows.filter((row) => row.new_marker_match).length,
      improved_to_match_count: rows.filter((row) => !row.old_marker_match && row.new_marker_match).length,
      still_unmatched_count: rows.filter((row) => !row.new_marker_match).length,
      strict_number_planner_allowed_count: rows.filter((row) => row.strict_number_planner_allowed).length,
      status_counts: rows.reduce((counts, row) => {
        counts[row.status] = (counts[row.status] || 0) + 1;
        return counts;
      }, {}),
    },
    rows,
  };
  await writeJson(outputPath, comparison);
  await writeText(reportPath, reportMarkdown({ comparison, reportPath }));
  console.log(JSON.stringify({
    ok: true,
    output: outputPath,
    report: reportPath,
    target_slots: comparison.summary.target_slot_count,
    improved_to_match: comparison.summary.improved_to_match_count,
    still_unmatched: comparison.summary.still_unmatched_count,
    strict_number_planner_allowed: comparison.summary.strict_number_planner_allowed_count,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
