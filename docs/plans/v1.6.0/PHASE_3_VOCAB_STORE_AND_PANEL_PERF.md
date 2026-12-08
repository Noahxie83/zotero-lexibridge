# Phase 3 计划书：生词本存储性能、局部刷新搜索与筛选/Anki 导出闭环

> **目标**：解决 1 万条生词规模下的设置页搜索卡顿与频繁整包落盘问题，同时补齐「按当前筛选导出」与「可选带语境稳定首字段的 Anki 导出」，让同一词在不同论文中的语境可分别复习。

---

## Stage 3A（后端 · Codex `gpt-6.2-sol` `max`）

### 任务目标
1. 优化 `FileVocabularyStore` 与 `VocabularyStore` 的读查询、文献分组缓存和异步落盘队列。
2. 扩展 `exportVocabulary` 与 `preferences-controller.js` 支持筛选子集导出及可选的 Anki 语境稳定首列模式。

### 允许修改的文件范围
- `src/vocabulary-file-store.js`
- `src/vocabulary.js`
- `src/preferences-controller.js`
- `tests/phase5-workflow.test.mjs`、`tests/phase5-ui.test.mjs`（仅限 controller 契约部分）及新增性能/并发写盘单测

### 具体设计要求
1. **修订号与只读分页查询**：
   - 为存储增加单调递增 `revision` 修订号；按 `revision` 缓存文献分组选项（标题列表与计数），避免每次搜索重算全库文献下拉项。
   - 新增只读查询方法（如 `query({ search, title, offset, limit })`），返回 `{ revision, total, filteredTotal, rows, titles }`，**仅对当前页返回的 `rows`（如 20 条）做浅/安全拷贝**，不再像 `list()` 那样每次全量 `JSON.parse(JSON.stringify(allRows))`；保留 `list()` 既有签名与兼容语义。
2. **合并待写快照的原子落盘队列**：
   - `FileVocabularyStore` 写入队列维护「最多 1 个正在落盘的写入任务 + 最多 1 个最新待写快照（coalesced pending snapshot）」。
   - 每次 `flush()` 确保至少等待调用时刻的修订号持久化完成；写盘失败时不得静默吞错或损坏内存状态，并允许后续重试。
   - 严格保留 16 MiB / 10,000 条上限、临时文件原子写、旧偏好迁移及损坏文件保留语义。
3. **筛选导出与 Anki 语境首列**：
   - `exportVocabulary(rows, format, options)`：默认行为与既有 8 列 CSV / TSV **100% 向后兼容**；支持可选 `{ uniqueContextKey: true }`（Anki 导出时首列附带稳定语境键或可区分文献/页码的卡片主字段，使同词在不同论文中不因 Anki 首字段去重而冲突）。
   - `preferences-controller.js::exportWords` 支持按当前筛选条件（`{ search, title }`）导出子集或全库。

### 验收标准
- 新增单测覆盖：
  1. 1 万条生词查询与翻页不再全量深拷贝，修订号缓存命中有效；
  2. 连续高频 `add/remove` 在慢盘模拟下合并中间快照，`flush()` 后文件内容与最新内存状态完全一致；写入失败后再次写入可恢复；
  3. 筛选导出仅输出匹配记录；默认 Anki 导出保持 8 列兼容，开启语境区分选项后同词不同文献首列唯一。
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。

---

## Stage 3B（前端 · AGY `gemini-4-neon` `xhigh`）

### 任务目标
优化设置页生词本搜索与筛选交互，避免每次敲字重建整页和来源区，并暴露「导出当前筛选」与 Anki 语境防冲突选项。

### 允许修改的文件范围
- `src/preferences-panel.js`
- `addon/content/preferences.xhtml`（如需要结构微调）
- `src/i18n-catalog.js`、`addon/locale/zh-CN/lexibridge.ftl`、`addon/locale/en-US/lexibridge.ftl`
- `examples/`（如需保持预览页同步）
- `tests/phase5-ui.test.mjs`、`tests/phase6-ui.test.mjs`

### 具体设计要求
1. **局部刷新生词列表**：
   - 搜索输入框 `input` 与文献筛选 `change` 仅调用只读分页查询并局部更新生词列表区（与分页/计数摘要），**绝不触发全页 `refresh()` 或重建查询来源区 DOM**，保持输入框焦点与光标位置稳定。
   - 利用存储 `revision` 跳过未变更时的文献下拉选项重绘与全量 rows 签名计算。
   - 支持分页浏览（上一页/下一页），不再写死只能看到前 20 条。
2. **导出体验增强**：
   - 当存在活跃搜索词或文献筛选时，导出操作支持导出当前筛选结果（或清晰标明“导出筛选结果 N 条 / 导出全部”）。
   - 提供简洁复选开关用于 Anki 按语境区分同词卡片（默认关闭以保持原模板用户无感升级）。
3. 保持纯浏览器兼容与 `npm run build:site` 无报错。

### 验收标准
- 新增 UI 单测验证：在搜索框连续输入不会触发来源列表区重建，列表正确分页展示，筛选条件透传至导出回调；双语 Fluent 同步测试全绿。
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。
