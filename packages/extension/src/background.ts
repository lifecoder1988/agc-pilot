import {
  AgcApiError,
  AgcClient,
  describeReleaseState,
  inspectHarmonyAppPackage,
  normalizeTestDesc,
  resolveLocale,
  type AppProfile,
  type BridgeRpcRequest,
  type BridgeRpcResponse,
  type CapturedAgcContext,
  type PublishStepUpdate,
  type TrackedVersion,
} from '@agc-pilot/core';
import {
  loadState,
  saveCapturedContext,
  saveSettings,
  saveTrackedVersions,
} from './storage.js';

const POLL_ALARM = 'agc-pilot-review-poll';
const agc = new AgcClient();

// Track active publish progress so workbench/popup can render live updates
const activePublishProgress = new Map<string, PublishStepUpdate[]>();

async function configureAlarm(): Promise<void> {
  const { settings } = await loadState();
  await chrome.alarms.clear(POLL_ALARM);
  const mins = Math.max(1, Math.min(60, Number(settings.pollIntervalMinutes) || 5));
  await chrome.alarms.create(POLL_ALARM, { periodInMinutes: mins });
}

async function pollTrackedVersions(forceAll = false): Promise<TrackedVersion[]> {
  const state = await loadState();
  const locale = resolveLocale(state.settings.locale, chrome.i18n?.getUILanguage?.());
  const byId = new Map<string, AppProfile>(state.apps.map((a) => [a.id, a]));
  let changed = false;

  const updated = await Promise.all(
    state.trackedVersions.map(async (item) => {
      // Only poll non-terminal versions on background ticks unless forceAll=true
      if (!forceAll && item.releaseState === 0 && item.notifiedApproved) {
        return item;
      }
      const profile =
        byId.get(item.profileId) ?? state.apps.find((a) => a.appId === item.appId);
      if (!profile || !profile.clientId || !profile.clientSecret) {
        return item;
      }
      try {
        const info = await agc.getTestVersionInfo(
          item.appId,
          profile.clientId,
          profile.clientSecret,
          item.versionId
        );
        const prevState = item.releaseState;
        const next: TrackedVersion = {
          ...item,
          versionName: info.versionNumber || item.versionName,
          versionCode: info.versionCode ?? item.versionCode,
          releaseState: info.releaseState,
          statusLabel: describeReleaseState(info.releaseState, locale),
          auditOpinion: info.auditOpinion ?? item.auditOpinion,
          shareLink: info.shareLink || item.shareLink,
          invitationCount: info.invitationCount ?? item.invitationCount,
          downloadCount: info.downloadCount ?? item.downloadCount,
          installCount: info.installCount ?? item.installCount,
          lastCheckedAt: Date.now(),
        };

        if (
          state.settings.notificationsEnabled &&
          info.releaseState === 0 &&
          !item.notifiedApproved &&
          prevState !== 0
        ) {
          next.notifiedApproved = true;
          chrome.notifications.create(`agc-approved-${item.versionId}`, {
            type: 'basic',
            iconUrl: chrome.runtime.getURL('assets/icon-128.png'),
            title:
              locale === 'zh_CN'
                ? `${item.appName} 邀请测试审核通过`
                : `${item.appName} Invitation Test Approved`,
            message:
              locale === 'zh_CN'
                ? `版本 ${next.versionName ?? ''} 已上线，点击扩展复制尝鲜链接或扫码安装。`
                : `Version ${next.versionName ?? ''} is live! Open AGC Pilot to copy the invite link or scan QR.`,
          });
        }
        changed = true;
        return next;
      } catch {
        return item;
      }
    })
  );

  if (changed) {
    await saveTrackedVersions(updated);
  }
  return updated;
}

// Optional Local WebSocket Bridge (only connects when explicitly enabled in Settings)
let bridgeWs: WebSocket | null = null;
let bridgeRetryTimer: ReturnType<typeof setTimeout> | null = null;

async function syncBridgeConnection(): Promise<void> {
  const { settings } = await loadState();
  if (!settings.bridgeEnabled) {
    if (bridgeRetryTimer) {
      clearTimeout(bridgeRetryTimer);
      bridgeRetryTimer = null;
    }
    if (bridgeWs) {
      bridgeWs.close();
      bridgeWs = null;
    }
    return;
  }
  if (bridgeWs && (bridgeWs.readyState === WebSocket.OPEN || bridgeWs.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const port = settings.bridgePort || 9547;
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    bridgeWs = ws;
    ws.onmessage = async (ev) => {
      let req: BridgeRpcRequest;
      try {
        req = JSON.parse(String(ev.data)) as BridgeRpcRequest;
      } catch {
        return;
      }
      const resp = await handleBridgeRpc(req);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(resp));
      }
    };
    ws.onclose = () => {
      if (bridgeWs === ws) bridgeWs = null;
      if (bridgeRetryTimer) clearTimeout(bridgeRetryTimer);
      bridgeRetryTimer = setTimeout(() => {
        void syncBridgeConnection();
      }, 5000);
    };
    ws.onerror = () => {
      ws.close();
    };
  } catch {
    // Ignore when local bridge server is not running
  }
}

