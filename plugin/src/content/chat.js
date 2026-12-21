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
  let bridgeHealth = { online: false, agyAvailable: false };
  let activeAbortController = null;
  let isStreaming = false;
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
      meta.textContent = `${tag}${count} 条消息 · ${formatRelativeTime(thread.updatedAt)}`;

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
    if (isStreaming && activeAbortController) {
      activeAbortController.abort();
    }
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

      if (keyChanged && !isStreaming) {
        renderMessages();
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

  function renderUserMessage(msg) {
    const el = document.createElement("div");
    el.className = "za-msg-user";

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
    return el;
  }

  function renderThoughtSection(thoughtText, tools, openByDefault = false) {
    const hasThought = Boolean(thoughtText && thoughtText.trim());
    const hasTools = Array.isArray(tools) && tools.length > 0;
    if (!hasThought && !hasTools) return null;

    const details = document.createElement("details");
    details.className = "za-thought-box";
    if (openByDefault) details.open = true;

    const summary = document.createElement("summary");
    const toolCount = hasTools ? ` · ${tools.length} 个步骤` : "";
    summary.textContent = `思考与步骤${toolCount}`;
    details.appendChild(summary);

    const body = document.createElement("div");
    body.className = "za-thought-content";
    if (hasTools) {
      const toolWrap = document.createElement("div");
      for (const t of tools) {
        const pill = document.createElement("span");
        pill.className = "za-tool-pill";
        pill.textContent = t;
        toolWrap.appendChild(pill);
      }
      body.appendChild(toolWrap);
    }
    if (hasThought) {
      const tNode = document.createElement("div");
      tNode.textContent = thoughtText;
      body.appendChild(tNode);
    }
    details.appendChild(body);
    return details;
  }

  function renderAssistantMessage(msg) {
    const el = document.createElement("div");
    el.className = "za-msg-assistant";

    const thoughtEl = renderThoughtSection(msg.thought, msg.tools, false);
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

    if (msg.text && !msg.error) {
      const actions = document.createElement("div");
      actions.className = "za-msg-actions";
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "za-msg-action-btn";
      copyBtn.textContent = "复制回答";
      copyBtn.addEventListener("click", () => {
        copyText(msg.text).then(() => {
          copyBtn.textContent = "已复制";
          setTimeout(() => (copyBtn.textContent = "复制回答"), 1400);
        });
      });
      actions.appendChild(copyBtn);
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
        label: "解释当前页内容",
        prompt: "请解释当前页的核心思路和关键符号/公式含义。",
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

  function renderMessages() {
    messagesEl.innerHTML = "";
    const sess = getSession(currentSessionKey);
    if (!sess.messages || sess.messages.length === 0) {
      messagesEl.appendChild(renderEmptyState());
      return;
    }
    for (const msg of sess.messages) {
      if (msg.role === "user") {
        messagesEl.appendChild(renderUserMessage(msg));
      } else {
        messagesEl.appendChild(renderAssistantMessage(msg));
      }
    }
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
    };
    reader.readAsDataURL(file);
  }

  function autoGrowInput() {
    inputEl.style.height = "auto";
    inputEl.style.height = Math.min(inputEl.scrollHeight, 160) + "px";
  }

  function setStreamingUI(streaming) {
    isStreaming = streaming;
    sendBtn.classList.toggle("streaming", streaming);
    sendIcon.classList.toggle("hidden", streaming);
    stopIcon.classList.toggle("hidden", !streaming);
    sendBtn.title = streaming ? "停止生成" : "发送 (Enter)";
  }

  async function sendMessage() {
    if (isStreaming) {
      if (activeAbortController) activeAbortController.abort();
      return;
    }

    const text = inputEl.value.trim();
    const imagesToSend = [...pendingImages];
    if (!text && imagesToSend.length === 0) return;

    const requestPrefs = { ...prefs };
    const activeMode = requestPrefs.mode || "bridge";
    const endpoint = String(requestPrefs.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
    const userTurns = getSession(currentSessionKey).messages
      .filter(msg => msg.role === "user").map(msg => msg.text);
    userTurns.push(text);

    // Refresh paper context right before sending if not in "none" mode
    if (host && prefs.contextMode !== "none") {
      try {
        currentPaperContext = await host.getPaperContext(prefs.contextMode);
        if (currentPaperContext?.pageNumber) {
          pagePillEl.textContent = currentPaperContext.pageCount
            ? `第 ${currentPaperContext.pageNumber}/${currentPaperContext.pageCount} 页`
            : `第 ${currentPaperContext.pageNumber} 页`;
          pagePillEl.classList.remove("hidden");
        }
      } catch {
        // Use cached context
      }
    }

    const sess = getSession(currentSessionKey);
    const paperEntry = normalizePaperEntry(currentSessionKey);
    if (currentPaperContext?.title) {
      paperEntry.title = currentPaperContext.title;
    }

    const historySnapshot = sess.messages.map((msg) =>
      activeMode === "openai" && msg.fileContext && msg.fileEndpoint === endpoint
        ? { ...msg, text: msg.text + "\n\n" + msg.fileContext }
        : msg
    );
    const userMsg = {
      role: "user",
      text,
      images: imagesToSend,
      timestamp: Date.now(),
    };
    sess.messages.push(userMsg);
    if (!sess.title || sess.title === "新对话") {
      sess.title = deriveThreadTitle(sess.messages);
    }
    sess.updatedAt = Date.now();
    paperEntry.updatedAt = sess.updatedAt;

    // Clear composer
    inputEl.value = "";
    autoGrowInput();
    pendingImages = [];
    renderPendingImages();

    // Remove empty state if present
    const emptyEl = messagesEl.querySelector(".za-empty");
    if (emptyEl) emptyEl.remove();

    messagesEl.appendChild(renderUserMessage(userMsg));

    // Create streaming assistant placeholder DOM
    const assistantWrap = document.createElement("div");
    assistantWrap.className = "za-msg-assistant";
    const thoughtContainer = document.createElement("div");
    const mdEl = document.createElement("div");
    mdEl.className = "za-md";
    mdEl.innerHTML = `<span class="za-typing"><span class="za-typing-dot"></span><span class="za-typing-dot"></span><span class="za-typing-dot"></span></span>`;
    assistantWrap.appendChild(thoughtContainer);
    assistantWrap.appendChild(mdEl);
    messagesEl.appendChild(assistantWrap);
    scrollToBottom(true);

    let streamedText = "";
    let streamedThought = "";
    const streamedTools = [];
    let renderScheduled = false;

    const flushAssistantDOM = () => {
      renderScheduled = false;
      thoughtContainer.innerHTML = "";
      const tEl = renderThoughtSection(streamedThought, streamedTools, !streamedText);
      if (tEl) thoughtContainer.appendChild(tEl);

      if (streamedText) {
        mdEl.innerHTML = renderMarkdownMath(streamedText);
        bindCodeCopyButtons(mdEl);
      }
      scrollToBottom(false);
    };

    const scheduleAssistantDOM = () => {
      if (renderScheduled) return;
      renderScheduled = true;
      requestAnimationFrame(flushAssistantDOM);
    };

    activeAbortController = new AbortController();
    setStreamingUI(true);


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
        message: text,
        paperTools: host?.paperTools || null,
        agentsGuide,
        readLocalFile: host?.readReferencedFiles ? async path => {
          if (!window.ZAClients.isUserFilePath(path, userTurns)) {
            throw new Error("只能读取用户在此对话中明确给出完整路径的 PDF 或文本文件。");
          }
          return host.readReferencedFiles([path]);
        } : null,
        images: imagesToSend,
        paperContext: currentPaperContext,
        agyConversationId: sess.agyConversationId || null,
        signal: activeAbortController.signal,
        onMeta: ({ conversationId }) => {
          if (conversationId) {
            sess.agyConversationId = conversationId;
          }
        },
        onThought: (chunk) => {
          streamedThought += chunk;
          scheduleAssistantDOM();
        },
        onTool: (summary) => {
          streamedTools.push(summary);
          scheduleAssistantDOM();
        },
        onDelta: (chunk) => {
          streamedText += chunk;
          scheduleAssistantDOM();
        },
      });

      if (result.conversationId) {
        sess.agyConversationId = result.conversationId;
      }

      const finalMsg = {
        role: "assistant",
        text: streamedText || result.fullText || "",
        thought: streamedThought,
        tools: streamedTools,
        mode: activeMode,
        model: activeMode === "bridge" ? (requestPrefs.bridgeModel || DEFAULT_BRIDGE_MODEL) : "",
        timestamp: Date.now(),
      };
      sess.messages.push(finalMsg);
      sess.updatedAt = Date.now();
      normalizePaperEntry(currentSessionKey).updatedAt = sess.updatedAt;
      scheduleSaveSessions();
      if (historyDrawer && !historyDrawer.classList.contains("hidden")) {
        renderHistoryDrawer();
      }

      // Replace placeholder with final message element (includes copy button)
      assistantWrap.replaceWith(renderAssistantMessage(finalMsg));
      scrollToBottom(false);

      if (activeMode === "bridge") {
        bridgeHealth = { ...bridgeHealth, online: true, agyAvailable: true };
        updateStatusUI();
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        if (streamedText) {
          const stoppedMsg = {
            role: "assistant",
            text: streamedText + "\n\n*(已停止生成)*",
            thought: streamedThought,
            tools: streamedTools,
            mode: activeMode,
            timestamp: Date.now(),
          };
          sess.messages.push(stoppedMsg);
          scheduleSaveSessions();
          assistantWrap.replaceWith(renderAssistantMessage(stoppedMsg));
        } else {
          assistantWrap.remove();
        }
      } else {
        const errMsg = {
          role: "assistant",
          text: "",
          thought: streamedThought,
          tools: streamedTools,
          error: err?.message || String(err),
          mode: activeMode,
          timestamp: Date.now(),
        };
        sess.messages.push(errMsg);
        scheduleSaveSessions();
        assistantWrap.replaceWith(renderAssistantMessage(errMsg));
        if (activeMode === "bridge") {
          refreshBridgeHealth();
        }
      }
      scrollToBottom(true);
    } finally {
      activeAbortController = null;
      setStreamingUI(false);
    }
  }

  function startNewChat() {
    if (isStreaming && activeAbortController) {
      activeAbortController.abort();
    }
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

  inputEl.addEventListener("input", autoGrowInput);
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });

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

  sendBtn.addEventListener("click", sendMessage);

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
