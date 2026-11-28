# Phase 5（`v1.4.0-c`）执行简报：Zotero 学术写作闭环（批注评论、按文献合并笔记与文件化生词本）

> **适用分支**：`dev/v1.3.2-roadmap`（基于已审核通过的 Phase 4 基线 `19bd825`）
> **前置必读**：`docs/ROADMAP.md`（尤其是 **Phase 0.2 未验证宿主 API 门禁**、浏览器安全模块边界与全局反模式红线）
> **目标范围**：Phase 4 审阅微调（修复深色模式 `html` 背景被自身 `invert(.92)` 反相成浅灰的视觉缺陷）+ **Phase 5.0 隔离 Zotero 10 宿主 API 实测门禁** + 高亮/下划线附释义评论 + 按文献合并生词子笔记 + 生词本迁出 `prefs.js` 至数据目录独立文件（含原子写与无损迁移）+ 设置页生词搜索过滤。

---

## 0. 双 CLI 协作顺序与安全红线

沿用零冲突接力模式：**Stage 5A（Codex CLI 先行）→ Stage 5B（agy CLI 接力）**，均推送到 `origin/dev/v1.3.2-roadmap`：

| 阶段 | 执行工具 | 负责任务 | 核心修改文件 |
| --- | --- | --- | --- |
| **Stage 5A** | **Codex CLI** | Task 5.0（深色模式反相底色修复）、Task 5.1（`bootstrap.js` 注入 `PathUtils` + 隔离 Zotero 10 宿主 API 探针）、Task 5.2（`saveSelectionAnnotation` `comment` 支持 + 摘要构造 + Backup v1）、Task 5.3（按文献合并生词笔记）、Task 5.4A（数据目录独立文件生词本 + 原子写 + `prefs.js` 平滑迁移） | `src/appearance-settings.js`, `src/native-render.js`, `addon/bootstrap.js`, `addon/prefs.js`, `src/settings-backup.js`, `src/selection-menu.js`, `src/vocabulary.js`, `src/vocabulary-file-store.js`（新）, `src/popup-controller.js`, `src/main.js`, `src/preferences-controller.js`, `tests/zotero-integration.js`, `tests/phase4-ui.test.mjs`, `tests/phase5-workflow.test.mjs`（新） |
| **Stage 5B** | **agy CLI** | Task 5.4B（`.selection-tools` “附带释义”开关 UI、`preferences-panel.js` 生词搜索与文献过滤 + 笔记合并/附带释义设置控件、`examples/interface-preview.js` 同步与 UI 单测） | `src/selection-menu.js`（仅 `renderSelectionTools` UI）, `src/appearance.js`, `src/preferences-panel.js`, `src/preferences-appearance.js`, `examples/interface-preview.js`, `tests/phase5-ui.test.mjs`（新） |

### 严禁违背的红线
1. **跨 compartment 克隆守则**：传入 Zotero 阅读器 `view._onAddAnnotation` 的完整数据对象（含新增 `comment` 字段）**必须**先通过 `Cu.cloneInto(data, readerWindow)` 克隆；`IOUtils.read` 返回值仍不可依赖 `instanceof Uint8Array`。
2. **绝不触碰用户真实 Zotero 数据目录**：任何 Zotero 实测只能使用 `scripts/prepare-zotero-verification.mjs <全新临时目录>` 创建的隔离 profile 与数据目录；如果执行端没有安装 Zotero 10，**严禁伪造实测通过结论**，必须在交付摘要明确标注 `"zoteroHostSpike": "pending_local_zotero_machine"`，同时所有新宿主路径必须做好防御性能力检测与优雅回退。
3. **纯浏览器安全边界**：`src/selection-menu.js`、`src/appearance.js`、`src/appearance-settings.js`、`src/preferences-panel.js`、`src/native-render.js` 均不得引入 Zotero/IOUtils/PathUtils/Node API；`examples/interface-preview.js` 仍严禁传递引入 `speex.js`。
4. **Backup Format v1 向后兼容**：`version` 保持 `1`，新增偏好键全部可选，旧备份导入不得覆盖未包含的设置，也不得丢失生词记录。
5. **严禁修改版本号、`updates.json`、E2E 5 处注入锚点，严禁推送 `main`**。

