import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const marked = require("marked");
const katex = require("katex");
const ZARender = require("../src/content/render.js");
const ZAClients = require("../src/content/clients.js");

function runRenderTests() {
  // 1. Inline math ($...$) and display math ($$...$$)
  const html1 = ZARender.renderMarkdownMath(
    "爱因斯坦质能方程 $E=mc^2$ 和积分：\n\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$",
    { marked, katex }
  );
  assert.ok(html1.includes("katex"), "Should contain KaTeX markup");
  assert.ok(html1.includes("katex-display"), "Should render display math block");

  // 2. \(...\) and \[...\] delimiters
  const html2 = ZARender.renderMarkdownMath(
    "行内 \\(a+b=c\\) 与块级 \\[\\alpha + \\beta\\]",
    { marked, katex }
  );
  assert.ok(html2.includes("katex"), "Should render backslash-paren math");
  assert.ok(html2.includes("katex-display"), "Should render backslash-bracket display math");

  // 3. Code block containing $VAR must NOT be rendered as math
  const html3 = ZARender.renderMarkdownMath(
    "```bash\necho $HOME and $PATH\n```\n行内代码 `$FOO` 和价格 $100。",
    { marked, katex }
  );
  assert.ok(!html3.includes("class=\"katex\""), "Code/currency should not trigger KaTeX");
  assert.ok(html3.includes("$HOME"), "Code content preserved");
  assert.ok(html3.includes("za-code-copy"), "Code block should include copy button");

  // 4. Sanitization strips <script> and inline event handlers
  const html4 = ZARender.renderMarkdownMath(
    "正常文本 <script>alert(1)</script> [link](javascript:alert(2)) <img src=x onerror=alert(3)>",
    { marked, katex }
  );
  assert.ok(!html4.toLowerCase().includes("<script"), "Script tag must be stripped");
  assert.ok(!html4.toLowerCase().includes("onerror="), "Inline onerror must be stripped");
  assert.ok(!html4.toLowerCase().includes("javascript:"), "javascript: href must be neutralized");

  console.log("[PASS] render.js tests (Markdown + KaTeX + code protection + sanitization)");
}

function runGeminiTests() {
  const req = ZAClients.buildGeminiRequest({
    prefs: {
      geminiBaseUrl: "https://generativelanguage.googleapis.com",
      geminiApiKey: "test-key-123",
      geminiModel: "gemini-2.5-flash",
      systemPrompt: "Sys prompt",
    },
    history: [
      { role: "user", text: "你好" },
      { role: "assistant", text: "你好！有什么论文问题？" },
    ],
    message: "解释这个公式",
    images: [{ mimeType: "image/png", base64: "data:image/png;base64,iVBORw0KGgo=" }],
    paperContext: {
      mode: "page_and_meta",
      title: "Attention Is All You Need",
      pageNumber: 3,
      pageCount: 15,
      pageText: "Scaled Dot-Product Attention",
    },
  });

  assert.ok(req.url.includes("gemini-2.5-flash:streamGenerateContent?alt=sse"));
  assert.ok(req.url.includes("key=test-key-123"));
  assert.ok(
    req.body.system_instruction.parts[0].text.includes("Attention Is All You Need")
  );
  assert.equal(req.body.contents.length, 3);
  assert.equal(req.body.contents[1].role, "model");
  const lastParts = req.body.contents[2].parts;
  assert.equal(lastParts[0].inline_data.mime_type, "image/png");
  assert.equal(lastParts[0].inline_data.data, "iVBORw0KGgo=");
  assert.equal(lastParts[1].text, "解释这个公式");

  const thoughtEv = ZAClients.parseGeminiSseData(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: "思考中...", thought: true }] } }],
    })
  );
  assert.deepEqual(thoughtEv, [{ type: "thought", text: "思考中..." }]);

  const deltaEv = ZAClients.parseGeminiSseData(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: "注意力机制..." }] } }],
    })
  );
  assert.deepEqual(deltaEv, [{ type: "delta", text: "注意力机制..." }]);

  console.log("[PASS] clients.js Gemini payload & SSE tests");
}

