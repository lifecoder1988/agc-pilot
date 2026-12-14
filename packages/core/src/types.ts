export type Locale = 'en' | 'zh_CN';

export interface AppProfile {
  id: string;
  name: string;
  bundleName: string;
  appId: string;
  projectId?: string;
  clientId: string;
  clientSecret: string;
  groupIds: string[];
  deviceTypes: number[]; // 4 = Phone, 5 = Tablet
  defaultTestDays: number;
  updatedAt: number;
}

export interface PackInfoPackage {
  name: string;
  moduleType?: string;
  deviceType?: string[];
  deliveryWithInstall?: boolean;
}

export interface PackInfoData {
  summary?: {
    app?: {
      bundleName?: string;
      bundleType?: string;
      version?: {
        code?: number;
        name?: string;
      };
    };
    modules?: Array<{
      mainAbility?: string;
      deviceType?: string[];
      apiVersion?: {
        compatible?: number;
        target?: number;
        releaseType?: string;
      };
    }>;
  };
  packages?: PackInfoPackage[];
}

export interface PreflightCheck {
  id: string;
  severity: 'pass' | 'warn' | 'error';
  messageEn: string;
  messageZh: string;
}

export interface AppPackageInspection {
  fileName: string;
  size: number;
  sha256: string;
  entries: string[];
  bundleName?: string;
  versionName?: string;
  versionCode?: number;
  deviceTypes: string[];
  compatibleApi?: number;
  targetApi?: number;
  expectedHaps: string[];
  missingHaps: string[];
  checks: PreflightCheck[];
  ok: boolean;
}

export type PublishStepId =
  | 'preflight'
  | 'oauth'
  | 'create_version'
  | 'upload_url'
  | 'obs_upload'
  | 'register_pkg'
  | 'compile_poll'
  | 'attach_pkg'
  | 'submit';

export type StepStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';

export interface PublishStepUpdate {
  step: PublishStepId;
  status: StepStatus;
  detail?: string;
  progress?: number; // 0..100 for OBS upload
}

export interface PublishOptions {
  appId: string;
  clientId: string;
  clientSecret: string;
  fileName: string;
  fileBytes: Uint8Array;
  sha256?: string;
  testDesc?: string;
  groupIds?: string[];
  deviceTypes?: number[];
  testDays?: number;
  submit?: boolean;
  onshelfSelfDetect?: 0 | 1;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  apiBase?: string;
  onProgress?: (update: PublishStepUpdate) => void;
}

export interface PublishResult {
  appId: string;
  fileName: string;
  sha256: string;
  size: number;
  versionId: string;
  pkgId: string;
  submitted: boolean;
  shareLink?: string;
  groupIds: string[];
  createdAt: number;
}

export interface TrackedVersion {
  id: string;
  profileId: string;
  appId: string;
  appName: string;
  bundleName: string;
  versionName?: string;
  versionCode?: number;
  versionId: string;
  pkgId: string;
  fileName: string;
  sha256: string;
  testDesc: string;
  submitted: boolean;
  releaseState?: number;
  statusLabel?: string;
  auditOpinion?: string;
  shareLink?: string;
  invitationCount?: number;
  downloadCount?: number;
  installCount?: number;
  lastCheckedAt: number;
  createdAt: number;
  notifiedApproved?: boolean;
}

export interface TesterAddResult {
  account: string;
  ok: boolean;
  error?: string;
}

export interface CapturedAgcContext {
  url: string;
  appId?: string;
  projectId?: string;
  versionId?: string;
  pkgId?: string;
  groupId?: string;
  capturedAt: number;
}

export interface ExtensionSettings {
  locale: 'auto' | Locale;
  pollIntervalMinutes: number;
  notificationsEnabled: boolean;
  bridgeEnabled: boolean;
  bridgePort: number;
}

export interface BridgeRpcRequest {
  id: string;
  method:
    | 'ping'
    | 'checkAuth'
    | 'listApps'
    | 'checkStatus'
    | 'addTesters'
    | 'publishFromUrl'
    | 'captureConsole'
    | 'reloadExtension';
  params?: Record<string, unknown>;
}

export interface BridgeRpcResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}
