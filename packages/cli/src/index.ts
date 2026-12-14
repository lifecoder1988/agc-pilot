#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AgcApiError,
  AgcClient,
  describeReleaseState,
  inspectHarmonyAppPackage,
  normalizeTestDesc,
} from '@agc-pilot/core';
import { AgcExtensionBridge } from '@agc-pilot/mcp-server/bridge';

function parseFlags(argv: string[]): { positional: string[]; flags: Record<string, string | boolean> } {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function getFlag(flags: Record<string, string | boolean>, name: string, envKey?: string): string {
  const raw = flags[name];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (envKey && process.env[envKey]?.trim()) return process.env[envKey]!.trim();
  return '';
}

function printHelp(): void {
  console.log(`AGC Pilot CLI (agcpilot) — HarmonyOS AppGallery Connect Publisher

Usage:
  agcpilot inspect <file.app> [--bundle <bundleName>]
  agcpilot publish <file.app> [--app-id ID] [--client-id ID] [--client-secret SECRET]
                              [--group-id ID1,ID2] [--desc "Notes"] [--days 90] [--no-submit]
  agcpilot status  <versionId> [--app-id ID] [--client-id ID] [--client-secret SECRET]
  agcpilot testers add <account1> [account2...] [--group-id ID] [--app-id ID]
  agcpilot bridge  [--ws-port 9547] [--file-port 9548]

Environment variables:
  AGC_APP_ID, AGC_CLIENT_ID, AGC_CLIENT_SECRET, AGC_TEST_GROUP_ID
`);
}

async function main(): Promise<void> {
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'inspect') {
    const file = positional[1];
    if (!file) throw new Error('Usage: agcpilot inspect <file.app>');
    const abs = path.resolve(file);
    const buf = await fs.readFile(abs);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const result = await inspectHarmonyAppPackage(
      path.basename(abs),
      bytes,
      getFlag(flags, 'bundle') || undefined
    );
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'bridge') {
    const wsPort = Number(getFlag(flags, 'ws-port') || 9547);
    const filePort = Number(getFlag(flags, 'file-port') || 9548);
    const bridge = new AgcExtensionBridge({ wsPort, filePort });
    await bridge.start();
    console.log(`AGC Pilot local bridge listening on ws://127.0.0.1:${wsPort} (files: http://127.0.0.1:${filePort})`);
    await new Promise(() => {});
  }

  const agc = new AgcClient();
  const appId = getFlag(flags, 'app-id', 'AGC_APP_ID');
  const clientId = getFlag(flags, 'client-id', 'AGC_CLIENT_ID');
  const clientSecret = getFlag(flags, 'client-secret', 'AGC_CLIENT_SECRET');
  if (!appId || !clientId || !clientSecret) {
    throw new Error('Missing AGC credentials. Set AGC_APP_ID, AGC_CLIENT_ID, AGC_CLIENT_SECRET or pass flags.');
  }

  if (cmd === 'status') {
    const versionId = positional[1];
    if (!versionId) throw new Error('Usage: agcpilot status <versionId>');
    const info = await agc.getTestVersionInfo(appId, clientId, clientSecret, versionId);
    console.log(
      JSON.stringify(
        {
          ...info,
          statusEn: describeReleaseState(info.releaseState, 'en'),
          statusZh: describeReleaseState(info.releaseState, 'zh_CN'),
        },
        null,
        2
      )
    );
    return;
  }

  if (cmd === 'testers' && positional[1] === 'add') {
    const accounts = positional.slice(2);
    const groupId = getFlag(flags, 'group-id', 'AGC_TEST_GROUP_ID');
    if (!groupId || accounts.length === 0) {
      throw new Error('Usage: agcpilot testers add <account...> --group-id <groupId>');
    }
    const res = await agc.addTestUsers(appId, clientId, clientSecret, groupId, accounts);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (cmd === 'publish') {
    const file = positional[1];
    if (!file) throw new Error('Usage: agcpilot publish <file.app>');
    const abs = path.resolve(file);
    const buf = await fs.readFile(abs);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const preflight = await inspectHarmonyAppPackage(path.basename(abs), bytes);
    if (!preflight.ok) {
      console.error('Preflight checks failed:');
      for (const c of preflight.checks.filter((x) => x.severity === 'error')) {
        console.error(`  - [${c.id}] ${c.messageEn}`);
      }
      process.exitCode = 1;
      return;
    }

    const groupRaw = getFlag(flags, 'group-id', 'AGC_TEST_GROUP_ID');
    const groupIds = groupRaw ? groupRaw.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const testDesc = normalizeTestDesc(getFlag(flags, 'desc'));
    const testDays = Number(getFlag(flags, 'days') || 90);
    const submit = !flags['no-submit'];

    const res = await agc.publishInvitationTest({
      appId,
      clientId,
      clientSecret,
      fileName: path.basename(abs),
      fileBytes: bytes,
      sha256: preflight.sha256,
      testDesc,
      groupIds,
      testDays,
      submit,
      onProgress: (step) => {
        console.error(`[${step.step}] ${step.status}: ${step.detail ?? ''}`);
      },
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  if (err instanceof AgcApiError) {
    console.error(`AGC Error: ${err.message}`);
    if (err.hint) console.error(`Hint: ${err.hint.hintZh}\n      ${err.hint.hintEn}`);
  } else {
    console.error((err as Error).message);
  }
  process.exit(1);
});
