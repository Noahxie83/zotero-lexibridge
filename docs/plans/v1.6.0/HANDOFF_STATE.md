# v1.6.0 推进状态与换号交接台账（HANDOFF STATE）

> **最后更新**：2026-12-08 21:08 (+08:00)
> **工作区路径**：`/home/noahxie/orca/workspaces/zotero-lexibridge/sevengill`
> **开发分支**：`Noahxie83/sevengill`（基线 `main@7f94bb4`）
> **当前进度**：**全部 5 个 Phase（10/10 Stage）已验收完成并提交至 `Noahxie83/sevengill`**（最新功能提交 `f41554b`，单测 **378/378 全绿**）；待用户决定是否执行真机 Zotero 10 回归验证及发版（`v1.6.0`）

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

---

## 下一步直接指令（续跑入口）
- **计划状态**：v1.6.0 规划的全部 5 个 Phase（10 个 Stage）均已验收落地，无剩余未完成 Stage。
- **已验证基线**：`f41554b`，**378 项单测全绿（+82 项新增测试，0 失败 / 0 跳过）**，`npm run build` / `npm run build:site` / `git diff --check` 全通；版本号仍按规范冻结在 `1.5.0`，尚未推送 `main`。
- **后续可选收尾**：
  1. 在真实 Linux Zotero 10 隔离配置中补跑一轮实机回归与首绘 P95 / 峰值内存量测；
  2. 准备发布 `v1.6.0` 时，统一更新版本号、`RELEASE_NOTES.md`、`docs/CHANGES.md`、重建 `docs/assets/showcase.js` 与 `docs/interface-preview.html`、按需清理 `docs/plans/v1.6.0/` 并合并推送 `main`。
- **环境说明（*）**：Orca 1.4.295 CLI `worker-start` 对 `antigravity / gemini-4-neon` 参数校验不接受 `--effort xhigh`（`invalid_argument`），前端 worker 统一改用 CLI 支持的最高档 `--effort high`，由 `Gemini 4 Neon (XHigh)` 协调者逐行审核把关。
- **未决阻塞项**：无。
