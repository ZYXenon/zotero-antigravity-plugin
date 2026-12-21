import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");
const srcDir = path.join(pluginRoot, "src");
const buildDir = path.join(pluginRoot, "build");
const distDir = path.join(pluginRoot, "dist");
const nodeModules = path.join(pluginRoot, "node_modules");
const xpiPath = path.join(distDir, "zotero-antigravity.xpi");

async function copyDir(from, to) {
  await fsp.mkdir(to, { recursive: true });
  const entries = await fsp.readdir(from, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (entry.isDirectory()) {
      await copyDir(srcPath, dstPath);
    } else if (entry.isFile()) {
      await fsp.copyFile(srcPath, dstPath);
    }
  }
}

function findMarkedScript() {
  const candidates = [
    path.join(nodeModules, "marked", "marked.min.js"),
    path.join(nodeModules, "marked", "lib", "marked.umd.js"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(
    `Could not find marked bundle in ${path.join(nodeModules, "marked")}`
  );
}

function createZipWithForwardSlashes(sourceFolder, outputZip) {
  if (fs.existsSync(outputZip)) {
    fs.unlinkSync(outputZip);
  }
  if (process.platform === "win32") {
    // Use .NET ZipArchive via PowerShell and explicitly normalize entry names to `/`
    // so Gecko/Zotero XPI loader works cleanly on all platforms.
    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = '${sourceFolder.replace(/'/g, "''")}'
$dst = '${outputZip.replace(/'/g, "''")}'
$srcPrefix = $src.TrimEnd('\\', '/') + '\\'
$zip = [System.IO.Compression.ZipFile]::Open($dst, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  Get-ChildItem -Path $src -Recurse -File | ForEach-Object {
    $rel = $_.FullName.Substring($srcPrefix.Length).Replace('\\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip,
      $_.FullName,
      $rel,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $zip.Dispose()
}
`;
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { stdio: "inherit" }
    );
    return;
  }

  // macOS / Linux: prefer system `zip`, fall back to Python 3 stdlib `zipfile`
  try {
    execFileSync("zip", ["-r", "-X", "-q", outputZip, "."], {
      cwd: sourceFolder,
      stdio: "inherit",
    });
    return;
  } catch (err) {
    if (err?.code !== "ENOENT") {
      throw err;
    }
  }

  const pyScript = [
    "import os, sys, zipfile",
    "src, dst = sys.argv[1], sys.argv[2]",
    "with zipfile.ZipFile(dst, 'w', compression=zipfile.ZIP_DEFLATED) as zf:",
    "    for root, _, files in os.walk(src):",
    "        for name in files:",
    "            full = os.path.join(root, name)",
    "            rel = os.path.relpath(full, src).replace(os.sep, '/')",
    "            zf.write(full, rel)",
  ].join("\n");
  execFileSync("python3", ["-c", pyScript, sourceFolder, outputZip], {
    stdio: "inherit",
  });
}

async function main() {
  await fsp.rm(buildDir, { recursive: true, force: true });
  await fsp.mkdir(distDir, { recursive: true });

  // 1. Copy plugin source files
  await copyDir(srcDir, buildDir);

  // 2. Copy offline vendor assets (marked + KaTeX + woff2 fonts)
  const vendorDir = path.join(buildDir, "content", "vendor");
  const katexDst = path.join(vendorDir, "katex");
  const katexFontsDst = path.join(katexDst, "fonts");
  await fsp.mkdir(katexFontsDst, { recursive: true });

  const markedSrc = findMarkedScript();
  await fsp.copyFile(markedSrc, path.join(vendorDir, "marked.min.js"));

  const katexDist = path.join(nodeModules, "katex", "dist");
  await fsp.copyFile(
    path.join(katexDist, "katex.min.js"),
    path.join(katexDst, "katex.min.js")
  );
  await fsp.copyFile(
    path.join(katexDist, "katex.min.css"),
    path.join(katexDst, "katex.min.css")
  );

  // Keep only .woff2 fonts (supported natively by Zotero 7/8 Gecko engine) to keep XPI lean
  const katexFontsSrc = path.join(katexDist, "fonts");
  const fontFiles = await fsp.readdir(katexFontsSrc);
  let woff2Count = 0;
  for (const name of fontFiles) {
    if (name.toLowerCase().endsWith(".woff2")) {
      await fsp.copyFile(
        path.join(katexFontsSrc, name),
        path.join(katexFontsDst, name)
      );
      woff2Count++;
    }
  }

  // 3. Package XPI with explicit forward-slash paths
  createZipWithForwardSlashes(buildDir, xpiPath);

  const stat = await fsp.stat(xpiPath);
  console.log(
    `Built ${xpiPath} (${(stat.size / 1024).toFixed(1)} KB, marked: ${path.basename(
      markedSrc
    )}, katex woff2 fonts: ${woff2Count})`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
