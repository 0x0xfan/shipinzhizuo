import { buildJianyingPresetCatalog, DEFAULT_CATALOG_PATH, presetRoot } from "./jianying-lib.mjs";

const args = process.argv.slice(2);
const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const root = readOption("root", presetRoot());
const output = readOption("output", DEFAULT_CATALOG_PATH);
const catalog = await buildJianyingPresetCatalog({ root, output });

console.log(
  JSON.stringify(
    {
      ok: true,
      output,
      preset_root: catalog.preset_root,
      stats: catalog.stats,
      warnings: catalog.warnings,
    },
    null,
    2,
  ),
);
