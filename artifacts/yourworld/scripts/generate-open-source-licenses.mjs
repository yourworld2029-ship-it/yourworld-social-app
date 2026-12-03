import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(appDir, "package.json");
const outputPath = path.join(appDir, "src/lib/open-source-licenses.generated.ts");
const licenseFilePattern = /^(?:LICENSE|LICENCE|COPYING)(?:[.-].*)?$/i;
const androidDir = path.join(appDir, "android");
const apacheLicensePath = path.join(appDir, "scripts/licenses/Apache-2.0.txt");
const ionicFilesystemLicensePath = path.join(appDir, "scripts/licenses/ionfilesystem-MIT.txt");
const apacheLicenseUrl = "https://www.apache.org/licenses/LICENSE-2.0.txt";

const nativeLicenseDetails = {
  "androidx.appcompat:appcompat": { license: "Apache-2.0" },
  "androidx.coordinatorlayout:coordinatorlayout": { license: "Apache-2.0" },
  "androidx.core:core-splashscreen": { license: "Apache-2.0" },
  "androidx.core:core": { license: "Apache-2.0" },
  "androidx.media3:media3-transformer": { license: "Apache-2.0" },
  "androidx.media3:media3-effect": { license: "Apache-2.0" },
  "androidx.media3:media3-muxer": { license: "Apache-2.0" },
  "com.google.android.gms:play-services-ads": { license: "Apache-2.0" },
  "com.google.android.ump:user-messaging-platform": { license: "Apache-2.0" },
  "com.google.firebase:firebase-messaging": { license: "Apache-2.0" },
  "androidx.activity:activity": { license: "Apache-2.0" },
  "androidx.fragment:fragment": { license: "Apache-2.0" },
  "androidx.webkit:webkit": { license: "Apache-2.0" },
  "org.apache.cordova:framework": { license: "Apache-2.0" },
  "org.jetbrains.kotlinx:kotlinx-coroutines-core": { license: "Apache-2.0" },
  "io.ionic.libs:ionfilesystem-android": {
    license: "MIT",
    sourceUrl: "https://github.com/ionic-team/ion-android-filesystem/blob/main/LICENSE",
    textPath: ionicFilesystemLicensePath,
  },
};

const resolvedBomVersions = {
  "com.google.firebase:firebase-messaging": {
    bom: "com.google.firebase:firebase-bom:33.15.0",
    version: "24.1.1",
  },
};

const fallbackLicenses = {
  "embla-carousel-react": {
    sourceUrl: "https://raw.githubusercontent.com/davidjerleke/embla-carousel/master/LICENSE",
    text: `MIT License

Copyright (c) David Jerleke.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  },
  "input-otp": {
    sourceUrl: "https://raw.githubusercontent.com/guilhermerodz/input-otp/master/LICENSE",
    text: `MIT License

Copyright (c) 2024 Guilherme Rodz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  },
};

function packageLicense(packageJson) {
  if (typeof packageJson.license === "string" && packageJson.license.trim()) {
    return packageJson.license.trim();
  }
  if (Array.isArray(packageJson.licenses) && packageJson.licenses.length) {
    return packageJson.licenses
      .map((item) => item?.type)
      .filter((value) => typeof value === "string" && value.trim())
      .join(" OR ");
  }
  if (packageJson.private) return "Private workspace package";
  return "";
}

async function findLicenseFile(packageDir) {
  const entries = await readdir(packageDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && licenseFilePattern.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => {
      const rank = (name) => (/^(LICENSE|LICENCE|COPYING)$/i.test(name) ? 0 : 1);
      return rank(a) - rank(b) || a.localeCompare(b);
    });
  return files[0] ?? null;
}

function extractNotice(licenseText) {
  return [...new Set(
    licenseText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^(copyright|©)/i.test(line)),
  )].join("\n");
}

