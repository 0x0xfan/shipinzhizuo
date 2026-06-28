import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DEFAULT_CAPABILITIES_PATH = resolve("jianying_template_slot_visual_capabilities.json");
const DEFAULT_OUTPUT_PATH = resolve("jianying_template_slot_adjustment_rules.json");
const DEFAULT_REPORT_PATH = resolve(
  "..",
  "docs",
  "libraries",
  `模板槽位微调规则_${new Date().toISOString().slice(0, 10)}.md`,
);

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const hasFlag = (name) => args.includes(`--${name}`);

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

const readJson = async (file) => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const round = (value, digits = 3) => Number(Number(value || 0).toFixed(digits));

const countBy = (items, fn) => {
  const counts = {};
  for (const item of items) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const compact = (items) => [...new Set(items.filter(Boolean))];

const markerRows = (manifest = {}) => {
  if (Array.isArray(manifest.rows)) return manifest.rows;
  if (Array.isArray(manifest.slots)) return manifest.slots;
  return [];
};

const markerKey = (row = {}) => `${row.template_id || ""}:${row.slot_id || ""}`;

const readMarkerManifest = async (file) => {
  if (!file) return { path: "", rows: [], by_slot: new Map(), summary: null };
  const markerManifestPath = resolve(file);
  if (!existsSync(markerManifestPath)) throw new Error(`Marker manifest not found: ${markerManifestPath}`);
  const manifest = await readJson(markerManifestPath);
  const rows = markerRows(manifest);
  return {
    path: markerManifestPath,
    rows,
    by_slot: new Map(rows.map((row) => [markerKey(row), row])),
    summary: manifest.summary || null,
    probe: manifest.probe || null,
  };
};

const maxHoldForSlot = (slot = {}) => {
  const duration = Number(slot.timing?.slot_duration_seconds || 0);
  const active = Number(slot.visual_window_metrics?.active_window_seconds?.duration || 0);
  if ((slot.risk_tags || []).includes("blank_or_exit_window")) return Math.max(0.5, active || Math.min(duration, 1.2));
  if ((slot.risk_tags || []).includes("long_static_slot_window")) return Math.max(0.8, Math.min(duration, active ? active + 0.6 : 2.4));
  if ((slot.risk_tags || []).includes("very_short_visible_window")) return Math.max(0.3, duration);
  return Math.max(0.5, duration || 2.5);
};

const roleSuitability = (slot = {}, role) => {
  const value = slot.suitability?.[role] || "avoid";
  if (value === "candidate") return "allow";
  if (value === "short_hold_only") return "short_hold_only";
  if (value === "manual_review") return "manual_review";
  return "avoid";
};

const downgradeForManualReview = (allowedUse) => Object.fromEntries(
  Object.entries(allowedUse).map(([key, value]) => [key, value === "avoid" ? "avoid" : "manual_review"]),
);

const slotRuleFromCapability = (slot = {}, markerRow = null) => {
  const risks = new Set(slot.risk_tags || []);
  const role = slot.role || "";
  const adjustmentRules = new Set(slot.adjustment_rules || []);
  const maxAutoHold = round(maxHoldForSlot(slot));
  const hardBlocks = [];
  const softWarnings = [];
  const markerChecked = Boolean(markerRow);
  const markerMatched = Boolean(markerRow?.ocr?.marker_match);

  if (risks.has("no_sampled_frames")) hardBlocks.push("no_visual_sample");
  if (risks.has("too_empty_window")) hardBlocks.push("too_empty_for_main_or_support");
  if (/ignore_or_auto_transliteration/.test(role)) hardBlocks.push("do_not_use_for_chinese_meaning");
  if (risks.has("marker_not_ocr_verified")) softWarnings.push("needs_marker_ocr_verification");
  if (risks.has("margin_risk_window")) softWarnings.push("prefer_shorter_text_or_center_safe_variant");
  if (risks.has("weak_visual_weight")) softWarnings.push("weak_visual_weight");
  if (risks.has("blank_or_exit_window")) softWarnings.push("trim_to_active_window");
  if (risks.has("long_static_slot_window")) softWarnings.push("short_hold_only");
  if (risks.has("mixed_timing_template")) softWarnings.push("mixed_timing_template");
  if (risks.has("simultaneous_slot_group")) softWarnings.push("preserve_parallel_group");
  if (adjustmentRules.has("do_not_put_chinese_main_meaning_in_english_or_code_slot")) hardBlocks.push("no_cjk_in_english_or_code_slot");
  if (markerChecked && !markerMatched) hardBlocks.push("marker_ocr_not_matched");

  const baseAllowedUse = {
    main_text: roleSuitability(slot, "main_text"),
    support_text: roleSuitability(slot, "support_text"),
    number_value: roleSuitability(slot, "number_value"),
    decor_text: roleSuitability(slot, "decor_text"),
  };
  const allowedUse = markerChecked && !markerMatched ? downgradeForManualReview(baseAllowedUse) : baseAllowedUse;

  return {
    template_id: slot.template_id || "",
    slot_id: slot.slot_id || "",
    role,
    safe_max_chars: Number(slot.safe_max_chars || 0),
    marker: slot.marker || "",
    original_text: slot.original_text || "",
    source_timing_group: slot.timing?.source_timing_group || null,
    timing_relationship: slot.timing?.relationship || "",
    json_geometry: slot.json_geometry || {},
    visual_window_metrics: slot.visual_window_metrics || {},
    marker_ocr: markerRow ? {
      checked: true,
      marker_match: markerMatched,
      text: markerRow.ocr?.text || "",
      normalized_text: markerRow.ocr?.normalized_text || "",
      status: markerRow.ocr_status || markerRow.ocr?.status || "",
      roi_frame: markerRow.files?.roi_frame || markerRow.roi_frame || "",
      overlay_frame: markerRow.files?.overlay_frame || markerRow.overlay_frame || "",
    } : { checked: false },
    allowed_use: allowedUse,
    limits: {
      max_auto_hold_seconds: maxAutoHold,
      require_marker_ocr_match_before_auto_use: !markerMatched,
      preserve_source_timing: true,
      preserve_parallel_group: risks.has("simultaneous_slot_group"),
    },
    hard_blocks: compact(hardBlocks),
    soft_warnings: compact(softWarnings),
    source_risk_tags: slot.risk_tags || [],
    source_adjustment_rules: slot.adjustment_rules || [],
  };
};

const aggregateTemplates = (slotRules = []) => {
  const byTemplate = new Map();
  for (const rule of slotRules) {
    if (!byTemplate.has(rule.template_id)) {
      byTemplate.set(rule.template_id, {
        template_id: rule.template_id,
        slot_count: 0,
        main_candidate_slots: [],
        support_candidate_slots: [],
        number_candidate_slots: [],
        blocked_slots: [],
        short_hold_slots: [],
        risk_tags: new Set(),
      });
    }
    const row = byTemplate.get(rule.template_id);
    row.slot_count += 1;
    if (["allow", "short_hold_only"].includes(rule.allowed_use.main_text)) row.main_candidate_slots.push(rule.slot_id);
    if (["allow", "short_hold_only"].includes(rule.allowed_use.support_text)) row.support_candidate_slots.push(rule.slot_id);
    if (["allow", "short_hold_only"].includes(rule.allowed_use.number_value)) row.number_candidate_slots.push(rule.slot_id);
    if (rule.hard_blocks.length) row.blocked_slots.push(rule.slot_id);
    if (rule.allowed_use.main_text === "short_hold_only" || rule.soft_warnings.includes("short_hold_only")) row.short_hold_slots.push(rule.slot_id);
    for (const tag of rule.source_risk_tags) row.risk_tags.add(tag);
  }
  return [...byTemplate.values()].map((row) => ({
    ...row,
    main_candidate_slots: compact(row.main_candidate_slots),
    support_candidate_slots: compact(row.support_candidate_slots),
    number_candidate_slots: compact(row.number_candidate_slots),
    blocked_slots: compact(row.blocked_slots),
    short_hold_slots: compact(row.short_hold_slots),
    risk_tags: [...row.risk_tags],
    automatic_use_level:
      row.main_candidate_slots.length && !row.blocked_slots.length
        ? "candidate"
        : row.main_candidate_slots.length
          ? "limited"
          : row.support_candidate_slots.length
            ? "support_only"
            : "manual_review",
  }));
};

const reportMarkdown = ({ rules, outputPath }) => {
  const lines = [
    "# 模板槽位微调规则",
    "",
    `- Source: \`${rules.inputs.capabilities_path}\``,
    `- Evidence status: \`${rules.evidence_status}\``,
    `- Marker manifest: ${rules.inputs.marker_manifest_path ? `\`${rules.inputs.marker_manifest_path}\`` : "not provided"}`,
    `- JSON: \`${outputPath}\``,
    `- Slots: ${rules.summary.slot_count}`,
    `- Templates: ${rules.summary.template_count}`,
    "",
    "## Summary",
    "",
    `- Main allowed: ${rules.summary.allowed_use_counts.main_text.allow || 0}`,
    `- Main short-hold-only: ${rules.summary.allowed_use_counts.main_text.short_hold_only || 0}`,
    `- Main manual review: ${rules.summary.allowed_use_counts.main_text.manual_review || 0}`,
    `- Main avoid: ${rules.summary.allowed_use_counts.main_text.avoid || 0}`,
    `- OCR checked slots: ${rules.summary.marker_ocr.checked_slots}`,
    `- OCR matched slots: ${rules.summary.marker_ocr.matched_slots}`,
    `- OCR unmatched slots: ${rules.summary.marker_ocr.unmatched_slots}`,
    `- OCR video resolution: ${rules.summary.marker_ocr.source_probe?.width || "unknown"}x${rules.summary.marker_ocr.source_probe?.height || "unknown"}`,
    "",
    "## Template Rules",
    "",
    "| Template | Use Level | Slots | Main Slots | Support Slots | Number Slots | Blocked Slots | Risks |",
    "| --- | --- | ---: | --- | --- | --- | --- | --- |",
  ];
  for (const row of rules.templates) {
    lines.push(
      `| ${row.template_id} | ${row.automatic_use_level} | ${row.slot_count} | ${row.main_candidate_slots.join("<br>") || ""} | ${row.support_candidate_slots.join("<br>") || ""} | ${row.number_candidate_slots.join("<br>") || ""} | ${row.blocked_slots.join("<br>") || ""} | ${row.risk_tags.join("<br>") || ""} |`,
    );
  }
  lines.push("");
  if (rules.evidence_status !== "verified_same_calibration_export") {
    lines.push("## Boundary");
    lines.push("");
    lines.push("This rule file is not valid for automatic planner/draft-writer use unless `evidence_status=verified_same_calibration_export`.");
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const capabilitiesPath = resolve(readOption("capabilities", "") || firstPositional() || DEFAULT_CAPABILITIES_PATH);
  if (!existsSync(capabilitiesPath)) throw new Error(`Slot visual capabilities file not found: ${capabilitiesPath}`);
  const capabilities = await readJson(capabilitiesPath);
  if (!capabilities?.ok || !Array.isArray(capabilities.slots)) throw new Error(`Invalid slot visual capabilities: ${capabilitiesPath}`);
  const markerManifest = await readMarkerManifest(readOption("marker-manifest", ""));
  const evidenceStatus = capabilities.evidence_status || "";
  const isProxy = /proxy|debug|not_final/i.test(evidenceStatus);
  if (isProxy && !hasFlag("allow-proxy")) {
    throw new Error(`Refusing to build production adjustment rules from non-final evidence_status=${evidenceStatus}. Pass --allow-proxy only for debug output.`);
  }

  const slotRules = capabilities.slots.map((slot) => slotRuleFromCapability(slot, markerManifest.by_slot.get(markerKey(slot)) || null));
  const markerEvidenceReady = Boolean(markerManifest.path)
    && slotRules.length > 0
    && slotRules.every((rule) => rule.marker_ocr.checked && rule.marker_ocr.marker_match);
  const templates = aggregateTemplates(slotRules);
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));
  const rules = {
    ok: true,
    generated_at: new Date().toISOString(),
    evidence_status: isProxy ? "proxy_rules_not_for_automatic_use" : evidenceStatus,
    usable_for_automatic_planner: !isProxy && evidenceStatus === "verified_same_calibration_export" && markerEvidenceReady,
    inputs: {
      capabilities_path: capabilitiesPath,
      source_evidence_status: evidenceStatus,
      marker_manifest_path: markerManifest.path,
      report_path: reportPath,
      output_path: outputPath,
    },
    summary: {
      slot_count: slotRules.length,
      template_count: templates.length,
      allowed_use_counts: {
        main_text: countBy(slotRules, (rule) => rule.allowed_use.main_text),
        support_text: countBy(slotRules, (rule) => rule.allowed_use.support_text),
        number_value: countBy(slotRules, (rule) => rule.allowed_use.number_value),
        decor_text: countBy(slotRules, (rule) => rule.allowed_use.decor_text),
      },
      hard_block_counts: slotRules.reduce((counts, rule) => {
        for (const block of rule.hard_blocks) counts[block] = (counts[block] || 0) + 1;
        return counts;
      }, {}),
      warning_counts: slotRules.reduce((counts, rule) => {
        for (const warning of rule.soft_warnings) counts[warning] = (counts[warning] || 0) + 1;
        return counts;
      }, {}),
      marker_ocr: markerManifest.path ? {
        checked_slots: slotRules.filter((rule) => rule.marker_ocr.checked).length,
        matched_slots: slotRules.filter((rule) => rule.marker_ocr.marker_match).length,
        unmatched_slots: slotRules.filter((rule) => rule.marker_ocr.checked && !rule.marker_ocr.marker_match).length,
        source_summary: markerManifest.summary,
        source_probe: markerManifest.probe,
      } : { checked_slots: 0, matched_slots: 0, unmatched_slots: 0, source_summary: null },
    },
    templates,
    slots: slotRules,
  };

  await writeJson(outputPath, rules);
  await writeText(reportPath, reportMarkdown({ rules, outputPath }));
  console.log(JSON.stringify({
    ok: true,
    evidence_status: rules.evidence_status,
    usable_for_automatic_planner: rules.usable_for_automatic_planner,
    output: outputPath,
    report: reportPath,
    slot_count: rules.summary.slot_count,
    template_count: rules.summary.template_count,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
