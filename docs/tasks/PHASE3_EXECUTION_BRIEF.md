# Phase 3（`v1.4.0-a`）执行简报：性能、大词典内存与多卷资源 I/O 优化

> **适用分支**：`dev/v1.3.2-roadmap`（基于已审核通过的 Phase 2 基线 `55821c2`）
> **前置必读**：`docs/ROADMAP.md`（尤其是 Phase 0 已验证 API 白名单、纯浏览器模块边界与全局反模式红线）
> **目标范围**：Phase 2 审阅微调（`expandStyleSheet` 单反引号边界）+ 多分卷 MDD 两阶段查找与二分定位 + CSS AST 模板缓存与同窗口静态 Blob URL 池 + 大 MDX 纯内存按需块索引 + `DSLDictionary` 字节偏移按需读取 + 扩展合成性能基准脚本。

---

## 0. 本阶段分工与红线约束

### 推荐执行端工具分配
- **Codex CLI 主导完成本阶段全部 5 项任务（3.0–3.4）**：全部属于解析器、资源加载、内存缓存与基准脚本改动，无新增 UI 布局/样式重构。
- **无需 agy CLI 介入**（若最后顺手用 `npm run build:site` 验证纯浏览器打包兼容性，验证完毕后务必还原生成的 `docs/assets/showcase.js*` 与 `docs/interface-preview.html`，保持工作区只含源码/测试/基准变更）。

### 严格禁止事项（违反即退回）
1. **严禁**任何形式的磁盘持久化词典索引缓存（违背 `docs/RESOURCE_SUPPORT.md`）；大 MDX 按需索引必须严格纯内存、有界淘汰。
2. **严禁**整包解压 MDD；所有 MDD 读取仍按需解压单块并受现有字节/块上限约束。
3. **严禁**在浏览器安全模块（`src/mdx.js`, `src/block-filter.js`, `src/resources.js`, `src/native-render.js`, `src/word-search.js`）中引入任何 `Zotero`/`IOUtils`/`ChromeUtils`/`Services`/`Cu`/Node API。
4. **严禁**改动 `addon/manifest.json`、`package.json` 版本号、`updates.json`，**严禁**改动 `scripts/prepare-zotero-verification.mjs:63-67` 依赖的 5 处追踪子串锚点，**严禁**推送或强推 `main`。
5. **严禁**破坏已有公开 API 的向后兼容契约或已有回归测试直接访问的内部字段：
   - `tests/regressions.test.mjs:116-191`（`MDDArchive` 直接手写 `_keyBlocks = [{ first, last }]`、`lookupStats`、`_keyCache`、`_lookupCache`、`LocalResources.archives/locations/errors`、`ResourceScope` 无 `staticPool` 时关闭即 revoke）；
   - `tests/features.test.mjs:82-100`（`ResourceScope` 共享 `96 MiB / 256 URLs` 弹窗预算、同步 `browseWords` 签名）；
   - `tests/improvements.test.mjs:44-72`（损坏词典在 `scanFolder`/`selectDictionary` 立即拒收、MDD Bloom Filter 跳过已检块）；
   - `tests/formats.test.mjs:65-110`（DSL 编码、Dictzip/Gzip、注释、子词条、转义与告警）。

---

## 1. 任务清单（严格按 TDD：先补失败测试 → 实现 → 全部转绿）

### Task 3.0：修复 `expandStyleSheet` 单个字面反引号吞掉后续有效宏的边界（Phase 2 审阅微调）
- **目标文件**：`src/mdx.js`（`expandStyleSheet`, 约 L134-162）
- **问题根因**：
  当前循环末尾执行 `marker = html.indexOf("`", end + 1);`。当合法宏之前出现单个未配对的字面反引号（如 ``a ` note `1`bold``）或未知宏紧邻有效宏（如 `` `unknown``1`bold``）时，本次扫描到的 `end` 恰好是下一个有效宏 `` `1` `` 的起始反引号；从 `end + 1` 起找会直接跳过该有效宏。
