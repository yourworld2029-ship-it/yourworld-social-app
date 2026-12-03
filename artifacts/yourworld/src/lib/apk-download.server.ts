import { readdir, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { resolve } from "node:path";

export const APK_ALIASES = new Set(["/app.apk", "/download-apk", "/get-my-apk", "/yourworld-v3.apk", "/yourworld-debug.apk"]);
const pattern = /^yourworld-(\d{8}T\d{6}Z)-v(\d+)-(debug|release-signed)\.apk$/;

export function parseApkFilename(filename: string) {
  const match = pattern.exec(filename);
  if (!match) return null;
  const version = Number(match[2]);
  if (!Number.isSafeInteger(version) || version < 1) return null;
  return { filename, build: match[1], version, release: match[3] === "release-signed" };
}

export async function selectApk(directories: string[], production: boolean, build?: string | null, testing = false) {
  const found = [];
  for (const directory of directories) {
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      const apk = entry.isFile() ? parseApkFilename(entry.name) : null;
      if (!apk || (testing ? apk.release : production && !apk.release) || (build && apk.build !== build)) continue;
      found.push({ ...apk, path: resolve(directory, entry.name) });
    }
  }
  return found.sort((a, b) => b.version - a.version || b.build.localeCompare(a.build) || Number(b.release) - Number(a.release))[0] ?? null;
}

export function apkDirectories(cwd = process.cwd()) {
  return [
    resolve(cwd, "artifacts/yourworld/.output/public/downloads"),
    resolve(cwd, ".output/public/downloads"),
    resolve(cwd, "artifacts/yourworld/public/downloads"),
    resolve(cwd, "public/downloads"),
  ];
}

/** App-local handling is required: a published web service may not mount the API artifact. */
export async function handleApkDownload(request: Request, directories = apkDirectories(), production = process.env.NODE_ENV === "production", testing = process.env.VITE_APK_CHANNEL === "testing") {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  const apk = await selectApk(directories, production, url.searchParams.get("build"), testing);
  if (!apk) {
    return new Response(request.method === "HEAD" ? null : JSON.stringify({ error: production && !testing ? "A production-signed APK has not been staged. Please contact YourWorld support." : "A testing APK has not been staged." }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
  const info = await stat(apk.path);
  const headers = {
    "Content-Type": "application/vnd.android.package-archive",
    "Content-Disposition": `attachment; filename="${apk.release ? "YourWorld" : "YourWorld-Testing"}.apk"`,
    "Content-Length": String(info.size),
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0, no-transform",
    Pragma: "no-cache",
    Expires: "0",
    "X-APK-Build": apk.build,
    "X-APK-Version-Code": String(apk.version),
    "X-APK-Channel": apk.release ? "release" : "testing",
    "X-Content-Type-Options": "nosniff",
  };
  return new Response(request.method === "HEAD" ? null : Readable.toWeb(createReadStream(apk.path)) as ReadableStream<Uint8Array>, { headers });
}
