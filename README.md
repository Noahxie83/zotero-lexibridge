<p align="center"><img src="docs/assets/cover.jpg" alt="LexiBridge 词译桥：查一个词，读懂下一句。在 Zotero 中连接本地词典与在线翻译。" width="100%"></p>

<h1 align="center">LexiBridge · 词译桥</h1>
<p align="center"><b>Zotero 查词与翻译插件</b><br>本地词典的深度，在线翻译的广度。查词、译句、批注，留在阅读里。</p>
<p align="center">
  <a href="RELEASE_NOTES.md"><img alt="版本 1.5.0" src="https://img.shields.io/badge/1.5.0-词译桥-246a96?style=flat-square"></a>
  <img alt="支持 Zotero 10 系列" src="https://img.shields.io/badge/Zotero-10-536575?style=flat-square">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml"><img alt="构建状态" src="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="GPL 3.0 or later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-536575?style=flat-square"></a>
</p>
<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases"><img alt="下载安装包" src="docs/assets/button-download.svg" height="40"></a>
  <a href="https://noahxie83.github.io/zotero-lexibridge/lexibridge/"><img alt="体验交互示例" src="docs/assets/button-demo.svg" height="40"></a>
  <a href="docs/USER_GUIDE.md"><img alt="阅读使用指南" src="docs/assets/button-guide.svg" height="40"></a>
</p>

**LexiBridge（词译桥）** 在 Zotero 的 PDF、EPUB 和网页快照阅读器中查询 MDX、StarDict、DSL 本地词典。可按需开启在线翻译或 BYOK / Ollama 语境释义。覆盖升级会保留词典路径、生词与资源配置。

## 1.5.0 有什么新变化

- **查词与翻译。** 在线查询上限为 1200 字符，可选择 7 种目标语言、优先在线处理长句，并手动重试单个失败来源。AI 语境释义可连接自定义接口或本地 Ollama。
- **阅读与查词。** 支持 PDF、EPUB 和网页快照，补强 PDF 断行词拼接、学术英语词形还原和拼写建议。弹窗支持标题文字拖动、边角缩放、来源切换和词条内双击继续查词。
- **批注与生词。** 高亮或下划线可附带释义评论。生词可按文献合并写入笔记，并按关键词或文献筛选。
- **外观与发音。** 可跟随 Zotero 或切换简体中文和英文。深色模式保留词典配色，可自动播放首选发音。Speex 解码器随 XPI 提供，首次播放标准 Ogg/SPX 时加载。

[完整版本变更](docs/CHANGES.md) · [1.5.0 升级说明](docs/UPGRADE_1.5.0.md)

## 看看实际操作

<p align="center"><img src="docs/assets/lookup-demo.gif" alt="网页示例：点击 network 查询本地词典，切换词典排版，再查看词组与批注工具" width="960"></p>

