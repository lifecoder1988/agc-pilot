# AGC Pilot — HarmonyOS AppGallery Connect Publisher

> **AGC Pilot — 鸿蒙发版助手**  
> A Chrome MV3 browser extension (plus optional local CLI & MCP bridge) for inspecting, publishing, and managing HarmonyOS `.app` / `.hap` invitation test releases on Huawei AppGallery Connect (AGC).

## Highlights

- **Offline `.app` / `.hap` Preflight & Error 996 Guard**: Parses `pack.info` and `module.json` locally in your browser using pure TypeScript + Web Crypto SHA-256. Detects mismatched inner `.hap` filenames (e.g. `entry-default-signed.hap` vs `entry-default.hap`) *before* upload to prevent Huawei AGC Error `996`.
- **One-Click 8-Step Invitation Test Publisher**: Automates OAuth2 token exchange, OBS upload URL request, binary upload, package binding, async parse polling, device & test-group configuration, 30-character release note validation, and submission for review.
- **Review Monitor, Desktop Notifications & Offline QR Code**: Polls tracked AGC test versions via `chrome.alarms`, fires Chrome desktop notifications on approval (`releaseState = 0`), and renders an offline SVG QR code for the invitation share link so testers can scan and install immediately.
- **Batch Tester Group Management**: Add multiple phone numbers (`86-13800138000`) or email addresses to an AGC test group in one step.
- **AGC Console Helper Driver**: Non-intrusive collapsible badge on `developer.huawei.com` that captures `App ID`, `Test Group ID`, and `Version ID` from the current AGC Console tab and syncs them into your extension profile.
- **Privacy-First Local Storage**: All AGC API credentials stay strictly inside Chrome `chrome.storage.local` on your device and are sent *only* to official Huawei Connect API endpoints. Zero analytics, zero third-party telemetry, zero external backend.
- **Optional Local CLI & MCP Server**: Companion `@agc-pilot/cli` (`agcpilot`) and `@agc-pilot/mcp-server` for AI agents and CI workflows (opt-in localhost bridge disabled by default).

## Architecture

```text
agc-pilot/
├── packages/
│   ├── core/        # Zero-dep HarmonyOS ZIP/pack.info inspector + AGC Publishing API v2 client
│   ├── extension/   # Chrome MV3 extension (Popup, Side Panel/Workbench, Background Worker, AGC Console Driver)
│   ├── mcp-server/  # Stdio MCP server + token-guarded 127.0.0.1 WS/HTTP Range bridge
│   └── cli/         # agcpilot CLI (inspect, publish, status, testers, bridge)
├── docs/            # GitHub Pages site + Privacy Policy (privacy.html)
└── store-assets/    # Chrome Web Store ZIP, icons, 1280x800 screenshots, promo tile, listing copy
```

## Quick Start (Development)

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
pnpm pack:extension
```

Load the unpacked extension in Chrome from `packages/extension/dist` via `chrome://extensions/` → **Developer mode** → **Load unpacked**.

## Privacy Policy

- Hosted on GitHub Pages: `https://lifecoder1988.github.io/agc-pilot/privacy.html`
- Source: [docs/PRIVACY.md](./docs/PRIVACY.md)

## License

[MIT](./LICENSE)