function runOpenAITests() {
  // With API key & image
  const req1 = ZAClients.buildOpenAIRequest({
    prefs: {
      openaiBaseUrl: "https://api.openai.com/v1/",
      openaiApiKey: "sk-test",
      openaiModel: "gpt-4o-mini",
      systemPrompt: "Sys",
    },
    history: [{ role: "user", text: "Hi" }],
    message: "看图推导",
    images: [{ mimeType: "image/jpeg", base64: "AAAA" }],
    paperContext: { mode: "meta", title: "ResNet", abstract: "Residual learning" },
  });

  assert.equal(req1.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(req1.headers.Authorization, "Bearer sk-test");
  assert.equal(req1.body.stream, true);
  assert.ok(req1.body.messages[0].content.includes("ResNet"));
  const userContent = req1.body.messages[2].content;
  assert.ok(Array.isArray(userContent));
  assert.equal(userContent[1].image_url.url, "data:image/jpeg;base64,AAAA");

  // Without API key (e.g. Ollama)
  const req2 = ZAClients.buildOpenAIRequest({
    prefs: {
      openaiBaseUrl: "http://127.0.0.1:11434/v1",
      openaiApiKey: "",
      openaiModel: "qwen2.5",
    },
    message: "总结",
    paperContext: { mode: "none", title: "ShouldBeIgnored" },
  });
  assert.equal(req2.headers.Authorization, undefined);
  assert.ok(!req2.body.messages[0].content.includes("ShouldBeIgnored"));

  // SSE parsing (reasoning_content + content + [DONE])
  assert.deepEqual(
    ZAClients.parseOpenAISseData(
      JSON.stringify({ choices: [{ delta: { reasoning_content: "先分析" } }] })
    ),
    [{ type: "thought", text: "先分析" }]
  );
  assert.deepEqual(
    ZAClients.parseOpenAISseData(
      JSON.stringify({ choices: [{ delta: { content: "结论如下" } }] })
    ),
    [{ type: "delta", text: "结论如下" }]
  );
  assert.deepEqual(ZAClients.parseOpenAISseData("[DONE]"), [{ type: "done" }]);

  console.log("[PASS] clients.js OpenAI-compatible payload & SSE tests");
}

runRenderTests();
runGeminiTests();
runOpenAITests();

async function testFileTool() {
  const path = "D:\\papers with spaces\\论文.pdf";
  const prompt = "请读一下“" + path + "”";
  assert.ok(ZAClients.isUserFilePath(path, [prompt]));
  assert.ok(!ZAClients.isUserFilePath(path, [prompt.replace(".pdf", ".pdf.bak")]));
  assert.ok(!ZAClients.isUserFilePath("D:\\other.txt", [prompt]));

  const stream = choices => new Response(choices.map(choice =>
    "data: " + JSON.stringify({ choices: [choice] }) + "\n\n"
  ).join("") + "data: [DONE]\n\n");
  const reply = text => stream([{ delta: { content: text }, finish_reason: "stop" }]);
  const args = JSON.stringify({ path });
  const toolPart = (fn, id) => ({ delta: { tool_calls: [{ index: 0, id, function: fn }] } });
  const call = () => stream([
    toolPart({ name: "read_local_file", arguments: args.slice(0, 8) }, "call_1"),
    toolPart({ arguments: args.slice(8) }),
    { delta: {}, finish_reason: "tool_calls" },
  ]);
  const originalFetch = globalThis.fetch;
  try {
    for (const scenario of ["path only", "read", "missing"]) {
      let posts = 0, reads = 0;
      globalThis.fetch = async (_, options) => {
        const body = JSON.parse(options.body);
        assert.equal(body.tools[0].function.name, "read_local_file");
        if (++posts === 1) {
          assert.equal(body.messages.at(-1).content, question);
          return scenario === "path only" ? reply("这是绝对路径") : call();
        }
        const [assistant, tool] = body.messages.slice(-2);
        assert.equal(assistant.tool_calls[0].function.arguments, args);
        assert.equal(tool.role, "tool");
        assert.equal(tool.tool_call_id, "call_1");
        assert.equal(tool.content, scenario === "read" ? "document contents" : "读取失败：file missing");
        return reply("done");
      };
      const question = scenario === "path only" ? "这是绝对路径吗？" + path : prompt;
      await ZAClients.streamChat({
        mode: "openai", prefs: {}, message: question, readLocalFile: async requested => {
          reads++;
          assert.equal(requested, path);
          if (scenario === "missing") throw new Error("file missing");
          return "document contents";
        },
      });
      assert.equal(reads, scenario === "path only" ? 0 : 1);
      assert.equal(posts, reads + 1);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("[PASS] direct answer, streamed file call, provenance and read error");
}
await testFileTool();

async function testOpenAIPaperAgent() {
  const stream = (choices) =>
    new Response(
      choices
        .map((c) => "data: " + JSON.stringify({ choices: [c] }) + "\n\n")
        .join("") + "data: [DONE]\n\n"
    );

  const originalFetch = globalThis.fetch;
  try {
    // 1. Multi-step search_paper -> read_paper_pages -> final answer + agentsGuide + reasoning_effort
    const toolEvents = [];
    const seenBodies = [];
    let callStep = 0;
    globalThis.fetch = async (_, opts) => {
      const body = JSON.parse(opts.body);
      seenBodies.push(body);
      callStep++;
      if (callStep === 1) {
        return stream([
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "tc_search",
                  function: {
                    name: "search_paper",
                    arguments: JSON.stringify({ query: "Eq. 3", max_matches: 5 }),
                  },
                },
              ],
            },
          },
          { delta: {}, finish_reason: "tool_calls" },
        ]);
      }
      if (callStep === 2) {
        return stream([
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "tc_read",
                  function: {
                    name: "read_paper_pages",
                    arguments: JSON.stringify({ start_page: 2, end_page: 3 }),
                  },
                },
              ],
            },
          },
          { delta: {}, finish_reason: "tool_calls" },
        ]);
      }
      return stream([{ delta: { content: "Eq. 3 defines scaled attention." }, finish_reason: "stop" }]);
    };

    const res = await ZAClients.streamChat({
      mode: "openai",
      prefs: { openaiModel: "gpt-test", openaiReasoningEffort: "high" },
      message: "Eq. 3 定义了什么？",
      paperContext: {
        itemKey: "KEY123",
        mode: "page_and_meta",
        title: "Attention Paper",
        pageNumber: 7,
        pageCount: 15,
      },
      agentsGuide: "ALWAYS_CITE_PAGE_NUMBERS",
      paperTools: {
        getOutline: async () => "- 1. Intro (p.1)",
        searchPaper: async (q, m) => `Match for ${q} (limit ${m}) on p.2`,
        readPages: async (s, e) => `Content of pages ${s}-${e}: Eq. 3`,
        getAnnotations: async () => "User note: check scaling factor",
      },
      onTool: (msg) => toolEvents.push(msg),
    });

    assert.equal(res.fullText, "Eq. 3 defines scaled attention.");
    assert.equal(callStep, 3);
    assert.equal(seenBodies[0].reasoning_effort, "high");
    assert.ok(seenBodies[0].messages[0].content.includes("ALWAYS_CITE_PAGE_NUMBERS"));
    assert.ok(seenBodies[0].messages[0].content.includes("get_paper_outline"));
    const toolNames = seenBodies[0].tools.map((t) => t.function.name);
    assert.deepEqual(toolNames, [
      "get_paper_outline",
      "read_paper_pages",
      "search_paper",
      "get_paper_annotations",
    ]);
    assert.equal(seenBodies[1].messages.at(-1).content, "Match for Eq. 3 (limit 5) on p.2");
    assert.equal(seenBodies[2].messages.at(-1).content, "Content of pages 2-3: Eq. 3");
    assert.equal(toolEvents.length, 2);

    // 2. Fallback when server rejects reasoning_effort on round 0
    let fallbackStep = 0;
    globalThis.fetch = async (_, opts) => {
      const body = JSON.parse(opts.body);
      fallbackStep++;
      if (fallbackStep === 1) {
        assert.equal(body.reasoning_effort, "high");
        return new Response("Unknown parameter: reasoning_effort is not supported", { status: 400 });
      }
      assert.equal(body.reasoning_effort, undefined);
      return stream([{ delta: { content: "fallback ok" }, finish_reason: "stop" }]);
    };
    const fbRes = await ZAClients.streamChat({
      mode: "openai",
      prefs: { openaiModel: "compat", openaiReasoningEffort: "high" },
      message: "hi",
      paperContext: { mode: "none" },
    });
    assert.equal(fbRes.fullText, "fallback ok");
    assert.equal(fallbackStep, 2);

    // 3. mode === "none" omits paper tools
    globalThis.fetch = async (_, opts) => {
      const body = JSON.parse(opts.body);
      assert.equal(body.tools, undefined);
      assert.ok(!body.messages[0].content.includes("read_paper_pages"));
      return stream([{ delta: { content: "no tools" }, finish_reason: "stop" }]);
    };
    const noneRes = await ZAClients.streamChat({
      mode: "openai",
      prefs: { openaiModel: "compat" },
      message: "hi",
      paperContext: { itemKey: "KEY123", mode: "none" },
      paperTools: { getOutline: async () => "x", readPages: async () => "x", searchPaper: async () => "x", getAnnotations: async () => "x" },
    });
    assert.equal(noneRes.fullText, "no tools");
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("[PASS] OpenAI Paper Agent loop, reasoning_effort fallback, AGENTS.md, and mode=none");
}

