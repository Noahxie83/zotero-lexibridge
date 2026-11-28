# Phase 6（`v1.5.0`）执行简报：兼容性放宽、BYOK / Ollama 语境释义、EPUB/快照支持、WASM 按需加载与双语 i18n

> **适用分支**：`dev/v1.3.2-roadmap`（基于已审核通过的 Phase 5 基线 `dc1a3af`）
> **前置必读**：`docs/ROADMAP.md`（Phase 0 白名单、浏览器安全边界、全局反模式红线与已批准的 Phase 6 轨道优先级）
> **目标范围**：
> - **Task 6.0（前置兼容）**：放宽 `strict_max_version` 为 `"10.*"`（暂不动版本号与 `updates.json`）；
> - **Track A**：可选 BYOK / 本地 Ollama 学术语境释义（默认关闭，API Key 绝不入 Backup v1 明文 JSON）；
> - **Track B**：EPUB / 网页快照（Snapshot）阅读器支持（保持 PDF 零回归 + 补全隔离实测钩子）；
> - **Track C**：Speex WASM 独立资产按需加载（剥离 `plugin.js` 内联 WASM）+ Fluent `.ftl` 兼容中/英国际化。

---

## 0. 双 CLI 协作顺序与安全红线

沿用零冲突接力模式：**Stage 6A（Codex CLI 先行）→ Stage 6B（agy CLI 接力）**，均推送至 `origin/dev/v1.3.2-roadmap`：

| 阶段 | 执行工具 | 负责任务 | 核心修改文件 |
| --- | --- | --- | --- |
| **Stage 6A** | **Codex CLI** | Task 6.0（`strict_max_version`）、Task 6.1（Track A：BYOK/Ollama 适配器与安全校验）、Task 6.2（Track B：EPUB/Snapshot 阅读器适配）、Task 6.3（Track C：Speex WASM 按需加载 + Fluent `.ftl` 与 `src/i18n.js` 核心） | `addon/manifest.json`, `addon/bootstrap.js`, `addon/prefs.js`, `addon/locale/zh-CN/lexibridge.ftl`（新）, `addon/locale/en-US/lexibridge.ftl`（新）, `scripts/build.mjs`, `scripts/package-source.mjs`, `src/speex.js`, `src/i18n.js`（新）, `src/i18n-catalog.js`（新）, `src/ai-translate.js`（新）, `src/online-engine-catalog.js`, `src/online-translators.js`, `src/query-sources.js`, `src/settings-backup.js`, `src/reader-adapter.js`, `src/selection-query.js`, `src/word-at-point.js`, `src/reader-session.js`, `src/popup-controller.js`, `src/main.js`, `src/preferences-controller.js`, `tests/fixtures.mjs`, `tests/zotero-integration.js`, `tests/phase6-extensions.test.mjs`（新） |
| **Stage 6B** | **agy CLI** | Task 6.4（设置页 BYOK/Ollama 配置区含密码框与清除按钮、界面语言 `uiLanguage` 切换、弹窗与设置页双语接入、`examples/interface-preview.js` 同步与 UI 单测） | `src/preferences-panel.js`, `src/preferences-appearance.js`, `src/render.js`, `src/query-controls.js`, `src/popup-controller.js`, `src/reader-session.js`, `examples/interface-preview.js`, `tests/phase6-ui.test.mjs`（新） |

### 不可违背的安全与兼容红线
1. **API 密钥零明文备份、零日志泄露**：
   - `aiApiKey` 存在单独偏好 `localMDXClick.aiApiKey`，**严禁加入 `SETTING_KEYS`**，绝不出现在 `settingsBackup(...)` 导出的任何备份文件中；
   - **严禁**向非本机明文 `http://` 地址发送 API 密钥（仅允许 `https://` 或本机环回 `http://localhost` / `http://127.0.0.1` / `http://[::1]`）；
   - 所有错误消息必须脱敏，绝不回显 API Key 或未脱敏远端响应体；AI 输出一律作纯文本渲染（`textContent`），绝不渲染原始 HTML 或执行脚本。
