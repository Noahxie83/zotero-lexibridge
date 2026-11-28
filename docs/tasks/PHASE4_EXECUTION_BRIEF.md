# Phase 4（`v1.4.0-b`）执行简报：架构模块化、1200 字符智能分流/多语言、紧凑弹窗与阅读体验升级

> **适用分支**：`dev/v1.3.2-roadmap`（基于已审核通过的 Phase 3 基线 `6a8866a`）
> **前置必读**：`docs/ROADMAP.md`（Phase 0 白名单、浏览器安全模块边界、全局反模式红线）与 `docs/QUERY_SOURCE_CONTRACT.md`
> **已批准的 v2 契约演进**：
> 1. 在线翻译长度上限与本地词典解耦，放宽至 **1200 字符**（本地词典保持 256 字符 / 16 词），新增**词/句智能分流**与**多目标语言**；
> 2. 放宽弹窗标题栏拖拽热区，允许按住 `词译桥` 标题文字拖动（须与 `docs/QUERY_SOURCE_CONTRACT.md`、`tests/popup-position.test.mjs`、`scripts/prepare-zotero-verification.mjs` 锁步更新）。

---

## 0. 双 CLI 协作顺序与文件边界（避免冲突，零合并痛苦）

本阶段强烈建议按 **Stage 4A（Codex CLI 先行）→ Stage 4B（agy CLI 接力）** 两步串行推送到 `dev/v1.3.2-roadmap`（与 Phase 1 完全一致，彻底避免重叠文件冲突）：

| 阶段 | 执行工具 | 负责任务 | 核心修改文件 |
| --- | --- | --- | --- |
| **Stage 4A** | **Codex CLI** | Task 4.0（Phase 3 审阅微调）、Task 4.1（v2 契约 + 1200 字符/智能分流/多目标语言 + Backup v1）、Task 4.2（`main.js` 拆分为 4 模块） | `src/mdx.js`, `src/selection-query.js`, `src/online-http.js`, `src/online-engine-catalog.js`, `src/online-translators.js`, `src/google-translate.js`, `src/edge-translate.js`, `src/youdao-translate.js`, `src/mymemory-translate.js`, `src/query-sources.js`, `src/settings-backup.js`, `addon/prefs.js`, `src/main.js`, `src/reader-session.js`（新）, `src/popup-controller.js`（新）, `src/preferences-controller.js`（新）, `docs/QUERY_SOURCE_CONTRACT.md`, 对应单测 |
| **Stage 4B** | **agy CLI** | Task 4.3（紧凑 Chrome + 来源胶囊栏 + fallback 折叠）、Task 4.4（放宽拖拽 + 边角缩放 + iframe 双击查词 + 保色深色模式）、Task 4.5（设置页控件 + `interface-preview.js` 同步） | `src/render.js`, `src/query-controls.js`, `src/appearance.js`, `src/appearance-settings.js`, `src/popup-position.js`, `src/native-render.js`, `src/popup-controller.js`, `src/preferences-panel.js`, `addon/content/preferences.xhtml`, `examples/interface-preview.js`, `scripts/prepare-zotero-verification.mjs`, `tests/popup-position.test.mjs`, `tests/phase4-ui.test.mjs`（新） |

### 全局红线（双端共同遵守）
1. **在线来源默认关闭**：`smartRouting` 仅对**用户已启用**的来源生效，**严禁**向任何未启用的在线引擎发请求，**严禁**自动重试/域名轮换/静默跨引擎回退。
2. **诊断区零高度守则**：`ready`/`idle`/`queued`/`running`/`cancelled` 状态下诊断区必须保持 `hidden` 且 0 布局高度。
3. **纯浏览器安全边界**：`selection-query.js`、`render.js`、`appearance.js`、`appearance-settings.js`、`popup-position.js`、`query-controls.js`、`online-engine-catalog.js`、`preferences-panel.js`、`native-render.js`、`mdx.js` 均不得引入 Zotero/IOUtils/Node API；`examples/interface-preview.js` 链路**严禁**传递引入 `speex.js`（`build-interface-preview.mjs` 无 `.wasm` loader）。
4. **Backup Format v1 向后兼容**：`version` 保持 `1`，新增偏好键全部可选，旧备份缺省时不得覆盖用户当前值。
5. **严禁修改版本号、`updates.json` 或推送 `main`**。

---

## 1. Stage 4A（Codex CLI）：核心逻辑、v2 契约与 `main.js` 模块拆分

