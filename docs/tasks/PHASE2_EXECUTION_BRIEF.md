# Phase 2（`v1.3.2-b`）执行简报：学术查词质量与 MDX StyleSheet 兼容

> **适用分支**：`dev/v1.3.2-roadmap`（基于 Phase 1 已审核通过的提交 `dceda42`）
> **推荐分工**：本阶段 95% 为纯算法、PDF 几何解析与 MDX 容器解析，推荐由 **Codex CLI 主导完成并运行全套验证**，最后按需由 **agy CLI** 复核 `npm run build:site` 生成的网页展示页无回归并推送。
> **严禁操作**：禁止推送/修改 `main`；禁止修改版本号（`package.json` / `addon/manifest.json`）与 `updates.json`；禁止在浏览器共享模块（`src/mdx.js` 等）引入 Zotero/Node 专属 API。

---

## 0. 执行前必读文件（先读后改）

1. `docs/ROADMAP.md`（Phase 0 浏览器安全模块清单与全局红线）
2. `docs/FORMAT_SUPPORT.md`、`docs/SELECTION_LOOKUP.md`
3. 目标源码：`src/mymemory-translate.js`、`src/youdao-translate.js`、`src/morphology.js`、`src/word-at-point.js`、`src/selection-query.js`、`src/mdx.js`、`src/word-search.js`、`src/indexed-dictionary.js`
4. 既有契约测试（**必须保持全部兼容**）：
   - `tests/online-http.test.mjs`（L74-89）
   - `tests/features.test.mjs`（**L14-20 词形断言**，特别注意 `L18: wordForms('state-of-the-art') -> []`；**L94-100 拼写建议断言**）
   - `tests/improvements.test.mjs`（**L16-29 `wordAtPoint` 软连字符与上下文断言**）
   - `tests/mdx.test.mjs`、`tests/fixtures.mjs`（`makeDictionary` 构建器）
   - `scripts/prepare-zotero-verification.mjs`（L62-71 锚点不可破坏）

---

## 1. 任务清单（严格按 TDD：先红后绿）

### Task 2.0：Phase 1 审阅收尾的 2 处极小修补
1. **`src/mymemory-translate.js:13`**：
   - 将 `if (data.quotaFinished !== false)` 恢复为 `if (data.quotaFinished !== undefined && data.quotaFinished !== false)`，避免缺失 `quotaFinished` 字段的畸形对象 `{}` 或 `{ responseStatus: 403 }` 误报配额耗尽并触发 60 秒冷却。
   - 同步更新 `tests/online-http.test.mjs:81` 并补一条断言：MyMemory 收到 `{}` 时抛 `PROVIDER_ERROR` 且**不**进入冷却（下一次请求仍可正常发出）。
2. **`src/youdao-translate.js:13-15`**：
   - 恢复受限错误码提示（仅保留安全字符 `const code = typeof data.errorCode === 'string' || typeof data.errorCode === 'number' ? String(data.errorCode).replace(/[^\w-]/g, '').slice(0, 16) : '';`），有合法码时返回 `'有道翻译服务返回错误（' + code + '）。'`，不泄露任何响应体文本。