2. **默认关闭、零自动重试、真取消**：AI 语境来源默认 `enabled: false`，启用前披露发送范围（词/句 + 上下文句 + 文献标题）与接收方；`errorDelayMax: 0, noRetryOnThrottle: true`，通过 `requestObserver` 捕获 `xhr.abort()` 真取消，独立 429 指数退避冷却。
3. **浏览器安全模块零宿主 API 依赖**：`src/i18n.js`、`src/i18n-catalog.js`、`src/speex.js`、`src/online-engine-catalog.js`、`src/selection-query.js`、`src/render.js`、`src/query-controls.js`、`src/preferences-panel.js` 均不得引入 Zotero/IOUtils/Node API；`examples/interface-preview.js` 仍严禁传递引入 `speex.js`。
4. **中文默认向后兼容**：`uiLanguage` 默认 `'auto'`（宿主无 locale 时默认 `'zh-CN'`），确保既有全部中文单测与 `tests/zotero-integration.js` 100% 零回归。
5. **严禁修改 `package.json` / `addon/manifest.json` 的 `version`（仍保持 `1.3.1`，留待 Phase 7 发布门禁统一升级）、严禁修改 `updates.json`、严禁推送 `main`**。

---

## 1. Stage 6A（Codex CLI）：核心引擎、多阅读器、WASM 懒加载与 i18n 基础设施

### Task 6.0：放宽 Zotero 10 小版本兼容上限
- **目标文件**：`addon/manifest.json`
- **具体要求**：
  - 将 `applications.zotero.strict_max_version` 从 `"10.0.*"` 改为 `"10.*"`，防止 Zotero 10.1+ 自动禁用插件。
  - **不要**改动 `version: "1.3.1"` 或 `updates.json`。

---