---

## 1. Stage 5A（Codex CLI）：缺陷修复、宿主门禁与核心数据链路

### Task 5.0：修复保色深色模式下 `html` 背景被自身 `invert(.92)` 反相成浅灰（Phase 4 审阅缺陷修复）
- **目标文件**：`src/appearance-settings.js`、`src/native-render.js`、`tests/phase4-ui.test.mjs`
- **问题根因**：
  Phase 4 在 `src/appearance-settings.js:18` 写入：
  `html{color-scheme:dark;background:#1c2128!important;filter:invert(.92) hue-rotate(180deg)}`
  CSS `filter` 作用在 `<html>` 时会同时反相 `<html>` 自身的 `background`：`#1c2128`（RGB `28,33,40`）经 `invert(.92) hue-rotate(180deg)` 后会变成明亮浅灰 **`#c9cfd3`（RGB `201,207,211`）**！此外 `src/native-render.js:584` 的 `iframe.style.cssText` 固定 `background:white;`，在深色模式下加载瞬间或短词条底部会闪白。
- **具体要求**：
  1. 将 `src/appearance-settings.js:18` 的 `html` 滤镜前底色改为冷浅灰 `#eef1f5!important` 并加上 `min-height:100%`（经 `invert(.92) hue-rotate(180deg)` 反相后精确落于深石板色 `#1b2026`，与深色卡片底色融为一体）：
     ```js
     if (appearance.theme === 'dark') css += 'html{color-scheme:dark;min-height:100%;background:#eef1f5!important;filter:invert(.92) hue-rotate(180deg)}img,video,canvas,picture{filter:invert(1) hue-rotate(180deg)}';
     ```
  2. 在 `src/native-render.js:584` 中，根据 `appearance?.theme === 'dark'` 将 `iframe.style.cssText` 的初始背景设为 `#1c2128`（非深色维持 `white`），消除深色模式加载闪白。
  3. 在 `tests/phase4-ui.test.mjs` 的 Task 4.4 深色模式测试中补充断言：确认 `html` 滤镜规则不再使用暗色 `#1c2128` 底色（应为 `#eef1f5` + `min-height:100%`），保留 `color-scheme:dark` 与媒体二次反相断言。

---

### Task 5.1：Phase 5.0 隔离 Zotero 10 宿主 API 门禁与 `bootstrap.js` 注入
- **目标文件**：`addon/bootstrap.js`、`tests/zotero-integration.js`
- **具体要求**：
  1. 在 `addon/bootstrap.js:7` 的 `pluginScope` 中安全注入 `PathUtils`（兼容测试环境：`PathUtils: typeof PathUtils !== 'undefined' ? PathUtils : undefined`），保持原有全部全局绑定不变。
  2. 在 `tests/zotero-integration.js` 中新增 3 项隔离 Zotero 10 实测验证步骤（确保现有验证步骤不被破坏）：
     - **Probe A（`annotation.comment` 持久化）**：调用插件批注保存路径写入带非空 `comment` 的高亮批注，在 `reader.close()` + `Zotero.Reader.open(item.id)` 重开后断言 `reader._internalReader._state.annotations` 中对应批注的 `comment` 完整持久化。
     - **Probe B（按文献合并生词子笔记）**：连续两次调用合并写笔记（两不同词 + 一次重复词更新），断言 `parent.getNotes()` 只新增 **1** 条子笔记、`note.getNote()` 同时包含两个词条且重复词无重复段落。
     - **Probe C（数据目录独立文件生词本）**：断言 `Zotero.DataDirectory.dir`、`PathUtils.join`、`IOUtils.{makeDirectory, exists, writeUTF8({ tmpPath }), readUTF8}` 可正确读写 `<dataDir>/lexibridge/vocabulary.json`，且旧 `localMDXClick.vocabulary` 偏好在迁移完成后已清空为 `'[]'`。
  3. **实机执行规则**：检查执行机是否存在 Zotero 10 可执行文件；若存在，用 `scripts/prepare-zotero-verification.mjs <独立临时目录>` 跑完隔离实测并将摘要写入 `docs/verification/phase5-host-spike.json`；若执行机未安装 Zotero，**如实声明未在本地执行 Zotero 实机门禁**（留待有 Zotero 10 的机器执行），绝不虚报。

