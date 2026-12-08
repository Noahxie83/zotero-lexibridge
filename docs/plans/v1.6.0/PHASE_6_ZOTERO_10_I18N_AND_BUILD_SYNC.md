# Phase 6 计划书：Zotero 10 英文设置页 XUL 前缀修复、状态本地化与预览构建同步

> **触发来源**：Windows 端真机回归实测（Zotero `10.0.10` 独立隔离配置 + `D:\Eu_en` 真实词库，基线 `dev/v1.6.0-roadmap@b749b8b`）。
> **实测前提结论**：Phase 1–5 的核心功能与性能项（双附件第 3 页合并笔记防覆盖、`fallback` 终态计数与 `skipped`、牛津第 9 版 / TLD 大词典取消穿透与深分页、生词局部刷新与 Anki 语境首列、原生 `<audio>`/`<source>`/`.spx` 惰性加载、邻句上下文与短语/连字符词形、全部 5 个在线披露与 `Check resources` 脱敏摘要）均已在 Zotero `10.0.10` 中实测通过；但在 `en-US` 真机设置页下暴露出 **XUL 命名空间匹配失效**、**状态文本未随语言刷新** 与 **预览页面构建未同步** 三个待收尾缺陷。

---

## 一、真机复现缺陷清单

1. **【P0 · 阻塞英文界面】Zotero 10 设置页静态区在 `en-US` 下保持中文（64 段文本泄露）**
   - **根因**：`addon/content/preferences.xhtml` 在 XUL `<vbox>` 内使用了 `<html:section>`、`<html:details>`、`<html:p>`；在 Gecko/Zotero 10 真实 XUL DOM 中，这些节点的 `.tagName` 为 `"html:section"` / `"html:details"` / `"html:p"`（而 `.localName` 才是 `"section"` / `"details"` / `"p"`）。
   - `src/preferences-panel.js` 中 `applyStaticPreferences`（第 649、665、674、678 行）直接比较 `String(node?.tagName || '').toLowerCase() === 'section'` / `'p'` / `'details'`，在真实 Zotero 10 中全部返回 `false`，导致「查词方式 / 划选与批注说明 / 词典库 / 支持的格式与索引 / 查询与显示 / 当前词典的配套资源」整段静态区域在英文模式下保持中文，而仅 Node mock DOM 单测（`tagName: 'section'`）未能测出。

2. **【P0 · 英文状态文本泄露】`#local-mdx-status`、`role="status"` 与原生选择框/弹窗提示未随 `uiLanguage` 完整本地化**
   - **根因 A**：`src/main.js` 将 `status`（第 52、197、202、211、231、233、255、275、288 行）直接保存为已拼装的中文字符串（如 `"词典已就绪（238766 个词目）。"`、`"尚未选择词典。"`、`"正在建立词目索引…"`），`src/preferences-controller.js:179` 直接将其写入 `#local-mdx-status`，导致英文模式下仍显示中文词典就绪计数；`Zotero.PreferencePanes.register`（`src/main.js:308`）也固定注册 `'词译桥'`。
   - **根因 B**：`src/preferences-panel.js` 的 `<p role="status">`（第 181、188–190、925 行）在切语言前执行过操作（如显示 `"操作完成。"`）后，原地切换 `uiLanguage` 至 `en-US` 时未重新本地化或清理旧状态，英文界面底部仍残留 `"操作完成。"`。
   - **根因 C**：`src/preferences-controller.js` 的 FilePicker 标题/过滤器/校验提示与 `src/definition-view.js` / `src/native-render.js`（`（词形命中）`、`显示更多释义`、`播放发音`、`SPX/Speex 发音（插件离线解码）`、`正在读取发音…`、`正在播放发音`、`发音播放结束`、`发音播放失败：…`）在英文模式下仍输出中文。
   - **特别注意（防回退约束）**：`src/popup-controller.js:504-514` 目前通过字符串匹配 `'正在读取发音…'` 和 `'发音播放失败：播放权限被阻止'` 来抑制自动朗读遇权限拦截时的噪声提示（Phase 4B 回归单测依赖此行为）；若 `native-render.js` 本地化发音状态文本，**必须**同步让 `popup-controller.js` 兼容双语/结构化状态判定，绝不能破坏自动朗读静默处理测试。

