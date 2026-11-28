# Phase 1（`v1.3.2-a`）执行简报：在线请求层统一与源码缺陷修复

> **适用分支**：`dev/v1.3.2-roadmap`（已包含经过 150/150 单元测试与 46 步 Zotero 10.0.6 验证的 `google-cooldown-fix` 基线提交）
> **角色分工**：你作为**执行端**负责按本简报以 TDD 完成开发、验证并推送到 `dev/v1.3.2-roadmap`；完成后输出标准交付报告交由**审核端**审查。
> **严禁操作**：禁止推送/修改 `main`；禁止修改版本号（`package.json` / `addon/manifest.json`）与 `updates.json`；禁止在本阶段擅自改动 Phase 2–6 范围内的契约。

---

## 0. 执行前必读文件（先读后改）

1. `docs/ROADMAP.md`（完整 Phase 0 白名单与红线）
2. `docs/QUERY_SOURCE_CONTRACT.md`、`docs/QUERY_DIAGNOSTICS_VISIBILITY_DELIVERY.md`、`docs/verification/google-cooldown-20261026.md`
3. 在线适配器：`src/google-translate.js`、`src/edge-translate.js`、`src/youdao-translate.js`、`src/mymemory-translate.js`、`src/online-translators.js`、`src/online-engine-catalog.js`
4. 弹窗与设置：`src/main.js`、`src/query-controls.js`、`src/query-sources.js`、`src/preferences-panel.js`、`src/appearance.js`
5. 测试与钩子：`tests/google-rate-limit.test.mjs`、`tests/edge-translate.test.mjs`、`tests/youdao-mymemory.test.mjs`、`tests/query-sources.test.mjs`、`tests/source-settings.test.mjs`、`tests/toolbar-lifecycle.test.mjs`、`tests/zotero-integration.js`（特别关注 **L136-142**）、`scripts/prepare-zotero-verification.mjs`（特别关注 **L62-71**）

---

## 1. 任务清单（严格按 TDD：先写失败测试 → 实现 → 转绿）

### Task 1.1：抽离公共模块 `src/online-http.js`，统一 4 个在线翻译适配器
- **复制范式**：直接复用 `src/google-translate.js:5-28, 46-109` 已经过验证的实现。
- **核心要求**：
  1. `src/online-http.js` 提供共享辅助（如 `createOnlineAdapter(config)` 或等效工厂），每个引擎独立维护自己的 `WeakMap<Zotero, State>`（Google / Edge / Youdao / MyMemory 的缓存与冷却状态**必须完全隔离**，绝不共享同一个 `WeakMap`）。
  2. 统一内存结果缓存（仅缓存经过 `parseResponse` 校验的非空结果）：
     - `CACHE_TTL = 300000`（5 分钟）、`CACHE_ENTRIES = 64`、`CACHE_CHARS = 131072`；
     - 读/写均做防御性拷贝，读取时将 `sourceId` 替换为当前调用的 `source.id`；
     - 必须在读缓存**之前**校验 `scope.cancelled()` 与查询文本合法性；
     - 缓存命中**绝不清除**当前正在进行的冷却期；错误/空结果/非法响应/取消绝不入缓存。
  3. 统一 429 冷却与指数退避：
     - 无有效 `Retry-After` 时：`strikes = Math.min(strikes + 1, 6)`，`backoff = Math.min(900000, 60000 * 2 ** (strikes - 1))`（即 `60s → 120s → 240s → 480s → 900s → 900s`）；
     - 有效 `Retry-After`（正数秒或未来 HTTP-date）优先于指数退避（即使 > 15 分钟）；
     - 仅在真正发出请求并收到合法成功响应后重置 `strikes = 0`；
     - 支持业务层主动触发冷却（供 `src/mymemory-translate.js` 在 `data.quotaFinished !== false` 时记录冷却并返回带 `retryAt` 的 `COOLDOWN` 错误）。
  4. 统一 `Zotero.HTTP.request` 封装：
     - 固定传递 `responseType: 'text', timeout: boundedTimeout, errorDelayMax: 0, noRetryOnThrottle: true, logBodyLength: 0, anon: true, requestObserver(value)`；
     - `scope.onCancel` 与 watchdog `setTimeout` 均立即调用 `xhr.abort()`，且处理 `requestObserver` 迟到场景；
     - 仅整数 HTTP `200..299` 进入 `parseResponse`，缺省 status 或 `status === 0` 必须 fail-closed 抛 `HTTP_ERROR`。
  5. **错误码与测试断言严格兼容**：
     - 保留全部既有错误码：`CANCELLED`、`INVALID_QUERY`、`COOLDOWN`、`TIMEOUT`、`HTTP_ERROR`、`MALFORMED_RESPONSE`、`PROVIDER_ERROR`、`NETWORK_ERROR`；
     - HTTP 429 冷却错误携带 `{ code: 'COOLDOWN', retryAt, httpStatus: 429 }`；
     - 保留 `tests/query-sources.test.mjs:143` 对 Google 网络错误的精确断言 `'Google request failed; check network or proxy settings.'` 以及 `tests/google-rate-limit.test.mjs:52` 的 `/HTTP 429/` 断言；
     - 所有错误文案必须脱敏，绝不泄露查询词、请求 URL 或原始响应体。