---

### Task 5.2：高亮 / 下划线附带释义或译文评论（`annotation.comment`）
- **目标文件**：`src/selection-menu.js`、`src/popup-controller.js`、`addon/prefs.js`、`src/settings-backup.js`
- **具体要求**：
  1. **扩展 `saveSelectionAnnotation`（`src/selection-menu.js`）**：
     - 签名：`saveSelectionAnnotation({ view, readerWindow, Cu, annotation, type, color, comment = '', readOnly = false })`（完全兼容旧调用，未传 `comment` 时不新增 `data.comment` 字段，确保 `tests/regressions.test.mjs:192-200` 零改动通过）。
     - 当传入非空 `comment` 时：规范化为纯文本、移除 `\0`、折叠多余空白、裁剪至 `<= 2000` 字符，在 `Cu.cloneInto(data, readerWindow)` **之前**写入 `data.comment = normalized`。
  2. **新增纯函数 `annotationCommentFromPopup(query, snapshots)`（导出自 `src/selection-menu.js` 或 `src/vocabulary.js`，浏览器安全）**：
     - 优先取首个命中的本地释义（用 `plainDefinition` 提取纯文本，格式化为 `词目：精简释义`），若无本地释义则取首个命中的在线译文（格式化为 `来源名：译文`），总长度上限 `600` 字符、无 HTML 标签与 NUL；无结果时返回 `''`。
  3. **接线与偏好（`src/popup-controller.js` + `addon/prefs.js` + `src/settings-backup.js`）**：
     - `addon/prefs.js` 新增：`pref("extensions.zotero.localMDXClick.annotationIncludeComment", false);`
     - `src/settings-backup.js` 将 `'annotationIncludeComment'`（`boolean`）加入 `SETTING_KEYS`（Backup v1 可选键）。
     - `src/popup-controller.js` 向 `renderSelectionTools` 传入 `attachComment: getPref('annotationIncludeComment') === true` 与 `setAttachComment: value => setPref('annotationIncludeComment', !!value)`，在 `add(type, color, options)` 回调中：当 `options?.attachComment` 为真时计算 `comment = annotationCommentFromPopup(query, snapshots)` 并传给 `saveSelectionAnnotation`（为 Stage 5B 的 UI 复选框铺好回调契约；即使不勾选也能正常保存纯批注）。

---