3. **【P0 · 发布产物不同步】`docs/interface-preview.html` 未随 Phase 1–5 源码重构建**
   - 在 `dev/v1.6.0-roadmap@b749b8b` 运行 `npm run preview:ui` 会改写 `docs/interface-preview.html`（18,266 行 diff），说明预览页仍滞留在早期构建状态，必须在收尾提交中执行 `npm run build:site` 同步落盘。

---

## 二、分阶段执行范围

### Stage 6A（后端与核心本地化 · Codex `gpt-6.2-sol` `max`）

#### 任务目标
将 `src/main.js` 的词典加载状态改为按当前 `uiLanguage` 实时求值，本地化 `src/preferences-controller.js` 的文件选择器与错误提示，并使 `src/definition-view.js` / `src/native-render.js` / `src/popup-controller.js` 的词条展示与发音交互文案支持中英双语且不破坏 Phase 4B 自动朗读静默逻辑。

#### 允许修改的文件范围
- `src/main.js`
- `src/preferences-controller.js`
- `src/definition-view.js`
- `src/native-render.js`
- `src/popup-controller.js`
- `src/i18n-catalog.js`
- `addon/locale/zh-CN/lexibridge.ftl`
- `addon/locale/en-US/lexibridge.ftl`
- `tests/` 下对应单测（如 `tests/phase5b-i18n-resources-ui.test.mjs`、`tests/phase4b-render-view-audio.test.mjs` 等）

#### 具体设计要求
1. **`src/main.js` 状态惰性本地化与错误文案**：
   - 将 `let status` 改为结构化状态（或接收 `ui` 的函数，如 `{ key, params }` / `(ui) => ...`），覆盖 `尚未选择词典`、`正在建立词目索引`、`词典已就绪（{count} 个词目 / {format} · {count} 个词目）`、`读取失败`、`正在验证词典并建立索引`、`切换失败，保留原词典`、`此文件夹未找到支持的词典`、`正在读取词典文件夹`、`无法读取文件夹`。
   - `getStatus()` 依据当前 `createI18n(resolveUiLocale(getPref('uiLanguage'), Zotero?.locale))` 求值，使得打开设置页后实时切换 `uiLanguage` 时 `#local-mdx-status` 同步切换为英文/中文。
   - `Zotero.PreferencePanes.register`（第 308 行）的面板初始 `label` 按启动期 `resolveUiLocale(getPref('uiLanguage'), Zotero?.locale)` 取 `'LexiBridge'`（`en-US`）或 `'词译桥'`（`zh-CN`）。
2. **`src/preferences-controller.js` 双语选择器与提示**：
   - 通过 `activeUi()` 本地化 `chooseDictionary`、`chooseFile`、`chooseResources`、`exportWords`、`backupSettings`、`importSettings` 中的 FilePicker 标题、扩展名过滤说明、`Services.prompt.alert` 标题与用户可见错误文案。
3. **`src/definition-view.js` + `src/native-render.js` + `src/popup-controller.js` 弹窗与音频双语**：
   - `displayResults`、`prepareNativeDefinition`、`mountNativeDefinition` 接受可选 `i18n`（未传时默认 `createI18n('zh-CN')`，保持纯浏览器模块零 Zotero/IOUtils/Cu 依赖及既有测试 100% 兼容）。
   - 本地化：`（词形命中）` / `(word form)`、`显示更多释义` / `Show more definitions`、`原有排版显示失败…`、`资源目录候选…`、`<audio>` 按钮标签/提示（`播放发音` / `Play audio`、`SPX/Speex...`）、音频状态回调（读取中/播放中/结束/失败/权限被阻止）与 `img` 未找到提示。
   - **关键不变量**：`popup-controller.js` 中对 `onStatus` 的自动朗读静默判定（原第 504–514 行）须同时识别结构化或当前 `ui` 对应的状态文本（如通过 `t('audio-loading')` / `t('audio-permission-blocked')` 或传递元信息），确保自动朗读遇 `NotAllowedError` 时仍保持静默、手动点击播放时仍正常报错。
