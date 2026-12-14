import {
  MAX_TEST_DESC_LEN,
  describeReleaseState,
  inspectHarmonyAppPackage,
  normalizeTestDesc,
  resolveLocale,
  t,
  type AppPackageInspection,
  type AppProfile,
  type DecodedErrorHint,
  type Locale,
  type PublishStepId,
  type PublishStepUpdate,
  type StepStatus,
  type TesterAddResult,
} from '@agc-pilot/core';
import QRCode from 'qrcode';
import {
  loadState,
  saveApps,
  saveSettings,
  setActiveAppId,
  type ExtensionState,
} from './storage.js';

const PIPELINE_STEPS: Array<{ id: PublishStepId; i18nKey: string }> = [
  { id: 'preflight', i18nKey: 'stepPreflight' },
  { id: 'oauth', i18nKey: 'stepOauth' },
  { id: 'create_version', i18nKey: 'stepCreateVersion' },
  { id: 'upload_url', i18nKey: 'stepUploadUrl' },
  { id: 'obs_upload', i18nKey: 'stepObsUpload' },
  { id: 'register_pkg', i18nKey: 'stepRegisterPkg' },
  { id: 'compile_poll', i18nKey: 'stepCompilePoll' },
  { id: 'attach_pkg', i18nKey: 'stepAttachPkg' },
  { id: 'submit', i18nKey: 'stepSubmit' },
];

let state: ExtensionState;
let locale: Locale = 'en';
let selectedFile: { name: string; bytes: Uint8Array; inspection: AppPackageInspection } | null =
  null;
let stepStates = new Map<PublishStepId, { status: StepStatus; detail?: string }>();
let activeJobId: string | null = null;
let isPublishing = false;

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function getActiveProfile(): AppProfile | undefined {
  return state.apps.find((a) => a.id === state.activeAppId) ?? state.apps[0];
}

function setBanner(
  el: HTMLElement,
  kind: 'error' | 'success' | 'info',
  title: string,
  hint?: DecodedErrorHint
): void {
  el.className = `banner banner-${kind}`;
  el.classList.remove('hidden');
  let html = `<div><strong>${esc(title)}</strong></div>`;
  if (hint) {
    const hTitle = locale === 'zh_CN' ? hint.titleZh : hint.titleEn;
    const hBody = locale === 'zh_CN' ? hint.hintZh : hint.hintEn;
    html += `<div style="margin-top:6px"><strong>${esc(hTitle)}</strong><br/>${esc(hBody)}</div>`;
  }
  el.innerHTML = html;
}

function resetStepper(): void {
  stepStates = new Map(PIPELINE_STEPS.map((s) => [s.id, { status: 'pending' }]));
  renderStepper();
}

function renderStepper(): void {
  const ul = document.getElementById('publish-stepper')!;
  ul.innerHTML = '';
  for (const s of PIPELINE_STEPS) {
    const cur = stepStates.get(s.id) ?? { status: 'pending' };
    const icon =
      cur.status === 'done'
        ? '✓'
        : cur.status === 'running'
          ? '◔'
          : cur.status === 'error'
            ? '✕'
            : cur.status === 'skipped'
              ? '—'
              : '○';
    const li = document.createElement('li');
    li.className = `step-row ${cur.status}`;
    li.innerHTML = `
      <span class="step-icon">${icon}</span>
      <span>${esc(t(locale, s.i18nKey))}</span>
      <span class="step-detail">${esc(cur.detail ?? '')}</span>
    `;
    ul.appendChild(li);
  }
}