### Task 5.3：按文献合并生词子笔记
- **目标文件**：`src/vocabulary.js`、`src/popup-controller.js`、`addon/prefs.js`、`src/settings-backup.js`
- **具体要求**：
  1. **新增偏好与 Backup v1 校验**：
     - `addon/prefs.js` 新增：`pref("extensions.zotero.localMDXClick.noteMergeMode", "merge");`
     - `src/settings-backup.js` 将 `'noteMergeMode'` 加入 `SETTING_KEYS`，枚举 `['merge', 'separate']`。
  2. **合并笔记 HTML 构造与幂等更新（`src/vocabulary.js`）**：
     - 导出 `mergeVocabularyNoteHTML(existingHTML, row)`（纯函数，易于单测）：
       - 识别 LexiBridge 生词本笔记的双重稳定标记：`data-lexibridge-vocab-note="1"` **或** 首部 `<h1>词译桥生词本</h1>`（防止 Zotero ProseMirror 编辑器在用户手动编辑后剥离自定义 `data-*` 属性导致下次无法识别！）；
       - 为每个词条生成转义安全的条目片段（包含词目、命中词、释义、例句上下文、页码与 `zotero://open-pdf/...` 回跳链接）；
       - 合并规则：若已有笔记中已存在同一规范化词目+页码（可通过稳定的 `<h2>...</h2>` 或 `data-lexibridge-entry` 识别）的词条段，则**原地替换更新**（不产生重复段落）；否则将新词条段插入/追加至生词本区块内，**完整保留用户在笔记中手工补充的其他内容**；所有动态文本均经 `escapeHTML` 处理，严禁出现未转义 `<script>` / `javascript:`。
     - 升级 `saveVocabularyNote(Zotero, row, { merge = true } = {})`：
       - 保持全部既有文献身份校验（`attachment.key`、`libraryID`）与只读保护（`library.editable`、`attachment.isEditable?.() === false`），确保 `tests/features.test.mjs:117-128` 100% 兼容通过；
       - 当 `merge === true` 且 `attachment.parentItemID` 存在时：查找 `const parent = Zotero.Items.get(attachment.parentItemID)`；若 `typeof parent?.getNotes === 'function'`，遍历 `parent.getNotes()` 查找首个未删除（`!note.deleted`）且符合上述双重标记的既有生词笔记，用 `mergeVocabularyNoteHTML(note.getNote(), row)` 更新并 `await note.saveTx()`；
       - 若未找到既有合并笔记（或 `merge === false` 或独立附件无 `parentItemID` 或宿主无 `getNotes`）：新建 `new Zotero.Item('note')`（合并模式下附带 `<div data-lexibridge-vocab-note="1"><h1>词译桥生词本</h1>...</div>` 外壳，独立模式下保持原 `vocabularyNote(row)`），调用 `note.saveTx()`。
  3. 在 `src/popup-controller.js` 的 `onNote` 中读取 `getPref('noteMergeMode') !== 'separate'` 传给 `saveVocabularyNote(Zotero, makeRecord(), { merge })`。

---

### Task 5.4A：生词本迁出 `prefs.js` 至独立文件存储 + 原子写 + 无损迁移
- **目标文件**：`src/vocabulary.js`、`src/vocabulary-file-store.js`（新）、`src/main.js`、`src/preferences-controller.js`、`src/settings-backup.js`
- **现状痛点**：
  生词本目前全部序列化进 `extensions.zotero.localMDXClick.vocabulary`（`prefs.js`），记录变多后会拖慢 Zotero 启动与偏好读写，且被 `1000` 条 / `2 MB` 偏好上限卡死。