- **具体要求**：
  1. 将 `marker = html.indexOf("`", end + 1);` 调整为 `marker = rule ? html.indexOf("`", end + 1) : end;`（由于 `end > marker` 严格递增，循环必然终止且无回溯风险）。
  2. 在测试中补充断言：
     - ``a ` note `1`bold`` 保留前置 ``a ` note `` 并正常展开 `` `1` ``；
     - `` `unknown``1`bold`` 保留 `` `unknown`` 并展开 `` `1` ``；
     - `` `unknown` text `1`bold`` 保留 `` `unknown` text `` 并展开 `` `1` ``。

---

### Task 3.1：多分卷 MDD 两阶段查找 + 预计算块边界与单调二分定位
- **目标文件**：`src/mdx.js`（`MDDArchive`）、`src/resources.js`（`LocalResources`）
- **现状问题**：
  1. `MDDArchive._lookupBytesKey` 每次查找都会对全部 `_keyBlocks` 重新调用 `resourceKey(block.first)` / `resourceKey(block.last)` 并线性遍历。
  2. `LocalResources.read` 顺序调用各卷 `archive.lookupBytes(key)`；一旦目标资源位于 `.2.mdd` 而不在 `.mdd` 的块边界内，`.mdd` 会立刻进入 `remaining` 兜底循环，把卷 1 的全部 keyBlock 解压一遍后才去查卷 2。
- **具体要求**：
  1. **预计算块边界与单调二分（`src/mdx.js`）**：
     - 在 `MDDArchive` 中新增惰性边界准备方法 `_prepareBlockBounds()`：仅当 `this._boundsSource !== this._keyBlocks` 时遍历一次 `this._keyBlocks`，为每块计算并缓存 `firstKey = resourceKey(block.first)`、`lastKey = resourceKey(block.last)`，同时检测整体单调性 `_blocksMonotonic`（要求每块 `firstKey <= lastKey` 且所有相邻块满足 `prev.lastKey <= curr.firstKey`）。
     - 之所以按 `this._boundsSource !== this._keyBlocks` 懒准备，是为了 100% 兼容 `tests/regressions.test.mjs:151-152` 直接 `new MDDArchive({})` 并手写 `archive._keyBlocks = [{ first, last }]` 而不经过 `_open()` 的测试场景。
     - 当 `_blocksMonotonic === true` 时，使用二分查找定位所有满足 `firstKey <= key && key <= lastKey` 的 `candidates` 块（注意处理相邻块共享同一边界键的情况：先二分找首个 `lastKey >= key` 的位置，再向后收集所有 `firstKey <= key` 的块）；当 `_blocksMonotonic === false` 时退回线性分区 `candidates` 与 `remaining`。
  2. **两阶段分卷查找（`src/mdx.js` + `src/resources.js`）**：
     - 为 `MDDArchive.lookupBytes(path, { phase = 'all' } = {})` 增加 `phase` 参数：
       - `'all'`（默认，向后兼容）：先查 `candidates`，再查 `remaining`；
       - `'candidates'`：仅查 `candidates` 块；
       - `'fallback'`：仅查不在 `candidates` 内的 `remaining` 块。
     - 缓存与统计契约：
       - 若 `_lookupCache.has(key)`：命中正条目则直接返回字节；命中负条目（`null`）则无论何种 `phase` 均直接返回 `null`。
       - `phase === 'candidates'` 未命中时，**仅当 `remaining` 为空（全卷块已在候选集中查完）** 才允许写入负缓存 `_rememberLookup(key, null)`；否则严禁写入负缓存，以免误杀 Phase 2 对非标准排序分卷的兜底查找。
       - `phase === 'fallback'` 或 `'all'` 未命中时写入负缓存 `_rememberLookup(key, null)`。
       - 保留 Bloom Filter（`_filters`）跳过逻辑与 `lookupStats` 统计；`phase !== 'fallback'` 时递增 `lookupStats.lookups`（避免一次多卷查找重复计两次）。
     - 在 `LocalResources.read(key)` 中：
       - 若仅有 1 个未尝试分卷，保持单次 `_readLocation(location, key)`（与 mock `_archive` 完全兼容，不增加调用次数）。
       - 若有多个未尝试分卷：
         - **Phase 1**：依次对各未尝试分卷调用 `candidates` 阶段查找；任一分卷命中即 `_remember(normalized, location)` 并返回；若某分卷读取/打开失败，记录到 `this.errors` 并在 Phase 2 跳过（避免重复尝试和重复报错）。
         - **Phase 2**：仅当 Phase 1 全部未命中时，对 Phase 1 无报错且支持 `phase` 查找的 `MDDArchive` 实例依次执行 `fallback` 阶段查找（扫描 `remaining` 块），保持非标准排序 MDD 的 100% 兼容性。

---

### Task 3.2：CSS AST 模板缓存 + 同窗口有界静态资产 Blob URL 池
- **目标文件**：`src/native-render.js`、`src/resources.js`、`src/definition-view.js`、`src/main.js`、`tests/fixtures.mjs`
- **现状问题**：
  1. 原生排版每次查词都会把词典动辄数百 KB 的外部 `.css` 重新走一遍 `css-tree` 的 `parseCSS` → `walkCSS` → `generateCSS`。
  2. 词典共用的字体（`.woff2`/`.ttf`）和小图标精灵每次开关弹窗或切词都要重新读 MDD 并 `createObjectURL` / `revokeObjectURL`。
- **具体要求**：
  1. **CSS 解析模板缓存**：
     - 将 `DictionaryStyles.rewrite(...)` 拆分为「**纯解析编译模板**」与「**按当前 `ResourceScope` 实例化槽位**」两步：
       - 编译产物为可复用模板对象（不可变分片 `chunks` + 有序槽位 `slots`：`@import` 槽位含 `href` 与条件包裹元数据、`url(...)` 槽位含 `reference` 与所属 `@font-face` `src` 分组索引 + `fontGroups: [{ local }]`）。
       - 编译过程必须 100% 保留原有行为：剥离 `@charset`/`@namespace`、剥离 `xhtml:`/`xhtml|` 命名空间前缀、保留 `@import` 的 `@media`/`@supports`/`@layer` 条件包裹、保留 `#fragment` URL 不改写、保留 `@font-face` 备选源的 `missing` vs `optionalMissing` 判定逻辑。
       - 生成占位符必须检查不与源 CSS 文本冲突；实例化 `url(...)` 槽位时，若 URL 含空白/引号/括号/反斜杠则安全加引号转义，否则保持与 `css-tree` 一致的简洁输出（保证 `tests/regressions.test.mjs:185` 的 `/blob:images\/bg.png/` 等断言通过）。
     - 模板缓存存储：
       - 挂在 `LocalResources` 上（如内部有界缓存，并在 `LocalResources.close()` 中立即清空），或对无缓存挂点的 mock `resources` 对象以 `WeakMap` 管理。
       - 严格有界：最多缓存 `32` 份外部样式表模板且原始字节累计 `<= 8 MiB`（LRU 淘汰）；可选同时缓存小段内嵌 `<style>` 模板（例如单段 `<= 256 KiB`、上限 32 条）。
       - 外部样式表命中缓存时，仍须累计 `this.loaded` / `this.total` 并检查单文件 `4 MB`、累计 `12 MB`、导入深度 `12`、导入数 `64` 与循环导入 `ancestors` 限制，不得因命中缓存而绕过安全限额；命中缓存后**不再重复调用 `resources.read` 和 `parseCSS`/`walkCSS`/`generateCSS`**。
  2. **同窗口有界静态资产 Blob URL 池（`StaticAssetPool`）**：
     - 在 `src/native-render.js` 实现并导出浏览器安全的 `StaticAssetPool`（同步在 `tests/fixtures.mjs` 导出供单测使用）：
       - 构造：`new StaticAssetPool(win, { maxEntries = 128, maxBytes = 24 * 1024 * 1024, maxImageBytes = 256 * 1024, maxFontBytes = 4 * 1024 * 1024 } = {})`。
       - **池化白名单**：仅限字体（`mime.startsWith('font/')` 或 `.ttf/.otf/.woff/.woff2` 且 `bytes.length <= maxFontBytes`）及小图片/图标（`mime.startsWith('image/')` 且 `bytes.length <= maxImageBytes`）。**绝不池化**音频、Speex 解码 WAV 或超大图片。
       - **键隔离**：按 `(resources, normalizedKey)` 隔离（不同词典的同名 `icon.png` 绝不串用）。
       - **引用计数与有界 LRU 淘汰**：活跃 `ResourceScope` 借用条目时 `refs++`，关闭时 `refs--`；超出 `maxEntries` 或 `maxBytes` 时按 LRU 仅淘汰 `refs === 0` 的空闲条目并立即调用 `win.URL.revokeObjectURL(url)`；若全池均处于活跃借用状态导致无法腾出空间，则本次回退为该 `ResourceScope` 自有非池化 URL（受既有 96 MiB / 256 URLs 弹窗限额保护）。
       - **双端生命周期回收（严禁泄漏）**：
         - `LocalResources` 维护关联清理回调集合（如 `onClose(fn)` 返回退订函数）：当 `LocalResources.close()` 执行时，立即回收并 `revokeObjectURL` 该 `LocalResources` 在所有窗口池中的全部条目；
         - 当阅读器窗口卸载（`session.cleanup()`）或调用 `staticPool.close()` 时，立即 `revokeObjectURL` 池中全部条目、清空映射并从所有 `LocalResources` 退订（防止 `LocalResources` 持有 dead `win` 引用）。
       - **与 `ResourceScope` / `displayResults` / `main.js` 集成**：
         - `ResourceScope` 保持原有前 4 参数 `(resources, win, makeURL, budget)` 100% 兼容，第 5 参数可选传 `{ staticPool }`；未传 `staticPool` 时行为零变化。
         - 借用池内 URL 时仍计入当前弹窗 `budget`（上限 `96 MiB / 256 URLs`），并在 `scope.close()` 时归还 `budget` 计数且释放池引用（不 revoke 池内 URL）；同弹窗内重复查同资源仍复用同一 URL 不重复扣预算。
         - `displayResults` 接受可选 `staticPool` 并透传给 `ResourceScope`；`src/main.js` 的 `attach()` 为每个阅读器 `win` 创建一个 `StaticAssetPool`，传入 `displayResults`，并在 `session.cleanup()` 中调用 `staticPool.close()`。

