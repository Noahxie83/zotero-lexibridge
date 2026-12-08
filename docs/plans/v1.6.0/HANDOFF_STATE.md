# v1.6.0 推进状态与换号交接台账（HANDOFF STATE）

> **最后更新**：2026-12-08 23:55 (+08:00)
> **工作区路径**：`/home/noahxie/orca/workspaces/zotero-lexibridge/sevengill`（GitHub 同步分支：`dev/v1.6.0-roadmap`）
> **开发分支**：`dev/v1.6.0-roadmap`（基线 `main@7f94bb4`）
> **当前进度**：Phase 1–5 已在 Windows **Zotero 10.0.10**（含 `D:\Eu_en` 牛津第 9 版与 TLD 实库）完成独立真机实测；核心功能与性能项全部通过，但实机暴露出 **英文设置页静态 XUL 区与状态文本未本地化** 及 **`docs/interface-preview.html` 未随 Phase 5 重建**，已新增 **Phase 6**（Stage 6A + 6B）待执行端拉取修复。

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
| **Phase 6A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | `main.js` / `preferences-controller.js` / `definition-view.js` / `native-render.js` / `popup-controller.js` 英文状态与音频提示双语化（保持自动朗读静默） |
| **Phase 6B** | AGY `gemini-4-neon` (`high`*) | `pending` | — | — | `preferences-panel.js` 修复 Zotero XUL `html:` 前缀匹配与 `status` 切换残留，补 XUL 回归单测，执行 `npm run build:site` 同步预览构建 |

---

## 下一步直接指令（续跑入口）
- **计划状态**：Windows Zotero `10.0.10` 真机回归发现的英文界面 XUL 前缀失效、状态文本未本地化及预览页不同步问题已整理为 [PHASE_6_ZOTERO_10_I18N_AND_BUILD_SYNC.md](PHASE_6_ZOTERO_10_I18N_AND_BUILD_SYNC.md)。
- **执行入口**：
  1. 先派发 **Stage 6A**（Codex `gpt-6.2-sol` `max`）完成核心与弹窗/音频状态本地化并独立验收；
  2. 再派发 **Stage 6B**（AGY `gemini-4-neon` `high`）修复 `preferences-panel.js` 的 XUL `html:` 标签匹配与 `status` 刷新、补充 XUL 回归单测，并执行 `npm test`、`npm run build`、`npm run build:site`、`git diff --check`；
  3. 完成后推送 `dev/v1.6.0-roadmap`，再在 Windows Zotero `10.0.10` 复跑英文界面全量校验后决定发布 `v1.6.0`。
- **环境说明（*）**：Orca 1.4.295 CLI `worker-start` 对 `antigravity / gemini-4-neon` 参数校验不接受 `--effort xhigh`（`invalid_argument`），前端 worker 统一改用 CLI 支持的最高档 `--effort high`，由 `Gemini 4 Neon (XHigh)` 协调者逐行审核把关。
- **未决阻塞项**：Phase 6 待执行（仅涉及英文设置页/状态本地化与 `docs/interface-preview.html` 同步，Phase 1–5 其余功能实测已全部通过）。
