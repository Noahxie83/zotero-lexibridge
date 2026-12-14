<p align="center">
  <img src="docs/assets/cover.jpg" alt="LexiBridge 词译桥：查一个词，读懂下一句。在 Zotero 中连接本地词典与在线翻译。" width="100%">
</p>

<h1 align="center">LexiBridge · 词译桥</h1>

<p align="center">
  <b>Zotero 10 查词、翻译与语境释义插件</b><br>
  本地词典的深度，在线翻译与 AI 语境的广度——查词、译句、批注与生词，全部留在阅读里。
</p>

<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases/latest"><img alt="最新版本" src="https://img.shields.io/badge/release-v1.6.0-246a96?style=flat-square"></a>
  <a href="https://zoteroplugins.org/p/zotero-lexibridge"><img alt="Zotero Plugins Atlas 评级 A（推荐）" src="https://zoteroplugins.org/badge/zotero-lexibridge.svg"></a>
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases"><img alt="GitHub 发布文件累计下载次数（含更新）" src="https://img.shields.io/github/downloads/Noahxie83/zotero-lexibridge/total?style=flat-square&color=246a96&label=downloads"></a>
  <a href="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml"><img alt="构建状态" src="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml/badge.svg"></a>
  <br>
  <img alt="支持 Zotero 10 系列" src="https://img.shields.io/badge/Zotero-10.*-536575?style=flat-square">
  <img alt="支持阅读器" src="https://img.shields.io/badge/Reader-PDF%20%C2%B7%20EPUB%20%C2%B7%20Snapshot-536575?style=flat-square">
  <img alt="双语界面" src="https://img.shields.io/badge/UI-中文%20%C2%B7%20English-536575?style=flat-square">
  <a href="LICENSE"><img alt="GPL 3.0 or later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-536575?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases/latest"><img alt="下载安装包" src="docs/assets/button-download.svg" height="40"></a>
  &nbsp;
  <a href="https://noahxie83.github.io/zotero-lexibridge/lexibridge/"><img alt="体验交互示例" src="docs/assets/button-demo.svg" height="40"></a>
  &nbsp;
  <a href="docs/USER_GUIDE.md"><img alt="阅读使用指南" src="docs/assets/button-guide.svg" height="40"></a>
</p>

<p align="center">
  <a href="#160-核心亮点">1.6.0 亮点</a> ·
  <a href="#实际操作演示">交互演示</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#查询方式与在线翻译">翻译与 AI</a> ·
  <a href="#本地能力与词典格式">本地词典</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="RELEASE_NOTES.md">发布说明</a> ·
  <a href="docs/USER_GUIDE_EN.md">English User Guide</a>
</p>

---

**LexiBridge（词译桥）** 在 Zotero 的 **PDF、EPUB 与网页快照** 阅读器中连接 **MDX、StarDict、DSL** 本地词典与可选的在线翻译 / **BYOK & 本地 Ollama** 语境释义。所有在线来源默认关闭，可完全离线使用；覆盖升级无缝保留词典路径、生词与资源配置。

## 1.6.0 核心亮点

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>多阅读器与学术查词</h4>
      <ul>
        <li>支持 Zotero 10 系列的 <b>PDF、EPUB 与网页快照</b>，点击与划选独立开关。</li>
        <li>补强 <b>PDF 邻句上下文提取、连字符原拼写优先</b>、短语末词变形、MDX <code>&lt;StyleSheet&gt;</code> 宏与 Damerau–Levenshtein 拼写建议。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h4>在线翻译与 BYOK / Ollama</h4>
      <ul>
        <li>在线查询上限放宽至 <b>1200 字符</b>，支持 <b>7 种目标语言</b>、长句自动优先在线、终态来源计数与单来源手动重试。</li>
        <li>可选 <b>AI 语境释义</b>（OpenAI 兼容接口或本地 Ollama），结合上下文句与文献标题释义，密钥仅本机保存且不入备份。</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h4>批注、多附件笔记与生词本</h4>
      <ul>
        <li>PDF 高亮与下划线可选附带释义或译文评论，写回原生 Zotero 批注。</li>
        <li>生词按文献与<b>附件稳定标识隔离合并</b>写入笔记（双 PDF 同页不覆盖）；设置页生词搜索<b>局部刷新</b>、支持筛选导出及 <b>Anki 同词区分文献/页码</b>。</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h4>大词典性能、惰性音频与双语</h4>
      <ul>
        <li>支持 MDX/MDD 查询取消穿透、安全负缓存、<code>browseWordsAsync</code> 续页游标深分页与首条优先分帧渲染。</li>
        <li>原生 <code>&lt;audio&gt;</code>/<code>.spx</code> 点击按需解码、全链路 <b>简体中文 / English</b> 热切换（含 Zotero 10 XUL 设置页）与路径脱敏资源自检。</li>
      </ul>
    </td>
  </tr>
