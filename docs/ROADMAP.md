# LexiBridge · 词译桥（`zotero-lexibridge`）改进路线与审核协作规范

> **状态**：已确认批准（2026-11-27）
> **开发分支**：`dev/v1.3.2-roadmap`（基于 `main@e5a7645` + 已验证的 `google-cooldown-fix` 基线）
> **协作模式**：执行端拉取分支并按阶段执行实现与验证，推送回开发分支；架构/审核端拉取 diff 进行代码与反模式审核，审核通过后再签发下一阶段执行指令（`docs/tasks/PHASE<N>_EXECUTION_BRIEF.md`）。

## 已确认的产品与范围决策

1. **WIP 衔接**：本地已验证的 `google-cooldown-fix` 直接并入 **Phase 1（`v1.3.2-a`）**，作为共享 `online-http.js` 与缺陷修复的起点。
2. **Phase 4 契约演进（已批准）**：
   - 将在线翻译长度上限与本地词典解耦，放宽至 **1200 字符**，并增加**词/句智能分流**；
   - 放宽标题栏拖拽热区，允许按住标题文字 `词译桥` 拖动（同步更新 `docs/QUERY_SOURCE_CONTRACT.md`、`tests/popup-position.test.mjs` 与 `scripts/prepare-zotero-verification.mjs`）。
3. **Phase 6 轨道优先级（已确认推荐顺序）**：
   - **前置兼容小修**（可在 `v1.4.0` 发布前顺手核验）：确认兼容后将 `strict_max_version` 从 `"10.0.*"` 放宽为 `"10.*"`，防止 Zotero 小版本升级导致插件被禁用；
   - **Track A（最高学术差异化）**：可选 BYOK / 本地 Ollama 学术语境释义（默认关闭，密钥绝不写入明文备份）；
   - **Track B（阅读面扩展）**：EPUB / 网页快照阅读器支持（先过隔离 Zotero 10 实测门禁）；
   - **Track C（体积与国际化）**：Speex WASM 独立资产按需加载 + Fluent（`.ftl`）国际化。

---

## 执行端 ↔ 审核端协作协议

### 执行端每阶段必须遵守的流程
1. 从 `origin/dev/v1.3.2-roadmap` 拉取最新代码，读取当前阶段的 `docs/tasks/PHASE<N>_EXECUTION_BRIEF.md` 及本文件 `Phase 0` 约束。
2. 严格按 TDD（先写失败单测 → 实现 → 全部转绿）开发，**不得越界修改未在当前 Phase Brief 授权的契约、版本号或 `updates.json`**。
3. 执行完当前 Phase 全部验收命令（至少 `npm test`、`npm run build`、`npm run build:site`、`git diff --check`，如含性能项则附基准输出），确认全绿。
4. 在 `dev/v1.3.2-roadmap` 提交清晰 commit 并推送到 `origin/dev/v1.3.2-roadmap`（**严禁推送或强推 `main`**）。
5. 输出标准交付摘要给审核端：变更文件列表、新增/修改导出符号、精确测试命令与通过数、任何契约/限制说明。

### 审核端每阶段审核门禁
1. 拉取 `origin/dev/v1.3.2-roadmap`，逐行审阅 `git diff`。
2. 核对 Phase 0 红线（安全隔离、无自动重试、浏览器安全边界、跨 compartment 守则、诊断零高度规则、Backup v1 兼容）。
3. 独立复跑测试与构建确认无回归；如发现阻塞问题，签发定向修复清单；审核通过则签发下一阶段 `docs/tasks/PHASE<N+1>_EXECUTION_BRIEF.md` 并推送。

---

## Phase 0：已验证 API 白名单与不可违背约束（全局红线）

### 0.1 已验证允许使用的 Zotero 10 / Gecko 宿主 API

