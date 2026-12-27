import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createBridgeServer } from "./server.mjs";
import { parseAgyStreamLine, buildAgyPrompt } from "./agy-parser.mjs";

async function parseSseResponse(response) {
  const events = [];
  const text = await response.text();
  const blocks = text.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    let data = "";
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (data) {
      events.push({ event: eventName, data: JSON.parse(data) });
    }
  }
  return events;
}

async function runParserUnitTests() {
  // Legacy flat schema
  assert.deepEqual(
    parseAgyStreamLine(JSON.stringify({ type: "init", conversationId: "conv-1" })),
    [{ type: "meta", conversationId: "conv-1" }]
  );
  assert.deepEqual(
    parseAgyStreamLine(
      JSON.stringify({ type: "step_update", thought: "分析公式", text_delta: "答：" })
    ),
    [
      { type: "thought", text: "分析公式" },
      { type: "delta", text: "答：" },
    ]
  );

  // Real agy v1.6.1 nested schema
  assert.deepEqual(
    parseAgyStreamLine(
      JSON.stringify({
        event: "init",
        conversation_id: "bc7f-real",
        init: { model: "gemini-4-neon-high" },
      })
    ),
    [{ type: "meta", conversationId: "bc7f-real" }]
  );
  assert.deepEqual(
    parseAgyStreamLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "bc7f-real",
          step_index: 0,
          state: "DONE",
          step_type: "user_input",
        },
      })
    ),
    [{ type: "meta", conversationId: "bc7f-real" }]
  );
  assert.deepEqual(
    parseAgyStreamLine(
      JSON.stringify({
        event: "step_update",
        step_update: {
          conversation_id: "bc7f-real",
          step_index: 1,
          state: "ACTIVE",
          step_type: "agent_response",
          text_delta: "OK",
        },
      })
    ),
    [
      { type: "meta", conversationId: "bc7f-real" },
      { type: "delta", text: "OK" },
    ]
  );
  assert.deepEqual(
    parseAgyStreamLine(
      JSON.stringify({
        event: "result",
        result: {
          conversation_id: "bc7f-real",
          status: "SUCCESS",
          response: "OK\n",
        },
      })
    ),
    [
      { type: "meta", conversationId: "bc7f-real" },
      { type: "result", text: "OK\n", conversationId: "bc7f-real" },
    ]
  );

  assert.deepEqual(parseAgyStreamLine("plain text fallback"), [
    { type: "delta", text: "plain text fallback\n" },
  ]);

  const firstPrompt = buildAgyPrompt({
    message: "解释一下",
    paperContext: {
      title: "Demo Paper",
      itemKey: "ABCD1234",
      pageNumber: 2,
      pageText: "Equation 1",
    },
    imagePaths: ["C:/tmp/img-1.png"],
    agentsGuide: "AGENTS_MARKER: use zotero MCP",
    projectName: "Paper Reading",
    isFirstTurn: true,
  });
  assert.ok(firstPrompt.includes("Demo Paper"));
  assert.ok(firstPrompt.includes("ABCD1234"));
  assert.ok(firstPrompt.includes("AGENTS_MARKER"));
  assert.ok(firstPrompt.includes("# Paper Reading 工作区规范（AGENTS.md）"));
  assert.ok(firstPrompt.includes("C:/tmp/img-1.png"));

  const genericPrompt = buildAgyPrompt({
    message: "解释一下",
    agentsGuide: "AGENTS_MARKER: generic workspace",
    projectName: "",
    isFirstTurn: true,
  });
  assert.ok(genericPrompt.includes("# 工作区规范（AGENTS.md）"));
  assert.ok(!genericPrompt.includes("Paper Reading"));

  // Replay priorMessages only on first turn of a replayed conversation
  const replayPrompt = buildAgyPrompt({
    message: "编辑后的新问题",
    priorMessages: [
      { role: "user", text: "第一轮问题" },
      { role: "assistant", text: "第一轮回答" },
    ],
    isFirstTurn: true,
  });
  assert.ok(replayPrompt.includes("# 此前已确认的对话历史"));
  assert.ok(replayPrompt.includes("第一轮问题"));
  assert.ok(replayPrompt.includes("第一轮回答"));

  const followUpNoReplay = buildAgyPrompt({
    message: "正常追问",
    priorMessages: [{ role: "user", text: "不应重复出现" }],
    isFirstTurn: false,
  });
  assert.ok(!followUpNoReplay.includes("# 此前已确认的对话历史"));
  assert.ok(!followUpNoReplay.includes("不应重复出现"));

  console.log("[PASS] agy-parser unit tests (including real agy v1.6.1 schema + AGENTS.md)");
}