function renderStrings(): void {
  document.getElementById('wb-title')!.textContent = t(locale, 'appTitle');
  document.getElementById('wb-sub')!.textContent = t(locale, 'appSubtitle');
  document.getElementById('wb-lang-btn')!.textContent = locale === 'zh_CN' ? 'EN' : '中文';
  document.getElementById('wb-open-agc')!.textContent = t(locale, 'openAgcConsole');

  const tabLabels: Record<string, string> = {
    publish: t(locale, 'tabPublish'),
    monitor: t(locale, 'tabMonitor'),
    testers: t(locale, 'tabTesters'),
    apps: t(locale, 'tabApps'),
    settings: t(locale, 'tabSettings'),
  };
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    const key = btn.dataset.tab ?? '';
    if (tabLabels[key]) btn.textContent = tabLabels[key];
  });

  document.getElementById('lbl-drop-title')!.textContent = `1. ${t(locale, 'preflightTitle')}`;
  document.getElementById('dropzone-title')!.textContent = t(locale, 'dropAppHint');
  document.getElementById('lbl-release-cfg')!.textContent =
    locale === 'zh_CN' ? '2. 发布参数配置' : '2. Release Configuration';
  document.getElementById('lbl-test-desc')!.textContent = t(locale, 'testDescLabel');
  document.getElementById('lbl-test-days')!.textContent = t(locale, 'testDaysLabel');
  document.getElementById('lbl-device-types')!.textContent = t(locale, 'deviceTypesLabel');
  document.getElementById('lbl-phone')!.textContent = t(locale, 'devicePhone');
  document.getElementById('lbl-tablet')!.textContent = t(locale, 'deviceTablet');
  document.getElementById('lbl-submit-mode')!.textContent = t(locale, 'submitModeLabel');
  document.getElementById('opt-auto-submit')!.textContent = t(locale, 'modeAutoSubmit');
  document.getElementById('opt-draft-only')!.textContent = t(locale, 'modeDraftOnly');
  document.getElementById('btn-publish')!.textContent = isPublishing
    ? t(locale, 'btnPublishing')
    : t(locale, 'btnPublish');
  document.getElementById('lbl-pipeline-title')!.textContent =
    locale === 'zh_CN' ? '发布流水线进度' : 'Release Pipeline';

  document.getElementById('lbl-monitor-title')!.textContent =
    locale === 'zh_CN' ? '邀请测试版本监控' : 'Tracked Invitation Test Versions';
  document.getElementById('btn-track-manual')!.textContent = t(locale, 'btnAddManualVersion');
  document.getElementById('btn-refresh-all')!.textContent = t(locale, 'btnRefreshAll');

  document.getElementById('lbl-testers-title')!.textContent =
    locale === 'zh_CN' ? '批量添加邀请测试用户' : 'Batch Add Invitation Testers';
  document.getElementById('lbl-testers-group')!.textContent = t(locale, 'testersGroupLabel');
  document.getElementById('lbl-testers-accounts')!.textContent = t(locale, 'testersAccountsLabel');
  document.getElementById('btn-add-testers')!.textContent = t(locale, 'btnAddTesters');

  document.getElementById('lbl-apps-list')!.textContent = t(locale, 'appsListTitle');
  document.getElementById('btn-new-app')!.textContent = t(locale, 'btnNewApp');
  document.getElementById('btn-sync-tab')!.textContent = t(locale, 'btnSyncFromTab');
  document.getElementById('lbl-f-name')!.textContent = t(locale, 'fieldAppName');
  document.getElementById('lbl-f-bundle')!.textContent = t(locale, 'fieldBundleName');
  document.getElementById('lbl-f-appid')!.textContent = t(locale, 'fieldAppId');
  document.getElementById('lbl-f-cid')!.textContent = t(locale, 'fieldClientId');
  document.getElementById('lbl-f-csec')!.textContent = t(locale, 'fieldClientSecret');
  document.getElementById('lbl-f-groups')!.textContent = t(locale, 'fieldGroupIds');
  document.getElementById('btn-save-app')!.textContent = t(locale, 'btnSaveApp');
  document.getElementById('btn-test-conn')!.textContent = t(locale, 'btnTestConn');
  document.getElementById('btn-delete-app')!.textContent = t(locale, 'btnDeleteApp');

  document.getElementById('lbl-settings-title')!.textContent = t(locale, 'tabSettings');
  document.getElementById('lbl-set-lang')!.textContent = t(locale, 'settingsLang');
  document.getElementById('lbl-set-poll')!.textContent = t(locale, 'settingsPoll');
  document.getElementById('lbl-set-notify')!.textContent = t(locale, 'settingsNotify');
  document.getElementById('lbl-set-bridge')!.textContent = t(locale, 'settingsBridge');
  document.getElementById('lbl-set-bridge-desc')!.textContent = t(locale, 'settingsBridgeDesc');
  document.getElementById('lbl-privacy-box')!.textContent = t(locale, 'privacyNote');
  document.getElementById('qr-title')!.textContent = t(locale, 'qrTitle');
  document.getElementById('qr-sub')!.textContent = t(locale, 'qrSubtitle');

  renderStepper();
}