动图录自网页中的**实际插件解析与排版组件**，使用项目原创词条；不代表真实在线请求或 Zotero 宿主录像。可 [打开交互示例](https://noahxie83.github.io/zotero-lexibridge/lexibridge/) 自己操作，也可 [预览完整弹窗与设置页](https://noahxie83.github.io/zotero-lexibridge/interface-preview.html)。网页批注只演示反馈，音频为提示音，不会写入文献库或调用翻译服务。

<details>
<summary>查看静态图与深色效果</summary>

![本地查词示例](docs/assets/lookup-preview.jpg)
![深色展示页](docs/assets/site-dark.jpg)

</details>

## 三种查询方式

| 方式 | 行为 | 适合 |
| --- | --- | --- |
| 当前来源 | 只查当前选中的词典或引擎 | 专注一份释义 |
| 依次回退 | 按启用来源的顺序逐个查询，首个命中后停止 | 先词典，找不到再翻译 |
| 联合查询 | 查询所有启用来源，分来源渐进呈现 | 对照多部词典和译文 |

来源顺序与启用状态在 **设置 → 词译桥 → 查询来源** 中调整。本地联合查询最多并发 2 个任务，在线请求全局最多并发 1 个；这会限制请求数量，不承诺所有引擎同时返回。

## 在线翻译

| 服务 | 用法 | 说明 |
| --- | --- | --- |
| Google 翻译 | 自动识别 → 所选目标语言 | 实验性接口；可用性与网络、服务限流有关 |
| Microsoft 翻译（Edge） | 自动识别 → 所选目标语言 | 使用 Microsoft 服务，身份与 Google 独立 |
| 有道网页体验 | 自动识别 → 所选目标语言 | 网页体验接口，可能变化或限流 |
| MyMemory | 英语 → 所选目标语言 | 目标为英语时使用简体中文作为源语言，受服务配额限制 |
| AI 语境释义 | 自定义兼容接口或本地 Ollama | 发送查询文本、可用的上下文句和文献标题 |

- 所有在线来源**默认关闭**。开启后，查询文本会发送给对应提供方；本地词典内容不随查询上传。
- 在线查询最多 **1200 字符**。本地词典上限为 **256 字符、16 个词**。目标语言为简体中文、繁體中文、英语、日语、韩语、法语和德语。
- 在线结果以纯文本显示，可复制译文。词典发音、浏览词目、生词收藏和笔记等本地能力不会伪装为在线服务能力。
- 超时、错误和限流会明确呈现；限流按引擎冷却，不自动反复重试或偷偷切换提供方。使用“依次回退”时，才按你设置的来源顺序继续。
- 在 **设置 → 词译桥 → AI 语境释义** 填写接口地址和模型，再启用该来源。接口须使用 HTTPS 或本机环回 HTTP。API 密钥保存在本机并绑定到保存时的接口地址，设置备份仅携带接口地址和模型。本地 Ollama 可留空密钥。

## 快速开始

**安装插件。** 从 [GitHub Releases](https://github.com/Noahxie83/zotero-lexibridge/releases) 下载对应版本的 XPI。在 Zotero 中选择 **工具 → 插件 → 齿轮 → 从文件安装插件**，选择安装包。若提示重启，重启 Zotero。本地构建的 1.5.0 成品位于 `dist/lexibridge-1.5.0.xpi`；公开可下载版本以 Releases 为准。

**准备来源。** 打开 **设置 → 词译桥**，添加词典目录或入口文件，开启需要的来源并调整顺序。只用在线翻译时无需添加本地词典。插件不附带商业词典。

**选择查词方式。** 在“查询方式”中分别设置点击与划选开关。在有文字层的 PDF、EPUB 或网页快照中点击单词或划选文字。工具栏“查询”或 **Ctrl/⌘+Alt+D** 可手动输入。

**放好弹窗。** 拖动标题栏空白区域或标题文字移动，拖动边角调整尺寸；需要保留时点“固定”。使用 × 或 Esc 关闭。成功查询不显示诊断；失败后可展开查看原因。

## 本地能力继续保留

| 能力 | 支持 |
| --- | --- |
| 三种词典格式 | MDX/MDD、StarDict（.ifo）、DSL（.dsl / .dsl.dz） |
| 原有排版与发音 | 本地 HTML/CSS、图片、字体和音频；按需加载随包提供的标准 Ogg/SPX Speex 解码器 |
| 词组、断行与词形 | 连字符候选、重复词条合并、有限英语词形规则 |
| 阅读记录 | 会话历史、分页词目、拼写建议、手动输入 |
| 生词与笔记 | 收藏词条与文献上下文，搜索或按文献筛选，合并写入 Zotero 笔记，导出 CSV / Anki TSV |
| 设置与迁移 | 中英界面、词典原色与浅色/深色主题、字号尺寸、资源分卷顺序、设置备份与路径迁移 |
| 查词与批注 | 插件划选菜单中的 8 色、高亮、下划线；也可恢复 Zotero 自带菜单 |

## 词典与资源

本地词典需自行准备，可在 [PDAWiki · MDict 专区](https://www.pdawiki.com/forum/forum.php?gid=7) 查找，并按作者授权使用。保留配套资源目录结构。

| 格式 | 选择入口 | 保留的文件 |
| --- | --- | --- |
| MDX | `.mdx` | 同名 `.mdd`、数字分卷及外置资源 |
| StarDict | `.ifo` | `.idx` / `.idx.gz` 与 `.dict` / `.dict.dz`；可选 `.syn` |
| DSL | `.dsl` / `.dsl.dz` | 同目录或 `词典.dsl.files/` 中的资源；ZIP 需先解压 |

[格式支持范围](docs/FORMAT_SUPPORT.md) · [资源支持](docs/RESOURCE_SUPPORT.md) · [Speex 说明](docs/SPEEX_AUDIO.md)

## 常见问题

<details>
<summary>升级会丢失设置吗？</summary>

覆盖升级会保留词典目录、资源配置、生词记录和查询设置。也可以在设置中主动导出备份，再于其他设备导入。

</details>
<details>
<summary>能完全离线使用吗？</summary>

可以。本地词典与本地发音在设备上处理。保持所有在线来源关闭即可。

</details>
<details>
<summary>如何只点击、不划选，或反过来？</summary>

保持总开关开启，分别设置“点击单词后自动查询”与“划选单词或词组后自动查询”。两项均关闭时仍可手动查询。选择 Zotero 自带划选菜单会暂停划选自动查询，点击按自身开关运行。

</details>
<details>
<summary>Google 网页可用，插件为什么仍失败？</summary>

网页和插件使用的请求端点与会话不同。HTTP 429 表示 Google 拒绝了请求；共享网络出口等因素也可能触发，不能仅凭此判断具体原因。冷却倒计时结束后可手动重试，但不代表服务已经恢复；可在来源设置中暂时选择其他翻译服务。

Google 成功译文在当前运行期间最多缓存 5 分钟，重复查询可减少联网请求；缓存不写入磁盘，最多保留 64 条且受文本总量限制。连续收到未提供有效 `Retry-After` 的 429 时，等待时间逐步延长至最多 15 分钟；Google 提供的有效等待时间优先，可能更长。不会自动重试，成功结果仍隐藏诊断。

</details>
<details>
<summary>词典有释义，却缺少样式、图片或发音？</summary>

确认配套 MDD 和外置资源完整。名称不同的资源包需手动关联；失败诊断可帮助查找缺失资源。词典自带 JavaScript 不执行。

</details>

[完整使用指南](docs/USER_GUIDE.md) · [设置恢复与回退](docs/RESTORE.md) · [发布说明](RELEASE_NOTES.md)

## 兼容范围

支持 **Zotero 10 系列**，PDF 需要文字层，扫描件可先做 OCR。宿主实测与合成词典基准的范围见 [1.5.0 验证清单](docs/UPGRADE_1.5.0.md#验证清单)。

## 开发与构建

插件运行无需 Node.js 或 Python；开发需要 Node.js。

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run build:site
npm run pack:source
node scripts/benchmark-query-sources.mjs
```

安装包、源码快照和离线网页生成于 `dist/`。网页源文件位于 `examples/`，线上展示页为 `docs/lexibridge/index.html`，旧首页保留跳转。品牌、设计与生成素材说明见 [展示页设计](docs/SITE_DESIGN.md)。

## 开源许可

采用 **[GPL-3.0-or-later](LICENSE)**，依赖许可见 [THIRD_PARTY.md](THIRD_PARTY.md)。LexiBridge 是独立 Zotero 插件，非 Zotero 官方产品。词典内容与资源以各自作者授权为准。