async function readTextIfPresent(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

async function collectAndroidBuildFiles(appPackage) {
  const files = new Set([
    path.join(androidDir, "app/build.gradle"),
    path.join(androidDir, "capacitor-cordova-android-plugins/build.gradle"),
  ]);
  for (const name of Object.keys(appPackage.dependencies ?? {})) {
    if (!name.startsWith("@capacitor/")) continue;
    const packageDir = path.join(appDir, "node_modules", ...name.split("/"));
    const buildFile = name === "@capacitor/android"
      ? path.join(packageDir, "capacitor/build.gradle")
      : path.join(packageDir, "android/build.gradle");
    if (await readTextIfPresent(buildFile)) files.add(buildFile);
  }
  const existingFiles = [];
  for (const filePath of files) {
    if (await readTextIfPresent(filePath)) existingFiles.push(filePath);
  }
  return existingFiles;
}

function readGradleVersionAssignments(contents, versions, { keepExisting = false } = {}) {
  for (const line of contents.split(/\r?\n/)) {
    const assignment = line.match(/^\s*([A-Za-z]\w*)\s*=\s*(.*)$/);
    if (!assignment || (keepExisting && versions.has(assignment[1]))) continue;
    const literals = [...assignment[2].matchAll(/['"]([^'"]+)['"]/g)]
      .map((match) => match[1]);
    if (literals.length) versions.set(assignment[1], literals.at(-1));
  }
}

async function collectNativeDependencies(appPackage) {
  const gradleFiles = await collectAndroidBuildFiles(appPackage);
  const contents = [];
  for (const filePath of gradleFiles) {
    const text = await readTextIfPresent(filePath);
    if (text) contents.push(text);
  }

  const versionValues = new Map();
  readGradleVersionAssignments(
    await readFile(path.join(androidDir, "variables.gradle"), "utf8"),
    versionValues,
  );
  for (const text of contents) {
    readGradleVersionAssignments(text, versionValues, { keepExisting: true });
  }

  const firebaseBom = contents
    .join("\n")
    .match(/com\.google\.firebase:firebase-bom:([^'"]+)/)?.[1] ?? null;
  const nativeArtifacts = new Map();
  for (const text of contents) {
    for (const line of text.split(/\r?\n/)) {
      const declaration = line.match(
        /^\s*(?:implementation|api|runtimeOnly)\s*(?:\(\s*)?["']([^"']+)["']/,
      );
      if (!declaration) continue;

      const notation = declaration[1];
      if (notation.startsWith("project:") || notation === "com.capacitorjs:core:$capacitorVersion") {
        continue;
      }
      const parts = notation.split(":");
      if (parts.length < 2) continue;

      const key = `${parts[0]}:${parts[1]}`;
      if (key === "com.capacitorjs:core") continue;
      const details = nativeLicenseDetails[key];
      if (!details) {
        throw new Error(`No verified native license metadata is configured for ${key}.`);
      }

      let version = parts[2] ?? "";
      version = version.replace(/\$(\w+)/g, (_match, name) => versionValues.get(name) ?? "");
      if (!version) {
        const resolved = resolvedBomVersions[key];
        if (!resolved || firebaseBom !== resolved.bom.split(":").at(-1)) {
          throw new Error(
            `Could not resolve ${key} from the Android dependency constraints. ` +
            "Refresh its version mapping from the Gradle runtime dependency report.",
          );
        }
        version = resolved.version;
      }
      if (version.includes("$")) {
        throw new Error(`Could not resolve the Gradle version in ${notation}.`);
      }

      nativeArtifacts.set(`${key}:${version}`, {
        name: key,
        version,
        ...details,
      });
    }
  }

  const licenseTexts = new Map([
    ["Apache-2.0", (await readFile(apacheLicensePath, "utf8")).trim()],
    ["MIT", (await readFile(ionicFilesystemLicensePath, "utf8")).trim()],
  ]);
  const catalog = [...nativeArtifacts.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
    .map((dependency) => {
      const licenseText = dependency.textPath
        ? licenseTexts.get(dependency.license)
        : licenseTexts.get(dependency.license);
      if (!licenseText) {
        throw new Error(`No complete license text found for native dependency ${dependency.name}.`);
      }
      return {
        name: dependency.name,
        version: dependency.version,
        license: dependency.license,
        notice: extractNotice(licenseText) || "Declared in the Android runtime dependency metadata.",
        licenseText,
        sourceUrl: dependency.sourceUrl ?? apacheLicenseUrl,
        platform: "Android runtime",
      };
    });

  return catalog;
}

async function buildCatalog() {
  const appPackage = JSON.parse(await readFile(manifestPath, "utf8"));
  const dependencies = Object.keys(appPackage.dependencies ?? {}).sort((a, b) => a.localeCompare(b));
  const catalog = [];

  for (const name of dependencies) {
    const packageManifestPath = path.join(appDir, "node_modules", ...name.split("/"), "package.json");
    const packageJson = JSON.parse(await readFile(packageManifestPath, "utf8"));
    const packageDir = path.dirname(packageManifestPath);
    const license = packageLicense(packageJson);
    if (!license) {
      throw new Error(`No license declaration found for direct dependency ${name}.`);
    }
    const nativeBuildFile = name === "@capacitor/android"
      ? path.join(packageDir, "capacitor/build.gradle")
      : path.join(packageDir, "android/build.gradle");
    const isAndroidRuntime = Boolean(await readTextIfPresent(nativeBuildFile));
    const platform = name === "@capacitor/android"
      ? "Android runtime"
      : isAndroidRuntime
        ? "Web + Android"
        : name === "@capacitor/ios"
          ? "iOS project"
          : "Web project";

    if (license === "Private workspace package") {
      catalog.push({
        name,
        version: packageJson.version ?? "workspace",
        license,
        notice: "Private internal dependency; no third-party open-source license is declared.",
        licenseText:
          "This package is private to the YourWorld workspace and is not a separately published third-party library. No third-party open-source license text is declared.",
        sourceUrl: "",
        platform,
      });
      continue;
    }

    const licenseFile = await findLicenseFile(packageDir);
    let licenseText = licenseFile
      ? (await readFile(path.join(packageDir, licenseFile), "utf8")).trim()
      : "";
    let sourceUrl = "";

    if (!licenseText && fallbackLicenses[name]) {
      licenseText = fallbackLicenses[name].text;
      sourceUrl = fallbackLicenses[name].sourceUrl;
    }
    if (!licenseText) {
      throw new Error(`No complete license text found for direct dependency ${name} (${license}).`);
    }

    catalog.push({
      name,
      version: packageJson.version ?? "unknown",
      license,
      notice: extractNotice(licenseText),
      licenseText,
      sourceUrl,
      platform,
    });
  }

  if (catalog.length !== dependencies.length) {
    throw new Error(
      `License catalog contains ${catalog.length} of ${dependencies.length} direct dependencies.`,
    );
  }
  const nativeCatalog = await collectNativeDependencies(appPackage);
  return [...catalog, ...nativeCatalog];
}

const catalog = await buildCatalog();
const output = `// Generated from web package metadata, shipped license files and Android Gradle runtime dependencies.\n// Regenerated automatically before each YourWorld build.\nexport const DIRECT_DEPENDENCY_LICENSES = ${JSON.stringify(catalog, null, 2)} as const;\n`;
await writeFile(outputPath, output, "utf8");
const nativeCount = catalog.filter((item) => item.platform === "Android runtime").length;
console.log(
  `[licenses] Generated ${catalog.length - nativeCount} web-project and ${nativeCount} Android runtime dependency entries with complete license texts.`,
);
