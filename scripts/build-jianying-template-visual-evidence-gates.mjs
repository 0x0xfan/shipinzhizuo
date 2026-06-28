import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { VISUAL_EVIDENCE_BLOCKED_USES } from "./jianying-template-visual-evidence-gates.mjs";

const DEFAULT_BLOCKER_REPORT = resolve(
  "workbench_trials",
  "jianying_render_diagnostic_20260626_1",
  "current_blocker_report_20260626.json",
);
const DEFAULT_OUTPUT = resolve("jianying_template_visual_evidence_gates.json");
const DEFAULT_SLOT_REEXTRACT_COMPARISON = resolve(
  "workbench_trials",
  "slot_reextract_comparison_number_candidates_20260626_1.json",
);
const DEFAULT_SLOT_REVIEW_DECISIONS = resolve(
  "workbench_trials",
  "slot_review_decisions_number_candidates_20260626_2.json",
);
const DEFAULT_MANUAL_VISUAL_REVIEW = resolve("jianying_template_manual_visual_review.json");
const DEFAULT_REPORT = resolve("..", "docs", "libraries", "模板视觉证据门禁_2026-06-26.md");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

const readJsonIfExists = async (file) => (file && existsSync(file) ? readJson(file) : null);

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const tableCell = (value) => String(value ?? "").replace(/\|/g, "/");

const slotGate = ({ slotId, text, role, status, evidenceLevel, hardBlocks = [], allowedUses = {} }) => ({
  slot_id: slotId,
  text,
  role,
  visual_status: status,
  evidence_level: evidenceLevel,
  allowed_uses: {
    main_text: allowedUses.main_text || "manual_review",
    support_text: allowedUses.support_text || "manual_review",
    number_value: allowedUses.number_value || "blocked",
  },
  hard_blocks: hardBlocks,
});

const buildTemplateGate = ({ blockerReport = {}, blockerReportPath = "" } = {}) => {
  const templateId = blockerReport.target_template || "";
  const firstFrame = blockerReport.verified_evidence?.static_first_frame_slot_mapping || {};
  const failedLaterSlots = blockerReport.failed_evidence?.later_staggered_slots_visual_verification || {};
  const unverifiedSlots = failedLaterSlots.unverified_slots || [];
  const unverifiedTexts = failedLaterSlots.unverified_texts || [];
  const decision = blockerReport.decision || {};
  const failedEvidence = blockerReport.failed_evidence || {};
  const verifiedEvidence = blockerReport.verified_evidence || {};

  const blockReasons = [
    "mp4_export_failed",
    "preview_playback_failed",
    "later_slots_unverified",
    "current_5_9_render_chain_blocked",
  ].filter((reason) => {
    if (reason === "mp4_export_failed") return failedEvidence.mp4_export?.ok === false;
    if (reason === "preview_playback_failed") return failedEvidence.preview_playback?.ok === false;
    if (reason === "later_slots_unverified") return failedLaterSlots.ok === false;
    if (reason === "current_5_9_render_chain_blocked") return decision.requires_external_state_change;
    return true;
  });

  const slots = [];
  if (firstFrame.mapped_slot) {
    slots.push(
      slotGate({
        slotId: firstFrame.mapped_slot,
        text: firstFrame.text || "",
        role: "main_bigtext",
        status: "static_first_frame_limited_only",
        evidenceLevel: firstFrame.evidence_level || "static_jianying_ui_screenshot_limited",
        hardBlocks: [
          "not_full_replacement_stress_visual_pass",
          "later_timeline_not_verified",
          "not_valid_for_number_value_auto_use",
        ],
      }),
    );
  }
  for (const [index, slotId] of unverifiedSlots.entries()) {
    slots.push(
      slotGate({
        slotId,
        text: unverifiedTexts[index] || "",
        role: slotId.endsWith("4_0") ? "decor_or_code" : "support_text",
        status: "unverified_due_render_chain_blocker",
        evidenceLevel: "missing_later_frame_visual_evidence",
        hardBlocks: [
          "later_slot_not_visually_verified",
          "static_seek_failed_current_5_9_runtime",
          ...(slotId.endsWith("4_0") ? ["code_slot_not_for_cjk_meaning"] : []),
        ],
      }),
    );
  }

  return {
    template_id: templateId,
    target_draft: blockerReport.target_draft || "",
    diagnostic_drafts: blockerReport.diagnostic_drafts || [],
    source_blocker_report: blockerReportPath,
    gate_status: "active_block",
    gate_scope: "number_conversion_and_replacement_visual_qualification",
    planner_policy: {
      automatic_planner_allowed: true,
      blocked_uses: VISUAL_EVIDENCE_BLOCKED_USES,
      block_reasons: blockReasons,
      manual_review_uses: ["general_text", "support_text"],
      requires_external_state_change: Boolean(decision.requires_external_state_change),
    },
    decisions: {
      promote_to_strict_number_main: Boolean(decision.promote_mb2_to_strict_number_main),
      use_as_production_number_template: Boolean(decision.use_mb2_as_production_number_template),
      planner_can_use_first_frame_mapping_only: Boolean(decision.planner_can_use_first_frame_mapping_only),
      continue_same_5_9_export_play_or_seek_attempts: Boolean(decision.continue_same_5_9_export_play_or_seek_attempts),
    },
    evidence: {
      draft_json_validation_ok: Boolean(verifiedEvidence.draft_json_validation?.ok),
      static_first_frame_slot_mapping_ok: Boolean(firstFrame.ok),
      static_first_frame_evidence_level: firstFrame.evidence_level || "",
      static_first_frame_mapped_slot: firstFrame.mapped_slot || "",
      mp4_export_ok: Boolean(failedEvidence.mp4_export?.ok),
      preview_playback_ok: Boolean(failedEvidence.preview_playback?.ok),
      plain_text_static_seek_ok: Boolean(failedEvidence.plain_text_static_seek?.ok),
      known_crash_signature:
        failedEvidence.mp4_export?.known_signature || failedEvidence.preview_playback?.known_signature || "",
    },
    slots,
    required_next_evidence: blockerReport.needed_input_or_state_change || [],
  };
};