---

### Task 3.3：大 MDX 纯内存按需块索引 + `DSLDictionary` 字节偏移按需读取
- **目标文件**：`src/mdx.js`、`src/dsl.js`、`src/indexed-dictionary.js`、`src/word-search.js`、`src/main.js`
- **现状问题**：
  1. `MDXDictionary._open()` 对所有 MDX 均全量解压全部 keyBlocks 并构造完整 `this._keys` Map，10 万–50 万词条的大型学术词典（如 OALD / ODE / 大型医学词典）会瞬间占用数百 MB 堆内存并卡顿数秒。
  2. `DSLDictionary.open()` 调用 `readWhole` 后把整个词典全文字符串常驻 `dictionary.text`，即使底层已支持 Dictzip 随机读也会长期占满内存。
  3. `MDictContainer.clearCache()` 与 `IndexedDictionary.clearCache()` 未释放已排序的 `_sortedKeys` / `sorted` 数组。
- **具体要求**：
  1. **`MDXDictionary` 纯内存按需块索引（`src/mdx.js`）**：
     - `MDXDictionary.open(source, { lazyThreshold = 50_000 } = {})`（保持 1 参数调用默认 `lazyThreshold = 50_000`）。
     - `this.count <= lazyThreshold` 时保持原有全量内存索引路径（`this._lazy = false`, `this.stats.lazy = false`），小/中型词典零回归。
     - `this.count > lazyThreshold` 时启用纯内存按需模式（`this._lazy = true`, `this.stats.lazy = true`）：
       - `_open()` 仍完整校验文件头、keyHeader、keyInfo、keyBlocks 元数据与 recordBlocks 偏移表（损坏文件仍第一时间抛错），但**跳过全量 keyBlocks 解压循环**。
       - 为每个 keyBlock 预计算规范化边界 `firstKey = this._normalize(block.first)`、`lastKey = this._normalize(block.last)`；当 `this._stripKey` 开启时，额外预计算保留标点的小写边界 `rawFirst` / `rawLast`（避免 `-` 在 ASCII 中位于字母前导致如 `"a-z"`..`"aa"`..`"b-a"` 区间漏判），并计算单调性标记。
       - 复用与 `MDDArchive` 相同的纯内存有界结构：`8 MiB` 解压 keyBlock LRU 缓存（`_keyCache` + `_keyPending` 去重，每块解析为条目数组及块内 `Map<normalizedKey, Entry[]>`）、`4 MiB` 块级 Bloom Filter（`_filters`，使用 `src/block-filter.js`）、`1 MiB / 2048` 项查词位置 LRU 缓存（`_lookupCache`）。
       - **懒查词语义必须与全量模式 100% 等价**：
         - 候选块覆盖 `firstKey <= key <= lastKey`（以及 `_stripKey` 下的原始小写边界范围）；若候选块未命中，再用 Bloom Filter 跳过已检块做兜底扫描（兼容非标准排序 MDX）；
         - 若跨相邻块存在同一规范化键的多条词目，必须合并所有匹配块中的条目；
         - 精确大小写优先、大小写折叠次之、共享 `start` 偏移去重、块尾条目向后块查询首个 `start > entry.start` 确定 `end`、`@@@LINK=` 跳转与循环检测、`StyleSheet` 宏展开，全部与全量模式保持一致。
       - 懒模式下的 `browseWordsAsync` 与 `spellingSuggestions`：
         - 保留同步 `browseWords(prefix, offset, limit)` 契约不变（全量模式直接返回；懒模式可返回空结果避免误用阻塞）；
         - 在 `MDictContainer` / `MDXDictionary` 上新增 `async browseWordsAsync(prefix = '', offset = 0, limit = 30, { maxBlocks = 64 } = {})`：非懒模式直接返回 `this.browseWords(prefix, offset, limit)`；懒模式按前缀定位候选起始块，按需解压不超过 `maxBlocks` 个块，去重收集 `offset + limit + 1` 个匹配词目并返回 `{ words, more }`。
         - 在 `src/main.js:406-421`（`onBrowse`）中将 `renderPage` 改为 `async`，优先使用 `await dictionary.browseWordsAsync(prefix, offset, 30)`（`await` 后重检 `ticket !== request || !current.host.isConnected`）。
         - 在 `src/word-search.js`（`spellingSuggestions`）中：
           - 非懒词典（`!dictionary._lazy`）**完全保持 Phase 2 同步 Edit-1 + 兜底路径不变**；
           - 懒词典（`dictionary._lazy` 且具备 `browseWordsAsync`）**绝不**执行数百次跨块 Edit-1 探测，改为使用有界 `await dictionary.browseWordsAsync(target.slice(0, 2), 0, 2000, { maxBlocks: 16 })`（不足 `limit` 且未取消时再查 `target[0]`，总块数有界），对候选词执行 Damerau-Levenshtein 评分并尊重 `cancelled()` 与 `yieldControl`。
       - **缓存释放**：
         - `MDictContainer.clearCache()` 同时释放 `this._sortedKeys = undefined`，并清理懒模式下的 `_keyCache`、`_keyPending`、`_lookupCache`、`_filters` 及对应字节计数；
         - `IndexedDictionary.clearCache()` 同时释放 `this.sorted = undefined`。
  2. **`DSLDictionary` 字节偏移按需读取（`src/dsl.js`）**：
     - 改造 `DSLDictionary.open(fs, path, guard)`：
       - 先读取文件开头最多 `4096` 字节探测 BOM 与编码（`UTF-16LE`、`UTF-16BE`、`UTF-8`、`windows-1250`、`windows-1251`、`windows-1252`，复用原有 `#SOURCE_CODE_PAGE` 校验逻辑）；
       - 分块单遍扫描 `source`（如 `256 KiB` 块，每次读取后调用 `guard()`），在字节层/代码单元层跟踪逻辑行、`\r\n`/`\r`/`\n`、跨行 `{{...}}` 注释及 `\` 转义，提取 `#NAME`、`#INCLUDE` 校验、主词目与 `@` 子词条，仅将 `{ headword, byteStart, byteEnd, base }` 写入 `this._keys`；
       - 保留原有安全校验（单条释义 `<= 4 MiB`、词目总数 `< 2_000_000`、缺少 `#NAME` / 含 `#INCLUDE` / 词头位置错误 / 缺词目或缺释义均与原错误文案一致）；
       - **扫描完成后不保留全文缓冲和 `dictionary.text`**（实例上保留 `this._source` 与 `this._decoder` / `this._encoding`，`this.text` 为 `undefined`）；
       - `lookup(word)` 时仅调用 `await this._source.read(entry.byteStart, entry.byteEnd - entry.byteStart)` 读取命中的单条字节区间，解码、去除未转义 `{{...}}` 注释、规范换行后交给 `dslMeaning(...)`；
       - `clearCache()` 调用 `this._source?.clearCache?.()` 与 `super.clearCache()`。
       - 注意：对普通 `.dsl` 和随机访问 Dictzip `.dsl.dz` 均可突破常驻全文内存限制；非 Dictzip 的普通 `.gz` 经 `gzipSource` 解压仍受 `MAX_TEXT_FILE` 保护。

