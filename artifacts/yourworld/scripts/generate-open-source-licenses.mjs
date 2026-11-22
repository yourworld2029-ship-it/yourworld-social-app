import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(appDir, "package.json");
const outputPath = path.join(appDir, "src/lib/open-source-licenses.generated.ts");
const licenseFilePattern = /^(?:LICENSE|LICENCE|COPYING)(?:[.-].*)?$/i;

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

async function buildCatalog() {
  const appPackage = JSON.parse(await readFile(manifestPath, "utf8"));
  const dependencies = Object.keys(appPackage.dependencies ?? {}).sort((a, b) => a.localeCompare(b));
  const catalog = [];

  for (const name of dependencies) {
    const packageManifestPath = path.join(appDir, "node_modules", ...name.split("/"), "package.json");
    const packageJson = JSON.parse(await readFile(packageManifestPath, "utf8"));
    const license = packageLicense(packageJson);
    if (!license) {
      throw new Error(`No license declaration found for direct dependency ${name}.`);
    }

    if (license === "Private workspace package") {
      catalog.push({
        name,
        version: packageJson.version ?? "workspace",
        license,
        notice: "Private internal dependency; no third-party open-source license is declared.",
        licenseText:
          "This package is private to the YourWorld workspace and is not a separately published third-party library. No third-party open-source license text is declared.",
        sourceUrl: "",
      });
      continue;
    }

    const packageDir = path.dirname(packageManifestPath);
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
    });
  }

  if (catalog.length !== dependencies.length) {
    throw new Error(
      `License catalog contains ${catalog.length} of ${dependencies.length} direct dependencies.`,
    );
  }
  return catalog;
}

const catalog = await buildCatalog();
const output = `// Generated from direct dependency package metadata and shipped license files.\n// Regenerated automatically before each YourWorld build.\nexport const DIRECT_DEPENDENCY_LICENSES = ${JSON.stringify(catalog, null, 2)} as const;\n`;
await writeFile(outputPath, output, "utf8");
console.log(
  `[licenses] Generated ${catalog.length} direct dependency entries with complete license texts.`,
);
