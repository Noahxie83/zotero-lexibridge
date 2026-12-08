# v1.6.0 推进状态与换号交接台账（HANDOFF STATE）

> **最后更新**：2026-12-08 19:09 (+08:00)
> **工作区路径**：`/home/noahxie/orca/workspaces/zotero-lexibridge/sevengill`
> **开发分支**：`Noahxie83/sevengill`（基线 `main@7f94bb4`）
> **当前进度**：**Phase 3A 已验收提交（`38a69ac`）**，正在启动 **Phase 3 / Stage 3B（前端 · AGY `gemini-4-neon` `high`*）**

---

## 阶段状态清单

| Stage | 执行方 | 状态 | 提交 SHA | 测试结果 | 验收备注 |
| --- | --- | --- | --- | --- | --- |
| **Phase 1A** | Codex `gpt-6.2-sol` (`max`) | `done` | `56c5438` | `302/302` | 合并笔记按附件稳定标识 + PDF 原文链接往返兼容，双附件同页同词不覆盖 |
| **Phase 1B** | AGY `gemini-4-neon` (`high`*) | `done` | `ee46226` | `307/307` | 单次来源解析、终态 `completed` 计数、`fallback` 收敛 `skipped` 与 rAF 同帧定位合批 |
| **Phase 2A** | Codex `gpt-6.2-sol` (`max`) | `done` | `6b5d1b9` | `323/323` | MDX/MDD 取消穿透（冷未命中 300→16 块、取消后 0 额外块）、安全负缓存、WeakMap 续页游标 |
| **Phase 2B** | AGY `gemini-4-neon` (`high`*) | `done` | `3e3eee4` | `328/328` | 弹窗词目浏览接入续页游标、缓存前后翻页、双语边界提示与即时租约释放 |
| **Phase 3A** | Codex `gpt-6.2-sol` (`max`) | `done` | `38a69ac` | `336/336` | 修订号分页查询（1 万条 48.4→3.5 ms）、10 次写盘合并为 2 次、筛选与 Anki 语境首列导出 |
| **Phase 3B** | AGY `gemini-4-neon` (`high`*) | `in_progress` | — | — | 执行中：设置页生词局部刷新、分页接入、筛选导出与 Anki 语境区分开关 |
| **Phase 4A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | 待 Phase 3 完成后启动 |
| **Phase 4B** | AGY `gemini-4-neon` (`xhigh`) | `pending` | — | — | 待 4A 验收后启动 |
| **Phase 5A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | 待 Phase 4 完成后启动 |
| **Phase 5B** | AGY `gemini-4-neon` (`xhigh`) | `pending` | — | — | 待 5A 验收后启动 |

---

## 下一步直接指令（续跑入口）
- **下一执行任务**：阅读 `docs/plans/v1.6.0/PHASE_3_VOCAB_STORE_AND_PANEL_PERF.md` 的 **Stage 3B**，由前端 worker（`--agent antigravity --model gemini-4-neon --effort high --environment local --worktree current`）完成并经协调者验收。
- **已验证基线**：`38a69ac`，336 项单测全绿，`npm run build` / `npm run build:site` 通过。
- **环境说明（*）**：Orca 1.4.295 CLI `worker-start` 对 `antigravity / gemini-4-neon` 参数校验不接受 `--effort xhigh`（`invalid_argument`），前端 worker 统一改用 CLI 支持的最高档 `--effort high`，由 `Gemini 4 Neon (XHigh)` 协调者逐行审核把关。
- **未决阻塞项**：无。
