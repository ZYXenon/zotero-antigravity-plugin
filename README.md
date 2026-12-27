# Zotero Antigravity 插件

在 **Zotero 7–10** 阅读器右侧边栏中内置一个类似 Antigravity 的对话面板，阅读论文时直接答疑，无需来回切换窗口。

支持在界面顶部**随时一键切换两种模式**：
- **本地桥接模式（`agy` CLI）**：连接本机零依赖 Node.js 20 桥接服务，复用 Antigravity 账号与 Agent 能力（支持绑定项目/工作区、注入 `AGENTS.md`、调用 `zotero` MCP 与读取截图文件）。
- **直连 API 模式**：无需启动任何后台服务，直接请求 **Gemini API** 或 **OpenAI 兼容接口**（OpenAI、DeepSeek、本地 Ollama 等），并内置 **Paper Agent 工具箱**（自动查目录、关键词检索、按页读原文、读 Zotero 批注与笔记）。

---

## 界面预览

![Zotero Antigravity 侧边栏界面预览](docs/assets/zotero-sidebar-preview.png)

---

## 核心特性
- **阅读器右侧独立侧栏标签页**：直接嵌入 Zotero PDF 阅读器右侧导航栏，拥有完整高度的清爽对话界面（自适应浅色/深色主题），也支持 `工具 → 打开 Antigravity AI 标签页` 或 `↗` 弹出独立窗口。
- **直接粘贴文字与公式/图表截图**：在输入框直接 `Ctrl+V` 粘贴截图、拖拽图片或点击图片图标上传。
- **自动附带当前论文上下文**：自动读取论文标题、作者、年份、摘要、当前 PDF 页码/页面文本或全文缓存（可在顶部下拉框切换：`标题+当前页` / `标题+全文` / `仅标题摘要` / `不附带`）。
- **离线 Markdown + LaTeX 数学公式渲染**：内置 `marked` 与 `katex`（含 `.woff2` 字体），无外网也能正常渲染公式与代码块。
- **工作区绑定与 `AGENTS.md` 注入（v0.2.0）**：支持通过本地配置或插件设置绑定 `workspace`、`project`、`addDirs` 与 `AGENTS.md` 文件，让 `agy` 具备你的论文阅读规则与 Zotero 目录访问权限。
- **模型快速切换（v0.2.0）**：输入框左下角内置 `agy` 模型下拉菜单（默认 `gemini-4-neon-high`），连接桥接后自动从 `/api/models` 加载可用模型列表。
  > **提示**：目前插件默认使用 `gemini-4-neon-high`（`Gemini Neon (High)`）。如果你的 `agy` 账号暂无该模型或希望使用其他模型，请在输入框左下角下拉框切换，或在 `bridge/local.config.json`（`defaultModel`）与插件设置中自行修改。
- **同篇论文多会话历史（v0.2.0）**：点击右上角 `🕒` 抽屉即可按论文新建、切换、删除多条历史对话，自动保留各条会话对应的 `agy` 会话 ID。
- **直连 API 原生论文工具箱（v0.3.0）**：不启动本地桥接时，OpenAI 兼容与 Gemini API 同样可主动调用 `get_paper_outline`、`search_paper`、`read_paper_pages`、`get_paper_annotations` 查阅整篇论文与你的批注，并支持注入 `AGENTS.md` 与配置 `reasoning_effort`。
- **Antigravity 风格交互体验（v0.4.0）**：支持会话划选与 PDF 选中文字一键 `Quote`、中断后自动回填 / `编辑重发` / `撤回`（含本地 `agy` 会话历史无缝重放）、生成中排队发送、实时思考与步骤耗时进度卡，以及 `复制为 Markdown`。

---

## 1. 安装 Zotero 插件（`.xpi`）

克隆仓库后执行构建命令生成安装包 `plugin/dist/zotero-antigravity.xpi`（支持 Windows / macOS / Linux）：

```powershell
cd plugin
npm install
npm run build
```

安装步骤：
1. 打开 **Zotero 7–10**。
2. 点击菜单 **工具 (Tools) → 插件 (Plugins)**。
3. 点击右上角齿轮图标 → **Install Plugin From File...**（从文件安装插件）。
4. 选择 `plugin/dist/zotero-antigravity.xpi`。
5. 打开任意 PDF 论文，在阅读器右侧边栏点击 **Antigravity AI** 紫色图标即可使用。

---

## 2. 使用方式一：本地桥接模式（`agy` CLI）

> 提示：需要先在本机安装 **Node.js 20+** 与 **Antigravity CLI（`agy`）** 并完成登录。

1. **安装 `agy` CLI（Windows PowerShell）**：
   ```powershell
   irm https://antigravity.google/cli/install.ps1 | iex
   ```
2. **首次登录**：
   在终端运行一次 `agy`，按提示完成登录认证后退出。
