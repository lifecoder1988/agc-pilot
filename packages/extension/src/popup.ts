import { describeReleaseState, resolveLocale, t, type Locale } from '@agc-pilot/core';
import { loadState, saveSettings } from './storage.js';

let currentLocale: Locale = 'en';

async function render(): Promise<void> {
  const state = await loadState();
  currentLocale = resolveLocale(state.settings.locale, navigator.language);

  const elTitle = document.getElementById('p-title')!;
  const elSub = document.getElementById('p-sub')!;
  const elLang = document.getElementById('p-lang')!;
  const elActive = document.getElementById('p-active-card')!;
  const elLatest = document.getElementById('p-latest-wrap')!;
  const elPrivacy = document.getElementById('p-privacy')!;
  const btnWorkbench = document.getElementById('btn-workbench')!;
  const btnSidePanel = document.getElementById('btn-sidepanel')!;
  const btnAgc = document.getElementById('btn-agc')!;

  elTitle.textContent = t(currentLocale, 'appTitle');
  elSub.textContent = t(currentLocale, 'appSubtitle');
  elLang.textContent = currentLocale === 'zh_CN' ? 'EN' : '中文';
  btnWorkbench.textContent = t(currentLocale, 'openWorkbench');
  btnSidePanel.textContent = t(currentLocale, 'openSidePanel');
  btnAgc.textContent = t(currentLocale, 'openAgcConsole');
  elPrivacy.textContent = t(currentLocale, 'privacyNote');

  const active = state.apps.find((a) => a.id === state.activeAppId) ?? state.apps[0];
  if (!active) {
    elActive.innerHTML = `<div class="muted" style="margin-bottom:8px">${t(currentLocale, 'noAppSelected')}</div>`;
  } else {
    elActive.innerHTML = `
      <div class="version-head">
        <strong>${escapeHtml(active.name)}</strong>
        <span class="pill pill-info">App ID ${escapeHtml(active.appId)}</span>
      </div>
      <div class="version-meta">${escapeHtml(active.bundleName)}</div>
      <div class="muted">${currentLocale === 'zh_CN' ? '测试群组' : 'Groups'}: ${active.groupIds.length}</div>
    `;
  }

  const latest = state.trackedVersions[0];
  if (latest) {
    elLatest.classList.remove('hidden');
    const pillClass =
      latest.releaseState === 0
        ? 'pill-pass'
        : latest.releaseState === 1
          ? 'pill-error'
          : 'pill-warn';
    const label = describeReleaseState(latest.releaseState, currentLocale);
    elLatest.innerHTML = `
      <div class="version-head">
        <strong>${escapeHtml(latest.appName)} ${escapeHtml(latest.versionName ?? '')}</strong>
        <span class="pill ${pillClass}">${escapeHtml(label)}</span>
      </div>
      <div class="version-meta">versionId: ${escapeHtml(latest.versionId)}</div>
      ${
        latest.shareLink
          ? `<button id="p-copy-link" class="btn btn-sm" type="button">${t(currentLocale, 'btnCopyLink')}</button>`
          : ''
      }
    `;
    const copyBtn = document.getElementById('p-copy-link');
    if (copyBtn && latest.shareLink) {
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard.writeText(latest.shareLink!);
        copyBtn.textContent = t(currentLocale, 'copied');
      });
    }
  } else {
    elLatest.classList.add('hidden');
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

document.getElementById('p-lang')!.addEventListener('click', async () => {
  const state = await loadState();
  const nextLocale: Locale = currentLocale === 'zh_CN' ? 'en' : 'zh_CN';
  await saveSettings({ ...state.settings, locale: nextLocale });
  await render();
});

document.getElementById('btn-workbench')!.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_WORKBENCH_TAB' });
  window.close();
});

document.getElementById('btn-sidepanel')!.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.windowId !== undefined && chrome.sidePanel?.open) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
    window.close();
  } else {
    chrome.runtime.sendMessage({ type: 'OPEN_WORKBENCH_TAB' });
  }
});

document.getElementById('btn-agc')!.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://developer.huawei.com/consumer/cn/hdc-console/' });
  window.close();
});

void render();