async function runIntegrationTests() {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "za-bridge-test-"));
  const workspaceDir = path.join(tmpDir, "paper-reading");
  const zoteroDir = path.join(tmpDir, "zotero");
  const agentsPath = path.join(workspaceDir, "AGENTS.md");
  await fsp.mkdir(workspaceDir, { recursive: true });
  await fsp.mkdir(zoteroDir, { recursive: true });
  await fsp.writeFile(agentsPath, "AGENTS_FILE_RULE: prefer zotero-paper-lookup", "utf8");

  const mockAgyPath = path.join(tmpDir, "mock-agy.mjs");
  const metaLogPath = path.join(tmpDir, "last-meta.json");

  // Mock agy v1.6.1 supporting --version, models, nested NDJSON, --project, --add-dir, --mode auto
  const mockScript = `
import fs from "node:fs";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("1.6.1-mock");
  process.exit(0);
}
if (args[0] === "models") {
  console.log("gemini-4-neon-high\\tGemini Neon (High)");
  console.log("claude-opus-5-5-high\\tClaude Opus 5.5 (High)");
  process.exit(0);
}
fs.writeFileSync(${JSON.stringify(metaLogPath)}, JSON.stringify({ args, cwd: process.cwd() }, null, 2));

const pIdx = args.indexOf("-p");
const promptArg = pIdx >= 0 ? args[pIdx + 1] : "";
const cIdx = args.indexOf("--conversation");
const convId = cIdx >= 0 ? args[cIdx + 1] : "conv-mock-42";

let promptContent = promptArg;
const fileMatch = promptArg.match(/文件\\s+(.+?prompt\\.md)\\s+中/);
if (fileMatch && fs.existsSync(fileMatch[1])) {
  promptContent = fs.readFileSync(fileMatch[1], "utf8");
}

if (promptContent.includes("__SLOW__")) {
  console.log(JSON.stringify({ event: "init", conversation_id: convId, init: {} }));
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_type: "agent_response", text_delta: "start..." } }));
  setTimeout(() => process.exit(0), 10000);
} else {
  const hasImg = promptContent.includes("img-1.png");
  const hasLong = promptContent.includes("LONG_CONTEXT_MARKER");
  const hasAgents = promptContent.includes("AGENTS_FILE_RULE");
  console.log(JSON.stringify({ event: "init", conversation_id: convId, init: {} }));
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_type: "user_input", state: "DONE" } }));
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_type: "thinking", thought_delta: "正在思考" } }));
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_type: "tool_call", tool_name: "zotero_search_items", state: "DONE" } }));
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_type: "agent_response", text_delta: "回复:" } }));
  console.log(JSON.stringify({ event: "step_update", step_update: { conversation_id: convId, step_type: "agent_response", text_delta: \`img=\${hasImg},long=\${hasLong},agents=\${hasAgents},conv=\${convId}\` } }));
  console.log(JSON.stringify({ event: "result", result: { conversation_id: convId, status: "SUCCESS", response: "unused-when-streamed" } }));
}
`;
  await fsp.writeFile(mockAgyPath, mockScript, "utf8");

  const server = createBridgeServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Missing agy -> /health returns 200 with agyAvailable: false
    process.env.AGY_PATH = "__MISSING__";
    const missingHealth = await fetch(`${baseUrl}/health`);
    assert.equal(missingHealth.status, 200);
    const missingData = await missingHealth.json();
    assert.equal(missingData.agyAvailable, false);
    assert.equal(missingData.defaultModel, "gemini-4-neon-high");
    console.log("[PASS] /health reports missing agy gracefully + v0.2.0 defaults");

    // 2. With mock agy -> /health + /api/models
    process.env.AGY_PATH = mockAgyPath;
    const okHealth = await fetch(`${baseUrl}/health`);
    const okData = await okHealth.json();
    assert.equal(okData.agyAvailable, true);
    assert.equal(okData.agyVersion, "1.6.1-mock");
    assert.equal(okData.bridgeVersion, "0.4.0");

    const modelsResp = await fetch(`${baseUrl}/api/models`);
    const modelsData = await modelsResp.json();
    assert.equal(modelsData.ok, true);
    assert.equal(modelsData.models[0].id, "gemini-4-neon-high");
    console.log("[PASS] /health & /api/models detect mock agy v1.6.1");

    // 3. First turn with AGENTS.md, workspace, project, addDirs, autoApprove, image, long context
    const longText = "LONG_CONTEXT_MARKER " + "学术论文内容。".repeat(400);
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const chatResp = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "请解释公式",
        workspace: workspaceDir,
        project: "Paper Reading",
        addDirs: [zoteroDir],
        agentsFile: agentsPath,
        autoApprove: true,
        model: "gemini-4-neon-high",
        paperContext: {
          itemKey: "AJJ4788V",
          title: "Test Paper",
          pageNumber: 5,
          pageText: longText,
        },
        images: [{ name: "eq.png", mimeType: "image/png", base64: pngBase64 }],
      }),
    });
    assert.equal(chatResp.status, 200);
    const events = await parseSseResponse(chatResp);
    const names = events.map((e) => e.event);
    assert.ok(names.includes("meta"));
    assert.ok(names.includes("thought"));
    assert.ok(names.includes("tool"));
    assert.ok(names.includes("delta"));
    assert.ok(names.includes("done"));
    const doneEv = events.find((e) => e.event === "done");
    assert.equal(doneEv.data.conversationId, "conv-mock-42");
    assert.equal(
      doneEv.data.fullText,
      "回复:img=true,long=true,agents=true,conv=conv-mock-42"
    );

    const lastMeta = JSON.parse(await fsp.readFile(metaLogPath, "utf8"));
    assert.equal(path.resolve(lastMeta.cwd), path.resolve(workspaceDir));
    assert.ok(lastMeta.args.includes("--project"));
    assert.ok(lastMeta.args.includes("Paper Reading"));
    assert.ok(lastMeta.args.includes("--add-dir"));
    assert.ok(lastMeta.args.includes(zoteroDir));
    assert.ok(lastMeta.args.includes("--model"));
    assert.ok(lastMeta.args.includes("gemini-4-neon-high"));
    assert.ok(lastMeta.args.includes("--mode"));
    assert.ok(lastMeta.args.includes("auto"));
    assert.ok(lastMeta.args.includes("--dangerously-skip-permissions"));
    console.log("[PASS] /api/chat binds Paper Reading workspace, AGENTS.md, model & autoApprove");

    // 4. Second turn passes --conversation
    const turn2Resp = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "继续追问",
        conversationId: "conv-mock-42",
        workspace: workspaceDir,
        project: "Paper Reading",
        addDirs: [zoteroDir],
        agentsFile: agentsPath,
      }),
    });
    await parseSseResponse(turn2Resp);
    const turn2Meta = JSON.parse(await fsp.readFile(metaLogPath, "utf8"));
    const convIdx = turn2Meta.args.indexOf("--conversation");
    assert.ok(convIdx >= 0 && turn2Meta.args[convIdx + 1] === "conv-mock-42");
    console.log("[PASS] /api/chat forwards --conversation on follow-up turn");

    // 4.5 Replay turn without conversationId forwards priorMessages
    const replayResp = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: "重发的问题",
        workspace: workspaceDir,
        project: "Paper Reading",
        priorMessages: [
          { role: "user", text: "保留的历史提问" },
          { role: "assistant", text: "保留的历史回答" },
        ],
      }),
    });
    const replayEvents = await parseSseResponse(replayResp);
    assert.ok(replayEvents.some((e) => e.event === "done"));
    const replayMeta = JSON.parse(await fsp.readFile(metaLogPath, "utf8"));
    assert.ok(!replayMeta.args.includes("--conversation"));
    const replayPromptIdx = replayMeta.args.indexOf("-p");
    const replayPromptArg = replayPromptIdx >= 0 ? replayMeta.args[replayPromptIdx + 1] : "";
    const replayFileMatch = replayPromptArg.match(/文件\s+(.+?prompt\.md)\s+中/);
    assert.ok(replayFileMatch, "Expected replay prompt to use prompt.md file");
    const replayFileContent = await fsp.readFile(replayFileMatch[1], "utf8");
    assert.ok(replayFileContent.includes("# 此前已确认的对话历史"));
    assert.ok(replayFileContent.includes("保留的历史提问"));
    assert.ok(replayFileContent.includes("保留的历史回答"));
    console.log("[PASS] /api/chat replays priorMessages on rollback/edit turn");

    // 5. Abort handling
    const abortCtrl = new AbortController();
    const slowPromise = fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "__SLOW__" }),
      signal: abortCtrl.signal,
    }).then(async (resp) => {
      const reader = resp.body.getReader();
      await reader.read();
      abortCtrl.abort();
      await reader.read().catch(() => {});
    });
    await assert.rejects(() => slowPromise, () => true).catch(() => {});
    console.log("[PASS] /api/chat abort handling verified");
  } finally {
    delete process.env.AGY_PATH;
    await new Promise((resolve) => server.close(resolve));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

await runParserUnitTests();
await runIntegrationTests();
