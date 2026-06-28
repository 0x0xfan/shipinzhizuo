import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const DEFAULT_ANALYSIS_ROOT = resolve("workbench_trials", "video_analysis");
const DEFAULT_CATALOG_PATH = resolve("jianying_template_catalog.json");
const DEFAULT_BIGTEXT_CONTRACTS_PATH = resolve("jianying_bigtext_contracts.json");
const DEFAULT_OUTPUT_PATH = resolve("jianying_template_visual_feedback.json");
const DEFAULT_REPORT_PATH = resolve(
  "..",
  "docs",
  "libraries",
  `模板视觉反馈表_${new Date().toISOString().slice(0, 10)}.md`,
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

const round = (value, digits = 4) => Number(safeNumber(value).toFixed(digits));

const compact = (items) => [...new Set(items.filter(Boolean))];

const latestAnalysisPath = async (root) => {
  if (!existsSync(root)) return "";
  const entries = await readdir(root, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, entry.name, "video_analysis.json"))
    .filter((file) => existsSync(file))
    .sort();
  return candidates.at(-1) || "";
};

const flagCount = (rows, flag) => rows.filter((row) => (row.flags || []).includes(flag)).length;

const weightedAverage = (rows, key) => {
  const totalWeight = rows.reduce((sum, row) => sum + Math.max(0.001, safeNumber(row.duration, 0.001)), 0);
  if (!totalWeight) return 0;
  return rows.reduce((sum, row) => sum + safeNumber(row[key]) * Math.max(0.001, safeNumber(row.duration, 0.001)), 0) / totalWeight;
};

const average = (rows, key) => (rows.length ? rows.reduce((sum, row) => sum + safeNumber(row[key]), 0) / rows.length : 0);

