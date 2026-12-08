# Phase 2 计划书：MDX/MDD 冷未命中取消穿透与词目浏览续页游标

> **目标**：解决 P0 性能瓶颈（6 万词目 MDX 首次查缺失词解压 300/300 块且换词无法中断底层读块）以及已复现功能缺陷（大 MDX 懒模式深分页在第 3 页提前返回 `more=false` 截断余下词目）。

---

## Stage 2A（后端 · Codex `gpt-6.2-sol` `max`）

### 任务目标
1. 将查询级取消能力（`scope` / `signal`）穿透至 `src/mdx.js`、`src/morphology.js`、`src/query-sources.js` 与 `src/resources.js` 的块级循环、跳转链和 MDD 回退。
2. 修复 `MDXDictionary.browseWordsAsync` 的 64 块从头扫描截断问题，提供可续页游标 API。

### 允许修改的文件范围
- `src/mdx.js`
- `src/morphology.js`
- `src/query-sources.js`
- `src/resources.js`
- `tests/phase3-performance.test.mjs`、`tests/mdx.test.mjs`、`tests/query-sources.test.mjs`（及必要新单测）

### 具体设计要求
1. **取消穿透与安全负缓存**：
   - `MDXDictionary.lookupAsync(word, options)` 与内部 `_lazyEntries` / 块扫描循环接受 `{ isCancelled }`（或 `signal`）选项；在每个键块解压前检查取消状态，一旦取消立即中止当前消费者。
   - **重要并发约束**：已启动的共享 `_readKeyBlock` Promise 继续正常完成并服务其他未取消的并发持有者，不因单个消费者取消而破坏共享缓存。
   - 仅当完整扫描覆盖所有候选/回退块且未被取消时，才将词目写入负缓存（防止半途取消污染负缓存造成假未命中）。
   - 长扫描循环中分批让出事件循环（如每若干块让出一次），保持主线程可响应连续换词。
   - 保留对非标准/乱序排序 MDX 词库的完整兼容回退，不可因有序假设导致乱序词典漏词。
   - 同步将 `isCancelled` 穿透至 `lookupWithForms`、`querySources` 和 `LocalResources.read` / `MDDArchive._lookupBytesKey` 的多卷回退循环。
2. **词目浏览续页游标**：
   - `browseWordsAsync(prefix, options)` 支持传入 `cursor`（保持兼容旧的 `{ offset, limit }` 调用）并返回 `{ entries, more, exhausted, budgetReached, nextCursor }`（或等价向后兼容结构）。
   - 续页时从上次停下的块位置继续推进，不再每页从第 0 块重扫；明确区分「已扫描到词典末尾」与「本批次块预算用尽，可继续翻页」。
   - 跨块重复词去重与有序/乱序回退逻辑保持正确。

### 验收标准
- 新增单测/离线探针覆盖：
  1. 6 万词目（或可快速构造的大块数懒模式 fixture）冷查缺失词，在扫描中途触发取消后，额外解压块数受控且**不会**污染负缓存（下次未取消查同词仍按正常路径完成）；
  2. 有序与乱序 MDX 词库命中结果与改造前完全一致；
  3. 700 词目（每块 1 词，强制懒模式）使用 `nextCursor` 连续翻页可完整遍历全部 700 个词目，不再在第 3 页提前返回 `more=false`；
  4. `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。

---

## Stage 2B（前端 · AGY `gemini-4-neon` `xhigh`）

### 任务目标
让弹窗词目浏览接入 Stage 2A 的续页游标 API，支持一直翻到词典末尾、明确区分“预算分批加载”与“已到末尾”状态，并在切换前缀/切换词典/关闭弹窗时正确作废旧游标。

### 允许修改的文件范围
- `src/popup-controller.js`
- `src/i18n-catalog.js`、`addon/locale/zh-CN/lexibridge.ftl`、`addon/locale/en-US/lexibridge.ftl`
- `tests/phase4-ui.test.mjs` / `tests/phase5-ui.test.mjs` / 新增词目浏览 UI 单测

### 具体设计要求
1. 维护弹窗会话内的分页游标栈（支持「下一页」按 `nextCursor` 续扫、「上一页」回退到已浏览页缓存或游标历史）。
2. 当后端返回 `budgetReached: true` 且 `more: true` 时，明确允许继续翻页并在底栏给出清晰提示（中英双语）。
3. 当输入前缀变更、词典重载/切换或弹窗关闭/销毁时，清空游标与缓存，防止旧游标串页或滞留内存。
4. 保持原有键盘/按钮操作流畅与向后兼容（若词典未返回 `nextCursor`，平滑回退至 `offset`）。

### 验收标准
- 新增 UI 单测覆盖：懒模式大词库多页连续前进与后退、前缀变更后游标重置、双语提示正确；
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。