| 类别 | 已验证 API / 签名 / 选项 | 实证位置 |
| --- | --- | --- |
| **Bootstrap 作用域** | `pluginScope = { Zotero, Services, ChromeUtils, Cc, Ci, Cu, IOUtils, TextDecoder, TextEncoder, WebAssembly, setInterval, clearInterval, setTimeout, clearTimeout }`；挂载 `Zotero.LocalDictionary` 与兼容别名 `Zotero.LocalMDXClick` | `addon/bootstrap.js:4-20` |
| **匿名 HTTP 请求** | `Zotero.HTTP.request(method, url, { body?, headers?, responseType: 'text', timeout, errorDelayMax: 0, noRetryOnThrottle: true, logBodyLength: 0, anon: true, requestObserver(xhr) })` | `src/google-translate.js:62-108`, `src/edge-translate.js:40-75`, `src/youdao-translate.js:38-74` |
| **Reader / PDF 桥接** | `Zotero.Reader.{registerEventListener('renderToolbar', fn, pluginID), unregisterEventListener, _readers}`；`reader._internalReader.{_primaryView, _secondaryView, _annotationManager._readOnly}`；`Cu.unwaiveXrays(view._iframeWindow)`；`PDFViewerApplication.pdfViewer`；`view._pdfPages[i].chars`；`view._selectionRanges`；`view._onSetSelectionPopup`；`view._onAddAnnotation(Cu.cloneInto(data, readerWindow), false)` | `src/reader-adapter.js:12-44`, `src/word-at-point.js:67-143`, `src/selection-menu.js:9-67`, `src/selection-query.js:45-84` |
| **条目、笔记与工具** | `Zotero.Items.get(id)`、`new Zotero.Item('note')`（`libraryID`, `parentID`, `setNote`, `saveTx`）、`Zotero.Libraries.get(id)`、`Zotero.Groups?.getGroupIDFromLibraryID?.(id)`、`Zotero.Utilities.Internal.copyTextToClipboard`、`Zotero.getMainWindow()`、`Zotero.logError` | `src/vocabulary.js:63-72`, `src/reader-adapter.js:22-44`, `src/main.js:512` |
| **偏好与设置页** | `Zotero.Prefs.{get, set, registerObserver, unregisterObserver}`（`localMDXClick.*`）；`Zotero.PreferencePanes.register` | `src/main.js:687-717`, `addon/prefs.js:1-22`, `addon/content/preferences.xhtml:1-60` |
| **文件 I/O 与选择器** | `IOUtils.{stat, getChildren, read, readUTF8, writeUTF8}`；`ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs')`；`Services.prompt.alert` | `src/main.js:132-146, 257-315` |

### 0.2 未验证宿主 API（必须先在隔离 Zotero 10 实测通过后再使用）
- `view._onAddAnnotation` 写入非空 `comment` 持久化；
- `parent.getNotes()` / `note.getNote()` 更新已有子笔记；
- `Zotero.DataDirectory.dir` 运行时存储、`PathUtils`（尚未注入 `addon/bootstrap.js:7`）、`IOUtils.{makeDirectory, exists, remove, move}` 及 `{ tmpPath }` 原子写；
- 非 PDF 阅读器（`reader.type === 'epub' | 'snapshot'`）；
- 自定义 HTTP 鉴权头、`fetch` / `AbortController`；
- `Zotero.Reader.registerEventListener` 除 `'renderToolbar'` 外的其他事件、`Zotero.PreferencePanes.unregister`。

### 0.3 必须保持纯浏览器兼容的模块与隐藏耦合
- **浏览器安全模块（严禁顶层或浏览器路径引用 `Zotero`/`IOUtils`/`ChromeUtils`/`Services`/`Cu`）**：
  `mdx.js`, `block-filter.js`, `vendor/lzo1x.ts`, `vendor/ripemd128.ts`, `resources.js`, `native-render.js`, `speex.js`, `render.js`, `appearance.js`, `ui-theme.js`, `popup-position.js`, `selection-query.js`, `selection-menu.js`, `appearance-settings.js`, `query-controls.js`, `online-engine-catalog.js`, `preferences-panel.js`, `preferences-appearance.js`, `source-settings.js`。
- **3 处隐藏耦合**：
  1. `scripts/build-interface-preview.mjs:12-13` 编译 `examples/interface-preview.js` **没有 `.wasm` loader**，不可传递引入 `speex.js`；且它直接解析 `addon/content/preferences.xhtml`。
  2. `tests/fixtures.mjs:8-27` 固定导出 9 个模块符号，被测试、基准脚本、网页展示页和 Zotero 验证脚本共用。
  3. `scripts/prepare-zotero-verification.mjs:62-71` 用精确子串 `.replace(...)` 向打包后的 `addon/content/plugin.js` 注入追踪钩子（如 `const origin = down;`、`if (disposed || drag || event.target !== header2`）。改动对应行必须同步更新该脚本。