async function handleBridgeRpc(req: BridgeRpcRequest): Promise<BridgeRpcResponse> {
  try {
    const params = req.params ?? {};
    if (req.method === 'ping') {
      return { id: req.id, ok: true, result: { name: 'agc-pilot', version: chrome.runtime.getManifest().version } };
    }
    if (req.method === 'reloadExtension') {
      setTimeout(() => chrome.runtime.reload(), 150);
      return { id: req.id, ok: true, result: { reloading: true } };
    }
    if (req.method === 'listApps') {
      const { apps, activeAppId } = await loadState();
      return {
        id: req.id,
        ok: true,
        result: {
          activeAppId,
          apps: apps.map((a) => ({
            id: a.id,
            name: a.name,
            bundleName: a.bundleName,
            appId: a.appId,
            groupIds: a.groupIds,
            deviceTypes: a.deviceTypes,
          })),
        },
      };
    }
    if (req.method === 'captureConsole') {
      const { lastCaptured } = await loadState();
      return { id: req.id, ok: true, result: lastCaptured ?? null };
    }
    if (req.method === 'checkAuth') {
      const state = await loadState();
      const targetAppId = String(params.appId ?? '');
      const profile =
        state.apps.find((a) => a.appId === targetAppId || a.id === targetAppId) ??
        state.apps.find((a) => a.id === state.activeAppId);
      if (!profile) throw new Error('No configured app profile found in extension');
      const res = await agc.testConnection(profile.appId, profile.clientId, profile.clientSecret);
      return { id: req.id, ok: true, result: res };
    }
    if (req.method === 'checkStatus') {
      const updated = await pollTrackedVersions(true);
      return { id: req.id, ok: true, result: updated };
    }
    if (req.method === 'addTesters') {
      const state = await loadState();
      const profile =
        state.apps.find((a) => a.appId === String(params.appId ?? '')) ??
        state.apps.find((a) => a.id === state.activeAppId);
      if (!profile) throw new Error('No configured app profile found');
      const groupId = String(params.groupId ?? profile.groupIds[0] ?? '');
      const accounts = Array.isArray(params.accounts) ? (params.accounts as string[]) : [];
      const out = await agc.addTestUsers(
        profile.appId,
        profile.clientId,
        profile.clientSecret,
        groupId,
        accounts
      );
      return { id: req.id, ok: true, result: out };
    }
    if (req.method === 'publishFromUrl') {
      const fileUrl = String(params.fileUrl ?? '');
      const fileName = String(params.fileName ?? 'app-release.app');
      const state = await loadState();
      const profile =
        state.apps.find((a) => a.appId === String(params.appId ?? '')) ??
        state.apps.find((a) => a.id === state.activeAppId);
      if (!profile) throw new Error('No configured app profile found');
      const r = await fetch(fileUrl);
      if (!r.ok) throw new Error(`Failed to fetch package from bridge URL: HTTP ${r.status}`);
      const bytes = new Uint8Array(await r.arrayBuffer());
      const preflight = await inspectHarmonyAppPackage(fileName, bytes, profile.bundleName);
      if (!preflight.ok) {
        throw new Error(
          `Preflight failed: ${preflight.checks
            .filter((c) => c.severity === 'error')
            .map((c) => c.messageEn)
            .join('; ')}`
        );
      }
      const res = await agc.publishInvitationTest({
        appId: profile.appId,
        clientId: profile.clientId,
        clientSecret: profile.clientSecret,
        fileName,
        fileBytes: bytes,
        sha256: preflight.sha256,
        testDesc: normalizeTestDesc(String(params.testDesc ?? '')),
        groupIds: profile.groupIds,
        deviceTypes: profile.deviceTypes,
        testDays: profile.defaultTestDays,
        submit: params.submit !== false,
      });
      return { id: req.id, ok: true, result: res };
    }
    return { id: req.id, ok: false, error: `Unknown RPC method: ${req.method}` };
  } catch (err) {
    return { id: req.id, ok: false, error: (err as Error).message };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void configureAlarm();
  void syncBridgeConnection();
});

