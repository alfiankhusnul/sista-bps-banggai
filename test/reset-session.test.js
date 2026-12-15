import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseKeepBackups, resetSession } from "../scripts/reset-session.js";

test("parseKeepBackups membaca flag --keep dan env SESSION_BACKUP_KEEP", () => {
  assert.equal(parseKeepBackups([], undefined), 2);
  assert.equal(parseKeepBackups(["--keep=3"], "5"), 3);
  assert.equal(parseKeepBackups([], "1"), 1);
  assert.equal(parseKeepBackups(["--keep=0"], undefined), 0);
  assert.equal(parseKeepBackups(["--keep=-2"], undefined), 2);
  assert.equal(parseKeepBackups(["--keep=abc"], undefined), 2);
});

test("resetSession memindahkan sesi dan hanya menyimpan N backup terbaru", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sista-reset-"));
  const botName = "SISTA";

  try {
    fs.mkdirSync(path.join(tempRoot, `${botName}.failed-2026-01-01T00-00-00-000Z`));
    fs.mkdirSync(path.join(tempRoot, `${botName}.failed-2026-01-02T00-00-00-000Z`));
    fs.mkdirSync(path.join(tempRoot, `${botName}.failed-2026-01-03T00-00-00-000Z`));
    fs.mkdirSync(path.join(tempRoot, botName));

    const result = resetSession({
      tokenRoot: tempRoot,
      botName,
      keepBackups: 2,
      now: new Date("2026-01-04T00:00:00.000Z"),
    });

    assert.equal(result.moved, true);
    assert.equal(fs.existsSync(path.join(tempRoot, botName)), false);
    assert.equal(result.removed.length, 2);

    const remaining = fs.readdirSync(tempRoot).sort();
    assert.deepEqual(remaining, [
      "SISTA.failed-2026-01-03T00-00-00-000Z",
      "SISTA.failed-2026-01-04T00-00-00-000Z",
    ]);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("resetSession dengan keepBackups=0 menghapus semua backup termasuk yang baru", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sista-reset-zero-"));
  const botName = "SISTA";

  try {
    fs.mkdirSync(path.join(tempRoot, `${botName}.failed-2026-01-01T00-00-00-000Z`));
    fs.mkdirSync(path.join(tempRoot, botName));

    const result = resetSession({
      tokenRoot: tempRoot,
      botName,
      keepBackups: 0,
      now: new Date("2026-01-02T00:00:00.000Z"),
    });

    assert.equal(result.moved, true);
    assert.equal(result.removed.length, 2);
    assert.deepEqual(fs.readdirSync(tempRoot), []);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("resetSession aman saat sesi aktif tidak ada", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sista-reset-empty-"));
  try {
    const result = resetSession({ tokenRoot: tempRoot, botName: "SISTA" });
    assert.equal(result.moved, false);
    assert.equal(result.backupPath, null);
    assert.deepEqual(result.removed, []);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
