# LexiBridge quick start

LexiBridge adds dictionary lookup, translation, and contextual definitions to Zotero 10's PDF, EPUB, and webpage snapshot readers. [简体中文使用指南](USER_GUIDE.md)

## Install and look up a word

1. Download the `.xpi` package for Zotero 10. [GitHub Releases](https://github.com/Noahxie83/zotero-lexibridge/releases)
2. Open **Tools → Plugins** in Zotero and drag the downloaded file into the Plugins window. You can also choose **Install Plugin From File** from the gear menu. Restart Zotero if prompted and reopen the reader. [Zotero plugin installation](https://www.zotero.org/support/plugins)
3. Open **Settings → LexiBridge → Sources** and add a local dictionary or enable a translation source. Under **Appearance → Interface language**, choose English, 简体中文, or **Follow Zotero**. The settings and reader toolbar update immediately.
4. Click a word or drag to select text. Use **Look up** on the reader toolbar or **Ctrl/⌘+Alt+D** to look up the selection or open an input box. Click and selection lookup have separate switches under **Lookup**.

### The five settings groups

The bar at the top of the settings stays visible. Select a name to jump to that group.

| Group | What it holds |
| --- | --- |
| **Lookup** | Main switch, click and selection switches, query scope, display mode, target language, online lookup for long sentences |
| **Sources** | Dictionary library, query sources and order, dictionary folders, AI contextual definitions |
| **Appearance** | Interface language, theme, font size, popup size and pronunciation, with a live preview |
| **Vocabulary** | Search, filter, export and delete saved words; choose how notes are written |
| **Advanced** | Resources for the current dictionary, MDD order, settings migration |

## Read with the popup

- The popup opens on the roomier side of the word: above, below or beside it. It does not cover the word when more results arrive. Long results scroll inside the popup.
- When you search several sources, each has its own header that stays visible while you scroll. Select a header to collapse it, or a source tab at the top to jump to it.
- Drag the title bar to move the popup and a corner to resize it. **Pin** keeps it open while you scroll or click elsewhere. Press Esc or × to close it.
- **Back** and **Forward** step through the lookups of this reading session. Double-click a word inside a definition to look it up.

### Theme

The default theme is **Follow system**. In light mode, dictionaries keep their own colors. In dark mode, the popup and the entry darken together, and the dictionary's colors stay distinct. You can also choose **Use the dictionary theme**, **Light** or **Dark** under **Appearance → Theme**.

Select **◐** at the top of the popup to switch between dark and the dictionary's own colors. The current results change at once, without a new lookup, and the choice is saved.

The sample card under **Appearance** shows changes to the font size and popup size as you make them.

## Add an offline dictionary

Use **Sources → Dictionary library → Choose dictionary file…** or **Choose dictionary folder…**. LexiBridge uses dictionary files you provide.

| Format | Select | Keep alongside it |
| --- | --- | --- |
| MDX | `.mdx` | Matching `.mdd` archives and numbered volumes such as `.1.mdd`, plus loose assets |
| StarDict | `.ifo` | Matching `.idx` or `.idx.gz` and `.dict` or `.dict.dz`, plus optional `.syn` and `res/` |
| DSL | `.dsl` or `.dsl.dz` | Loose assets beside the dictionary or in its `.dsl.files/` folder. Extract `.files.zip` first. |

Enable the dictionary under **Query sources and order** and choose it as the current source. The original dictionary layout uses local styles, images, fonts, and audio. Click an audio link or speaker icon to play a pronunciation. The built-in Speex decoder loads on demand for standard Ogg/SPX audio and works offline. [Supported formats](FORMAT_SUPPORT.md) · [Local audio](SPEEX_AUDIO.md)

## Turn on translation or AI

All five optional sources start disabled. Enable the ones you want under **Sources → Query sources and order**. The four translation providers are Google Translate, Microsoft Translator (Edge), Youdao's web demo, and MyMemory. MyMemory translates from English by default and uses Simplified Chinese as the source when the target is English.

Choose a target language under **Lookup**. The seven options are Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French, and German. Online and AI requests accept up to **1,200 characters** of query text. Local dictionary lookups accept up to **256 characters and 16 words**. **Query scope** lets you use the current source, try sources in order until one matches, or search all enabled sources.

### Set up local Ollama or a remote endpoint

1. Start Ollama and install the model you want to run locally. In **Sources → AI contextual definitions (BYOK / Ollama)**, click **Use local Ollama**. It fills in `http://127.0.0.1:11434/v1/chat/completions`. You can also use `http://127.0.0.1:11434/api/chat`. Enter the installed model name, including its tag where applicable, and leave the API key blank. [Ollama API compatibility](https://docs.ollama.com/api/openai-compatibility)
2. For a remote OpenAI-compatible service, enter its full HTTPS chat completions URL and model name. If the service requires a key, enter it and click **Save API key**.
3. Enable **AI contextual definitions** under **Query sources and order**. To test your setup, select AI as the current source and run a short lookup.

### What leaves Zotero

- Local dictionaries and their audio work offline. Dictionary pages render in a script-free sandbox with local assets.
- The four translation providers receive only your query text and the relevant language parameters. The enabled AI source can also send the surrounding sentence (up to 600 characters) and the publication title (up to 200 characters) to the endpoint you configured. Dictionary entries, saved vocabulary, and document links stay in the local workflow.
- AI endpoint URLs use HTTPS or loopback HTTP (`localhost`, `127.0.0.1`, or `[::1]`). Zotero stores the key in local preferences bound to that endpoint. Changing the endpoint requires re-saving a key for the new address if needed. Backup v1 excludes the key.

## Save vocabulary and notes

Select **Save word** after a local dictionary match to keep the definition and available reading context. **Add to note** also writes to an editable Zotero library. With the default merge mode, entries share a note under their parent item and remain distinct across attachments.

Under **Vocabulary**, search, filter by publication, and browse pages. Export all matches as CSV or Anki TSV. Enable **Distinguish same-word Anki cards by publication/page** to include available publication, page, and attachment details in the first field. The vocabulary file lives at `lexibridge/vocabulary.json` in the Zotero data directory. **Advanced → Settings migration** creates a Backup v1 JSON with settings and vocabulary.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| A PDF word does not respond | Try copying body text with Zotero. Scanned pages need an OCR text layer. Check the lookup switch and selected source. |
| The popup turned dark after an update | Since 1.7.0 the default theme follows the system. Select **◐** at the top of the popup, or choose **Use the dictionary theme** under **Appearance → Theme**. |
| A dictionary is missing from the list | Choose the entry file and refresh the dictionary folders. Keep all companion files at the expected paths. |
| Images, styling, or audio are missing | Select the original dictionary layout and run **Check resources** for the current dictionary. Check the availability and order of MDD volumes and external folders. **Copy diagnostic summary** omits absolute paths. |
| An online source returns HTTP 429 | Wait for that source's cooldown and retry manually, or select another enabled source. |
| Ollama returns a connection or model error | Verify the local service is running, the endpoint is correct, and the model name matches an installed model. |

More: [documentation index](README.md) · [report a problem](https://github.com/Noahxie83/zotero-lexibridge/issues/new/choose)