- **具体要求**：
  1. **扩展 `validVocabulary(rows, { maxRows = 1000 } = {})`（`src/vocabulary.js`）**：
     - 保持默认 `maxRows = 1000`（保证 `tests/features.test.mjs:107` 及 Backup v1 默认行为兼容，或在文件存储中显式传入 `{ maxRows: 10000 }`）；文件存储允许最多 `10,000` 条、单文件 `<= 16 MiB`。
  2. **新增 `FileVocabularyStore`（`src/vocabulary-file-store.js`）**：
     - 存储路径：`PathUtils.join(dataDir, 'lexibridge', 'vocabulary.json')`（若 `PathUtils` 不可用则使用兼容正反斜杠的安全拼接）。
     - **内存缓存 + 同步 `list()` 契约**：保持 `list()`、`add()`、`remove()`、`save()` 与 `VocabularyStore` 接口一致（不破坏调用方同步读取 `vocabulary.list()`），内部维护校验后的内存数组，所有落盘写入经由串行写队列 `this._writeQueue` 异步执行：
       - 先 `IOUtils.makeDirectory(dir, { ignoreExisting: true })`；
       - 原子写入：`IOUtils.writeUTF8(filePath, payload, { tmpPath: filePath + '.tmp' })`（兼容仅 2 参数的测试 mock）；
       - 提供 `flush()` / `ready()` Promise 便于 `stop()`、导出、备份及单测等待落盘完成！
     - **启动一次性无损迁移 `init()`**：
       - 若文件已存在（`IOUtils.exists(filePath)`）则读取并校验；若文件损坏（JSON 解析或校验失败），抛出明确错误并保留原文件不覆盖；
       - 检查旧偏好 `legacyRead()`（`localMDXClick.vocabulary`）：若存在非空有效生词，按 `id` 合并进文件记录（保留较早 `createdAt`、以新数据优先不丢条），**仅在原子落盘成功后**才调用 `legacyClear()` 将 `localMDXClick.vocabulary` 清空为 `'[]'`！
       - 若迁移落盘失败，**绝不清空**旧偏好，确保零数据丢失。
  3. **宿主集成与双模式兼容（`src/main.js` + `src/preferences-controller.js`）**：
     - 当 `Zotero.DataDirectory?.dir` 非空且 `IOUtils?.writeUTF8` / `IOUtils?.readUTF8` / `IOUtils?.makeDirectory` 可用时，使用 `FileVocabularyStore` 并在 `start()` 阶段 `await vocabulary.init()`，在 `stop()` 阶段尽量 `flush()`；
     - 当运行环境未提供 `Zotero.DataDirectory?.dir`（如现有轻量 mock 单测 `tests/improvements.test.mjs:129`）时，自动回退为既有 pref-backed `VocabularyStore`，保证现有测试 100% 通过！
     - **Backup v1 导入导出贯通**：
       - `backupSettings`：从 `vocabulary.list()` 生成备份中的 `vocabulary` 字段（当文件存储条目 `> 1000` 或 `> 2 MB` 时：文件模式允许导出至备份 JSON 或在 `validateSettings` 中放宽备份 `vocabulary` 上限至 `10000` 条 / `16 MB` 同时保持 `version: 1` 格式不变！——**决策**：在 `src/settings-backup.js` 中对 `vocabulary` 字段允许最多 `10,000` 条且单字段 `<= 16 MiB`，导入备份后若处于文件模式则写入 `FileVocabularyStore` 并清空 `localMDXClick.vocabulary` 偏好，实现跨设备完整迁移且保持 Backup Format v1！）。
  4. **新增专项单测 `tests/phase5-workflow.test.mjs`**，全面覆盖：
     - `saveSelectionAnnotation` 带/不带 `comment`（含 `Cu.cloneInto`、长度裁剪、只读拦截）与 `annotationCommentFromPopup`（本地优先/在线回退/HTML 剥离）；
     - `mergeVocabularyNoteHTML` 与 `saveVocabularyNote`（新建合并笔记、二次追加第二词、重复词原地更新不重复、保留用户手写文本、ProseMirror 剥离 `data-*` 后仍凭 `<h1>词译桥生词本</h1>` 识别、只读拒绝、独立附件兜底、`noteMergeMode: 'separate'` 独立建笔记）；
     - `FileVocabularyStore`（原子写 `tmpPath`、串行写队列防并发乱序、`prefs.js` 一次性合并迁移且仅落盘后清空旧 pref、落盘失败保留旧 pref、损坏文件拒覆盖、`flush()`、Backup v1 导出导入完整往返）。

---

## 2. Stage 5B（agy CLI）：批注附释义开关、生词本搜索/过滤与预览同步

> **前置条件**：在 Stage 5A 推送之后执行（`git pull --ff-only origin dev/v1.3.2-roadmap`）。

