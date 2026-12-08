# LexiBridge · 词译桥 v1.6.0 性能与功能迭代总计划书

> **制定日期**：2026-12-08
> **基线提交**：`main@7f94bb4`（当前开发分支：`Noahxie83/sevengill`）
> **审查依据**：Codex (`gpt-6.2-astra`, high) 只读源码审查报告 + `docs/verification/` 基准记录

---

## 一、角色分工与执行规范（换号续跑必读）

| 角色 | 指定 Agent / 模型 / 推理深度 | 职责范围 |
| --- | --- | --- |
| **前端执行（Stage B）** | Orca worker：`--agent antigravity --model gemini-4-neon --effort high`（注：Orca 1.4.295 `worker-start` CLI 对 `gemini-4-neon` 不接受 `xhigh`，取最高可用 `high`，由 XHigh 协调者审核） | 弹窗交互、设置页 UI、渲染呈现、Fluent/i18n 本地化、预览页与前端单测 |
| **后端执行（Stage A）** | Orca worker：`--agent codex --model gpt-6.2-sol --effort max` | 词典解析/索引、取消穿透、存储与导出、查询调度内核、文本提取与后端单测 |
| **协调与验收审核** | 当前协调者会话 | 逐阶段派单、读取 diff 审查、核对全局红线、独立复跑 `npm test` / `build` / `build:site`、提交 git commit、更新 `HANDOFF_STATE.md` 并向用户汇报 |

### 强制执行节奏
1. **单步推进、先后端后前端**：每个 Phase 先由 **Codex (`gpt-6.2-sol`, `max`)** 完成 Stage A，经协调者审查验证并提交后，再由 **Antigravity (`gemini-4-neon`, `xhigh`)** 完成 Stage B，再次经协调者审查验证并提交，随后向用户汇报并推进下一 Phase。
2. **禁止并行修改同一工作区**：所有执行 worker 均在当前工作区（`--worktree current --environment local`）串行推进，避免分支冲突与换号后残留未合并 worktree。
3. **每次验收必落盘**：每个 Stage 验收通过后必须：
   - 独立运行 `npm test`、`npm run build`、`npm run build:site`、`git diff --check`；
   - 在开发分支 `Noahxie83/sevengill` 提交清晰 commit（**严禁未经用户明确指令直接推送 `main`**）；
   - 更新 [HANDOFF_STATE.md](HANDOFF_STATE.md) 和本文件进度表。

---

## 二、全局红线（所有阶段不可违背）

1. **本地优先与安全隔离**：所有在线翻译与 AI 来源保持默认关闭；词典 HTML/CSS 继续在无脚本沙盒 iframe 中渲染；API 密钥仅保存于本机偏好并绑定端点，绝不写入 Backup v1 备份。
2. **纯浏览器兼容模块**：`mdx.js`、`block-filter.js`、`resources.js`、`native-render.js`、`speex.js`、`render.js`、`appearance.js`、`ui-theme.js`、`popup-position.js`、`selection-query.js`、`selection-menu.js`、`appearance-settings.js`、`query-controls.js`、`online-engine-catalog.js`、`preferences-panel.js`、`preferences-appearance.js`、`source-settings.js`、`vocabulary.js` 中的纯逻辑导出严禁在顶层或浏览器路径依赖 `Zotero` / `IOUtils` / `ChromeUtils` / `Services` / `Cu`。
3. **限流与诊断纪律**：在线请求维持全局单通道，遇 429 按引擎独立冷却、绝不自动重试；正常查词结果维持诊断区零高度。
4. **版本冻结**：在用户明确指示发版前，不得改动 `package.json`、`addon/manifest.json` 版本号或 `updates.json`。
5. **TDD 优先**：所有缺陷修复与性能优化必须附带可复现/可回归的自动化单测或离线基准校验。
6. **真机收尾**：真机 Zotero `10.0.10` 实测新增 **Phase 6**（见 [PHASE_6_ZOTERO_10_I18N_AND_BUILD_SYNC.md](PHASE_6_ZOTERO_10_I18N_AND_BUILD_SYNC.md)），修复后推送 `dev/v1.6.0-roadmap` 并复验。

---

## 三、分阶段总路线图

