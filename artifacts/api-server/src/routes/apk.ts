import { Router, type IRouter } from "express";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import path from "node:path";

const router: IRouter = Router();
const APK_CONTENT_TYPE = "application/vnd.android.package-archive";
const APK_DOWNLOAD_FILENAME = "YourWorld.apk";
const apkPublicDir = [
  path.resolve(process.cwd(), "artifacts/yourworld/public"),
  path.resolve(process.cwd(), "../yourworld/public"),
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../yourworld/public"),
].find(existsSync) ?? path.resolve(process.cwd(), "../yourworld/public");
const apkDownloadDir = path.join(apkPublicDir, "downloads");
const timestampedApkPattern =
  /^yourworld-(\d{8}T\d{6}Z)-v(\d+)-(debug|release-signed)\.apk$/;

async function findLatestApk(build?: string) {
  const entries = await readdir(apkDownloadDir, { withFileTypes: true });
  return entries
    .filter((entry) => {
      const match = timestampedApkPattern.exec(entry.name);
      return entry.isFile() && match && (!build || match[1] === build) &&
        (process.env.VITE_APK_CHANNEL === "testing" ? match[3] === "debug" :
          process.env.NODE_ENV !== "production" || match[3] === "release-signed");
    })
    .map((entry) => entry.name)
    .sort((a, b) => {
      const aa = timestampedApkPattern.exec(a)!;
      const bb = timestampedApkPattern.exec(b)!;
      return Number(bb[2]) - Number(aa[2]) || bb[1].localeCompare(aa[1]);
    })[0] ?? null;
}

function registerApkDownload(routePath: string) {
  router.get(routePath, async (req, res, next) => {
    let filename: string | null;
    try {
      filename = await findLatestApk(typeof req.query.build === "string" ? req.query.build : undefined);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        res.status(503).json({ error: "An installer has not been staged for the selected download channel" });
        return;
      }
      next(error);
      return;
    }

    if (!filename) {
      res.status(503).json({ error: "An installer has not been staged for the selected download channel" });
      return;
    }

    const filePath = path.join(apkDownloadDir, filename);
    const buildId = timestampedApkPattern.exec(filename)?.[1] ?? "unknown";
    const channel = filename.endsWith("-debug.apk") ? "testing" : "release";
    res.download(
      filePath,
      channel === "testing" ? "YourWorld-Testing.apk" : APK_DOWNLOAD_FILENAME,
      {
        headers: {
          "Content-Type": APK_CONTENT_TYPE,
          "Content-Disposition": `attachment; filename="${channel === "testing" ? "YourWorld-Testing.apk" : APK_DOWNLOAD_FILENAME}"`,
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0, no-transform",
          "Pragma": "no-cache",
          "Expires": "0",
          "X-APK-Build": buildId,
          "X-APK-Version-Code": timestampedApkPattern.exec(filename)?.[2] ?? "unknown",
          "X-APK-Channel": channel,
        },
      },
      (error) => {
        if (!error) return;

        // A client closing a large download is not a server failure.
        if (req.aborted || res.destroyed) return;

        if ((error as NodeJS.ErrnoException).code === "ENOENT" && !res.headersSent) {
          res.status(404).json({ error: "APK is not available" });
          return;
        }

        next(error);
      },
    );
  });
}

function registerDirectApkDownload(routePath: string, filename: string) {
  const filePath = path.join(apkPublicDir, filename);
  router.get(routePath, (req, res, next) => {
    res.download(
      filePath,
      APK_DOWNLOAD_FILENAME,
      {
        headers: {
          "Content-Type": APK_CONTENT_TYPE,
          "Content-Disposition": 'attachment; filename="YourWorld.apk"',
          "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0, no-transform",
          "Pragma": "no-cache",
          "Expires": "0",
        },
      },
      (error) => {
        if (!error) return;

        // A client closing a large download is not a server failure.
        if (req.aborted || res.destroyed) return;

        if ((error as NodeJS.ErrnoException).code === "ENOENT" && !res.headersSent) {
          res.status(404).json({ error: "APK is not available" });
          return;
        }

        next(error);
      },
    );
  });
}

registerApkDownload("/get-my-apk");

registerApkDownload("/yourworld-debug.apk");
registerApkDownload("/yourworld-v3.apk");
registerApkDownload("/download-apk");
registerDirectApkDownload(
  "/yourworld-v1.0.52-debug.apk",
  "yourworld-v1.0.52-debug.apk",
);
registerDirectApkDownload(
  "/yourworld-v1.0.53-debug.apk",
  "yourworld-v1.0.53-debug.apk",
);
registerDirectApkDownload(
  "/yourworld-v1.0.54-debug.apk",
  "yourworld-v1.0.54-debug.apk",
);
registerDirectApkDownload(
  "/yourworld-v1.0.55-debug.apk",
  "yourworld-v1.0.55-debug.apk",
);
registerApkDownload("/app.apk");

export default router;