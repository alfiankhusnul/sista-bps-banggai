import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BOT_NAME } from "../const.js";

const DEFAULT_KEEP_BACKUPS = 2;

export function parseKeepBackups(argv = process.argv.slice(2), envValue = process.env.SESSION_BACKUP_KEEP) {
  const keepArg = argv.find((arg) => arg.startsWith("--keep="));
  const rawValue = keepArg ? keepArg.slice("--keep=".length) : envValue;

  if (rawValue === undefined || rawValue === "") {
    return DEFAULT_KEEP_BACKUPS;
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_KEEP_BACKUPS;
  }

  return Math.floor(parsed);
}

export function pruneFailedBackups(tokenRoot, botName, keepBackups = DEFAULT_KEEP_BACKUPS) {
  if (!fs.existsSync(tokenRoot)) return [];

  const prefix = `${botName}.failed-`;
  const backups = fs
    .readdirSync(tokenRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => entry.name)
    .sort((a, b) => b.localeCompare(a));

  const toDelete = backups.slice(keepBackups);
  const removed = [];

  for (const dirName of toDelete) {
    const targetPath = path.join(tokenRoot, dirName);
    fs.rmSync(targetPath, { recursive: true, force: true });
    removed.push(targetPath);
  }

  return removed;
}

export function resetSession({
  tokenRoot = path.resolve("tokens"),
  botName = BOT_NAME,
  keepBackups = parseKeepBackups(),
  now = new Date(),
} = {}) {
  const sessionPath = path.join(tokenRoot, botName);

  if (!fs.existsSync(sessionPath)) {
    const removed = pruneFailedBackups(tokenRoot, botName, keepBackups);
    return { moved: false, backupPath: null, removed };
  }

  const timestamp = now.toISOString().replace(/[:.]/g, "-");
  const backupPath = path.join(tokenRoot, `${botName}.failed-${timestamp}`);

  fs.renameSync(sessionPath, backupPath);
  const removed = pruneFailedBackups(tokenRoot, botName, keepBackups);

  return { moved: true, backupPath, removed };
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const keepBackups = parseKeepBackups();
  const result = resetSession({ keepBackups });

  if (!result.moved) {
    console.log(`Tidak ada profil sesi untuk "${BOT_NAME}".`);
  } else {
    console.log(`Profil sesi dipindahkan ke: ${result.backupPath}`);
  }

  if (result.removed.length > 0) {
    console.log(
      `[RETENSI] Menghapus ${result.removed.length} backup lama (menyimpan maksimal ${keepBackups}):`,
    );
    for (const removedPath of result.removed) {
      console.log(` - ${removedPath}`);
    }
  }
}
