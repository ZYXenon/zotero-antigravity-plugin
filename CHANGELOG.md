# Changelog

All notable changes to this project will be documented in this file.

## [0.4.1] - 2026-12-29

### Fixed
- **修复流式生成时切换论文串台显示的问题**：将单全局 `isStreaming` / `activeAbortController` / `messageQueue` 重构为按 `${sessionKey}::${threadId}` 独立隔离的 `activeStreams` 与 `messageQueues`。
  - 切换论文标签页不再阻塞渲染：新论文立即显示其自身对话内容，后台生成中的论文继续写入对应线程（切回时无缝恢复实时进度与输出）。
  - 历史抽屉中正在后台生成的线程会显示 `生成中...` 标记，切换线程或新建对话不再误中断旧线程的生成。
  - 待发送队列按线程隔离，不会把 A 论文的排队消息误发到 B 论文。

### Changed
- 将初始空状态界面的第二个预设问题调整为「梳理文章框架与逻辑」，更适合长论文与综述的全局梳理。

## [0.4.0] - 2026-12-27

### Added
- **选中文字 Quote 引用**：在会话消息中划选任意文字后，选区上方弹出 `❝ Quote` / `复制` 浮窗，支持同时挂多条引用卡片并在消息气泡中结构化展示（本地 `agy` 与直连 API 通用）。
- **PDF 选中文字一键 Quote**：在 Zotero PDF 阅读器中划选文本时，侧栏输入框上方自动浮现 `❝ 引用 PDF 选中内容 (第 X 页)` 提示条，点击即可直接挂载引用。
- **中断后编辑重发 / 撤回 + `agy` 无缝重放**：
  - 正文尚未输出时中断：自动撤回该轮发送并将原文本、截图与 Quote 回填至输入框。
  - 输出一半时中断：保留已输出内容并显示「已中断」标签，提供 `编辑重发` 与 `撤回本轮`。
  - 任意历史用户消息悬停时均支持 `编辑重发` 与 `撤回`。
  - 本地 `agy` 桥接支持通过 `priorMessages` 在撤回/编辑后无残留重开会话并延续保留的前文历史。
- **回答生成中排队发送（Message Queue）**：流式输出期间可直接继续输入并按 `Enter`（或点击「排队」按钮）加入待发送队列，支持队列编辑与取消，当前回答正常完成后自动依次发送。
- **思考与工具调用实时进度卡**：流式生成时实时显示当前步骤与已耗时，正文开始输出后自动折叠（若用户手动展开则保持状态），完成后显示 `思考了 X.Xs · N 个步骤`。

### Changed
- AI 回答底部按钮文案明确为 `复制为 Markdown`。

## [0.3.0] - 2026-12-21

### Added
- **直连 API 原生论文工具箱（Paper Agent）**：无需启动本地桥接服务，直连 OpenAI 兼容 API 与 Gemini API 均可主动调用：
  - `get_paper_outline`：读取 PDF 书签目录（无内嵌书签时自动识别章节标题）。
  - `search_paper`：全篇关键词检索并返回命中页码与上下文片段。
  - `read_paper_pages`：按页码范围精读当前 PDF 原文（单次最多 8 页，带页缓存与全文缓存回退）。
  - `get_paper_annotations`：读取当前论文的 Zotero 高亮、批注与笔记。
- **Gemini Function Calling 工具循环**：与 OpenAI 兼容模式对齐，支持多轮 `functionCall` / `functionResponse` SSE 循环，并原样保留 `thoughtSignature` 与不支持工具时的优雅降级。
- **直连 API `AGENTS.md` 注入**：填写 `AGENTS.md` 路径后，直连 OpenAI / Gemini 模式同样会自动加载该规则文件。
- **OpenAI 兼容推理强度参数**：新增可选 `openaiReasoningEffort`（默认不传 / `low` / `medium` / `high`），遇到不支持该参数的兼容服务时自动降级重试。

### Changed
- `maxContextChars` 默认值从 `24000` 提升至 `80000`，以更好容纳长论文全文。
- OpenAI / Gemini 单次提问最大工具调用轮数提升至 `8` 轮，并支持同轮结果去重缓存。
- 同步更新插件 ID 为 `zotero-antigravity@xenon.plugin` 与正式 GitHub 仓库/更新清单链接。

## [0.2.0] - 2026-12-20

### Added
- **工作区与项目绑定**：本地桥接支持通过 `bridge/local.config.json`、环境变量或插件设置绑定 `workspace`、`project`、`addDirs` 与 `agentsFile`（首轮自动注入 `AGENTS.md`）。
- **模型切换**：输入框左下角新增 `agy` 模型下拉菜单（默认 `gemini-4-neon-high`），通过 `/api/models` 动态获取可用模型列表。
- **无头自动批准**：新增 `bridgeAutoApprove`（默认开启），透传 `--mode auto --dangerously-skip-permissions`，避免调用 `zotero` MCP 或读图工具时卡在确认提示。
- **同篇论文多会话历史**：右上角新增 `🕒` 历史抽屉，支持按论文新建、切换、删除多条会话，并自动迁移旧版单会话记录。
- **开源仓库整理**：解耦个人本地路径为 `bridge/local.config.json`（已 gitignore），附带 `bridge/local.config.example.json`、MIT 许可证与文档。

### Fixed
- 适配真实 `agy v1.6.1` 嵌套 NDJSON 流式协议，忽略 `user_input` 回显并正确提取 `agent_response` 与 `tool_call`。
- `start-bridge.bat` 改为纯 ASCII 并在缺失本地目录时支持 `ZOTERO_ANTIGRAVITY_HOME` 回退。

## [0.1.3] - 2026-12-19

### Added
- 阅读器右侧边栏独立标签页（挂载于 `#zotero-context-pane-deck` 与 `#zotero-context-pane-sidenav`），支持完整高度对话视图。
- 支持 `工具 → 打开 Antigravity AI 标签页` 与独立悬浮窗口 `↗`。

## [0.1.2] - 2026-12-19

### Fixed
- 修复 Zotero 侧边栏与独立标签页中 `<xul:browser>` 挂载及空状态按钮渲染兼容性问题。
- 修复 `bridge/server.mjs` 在 Node 20 下 SSE 客户端断开检测（改用 `res.on("close")`）。

## [0.1.1] - 2026-12-19

### Fixed
- 适配 Zotero 10 manifest 校验要求（补充 `update_url`、PNG 图标、`strict_max_version: "10.*"`，移除旧版 `chrome.manifest`）。
- 自动回退检测 Windows 下 `agy.exe` 默认安装路径。

## [0.1.0] - 2026-12-19

### Added
- 初始版本：Zotero 插件 + 零依赖 Node.js 20 本地 `agy` 桥接服务。
- 支持双模式切换（本地 `agy` 桥接 / 直连 Gemini API / 直连 OpenAI 兼容接口）。
- 内置离线 Markdown + KaTeX 公式渲染、截图粘贴与当前论文上下文自动提取。
