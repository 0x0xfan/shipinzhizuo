import { existsSync } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, "..");
const args = process.argv.slice(2);
const videoExts = new Set([".mp4", ".mov", ".m4v", ".mkv"]);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const sleep = (ms) => new Promise((resolvePromise) => {
  setTimeout(resolvePromise, ms);
});

const listVideoFiles = async (dir) => {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!videoExts.has(extname(entry.name).toLowerCase())) continue;
    const file = join(dir, entry.name);
    const info = await stat(file);
    files.push({
      file,
      size: info.size,
      mtimeMs: info.mtimeMs,
    });
  }
  return files;
};

const newestCandidate = (files, afterMs) =>
  files
    .filter((file) => file.mtimeMs >= afterMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)[0] || null;

const waitForStableFile = async ({ file, stableSeconds, pollSeconds }) => {
  let lastSize = -1;
  let stableFor = 0;
  for (;;) {
    const info = await stat(file);
    if (info.size > 0 && info.size === lastSize) {
      stableFor += pollSeconds;
      if (stableFor >= stableSeconds) {
        return {
          file,
          size: info.size,
          stable_seconds: stableFor,
          mtimeMs: info.mtimeMs,
        };
      }
    } else {
      stableFor = 0;
      lastSize = info.size;
    }
    await sleep(pollSeconds * 1000);
  }
};

const runAnalysis = async ({ videoPath, draft, output, analysisArgs }) => {
  const commandArgs = [
    join(scriptDir, "analyze-exported-video.mjs"),
    "--video",
    videoPath,
  ];
  if (draft) commandArgs.push("--draft", draft);
  if (output) commandArgs.push("--output", output);
  commandArgs.push(...analysisArgs);

  const child = spawn(process.execPath, commandArgs, {
    cwd: appRoot,
    stdio: "inherit",
  });
  const code = await new Promise((resolvePromise, reject) => {
    child.on("error", reject);
    child.on("close", resolvePromise);
  });
  if (code !== 0) throw new Error(`Video analysis failed with exit code ${code}`);
};

const main = async () => {
  const exportDir = resolve(readOption("export-dir", join(appRoot, "out", "jianying_exports")));
  const draft = readOption("draft", "");
  const timeoutSeconds = Math.max(30, Number(readOption("timeout-seconds", "1800")));
  const stableSeconds = Math.max(2, Number(readOption("stable-seconds", "6")));
  const pollSeconds = Math.max(1, Number(readOption("poll-seconds", "2")));
  const output = readOption("output", "");
  const passthroughAfter = args.indexOf("--");
  const analysisArgs = passthroughAfter >= 0 ? args.slice(passthroughAfter + 1) : [];

  await mkdir(exportDir, { recursive: true });
  const startedAt = Date.now();
  const deadline = startedAt + timeoutSeconds * 1000;
  console.log(JSON.stringify({
    ok: true,
    status: "watching_for_jianying_export",
    export_dir: exportDir,
    draft,
    timeout_seconds: timeoutSeconds,
    stable_seconds: stableSeconds,
    note: "Export an MP4/MOV into this folder. The watcher analyzes the newest stable file.",
  }, null, 2));

  let candidate = null;
  while (Date.now() < deadline) {
    candidate = newestCandidate(await listVideoFiles(exportDir), startedAt - 1000);
    if (candidate) break;
    await sleep(pollSeconds * 1000);
  }
  if (!candidate) throw new Error(`Timed out waiting for exported video in ${exportDir}`);

  const stable = await waitForStableFile({ file: candidate.file, stableSeconds, pollSeconds });
  console.log(JSON.stringify({
    ok: true,
    status: "export_stable",
    video_path: stable.file,
    size_bytes: stable.size,
  }, null, 2));

  await runAnalysis({
    videoPath: stable.file,
    draft,
    output,
    analysisArgs,
  });
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