---

### Task 3.4：扩展合成性能基准脚本
- **目标文件**：`scripts/benchmark-query-sources.mjs`（并更新 `docs/verification/query-performance.json`）
- **具体要求**：
  - 保留原有 5 词典 × 2000 词目冷/热查询基准，并在同一报告中新增以下 3 组**纯合成数据微基准**（清晰标注 `synthetic: true` 与 `scope` 说明，不作真实商业词库承诺）：
    1. `multiVolumeMddMiss`：2 卷生成 MDD（卷 1 含 2000 键、卷 2 含目标键），记录 `elapsedMs`、`volume1KeyBlocksDecompressed`（须为 `0`）、`volume2KeyBlocksDecompressed`。
    2. `nativeStyleAndPool`：含 120 条 CSS 规则 + `@font-face` + 小图标的合成样式表，连续 20 次 `prepareNativeDefinition`，对比冷首次与热复用平均耗时（`coldMs` / `warmAvgMs`）及 `createObjectURL` 调用总次数。
    3. `largeMdxLazy`：60,000 词目生成 MDX，对比 `eager`（`lazyThreshold: Infinity`）与 `lazy`（默认 `50_000`）的 `openMs`、`retainedHeapDeltaBytes`、`coldLookupMs`、`hotLookupMs`、`keyBlocksDecompressed`。

