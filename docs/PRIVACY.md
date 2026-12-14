# Privacy Policy — AGC Pilot

**Effective Date:** December 14, 2026  
**Developer:** AGC Pilot Open Source Maintainers (`lifecoder1988`)  
**Repository:** https://github.com/lifecoder1988/agc-pilot

## 1. Overview
**AGC Pilot** ("AGC Pilot — HarmonyOS AppGallery Connect Publisher") is a local-first Chrome extension built for HarmonyOS developers to inspect `.app` / `.hap` packages and manage invitation test releases on Huawei AppGallery Connect (AGC).

We respect your privacy and adhere strictly to the Chrome Web Store User Data Policy and Limited Use requirements.

## 2. Data We Do NOT Collect
- We do **not** operate any backend server, analytics service, crash reporter, or tracking pixel.
- We do **not** collect, transmit, store, sell, or share any personal information, browsing history, credentials, app binaries, or usage telemetry with the developer or any third party.

## 3. Data Stored Locally on Your Device
To perform its core publishing and monitoring functionality, AGC Pilot stores the following user-entered configuration strictly in Chrome's local extension storage (`chrome.storage.local`) on your own device:
- App profiles you configure (display name, bundle name, AGC App ID, Test Group IDs, device types, default test duration).
- Huawei AppGallery Connect Developer-level API credentials (`Client ID` and `Client Secret`) that you explicitly enter.
- Tracked AGC invitation test version IDs, review status snapshots, and share links.
- UI preferences (language, review poll interval, desktop notification toggle, and opt-in local bridge toggle).

You can inspect, export (excluding secrets if desired), edit, or permanently delete all stored data at any time from the extension's **Apps** or **Settings** tab, or by uninstalling the extension.

## 4. Network Communications
AGC Pilot only initiates network requests in the following user-directed cases:
1. **Huawei Official Endpoints (`https://connect-api.cloud.huawei.com/*` and Huawei OBS `*.myhuaweicloud.cn` / `*.myhuaweicloud.com`)**: Sent directly from your browser using the API credentials you configure, solely to authenticate with AGC, upload your `.app` package, configure/submit invitation test versions, poll review status, and add testers to your test groups.
2. **AGC Console Page Helper (`https://developer.huawei.com/*`)**: Reads visible page identifiers (`App ID`, `Group ID`, `Version ID`) on AGC Console tabs when you visit AGC Console so you can copy or sync them into your local profile with one click. No page data is ever transmitted outside your browser.
3. **Optional Local Loopback Bridge (`ws://127.0.0.1:9547` / `http://127.0.0.1:9548`)**: Disabled by default. Only activates if you explicitly enable it in Settings and grant optional localhost permission to connect with your own local CLI/MCP server.

## 5. Chrome Permissions Usage
- `storage`: Persist app profiles, preferences, and tracked review versions locally on your device.
- `alarms`: Periodically check AGC review status for tracked invitation test versions in the background.
- `notifications`: Notify you locally when a tracked AGC invitation test version is approved.
- `sidePanel`: Display the AGC Pilot Workbench comfortably alongside Huawei AGC Console tabs.
- `activeTab`: Let the popup detect when the current tab is AGC Console so you can quickly jump to or capture IDs from it.

## 6. Contact
If you have questions or privacy concerns, please open an issue at:  
https://github.com/lifecoder1988/agc-pilot/issues