### Task 6.1（Track A）：可选 BYOK / 本地 Ollama 学术语境释义
- **目标文件**：`src/online-engine-catalog.js`、`src/ai-translate.js`（新）、`src/online-translators.js`、`src/query-sources.js`、`src/popup-controller.js`、`src/main.js`、`src/preferences-controller.js`、`src/settings-backup.js`、`addon/prefs.js`、`tests/zotero-integration.js`
- **具体要求**：
  1. **目录与偏好注册**：
     - 在 `src/online-engine-catalog.js` 中扩展 `ONLINE_ENGINE_IDS` 加入 `'ai'`（`sourceId: 'online:ai'`, `name: 'AI 语境释义（BYOK / Ollama）'`, `recipient: '自定义 AI 接口 / 本地 Ollama'`，默认 `enabled: false`），`disclosure` 明确告知：“开启后，查询词、当前上下文句与文献标题会发送至您配置的自定义接口或本地 Ollama；API 密钥仅保存在本机，不会写入设置备份。”
     - 同步更新 `src/source-settings.js` 的最大来源上限（若其硬编码了 `5004`，检查是否按 `5000 + ONLINE_ENGINE_IDS.length` 动态计算；保证旧配置自动追加默认禁用的 `'online:ai'` 且不改变已有来源顺序、ID 与启用态！）。
     - `addon/prefs.js` 新增：
       - `pref("extensions.zotero.localMDXClick.aiEndpoint", "http://127.0.0.1:11434/v1/chat/completions");`
       - `pref("extensions.zotero.localMDXClick.aiModel", "");`
       - `pref("extensions.zotero.localMDXClick.aiApiKey", "");`（**绝不加入 `SETTING_KEYS`**！）
     - `src/settings-backup.js`：仅将 `'aiEndpoint'` 与 `'aiModel'` 加入 `SETTING_KEYS`（Backup v1 可选字符串键；校验 `aiEndpoint` 满足 `validateAiEndpoint`，`aiModel` 长度 `<= 128` 且无控制字符/NUL）；**严禁允许 `aiApiKey` 写入备份或通过备份导入覆盖**（即使恶意构造的备份 JSON 含 `aiApiKey`，`validateSettings` 必须忽略或拒绝，绝不导入！）。
  2. **端点安全校验与适配器实现（`src/ai-translate.js`）**：
     - 导出 `validateAiEndpoint(raw)`：
       - 允许空串（表示未配置）或合法 `URL`（长度 `<= 512`、无空白/控制字符、无 `username`/`password`）；
       - 仅允许 `protocol === 'https:'`，或本机环回 `protocol === 'http:'` 且 `hostname` 为 `'localhost'` / `'127.0.0.1'` / `'[::1]'`；
       - 拒绝任何非本机 `http://`（如 `http://example.com`、`http://192.168.1.5`）以及其他协议（`file:`/`javascript:`/`chrome:`）。
     - 导出 `createAiTranslator(Zotero, { getConfig, now, timeout = 25000 } = {})`：
       - 每次调用从 `getConfig()` 读取 `{ endpoint, model, apiKey }`：未配置有效 `endpoint` 或空 `model` 时立即抛出明确 `CONFIGURATION_ERROR`（“请先在设置中填写 AI 接口地址与模型名称。”），不发外网请求；
       - 构造 OpenAI Chat Completions 兼容请求（`POST`, `Content-Type: application/json`，仅当 `apiKey?.trim()` 非空时附带 `Authorization: Bearer <key>`；对非本机 `https://` 始终允许带 Key，对本机 Ollama 可无 Key；若 `endpoint` 为 `https://` 以外且非本机环回直接拒绝）；
       - 构造有界学术 Prompt：system prompt 限定简洁学术词典语境解释（纯文本输出，按 `targetLanguage` 回答：语境含义、词性/搭配、必要时一句话说明与原文语境的关系）；user prompt 传入 `text`（`<= 1200` 字符）、可选 `context.sentence`（截断至 `<= 600` 字符）、可选 `context.title`（截断至 `<= 200` 字符）；
       - 复用统一安全 HTTP 守则：`responseType: 'text'`, `timeout`（默认 `25000ms`，上限 `60000ms`）, `errorDelayMax: 0`, `noRetryOnThrottle: true`, `logBodyLength: 0`, `anon: true`（仅本机/远端不带 Zotero Cookie）, `requestObserver` 捕获 `xhr.abort()` 真取消；
       - 独立 429 指数退避冷却（同 `online-http.js` 规则）；有界 LRU 内存缓存（5 分钟 TTL，键含 `endpoint + '\0' + model + '\0' + targetLanguage + '\0' + text + '\0' + sentence`）；
       - 严格校验 JSON 响应：`choices[0].message.content`（字符串非空、`<= 32768`、无 NUL）或兼容 Ollama 原生 `/api/chat` 的 `message.content`；
       - 所有错误消息严格脱敏，绝不拼入 `apiKey` 或响应正文片段。
  3. **上下文透传与隔离探针**：
     - `src/online-translators.js` 支持可选 `{ getAiConfig }` 选项注册 `'ai'`；
     - `src/query-sources.js` 与 `src/popup-controller.js` 将 `{ targetLanguage, context }` 透传给 `translate(query, source, scope, { targetLanguage, context })`（对已有 4 引擎完全向后兼容）；
     - `src/main.js` 排除 `'aiApiKey'` 之外的新键按需观察（或将 `'aiEndpoint'`/`'aiModel'`/`'aiApiKey'` 纳入变更取消在途查询）；在 `preferences-controller.js` 向 `mountEnhancements` 透传 `getSecret` / `setSecret` 专门读写 `aiApiKey`；
     - 在 `tests/zotero-integration.js` 中增加离线 mock 验证：`online:ai` 可通过 `Zotero.HTTP.request` 携带自定义 `Authorization` 头返回纯文本结果且不污染备份文件。

---

