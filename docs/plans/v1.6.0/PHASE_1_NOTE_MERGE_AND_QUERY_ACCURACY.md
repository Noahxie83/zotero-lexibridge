# Phase 1 计划书：合并笔记防覆盖、来源单次解析与终态进度计数

> **目标**：先落地 Codex 审查报告中最直接、高确定性的 2 项 Quick Wins（已复现数据覆盖缺陷 + 单来源 $O(N^2)$ 解析与进度误算），为后续大改动奠定干净基线。

---

## Stage 1A（后端 · Codex `gpt-6.2-sol` `max`）

### 任务目标
修复「同一父文献下不同附件、同页同词连续写入合并笔记时后者覆盖前者」的缺陷，同时兼容既有历史笔记并保证 Zotero 富文本编辑器保存往返后标识不丢失。

### 允许修改的文件范围
- `src/vocabulary.js`
- `tests/phase5-workflow.test.mjs`（以及必要时新增/补充 `tests/` 中的对应单测）

### 具体设计要求
1. **稳定条目身份匹配**：
   - `VocabularyStore.add` 生成的 `row.id` 已包含 `[libraryID, itemKey, pageIndex, normalizedWord]`，可稳定区分同父文献下的不同附件。
   - 在 `mergeVocabularyNoteHTML(existingHTML, row)` 写入条目时，需要以可经 Zotero 编辑器往返保留的方式关联条目身份：
     - 优先使用 `data-lexibridge-entry-id`（或兼容属性）标记条目标题/区块，同时考虑 Zotero ProseMirror/TinyMCE 编辑器在手动编辑保存后可能会剥离非标准 `data-*` 属性的情况：
     - 当 `data-*` 属性被剥离时，利用条目内已有的 `zotero://open-pdf/...` 原文链接（天然包含 `library` / `itemKey` / `page`，Zotero 编辑器会完整保留 `<a href="...">`）作为二级身份识别依据！
   - **匹配优先级**：
     1. 精确匹配同一稳定 `row.id`（通过条目属性或 `sourceURL` 解析出的附件+页码+词组合）→ 原地更新该条目释义段落，**保留用户在该 `<blockquote>` 中手动补充的额外段落**；
     2. 遇到既无标识属性又无 `sourceURL` 的旧版纯标题条目（仅靠 `<h2>单词 · 第 N 页</h2>`）：若目标附件与旧条目无法确证为同一附件（例如已存在带不同 `itemKey` 的同标题条目，或新条目带附件 `itemKey` 而旧条目无法确定归属且已有另一附件存在），采取保守策略避免误覆盖，**无歧义单旧条目仍支持平滑原地升级并补写稳定标识**；
     3. 确认属于不同附件（如附件 A 与附件 B 同页同词）→ **各自保留独立条目，绝不互相覆盖**，并在必要时保持清晰可读的原文链接/标识。
2. **保持兼容与纯函数边界**：
   - `src/vocabulary.js` 的纯函数导出继续保持零 Zotero 全局依赖（浏览器安全）。
   - `findVocabularyNote` 继续兼容已有 `data-lexibridge-vocab-note="1"` 与旧版 `<h1>词译桥生词本</h1>` 笔记。
   - 保持 `saveVocabularyNote` 按 `parentID` 串行队列语义不变。

### 验收标准
- 新增/更新 TDD 单测覆盖：
  1. 同父文献下附件 A、B 同词同第 3 页连续 `mergeVocabularyNoteHTML` / `saveVocabularyNote`，两条释义均完整保留；
  2. 同一附件重复保存同页同词，仅原地更新对应条目且保留用户手动编辑段落；
  3. 模拟 Zotero 富文本编辑器剥离非标准 `data-*` 属性后（保留 `<a href="zotero://open-pdf/...">` 与基础 HTML 标签），再次对附件 A 和附件 B 保存同页同词，依然准确更新对应条目且不覆盖另一附件；
  4. 旧版无属性历史笔记的平滑升级不产生重复条目。
- 运行 `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。

---

## Stage 1B（前端 · AGY `gemini-4-neon` `xhigh`）

### 任务目标
修复弹窗查词中 `single` 模式对来源列表的 $O(N^2)$ 重复解析问题，修正弹窗底部 `completed` 进度计数把 `queued`/`running` 算作已完成的错误，并完善 `fallback` 命中后未执行来源的状态与同帧定位合批。

### 允许修改的文件范围
- `src/popup-controller.js`
- `src/main.js`（仅限优化 `selectedSource` 避免同一调用内重复调用 3 次 `getSources()`）
- `src/query-controls.js`（如需复用终态判定或“未尝试”文案辅助）
- `src/i18n-catalog.js`、`addon/locale/zh-CN/lexibridge.ftl`、`addon/locale/en-US/lexibridge.ftl`（如需新增「未尝试 / Not tried」状态文案，须保持双语与 Fluent 同步测试全绿）
- `tests/phase4-ui.test.mjs`、`tests/query-sources.test.mjs` 或新增专项 UI 单测

### 具体设计要求
1. **单次解析来源列表**：
   - `src/main.js` 的 `selectedSource(resolvedSources?)`：内部只调用一次 `getSources()`（或接受已解析好的来源列表），避免一次调用触发最多 3 次 `resolveSources`。
   - `src/popup-controller.js` 在 `show()` 中：`const allSources = getSources().filter(source => source.enabled)` 后，对 `mode === 'single'` 先在循环外仅取一次 `const targetId = selectedSource()?.id`（或直接在 `allSources` 上一次匹配），绝不在 `.filter()` 回调内逐项调用 `selectedSource()`。
   - 保持原有选源优先级不变（`selectedSource` 偏好 → `path` 偏好对应本地词典 → 首个启用来源）。
2. **修正 `completed` 终态计数与 `fallback` 未尝试状态**：
   - 明确终态集合：仅 `ready`、`empty`、`error`、`cooldown` 计入已完成（`queued`、`running`、未尝试不计入 `completed`）。
   - 在 `fallback` 模式下，当前序来源命中导致整个查询提前结束、后续来源从未执行时，将仍处于 `queued` 的后续来源槽位与胶囊状态收敛为明确状态（如 `skipped` / 文案「未尝试」/ `Not tried`），而不是永久停留在「排队中」。
   - 弹窗底栏 `completed / total` 仅统计终态来源，避免所有来源刚入队就显示 `N/N`。
3. **增量更新与同帧定位合批**：
   - `renderUpdate` 中对弹窗 `current.position()` 做同帧合批（保留无 `requestAnimationFrame` 测试环境下的同步安全回退），减少联合查询高频更新时的重复布局抖动。

### 验收标准
- 新增/更新 TDD 单测覆盖：
  1. 50 个启用来源在 `single` 模式下执行查询，`getSources` / `selectedSource` 仅解析 1 次；
  2. 所有来源刚发布 `queued` 或 `running` 时，底栏 `completed` 为 `0`；随着各来源进入 `ready`/`empty`/`error`/`cooldown`，`completed` 精确递增；
  3. `fallback` 模式第 1 个来源命中后，后续未执行的来源状态明确显示为未尝试而非永远停留在排队中；
  4. 双语（中文 / English）Fluent 同步测试与现有 `tests/phase4-ui.test.mjs`、`tests/phase6-ui.test.mjs`、`tests/phase7-release-gate.test.mjs` 全绿。
- 运行 `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。
