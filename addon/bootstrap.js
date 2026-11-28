/* SPDX-License-Identifier: GPL-3.0-or-later */
var pluginScope;

async function startup({ id, rootURI }) {
  await Zotero.initializationPromise;
  await Zotero.uiReadyPromise;
  pluginScope = { Zotero, Services, ChromeUtils, Cc, Ci, Cu, IOUtils,
    PathUtils: typeof PathUtils !== 'undefined' ? PathUtils : undefined,
    URL, TextDecoder, TextEncoder, WebAssembly, setInterval, clearInterval, setTimeout, clearTimeout,
    rootURI,
    async loadAsset(relativePath) {
      const url = rootURI + relativePath;
      let xhr;
      try {
        xhr = await Zotero.HTTP.request('GET', url, {
          responseType: 'arraybuffer', anon: true, successCodes: [0, 200], errorDelayMax: 0, noRetryOnThrottle: true,
        });
      } catch (error) {
        if (!url.startsWith('jar:file:')) throw error;
        // Zotero 10.0.8's HTTP wrapper reads nsIURI.username, which JAR URIs do not implement.
        xhr = await new Promise((resolve, reject) => {
          const request = new XMLHttpRequest({ mozAnon: true });
          request.open('GET', url);
          request.responseType = 'arraybuffer';
          request.onload = () => resolve(request);
          request.onerror = () => reject(new Error('插件资源无法读取。'));
          request.send();
        });
      }
      if (xhr.status !== 0 && xhr.status !== 200) throw new Error('插件资源无法读取。');
      if (!xhr.response?.byteLength) throw new Error('插件资源无法读取。');
      return new Uint8Array(xhr.response);
    },
  };
  Services.scriptloader.loadSubScript(rootURI + "content/plugin.js", pluginScope);
  Zotero.LocalDictionary = pluginScope.LocalDictionaryModule.createApp(pluginScope, id);
  // Preserve the old API alias and preference namespace for in-place upgrades.
  Zotero.LocalMDXClick = Zotero.LocalDictionary;
  await Zotero.LocalMDXClick.start();
}

async function shutdown() {
  try { await Zotero.LocalMDXClick?.stop(); }
  finally {
    delete Zotero.LocalMDXClick;
    delete Zotero.LocalDictionary;
    pluginScope = undefined;
  }
}

function install() {}
function uninstall() {}
