/* global Zotero, Services, ChromeUtils, Components, PathUtils, IOUtils */

var chromeHandle = null;
var registeredPrefPaneID = null;
var pluginRootURI = "";
var pluginID = "zotero-antigravity@antigravity.local";

var PREF_PREFIX = "extensions.zotero.antigravity.";
var PREF_KEYS = [
  "mode",
  "bridgeUrl",
  "bridgeModel",
  "bridgeProject",
  "bridgeWorkspace",
  "bridgeAddDirs",
  "bridgeAgentsFile",
  "bridgeAutoApprove",
  "bridgeScriptPath",
  "nodePath",
  "geminiBaseUrl",
  "geminiApiKey",
  "geminiModel",
  "openaiBaseUrl",
  "openaiApiKey",
  "openaiModel",
  "contextMode",
  "maxContextChars",
  "systemPrompt",
];

var PREF_DEFAULTS = {
  mode: "bridge",
  bridgeUrl: "http://127.0.0.1:23199",
  bridgeModel: "gemini-4-neon-high",
  bridgeProject: "",
  bridgeWorkspace: "",
  bridgeAddDirs: "",
  bridgeAgentsFile: "",
  bridgeAutoApprove: true,
  bridgeScriptPath: "",
  nodePath: "",
  geminiBaseUrl: "https://generativelanguage.googleapis.com",
  geminiApiKey: "",
  geminiModel: "gemini-2.5-flash",
  openaiBaseUrl: "https://api.openai.com/v1",
  openaiApiKey: "",
  openaiModel: "gpt-4o-mini",
  contextMode: "page_and_meta",
  maxContextChars: 24000,
  systemPrompt:
    "你是一位严谨、耐心的学术论文阅读助手。请使用清晰易懂的中文回答用户关于当前论文的问题。" +
    "涉及数学公式时请使用标准 LaTeX 语法（行内公式用 $...$，独立公式块用 $$...$$）。" +
    "如果用户粘贴了公式或图表截图，请仔细观察图中符号、下标、变量与曲线后再作答。",
};

var memorySessionsFallback = null;
var latestActiveItem = null;
var latestActiveWin = null;
var lastReaderTabID = null;
var openedTabFrames = new Map();
var mountedContextPanes = new Map();
var tabNotifierID = null;
var CUSTOM_TAB_ID = "zotero-antigravity-tab";
var MENU_ITEM_ID = "zotero-antigravity-open-tab";
var CONTEXT_PANEL_ID = "zotero-antigravity-context-panel";
var CONTEXT_BTN_ID = "za-context-sidenav-btn";
var CONTEXT_STYLE_ID = "za-context-sidenav-style";

function logError(msg, err) {
  try {
    Zotero.debug(`[zotero-antigravity] ${msg}: ${err?.message || err}`);
    if (err && Zotero.logError) {
      Zotero.logError(err);
    }
  } catch {
    // Ignore logging errors
  }
}

function getPrefs() {
  const result = {};
  for (const key of PREF_KEYS) {
    try {
      const val = Zotero.Prefs.get(PREF_PREFIX + key, true);
      result[key] = val !== undefined && val !== null ? val : PREF_DEFAULTS[key];
    } catch {
      result[key] = PREF_DEFAULTS[key];
    }
  }
  return result;
}

function setPref(key, value) {
  if (!PREF_KEYS.includes(key)) return;
  try {
    Zotero.Prefs.set(PREF_PREFIX + key, value, true);
  } catch (err) {
    logError(`setPref(${key}) failed`, err);
  }
}

function getSessionsFilePath() {
  return PathUtils.join(
    Zotero.DataDirectory.dir,
    "zotero-antigravity-sessions.json"
  );
}

async function loadSessions() {
  try {
    const filePath = getSessionsFilePath();
    const exists = await IOUtils.exists(filePath);
    if (!exists) return { sessions: {} };
    const text = await IOUtils.readUTF8(filePath);
    const parsed = JSON.parse(text || "{}");
    if (!parsed || typeof parsed !== "object") return { sessions: {} };
    return parsed;
  } catch (err) {
    logError("loadSessions failed", err);
    return memorySessionsFallback || { sessions: {} };
  }
}

function sanitizeMessages(msgs) {
  const MAX_SINGLE_IMAGE_CHARS = 250_000; // ~180KB base64 thumbnail cap per stored image
  const arr = Array.isArray(msgs) ? msgs : [];
  return arr.slice(-80).map((m) => {
    const copy = {
      role: m.role,
      text: m.text || "",
      thought: m.thought || "",
      tools: Array.isArray(m.tools) ? m.tools : [],
      timestamp: m.timestamp || Date.now(),
      mode: m.mode || "",
      model: m.model || "",
    };
    if (m.error) {
      copy.error = String(m.error);
    }
    if (Array.isArray(m.images) && m.images.length > 0) {
      copy.images = m.images
        .filter((img) => img && typeof img.base64 === "string")
        .map((img) => {
          if (img.base64.length > MAX_SINGLE_IMAGE_CHARS) {
            return {
              name: img.name || "screenshot.png",
              mimeType: img.mimeType || "image/png",
              omitted: true,
            };
          }
          return {
            name: img.name || "screenshot.png",
            mimeType: img.mimeType || "image/png",
            base64: img.base64,
          };
        });
    }
    return copy;
  });
}

