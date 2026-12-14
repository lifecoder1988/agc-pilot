# Chrome Web Store Listing & Reviewer Packet — AGC Pilot

## Store Listing (English — Default `en`)
- **Name**: `AGC Pilot — HarmonyOS AppGallery Connect Publisher`
- **Short Description** (122 chars, max 132):
  `Inspect HarmonyOS .app packages, prevent AGC Error 996, publish invitation tests, monitor review status & share QR codes.`
- **Category**: `Developer Tools`
- **Language**: `English`, `Chinese (Simplified)`
- **Homepage URL**: `https://lifecoder1988.github.io/agc-pilot/`
- **Support URL**: `https://github.com/lifecoder1988/agc-pilot/issues`
- **Privacy Policy URL**: `https://lifecoder1988.github.io/agc-pilot/privacy.html`

### Detailed Description (English)
```text
AGC Pilot is a local-first Chrome extension built for HarmonyOS developers publishing and managing apps on Huawei AppGallery Connect (AGC).

KEY FEATURES
• Offline .app / .hap Preflight & Error 996 Guard
  Drag and drop any HarmonyOS .app or .hap package to inspect pack.info and module.json locally in your browser, compute SHA-256, and catch mismatched inner .hap filenames (such as entry-default-signed.hap vs entry-default.hap) before uploading — eliminating Huawei AGC Error 996.

• One-Click 8-Step Invitation Test Publishing
  Automates the complete HarmonyOS invitation test workflow via Huawei's official Publishing API v2: OAuth2 token exchange, OBS upload URL request, binary upload, package binding, async parse polling, 30-character test note validation, device & test-group binding, and review submission.

• Background Review Monitor & Offline QR Share
  Tracks submitted versions via chrome.alarms, sends a Chrome desktop notification the moment your test version is approved, and generates an offline SVG QR code for the invitation link so teammates can scan and install on HarmonyOS phones right away.

• Batch Tester Management
  Paste multiple phone numbers (e.g. 86-13800138000) or emails to add testers to an AGC test user group in one click.

• AGC Console Helper Badge
  Automatically detects App ID, Test Group ID, and Version ID when you browse Huawei AGC Console so you can sync IDs into your profile without manual copy-pasting.

• Privacy-First & Open Source (MIT)
  All API credentials and app profiles remain strictly in Chrome's local storage on your device and communicate directly with official Huawei AGC endpoints. Zero analytics, zero tracking, zero third-party backend.

Note: AGC Pilot is an independent open-source developer tool and is not affiliated with Huawei Technologies Co., Ltd.
```

---

## Store Listing (Simplified Chinese — `zh_CN`)
- **Name**: `AGC Pilot — 鸿蒙发版助手`
- **Short Description** (56 chars):
  `鸿蒙 .app 离线体检防 996 报错，一键发布 AGC 邀请测试、监控审核状态、批量加测试成员与生成尝鲜二维码。`

### Detailed Description (`zh_CN`)
```text
AGC Pilot（鸿蒙发版助手）是一款本地优先的 Chrome 浏览器扩展，专为鸿蒙（HarmonyOS）开发者在华为 AppGallery Connect（AGC）上发布与管理邀请测试应用而设计。

核心能力：
• 离线 .app / .hap 预检与 996 报错防踩坑
  拖入安装包即可在浏览器本地解析 pack.info / module.json 并计算 SHA-256，在上传前自动校验内部 .hap 文件名是否与 pack.info 一致，提前拦截华为 AGC 常见的 996 解析失败错误。

• 一键 8 步发布 AGC 邀请测试
  直接调用华为官方 Publishing API v2，自动完成 OAuth2 鉴权、OBS 上传、包体绑定、轮询解析、30 字说明校验、设备与测试组绑定及提交审核。

• 审核进度监控与离线二维码分享
  通过 chrome.alarms 后台定时轮询审核状态，审核通过立即弹出桌面通知，并离线生成尝鲜邀请链接二维码，手机扫码即可安装。

• 批量测试成员管理与 AGC 控制台辅助条
  支持批量导入手机号/邮箱加入测试用户组；在华为 AGC 控制台页面自动识别 App ID / 测试组 ID / 版本 ID，一键同步到本地配置。

• 隐私优先、完全开源（MIT）
  所有 API 凭证仅保存在本机 chrome.storage.local，仅直连华为官方 AGC 接口，无任何第三方服务器与埋点统计。
```

---

## Privacy Practices & Reviewer Justifications

### Single Purpose Description
`Inspect HarmonyOS .app/.hap packages locally and automate HarmonyOS invitation test publishing, review status monitoring, and tester management on Huawei AppGallery Connect (AGC).`

### Permission Justifications
- **`storage`**: Persists user-configured HarmonyOS app profiles, AGC API credentials, UI preferences, and tracked release records locally in `chrome.storage.local`.
- **`alarms`**: Runs periodic background status checks (user-configurable interval) to poll Huawei AGC review progress for tracked invitation test versions.
- **`notifications`**: Displays a local Chrome desktop notification when a tracked HarmonyOS invitation test version transitions to approved (`releaseState = 0`).
- **`sidePanel`**: Opens the AGC Pilot Workbench inside Chrome's Side Panel alongside Huawei AGC Console tabs for a side-by-side release workflow.
- **`activeTab`**: Detects whether the active tab is a Huawei AGC Console page when the user clicks the extension popup so they can quickly capture or open the console.
- **`host_permissions`** (`https://connect-api.cloud.huawei.com/*`, `https://*.myhuaweicloud.cn/*`, `https://*.myhuaweicloud.com/*`, `https://developer.huawei.com/*`, `https://*.developer.huawei.com/*`): Required to call Huawei AGC Publishing API v2, upload `.app` binaries to Huawei OBS signed URLs returned by AGC, and inject the lightweight read-only AGC Console helper badge that extracts visible App/Group/Version IDs.
- **Remote Code**: `No, I am not using Remote code` — all JavaScript/CSS/HTML is bundled directly inside the extension package at build time.
- **Data Usage Certifications**:
  - Does NOT collect or transmit any user data to developer or third-party servers.
  - All three Limited Use certifications checked (`do not sell`, `do not use for unrelated purposes`, `do not use for creditworthiness/lending`).
