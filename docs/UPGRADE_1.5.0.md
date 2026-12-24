# LexiBridge 1.5.0 升级说明

1.5.0 支持 Zotero 10 系列的 PDF、EPUB 和网页快照，增加可选 AI 语境释义、中英界面和按需加载的 Speex 解码器。功能列表见 [发布说明](../RELEASE_NOTES.md#150)。

## 覆盖安装

1. 在旧版的 **设置 → 词译桥 → 设置迁移** 中备份设置与生词，留作回退所用。
2. 从 [Releases](https://github.com/Noahxie83/zotero-lexibridge/releases) 获取对应版本 XPI，或使用本地构建的 `dist/lexibridge-1.5.0.xpi`。
3. 打开 **工具 → 插件 → 齿轮 → 从文件安装插件**，选择 XPI，按 Zotero 提示重启。原有词典目录、资源配置和查询选项继续使用。
4. 打开阅读器验证查词与发音。界面语言可在设置的 **阅读外观与发音 → 界面语言** 中调整（1.7.0 起位于 **外观** 分组）。

## 生词迁移与回退

首次运行时，插件将旧偏好中的生词记录合并到 Zotero 数据目录下的 `lexibridge/vocabulary.json`。改写采用原子保存，文件写入成功后清理旧偏好。1.5.0 的设置备份仍使用 Backup v1，并包含独立文件中的生词。

回到 1.3.x 前，先从 1.5.0 导出新增生词（CSV 或 Anki TSV）并保留一份完整设置备份。覆盖安装旧版后，使用升级前的旧版备份恢复设置与当时的生词。较旧的版本从偏好读取生词，且可能拒绝带有新 AI 来源的设置备份。保留 `lexibridge/vocabulary.json` 可供回到 1.5.0 后继续使用。

## AI 语境释义与密钥

在 **设置 → 词译桥 → AI 语境释义** 填写端点和模型，再在查询来源中启用 AI。远程接口需使用 HTTPS，本地 Ollama 可使用环回 HTTP，默认端点为 `http://127.0.0.1:11434/v1/chat/completions`。接口还支持 Ollama 原生 `/api/chat`。

AI 默认关闭。启用后，查询词或短句、可用的上下文句与文献标题会发往所配置的端点。密钥只保存在本机 Zotero 偏好中，并绑定保存时的端点。更改地址后，设置会提示重新保存或清除密钥。设置备份包含端点和模型，导入不同端点时会保留旧密钥的原绑定。

## 验证清单

- 安装包包含独立的 `content/speex-decoder.wasm` 与两套 Fluent 资源，源码 ZIP 包含重建所需的编解码器源码及原始 WASM。
- 本地跑完单测、插件和站点构建、源码打包与合成词典基准。基准涵盖冷/热查询、多卷 MDD、资源池和大 MDX 索引。 [基准记录](archive/verification/query-performance.json)
- 2026-11-28 14:09:37 UTC 在 Linux Zotero 10.0.8 的全新隔离配置中验证，54 步通过。3 项可选公网翻译探针跳过，在线工作流由离线 mock 验证。 [隔离实测报告](archive/verification/zotero-integration-1.5.0.json)
