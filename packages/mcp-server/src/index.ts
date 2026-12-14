#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import {
  AgcClient,
  describeReleaseState,
  inspectHarmonyAppPackage,
  normalizeTestDesc,
} from '@agc-pilot/core';
import { AgcExtensionBridge } from './bridge.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const agc = new AgcClient();
const bridge = new AgcExtensionBridge();

const TOOLS = [
  {
    name: 'agc_inspect_app',
    description:
      'Inspect a HarmonyOS .app or .hap package offline: parse pack.info/module.json, compute SHA-256, and check for Huawei AGC Error 996 inner .hap filename mismatches.',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to the .app or .hap package' },
        expectedBundleName: { type: 'string', description: 'Optional expected bundleName to verify' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'agc_check_auth',
    description:
      'Verify Huawei AppGallery Connect Developer-level API credentials (using env vars or the connected Chrome extension).',
    inputSchema: {
      type: 'object',
      properties: {
        appId: { type: 'string', description: 'AGC App ID (optional when AGC_APP_ID env or extension active app is set)' },
        clientId: { type: 'string' },
        clientSecret: { type: 'string' },
      },
    },
  },
  {
    name: 'agc_publish_test',
    description:
      'Run the full 8-step HarmonyOS AGC Invitation Testing publish workflow (preflight, OBS upload, parse poll, version config, optional submit for review).',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'Absolute path to signed release .app package' },
        appId: { type: 'string' },
        clientId: { type: 'string' },
        clientSecret: { type: 'string' },
        groupIds: { type: 'array', items: { type: 'string' } },
        testDesc: { type: 'string', description: 'Release notes (automatically trimmed to AGC 30-char limit)' },
        testDays: { type: 'number', description: 'Invitation test validity window in days (1-90)' },
        deviceTypes: { type: 'array', items: { type: 'number' }, description: 'Default [4, 5] (Phone + Tablet)' },
        submit: { type: 'boolean', description: 'Whether to submit for AGC review (default true)' },
        viaBridge: { type: 'boolean', description: 'Force execution via connected Chrome extension bridge' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'agc_check_status',
    description: 'Check AGC Invitation Test review status, audit opinion, and invite share link.',
    inputSchema: {
      type: 'object',
      properties: {
        versionId: { type: 'string', description: 'AGC test version ID (omit to refresh all tracked versions via bridge)' },
        appId: { type: 'string' },
        clientId: { type: 'string' },
        clientSecret: { type: 'string' },
      },
    },
  },
  {
    name: 'agc_add_testers',
    description: 'Batch-add tester accounts (phone numbers like 86-13800138000 or emails) to an AGC test user group.',
    inputSchema: {
      type: 'object',
      properties: {
        accounts: { type: 'array', items: { type: 'string' } },
        groupId: { type: 'string' },
        appId: { type: 'string' },
        clientId: { type: 'string' },
        clientSecret: { type: 'string' },
      },
      required: ['accounts'],
    },
  },
  {
    name: 'agc_capture_console',
    description: 'Read the latest App ID / Group ID / Version ID captured from an open AGC Console tab by the Chrome extension.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'agc_reload_extension',
    description: 'Reload the connected AGC Pilot Chrome extension via the local WebSocket bridge.',
    inputSchema: { type: 'object', properties: {} },
  },
];

function resolveCreds(args: Record<string, unknown>): {
  appId: string;
  clientId: string;
  clientSecret: string;
} {
  return {
    appId: String(args.appId ?? process.env.AGC_APP_ID ?? '').trim(),
    clientId: String(args.clientId ?? process.env.AGC_CLIENT_ID ?? '').trim(),
    clientSecret: String(args.clientSecret ?? process.env.AGC_CLIENT_SECRET ?? '').trim(),
  };
}

async function executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'agc_inspect_app') {
    const filePath = path.resolve(String(args.filePath));
    const buf = await fs.readFile(filePath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    return inspectHarmonyAppPackage(
      path.basename(filePath),
      bytes,
      args.expectedBundleName ? String(args.expectedBundleName) : undefined
    );
  }

  if (name === 'agc_capture_console') {
    return bridge.call('captureConsole');
  }

  if (name === 'agc_reload_extension') {
    return bridge.call('reloadExtension');
  }

  const creds = resolveCreds(args);
  const hasDirectCreds = Boolean(creds.appId && creds.clientId && creds.clientSecret);

  if (name === 'agc_check_auth') {
    if (hasDirectCreds) {
      return agc.testConnection(creds.appId, creds.clientId, creds.clientSecret);
    }
    return bridge.call('checkAuth', { appId: creds.appId });
  }

  if (name === 'agc_check_status') {
    const versionId = String(args.versionId ?? '').trim();
    if (hasDirectCreds && versionId) {
      const info = await agc.getTestVersionInfo(
        creds.appId,
        creds.clientId,
        creds.clientSecret,
        versionId
      );
      return {
        ...info,
        statusEn: describeReleaseState(info.releaseState, 'en'),
        statusZh: describeReleaseState(info.releaseState, 'zh_CN'),
      };
    }
    return bridge.call('checkStatus');
  }

  if (name === 'agc_add_testers') {
    const accounts = Array.isArray(args.accounts) ? args.accounts.map(String) : [];
    const groupId = String(args.groupId ?? process.env.AGC_TEST_GROUP_ID ?? '').trim();
    if (hasDirectCreds && groupId) {
      return agc.addTestUsers(creds.appId, creds.clientId, creds.clientSecret, groupId, accounts);
    }
    return bridge.call('addTesters', { appId: creds.appId, groupId, accounts });
  }

  if (name === 'agc_publish_test') {
    const filePath = path.resolve(String(args.filePath));
    if (args.viaBridge || !hasDirectCreds) {
      const reg = bridge.registerLocalFile(filePath);
      return bridge.call('publishFromUrl', {
        appId: creds.appId,
        fileUrl: reg.url,
        fileName: reg.fileName,
        testDesc: args.testDesc ? normalizeTestDesc(String(args.testDesc)) : undefined,
        submit: args.submit !== false,
      });
    }
    const buf = await fs.readFile(filePath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const preflight = await inspectHarmonyAppPackage(path.basename(filePath), bytes);
    if (!preflight.ok) {
      const reasons = preflight.checks
        .filter((c) => c.severity === 'error')
        .map((c) => c.messageEn)
        .join('; ');
      throw new Error(`Preflight failed: ${reasons}`);
    }
    const groupIds = Array.isArray(args.groupIds)
      ? args.groupIds.map(String)
      : process.env.AGC_TEST_GROUP_ID
        ? process.env.AGC_TEST_GROUP_ID.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    return agc.publishInvitationTest({
      appId: creds.appId,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      fileName: path.basename(filePath),
      fileBytes: bytes,
      sha256: preflight.sha256,
      testDesc: args.testDesc ? normalizeTestDesc(String(args.testDesc)) : undefined,
      groupIds,
      deviceTypes: Array.isArray(args.deviceTypes) ? args.deviceTypes.map(Number) : [4, 5],
      testDays: args.testDays ? Number(args.testDays) : 90,
      submit: args.submit !== false,
    });
  }

  throw new Error(`Unknown tool: ${name}`);
}

function sendResponse(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function main(): Promise<void> {
  // Start local bridge in background (non-fatal if port already in use)
  try {
    await bridge.start();
  } catch (err) {
    process.stderr.write(`[agc-pilot-mcp] Bridge listener skipped: ${(err as Error).message}\n`);
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    void (async () => {
      let req: JsonRpcRequest;
      try {
        req = JSON.parse(trimmed) as JsonRpcRequest;
      } catch {
        return;
      }
      if (req.id === undefined) return; // JSON-RPC notification

      try {
        if (req.method === 'initialize') {
          sendResponse({
            jsonrpc: '2.0',
            id: req.id,
            result: {
              protocolVersion: '2024-11-05',
              capabilities: { tools: {} },
              serverInfo: { name: 'agc-pilot-mcp', version: '1.0.0' },
            },
          });
          return;
        }
        if (req.method === 'ping') {
          sendResponse({ jsonrpc: '2.0', id: req.id, result: {} });
          return;
        }
        if (req.method === 'tools/list') {
          sendResponse({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
          return;
        }
        if (req.method === 'tools/call') {
          const toolName = String(req.params?.name ?? '');
          const toolArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
          const result = await executeTool(toolName, toolArgs);
          sendResponse({
            jsonrpc: '2.0',
            id: req.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            },
          });
          return;
        }
        sendResponse({
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        });
      } catch (err) {
        sendResponse({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: (err as Error).message }],
          },
        });
      }
    })();
  });

  process.on('SIGINT', async () => {
    await bridge.stop();
    process.exit(0);
  });
}

void main();