4. **Fluent 与目录同步**：所有新增键同步写入 `src/i18n-catalog.js`、`addon/locale/zh-CN/lexibridge.ftl`、`addon/locale/en-US/lexibridge.ftl`，保持双语键集合完全一致。

#### 验收标准
- `en-US` 模式下，模拟 `main.js`、`preferences-controller.js`、`definition-view.js`、`native-render.js`、`popup-controller.js` 渲染查词、词形命中、展开更多与原生 `<audio>` 交互，UI 可见文本与状态栏不含中文；
- 原有 Phase 4B 自动朗读权限静默单测与 Fluent 双语键一致性单测全绿；
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿。

---

### Stage 6B（前端 XUL 兼容修复、XUL 回归单测与预览同步 · AGY `gemini-4-neon` `high`/`xhigh`）

#### 任务目标
修复 `src/preferences-panel.js` 在真实 Gecko/Zotero XUL DOM（`html:` 前缀标签）下静态区翻译失效及 `role="status"` 残留中文的问题，补充 XUL 命名空间回归单测，并重建同步 `docs/` 预览构建产物。

#### 允许修改的文件范围
- `src/preferences-panel.js`
- `tests/phase5b-i18n-resources-ui.test.mjs`（以及必要时的 `examples/`）
- `docs/interface-preview.html`、`docs/assets/showcase.js`（由 `npm run build:site` 生成）

#### 具体设计要求
1. **修复 Gecko XUL `html:` 命名空间标签匹配**：
   - 在 `src/preferences-panel.js` 新增辅助函数：
     ```js
     const tagNameOf = node => String(node?.localName || node?.tagName || '').replace(/^html:/i, '').toLowerCase();
     ```
   - 在 `applyStaticPreferences`（原第 649、665、674、678 行）及面板中任何直接判断 `node.tagName` 的地方统一改用 `tagNameOf(node)`，确保在真实 Zotero 10 XUL DOM（`tagName: 'html:section'`、`localName: 'section'`）和 Node 测试 DOM（`tagName: 'section'`）下都能正确匹配并本地化全部 4 个静态区块、`<summary>` 与所有 `<html:p class="settings-help">` 说明段落。
2. **修复切换语言时 `<p role="status">` 状态栏残留**：
   - 在 `mountEnhancements` 中记录 `status` 的当前状态来源（如 `setStatus(resolverOrKey, isError)`，对 `settings-working`、`settings-done`、`Query sources updated.` 等内置消息保存本地化回调/键；或当 `ui.locale !== activeLocale` 时通过回调重新翻译或清空非错误状态），避免从 `zh-CN` 切换至 `en-US` 后继续显示 `"操作完成。"`。
3. **补充真实 XUL 前缀回归单测**：
   - 在 `tests/phase5b-i18n-resources-ui.test.mjs` 中新增测试：按照 `addon/content/preferences.xhtml` 的真实 DOM 形状构造带 `html:` 前缀的节点（`tagName: 'html:section'` / `'html:details'` / `'html:p'` / `'html:h3'` / `'html:summary'` / `'html:label'` 且 `localName` 为无前缀小写名），挂载 `mountEnhancements` 并从 `zh-CN` 切换至 `en-US`。
   - 断言全部静态标题、折叠说明、按钮、下拉选项（排除语言自称如 `简体中文` / `繁體中文` / `日本語` 与本地词典路径）以及 `status` 均切换为英文且 **0 中文字符泄露**。
4. **同步站点预览构建**：
   - 执行 `npm run build:site` 更新 `docs/interface-preview.html`（及按需更新 `docs/assets/showcase.js`），使仓库中的预览构建与最新源码完全一致。
   - 维持版本冻结红线（仍保持 `1.5.0` 不变）。

#### 验收标准
- 新增 XUL 前缀回归单测在 `npm test` 中通过；
- `npm test`、`npm run build`、`npm run build:site`、`git diff --check` 全绿；
- 最终交付后，可在 Windows Zotero `10.0.10` 独立隔离配置中复跑 `6-english-ui-and-resource-check` 确认 `englishPrefsChineseLeaksCount === 0`（除语种下拉框中的语言自称与用户本地路径外无任何中文残留）。
