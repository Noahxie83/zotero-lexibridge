<p align="right"><b>简体中文</b> | <a href="README_EN.md">English</a></p>

<p align="center">
  <img src="docs/assets/cover.jpg" alt="LexiBridge 词译桥：查一个词，读懂下一句。" width="100%">
</p>

<h1 align="center">LexiBridge · 词译桥</h1>

<p align="center">
  <b>在 Zotero 10 里查词、翻译、理解语境</b><br>
  先查自己的词典，需要时再用在线翻译或 AI。查完接着读，不必离开论文。
</p>

<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases/latest"><img alt="最新版本 v1.7.0" src="https://img.shields.io/badge/release-v1.7.0-246a96?style=flat-square"></a>
  <a href="https://zoteroplugins.org/p/zotero-lexibridge"><img alt="Zotero Plugins Atlas 评级 A" src="https://zoteroplugins.org/badge/zotero-lexibridge.svg"></a>
  <a href="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml"><img alt="构建状态" src="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="许可：GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-536575?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases/latest"><img alt="下载安装包" src="docs/assets/button-download.svg" height="40"></a>
  &nbsp;
  <a href="https://noahxie83.github.io/zotero-lexibridge/lexibridge/"><img alt="在线体验" src="docs/assets/button-demo.svg" height="40"></a>
  &nbsp;
  <a href="docs/USER_GUIDE.md"><img alt="阅读使用指南" src="docs/assets/button-guide.svg" height="40"></a>
</p>

<p align="center">
  <img src="docs/assets/lookup-demo.gif" alt="点击论文中的单词，弹窗在旁边打开；切换来源和深色主题，收藏单词，再为词组添加高亮" width="800">
</p>

<p align="center"><sub>录自<a href="https://noahxie83.github.io/zotero-lexibridge/lexibridge/">在线示例</a>，弹窗与插件相同。词条为原创示例，在线与 AI 结果为预设文本，不是 Zotero 录像。</sub></p>

## 1.7.0 新变化

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>弹窗不挡住你正在读的词</h4>
      弹窗会在单词上方、下方或旁边找空间较大的位置。更多结果到达时，也不会盖住原文。
    </td>
    <td width="50%" valign="top">
      <h4>深色模式跟随系统</h4>
      弹窗和词条一起变暗，词典里的颜色仍有区别。点一下弹窗顶部的按钮，就能换回词典原有配色。
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h4>打开大词典时，仍能继续阅读</h4>
      词典分小步读取，期间可以照常滚动和点击。在几部词典之间来回切换时，不必每次重新打开。
    </td>
    <td width="50%" valign="top">
      <h4>设置更好找，中英文更完整</h4>
      设置分为五组，顶部导航始终可见。调整主题和字号时可以看到实时预览。来源名称和错误提示也有中英两种文字。
    </td>
  </tr>
</table>

