/**
 * NDJSON (`stream-json`) parser and prompt builder for Antigravity CLI (`agy`).
 * Supports real `agy v1.6.1+` events (`init`, `step_update`, `result`) as well
 * as older/fallback flat JSON and plain-text lines.
 */

export const DEFAULT_SYSTEM_PROMPT =
  "你是一位严谨、耐心的学术论文阅读助手。请使用清晰易懂的中文回答用户关于当前论文的问题。" +
  "涉及数学公式时请使用标准 LaTeX 语法（行内公式用 $...$，独立公式块用 $$...$$）。" +
  "如果用户粘贴了公式或图表截图，请仔细观察图中符号、下标、变量与曲线后再作答。";

/**
 * Safely extract a conversation ID from an arbitrary agy JSON event object.
 */
function extractConversationId(obj) {
  if (!obj || typeof obj !== "object") return null;
  const direct =
    obj.conversationId ||
    obj.conversation_id ||
    obj.sessionId ||
    obj.session_id;
  if (typeof direct === "string" && direct.trim()) {
    return direct.trim();
  }
  const nestedKeys = ["conversation", "step_update", "result", "init", "data"];
  for (const key of nestedKeys) {
    if (obj[key] && typeof obj[key] === "object") {
      const found = extractConversationId(obj[key]);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Extract plain text from a string or content-part array.
 */
function extractTextValue(val) {
  if (typeof val === "string") return val;
  if (Array.isArray(val)) {
    return val
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part.text === "string") return part.text;
        return "";
      })
      .join("");
  }
  return "";
}

/**
 * Build a concise one-line summary for a tool call / tool result step.
 */
function summarizeToolEvent(obj, fallbackName = "tool") {
  const tool =
    obj.toolName ||
    obj.tool_name ||
    obj.name ||
    obj.step_type ||
    (obj.tool && (obj.tool.name || obj.tool.type)) ||
    (obj.step && (obj.step.toolName || obj.step.name)) ||
    fallbackName;
  const status = obj.status || obj.state || "";
  if (status) return `${tool} (${status})`;
  return String(tool);
}

/**
 * Parse a single stdout line emitted by `agy -p --output-format stream-json`.
 * Returns an array of normalized SSE event objects:
 *   - { type: "meta", conversationId }
 *   - { type: "thought", text }
 *   - { type: "tool", summary }
 *   - { type: "delta", text }
 *   - { type: "result", text, conversationId }
 *   - { type: "error", message }
 *
 * Verified real agy v1.6.1 shapes:
 *   {"event":"init","conversation_id":"...","init":{"model":"...","cwd":"...",...}}
 *   {"event":"step_update","step_update":{"conversation_id":"...","step_index":0,"state":"DONE","step_type":"user_input"}}
 *   {"event":"step_update","step_update":{"conversation_id":"...","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"OK"}}
 *   {"event":"result","result":{"conversation_id":"...","status":"SUCCESS","response":"OK\n",...}}
 */