### Task 6.2（Track B）：EPUB / 网页快照（Snapshot）阅读器支持
- **目标文件**：`src/reader-adapter.js`、`src/selection-query.js`、`src/word-at-point.js`、`src/reader-session.js`、`tests/zotero-integration.js`
- **具体要求**：
  1. **扩展 `readerViews(reader, Cu)` 与 `readerContext(...)`（`src/reader-adapter.js`）**：
     - 导出 `SUPPORTED_READER_TYPES = Object.freeze(['pdf', 'epub', 'snapshot'])`；
     - `readerViews(reader, Cu)`：
       - 对 `'pdf'`：100% 保持既有 `_primaryView`/`_secondaryView` + `PDFViewerApplication` 校验逻辑，返回项附带 `readerType: 'pdf'`；
       - 对 `'epub'` / `'snapshot'`：遍历 `[internal?._primaryView, internal?._secondaryView]`，用 `Cu.unwaiveXrays` 安全解析视图 iframe 窗口（若内层存在阅读内容 iframe 如 `view._iframeWindow` 可读且有 `document?.body`，且不强要求 `PDFViewerApplication`），返回 `{ view, win, internal, readerWindow: reader._iframeWindow, reader, readerType: reader.type }`；异常捕获静默跳过，绝不影响已打开的 PDF 阅读器！
     - `readerContext(Zotero, reader, view, annotation, anchor)`：
       - 当 `reader?.type === 'epub' || reader?.type === 'snapshot'` 时，不读取 `PDFViewerApplication` 或 `_pdfPages`，`pageIndex` 置 `null`（仅当 `annotation?.position?.pageIndex` 合法整数时保留），`sourceURL` 置 `''`（不构造仅适用于 PDF 的 `zotero://open-pdf/` 链接），保留 `title`、`itemID`、`itemKey`、`libraryID`、`parentID` 与 `sentence`（优先 `annotation?.text` 或 `anchor?.sentence`）。
  2. **非 PDF 单击取词与划选读取（`src/selection-query.js`、`src/word-at-point.js`、`src/reader-session.js`）**：
     - `readSelection(win, view, { readerType = 'pdf' } = {})`：
       - `'pdf'` 保持 `.page .textLayer` 与 `_selectionRanges` 逻辑零变化；
       - `'epub'` / `'snapshot'` 读取 `win.getSelection()`，只要 `anchorNode`/`focusNode` 均位于 `win.document.body` 内且不在 `[data-local-mdx-popup]` 或交互控件内，即调用 `queryFromText(String(selection), 'selection')` 返回有效查询！
     - `wordAtPoint(win, x, y, view, onContext, { readerType = 'pdf' } = {})`：
       - `'pdf'` 保持既有 PDF glyph 优先 + `.page` caret 回退逻辑零变化；
       - `'epub'` / `'snapshot'` 跳过 `_pdfPages` glyph 分支，直接使用 `caretPositionFromPoint` / `caretRangeFromPoint` 在 `win.document.body`（排除 `[data-local-mdx-popup]` 与交互控件）内精确取词，并可选通过 `onContext({ sentence })` 回传所在文本节点的上下文句！
     - `src/reader-session.js`：
       - `toolbar(event)` 放宽条件为 `SUPPORTED_READER_TYPES.includes(event.reader?.type)`；
       - `attach(...)` 接收 `readerType = 'pdf'`：对 `'pdf'` 保留 `.page` 容器判断；对 `'epub'` / `'snapshot'` 允许点击 `doc.body` 内的正文区域（仍排除 `input,textarea,button,a,select,[contenteditable="true"]` 与插件弹窗自身），并将 `{ readerType }` 传给 `readSelection` 与 `wordAtPoint`；
       - **必须保持 `scripts/prepare-zotero-verification.mjs:63-65` 所需的 3 处精确代码语句不变**（`const origin = down;`、`if (stopped || ticket !== request || !enabled()) return;`、`if (word) void show(word,`）！
       - 若非 PDF 阅读器缺少 `_onSetSelectionPopup` / `_onAddAnnotation`，`replaceSelectionMenu` 自然返回 `null` 而不报错，单击与手动划选/快捷键查询仍正常工作！

---