升级会保留词典目录、查询设置和生词。如果你没有选择过主题，系统使用深色时弹窗也会变成深色。完整改动见 [发布说明](RELEASE_NOTES.md#170)。

## 界面

<table>
  <tr>
    <td width="33%" align="center"><a href="docs/assets/lookup-light.jpg"><img src="docs/assets/lookup-light.jpg" alt="浅色弹窗，显示来源标签、固定的来源标题和词条"></a><br><sub>浅色弹窗</sub></td>
    <td width="33%" align="center"><a href="docs/assets/lookup-dark.jpg"><img src="docs/assets/lookup-dark.jpg" alt="深色弹窗，词条与弹窗使用同一深色背景"></a><br><sub>深色弹窗，保留词典的颜色区别</sub></td>
    <td width="33%" align="center"><a href="docs/assets/settings-preview.jpg"><img src="docs/assets/settings-preview.jpg" alt="设置页的来源分组和外观分组，外观分组带实时预览"></a><br><sub>设置页的来源与外观分组</sub></td>
  </tr>
</table>

也可以打开 [弹窗与设置页预览](https://noahxie83.github.io/zotero-lexibridge/interface-preview.html)，在浏览器中试用各项设置。

## 快速开始

1. **安装。** 从 [Releases](https://github.com/Noahxie83/zotero-lexibridge/releases/latest) 下载 `lexibridge-1.7.0.xpi`。在 Zotero 中打开 **工具 → 插件**，点齿轮菜单里的 **从文件安装插件**。
2. **添加词典。** 打开 **设置 → 词译桥 → 来源**，选择词典文件或文件夹，再调整查询顺序。只用在线翻译或 Ollama 时，可以跳过词典，直接启用对应来源。
3. **查词。** 打开 PDF、EPUB 或网页快照，点击单词，或划选一段文字。按 **Ctrl/⌘+Alt+D** 可以手动输入。
4. **接着读。** 需要时收藏单词、写入笔记，或为 PDF 选区添加高亮。按 `Esc` 关闭弹窗。

插件不附带词典。你可以使用自己已有的词典，或在 [PDAWiki 的 MDict 专区](https://www.pdawiki.com/forum/forum.php?gid=7) 查找，并遵守作者的授权。

## 查询方式与隐私

| 方式 | 作用 | 适合 |
| --- | --- | --- |
| **当前来源** | 只查选中的词典或翻译 | 习惯使用一部词典 |
| **依次回退** | 按顺序查询，找到结果就停止 | 先查词典，没有收录再翻译 |
| **联合查询** | 查询所有启用的来源，先完成的先显示 | 对照多部词典和译文 |

所有在线来源**默认关闭**。启用后，插件只发送下表中的内容。

| 来源 | 发送的内容 | 说明 |
| --- | --- | --- |
| **本地词典** | 不发送任何内容 | 查词、图片和发音都在本机完成 |
| **Google、Microsoft、有道** | 查询文本和语言 | 实验性接口，自动识别原文语言，可能限流或失效 |
| **MyMemory** | 查询文本和语言 | 从英语翻译；目标为英语时从中文翻译 |
| **AI 语境释义** | 查询文本、所在句子、文献标题 | 发往你填写的接口，或本机的 Ollama |

- 目标语言可选简体中文、繁体中文、英语、日语、韩语、法语和德语。在线查询每次最多 1200 字符，本地词典最多 256 字符。
- 遇到限流时，该来源会暂停一段时间，不会自动反复请求，也不会改用其他服务。
- API 密钥只保存在本机，不会写入设置备份。远程接口必须使用 HTTPS。

## 词典格式

| 格式 | 选择的文件 | 请放在一起的文件 |
| --- | --- | --- |
| **MDX** | `.mdx` | 同名 `.mdd`、分卷（如 `.1.mdd`）和外置资源 |
| **StarDict** | `.ifo` | `.idx` 或 `.idx.gz`、`.dict` 或 `.dict.dz`，可选 `.syn` |
| **DSL** | `.dsl`、`.dsl.dz` | 同目录或 `词典.dsl.files/` 中的资源，ZIP 需先解压 |

词条可以按词典原有的样式显示，包括图片、字体和发音，`.spx` 发音也能离线播放。词典自带的脚本不会运行。

除了查词，你还可以浏览词目、查看拼写建议、合并跨行断开的单词，并在词条中双击继续查询。生词可以搜索、按文献筛选，也可以导出为 CSV 或 Anki 文件。

详见 [格式说明](docs/FORMAT_SUPPORT.md)、[配套资源](docs/RESOURCE_SUPPORT.md) 和 [离线发音](docs/SPEEX_AUDIO.md)。

## 常见问题

<details>
<summary>能完全离线使用吗？</summary>

可以。保持在线来源关闭即可。词典查询、排版、图片和发音都在本机完成。

</details>

<details>
<summary>怎样使用本地 Ollama 或自己的 AI 接口？</summary>

打开 **设置 → 词译桥 → 来源 → AI 语境释义（BYOK / Ollama）**：

- **Ollama**：点 **填入本地 Ollama**，填写已安装的模型名，密钥留空。
- **其他兼容接口**：填写 `https://` 地址和模型名，再点 **保存密钥**。

最后在 **查询来源与顺序** 中启用 AI 语境释义。更换地址后需要重新保存密钥，旧密钥不会发往新地址。

</details>

<details>
<summary>升级后弹窗变成了深色，怎样改回来？</summary>

新的默认主题跟随系统。点弹窗顶部的 **◐**，或在 **设置 → 词译桥 → 外观 → 主题** 中选择 **保持词典原样**。

</details>

<details>
<summary>升级会丢失设置或生词吗？</summary>

不会。直接覆盖安装即可。升级前仍建议在 **高级 → 设置迁移** 中导出一份备份。从 1.3.x 升级时，旧生词会自动迁移，详见 [升级说明](docs/UPGRADE_1.5.0.md)。

</details>

<details>
<summary>怎样只用点击，或只用划选？</summary>

保持总开关开启，在 **查词** 分组中分别设置点击查询和划选查询。两项都关闭时，仍可用工具栏按钮或 `Ctrl/⌘+Alt+D` 查询。

</details>

<details>
<summary>有释义，但没有样式、图片或发音？</summary>

请确认 `.mdd` 分卷和外置资源齐全。在 **高级 → 当前词典的配套资源** 点 **检查配套资源**，可以看到缺少哪些文件。

</details>

<details>
<summary>Google 网页能用，插件为什么提示 HTTP 429？</summary>

网页和插件使用不同的接口，共用网络也可能触发限流。请等待冷却结束后点 **重试**，或改用其他来源。

</details>

更多问题见 [使用指南](docs/USER_GUIDE.md#常见问题)。

## 兼容与验证

- **兼容范围。** Zotero 10 系列的 PDF、EPUB 和网页快照阅读器。扫描版 PDF 需要先做文字识别。
- **1.7.0。** 448 项自动化测试全部通过，完成插件与网站构建，并用无界面 Chromium 检查了弹窗、设置页和展示页。**本版尚未在 Zotero 10 中实机验证。**
- **1.6.0。** 发布前在 Windows 的 Zotero 10.0.10 隔离配置中完成 8 组端到端实机验证（含真实大词典），见 [验证报告](docs/archive/verification/zotero-integration-1.6.0.json)。
- **1.5.0。** 在 Linux 的 Zotero 10.0.8 中完成 54 步验证，见 [验证报告](docs/archive/verification/zotero-integration-1.5.0.json)。
- **第三方评级。** [Zotero Plugins Atlas](https://zoteroplugins.org/p/zotero-lexibridge) 于 2026-12-14 对 1.6.0 做了代码安全检查，评级为 A。Atlas 没有在 Zotero 中测试插件。

## 参与和许可

构建与测试方法见 [参与开发](CONTRIBUTING.md)，全部文档见 [文档索引](docs/README.md)。遇到问题请 [提交 Issue](https://github.com/Noahxie83/zotero-lexibridge/issues/new/choose)，安全问题请按 [安全政策](SECURITY.md) 私下报告。

LexiBridge 以 [GPL-3.0-or-later](LICENSE) 发布，使用的第三方代码见 [第三方许可](THIRD_PARTY.md)。本项目是独立插件，与 Zotero 官方无关。
