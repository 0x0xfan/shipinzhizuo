import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DEFAULT_NUMBER_CAPABILITIES = resolve("jianying_number_template_capabilities.json");
const DEFAULT_OUTPUT = resolve("jianying_number_template_retest_queue.json");
const DEFAULT_REPORT = resolve("..", "docs", "libraries", "数字模板重测队列_2026-06-26.md");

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

const tableCell = (value) => String(value ?? "").replace(/\|/g, "/");

const priorityRank = (priority = "") =>
  ({
    A_retest_first: 10,
    B_structure_review: 20,
    C_margin_or_layout_review: 30,
    Z_blocked_current_visual_evidence: 90,
  })[priority] ?? 50;

const riskLevel = (candidate = {}) => {
  if (candidate.blocked_by_visual_evidence) return "blocked";
  const risks = new Set(candidate.risk_tags || []);
  if (risks.has("margin_risk") || risks.has("margin_risk_window")) return "high_margin_or_layout_risk";
  if (risks.has("very_short_visible_window") || risks.has("duration_too_long_for_motion")) return "timing_motion_risk";
  if (risks.has("marker_not_ocr_verified")) return "ocr_marker_risk";
  return "candidate";
};

const nextAction = (candidate = {}) => {
  if (candidate.blocked_by_visual_evidence) return "external_state_change_required_before_retest";
  return "build_number_conversion_stress_draft_then_export_mp4";
};

const toQueueItem = (candidate = {}, index = 0) => ({
  template_id: candidate.template_id,
  current_category: candidate.current_category || "",
  priority: candidate.priority || "",
  queue_rank: index + 1,
  blocked_by_visual_evidence: Boolean(candidate.blocked_by_visual_evidence),
  risk_level: riskLevel(candidate),
  next_action: nextAction(candidate),
  visual_weight: candidate.visual_weight || "",
  bbox: candidate.bbox || {},
  use_level: candidate.use_level || "",
  slot_adjustment_use_level: candidate.slot_adjustment_use_level || "",
  main_candidate_slots: candidate.main_candidate_slots || [],
  risk_tags: candidate.risk_tags || [],
  visual_evidence_gate: candidate.visual_evidence_gate || null,
  original_text: candidate.original_text || "",
});

const renderReport = (queue) => {
  const lines = [
    "# 数字主模板重测队列",
    "",
    `- 生成时间：${queue.generated_at}`,
    `- 来源：\`${queue.inputs.number_capabilities_path}\``,
    `- 候选总数：${queue.summary.total_candidates}`,
    `- 下一轮压力测试模板：${queue.summary.next_stress_template_ids.map((id) => `\`${id}\``).join(", ") || "无"}`,
    "",
    "## 结论",
    "",
    "- 当前严格主数字模板池仍然不合格，不能生成生产业务草稿。",
    "- `mb2` 当前被视觉证据门禁阻断，不进入下一轮自动重测。",
    "- 下一轮只生成候选压力测试草稿，不等同于视觉合格；必须再由剪映导出 MP4 并逐帧分析。",
    "",
    "## 下一轮命令",
    "",
    "```powershell",
    queue.next_commands.build_stress_draft,
    "```",
    "",
    "导出 MP4 后再运行：",
    "",
    "```powershell",
    queue.next_commands.analyze_exported_video,
    queue.next_commands.build_replacement_atlas,
    "```",
    "",
    "## 队列",
    "",
    "| 排名 | 模板 | 优先级 | 状态 | 风险 | 主槽 | 视觉 | bbox | 下一步 |",
    "| ---: | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const item of queue.queue) {
    lines.push(
      `| ${item.queue_rank} | \`${tableCell(item.template_id)}\` | \`${tableCell(item.priority)}\` | ${item.blocked_by_visual_evidence ? "blocked" : "ready"} | ${tableCell(item.risk_level)} | ${tableCell(item.main_candidate_slots.join("<br>"))} | ${tableCell(item.visual_weight)} | ${tableCell(`${item.bbox.width || 0} x ${item.bbox.height || 0}`)} | ${tableCell(item.next_action)} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const capabilitiesPath = resolve(readOption("number-capabilities", DEFAULT_NUMBER_CAPABILITIES));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));
  const draftName = readOption("draft-name", "template_number_conversion_candidates_20260626_2");
  const maxCandidates = Math.max(1, Number(readOption("max-candidates", "6")) || 6);
  const capabilities = await readJson(capabilitiesPath);
  const conversionCandidates = Array.isArray(capabilities.conversion_candidates) ? capabilities.conversion_candidates : [];
  const queue = conversionCandidates
    .map(toQueueItem)
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.template_id.localeCompare(b.template_id, "en", { numeric: true }))
    .map((item, index) => ({ ...item, queue_rank: index + 1 }));
  const nextStress = queue
    .filter((item) => !item.blocked_by_visual_evidence && item.next_action === "build_number_conversion_stress_draft_then_export_mp4")
    .slice(0, maxCandidates);
  const only = nextStress.map((item) => item.template_id).join(",");
  const buildStressDraft = only
    ? `npm.cmd run build:jianying-template-replacement-stress-reel -- --only ${only} --stress-case number_main_conversion --name ${draftName}`
    : "";
  const exportedVideo = `E:\\桌面\\${draftName}.mp4`;
  const analysisOutput = `workbench_trials\\video_analysis\\${draftName}`;
  const queuePayload = {
    ok: Boolean(nextStress.length),
    generated_at: new Date().toISOString(),
    inputs: {
      number_capabilities_path: capabilitiesPath,
      source_summary: capabilities.summary || {},
    },
    summary: {
      total_candidates: queue.length,
      blocked_by_visual_evidence_count: queue.filter((item) => item.blocked_by_visual_evidence).length,
      next_stress_template_ids: nextStress.map((item) => item.template_id),
      strict_number_pool_ok: Boolean(capabilities.summary?.ok),
      strict_number_qualified_count: Number(capabilities.summary?.qualified_count || 0),
    },
    next_commands: {
      build_stress_draft: buildStressDraft,
      expected_export_video: exportedVideo,
      analyze_exported_video: `npm.cmd run analyze:exported-video -- --video "${exportedVideo}" --draft ${draftName} --fps 12 --sample-interval 0.25 --output ${analysisOutput}`,
      build_replacement_atlas: `npm.cmd run build:jianying-template-visual-atlas -- --analysis ${analysisOutput}\\video_analysis.json --output jianying_template_replacement_visual_atlas.json --report ..\\docs\\libraries\\模板替换压力视觉图谱_2026-06-26.md`,
    },
    queue,
  };

  await writeJson(outputPath, queuePayload);
  await writeText(reportPath, renderReport(queuePayload));
  console.log(JSON.stringify({
    ok: queuePayload.ok,
    output: outputPath,
    report: reportPath,
    next_stress_template_ids: queuePayload.summary.next_stress_template_ids,
    build_stress_draft: queuePayload.next_commands.build_stress_draft,
  }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
