# v1.6.0 推进状态与换号交接台账（HANDOFF STATE）

> **最后更新**：2026-12-09 01:10 (+08:00)
> **工作区路径**：`/home/noahxie/orca/workspaces/zotero-lexibridge/sevengill`（GitHub 同步分支：`dev/v1.6.0-roadmap`）
> **开发分支**：`dev/v1.6.0-roadmap`（基线 `main@7f94bb4`）
> **当前进度**：**Phase 1–6（全部 12/12 Stage）已验收完成并推送至 `origin/dev/v1.6.0-roadmap`**（Stage 6A `aed4e06` + Stage 6B `a4fb06e`，**388/388 单测全绿**，预览产物 `docs/interface-preview.html` 与 `docs/assets/showcase.js*` 已完全同步），待 Windows **Zotero 10.0.10** 复跑英文界面回归校验后决定发版 `v1.6.0`。

---

## 阶段状态清单

| Stage | 执行方 | 状态 | 提交 SHA | 测试结果 | 验收备注 |
| --- | --- | --- | --- | --- | --- |
| **Phase 1A** | Codex `gpt-6.2-sol` (`max`) | `done` | `56c5438` | `302/302` | 合并笔记按附件稳定标识 + PDF 原文链接往返兼容，双附件同页同词不覆盖 |
| **Phase 1B** | AGY `gemini-4-neon` (`high`*) | `done` | `ee46226` | `307/307` | 单次来源解析、终态 `completed` 计数、`fallback` 收敛 `skipped` 与 rAF 同帧定位合批 |
| **Phase 2A** | Codex `gpt-6.2-sol` (`max`) | `done` | `6b5d1b9` | `323/323` | MDX/MDD 取消穿透（冷未命中 300→16 块、取消后 0 额外块）、安全负缓存、WeakMap 续页游标 |
| **Phase 2B** | AGY `gemini-4-neon` (`high`*) | `done` | `3e3eee4` | `328/328` | 弹窗词目浏览接入续页游标、缓存前后翻页、双语边界提示与即时租约释放 |
| **Phase 3A** | Codex `gpt-6.2-sol` (`max`) | `done` | `38a69ac` | `336/336` | 修订号分页查询（1 万条 48.4→3.5 ms）、10 次写盘合并为 2 次、筛选与 Anki 语境首列导出 |
| **Phase 3B** | AGY `gemini-4-neon` (`high`*) | `done` | `e8e2d5e` | `341/341` | 设置页拆分独立刷新域、零重建搜索与分页、筛选导出文案与 Anki 语境开关 |
| **Phase 4A** | Codex `gpt-6.2-sol` (`max`) | `done` | `516b16b` | `352/352` | 原生 `<audio>`/`<source>` 惰性播放描述（首屏 0 次解码/WASM）与共享只读 `parseDefinitionFragment` |
| **Phase 4B** | AGY `gemini-4-neon` (`high`*) | `done` | `69656db` | `359/359` | 释义视图共享解析 AST、首条优先挂载 + rAF 分帧渲染与受控音频按钮样式 |
| **Phase 5A** | Codex `gpt-6.2-sol` (`max`) | `done` | `f41554b` | `378/378` | PDF caret / 短选区真实邻句提取、连字符原拼写优先与短语末词变形、中英文使用指南更新 |
| **Phase 5B** | AGY `gemini-4-neon` (`high`*) | `done` | `1beb998` | `367/367` | 英文设置页/划选菜单零中文泄露、手动词典资源完整性检查与绝对路径脱敏摘要复制 |
| **Phase 6A** | Codex `gpt-6.2-sol` (`max`) | `done` | `aed4e06` | `386/386` | `main.js` 惰性词典状态与启动面板标题、`preferences-controller.js` 选择器/错误双语、弹窗与音频结构化双语静默 |
| **Phase 6B** | AGY `gemini-4-neon` (`high`*) | `done` | `a4fb06e` | `388/388` | `preferences-panel.js` 修复 Zotero XUL `html:` 前缀匹配与 `status` 切语刷新，补 2 组 XUL 回归单测并同步 `docs/interface-preview.html` / `showcase.js*` |

---

## 下一步直接指令（续跑入口）
- **计划状态**：Phase 6（Stage 6A `aed4e06` + Stage 6B `a4fb06e`）已全部验收并推送至 `origin/dev/v1.6.0-roadmap`（**388/388 单测全绿**，`npm run build` / `npm run build:site` / `git diff --check` 全通，且重跑 `npm run build:site` 工作区零 diff）。
- **下一步**：
  1. 在 Windows **Zotero 10.0.10** 独立隔离配置拉取 `origin/dev/v1.6.0-roadmap` 复跑 `6-english-ui-and-resource-check` 确认 `englishPrefsChineseLeaksCount === 0`；
  2. 复验通过后，按用户指令准备 `v1.6.0` 正式发版（升级版本、`RELEASE_NOTES.md`、`docs/CHANGES.md`、`updates.json`、清理内部计划书并合入 `main`）。
- **环境说明（*）**：Orca 1.4.295 CLI `worker-start` 对 `antigravity / gemini-4-neon` 参数校验不接受 `--effort xhigh`（`invalid_argument`），前端 worker 统一改用 CLI 支持的最高档 `--effort high`，由 `Gemini 4 Neon (XHigh)` 协调者逐行审核把关。
- **未决阻塞项**：无（等待 Windows Zotero 10.0.10 英文界面复验结果）。