### Task 6.3（Track C 后端）：Speex WASM 独立资产按需加载 + Fluent `.ftl` 国际化核心
- **目标文件**：`src/speex.js`、`scripts/build.mjs`、`scripts/package-source.mjs`、`addon/bootstrap.js`、`src/main.js`、`tests/fixtures.mjs`、`addon/locale/zh-CN/lexibridge.ftl`（新）、`addon/locale/en-US/lexibridge.ftl`（新）、`src/i18n-catalog.js`（新）、`src/i18n.js`（新）、`addon/prefs.js`、`src/settings-backup.js`
- **具体要求**：
  1. **Speex WASM 独立资产按需加载**：
     - `src/speex.js`：
       - 移除静态 `import codecBytes from './vendor/speex/decoder.wasm'`；
       - 导出 `setSpeexLoader(loader)`（`loader: () => Promise<Uint8Array | ArrayBuffer>`）与 `resetSpeexCache()`（便于单测验证按需调用次数）；
       - `decodeSpeex(bytes, options)` 支持 `options.loadWasm` 覆盖或回退已注册 loader；仅在首次真正解码 `.spx` 时调用 loader 并编译缓存 `WebAssembly.Module`（并发调用去重，加载/编译失败时清空缓存以便后续手动重试；未注册 loader 时给出清晰错误提示“Speex 解码器资源未就绪。”）；
     - `scripts/build.mjs`：
       - 移除 `plugin.js` 的 `loader: { '.wasm': 'binary' }`（或确保 `plugin.js` 不再内联 `decoder.wasm`）；
       - 将 `src/vendor/speex/decoder.wasm` 复制为 `addon/content/speex-decoder.wasm` 并随 XPI 一起打包；
     - `scripts/package-source.mjs`：将 `'addon/content/speex-decoder.wasm'` 加入 `generated` 排除列表；
     - `addon/bootstrap.js`：向 `pluginScope` 注入 `rootURI` 与 `loadAsset(relativePath)`（通过 `Zotero.HTTP.request('GET', rootURI + relativePath, { responseType: 'arraybuffer', anon: true })` 读取插件内二进制资产并转为 `Uint8Array`）；
     - `src/main.js`：若 `typeof env.loadAsset === 'function'`，在 `createApp` 初始化时注册 `setSpeexLoader(() => env.loadAsset('content/speex-decoder.wasm'))`；
     - `tests/fixtures.mjs`：在 Node 测试环境加载 `src/vendor/speex/decoder.wasm` 并自动调用 `setSpeexLoader`，保证 `tests/regressions.test.mjs:215-233` 零改动通过！（同时确保 `examples/showcase.js` 不受影响，`npm run build:site` 打包体积显著下降！）
  2. **Fluent `.ftl` 兼容国际化核心**：
     - 新增标准 Fluent 资源文件：
       - `addon/locale/zh-CN/lexibridge.ftl`（简体中文主文案）
       - `addon/locale/en-US/lexibridge.ftl`（完整英文翻译）
       覆盖：弹窗标题/按钮/占位符/状态提示/诊断摘要、来源状态标签、工具栏标签、设置页主要分组与控件标签。
     - 新增浏览器安全模块 `src/i18n-catalog.js`（纯 JS 导出与 `.ftl` 内容 1:1 对应的双语文本，避免 Node 原生 ESM 缺少 `.ftl` loader 报错）与 `src/i18n.js`：
       - 导出 `UI_LANGUAGES = Object.freeze(['auto', 'zh-CN', 'en-US'])`、`parseFtl(text)`（解析 `key = value`、忽略 `#` 注释与空行）、`resolveUiLocale(prefValue, hostLocale)`（`'zh-CN'`/`'en-US'` 直返；`'auto'` 时若 `hostLocale` 以 `en` 开头返回 `'en-US'`，其余默认 `'zh-CN'`）、`createI18n(locale)`（返回 `{ locale, t(key, vars) }`，支持 `{$var}` 插值，缺键回退 `zh-CN` 再回退 `key`）；
       - 在 `tests/phase6-extensions.test.mjs` 中编写断言校验 `addon/locale/zh-CN/lexibridge.ftl` 与 `addon/locale/en-US/lexibridge.ftl` 磁盘文件与 `src/i18n-catalog.js` **完全一致且双语键集 100% 对齐**！
     - `addon/prefs.js` 新增 `pref("extensions.zotero.localMDXClick.uiLanguage", "auto");`，`src/settings-backup.js` 将 `'uiLanguage'` 加入 `SETTING_KEYS`（枚举 `['auto', 'zh-CN', 'en-US']`，Backup v1 可选键）。

---

## 2. Stage 6B（agy CLI）：AI 配置 UI、双语界面接入与预览页同步

> **前置条件**：在 Stage 6A 推送之后执行（`git pull --ff-only origin dev/v1.3.2-roadmap`）。