function renderAppSelect(): void {
  const sel = document.getElementById('wb-app-select') as HTMLSelectElement;
  sel.innerHTML = '';
  if (state.apps.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = t(locale, 'noAppSelected');
    sel.appendChild(opt);
    return;
  }
  for (const app of state.apps) {
    const opt = document.createElement('option');
    opt.value = app.id;
    opt.textContent = `${app.name} (${app.appId})`;
    if (app.id === state.activeAppId) opt.selected = true;
    sel.appendChild(opt);
  }
  const active = getActiveProfile();
  const groupInp = document.getElementById('inp-tester-group') as HTMLInputElement;
  if (active && !groupInp.value && active.groupIds[0]) {
    groupInp.value = active.groupIds[0];
  }
}

function renderPreflight(): void {
  const box = document.getElementById('preflight-box')!;
  const publishBtn = document.getElementById('btn-publish') as HTMLButtonElement;
  if (!selectedFile) {
    box.classList.add('hidden');
    publishBtn.disabled = true;
    return;
  }
  const r = selectedFile.inspection;
  box.classList.remove('hidden');
  const sizeMb = (r.size / (1024 * 1024)).toFixed(2);
  const pillClass = r.ok ? 'pill-pass' : 'pill-error';
  const pillText = r.ok ? t(locale, 'preflightPass') : t(locale, 'preflightFail');
  const checksHtml = r.checks
    .map((c) => {
      const icon = c.severity === 'pass' ? '✓' : c.severity === 'warn' ? '!' : '✕';
      const msg = locale === 'zh_CN' ? c.messageZh : c.messageEn;
      return `<li><span class="pill pill-${c.severity}">${icon}</span><span>${esc(msg)}</span></li>`;
    })
    .join('');

  box.innerHTML = `
    <div class="version-head">
      <strong>${esc(r.fileName)} (${sizeMb} MiB)</strong>
      <span class="pill ${pillClass}">${esc(pillText)}</span>
    </div>
    <div class="kv-grid">
      <div class="kv-item"><div class="k">Bundle</div><div class="v">${esc(r.bundleName ?? '—')}</div></div>
      <div class="kv-item"><div class="k">Version</div><div class="v">${esc(r.versionName ?? '—')} (${esc(String(r.versionCode ?? '—'))})</div></div>
      <div class="kv-item"><div class="k">API</div><div class="v">${esc(String(r.compatibleApi ?? '—'))}</div></div>
      <div class="kv-item"><div class="k">SHA-256</div><div class="v">${esc(r.sha256.slice(0, 16))}…</div></div>
    </div>
    <ul class="check-list">${checksHtml}</ul>
  `;

  const hasProfile = Boolean(getActiveProfile());
  publishBtn.disabled = !r.ok || !hasProfile || isPublishing;
  stepStates.set('preflight', {
    status: r.ok ? 'done' : 'error',
    detail: r.ok ? `v${r.versionName ?? '?'} (${r.versionCode ?? '?'})` : 'Check failed',
  });
  renderStepper();
}

