import { AgcApiError, DEFAULT_API_BASE, normalizeTestDesc } from './errors.js';
import type {
  PublishOptions,
  PublishResult,
  PublishStepUpdate,
  TesterAddResult,
} from './types.js';
import { computeSha256Hex } from './zip-inspector.js';

export interface AgcClientDeps {
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowMsFn?: () => number;
  apiBase?: string;
}

export interface AgcVersionInfoResponse {
  releaseState?: number;
  versionNumber?: string;
  versionCode?: number;
  versionId?: string;
  shareLink?: string;
  updateTime?: string;
  auditOpinion?: string;
  invitationCount?: number;
  downloadCount?: number;
  installCount?: number;
  raw: Record<string, unknown>;
}

function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertRetOk(resp: Record<string, unknown>, action: string): void {
  const ret = resp.ret as { code?: number; msg?: string } | undefined;
  if (!ret || typeof ret !== 'object' || ret.code !== 0) {
    const code = ret?.code ?? 'unknown';
    const msg = ret?.msg ?? JSON.stringify(resp).slice(0, 300);
    throw new AgcApiError(`AGC ${action} failed (ret.code=${code}, msg=${msg})`, {
      retCode: code,
    });
  }
}

function extractPkgId(resp: Record<string, unknown>): string {
  const pkgVersion = resp.pkgVersion;
  if (Array.isArray(pkgVersion) && pkgVersion.length > 0) {
    const first = String(pkgVersion[0] ?? '').trim();
    if (first) return first;
  }
  if (typeof pkgVersion === 'string' && pkgVersion.trim()) {
    return pkgVersion.trim();
  }
  if (resp.pkgId !== undefined && resp.pkgId !== null) {
    const s = String(resp.pkgId).trim();
    if (s) return s;
  }
  throw new AgcApiError('AGC test/version/pkg response did not include pkgVersion or pkgId');
}

function parseAuditOpinion(auditInfo: unknown): string | undefined {
  if (!auditInfo || typeof auditInfo !== 'object') return undefined;
  const rawOpinion = (auditInfo as { auditOpinion?: unknown }).auditOpinion;
  if (typeof rawOpinion !== 'string' || !rawOpinion.trim()) return undefined;
  try {
    const parsed = JSON.parse(rawOpinion) as { zh_CN?: string; en_US?: string };
    return (parsed.zh_CN || parsed.en_US || rawOpinion).trim();
  } catch {
    return rawOpinion.trim();
  }
}

export class AgcClient {
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowMsFn: () => number;
  private readonly apiBase: string;

  constructor(deps: AgcClientDeps = {}) {
    this.fetchFn = deps.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.sleepFn = deps.sleepFn ?? defaultSleep;
    this.nowMsFn = deps.nowMsFn ?? (() => Date.now());
    this.apiBase = (deps.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, '');
  }

  private async jsonRequest(
    url: string,
    init: { method: string; headers?: Record<string, string>; payload?: unknown }
  ): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    let body: string | undefined;
    if (init.payload !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      body = JSON.stringify(init.payload);
    }
    const resp = await this.fetchFn(url, {
      method: init.method,
      headers,
      body,
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new AgcApiError(
        `AGC HTTP ${resp.status} on ${init.method} ${redactUrl(url)}: ${text.slice(0, 300) || resp.statusText}`,
        { statusCode: resp.status }
      );
    }
    try {
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new AgcApiError(`Invalid JSON from ${init.method} ${redactUrl(url)}`);
    }
  }

  async getAccessToken(clientId: string, clientSecret: string): Promise<string> {
    const resp = await this.jsonRequest(`${this.apiBase}/api/oauth2/v1/token`, {
      method: 'POST',
      payload: {
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      },
    });
    const token = resp.access_token;
    if (typeof token !== 'string' || !token) {
      throw new AgcApiError('AGC OAuth response did not include access_token');
    }
    return token;
  }

