(function () {
  const { renderMarkdownMath, escapeHtml } = window.ZARender;
  const { checkBridgeHealth, fetchBridgeModels, streamChat } = window.ZAClients;

  const DEFAULT_BRIDGE_MODEL = "gemini-4-neon-high";
  const FLAGSHIP_MODELS = [
    { id: "gemini-4-neon-high", label: "Gemini Neon (High)" },
    { id: "gemini-4-neon-xhigh", label: "Gemini Neon (XHigh)" },
    { id: "gemini-4-neon-medium", label: "Gemini Neon (Medium)" },
    { id: "gemini-4-neon-low", label: "Gemini Neon (Low)" },
    { id: "gemini-4-carbon-high", label: "Gemini Carbon (High)" },
    { id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" },
    { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
    { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
  ];

  const DEFAULT_PREFS = {
    mode: "bridge",
    bridgeUrl: "http://127.0.0.1:23199",
    bridgeModel: DEFAULT_BRIDGE_MODEL,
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
    openaiReasoningEffort: "",
    contextMode: "page_and_meta",
    maxContextChars: 80000,
    systemPrompt:
      "你是一位严谨、耐心的学术论文阅读助手。请使用清晰易懂的中文回答用户关于当前论文的问题。" +
      "涉及数学公式时请使用标准 LaTeX 语法（行内公式用 $...$，独立公式块用 $$...$$）。" +
      "如果用户粘贴了公式或图表截图，请仔细观察图中符号、下标、变量与曲线后再作答。",
  };

  // DOM references
  const statusDot = document.getElementById("za-status-dot");
  const modeSelect = document.getElementById("za-mode-select");
  const historyBtn = document.getElementById("za-history-btn");
  const historyDrawer = document.getElementById("za-history-drawer");
  const historyTitleEl = document.getElementById("za-history-title");
  const historyNewBtn = document.getElementById("za-history-new-btn");
  const historyCloseBtn = document.getElementById("za-history-close");
  const historyListEl = document.getElementById("za-history-list");
  const newChatBtn = document.getElementById("za-new-chat-btn");
  const settingsBtn = document.getElementById("za-settings-btn");
  const tabBtn = document.getElementById("za-tab-btn");
  const popoutBtn = document.getElementById("za-popout-btn");
  const settingsDrawer = document.getElementById("za-settings-drawer");
  const settingsClose = document.getElementById("za-settings-close");
  const saveSettingsBtn = document.getElementById("za-save-settings-btn");
  const saveHint = document.getElementById("za-save-hint");
  const testBridgeBtn = document.getElementById("za-test-bridge-btn");
  const testBridgeStatus = document.getElementById("za-test-bridge-status");
  const paperTitleEl = document.getElementById("za-paper-title");
  const pagePillEl = document.getElementById("za-page-pill");
  const refreshCtxBtn = document.getElementById("za-refresh-ctx-btn");
  const contextModeSelect = document.getElementById("za-context-mode");
  const bridgeBanner = document.getElementById("za-bridge-banner");
  const bridgeBannerText = document.getElementById("za-bridge-banner-text");
  const bannerStartBridge = document.getElementById("za-banner-start-bridge");
  const bannerSwitchApi = document.getElementById("za-banner-switch-api");
  const bannerRetry = document.getElementById("za-banner-retry");
  const messagesEl = document.getElementById("za-messages");
  const composerCard = document.getElementById("za-composer-card");
  const imageStrip = document.getElementById("za-image-strip");
  const inputEl = document.getElementById("za-input");
  const fileInput = document.getElementById("za-file-input");
  const attachBtn = document.getElementById("za-attach-btn");
  const bridgeModelSelect = document.getElementById("za-bridge-model-select");
  const modelBadge = document.getElementById("za-model-badge");
  const sendBtn = document.getElementById("za-send-btn");
  const sendIcon = document.getElementById("za-send-icon");
  const stopIcon = document.getElementById("za-stop-icon");
  const lightbox = document.getElementById("za-lightbox");
  const lightboxImg = document.getElementById("za-lightbox-img");
  const selectionPopover = document.getElementById("za-selection-popover");
  const selQuoteBtn = document.getElementById("za-sel-quote-btn");
  const selCopyBtn = document.getElementById("za-sel-copy-btn");
  const pdfQuoteBar = document.getElementById("za-pdf-quote-bar");
  const queueBar = document.getElementById("za-queue-bar");
  const quoteStrip = document.getElementById("za-quote-strip");
  const queueBtn = document.getElementById("za-queue-btn");

  const settingInputs = {
    bridgeUrl: document.getElementById("set-bridgeUrl"),
    bridgeModel: document.getElementById("set-bridgeModel"),
    bridgeProject: document.getElementById("set-bridgeProject"),
    bridgeWorkspace: document.getElementById("set-bridgeWorkspace"),
    bridgeAddDirs: document.getElementById("set-bridgeAddDirs"),
    bridgeAgentsFile: document.getElementById("set-bridgeAgentsFile"),
    bridgeAutoApprove: document.getElementById("set-bridgeAutoApprove"),
    bridgeScriptPath: document.getElementById("set-bridgeScriptPath"),
    geminiApiKey: document.getElementById("set-geminiApiKey"),
    geminiModel: document.getElementById("set-geminiModel"),
    geminiBaseUrl: document.getElementById("set-geminiBaseUrl"),
    openaiBaseUrl: document.getElementById("set-openaiBaseUrl"),
    openaiApiKey: document.getElementById("set-openaiApiKey"),
    openaiModel: document.getElementById("set-openaiModel"),
    openaiReasoningEffort: document.getElementById("set-openaiReasoningEffort"),
    systemPrompt: document.getElementById("set-systemPrompt"),
  };

  // App state
  let host = null;
  let prefs = { ...DEFAULT_PREFS };
  let allSessions = { sessions: {} };
  let currentSessionKey = "__general__";
  let currentPaperContext = null;
  let pendingImages = [];
  let pendingQuotes = [];
  let dismissedPdfSelection = "";
  let lastPdfSelection = null;
  let pdfPollTimer = null;
  let currentSelectionQuote = null;
  let bridgeHealth = { online: false, agyAvailable: false };
  // Per-thread independent streaming states & message queues keyed by `${sessionKey}::${threadId}`
  const activeStreams = new Map();
  const messageQueues = new Map();
  let saveTimer = null;
  let availableBridgeModels = [...FLAGSHIP_MODELS];

  function applyTheme() {
    let theme = "light";
    try {
      if (host && typeof host.getTheme === "function") {
        theme = host.getTheme() === "dark" ? "dark" : "light";
      } else if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
        theme = "dark";
      }
    } catch {
      theme = "light";
    }
    document.body.setAttribute("data-theme", theme);
  }

  function loadPrefsFromHost() {
    if (host && typeof host.getPrefs === "function") {
      try {
        prefs = { ...DEFAULT_PREFS, ...host.getPrefs() };
      } catch {
        prefs = { ...DEFAULT_PREFS };
      }
    } else {
      try {
        const stored = localStorage.getItem("zotero_antigravity_prefs");
        if (stored) prefs = { ...DEFAULT_PREFS, ...JSON.parse(stored) };
      } catch {
        // Ignore
      }
    }
    // Upgrade empty legacy bridgeModel to Neon High default
    if (!String(prefs.bridgeModel || "").trim()) {
      prefs.bridgeModel = DEFAULT_BRIDGE_MODEL;
    }
    modeSelect.value = prefs.mode || "bridge";
    contextModeSelect.value = prefs.contextMode || "page_and_meta";
    populateBridgeModelSelect();
    syncSettingInputs();
    updateModelBadge();
    updateStatusUI();
  }

  function persistPref(key, value) {
    prefs[key] = value;
    if (host && typeof host.setPref === "function") {
      host.setPref(key, value);
    } else {
      try {
        localStorage.setItem("zotero_antigravity_prefs", JSON.stringify(prefs));
      } catch {
        // Ignore
      }
    }
  }

  function syncSettingInputs() {
    for (const [key, el] of Object.entries(settingInputs)) {
      if (!el) continue;
      if (el.type === "checkbox") {
        el.checked = prefs[key] !== false;
      } else {
        el.value = prefs[key] ?? "";
      }
    }
  }

  function populateBridgeModelSelect() {
    if (!bridgeModelSelect) return;
    const currentId = String(prefs.bridgeModel || DEFAULT_BRIDGE_MODEL).trim() || DEFAULT_BRIDGE_MODEL;
    const seen = new Set();
    const merged = [];
    for (const m of [...availableBridgeModels, ...FLAGSHIP_MODELS]) {
      if (!m || !m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    if (!seen.has(currentId)) {
      merged.unshift({ id: currentId, label: currentId });
    }
    bridgeModelSelect.innerHTML = "";
    for (const m of merged) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label || m.id;
      bridgeModelSelect.appendChild(opt);
    }
    bridgeModelSelect.value = currentId;
  }

  function updateModelBadge() {
    if (prefs.mode === "bridge") {
      if (bridgeModelSelect) {
        bridgeModelSelect.classList.remove("hidden");
        populateBridgeModelSelect();
      }
      modelBadge.classList.add("hidden");
    } else if (prefs.mode === "gemini") {
      if (bridgeModelSelect) bridgeModelSelect.classList.add("hidden");
      modelBadge.classList.remove("hidden");
      modelBadge.textContent = prefs.geminiModel || "gemini-2.5-flash";
    } else if (prefs.mode === "openai") {
      if (bridgeModelSelect) bridgeModelSelect.classList.add("hidden");
      modelBadge.classList.remove("hidden");
      modelBadge.textContent = prefs.openaiModel || "gpt-4o-mini";
    }
  }

  function updateStatusUI() {
    if (prefs.mode === "bridge") {
      if (bridgeHealth.online && bridgeHealth.agyAvailable) {
        statusDot.dataset.state = "ok";
        statusDot.title = `桥接在线 · agy ${bridgeHealth.agyVersion || "已就绪"}`;
        bridgeBanner.classList.add("hidden");
      } else if (bridgeHealth.online && !bridgeHealth.agyAvailable) {
        statusDot.dataset.state = "warn";
        statusDot.title = "桥接在线，但未检测到 agy CLI";
        bridgeBannerText.textContent =
          "桥接服务已连接，但本机未检测到 agy CLI。可先安装 agy 或直接切换到 API 模式。";
        bridgeBanner.classList.remove("hidden");
      } else {
        statusDot.dataset.state = "error";
        statusDot.title = `本地桥接未启动 (${bridgeHealth.error || "无法连接"})`;
        bridgeBannerText.textContent =
          "未连接到本地桥接服务 (start-bridge.bat)。你可以启动它，或立即切换到直连 API。";
        bridgeBanner.classList.remove("hidden");
      }
    } else if (prefs.mode === "gemini") {
      bridgeBanner.classList.add("hidden");
      if (String(prefs.geminiApiKey || "").trim()) {
        statusDot.dataset.state = "ok";
        statusDot.title = "直连 Gemini API 已配置";
      } else {
        statusDot.dataset.state = "warn";
        statusDot.title = "请点击设置填入 Gemini API Key";
      }
    } else if (prefs.mode === "openai") {
      bridgeBanner.classList.add("hidden");
      statusDot.dataset.state = "ok";
      statusDot.title = `直连 OpenAI 兼容: ${prefs.openaiBaseUrl}`;
    }
  }

  async function refreshBridgeHealth() {
    bridgeHealth = await checkBridgeHealth(prefs.bridgeUrl, 4000);
    updateStatusUI();
    if (bridgeHealth.online && bridgeHealth.agyAvailable) {
      fetchBridgeModels(prefs.bridgeUrl, 3000).then((models) => {
        if (Array.isArray(models) && models.length > 0) {
          availableBridgeModels = models;
          populateBridgeModelSelect();
        }
      });
    }
    return bridgeHealth;
  }

  function makeThreadId() {
    return `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function deriveThreadTitle(messages) {
    if (!Array.isArray(messages) || messages.length === 0) return "新对话";
    const firstUser = messages.find((m) => m && m.role === "user");
    if (!firstUser) return "历史对话";
    const clean = String(firstUser.text || "").replace(/\s+/g, " ").trim();
    if (clean) {
      return clean.length > 28 ? clean.slice(0, 28) + "…" : clean;
    }
    if (Array.isArray(firstUser.images) && firstUser.images.length > 0) {
      return "公式/图表截图提问";
    }
    return "新对话";
  }

  function normalizePaperEntry(key) {
    if (!allSessions.sessions) allSessions.sessions = {};
    let entry = allSessions.sessions[key];
    if (!entry || typeof entry !== "object") {
      const freshThread = {
        id: makeThreadId(),
        title: "新对话",
        agyConversationId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
      };
      entry = {
        title: currentPaperContext?.title || "",
        activeThreadId: freshThread.id,
        updatedAt: freshThread.updatedAt,
        threads: [freshThread],
      };
      allSessions.sessions[key] = entry;
      return entry;
    }

    // Migrate legacy single-thread entry into threads array
    if (!Array.isArray(entry.threads)) {
      const legacyMsgs = Array.isArray(entry.messages) ? entry.messages : [];
      const migrated = {
        id: makeThreadId(),
        title: deriveThreadTitle(legacyMsgs),
        agyConversationId: entry.agyConversationId || null,
        createdAt: entry.updatedAt || Date.now(),
        updatedAt: entry.updatedAt || Date.now(),
        messages: legacyMsgs,
      };
      entry = {
        title: entry.title || currentPaperContext?.title || "",
        activeThreadId: migrated.id,
        updatedAt: migrated.updatedAt,
        threads: [migrated],
      };
      allSessions.sessions[key] = entry;
      return entry;
    }

    if (entry.threads.length === 0) {
      const freshThread = {
        id: makeThreadId(),
        title: "新对话",
        agyConversationId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
      };
      entry.threads.push(freshThread);
      entry.activeThreadId = freshThread.id;
    }

    if (!entry.activeThreadId || !entry.threads.some((t) => t.id === entry.activeThreadId)) {
      entry.activeThreadId = entry.threads[0].id;
    }
    return entry;
  }

  function getSession(key) {
    const entry = normalizePaperEntry(key);
    let active = entry.threads.find((t) => t.id === entry.activeThreadId);
    if (!active) {
      active = entry.threads[0];
      entry.activeThreadId = active.id;
    }
    return active;
  }

  function getSessionById(key, threadId) {
    const entry = normalizePaperEntry(key);
    return entry.threads.find((t) => t.id === threadId) || null;
  }

  function makeStreamKey(sessionKey, threadId) {
    return `${sessionKey}::${threadId}`;
  }

  function getActiveStreamKey() {
    const sess = getSession(currentSessionKey);
    return makeStreamKey(currentSessionKey, sess.id);
  }

  function getCurrentStream() {
    return activeStreams.get(getActiveStreamKey()) || null;
  }

  function isCurrentThreadStreaming() {
    return activeStreams.has(getActiveStreamKey());
  }

  function getQueueForKey(streamKey) {
    if (!messageQueues.has(streamKey)) {
      messageQueues.set(streamKey, []);
    }
    return messageQueues.get(streamKey);
  }

  function formatRelativeTime(ts) {
    if (!ts) return "";
    const diff = Date.now() - Number(ts);
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${mm}-${dd} ${hh}:${min}`;
  }

  function renderHistoryDrawer() {
    if (!historyListEl || !historyTitleEl) return;
    const entry = normalizePaperEntry(currentSessionKey);
    const nonEmpty = entry.threads.filter((t) => Array.isArray(t.messages) && t.messages.length > 0);
    historyTitleEl.textContent = `本篇论文的历史会话 (${nonEmpty.length})`;
    historyListEl.innerHTML = "";

    const sorted = [...entry.threads].sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
    );

    if (sorted.length === 0 || (sorted.length === 1 && sorted[0].messages.length === 0)) {
      const empty = document.createElement("div");
      empty.className = "za-history-empty";
      empty.textContent = "这篇论文还没有历史会话，发送第一条消息后会自动保存。";
      historyListEl.appendChild(empty);
      return;
    }

    for (const thread of sorted) {
      if (thread.messages.length === 0 && thread.id !== entry.activeThreadId) {
        continue;
      }
      const row = document.createElement("div");
      row.className =
        "za-history-item" + (thread.id === entry.activeThreadId ? " active" : "");

      const main = document.createElement("div");
      main.className = "za-history-item-main";

      const title = document.createElement("div");
      title.className = "za-history-item-title";
      title.textContent = thread.title || deriveThreadTitle(thread.messages);

      const meta = document.createElement("div");
      meta.className = "za-history-item-meta";
      const count = thread.messages.length;
      const tag = thread.id === entry.activeThreadId ? "当前 · " : "";
      const genTag = activeStreams.has(makeStreamKey(currentSessionKey, thread.id))
        ? " · 生成中..."
        : "";
      meta.textContent = `${tag}${count} 条消息 · ${formatRelativeTime(thread.updatedAt)}${genTag}`;

      main.appendChild(title);
      main.appendChild(meta);
      row.appendChild(main);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "za-history-del";
      delBtn.title = "删除这条会话";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteThread(thread.id);
      });
      row.appendChild(delBtn);

      row.addEventListener("click", () => {
        switchThread(thread.id);
      });

      historyListEl.appendChild(row);
    }
  }

  function switchThread(threadId) {
    const entry = normalizePaperEntry(currentSessionKey);
    if (!entry.threads.some((t) => t.id === threadId)) return;
    entry.activeThreadId = threadId;
    entry.updatedAt = Date.now();
    scheduleSaveSessions();
    renderMessages();
    renderHistoryDrawer();
    if (historyDrawer) historyDrawer.classList.add("hidden");
  }

  function deleteThread(threadId) {
    const sk = makeStreamKey(currentSessionKey, threadId);
    const stream = activeStreams.get(sk);
    if (stream?.abortController) {
      stream.abortController.abort();
    }
    messageQueues.delete(sk);
    const entry = normalizePaperEntry(currentSessionKey);
    entry.threads = entry.threads.filter((t) => t.id !== threadId);
    if (entry.threads.length === 0) {
      const fresh = {
        id: makeThreadId(),
        title: "新对话",
        agyConversationId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        messages: [],
      };
      entry.threads.push(fresh);
      entry.activeThreadId = fresh.id;
    } else if (entry.activeThreadId === threadId) {
      entry.activeThreadId = entry.threads[0].id;
    }
    entry.updatedAt = Date.now();
    scheduleSaveSessions();
    renderMessages();
    renderHistoryDrawer();
  }

  async function loadAllSessions() {
    if (host && typeof host.loadSessions === "function") {
      try {
        const data = await host.loadSessions();
        if (data && typeof data === "object") {
          allSessions = data.sessions ? data : { sessions: {} };
          return;
        }
      } catch {
        // Fallback
      }
    }
    allSessions = { sessions: {} };
  }

  function scheduleSaveSessions() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (host && typeof host.saveSessions === "function") {
        host.saveSessions(allSessions);
      }
    }, 350);
  }

  async function refreshPaperContext() {
    if (!host || typeof host.getPaperContext !== "function") {
      currentPaperContext = null;
      paperTitleEl.textContent = "独立预览模式";
      paperTitleEl.title = "";
      pagePillEl.classList.add("hidden");
      renderMessages();
      return;
    }

    try {
      const ctx = await host.getPaperContext(prefs.contextMode);
      currentPaperContext = ctx;
      const newKey = ctx?.itemKey || "__general__";
      const keyChanged = newKey !== currentSessionKey;
      currentSessionKey = newKey;

      if (ctx && ctx.title) {
        paperTitleEl.textContent = ctx.title;
        paperTitleEl.title = ctx.title;
      } else {
        paperTitleEl.textContent = "未选中论文";
        paperTitleEl.title = "";
      }

      if (ctx && ctx.pageNumber) {
        pagePillEl.textContent = ctx.pageCount
          ? `第 ${ctx.pageNumber}/${ctx.pageCount} 页`
          : `第 ${ctx.pageNumber} 页`;
        pagePillEl.classList.remove("hidden");
      } else {
        pagePillEl.classList.add("hidden");
      }

      if (keyChanged) {
        hideSelectionPopover();
        lastPdfSelection = null;
        dismissedPdfSelection = "";
        renderPdfQuoteBar();
        renderMessages();
        if (historyDrawer && !historyDrawer.classList.contains("hidden")) {
          renderHistoryDrawer();
        }
      } else if (messagesEl.querySelector(".za-empty")) {
        renderMessages();
      }
    } catch {
      paperTitleEl.textContent = "读取论文上下文失败";
    }
  }

  function scrollToBottom(force = false) {
    const nearBottom =
      messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 120;
    if (force || nearBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  function bindCodeCopyButtons(container) {
    container.querySelectorAll(".za-code-copy").forEach((btn) => {
      if (btn.dataset.bound) return;
      btn.dataset.bound = "1";
      btn.addEventListener("click", () => {
        const codeEl = btn.closest(".za-code-block")?.querySelector("pre code");
        if (!codeEl) return;
        copyText(codeEl.textContent || "").then(() => {
          btn.textContent = "已复制";
          setTimeout(() => (btn.textContent = "复制"), 1400);
        });
      });
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {
        // Ignore
      }
      document.body.removeChild(ta);
    }
  }

  function openLightbox(src) {
    lightboxImg.src = src;
    lightbox.classList.remove("hidden");
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "";
    const sec = ms / 1000;
    return sec < 10 ? `${sec.toFixed(1)}s` : `${Math.round(sec)}s`;
  }

  function hasComposerContent() {
    return Boolean(
      inputEl.value.trim() || pendingImages.length > 0 || pendingQuotes.length > 0
    );
  }

  function updateQueueButtonUI() {
    if (!queueBtn) return;
    const show = isCurrentThreadStreaming() && hasComposerContent();
    queueBtn.classList.toggle("hidden", !show);
  }

  function hideSelectionPopover() {
    currentSelectionQuote = null;
    if (selectionPopover) {
      selectionPopover.classList.add("hidden");
    }
  }

  function addPendingQuote(quote) {
    const cleanText = String(quote?.text || "").trim();
    if (!cleanText) return;
    const source = String(quote?.source || "").trim();
    if (pendingQuotes.some((q) => q.text === cleanText && q.source === source)) {
      return;
    }
    pendingQuotes.push({ text: cleanText.slice(0, 4000), source });
    renderPendingQuotes();
    updateQueueButtonUI();
    inputEl.focus();
  }

  function renderPendingQuotes() {
    if (!quoteStrip) return;
    quoteStrip.innerHTML = "";
    if (pendingQuotes.length === 0) {
      quoteStrip.classList.add("hidden");
      return;
    }
    quoteStrip.classList.remove("hidden");
    pendingQuotes.forEach((q, idx) => {
      const chip = document.createElement("div");
      chip.className = "za-quote-chip";

      const body = document.createElement("div");
      body.className = "za-quote-chip-body";
      if (q.source) {
        const srcEl = document.createElement("div");
        srcEl.className = "za-quote-chip-source";
        srcEl.textContent = q.source;
        body.appendChild(srcEl);
      }
      const txtEl = document.createElement("div");
      txtEl.className = "za-quote-chip-text";
      txtEl.textContent = q.text;
      txtEl.title = q.text;
      body.appendChild(txtEl);

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "za-quote-chip-remove";
      rm.textContent = "×";
      rm.title = "移除引用";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        pendingQuotes.splice(idx, 1);
        renderPendingQuotes();
        updateQueueButtonUI();
      });

      chip.appendChild(body);
      chip.appendChild(rm);
      quoteStrip.appendChild(chip);
    });
  }

  function renderPdfQuoteBar() {
    if (!pdfQuoteBar) return;
    pdfQuoteBar.innerHTML = "";
    const sel = lastPdfSelection;
    if (
      !sel ||
      !sel.text ||
      sel.text === dismissedPdfSelection ||
      pendingQuotes.some((q) => q.text === sel.text)
    ) {
      pdfQuoteBar.classList.add("hidden");
      return;
    }
    pdfQuoteBar.classList.remove("hidden");

    const preview = sel.text.length > 42 ? sel.text.slice(0, 42) + "…" : sel.text;
    const pageTag = sel.pageNumber ? ` (第 ${sel.pageNumber} 页)` : "";
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "za-pdf-quote-action";
    actionBtn.textContent = `❝ 引用 PDF 选中内容${pageTag} · "${preview}"`;
    actionBtn.title = sel.text;
    actionBtn.addEventListener("click", () => {
      const source = sel.pageNumber ? `PDF 第 ${sel.pageNumber} 页` : "PDF 原文";
      dismissedPdfSelection = sel.text;
      addPendingQuote({ text: sel.text, source });
      renderPdfQuoteBar();
    });

    const dismissBtn = document.createElement("button");
    dismissBtn.type = "button";
    dismissBtn.className = "za-pdf-quote-dismiss";
    dismissBtn.textContent = "×";
    dismissBtn.title = "忽略此次选中";
    dismissBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissedPdfSelection = sel.text;
      renderPdfQuoteBar();
    });

    pdfQuoteBar.appendChild(actionBtn);
    pdfQuoteBar.appendChild(dismissBtn);
  }

  async function pollPdfSelection() {
    if (!host || typeof host.getPdfSelection !== "function") return;
    if (document.visibilityState === "hidden") return;
    try {
      const sel = await host.getPdfSelection();
      if (!sel || !sel.text) {
        if (lastPdfSelection) {
          lastPdfSelection = null;
          renderPdfQuoteBar();
        }
        return;
      }
      if (
        !lastPdfSelection ||
        lastPdfSelection.text !== sel.text ||
        lastPdfSelection.pageNumber !== sel.pageNumber
      ) {
        lastPdfSelection = sel;
        renderPdfQuoteBar();
      }
    } catch {
      // Ignore transient selection poll errors
    }
  }

  function startPdfSelectionPolling() {
    if (pdfPollTimer) clearInterval(pdfPollTimer);
    pdfPollTimer = setInterval(pollPdfSelection, 950);
    pollPdfSelection();
  }

  function renderQueueBar() {
    if (!queueBar) return;
    queueBar.innerHTML = "";
    const queue = getQueueForKey(getActiveStreamKey());
    if (queue.length === 0) {
      queueBar.classList.add("hidden");
      return;
    }
    queueBar.classList.remove("hidden");

    const header = document.createElement("div");
    header.className = "za-queue-header";
    header.textContent = `待发送队列（${queue.length}）· 当前回答结束后自动发送`;
    queueBar.appendChild(header);

    queue.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "za-queue-item";

      const labelParts = [];
      if (item.quotes?.length) labelParts.push(`[${item.quotes.length} 引用]`);
      if (item.images?.length) labelParts.push(`[${item.images.length} 图]`);
      if (item.text) labelParts.push(item.text);
      const txt = document.createElement("div");
      txt.className = "za-queue-item-text";
      txt.textContent = labelParts.join(" ") || "（空消息）";
      txt.title = txt.textContent;

      const actions = document.createElement("div");
      actions.className = "za-queue-item-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "za-msg-action-btn";
      editBtn.textContent = "编辑";
      editBtn.addEventListener("click", () => {
        const [removed] = queue.splice(idx, 1);
        if (removed) {
          inputEl.value = inputEl.value.trim()
            ? `${removed.text}\n${inputEl.value}`
            : removed.text;
          if (Array.isArray(removed.images) && removed.images.length > 0) {
            pendingImages.push(...removed.images);
            renderPendingImages();
          }
          if (Array.isArray(removed.quotes) && removed.quotes.length > 0) {
            pendingQuotes.push(...removed.quotes);
            renderPendingQuotes();
          }
          autoGrowInput();
          inputEl.focus();
        }
        renderQueueBar();
        updateQueueButtonUI();
      });

      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "za-msg-action-btn";
      rmBtn.textContent = "×";
      rmBtn.title = "取消排队";
      rmBtn.addEventListener("click", () => {
        queue.splice(idx, 1);
        renderQueueBar();
      });

      actions.appendChild(editBtn);
      actions.appendChild(rmBtn);
      row.appendChild(txt);
      row.appendChild(actions);
      queueBar.appendChild(row);
    });
  }

  function enqueueComposerMessage() {
    if (!hasComposerContent()) return;
    const sess = getSession(currentSessionKey);
    const streamKey = makeStreamKey(currentSessionKey, sess.id);
    getQueueForKey(streamKey).push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sessionKey: currentSessionKey,
      threadId: sess.id,
      text: inputEl.value.trim(),
      images: [...pendingImages],
      quotes: [...pendingQuotes],
    });
    inputEl.value = "";
    pendingImages = [];
    pendingQuotes = [];
    autoGrowInput();
    renderPendingImages();
    renderPendingQuotes();
    renderQueueBar();
    updateQueueButtonUI();
  }

  function flushNextQueuedMessage(streamKey) {
    const queue = messageQueues.get(streamKey);
    if (!queue || queue.length === 0 || activeStreams.has(streamKey)) return;
    const next = queue.shift();
    if (getActiveStreamKey() === streamKey) {
      renderQueueBar();
    }
    if (!next) return;
    sendMessage(next);
  }

  function rollbackFromUserIndex(userIdx, { restoreToComposer = false } = {}) {
    if (isCurrentThreadStreaming()) return;
    const sess = getSession(currentSessionKey);
    if (!Array.isArray(sess.messages) || userIdx < 0 || userIdx >= sess.messages.length) {
      return;
    }
    const targetMsg = sess.messages[userIdx];
    if (!targetMsg || targetMsg.role !== "user") return;

    sess.messages = sess.messages.slice(0, userIdx);
    sess.agyConversationId = null;
    sess.needsReplay = sess.messages.length > 0;
    sess.title = sess.messages.length > 0 ? deriveThreadTitle(sess.messages) : "新对话";
    sess.updatedAt = Date.now();
    normalizePaperEntry(currentSessionKey).updatedAt = sess.updatedAt;
    scheduleSaveSessions();

    if (restoreToComposer) {
      inputEl.value = targetMsg.text || "";
      pendingImages = Array.isArray(targetMsg.images)
        ? targetMsg.images
            .filter((img) => img && !img.omitted && img.base64)
            .map((img) => ({ ...img }))
        : [];
      pendingQuotes = Array.isArray(targetMsg.quotes)
        ? targetMsg.quotes.map((q) => ({ ...q }))
        : [];
      renderPendingImages();
      renderPendingQuotes();
      autoGrowInput();
      updateQueueButtonUI();
    }

    renderMessages();
    if (historyDrawer && !historyDrawer.classList.contains("hidden")) {
      renderHistoryDrawer();
    }
    if (restoreToComposer) {
      inputEl.focus();
    }
  }

  function findPrecedingUserIndex(assistantIdx) {
    const sess = getSession(currentSessionKey);
    for (let i = assistantIdx - 1; i >= 0; i--) {
      if (sess.messages[i]?.role === "user") return i;
    }
    return -1;
  }

  function renderUserMessage(msg, idx = -1) {
    const wrap = document.createElement("div");
    wrap.className = "za-msg-user-wrap";

    const el = document.createElement("div");
    el.className = "za-msg-user";

    if (Array.isArray(msg.quotes) && msg.quotes.length > 0) {
      const qWrap = document.createElement("div");
      qWrap.className = "za-msg-quotes";
      for (const q of msg.quotes) {
        const qItem = document.createElement("div");
        qItem.className = "za-msg-quote-item";
        if (q.source) {
          const srcEl = document.createElement("div");
          srcEl.className = "za-msg-quote-source";
          srcEl.textContent = q.source;
          qItem.appendChild(srcEl);
        }
        const tEl = document.createElement("div");
        tEl.className = "za-msg-quote-text";
        tEl.textContent = q.text || "";
        qItem.appendChild(tEl);
        qWrap.appendChild(qItem);
      }
      el.appendChild(qWrap);
    }

    if (Array.isArray(msg.images) && msg.images.length > 0) {
      const imgWrap = document.createElement("div");
      imgWrap.className = "za-msg-user-imgs";
      for (const img of msg.images) {
        if (img.omitted || !img.base64) {
          const span = document.createElement("span");
          span.className = "za-img-omitted";
          span.textContent = `[截图: ${img.name || "image"}]`;
          imgWrap.appendChild(span);
        } else {
          const imgEl = document.createElement("img");
          const src = img.base64.startsWith("data:")
            ? img.base64
            : `data:${img.mimeType || "image/png"};base64,${img.base64}`;
          imgEl.src = src;
          imgEl.alt = img.name || "截图";
          imgEl.addEventListener("click", () => openLightbox(src));
          imgWrap.appendChild(imgEl);
        }
      }
      el.appendChild(imgWrap);
    }

    if (msg.text) {
      const txt = document.createElement("div");
      txt.textContent = msg.text;
      el.appendChild(txt);
    }
    wrap.appendChild(el);

    if (idx >= 0) {
      const actions = document.createElement("div");
      actions.className = "za-user-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "za-msg-action-btn";
      editBtn.textContent = "编辑重发";
      editBtn.title = "撤回至此轮并编辑后重新发送";
      editBtn.addEventListener("click", () => {
        rollbackFromUserIndex(idx, { restoreToComposer: true });
      });

      const undoBtn = document.createElement("button");
      undoBtn.type = "button";
      undoBtn.className = "za-msg-action-btn";
      undoBtn.textContent = "撤回";
      undoBtn.title = "撤回此轮及后续对话";
      undoBtn.addEventListener("click", () => {
        rollbackFromUserIndex(idx, { restoreToComposer: false });
      });

      actions.appendChild(editBtn);
      actions.appendChild(undoBtn);
      wrap.appendChild(actions);
    }

    return wrap;
  }

  function updateThoughtBox(
    detailsEl,
    thoughtText,
    tools,
    { live = false, durationMs = null, currentStep = "" } = {}
  ) {
    const hasThought = Boolean(thoughtText && thoughtText.trim());
    const hasTools = Array.isArray(tools) && tools.length > 0;
    const summaryEl = detailsEl.querySelector(":scope > summary");
    const contentEl = detailsEl.querySelector(":scope > .za-thought-content");

    detailsEl.classList.toggle("live", live);
    if (summaryEl) {
      summaryEl.innerHTML = "";
      if (live) {
        const dot = document.createElement("span");
        dot.className = "za-thought-dot";
        summaryEl.appendChild(dot);
      }
      const txt = document.createElement("span");
      txt.className = "za-thought-summary-text";
      const durStr = Number.isFinite(durationMs) ? formatDuration(durationMs) : "";
      if (live) {
        const stepPart = currentStep
          ? `正在执行: ${currentStep}`
          : "思考中";
        const countPart = hasTools ? ` · 已完成 ${tools.length} 步` : "";
        txt.textContent = `${stepPart}${durStr ? " · " + durStr : ""}${countPart}`;
      } else {
        const head = durStr ? `思考了 ${durStr}` : "思考与步骤";
        const countPart = hasTools ? ` · ${tools.length} 个步骤` : "";
        txt.textContent = `${head}${countPart}`;
      }
      summaryEl.appendChild(txt);
    }

    if (contentEl) {
      contentEl.innerHTML = "";
      if (hasTools) {
        const list = document.createElement("div");
        list.className = "za-step-list";
        tools.forEach((t, i) => {
          const item = document.createElement("div");
          const isLastActive = live && i === tools.length - 1;
          item.className = isLastActive ? "za-step-item active" : "za-step-item";
          const icon = document.createElement("span");
          icon.className = "za-step-icon";
          icon.textContent = isLastActive ? "●" : "✓";
          const label = document.createElement("span");
          label.textContent = t;
          item.appendChild(icon);
          item.appendChild(label);
          list.appendChild(item);
        });
        contentEl.appendChild(list);
      }
      if (hasThought) {
        const tNode = document.createElement("div");
        tNode.className = "za-thought-raw";
        tNode.textContent = thoughtText;
        contentEl.appendChild(tNode);
      }
    }
  }

  function renderThoughtSection(
    thoughtText,
    tools,
    optionsOrOpen = false
  ) {
    const opts =
      typeof optionsOrOpen === "boolean"
        ? { open: optionsOrOpen }
        : optionsOrOpen || {};
    const hasThought = Boolean(thoughtText && thoughtText.trim());
    const hasTools = Array.isArray(tools) && tools.length > 0;
    if (!hasThought && !hasTools && !opts.live) return null;

    const details = document.createElement("details");
    details.className = "za-thought-box";
    if (opts.open) details.open = true;

    const summary = document.createElement("summary");
    details.appendChild(summary);

    const body = document.createElement("div");
    body.className = "za-thought-content";
    details.appendChild(body);

    updateThoughtBox(details, thoughtText, tools, opts);
    return details;
  }

  function renderAssistantMessage(msg, idx = -1) {
    const el = document.createElement("div");
    el.className = "za-msg-assistant";

    const thoughtEl = renderThoughtSection(msg.thought, msg.tools, {
      open: false,
      live: false,
      durationMs: msg.thoughtDurationMs ?? null,
    });
    if (thoughtEl) el.appendChild(thoughtEl);

    const md = document.createElement("div");
    md.className = "za-md";
    if (msg.error) {
      md.innerHTML = `<div class="za-msg-error">${escapeHtml(msg.error)}</div>`;
    } else {
      md.innerHTML = renderMarkdownMath(msg.text || "");
      bindCodeCopyButtons(md);
    }
    el.appendChild(md);

    const showActions = (msg.text && !msg.error) || msg.interrupted;
    if (showActions) {
      const actions = document.createElement("div");
      actions.className = "za-msg-actions";

      if (msg.interrupted) {
        const badge = document.createElement("span");
        badge.className = "za-interrupted-badge";
        badge.textContent = "已中断";
        actions.appendChild(badge);
      }

      if (msg.text && !msg.error) {
        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "za-msg-action-btn";
        copyBtn.textContent = "复制为 Markdown";
        copyBtn.addEventListener("click", () => {
          copyText(msg.text).then(() => {
            copyBtn.textContent = "已复制";
            setTimeout(() => (copyBtn.textContent = "复制为 Markdown"), 1400);
          });
        });
        actions.appendChild(copyBtn);
      }

      if (msg.interrupted && idx >= 0) {
        const prevUserIdx = findPrecedingUserIndex(idx);
        if (prevUserIdx >= 0) {
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = "za-msg-action-btn";
          editBtn.textContent = "编辑重发";
          editBtn.addEventListener("click", () => {
            rollbackFromUserIndex(prevUserIdx, { restoreToComposer: true });
          });

          const undoBtn = document.createElement("button");
          undoBtn.type = "button";
          undoBtn.className = "za-msg-action-btn";
          undoBtn.textContent = "撤回本轮";
          undoBtn.addEventListener("click", () => {
            rollbackFromUserIndex(prevUserIdx, { restoreToComposer: false });
          });

          actions.appendChild(editBtn);
          actions.appendChild(undoBtn);
        }
      }

      if (msg.mode) {
        const tag = document.createElement("span");
        tag.textContent =
          msg.mode === "bridge"
            ? "agy"
            : msg.mode === "gemini"
              ? "Gemini API"
              : "OpenAI 兼容";
        actions.appendChild(tag);
      }
      el.appendChild(actions);
    }

    return el;
  }

  function renderEmptyState() {
    const wrap = document.createElement("div");
    wrap.className = "za-empty";

    const logo = document.createElement("img");
    logo.className = "za-empty-logo";
    logo.src = "icons/icon.svg";
    logo.alt = "";
    wrap.appendChild(logo);

    const title = document.createElement("div");
    title.className = "za-empty-title";
    title.textContent = "Antigravity 论文答疑";
    wrap.appendChild(title);

    const paper = document.createElement("div");
    paper.className = "za-empty-paper";
    paper.textContent = currentPaperContext?.title
      ? currentPaperContext.title
      : "打开或选中一篇论文后，会自动附带上下文";
    wrap.appendChild(paper);

    const starters = document.createElement("div");
    starters.className = "za-starters";
    const starterItems = [
      {
        label: "总结核心贡献与方法",
        prompt: "请用清晰的结构总结这篇论文的核心问题、方法和主要贡献。",
      },
      {
        label: "梳理文章框架与逻辑",
        prompt:
          "请梳理这篇文章的整体架构框架、分类体系与总体行文逻辑：按章节提炼各部分核心内容、彼此间的递进或对比关系，以及全文的关键总结与开放问题，帮助我快速把握全貌。",
      },
      {
        label: "分析局限与可改进点",
        prompt: "这篇论文的方法有哪些局限性或可以改进的地方？",
      },
    ];
    for (const item of starterItems) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "za-starter-btn";
      btn.textContent = item.label;
      btn.addEventListener("click", () => {
        inputEl.value = item.prompt;
        autoGrowInput();
        sendMessage();
      });
      starters.appendChild(btn);
    }
    wrap.appendChild(starters);

    const tip = document.createElement("div");
    tip.className = "za-empty-tip";
    tip.textContent = "可直接粘贴论文段落或公式/图表截图 (Ctrl+V)";
    wrap.appendChild(tip);

    return wrap;
  }

  function renderStreamToDOM(streamState) {
    if (!streamState || !streamState.dom) return;
    if (getActiveStreamKey() !== streamState.streamKey) return;
    const { assistantWrap, thoughtDetailsEl, mdEl } = streamState.dom;
    if (!assistantWrap || !assistantWrap.isConnected) return;

    const hasAnswer = Boolean(streamState.streamedText);
    if (hasAnswer && streamState.thoughtDurationMs === null) {
      streamState.thoughtDurationMs = Date.now() - streamState.thinkStartMs;
      if (streamState.elapsedTimer) {
        clearInterval(streamState.elapsedTimer);
        streamState.elapsedTimer = null;
      }
    }
    if (thoughtDetailsEl) {
      const latestStep =
        streamState.streamedTools.length > 0
          ? streamState.streamedTools[streamState.streamedTools.length - 1]
          : "";
      if (hasAnswer && !streamState.thoughtCollapsedOnAnswer && !streamState.userToggledThought) {
        streamState.thoughtCollapsedOnAnswer = true;
        if (thoughtDetailsEl.open) {
          thoughtDetailsEl.dataset.programmatic = "1";
          thoughtDetailsEl.open = false;
        }
      }
      updateThoughtBox(
        thoughtDetailsEl,
        streamState.streamedThought,
        streamState.streamedTools,
        {
          live: !hasAnswer,
          durationMs: hasAnswer
            ? streamState.thoughtDurationMs
            : Date.now() - streamState.thinkStartMs,
          currentStep: hasAnswer ? "" : latestStep,
        }
      );
    }

    if (streamState.streamedText) {
      mdEl.innerHTML = renderMarkdownMath(streamState.streamedText);
      bindCodeCopyButtons(mdEl);
    }
    scrollToBottom(false);
  }

  function attachStreamDOM(streamState) {
    const assistantWrap = document.createElement("div");
    assistantWrap.className = "za-msg-assistant";
    const thoughtContainer = document.createElement("div");
    const mdEl = document.createElement("div");
    mdEl.className = "za-md";
    if (streamState.streamedText) {
      mdEl.innerHTML = renderMarkdownMath(streamState.streamedText);
      bindCodeCopyButtons(mdEl);
    } else {
      mdEl.innerHTML = `<span class="za-typing"><span class="za-typing-dot"></span><span class="za-typing-dot"></span><span class="za-typing-dot"></span></span>`;
    }

    const hasAnswer = Boolean(streamState.streamedText);
    const latestStep =
      streamState.streamedTools.length > 0
        ? streamState.streamedTools[streamState.streamedTools.length - 1]
        : "";
    const thoughtDetailsEl = renderThoughtSection(
      streamState.streamedThought,
      streamState.streamedTools,
      {
        live: !hasAnswer,
        durationMs: hasAnswer
          ? streamState.thoughtDurationMs
          : Date.now() - streamState.thinkStartMs,
        currentStep: hasAnswer ? "" : latestStep,
        open: Boolean(streamState.userOpenedThought),
      }
    );
    if (thoughtDetailsEl) {
      thoughtDetailsEl.addEventListener("toggle", () => {
        if (thoughtDetailsEl.dataset.programmatic === "1") {
          thoughtDetailsEl.dataset.programmatic = "";
          return;
        }
        streamState.userToggledThought = true;
        streamState.userOpenedThought = thoughtDetailsEl.open;
      });
      thoughtContainer.appendChild(thoughtDetailsEl);
    }

    assistantWrap.appendChild(thoughtContainer);
    assistantWrap.appendChild(mdEl);
    streamState.dom = { assistantWrap, thoughtDetailsEl, mdEl };
    return assistantWrap;
  }

  function renderMessages() {
    messagesEl.innerHTML = "";
    const sess = getSession(currentSessionKey);
    const activeKey = makeStreamKey(currentSessionKey, sess.id);

    // Detach stale DOM references from streams belonging to other papers/threads
    for (const [key, state] of activeStreams.entries()) {
      if (key !== activeKey) {
        state.dom = null;
      }
    }

    const activeStream = activeStreams.get(activeKey) || null;
    if ((!sess.messages || sess.messages.length === 0) && !activeStream) {
      messagesEl.appendChild(renderEmptyState());
      syncStreamingUI();
      return;
    }

    (sess.messages || []).forEach((msg, idx) => {
      if (msg.role === "user") {
        messagesEl.appendChild(renderUserMessage(msg, idx));
      } else {
        messagesEl.appendChild(renderAssistantMessage(msg, idx));
      }
    });

    if (activeStream) {
      messagesEl.appendChild(attachStreamDOM(activeStream));
    }

    syncStreamingUI();
    scrollToBottom(true);
  }

  function renderPendingImages() {
    imageStrip.innerHTML = "";
    if (pendingImages.length === 0) {
      imageStrip.classList.add("hidden");
      return;
    }
    imageStrip.classList.remove("hidden");
    pendingImages.forEach((img, idx) => {
      const chip = document.createElement("div");
      chip.className = "za-img-chip";
      const src = `data:${img.mimeType};base64,${img.base64}`;
      const el = document.createElement("img");
      el.src = src;
      el.alt = img.name || "截图";
      el.addEventListener("click", () => openLightbox(src));

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "za-img-remove";
      rm.textContent = "×";
      rm.title = "移除图片";
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        pendingImages.splice(idx, 1);
        renderPendingImages();
        updateQueueButtonUI();
      });

      chip.appendChild(el);
      chip.appendChild(rm);
      imageStrip.appendChild(chip);
    });
  }

  function addImageFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.replace(/^data:[^;]+;base64,/, "");
      if (!base64) return;
      pendingImages.push({
        name: file.name || `screenshot-${Date.now()}.png`,
        mimeType: file.type || "image/png",
        base64,
      });
      renderPendingImages();
      updateQueueButtonUI();
    };
    reader.readAsDataURL(file);
  }

  function autoGrowInput() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 160) + "px";
  }

  function syncStreamingUI() {
    const streaming = isCurrentThreadStreaming();
    sendBtn.classList.toggle("streaming", streaming);
    sendIcon.classList.toggle("hidden", streaming);
    stopIcon.classList.toggle("hidden", !streaming);
    sendBtn.title = streaming ? "停止生成" : "发送 (Enter)";
    updateQueueButtonUI();
    renderQueueBar();
  }

  async function sendMessage(queuedItem = null) {
    if (!queuedItem && isCurrentThreadStreaming()) {
      const curStream = getCurrentStream();
      if (curStream?.abortController) curStream.abortController.abort();
      return;
    }

    const fromQueue = Boolean(queuedItem);
    const text = fromQueue ? String(queuedItem.text || "").trim() : inputEl.value.trim();
    const imagesToSend = fromQueue
      ? Array.isArray(queuedItem.images) ? [...queuedItem.images] : []
      : [...pendingImages];
    const quotesToSend = fromQueue
      ? Array.isArray(queuedItem.quotes) ? [...queuedItem.quotes] : []
      : [...pendingQuotes];
    if (!text && imagesToSend.length === 0 && quotesToSend.length === 0) return;

    const requestPrefs = { ...prefs };
    const activeMode = requestPrefs.mode || "bridge";
    const endpoint = String(requestPrefs.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");

    let targetSessionKey;
    let targetPaperEntry;
    let targetSess;
    let requestPaperContext = currentPaperContext;

    if (fromQueue && queuedItem.sessionKey && queuedItem.threadId) {
      targetSessionKey = queuedItem.sessionKey;
      targetPaperEntry = normalizePaperEntry(targetSessionKey);
      targetSess = getSessionById(targetSessionKey, queuedItem.threadId);
      if (!targetSess) return;
      if (targetSessionKey === currentSessionKey && host && prefs.contextMode !== "none") {
        try {
          requestPaperContext = await host.getPaperContext(prefs.contextMode);
          currentPaperContext = requestPaperContext;
        } catch {
          // Use cached context
        }
      }
    } else {
      // Refresh paper context right before sending if not in "none" mode
      if (host && prefs.contextMode !== "none") {
        try {
          const refreshed = await host.getPaperContext(prefs.contextMode);
          requestPaperContext = refreshed;
          currentPaperContext = refreshed;
          const refreshedKey = refreshed?.itemKey || "__general__";
          if (refreshedKey !== currentSessionKey) {
            currentSessionKey = refreshedKey;
            if (refreshed?.title) {
              paperTitleEl.textContent = refreshed.title;
              paperTitleEl.title = refreshed.title;
            }
            renderMessages();
          }
          if (refreshed?.pageNumber) {
            pagePillEl.textContent = refreshed.pageCount
              ? `第 ${refreshed.pageNumber}/${refreshed.pageCount} 页`
              : `第 ${refreshed.pageNumber} 页`;
            pagePillEl.classList.remove("hidden");
          }
        } catch {
          // Use cached context
        }
      }
      targetSessionKey = currentSessionKey;
      targetPaperEntry = normalizePaperEntry(targetSessionKey);
      targetSess = getSession(targetSessionKey);
    }

    const streamKey = makeStreamKey(targetSessionKey, targetSess.id);
    if (activeStreams.has(streamKey)) {
      return;
    }

    if (requestPaperContext?.title && (!targetPaperEntry.title || targetSessionKey === requestPaperContext.itemKey)) {
      targetPaperEntry.title = requestPaperContext.title;
    }

    const userTurns = targetSess.messages
      .filter((msg) => msg.role === "user")
      .map((msg) => msg.text);
    userTurns.push(text);

    const historySnapshot = targetSess.messages.map((msg) => {
      let msgText =
        msg.role === "user" && Array.isArray(msg.quotes) && msg.quotes.length > 0
          ? window.ZAClients.formatMessageWithQuotes(msg.text, msg.quotes)
          : msg.text;
      if (activeMode === "openai" && msg.fileContext && msg.fileEndpoint === endpoint) {
        msgText = msgText + "\n\n" + msg.fileContext;
      }
      return msgText === msg.text ? msg : { ...msg, text: msgText };
    });

    const userMsg = {
      role: "user",
      text,
      images: imagesToSend,
      quotes: quotesToSend,
      timestamp: Date.now(),
    };
    const userMsgIdx = targetSess.messages.length;
    targetSess.messages.push(userMsg);
    if (!targetSess.title || targetSess.title === "新对话") {
      targetSess.title = deriveThreadTitle(targetSess.messages);
    }
    targetSess.updatedAt = Date.now();
    targetPaperEntry.updatedAt = targetSess.updatedAt;

    if (!fromQueue) {
      inputEl.value = "";
      autoGrowInput();
      pendingImages = [];
      pendingQuotes = [];
      renderPendingImages();
      renderPendingQuotes();
    }

    const streamState = {
      streamKey,
      sessionKey: targetSessionKey,
      threadId: targetSess.id,
      abortController: new AbortController(),
      streamedText: "",
      streamedThought: "",
      streamedTools: [],
      thinkStartMs: Date.now(),
      thoughtDurationMs: null,
      userToggledThought: false,
      userOpenedThought: false,
      thoughtCollapsedOnAnswer: false,
      renderScheduled: false,
      elapsedTimer: null,
      dom: null,
    };
    activeStreams.set(streamKey, streamState);

    if (getActiveStreamKey() === streamKey) {
      const emptyEl = messagesEl.querySelector(".za-empty");
      if (emptyEl) emptyEl.remove();
      messagesEl.appendChild(renderUserMessage(userMsg, userMsgIdx));
      messagesEl.appendChild(attachStreamDOM(streamState));
      scrollToBottom(true);
    }
    syncStreamingUI();
    if (historyDrawer && !historyDrawer.classList.contains("hidden")) {
      renderHistoryDrawer();
    }

    streamState.elapsedTimer = setInterval(() => {
      if (streamState.streamedText) return;
      renderStreamToDOM(streamState);
    }, 200);

    const stopStreamTimer = () => {
      if (streamState.elapsedTimer) {
        clearInterval(streamState.elapsedTimer);
        streamState.elapsedTimer = null;
      }
    };

    const scheduleAssistantDOM = () => {
      if (streamState.renderScheduled) return;
      streamState.renderScheduled = true;
      requestAnimationFrame(() => {
        streamState.renderScheduled = false;
        renderStreamToDOM(streamState);
      });
    };

    let completedNormally = false;
    const outgoingMessage = window.ZAClients.formatMessageWithQuotes(text, quotesToSend);
    const shouldReplayBridge =
      activeMode === "bridge" &&
      Boolean(targetSess.needsReplay) &&
      !targetSess.agyConversationId;
    const priorMessages = shouldReplayBridge
      ? historySnapshot
          .filter((m) => m && (m.role === "user" || m.role === "assistant") && m.text)
          .map((m) => ({ role: m.role, text: m.text }))
      : [];

    try {
      let agentsGuide = "";
      if (
        (activeMode === "openai" || activeMode === "gemini") &&
        host &&
        typeof host.readAgentsGuide === "function"
      ) {
        try {
          agentsGuide = (await host.readAgentsGuide()) || "";
        } catch {
          agentsGuide = "";
        }
      }
      const result = await streamChat({
        mode: activeMode,
        prefs: requestPrefs,
        history: historySnapshot,
        message: outgoingMessage,
        paperTools: host?.paperTools || null,
        agentsGuide,
        priorMessages,
        readLocalFile: host?.readReferencedFiles
          ? async (path) => {
              if (!window.ZAClients.isUserFilePath(path, userTurns)) {
                throw new Error("只能读取用户在此对话中明确给出完整路径的 PDF 或文本文件。");
              }
              return host.readReferencedFiles([path]);
            }
          : null,
        images: imagesToSend,
        paperContext: requestPaperContext,
        agyConversationId: targetSess.agyConversationId || null,
        signal: streamState.abortController.signal,
        onMeta: ({ conversationId }) => {
          if (conversationId) {
            targetSess.agyConversationId = conversationId;
          }
        },
        onThought: (chunk) => {
          streamState.streamedThought += chunk;
          scheduleAssistantDOM();
        },
        onTool: (summary) => {
          streamState.streamedTools.push(summary);
          scheduleAssistantDOM();
        },
        onDelta: (chunk) => {
          streamState.streamedText += chunk;
          scheduleAssistantDOM();
        },
      });

      stopStreamTimer();
      if (streamState.thoughtDurationMs === null) {
        streamState.thoughtDurationMs = Date.now() - streamState.thinkStartMs;
      }

      if (result.conversationId) {
        targetSess.agyConversationId = result.conversationId;
      }
      if (shouldReplayBridge) {
        targetSess.needsReplay = false;
      }

      const finalMsg = {
        role: "assistant",
        text: streamState.streamedText || result.fullText || "",
        thought: streamState.streamedThought,
        tools: streamState.streamedTools,
        thoughtDurationMs: streamState.thoughtDurationMs,
        mode: activeMode,
        model:
          activeMode === "bridge"
            ? requestPrefs.bridgeModel || DEFAULT_BRIDGE_MODEL
            : "",
        timestamp: Date.now(),
      };
      const assistantIdx = targetSess.messages.length;
      targetSess.messages.push(finalMsg);
      targetSess.updatedAt = Date.now();
      targetPaperEntry.updatedAt = targetSess.updatedAt;
      scheduleSaveSessions();

      activeStreams.delete(streamKey);
      if (getActiveStreamKey() === streamKey) {
        if (streamState.dom?.assistantWrap?.isConnected) {
          streamState.dom.assistantWrap.replaceWith(
            renderAssistantMessage(finalMsg, assistantIdx)
          );
        } else {
          renderMessages();
        }
        scrollToBottom(false);
      }

      if (activeMode === "bridge") {
        bridgeHealth = { ...bridgeHealth, online: true, agyAvailable: true };
        updateStatusUI();
      }
      completedNormally = true;
    } catch (err) {
      stopStreamTimer();
      if (streamState.thoughtDurationMs === null) {
        streamState.thoughtDurationMs = Date.now() - streamState.thinkStartMs;
      }
      activeStreams.delete(streamKey);

      const isViewingTarget = getActiveStreamKey() === streamKey;
      if (err?.name === "AbortError") {
        if (streamState.streamedText) {
          const stoppedMsg = {
            role: "assistant",
            text: streamState.streamedText,
            interrupted: true,
            thought: streamState.streamedThought,
            tools: streamState.streamedTools,
            thoughtDurationMs: streamState.thoughtDurationMs,
            mode: activeMode,
            model:
              activeMode === "bridge"
                ? requestPrefs.bridgeModel || DEFAULT_BRIDGE_MODEL
                : "",
            timestamp: Date.now(),
          };
          const assistantIdx = targetSess.messages.length;
          targetSess.messages.push(stoppedMsg);
          scheduleSaveSessions();
          if (isViewingTarget) {
            if (streamState.dom?.assistantWrap?.isConnected) {
              streamState.dom.assistantWrap.replaceWith(
                renderAssistantMessage(stoppedMsg, assistantIdx)
              );
            } else {
              renderMessages();
            }
          }
        } else {
          // Aborted before any answer text arrived: withdraw turn & restore to composer
          targetSess.messages.pop();
          if (activeMode === "bridge") {
            targetSess.agyConversationId = null;
            targetSess.needsReplay = targetSess.messages.length > 0;
          }
          targetSess.title =
            targetSess.messages.length > 0
              ? deriveThreadTitle(targetSess.messages)
              : "新对话";
          scheduleSaveSessions();
          if (isViewingTarget) {
            if (streamState.dom?.assistantWrap?.isConnected) {
              streamState.dom.assistantWrap.remove();
            }
            inputEl.value = text;
            pendingImages = [...imagesToSend];
            pendingQuotes = [...quotesToSend];
            renderPendingImages();
            renderPendingQuotes();
            autoGrowInput();
            renderMessages();
            inputEl.focus();
          }
        }
      } else {
        const errMsg = {
          role: "assistant",
          text: "",
          thought: streamState.streamedThought,
          tools: streamState.streamedTools,
          thoughtDurationMs: streamState.thoughtDurationMs,
          error: err?.message || String(err),
          mode: activeMode,
          timestamp: Date.now(),
        };
        const assistantIdx = targetSess.messages.length;
        targetSess.messages.push(errMsg);
        scheduleSaveSessions();
        if (isViewingTarget) {
          if (streamState.dom?.assistantWrap?.isConnected) {
            streamState.dom.assistantWrap.replaceWith(
              renderAssistantMessage(errMsg, assistantIdx)
            );
          } else {
            renderMessages();
          }
        }
        if (activeMode === "bridge") {
          refreshBridgeHealth();
        }
      }
      if (isViewingTarget) {
        scrollToBottom(true);
      }
    } finally {
      stopStreamTimer();
      activeStreams.delete(streamKey);
      syncStreamingUI();
      if (historyDrawer && !historyDrawer.classList.contains("hidden")) {
        renderHistoryDrawer();
      }
      const queue = messageQueues.get(streamKey);
      if (completedNormally && queue && queue.length > 0) {
        setTimeout(() => flushNextQueuedMessage(streamKey), 80);
      }
    }
  }

  function startNewChat() {
    const entry = normalizePaperEntry(currentSessionKey);
    const current = getSession(currentSessionKey);

    // If current thread is already empty, just stay in it
    if (Array.isArray(current.messages) && current.messages.length === 0) {
      if (historyDrawer) historyDrawer.classList.add("hidden");
      inputEl.focus();
      return;
    }

    // Preserve current thread in history and open a fresh one
    const freshThread = {
      id: makeThreadId(),
      title: "新对话",
      agyConversationId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    entry.threads.unshift(freshThread);
    entry.activeThreadId = freshThread.id;
    entry.updatedAt = freshThread.updatedAt;
    scheduleSaveSessions();
    renderMessages();
    if (historyDrawer) {
      renderHistoryDrawer();
      historyDrawer.classList.add("hidden");
    }
    inputEl.focus();
  }

  // Event bindings
  modeSelect.addEventListener("change", () => {
    persistPref("mode", modeSelect.value);
    updateModelBadge();
    updateStatusUI();
    if (prefs.mode === "bridge") {
      refreshBridgeHealth();
    }
    startPdfSelectionPolling();
  });

  contextModeSelect.addEventListener("change", async () => {
    persistPref("contextMode", contextModeSelect.value);
    await refreshPaperContext();
  });

  refreshCtxBtn.addEventListener("click", () => {
    refreshPaperContext();
  });

  newChatBtn.addEventListener("click", startNewChat);

  if (historyBtn && historyDrawer) {
    historyBtn.addEventListener("click", () => {
      settingsDrawer.classList.add("hidden");
      historyDrawer.classList.toggle("hidden");
      if (!historyDrawer.classList.contains("hidden")) {
        renderHistoryDrawer();
      }
    });
  }

  if (historyNewBtn) {
    historyNewBtn.addEventListener("click", startNewChat);
  }

  if (historyCloseBtn && historyDrawer) {
    historyCloseBtn.addEventListener("click", () => {
      historyDrawer.classList.add("hidden");
    });
  }

  if (bridgeModelSelect) {
    bridgeModelSelect.addEventListener("change", () => {
      const selected = bridgeModelSelect.value.trim() || DEFAULT_BRIDGE_MODEL;
      persistPref("bridgeModel", selected);
      if (settingInputs.bridgeModel) {
        settingInputs.bridgeModel.value = selected;
      }
    });
  }

  settingsBtn.addEventListener("click", () => {
    if (historyDrawer) historyDrawer.classList.add("hidden");
    settingsDrawer.classList.toggle("hidden");
    if (!settingsDrawer.classList.contains("hidden")) {
      syncSettingInputs();
    }
  });

  modelBadge.addEventListener("click", () => {
    if (historyDrawer) historyDrawer.classList.add("hidden");
    settingsDrawer.classList.toggle("hidden");
    if (!settingsDrawer.classList.contains("hidden")) {
      syncSettingInputs();
    }
  });

  settingsClose.addEventListener("click", () => {
    settingsDrawer.classList.add("hidden");
  });

  saveSettingsBtn.addEventListener("click", async () => {
    for (const [key, el] of Object.entries(settingInputs)) {
      if (!el) continue;
      if (el.type === "checkbox") {
        persistPref(key, Boolean(el.checked));
      } else {
        persistPref(key, el.value.trim());
      }
    }
    if (!String(prefs.bridgeModel || "").trim()) {
      persistPref("bridgeModel", DEFAULT_BRIDGE_MODEL);
    }
    updateModelBadge();
    updateStatusUI();
    saveHint.textContent = "已保存";
    setTimeout(() => (saveHint.textContent = ""), 1800);
    if (prefs.mode === "bridge") {
      await refreshBridgeHealth();
    }
  });

  testBridgeBtn.addEventListener("click", async () => {
    const url = settingInputs.bridgeUrl.value.trim() || "http://127.0.0.1:23199";
    testBridgeStatus.textContent = "检测中...";
    const res = await checkBridgeHealth(url, 4000);
    bridgeHealth = res;
    updateStatusUI();
    if (res.online && res.agyAvailable) {
      testBridgeStatus.textContent = `已连接 (agy ${res.agyVersion || "OK"})`;
      testBridgeStatus.style.color = "var(--za-green)";
    } else if (res.online && !res.agyAvailable) {
      testBridgeStatus.textContent = "桥接在线，未检测到 agy";
      testBridgeStatus.style.color = "var(--za-amber)";
    } else {
      testBridgeStatus.textContent = `无法连接: ${res.error || "offline"}`;
      testBridgeStatus.style.color = "var(--za-red)";
    }
  });

  if (bannerStartBridge) {
    bannerStartBridge.addEventListener("click", async () => {
      if (!host || typeof host.startBridge !== "function") {
        bridgeBannerText.textContent = "请双击项目根目录的 start-bridge.bat 启动桥接服务。";
        return;
      }
      bannerStartBridge.disabled = true;
      bannerStartBridge.textContent = "启动中...";
      bridgeBannerText.textContent = "正在后台启动本地桥接服务 (node bridge/server.mjs)...";
      const res = host.startBridge();
      if (!res || !res.ok) {
        bannerStartBridge.disabled = false;
        bannerStartBridge.textContent = "一键启动桥接";
        bridgeBannerText.textContent = `启动失败: ${res?.error || "未知错误"}。你也可以手动双击 start-bridge.bat 或切换到直连 API。`;
        return;
      }
      // Poll health up to ~6 seconds while Node + agy initialize
      let connected = false;
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 900));
        const h = await refreshBridgeHealth();
        if (h.online) {
          connected = true;
          break;
        }
      }
      bannerStartBridge.disabled = false;
      bannerStartBridge.textContent = "一键启动桥接";
      if (!connected) {
        bridgeBannerText.textContent = "已发出启动命令，但尚未检测到 127.0.0.1:23199 响应。请稍等片刻点「重试连接」。";
      }
    });
  }

  bannerSwitchApi.addEventListener("click", () => {
    const targetMode = String(prefs.geminiApiKey || "").trim() ? "gemini" : "openai";
    modeSelect.value = targetMode;
    persistPref("mode", targetMode);
    updateModelBadge();
    updateStatusUI();
    if (targetMode === "gemini" && !String(prefs.geminiApiKey || "").trim()) {
      settingsDrawer.classList.remove("hidden");
    } else if (targetMode === "openai" && !String(prefs.openaiApiKey || "").trim()) {
      settingsDrawer.classList.remove("hidden");
    }
  });

  bannerRetry.addEventListener("click", () => {
    refreshBridgeHealth();
  });

  if (tabBtn) {
    tabBtn.addEventListener("click", () => {
      if (host && typeof host.openTab === "function") {
        host.openTab();
      }
    });
  }

  popoutBtn.addEventListener("click", () => {
    if (host && typeof host.openPopout === "function") {
      host.openPopout();
    }
  });

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("tab") === "1") {
    document.body.setAttribute("data-layout", "tab");
    if (tabBtn) tabBtn.classList.add("hidden");
  }
  if (urlParams.get("popout") === "1") {
    popoutBtn.classList.add("hidden");
  }

  attachBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    for (const file of fileInput.files || []) {
      addImageFile(file);
    }
    fileInput.value = "";
  });

  inputEl.addEventListener("input", () => {
    autoGrowInput();
    updateQueueButtonUI();
  });
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (isCurrentThreadStreaming()) {
        if (hasComposerContent()) {
          enqueueComposerMessage();
        }
      } else {
        sendMessage();
      }
    }
  });

  if (queueBtn) {
    queueBtn.addEventListener("click", enqueueComposerMessage);
  }

  // Floating selection Quote popover inside chat thread
  messagesEl.addEventListener("mouseup", () => {
    setTimeout(() => {
      const sel = window.getSelection();
      const selectedText = sel ? sel.toString().trim() : "";
      if (!selectedText || !sel || sel.rangeCount === 0) {
        hideSelectionPopover();
        return;
      }
      const range = sel.getRangeAt(0);
      const container = range.commonAncestorContainer;
      const anchorEl =
        container.nodeType === 1 ? container : container.parentElement;
      if (!anchorEl || !messagesEl.contains(anchorEl)) {
        hideSelectionPopover();
        return;
      }
      const assistantEl = anchorEl.closest(".za-msg-assistant");
      const userEl = anchorEl.closest(".za-msg-user");
      if (!assistantEl && !userEl) {
        hideSelectionPopover();
        return;
      }
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideSelectionPopover();
        return;
      }
      currentSelectionQuote = {
        text: selectedText.slice(0, 4000),
        source: assistantEl ? "AI 回答" : "历史消息",
      };
      if (selectionPopover) {
        selectionPopover.classList.remove("hidden");
        const popW = selectionPopover.offsetWidth || 120;
        const popH = selectionPopover.offsetHeight || 28;
        const left = Math.max(
          8,
          Math.min(window.innerWidth - popW - 8, rect.left + rect.width / 2 - popW / 2)
        );
        const top = Math.max(8, rect.top - popH - 6);
        selectionPopover.style.left = `${left}px`;
        selectionPopover.style.top = `${top}px`;
      }
    }, 10);
  });

  messagesEl.addEventListener("scroll", hideSelectionPopover, { passive: true });
  document.addEventListener("mousedown", (e) => {
    if (selectionPopover && !selectionPopover.contains(e.target)) {
      hideSelectionPopover();
    }
  });

  if (selQuoteBtn) {
    selQuoteBtn.addEventListener("mousedown", (e) => e.preventDefault());
    selQuoteBtn.addEventListener("click", () => {
      if (currentSelectionQuote) {
        addPendingQuote(currentSelectionQuote);
      }
      try {
        window.getSelection()?.removeAllRanges();
      } catch {
        // Ignore
      }
      hideSelectionPopover();
    });
  }

  if (selCopyBtn) {
    selCopyBtn.addEventListener("mousedown", (e) => e.preventDefault());
    selCopyBtn.addEventListener("click", () => {
      if (currentSelectionQuote?.text) {
        copyText(currentSelectionQuote.text);
      }
      hideSelectionPopover();
    });
  }

  window.addEventListener("focus", pollPdfSelection);
  composerCard.addEventListener("mouseenter", pollPdfSelection);

  // Clipboard paste for formula / figure screenshots (normal text paste untouched!)
  inputEl.addEventListener("paste", (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    let handledImage = false;
    for (const item of items) {
      if (item.type && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          addImageFile(file);
          handledImage = true;
        }
      }
    }
    // Only prevent default if clipboard contained ONLY images (no plain text)
    if (handledImage && !e.clipboardData.getData("text/plain")) {
      e.preventDefault();
    }
  });

  // Drag & drop screenshots onto composer
  composerCard.addEventListener("dragover", (e) => {
    e.preventDefault();
    composerCard.classList.add("dragover");
  });
  composerCard.addEventListener("dragleave", () => {
    composerCard.classList.remove("dragover");
  });
  composerCard.addEventListener("drop", (e) => {
    e.preventDefault();
    composerCard.classList.remove("dragover");
    for (const file of e.dataTransfer?.files || []) {
      addImageFile(file);
    }
  });

  sendBtn.addEventListener("click", () => sendMessage());

  lightbox.addEventListener("click", () => {
    lightbox.classList.add("hidden");
    lightboxImg.src = "";
  });

  // Host integration
  async function initWithHost(zoteroHost) {
    host = zoteroHost || null;
    applyTheme();
    loadPrefsFromHost();
    await loadAllSessions();
    await refreshPaperContext();
    renderMessages();
    if (prefs.mode === "bridge") {
      refreshBridgeHealth();
    }
    startPdfSelectionPolling();
  }

  function resolveHost() {
    if (window.__zoteroHost) return window.__zoteroHost;
    try {
      if (window.frameElement && window.frameElement._zaHostBridge) {
        return window.frameElement._zaHostBridge;
      }
    } catch {
      // Ignore
    }
    try {
      if (window.wrappedJSObject?.__zoteroHost) {
        return window.wrappedJSObject.__zoteroHost;
      }
    } catch {
      // Ignore
    }
    return null;
  }

  window.addEventListener("za-host-ready", () => {
    const h = resolveHost();
    if (h) initWithHost(h);
  });

  window.addEventListener("message", (e) => {
    if (e.data && e.data.type === "za-item-change") {
      if (!host) {
        const h = resolveHost();
        if (h) {
          initWithHost(h);
          return;
        }
      }
      refreshPaperContext();
    }
  });

  // Boot immediately from injected host or iframe property
  initWithHost(resolveHost());
})();
