import { describe, expect, it } from 'vitest';
import {
  AgcApiError,
  AgcClient,
  MAX_TEST_DESC_LEN,
  decodeAgcError,
  inspectHarmonyAppPackage,
  normalizeTestDesc,
} from '../src/index.js';

/** Build a minimal uncompressed (STORE) ZIP buffer for testing. */
function buildTestZip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint32(18, file.data.length, true);
    lv.setUint32(22, file.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, file.data);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true); // STORE
    cv.setUint32(20, file.data.length, true);
    cv.setUint32(24, file.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += lfh.length + file.data.length;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const all = [...localParts, ...cdParts, eocd];
  const total = all.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of all) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

const SAMPLE_PACK_INFO = JSON.stringify({
  summary: {
    app: {
      bundleName: 'com.example.harmonyapp',
      bundleType: 'app',
      version: { code: 110000, name: '1.1.0' },
    },
    modules: [
      {
        deviceType: ['phone', 'tablet'],
        apiVersion: { compatible: 22, target: 22, releaseType: 'Release' },
      },
    ],
  },
  packages: [{ name: 'entry-default', moduleType: 'entry', deviceType: ['phone', 'tablet'] }],
});

describe('zip-inspector & preflight', () => {
  it('passes valid .app when inner HAP matches pack.info packages[].name', async () => {
    const enc = new TextEncoder();
    const zip = buildTestZip([
      { name: 'pack.info', data: enc.encode(SAMPLE_PACK_INFO) },
      { name: 'entry-default.hap', data: enc.encode('hap-bytes') },
    ]);
    const report = await inspectHarmonyAppPackage(
      'FamilyLab-1.1.0.app',
      zip,
      'com.example.harmonyapp'
    );
    expect(report.ok).toBe(true);
    expect(report.bundleName).toBe('com.example.harmonyapp');
    expect(report.versionName).toBe('1.1.0');
    expect(report.versionCode).toBe(110000);
    expect(report.missingHaps).toEqual([]);
    expect(report.deviceTypes).toEqual(['phone', 'tablet']);
    expect(report.sha256).toHaveLength(64);
  });

  it('catches Error 996 mismatch when inner HAP is named entry-default-signed.hap', async () => {
    const enc = new TextEncoder();
    const zip = buildTestZip([
      { name: 'pack.info', data: enc.encode(SAMPLE_PACK_INFO) },
      { name: 'entry-default-signed.hap', data: enc.encode('hap-bytes') },
    ]);
    const report = await inspectHarmonyAppPackage('FamilyLab-1.1.0.app', zip);
    expect(report.ok).toBe(false);
    expect(report.missingHaps).toEqual(['entry-default.hap']);
    expect(report.checks.some((c) => c.id === 'hap_match' && c.severity === 'error')).toBe(true);
  });

  it('flags bundleName mismatch and non-.app extension', async () => {
    const enc = new TextEncoder();
    const zip = buildTestZip([
      { name: 'pack.info', data: enc.encode(SAMPLE_PACK_INFO) },
      { name: 'entry-default.hap', data: enc.encode('hap-bytes') },
    ]);
    const report = await inspectHarmonyAppPackage('entry.hap', zip, 'com.other.app');
    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.id === 'ext')?.severity).toBe('error');
    expect(report.checks.find((c) => c.id === 'bundle_match')?.severity).toBe('error');
  });
});

describe('errors & testDesc normalization', () => {
  it('truncates testDesc to 30 characters', () => {
    expect(normalizeTestDesc('a'.repeat(50))).toHaveLength(MAX_TEST_DESC_LEN);
    expect(normalizeTestDesc('  FamilyLab   v1.1.0  ')).toBe('FamilyLab v1.1.0');
  });

  it('decodes 403, 996, 204144692, 203489281 hints', () => {
    expect(decodeAgcError('client token authorization fail', 403)?.code).toBe('403');
    expect(decodeAgcError('compile failed successStatus=2', undefined, 996)?.code).toBe('996');
    expect(decodeAgcError('version multidevice info is empty', undefined, 204144692)?.code).toBe(
      '204144692'
    );
    expect(decodeAgcError('Invalid enum value', undefined, 203489281)?.code).toBe('203489281');
  });
});

