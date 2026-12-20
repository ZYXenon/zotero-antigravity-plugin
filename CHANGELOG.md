# Changelog

All notable changes to this project will be documented in this file.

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
