# 安全政策 · Security Policy

## 报告问题

请通过 GitHub 的 [私密漏洞报告](https://github.com/Noahxie83/zotero-lexibridge/security/advisories/new) 提交，不要公开发布细节。如果该页面不可用，请新建一个 Issue，只说明需要私下联系，不要写出漏洞内容。

报告中请写明版本、影响、重现步骤，以及自制的最小示例文件。请勿附上商业词典或真实的 API 密钥。

安全修复发布在最新版本中，旧版本不单独维护。

## 重点范围

**不受信任的词典文件。** 词典可能来自任何地方，因此插件把它们当作不可信内容处理：

- 词条在禁用脚本的沙盒中显示，样式和标记会先经过过滤。
- 词典引用的远程资源会被拦截，图片、字体和发音只从本机读取。
- 解析与解压设有大小和数量上限。

绕过沙盒、执行词典脚本、发出网络请求、读取词典目录以外的文件，或使用小文件造成长时间卡死或大量占用内存，都属于安全问题。

**API 密钥与查询内容。**

- 密钥保存在本机的 Zotero 偏好中，没有加密。能读取 Zotero 配置目录的程序也能读取密钥。
- 密钥绑定保存时的接口地址，不会发往其他地址，也不会写入设置备份。
- 远程接口必须使用 HTTPS，HTTP 只允许本机环回地址。
- 所有在线来源默认关闭。

密钥出现在备份、日志、诊断摘要或其他地址的请求中，或者关闭来源后仍发送文本，都属于安全问题。如果密钥已经泄露，请先在服务商处作废。

第三方翻译服务自身的漏洞，请向相应服务商报告。

---

## Reporting a vulnerability

Use GitHub's [private vulnerability reporting](https://github.com/Noahxie83/zotero-lexibridge/security/advisories/new) and do not publish the details. If that page is unavailable, open an issue that only asks for private contact.

Include the version, the impact, steps to reproduce, and a minimal file you made yourself. Do not attach commercial dictionaries or real API keys.

Fixes ship in the latest release. Older versions are not maintained separately.

## What we care about most

**Untrusted dictionary files.** A dictionary can come from anywhere, so its content is not trusted. Entries appear in a sandbox without scripts, markup and styles are filtered, remote resources are blocked, and parsing has size limits. Please report any way to run a dictionary's script, make a network request, read files outside the dictionary's folders, or hang Zotero or exhaust its memory with a small file.

**API keys and query text.** Keys are stored unencrypted in local Zotero preferences, so any program that can read your Zotero profile can read them. A key is bound to the endpoint it was saved for, and is never written to a settings backup. Remote endpoints require HTTPS; plain HTTP is allowed only for loopback addresses. Every online source is off by default. Please report any case where a key reaches a backup, a log, a diagnostic summary or another address, or where text is sent for a source that is off. If a key has leaked, revoke it with your provider first.

Report flaws in the translation services themselves to their providers.
