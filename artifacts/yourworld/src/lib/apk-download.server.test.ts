import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseApkFilename, selectApk, handleApkDownload } from "./apk-download.server";

test("rejects unversioned stale files and unsafe names", () => {
  assert.equal(parseApkFilename("app.apk"), null);
  assert.equal(parseApkFilename("../app.apk"), null);
  assert.equal(parseApkFilename("yourworld-20261203T141546Z-v499-release-debug-signed.apk"), null);
});
test("canonical aliases use the highest version and never publish debug builds", async () => {
  const directory = await mkdtemp(join(tmpdir(), "yw-apk-test-"));
  try {
    const release = "yourworld-20261202T141546Z-v499-release-signed.apk";
    await writeFile(join(directory, release), "test-release-fixture");
    await writeFile(join(directory, "yourworld-20261204T141546Z-v498-release-signed.apk"), "older-version");
    await writeFile(join(directory, "yourworld-20261205T141546Z-v500-debug.apk"), "debug-fixture");
    await writeFile(join(directory, "app.apk"), "stale-copy");
    assert.equal((await selectApk([directory], true))?.filename, release);
    assert.equal((await selectApk([directory], false))?.version, 500);
    for (const path of ["/app.apk", "/download-apk", "/get-my-apk"]) {
      const response = await handleApkDownload(new Request(`https://example.test${path}`), [directory], true, false);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("X-APK-Version-Code"), "499");
      assert.equal(response.headers.get("Content-Type"), "application/vnd.android.package-archive");
      assert.match(response.headers.get("Cache-Control")!, /no-store/);
      assert.equal(await response.text(), "test-release-fixture");
    }
    const head = await handleApkDownload(new Request("https://example.test/app.apk", { method: "HEAD" }), [directory], true, false);
    assert.equal(head.headers.get("Content-Length"), String(Buffer.byteLength("test-release-fixture")));
    assert.equal(await head.text(), "");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test("missing production signing output fails explicitly rather than falling back to debug or old app.apk", async () => {
  const directory = await mkdtemp(join(tmpdir(), "yw-apk-test-"));
  try {
    await writeFile(join(directory, "yourworld-20261205T141546Z-v500-debug.apk"), "debug-fixture");
    await writeFile(join(directory, "app.apk"), "stale-copy");
    const response = await handleApkDownload(new Request("https://example.test/app.apk"), [directory], true, false);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /production-signed APK/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test("explicit testing channel serves and labels only a versioned test installer in production", async () => {
  const directory = await mkdtemp(join(tmpdir(), "yw-apk-test-"));
  try {
    await writeFile(join(directory, "yourworld-20261205T141546Z-v500-debug.apk"), "testing");
    await writeFile(join(directory, "yourworld-20261206T141546Z-v600-release-signed.apk"), "release");
    const response = await handleApkDownload(new Request("https://example.test/app.apk"), [directory], true, true);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-APK-Version-Code"), "500");
    assert.equal(response.headers.get("X-APK-Channel"), "testing");
    assert.match(response.headers.get("Content-Disposition")!, /YourWorld-Testing\.apk/);
    assert.equal(await response.text(), "testing");
    await rm(join(directory, "yourworld-20261205T141546Z-v500-debug.apk"));
    assert.equal((await handleApkDownload(new Request("https://example.test/app.apk"), [directory], true, true)).status, 503);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
