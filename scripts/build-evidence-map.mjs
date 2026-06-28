import fs from "node:fs";
import path from "node:path";
import { parseArgs, readJson, writeJson } from "./workflow-lib.mjs";

const args = parseArgs(process.argv.slice(2));
const catalogPath = path.resolve(args._[0] || args.catalog || path.join("..", "素材采集", "asset_research_catalog.json"));
const catalog = readJson(catalogPath);
const outputMd = path.resolve(args.output || path.join(path.dirname(catalogPath), "evidence_map.md"));
const outputJson = outputMd.replace(/\.md$/i, ".json");
const assets = Array.isArray(catalog.assets) ? catalog.assets : [];
const grouped = groupBy(assets, (asset) => asset.evidence_role || asset.role || "research_reference");

const map = {
  research_root: catalog.research_root,
  generated_at: new Date().toISOString(),
  summary: Object.fromEntries([...grouped.entries()].map(([role, items]) => [role, items.length])),
  roles: [...grouped.entries()].map(([role, items]) => ({
    role,
    count: items.length,
    proves: unique(items.flatMap((item) => item.proves || [])),
    avoid_for: unique(items.flatMap((item) => item.avoid_for || [])),
    files: items.map((item) => item.rel_path),
  })),
  script_input_contract: {
    should_use: ["topic", "research_keywords.json", "asset_research_catalog.json", "evidence_map.md"],
    must_not_invent: ["收益数字", "成交数据", "平台背书", "确定性效果"],
  },
};

writeJson(outputJson, map);
fs.writeFileSync(outputMd, markdown(map, assets), "utf8");
console.log(`Evidence map: ${outputMd}`);
console.log(`Evidence JSON: ${outputJson}`);

function markdown(mapData, allAssets) {
  const lines = [
    "# 素材证据地图",
    "",
    `生成时间：${mapData.generated_at}`,
    "",
    "## 证据概览",
    "",
  ];
  for (const role of mapData.roles) {
    lines.push(`- \`${role.role}\`：${role.count} 个素材`);
  }
  lines.push("", "## 角色说明", "");
  for (const role of mapData.roles) {
    lines.push(`### ${role.role}`);
    lines.push("");
    lines.push(`能证明：${role.proves.join("、") || "调研参考"}`);
    lines.push("");
    lines.push(`不能证明：${role.avoid_for.join("、") || "无"}`);
    lines.push("");
    for (const file of role.files) {
      const asset = allAssets.find((item) => item.rel_path === file);
      const query = asset?.query ? ` / query: ${asset.query}` : "";
      lines.push(`- ${file}${query}`);
    }
    lines.push("");
  }
  lines.push("## 给文案生成的约束", "");
  lines.push("- 闲鱼同行截图可以证明“有人在卖、怎么包装、价格区间”，不能证明收益。");
  lines.push("- 搜索结果和相关搜索可以证明“有人搜、有人问”，不能证明成交。");
  lines.push("- 社媒/问答截图可以证明痛点，不能证明产品效果。");
  lines.push("- 成交、收益、案例必须有独立 `result_proof` 素材，否则文案里只能写保守占位。");
  lines.push("- 所有截图默认需要打码个人信息。");
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function groupBy(items, keyFn) {
  const result = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!result.has(key)) {
      result.set(key, []);
    }
    result.get(key).push(item);
  }
  return result;
}

function unique(items) {
  return [...new Set(items.map((item) => String(item || "").trim()).filter(Boolean))];
}
