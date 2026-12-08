/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { api, makeDictionary } from './fixtures.mjs';
import { formatFS } from './format-fixtures.mjs';

const HAN = /\p{Script=Han}/u;

function pickerApp() {
  const choices = [], pickers = [], alerts = [];
  const parent = {};
  const prefs = new Map([['localMDXClick.uiLanguage', 'en-US']]);
  const backups = new Map();
  const IOUtils = formatFS({
    '/dict/Test.mdx': makeDictionary([['word', 'definition']]),
    '/empty/readme.txt': new Uint8Array(1),
  });
  const stat = IOUtils.stat;
  IOUtils.stat = async path => backups.get(path) || stat(path);
  IOUtils.readUTF8 = async path => backups.get(path).text;
  class FilePicker {
    modeGetFolder = 'folder';
    modeOpen = 'open';
    modeOpenMultiple = 'multiple';
    modeSave = 'save';
    returnOK = 0;
    returnReplace = 1;
    init(window, title, mode) { assert.equal(window, parent); this.title = title; this.mode = mode; }
    appendFilter(label, extension) { this.filter = [label, extension]; }
    async show() {
      pickers.push([this.title, this.mode, this.filter]);
      this.file = choices.shift();
      return this.file ? this.returnOK : 2;
    }
  }
  const app = api.createApp({
    Zotero: {
      locale: 'zh-CN', Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
      Reader: { _readers: [], unregisterEventListener() {} }, logError() {},
    },
    ChromeUtils: { importESModule: () => ({ FilePicker }) },
    Services: { prompt: { alert(window, title, message) { assert.equal(window, parent); alerts.push([title, message]); } } },
    IOUtils, clearInterval() {},
  }, 'phase6a-picker');
  return { app, parent, prefs, choices, pickers, alerts, backups };
}

function backup(settings) {
  return { size: 1024, text: JSON.stringify({ format: 'local-dictionary-settings', version: 1, settings }) };
}

test('Stage 6A: native file pickers use English titles and filters, including backup relocation', async t => {
  const { app, parent, prefs, choices, pickers, backups } = pickerApp();
  t.after(() => app.stop());
  await app.scanFolder('/dict');
  app.vocabulary.add({ word: 'word', results: [{ headword: 'word', dictionaryName: 'Test', html: 'definition' }] });
  await app.chooseDictionary(parent);
  await app.chooseFile(parent);
  await app.chooseResources(parent, 'folder');
  await app.chooseResources(parent, 'mdd');
  await app.exportWords(parent, 'csv');
  await app.exportWords(parent, 'anki');
  await app.backupSettings(parent);
  backups.set('/backup.json', backup({ directories: '["/moved"]' }));
  choices.push('/backup.json');
  await app.importSettings(parent);
  assert.deepEqual(pickers, [
    ['Choose a dictionary folder', 'folder', undefined],
    ['Choose a local dictionary file', 'open', ['Local dictionaries (MDX / StarDict / DSL)', '*.mdx; *.ifo; *.dsl; *.dsl.dz']],
    ['Choose an external resource folder for the current dictionary', 'folder', undefined],
    ['Choose additional MDD files or volumes (multiple selection allowed)', 'multiple', ['MDD resource files', '*.mdd']],
    ['Export vocabulary', 'save', ['CSV', '*.csv']],
    ['Export vocabulary', 'save', ['TSV', '*.tsv']],
    ['Back up settings and vocabulary', 'save', ['JSON', '*.json']],
    ['Import a LexiBridge backup', 'open', ['JSON', '*.json']],
    ['Locate the dictionary folder from the backup: /moved', 'folder', undefined],
  ]);
  assert.doesNotMatch(JSON.stringify(pickers), HAN);

  prefs.set('localMDXClick.uiLanguage', 'zh-CN');
  await app.chooseFile(parent);
  await app.backupSettings(parent);
  assert.deepEqual(pickers.slice(-2), [
    ['选择本地词典入口文件', 'open', ['本地词典（MDX / StarDict / DSL）', '*.mdx; *.ifo; *.dsl; *.dsl.dz']],
    ['备份设置与生词', 'save', ['JSON', '*.json']],
  ]);
});

test('Stage 6A: settings actions localize file validation, empty exports, backup failures, and scan alerts', async t => {
  const { app, parent, choices, backups, alerts, prefs } = pickerApp();
  t.after(() => app.stop());
  choices.push('/not-a-dictionary.txt');
  await assert.rejects(app.chooseFile(parent), { message: 'Choose a .mdx, .ifo, .dsl, or .dsl.dz file.' });
  await assert.rejects(app.exportWords(parent, 'csv'), { message: 'There are no saved vocabulary records.' });
  await assert.rejects(app.exportWords(parent, 'csv', { search: 'word' }), { message: 'No vocabulary records match the current filters.' });

  choices.push('/too-large.json');
  backups.set('/too-large.json', { size: 36 * 1024 * 1024 + 1 });
  await assert.rejects(app.importSettings(parent), { message: 'The backup file is larger than 36 MiB.' });
  choices.push('/invalid.json');
  backups.set('/invalid.json', { size: 2, text: '{}' });
  await assert.rejects(app.importSettings(parent), { message: 'The file is not a valid LexiBridge backup.' });
  choices.push('/empty-backup.json');
  backups.set('/empty-backup.json', backup({ directories: '["/empty"]' }));
  await assert.rejects(app.importSettings(parent), { message: 'No supported dictionaries were found in the selected folders. Import was cancelled and the existing settings were kept.' });

  choices.push('/unavailable', '/dict/Test.mdx');
  await app.chooseDictionary(parent);
  prefs.set('localMDXClick.directories', '["/unavailable"]');
  await app.chooseFile(parent);
  assert.deepEqual(alerts, [
    ['LexiBridge', 'missing: /unavailable'],
    ['LexiBridge', 'missing: /unavailable'],
  ]);
  assert.doesNotMatch(JSON.stringify(alerts), HAN);

  prefs.set('localMDXClick.vocabulary', '{}');
  await assert.rejects(app.exportWords(parent, 'csv'), { message: 'Could not read the saved vocabulary for export.' });
  choices.push('/backup-output.json');
  await assert.rejects(app.backupSettings(parent), { message: 'Could not back up settings and vocabulary. Check the current settings and vocabulary records.' });
  choices.push('/vocabulary.json');
  backups.set('/vocabulary.json', backup({ vocabulary: '[]' }));
  await assert.rejects(app.importSettings(parent), { message: 'Could not import the saved vocabulary.' });
});
