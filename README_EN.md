<p align="right"><a href="README.md">简体中文</a> | <b>English</b></p>

<p align="center">
  <img src="docs/assets/social-preview.png" alt="LexiBridge: Zotero 10, local dictionaries, online translation and AI context" width="100%">
</p>

<h1 align="center">LexiBridge</h1>

<p align="center">
  <b>Look up words, translate, and understand context in Zotero 10</b><br>
  Search your own dictionaries first, then use online translation or AI when you need it, without leaving the paper.
</p>

<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases/latest"><img alt="Latest release v1.7.0" src="https://img.shields.io/badge/release-v1.7.0-246a96?style=flat-square"></a>
  <a href="https://zoteroplugins.org/p/zotero-lexibridge"><img alt="Zotero Plugins Atlas rating A" src="https://zoteroplugins.org/badge/zotero-lexibridge.svg"></a>
  <a href="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml"><img alt="Build status" src="https://github.com/Noahxie83/zotero-lexibridge/actions/workflows/build.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-536575?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://github.com/Noahxie83/zotero-lexibridge/releases/latest"><img alt="Download the plugin" src="docs/assets/button-download-en.svg" height="40"></a>
  &nbsp;
  <a href="https://noahxie83.github.io/zotero-lexibridge/lexibridge/?lang=en"><img alt="Try the live demo" src="docs/assets/button-demo-en.svg" height="40"></a>
  &nbsp;
  <a href="docs/USER_GUIDE_EN.md"><img alt="Read the user guide" src="docs/assets/button-guide-en.svg" height="40"></a>
</p>

<p align="center">
  <img src="docs/assets/lookup-demo-en.gif" alt="Clicking a word in a paper opens the popup beside it; then the source and theme change, the word is saved, and a phrase is highlighted" width="800">
</p>

<p align="center"><sub>Recorded from the <a href="https://noahxie83.github.io/zotero-lexibridge/lexibridge/?lang=en">live demo</a>, which uses the plugin's own popup. The entries were written for this project, and the online and AI results are preset text. This is not a recording of Zotero.</sub></p>

## What's new in 1.7.0

<table>
  <tr>
    <td width="50%" valign="top">
      <h4>The popup leaves your word visible</h4>
      It opens above, below or beside the word, wherever there is more room, and does not cover it as more results arrive.
    </td>
    <td width="50%" valign="top">
      <h4>Dark mode follows your system</h4>
      The popup and the entry darken together, and the dictionary's colors stay distinct. One button in the popup brings back the original colors.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h4>Keep reading while large dictionaries open</h4>
      Dictionaries are read in short steps, so you can still scroll and click. Switching back to a recent dictionary does not open it again.
    </td>
    <td width="50%" valign="top">
      <h4>Clearer settings, fuller English</h4>
      Settings are in five groups with a navigation bar that stays in view. Theme and font size have a live preview. Source names and error messages are now in English too.
    </td>
  </tr>
</table>

