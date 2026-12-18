/* global __dirname, console, process */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const pkg = require("./package.json");
const installerName = `Nyx-Shadowmere-Setup-${pkg.version}.exe`;
const installerPath = path.join(__dirname, "dist", installerName);
const outputDir = path.join(__dirname, "dist", "release-parts", pkg.version);
const chunkSize = 14 * 1024 * 1024;

if (!fs.existsSync(installerPath)) {
  console.error(`Missing installer: ${installerPath}`);
  process.exit(1);
}

fs.rmSync(outputDir, { recursive: true, force: true });
fs.mkdirSync(outputDir, { recursive: true });
const installer = fs.readFileSync(installerPath);
const sha256 = crypto.createHash("sha256").update(installer).digest("hex");
const parts = [];

for (let offset = 0, index = 1; offset < installer.length; offset += chunkSize, index++) {
  const chunk = installer.subarray(offset, Math.min(offset + chunkSize, installer.length));
  const name = `Nyx-Desktop-${pkg.version}-Part-${String(index).padStart(2, "0")}.zip`;
  const partPath = path.join(outputDir, name);
  fs.writeFileSync(partPath, chunk);
  parts.push({ fileName: name, size: chunk.length, url: "REPLACE_WITH_BASE44_MEDIA_URL" });
}

const manifest = {
  enabled: false,
  version: pkg.version,
  releaseNotes: "Nyx desktop update",
  fileName: installerName,
  sha256,
  parts: parts.map(({ size, url }) => ({ size, url }))
};
const manifestPath = path.join(outputDir, "latest.json");
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify({ installer: installerName, bytes: installer.length, sha256, outputDir, manifestPath, parts: parts.map(p => p.fileName) }, null, 2));
console.log("Upload each part to the Base44 media library, replace each manifest URL with its returned public URL, then publish the manifest at public/nyx-updates/latest.json with enabled=true.");