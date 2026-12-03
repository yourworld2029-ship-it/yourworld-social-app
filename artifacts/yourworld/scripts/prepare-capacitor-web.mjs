import { copyFile, mkdir, readdir, rm, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const projectDir = process.cwd();
const publicDir = join(projectDir, "public");
const webPublicDir = join(projectDir, ".output", "public");
const capacitorDir = join(projectDir, ".output", "capacitor");

async function removeApkFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const sourcePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      await removeApkFiles(sourcePath);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".apk")) {
      await rm(sourcePath);
    }
  }
}

async function copyPublicAssets(sourceDir, targetDir, isRoot = false) {
  await mkdir(targetDir, { recursive: true });
  for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
    if (
      entry.name.toLowerCase().endsWith(".apk") ||
      (isRoot && entry.name.toLowerCase() === "index.html")
    ) {
      continue;
    }

    const sourcePath = join(sourceDir, entry.name);
    const targetPath = join(targetDir, entry.name);
    if (entry.isDirectory()) {
      await copyPublicAssets(sourcePath, targetPath);
    } else if (entry.isFile()) {
      await mkdir(dirname(targetPath), { recursive: true });
      await copyFile(sourcePath, targetPath);
    }
  }
}

async function copyLatestAndroidApkToWebOutput() {
  const downloadsDir = join(publicDir, "downloads");
  let entries;
  try { entries = await readdir(downloadsDir, { withFileTypes: true }); }
  catch (error) { if (error.code === "ENOENT") return; throw error; }
  const testing = process.env.VITE_APK_CHANNEL === "testing";
  const apkPattern = testing
    ? /^yourworld-\d{8}T\d{6}Z-v\d+-debug\.apk$/i
    : /^yourworld-\d{8}T\d{6}Z-v\d+-release-signed\.apk$/i;
  const latestApk = entries
    .filter((entry) => entry.isFile() && apkPattern.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => Number(/-v(\d+)-/.exec(a)[1]) - Number(/-v(\d+)-/.exec(b)[1]) || a.localeCompare(b))
    .at(-1);

  if (!latestApk) {
    console.info(`[web] no ${testing ? "testing" : "production-signed"} Android APK found; skipping APK download staging`);
    return;
  }

  const targetDir = join(webPublicDir, "downloads");
  await mkdir(targetDir, { recursive: true });
  await copyFile(join(downloadsDir, latestApk), join(targetDir, latestApk));
  console.info(`[web] staged Android APK download ${latestApk}`);
}

await rm(join(webPublicDir, "index.html"), { force: true });
await removeApkFiles(webPublicDir);
await copyLatestAndroidApkToWebOutput();
await copyPublicAssets(publicDir, capacitorDir, true);

const capacitorHtmlPath = join(capacitorDir, "index.html");
let capacitorHtml = await readFile(capacitorHtmlPath, "utf8");
capacitorHtml = capacitorHtml
  .replace(/((?:src|href)=["'])\/(?:\.\/)?assets\//g, "$1./assets/")
  .replace(/((?:src|href)=["'])\/(favicon\.(?:png|svg)|icon-512\.png)/g, "$1./$2");
if (
  !/<html(?:\s|>)/i.test(capacitorHtml) ||
  !/<body(?:\s|>)/i.test(capacitorHtml) ||
  !capacitorHtml.includes('id="$tsr-stream-barrier"') ||
  !/<script\b[^>]*type="module"[^>]*src="\.\/assets\/index-[^"]+\.js"/i.test(
    capacitorHtml,
  )
) {
  throw new Error("Capacitor output is missing the rendered TanStack Start SPA shell.");
}
if (/(?:src|href)=["']\/(?:\.\/)?assets\//.test(capacitorHtml)) {
  throw new Error("Capacitor output contains an absolute asset path.");
}
await writeFile(capacitorHtmlPath, capacitorHtml);

console.info(`[capacitor] prepared local client bundle at ${capacitorDir}`);