### Task 5.4B：UI 控件、生词搜索/过滤与 `interface-preview.js` 同步
- **目标文件**：`src/selection-menu.js`（仅 `renderSelectionTools`）、`src/appearance.js`、`src/preferences-panel.js`、`src/preferences-appearance.js`、`examples/interface-preview.js`、`tests/phase5-ui.test.mjs`（新）
- **具体要求**：
  1. **`.selection-tools` 内新增紧凑“附带释义”开关（`src/selection-menu.js` + `src/appearance.js`）**：
     - 在 `renderSelectionTools(doc, target, { color, setColor, add, readOnly = false, onStatus, attachComment = false, setAttachComment })` 中：
       - 若传入 `setAttachComment`（或默认展示紧凑勾选框），在 `.annotation-actions` 旁渲染轻量 `<label class="annotation-comment-toggle"><input type="checkbox">附带释义</label>`（受 `readOnly` 禁用）；
       - 勾选变更时更新局部状态并调用 `setAttachComment?.(checked)`；点击“高亮选区”/“添加下划线”时调用 `add(type, selectedColor, { attachComment: includeComment })`（完全兼容仅接收前 2 参数的旧调用方与 `tests/zotero-integration.js`！）；
       - 确保点击复选框不会导致 PDF 选区提前塌缩（注意 `target.addEventListener('pointerdown', ...)` 若 `preventDefault()` 会阻止原生 checkbox 点击，需在 `pointerdown` 中允许 `event.target.closest?.('input,label')` 正常交互，或在 `click` 正确切换 checkbox 状态并写单测验证！）。
  2. **设置页生词本搜索/文献过滤与新增配置项（`src/preferences-panel.js` + `src/preferences-appearance.js`）**：
     - 在「查询与翻译」或「阅读外观与发音」区域新增 2 个设置控件并接入 `fields` 同步：
       - **写入文献笔记方式**（`noteMergeMode` select：`merge` = `按文献合并到同一生词笔记（推荐）`，`separate` = `每次新建独立笔记`）；
       - **高亮/下划线默认附带释义**（`annotationIncludeComment` select：`false` = `关闭（仅保存纯批注）`，`true` = `开启（将释义/译文写入批注评论）`，`boolean: true`）。
     - 在「生词记录」区域顶部新增实时搜索与筛选栏（`.vocabulary-filters`）：
       - 搜索框：`input[type="search"][data-vocab-search]`，占位符 `"搜索单词、释义或文献…"`，带 `aria-label`；
       - 文献下拉：`select[data-vocab-paper]`，首项 `"全部文献"`，动态列出当前生词涉及的去重文献标题；
       - 过滤匹配：`word`、`headwords`、`definition`、`context.title`、`context.sentence`（大小写不敏感子串匹配）与选中文献标题；改变条件时将 `offset` 归零，状态文案展示 `匹配 X / 共 Y 条`（无筛选时保持 `共 Y 条；显示 A-B 条`），无匹配时显示友好空提示，且翻页/删除记录后保持当前筛选条件不丢失！
  3. **同步更新 `examples/interface-preview.js`**：
     - 在预览数据中补充 3+ 条跨 2 篇文献的示例生词，展示设置页生词实时搜索/文献过滤、新增 2 项设置控件以及弹窗划选态的“附带释义”勾选框；
     - 严禁传递引入 `speex.js`；
  4. **新增 `tests/phase5-ui.test.mjs`**，覆盖：
     - `renderSelectionTools` 附带释义勾选框切换、只读禁用、`add(type, color, { attachComment })` 参数透传、不误阻塞复选框点击；
     - `mountEnhancements` 新增 `noteMergeMode` / `annotationIncludeComment` 控件读写与 `refresh()` 同步；
     - 生词本按关键词（词目/释义/例句/标题）与按文献标题过滤、分页重置、删除后保持筛选、清空恢复全部；
     - `examples/interface-preview.js` esbuild 零 `speex`/`.wasm` 依赖检查。

---

## 3. 验收门禁（Stage 5A 与 Stage 5B 各自提交前均需全绿）

```bash
npm test
npm run build
npm run build:site
git diff --check
```

- 核对 `addon/content/plugin.js` 中 `scripts/prepare-zotero-verification.mjs:63-67` 的 5 处注入锚点全部命中；
- `npm run build:site` 验证通过后还原 `docs/assets/showcase.js`、`docs/assets/showcase.js.map`、`docs/interface-preview.html`；
- 严禁修改版本号、`updates.json` 或推送 `main`；
- 如实汇报 **Phase 5.0 隔离 Zotero 10 实测状态**（若执行机有 Zotero 10 则附实测摘要，若无则明确注明 `pending_local_zotero_machine`）；
- 推送至 `origin/dev/v1.3.2-roadmap` 后回复审核端 `"Phase 5 已推送，请审核"`。
