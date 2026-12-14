import type {
  AppProfile,
  CapturedAgcContext,
  ExtensionSettings,
  TrackedVersion,
} from '@agc-pilot/core';

export interface ExtensionState {
  apps: AppProfile[];
  activeAppId: string | null;
  trackedVersions: TrackedVersion[];
  settings: ExtensionSettings;
  lastCaptured?: CapturedAgcContext;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  locale: 'auto',
  pollIntervalMinutes: 5,
  notificationsEnabled: true,
  bridgeEnabled: false,
  bridgePort: 9547,
};

export async function loadState(): Promise<ExtensionState> {
  const raw = await chrome.storage.local.get([
    'apps',
    'activeAppId',
    'trackedVersions',
    'settings',
    'lastCaptured',
  ]);
  const apps = Array.isArray(raw.apps) ? (raw.apps as AppProfile[]) : [];
  const activeAppId =
    typeof raw.activeAppId === 'string' && apps.some((a) => a.id === raw.activeAppId)
      ? raw.activeAppId
      : (apps[0]?.id ?? null);
  const trackedVersions = Array.isArray(raw.trackedVersions)
    ? (raw.trackedVersions as TrackedVersion[])
    : [];
  const settings: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    ...(raw.settings && typeof raw.settings === 'object' ? (raw.settings as Partial<ExtensionSettings>) : {}),
  };
  const lastCaptured =
    raw.lastCaptured && typeof raw.lastCaptured === 'object'
      ? (raw.lastCaptured as CapturedAgcContext)
      : undefined;
  return { apps, activeAppId, trackedVersions, settings, lastCaptured };
}

export async function saveApps(apps: AppProfile[], activeAppId?: string | null): Promise<void> {
  const nextActive =
    activeAppId !== undefined
      ? activeAppId
      : (apps[0]?.id ?? null);
  await chrome.storage.local.set({ apps, activeAppId: nextActive });
}

export async function setActiveAppId(activeAppId: string | null): Promise<void> {
  await chrome.storage.local.set({ activeAppId });
}

export async function saveTrackedVersions(trackedVersions: TrackedVersion[]): Promise<void> {
  // Keep latest 50 versions
  await chrome.storage.local.set({ trackedVersions: trackedVersions.slice(0, 50) });
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await chrome.storage.local.set({ settings });
}

export async function saveCapturedContext(ctx: CapturedAgcContext): Promise<void> {
  await chrome.storage.local.set({ lastCaptured: ctx });
}
