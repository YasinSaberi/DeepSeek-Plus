const DEFAULTS = { enabled:true, rtl:true, math:true, code:true, typography:true, theme:'native', font:'system', fontSize:16, lineHeight:1.85, contentWidth:920, focus:false, reading:false, showDock:true };
const statusEl = document.getElementById('status');
const statusText = statusEl.querySelector('span:last-child');
const getSettings = () => new Promise(resolve => chrome.storage.local.get('dspSettings', r => resolve({ ...DEFAULTS, ...(r.dspSettings || {}) })));
const setSettings = patch => new Promise(resolve => chrome.storage.local.get('dspSettings', r => {
  const next = { ...DEFAULTS, ...(r.dspSettings || {}), ...patch };
  chrome.storage.local.set({ dspSettings: next }, () => resolve(next));
}));
let currentTabId = null;
async function init() {
  const [settings, tabs] = await Promise.all([getSettings(), chrome.tabs.query({ active:true, currentWindow:true })]);
  currentTabId = tabs[0]?.id;
  const isDeepSeek = tabs[0]?.url?.startsWith('https://chat.deepseek.com/');
  statusText.textContent = isDeepSeek ? 'DeepSeek شناسایی شد؛ افزونه آماده است.' : 'برای اعمال تنظیمات، صفحه DeepSeek را باز کن.';
  statusEl.querySelector('.dot').classList.toggle('ok', !!isDeepSeek);
  document.querySelectorAll('[data-setting]').forEach(el => { el.checked = !!settings[el.dataset.setting]; });
}
document.querySelectorAll('[data-setting]').forEach(el => el.addEventListener('change', async () => {
  const next = await setSettings({ [el.dataset.setting]: el.checked });
  if (currentTabId) chrome.tabs.sendMessage(currentTabId, { type:'DSP_SETTINGS_UPDATED', settings:next }, () => void chrome.runtime.lastError);
}));
document.getElementById('open-panel').addEventListener('click', () => {
  if (currentTabId) chrome.tabs.sendMessage(currentTabId, { type:'DSP_TOGGLE_PANEL' }, () => {
    if (chrome.runtime.lastError) statusText.textContent = 'اول صفحه DeepSeek را باز یا تازه‌سازی کن.';
    else window.close();
  });
});
init();