chrome.runtime.onStartup.addListener(() => {
  void configureAlarm();
  void syncBridgeConnection();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === POLL_ALARM) {
    void pollTrackedVersions(false);
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  void (async () => {
    try {
      switch (msg?.type) {
        case 'TEST_CONNECTION': {
          const { appId, clientId, clientSecret } = msg.payload as {
            appId: string;
            clientId: string;
            clientSecret: string;
          };
          const result = await agc.testConnection(appId, clientId, clientSecret);
          sendResponse({ ok: true, data: result });
          return;
        }
        case 'PUBLISH_APP': {
          const {
            jobId,
            profile,
            fileName,
            fileBase64,
            sha256,
            testDesc,
            testDays,
            deviceTypes,
            submit,
            versionName,
            versionCode,
          } = msg.payload as {
            jobId: string;
            profile: AppProfile;
            fileName: string;
            fileBase64: string;
            sha256?: string;
            testDesc?: string;
            testDays?: number;
            deviceTypes?: number[];
            submit?: boolean;
            versionName?: string;
            versionCode?: number;
          };

          const binStr = atob(fileBase64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) {
            bytes[i] = binStr.charCodeAt(i);
          }

          activePublishProgress.set(jobId, []);
          const res = await agc.publishInvitationTest({
            appId: profile.appId,
            clientId: profile.clientId,
            clientSecret: profile.clientSecret,
            fileName,
            fileBytes: bytes,
            sha256,
            testDesc,
            groupIds: profile.groupIds,
            deviceTypes: deviceTypes ?? profile.deviceTypes,
            testDays: testDays ?? profile.defaultTestDays,
            submit: submit !== false,
            onProgress: (update) => {
              const list = activePublishProgress.get(jobId) ?? [];
              list.push(update);
              activePublishProgress.set(jobId, list);
              chrome.runtime.sendMessage({ type: 'PUBLISH_PROGRESS', jobId, update }).catch(() => {});
            },
          });

          const state = await loadState();
          const locale = resolveLocale(state.settings.locale, chrome.i18n?.getUILanguage?.());
          const tracked: TrackedVersion = {
            id: `${res.appId}:${res.versionId}`,
            profileId: profile.id,
            appId: res.appId,
            appName: profile.name,
            bundleName: profile.bundleName,
            versionName,
            versionCode,
            versionId: res.versionId,
            pkgId: res.pkgId,
            fileName: res.fileName,
            sha256: res.sha256,
            testDesc: normalizeTestDesc(testDesc),
            submitted: res.submitted,
            releaseState: res.submitted ? 9 : 7,
            statusLabel: describeReleaseState(res.submitted ? 9 : 7, locale),
            shareLink: res.shareLink,
            lastCheckedAt: Date.now(),
            createdAt: Date.now(),
          };
          const nextList = [
            tracked,
            ...state.trackedVersions.filter((v) => v.versionId !== tracked.versionId),
          ];
          await saveTrackedVersions(nextList);
          sendResponse({ ok: true, data: { result: res, tracked } });
          return;
        }
        case 'REFRESH_TRACKED_VERSIONS': {
          const updated = await pollTrackedVersions(true);
          sendResponse({ ok: true, data: updated });
          return;
        }
        case 'TRACK_MANUAL_VERSION': {
          const { profile, versionId } = msg.payload as {
            profile: AppProfile;
            versionId: string;
          };
          const info = await agc.getTestVersionInfo(
            profile.appId,
            profile.clientId,
            profile.clientSecret,
            versionId
          );
          const state = await loadState();
          const locale = resolveLocale(state.settings.locale, chrome.i18n?.getUILanguage?.());
          const tracked: TrackedVersion = {
            id: `${profile.appId}:${versionId}`,
            profileId: profile.id,
            appId: profile.appId,
            appName: profile.name,
            bundleName: profile.bundleName,
            versionName: info.versionNumber,
            versionCode: info.versionCode,
            versionId,
            pkgId: '',
            fileName: '',
            sha256: '',
            testDesc: '',
            submitted: info.releaseState !== 6 && info.releaseState !== 7,
            releaseState: info.releaseState,
            statusLabel: describeReleaseState(info.releaseState, locale),
            auditOpinion: info.auditOpinion,
            shareLink: info.shareLink,
            invitationCount: info.invitationCount,
            downloadCount: info.downloadCount,
            installCount: info.installCount,
            lastCheckedAt: Date.now(),
            createdAt: Date.now(),
            notifiedApproved: info.releaseState === 0,
          };
          const next = [
            tracked,
            ...state.trackedVersions.filter((v) => v.versionId !== versionId),
          ];
          await saveTrackedVersions(next);
          sendResponse({ ok: true, data: tracked });
          return;
        }
        case 'ADD_TESTERS': {
          const { profile, groupId, accounts } = msg.payload as {
            profile: AppProfile;
            groupId: string;
            accounts: string[];
          };
          const out = await agc.addTestUsers(
            profile.appId,
            profile.clientId,
            profile.clientSecret,
            groupId,
            accounts
          );
          sendResponse({ ok: true, data: out });
          return;
        }
        case 'CAPTURED_AGC_CONTEXT': {
          const ctx = msg.payload as CapturedAgcContext;
          await saveCapturedContext(ctx);
          sendResponse({ ok: true });
          return;
        }
        case 'SETTINGS_UPDATED': {
          await saveSettings(msg.payload);
          await configureAlarm();
          await syncBridgeConnection();
          sendResponse({ ok: true });
          return;
        }
        case 'OPEN_WORKBENCH_TAB': {
          const url = chrome.runtime.getURL('workbench.html');
          await chrome.tabs.create({ url });
          sendResponse({ ok: true });
          return;
        }
        default:
          sendResponse({ ok: false, error: `Unknown message type: ${String(msg?.type)}` });
      }
    } catch (err) {
      const apiErr = err instanceof AgcApiError ? err : undefined;
      sendResponse({
        ok: false,
        error: (err as Error).message,
        hint: apiErr?.hint,
      });
    }
  })();
  return true;
});
