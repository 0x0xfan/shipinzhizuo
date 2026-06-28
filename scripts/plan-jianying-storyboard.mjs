import { buildJianyingStoryboard, DEFAULT_CATALOG_PATH } from "./jianying-lib.mjs";

const args = process.argv.slice(2);
const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const positionalRewrite = args.find((arg) => !arg.startsWith("--")) || "";
const maxDuration = Number(readOption("max-duration", "30"));
const result = await buildJianyingStoryboard({
  rewriteRoot: readOption("rewrite", positionalRewrite),
  catalogPath: readOption("catalog", DEFAULT_CATALOG_PATH),
  output: readOption("output", ""),
  maxDuration: Number.isFinite(maxDuration) ? maxDuration : 30,
});

console.log(
  JSON.stringify(
    {
      ok: true,
      output: result.output,
      cards: result.cards.length,
      duration: result.duration,
      truncated: result.truncated,
    },
    null,
    2,
  ),
);