function sanitizeSessionsForStorage(data) {
  if (!data || typeof data !== "object") return { sessions: {} };
  const sessions = data.sessions && typeof data.sessions === "object" ? data.sessions : {};
  const cleaned = {};

  for (const [key, sess] of Object.entries(sessions)) {
    if (!sess || typeof sess !== "object") continue;

    // New multi-thread format per paper
    if (Array.isArray(sess.threads)) {
      const threads = sess.threads
        .filter((t) => t && typeof t === "object" && t.id)
        .slice(0, 30)
        .map((t) => ({
          id: String(t.id),
          title: String(t.title || "新对话"),
          agyConversationId: t.agyConversationId || null,
          createdAt: t.createdAt || t.updatedAt || Date.now(),
          updatedAt: t.updatedAt || Date.now(),
          messages: sanitizeMessages(t.messages),
        }));
      const activeThreadId =
        sess.activeThreadId && threads.some((t) => t.id === sess.activeThreadId)
          ? sess.activeThreadId
          : threads[0]?.id || null;
      cleaned[key] = {
        title: sess.title || "",
        activeThreadId,
        updatedAt: sess.updatedAt || Date.now(),
        threads,
      };
      continue;
    }

    // Legacy single-thread format compatibility
    cleaned[key] = {
      title: sess.title || "",
      agyConversationId: sess.agyConversationId || null,
      updatedAt: sess.updatedAt || Date.now(),
      messages: sanitizeMessages(sess.messages),
    };
  }
  return { sessions: cleaned };
}

async function saveSessions(data) {
  const safe = sanitizeSessionsForStorage(data);
  memorySessionsFallback = safe;
  try {
    const filePath = getSessionsFilePath();
    await IOUtils.writeUTF8(filePath, JSON.stringify(safe), {
      tmpPath: filePath + ".tmp",
    });
    return { ok: true };
  } catch (err) {
    logError("saveSessions failed", err);
    return { ok: false, error: err?.message || String(err) };
  }
}