---

## 2. 新增测试建议与覆盖清单

建议新增专项测试文件 `tests/phase3-performance.test.mjs`，覆盖：
1. Task 3.0：`expandStyleSheet` 在单反引号、未知宏紧邻有效宏、未知宏隔开有效宏时的展开正确性。
2. Task 3.1：
   - 两卷 MDD 命中卷 2 时，卷 1 `keyBlocksDecompressed === 0`；
   - 两卷 MDD 卷 1 为非标准排序且卷 2 缺失时，Phase 2 兜底仍命中卷 1；
   - 单调边界多块 MDD 跨块重复键命中 + 手动构造无 `firstKey` 的 `_keyBlocks` 仍正常工作。
3. Task 3.2：
   - 同一外部 CSS 多次 `prepareNativeDefinition`：仅首次读取/解析，输出、条件 `@import`、`missing`/`optionalMissing` 一致；`LocalResources.close()` 后重新解析；
   - `StaticAssetPool`：复用字体与 `<= 256 KiB` 图片，不池化 `> 256 KiB` 图片和音频；达到上限淘汰空闲项并 revoke；活跃借用项不被驱逐；弹窗 `budget` 开关归零；`LocalResources.close()` 与 `staticPool.close()` 双路径均全量 revoke 且不重复出错。