const buildSlotReextractGates = ({ comparison = {}, comparisonPath = "" } = {}) => {
  const rows = Array.isArray(comparison.rows) ? comparison.rows : [];
  const relevantRows = rows.filter((row) =>
    row.status === "still_unmatched_after_tight_roi"
    || (row.status === "improved_to_marker_match" && !row.strict_number_planner_allowed),
  );
  const byTemplate = new Map();
  for (const row of relevantRows) {
    const templateId = row.template_id || "";
    if (!templateId) continue;
    if (!byTemplate.has(templateId)) byTemplate.set(templateId, []);
    byTemplate.get(templateId).push(row);
  }
  return [...byTemplate.entries()].map(([templateId, templateRows]) => {
    const hasStillUnmatched = templateRows.some((row) => row.status === "still_unmatched_after_tight_roi");
    const hasImprovedButNotStrict = templateRows.some((row) => row.status === "improved_to_marker_match" && !row.strict_number_planner_allowed);
    const blockReasons = [
      hasStillUnmatched ? "slot_windows_ocr_unmatched_after_tight_roi" : "",
      hasImprovedButNotStrict ? "slot_matched_but_not_strict_number_ready" : "",
      "strict_number_planner_allowed_zero",
    ].filter(Boolean);
    return {
      template_id: templateId,
      target_draft: comparison?.inputs?.reextract_marker_manifest_path || "",
      diagnostic_drafts: [],
      source_blocker_report: comparisonPath,
      gate_status: "active_block",
      gate_scope: "number_candidate_slot_visual_confirmation",
      planner_policy: {
        automatic_planner_allowed: true,
        blocked_uses: [
          "strict_number_main",
          "production_number_template",
          "number_value",
          "number_main_conversion",
        ],
        block_reasons: blockReasons,
        manual_review_uses: ["general_text", "support_text"],
        requires_external_state_change: hasStillUnmatched,
      },
      decisions: {
        promote_to_strict_number_main: false,
        use_as_production_number_template: false,
        planner_can_use_first_frame_mapping_only: false,
        continue_same_5_9_export_play_or_seek_attempts: false,
      },
      evidence: {
        target_slot_count: templateRows.length,
        improved_to_marker_match_count: templateRows.filter((row) => row.status === "improved_to_marker_match").length,
        still_unmatched_after_tight_roi_count: templateRows.filter((row) => row.status === "still_unmatched_after_tight_roi").length,
        strict_number_planner_allowed_count: templateRows.filter((row) => row.strict_number_planner_allowed).length,
        source_video_based_on_same_exported_mp4: true,
        ocr_path_exhausted: hasStillUnmatched,
      },
      slots: templateRows.map((row) =>
        slotGate({
          slotId: row.slot_id || "",
          text: row.marker || "",
          role: row.status === "improved_to_marker_match" ? "number_or_main_text" : "unmatched_text_slot",
          status: row.status === "improved_to_marker_match"
            ? "marker_matched_after_targeted_reextract_but_not_strict_number_ready"
            : "windows_ocr_unmatched_after_tight_roi",
          evidenceLevel: "same_exported_mp4_tight_roi_windows_ocr",
          hardBlocks: [
            row.status || "unknown_reextract_status",
            row.status === "still_unmatched_after_tight_roi" ? "non_ocr_visual_confirmation_required" : "",
            "not_valid_for_strict_number_template",
          ].filter(Boolean),
          allowedUses: {
            main_text: "manual_review",
            support_text: "manual_review",
            number_value: "blocked",
          },
        }),
      ),
      required_next_evidence: hasStillUnmatched
        ? [
          "Non-OCR visual confirmation from the same exported MP4 frames or a separate visual model path.",
          "Or explicit manual visual confirmation for the exact slot contact sheet.",
          "Do not keep retrying the same Windows OCR + tight ROI path for these slots.",
        ]
        : [
          "Downstream visual-weight, slot-capacity, and number-template pool checks must pass before production use.",
        ],
    };
  });
};

