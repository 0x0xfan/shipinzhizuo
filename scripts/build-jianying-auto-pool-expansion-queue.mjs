import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readJson = async (file, fallback = null) => {
  if (!file || !existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, "utf8"));
};

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const visualGateBlocks = (template, use) => new Set(template.visual_gate_blocked_uses || []).has(use);

const itemBase = (template, priority, action, reasons = []) => ({
  template_id: template.template_id,
  template_name: template.template_name,
  category: template.category || "",
  planner_status: template.planner_status || "",
  automatic_use_level: template.automatic_use_level || "",
  priority,
  action,
  reasons,
  evidence: {
    has_original_visual_atlas: Boolean(template.has_original_visual_atlas),
    has_replacement_visual_evidence: Boolean(template.has_replacement_visual_evidence),
    has_slot_capabilities: Boolean(template.has_slot_capabilities),
    has_adjustment_rules: Boolean(template.has_adjustment_rules),
    visual_gate_blocked_uses: template.visual_gate_blocked_uses || [],
    manual_visual_review_status: template.manual_visual_review_status || "",
    main_candidate_slot_count: Number(template.main_candidate_slot_count || 0),
    support_candidate_slot_count: Number(template.support_candidate_slot_count || 0),
    number_candidate_slot_count: Number(template.number_candidate_slot_count || 0),
  },
});

const sortQueue = (items) =>
  items.sort((a, b) =>
    a.priority - b.priority ||
    String(a.template_id).localeCompare(String(b.template_id), "en", { numeric: true }),
  );