### Task 2.1：学术英语词形还原补强（`src/morphology.js`）
- **现有基线**：`src/morphology.js:2-31`（仅处理基本 `-s/-es/-ies/-ied/-ves/-ing/-ed` 与约 45 个不规则词，且正则 `/^[a-z]{2,64}$/` 直接拒绝所有格与连字符）。
- **实现要求**：
  1. **所有格剥离**：输入末尾带 `'s` 或 `’s`（如 `Newton's`、`model's`、`authors's`）时，先将剥离 `'s` 后的词干加入候选，并对该词干继续做常规词形还原（如 `models'` 已在取词时去尾 `'`，`model's` → `model`）。
  2. **二段连字符复合词尾词还原**：仅针对**单连字符二段词**（`/^[a-z]{2,30}-[a-z]{2,30}$/`，如 `fine-tuned` → `fine-tune`、`cross-validated` → `cross-validate`、`self-supervised` → `self-supervise`）对其后半词运行单词词形还原并拼回前缀。**多段连字符词（如 `state-of-the-art`）继续返回 `[]`**，确保 `tests/features.test.mjs:18` 断言不被破坏！
  3. **补充派生与屈折规则**：
     - 比较级/最高级 `-er` / `-est`（`word.length > suffix.length + 2`）：去后缀 `base`、`base + 'e'`、去双写辅音（`bigger` → `big`）、`ier`/`iest` → `y`（`heavier` → `heavy`、`easiest` → `easy`）；
     - 副词 `-ly` / `-ally`（`word.length > 4`）：`ily` → `y`（`easily` → `easy`）、`ally` → `al`（`empirically` → `empirical`、`statistically` → `statistical`）、`ly` 去尾（`rapidly` → `rapid`）；
     - `-ck` 动词（`cking` / `cked` → `c`，如 `mimicked` → `mimic`、`panicking` → `panic`）。
  4. **补全学术复数与高频不规则动词表**：
     - 希腊/拉丁学术复数：`hypotheses`→`hypothesis`、`theses`→`thesis`、`syntheses`→`synthesis`、`parentheses`→`parenthesis`、`bases`→`basis`/`base`、`crises`→`crisis`、`diagnoses`→`diagnosis`、`foci`→`focus`、`radii`→`radius`、`stimuli`→`stimulus`、`nuclei`→`nucleus`、`loci`→`locus`、`formulae`→`formula`、`appendices`→`appendix`、`vertices`→`vertex`、`vortices`→`vortex`、`spectra`→`spectrum`、`strata`→`stratum`、`bacteria`→`bacterium`、`media`→`medium`、`errata`→`erratum`、`addenda`→`addendum`、`corrigenda`→`corrigendum`、`alumni`→`alumnus`、`fungi`→`fungus`、`larvae`→`larva`、`vertebrae`→`vertebra`；
     - 常见不规则动词：`held`→`hold`、`led`→`lead`、`fed`→`feed`、`met`→`meet`、`meant`→`mean`、`built`→`build`、`spent`→`spend`、`sent`→`send`、`lent`→`lend`、`bent`→`bend`、`dealt`→`deal`、`drawn`/`drew`→`draw`、`grown`/`grew`→`grow`、`shown`→`show`、`thrown`/`threw`→`throw`、`driven`/`drove`→`drive`、`chosen`/`chose`→`choose`、`broken`/`broke`→`break`、`spoken`/`spoke`→`speak`、`frozen`/`froze`→`freeze`、`proven`→`prove`、`arisen`/`arose`→`arise`、`risen`/`rose`→`rise`、`fallen`/`fell`→`fall`、`borne`/`bore`→`bear`、`bound`→`bind`、`ground`→`grind`、`wound`→`wind`、`struck`→`strike`、`stuck`→`stick`、`spun`→`spin`、`sought`→`seek`、`taught`→`teach`、`caught`→`catch`、`fought`→`fight`、`understood`→`understand`、`stood`→`stand`、`lost`→`lose`、`paid`→`pay`、`laid`→`lay`、`lain`→`lie`、`sat`→`sit`、`undergone`/`underwent`→`undergo`、`withstood`→`withstand`、`overcame`→`overcome`。
  5. **严格保持既有约束**：`wordForms()` 仍返回去重后最多 **8** 个候选（`forms.slice(0, 8)`），优先保留不规则表与高置信屈折形式；`lookupWithForms` 仍坚持“原词精确命中优先于词形还原”，且短语（含空格）返回 `[]`。

### Task 2.2：单击 PDF 跨行连字符自动拼接（`src/word-at-point.js`）
- **现有基线**：`src/word-at-point.js:82-143`（遇到 `lineBreakAfter` 即截断，仅返回半词）；`src/selection-query.js:24-38`（`queryFromText` 已完整支持将 `transfor-\nmation` 展开为 `['transfor-mation', 'transformation']`）。
- **实现要求**：
  1. 在 `fromCharacterGeometry()`（`src/word-at-point.js:136-143`）得到同行词区间 `[start, end)` 后，检查跨行连字符两种方向（均要求 **无 `paragraphBreakAfter`** 且两行处于**同一栏合理行距内**）：
     - **向前续接（点了行尾上半词 `transfor-`）**：若区间末尾（含 `end - 1` 紧邻的连字符 `[- \u00ad\u2010\u2011]`，注意 `ignorable` 软连字符或行尾连字符可能标记 `lineBreakAfter`）位于行尾且存在紧随的下一行首字母字形（跳过纯空白/非连字符的 `ignorable` 字符），且两行满足几何同栏校验（下一行首字 `y` 位于上一行之下且行距 `<= 3 * lineHeight`，且下一行首字 `x` 不跨越明显双栏右移间隙，如 `nextBox.left <= prevLineRight` 且没有反向大幅上跳），则向后收集下一行首词 `[nextStart, nextEnd)`。
     - **向后回溯（点了次行首下半词 `mation`）**：若 `start` 是该行首词，且前一有效字形带 `lineBreakAfter`（无 `paragraphBreakAfter`）并且为连字符 `[- \u00ad\u2010\u2011]`，满足同样的同栏行距校验，则向前收集上一行尾词 `[prevStart, prevEnd)`。
  2. **返回值精确约定（重要！避免破坏既有单测）**：
     - **同行软连字符**（如 `tests/improvements.test.mjs:24` 的 `trans\u00adformation` 无 `lineBreakAfter`）：行为保持 100% 不变，仍返回 `'transformation'`；
     - **跨行软连字符**（`\u00ad`）：软连字符纯属排版断词符，直接拼接返回 `'transformation'`；
     - **跨行显式连字符**（`-` / `\u2010` / `\u2011`，可能既是断词 `transfor-\nmation` 也可能是真复合词 `well-\nknown`）：保留 `-\n` 返回 `'transfor-\nmation'`（确保拼接后长度 `<= 128` 且两侧均为有效词），由下游 `queryFromText()` 自动生成 `['transfor-mation', 'transformation']` 双候选！
     - `onContext({ pageIndex, start, end })` 更新为覆盖拼接后的完整起止字符下标；绝不修改 PDF DOM 或选区。