| Phase | 计划书 | Stage A（后端 · Codex `gpt-6.2-sol` `max`） | Stage B（前端 · AGY `gemini-4-neon` `xhigh`） | 状态 |
| --- | --- | --- | --- | --- |
| **Phase 1** | [PHASE_1_NOTE_MERGE_AND_QUERY_ACCURACY.md](PHASE_1_NOTE_MERGE_AND_QUERY_ACCURACY.md) | 1A：修复同父文献多附件合并笔记覆盖（稳定记录标识 + 编辑器往返兼容） | 1B：修复 `single` 模式重复解析来源、修正 `completed` 终态计数、`fallback` 未尝试状态与同帧定位 | `[x]` 已完成 (`56c5438`, `ee46226`) |
| **Phase 2** | [PHASE_2_MDX_CANCEL_AND_BROWSE_CURSOR.md](PHASE_2_MDX_CANCEL_AND_BROWSE_CURSOR.md) | 2A：MDX 冷未命中 / MDD 取消穿透、分批让出与安全负缓存；`browseWordsAsync` 续页游标 | 2B：弹窗词目浏览接入续页游标、区分「末尾 / 预算用尽」提示与失效清理 | `[x]` 已完成 (`6b5d1b9`, `3e3eee4`) |
| **Phase 3** | [PHASE_3_VOCAB_STORE_AND_PANEL_PERF.md](PHASE_3_VOCAB_STORE_AND_PANEL_PERF.md) | 3A：生词存储修订号、文献分组缓存、只读分页查询、待写合并快照；筛选导出与 Anki 语境首列 | 3B：设置页生词搜索局部刷新（不重建全页/来源区）、接入分页、支持筛选导出与 Anki 模板选项 | `[x]` 已完成 (`38a69ac`, `e8e2d5e`) |
| **Phase 4** | [PHASE_4_LAZY_AUDIO_AND_RENDER_PERF.md](PHASE_4_LAZY_AUDIO_AND_RENDER_PERF.md) | 4A：共享只读 parse5 片段解析；原生 `<audio>`/`<source>` 编译为惰性播放描述（首屏 0 解码） | 4B：释义视图接入惰性音频触发、首条优先挂载与其余分帧渲染、自动朗读权限静默回归 | `[x]` 已完成 (`516b16b`, `69656db`) |
| **Phase 5** | [PHASE_5_I18N_DOCS_AND_WORKFLOW_POLISH.md](PHASE_5_I18N_DOCS_AND_WORKFLOW_POLISH.md) | 5A：PDF caret / 单词划选真实邻句上下文、原拼写优先与有限末词变形；更新 `docs/USER_GUIDE.md` + 新增英文指南 `docs/USER_GUIDE_EN.md` | 5B：英文设置页隐私披露/来源名/批注标签全量本地化、设置页词典手动资源完整性检查与英文渲染单测 | `[x]` 已完成 (`1beb998`, `f41554b`) |
| **Phase 6** | [PHASE_6_ZOTERO_10_I18N_AND_BUILD_SYNC.md](PHASE_6_ZOTERO_10_I18N_AND_BUILD_SYNC.md) | 6A：`main.js` 词典状态惰性本地化、`preferences-controller.js` 选择器/错误提示双语、`definition-view.js` / `native-render.js` 弹窗与音频状态双语（保持自动朗读静默） | 6B：修复 `preferences-panel.js` 在真实 Zotero 10 XUL DOM（`html:` 前缀标签）静态区英文不生效与 `status` 残留缺陷，补 XUL 回归单测并执行 `npm run build:site` 同步预览页 | `[ ]` 待执行（Windows Zotero 10.0.10 实测发现） |

---

## 四、换号续跑交接指南（给下一位协调者 Agent）

当用户切换账号并继续推进本计划时，新会话只需按以下步骤无缝接管：
1. 读取 `docs/plans/v1.6.0/HANDOFF_STATE.md`，确认当前分支、最新 commit SHA、已完成阶段与下一个待执行 Stage。
2. 读取对应阶段的 `docs/plans/v1.6.0/PHASE_<N>_*.md` 获取详细范围、文件边界与验收标准。
3. 使用 Orca orchestration 派发对应 Stage 的 worker（前端固定 `--agent antigravity --model gemini-4-neon --effort xhigh`，后端固定 `--agent codex --model gpt-6.2-sol --effort max`，统一 `--environment local --worktree current`）。
4. 收到 `worker_done` 后执行独立审查与全量验证（`npm test`、`npm run build`、`npm run build:site`、`git diff --check`），确认无回归后提交 commit、更新 `HANDOFF_STATE.md` 与 `MASTER_PLAN.md` 并向用户汇报，然后继续下一 Stage。