describe('AgcClient', () => {
  it('completes full 8-step invitation testing publish flow with compile polling', async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    let polls = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const method = (init?.method ?? 'GET').toUpperCase();
      const bodyObj =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, path: url.pathname, body: bodyObj });

      if (url.pathname === '/api/oauth2/v1/token') {
        return new Response(JSON.stringify({ access_token: 'tok-123' }), { status: 200 });
      }
      if (url.pathname === '/api/publish/v2/test/app/version' && method === 'POST') {
        expect(bodyObj).toMatchObject({ releaseType: 6, testType: 3, testDesc: 'x'.repeat(30) });
        return new Response(
          JSON.stringify({ ret: { code: 0, msg: 'success' }, versionId: 'ver-1' }),
          { status: 200 }
        );
      }
      if (url.pathname === '/api/publish/v2/upload-url/for-obs') {
        return new Response(
          JSON.stringify({
            ret: { code: 0 },
            urlInfo: {
              objectId: 'obs/pkg.app',
              url: 'https://obs.invalid/upload/pkg.app',
              method: 'PUT',
              headers: { Authorization: 'OBS sig' },
            },
          }),
          { status: 200 }
        );
      }
      if (url.hostname === 'obs.invalid') {
        return new Response('', { status: 200 });
      }
      if (url.pathname === '/api/publish/v2/test/version/pkg') {
        expect(bodyObj).toEqual({
          distributeMode: 1,
          file: { fileName: 'demo.app', objectId: 'obs/pkg.app' },
        });
        return new Response(
          JSON.stringify({ ret: { code: 0 }, pkgVersion: ['pkg-9'] }),
          { status: 200 }
        );
      }
      if (url.pathname === '/api/publish/v2/package/compile/status') {
        polls += 1;
        return new Response(
          JSON.stringify({
            ret: { code: 0 },
            pkgStateList: [{ pkgId: 'pkg-9', successStatus: polls === 1 ? 1 : 0 }],
          }),
          { status: 200 }
        );
      }
      if (url.pathname === '/api/publish/v2/test/app/version' && method === 'PUT') {
        expect(bodyObj).toMatchObject({
          versionId: 'ver-1',
          pkgId: 'pkg-9',
          testType: 3,
          deviceTypes: [{ deviceType: 4 }, { deviceType: 5 }],
          openTestInfo: {
            testDesc: 'x'.repeat(30),
            testTaskInfo: {
              needShareLink: 1,
              displayArea: '1',
              groupInfos: [{ groupId: 'grp-1' }],
            },
          },
        });
        return new Response(JSON.stringify({ ret: { code: 0 } }), { status: 200 });
      }
      if (url.pathname === '/api/publish/v2/test/app/version/submit') {
        expect(bodyObj).toEqual({ versionId: 'ver-1' });
        return new Response(JSON.stringify({ ret: { code: 0 } }), { status: 200 });
      }
      if (url.pathname === '/api/publish/v2/app-info') {
        return new Response(
          JSON.stringify({
            ret: { code: 0 },
            appInfo: {
              releaseState: 9,
              shareLink: 'https://appgallery.huawei.com/link/invite-test-wap?taskId=abc',
            },
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${method} ${url.toString()}`);
    };

    const client = new AgcClient({
      fetchFn: fakeFetch,
      sleepFn: async () => {},
      nowMsFn: () => 1700000000000,
    });
    const res = await client.publishInvitationTest({
      appId: '6910000000000000001',
      clientId: 'cid',
      clientSecret: 'csec',
      fileName: 'demo.app',
      fileBytes: new Uint8Array([1, 2, 3, 4]),
      testDesc: 'x'.repeat(50),
      groupIds: ['grp-1'],
      submit: true,
    });

    expect(res.versionId).toBe('ver-1');
    expect(res.pkgId).toBe('pkg-9');
    expect(res.submitted).toBe(true);
    expect(res.shareLink).toContain('invite-test-wap');
    expect(polls).toBe(2);
    expect(calls.some((c) => c.path === '/api/publish/v2/test/app/version/submit')).toBe(true);
  });

  it('attaches 403 hint when developer-level token authorization fails', async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname === '/api/oauth2/v1/token') {
        return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
      }
      return new Response('client token authorization fail.', { status: 403 });
    };
    const client = new AgcClient({ fetchFn: fakeFetch });
    try {
      await client.testConnection('123', 'cid', 'csec');
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(AgcApiError);
      expect((err as AgcApiError).hint?.code).toBe('403');
    }
  });

  it('adds batch test users and reports individual failures', async () => {
    const fakeFetch: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      if (url.pathname === '/api/oauth2/v1/token') {
        return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
      }
      const body = JSON.parse(String(init?.body)) as { hwAccount: string };
      if (body.hwAccount === 'bad-user') {
        return new Response(JSON.stringify({ ret: { code: 1001, msg: 'invalid account' } }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ ret: { code: 0, msg: 'success' } }), { status: 200 });
    };
    const client = new AgcClient({ fetchFn: fakeFetch });
    const out = await client.addTestUsers('123', 'cid', 'csec', 'grp-1', [
      '86-13800138000',
      'bad-user',
    ]);
    expect(out).toEqual([
      { account: '86-13800138000', ok: true },
      { account: 'bad-user', ok: false, error: expect.stringContaining('1001') },
    ]);
  });
});