### Task 4.0：修复大 MDX 懒索引在 `StripKey="Yes"` 真实词典上的全块扫描退化（Phase 3 审阅微调）
- **目标文件**：`src/mdx.js`（`_lazyEntries` 约 L551-580、`browseWordsAsync` 约 L592-616）、`tests/phase3-performance.test.mjs`
- **问题根因**：
  真实英文 MDX（如 OALD / LDOCE / ODE）默认开启 `StripKey="Yes"` 且含 `a-bomb`/`a.m.` 等带标点词条；由于 ASCII 排序中 `-`/`.` 在字母前，去标点后的 `_headBounds.monotonic` 往往为 `false`（即便保留标点的小写边界 `_rawBounds.monotonic` 为 `true`）。当前 `_lazyEntries` 第 573 行写 `if (!found.length || !this._headBounds.monotonic)`，会导致命中 `candidates` 后仍然强行解压全部剩余 keyBlocks！
- **具体要求**：
  1. 在 `_lazyEntries(word, key)` 中：当 `candidates` 已命中（`found.length > 0`）时，若 `this._headBounds.monotonic` 为真，**或者** `this._rawBounds?.monotonic` 为真且 `found` 中已包含与 `word` 大小写折叠一致的词目（`entry.headword.normalize('NFC').toLowerCase() === rawHeadword(word)`，因为 `_lookup` 本就会优先保留精确/大小写折叠命中），则**直接停止，不再扫描 `remainingBlocks`**！
  2. 在 `browseWordsAsync` 中：若 `this._headBounds.monotonic || this._rawBounds?.monotonic` 为真（前缀无标点或按原始排序单调），满足 `matches.size > start + size` 时同样可提前结束（同时保证跨标点词条不丢顺序）。
  3. 在 `tests/phase3-performance.test.mjs` 新增回归测试：构造含 `'a-z'`, `'aa'` 与 `'term000'..'term119'` 的 `StripKey="Yes"` 排序词典（`keyBlockSize: 3`, `lazyThreshold: 10`），验证 `lookup('term090')` 仅解压 `<= 2` 个 keyBlocks（而非全量 41 块），同时 `lookup('az')` 与 `lookup('aa')` 结果与 eager 模式一致。

---

### Task 4.1：v2 契约演进 — 1200 字符解耦、词/句智能分流、多目标语言与 Backup v1
- **目标文件**：
  - `docs/QUERY_SOURCE_CONTRACT.md`（文末追加 `## Contract v2 evolution (Phase 4, 2026-11)` 章节，保留原有 v1 历史基线记录不删改）
  - `src/selection-query.js`
  - `src/online-http.js`、`src/online-engine-catalog.js`、`src/online-translators.js`
  - `src/google-translate.js`、`src/edge-translate.js`、`src/youdao-translate.js`、`src/mymemory-translate.js`
  - `src/query-sources.js`
  - `src/settings-backup.js`、`addon/prefs.js`