function renderMonitor(): void {
  const listEl = document.getElementById('monitor-list')!;
  if (state.trackedVersions.length === 0) {
    listEl.innerHTML = `<div class="muted">${esc(t(locale, 'monitorEmpty'))}</div>`;
    return;
  }
  listEl.innerHTML = '';
  for (const v of state.trackedVersions) {
    const pillClass =
      v.releaseState === 0
        ? 'pill-pass'
        : v.releaseState === 1
          ? 'pill-error'
          : 'pill-warn';
    const statusText = describeReleaseState(v.releaseState, locale);
    const card = document.createElement('div');
    card.className = 'version-card';
    card.innerHTML = `
      <div class="version-head">
        <strong>${esc(v.appName)} ${esc(v.versionName ?? '')} ${v.versionCode ? `(${v.versionCode})` : ''}</strong>
        <span class="pill ${pillClass}">${esc(statusText)}</span>
      </div>
      <div class="version-meta">
        versionId: ${esc(v.versionId)}${v.pkgId ? ` · pkgId: ${esc(v.pkgId)}` : ''}${
          v.invitationCount !== undefined
            ? ` · ${locale === 'zh_CN' ? '邀请' : 'Invited'}: ${v.invitationCount} / ${locale === 'zh_CN' ? '安装' : 'Installed'}: ${v.installCount ?? 0}`
            : ''
        }
      </div>
      ${
        v.auditOpinion
          ? `<div class="banner banner-info" style="margin-top:6px;white-space:pre-line">${esc(v.auditOpinion)}</div>`
          : ''
      }
      <div class="version-actions"></div>
    `;
    const actions = card.querySelector('.version-actions')!;
    if (v.shareLink) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-sm btn-primary';
      copyBtn.textContent = t(locale, 'btnCopyLink');
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard.writeText(v.shareLink!);
        copyBtn.textContent = t(locale, 'copied');
        setTimeout(() => {
          copyBtn.textContent = t(locale, 'btnCopyLink');
        }, 1200);
      });
      const qrBtn = document.createElement('button');
      qrBtn.type = 'button';
      qrBtn.className = 'btn btn-sm';
      qrBtn.textContent = t(locale, 'btnShowQr');
      qrBtn.addEventListener('click', () => {
        void showQrModal(v.shareLink!);
      });
      actions.append(copyBtn, qrBtn);
    }
    listEl.appendChild(card);
  }
}

async function showQrModal(link: string): Promise<void> {
  const modal = document.getElementById('qr-modal')!;
  const svgWrap = document.getElementById('qr-svg')!;
  const linkEl = document.getElementById('qr-link')!;
  svgWrap.innerHTML = await QRCode.toString(link, { type: 'svg', margin: 1, width: 210 });
  linkEl.textContent = link;
  modal.classList.remove('hidden');
}

function renderAppsList(): void {
  const listEl = document.getElementById('apps-list')!;
  if (state.apps.length === 0) {
    listEl.innerHTML = `<div class="muted">${esc(t(locale, 'noAppSelected'))}</div>`;
    return;
  }
  listEl.innerHTML = '';
  for (const app of state.apps) {
    const card = document.createElement('div');
    card.className = 'version-card';
    card.style.cursor = 'pointer';
    const isActive = app.id === state.activeAppId;
    card.innerHTML = `
      <div class="version-head">
        <strong>${esc(app.name)}</strong>
        ${isActive ? '<span class="pill pill-pass">Active</span>' : ''}
      </div>
      <div class="version-meta">${esc(app.bundleName)} · App ID ${esc(app.appId)}</div>
    `;
    card.addEventListener('click', () => populateAppForm(app));
    listEl.appendChild(card);
  }
}

