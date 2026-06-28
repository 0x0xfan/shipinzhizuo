import { DEFAULT_CATALOG_PATH, DEFAULT_DRAFT_ROOT, generateJianyingDraftPackage } from "./jianying-lib.mjs";

const args = process.argv.slice(2);
const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const storyboardPath = args.find((arg) => !arg.startsWith("--")) || readOption("storyboard");
if (!storyboardPath) throw new Error("Usage: node scripts/generate-jianying-draft.mjs <jianying_storyboard.json>");

const manifest = await generateJianyingDraftPackage({
  storyboardPath,
  catalogPath: readOption("catalog", DEFAULT_CATALOG_PATH),
  outputRoot: readOption("output-root", DEFAULT_DRAFT_ROOT),
});

console.log(
  JSON.stringify(
    {
      ok: true,
      draft_root: manifest.draft_root,
      copied_template_draft: manifest.copied_template_draft,
      status: manifest.status,
    },
    null,
    2,
  ),
);