4. Task 3.3：
   - 大 MDX 懒模式（`lazyThreshold: 10`）与全量模式在普通查词、跨块重复键、共享偏移、`@@@LINK=`、循环跳转、`StyleSheet`、StripKey 连字符词条、非标准排序上的输出 100% 一致，且冷查解压块数远少于总块数；
   - 懒模式 `browseWordsAsync` 分页与 `more` 标志、`spellingSuggestions` 有界块读取与取消；
   - `clearCache()` 释放 `_sortedKeys` / `sorted` 及全部懒缓存；
   - `DSLDictionary`（UTF-8 / UTF-16LE / UTF-16BE / Dictzip `.dsl.dz` / 普通 `.gz`、跨行 `{{...}}` 注释、`@` 子词条）不再保留 `dictionary.text`，且单次 `lookup()` 仅读取对应字节范围（用计数 `fs.read` 断言！）。

---

## 3. 执行端必跑验收门禁（全部通过后方可推送）

```bash
npm test
npm run build
npm run build:site
node scripts/benchmark-query-sources.mjs
git diff --check
```

验收检查项：
- `npm test` 全部通过（0 fail），并报告新旧测试总数变化；
- `npm run build` 产出 `dist/lexibridge-1.3.1.xpi` 无错误，且 `addon/content/plugin.js` 中 `scripts/prepare-zotero-verification.mjs:63-67` 5 个锚点全部完整存在；
- `npm run build:site` 成功编译无错误；**验证完毕后请 `git checkout -- docs/assets/showcase.js docs/assets/showcase.js.map docs/interface-preview.html`（若被构建改动）避免无意义的网页构建大 diff 混入本阶段提交**；
- `node scripts/benchmark-query-sources.mjs` 跑通且 `volume1KeyBlocksDecompressed === 0`、lazy 60k `openMs` 与堆增量明显优于 eager；
- 推送到 `origin/dev/v1.3.2-roadmap`（严禁动 `main`），完成后回复审核端：commit hash、变更文件列表、测试总数及基准关键数字摘要。