const classifyTemplateFeedback = ({ rows, contract = null, template = null }) => {
  const count = rows.length;
  const blankCount = flagCount(rows, "blank_or_empty");
  const tooEmptyCount = flagCount(rows, "too_empty");
  const marginRiskCount = flagCount(rows, "margin_risk");
  const staticCount = flagCount(rows, "static_hold");
  const avgContentArea = weightedAverage(rows, "mean_content_area");
  const avgEdgeDensity = weightedAverage(rows, "mean_edge_density");
  const avgDiff = weightedAverage(rows, "mean_diff");
  const maxDuration = Math.max(0, ...rows.map((row) => safeNumber(row.duration)));
  const blankRate = count ? blankCount / count : 0;
  const tooEmptyRate = count ? tooEmptyCount / count : 0;
  const marginRiskRate = count ? marginRiskCount / count : 0;
  const staticRate = count ? staticCount / count : 0;
  const category = contract?.category || "";
  const riskTags = [];

  if (blankRate >= 0.35) riskTags.push("blank_prone");
  if (tooEmptyRate >= 0.25 || avgContentArea < 0.012) riskTags.push("too_empty");
  if (marginRiskRate >= 0.35) riskTags.push("margin_risk");
  if (avgContentArea < 0.02) riskTags.push("weak_visual_weight");
  if (staticRate >= 0.8 && avgDiff < 0.35) riskTags.push("static_low_motion");
  if ((template?.risks || []).some((risk) => (risk.code || risk) === "decorative_materials")) riskTags.push("decorative_materials");

  const numberTemplate = category === "number_emphasis";
  const forbidNumberPhase = numberTemplate && tooEmptyRate >= 0.5 && avgContentArea < 0.012;
  const forbidMainPhase = !numberTemplate && (marginRiskRate >= 0.8 || (tooEmptyRate >= 0.5 && avgContentArea < 0.025));
  const maxRecommendedSceneSeconds =
    forbidNumberPhase || riskTags.includes("too_empty")
      ? 2.4
      : riskTags.includes("blank_prone") || riskTags.includes("weak_visual_weight") || riskTags.includes("static_low_motion")
        ? 3.8
        : 0;

  let mainPhasePenalty = 0;
  let numberPhasePenalty = 0;
  let longScenePenalty = 0;

  if (riskTags.includes("too_empty")) mainPhasePenalty += 300;
  if (riskTags.includes("blank_prone")) mainPhasePenalty += 180;
  if (riskTags.includes("margin_risk")) mainPhasePenalty += 320;
  if (riskTags.includes("weak_visual_weight")) mainPhasePenalty += 180;
  if (riskTags.includes("decorative_materials")) mainPhasePenalty += 80;
  if (riskTags.includes("static_low_motion")) longScenePenalty += 160;
  if (blankRate >= 0.35) longScenePenalty += 160;

  if (numberTemplate) {
    numberPhasePenalty += riskTags.includes("too_empty") ? 420 : 0;
    numberPhasePenalty += riskTags.includes("weak_visual_weight") ? 220 : 0;
    numberPhasePenalty += riskTags.includes("static_low_motion") ? 80 : 0;
    mainPhasePenalty = Math.max(mainPhasePenalty, 220);
  }

  return {
    risk_tags: compact(riskTags),
    metrics: {
      scene_count: count,
      total_duration_seconds: round(rows.reduce((sum, row) => sum + safeNumber(row.duration), 0), 3),
      max_duration_seconds: round(maxDuration, 3),
      mean_content_area: round(avgContentArea),
      mean_edge_density: round(avgEdgeDensity),
      mean_diff: round(avgDiff, 3),
      simple_mean_content_area: round(average(rows, "mean_content_area")),
      flags: {
        blank_or_empty: blankCount,
        too_empty: tooEmptyCount,
        margin_risk: marginRiskCount,
        static_hold: staticCount,
      },
      rates: {
        blank_or_empty: round(blankRate, 3),
        too_empty: round(tooEmptyRate, 3),
        margin_risk: round(marginRiskRate, 3),
        static_hold: round(staticRate, 3),
      },
    },
    planner_policy: {
      forbid_main_phase: forbidMainPhase,
      forbid_number_phase: forbidNumberPhase,
      max_recommended_scene_seconds: maxRecommendedSceneSeconds,
      main_phase_penalty: mainPhasePenalty,
      number_phase_penalty: numberPhasePenalty,
      long_scene_penalty: longScenePenalty,
      notes: compact([
        forbidNumberPhase ? "number_template_rendered_too_empty_in_recent_mp4" : "",
        forbidMainPhase ? "template_rendered_margin_or_empty_risk_in_recent_mp4" : "",
        maxRecommendedSceneSeconds ? "avoid_long_scene_hold_until_visual_review" : "",
      ]),
    },
  };
};