Updating keeps your dictionary folders, lookup settings and saved words. If you never chose a theme, the popup will turn dark when your system is dark. See the [release notes](RELEASE_NOTES.md#170) (in Chinese) for every change.

## Interface

<table>
  <tr>
    <td width="33%" align="center"><a href="docs/assets/lookup-light-en.jpg"><img src="docs/assets/lookup-light-en.jpg" alt="Light popup with source tabs, a source header and a dictionary entry"></a><br><sub>Light popup</sub></td>
    <td width="33%" align="center"><a href="docs/assets/lookup-dark-en.jpg"><img src="docs/assets/lookup-dark-en.jpg" alt="Dark popup in which the entry and the popup share one dark background"></a><br><sub>Dark popup that keeps the dictionary's colors distinct</sub></td>
    <td width="33%" align="center"><a href="docs/assets/settings-preview-en.jpg"><img src="docs/assets/settings-preview-en.jpg" alt="The Sources and Appearance groups of the settings, with a live appearance preview"></a><br><sub>Sources and Appearance settings</sub></td>
  </tr>
</table>

You can also try the [popup and settings preview](https://noahxie83.github.io/zotero-lexibridge/interface-preview.html?lang=en) in your browser.

## Quick start

1. **Install.** Download `lexibridge-1.7.0.xpi` from [Releases](https://github.com/Noahxie83/zotero-lexibridge/releases/latest). In Zotero, open **Tools → Plugins** and choose **Install Plugin From File** from the gear menu.
2. **Add a dictionary.** Open **Settings → LexiBridge → Sources**, choose a dictionary file or folder, and set the order. If you only want online translation or Ollama, skip the dictionary and enable that source.
3. **Look something up.** Open a PDF, EPUB or web snapshot, then click a word or select some text. Press **Ctrl/⌘+Alt+D** to type a query.
4. **Keep reading.** Save the word, add it to a note, or highlight the selection in a PDF. Press `Esc` to close the popup.

The interface follows Zotero's language. You can also set it under **Appearance → Interface language**. LexiBridge does not include dictionaries; use files you are licensed to use.

## Query modes and privacy

| Mode | What it does | Good for |
| --- | --- | --- |
| **Current source** | Searches only the selected dictionary or translator | Readers with one favorite dictionary |
| **In order** | Tries each source and stops at the first result | Translating only what your dictionaries lack |
| **All sources** | Searches every enabled source and shows results as they arrive | Comparing dictionaries and translations |

Every online source is **off by default**. Once enabled, a source receives only what this table lists.

| Source | What is sent | Notes |
| --- | --- | --- |
| **Local dictionaries** | Nothing | Lookup, images and audio stay on your computer |
| **Google, Microsoft, Youdao** | Query text and languages | Experimental interfaces that detect the source language and may be limited or stop working |
| **MyMemory** | Query text and languages | Translates from English, or from Chinese when the target is English |
| **AI contextual definitions** | Query text, its sentence, and the publication title | Sent to the endpoint you enter, or to Ollama on your computer |

- Target languages are Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French and German. Online queries can hold 1,200 characters, and local lookups 256.
- When a service limits requests, that source pauses for a while. LexiBridge does not keep retrying or switch to another service.
- API keys stay on your computer and are never written to a settings backup. Remote endpoints must use HTTPS.

## Dictionary formats

| Format | Choose | Keep together with |
| --- | --- | --- |
| **MDX** | `.mdx` | The matching `.mdd`, volumes such as `.1.mdd`, and loose resources |
| **StarDict** | `.ifo` | `.idx` or `.idx.gz`, `.dict` or `.dict.dz`, and optional `.syn` |
| **DSL** | `.dsl`, `.dsl.dz` | Resources in the same folder or in `name.dsl.files/`; extract ZIP files first |

Entries can keep the dictionary's own layout, images, fonts and audio, including offline `.spx` playback. Scripts inside dictionaries never run.

You can also browse headwords, get spelling suggestions, look up words split across lines, and double-click a word inside an entry. Saved words can be searched, filtered by publication, and exported as CSV or for Anki.

The details are in [formats](docs/FORMAT_SUPPORT.md), [resources](docs/RESOURCE_SUPPORT.md) and [offline audio](docs/SPEEX_AUDIO.md), in Chinese.

## FAQ

<details>
<summary>Can I use it entirely offline?</summary>

Yes. Leave the online sources off. Lookup, layout, images and audio all work on your computer.

</details>

<details>
<summary>How do I use local Ollama or my own AI endpoint?</summary>

Open **Settings → LexiBridge → Sources → AI contextual definitions (BYOK / Ollama)**:

- **Ollama:** select **Use local Ollama**, enter the name of an installed model, and leave the key empty.
- **Another compatible service:** enter its `https://` address and model name, then select **Save API key**.

Then enable AI contextual definitions under **Query sources and order**. If you change the address, save the key again. The old key is never sent to the new address.

</details>

<details>
<summary>The popup turned dark after an update. How do I change it back?</summary>

The new default theme follows your system. Select **◐** at the top of the popup, or choose **Use the dictionary theme** under **Settings → LexiBridge → Appearance → Theme**.

</details>

<details>
<summary>Will an update remove my settings or saved words?</summary>

No. Install the new version over the old one. We still recommend exporting a backup first, under **Advanced → Settings migration**.

</details>

<details>
<summary>Can I use only clicking, or only selecting?</summary>

Yes. Keep the main switch on, then set the click and selection switches separately under **Lookup**. With both off, the toolbar button and `Ctrl/⌘+Alt+D` still work.

</details>

<details>
<summary>I see definitions, but no styling, images or audio.</summary>

Check that every `.mdd` volume and loose resource is in place. **Check resources**, under **Advanced → Resources for the current dictionary**, lists what is missing.

</details>

<details>
<summary>Google works in my browser. Why does the plugin report HTTP 429?</summary>

The website and the plugin use different interfaces, and a shared network can also reach the limit. Wait for the pause to end and select **Retry**, or use another source.

</details>

There is more in the [user guide](docs/USER_GUIDE_EN.md#troubleshooting).

## Compatibility and verification

- **Compatibility.** The PDF, EPUB and web snapshot readers of Zotero 10. Scanned PDFs need text recognition first.
- **1.7.0.** All 448 automated tests pass, the plugin and site build, and the popup, settings and showcase were checked in headless Chromium. **This version has not yet been verified inside Zotero 10.**
- **1.6.0.** Passed 8 end-to-end checks (including real large dictionaries) in an isolated Zotero 10.0.10 profile on Windows before release; see the [report](docs/archive/verification/zotero-integration-1.6.0.json).
- **1.5.0.** Passed 54 steps in Zotero 10.0.8 on Linux; see the [report](docs/archive/verification/zotero-integration-1.5.0.json).
- **Third-party rating.** [Zotero Plugins Atlas](https://zoteroplugins.org/p/zotero-lexibridge) reviewed the code of 1.6.0 for security on 2026-12-14 and rated it A. Atlas did not test the plugin in Zotero.

## Contributing and license

See [Contributing](CONTRIBUTING.md#english) to build and test, and the [documentation index](docs/README.md) for everything else. Please [open an issue](https://github.com/Noahxie83/zotero-lexibridge/issues/new/choose) for problems, and report vulnerabilities privately as described in the [security policy](SECURITY.md).

LexiBridge is released under [GPL-3.0-or-later](LICENSE). Third-party code is listed in [Third party notices](THIRD_PARTY.md). It is an independent plugin and is not affiliated with Zotero.
