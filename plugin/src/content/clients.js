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

  function buildFullSystemInstruction(systemPrompt, paperContext) {
    const base = (systemPrompt || "").trim() || DEFAULT_SYSTEM_PROMPT;
    const ctx = formatPaperContextText(paperContext);
    if (!ctx) return base;
    return `${base}\n\n# 当前论文上下文\n${ctx}`;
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

  const readFileTool = {
    type: "function",
    function: {
      name: "read_local_file",
      description: "Read text from a local PDF or UTF-8 text file when needed to answer the user. Use only an exact absolute Windows path supplied by the user. For questions about a path itself, answer directly.",
      parameters: {
        type: "object", properties: { path: { type: "string" } },
        required: ["path"], additionalProperties: false,
      },
    },
  };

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
      paperContext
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
      if (!part || typeof part.text !== "string" || !part.text) continue;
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
        content: buildFullSystemInstruction(prefs?.systemPrompt, paperContext),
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

    return {
      url,
      headers,
      body: {
        model,
        stream: true,
        messages,
      },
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
    signal,
    onMeta,
    readLocalFile,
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
      const req = buildGeminiRequest({
        prefs,
        history,
        message,
        images,
        paperContext,
      });
      const resp = await fetch(req.url, {
        method: "POST",
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal,
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        throw new Error(`Gemini API 错误 (HTTP ${resp.status}): ${errBody.slice(0, 300)}`);
      }
      let streamError = null;
      await consumeSseStream(resp, (_, dataStr) => {
        const events = parseGeminiSseData(dataStr);
        for (const ev of events) {
          if (ev.type === "thought") {
            onThought && onThought(ev.text);
          } else if (ev.type === "delta") {
            fullText += ev.text;
            onDelta && onDelta(ev.text);
          } else if (ev.type === "error") {
            streamError = ev.message;
          }
        }
      });
      if (streamError) throw new Error(streamError);
      return { fullText, conversationId: convId };
    }

    if (mode === "openai") {
      const req = buildOpenAIRequest({
        prefs,
        history,
        message,
        images,
        paperContext,
      });
      if (readLocalFile) req.body.tools = [readFileTool];
      const results = new Map();
      for (let round = 0; ; round++) {
        signal?.throwIfAborted();
        const resp = await fetch(req.url, {
          method: "POST", headers: req.headers, body: JSON.stringify(req.body), signal,
        });
        if (!resp.ok) {
          const detail = (await resp.text().catch(() => "")).slice(0, 400);
          // Some compatible servers only implement text chat. Keep that entry point working.
          if (round === 0 && req.body.tools && [400, 422].includes(resp.status) &&
              /(?:tool|function.call)/i.test(detail) &&
              /not support|unsupported|not allowed|unrecognized|unknown parameter/i.test(detail)) {
            delete req.body.tools;
            req.body.messages[0].content += "\n当前接口不支持本地文件工具。需要原文时请明确说明。";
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
        if (!req.body.tools || !calls.size || finish !== "tool_calls" || round >= 5) {
          throw new Error("文件工具调用未完整结束，或超过单次提问的调用轮数。");
        }
        const toolCalls = [...calls.values()];
        if (toolCalls.some(call => !call.id || !call.function.name)) throw new Error("文件工具调用缺少标识。");
        const assistant = { role: "assistant", content: content || null, tool_calls: toolCalls };
        if (reasoning) assistant.reasoning_content = reasoning;
        req.body.messages.push(assistant);
        for (const call of toolCalls) {
          signal?.throwIfAborted();
          let result;
          try {
            if (call.function.name !== "read_local_file") throw new Error("未知工具");
            const { path } = JSON.parse(call.function.arguments);
            if (!results.has(path)) {
              const text = await readLocalFile(path);
              results.set(path, text);
              onTool?.("已读取 " + path);
            }
            result = results.get(path);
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
