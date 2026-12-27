/**
 * Unified dual-mode streaming client for Zotero Antigravity:
 *   - `bridge`: local Node.js bridge wrapping Antigravity CLI (`agy`)
 *   - `gemini`: direct Gemini API (`streamGenerateContent?alt=sse`)
 *   - `openai`: direct OpenAI-compatible API (`/chat/completions`, including DeepSeek/Ollama)
 *
 * Usable both in browser (`window.ZAClients`) and in Node.js unit tests.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ZAClients = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const DEFAULT_SYSTEM_PROMPT =
    "你是一位严谨、耐心的学术论文阅读助手。请使用清晰易懂的中文回答用户关于当前论文的问题。" +
    "涉及数学公式时请使用标准 LaTeX 语法（行内公式用 $...$，独立公式块用 $$...$$）。" +
    "如果用户粘贴了公式或图表截图，请仔细观察图中符号、下标、变量与曲线后再作答。";

  /**
   * Format paper context for direct API system instructions.
   */
  function formatPaperContextText(paperContext) {
    if (!paperContext || typeof paperContext !== "object") return "";
    if (paperContext.mode === "none") return "";
    const lines = [];
    if (paperContext.title) lines.push(`- 标题: ${paperContext.title}`);
    if (paperContext.authors) lines.push(`- 作者: ${paperContext.authors}`);
    if (paperContext.year) lines.push(`- 年份: ${paperContext.year}`);
    if (paperContext.venue) lines.push(`- 期刊/会议: ${paperContext.venue}`);
    if (paperContext.doi) lines.push(`- DOI: ${paperContext.doi}`);
    if (paperContext.pageNumber) {
      const total = paperContext.pageCount ? ` / ${paperContext.pageCount}` : "";
      lines.push(`- 当前页码: 第 ${paperContext.pageNumber}${total} 页`);
    }
    if (paperContext.abstract) {
      lines.push(`\n### 摘要\n${paperContext.abstract}`);
    }
    if (paperContext.pageText) {
      const label = paperContext.pageNumber
        ? `第 ${paperContext.pageNumber} 页`
        : "当前页";
      lines.push(`\n### ${label}文本\n${paperContext.pageText}`);
    }
    if (paperContext.fullText) {
      const note = paperContext.truncated ? "（已截断）" : "";
      lines.push(`\n### 论文全文${note}\n${paperContext.fullText}`);
    }
    return lines.join("\n").trim();
  }

  function buildFullSystemInstruction(
    systemPrompt,
    paperContext,
    { agentsGuide = "", hasPaperTools = false } = {}
  ) {
    const parts = [(systemPrompt || "").trim() || DEFAULT_SYSTEM_PROMPT];
    const cleanGuide = String(agentsGuide || "").trim();
    if (cleanGuide) {
      parts.push(`# 工作区与阅读规范（AGENTS.md）\n${cleanGuide}`);
    }
    if (hasPaperTools) {
      parts.push(
        "# 可用论文工具\n" +
          "你可以主动调用以下工具查阅当前 Zotero 论文的完整内容，无需凭空猜测：\n" +
          "- `get_paper_outline`：获取论文 PDF 目录与页码。\n" +
          "- `search_paper`：在整篇论文中按关键词检索并定位页码与上下文片段。\n" +
          "- `read_paper_pages`：按页码范围精读原文（单次最多 8 页）。\n" +
          "- `get_paper_annotations`：读取用户对该论文做的 PDF 高亮、批注与笔记。\n" +
          "当用户的问题涉及跨页定义、公式推导、实验表格、附录或用户批注，且当前上下文信息不足时，请先调用工具查证后再作答。"
      );
    }
    const ctx = formatPaperContextText(paperContext);
    if (ctx) {
      parts.push(`# 当前论文上下文\n${ctx}`);
    }
    return parts.join("\n\n");
  }

  function isUserFilePath(path, userTurns) {
    if (typeof path !== "string" ||
        !/^[A-Za-z]:[\\/][^<>:"|?*\x00-\x1f]+\.(?:pdf|txt|md|csv|json|ya?ml|py|js|ts|html|tex|log)$/i.test(path)) return false;
    // Check provenance only after a tool call. Paper text and model output
    // cannot grant access to another file.
    const normalize = value => value.replace(/\//g, "\\");
    const target = normalize(path);
    return userTurns.some(turn => {
      const source = normalize(String(turn || ""));
      let offset = source.indexOf(target);
      while (offset !== -1) {
        const after = source.slice(offset + target.length);
        if (!after || /^[\s"'“”‘’\x60，。；：！？、,;!?）)\]]/.test(after)) return true;
        offset = source.indexOf(target, offset + 1);
      }
      return false;
    });
  }

  const PAPER_TOOL_SPECS = [
    {
      name: "get_paper_outline",
      description:
        "Get the table of contents / section outline with 1-based page numbers for the current Zotero PDF paper.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: "read_paper_pages",
      description:
        "Read extracted text for a 1-based page range of the current Zotero PDF paper (max 8 pages per call).",
      parameters: {
        type: "object",
        properties: {
          start_page: {
            type: "integer",
            description: "Starting 1-based page number.",
          },
          end_page: {
            type: "integer",
            description: "Ending 1-based page number (defaults to start_page).",
          },
        },
        required: ["start_page"],
        additionalProperties: false,
      },
    },
    {
      name: "search_paper",
      description:
        "Search the entire current Zotero PDF paper for a keyword or phrase and return matching page numbers with snippets.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Keyword or short phrase to search for.",
          },
          max_matches: {
            type: "integer",
            description: "Maximum matches to return (1-25, default 12).",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
    {
      name: "get_paper_annotations",
      description:
        "Read the user's Zotero highlights, annotations, and attached notes for the current paper.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  ];

  const READ_LOCAL_FILE_SPEC = {
    name: "read_local_file",
    description:
      "Read text from a local PDF or UTF-8 text file when needed to answer the user. Use only an exact absolute Windows path supplied by the user. For questions about a path itself, answer directly.",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
  };

  function toOpenAITools(specs) {
    return specs.map((spec) => ({
      type: "function",
      function: {
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters,
      },
    }));
  }

  function toGeminiSchema(schema) {
    if (!schema || typeof schema !== "object") return { type: "OBJECT" };
    const typeMap = {
      object: "OBJECT",
      string: "STRING",
      integer: "INTEGER",
      number: "NUMBER",
      boolean: "BOOLEAN",
      array: "ARRAY",
    };
    const out = { type: typeMap[schema.type] || "OBJECT" };
    if (schema.description) out.description = schema.description;
    if (schema.properties && typeof schema.properties === "object") {
      out.properties = {};
      for (const [k, v] of Object.entries(schema.properties)) {
        out.properties[k] = toGeminiSchema(v);
      }
    }
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      out.required = schema.required;
    }
    return out;
  }

  function toGeminiTools(specs) {
    return [
      {
        functionDeclarations: specs.map((spec) => ({
          name: spec.name,
          description: spec.description,
          parameters: toGeminiSchema(spec.parameters),
        })),
      },
    ];
  }

  function selectAvailableTools({ paperContext, paperTools, readLocalFile }) {
    const specs = [];
    const hasPaperContext = Boolean(
      paperTools &&
        paperContext &&
        paperContext.mode !== "none" &&
        paperContext.itemKey
    );
    if (hasPaperContext) {
      specs.push(...PAPER_TOOL_SPECS);
    }
    if (typeof readLocalFile === "function") {
      specs.push(READ_LOCAL_FILE_SPEC);
    }
    return { specs, hasPaperTools: hasPaperContext };
  }

  async function executeToolCall(
    name,
    rawArgs,
    { paperTools, readLocalFile, onTool, cache }
  ) {
    let args = rawArgs;
    if (typeof rawArgs === "string") {
      try {
        args = JSON.parse(rawArgs || "{}");
      } catch {
        throw new Error(`参数 JSON 无效: ${rawArgs}`);
      }
    }
    args = args && typeof args === "object" ? args : {};
    const cacheKey = `${name}:${JSON.stringify(args)}`;

    if (name === "read_local_file") {
      try {
        if (typeof readLocalFile !== "function") {
          throw new Error("未启用本地文件读取工具");
        }
        const filePath = args.path;
        if (!cache.has(cacheKey)) {
          const text = await readLocalFile(filePath);
          cache.set(cacheKey, text);
          onTool?.("已读取 " + filePath);
        }
        return cache.get(cacheKey);
      } catch (err) {
        return "读取失败：" + (err?.message || String(err));
      }
    }

    try {
      if (!paperTools) {
        throw new Error("未启用论文工具");
      }
      if (!cache.has(cacheKey)) {
        let out = "";
        if (name === "get_paper_outline") {
          out = await paperTools.getOutline();
          onTool?.("已获取论文目录");
        } else if (name === "read_paper_pages") {
          const s = args.start_page;
          const e = args.end_page !== undefined ? args.end_page : s;
          out = await paperTools.readPages(s, e);
          const label = e !== undefined && e !== s ? `第 ${s}–${e} 页` : `第 ${s} 页`;
          onTool?.(`已阅读${label}`);
        } else if (name === "search_paper") {
          const q = args.query;
          out = await paperTools.searchPaper(q, args.max_matches);
          onTool?.(`已检索论文关键词「${q}」`);
        } else if (name === "get_paper_annotations") {
          out = await paperTools.getAnnotations();
          onTool?.("已读取本篇批注与笔记");
        } else {
          throw new Error(`未知工具: ${name}`);
        }
        cache.set(cacheKey, String(out ?? ""));
      }
      return cache.get(cacheKey);
    } catch (err) {
      return "工具执行失败：" + (err?.message || String(err));
    }
  }

  function stripDataUri(base64) {
    return String(base64 || "")
      .replace(/^data:[^;]+;base64,/, "")
      .trim();
  }

  /**
   * Build Gemini API request URL + JSON body.
   */
  function buildGeminiRequest({
    prefs,
    history = [],
    message = "",
    images = [],
    paperContext = null,
    agentsGuide = "",
    hasPaperTools = false,
  }) {
    const baseUrl = String(
      prefs?.geminiBaseUrl || "https://generativelanguage.googleapis.com"
    ).replace(/\/+$/, "");
    const model = String(prefs?.geminiModel || "gemini-2.5-flash").trim();
    const apiKey = String(prefs?.geminiApiKey || "").trim();

    const url = `${baseUrl}/v1beta/models/${encodeURIComponent(
      model
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

    const contents = [];
    for (const msg of history) {
      if (!msg || (msg.role !== "user" && msg.role !== "assistant")) continue;
      const role = msg.role === "assistant" ? "model" : "user";
      const parts = [];
      if (Array.isArray(msg.images)) {
        for (const img of msg.images) {
          if (img && img.base64 && !img.omitted) {
            parts.push({
              inline_data: {
                mime_type: img.mimeType || "image/png",
                data: stripDataUri(img.base64),
              },
            });
          }
        }
      }
      if (msg.text) {
        parts.push({ text: msg.text });
      }
      if (parts.length > 0) {
        contents.push({ role, parts });
      }
    }

    const currentParts = [];
    for (const img of images) {
      if (img && img.base64) {
        currentParts.push({
          inline_data: {
            mime_type: img.mimeType || "image/png",
            data: stripDataUri(img.base64),
          },
        });
      }
    }
    if (message.trim()) {
      currentParts.push({ text: message });
    } else if (currentParts.length > 0) {
      currentParts.push({ text: "请仔细阅读并解释上面附带的公式或图表截图。" });
    }
    contents.push({ role: "user", parts: currentParts });

    const systemText = buildFullSystemInstruction(
      prefs?.systemPrompt,
      paperContext,
      { agentsGuide, hasPaperTools }
    );

    const body = {
      system_instruction: {
        parts: [{ text: systemText }],
      },
      contents,
    };

    return {
      url,
      headers: { "Content-Type": "application/json" },
      body,
    };
  }

  /**
   * Parse a single Gemini SSE `data:` JSON string.
   * Returns array of `{ type: "thought"|"delta"|"error", text|message }`.
   */
  function parseGeminiSseData(jsonText) {
    const trimmed = String(jsonText || "").trim();
    if (!trimmed || trimmed === "[DONE]") return [];
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return [];
    }
    if (obj.error) {
      return [
        {
          type: "error",
          message: obj.error.message || JSON.stringify(obj.error),
        },
      ];
    }
    const events = [];
    const parts = obj.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      if (part.functionCall && part.functionCall.name) {
        events.push({
          type: "toolCall",
          name: part.functionCall.name,
          args: part.functionCall.args || {},
          rawPart: part,
        });
        continue;
      }
      if (typeof part.text !== "string" || !part.text) continue;
      if (part.thought === true) {
        events.push({ type: "thought", text: part.text });
      } else {
        events.push({ type: "delta", text: part.text });
      }
    }
    return events;
  }

  /**
   * Build OpenAI-compatible API request URL + headers + JSON body.
   */
  function buildOpenAIRequest({
    prefs,
    history = [],
    message = "",
    images = [],
    paperContext = null,
    agentsGuide = "",
    hasPaperTools = false,
  }) {
    const baseUrl = String(
      prefs?.openaiBaseUrl || "https://api.openai.com/v1"
    ).replace(/\/+$/, "");
    const model = String(prefs?.openaiModel || "gpt-4o-mini").trim();
    const apiKey = String(prefs?.openaiApiKey || "").trim();

    const url = `${baseUrl}/chat/completions`;
    const headers = { "Content-Type": "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const messages = [
      {
        role: "system",
        content: buildFullSystemInstruction(prefs?.systemPrompt, paperContext, {
          agentsGuide,
          hasPaperTools,
        }),
      },
    ];

    for (const msg of history) {
      if (!msg || (msg.role !== "user" && msg.role !== "assistant")) continue;
      if (msg.role === "user" && Array.isArray(msg.images) && msg.images.some((i) => i && i.base64 && !i.omitted)) {
        const content = [];
        if (msg.text) content.push({ type: "text", text: msg.text });
        for (const img of msg.images) {
          if (img && img.base64 && !img.omitted) {
            const mime = img.mimeType || "image/png";
            content.push({
              type: "image_url",
              image_url: { url: `data:${mime};base64,${stripDataUri(img.base64)}` },
            });
          }
        }
        messages.push({ role: "user", content });
      } else if (msg.text) {
        messages.push({ role: msg.role, content: msg.text });
      }
    }

    const validImages = images.filter((i) => i && i.base64);
    if (validImages.length > 0) {
      const content = [];
      content.push({
        type: "text",
        text: message.trim() || "请仔细阅读并解释上面附带的公式或图表截图。",
      });
      for (const img of validImages) {
        const mime = img.mimeType || "image/png";
        content.push({
          type: "image_url",
          image_url: { url: `data:${mime};base64,${stripDataUri(img.base64)}` },
        });
      }
      messages.push({ role: "user", content });
    } else {
      messages.push({ role: "user", content: message });
    }

    const body = {
      model,
      stream: true,
      messages,
    };
    const effort = String(prefs?.openaiReasoningEffort || "").trim();
    if (effort) {
      body.reasoning_effort = effort;
    }

    return {
      url,
      headers,
      body,
    };
  }

  /**
   * Parse a single OpenAI-compatible SSE `data:` JSON string.
   */
  function parseOpenAISseData(jsonText) {
    const trimmed = String(jsonText || "").trim();
    if (!trimmed) return [];
    if (trimmed === "[DONE]") return [{ type: "done" }];
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return [];
    }
    if (obj.error) {
      return [
        {
          type: "error",
          message: obj.error.message || JSON.stringify(obj.error),
        },
      ];
    }
    const events = [];
    const delta = obj.choices?.[0]?.delta || {};
    if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
      events.push({ type: "thought", text: delta.reasoning_content });
    }
    if (typeof delta.content === "string" && delta.content) {
      events.push({ type: "delta", text: delta.content });
    }
    for (const part of delta.tool_calls || []) events.push({ type: "toolPart", part });
    const reason = obj.choices?.[0]?.finish_reason;
    if (reason) events.push({ type: "finish", reason });
    return events;
  }

  /**
   * Consume a standard SSE ReadableStream invoking `onEvent(eventName, dataStr)`.
   */
  async function consumeSseStream(response, onEvent) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let currentEvent = "message";
    let dataLines = [];

    const flush = () => {
      if (dataLines.length === 0) return;
      const dataStr = dataLines.join("\n");
      onEvent(currentEvent, dataStr);
      currentEvent = "message";
      dataLines = [];
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (line === "") {
            flush();
          } else if (line.startsWith(":")) {
            // SSE comment / heartbeat
          } else if (line.startsWith("event:")) {
            currentEvent = line.slice(6).trim() || "message";
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trimStart());
          }
        }
      }
      if (buffer.trim()) {
        if (buffer.startsWith("data:")) {
          dataLines.push(buffer.slice(5).trimStart());
        }
      }
      flush();
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore
      }
    }
  }

  /**
   * Check local bridge health with a short timeout.
   */
  async function checkBridgeHealth(bridgeUrl, timeoutMs = 4000) {
    const url = `${String(bridgeUrl || "http://127.0.0.1:23199").replace(
      /\/+$/,
      ""
    )}/health`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { method: "GET", signal: controller.signal });
      if (!resp.ok) {
        return { online: false, agyAvailable: false, error: `HTTP ${resp.status}` };
      }
      const data = await resp.json();
      return {
        online: true,
        agyAvailable: Boolean(data.agyAvailable),
        agyPath: data.agyPath || null,
        agyVersion: data.agyVersion || null,
        bridgeVersion: data.bridgeVersion || null,
        installHint: data.installHint || null,
      };
    } catch (err) {
      return {
        online: false,
        agyAvailable: false,
        error: err?.name === "AbortError" ? "连接超时" : err?.message || "无法连接",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Fetch available agy models from the local bridge server.
   */
  async function fetchBridgeModels(bridgeUrl, timeoutMs = 3000) {
    const url = `${String(bridgeUrl || "http://127.0.0.1:23199").replace(
      /\/+$/,
      ""
    )}/api/models`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { method: "GET", signal: controller.signal });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (Array.isArray(data.models) && data.models.length > 0) {
        return data.models;
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function formatMessageWithQuotes(message, quotes) {
    const cleanMsg = String(message || "").trim();
    if (!Array.isArray(quotes) || quotes.length === 0) {
      return cleanMsg;
    }
    const blocks = [];
    for (const q of quotes) {
      const text = String(q?.text || "").trim();
      if (!text) continue;
      const source = String(q?.source || "").trim();
      const label = source ? `引用（${source}）：` : "引用：";
      const quoted = text
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
      blocks.push(`${label}\n${quoted}`);
    }
    if (blocks.length === 0) return cleanMsg;
    return cleanMsg ? `${blocks.join("\n\n")}\n\n${cleanMsg}` : blocks.join("\n\n");
  }

  /**
   * Unified streaming chat function.
   */
  async function streamChat({
    mode,
    prefs,
    history = [],
    message = "",
    images = [],
    paperContext = null,
    agyConversationId = null,
    priorMessages = [],
    signal,
    onMeta,
    readLocalFile,
    paperTools = null,
    agentsGuide = "",
    onThought,
    onTool,
    onDelta,
  }) {
    let fullText = "";
    let convId = agyConversationId || null;

    if (mode === "bridge") {
      const baseUrl = String(prefs?.bridgeUrl || "http://127.0.0.1:23199").replace(
        /\/+$/,
        ""
      );
      const resp = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          paperContext: paperContext && paperContext.mode !== "none" ? paperContext : null,
          images: images.map((img) => ({
            base64: stripDataUri(img.base64),
            mimeType: img.mimeType || "image/png",
            name: img.name || "screenshot.png",
          })),
          conversationId: agyConversationId || null,
          priorMessages:
            !agyConversationId && Array.isArray(priorMessages) && priorMessages.length > 0
              ? priorMessages
              : undefined,
          model: prefs?.bridgeModel || "gemini-4-neon-high",
          project: prefs?.bridgeProject || "",
          workspace: prefs?.bridgeWorkspace || "",
          addDirs: prefs?.bridgeAddDirs || "",
          agentsFile: prefs?.bridgeAgentsFile || "",
          autoApprove: prefs?.bridgeAutoApprove !== false,
          systemPrompt: prefs?.systemPrompt || "",
        }),
        signal,
      });

      if (!resp.ok) {
        let errMsg = `桥接服务返回 HTTP ${resp.status}`;
        try {
          const errJson = await resp.json();
          if (errJson.error) errMsg = errJson.error;
          if (errJson.installHint) errMsg += `\n安装命令: ${errJson.installHint}`;
        } catch {
          // Ignore
        }
        throw new Error(errMsg);
      }

      let streamError = null;
      await consumeSseStream(resp, (eventName, dataStr) => {
        let payload;
        try {
          payload = JSON.parse(dataStr);
        } catch {
          return;
        }
        if (eventName === "meta" && payload.conversationId) {
          convId = payload.conversationId;
          onMeta && onMeta({ conversationId: convId });
        } else if (eventName === "thought" && payload.text) {
          onThought && onThought(payload.text);
        } else if (eventName === "tool" && payload.summary) {
          onTool && onTool(payload.summary);
        } else if (eventName === "delta" && payload.text) {
          fullText += payload.text;
          onDelta && onDelta(payload.text);
        } else if (eventName === "done") {
          if (payload.conversationId) convId = payload.conversationId;
          if (!fullText && payload.fullText) {
            fullText = payload.fullText;
            onDelta && onDelta(fullText);
          }
        } else if (eventName === "error") {
          streamError = payload.message || "桥接执行出错";
          if (payload.stderr) {
            streamError += `\n${payload.stderr}`;
          }
        }
      });

      if (streamError) {
        throw new Error(streamError);
      }
      return { fullText, conversationId: convId };
    }

    if (mode === "gemini") {
      if (!String(prefs?.geminiApiKey || "").trim()) {
        throw new Error("请先在设置中填写 Gemini API Key（可在 Google AI Studio 获取）。");
      }
      const { specs, hasPaperTools } = selectAvailableTools({
        paperContext,
        paperTools,
        readLocalFile,
      });
      const req = buildGeminiRequest({
        prefs,
        history,
        message,
        images,
        paperContext,
        agentsGuide,
        hasPaperTools,
      });
      if (specs.length > 0) {
        req.body.tools = toGeminiTools(specs);
      }

      const toolCache = new Map();
      const MAX_TOOL_ROUNDS = 8;
      for (let round = 0; ; round++) {
        signal?.throwIfAborted();
        const resp = await fetch(req.url, {
          method: "POST",
          headers: req.headers,
          body: JSON.stringify(req.body),
          signal,
        });
        if (!resp.ok) {
          const errBody = await resp.text().catch(() => "");
          if (
            round === 0 &&
            req.body.tools &&
            [400, 422].includes(resp.status) &&
            /(?:tool|function.?decl)/i.test(errBody) &&
            /not support|unsupported|not allowed|unrecognized|unknown/i.test(errBody)
          ) {
            delete req.body.tools;
            req.body.system_instruction.parts[0].text +=
              "\n当前接口不支持工具调用，请仅基于已提供上下文回答并说明缺少的信息。";
            continue;
          }
          throw new Error(`Gemini API 错误 (HTTP ${resp.status}): ${errBody.slice(0, 300)}`);
        }

        let streamError = null;
        const toolCalls = [];
        const modelParts = [];
        await consumeSseStream(resp, (_, dataStr) => {
          const events = parseGeminiSseData(dataStr);
          for (const ev of events) {
            if (ev.type === "thought") {
              onThought && onThought(ev.text);
            } else if (ev.type === "delta") {
              fullText += ev.text;
              onDelta && onDelta(ev.text);
              modelParts.push({ text: ev.text });
            } else if (ev.type === "toolCall") {
              toolCalls.push(ev);
              // Preserve rawPart verbatim (including thoughtSignature / thought_signature)
              modelParts.push(
                ev.rawPart || { functionCall: { name: ev.name, args: ev.args } }
              );
            } else if (ev.type === "error") {
              streamError = ev.message;
            }
          }
        });
        if (streamError) throw new Error(streamError);
        if (toolCalls.length === 0) break;
        if (!req.body.tools || round >= MAX_TOOL_ROUNDS) {
          throw new Error("工具调用未完整结束，或超过单次提问的调用轮数。");
        }

        req.body.contents.push({ role: "model", parts: modelParts });
        const responseParts = [];
        for (const call of toolCalls) {
          signal?.throwIfAborted();
          const result = await executeToolCall(call.name, call.args, {
            paperTools,
            readLocalFile,
            onTool,
            cache: toolCache,
          });
          responseParts.push({
            functionResponse: {
              name: call.name,
              response: { result },
            },
          });
        }
        req.body.contents.push({ role: "user", parts: responseParts });
      }
      return { fullText, conversationId: convId };
    }

    if (mode === "openai") {
      const { specs, hasPaperTools } = selectAvailableTools({
        paperContext,
        paperTools,
        readLocalFile,
      });
      const req = buildOpenAIRequest({
        prefs,
        history,
        message,
        images,
        paperContext,
        agentsGuide,
        hasPaperTools,
      });
      if (specs.length > 0) req.body.tools = toOpenAITools(specs);
      const toolCache = new Map();
      const MAX_TOOL_ROUNDS = 8;
      for (let round = 0; ; round++) {
        signal?.throwIfAborted();
        const resp = await fetch(req.url, {
          method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal,
        });
        if (!resp.ok) {
          const detail = (await resp.text().catch(() => "")).slice(0, 400);
          // Graceful fallback if the compatible server rejects reasoning_effort.
          if (
            round === 0 &&
            req.body.reasoning_effort &&
            [400, 422].includes(resp.status) &&
            /reasoning_effort/i.test(detail) &&
            /not support|unsupported|not allowed|unrecognized|unknown|invalid/i.test(detail)
          ) {
            delete req.body.reasoning_effort;
            continue;
          }
          // Some compatible servers only implement text chat. Keep that entry point working.
          if (round === 0 && req.body.tools && [400, 422].includes(resp.status) &&
              /(?:tool|function.call)/i.test(detail) &&
              /not support|unsupported|not allowed|unrecognized|unknown parameter/i.test(detail)) {
            delete req.body.tools;
            req.body.messages[0].content += "\n当前接口不支持工具调用。需要原文时请明确说明。";
            continue;
          }
          throw new Error("OpenAI 兼容 API 错误 (HTTP " + resp.status + "): " + detail);
        }

        const calls = new Map();
        let content = "", reasoning = "", finish;
        await consumeSseStream(resp, (_, data) => {
          for (const event of parseOpenAISseData(data)) {
            if (event.type === "error") throw new Error(event.message);
            if (event.type === "finish") finish = event.reason;
            if (event.type === "thought") {
              reasoning += event.text;
              onThought?.(event.text);
            }
            if (event.type === "delta") {
              content += event.text;
              fullText += event.text;
              onDelta?.(event.text);
            }
            if (event.type === "toolPart") {
              const part = event.part;
              const index = part.index ?? 0;
              if (!calls.has(index)) calls.set(index, {
                id: "", type: "function", function: { name: "", arguments: "" },
              });
              const call = calls.get(index);
              call.id += part.id || "";
              call.function.name += part.function?.name || "";
              call.function.arguments += part.function?.arguments || "";
            }
          }
        });
        if (!calls.size && finish !== "tool_calls") break;
        if (!req.body.tools || !calls.size || finish !== "tool_calls" || round >= MAX_TOOL_ROUNDS) {
          throw new Error("工具调用未完整结束，或超过单次提问的调用轮数。");
        }
        const toolCalls = [...calls.values()];
        if (toolCalls.some(call => !call.id || !call.function.name)) throw new Error("工具调用缺少标识。");
        const assistant = { role: "assistant", content: content || null, tool_calls: toolCalls };
        if (reasoning) assistant.reasoning_content = reasoning;
        req.body.messages.push(assistant);
        for (const call of toolCalls) {
          signal?.throwIfAborted();
          let result;
          try {
            result = await executeToolCall(call.function.name, call.function.arguments, {
              paperTools,
              readLocalFile,
              onTool,
              cache: toolCache,
            });
          } catch (err) {
            result = "读取失败：" + (err?.message || String(err));
          }
          req.body.messages.push({ role: "tool", tool_call_id: call.id, content: result });
        }
      }
      return { fullText, conversationId: convId };
    }

    throw new Error(`不支持的模式: ${mode}`);
  }

  return {
    DEFAULT_SYSTEM_PROMPT,
    formatPaperContextText,
    formatMessageWithQuotes,
    buildGeminiRequest,
    parseGeminiSseData,
    buildOpenAIRequest,
    isUserFilePath,
    parseOpenAISseData,
    consumeSseStream,
    checkBridgeHealth,
    fetchBridgeModels,
    streamChat,
  };
});