  async testConnection(
    appId: string,
    clientId: string,
    clientSecret: string
  ): Promise<{ ok: true; appName?: string; defaultLang?: string }> {
    const token = await this.getAccessToken(clientId, clientSecret);
    const qs = new URLSearchParams({ appId }).toString();
    const resp = await this.jsonRequest(`${this.apiBase}/api/publish/v2/app-info?${qs}`, {
      method: 'GET',
      headers: {
        client_id: clientId,
        Authorization: `Bearer ${token}`,
      },
    });
    assertRetOk(resp, 'test connection (app-info)');
    const languages = resp.languages as Array<{ appName?: string }> | undefined;
    const appInfo = resp.appInfo as { defaultLang?: string } | undefined;
    return {
      ok: true,
      appName: languages?.[0]?.appName,
      defaultLang: appInfo?.defaultLang,
    };
  }

  async getTestVersionInfo(
    appId: string,
    clientId: string,
    clientSecret: string,
    versionId: string
  ): Promise<AgcVersionInfoResponse> {
    const token = await this.getAccessToken(clientId, clientSecret);
    const qs = new URLSearchParams({
      appId,
      releaseType: '6',
      versionId,
    }).toString();
    const resp = await this.jsonRequest(`${this.apiBase}/api/publish/v2/app-info?${qs}`, {
      method: 'GET',
      headers: {
        client_id: clientId,
        Authorization: `Bearer ${token}`,
      },
    });
    assertRetOk(resp, 'query test version info');
    const appInfo = (resp.appInfo ?? {}) as Record<string, unknown>;
    return {
      releaseState: typeof appInfo.releaseState === 'number' ? appInfo.releaseState : undefined,
      versionNumber: typeof appInfo.versionNumber === 'string' ? appInfo.versionNumber : undefined,
      versionCode: typeof appInfo.versionCode === 'number' ? appInfo.versionCode : undefined,
      versionId: typeof appInfo.versionId === 'string' ? appInfo.versionId : versionId,
      shareLink: typeof appInfo.shareLink === 'string' ? appInfo.shareLink : undefined,
      updateTime: typeof appInfo.updateTime === 'string' ? appInfo.updateTime : undefined,
      auditOpinion: parseAuditOpinion(resp.auditInfo),
      invitationCount:
        typeof appInfo.invitationCount === 'number' ? appInfo.invitationCount : undefined,
      downloadCount: typeof appInfo.downloadCount === 'number' ? appInfo.downloadCount : undefined,
      installCount: typeof appInfo.installCount === 'number' ? appInfo.installCount : undefined,
      raw: resp,
    };
  }

  async addTestUsers(
    appId: string,
    clientId: string,
    clientSecret: string,
    groupId: string,
    accounts: string[]
  ): Promise<TesterAddResult[]> {
    const token = await this.getAccessToken(clientId, clientSecret);
    const headers = {
      client_id: clientId,
      Authorization: `Bearer ${token}`,
    };
    const qs = new URLSearchParams({ appId }).toString();
    const results: TesterAddResult[] = [];
    for (const raw of accounts) {
      const account = raw.trim();
      if (!account) continue;
      try {
        const resp = await this.jsonRequest(`${this.apiBase}/api/publish/v2/test/user?${qs}`, {
          method: 'POST',
          headers,
          payload: {
            groupId,
            hwAccount: account,
          },
        });
        assertRetOk(resp, `add test user ${account}`);
        results.push({ account, ok: true });
      } catch (err) {
        results.push({ account, ok: false, error: (err as Error).message });
      }
    }
    return results;
  }