### Task 6.4：设置页 BYOK / Ollama 面板、语言切换 UI、弹窗双语与预览同步
- **目标文件**：`src/preferences-panel.js`、`src/preferences-appearance.js`、`src/render.js`、`src/query-controls.js`、`src/popup-controller.js`、`src/reader-session.js`、`examples/interface-preview.js`、`tests/phase6-ui.test.mjs`（新）
- **具体要求**：
  1. **设置页新增「AI 语境释义（BYOK / Ollama）」配置区与「界面语言」控件（`src/preferences-panel.js` + `src/preferences-appearance.js`）**：
     - 在「阅读外观与发音」区域新增「界面语言」（`uiLanguage` select：`auto` = `跟随 Zotero（默认）` / `zh-CN` = `简体中文` / `en-US` = `English`）；
     - 新增折叠或独立区域「AI 语境释义（BYOK / Ollama）」：
       - **接口地址**（`aiEndpoint` text/url 输入框，占位符 `http://127.0.0.1:11434/v1/chat/completions`，校验失败时在状态区显示友好提示而不写入非法地址）；
       - **模型名称**（`aiModel` text 输入框，占位符如 `qwen2.5:7b / gpt-4o-mini / deepseek-chat`）；
       - **快捷预设按钮**：「填入本地 Ollama」（自动写入 `http://127.0.0.1:11434/v1/chat/completions` 并聚焦模型框）；
       - **API 密钥（仅本机保存）**：`input[type="password"][data-ai-api-key]` + 「保存密钥」/「清除密钥」按钮（通过 `getSecret?.('aiApiKey')` / `setSecret?.('aiApiKey', value)` 独立读写，明确显示隐私提示“API 密钥仅保存在本机 Zotero 偏好中，绝不写入设置备份文件”；本地 Ollama 可留空）。
  2. **接入 `src/i18n.js` 双语界面**：
     - 在 `createCard`（`src/render.js`）、`queryControls`（`src/query-controls.js`）、`popup-controller.js`、`reader-session.js`、`preferences-panel.js` 支持可选 `i18n`（默认 `createI18n('zh-CN')`）：
       - 默认 `'zh-CN'` 下所有按钮文字、`aria-label`、占位符、标题与状态文案与现状 **100% 一致**（确保既有单测与 `tests/zotero-integration.js` 零破坏！）；
       - 切换 `uiLanguage = 'en-US'` 时，弹窗顶栏（`LexiBridge`, `Back`, `Forward`, `Pin`, `Close`）、搜索框占位符/提交/浏览词目、底部收藏/笔记/发音/重播、来源状态与设置页增强区均切换为流畅英文！
     - **严禁破坏 `scripts/prepare-zotero-verification.mjs:63-67` 的 5 处注入锚点**！
  3. **同步更新 `examples/interface-preview.js` 与新增 `tests/phase6-ui.test.mjs`**：
     - 在 `examples/interface-preview.js` 展示 AI 配置面板、本地 Ollama 快捷按钮、密钥隔离提示与 `uiLanguage` 实时切换（严禁传递引入 `speex.js`）；
     - 新增 `tests/phase6-ui.test.mjs`，覆盖：
       - 设置页 AI 配置区（`aiEndpoint`、`aiModel`、本地 Ollama 预设按钮、`aiApiKey` 密码输入/保存/清除且绝不进入 `set()` 普通设置回调）；
       - `uiLanguage` 切换为 `'en-US'` 时弹窗与设置页主要文案正确切换英文，切回 `'zh-CN'` 保持原中文；
       - `examples/interface-preview.js` esbuild 零 `speex`/`.wasm` 检查。

---

## 3. 验收门禁（Stage 6A 与 Stage 6B 各自提交前均需全绿）

```bash
npm test
npm run build
npm run build:site
npm run pack:source
git diff --check
```

验收检查项：
- `npm test` 全部通过（0 fail）；
- `npm run build` 成功产出 `dist/lexibridge-1.3.1.xpi`，且：
  1. `addon/content/speex-decoder.wasm` 独立存在于 XPI 中；
  2. `addon/content/plugin.js` **体积明显缩小且不含内联 WASM 二进制**；
  3. `scripts/prepare-zotero-verification.mjs:63-67` 的 5 处锚点在 `addon/content/plugin.js` 中全部命中；
- `npm run build:site` 成功编译无错误（验证后还原 `docs/assets/showcase.js*` 与 `docs/interface-preview.html`）；
- `npm run pack:source` 成功且源码 zip 不包含 `addon/content/speex-decoder.wasm` 或 `docs/tasks/`；
- 严禁修改版本号（保持 `1.3.1`）、严禁修改 `updates.json`、严禁推送 `main`；
- 推送至 `origin/dev/v1.3.2-roadmap` 后回复审核端 `"Phase 6 已推送，请审核"`。
