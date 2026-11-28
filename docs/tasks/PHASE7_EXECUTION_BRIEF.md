# Phase 7（`v1.5.0` 发布门禁）执行简报：Phase 6 微调、安全巡检、版本与文档定稿、隔离 Zotero 10 实机全量验收与发布清单

> **适用分支**：`dev/v1.3.2-roadmap`（基于已审核通过的 Phase 6 基线 `1f2fdba`）
> **前置必读**：`docs/ROADMAP.md`（Phase 0 白名单、浏览器安全边界与全局反模式红线）、`docs/RELEASE_PLAN.md`（先发 Release 再改 `updates.json` 原则）
> **目标发布版本**：`1.5.0`（如用户有不同版本计划，可在执行 Task 7.2 前确认调整）
> **核心铁律**：
> 1. **在 `dev/v1.3.2-roadmap` 完成 Task 7.0–7.3 并通过最终审核之前，严禁修改 `updates.json`，严禁推送或合并 `main`**；
> 2. **严禁伪造实机 Zotero 10 验证结果**——Task 7.3 必须在装有真实 Zotero 10 的机器上用**全新空隔离目录**运行，绝不触碰用户日常 Zotero 数据目录。

---

## 0. 执行分工与顺序

Phase 7 涵盖最终打磨、静态巡检、文档/站点构建与实机隔离 E2E，推荐 **Codex CLI 主导全流程（Stage 7A：Task 7.0–7.2 + 本地构建）→ 实机隔离 Zotero 10 E2E（Stage 7B：Task 7.3，可在装有 Zotero 10 的机器上由 Codex 或人工执行）**：

| 阶段 | 负责内容 | 核心文件 |
| --- | --- | --- |
| **Task 7.0** | Phase 6 审核发现的 3 项小修（AI 密钥端点解绑状态提示、`uiLanguage` 全链路热同步、`createReaderSessions` 透传 `getPref`） | `src/main.js`, `src/preferences-controller.js`, `src/preferences-panel.js`, `tests/phase6-extensions.test.mjs`, `tests/phase6-ui.test.mjs` |
| **Task 7.1** | 全仓反模式与安全静态巡检（固化为 `tests/phase7-release-gate.test.mjs` 自动门禁） | `tests/phase7-release-gate.test.mjs`（新） |
| **Task 7.2** | 版本号升至 `1.5.0`、文档更新（`README.md`、`RELEASE_NOTES.md`、`docs/CHANGES.md`、`docs/UPGRADE_1.5.0.md`、`docs/SPEEX_AUDIO.md`）、提交最新 `build:site` 产物与 `docs/verification/query-performance.json` | `package.json`, `addon/manifest.json`, `README.md`, `RELEASE_NOTES.md`, `docs/CHANGES.md`, `docs/UPGRADE_1.5.0.md`（新）, `docs/SPEEX_AUDIO.md`, `docs/assets/showcase.js*`, `docs/lexibridge/index.html`, `docs/interface-preview.html`, `docs/verification/query-performance.json` |
| **Task 7.3** | 真实 Zotero 10 隔离 profile 全量 E2E 验收（覆盖 Phase 1–6 全部探针）并归档脱敏报告（如遇真实宿主差异先最小修复再复跑到 `ok: true`） | `docs/verification/zotero-integration-1.5.0.json`（新），如有宿主修复则附带最小代码改动与单测 |
| **Task 7.4** | **审核通过后由用户在 `main` 执行**：合并 `main` → 打 tag `v1.5.0` 并发布 GitHub Release → 在线核验 `.xpi` 下载链接与 SHA-256 → **最后更新 `updates.json`** | `updates.json`（仅在 Release 在线验证后于 `main` 提交） |

---

## 1. Task 7.0：Phase 6 审核微调（3 项细节闭环）