async function testGeminiPaperAgent() {
  const sse = (objs) =>
    new Response(objs.map((o) => "data: " + JSON.stringify(o) + "\n\n").join(""));

  const originalFetch = globalThis.fetch;
  try {
    const seenBodies = [];
    const toolEvents = [];
    let step = 0;
    globalThis.fetch = async (_, opts) => {
      const body = JSON.parse(opts.body);
      seenBodies.push(body);
      step++;
      if (step === 1) {
        return sse([
          {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: "get_paper_annotations",
                        args: {},
                      },
                      thoughtSignature: "sig-xyz-123",
                    },
                  ],
                },
              },
            ],
          },
        ]);
      }
      if (step === 2) {
        return sse([
          {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: "read_paper_pages",
                        args: { start_page: 4 },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ]);
      }
      return sse([
        {
          candidates: [
            { content: { parts: [{ text: "结合你的批注与第 4 页结果如下。" }] } },
          ],
        },
      ]);
    };

    const res = await ZAClients.streamChat({
      mode: "gemini",
      prefs: {
        geminiApiKey: "test-key",
        geminiModel: "gemini-2.5-pro",
      },
      message: "结合我的批注解释第 4 页",
      paperContext: {
        itemKey: "GEM123",
        mode: "page_and_meta",
        title: "Gemini Paper",
        pageNumber: 1,
      },
      agentsGuide: "GEMINI_AGENTS_RULE",
      paperTools: {
        getOutline: async () => "- 1. Intro (p.1)",
        searchPaper: async () => "none",
        readPages: async () => {
          throw new Error("PDF locked");
        },
        getAnnotations: async () => "Highlight: key theorem",
      },
      onTool: (msg) => toolEvents.push(msg),
    });

    assert.equal(res.fullText, "结合你的批注与第 4 页结果如下。");
    assert.equal(step, 3);
    assert.ok(seenBodies[0].system_instruction.parts[0].text.includes("GEMINI_AGENTS_RULE"));
    assert.equal(
      seenBodies[0].tools[0].functionDeclarations.map((d) => d.name).join(","),
      "get_paper_outline,read_paper_pages,search_paper,get_paper_annotations"
    );
    // Verify thoughtSignature was preserved verbatim in model turn
    const modelTurn1 = seenBodies[1].contents.at(-2);
    assert.equal(modelTurn1.role, "model");
    assert.equal(modelTurn1.parts[0].thoughtSignature, "sig-xyz-123");
    assert.equal(
      seenBodies[1].contents.at(-1).parts[0].functionResponse.response.result,
      "Highlight: key theorem"
    );
    // Verify tool error is returned gracefully to model
    assert.equal(
      seenBodies[2].contents.at(-1).parts[0].functionResponse.response.result,
      "工具执行失败：PDF locked"
    );
    assert.deepEqual(toolEvents, ["已读取本篇批注与笔记"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("[PASS] Gemini Paper Agent functionCall loop, thoughtSignature preservation, and error handling");
}

await testOpenAIPaperAgent();
await testGeminiPaperAgent();

async function testQuotesAndBridgeReplay() {
  // 1. formatMessageWithQuotes
  assert.equal(ZAClients.formatMessageWithQuotes("普通问题", []), "普通问题");
  assert.equal(
    ZAClients.formatMessageWithQuotes("解释这段", [
      { text: "line 1\nline 2", source: "PDF 第 3 页" },
    ]),
    "引用（PDF 第 3 页）：\n> line 1\n> line 2\n\n解释这段"
  );
  assert.equal(
    ZAClients.formatMessageWithQuotes("", [
      { text: "quote A", source: "AI 回答" },
      { text: "quote B", source: "" },
    ]),
    "引用（AI 回答）：\n> quote A\n\n引用：\n> quote B"
  );

  // 2. streamChat bridge mode forwards priorMessages only when agyConversationId is null
  const originalFetch = globalThis.fetch;
  try {
    const sentBodies = [];
    globalThis.fetch = async (_, opts) => {
      sentBodies.push(JSON.parse(opts.body));
      return new Response(
        'event: done\ndata: {"conversationId":"c-new","fullText":"ok"}\n\n',
        { headers: { "Content-Type": "text/event-stream" } }
      );
    };

    const prior = [
      { role: "user", text: "q1" },
      { role: "assistant", text: "a1" },
    ];
    await ZAClients.streamChat({
      mode: "bridge",
      prefs: { bridgeUrl: "http://127.0.0.1:23199" },
      message: "edited q2",
      agyConversationId: null,
      priorMessages: prior,
    });
    assert.deepEqual(sentBodies[0].priorMessages, prior);

    await ZAClients.streamChat({
      mode: "bridge",
      prefs: { bridgeUrl: "http://127.0.0.1:23199" },
      message: "follow up q3",
      agyConversationId: "existing-conv",
      priorMessages: prior,
    });
    assert.equal(sentBodies[1].priorMessages, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("[PASS] formatMessageWithQuotes and bridge priorMessages forwarding tests");
}

await testQuotesAndBridgeReplay();