const renderTable = (items) => {
  if (!items.length) return "_None._\n";
  const lines = [
    "| priority | template | level | status | action | reasons |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const item of items) {
    lines.push(
      `| ${item.priority} | ${item.template_id} | ${item.automatic_use_level || "-"} | ${item.planner_status || "-"} | ${item.action} | ${(item.reasons || []).join(", ")} |`,
    );
  }
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const coveragePath = resolve(readOption("coverage", "jianying_template_calibration_coverage.json"));
  const outputPath = resolve(readOption("output", "jianying_auto_pool_expansion_queue.json"));
  const reportPath = resolve(
    readOption("report", join("..", "docs", "libraries", `auto_template_pool_expansion_queue_${new Date().toISOString().slice(0, 10)}.md`)),
  );
  const coverage = await readJson(coveragePath, null);
  if (!coverage?.templates?.length) throw new Error(`Invalid coverage input: ${coveragePath}`);

  const queues = {
    text_ready_number_blocked: [],
    limited_auto_available: [],
    replacement_stress_ready_next: [],
    slot_mapping_needed: [],
    original_visual_atlas_needed: [],
    manual_visual_review_needed: [],
    replacement_gate_or_runtime_blocked: [],
    stale_or_unreadable_template: [],
    support_or_manual_only_later: [],
  };

  for (const template of coverage.templates) {
    const level = String(template.automatic_use_level || "");
    const hasMainOrSupportSlot = Number(template.main_candidate_slot_count || 0) > 0 || Number(template.support_candidate_slot_count || 0) > 0;
    const blocksReplacementStress = visualGateBlocks(template, "replacement_stress_visual_pass");
    const blocksAutoMain = visualGateBlocks(template, "automatic_main_screen");
    const hasManualReviewStatus = Boolean(template.manual_visual_review_status);
    const textReadyNumberBlocked = ["text_auto_ready_number_blocked", "text_limited_ready_number_blocked"].includes(
      template.planner_status,
    );
    const limitedAutoAvailable = template.planner_status === "limited_auto_after_manual_review";
    const staleOrUnreadable = ["missing_current_catalog_entry", "unreadable_current_template"].includes(
      template.planner_status,
    );

    if (staleOrUnreadable) {
      queues.stale_or_unreadable_template.push(
        itemBase(template, 45, "Restore the current template draft or remove stale evidence from tracking.", [
          template.planner_status,
          template.has_current_catalog_entry === false ? "missing_from_current_catalog" : "current_template_unreadable",
        ]),
      );
      continue;
    }

    if (textReadyNumberBlocked) {
      queues.text_ready_number_blocked.push(
        itemBase(template, 5, "Allow only non-number main-text use; keep number-value screens blocked.", [
          template.planner_status,
          "number_use_blocked_by_visual_gate",
        ]),
      );
      continue;
    }

    if (limitedAutoAvailable) {
      queues.limited_auto_available.push(
        itemBase(template, 7, "Allow only phase-aware short non-number use; keep long-hold, static-keyword, and number uses blocked.", [
          "limited_auto_after_manual_review",
          "manual_visual_review_resolved_with_restrictions",
        ]),
      );
      continue;
    }

    if (blocksReplacementStress || template.planner_status === "blocked_by_replacement_visual_gate") {
      queues.replacement_gate_or_runtime_blocked.push(
        itemBase(template, 40, "Resolve render-chain/manual visual gate before reuse.", [
          blocksReplacementStress ? "replacement_stress_visual_pass_blocked" : "replacement_gate_status",
          template.visual_gate?.requires_external_state_change ? "requires_external_state_change" : "manual_confirmation_or_retest",
        ]),
      );
      continue;
    }

    if (!template.has_original_visual_atlas) {
      queues.original_visual_atlas_needed.push(
        itemBase(template, 30, "Export original-template visual reel and rebuild original visual atlas.", ["missing_original_visual_atlas"]),
      );
      continue;
    }

    if (!template.has_adjustment_rules || !template.has_slot_capabilities) {
      queues.slot_mapping_needed.push(
        itemBase(template, 20, "Run slot calibration and build slot adjustment rules.", [
          !template.has_slot_capabilities ? "missing_slot_capabilities" : "",
          !template.has_adjustment_rules ? "missing_slot_adjustment_rules" : "",
        ].filter(Boolean)),
      );
      continue;
    }

    if (hasManualReviewStatus || blocksAutoMain) {
      queues.manual_visual_review_needed.push(
        itemBase(template, 35, "Resolve manual visual review before automatic planner use.", [
          template.manual_visual_review_status || "visual_gate_blocks_auto_main",
        ]),
      );
      continue;
    }

    if (
      !template.has_replacement_visual_evidence &&
      ["candidate", "limited"].includes(level) &&
      hasMainOrSupportSlot
    ) {
      queues.replacement_stress_ready_next.push(
        itemBase(template, 10, "Run replacement-stress export, MP4 analysis, and visual gate rebuild.", [
          "missing_replacement_visual_atlas",
          level === "limited" ? "limited_auto_candidate" : "candidate_auto_candidate",
        ]),
      );
      continue;
    }

    if (!template.has_replacement_visual_evidence) {
      queues.support_or_manual_only_later.push(
        itemBase(template, 50, "Keep out of automatic main-screen pool; revisit after nearer templates pass.", [
          "manual_or_support_only",
          level || "no_automatic_use_level",
        ]),
      );
    }
  }

  for (const key of Object.keys(queues)) queues[key] = sortQueue(queues[key]);

  const summary = {
    template_count: coverage.templates.length,
    current_auto_ready_count: Number(coverage.summary?.auto_ready_count || 0),
    current_text_ready_number_blocked_count: Number(coverage.summary?.text_ready_number_blocked_count || 0),
    current_limited_auto_count: Number(coverage.summary?.limited_auto_count || 0),
    text_ready_number_blocked_count: queues.text_ready_number_blocked.length,
    limited_auto_available_count: queues.limited_auto_available.length,
    replacement_stress_ready_next_count: queues.replacement_stress_ready_next.length,
    slot_mapping_needed_count: queues.slot_mapping_needed.length,
    original_visual_atlas_needed_count: queues.original_visual_atlas_needed.length,
    manual_visual_review_needed_count: queues.manual_visual_review_needed.length,
    replacement_gate_or_runtime_blocked_count: queues.replacement_gate_or_runtime_blocked.length,
    stale_or_unreadable_template_count: queues.stale_or_unreadable_template.length,
    support_or_manual_only_later_count: queues.support_or_manual_only_later.length,
    strict_number_pool_ok: Boolean(coverage.summary?.number_template_summary?.ok),
    strict_number_qualified_count: Number(coverage.summary?.number_template_summary?.qualified_count || 0),
  };

  const output = {
    ok: false,
    generated_at: new Date().toISOString(),
    purpose: "Rank current Jianying templates by the missing evidence needed before automatic planner use.",
    inputs: {
      coverage_path: coveragePath,
    },
    summary,
    queues,
    recommended_execution_order: [
      "text_ready_number_blocked",
      "limited_auto_available",
      "replacement_stress_ready_next",
      "slot_mapping_needed",
      "original_visual_atlas_needed",
      "manual_visual_review_needed",
      "replacement_gate_or_runtime_blocked",
      "stale_or_unreadable_template",
      "support_or_manual_only_later",
    ],
  };
  output.ok =
    summary.current_auto_ready_count > 0 &&
    summary.replacement_stress_ready_next_count === 0 &&
    summary.slot_mapping_needed_count === 0 &&
    summary.original_visual_atlas_needed_count === 0 &&
    summary.manual_visual_review_needed_count === 0 &&
    summary.replacement_gate_or_runtime_blocked_count === 0;

  const report = [
    "# Auto Template Pool Expansion Queue",
    "",
    `Generated: ${output.generated_at}`,
    "",
    "## Summary",
    "",
    `- Current auto-ready templates: ${summary.current_auto_ready_count}`,
    `- Current non-number text-ready templates with number gate blocked: ${summary.current_text_ready_number_blocked_count}`,
    `- Current limited-auto templates: ${summary.current_limited_auto_count}`,
    `- Text-ready but number-blocked: ${summary.text_ready_number_blocked_count}`,
    `- Limited-auto available with restrictions: ${summary.limited_auto_available_count}`,
    `- Replacement-stress ready next: ${summary.replacement_stress_ready_next_count}`,
    `- Slot mapping needed: ${summary.slot_mapping_needed_count}`,
    `- Original visual atlas needed: ${summary.original_visual_atlas_needed_count}`,
    `- Manual visual review needed: ${summary.manual_visual_review_needed_count}`,
    `- Replacement/runtime gate blocked: ${summary.replacement_gate_or_runtime_blocked_count}`,
    `- Stale/missing current template entries: ${summary.stale_or_unreadable_template_count}`,
    `- Support/manual-only later: ${summary.support_or_manual_only_later_count}`,
    `- Strict number pool: ${summary.strict_number_qualified_count}/3 qualified`,
    "",
    "## 0. Text Ready But Number Blocked",
    "",
    renderTable(queues.text_ready_number_blocked),
    "## 1. Limited Auto Available",
    "",
    renderTable(queues.limited_auto_available),
    "## 2. Replacement Stress Ready Next",
    "",
    renderTable(queues.replacement_stress_ready_next),
    "## 3. Slot Mapping Needed",
    "",
    renderTable(queues.slot_mapping_needed),
    "## 4. Original Visual Atlas Needed",
    "",
    renderTable(queues.original_visual_atlas_needed),
    "## 5. Manual Visual Review Needed",
    "",
    renderTable(queues.manual_visual_review_needed),
    "## 6. Replacement Or Runtime Gate Blocked",
    "",
    renderTable(queues.replacement_gate_or_runtime_blocked),
    "## 7. Stale Or Unreadable Template",
    "",
    renderTable(queues.stale_or_unreadable_template),
    "## 8. Support Or Manual Only Later",
    "",
    renderTable(queues.support_or_manual_only_later),
  ].join("\n");

  await writeJson(outputPath, output);
  await writeText(reportPath, `${report}\n`);

  console.log(JSON.stringify({ ok: output.ok, output: outputPath, report: reportPath, summary }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