  async publishInvitationTest(opts: PublishOptions): Promise<PublishResult> {
    const emit = (u: PublishStepUpdate) => opts.onProgress?.(u);
    const base = (opts.apiBase ?? this.apiBase).replace(/\/+$/, '');
    const client = base === this.apiBase ? this : new AgcClient({ ...this, apiBase: base });

    const size = opts.fileBytes.byteLength;
    if (size === 0) {
      throw new AgcApiError('App package is empty');
    }
    const sha256 = opts.sha256 ?? (await computeSha256Hex(opts.fileBytes));
    const normalizedDesc = normalizeTestDesc(opts.testDesc);
    const groups = (opts.groupIds ?? []).map((g) => g.trim()).filter(Boolean);
    const devices = opts.deviceTypes && opts.deviceTypes.length > 0 ? opts.deviceTypes : [4, 5];
    const testDays = Math.min(Math.max(Math.trunc(opts.testDays ?? 89), 1), 90);
    const pollIntervalMs = opts.pollIntervalMs ?? 5000;
    const pollTimeoutMs = opts.pollTimeoutMs ?? 300000;

    // 1. OAuth2 Token
    emit({ step: 'oauth', status: 'running' });
    const token = await client.getAccessToken(opts.clientId, opts.clientSecret);
    emit({ step: 'oauth', status: 'done' });

    const authHeaders = {
      client_id: opts.clientId,
      Authorization: `Bearer ${token}`,
    };
    const appQ = new URLSearchParams({ appId: opts.appId }).toString();

    // 2. Create HarmonyOS invitation test version (releaseType=6, testType=3)
    emit({ step: 'create_version', status: 'running' });
    const createResp = await client.jsonRequest(`${base}/api/publish/v2/test/app/version?${appQ}`, {
      method: 'POST',
      headers: authHeaders,
      payload: {
        releaseType: 6,
        testType: 3,
        testDesc: normalizedDesc,
        onshelfSelfDetect: opts.onshelfSelfDetect ?? 1,
      },
    });
    assertRetOk(createResp, 'create test version');
    const versionId = String(createResp.versionId ?? '').trim();
    if (!versionId) {
      throw new AgcApiError('AGC create test version response did not include versionId');
    }
    emit({ step: 'create_version', status: 'done', detail: `versionId=${versionId}` });

    // 3. Get OBS presigned upload URL
    emit({ step: 'upload_url', status: 'running' });
    const obsQ = new URLSearchParams({
      appId: opts.appId,
      fileName: opts.fileName,
      contentLength: String(size),
      sha256,
      releaseType: '6',
    }).toString();
    const obsResp = await client.jsonRequest(`${base}/api/publish/v2/upload-url/for-obs?${obsQ}`, {
      method: 'GET',
      headers: authHeaders,
    });
    assertRetOk(obsResp, 'get OBS upload URL');
    const urlInfo = obsResp.urlInfo as
      | { objectId?: string; url?: string; method?: string; headers?: Record<string, string> }
      | undefined;
    if (!urlInfo?.objectId || !urlInfo?.url) {
      throw new AgcApiError('AGC upload-url/for-obs response missing urlInfo.objectId or url');
    }
    emit({ step: 'upload_url', status: 'done' });

    // 4. Upload .app binary to OBS
    emit({ step: 'obs_upload', status: 'running', progress: 15 });
    const obsHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(urlInfo.headers ?? {})) {
      obsHeaders[k] = String(v);
    }
    obsHeaders['Content-Type'] = obsHeaders['Content-Type'] ?? 'application/octet-stream';
    const bodyCopy = new Uint8Array(opts.fileBytes.byteLength);
    bodyCopy.set(opts.fileBytes);
    const putResp = await this.fetchFn(urlInfo.url, {
      method: (urlInfo.method ?? 'PUT').toUpperCase(),
      headers: obsHeaders,
      body: bodyCopy.buffer,
    });
    if (!putResp.ok) {
      const errBody = await putResp.text().catch(() => '');
      throw new AgcApiError(
        `OBS upload HTTP ${putResp.status}: ${errBody.slice(0, 200) || putResp.statusText}`,
        { statusCode: putResp.status }
      );
    }
    emit({ step: 'obs_upload', status: 'done', progress: 100 });

    // 5. Register uploaded .app to test zone
    emit({ step: 'register_pkg', status: 'running' });
    const pkgResp = await client.jsonRequest(`${base}/api/publish/v2/test/version/pkg?${appQ}`, {
      method: 'POST',
      headers: authHeaders,
      payload: {
        distributeMode: 1,
        file: {
          fileName: opts.fileName,
          objectId: urlInfo.objectId,
        },
      },
    });
    assertRetOk(pkgResp, 'add test version package');
    const pkgId = extractPkgId(pkgResp);
    emit({ step: 'register_pkg', status: 'done', detail: `pkgId=${pkgId}` });