const reviewDecisionBlocksTemplate = (template = {}) =>
  template.automatic_planner_allowed === false
  || [
    "manual_visual_confirmation_required",
    "template_recalibration_required",
    "roi_repair_candidate",
    "ocr_normalization_retest_candidate",
  ].includes(template.template_decision);

const buildSlotReviewDecisionGates = ({ decisions = {}, decisionsPath = "" } = {}) => {
  const templates = Array.isArray(decisions.templates) ? decisions.templates : [];
  const slots = Array.isArray(decisions.slots) ? decisions.slots : [];
  return templates.filter(reviewDecisionBlocksTemplate).map((template) => {
    const templateSlots = slots.filter((slot) => slot.template_id === template.template_id);
    const blockReasons = [
      template.template_decision || "slot_review_blocks_template",
      ...(template.reasons || []),
      decisions.summary?.strict_number_planner_allowed_count === 0 ? "strict_number_planner_allowed_zero" : "",
      template.automatic_mapping_allowed === false ? "automatic_mapping_not_allowed" : "",
    ].filter(Boolean);
    return {
      template_id: template.template_id || "",
      target_draft: decisions?.inputs?.review_path || "",
      diagnostic_drafts: [],
      source_blocker_report: decisionsPath,
      gate_status: "active_block",
      gate_scope: "slot_review_decision_visual_confirmation",
      planner_policy: {
        automatic_planner_allowed: true,
        blocked_uses: VISUAL_EVIDENCE_BLOCKED_USES,
        block_reasons: [...new Set(blockReasons)],
        manual_review_uses: ["general_text", "support_text"],
        requires_external_state_change: true,
      },
      decisions: {
        promote_to_strict_number_main: false,
        use_as_production_number_template: false,
        planner_can_use_first_frame_mapping_only: false,
        continue_same_5_9_export_play_or_seek_attempts: false,
      },
      evidence: {
        slot_count: template.slot_count || templateSlots.length,
        matched_count: template.matched_count || 0,
        unmatched_count: template.unmatched_count || 0,
        automatic_mapping_allowed: Boolean(template.automatic_mapping_allowed),
        automatic_planner_allowed: Boolean(template.automatic_planner_allowed),
        strict_number_planner_allowed_count: decisions.summary?.strict_number_planner_allowed_count || 0,
        contact_sheet: template.contact_sheet || "",
      },
      slots: templateSlots.map((slot) =>
        slotGate({
          slotId: slot.slot_id || "",
          text: slot.marker || "",
          role: slot.role || "reviewed_text_slot",
          status: slot.visual_decision || slot.slot_mapping_status || "manual_visual_confirmation_required",
          evidenceLevel: "same_exported_mp4_slot_ocr_review",
          hardBlocks: [
            slot.visual_decision || "manual_visual_confirmation_required",
            slot.slot_mapping_status || "",
            ...(slot.reasons || []),
            ...(slot.risk_tags || []),
            "not_valid_for_strict_number_template",
          ].filter(Boolean),
          allowedUses: {
            main_text: "manual_review",
            support_text: "manual_review",
            number_value: "blocked",
          },
        }),
      ),
      required_next_evidence: [
        "Manual visual confirmation for the exact slot contact sheet or a different visual/OCR path.",
        "Do not repeat the same replacement-stress draft as the next step.",
        "Keep strict number planner disabled until three templates have real visual qualification.",
      ],
    };
  });
};