</table>

> [!TIP]
> 从 `1.3.x` / `1.5.0` 覆盖升级至 `1.6.0` 会保留原有词典目录、资源配置与查询设置（从 `1.3.x` 升级时旧偏好生词在首次启动自动原子迁移）。详见 [迁移与密钥说明](docs/UPGRADE_1.5.0.md) 与 [完整版本变更](docs/CHANGES.md)。

## 实际操作演示

<p align="center">
  <img src="docs/assets/lookup-demo.gif" alt="网页示例：点击 network 查询本地词典，切换词典排版，再查看词组与批注工具" width="960">
</p>

> 动图录自网页中的**实际插件解析与排版组件**，使用项目原创词条；不代表真实在线请求或 Zotero 宿主录像。
> 在线体验：[交互查词示例](https://noahxie83.github.io/zotero-lexibridge/lexibridge/) · [1.6.0 完整弹窗与设置页实时预览](https://noahxie83.github.io/zotero-lexibridge/interface-preview.html)（含 AI 配置与中英切换）。

<details>
<summary>展开查看静态截图与深色展示页</summary>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/assets/lookup-preview.jpg" alt="本地查词示例"><br>
      <sub>本地词典原有 HTML/CSS 排版示例</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/assets/site-dark.jpg" alt="深色展示页"><br>
      <sub>展示页深色阅读效果</sub>
    </td>
  </tr>
</table>

</details>

## 快速开始

1. **安装插件**：从 [GitHub Releases](https://github.com/Noahxie83/zotero-lexibridge/releases/latest) 下载 `lexibridge-1.6.0.xpi`。在 Zotero 中打开 **工具 → 插件 → 齿轮 → 从文件安装插件** 选择安装包；若提示重启则重启 Zotero。
2. **添加来源**：打开 **设置 → 词译桥**，选择本地词典目录或入口文件，启用需要的来源并拖动/调整顺序。仅使用在线翻译或 Ollama 时无需添加本地词典（插件不附带商业词典）。
3. **开始查词**：在「查词方式」中独立配置点击与划选开关。打开有文字层的 PDF、EPUB 或网页快照即可点击取词或划选翻译；工具栏「查询」按钮或 **Ctrl/⌘+Alt+D** 支持随时手动输入。
4. **顺手阅读**：拖动弹窗标题栏或标题文字移动位置，拖动边角调节尺寸并自动记忆；需要常驻时点「固定」，按 `Esc` 或 `×` 关闭。成功结果保持干净零诊断，失败时按来源展开排查并支持单来源手动重试。

## 查询方式与在线翻译

### 三种查询策略

| 方式 | 行为 | 适用场景 |
| --- | --- | --- |
| **当前来源** | 只查询当前选中的词典或翻译引擎 | 专注单部权威词典或固定译法 |
| **依次回退** | 按启用来源顺序查询，首个命中后立即停止 | 优先本地词典，未收录时再回退翻译 |
| **联合查询** | 同时查询全部启用来源，先完成先呈现 | 对照多部词典与译文 / AI 语境解释 |

<sub>来源排序与启用状态在 **设置 → 词译桥 → 查询来源** 中统一管理。本地联合查询最多并发 2 个任务，在线请求全局最多并发 1 个；开启「长句自动优先在线」时，长句可跳过本地词典直达已启用的在线来源。</sub>

### 在线翻译与 AI 语境释义

| 服务 | 语言与方向 | 发送范围与说明 |
| --- | --- | --- |
| **Google 翻译** | 自动识别 → 7 种目标语言 | 实验性接口；可用性与网络、服务限流有关 |
| **Microsoft 翻译（Edge）** | 自动识别 → 7 种目标语言 | 使用 Microsoft 服务，状态与冷却独立 |
| **有道网页体验** | 自动识别 → 7 种目标语言 | 网页体验接口，可能变化或限流 |
| **MyMemory** | 英语 → 目标语言（目标为英语时中→英） | 匿名只读查询，不发送邮箱，受配额限制 |
| **AI 语境释义（BYOK / Ollama）** | 按目标语言给出学术语境解释 | 发送查询文本、可用上下文句与文献标题至自定义兼容接口或本地 Ollama |

> [!NOTE]
> **隐私与安全边界**
> - 所有在线与 AI 来源**默认关闭**；本地词典内容绝不随查询上传。
> - 在线查询最多 **1200 字符**（本地词典保持 **256 字符 / 16 词**），目标语言支持 `zh-CN` / `zh-TW` / `en` / `ja` / `ko` / `fr` / `de`。
> - 限流按引擎独立冷却，**不自动反复重试、不伪装 UA、不静默切换提供方**；所有在线与 AI 输出均以纯文本渲染。
> - AI 端点仅允许 `https://` 或本机环回 `http://`（`localhost` / `127.0.0.1` / `[::1]`）；API 密钥仅保存于本机偏好并绑定接口地址，**绝不写入设置备份文件**，本地 Ollama 可留空密钥。

## 本地能力与词典格式

| 能力 | 当前支持 |
| --- | --- |
| **三种本地格式** | MDX / MDD、StarDict（`.ifo`）、DSL（`.dsl` / `.dsl.dz`） |
| **原有排版与发音** | 沙盒隔离加载本地 HTML/CSS、图片、字体与音频（不执行脚本、不外联）；独立 Speex WASM 在首次播放 `.spx` 时按需加载 |
| **性能与内存边界** | 大 MDX 按需纯内存索引、多卷 MDD 两阶段查找、CSS AST 模板缓存与有界资源池、DSL 字节偏移流式读取 |
| **查词辅助** | PDF 跨行连字符拼接、学术英语词形还原、Damerau–Levenshtein 拼写建议、分页词目浏览、会话历史与词条内双击查词 |
| **批注、生词与笔记** | 8 色高亮 / 下划线（可选附带释义评论）、按文献合并写入 Zotero 笔记、文件化生词本检索筛选、CSV / Anki TSV 导出 |
| **外观、语言与迁移** | 简体中文 / English 双语切换、词典原色与浅色 / 保色深色主题、字号与弹窗尺寸记忆、Backup v1 设置备份与路径迁移 |

### 配套词典文件结构

本地词典需自行准备，可在 [PDAWiki · MDict 专区](https://www.pdawiki.com/forum/forum.php?gid=7) 查找并按作者授权使用，保留原配套资源目录即可：

| 格式 | 选择入口 | 保留的配套文件 |
| --- | --- | --- |
| **MDX** | `.mdx` | 同名 `.mdd`、数字分卷（`.1.mdd` 等）及外置资源目录 |
| **StarDict** | `.ifo` | `.idx` / `.idx.gz` 与 `.dict` / `.dict.dz`；可选 `.syn` |
| **DSL** | `.dsl` / `.dsl.dz` | 同目录或 `词典.dsl.files/` 中的资源；ZIP 需先解压 |

深入说明：[格式支持范围](docs/FORMAT_SUPPORT.md) · [资源支持](docs/RESOURCE_SUPPORT.md) · [Speex 离线发音](docs/SPEEX_AUDIO.md) · [设置恢复与回退](docs/RESTORE.md)

## 常见问题

<details>
<summary>如何接入本地 Ollama 或自定义 OpenAI 兼容接口？</summary>

打开 **设置 → 词译桥 → AI 语境释义（BYOK / Ollama）**：
- **本地 Ollama**：点击「填入本地 Ollama」会自动填入 `http://127.0.0.1:11434/v1/chat/completions`（也兼容 Ollama 原生 `/api/chat`），填写本机模型名（如 `qwen2.5:7b`），密钥留空即可；
- **云端兼容接口**：填写 `https://` 接口地址与模型名，点击「保存密钥」存入本机偏好；
- 最后在「查询来源」中勾选启用 **AI 语境释义**。更改接口地址后系统会自动解绑旧密钥并提示重新保存或清除，防止误发凭据。

</details>

<details>
<summary>升级会丢失设置或旧生词记录吗？</summary>

不会。覆盖升级会保留词典目录、资源配置、查询设置与全部生词记录；从 `1.3.x` 升级时首次启动会自动将旧偏好里的生词原子迁移至 Zotero 数据目录的 `lexibridge/vocabulary.json`。建议升级前仍通过「设置迁移」导出一份 Backup v1 备份留存。

</details>

<details>
<summary>能完全离线使用吗？</summary>

可以。保持所有在线翻译与 AI 来源关闭，所有词典查询、HTML/CSS 排版、图片、字体和 Speex 音频解码均完全在本地离线完成。

</details>

<details>
<summary>如何只点击、不划选，或反过来？</summary>

保持总开关开启，分别设置「点击单词后自动查询」与「划选单词或词组后自动查询」。两项均关闭时仍可通过工具栏按钮或 `Ctrl/⌘+Alt+D` 手动查询；恢复 Zotero 自带划选菜单会暂停划选自动查询，点击查词继续按独立开关工作。

</details>

<details>
<summary>Google 网页可用，插件为什么仍提示 HTTP 429？</summary>

网页与插件使用的端点和匿名会话不同，共享网络出口等因素均可能触发 HTTP 429。插件会将成功译文在内存中缓存 5 分钟（上限 64 条，不落盘），收到 429 时按引擎指数退避冷却，绝不自动重试；冷却结束后可点击单来源「重试」，或在来源列表中改用其他引擎。

</details>

<details>
<summary>词典有释义，却缺少样式、图片或发音？</summary>

请确认配套 MDD 分卷和外置资源完整；名称不同的 MDD 可在设置中手动关联与排序，失败时可展开诊断查看缺失路径。出于安全考虑，词典自带的 JavaScript 不会执行。

</details>

## 兼容与验证

- **兼容范围**：支持 **Zotero 10 系列**（`strict_min_version: "10.0"`, `strict_max_version: "10.*"`）；PDF 需包含文字层（扫描件请先 OCR）。
- **验证记录**：`1.6.0` 通过 388 项自动化单测，并于发布前在 Windows **Zotero 10.0.10** 独立隔离配置中完成 8 项端到端实机验证（含双附件第 3 页合并笔记隔离、真实大型 MDX 词典快速切词与深分页、`.spx` 惰性音频、生词局部刷新与 Anki 语境导出、英文设置页与划选菜单零中文泄露、路径脱敏检查与 PDF 邻句提取）。历史版本记录见 [1.5.0 隔离实测报告](docs/verification/zotero-integration-1.5.0.json) 与 [合成基准](docs/verification/query-performance.json)。
- **第三方安全评级**：`1.6.0` 已被 [Zotero Plugins Atlas](https://zoteroplugins.org/p/zotero-lexibridge) 收录并评为 **A（Recommended / 推荐）**（2026-12-14 代码安全检查各项均为低风险，Atlas 尚未进行 Zotero 实机测试；更新源指向本仓库 GitHub Releases，可选在线翻译域名与本机环回地址全部可识别且默认关闭）。页面同步展示插件安全报告与 GitHub 发布文件累计下载统计（含版本更新，非独立用户数）。

## 开发与构建

插件运行无需 Node.js 或 Python；本地开发与构建需要 Node.js 22+：

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run build:site
npm run pack:source
node scripts/benchmark-query-sources.mjs
```

安装包、源码快照与离线演示生成于 `dist/`；网页源文件位于 `examples/`，线上展示页发布于 `docs/lexibridge/index.html`（设计说明见 [展示页设计](docs/SITE_DESIGN.md)）。

## 开源许可

采用 **[GPL-3.0-or-later](LICENSE)** 协议开源，第三方依赖许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。LexiBridge 是独立开发的 Zotero 插件，非 Zotero 官方产品；本地词典内容与资源以各自作者授权为准。
