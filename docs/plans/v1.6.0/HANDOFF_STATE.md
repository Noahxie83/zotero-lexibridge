# v1.6.0 推进状态与换号交接台账（HANDOFF STATE）

> **最后更新**：2026-12-08 18:13 (+08:00)
> **工作区路径**：`/home/noahxie/orca/workspaces/zotero-lexibridge/sevengill`
> **开发分支**：`Noahxie83/sevengill`（基线 `main@7f94bb4`）
> **当前进度**：**Phase 1A 已验收提交（`56c5438`）**，准备启动 **Phase 1 / Stage 1B（前端 · AGY `gemini-4-neon` `xhigh`）**

---

## 阶段状态清单

| Stage | 执行方 | 状态 | 提交 SHA | 测试结果 | 验收备注 |
| --- | --- | --- | --- | --- | --- |
| **Phase 1A** | Codex `gpt-6.2-sol` (`max`) | `done` | `56c5438` | `302/302` | 合并笔记按附件稳定标识 + PDF 原文链接往返兼容，双附件同页同词不覆盖 |
| **Phase 1B** | AGY `gemini-4-neon` (`xhigh`) | `in_progress` | — | — | 执行中：单次解析来源、终态 `completed` 计数、`fallback` 跳过状态与同帧定位 |
| **Phase 2A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | 待 Phase 1 完成后启动 |
| **Phase 2B** | AGY `gemini-4-neon` (`xhigh`) | `pending` | — | — | 待 2A 验收后启动 |
| **Phase 3A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | 待 Phase 2 完成后启动 |
| **Phase 3B** | AGY `gemini-4-neon` (`xhigh`) | `pending` | — | — | 待 3A 验收后启动 |
| **Phase 4A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | 待 Phase 3 完成后启动 |
| **Phase 4B** | AGY `gemini-4-neon` (`xhigh`) | `pending` | — | — | 待 4A 验收后启动 |
| **Phase 5A** | Codex `gpt-6.2-sol` (`max`) | `pending` | — | — | 待 Phase 4 完成后启动 |
| **Phase 5B** | AGY `gemini-4-neon` (`xhigh`) | `pending` | — | — | 待 5A 验收后启动 |

---

## 下一步直接指令（续跑入口）
- **下一执行任务**：阅读 `docs/plans/v1.6.0/PHASE_1_NOTE_MERGE_AND_QUERY_ACCURACY.md` 的 **Stage 1B**，由前端 worker（`--agent antigravity --model gemini-4-neon --effort xhigh --environment local --worktree current`）完成并经协调者验收。
- **已验证基线**：`56c5438`，302 项单测全绿，`npm run build` / `npm run build:site` 通过。
- **未决阻塞项**：无。
