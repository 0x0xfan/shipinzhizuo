import { checkJianyingStoryboard, writeJsonFile } from "./jianying-lib.mjs";

const args = process.argv.slice(2);
const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const storyboard = args.find((arg) => !arg.startsWith("--")) || readOption("storyboard");
if (!storyboard) throw new Error("Usage: node scripts/check-jianying-storyboard.mjs <jianying_storyboard.json>");

const report = await checkJianyingStoryboard(storyboard);
const output = readOption("output", "");
if (output) await writeJsonFile(output, report);
console.log(JSON.stringify(report, null, 2));
if (!report.ok && !args.includes("--allow-fail")) process.exitCode = 1;
