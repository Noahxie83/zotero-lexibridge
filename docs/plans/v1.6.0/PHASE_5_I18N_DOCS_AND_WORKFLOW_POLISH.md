# Phase 5 计划书：语境查词准确度、英文国际化闭环与文档同步

> **目标**：补齐 AI 语境释义的真实邻句提取与查词准确度细节，消除英文 UI 中的残留中文隐私披露文本，同步过期文档并提供面向国际用户的英文快速上手指南与词典资源完整性检查工具。

---

## Stage 5A（后端与文档 · Codex `gpt-6.2-sol` `max`）

### 任务目标
1. 修复 PDF caret 回退与单词划选时 AI 缺少真实邻句上下文的问题，提升连字符双收录词条排序与短语末词词形还原准确度。
2. 更新过期的 `docs/USER_GUIDE.md` 至当前真实能力，并新增精炼的英文指南 `docs/USER_GUIDE_EN.md`。

### 允许修改的文件范围
- `src/word-at-point.js`
- `src/reader-adapter.js`
- `src/morphology.js`
- `src/selection-query.js`
- `docs/USER_GUIDE.md`
- `docs/USER_GUIDE_EN.md`（新增）
- `README.md`（仅补充指向英文指南的轻量入口链接，不破坏现有排版）
- `tests/phase2-lookup-quality.test.mjs`、`tests/phase4-routing-and-langs.test.mjs`、`tests/phase6-extensions.test.mjs`

### 具体设计要求
1. **真实邻句上下文提取**：
   - `wordAtPoint` 的 PDF caret 回退路径补齐 `onContext` 回调传递；
   - `readerContext` 在用户仅划选单个词/短语时，优先从命中位置周围截取有界邻句（受现有长度上限保护），而不是只把选中的那个词本身当成 `sentence` 传给 AI 语境释义；
   - **安全边界**：保持在线源默认关闭，不向普通非 AI 在线翻译引擎外发扩展邻句。
2. **连字符双收录与短语末词词形**：
   - 当词典同时收录带连字符与去连字符词条（如 `re-sign` 与 `resign`）时，优先置顶用户原拼写命中，并对断行复原候选给出明确来源标记（`matchKind` 等）；
   - 多词英语短语精确未命中时，仅在本地词典上尝试有限的末词词形还原（如 `neural networks` → `neural network`、`taken for granted` 等保守变形），避免组合爆炸。
3. **文档同步与英文入门**：
   - 将 `docs/USER_GUIDE.md` 从 `1.3.1`（4 引擎 / 256 字符）全面更新同步至当前 `1.5.0`+ 真实实现（5 个可选在线/AI 引擎、1200 字符上限、7 种目标语言、EPUB/Snapshot、BYOK/Ollama、文件生词本与按文献合并笔记）。
   - 新增简洁准确的 `docs/USER_GUIDE_EN.md`（覆盖安装、离线词典配置、在线/Ollama 设置、隐私边界与常见问题排查），并在 `README.md` 顶部提供指向英文指南的入口。

### 验收标准
- 新增单测覆盖：PDF caret 回退提取邻句、单词划选提取有界邻句、`re-sign`/`resign` 原拼写优先排序、两词/三词短语有限末词词形命中。
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。

---

## Stage 5B（前端与 i18n · AGY `gemini-4-neon` `xhigh`）

### 任务目标
1. 补齐英文 UI 中残留的中文文本（特别是设置页隐私披露文案、在线来源名称与划选批注标签），确保 `en-US` 模式下无中文泄露。
2. 在设置页为选中词典增加手动「资源完整性检查」能力（检测关联 MDD / 外置资源可用性与卷顺序，复制诊断默认省略绝对路径），同时保持正常查词结果简洁零诊断。

### 允许修改的文件范围
- `src/online-engine-catalog.js`
- `src/preferences-panel.js`
- `src/preferences-controller.js`
- `src/selection-menu.js`
- `src/i18n-catalog.js`
- `addon/locale/zh-CN/lexibridge.ftl`
- `addon/locale/en-US/lexibridge.ftl`
- `examples/`（保持预览页与双语切换同步）
- `tests/phase6-ui.test.mjs`、`tests/phase7-release-gate.test.mjs` 及新增英文渲染校验单测

### 具体设计要求
1. **消除英文界面中文泄露**：
   - `src/preferences-panel.js:483-486` 不再直接硬优先使用 `online-engine-catalog.js` 的固定中文 `disclosure` / `name`，改为按当前 UI 语言从 `i18n-catalog.js` / Fluent 取本地化文本（中文保持原有准确披露内容，英文提供同样清晰准确的隐私披露与来源名称）。
   - 将 `src/selection-menu.js` 的高亮/下划线/批注评论相关标签全部接入现有双语体系。
   - **重要兼容约束**：历史中文合并笔记标题（`词译桥生词本`）必须继续被识别，避免英文模式下重复新建笔记。
2. **设置页词典手动「资源完整性检查」**：
   - 在设置页当前词典资源区域提供显式「检查资源 / Check resources」按钮（仅用户手动触发，不影响启动或查词速度）。
   - 展示关联 MDD 分卷状态、外置目录状态与常见排障提示；提供「复制诊断摘要」按钮且默认脱敏/省略本机绝对目录路径（仅展示相对文件名与状态，保护用户隐私）。

### 验收标准
- 新增单测覆盖：
  1. `en-US` 模式下渲染设置页全部来源与隐私披露区、划选批注菜单，断言不含中文字符泄露；
  2. 手动触发词典资源检查能正确报告缺失 MDD/资源状态，且复制摘要不包含用户绝对目录路径；
  3. Fluent 键集合双语同步测试、`tests/phase6-ui.test.mjs`、`tests/phase7-release-gate.test.mjs` 全绿。
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。