function populateAppForm(app?: AppProfile): void {
  (document.getElementById('edit-id') as HTMLInputElement).value = app?.id ?? '';
  (document.getElementById('edit-name') as HTMLInputElement).value = app?.name ?? '';
  (document.getElementById('edit-bundle') as HTMLInputElement).value = app?.bundleName ?? '';
  (document.getElementById('edit-appid') as HTMLInputElement).value = app?.appId ?? '';
  (document.getElementById('edit-cid') as HTMLInputElement).value = app?.clientId ?? '';
  (document.getElementById('edit-csec') as HTMLInputElement).value = app?.clientSecret ?? '';
  (document.getElementById('edit-groups') as HTMLInputElement).value = (app?.groupIds ?? []).join(
    ', '
  );
  const delBtn = document.getElementById('btn-delete-app')!;
  if (app) delBtn.classList.remove('hidden');
  else delBtn.classList.add('hidden');
}

function renderSettingsForm(): void {
  (document.getElementById('set-lang') as HTMLSelectElement).value = state.settings.locale;
  (document.getElementById('set-poll') as HTMLInputElement).value = String(
    state.settings.pollIntervalMinutes
  );
  (document.getElementById('set-notify') as HTMLInputElement).checked =
    state.settings.notificationsEnabled;
  (document.getElementById('set-bridge') as HTMLInputElement).checked =
    state.settings.bridgeEnabled;
}

async function handleFile(file: File): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const active = getActiveProfile();
  const inspection = await inspectHarmonyAppPackage(file.name, bytes, active?.bundleName);
  selectedFile = { name: file.name, bytes, inspection };

  const descInp = document.getElementById('inp-test-desc') as HTMLInputElement;
  if (!descInp.value.trim() && inspection.versionName) {
    const label = active?.name || 'App';
    descInp.value = normalizeTestDesc(
      `${label} v${inspection.versionName} (${inspection.versionCode ?? ''})`.replace(/\(\)$/, '')
    );
    updateDescCounter();
  }
  resetStepper();
  renderPreflight();
}

function updateDescCounter(): void {
  const inp = document.getElementById('inp-test-desc') as HTMLInputElement;
  const counter = document.getElementById('desc-counter')!;
  const len = inp.value.length;
  counter.textContent = `${len} / ${MAX_TEST_DESC_LEN}`;
  counter.classList.toggle('over', len > MAX_TEST_DESC_LEN);
}