### Task 2.3：MDX `<StyleSheet>` 反引号宏展开（`src/mdx.js` + `docs/FORMAT_SUPPORT.md`）
- **现有基线**：`src/mdx.js:173-187`（解析 `this.header` 属性）、`src/mdx.js:332-334`（`_entryHTML(entry)`）。
- **实现要求**：
  1. 在 `MDictContainer._open()` 解析 `this.header.StyleSheet`（标准 MDict 格式：按 `\r?\n` 分行，忽略尾部空行，每 3 行为一组 `[key, begin, end]`，要求 `key` 非空且不含反引号；上限最多 1024 条规则，单条 `begin`/`end` 长度上限 4096 字符；解析异常或非法行安全跳过而非崩溃）。
  2. 新增 `expandStyleSheet(html, rules)`（或在 `_entryHTML()` 中调用）：
     - 若 `!this._styleSheet?.size` 或 `!html.includes('\`')`，零开销直接返回原文；
     - 按 MDict 规范单遍线性扫描 `` `key` ``：仅当 `key` 在 `this._styleSheet` 中存在时才替换（未知 `` `...` `` 保留字面文本）；遇到新命中的 `key` 时先输出前一个打开样式的 `end`，再输出新样式的 `begin` 并记录当前待闭合的 `end`；扫描结束后若有未闭合 `end` 则追加闭合；
     - 严格限制展开后长度 `<= MAX_ENTRY`（超限抛出明确错误，防恶意放大攻击）。
  3. 展开后的 HTML 照常进入 `parse5`（`renderDefinition` / `prepareNativeDefinition`），确保 `<script>` / `onclick` 等恶意宏定义被完全剔除。
  4. 扩展 `tests/fixtures.mjs:43-44` 的 `makeDictionary(pairs, { ..., styleSheet })` 可选参数（不改变既有默认签名），便于单测构造带 `StyleSheet` 头的真实 MDX 二进制夹具。
  5. 同步更新 `docs/FORMAT_SUPPORT.md:11` 说明已支持 MDX `StyleSheet` 反引号宏（安全边界不变）。

### Task 2.4：拼写建议升级为 Damerau-Levenshtein + Edit-1 直查（`src/word-search.js`、`src/mdx.js`、`src/indexed-dictionary.js`）
- **现有基线**：`src/word-search.js:1-23`（纯 Levenshtein + `browseWords(target[0], 0, 8000)` + `browseWords('', 0, 2000)`）。
- **实现要求**：
  1. 将 `editDistance(a, b, limit = 2)` 升级为带早停剪枝的 **Optimal String Alignment（受限 Damerau-Levenshtein）**：相邻两字符换位（`a[i-1] === b[j-2] && a[i-2] === b[j-1]`）代价为 `1`（例如 `editDistance('netwrok', 'network') === 1`、`editDistance('recieve', 'receive') === 1`），同时保持 `editDistance('cat', 'elephant') === 3`（即 `limit + 1`）。
  2. 为 `MDXDictionary`（`src/mdx.js`）与 `IndexedDictionary`（`src/indexed-dictionary.js`）增加 O(1) 可选查询方法 `exactHeadword(word)`：直接查 `this._keys.get(this._normalize(word))?.[0]?.headword`（或 `this.displayKeys.get(normalizedWord(word))`），**不触发 `_sortedKeys` / `this.sorted` 全量排序**。
  3. 在 `spellingSuggestions(dictionary, word, { cancelled, yieldControl, limit = 5 })` 中：
     - **阶段 1（Edit-1 直查，当 `typeof dictionary.exactHeadword === 'function'`）**：对 `target`（小写英文 `3..40` 字母）生成所有距离为 1 的变体（删除 1 字符、相邻换位、a–z 替换、a–z 插入），直接调用 `dictionary.exactHeadword(variant)` 收集精确命中的真实词目（距离 `score = 1`，去重且排除与 `target` 自身相同的词），过程中同样遵守 `cancelled()` 检查。这一步耗时 < 0.1ms，**天然覆盖首字母拼错**（如 `phychology` → `psychology`、`knowledg` → `knowledge`）且**完全不触发大词典 `_sortedKeys` 全表排序**！
     - **阶段 2（回退前缀扫描）**：仅当阶段 1 命中数 `< limit` 时，才继续执行现有的有界 `browseWords` 扫描补充距离 `<= 2` 的候选（合并去重，按 `score` 升序、再按字母序排序取前 `limit`）。

