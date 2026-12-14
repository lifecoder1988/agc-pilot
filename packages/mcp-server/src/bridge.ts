import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import type { BridgeRpcRequest, BridgeRpcResponse } from '@agc-pilot/core';

export interface BridgeOptions {
  wsPort?: number;
  filePort?: number;
  host?: string;
}

interface RegisteredFile {
  absPath: string;
  fileName: string;
  expiresAt: number;
}

/**
 * Local loopback bridge between CLI/MCP Server and the AGC Pilot Chrome Extension.
 * - WS server (default 127.0.0.1:9547): JSON RPC to the extension Service Worker.
 * - HTTP Range server (default 127.0.0.1:9548): serves only explicitly registered
 *   package files with random per-file tokens so local filesystem paths are never exposed.
 */
export class AgcExtensionBridge {
  private readonly host: string;
  private readonly wsPort: number;
  private readonly filePort: number;
  private wss: WebSocketServer | null = null;
  private httpServer: http.Server | null = null;
  private activeClient: WebSocket | null = null;
  private pending = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private files = new Map<string, RegisteredFile>();

  constructor(opts: BridgeOptions = {}) {
    this.host = opts.host ?? '127.0.0.1';
    this.wsPort = opts.wsPort ?? Number(process.env.AGC_BRIDGE_PORT || 9547);
    this.filePort = opts.filePort ?? Number(process.env.AGC_FILE_PORT || 9548);
  }

  get isConnected(): boolean {
    return Boolean(this.activeClient && this.activeClient.readyState === WebSocket.OPEN);
  }

  async start(): Promise<void> {
    if (!this.wss) {
      await new Promise<void>((resolve, reject) => {
        const wss = new WebSocketServer({ host: this.host, port: this.wsPort });
        wss.once('listening', () => {
          this.wss = wss;
          resolve();
        });
        wss.once('error', reject);
        wss.on('connection', (ws) => {
          this.activeClient = ws;
          ws.on('message', (raw) => {
            try {
              const msg = JSON.parse(raw.toString('utf8')) as BridgeRpcResponse;
              const entry = this.pending.get(msg.id);
              if (!entry) return;
              clearTimeout(entry.timer);
              this.pending.delete(msg.id);
              if (msg.ok) {
                entry.resolve(msg.result);
              } else {
                entry.reject(new Error(msg.error || 'Extension RPC failed'));
              }
            } catch {
              // ignore malformed payload
            }
          });
          ws.on('close', () => {
            if (this.activeClient === ws) this.activeClient = null;
          });
        });
      });
    }

    if (!this.httpServer) {
      await new Promise<void>((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          this.handleFileRequest(req, res);
        });
        srv.once('listening', () => {
          this.httpServer = srv;
          resolve();
        });
        srv.once('error', reject);
        srv.listen(this.filePort, this.host);
      });
    }
  }

  async stop(): Promise<void> {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error('Bridge stopped'));
    }
    this.pending.clear();
    if (this.wss) {
      await new Promise<void>((r) => this.wss?.close(() => r()));
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise<void>((r) => this.httpServer?.close(() => r()));
      this.httpServer = null;
    }
  }

  registerLocalFile(filePath: string, ttlMs = 10 * 60 * 1000): { url: string; fileName: string; token: string } {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`File not found: ${absPath}`);
    }
    const token = crypto.randomBytes(16).toString('hex');
    const fileName = path.basename(absPath);
    this.files.set(token, { absPath, fileName, expiresAt: Date.now() + ttlMs });
    return {
      token,
      fileName,
      url: `http://${this.host}:${this.filePort}/files/${token}/${encodeURIComponent(fileName)}`,
    };
  }

  async call<T = unknown>(
    method: BridgeRpcRequest['method'],
    params?: Record<string, unknown>,
    timeoutMs = 120_000
  ): Promise<T> {
    if (!this.isConnected || !this.activeClient) {
      throw new Error(
        `AGC Pilot Chrome extension is not connected to ws://${this.host}:${this.wsPort}. Enable "Local CLI/MCP Bridge" in extension Settings first.`
      );
    }
    const id = crypto.randomUUID();
    const req: BridgeRpcRequest = { id, method, params };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Extension RPC "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
        timer,
      });
      this.activeClient!.send(JSON.stringify(req));
    });
  }

  private handleFileRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const urlPath = (req.url || '').split('?')[0];
    const match = urlPath.match(/^\/files\/([a-f0-9]{32})\//);
    if (!match) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const token = match[1];
    const entry = this.files.get(token);
    if (!entry || Date.now() > entry.expiresAt) {
      this.files.delete(token);
      res.writeHead(404);
      res.end('Expired or unknown file token');
      return;
    }
    const stat = fs.statSync(entry.absPath);
    const total = stat.size;
    const range = req.headers.range;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'application/octet-stream');

    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      if (!m) {
        res.writeHead(416);
        res.end();
        return;
      }
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (start > end || start >= total) {
        res.writeHead(416);
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': String(end - start + 1),
      });
      fs.createReadStream(entry.absPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': String(total) });
      fs.createReadStream(entry.absPath).pipe(res);
    }
  }
}