- **具体要求**：
  1. **输入长度解耦与查询分类（`src/selection-query.js`）**：
     - 定义 `MAX_LOCAL_TEXT = 256`、`MAX_LOCAL_WORDS = 16`、`MAX_TRANSLATION_TEXT = 1200`；将 `rangeText` 中字符跨度上限从 `1024` 放宽到 `2048`，`selectionSignature` 中单段文本切片同步放宽到 `1200`。
     - 新增并导出 `classifyQuery(query)`，并在 `queryFromText(value, source)` 返回对象中附带 `kind: 'word' | 'phrase' | 'sentence'`：
       - `translationText` 经 NFC、移除不可见字符（`\u00ad\u200b\ufeff`）、折叠空白、trim 后：若为空或长度 `> 1200`，返回 `null`；
       - 本地词典候选 `candidates` 仍严格遵守 `<= 256` 字符且 `<= 16` 词且含字母（`\p{L}`）；**当 `translationText` 合法（`<= 1200` 字符）但超出本地词典上限时，不再返回 `null`，而是返回 `{ text: translationText, candidates: [], translationText, source, kind: 'sentence' }`（供在线来源翻译）**；
       - 当 `candidates.length > 0` 时分类规则：
         - `'word'`：仅 1 个空白分词且不含句子结束标点；
         - `'sentence'`：空白分词 `> 4`，或（空白分词 `>= 3` 且含句末/分句标点如 `[.?!。？！；;]`）；
         - `'phrase'`：其余多词短语（2–4 词）。
       - 注意同步更新 `tests/regressions.test.mjs:238` 与 `tests/query-integration.test.mjs:10`：确认 `257` 字符与 `17` 词现在返回 `candidates: []` 且 `kind: 'sentence'`，而 `1201` 字符返回 `null`。
  2. **词/句智能分流（`src/query-sources.js`）**：
     - 扩展 `querySources(query, sources, { load, mode = 'single', forms = true, smartRouting = true, targetLanguage = 'zh-CN', scope, onUpdate, translate })`：
       - **本地来源遇 `candidates.length === 0`**（超出本地 256 字符 / 16 词限制的纯长句）：本地来源不触发无意义的词典查词，直接标记 `status: 'empty'` 并写入 `warnings: ['文本超过本地词典长度限制（最多 256 字符 / 16 词），仅用于在线翻译。']`（不报错、不污染 `errors`）。
       - **智能分流顺序**（仅当 `smartRouting === true` 且 `mode !== 'single'` 且 `sources` 同时包含已启用的本地与在线来源时）：
         - `kind === 'sentence'` 时，将已启用的 `online` 来源排在 `local` 来源之前（保持各自内部的用户相对顺序）；
         - `kind === 'word' | 'phrase'` 时，保持本地与在线的既有用户顺序（或确保本地优先于在线？——**规则**：保持用户配置顺序不变，仅在 `kind === 'sentence'` 时将已启用的在线来源提升至本地之前，避免意外打乱用户在单词查询时手动排定的来源顺序！）。
       - **绝不触碰未启用的在线来源**；`single` 模式仍严格只查第一个来源（若用户当前选中的是本地词典且拖选了长句，`candidates` 为空时由 UI 提示可切换或开启在线翻译）。
       - 将 `targetLanguage` 通过 `translate(query, source, scope, { targetLanguage })` 透传给在线适配器（同时兼容旧 3 参数调用，默认 `'zh-CN'`）。
  3. **多目标语言与 1200 字符在线适配（`src/online-http.js` + 4 适配器 + `src/online-engine-catalog.js`）**：
     - 支持目标语言枚举：`export const TARGET_LANGUAGES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de'];`（默认 `'zh-CN'`）。
     - `src/online-http.js`：
       - 将输入长度检查从 `text.length > 256 || words > 16` 放宽为 `typeof text !== 'string' || text.length > 1200`（移除 16 词硬拦截，仍拒绝 `\0` 与空串）；
       - **缓存键必须包含目标语言**（如 `cacheKey = targetLanguage + '\0' + text`），防止切换目标语言后命中旧语言缓存！
       - 透传 `targetLanguage` 给 `request(text, targetLanguage)` 与 `parseResponse(result, source, providerCooldown, targetLanguage)`。
       - 同步更新 `tests/online-http.test.mjs:106`（`x.repeat(1201)` 触发 `INVALID_QUERY`，`x.repeat(600)` 正常请求）。
     - 4 引擎目标语言映射（保持默认 `'zh-CN'` 下的请求 URL/表单/返回值与旧版 **100% 字节级一致**，确保 `tests/zotero-integration.js` 及现有测试零回归）：
       - **Google** (`src/google-translate.js`): `tl` 直接映射 `zh-CN` / `zh-TW` / `en` / `ja` / `ko` / `fr` / `de`；
       - **Microsoft Edge** (`src/edge-translate.js`): `zh-CN → zh-Hans`, `zh-TW → zh-Hant`, 其余直传 `en`/`ja`/`ko`/`fr`/`de`，校验响应 `to` 匹配映射后的 `target`；
       - **Youdao** (`src/youdao-translate.js`): `zh-CN → zh-CHS`, `zh-TW → zh-CHT`, 其余直传 `en`/`ja`/`ko`/`fr`/`de`，校验响应 `data.to`（如返回）匹配映射后的 `target`；
       - **MyMemory** (`src/mymemory-translate.js`): 目标语言非 `en` 时使用 `langpair=en|<target>`（如 `en|zh-CN`, `en|zh-TW`, `en|ja`...）；当 `targetLanguage === 'en'` 时使用 `langpair=zh-CN|en`（若输入纯 ASCII 且不含非拉丁文字则直接抛 `UNSUPPORTED_LANGUAGE` 清晰提示“MyMemory 英译英不支持，请切换目标语言或翻译源”，不发无效外网请求）。
     - 更新 `src/online-engine-catalog.js` 中 4 个引擎的 `disclosure` 文案，如实披露“最多 1200 字符”及 MyMemory 的语言对方向说明。
  4. **新增偏好与 Backup Format v1 兼容（`addon/prefs.js` + `src/settings-backup.js`）**：
     - `addon/prefs.js` 增加默认值：
       - `pref("extensions.zotero.localMDXClick.targetLanguage", "zh-CN");`
       - `pref("extensions.zotero.localMDXClick.autoPronounce", false);`
       - `pref("extensions.zotero.localMDXClick.smartRouting", true);`
     - `src/settings-backup.js`：
       - 将 `'targetLanguage'`, `'autoPronounce'`, `'smartRouting'` 加入 `SETTING_KEYS`；
       - `autoPronounce`、`smartRouting` 校验为 `boolean`；`targetLanguage` 校验为 `['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de']` 枚举；
       - `version` 保持 `1`，旧备份缺少这 3 个键时不注入默认值（保留用户当前设置）。