1. **AI API 密钥端点绑定态的清晰状态反馈（保留既有防备份劫持安全机制）**：
   - 背景：`src/main.js:28-43` 通过 `aiApiKeyEndpoint` 将 `aiApiKey` 绑定到保存密钥时的 `aiEndpoint`，防止导入备份替换 `aiEndpoint` 后泄露本机密钥（非常好的安全设计）。但如果用户先保存 API 密钥再手动修改 `aiEndpoint`（或点击「填入本地 Ollama」），`getAiConfig()` 会故意不发送旧密钥，但 `src/preferences-panel.js:249-257` 仍显示“已在本机保存 API 密钥”，容易让用户困惑。
   - 修改要求：
     - 在 `src/main.js` 中保留 `getSecret` / `setSecret` 向后兼容，新增 `getSecretState(key)`（对 `'aiApiKey'` 返回 `'none' | 'bound' | 'unbound'`：无非空密钥返回 `'none'`；有密钥且 `aiApiKeyEndpoint === getPref('aiEndpoint')` 返回 `'bound'`；有密钥但已与当前 `aiEndpoint` 解绑返回 `'unbound'`）；
     - 经 `src/preferences-controller.js` 透传 `getSecretState` 至 `mountEnhancements`；
     - 在 `src/preferences-panel.js` 中：`syncSecretState(active)` 优先读取 `getSecretState?.('aiApiKey')`（未传入时回退旧 `hasSavedSecret()` 逻辑），当状态为 `'unbound'` 时明确显示：
       - 中文：`当前状态：接口地址已变更，当前接口不会发送旧密钥，请重新保存或清除。`
       - 英文：`Status: Endpoint changed. The saved key will not be sent until you re-save or clear it.`
     - 在 `endpointInput` 成功写入新 `aiEndpoint` 与 `ollamaButton` 点击后均立即调用 `syncSecretState(active)`；
     - 补充单测覆盖 `'none'` → `'bound'` → 修改 `aiEndpoint` 后变 `'unbound'` → 重新保存变回 `'bound'`。
2. **`uiLanguage` 全链路即时同步**：
   - `src/preferences-controller.js:184` 向 `mountEnhancements` 透传 `hostLocale: Zotero?.locale`（确保 `uiLanguage = 'auto'` 在英文 Zotero 宿主下设置页自动显示英文）；
   - `src/main.js:282-289` 偏好观察器在 `key === 'uiLanguage'` 时调用 `updateUI()`（让已打开的阅读器工具栏与设置页同步切换语言）；
   - `src/main.js:118-132` 的 `fillSelect(select)` 按当前 `resolveUiLocale(getPref('uiLanguage'), Zotero?.locale)` 国际化来源后缀（`' · 实验性翻译'`/`' · 本地'`/`'请先启用查询来源'` ↔ `' · Experimental'`/`' · Local'`/`'Enable a query source first'`），并将当前 locale 拼入 `select.dataset.list` 缓存签名键，避免切语言后选项文字滞留；
   - `src/main.js:76-83` 向 `createReaderSessions` 透传 `getPref`（与 `createPopupController` 保持一致）；
   - 补充单测验证 `hostLocale: 'en-US'` + `uiLanguage: 'auto'` 生效，以及切换 `uiLanguage` 后 `fillSelect` 与工具栏刷新正确切换双语。

---

## 2. Task 7.1：全仓反模式与安全静态巡检（自动化门禁测试）

新增 `tests/phase7-release-gate.test.mjs`（随 `npm test` 自动运行），系统性校验 Phase 0 全部红线与发布不变量：

1. **安全与隐私红线校验**：
   - `SETTING_KEYS` 严禁包含 `'aiApiKey'` 或 `'aiApiKeyEndpoint'`；
   - 全部 5 个在线来源（`google`, `bing`, `youdao`, `mymemory`, `ai`）默认 `enabled === false`，且使用统一安全参数（`errorDelayMax: 0`、`noRetryOnThrottle: true`、`logBodyLength: 0`、`anon: true`），`ai-translate.js` 禁用重定向（`followRedirects: false`）并拒绝非环回 `http://` 与内嵌凭据；
   - `src/native-render.js` 保持 `sandbox="allow-same-origin"`、`NATIVE_CSP` 禁止脚本与外联；
   - `src/` 下不包含磁盘词典索引持久化缓存逻辑，且不出现未受控的 `eval(` / `new Function(` / 外部脚本加载。
