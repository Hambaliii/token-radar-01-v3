import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, copyFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSnapshot, buildBoard, boardIssue, MODEL_TEXT } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const root = dirname(fileURLToPath(import.meta.url));

function argValue(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return null;
  return process.argv[idx + 1] ?? null;
}

let inputArg = argValue("--input") ?? "/input";
if (!inputArg.endsWith(".json")) {
  inputArg = join(inputArg, "snapshot.json");
}
const inputFile = resolve(inputArg);
const outputDir = resolve(argValue("--output") ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output");

if (!existsSync(inputFile)) {
  process.stderr.write(`error: input snapshot not found: ${inputFile}\n`);
  process.exit(2);
}

const snapshot = parseSnapshot(readFileSync(inputFile, "utf8"));
const built = buildBoard(snapshot);
const { rows, lanes, totals } = built;

const issue = boardIssue(rows, snapshot);
if (issue !== null) {
  process.stderr.write(`error: board self-check failed: ${issue}\n`);
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });

const board = {
  title: "Token Launch Radar",
  as_of: snapshot.as_of,
  source: snapshot.source,
  model: MODEL_TEXT,
  watchlist_size: snapshot.watchlist.length,
  rows,
};
writeFileSync(join(outputDir, "board.json"), JSON.stringify(board, null, 1) + "\n");

function copyTree(srcDir: string, dstDir: string): number {
  let count = 0;
  mkdirSync(dstDir, { recursive: true });
  const entries = readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) {
      count += copyTree(src, dst);
    } else if (entry.isFile()) {
      copyFileSync(src, dst);
      count++;
    }
  }
  return count;
}

function countImages(dir: string): number {
  if (!existsSync(dir)) return 0;
  let count = 0;
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      count += countImages(full);
    } else if (entry.isFile() && /\.(png|jpe?g|gif|webp|svg)$/i.test(entry.name)) {
      count++;
    }
  }
  return count;
}

const dashSrc = join(root, "dashboard");
if (existsSync(dashSrc) && statSync(dashSrc).isDirectory()) {
  copyTree(dashSrc, join(outputDir, "dashboard"));
} else {
  mkdirSync(join(outputDir, "dashboard"), { recursive: true });
}
writeFileSync(join(outputDir, "dashboard", "zdata.js"), `window.RADAR_DATA=${JSON.stringify(built.radarData)};\n`);

const shotsSrc = join(root, "screenshots");
if (existsSync(shotsSrc) && statSync(shotsSrc).isDirectory()) {
  copyTree(shotsSrc, join(outputDir, "screenshots"));
}
const imageCount = countImages(join(outputDir, "screenshots"));
if (imageCount < 3) {
  process.stderr.write(`error: fewer than 3 screenshot images copied (${imageCount})\n`);
  process.exit(1);
}

const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
writeFileSync(join(outputDir, "dossier.json"), dossier);

process.stdout.write(
  `token-radar: scanned ${totals.scanned} protocols, watchlist ${totals.watchlist_covered}/${totals.watchlist} covered, ${rows.length} board rows, ${lanes.length} lanes; wrote board.json, dashboard/zdata.js, screenshots/ (${imageCount} images), dossier.json to ${outputDir}\n`,
);
