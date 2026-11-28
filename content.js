(() => {
  'use strict';

  if (window.__deepseekPlusLoaded) return;
  window.__deepseekPlusLoaded = true;

  const DEFAULTS = {
    enabled: true,
    rtl: true,
    math: true,
    code: true,
    typography: true,
    theme: 'native',
    font: 'system',
    fontSize: 16,
    lineHeight: 1.85,
    contentWidth: 920,
    focus: false,
    reading: false,
    showDock: true
  };

  let settings = { ...DEFAULTS };
  let observer = null;
  let scanQueued = false;
  let dockHost = null;
  let shadow = null;
  let panelOpen = false;
  const processed = new WeakSet();
  const MESSAGE_ROOTS = [
    '.ds-markdown',
    '.markdown-body',
    '[class*="markdown-content"]',
    '[class*="ds-markdown"]'
  ].join(',');
  const PERSIAN_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
  const MATH_SELECTOR = '.katex, .katex-display, mjx-container, .MathJax, [class*="math-block"], [data-math]';
  const CODE_SELECTOR = 'pre, pre code, .md-code-block, [class*="code-block"]';

  const storageGet = () => new Promise(resolve => {
    try { chrome.storage.local.get('dspSettings', r => resolve({ ...DEFAULTS, ...(r.dspSettings || {}) })); }
    catch { resolve({ ...DEFAULTS }); }
  });
  const storageSet = patch => new Promise(resolve => {
    settings = { ...settings, ...patch };
    try { chrome.storage.local.set({ dspSettings: settings }, resolve); }
    catch { resolve(); }
  });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

  function hasPersian(node) {
    const text = (node?.textContent || '').trim();
    return text.length > 0 && PERSIAN_RE.test(text);
  }

  function isInsideProtected(el) {
    return !!el.closest(`${CODE_SELECTOR}, ${MATH_SELECTOR}, [contenteditable="true"], textarea, input, button, a`);
  }

  const DIR_DATA_KEYS = { 'dsp-rtl-block':'dspOriginalDirRtl', 'dsp-ltr-isolate':'dspOriginalDirMath', 'dsp-code-ltr':'dspOriginalDirCode' };

  function markDirection(el, direction, className) {
    if (!el.classList.contains(className)) {
      const key = DIR_DATA_KEYS[className];
      el.dataset[key] = el.hasAttribute('dir') ? el.getAttribute('dir') : '__dsp_none__';
    }
    el.setAttribute('dir', direction);
    el.classList.add(className);
  }

  function restoreDirection(el, className) {
    const key = DIR_DATA_KEYS[className];
    const previous = el.dataset[key];
    if (previous === '__dsp_none__') el.removeAttribute('dir');
    else if (previous !== undefined) el.setAttribute('dir', previous);
    el.classList.remove(className);
    delete el.dataset[key];
  }

  function applyDirection(root) {
    if (!settings.rtl) {
      root.querySelectorAll('.dsp-rtl-block').forEach(el => restoreDirection(el, 'dsp-rtl-block'));
      return;
    }
    const blocks = root.querySelectorAll('p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, dt, dd, figcaption');
    blocks.forEach(block => {
      if (isInsideProtected(block)) return;
      if (hasPersian(block)) {
        markDirection(block, 'rtl', 'dsp-rtl-block');
      } else if (block.classList.contains('dsp-rtl-block')) {
        restoreDirection(block, 'dsp-rtl-block');
      }
    });

    // Some answers contain text directly inside a div rather than a paragraph.
    root.querySelectorAll(':scope > div, :scope > section').forEach(block => {
      if (!block.querySelector('p, ul, ol, pre, table, blockquote') && hasPersian(block) && !isInsideProtected(block)) {
        markDirection(block, 'rtl', 'dsp-rtl-block');
      }
    });
  }

  function applyMathAndCode(root) {
    if (settings.math) root.querySelectorAll(MATH_SELECTOR).forEach(el => markDirection(el, 'ltr', 'dsp-ltr-isolate'));
    else root.querySelectorAll('.dsp-ltr-isolate').forEach(el => restoreDirection(el, 'dsp-ltr-isolate'));
    if (settings.code) root.querySelectorAll(CODE_SELECTOR).forEach(el => markDirection(el, 'ltr', 'dsp-code-ltr'));
    else root.querySelectorAll('.dsp-code-ltr').forEach(el => restoreDirection(el, 'dsp-code-ltr'));
  }

  function resetEnhancements() {
    document.querySelectorAll('.dsp-rtl-block, .dsp-ltr-isolate, .dsp-code-ltr').forEach(el => {
      ['dsp-rtl-block', 'dsp-ltr-isolate', 'dsp-code-ltr'].forEach(cls => {
        if (el.classList.contains(cls)) restoreDirection(el, cls);
      });
    });
    document.querySelectorAll('.dsp-auto-input').forEach(el => {
      if (el.dataset.dspDirAdded === '1') el.removeAttribute('dir');
      delete el.dataset.dspDirAdded;
      el.classList.remove('dsp-auto-input');
    });
  }

  function applyInputDirection() {
    document.querySelectorAll('textarea, input:not([type="button"]):not([type="submit"])').forEach(el => {
      if (el.closest('#dsp-plus-host')) return;
      if (!settings.rtl) {
        if (el.classList.contains('dsp-auto-input')) {
          if (el.dataset.dspDirAdded === '1') el.removeAttribute('dir');
          delete el.dataset.dspDirAdded;
          el.classList.remove('dsp-auto-input');
        }
        return;
      }
      if (!el.hasAttribute('dir')) { el.setAttribute('dir', 'auto'); el.dataset.dspDirAdded = '1'; }
      el.classList.add('dsp-auto-input');
    });
  }

  function scan() {
    scanQueued = false;
    applyPageSettings();
    if (!settings.enabled) { resetEnhancements(); return; }
    const roots = getMessageRoots();
    roots.forEach(root => {
      applyDirection(root);
      applyMathAndCode(root);
      processed.add(root);
    });
    applyInputDirection();
  }

  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(scan);
  }

  function applyPageSettings() {
    const html = document.documentElement;
    html.classList.toggle('dsp-plus-enabled', !!settings.enabled);
    html.classList.toggle('dsp-plus-typography', !!settings.typography);
    html.classList.toggle('dsp-plus-focus', !!settings.focus);
    html.classList.toggle('dsp-plus-reading', !!settings.reading);
    html.dataset.dspTheme = settings.theme;
    html.style.setProperty('--dsp-font-size', `${Number(settings.fontSize) || 16}px`);
    html.style.setProperty('--dsp-line-height', `${Number(settings.lineHeight) || 1.85}`);
    html.style.setProperty('--dsp-content-width', `${Number(settings.contentWidth) || 920}px`);
    const font = settings.font === 'vazirmatn'
      ? 'Vazirmatn, Tahoma, Arial, sans-serif'
      : settings.font === 'tahoma'
        ? 'Tahoma, Arial, sans-serif'
        : 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    html.style.setProperty('--dsp-font-family', font);
  }

  function getMessageRoots() {
    return [...document.querySelectorAll(MESSAGE_ROOTS)].filter(el => !el.closest('#dsp-plus-host') && !el.parentElement?.closest(MESSAGE_ROOTS));
  }

  function latestMessage() {
    const roots = getMessageRoots();
    return roots.length ? roots[roots.length - 1] : null;
  }

  async function copyLatest() {
    const root = latestMessage();
    if (!root) return toast('هنوز پاسخی برای کپی پیدا نکردم.');
    const text = root.innerText || root.textContent || '';
    try {
      await navigator.clipboard.writeText(text.trim());
      toast('متن آخرین پاسخ کپی شد.');
    } catch {
      toast('مرورگر اجازه کپی نداد؛ دسترسی Clipboard را بررسی کن.');
    }
  }

  async function addBookmark() {
    const root = latestMessage();
    if (!root) return toast('پاسخی برای ذخیره پیدا نکردم.');
    const text = (root.innerText || root.textContent || '').trim();
    if (!text) return toast('متن پاسخ خالی است.');
    chrome.storage.local.get({ dspBookmarks: [] }, result => {
      const bookmarks = result.dspBookmarks || [];
      const key = `${location.pathname}:${text.slice(0, 120)}`;
      if (bookmarks.some(b => b.key === key)) return toast('این پاسخ قبلاً ذخیره شده است.');
      bookmarks.unshift({ key, text, url: location.href, date: new Date().toISOString(), title: document.title });
      chrome.storage.local.set({ dspBookmarks: bookmarks.slice(0, 100) }, () => toast('پاسخ به نشان‌شده‌ها اضافه شد.'));
    });
  }

  function searchConversation(query) {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return toast('عبارت جستجو را وارد کن.');
    const roots = getMessageRoots();
    const match = roots.find(el => (el.innerText || el.textContent || '').toLocaleLowerCase().includes(q));
    if (!match) return toast('در پیام‌های بارگذاری‌شده نتیجه‌ای پیدا نشد.');
    match.scrollIntoView({ behavior: 'smooth', block: 'center' });
    match.classList.add('dsp-search-hit');
    setTimeout(() => match.classList.remove('dsp-search-hit'), 2200);
    toast('نتیجه پیدا شد.');
  }

  function toast(message) {
    if (!shadow) return;
    const el = shadow.querySelector('.dsp-toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  function createDock() {
    if (dockHost || !document.documentElement) return;
    dockHost = document.createElement('div');
    dockHost.id = 'dsp-plus-host';
    shadow = dockHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host{all:initial;color-scheme:light;--bg:#111827;--panel:#182233;--surface:#223047;--text:#edf3fb;--muted:#9aaac0;--line:rgba(255,255,255,.09);--accent:#60a5fa;--accent2:#8b5cf6;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
        *{box-sizing:border-box}button,input,select{font:inherit}.launcher{position:fixed;right:18px;bottom:20px;z-index:2147483646;border:1px solid rgba(255,255,255,.16);background:linear-gradient(135deg,#2563eb,#7c3aed);color:white;border-radius:999px;padding:10px 15px;box-shadow:0 12px 36px rgba(18,35,65,.3);cursor:pointer;display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;letter-spacing:.1px}.launcher svg{width:18px;height:18px}.launcher:hover{filter:brightness(1.08);transform:translateY(-1px)}
        .panel{position:fixed;right:18px;bottom:72px;width:min(365px,calc(100vw - 28px));max-height:min(690px,calc(100vh - 105px));overflow:auto;z-index:2147483647;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:18px;box-shadow:0 24px 70px rgba(0,0,0,.34);padding:16px;display:none;font-size:13px;line-height:1.5}.panel.open{display:block;animation:pop .16s ease-out}@keyframes pop{from{opacity:0;transform:translateY(7px) scale(.985)}to{opacity:1;transform:none}}
        .head{display:flex;align-items:center;justify-content:space-between;margin-bottom:13px}.brand{display:flex;align-items:center;gap:9px}.logo{width:31px;height:31px;border-radius:10px;background:linear-gradient(135deg,#3b82f6,#8b5cf6);display:grid;place-items:center;font-weight:800;font-size:14px}.name{font-weight:750;font-size:14px}.sub{color:var(--muted);font-size:11px}.close{border:0;background:transparent;color:var(--muted);font-size:21px;cursor:pointer;padding:2px 7px;border-radius:7px}.close:hover{background:var(--surface);color:white}
        .section{border-top:1px solid var(--line);padding-top:12px;margin-top:12px}.section-title{font-size:11px;color:var(--muted);font-weight:700;letter-spacing:.7px;text-transform:uppercase;margin-bottom:8px}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 0}.row .label{font-weight:600}.hint{color:var(--muted);font-size:11px;margin-top:1px}.switch{appearance:none;width:36px;height:21px;border-radius:99px;background:#475569;position:relative;cursor:pointer;flex:none;transition:.18s}.switch:before{content:"";position:absolute;width:15px;height:15px;left:3px;top:3px;border-radius:50%;background:white;transition:.18s}.switch:checked{background:#3b82f6}.switch:checked:before{transform:translateX(15px)}
        .field{display:flex;gap:8px;align-items:center}.field input,.field select,.search{min-width:0;width:100%;background:var(--panel);border:1px solid var(--line);color:var(--text);border-radius:9px;padding:8px 9px;outline:none}.field input:focus,.field select:focus,.search:focus{border-color:var(--accent)}input[type=range]{accent-color:#60a5fa;width:125px}.value{color:var(--muted);font-variant-numeric:tabular-nums;min-width:34px;text-align:right}
        .actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.action{border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:10px;padding:10px 8px;cursor:pointer;font-size:12px;font-weight:650}.action:hover{border-color:rgba(96,165,250,.65);background:#293b55}.searchline{display:flex;gap:7px}.searchline .action{white-space:nowrap;padding-inline:12px}.note{font-size:10px;color:var(--muted);margin-top:12px;line-height:1.6}.toast{position:fixed;right:18px;bottom:76px;z-index:2147483647;background:#0f172a;color:#fff;border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 30px rgba(0,0,0,.25);padding:10px 13px;border-radius:10px;font-size:12px;opacity:0;transform:translateY(6px);pointer-events:none;transition:.18s;max-width:min(330px,calc(100vw - 36px))}.toast.show{opacity:1;transform:none}
        @media(max-width:520px){.launcher{right:12px;bottom:12px}.panel{right:10px;bottom:62px}.toast{right:12px;bottom:62px}}
      </style>
      <button class="launcher" type="button" aria-label="Open DeepSeek Plus"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"/><path d="m19 16 .8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z"/></svg> DeepSeek Plus</button>
      <section class="panel" aria-label="DeepSeek Plus settings">
        <header class="head"><div class="brand"><div class="logo">D+</div><div><div class="name">DeepSeek Plus</div><div class="sub">Persian · Reading · Productivity</div></div></div><button class="close" aria-label="Close">×</button></header>
        <div class="section" style="border-top:0;padding-top:0;margin-top:0"><div class="section-title">نمایش و خوانایی</div>
          <div class="row"><div><div class="label">فعال‌سازی افزونه</div><div class="hint">اعمال اصلاحات روی پاسخ‌ها</div></div><input class="switch" type="checkbox" data-setting="enabled"></div>
          <div class="row"><div><div class="label">اصلاح فارسی و RTL</div><div class="hint">تشخیص پاراگراف‌های فارسی</div></div><input class="switch" type="checkbox" data-setting="rtl"></div>
          <div class="row"><div><div class="label">اصلاح فرمول‌ها</div><div class="hint">جدا نگه‌داشتن فرمول‌های ریاضی</div></div><input class="switch" type="checkbox" data-setting="math"></div>
          <div class="row"><div><div class="label">بهبود کدها</div><div class="hint">جهت LTR و فونت monospace</div></div><input class="switch" type="checkbox" data-setting="code"></div>
          <div class="row"><div><div class="label">تایپوگرافی بهتر</div><div class="hint">فونت، اندازه و فاصله خطوط</div></div><input class="switch" type="checkbox" data-setting="typography"></div>
          <div class="row"><span class="label">فونت</span><div class="field" style="width:172px"><select data-setting="font"><option value="system">سیستم</option><option value="vazirmatn">Vazirmatn (در صورت نصب)</option><option value="tahoma">Tahoma</option></select></div></div>
          <div class="row"><span class="label">اندازه متن</span><div class="field"><input type="range" min="13" max="21" step="1" data-setting="fontSize"><span class="value" data-value="fontSize"></span></div></div>
          <div class="row"><span class="label">فاصله خطوط</span><div class="field"><input type="range" min="1.4" max="2.2" step="0.05" data-setting="lineHeight"><span class="value" data-value="lineHeight"></span></div></div>
          <div class="row"><span class="label">عرض متن</span><div class="field"><input type="range" min="640" max="1200" step="20" data-setting="contentWidth"><span class="value" data-value="contentWidth"></span></div></div>
          <div class="row"><span class="label">تم محتوای پاسخ</span><div class="field" style="width:142px"><select data-setting="theme"><option value="native">مطابق DeepSeek</option><option value="soft-light">روشن ملایم</option><option value="soft-dark">تیره ملایم</option></select></div></div>
        </div>
        <div class="section"><div class="section-title">حالت‌های کاری</div>
          <div class="row"><div><div class="label">Focus Mode</div><div class="hint">مخفی کردن سایدبار برای تمرکز</div></div><input class="switch" type="checkbox" data-setting="focus"></div>
          <div class="row"><div><div class="label">Reading Mode</div><div class="hint">عرض و فاصله مناسب مطالعه</div></div><input class="switch" type="checkbox" data-setting="reading"></div>
        </div>
        <div class="section"><div class="section-title">ابزارهای گفتگو</div>
          <div class="searchline"><input class="search" id="dsp-search" placeholder="جستجو در پیام‌های بارگذاری‌شده…"><button class="action" id="dsp-search-btn">جستجو</button></div>
          <div class="actions" style="margin-top:8px"><button class="action" id="dsp-copy">کپی آخرین پاسخ</button><button class="action" id="dsp-bookmark">ذخیره آخرین پاسخ</button><button class="action" id="dsp-bookmarks" style="grid-column:1/-1">نمایش نشان‌شده‌ها</button></div>
          <div id="dsp-bookmark-list" style="display:none;margin-top:9px;max-height:180px;overflow:auto"></div>
        </div>
        <div class="note">تنظیمات فقط در همین مرورگر ذخیره می‌شوند. متن گفتگو به هیچ سرور یا سرویس خارجی ارسال نمی‌شود. جستجو فقط پیام‌هایی را بررسی می‌کند که در صفحه بارگذاری شده‌اند.</div>
      </section>
      <div class="toast" role="status" aria-live="polite"></div>
    `;
    document.documentElement.appendChild(dockHost);
    shadow.querySelector('.launcher').addEventListener('click', () => setPanel(!panelOpen));
    shadow.querySelector('.close').addEventListener('click', () => setPanel(false));
    shadow.querySelectorAll('[data-setting]').forEach(control => {
      control.addEventListener('input', async () => {
        const key = control.dataset.setting;
        const value = control.type === 'checkbox' ? control.checked : (control.type === 'range' ? Number(control.value) : control.value);
        await storageSet({ [key]: value });
        syncPanel();
        scheduleScan();
      });
      control.addEventListener('change', () => {
        const key = control.dataset.setting;
        if (key === 'focus' || key === 'reading') scheduleScan();
      });
    });
    shadow.querySelector('#dsp-search-btn').addEventListener('click', () => searchConversation(shadow.querySelector('#dsp-search').value));
    shadow.querySelector('#dsp-search').addEventListener('keydown', e => { if (e.key === 'Enter') searchConversation(e.currentTarget.value); });
    shadow.querySelector('#dsp-copy').addEventListener('click', copyLatest);
    shadow.querySelector('#dsp-bookmark').addEventListener('click', addBookmark);
    shadow.querySelector('#dsp-bookmarks').addEventListener('click', renderBookmarks);
    document.addEventListener('keydown', onHotkey, true);
    syncPanel();
    setPanel(false);
  }

  function syncPanel() {
    if (!shadow) return;
    shadow.querySelectorAll('[data-setting]').forEach(control => {
      const key = control.dataset.setting;
      if (control.type === 'checkbox') control.checked = !!settings[key];
      else control.value = settings[key];
    });
    ['fontSize','lineHeight','contentWidth'].forEach(key => {
      const el = shadow.querySelector(`[data-value="${key}"]`);
      if (el) el.textContent = key === 'contentWidth' ? `${settings[key]}px` : key === 'fontSize' ? `${settings[key]}px` : Number(settings[key]).toFixed(2);
    });
    const launcher = shadow.querySelector('.launcher');
    if (launcher) launcher.style.display = settings.showDock ? 'flex' : 'none';
  }

  function setPanel(open) {
    panelOpen = open;
    const panel = shadow?.querySelector('.panel');
    if (panel) panel.classList.toggle('open', open);
    if (open) syncPanel();
  }

  function renderBookmarks() {
    const box = shadow.querySelector('#dsp-bookmark-list');
    if (box.style.display !== 'none') { box.style.display = 'none'; return; }
    chrome.storage.local.get({ dspBookmarks: [] }, result => {
      const items = result.dspBookmarks || [];
      box.style.display = 'block';
      if (!items.length) { box.innerHTML = '<div class="hint">هنوز پاسخی ذخیره نکرده‌ای.</div>'; return; }
      box.innerHTML = items.map((b, i) => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><div style="color:var(--text);font-size:11px;line-height:1.5;max-height:48px;overflow:hidden">${esc(b.text.slice(0, 180))}</div><div style="display:flex;justify-content:space-between;gap:8px;margin-top:5px"><button class="action" data-open-bookmark="${i}" style="padding:5px 8px">باز کردن گفتگو</button><button class="action" data-delete-bookmark="${i}" style="padding:5px 8px">حذف</button></div></div>`).join('');
      box.querySelectorAll('[data-open-bookmark]').forEach(btn => btn.addEventListener('click', () => {
        const item = items[Number(btn.dataset.openBookmark)];
        if (item?.url) window.open(item.url, '_blank', 'noopener');
      }));
      box.querySelectorAll('[data-delete-bookmark]').forEach(btn => btn.addEventListener('click', () => {
        const index = Number(btn.dataset.deleteBookmark);
        items.splice(index, 1);
        chrome.storage.local.set({ dspBookmarks: items }, () => { box.style.display = 'none'; renderBookmarks(); });
      }));
    });
  }

  function onHotkey(e) {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey) return;
    const key = e.key.toLowerCase();
    if (key === 'y') { e.preventDefault(); setPanel(!panelOpen); }
    if (key === 'f') { e.preventDefault(); storageSet({ focus: !settings.focus }).then(() => scheduleScan()); }
    if (key === 'c') { e.preventDefault(); copyLatest(); }
  }

  function startObserver() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(records => {
      // Ignore changes produced by the extension's own floating UI.
      if (records.every(r => r.target?.closest?.('#dsp-plus-host'))) return;
      scheduleScan();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'DSP_SETTINGS_UPDATED' && message.settings) {
      settings = { ...settings, ...message.settings };
      syncPanel();
      scheduleScan();
      sendResponse?.({ ok: true });
    }
    if (message?.type === 'DSP_TOGGLE_PANEL') { setPanel(!panelOpen); sendResponse?.({ ok: true }); }
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.dspSettings) {
      settings = { ...DEFAULTS, ...(changes.dspSettings.newValue || {}) };
      syncPanel();
      scheduleScan();
    }
  });

  (async () => {
    settings = await storageGet();
    createDock();
    scan();
    startObserver();
  })();
})();
