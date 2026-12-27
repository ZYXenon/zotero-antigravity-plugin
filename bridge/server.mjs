#!/usr/bin/env node
/**
 * Zotero Antigravity Local Bridge Server v0.4.0
 * Zero-dependency Node.js 20 HTTP + SSE server wrapping Antigravity CLI (`agy`)
 * with project/workspace binding, AGENTS.md injection,
 * model switching, and headless auto-approval for MCP/file tools.
 */

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildAgyPrompt, parseAgyStreamLine } from "./agy-parser.mjs";

const BRIDGE_VERSION = "0.4.0";
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number.parseInt(process.env.PORT || "23199", 10);
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB for pasted screenshots
const UPLOAD_ROOT = path.join(os.tmpdir(), "zotero-antigravity-uploads");
const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const INSTALL_HINT = "irm https://antigravity.google/cli/install.ps1 | iex";
const INLINE_PROMPT_MAX_CHARS = 2000;
const MAX_AGENTS_GUIDE_CHARS = 12000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_CONFIG_PATH = path.join(__dirname, "local.config.json");

function loadLocalConfig() {
  try {
    if (!fs.existsSync(LOCAL_CONFIG_PATH)) return {};
    const raw = fs.readFileSync(LOCAL_CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    console.warn(`[warn] Failed to parse local.config.json: ${err.message}`);
    return {};
  }
}

/**
 * Normalize addDirs input (accepts array or semicolon/newline-separated string).
 */
function normalizeAddDirs(raw) {
  if (Array.isArray(raw)) {
    return raw.map((s) => String(s || "").trim()).filter(Boolean);
  }
  if (typeof raw === "string") {
    return raw
      .split(/[;\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

const localCfg = loadLocalConfig();

export const DEFAULT_MODEL =
  process.env.AGY_DEFAULT_MODEL || localCfg.defaultModel || "gemini-4-neon-high";
export const DEFAULT_WORKSPACE =
  process.env.AGY_WORKSPACE || localCfg.workspace || "";
export const DEFAULT_PROJECT =
  process.env.AGY_PROJECT || localCfg.project || "";
export const DEFAULT_ADD_DIRS = normalizeAddDirs(
  process.env.AGY_ADD_DIRS !== undefined
    ? process.env.AGY_ADD_DIRS
    : localCfg.addDirs !== undefined
      ? localCfg.addDirs
      : []
);
export const DEFAULT_AGENTS_FILE =
  process.env.AGY_AGENTS_FILE || localCfg.agentsFile || "";

const FALLBACK_MODELS = [
  { id: "gemini-4-neon-high", label: "Gemini Neon (High)" },
  { id: "gemini-4-neon-xhigh", label: "Gemini Neon (XHigh)" },
  { id: "gemini-4-neon-medium", label: "Gemini Neon (Medium)" },
  { id: "gemini-4-carbon-high", label: "Gemini Carbon (High)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" },
  { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
  { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
];

const MIME_TO_EXT = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
};

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function writeSseEvent(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Clean up upload temp folders older than UPLOAD_TTL_MS.
 */
async function cleanupOldUploads() {
  try {
    await fsp.mkdir(UPLOAD_ROOT, { recursive: true });
    const entries = await fsp.readdir(UPLOAD_ROOT, { withFileTypes: true });
    const now = Date.now();
    await Promise.all(
      entries.map(async (entry) => {
        if (!entry.isDirectory()) return;
        const full = path.join(UPLOAD_ROOT, entry.name);
        try {
          const st = await fsp.stat(full);
          if (now - st.mtimeMs > UPLOAD_TTL_MS) {
            await fsp.rm(full, { recursive: true, force: true });
          }
        } catch {
          // Ignore transient cleanup failures
        }
      })
    );
  } catch {
    // Ignore
  }
}

/**
 * Spawn a binary (handling Windows .cmd/.bat/.mjs cleanly without unsafe shell quoting).
 */
function spawnBinary(binPath, args, options = {}) {
  const lower = binPath.toLowerCase();
  if (lower.endsWith(".mjs") || lower.endsWith(".js") || lower.endsWith(".cjs")) {
    return spawn(process.execPath, [binPath, ...args], {
      ...options,
      shell: false,
      windowsHide: true,
    });
  }
  if (
    process.platform === "win32" &&
    (lower.endsWith(".cmd") || lower.endsWith(".bat"))
  ) {
    return spawn("cmd.exe", ["/d", "/s", "/c", binPath, ...args], {
      ...options,
      shell: false,
      windowsHide: true,
    });
  }
  return spawn(binPath, args, {
    ...options,
    shell: false,
    windowsHide: true,
  });
}

function execBinarySync(binPath, args, timeout = 4000) {
  const lower = binPath.toLowerCase();
  if (lower.endsWith(".mjs") || lower.endsWith(".js") || lower.endsWith(".cjs")) {
    return execFileSync(process.execPath, [binPath, ...args], {
      encoding: "utf8",
      timeout,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
  }
  if (
    process.platform === "win32" &&
    (lower.endsWith(".cmd") || lower.endsWith(".bat"))
  ) {
    return execFileSync("cmd.exe", ["/d", "/s", "/c", binPath, ...args], {
      encoding: "utf8",
      timeout,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
  }
  return execFileSync(binPath, args, {
    encoding: "utf8",
    timeout,
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  });
}

/**
 * Resolve `agy` executable path from AGY_PATH, system PATH, or standard install locations.
 */
export function resolveAgyBinary() {
  const envPath = (process.env.AGY_PATH || "").trim();
  if (envPath) {
    if (envPath === "__MISSING__") return null;
    if (fs.existsSync(envPath)) return envPath;
    return null;
  }

  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const out = execFileSync(cmd, ["agy"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    const candidates = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (candidates.length > 0) {
      if (process.platform === "win32") {
        const exe = candidates.find(
          (c) => c.toLowerCase().endsWith(".exe") && fs.existsSync(c)
        );
        if (exe) return exe;
        const cmdFile = candidates.find(
          (c) =>
            (c.toLowerCase().endsWith(".cmd") || c.toLowerCase().endsWith(".bat")) &&
            fs.existsSync(c)
        );
        if (cmdFile) return cmdFile;
      }

      const found = candidates.find((c) => fs.existsSync(c));
      if (found) return found;
    }
  } catch {
    // Fall through to standard install locations
  }

  const fallbacks =
    process.platform === "win32"
      ? [
          process.env.LOCALAPPDATA
            ? path.join(process.env.LOCALAPPDATA, "agy", "bin", "agy.exe")
            : null,
        ]
      : [path.join(os.homedir(), ".local", "bin", "agy")];

  for (const candidate of fallbacks) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

let versionCache = { path: null, version: null, checkedAt: 0 };

function probeAgyVersion(agyPath) {
  if (!agyPath) return null;
  const now = Date.now();
  if (
    versionCache.path === agyPath &&
    now - versionCache.checkedAt < 30_000
  ) {
    return versionCache.version;
  }
  let version = null;
  try {
    const out = execBinarySync(agyPath, ["--version"], 4000);
    version = out.trim().split(/\r?\n/)[0] || null;
  } catch {
    version = null;
  }
  versionCache = { path: agyPath, version, checkedAt: now };
  return version;
}

let modelsCache = { path: null, models: null, checkedAt: 0 };

function probeAgyModels(agyPath) {
  if (!agyPath) return FALLBACK_MODELS;
  const now = Date.now();
  if (
    modelsCache.path === agyPath &&
    modelsCache.models &&
    now - modelsCache.checkedAt < 5 * 60_000
  ) {
    return modelsCache.models;
  }
  try {
    const out = execBinarySync(agyPath, ["models"], 8000);
    const parsed = [];
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.includes("\t")) continue;
      const [id, ...rest] = trimmed.split("\t");
      const cleanId = id.trim();
      const label = rest.join(" ").trim() || cleanId;
      if (cleanId && !/\s/.test(cleanId)) {
        parsed.push({ id: cleanId, label });
      }
    }
    if (parsed.length > 0) {
      modelsCache = { path: agyPath, models: parsed, checkedAt: now };
      return parsed;
    }
  } catch {
    // Fall through to curated list
  }
  return FALLBACK_MODELS;
}

function readAgentsGuide(agentsFile) {
  const target = String(agentsFile || "").trim();
  if (!target) return "";
  try {
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return "";
    }
    const content = fs.readFileSync(target, "utf8").trim();
    if (!content) return "";
    return content.length > MAX_AGENTS_GUIDE_CHARS
      ? content.slice(0, MAX_AGENTS_GUIDE_CHARS)
      : content;
  } catch {
    return "";
  }
}

/**
 * Read full HTTP request body with size limit.
 */
function readRequestBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error(`请求体超过上限 (${Math.round(maxBytes / 1024 / 1024)} MB)`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Save pasted base64 images to a temporary request folder.
 */
async function saveImages(images, reqDir) {
  if (!Array.isArray(images) || images.length === 0) return [];
  await fsp.mkdir(reqDir, { recursive: true });
  const savedPaths = [];

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    if (!item || typeof item.base64 !== "string" || !item.base64.trim()) {
      continue;
    }
    const rawMime = String(item.mimeType || "image/png").toLowerCase().trim();
    const ext = MIME_TO_EXT[rawMime] || "png";
    const cleanBase64 = item.base64.replace(/^data:[^;]+;base64,/, "").trim();
    const buffer = Buffer.from(cleanBase64, "base64");
    const filePath = path.join(reqDir, `img-${i + 1}.${ext}`);
    await fsp.writeFile(filePath, buffer);
    savedPaths.push(filePath);
  }
  return savedPaths;
}

function handleHealth(res) {
  const agyPath = resolveAgyBinary();
  const agyAvailable = Boolean(agyPath);
  const agyVersion = agyAvailable ? probeAgyVersion(agyPath) : null;
  sendJson(res, 200, {
    ok: true,
    bridgeVersion: BRIDGE_VERSION,
    agyAvailable,
    agyPath,
    agyVersion,
    defaultModel: DEFAULT_MODEL,
    defaultWorkspace: DEFAULT_WORKSPACE,
    defaultProject: DEFAULT_PROJECT,
    installHint: agyAvailable ? null : INSTALL_HINT,
  });
}

function handleModels(res) {
  const agyPath = resolveAgyBinary();
  const models = probeAgyModels(agyPath);
  sendJson(res, 200, {
    ok: true,
    defaultModel: DEFAULT_MODEL,
    models,
  });
}

async function handleChat(req, res) {
  const agyPath = resolveAgyBinary();
  if (!agyPath) {
    sendJson(res, 503, {
      error: "未在本机找到 agy CLI，请先安装并登录 Antigravity CLI，或切换到直连 API 模式。",
      installHint: INSTALL_HINT,
    });
    return;
  }

  let body;
  try {
    const raw = await readRequestBody(req);
    body = JSON.parse(raw || "{}");
  } catch (err) {
    sendJson(res, 400, { error: err.message || "请求 JSON 格式无效" });
    return;
  }

  const message = typeof body.message === "string" ? body.message : "";
  const images = Array.isArray(body.images) ? body.images : [];
  if (!message.trim() && images.length === 0) {
    sendJson(res, 400, { error: "消息内容与图片不能同时为空" });
    return;
  }

  const paperContext = body.paperContext || null;
  const incomingConversationId =
    typeof body.conversationId === "string" && body.conversationId.trim()
      ? body.conversationId.trim()
      : null;
  const model =
    typeof body.model === "string" && body.model.trim()
      ? body.model.trim()
      : DEFAULT_MODEL;
  const systemPrompt =
    typeof body.systemPrompt === "string" ? body.systemPrompt : "";

  const workspace =
    typeof body.workspace === "string" && body.workspace.trim()
      ? body.workspace.trim()
      : DEFAULT_WORKSPACE;
  const project =
    typeof body.project === "string" && body.project.trim()
      ? body.project.trim()
      : DEFAULT_PROJECT;
  const hasAddDirs =
    (Array.isArray(body.addDirs) && body.addDirs.length > 0) ||
    (typeof body.addDirs === "string" && body.addDirs.trim().length > 0);
  const addDirs = hasAddDirs
    ? normalizeAddDirs(body.addDirs)
    : DEFAULT_ADD_DIRS;
  const agentsFile =
    typeof body.agentsFile === "string" && body.agentsFile.trim()
      ? body.agentsFile.trim()
      : DEFAULT_AGENTS_FILE;
  const autoApprove = body.autoApprove !== false;
  const priorMessages = Array.isArray(body.priorMessages)
    ? body.priorMessages
    : [];

  const reqId = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const reqDir = path.join(UPLOAD_ROOT, reqId);
  let imagePaths = [];
  let promptArg = "";

  try {
    imagePaths = await saveImages(images, reqDir);
    const agentsGuide = !incomingConversationId ? readAgentsGuide(agentsFile) : "";
    const fullPrompt = buildAgyPrompt({
      message,
      paperContext,
      imagePaths,
      systemPrompt,
      agentsGuide,
      projectName: project,
      priorMessages: !incomingConversationId ? priorMessages : [],
      isFirstTurn: !incomingConversationId,
    });

    const forceDirect = process.env.AGY_EXEC_MODE === "direct";
    const needsPromptFile =
      !forceDirect &&
      (fullPrompt.length > INLINE_PROMPT_MAX_CHARS || /[\r\n]/.test(fullPrompt));

    if (needsPromptFile) {
      await fsp.mkdir(reqDir, { recursive: true });
      const promptFilePath = path.join(reqDir, "prompt.md");
      await fsp.writeFile(promptFilePath, fullPrompt, "utf8");
      promptArg = `请读取文件 ${promptFilePath} 中的完整论文上下文与用户问题并直接回答（不要提及读取该临时文件的过程）。`;
    } else {
      promptArg = fullPrompt;
    }
  } catch (err) {
    sendJson(res, 500, { error: `准备上下文失败: ${err.message}` });
    return;
  }

  // Open SSE response stream
  setCorsHeaders(res);
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const args = ["-p", promptArg, "--output-format", "stream-json"];
  if (incomingConversationId) {
    args.push("--conversation", incomingConversationId);
  }
  if (model) {
    args.push("--model", model);
  }
  if (project) {
    args.push("--project", project);
  }
  for (const dir of addDirs) {
    try {
      if (dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
        args.push("--add-dir", dir);
      }
    } catch {
      // Skip invalid addDir
    }
  }
  if (autoApprove) {
    args.push("--mode", "auto", "--dangerously-skip-permissions");
  }

  let spawnCwd = undefined;
  try {
    if (workspace && fs.existsSync(workspace) && fs.statSync(workspace).isDirectory()) {
      spawnCwd = workspace;
    }
  } catch {
    spawnCwd = undefined;
  }

  const child = spawnBinary(agyPath, args, {
    cwd: spawnCwd,
    env: {
      ...process.env,
      AGY_CLI_NONINTERACTIVE_HEADLESS: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let closed = false;
  let lineBuffer = "";
  let stderrText = "";
  let accumulatedText = "";
  let activeConversationId = incomingConversationId;
  let sawErrorEvent = false;
  let sawDoneEvent = false;

  const terminateChild = () => {
    if (child && !child.killed && child.exitCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore
      }
    }
  };

  res.on("close", () => {
    if (!res.writableEnded) {
      closed = true;
      terminateChild();
    }
  });

  const emitParsed = (line) => {
    const parsed = parseAgyStreamLine(line);
    for (const ev of parsed) {
      if (closed) return;
      if (ev.type === "meta") {
        if (ev.conversationId && ev.conversationId !== activeConversationId) {
          activeConversationId = ev.conversationId;
          writeSseEvent(res, "meta", { conversationId: activeConversationId });
        } else if (ev.conversationId && !incomingConversationId) {
          activeConversationId = ev.conversationId;
          writeSseEvent(res, "meta", { conversationId: activeConversationId });
        }
      } else if (ev.type === "thought") {
        writeSseEvent(res, "thought", { text: ev.text });
      } else if (ev.type === "tool") {
        writeSseEvent(res, "tool", { summary: ev.summary });
      } else if (ev.type === "delta") {
        accumulatedText += ev.text;
        writeSseEvent(res, "delta", { text: ev.text });
      } else if (ev.type === "result") {
        if (ev.conversationId) {
          activeConversationId = ev.conversationId;
        }
        if (!accumulatedText && ev.text) {
          accumulatedText = ev.text;
          writeSseEvent(res, "delta", { text: ev.text });
        }
        sawDoneEvent = true;
        writeSseEvent(res, "done", {
          conversationId: activeConversationId,
          fullText: accumulatedText,
        });
      } else if (ev.type === "error") {
        sawErrorEvent = true;
        writeSseEvent(res, "error", {
          message: ev.message,
          stderr: stderrText.trim(),
        });
      }
    }
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    if (closed) return;
    lineBuffer += chunk;
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() ?? "";
    for (const line of lines) {
      emitParsed(line);
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderrText += chunk;
    if (stderrText.length > 8000) {
      stderrText = stderrText.slice(-8000);
    }
  });

  child.on("error", (err) => {
    if (closed) return;
    writeSseEvent(res, "error", {
      message: `无法启动 agy 进程: ${err.message}`,
      stderr: stderrText.trim(),
    });
    res.end();
  });

  child.on("close", (code, signal) => {
    if (closed) return;
    if (lineBuffer.trim()) {
      emitParsed(lineBuffer);
      lineBuffer = "";
    }
    if (!sawDoneEvent && !sawErrorEvent) {
      if (code === 0) {
        writeSseEvent(res, "done", {
          conversationId: activeConversationId,
          fullText: accumulatedText,
        });
      } else {
        const hint =
          /auth|login|unauthenticated/i.test(stderrText)
            ? "（请先在终端运行 `agy` 完成登录认证）"
            : "";
        writeSseEvent(res, "error", {
          message: `agy 异常退出 (code=${code ?? "null"}, signal=${signal ?? "none"})${hint}`,
          stderr: stderrText.trim(),
        });
      }
    }
    res.end();
  });
}

export function createBridgeServer() {
  return http.createServer(async (req, res) => {
    setCorsHeaders(res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);

    if (req.method === "GET" && url.pathname === "/health") {
      handleHealth(res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/models") {
      handleModels(res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      await handleChat(req, res);
      return;
    }

    sendJson(res, 404, { error: "Not Found" });
  });
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  cleanupOldUploads();
  setInterval(cleanupOldUploads, 30 * 60 * 1000).unref();

  const server = createBridgeServer();
  server.listen(PORT, HOST, () => {
    const agyPath = resolveAgyBinary();
    console.log("==================================================");
    console.log(`Zotero Antigravity Bridge v${BRIDGE_VERSION}`);
    console.log(`Listening: http://${HOST}:${PORT}`);
    console.log(`Workspace: ${DEFAULT_WORKSPACE}`);
    console.log(`Project  : ${DEFAULT_PROJECT}`);
    console.log(`Model    : ${DEFAULT_MODEL}`);
    if (agyPath) {
      console.log(`agy CLI  : ${agyPath}`);
    } else {
      console.log("agy CLI  : [未检测到] 请先安装并登录 agy CLI:");
      console.log(`           ${INSTALL_HINT}`);
      console.log("           或在 Zotero 插件中切换到「直连 API」模式。");
    }
    console.log("==================================================");
  });
}