const reportMarkdown = ({ feedback, outputJson }) => {
  const lines = [
    "# Jianying Template Visual Feedback",
    "",
    `- Analysis: \`${feedback.inputs.analysis_path}\``,
    `- JSON: \`${outputJson}\``,
    `- Observed templates: ${feedback.summary.observed_template_count}`,
    `- Risk templates: ${feedback.summary.risk_template_count}`,
    "",
    "## Template Feedback",
    "",
    "| Template | Category | Scenes | Content Area | Flags | Planner Policy |",
    "| --- | --- | ---: | ---: | --- | --- |",
  ];
  for (const row of feedback.templates) {
    const flags = Object.entries(row.metrics.flags)
      .filter(([, count]) => count)
      .map(([flag, count]) => `${flag}:${count}`)
      .join("<br>");
    const policy = [
      row.planner_policy.forbid_main_phase ? "forbid_main" : "",
      row.planner_policy.forbid_number_phase ? "forbid_number" : "",
      row.planner_policy.max_recommended_scene_seconds
        ? `max ${row.planner_policy.max_recommended_scene_seconds}s`
        : "",
      row.planner_policy.main_phase_penalty ? `main -${row.planner_policy.main_phase_penalty}` : "",
      row.planner_policy.number_phase_penalty ? `number -${row.planner_policy.number_phase_penalty}` : "",
    ]
      .filter(Boolean)
      .join("<br>");
    lines.push(
      `| ${row.template_id} | ${row.category || ""} | ${row.metrics.scene_count} | ${row.metrics.mean_content_area} | ${flags || ""} | ${policy || "none"} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const analysisRoot = resolve(readOption("analysis-root", DEFAULT_ANALYSIS_ROOT));
  const analysisPath = resolve(readOption("analysis", "") || (await latestAnalysisPath(analysisRoot)));
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const contractsPath = resolve(readOption("contracts", DEFAULT_BIGTEXT_CONTRACTS_PATH));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));

  if (!analysisPath || !existsSync(analysisPath)) {
    throw new Error(`Missing video analysis JSON. Pass --analysis <path> or create one under ${analysisRoot}`);
  }

  const analysis = await readJson(analysisPath);
  const catalog = existsSync(catalogPath) ? await readJson(catalogPath) : { templates: [] };
  const contracts = existsSync(contractsPath) ? await readJson(contractsPath) : { contracts: [] };
  const templatesById = new Map((catalog.templates || []).map((item) => [item.id || item.template_id, item]));
  const contractsById = new Map((contracts.contracts || []).map((item) => [item.template_id, item]));
  const sceneMetrics = analysis.scene_metrics || analysis.scene_summaries || [];
  if (!sceneMetrics.length) throw new Error(`No scene metrics found in ${analysisPath}`);

  const byTemplate = new Map();
  for (const row of sceneMetrics) {
    const templateId = row.template_id || "";
    if (!templateId) continue;
    if (!byTemplate.has(templateId)) byTemplate.set(templateId, []);
    byTemplate.get(templateId).push(row);
  }

  const templateRows = [...byTemplate.entries()]
    .map(([templateId, rows]) => {
      const template = templatesById.get(templateId);
      const contract = contractsById.get(templateId);
      const feedback = classifyTemplateFeedback({ rows, contract, template });
      return {
        template_id: templateId,
        template_name: template?.name || rows[0]?.template_name || "",
        category: contract?.category || "",
        visual_structure: template?.visual_structure || "",
        source_duration_seconds: safeNumber(template?.duration_seconds),
        ...feedback,
        sample_scenes: rows.slice(0, 6).map((row) => ({
          scene_id: row.scene_id || "",
          start: row.start,
          end: row.end,
          duration: row.duration,
          text: row.text || "",
          flags: row.flags || [],
          mean_content_area: round(row.mean_content_area),
          mean_diff: round(row.mean_diff, 3),
        })),
      };
    })
    .sort((a, b) => {
      const riskA = a.risk_tags.length + Number(a.planner_policy.forbid_main_phase) + Number(a.planner_policy.forbid_number_phase);
      const riskB = b.risk_tags.length + Number(b.planner_policy.forbid_main_phase) + Number(b.planner_policy.forbid_number_phase);
      return riskB - riskA || a.template_id.localeCompare(b.template_id, "en", { numeric: true });
    });

  const feedback = {
    ok: true,
    generated_at: new Date().toISOString(),
    inputs: {
      analysis_path: analysisPath,
      catalog_path: existsSync(catalogPath) ? catalogPath : "",
      contracts_path: existsSync(contractsPath) ? contractsPath : "",
    },
    summary: {
      scene_count: sceneMetrics.length,
      observed_template_count: templateRows.length,
      risk_template_count: templateRows.filter((row) => row.risk_tags.length).length,
      forbid_main_phase_count: templateRows.filter((row) => row.planner_policy.forbid_main_phase).length,
      forbid_number_phase_count: templateRows.filter((row) => row.planner_policy.forbid_number_phase).length,
    },
    templates: templateRows,
  };

  await writeJson(outputPath, feedback);
  await writeText(reportPath, reportMarkdown({ feedback, outputJson: outputPath }));

  console.log(
    JSON.stringify(
      {
        ok: true,
        output: outputPath,
        report: reportPath,
        observed_template_count: feedback.summary.observed_template_count,
        risk_template_count: feedback.summary.risk_template_count,
        forbid_main_phase_count: feedback.summary.forbid_main_phase_count,
        forbid_number_phase_count: feedback.summary.forbid_number_phase_count,
      },
      null,
      2,
    ),
  );
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