const manualReviewBlockedUses = (template = {}) => {
  const status = template.planner_status || "";
  if (status === "limited_auto") {
    return [
      "strict_number_main",
      "production_number_template",
      "number_value",
      "number_main_conversion",
      "single_static_keyword_hold",
      "long_hold",
    ];
  }
  if (status === "support_only") {
    return [
      "automatic_main_screen",
      "strict_number_main",
      "production_number_template",
      "number_value",
      "number_main_conversion",
      "large_number_emphasis",
    ];
  }
  if (status === "blocked") {
    return [
      "automatic_main_screen",
      "keyword_main",
      "strict_number_main",
      "production_number_template",
      "number_value",
      "number_main_conversion",
      "replacement_stress_visual_pass",
      "long_hold",
    ];
  }
  return [
    "automatic_main_screen",
    "strict_number_main",
    "production_number_template",
    "number_value",
    "number_main_conversion",
  ];
};

const buildManualVisualReviewGates = ({ manualReview = {}, manualReviewPath = "" } = {}) => {
  const templates = Array.isArray(manualReview.templates) ? manualReview.templates : [];
  const additionalEvidenceByTemplate = new Map(
    (Array.isArray(manualReview.additional_evidence) ? manualReview.additional_evidence : [])
      .filter((item) => item?.template_id)
      .map((item) => [item.template_id, item]),
  );
  return templates
    .filter((template) => template.planner_status && template.planner_status !== "allow")
    .map((template) => {
      const templateId = template.template_id || "";
      const evidence = additionalEvidenceByTemplate.get(templateId) || manualReview.evidence || {};
      const blockedUses = manualReviewBlockedUses(template);
      return {
        template_id: templateId,
        target_draft: evidence.draft_name || "",
        diagnostic_drafts: [],
        source_blocker_report: manualReviewPath,
        gate_status: template.planner_status === "limited_auto" ? "active_limited_allow" : "active_block",
        gate_scope: "manual_visual_review",
        planner_policy: {
          automatic_planner_allowed: template.planner_status === "limited_auto",
          blocked_uses: blockedUses,
          block_reasons: [...new Set([template.planner_status || "manual_visual_review", ...(template.reasons || [])])],
          manual_review_uses: template.allowed_uses || [],
          requires_external_state_change: ["blocked", "manual_review_required"].includes(template.planner_status),
        },
        decisions: {
          promote_to_strict_number_main: false,
          use_as_production_number_template: false,
          planner_can_use_first_frame_mapping_only: template.planner_status === "limited_auto",
          continue_same_5_9_export_play_or_seek_attempts: false,
        },
        evidence: {
          video_path: evidence.video_path || "",
          analysis_path: evidence.analysis_path || "",
          contact_sheet_dir: evidence.contact_sheet_dir || "",
          contact_sheet: evidence.contact_sheet || "",
          review_basis: evidence.review_basis || "",
          manual_visual_review_status: template.planner_status || "",
          allowed_uses: template.allowed_uses || [],
          blocked_uses: template.blocked_uses || [],
        },
        slots: [],
        required_next_evidence: template.planner_status === "limited_auto"
          ? [
            "Use only when planner preserves the template's phase-aware internal slot relationship.",
            "Do not use as strict number, long hold, or static keyword-only template.",
          ]
          : [
            "Manual visual approval or template recalibration is required before default automatic planner use.",
          ],
      };
    });
};

