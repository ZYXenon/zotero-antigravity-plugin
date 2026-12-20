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