### Task 1.2：弹窗单来源手动“重试”按钮
- **修改范围**：`src/query-controls.js`、`src/main.js`、`src/appearance.js`
- **实现要求**：
  1. 在 `src/query-controls.js` 导出纯函数 `canRetrySource(group, now = Date.now())`：仅当 `group?.status === 'error'` 或 `group?.status === 'cooldown' && (!Number.isFinite(group.retryAt) || group.retryAt <= now)` 时返回 `true`。
  2. 在 `src/main.js` 的 `show()` 来源槽位构建处（`L468-535`）为每个来源槽位增加按钮 `button.className = 'source-retry'`（`type = 'button'`，文本 `'重试'`，初始 `hidden = true`）。
  3. 仅在 `canRetrySource(group)` 为 `true` 时显示该按钮；`refreshCooldowns()` 每秒刷新倒计时，当 `group.retryAt <= Date.now()` 时仅解除隐藏/禁用该按钮，**严禁自动重新发起请求**。
  4. 点击 `重试` 按钮时：
     - 取消该槽位此前未完成的重试 scope，隐藏该按钮并重新以 `mode: 'single'` 调用 `querySources(query, [source], { load, mode: 'single', forms, scope: retryScope, onUpdate: renderUpdate, translate })`；
     - 将 `retryScope.cancel` 注册进 `current.addCleanup`，并在所有回调中校验 `isCurrent()`；
     - 若重试成功（`status === 'ready'`），确保清除该来源在 `rendered` 中的旧标记以正常渲染新结果，同时 `slot.diagnostic.hidden` 变为 `true`、`refreshDiagnostics()` 在无其他失败源时隐藏全局诊断区（满足 0 布局高度约束）。
  5. 在 `src/appearance.js` 为 `.source-retry` 增加简洁样式（8px 圆角，与现有按钮视觉体系一致，注意勿引入横向溢出）。

### Task 1.3：修复 `preferencePanels` 内存泄漏
- **修改范围**：`src/main.js`
- **实现要求**：
  1. 在 `updateUI()`（`src/main.js:101-125`）中，每一处调用 `preferenceWindows.delete(win)` 时（`win.closed`、`!path`、`catch`），**同步调用 `preferencePanels.delete(win)`**。
  2. 在 `mountPreferences(win)`（`src/main.js:718-772`）中，若 `typeof win.addEventListener === 'function'`，注册 `{ once: true }` 的 `'unload'` 监听，窗口卸载时立即从 `preferenceWindows` 与 `preferencePanels` 双双删除 `win`。
  3. 保留 `stop()` 中的 `preferenceWindows.clear(); preferencePanels.clear();`。

### Task 1.4：修复联合查询（`all` 模式）顶栏“发音”按钮的并发竞态
- **修改范围**：`src/query-controls.js`（或 `src/appearance-settings.js`）、`src/main.js`
- **实现要求**：
  1. 导出纯函数 `selectPreferredAudioPlayer(sources, audioPlayers)`：按用户配置的 `sources` 顺序返回第一个在 `audioPlayers`（`Map<sourceId, player>`）中存在且 `player.keys?.length > 0` 的播放器（方便直接单测）。
  2. 在 `src/main.js:526-530` 中改用 `const audioPlayers = new Map()` 按 `group.sourceId` 记录播放器，收到 `onAudio(player)` 后重新计算最高优先级播放器并绑定 `current.audioButton.disabled = false` 与 `current.playPreferred`，确保排在后面的快词典不会抢占排在前面的主词典的发音按钮。
  3. 保持 `player.played` 更新 `current.replayButton` / `current.replay` 的逻辑不变。