### 0.4 全局反模式红线
- 词典 HTML/CSS 绝不执行 JS、绝不发起外联请求；原生排版始终运行在 `sandbox="allow-same-origin"` + `NATIVE_CSP` 的 `srcdoc` iframe 内；`<audio>` 创建在阅读器父文档。
- 在线来源默认关闭；禁用自动重试、域名轮换、UA 伪装、静默跨引擎回退；错误文案脱敏；不做磁盘词典索引持久化缓存。
- 传入阅读器对象必须 `Cu.cloneInto(data, readerWindow)`；`IOUtils.read` 不可用 `instanceof Uint8Array`；遍历缓存 DOM 集合须逐项 `try/catch` 防 `can't access dead object`。
- `ready`/`idle`/`queued`/`running`/`cancelled` 状态下诊断区必须 `hidden` 且保持 0 布局高度；Backup Format v1 保持向后兼容；隔离 profile 验证绝不触碰用户常规 Zotero 数据目录。

---

## 分阶段演进总览

| 阶段 | 目标里程碑 | 核心范围 | 执行简报 |
| --- | --- | --- | --- |
| **Phase 1** | `v1.3.2-a` | 承接 `google-cooldown-fix`，抽离 `src/online-http.js` 统一 4 引擎缓存/指数退避，新增单来源手动重试按钮，修复 `preferencePanels` 泄漏与联合查询发音竞态，清理设置页重复排序区 | `docs/tasks/PHASE1_EXECUTION_BRIEF.md`（**已审核通过 `dceda42`**） |
| **Phase 2** | `v1.3.2-b` | Phase 1 审阅微调（MyMemory/Youdao），补强学术英语词形还原（所有格/复合词/比较级/副词/学术复数/不规则动词），单击 PDF 跨行连字符拼接，MDX `<StyleSheet>` 反引号宏展开，Damerau-Levenshtein + Edit-1 拼写建议 | `docs/tasks/PHASE2_EXECUTION_BRIEF.md`（**已审核通过 `55821c2`**） |
| **Phase 3** | `v1.4.0-a` | Phase 2 审阅微调（`expandStyleSheet` 单反引号边界），多分卷 MDD 两阶段查找 + 预计算块边界，CSS AST 模板缓存 + 同窗口有界静态 Blob URL 池，大 MDX 纯内存按需块索引 + DSL 字节偏移按需读取，扩展性能基准脚本 | `docs/tasks/PHASE3_EXECUTION_BRIEF.md`（**已审核通过 `6a8866a`**） |
| **Phase 4** | `v1.4.0-b` | Phase 3 审阅微调（`StripKey` 懒索引快路径），拆分 `src/main.js`（`popup-controller` / `reader-session` / `preferences-controller`），紧凑弹窗 Chrome、来源胶囊栏与 `fallback` 折叠，放宽标题栏拖拽热区 + 边角缩放 + 双击链式查词 + 保色深色模式 + 自动朗读，在线翻译放宽至 1200 字符 + 词/句智能分流 + 多目标语言 | `docs/tasks/PHASE4_EXECUTION_BRIEF.md`（**已审核通过 `19bd825`**） |
| **Phase 5** | `v1.4.0-c` | Phase 4 审阅微调（修复深色滤镜底色反相）+ 隔离 Zotero 10 宿主探针（待 Phase 7 实机复核）+ 高亮附释义/译文评论、按文献合并生词笔记、生词本迁出 `prefs.js` 至数据目录独立文件 + 搜索过滤 | `docs/tasks/PHASE5_EXECUTION_BRIEF.md`（**已审核通过 `dc1a3af`**） |
| **Phase 6** | `v1.5.0` | 前置兼容放宽 `strict_max_version: "10.*"`；Track A：BYOK / 本地 Ollama 语境释义；Track B：EPUB / Snapshot 支持；Track C：Speex WASM 独立资产按需加载 + Fluent `.ftl` 中/英国际化 | `docs/tasks/PHASE6_EXECUTION_BRIEF.md`（**已审核通过 `1f2fdba`**） |
| **Phase 7** | `v1.5.0` 发布门禁 | Phase 6 审核微调（AI 密钥解绑提示、`uiLanguage` 全链路热同步）、全仓安全静态巡检、升版 `1.5.0` 与文档/站点/基准归档、隔离 Zotero 10 实机全量验收、先发 Release 再更新 `updates.json` | `docs/tasks/PHASE7_EXECUTION_BRIEF.md`（**已审核通过 `4fcee87`，可进入 `main` 合并与发版**） |
