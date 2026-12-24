# 参与开发 · Contributing

[English](#english)

欢迎报告问题、改进文档和提交代码。较大的改动请先开一个 Issue 讨论。

> [!IMPORTANT]
> 请勿在 Issue、提交或测试文件中上传**商业词典**及其词条、图片、音频，也不要包含 **API 密钥**、个人文献或本机路径。测试请使用自制词条，`tests/fixtures.mjs` 可以生成小型 MDX/MDD 文件。

## 本地开发

需要 Node.js 22 或更新版本。

```sh
npm ci --ignore-scripts
npm test             # 全部单元测试
npm run build        # 生成 dist/lexibridge-<版本>.xpi
npm run build:site   # 生成展示页和界面预览
```

在 Zotero 10 中打开 **工具 → 插件**，用齿轮菜单的 **从文件安装插件** 选择生成的 XPI。建议使用单独的 Zotero 配置和数据目录测试。

只看界面时，用浏览器打开 `docs/interface-preview.html` 即可。更新截图和动图见 [展示页说明](docs/SITE_DESIGN.md)。

## 代码位置

| 路径 | 内容 |
| --- | --- |
| `src/` | 插件代码：词典读取、查询、弹窗、设置 |
| `addon/` | 插件清单、设置页、图标和语言文件 |
| `examples/` | 展示页、界面预览和封面的源文件 |
| `tests/` | 单元测试和 Zotero 实测脚本 |
| `docs/` | 文档和已构建的展示页，见 [文档索引](docs/README.md) |

## 提交改动

- 从 `main` 新建分支，每个提交只做一件事。
- 修复问题时附上能重现它的测试。
- 界面文字同时写入 `src/i18n-catalog.js` 和 `addon/locale/`，中英文都要有。
- 保持已有设置键、备份格式和生词文件兼容。
- 修改 `src/`、`examples/` 或版本号后运行 `npm run build:site`，并提交 `docs/` 中的变化。CI 会检查这些文件是否为最新。
- 新的联网功能必须默认关闭，并在文档中写明发送的内容。
- 在 PR 中如实写明做过的验证，包括是否在 Zotero 中运行过。

安全问题请按 [安全政策](SECURITY.md) 私下报告。提交的代码以 [GPL-3.0-or-later](LICENSE) 发布。

---

## English

Bug reports, documentation and code are welcome. Please open an issue before starting a large change.

> [!IMPORTANT]
> Do not upload **commercial dictionaries** or their entries, images or audio, and never include **API keys**, private documents or local paths. Write your own test entries. `tests/fixtures.mjs` builds small MDX and MDD files.

### Local development

You need Node.js 22 or later.

```sh
npm ci --ignore-scripts
npm test             # all unit tests
npm run build        # writes dist/lexibridge-<version>.xpi
npm run build:site   # builds the showcase and the interface preview
```

In Zotero 10, open **Tools → Plugins** and choose **Install Plugin From File** from the gear menu. A separate Zotero profile and data directory is safest for testing. To check only the interface, open `docs/interface-preview.html` in a browser.

### Pull requests

- Branch from `main` and keep each commit to one change.
- Add a test that reproduces the bug you fix.
- Add interface text in Chinese and English, in both `src/i18n-catalog.js` and `addon/locale/`.
- Keep existing preference keys, backups and vocabulary files compatible.
- After changing `src/`, `examples/` or the version, run `npm run build:site` and commit the changes in `docs/`. CI checks that they are current.
- New network features must be off by default, and the documentation must say what they send.
- State plainly what you verified, including whether you ran it in Zotero.

Report vulnerabilities privately as described in the [security policy](SECURITY.md). Contributions are released under [GPL-3.0-or-later](LICENSE).