export function parseAgyStreamLine(rawLine) {
  if (rawLine == null) return [];
  const trimmed = String(rawLine).trim();
  if (!trimmed) return [];

  if (!trimmed.startsWith("{")) {
    return [{ type: "delta", text: rawLine + "\n" }];
  }

  let obj;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return [{ type: "delta", text: rawLine + "\n" }];
  }

  if (!obj || typeof obj !== "object") return [];

  const events = [];
  const eventType = String(obj.event || obj.type || "").toLowerCase();
  const convId = extractConversationId(obj);

  // 1. Initialization event
  if (eventType === "init" || eventType === "session_init" || eventType === "start") {
    if (convId) {
      events.push({ type: "meta", conversationId: convId });
    }
    return events;
  }

  // 2. Explicit error event
  if (eventType === "error") {
    const msg =
      extractTextValue(obj.message) ||
      extractTextValue(obj.error?.message || obj.error) ||
      "agy CLI 返回错误";
    events.push({ type: "error", message: msg });
    return events;
  }

  // 3. Result / final event (supports both flat and nested agy v1.6.1 `obj.result` object)
  if (eventType === "result" || eventType === "final" || eventType === "done") {
    const resObj =
      obj.result && typeof obj.result === "object" ? obj.result : obj;
    const resConvId = extractConversationId(resObj) || convId;
    if (resConvId) {
      events.push({ type: "meta", conversationId: resConvId });
    }
    const status = String(resObj.status || obj.status || "").toUpperCase();
    if (
      status === "ERROR" ||
      status === "FAILED" ||
      resObj.is_error === true ||
      obj.is_error === true
    ) {
      const msg =
        extractTextValue(resObj.error?.message || resObj.error) ||
        extractTextValue(obj.error?.message || obj.error) ||
        extractTextValue(resObj.message || obj.message) ||
        `agy 执行失败 (${status || "ERROR"})`;
      events.push({ type: "error", message: msg });
      return events;
    }
    const finalText =
      extractTextValue(resObj.response) ||
      extractTextValue(resObj.output) ||
      extractTextValue(resObj.text) ||
      extractTextValue(resObj.content) ||
      (typeof obj.result === "string" ? obj.result : "") ||
      extractTextValue(obj.response) ||
      extractTextValue(obj.output) ||
      extractTextValue(obj.text) ||
      extractTextValue(obj.content);
    events.push({
      type: "result",
      text: finalText || "",
      conversationId: resConvId || null,
    });
    return events;
  }

  // 4. Direct tool events
  if (
    eventType === "tool_call" ||
    eventType === "tool_result" ||
    eventType === "tool" ||
    eventType === "toolcall" ||
    eventType === "toolresult"
  ) {
    events.push({ type: "tool", summary: summarizeToolEvent(obj) });
    return events;
  }

  // 5. step_update / delta / message events
  if (convId) {
    events.push({ type: "meta", conversationId: convId });
  }

  const payload =
    obj.step_update || obj.step || obj.update || obj.data || obj;
  const stepType = String(
    payload.step_type || payload.type || payload.kind || obj.subtype || ""
  ).toLowerCase();

  // Ignore user_input echo frames emitted by agy v1.6.1
  if (stepType === "user_input") {
    return events;
  }

  const isThoughtStep =
    stepType.includes("think") || stepType.includes("thought") || stepType === "reasoning";

  // Check thinking / reasoning fields
  const thoughtText =
    extractTextValue(payload.thought_delta) ||
    extractTextValue(payload.thinking_delta) ||
    extractTextValue(payload.thought) ||
    extractTextValue(payload.thinking) ||
    extractTextValue(payload.reasoning) ||
    extractTextValue(payload.reasoning_content) ||
    extractTextValue(obj.thought) ||
    extractTextValue(obj.thinking) ||
    extractTextValue(obj.reasoning);
  if (thoughtText) {
    events.push({ type: "thought", text: thoughtText });
  }

  // Check tool call embedded inside step_update
  const hasExplicitToolObj = Boolean(
    payload.toolCall || payload.tool_call || payload.toolResult || payload.tool_result
  );
  const hasToolName = Boolean(payload.tool_name || payload.toolName);
  const isToolStepType =
    stepType &&
    !isThoughtStep &&
    stepType !== "agent_response" &&
    stepType !== "assistant" &&
    stepType !== "text" &&
    stepType !== "step_update" &&
    stepType !== "message";

  if (hasExplicitToolObj || hasToolName || isToolStepType) {
    const toolObj =
      payload.toolCall ||
      payload.tool_call ||
      payload.toolResult ||
      payload.tool_result ||
      payload;
    events.push({ type: "tool", summary: summarizeToolEvent(toolObj, stepType || "tool") });
  }

  // Check incremental text delta fields
  const deltaText =
    extractTextValue(payload.text_delta) ||
    extractTextValue(payload.textDelta) ||
    extractTextValue(obj.text_delta) ||
    extractTextValue(obj.textDelta) ||
    extractTextValue(payload.delta?.text ?? payload.delta) ||
    extractTextValue(obj.delta?.text ?? obj.delta) ||
    (isThoughtStep
      ? ""
      : extractTextValue(payload.text) ||
        extractTextValue(payload.content) ||
        (payload !== obj ? extractTextValue(obj.text) : ""));

  if (deltaText) {
    if (isThoughtStep) {
      if (!thoughtText) {
        events.push({ type: "thought", text: deltaText });
      }
    } else if (!isToolStepType || hasExplicitToolObj === false) {
      // Only emit delta for assistant/text steps (not pure tool payloads)
      if (!isToolStepType) {
        events.push({ type: "delta", text: deltaText });
      }
    }
  }

  return events;
}

/**
 * Format paper metadata and optional page/fulltext context as readable markdown.
 */
export function formatPaperContext(paperContext) {
  if (!paperContext || typeof paperContext !== "object") return "";
  const lines = [];

  if (paperContext.title) lines.push(`- **标题**: ${paperContext.title}`);
  if (paperContext.authors) lines.push(`- **作者**: ${paperContext.authors}`);
  if (paperContext.year) lines.push(`- **年份**: ${paperContext.year}`);
  if (paperContext.venue) lines.push(`- **期刊/会议**: ${paperContext.venue}`);
  if (paperContext.doi) lines.push(`- **DOI**: ${paperContext.doi}`);
  if (paperContext.itemKey) {
    lines.push(`- **Zotero Item Key**: \`${paperContext.itemKey}\``);
  }
  if (paperContext.pageNumber) {
    const total = paperContext.pageCount ? ` / ${paperContext.pageCount}` : "";
    lines.push(`- **当前页码**: 第 ${paperContext.pageNumber}${total} 页`);
  }
  if (paperContext.abstract) {
    lines.push(`\n### 摘要\n${paperContext.abstract}`);
  }
  if (paperContext.pageText) {
    const pageLabel = paperContext.pageNumber
      ? `第 ${paperContext.pageNumber} 页`
      : "当前页";
    lines.push(`\n### ${pageLabel}文本\n${paperContext.pageText}`);
  }
  if (paperContext.fullText) {
    const note = paperContext.truncated ? "（已按长度上限截断）" : "";
    lines.push(`\n### 论文全文${note}\n${paperContext.fullText}`);
  }

  return lines.join("\n").trim();
}