const renderReport = (gates) => {
  const lines = [
    "# 模板视觉证据门禁",
    "",
    `- 生成时间：${gates.generated_at}`,
    `- 门禁状态：\`${gates.evidence_status}\``,
    `- 模板数：${gates.summary.template_count}`,
    `- 主用途阻断：${gates.summary.blocked_use_count}`,
    "",
    "## 用途边界",
    "",
    "- 这个文件不是视觉图谱，也不是模板能力表；它只记录已经发生的真实视觉验证失败或证据不足。",
    "- 如果一个模板在这里被阻断，后续 planner / preflight / 数字模板审计必须优先服从这里的结论。",
    "- 对 `mb2` 当前只阻断数字主屏、生产数字模板、数字替换压力通过等用途；普通文本用途仍需要继续服从稳定性、替换图谱和槽位微调规则。",
    "",
    "## 模板门禁",
    "",
    "| 模板 | 状态 | 阻断用途 | 原因 | 需要外部状态变化 | 来源 |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const gate of gates.templates) {
    lines.push(
      `| \`${tableCell(gate.template_id)}\` | \`${tableCell(gate.gate_status)}\` | ${tableCell(gate.planner_policy.blocked_uses.join("<br>"))} | ${tableCell(gate.planner_policy.block_reasons.join("<br>"))} | ${gate.planner_policy.requires_external_state_change ? "是" : "否"} | \`${tableCell(gate.source_blocker_report)}\` |`,
    );
  }
  lines.push(
    "",
    "## 槽位门禁",
    "",
    "| 模板 | 槽位 | 文本 | 视觉状态 | 证据级别 | 数字用途 | 阻断原因 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const gate of gates.templates) {
    for (const slot of gate.slots || []) {
      lines.push(
        `| \`${tableCell(gate.template_id)}\` | \`${tableCell(slot.slot_id)}\` | ${tableCell(slot.text)} | \`${tableCell(slot.visual_status)}\` | \`${tableCell(slot.evidence_level)}\` | \`${tableCell(slot.allowed_uses.number_value)}\` | ${tableCell(slot.hard_blocks.join("<br>"))} |`,
      );
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const blockerReportPath = resolve(readOption("blocker-report", DEFAULT_BLOCKER_REPORT));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));
  const slotReextractComparisonPath = resolve(readOption(
    "slot-reextract-comparison",
    existsSync(DEFAULT_SLOT_REEXTRACT_COMPARISON) ? DEFAULT_SLOT_REEXTRACT_COMPARISON : "",
  ));
  const slotReviewDecisionsPath = resolve(readOption(
    "slot-review-decisions",
    existsSync(DEFAULT_SLOT_REVIEW_DECISIONS) ? DEFAULT_SLOT_REVIEW_DECISIONS : "",
  ));
  const manualVisualReviewPath = resolve(readOption(
    "manual-visual-review",
    existsSync(DEFAULT_MANUAL_VISUAL_REVIEW) ? DEFAULT_MANUAL_VISUAL_REVIEW : "",
  ));
  const blockerReport = await readJson(blockerReportPath);
  const slotReextractComparison = await readJsonIfExists(slotReextractComparisonPath);
  const slotReviewDecisions = await readJsonIfExists(slotReviewDecisionsPath);
  const manualVisualReview = await readJsonIfExists(manualVisualReviewPath);
  const templateGate = buildTemplateGate({ blockerReport, blockerReportPath });
  const slotReextractGates = slotReextractComparison
    ? buildSlotReextractGates({ comparison: slotReextractComparison, comparisonPath: slotReextractComparisonPath })
    : [];
  const slotReviewDecisionGates = slotReviewDecisions
    ? buildSlotReviewDecisionGates({ decisions: slotReviewDecisions, decisionsPath: slotReviewDecisionsPath })
    : [];
  const manualVisualReviewGates = manualVisualReview
    ? buildManualVisualReviewGates({ manualReview: manualVisualReview, manualReviewPath: manualVisualReviewPath })
    : [];
  const templates = [
    ...(templateGate.template_id ? [templateGate] : []),
    ...slotReextractGates,
    ...slotReviewDecisionGates,
    ...manualVisualReviewGates,
  ];
  const gates = {
    ok: true,
    generated_at: new Date().toISOString(),
    evidence_status: "active_visual_evidence_gate",
    usable_for_planner_gate: true,
    inputs: {
      blocker_report_path: blockerReportPath,
      slot_reextract_comparison_path: slotReextractComparisonPath,
      slot_review_decisions_path: slotReviewDecisionsPath,
      manual_visual_review_path: manualVisualReviewPath,
      output_path: outputPath,
      report_path: reportPath,
    },
    summary: {
      template_count: templates.length,
      blocked_use_count: templates.reduce((count, gate) => count + (gate.planner_policy?.blocked_uses || []).length, 0),
      blocked_slot_count: templates.reduce(
        (count, gate) => count + (gate.slots || []).filter((slot) => slot.allowed_uses.number_value === "blocked").length,
        0,
      ),
      requires_external_state_change_count: templates.filter((gate) => gate.planner_policy?.requires_external_state_change).length,
    },
    templates,
  };

  await writeJson(outputPath, gates);
  await writeText(reportPath, renderReport(gates));
  console.log(
    JSON.stringify(
      {
        ok: gates.ok,
        output: outputPath,
        report: reportPath,
        summary: gates.summary,
      },
      null,
      2,
    ),
  );
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
