# AGC Pilot Technical Specification

## 1. Purpose
AGC Pilot streamlines HarmonyOS NEXT / HarmonyOS app publishing and invitation testing management on Huawei AppGallery Connect (AGC) directly inside Google Chrome, removing repetitive console navigation and preventing common packaging/API pitfalls.

## 2. Core Verified AGC API Rules Encoded
1. **Developer-level API Client**: AGC Publishing API v2 requires a Developer-level (`开发者级凭证`) client with `Administrator` role. Project-level clients fail with `HTTP 403: client token authorization fail`.
2. **Error 996 Prevention**: Inside a HarmonyOS `.app` archive, each inner `.hap` filename must match `pack.info` `packages[].name` (e.g., `entry-default.hap`, not `entry-default-signed.hap`).
3. **HarmonyOS Test Package Endpoint**: HarmonyOS invitation tests bind packages via `POST /api/publish/v2/test/version/pkg?appId=...` with `{ distributeMode: 1, file: { fileName, objectId } }` (not legacy `PUT /api/publish/v2/app-file-info?releaseType=6`, which fails with `203489281`).
4. **30-Character Test Description Limit**: `openTestInfo.testDesc` is capped at 30 characters by AGC validation.
5. **First-Time Listing Guidance (`204144692`)**: New AGC apps require basic App Info, Privacy Policy, and Contact SMS verification saved once in AGC Console before API submission succeeds.

## 3. Chrome Web Store Compliance
- **Minimal Permissions**: `storage`, `alarms`, `notifications`, `sidePanel`, `activeTab`.
- **Host Permissions**: Scoped strictly to Huawei official domains (`connect-api.cloud.huawei.com`, `*.myhuaweicloud.cn`, `*.myhuaweicloud.com`, `developer.huawei.com`, `*.developer.huawei.com`).
- **Optional Localhost Bridge**: `http://127.0.0.1/*` and `http://localhost/*` are declared under `optional_host_permissions` and requested only when the user explicitly toggles on the local CLI/MCP bridge in Settings.
- **No Remote Code**: All scripts are bundled locally with `esbuild` (Manifest V3 compliant).