function bindEvents(): void {
  // Tabs
  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab!;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
      document.getElementById(`tab-${target}`)!.classList.remove('hidden');
    });
  });

  // Topbar controls
  document.getElementById('wb-app-select')!.addEventListener('change', async (e) => {
    const id = (e.target as HTMLSelectElement).value || null;
    await setActiveAppId(id);
    state = await loadState();
    renderAppSelect();
    if (selectedFile) {
      const active = getActiveProfile();
      selectedFile.inspection = await inspectHarmonyAppPackage(
        selectedFile.name,
        selectedFile.bytes,
        active?.bundleName
      );
      renderPreflight();
    }
  });

  document.getElementById('wb-lang-btn')!.addEventListener('click', async () => {
    const nextLocale: Locale = locale === 'zh_CN' ? 'en' : 'zh_CN';
    state.settings = { ...state.settings, locale: nextLocale };
    await saveSettings(state.settings);
    locale = nextLocale;
    renderAll();
  });

  document.getElementById('wb-open-agc')!.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://developer.huawei.com/consumer/cn/hdc-console/' });
  });

  // Dropzone
  const dropzone = document.getElementById('dropzone')!;
  const fileInput = document.getElementById('file-input') as HTMLInputElement;
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleFile(file);
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void handleFile(file);
  });

  document.getElementById('inp-test-desc')!.addEventListener('input', updateDescCounter);

  // Publish button
  document.getElementById('btn-publish')!.addEventListener('click', async () => {
    const profile = getActiveProfile();
    const alertEl = document.getElementById('publish-alert')!;
    if (!profile || !selectedFile || !selectedFile.inspection.ok) return;

    const deviceTypes: number[] = [];
    if ((document.getElementById('chk-phone') as HTMLInputElement).checked) deviceTypes.push(4);
    if ((document.getElementById('chk-tablet') as HTMLInputElement).checked) deviceTypes.push(5);
    const submitMode = (document.getElementById('sel-submit-mode') as HTMLSelectElement).value;
    const testDesc = (document.getElementById('inp-test-desc') as HTMLInputElement).value;
    const testDays = Number((document.getElementById('inp-test-days') as HTMLInputElement).value) || 89;

    isPublishing = true;
    alertEl.classList.add('hidden');
    activeJobId = `job-${Date.now()}`;
    resetStepper();
    stepStates.set('preflight', { status: 'done', detail: 'OK' });
    renderStrings();
    renderPreflight();

    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'PUBLISH_APP',
        payload: {
          jobId: activeJobId,
          profile,
          fileName: selectedFile.name,
          fileBase64: bytesToBase64(selectedFile.bytes),
          sha256: selectedFile.inspection.sha256,
          testDesc,
          testDays,
          deviceTypes: deviceTypes.length > 0 ? deviceTypes : [4, 5],
          submit: submitMode === 'submit',
          versionName: selectedFile.inspection.versionName,
          versionCode: selectedFile.inspection.versionCode,
        },
      });
      if (!resp?.ok) {
        setBanner(alertEl, 'error', resp?.error ?? 'Publish failed', resp?.hint);
      } else {
        state = await loadState();
        renderMonitor();
        const r = resp.data.result;
        setBanner(
          alertEl,
          'success',
          locale === 'zh_CN'
            ? `发布完成！versionId=${r.versionId}，pkgId=${r.pkgId}${r.submitted ? '（已提交审核）' : '（已存草稿）'}`
            : `Done! versionId=${r.versionId}, pkgId=${r.pkgId}${r.submitted ? ' (Submitted)' : ' (Draft)'}`
        );
      }
    } catch (err) {
      setBanner(alertEl, 'error', (err as Error).message);
    } finally {
      isPublishing = false;
      renderStrings();
      renderPreflight();
    }
  });

  // Live publish progress from background service worker
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'PUBLISH_PROGRESS' && msg.jobId === activeJobId) {
      const u = msg.update as PublishStepUpdate;
      stepStates.set(u.step, {
        status: u.status,
        detail: u.detail ?? (u.progress !== undefined ? `${u.progress}%` : undefined),
      });
      renderStepper();
    }
  });

  // Monitor actions
  document.getElementById('btn-refresh-all')!.addEventListener('click', async () => {
    const alertEl = document.getElementById('monitor-alert')!;
    alertEl.classList.add('hidden');
    const resp = await chrome.runtime.sendMessage({ type: 'REFRESH_TRACKED_VERSIONS' });
    if (!resp?.ok) {
      setBanner(alertEl, 'error', resp?.error ?? 'Refresh failed', resp?.hint);
      return;
    }
    state = await loadState();
    renderMonitor();
  });

  document.getElementById('btn-track-manual')!.addEventListener('click', async () => {
    const profile = getActiveProfile();
    const versionId = (document.getElementById('inp-manual-version') as HTMLInputElement).value.trim();
    const alertEl = document.getElementById('monitor-alert')!;
    if (!profile || !versionId) return;
    const resp = await chrome.runtime.sendMessage({
      type: 'TRACK_MANUAL_VERSION',
      payload: { profile, versionId },
    });
    if (!resp?.ok) {
      setBanner(alertEl, 'error', resp?.error ?? 'Failed to track version', resp?.hint);
      return;
    }
    (document.getElementById('inp-manual-version') as HTMLInputElement).value = '';
    state = await loadState();
    renderMonitor();
  });

  // Batch add testers
  document.getElementById('btn-add-testers')!.addEventListener('click', async () => {
    const profile = getActiveProfile();
    const groupId = (document.getElementById('inp-tester-group') as HTMLInputElement).value.trim();
    const accounts = (document.getElementById('inp-tester-accounts') as HTMLTextAreaElement).value
      .split(/[\r\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const outEl = document.getElementById('testers-result')!;
    if (!profile || !groupId || accounts.length === 0) {
      outEl.innerHTML = `<div class="banner banner-error">${
        locale === 'zh_CN'
          ? '请先选择应用、填写测试群组 ID 并输入至少一个华为账号。'
          : 'Select an app, enter a Group ID, and provide at least one Huawei account.'
      }</div>`;
      return;
    }
    const resp = await chrome.runtime.sendMessage({
      type: 'ADD_TESTERS',
      payload: { profile, groupId, accounts },
    });
    if (!resp?.ok) {
      outEl.innerHTML = `<div class="banner banner-error">${esc(resp?.error ?? 'Failed')}</div>`;
      return;
    }
    const rows = resp.data as TesterAddResult[];
    outEl.innerHTML = `<ul class="check-list">${rows
      .map(
        (r) =>
          `<li><span class="pill ${r.ok ? 'pill-pass' : 'pill-error'}">${r.ok ? '✓' : '✕'}</span><span><code>${esc(r.account)}</code> ${r.error ? esc(r.error) : ''}</span></li>`
      )
      .join('')}</ul>`;
  });

  // App Profile CRUD
  document.getElementById('btn-new-app')!.addEventListener('click', () => populateAppForm(undefined));

  document.getElementById('btn-sync-tab')!.addEventListener('click', async () => {
    const alertEl = document.getElementById('app-form-alert')!;
    const latest = state.lastCaptured;
    if (latest?.appId) {
      (document.getElementById('edit-appid') as HTMLInputElement).value = latest.appId;
    }
    if (latest?.groupId) {
      (document.getElementById('edit-groups') as HTMLInputElement).value = latest.groupId;
    }
    if (latest?.appId || latest?.groupId) {
      setBanner(
        alertEl,
        'success',
        locale === 'zh_CN'
          ? `已从 AGC 页面同步：App ID=${latest.appId ?? '—'}，Group ID=${latest.groupId ?? '—'}`
          : `Synced from AGC tab: App ID=${latest.appId ?? '—'}, Group ID=${latest.groupId ?? '—'}`
      );
    } else {
      setBanner(
        alertEl,
        'info',
        locale === 'zh_CN'
          ? '未检测到已捕获的 AGC ID，请先在浏览器打开华为 AGC 应用页并点击右下角「同步 ID 到扩展」。'
          : 'No captured AGC IDs yet. Open Huawei AGC Console and click "Sync IDs to AGC Pilot" in the bottom-right helper.'
      );
    }
  });

  document.getElementById('btn-save-app')!.addEventListener('click', async () => {
    const id =
      (document.getElementById('edit-id') as HTMLInputElement).value.trim() || `app-${Date.now()}`;
    const name = (document.getElementById('edit-name') as HTMLInputElement).value.trim();
    const bundleName = (document.getElementById('edit-bundle') as HTMLInputElement).value.trim();
    const appId = (document.getElementById('edit-appid') as HTMLInputElement).value.trim();
    const clientId = (document.getElementById('edit-cid') as HTMLInputElement).value.trim();
    const clientSecret = (document.getElementById('edit-csec') as HTMLInputElement).value.trim();
    const groupIds = (document.getElementById('edit-groups') as HTMLInputElement).value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const alertEl = document.getElementById('app-form-alert')!;

    if (!name || !appId || !clientId || !clientSecret) {
      setBanner(
        alertEl,
        'error',
        locale === 'zh_CN'
          ? '应用名称、App ID、Client ID、Client Secret 均为必填项。'
          : 'App Name, App ID, Client ID, and Client Secret are required.'
      );
      return;
    }

    const nextProfile: AppProfile = {
      id,
      name,
      bundleName,
      appId,
      clientId,
      clientSecret,
      groupIds,
      deviceTypes: [4, 5],
      defaultTestDays: 89,
      updatedAt: Date.now(),
    };
    const nextApps = [nextProfile, ...state.apps.filter((a) => a.id !== id)];
    await saveApps(nextApps, id);
    state = await loadState();
    renderAppSelect();
    renderAppsList();
    populateAppForm(nextProfile);
    setBanner(alertEl, 'success', locale === 'zh_CN' ? '应用档案已保存。' : 'App profile saved.');
  });

  document.getElementById('btn-test-conn')!.addEventListener('click', async () => {
    const appId = (document.getElementById('edit-appid') as HTMLInputElement).value.trim();
    const clientId = (document.getElementById('edit-cid') as HTMLInputElement).value.trim();
    const clientSecret = (document.getElementById('edit-csec') as HTMLInputElement).value.trim();
    const alertEl = document.getElementById('app-form-alert')!;
    const resp = await chrome.runtime.sendMessage({
      type: 'TEST_CONNECTION',
      payload: { appId, clientId, clientSecret },
    });
    if (!resp?.ok) {
      setBanner(alertEl, 'error', resp?.error ?? 'Connection failed', resp?.hint);
    } else {
      const appName = resp.data?.appName ? ` (${resp.data.appName})` : '';
      setBanner(alertEl, 'success', `${t(locale, 'connSuccess')}${appName}`);
    }
  });

  document.getElementById('btn-delete-app')!.addEventListener('click', async () => {
    const id = (document.getElementById('edit-id') as HTMLInputElement).value.trim();
    if (!id) return;
    const nextApps = state.apps.filter((a) => a.id !== id);
    await saveApps(nextApps, nextApps[0]?.id ?? null);
    state = await loadState();
    renderAppSelect();
    renderAppsList();
    populateAppForm(nextApps[0]);
  });

  // Settings
  const saveCurrentSettings = async () => {
    const nextLocale = (document.getElementById('set-lang') as HTMLSelectElement).value as
      | 'auto'
      | Locale;
    const poll = Math.max(
      1,
      Math.min(60, Number((document.getElementById('set-poll') as HTMLInputElement).value) || 5)
    );
    const notify = (document.getElementById('set-notify') as HTMLInputElement).checked;
    const bridgeCheckbox = document.getElementById('set-bridge') as HTMLInputElement;
    let bridgeEnabled = bridgeCheckbox.checked;

    if (bridgeEnabled && chrome.permissions?.request) {
      const granted = await chrome.permissions.request({
        origins: ['http://127.0.0.1/*', 'http://localhost/*'],
      });
      if (!granted) {
        bridgeEnabled = false;
        bridgeCheckbox.checked = false;
      }
    }

    state.settings = {
      ...state.settings,
      locale: nextLocale,
      pollIntervalMinutes: poll,
      notificationsEnabled: notify,
      bridgeEnabled,
    };
    await chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED', payload: state.settings });
    locale = resolveLocale(state.settings.locale, navigator.language);
    renderAll();
  };

  document.getElementById('set-lang')!.addEventListener('change', () => void saveCurrentSettings());
  document.getElementById('set-poll')!.addEventListener('change', () => void saveCurrentSettings());
  document.getElementById('set-notify')!.addEventListener('change', () => void saveCurrentSettings());
  document.getElementById('set-bridge')!.addEventListener('change', () => void saveCurrentSettings());

  // QR Modal close
  document.getElementById('qr-close')!.addEventListener('click', () => {
    document.getElementById('qr-modal')!.classList.add('hidden');
  });
  document.getElementById('qr-modal')!.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
      document.getElementById('qr-modal')!.classList.add('hidden');
    }
  });
}

function renderAll(): void {
  renderStrings();
  renderAppSelect();
  renderPreflight();
  renderMonitor();
  renderAppsList();
  renderSettingsForm();
}

async function init(): Promise<void> {
  state = await loadState();
  locale = resolveLocale(state.settings.locale, navigator.language);
  resetStepper();
  bindEvents();
  renderAll();
  populateAppForm(getActiveProfile());
}

void init();