function getTheme(win) {
  try {
    const w = win || latestActiveWin || Zotero.getMainWindow();
    if (!w) return "light";
    const docEl = w.document?.documentElement;
    if (docEl?.getAttribute("data-color-scheme") === "dark") return "dark";
    if (docEl?.getAttribute("data-color-scheme") === "light") return "light";
    if (w.matchMedia && w.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
  } catch {
    // Ignore
  }
  return "light";
}

function formatAuthors(item) {
  try {
    const creators = item.getCreators ? item.getCreators() : [];
    return creators
      .map((c) => {
        if (c.name) return c.name;
        return [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
      })
      .filter(Boolean)
      .join(", ");
  } catch {
    return "";
  }
}

async function resolveBibItemAndPdf(hintItem) {
  let target = hintItem || latestActiveItem || null;
  const win = latestActiveWin || Zotero.getMainWindow();

  // If no explicit item, check active reader or selected library item
  if (!target && win) {
    try {
      const reader = Zotero.Reader.getByTabID(win.Zotero_Tabs?.selectedID);
      if (reader && reader.itemID) {
        target = await Zotero.Items.getAsync(reader.itemID);
      }
    } catch {
      // Ignore
    }
  }

  if (!target && win && win.ZoteroPane) {
    try {
      const selected = win.ZoteroPane.getSelectedItems();
      if (selected && selected.length > 0) {
        target = selected[0];
      }
    } catch {
      // Ignore
    }
  }

  if (!target) return { bibItem: null, pdfAttachment: null };

  let bibItem = target;
  let pdfAttachment = null;

  try {
    if (target.isAttachment && target.isAttachment()) {
      if (target.attachmentContentType === "application/pdf") {
        pdfAttachment = target;
      }
      if (target.parentItemID) {
        const parent = await Zotero.Items.getAsync(target.parentItemID);
        if (parent) bibItem = parent;
      }
    } else if (target.isNote && target.isNote()) {
      if (target.parentItemID) {
        const parent = await Zotero.Items.getAsync(target.parentItemID);
        if (parent) bibItem = parent;
      }
    }
  } catch (err) {
    logError("resolveBibItem parent lookup failed", err);
  }

  if (!pdfAttachment && bibItem && bibItem.getBestAttachment) {
    try {
      const best = await bibItem.getBestAttachment();
      if (best && best.attachmentContentType === "application/pdf") {
        pdfAttachment = best;
      }
    } catch {
      // Ignore
    }
  }

  if (!pdfAttachment && bibItem && bibItem.getAttachments) {
    try {
      const attIDs = bibItem.getAttachments();
      for (const attID of attIDs) {
        const att = await Zotero.Items.getAsync(attID);
        if (att && att.attachmentContentType === "application/pdf") {
          pdfAttachment = att;
          break;
        }
      }
    } catch {
      // Ignore
    }
  }

  return { bibItem, pdfAttachment };
}

async function extractReaderPageInfo(win, pdfAttachment) {
  const result = { pageNumber: null, pageCount: null, pageText: "" };
  try {
    const w = win || latestActiveWin || Zotero.getMainWindow();
    if (!w || !w.Zotero_Tabs || !Zotero.Reader) return result;

    let reader = null;
    try {
      const activeTabID = w.Zotero_Tabs.selectedID;
      if (activeTabID && activeTabID !== CUSTOM_TAB_ID) {
        reader = Zotero.Reader.getByTabID(activeTabID);
        if (reader) {
          lastReaderTabID = activeTabID;
        }
      }
    } catch {
      reader = null;
    }

    // When user is viewing the dedicated Antigravity tab, look up the last active reader tab
    if (!reader && lastReaderTabID) {
      try {
        reader = Zotero.Reader.getByTabID(lastReaderTabID);
      } catch {
        reader = null;
      }
    }

    // Fallback: match open reader by attachment itemID
    if (!reader && pdfAttachment && Array.isArray(Zotero.Reader._readers)) {
      reader =
        Zotero.Reader._readers.find((r) => r.itemID === pdfAttachment.id) || null;
    }

    if (!reader) return result;

    const internal = reader._internalReader || reader;
    const state = internal?._state || {};
    const pageIndex = state?.primaryViewStats?.pageIndex;
    const pagesCount = state?.primaryViewStats?.pagesCount;

    if (typeof pageIndex === "number" && pageIndex >= 0) {
      result.pageNumber = pageIndex + 1;
    }
    if (typeof pagesCount === "number" && pagesCount > 0) {
      result.pageCount = pagesCount;
    }

    // Try extracting live text from PDF.js document inside the reader iframe
    const pdfWin =
      reader._iframeWindow ||
      internal?._iframeWindow ||
      internal?._primaryView?._iframeWindow ||
      null;
    const pdfApp =
      pdfWin?.PDFViewerApplication ||
      pdfWin?.wrappedJSObject?.PDFViewerApplication ||
      null;
    const pdfDoc = pdfApp?.pdfDocument || null;

    if (pdfDoc && typeof pdfDoc.numPages === "number") {
      result.pageCount = result.pageCount || pdfDoc.numPages;
    }
    if (!result.pageNumber && typeof pdfApp?.page === "number" && pdfApp.page > 0) {
      result.pageNumber = pdfApp.page;
    }

    if (pdfDoc && result.pageNumber && typeof pdfDoc.getPage === "function") {
      const page = await pdfDoc.getPage(result.pageNumber);
      if (page && typeof page.getTextContent === "function") {
        const textContent = await page.getTextContent();
        if (textContent && Array.isArray(textContent.items)) {
          result.pageText = textContent.items
            .map((it) => (it && typeof it.str === "string" ? it.str : ""))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
        }
      }
    }
  } catch (err) {
    logError("extractReaderPageInfo failed", err);
  }
  return result;
}

async function extractFullText(pdfAttachment, maxChars) {
  if (!pdfAttachment) return { fullText: "", hasFullText: false, truncated: false };
  try {
    const cacheFile = Zotero.Fulltext?.getItemCacheFile?.(pdfAttachment);
    if (!cacheFile || !(await IOUtils.exists(cacheFile.path))) {
      return { fullText: "", hasFullText: false, truncated: false };
    }
    let content = "";
    try {
      content = await IOUtils.readUTF8(cacheFile.path);
    } catch {
      if (Zotero.File?.getContentsAsync) {
        content = await Zotero.File.getContentsAsync(cacheFile);
      }
    }
    const clean = String(content || "").trim();
    if (!clean) {
      return { fullText: "", hasFullText: false, truncated: false };
    }
    const limit = Number.isFinite(maxChars) && maxChars > 500 ? maxChars : 24000;
    if (clean.length > limit) {
      return {
        fullText: clean.slice(0, limit),
        hasFullText: true,
        truncated: true,
      };
    }
    return { fullText: clean, hasFullText: true, truncated: false };
  } catch (err) {
    logError("extractFullText failed", err);
    return { fullText: "", hasFullText: false, truncated: false };
  }
}

async function getPaperContext(requestedMode, hintItem, win) {
  const prefs = getPrefs();
  const mode = requestedMode || prefs.contextMode || "page_and_meta";
  const maxChars = Number(prefs.maxContextChars) || 24000;

  const { bibItem, pdfAttachment } = await resolveBibItemAndPdf(hintItem);
  if (!bibItem) {
    return {
      itemKey: null,
      title: "",
      authors: "",
      year: "",
      venue: "",
      doi: "",
      abstract: "",
      pageNumber: null,
      pageCount: null,
      pageText: "",
      fullText: "",
      hasFullText: false,
      truncated: false,
      mode,
    };
  }

  const safeField = (name) => {
    try {
      return bibItem.getField ? String(bibItem.getField(name) || "") : "";
    } catch {
      return "";
    }
  };

  let year = "";
  try {
    const rawDate = safeField("date");
    const match = rawDate.match(/\b(19|20)\d{2}\b/);
    year = match ? match[0] : rawDate;
  } catch {
    year = "";
  }

  const ctx = {
    itemKey: bibItem.key || String(bibItem.id || ""),
    title: safeField("title"),
    authors: formatAuthors(bibItem),
    year,
    venue:
      safeField("publicationTitle") ||
      safeField("proceedingsTitle") ||
      safeField("bookTitle") ||
      "",
    doi: safeField("DOI"),
    abstract: mode === "none" ? "" : safeField("abstractNote"),
    pageNumber: null,
    pageCount: null,
    pageText: "",
    fullText: "",
    hasFullText: false,
    truncated: false,
    mode,
  };

  // Always try to grab current page number for context badge display
  const pageInfo = await extractReaderPageInfo(win, pdfAttachment);
  ctx.pageNumber = pageInfo.pageNumber;
  ctx.pageCount = pageInfo.pageCount;

  if (mode === "page_and_meta") {
    ctx.pageText = pageInfo.pageText
      ? pageInfo.pageText.slice(0, Math.min(maxChars, 12000))
      : "";
  } else if (mode === "fulltext") {
    const ft = await extractFullText(pdfAttachment, maxChars);
    ctx.fullText = ft.fullText;
    ctx.hasFullText = ft.hasFullText;
    ctx.truncated = ft.truncated;
    // Fallback to current page text if fulltext cache hasn't been indexed yet
    if (!ctx.fullText && pageInfo.pageText) {
      ctx.pageText = pageInfo.pageText.slice(0, Math.min(maxChars, 12000));
    }
  }

  return ctx;
}

function findExistingFile(candidates) {
  for (const p of candidates) {
    if (!p) continue;
    try {
      const file = Components.classes["@mozilla.org/file/local;1"].createInstance(
        Components.interfaces.nsIFile
      );
      file.initWithPath(p);
      if (file.exists() && file.isFile()) {
        return file;
      }
    } catch {
      // Ignore invalid path
    }
  }
  return null;
}

function resolveNodeExecutable(preferredPath) {
  const candidates = [];
  if (preferredPath && preferredPath.trim()) {
    candidates.push(preferredPath.trim());
  }

  const exeName =
    Zotero.isWin ? "node.exe" : "node";

  try {
    const pathEnv = Services.env.get("PATH") || "";
    const sep = Zotero.isWin ? ";" : ":";
    for (const dir of pathEnv.split(sep)) {
      const clean = dir.trim().replace(/^"|"$/g, "");
      if (clean) {
        candidates.push(PathUtils.join(clean, exeName));
      }
    }
  } catch {
    // Ignore
  }

  if (Zotero.isWin) {
    candidates.push("C:\\Program Files\\nodejs\\node.exe");
    candidates.push("C:\\Program Files (x86)\\nodejs\\node.exe");
  } else {
    candidates.push("/usr/local/bin/node");
    candidates.push("/opt/homebrew/bin/node");
    candidates.push("/usr/bin/node");
  }

  return findExistingFile(candidates);
}

function startLocalBridge() {
  try {
    const prefs = getPrefs();
    const scriptPath = String(prefs.bridgeScriptPath || "").trim();
    if (!scriptPath) {
      return { ok: false, error: "未配置桥接脚本路径 (bridge/server.mjs)" };
    }
    const scriptFile = findExistingFile([scriptPath]);
    if (!scriptFile) {
      return { ok: false, error: `找不到桥接脚本: ${scriptPath}` };
    }
    const nodeFile = resolveNodeExecutable(prefs.nodePath || "");
    if (!nodeFile) {
      return {
        ok: false,
        error: "未找到 Node.js 可执行文件，请在设置中填写 nodePath。",
      };
    }

    const proc = Components.classes[
      "@mozilla.org/process/util;1"
    ].createInstance(Components.interfaces.nsIProcess);
    proc.init(nodeFile);
    proc.run(false, [scriptFile.path], 1);
    return { ok: true, nodePath: nodeFile.path, scriptPath: scriptFile.path };
  } catch (err) {
    logError("startLocalBridge failed", err);
    return { ok: false, error: err?.message || String(err) };
  }
}

function openInTab(win) {
  try {
    const targetWin = win || latestActiveWin || Zotero.getMainWindow();
    if (!targetWin || !targetWin.Zotero_Tabs) return false;

    const tabs = targetWin.Zotero_Tabs;
    const existing = Array.isArray(tabs._tabs)
      ? tabs._tabs.find((t) => t.id === CUSTOM_TAB_ID)
      : null;

    if (existing) {
      tabs.select(CUSTOM_TAB_ID);
      const frame = openedTabFrames.get(targetWin);
      if (frame) {
        const itemKey =
          latestActiveItem?.key ||
          (latestActiveItem?.id ? String(latestActiveItem.id) : null);
        notifyFrameItemChanged(frame, itemKey);
      }
      return true;
    }

    // Remember whichever reader tab was active before opening Antigravity tab
    if (tabs.selectedID && tabs.selectedID !== CUSTOM_TAB_ID) {
      const r = Zotero.Reader?.getByTabID?.(tabs.selectedID);
      if (r) {
        lastReaderTabID = tabs.selectedID;
      }
    }

    const { container } = tabs.add({
      id: CUSTOM_TAB_ID,
      type: "zotero-antigravity",
      title: "Antigravity AI",
      data: {},
      select: true,
      onClose: () => {
        openedTabFrames.delete(targetWin);
      },
    });

    const doc = targetWin.document;
    container.setAttribute("flex", "1");

    const frame = doc.createXULElement("browser");
    frame.setAttribute("class", "za-chat-frame za-chat-tab-frame");
    frame.setAttribute("flex", "1");
    frame.setAttribute("disablehistory", "true");
    frame.setAttribute("transparent", "true");
    frame.style.width = "100%";
    frame.style.height = "100%";
    frame.style.border = "none";
    frame.style.background = "transparent";

    const hostBridge = createHostBridge(targetWin, () => latestActiveItem);
    frame._zaHostBridge = hostBridge;
    frame.setAttribute(
      "src",
      "chrome://zotero-antigravity/content/chat.html?tab=1"
    );

    container.appendChild(frame);
    openedTabFrames.set(targetWin, frame);
    attachHostToFrame(frame, targetWin, () => latestActiveItem);
    return true;
  } catch (err) {
    logError("openInTab failed", err);
    return false;
  }
}

function addToolsMenuItem(win) {
  try {
    const doc = win?.document;
    if (!doc) return;
    if (doc.getElementById(MENU_ITEM_ID)) return;
    const toolsPopup = doc.getElementById("menu_ToolsPopup");
    if (!toolsPopup) return;
    const menuItem = doc.createXULElement
      ? doc.createXULElement("menuitem")
      : doc.createElement("menuitem");
    menuItem.id = MENU_ITEM_ID;
    menuItem.setAttribute("label", "打开 Antigravity AI 标签页");
    menuItem.addEventListener("command", () => openInTab(win));
    toolsPopup.appendChild(menuItem);
  } catch (err) {
    logError("addToolsMenuItem failed", err);
  }
}

function removeToolsMenuItem(win) {
  try {
    const el = win?.document?.getElementById(MENU_ITEM_ID);
    if (el) el.remove();
  } catch {
    // Ignore
  }
}

async function readReferencedFiles(paths) {
  const sections = [];
  let remaining = 240000;
  for (const path of paths) {
    const stat = await IOUtils.stat(path);
    if (stat.type !== "regular") throw new Error("请选择文件：" + path);
    if (stat.size > 64 * 1024 * 1024) throw new Error("文件超过 64 MB：" + path);
    let text;
    if (/\.pdf$/i.test(path)) {
      const worker = Zotero.PDFWorker;
      // Use the same worker and transfer format as Zotero's attachment indexer,
      // without creating a temporary item in the user's library.
      const result = await worker._enqueue(async () => {
        const bytes = await IOUtils.read(path);
        const action = parseInt(Zotero.version, 10) >= 10 ? "pdf.getFulltext" : "getFulltext";
        return worker._query(action, { buf: bytes.buffer, maxPages: null }, [bytes.buffer]);
      }, true);
      text = result.text;
      if (!text?.trim()) throw new Error("PDF 没有可提取的文字，请先做 OCR：" + path);
    } else {
      text = await IOUtils.readUTF8(path);
    }
    const excerpt = text.slice(0, remaining);
    const note = excerpt.length < text.length ? "（仅附前 " + excerpt.length + " 个字符）" : "";
    sections.push("【本地文件 " + PathUtils.filename(path) + "】" + note + "\n" + excerpt);
    remaining -= excerpt.length;
    if (!remaining && path !== paths[paths.length - 1]) {
      throw new Error("所选文件文字过多，请分开发送。");
    }
  }
  return sections.join("\n\n");
}

function createHostBridge(win, getItem) {
  return {
    getPrefs,
    readReferencedFiles,
    setPref,
    getTheme: () => getTheme(win),
    loadSessions,
    saveSessions,
    getPaperContext: (mode) => getPaperContext(mode, getItem(), win),
    openTab: () => openInTab(win),
    startBridge: startLocalBridge,
    openPopout: () => {
      try {
        const parentWin = win || Zotero.getMainWindow();
        if (!parentWin) return;
        const popWin = parentWin.openDialog(
          "chrome://zotero-antigravity/content/chat.html?popout=1",
          "zotero-antigravity-popout",
          "chrome,dialog=no,resizable,scrollbars=no,width=480,height=740"
        );
        if (popWin) {
          const popBridge = createHostBridge(
            parentWin,
            () => latestActiveItem
          );
          popWin.__zoteroHost = popBridge;
          const attachPopoutHost = () => {
            try {
              popWin.__zoteroHost = popBridge;
              popWin.dispatchEvent(new popWin.CustomEvent("za-host-ready"));
            } catch (err) {
              logError("attachPopoutHost failed", err);
            }
          };
          popWin.addEventListener("load", attachPopoutHost, { once: true });
        }
      } catch (err) {
        logError("openPopout failed", err);
      }
    },
  };
}

function attachHostToFrame(frame, win, getItem) {
  const attach = () => {
    try {
      const cw = frame.contentWindow;
      if (!cw) return;
      cw.__zoteroHost = createHostBridge(win, getItem);
      cw.dispatchEvent(new cw.CustomEvent("za-host-ready"));
    } catch (err) {
      logError("attachHostToFrame failed", err);
    }
  };

  if (frame.contentDocument?.readyState === "complete") {
    attach();
  }
  frame.addEventListener("load", attach);
}

function notifyFrameItemChanged(frame, itemKey) {
  try {
    const cw = frame.contentWindow;
    if (cw && typeof cw.postMessage === "function") {
      cw.postMessage({ type: "za-item-change", itemKey: itemKey || null }, "*");
    }
  } catch {
    // Ignore
  }
}

function notifyAllFramesItemChanged(itemKey) {
  for (const frame of openedTabFrames.values()) {
    notifyFrameItemChanged(frame, itemKey);
  }
  for (const entry of mountedContextPanes.values()) {
    if (entry?.frame) {
      notifyFrameItemChanged(entry.frame, itemKey);
    }
  }
}

function getContextPanelIndex(deck, panel) {
  if (!deck || !panel) return -1;
  return Array.from(deck.children).indexOf(panel);
}

async function syncActiveReaderItem(win) {
  try {
    const w = win || latestActiveWin || Zotero.getMainWindow();
    if (!w || !w.Zotero_Tabs) return null;
    const tabID = w.Zotero_Tabs.selectedID;
    if (tabID && tabID !== CUSTOM_TAB_ID) {
      const reader = Zotero.Reader?.getByTabID?.(tabID);
      if (reader && reader.itemID) {
        lastReaderTabID = tabID;
        const item = await Zotero.Items.getAsync(reader.itemID);
        if (item) {
          latestActiveItem = item;
          return item;
        }
      }
    }
    if (w.ZoteroPane && w.Zotero_Tabs.selectedType === "library") {
      const selected = w.ZoteroPane.getSelectedItems?.();
      if (selected && selected.length > 0) {
        latestActiveItem = selected[0];
        return selected[0];
      }
    }
  } catch {
    // Ignore
  }
  return latestActiveItem;
}

function activateContextPanel(win) {
  const entry = mountedContextPanes.get(win);
  if (!entry) return;
  const { deck, sidenav, panel, btn, frame } = entry;
  try {
    if (win.ZoteroContextPane && win.ZoteroContextPane.collapsed) {
      win.ZoteroContextPane.collapsed = false;
    }
  } catch {
    // Ignore
  }
  const idx = getContextPanelIndex(deck, panel);
  if (idx >= 0) {
    deck.selectedIndex = idx;
    deck.setAttribute("selectedIndex", String(idx));
  }
  btn.classList.add("za-active");
  btn.setAttribute("aria-selected", "true");
  sidenav.classList.add("za-pane-active");

  syncActiveReaderItem(win).then((item) => {
    const key = item?.key || (item?.id ? String(item.id) : null);
    notifyFrameItemChanged(frame, key);
  });
}

function deactivateContextPanel(win, targetIndex = 0) {
  const entry = mountedContextPanes.get(win);
  if (!entry) return;
  const { deck, sidenav, panel, btn } = entry;
  btn.classList.remove("za-active");
  btn.setAttribute("aria-selected", "false");
  sidenav.classList.remove("za-pane-active");
  const idx = getContextPanelIndex(deck, panel);
  if (idx >= 0 && Number(deck.selectedIndex) === idx) {
    deck.selectedIndex = targetIndex;
    deck.setAttribute("selectedIndex", String(targetIndex));
  }
}

function mountContextSidebarTab(win, attempt = 0) {
  if (!win || mountedContextPanes.has(win)) return;
  const doc = win.document;
  if (!doc) return;

  const deck = doc.getElementById("zotero-context-pane-deck");
  const sidenav = doc.getElementById("zotero-context-pane-sidenav");
  if (!deck || !sidenav) {
    if (attempt < 10) {
      win.setTimeout(() => mountContextSidebarTab(win, attempt + 1), 300);
    }
    return;
  }

  try {
    // Clean up any leftover nodes from an earlier run
    const staleStyle = doc.getElementById(CONTEXT_STYLE_ID);
    if (staleStyle) staleStyle.remove();
    const stalePanel = doc.getElementById(CONTEXT_PANEL_ID);
    if (stalePanel) stalePanel.remove();
    sidenav.querySelectorAll(".za-sidenav-divider, .za-sidenav-wrapper").forEach((el) => el.remove());

    // Inject native-matching styles for the standalone right-rail button
    const styleEl = doc.createElementNS("http://www.w3.org/1999/xhtml", "style");
    styleEl.id = CONTEXT_STYLE_ID;
    styleEl.textContent = `
      .za-sidenav-wrapper {
        display: flex;
        align-items: center;
        justify-content: center;
      }
      #${CONTEXT_BTN_ID} {
        display: flex !important;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        border-radius: 6px;
        cursor: pointer;
        opacity: 1 !important;
        transition: background 0.15s ease, box-shadow 0.15s ease;
      }
      #${CONTEXT_BTN_ID}:hover {
        background: rgba(99, 102, 241, 0.12);
      }
      #${CONTEXT_BTN_ID}.za-active {
        background: rgba(99, 102, 241, 0.18) !important;
        box-shadow: inset 0 0 0 1.5px rgba(99, 102, 241, 0.7);
      }
      #${CONTEXT_BTN_ID} img {
        width: 18px;
        height: 18px;
        display: block;
        pointer-events: none;
      }
      #zotero-context-pane-sidenav.za-pane-active .highlight-notes-inactive,
      #zotero-context-pane-sidenav.za-pane-active .highlight-notes-active .btn {
        opacity: 0.55;
      }
      #${CONTEXT_PANEL_ID} {
        width: 100%;
        height: 100%;
        min-width: 0;
        min-height: 0;
      }
    `;
    (doc.head || doc.documentElement).appendChild(styleEl);

    // Create standalone full-height panel inside #zotero-context-pane-deck
    const panel = doc.createXULElement("vbox");
    panel.id = CONTEXT_PANEL_ID;
    panel.setAttribute("flex", "1");

    const frame = doc.createXULElement("browser");
    frame.setAttribute("class", "za-chat-frame za-context-frame");
    frame.setAttribute("flex", "1");
    frame.setAttribute("disablehistory", "true");
    frame.setAttribute("transparent", "true");
    frame.style.width = "100%";
    frame.style.height = "100%";
    frame.style.border = "none";
    frame.style.background = "transparent";

    const hostBridge = createHostBridge(win, () => latestActiveItem);
    frame._zaHostBridge = hostBridge;
    frame.setAttribute(
      "src",
      "chrome://zotero-antigravity/content/chat.html?sidebar=1"
    );

    panel.appendChild(frame);
    deck.appendChild(panel);
    attachHostToFrame(frame, win, () => latestActiveItem);

    // Create standalone rail button right after the yellow Notes button
    // (intentionally no data-pane attribute so itemPaneSidenav never hides/reorders it)
    const divider = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    divider.className = "divider za-sidenav-divider";

    const wrapper = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    wrapper.className = "pin-wrapper za-sidenav-wrapper";

    const btn = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    btn.id = CONTEXT_BTN_ID;
    btn.className = "btn za-sidenav-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("tabindex", "0");
    btn.setAttribute("title", "Antigravity AI");
    btn.setAttribute("aria-label", "Antigravity AI");
    btn.setAttribute("aria-selected", "false");

    const img = doc.createElementNS("http://www.w3.org/1999/xhtml", "img");
    img.setAttribute("src", "chrome://zotero-antigravity/content/icons/icon.svg");
    img.setAttribute("alt", "");
    btn.appendChild(img);
    wrapper.appendChild(btn);

    const notesWrapper = sidenav.querySelector(".highlight-notes-active");
    if (notesWrapper && notesWrapper.parentNode) {
      notesWrapper.after(divider, wrapper);
    } else {
      const locateBtn = sidenav.querySelector('.btn[data-action="locate"]');
      const locateWrapper = locateBtn?.closest(".pin-wrapper");
      if (locateWrapper && locateWrapper.parentNode) {
        locateWrapper.before(divider, wrapper);
      } else {
        sidenav.append(divider, wrapper);
      }
    }

    const onSidenavClick = (event) => {
      const target = event.target;
      if (!target || !target.closest) return;

      if (target.closest(`#${CONTEXT_BTN_ID}`)) {
        event.preventDefault();
        event.stopPropagation();
        activateContextPanel(win);
        return;
      }

      const paneBtn = target.closest(".btn[data-pane]");
      if (paneBtn) {
        const pane = paneBtn.dataset.pane;
        deactivateContextPanel(win, pane === "context-notes" ? 1 : 0);
      }
    };

    const onBtnKeyDown = (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        activateContextPanel(win);
      }
    };

    sidenav.addEventListener("click", onSidenavClick, true);
    btn.addEventListener("keydown", onBtnKeyDown);

    mountedContextPanes.set(win, {
      deck,
      sidenav,
      panel,
      frame,
      wrapper,
      divider,
      btn,
      styleEl,
      onSidenavClick,
      onBtnKeyDown,
    });
  } catch (err) {
    logError("mountContextSidebarTab failed", err);
  }
}

function unmountContextSidebarTab(win) {
  const entry = mountedContextPanes.get(win);
  if (!entry) return;
  try {
    const { deck, sidenav, panel, wrapper, divider, btn, styleEl, onSidenavClick, onBtnKeyDown } = entry;
    const idx = getContextPanelIndex(deck, panel);
    if (idx >= 0 && Number(deck.selectedIndex) === idx) {
      deck.selectedIndex = 0;
      deck.setAttribute("selectedIndex", "0");
    }
    sidenav.classList.remove("za-pane-active");
    sidenav.removeEventListener("click", onSidenavClick, true);
    btn.removeEventListener("keydown", onBtnKeyDown);
    wrapper.remove();
    divider.remove();
    panel.remove();
    styleEl.remove();
  } catch (err) {
    logError("unmountContextSidebarTab failed", err);
  } finally {
    mountedContextPanes.delete(win);
  }
}

function install() {}

function uninstall() {}

function startup({ id, rootURI }) {
  pluginID = id || "zotero-antigravity@antigravity.local";
  pluginRootURI = rootURI || "";

  // Register chrome://zotero-antigravity/ content and locale paths
  try {
    const aomStartup = Components.classes[
      "@mozilla.org/addons/addon-manager-startup;1"
    ].getService(Components.interfaces.amIAddonManagerStartup);
    const manifestURI = Services.io.newURI(`${pluginRootURI}manifest.json`);
    chromeHandle = aomStartup.registerChrome(manifestURI, [
      ["content", "zotero-antigravity", "content/"],
      ["locale", "zotero-antigravity", "en-US", "locale/en-US/"],
      ["locale", "zotero-antigravity", "zh-CN", "locale/zh-CN/"],
    ]);
  } catch (err) {
    logError("registerChrome failed", err);
  }

  // Inject Fluent localization, standalone reader sidebar tab & Tools menu item
  try {
    const mainWins = Zotero.getMainWindows ? Zotero.getMainWindows() : [];
    for (const w of mainWins) {
      if (w?.MozXULElement?.insertFTLIfNeeded) {
        w.MozXULElement.insertFTLIfNeeded("zotero-antigravity.ftl");
      }
      addToolsMenuItem(w);
      mountContextSidebarTab(w);
    }
  } catch (err) {
    logError("setup existing windows failed", err);
  }

  // Track active reader tab switches so sidebar & dedicated Antigravity tab stay synced
  try {
    if (Zotero.Notifier?.registerObserver) {
      tabNotifierID = Zotero.Notifier.registerObserver(
        {
          notify: async (event, type, ids) => {
            if (type !== "tab" || event !== "select") return;
            const win = Zotero.getMainWindow();
            const tabID = ids?.[0] || win?.Zotero_Tabs?.selectedID;
            if (!tabID || tabID === CUSTOM_TAB_ID) return;
            try {
              const reader = Zotero.Reader?.getByTabID?.(tabID);
              if (reader && reader.itemID) {
                lastReaderTabID = tabID;
                const item = await Zotero.Items.getAsync(reader.itemID);
                if (item) {
                  latestActiveItem = item;
                  notifyAllFramesItemChanged(item.key || String(item.id));
                }
              }
            } catch {
              // Ignore
            }
          },
        },
        ["tab"],
        "zotero-antigravity-tab-observer"
      );
    }
  } catch (err) {
    logError("register tab observer failed", err);
  }

  // Register Zotero Preferences pane
  if (Zotero.PreferencePanes && typeof Zotero.PreferencePanes.register === "function") {
    try {
      registeredPrefPaneID = Zotero.PreferencePanes.register({
        pluginID,
        src: `${pluginRootURI}content/prefs.xhtml`,
        label: "Antigravity AI",
        image: `${pluginRootURI}content/icons/icon.svg`,
      });
    } catch (err) {
      logError("PreferencePanes.register failed", err);
    }
  }
}

function onMainWindowLoad({ window }) {
  try {
    latestActiveWin = window;
    if (window.MozXULElement && window.MozXULElement.insertFTLIfNeeded) {
      window.MozXULElement.insertFTLIfNeeded("zotero-antigravity.ftl");
    }
    addToolsMenuItem(window);
    mountContextSidebarTab(window);
  } catch (err) {
    logError("onMainWindowLoad failed", err);
  }
}

function onMainWindowUnload({ window }) {
  removeToolsMenuItem(window);
  unmountContextSidebarTab(window);
}

function shutdown() {
  try {
    if (tabNotifierID && Zotero.Notifier?.unregisterObserver) {
      Zotero.Notifier.unregisterObserver(tabNotifierID);
      tabNotifierID = null;
    }
  } catch (err) {
    logError("unregister tab observer failed", err);
  }

  try {
    const mainWins = Zotero.getMainWindows ? Zotero.getMainWindows() : [];
    for (const w of mainWins) {
      removeToolsMenuItem(w);
      unmountContextSidebarTab(w);
      try {
        if (w?.Zotero_Tabs?._tabs?.some((t) => t.id === CUSTOM_TAB_ID)) {
          w.Zotero_Tabs.close(CUSTOM_TAB_ID);
        }
      } catch {
        // Ignore
      }
    }
    openedTabFrames.clear();
  } catch (err) {
    logError("cleanup windows failed", err);
  }

  try {
    if (registeredPrefPaneID && Zotero.PreferencePanes?.unregister) {
      Zotero.PreferencePanes.unregister(registeredPrefPaneID);
      registeredPrefPaneID = null;
    }
  } catch (err) {
    logError("PreferencePanes.unregister failed", err);
  }

  try {
    if (chromeHandle && typeof chromeHandle.destruct === "function") {
      chromeHandle.destruct();
      chromeHandle = null;
    }
  } catch (err) {
    logError("chromeHandle.destruct failed", err);
  }
}