2. **浏览器安全模块边界校验**：
   - 扫描 Phase 0.3 全部浏览器安全模块（含新增 `src/i18n.js`、`src/i18n-catalog.js`、`src/speex.js`、`src/online-engine-catalog.js`、`src/selection-query.js`、`src/render.js`、`src/query-controls.js`、`src/preferences-panel.js`、`src/preferences-appearance.js`、`src/appearance.js`、`src/appearance-settings.js`、`src/ui-theme.js`、`src/popup-position.js`、`src/source-settings.js`、`src/native-render.js`、`src/mdx.js`、`src/block-filter.js`、`src/resources.js`），确认不含 `Zotero.`、`IOUtils.`、`ChromeUtils.`、`Services.`、`Cu.` 或 `node:` 导入；
   - 确认 `addon/locale/zh-CN/lexibridge.ftl` 与 `addon/locale/en-US/lexibridge.ftl` 与 `src/i18n-catalog.js` 100% 字节一致且键集对齐。
3. **打包、版本与 E2E 锚点一致性校验**：
   - `package.json` 与 `addon/manifest.json` 的 `version` 完全一致；
   - `addon/manifest.json` 保持 `id === 'local-mdx-click@noahx.local'`、`strict_min_version === '10.0'`、`strict_max_version === '10.*'`、`update_url === 'https://raw.githubusercontent.com/Noahxie83/zotero-lexibridge/main/updates.json'`；
   - 当 `addon/content/plugin.js` 存在时（或在临时 esbuild 检查中），确认不含 base64 WASM 魔数 `AGFzbQ` 且包含 `scripts/prepare-zotero-verification.mjs` 全部 6 处动态注入锚点（5 处交互/拖拽锚点 + `async function pick(parent, title, extension, save = true) {`）。

---

## 3. Task 7.2：版本升至 `1.5.0`、文档更新、站点构建与基准归档

1. **版本号升级（暂不动 `updates.json`！）**：
   - `package.json`：`"version": "1.5.0"`；
   - `addon/manifest.json`：`"version": "1.5.0"`，同步更新 `description` 简洁涵盖本地词典（MDX/StarDict/DSL）、在线翻译、可选 BYOK/Ollama 语境释义、PDF/EPUB/网页快照阅读器与中英双语界面；
   - **严禁修改 `updates.json`**（留待 Task 7.4 Release 发布并在线验证后再改！）。
2. **更新文档（严守实事求是原则，不夸大未验收边界）**：
   - `RELEASE_NOTES.md`：在顶部新增 `# 1.5.0` 发布说明，清晰总结 Phases 1–6 全部用户可见改进：
     - **查询与翻译增强**：在线翻译长度放宽至 1200 字符并与本地词典解耦、词/句智能分流、7 种目标语言、单来源手动重试按钮、共享缓存与独立指数退避冷却；可选 BYOK / 本地 Ollama 学术语境释义（默认关闭，密钥仅本机保存且按接口地址绑定、绝不写入设置备份）；
     - **查词准确度与性能**：学术英语词形还原增强、单击 PDF 跨行连字符自动拼接、MDX `<StyleSheet>` 样式宏展开、Damerau-Levenshtein + Edit-1 拼写建议；大 MDX 纯内存懒加载索引、多分卷 MDD 二阶段查找、CSS AST 模板缓存与有界静态资源池、DSL 字节偏移流式读取；
     - **阅读体验与工作流**：紧凑弹窗 Chrome + 来源胶囊栏 + 跳过来源折叠、标题栏文字可拖动 + 边角缩放持久化、iframe 内双击链式查词、保色深色模式、查词自动朗读首选发音；高亮/下划线可选附带释义评论、按文献原地合并生词笔记、生词本自动迁出 `prefs.js` 至 `<dataDir>/lexibridge/vocabulary.json` 并支持关键词搜索与文献筛选；
     - **阅读面、体积与国际化**：兼容上限放宽至 `Zotero 10.*`；新增 EPUB 与网页快照（Snapshot）阅读器查词与划选支持；Speex WASM 剥离为独立按需加载资产（减小插件主脚本与展示页体积）；新增 Fluent `.ftl` 简体中文 / 英文双语界面切换；
     - **升级兼容与验证范围**：说明从 `1.3.x` 覆盖升级无缝保留配置并自动迁移旧生词记录，诚实记录真实 Zotero 10 版本号与已/未验收范围（待 Task 7.3 跑完填入真实结果）。
   - `docs/UPGRADE_1.5.0.md`（新，参照 `docs/UPGRADE_1.3.1.md`）：记录覆盖升级步骤、生词本文件迁移与回退说明、AI 密钥安全边界与验证清单；
   - `README.md`、`docs/CHANGES.md`、`docs/SPEEX_AUDIO.md`：同步 1.5.0 版本号、1200 字符上限、BYOK/Ollama 说明、EPUB/快照支持、Speex 独立 WASM 按需加载与双语支持说明。