---

### Task 4.2：拆分 `src/main.js` 为清晰职责模块
- **目标文件**：`src/main.js`、`src/popup-controller.js`（新）、`src/reader-session.js`（新）、`src/preferences-controller.js`（新）
- **具体要求**：
  1. 将原 `src/main.js`（843 行）拆分为 4 个低耦合模块：
     - `src/main.js`：应用状态根、词典库扫描/选择/池生命周期（`DictionaryPool` / `ResourcePool`）、`start()` / `stop()` 与对外的 `createApp(env, pluginID)` 完整兼容 API（所有现有返回方法和 `Zotero.LocalDictionary` / `Zotero.LocalMDXClick` 入口保持 100% 不变）；
     - `src/popup-controller.js`：弹窗 `show()` 渲染管线、来源分区创建、渐进式更新、单来源重试、冷却倒计时、词目浏览、拼写建议、以及：
       - 接入 `targetLanguage`、`smartRouting` 传给 `querySources`；
       - 接入 `autoPronounce`：当偏好开启且首个含音频的本地来源就绪时，对该次弹窗**最多自动触发一次** `playPreferred()`（若因浏览器自动播放策略抛出 `NotAllowedError` 则静默降级、不污染错误态）；
       - 为 Stage 4B 预留清晰回调/接口（如弹窗边角缩放结束回调 `onResizeEnd(width, height)` 写入 `popupWidth`/`popupHeight` 偏好）；
     - `src/reader-session.js`：阅读器 `attach()`、指针单击/拖选状态机、快捷键、划选集成菜单、工具栏按钮与 `StaticAssetPool` 生命周期（**完整保留 `scripts/prepare-zotero-verification.mjs:63-65` 所需的 3 处精确代码语句：`const origin = down;`、`if (stopped || ticket !== request || !enabled()) return;`、`if (word) void show(word,`**）；
     - `src/preferences-controller.js`：`mountPreferences()`、`updateUI()` 中的设置窗刷新、文件选择器（`chooseDictionary`/`chooseFile`/`chooseResources`）、导出/备份/导入逻辑。
  2. 拆分后必须 100% 通过所有现有集成与回归测试（含 `tests/phase1-regressions.test.mjs`, `tests/improvements.test.mjs`, `tests/regressions.test.mjs`, `tests/query-integration.test.mjs`），并新增 `tests/phase4-routing-and-langs.test.mjs` 覆盖 1200 字符、智能分流、4 引擎多语言与缓存隔离、Backup v1、自动朗读只触发一次及失败降级。

---

## 2. Stage 4B（agy CLI）：紧凑弹窗、交互升级、保色深色模式与预览同步

> **前置条件**：在 Stage 4A 提交之后执行（`git pull --ff-only origin dev/v1.3.2-roadmap`），直接基于 `src/popup-controller.js` 与模块化后的代码工作。

### Task 4.3：紧凑弹窗 Chrome + 来源胶囊栏 + `fallback` 未命中折叠
- **目标文件**：`src/render.js`、`src/query-controls.js`、`src/appearance.js`、`src/popup-controller.js`
- **现状痛点**：
  当前弹窗顶部由 `header` + `query-form`（含独立 label）+ `query-navigation` + `dictionary-choice` + `selection-tools` 多层堆叠，默认 580px 高度被 Chrome 占去约 240–280px，释义正文窗口偏窄；联合查询缺少快速定位来源的导航；`fallback` 模式下前序未命中词典仍占整块空白区域。