3. **配置本地工作区（可选，推荐）**：
   将 `bridge/local.config.example.json` 复制为 `bridge/local.config.json`（已加入 `.gitignore`，不会提交到 Git），填入你本机的路径：
   ```json
   {
     "defaultModel": "gemini-4-neon-high",
     "workspace": "C:\\path\\to\\your\\Paper Reading",
     "project": "Paper Reading",
     "addDirs": [
       "C:\\path\\to\\your\\Zotero"
     ],
     "agentsFile": "C:\\path\\to\\your\\Paper Reading\\AGENTS.md"
   }
   ```
   也支持通过环境变量覆盖：`AGY_DEFAULT_MODEL`、`AGY_WORKSPACE`、`AGY_PROJECT`、`AGY_ADD_DIRS`（分号分隔）、`AGY_AGENTS_FILE`。
4. **启动本地桥接服务**：
   - Windows：双击仓库根目录的 `start-bridge.bat`（或在 PowerShell 运行 `.\start-bridge.ps1`）。
   - macOS / Linux：运行 `./start-bridge.sh`（若无执行权限先执行 `chmod +x start-bridge.sh`）。
   默认监听：`http://127.0.0.1:23199`
   如需将启动脚本复制到其他目录运行，请设置环境变量 `ZOTERO_ANTIGRAVITY_HOME` 指向本仓库根目录。
5. **配置一键启动（可选）**：
   在 Zotero 插件 **⚙ 设置**（或 **编辑 → 设置 → Antigravity AI**）中填写 `脚本路径`（指向 `bridge/server.mjs` 的完整路径），即可在桥接未启动时点击「一键启动桥接」。
6. 回到 Zotero 侧边栏，模式选择 **本地桥接 (agy)**，左上角指示灯变为绿色即可使用。

> **关于 Antigravity App 会话同步说明**：由于 `agy` CLI 与 Antigravity 桌面 App 使用各自独立的会话存储，插件里的会话不会直接出现在桌面 App 列表中，但通过绑定同一工作区/项目、`AGENTS.md` 和 `zotero` MCP，可以获得一致的背景规则与工具能力。

---

## 3. 使用方式二：直连 API 模式（无需桥接服务）

1. 在 Zotero 侧边栏顶部将模式切换为：
   - **直连 Gemini API**：填入从 [Google AI Studio](https://aistudio.google.com/app/api-keys) 获取的 API Key，默认模型 `gemini-2.5-flash`（推荐在设置中按需改为更强模型如 `gemini-2.5-pro`）。
   - **直连 OpenAI 兼容**：支持 OpenAI、DeepSeek、本地 Ollama（如 `http://127.0.0.1:11434/v1`，本地 Ollama 的 API Key 可留空）。可按需在设置中选择**推理强度**（`low` / `medium` / `high`，默认为不传；若服务端不支持会自动降级）。
2. **原生 Paper Agent 工具（v0.3.0）**：只要在阅读器中打开 PDF 并启用了论文上下文，直连 API 模型即可主动调用以下工具（无需手贴路径）：
   - `get_paper_outline`（获取目录与页码）
   - `search_paper`（全文关键词检索定位页码）
   - `read_paper_pages`（按页精读原文，单次最多 8 页）
   - `get_paper_annotations`（读取你的 PDF 高亮、批注与笔记）
   - `read_local_file`（当你主动贴出本地 PDF/文本文件完整路径时读取）
3. **可选注入 `AGENTS.md`**：在设置中填写 `AGENTS.md` 文件路径后，直连 OpenAI / Gemini 模式也会自动注入该阅读规范。
4. 点击侧边栏右上角 **⚙ 设置**（或在 Zotero 的 **编辑 → 设置 → Antigravity AI** 中配置），保存后即可立即对话。最大上下文字符数默认已提升至 `80000`。

---

## 4. 本地开发与测试

```powershell
# 1. 运行桥接服务测试（含 agy v1.6.1 嵌套 NDJSON、AGENTS.md、模型列表与中止测试）
node bridge/test-bridge.mjs

# 2. 运行插件渲染器与 API 客户端测试
cd plugin
npm test

# 3. 重新打包 .xpi
npm run build
```

---

## 5. 常见问题

- **桥接模式提示未连接？**
  请确认 `start-bridge.bat` 窗口正在运行，或点击提示条中的「切换到直连 API」继续使用。
- **桥接模式提示未检测到 `agy`？**
  请确认终端里直接运行 `agy --version` 有输出，或设置环境变量 `AGY_PATH` 指向 `agy.exe` 的完整路径后重启桥接服务。
- **没有抓取到当前页文本？**
  点击上下文栏的 `↻` 刷新按钮；如果论文是扫描版 PDF，请直接截图公式/段落粘贴到输入框中提问。

---

## License

[MIT](./LICENSE)