3. **正式构建与归档**：
   ```bash
   npm test
   npm run build
   npm run build:site
   npm run pack:source
   node scripts/benchmark-query-sources.mjs
   ```
   - **本阶段保留并提交** `npm run build:site` 更新后的 `docs/assets/showcase.js`、`docs/assets/showcase.js.map`（如生成）、`docs/lexibridge/index.html`、`docs/interface-preview.html`，以及 `docs/verification/query-performance.json`；
   - **不提交 `dist/` 与 `addon/content/plugin.js` / `addon/content/speex-decoder.wasm`**（确认 `.gitignore` 正常忽略生成产物）；
   - 校验 `dist/lexibridge-1.5.0.xpi`、`dist/SHA256SUMS.txt`、`dist/lexibridge-source-1.5.0.zip`（确认源码 zip 无 `speex-decoder.wasm`、无 `docs/tasks/`、无词典样本）。

---

## 4. Task 7.3：真实 Zotero 10 隔离 Profile 全量 E2E 验收（发版前硬门禁）

> **安全硬要求**：必须传入一个**全新临时目录**给 `scripts/prepare-zotero-verification.mjs`，绝不指向或修改用户的常规 Zotero 数据目录或日常配置！

1. **准备全新隔离目录并生成验证包**（以 Windows PowerShell 为例，Linux/macOS 同理）：
   ```powershell
   $verDir = Join-Path $env:TEMP ("lexibridge-verify-1.5.0-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
   node scripts/prepare-zotero-verification.mjs $verDir --package=dist/lexibridge-1.5.0.xpi
   ```
   记录脚本输出的 JSON（包含 `profile`、`dataPath`、`reportPath`）。
2. **启动隔离 Zotero 10 执行全量自动验收**：
   ```powershell
   & "<path-to-zotero.exe>" -profile "<profile>" -no-remote -ZoteroDebugText
   ```
   等待验证脚本自动完成并退出（超时上限 120s），读取 `<reportPath>`。
3. **逐项核验 `<reportPath>`**：
   - `report.ok === true` 且无 `report.error` / `report.hostError`；
   - 必须全部通过以下关键步骤：
     - `isolated-profile`
     - `phase5-probe-c-file-vocabulary`（旧 `prefs.js` 生词迁移 + 原子写无 `.tmp`）
     - `stored-highlight`（含完整 `annotationComment`）& `stored-underline`（无 comment）
     - `combined-query`、诊断零高度（`height === 0`）、`entry-link-and-history`、`pinned-popup`、`vocabulary-and-note`、`preferences-controls`、`word-form`、`manual-query-and-spelling`、`theme-size-and-audio`、`mixed-format-query`、`four-trigger-combinations`、在线翻译 mock + 冷却 + 真取消、拖拽/缩放
     - `phase6-ai-offline-mock`（自定义 `Authorization` 头 + 纯文本防注入）
     - `phase6-ai-backup`（备份不含密钥 + 导入后新端点不收旧密钥）
     - `phase6-speex-lazy-asset`（点击前 `wasmLoads === 0`，点击后 `wasmLoads === 1` 并成功播放）
     - `phase6-epub-reader`（EPUB 单击 + 句上下文 + 划选 + 工具栏查词 + 无 PDF 链接）
     - `phase6-snapshot-reader`（Snapshot 单击 + 句上下文 + 划选 + 工具栏查词 + 无 PDF 链接）
     - `phase5-probe-b-merged-note`（单子笔记按词条合并更新，无重复条目）
     - `plugin-cleanup`（卸载/停用恢复 Zotero 原生划选菜单）
4. **若任一步骤在真实 Zotero 10 上失败**：
   - 保留失败 `report.json` 错误堆栈，分析真实宿主原因，做**最小定点修复**并补对应回归单测，然后重新运行 `npm test` → `npm run build` → `npm run build:site` → `npm run pack:source` → 用全新临时目录重跑隔离 Zotero 10，直至 `report.ok === true` 全绿！