- **具体要求**：
  1. **紧凑顶栏与控件整合**：
     - 将导航按钮（`←`/`→` 历史返回前进，带 `aria-label` 与 `title`）、`固定`、关闭 `×` 收拢至单行紧凑顶栏（`header`），减少约 100–120px 垂直占用；
     - 搜索行（`.query-form`）去掉多余块级 label 占位（保留 `aria-label` 与 `placeholder="输入单词、词组或短句"`），`input.maxLength = 1200`，把“浏览词目”以紧凑次按钮集成到搜索行或工具条中，保留全部既有 `current.queryInput` / `current.collectButton` / `current.noteButton` / `current.audioButton` / `current.replayButton` / `current.setDiagnostics` 属性与无障碍属性。
     - 保持 `ready`/`idle`/`queued`/`running`/`cancelled` 时诊断区 `details.query-diagnostics` 始终 `hidden` 且 0 布局高度。
  2. **多来源胶囊栏（`.source-pills`）**：
     - 当一次查询包含 `>= 2` 个来源（`all` 或 `fallback` 多来源展示）时，在正文顶部呈现一行横向可滚动紧凑胶囊条（每个胶囊显示来源短名与状态点：排队/查询中/命中/空/失败/冷却）；
     - 点击任意胶囊平滑滚动聚焦到对应 `[data-source-id]` 分区（`scrollIntoView({ block: 'nearest' })`），并设置 `aria-current="true"` 高亮当前焦点胶囊；单来源查询时胶囊栏 `hidden`。
  3. **`fallback` 未命中折叠（`.fallback-skipped`）**：
     - 在 `mode === 'fallback'` 下，当存在前序 `empty` 来源且后续来源已命中或正在查时，将连续未命中来源折叠为一条紧凑可展开摘要（如 `<details class="fallback-skipped"><summary>已跳过 N 个未命中来源</summary>...</details>`），不再以完整空白 section 挤压正文首屏；若最终全部来源均未命中，仍正常显示未找到提示与拼写建议。

---

### Task 4.4：放宽标题栏拖拽热区 + 边角自由缩放 + iframe 双击链式查词 + 保色深色模式
- **目标文件**：`src/popup-position.js`、`src/render.js`、`src/appearance.js`、`src/appearance-settings.js`、`src/native-render.js`、`src/popup-controller.js`、`scripts/prepare-zotero-verification.mjs`、`tests/popup-position.test.mjs`
- **具体要求**：
  1. **放宽标题栏拖拽热区（锁步更新契约、测试与 E2E 锚点）**：
     - 在 `src/popup-position.js` 中，将 `event.target !== header` 升级为：允许从 `header` 空白区或非交互子元素（特别是标题 `h2` `词译桥`）发起拖拽，仅拦截交互控件（`button, input, select, textarea, a, [role="button"]`，兼容无 `closest` 方法的测试 mock Node：`const interactive = t => /^(button|input|select|textarea|a)$/i.test(t?.tagName || '') || t?.role === 'button'`，逐级检查或 `event.target.closest?.(...)`）；
     - CSS 为 `header` 和 `header h2` 设置 `cursor: grab; user-select: none;`（拖拽中 `cursor: grabbing`），按钮仍 `cursor: pointer`；
     - **必须锁步更新**：
       - `scripts/prepare-zotero-verification.mjs:66`：将注入追踪钩子的子串替换为与 `src/popup-position.js` 新拖拽入口完全匹配的精确字符串（执行 `npm run build` 后验证 5/5 锚点全部命中！）；
       - `tests/popup-position.test.mjs:68-84`：改为断言**从 `h2` 标题按下可正常启动拖拽**，而从 `button`、`input`、`select` 及右键/非主指针按下仍不可启动拖拽。
  2. **边角自由缩放手柄（`[data-mdx-resize]`）**：
     - 在 `src/render.js` 的 `.card` 右下角添加轻量缩放手柄（`div.resize-handle[data-mdx-resize]`，`cursor: nwse-resize`，`aria-hidden="true"`）；
     - 在 `src/popup-position.js` 中支持可选 `resizeHandle` 与 `onResizeEnd(width, height)` 回调：
       - 指针拖动实时更新 `.card` 的 `width`（夹紧 `320..1000` 且不超出 `win.innerWidth - left - 8`）和 `maxHeight` / `height`（夹紧 `240..1000` 且不超出 `win.innerHeight - top - 8`），支持 `pointercapture` + `window` 兜底，拖拽期间禁用 `user-select`，结束/取消/失焦/清理时完整移除监听；
       - 拖动结束时调用 `onResizeEnd?.(Math.round(width), Math.round(height))`，由 `popup-controller.js` 持久化到 `popupWidth`/`popupHeight` 偏好。
  3. **原生排版 iframe 内双击链式查词（`src/native-render.js`）**：
     - 在 `mountNativeDefinition` 的 `frameDoc` 上监听 `dblclick`：
       - 若点击位于 `[data-mdx-audio],[data-mdx-entry],[data-mdx-anchor]` 内部则直接返回（不干扰发音/词条链接）；
       - 读取 `frameDoc.defaultView?.getSelection?.()?.toString().trim()`，若非空、长度 `<= 80` 且包含字母（`/\p{L}/u.test(word)`），触发 `onEntry?.(word)` 进入弹窗内链式查词（自动保留弹窗位置并写入历史栈，按返回即可回到原词条）。
  4. **保色深色模式（`src/appearance-settings.js`）**：
     - 改进 `nativeAppearanceCSS({ theme: 'dark', fontSize })`：
       - 保留精确子串 `color-scheme:dark`（确保 `tests/features.test.mjs:24` 通过！）；
       - 采用保色反相滤镜策略：对根文档应用 `html{color-scheme:dark;background:#1c2128!important;filter:invert(.92) hue-rotate(180deg)}` 并对媒体元素二次反相恢复真彩 `img,video,canvas,picture{filter:invert(1) hue-rotate(180deg)}`（避免原版 `body *{color:inherit!important}` 把 OALD/LDOCE/ODE 的词性色标、蓝紫例句、红绿标签全部抹成单调灰白）；
       - 保留 `theme === 'original'` 且 `fontSize === 16` 时返回空串 `''` 的原样保真契约。