### Task 1.5：清理设置页重复的旧版“词典查询顺序”区块（注意 E2E 选择器兼容！）
- **修改范围**：`src/preferences-panel.js`、`tests/zotero-integration.js`
- **关键注意事项**：
  - `src/preferences-panel.js:65-72` 目前同时渲染“查询来源与顺序”（新统一列表）和“词典查询顺序”（旧版折叠区块）。
  - 当传入 `sources && onSources` 时，仅渲染统一的“查询来源与顺序”区块，不再重复渲染旧版“词典查询顺序”区块；仅当未传入 `sources`/`onSources`（旧调用方兼容）时回退渲染“词典查询顺序”。
  - **必须同步处理 `tests/zotero-integration.js:139-140`**：该 E2E 测试原本查找 `#local-mdx-enhancements p` 中 `row.textContent.startsWith('B ')` 的旧区块行并点击 `↑`。清理重复区块后，必须将 `tests/zotero-integration.js:139-140` 同步更新为在统一“查询来源与顺序”中通过 `input[data-source-id]`（对应 `dictionaryPaths[1]`）定位该行并点击 `↑`，且验证 `app.getDictionaries()[0].path === dictionaryPaths[1]`（确保 `onSources` 依然同步写回 `dictionaryOrder` 偏好与 `dictionaries` 顺序）。

---

## 2. 必须新增的单元测试（先红后绿）

1. **新增 `tests/online-http.test.mjs`**：
   - Edge / Youdao / MyMemory 均启用 5 分钟内存缓存（跨实例按 `Zotero` 对象隔离、防御性拷贝不泄漏 `sourceId` 或字段修改、超字符预算/超 64 条淘汰、取消请求先于缓存命中拒绝、畸形/错误响应不入缓存、冷却期间已有缓存仍可用且不清除冷却）；
   - Edge / Youdao / MyMemory 连续无 `Retry-After` 的 429 遵循 `[60s, 120s, 240s, 480s, 900s, 900s]` 指数退避，`Retry-After` 优先，真正成功后重置计数；
   - MyMemory `quotaFinished: true` 触发独立冷却且不阻塞其他引擎；
   - 4 个引擎间缓存与冷却完全隔离。
2. **新增 `tests/phase1-regressions.test.mjs`**（或合并至合适测试文件）：
   - `canRetrySource(group, now)` 在 `error`、未到期 `cooldown`、已到期 `cooldown`、`ready`、`running`、`empty`、`cancelled` 下的精确返回值；
   - `selectPreferredAudioPlayer(sources, audioPlayers)`：次优先级来源先到、主优先级来源后到时，最终选中主优先级来源；
   - `preferencePanels` 泄漏回归：通过 `api.createApp` 调用 `mountPreferences(mockWin)` 后将 `mockWin.closed = true` 或触发 `unload`，再触发 `updateUI()`（如 `selectSource` / `scanFolder`），断言旧面板的 refresh 回调不再被调用；
   - `mountEnhancements` 在提供 `sources` + `onSources` 时不渲染重复的“词典查询顺序”区块，且调整统一来源顺序仍能正确触发 `onSources`；在省略 `sources` 时保留旧版回退。

---

## 3. 验收命令与门禁（全部通过后才可提交与推送）

```sh
npm test
npm run build
npm run build:site
git diff --check
```

额外静态自检：
- 确认 `scripts/prepare-zotero-verification.mjs:62-71` 依赖的 `src/main.js` 锚点语句未被意外改写：
  - `const origin = down;`
  - `if (stopped || ticket !== request || !enabled()) return;`
  - `if (word) void show(word,`
- 确认所有修改后的文件均为 LF 行尾（无 CRLF 警告）。
- 确认 `examples/interface-preview.js` 与 `examples/showcase.js` 构建（`npm run build:site`）零报错、不引入 Zotero 全局对象或 `.wasm` 进 `interface-preview`。

---

## 4. 交付与推送指令

1. 确认当前处于 `dev/v1.3.2-roadmap` 分支且 `git status` 无多余临时文件。
2. 提交清晰的 commit（建议拆为 1–2 个原子 commit，例如 `refactor(online): extract shared online-http adapter with cache and backoff` 与 `feat(popup): add manual source retry and fix panel leak and audio race`）。
3. 推送到开发分支：
   ```sh
   git push origin dev/v1.3.2-roadmap
   ```
4. 在回复中提供标准交付报告：
   - 变更文件清单及简要说明
   - 新增/修改的导出函数签名
   - 实际执行的命令与完整结果（`npm test` 通过数、`npm run build`、`npm run build:site`、`git diff --check`）
   - 任何需审核端重点关注的边界情况或限制
