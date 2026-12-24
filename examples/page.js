/* SPDX-License-Identifier: GPL-3.0-or-later */
// Page controls run independently of the dictionary demo bundle.
(() => {
  const root = document.documentElement, button = document.getElementById('theme-toggle');
  const english = () => root.lang.startsWith('en');
  const say = (zh, en) => english() ? en : zh;

  const systemDark = window.matchMedia('(prefers-color-scheme:dark)');
  const theme = () => root.dataset.theme || (systemDark.matches ? 'dark' : 'light');
  function labelTheme() {
    const dark = theme() === 'dark';
    button.textContent = dark ? say('浅色', 'Light') : say('深色', 'Dark');
    button.setAttribute('aria-label', dark ? say('切换至浅色主题', 'Switch to light theme') : say('切换至深色主题', 'Switch to dark theme'));
  }
  function updateTheme() { labelTheme(); window.dispatchEvent(new Event('local-dictionary-theme')); }
  button.addEventListener('click', () => { root.dataset.theme = theme() === 'dark' ? 'light' : 'dark'; updateTheme(); });
  systemDark.addEventListener('change', () => { if (!root.dataset.theme) updateTheme(); });

  // The document itself is Chinese. English text comes from site-en.json.
  const catalog = window.lexibridgeEnglish, original = new Map();
  const description = document.querySelector('meta[name=description]');
  const fields = [
    { key: 'title', get: () => document.title, set: value => { document.title = value; } },
    { key: 'description', get: () => description.content, set: value => { description.content = value; } },
  ];
  for (const node of document.querySelectorAll('[data-i18n]')) fields.push({ key: node.dataset.i18n, get: () => node.innerHTML, set: value => { node.innerHTML = value; } });
  for (const node of document.querySelectorAll('[data-i18n-attr]')) for (const pair of node.dataset.i18nAttr.split(';')) {
    const [name, key] = pair.split(':');
    fields.push({ key, get: () => node.getAttribute(name), set: value => node.setAttribute(name, value) });
  }
  function setLanguage(language) {
    if (!original.size) for (const field of fields) original.set(field, field.get());
    root.lang = language;
    for (const field of fields) field.set(english() ? catalog[field.key] : original.get(field));
    for (const choice of document.querySelectorAll('[data-language]')) choice.setAttribute('aria-pressed', String(choice.dataset.language === language));
    labelTheme();
    window.dispatchEvent(new Event('lexibridge-language'));
  }
  const remember = value => { try { localStorage.setItem('lexibridge-site-language', value); } catch { /* Storage can be unavailable. */ } };
  const remembered = () => { try { return localStorage.getItem('lexibridge-site-language'); } catch { return null; } };
  const requested = new URLSearchParams(location.search).get('lang') || remembered() || navigator.language || 'zh';
  document.querySelectorAll('[data-language]').forEach(choice => choice.addEventListener('click', () => {
    remember(choice.dataset.language); setLanguage(choice.dataset.language);
  }));
  setLanguage(/^zh/i.test(requested) ? 'zh-CN' : 'en');

  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion:reduce)').matches) {
    const reveal = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.remove('pending'); reveal.unobserve(entry.target); }
    }, { threshold: 0.08 });
    document.querySelectorAll('.reveal').forEach(section => { section.classList.add('pending'); reveal.observe(section); });
  }

  const loader = document.getElementById('demo-loader');
  if (!loader) return; // The offline page already contains the demo.
  const target = document.getElementById('reader');
  let pending, observer;
  function loadDemo() {
    if (pending) return pending;
    observer?.disconnect(); target.textContent = say('正在加载示例词典…', 'Loading the sample dictionaries…'); target.setAttribute('aria-busy', 'true');
    pending = new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = loader.dataset.src;
      script.onload = resolve;
      script.onerror = () => {
        script.remove(); pending = null; target.removeAttribute('aria-busy');
        target.textContent = say('示例词典加载失败，请检查连接。', 'The sample dictionaries could not be loaded. Check your connection.');
        const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = say('重新加载', 'Try again');
        retry.addEventListener('click', () => { void loadDemo().catch(() => {}); }); target.append(retry);
        reject(new Error('The demo script could not be loaded'));
      };
      document.head.append(script);
    });
    return pending;
  }
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadDemo().catch(() => {});
    }, { rootMargin: '400px' });
    observer.observe(target);
  } else void loadDemo().catch(() => {});
})();