---

### Task 4.5：设置页新增控件与 `interface-preview.html` 同步
- **目标文件**：`src/preferences-panel.js`、`addon/content/preferences.xhtml`、`examples/interface-preview.js`
- **具体要求**：
  1. 在 `src/preferences-panel.js` 的「阅读外观与发音」与「查询与翻译」区域新增 3 个控件并接入 `fields` 刷新同步：
     - **在线翻译目标语言**（`targetLanguage` select：`简体中文 (zh-CN)` / `繁體中文 (zh-TW)` / `English (en)` / `日本語 (ja)` / `한국어 (ko)` / `Français (fr)` / `Deutsch (de)`）；
     - **查到词时自动朗读首选发音**（`autoPronounce` select 或 checkbox，默认关闭）；
     - **长句自动优先在线翻译**（`smartRouting` select 或 checkbox，默认开启，附简短提示“仅使用已启用的在线来源”）。
  2. 更新 `addon/content/preferences.xhtml` 第 15 行说明文字，准确描述本地词典上限（256 字符 / 16 词）与在线翻译上限（1200 字符短句/段落）。
  3. 同步更新 `examples/interface-preview.js`：
     - 支持预览新版紧凑弹窗 Chrome、缩放手柄、来源胶囊栏预览态以及设置页新增的 3 项偏好；
     - 确认 `examples/interface-preview.js` 绝不传递引入 `speex.js`；
     - 运行 `npm run build:site` 验证无报错（**验证完后按惯例还原自动生成的 `docs/assets/showcase.js*` 与 `docs/interface-preview.html`，或若希望随本阶段提交更新的 `docs/interface-preview.html`，仅提交明确验证过的产物并在交付摘要中说明**——建议：**本阶段先还原自动生成产物，待 Phase 7 发布门禁统一生成发布版站点资产，保持审核 diff 干净可读**）。

---

## 3. 验收门禁（Stage 4A 与 Stage 4B 各自提交前均需全绿）

```bash
npm test
npm run build
npm run build:site
git diff --check
```

- 检查 `addon/content/plugin.js` 中 `scripts/prepare-zotero-verification.mjs:63-67` 的 5 处注入锚点全部精确存在（尤其是 Stage 4B 同步更新后的第 4 处拖拽锚点）；
- 还原 `npm run build:site` 产生的 `docs/assets/showcase.js`、`docs/assets/showcase.js.map`、`docs/interface-preview.html`（保持 diff 聚焦源码、契约与测试）；
- 严禁修改版本号、`updates.json` 或推送 `main`；
- Stage 4A（Codex）与 Stage 4B（agy）完成后均推送到 `origin/dev/v1.3.2-roadmap`，随后通知审核端 `"Phase 4 已推送，请审核"`，并附 commit hashes、变更文件列表及 `npm test` 通过总数。