5. **归档脱敏报告并回填发布说明**：
   - 将 `<reportPath>` 脱敏（将本机绝对路径如 `C:\Users\...` 替换为 `<isolated-dir>`，保留 `version`、`ok`、真实 `Zotero.version` 与全部 `steps`）保存至 `docs/verification/zotero-integration-1.5.0.json`；
   - 将真实的 Zotero 10 版本号、通过步数与实测时间回填至 `RELEASE_NOTES.md` 与 `docs/UPGRADE_1.5.0.md`；
   - 清理临时验证目录 `$verDir`。
6. **无 Zotero 10 环境时的诚实中止**：
   - 若当前执行机器未安装 Zotero 10，执行端在完成 Task 7.0–7.2 推送后，必须在交付摘要中**明确声明“Task 7.3 隔离 Zotero 10 E2E 尚未运行，需要装有 Zotero 10 的机器补跑”**，严禁伪造 `zotero-integration-1.5.0.json`！

---

## 5. 提交与验收门禁（推送至 `dev/v1.3.2-roadmap`）

```bash
npm test
npm run build
npm run build:site
npm run pack:source
git diff --check
```

确认清单：
- [ ] `npm test` 全部通过（含 `tests/phase7-release-gate.test.mjs`，0 fail）；
- [ ] `package.json` 与 `addon/manifest.json` 均为 `1.5.0`，`strict_max_version` 为 `"10.*"`；
- [ ] `updates.json` **尚未改动**，`main` 分支 **尚未改动**；
- [ ] `docs/assets/showcase.js*`、`docs/lexibridge/index.html`、`docs/interface-preview.html`、`docs/verification/query-performance.json` 已重新生成并提交；
- [ ] 隔离 Zotero 10 实机 E2E 已跑通并归档脱敏报告 `docs/verification/zotero-integration-1.5.0.json`（或明确标注待实机补跑）；
- [ ] 推送至 `origin/dev/v1.3.2-roadmap` 后回复审核端 `"Phase 7 已推送，请审核"`。

---

## 6. Task 7.4：最终发布清单（仅在 Phase 7 审核通过后由用户在 `main` 执行）

> ⚠️ **严格顺序，不可颠倒！**

1. **合并至 `main`**：
   - 确认 Phase 7 已通过最终审核且 `docs/verification/zotero-integration-1.5.0.json` 中 `ok === true`；
   - 将 `dev/v1.3.2-roadmap` 合并至 `main` 并推送 `origin/main`（确保 GitHub Actions 构建与测试全绿）。
2. **打标签并发布 GitHub Release `v1.5.0`**：
   - 在 `main` 最新提交上创建标签 `v1.5.0` 并推送；
   - 重新运行 `npm run build` 与 `npm run pack:source` 确认 `dist/lexibridge-1.5.0.xpi`、`dist/SHA256SUMS.txt`、`dist/lexibridge-source-1.5.0.zip` 与 `dist/lexibridge-demo-1.5.0.html`；
   - 在 GitHub Releases 创建正式 Release `v1.5.0`（正文取自 `RELEASE_NOTES.md` 的 1.5.0 章节），上传上述资产。
3. **在线验证安装包 URL 与 SHA-256**：
   - 下载 `https://github.com/Noahxie83/zotero-lexibridge/releases/download/v1.5.0/lexibridge-1.5.0.xpi`；
   - 计算下载文件的 SHA-256，确认与 `dist/SHA256SUMS.txt` 逐字符一致。
4. **最后更新 `updates.json`**：
   - 在 `main` 的 `updates.json` 顶部新增 `1.5.0` 条目：
     ```json
     {
       "version": "1.5.0",
       "update_link": "https://github.com/Noahxie83/zotero-lexibridge/releases/download/v1.5.0/lexibridge-1.5.0.xpi",
       "update_hash": "sha256:<实测验证后的64位小写hex>",
       "applications": {
         "zotero": {
           "strict_min_version": "10.0",
           "strict_max_version": "10.*"
         }
       }
     }
     ```
   - 提交并推送 `origin/main`，确认 `https://raw.githubusercontent.com/Noahxie83/zotero-lexibridge/main/updates.json` 可正常访问且 JSON 合法。
