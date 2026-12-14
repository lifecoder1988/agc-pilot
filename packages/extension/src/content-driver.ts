import type { CapturedAgcContext } from '@agc-pilot/core';

const BADGE_ID = 'agc-pilot-console-badge';

function extractIdsFromPage(): CapturedAgcContext {
  const url = window.location.href;
  const ctx: CapturedAgcContext = {
    url,
    capturedAt: Date.now(),
  };

  // Match query/hash params commonly used across Huawei AGC SPA routes
  const combined = `${window.location.search}&${window.location.hash}`;
  const grab = (patterns: RegExp[]): string | undefined => {
    for (const re of patterns) {
      const m = combined.match(re) ?? url.match(re);
      if (m?.[1]) return m[1];
    }
    return undefined;
  };

  ctx.appId = grab([/[?&#/]appId=([0-9]{10,24})/i, /\/app\/([0-9]{10,24})/i, /appId%3D([0-9]{10,24})/i]);
  ctx.projectId = grab([/[?&#/]projectId=([0-9]{10,24})/i, /\/project\/([0-9]{10,24})/i]);
  ctx.versionId = grab([/[?&#/]versionId=([0-9]{10,24})/i]);
  ctx.pkgId = grab([/[?&#/]pkgId=([0-9]{10,24})/i]);
  ctx.groupId = grab([/[?&#/]groupId=([0-9a-f]{16,40})/i]);

  // Scan visible page text for AGC App ID / Project ID labels if URL did not expose them
  const bodyText = document.body?.innerText?.slice(0, 12000) ?? '';
  if (!ctx.appId) {
    const m = bodyText.match(/(?:APP\s*ID|App\s*ID|应用\s*ID)[\s:：]*([0-9]{15,24})/i);
    if (m?.[1]) ctx.appId = m[1];
  }
  if (!ctx.projectId) {
    const m = bodyText.match(/(?:项目\s*ID|Project\s*ID)[\s:：]*([0-9]{15,24})/i);
    if (m?.[1]) ctx.projectId = m[1];
  }

  return ctx;
}

function renderFloatingHelper(ctx: CapturedAgcContext): void {
  let root = document.getElementById(BADGE_ID);
  if (!root) {
    root = document.createElement('div');
    root.id = BADGE_ID;
    root.className = 'agc-pilot-badge agc-pilot-collapsed';
    document.body.appendChild(root);
  }

  const rows: Array<{ label: string; value: string }> = [];
  if (ctx.appId) rows.push({ label: 'App ID', value: ctx.appId });
  if (ctx.projectId) rows.push({ label: 'Project ID', value: ctx.projectId });
  if (ctx.versionId) rows.push({ label: 'Version ID', value: ctx.versionId });
  if (ctx.pkgId) rows.push({ label: 'Pkg ID', value: ctx.pkgId });
  if (ctx.groupId) rows.push({ label: 'Group ID', value: ctx.groupId });

  const isZh = (navigator.language || '').toLowerCase().startsWith('zh');
  const title = isZh ? 'AGC Pilot 助手' : 'AGC Pilot';
  const countText =
    rows.length > 0
      ? `${rows.length} ID`
      : isZh
        ? '已就绪'
        : 'Ready';

  const collapsed = root.classList.contains('agc-pilot-collapsed');
  root.innerHTML = '';

  const header = document.createElement('button');
  header.type = 'button';
  header.className = 'agc-pilot-header';
  header.innerHTML = `<span class="agc-pilot-dot"></span><span class="agc-pilot-title">${title}</span><span class="agc-pilot-pill">${countText}</span>`;
  header.addEventListener('click', () => {
    root?.classList.toggle('agc-pilot-collapsed');
  });
  root.appendChild(header);

  const panel = document.createElement('div');
  panel.className = 'agc-pilot-panel';

  if (rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'agc-pilot-empty';
    empty.textContent = isZh
      ? '打开具体应用、测试版本或测试群组页面后，将自动识别隐藏 ID。'
      : 'Open an App, Test Version, or Test Group page to inspect hidden AGC IDs.';
    panel.appendChild(empty);
  } else {
    for (const r of rows) {
      const rowEl = document.createElement('div');
      rowEl.className = 'agc-pilot-row';
      const lbl = document.createElement('span');
      lbl.className = 'agc-pilot-lbl';
      lbl.textContent = r.label;
      const val = document.createElement('code');
      val.className = 'agc-pilot-val';
      val.textContent = r.value;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'agc-pilot-btn';
      copyBtn.textContent = isZh ? '复制' : 'Copy';
      copyBtn.addEventListener('click', () => {
        void navigator.clipboard.writeText(r.value);
        copyBtn.textContent = isZh ? '已复制' : 'Copied';
        setTimeout(() => {
          copyBtn.textContent = isZh ? '复制' : 'Copy';
        }, 1200);
      });
      rowEl.append(lbl, val, copyBtn);
      panel.appendChild(rowEl);
    }
  }

  const actions = document.createElement('div');
  actions.className = 'agc-pilot-actions';
  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'agc-pilot-primary';
  syncBtn.textContent = isZh ? '同步 ID 到扩展' : 'Sync IDs to AGC Pilot';
  syncBtn.addEventListener('click', () => {
    const latest = extractIdsFromPage();
    chrome.runtime.sendMessage({ type: 'CAPTURED_AGC_CONTEXT', payload: latest }, () => {
      syncBtn.textContent = isZh ? '已同步 ✓' : 'Synced ✓';
      setTimeout(() => {
        syncBtn.textContent = isZh ? '同步 ID 到扩展' : 'Sync IDs to AGC Pilot';
      }, 1400);
    });
  });
  actions.appendChild(syncBtn);
  panel.appendChild(actions);

  root.appendChild(panel);
  if (collapsed) {
    root.classList.add('agc-pilot-collapsed');
  }
}

function scanAndSync(): void {
  const ctx = extractIdsFromPage();
  renderFloatingHelper(ctx);
  if (ctx.appId || ctx.projectId || ctx.versionId || ctx.groupId) {
    chrome.runtime.sendMessage({ type: 'CAPTURED_AGC_CONTEXT', payload: ctx }).catch(() => {});
  }
}

// Listen for workbench requests to capture live IDs from the active AGC tab
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'CAPTURE_PAGE_IDS') {
    const ctx = extractIdsFromPage();
    renderFloatingHelper(ctx);
    sendResponse({ ok: true, data: ctx });
    return true;
  }
  return false;
});

let lastHref = '';
function tick(): void {
  if (window.location.href !== lastHref) {
    lastHref = window.location.href;
    setTimeout(scanAndSync, 900);
  }
}

if (document.body) {
  scanAndSync();
  setInterval(tick, 1500);
}
