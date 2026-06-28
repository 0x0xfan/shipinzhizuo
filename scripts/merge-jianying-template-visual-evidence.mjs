import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);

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

const readArray = (data = {}, keys = []) => {
  for (const key of keys) {
    if (Array.isArray(data[key])) return data[key];
  }
  return Array.isArray(data) ? data : [];
};

const idOf = (item = {}) => item.template_id || item.id || "";

const countBy = (items = [], getter = (item) => item) => {
  const counts = {};
  for (const item of items) {
    const key = getter(item) || "unknown";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const countTags = (items = [], key = "risk_tags") => {
  const counts = {};
  for (const item of items) {
    for (const tag of item[key] || []) counts[tag] = (counts[tag] || 0) + 1;
  }
  return counts;
};

const mergeTemplateRows = async (files = [], keys = []) => {
  const byTemplate = new Map();
  const sources = [];
  for (const rawFile of files) {
    const file = resolve(rawFile);
    const payload = await readJson(file);
    const rows = readArray(payload, keys);
    sources.push({ file, count: rows.length });
    for (const row of rows) {
      const templateId = idOf(row);
      if (!templateId) continue;
      byTemplate.set(templateId, {
        ...row,
        evidence_source_file: file,
      });
    }
  }
  return {
    sources,
    templates: [...byTemplate.values()].sort((a, b) =>
      idOf(a).localeCompare(idOf(b), "en", { numeric: true }),
    ),
  };
};

const atlasSummary = (templates = []) => ({
  template_count: templates.length,
  manual_review_count: templates.filter((item) => item.recommended_policy?.needs_manual_review).length,
  visual_weight_counts: countBy(templates, (item) => item.metrics?.visual_weight),
  motion_counts: countBy(templates, (item) => item.motion_profile),
  risk_tag_counts: countTags(templates),
});

const feedbackSummary = (templates = []) => ({
  scene_count: templates.reduce((sum, item) => sum + Number(item.metrics?.scene_count || 0), 0),
  observed_template_count: templates.length,
  risk_template_count: templates.filter((item) => (item.risk_tags || []).length).length,
  forbid_main_phase_count: templates.filter((item) => item.planner_policy?.forbid_main_phase).length,
  forbid_number_phase_count: templates.filter((item) => item.planner_policy?.forbid_number_phase).length,
});

const tableCell = (value) => String(value ?? "").replace(/\|/g, "/");

const renderReport = (payload = {}) => {
  const lines = [
    "# 模板替换视觉证据合并",
    "",
    `- 生成时间：${payload.generated_at}`,
    `- 合并后替换视觉图谱模板数：${payload.atlas.summary.template_count}`,
    `- 合并后视觉反馈模板数：${payload.feedback.summary.observed_template_count}`,
    "",
    "## 输入",
    "",
    "| 类型 | 文件 | 模板数 |",
    "| --- | --- | ---: |",
  ];
  for (const source of payload.atlas.sources) lines.push(`| atlas | \`${tableCell(source.file)}\` | ${source.count} |`);
  for (const source of payload.feedback.sources) lines.push(`| feedback | \`${tableCell(source.file)}\` | ${source.count} |`);
  lines.push(
    "",
    "## Atlas 明细",
    "",
    "| 模板 | 视觉权重 | 风险 | 需复核 | 来源 |",
    "| --- | --- | --- | --- | --- |",
  );
  for (const item of payload.atlas.templates) {
    lines.push(
      `| \`${tableCell(idOf(item))}\` | ${tableCell(item.metrics?.visual_weight)} | ${tableCell((item.risk_tags || []).join("<br>"))} | ${item.recommended_policy?.needs_manual_review ? "yes" : "no"} | \`${tableCell(item.evidence_source_file)}\` |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const atlasFiles = readRepeatedOption("atlas");
  const feedbackFiles = readRepeatedOption("feedback");
  const outputAtlas = resolve(readOption("output-atlas", "jianying_template_replacement_visual_atlas.json"));
  const outputFeedback = resolve(readOption("output-feedback", "jianying_template_visual_feedback.json"));
  const report = resolve(readOption("report", "..\\docs\\libraries\\模板替换视觉证据合并_2026-06-26.md"));
  if (!atlasFiles.length && !feedbackFiles.length) {
    throw new Error("Provide at least one --atlas or --feedback file");
  }

  const atlas = atlasFiles.length
    ? await mergeTemplateRows(atlasFiles, ["templates", "items", "rows"])
    : { sources: [], templates: [] };
  const feedback = feedbackFiles.length
    ? await mergeTemplateRows(feedbackFiles, ["templates", "items", "rows"])
    : { sources: [], templates: [] };

  const payload = {
    ok: true,
    generated_at: new Date().toISOString(),
    atlas: {
      sources: atlas.sources,
      summary: atlasSummary(atlas.templates),
      templates: atlas.templates,
    },
    feedback: {
      sources: feedback.sources,
      summary: feedbackSummary(feedback.templates),
      templates: feedback.templates,
    },
  };

  if (atlasFiles.length) {
    await writeJson(outputAtlas, {
      ok: true,
      generated_at: payload.generated_at,
      inputs: { merged_sources: atlas.sources },
      summary: payload.atlas.summary,
      templates: payload.atlas.templates,
    });
  }
  if (feedbackFiles.length) {
    await writeJson(outputFeedback, {
      ok: true,
      generated_at: payload.generated_at,
      inputs: { merged_sources: feedback.sources },
      summary: payload.feedback.summary,
      templates: payload.feedback.templates,
    });
  }
  await writeText(report, renderReport(payload));
  console.log(JSON.stringify({
    ok: true,
    output_atlas: atlasFiles.length ? outputAtlas : "",
    output_feedback: feedbackFiles.length ? outputFeedback : "",
    report,
    atlas_summary: payload.atlas.summary,
    feedback_summary: payload.feedback.summary,
  }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