---

## 2. 必须新增的单元测试（先红后绿）

1. **在 `tests/online-http.test.mjs`** 补充 MyMemory 缺失 `quotaFinished` 的 `{}` 不误触发冷却的断言。
2. **新增 `tests/phase2-lookup-quality.test.mjs`**，全面覆盖：
   - **词形还原**：所有格（`Newton's`、`model's`）、单连字符复合词（`fine-tuned`、`cross-validated`）、多段连字符保持空（`state-of-the-art`）、比较级/最高级（`larger`/`heavier`/`bigger`/`simplest`）、副词（`empirically`/`statistically`/`easily`）、`-ck`（`mimicked`/`panicking`）、学术复数（`hypotheses`/`foci`/`radii`/`vertices`/`spectra`/`formulae`/`appendices`）、不规则动词（`held`/`drawn`/`chosen`/`arisen`/`withstood`）、`<= 8` 数量上限。
   - **单击跨行断词**：点击行尾 `transfor-` 与次行首 `mation` 均能拼接并经 `queryFromText` 产出 `['transfor-mation', 'transformation']`；跨行软连字符 `\u00ad` 直接返回 `'transformation'`；同行软连字符回归保持 `'transformation'`；有 `paragraphBreakAfter` 或跨双栏（明显 x 跳变 / 行距过大）时**拒绝误拼**；`onContext` 区间正确。
   - **MDX `StyleSheet` 宏**：单标签、多标签切换自动闭合、结尾自动闭合、未知 `` `99` `` 保留原文、超长恶意展开触发长度保护、宏内 `<script>`/`onclick` 经 `renderDefinition` 与 `prepareNativeDefinition` 被完全过滤。
   - **拼写建议**：`editDistance('recieve', 'receive') === 1`；首字母拼错（如 `phychology` → `psychology`）在大型/首字母不匹配词典中精准命中；当 Edit-1 命中足够（如 `>= limit`）时**不触发** `dictionary._sortedKeys` 全量排序；Edit-2 回退与 `cancelled` 取消仍正常工作。

---

## 3. 验收命令与门禁（全部通过后才可提交与推送）

```sh
npm test
npm run build
npm run build:site
git diff --check
```

额外自检：
- 确认 `src/mdx.js`、`src/word-at-point.js`、`src/morphology.js`、`src/word-search.js` 均为纯浏览器安全模块，不含 `Zotero`/`IOUtils`/`Node` 专属 API；
- 确认 `scripts/prepare-zotero-verification.mjs:63-67` 的 5 条 E2E 注入锚点在 `addon/content/plugin.js` 中全部命中；
- 注意 `npm run build:site` 会更新 `docs/assets/showcase.js*` 与 `docs/interface-preview.html`，若未涉及页面视觉改动，提交前请执行 `git checkout -- docs/assets/showcase.js docs/assets/showcase.js.map docs/interface-preview.html` 保持 diff 干净（构建验证通过即可，发布阶段统一刷新静态站点产物）。

---

## 4. 交付与推送指令

1. 在 `dev/v1.3.2-roadmap` 提交清晰的原子 commit（如 `fix(online): guard missing MyMemory quotaFinished` 与 `feat(lookup): expand morphology, click hyphenation, MDX StyleSheet and spelling search`）。
2. 推送到开发分支：
   ```sh
   git push origin dev/v1.3.2-roadmap
   ```
3. 返回标准交付报告（变更文件、导出变更、完整命令输出与测试数、边界说明）供审核端审查。