function formatPriorMessages(priorMessages, maxChars = 12000) {
  if (!Array.isArray(priorMessages) || priorMessages.length === 0) return "";
  const lines = [];
  for (const m of priorMessages) {
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    const text = String(m.text || "").trim();
    if (!text) continue;
    const label = m.role === "user" ? "用户" : "助手";
    const clipped = text.length > 3000 ? text.slice(0, 3000) + "\n…（单条内容已截断）" : text;
    lines.push(`**${label}**：\n${clipped}`);
  }
  if (lines.length === 0) return "";
  // Preserve most recent turns if total exceeds maxChars
  const kept = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const item = lines[i];
    if (kept.length > 0 && used + item.length + 2 > maxChars) break;
    kept.unshift(item);
    used += item.length + 2;
  }
  return kept.join("\n\n");
}

/**
 * Build the prompt passed to `agy`.
 * - On the first turn, includes system instructions, workspace AGENTS.md
 *   background (when provided), optional priorMessages (for seamless rollback/edit replay),
 *   current paper metadata/context, and any saved image paths.
 * - On follow-up turns (resuming an existing `conversationId`), stays compact and only
 *   includes newly pasted images and optional updated page text.
 */
export function buildAgyPrompt({
  message,
  paperContext = null,
  imagePaths = [],
  systemPrompt = "",
  agentsGuide = "",
  projectName = "",
  priorMessages = [],
  isFirstTurn = true,
}) {
  const parts = [];

  if (isFirstTurn) {
    const sys = (systemPrompt || "").trim() || DEFAULT_SYSTEM_PROMPT;
    parts.push(`# 系统角色与要求\n${sys}`);

    const cleanGuide = (agentsGuide || "").trim();
    if (cleanGuide) {
      const cleanProject = String(projectName || "").trim();
      const heading = cleanProject
        ? `# ${cleanProject} 工作区规范（AGENTS.md）`
        : `# 工作区规范（AGENTS.md）`;
      const intro = cleanProject
        ? `说明：当前会话已在 \`${cleanProject}\` 工作区启动，如已配置 \`zotero\` MCP 或 Zotero 文库附加目录，当附带页面信息不足时请优先按上述规范低 Token 查阅目录、指定页码、批注或笔记。`
        : `说明：当前会话已加载工作区规范，如已配置 \`zotero\` MCP 或 Zotero 文库附加目录，当附带页面信息不足时请优先按上述规范低 Token 查阅目录、指定页码、批注或笔记。`;
      parts.push(`${heading}\n${cleanGuide}\n\n${intro}`);
    }

    const ctxBlock = formatPaperContext(paperContext);
    if (ctxBlock) {
      parts.push(`# 当前论文上下文\n${ctxBlock}`);
    }

    const replayBlock = formatPriorMessages(priorMessages);
    if (replayBlock) {
      parts.push(
        `# 此前已确认的对话历史\n` +
          `（以下为之前保留的对话记录，用户已撤回或编辑了后续轮次，请在此基础上继续回答最新问题。）\n\n` +
          replayBlock
      );
    }
  } else if (paperContext && paperContext.pageText) {
    const pageLabel = paperContext.pageNumber
      ? `第 ${paperContext.pageNumber} 页`
      : "当前页";
    parts.push(
      `# 当前阅读位置参考（${pageLabel}）\n${paperContext.pageText}`
    );
  }

  if (Array.isArray(imagePaths) && imagePaths.length > 0) {
    const list = imagePaths.map((p, idx) => `${idx + 1}. \`${p}\``).join("\n");
    parts.push(
      `# 附带截图\n用户粘贴了以下论文公式/图表截图，请先读取这些图片文件再回答：\n${list}`
    );
  }

  const userMsg = (message || "").trim();
  if (userMsg) {
    parts.push(isFirstTurn || parts.length > 0 ? `# 用户问题\n${userMsg}` : userMsg);
  } else if (imagePaths.length > 0) {
    parts.push("# 用户问题\n请仔细阅读并解释上面附带的截图内容。");
  }

  return parts.join("\n\n").trim();
}