    // 6. Poll compile/parse status until successStatus === 0
    emit({ step: 'compile_poll', status: 'running' });
    const compileQ = new URLSearchParams({ appId: opts.appId, pkgIds: pkgId }).toString();
    const compileUrl = `${base}/api/publish/v2/package/compile/status?${compileQ}`;
    const deadline = this.nowMsFn() + pollTimeoutMs;
    let pollCount = 0;
    while (true) {
      pollCount += 1;
      const statusResp = await client.jsonRequest(compileUrl, {
        method: 'GET',
        headers: authHeaders,
      });
      assertRetOk(statusResp, 'query package compile status');
      const states = (statusResp.pkgStateList ?? []) as Array<Record<string, unknown>>;
      const match =
        states.find((s) => String(s.pkgId ?? '').trim() === pkgId) ??
        (states.length === 1 ? states[0] : undefined);
      if (match) {
        const successStatus = match.successStatus;
        if (successStatus === 0) {
          emit({ step: 'compile_poll', status: 'done', detail: `Compiled (poll #${pollCount})` });
          break;
        }
        if (successStatus === 2) {
          throw new AgcApiError(
            `AGC package compile failed for pkgId=${pkgId} (successStatus=2, errorCode=${String(match.errorCode ?? '')})`,
            { retCode: 996 }
          );
        }
      }
      if (this.nowMsFn() >= deadline) {
        throw new AgcApiError(`Timed out waiting for AGC package compilation (pkgId=${pkgId})`);
      }
      emit({ step: 'compile_poll', status: 'running', detail: `Compiling... (poll #${pollCount})` });
      await this.sleepFn(pollIntervalMs);
    }

    // 7. Attach compiled package + openTestInfo + deviceTypes + groupInfos
    emit({ step: 'attach_pkg', status: 'running' });
    const startMs = this.nowMsFn() + 5 * 60 * 1000;
    const endMs = startMs + testDays * 86400 * 1000;
    const testTaskInfo: Record<string, unknown> = {
      needShareLink: 1,
      displayArea: '1',
    };
    if (groups.length > 0) {
      testTaskInfo.groupInfos = groups.map((groupId) => ({ groupId }));
    }
    const updateResp = await client.jsonRequest(`${base}/api/publish/v2/test/app/version?${appQ}`, {
      method: 'PUT',
      headers: authHeaders,
      payload: {
        versionId,
        pkgId,
        testType: 3,
        deviceTypes: devices.map((deviceType) => ({ deviceType })),
        openTestInfo: {
          startTime: startMs,
          endTime: endMs,
          testDesc: normalizedDesc,
          testTaskInfo,
        },
      },
    });
    assertRetOk(updateResp, 'attach package to test version');
    emit({ step: 'attach_pkg', status: 'done' });

    // 8. Submit invitation test version (default true)
    let submitted = false;
    if (opts.submit !== false) {
      emit({ step: 'submit', status: 'running' });
      const submitResp = await client.jsonRequest(
        `${base}/api/publish/v2/test/app/version/submit?${appQ}`,
        {
          method: 'POST',
          headers: authHeaders,
          payload: { versionId },
        }
      );
      assertRetOk(submitResp, 'submit invitation test version');
      submitted = true;
      emit({ step: 'submit', status: 'done' });
    } else {
      emit({ step: 'submit', status: 'skipped', detail: 'Draft only' });
    }

    // Best-effort fetch shareLink
    let shareLink: string | undefined;
    try {
      const info = await client.getTestVersionInfo(
        opts.appId,
        opts.clientId,
        opts.clientSecret,
        versionId
      );
      shareLink = info.shareLink;
    } catch {
      // Optional; ignore if not yet populated
    }

    return {
      appId: opts.appId,
      fileName: opts.fileName,
      sha256,
      size,
      versionId,
      pkgId,
      submitted,
      shareLink,
      groupIds: groups,
      createdAt: this.nowMsFn(),
    };
  }
}
