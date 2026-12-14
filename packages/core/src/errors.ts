export const MAX_TEST_DESC_LEN = 30;
export const DEFAULT_TEST_DESC = 'HarmonyOS invitation test';
export const DEFAULT_API_BASE = 'https://connect-api.cloud.huawei.com';

export interface DecodedErrorHint {
  code: string;
  titleEn: string;
  titleZh: string;
  hintEn: string;
  hintZh: string;
}

export class AgcApiError extends Error {
  public readonly statusCode?: number;
  public readonly retCode?: number | string;
  public readonly hint?: DecodedErrorHint;

  constructor(
    message: string,
    opts?: { statusCode?: number; retCode?: number | string; hint?: DecodedErrorHint }
  ) {
    super(message);
    this.name = 'AgcApiError';
    this.statusCode = opts?.statusCode;
    this.retCode = opts?.retCode;
    this.hint = opts?.hint ?? decodeAgcError(message, opts?.statusCode, opts?.retCode);
  }
}

export function normalizeTestDesc(input?: string): string {
  const cleaned = (input ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return DEFAULT_TEST_DESC.slice(0, MAX_TEST_DESC_LEN);
  }
  return cleaned.slice(0, MAX_TEST_DESC_LEN);
}

export function decodeAgcError(
  message: string,
  statusCode?: number,
  retCode?: number | string
): DecodedErrorHint | undefined {
  const hay = `${message} ${retCode ?? ''}`.toLowerCase();

  if (statusCode === 403 || hay.includes('client token authorization fail')) {
    return {
      code: '403',
      titleEn: 'API Client Permission Mismatch (403)',
      titleZh: 'API 客户端凭证级别不足（403）',
      hintEn:
        'Publishing API requires a Developer-level (Team-level) API Client with Administrator role — NOT a Project-level API Client. Create one under Developer Console → Credentials → Developer-level Credentials → API Client.',
      hintZh:
        'Publishing API 必须使用「开发者级 / 团队级」API 客户端凭证（角色选「管理员」），不能用「项目级凭证」。请前往华为开发者后台 → 开发者管理 → 凭证 → 开发者级凭证 → API客户端凭证 重新创建。',
    };
  }

  if (String(retCode) === '996' || hay.includes('successstatus=2') || hay.includes(' 996')) {
    return {
      code: '996',
      titleEn: 'AGC Package Parse Failure (996 / successStatus=2)',
      titleZh: 'AGC 软件包解析失败（错误码 996）',
      hintEn:
        'Verify that the inner .hap filename inside your .app matches pack.info packages[].name (e.g., entry-default.hap, not entry-default-signed.hap) and that the outer .app is signed with a Release certificate & Release profile.',
      hintZh:
        '请检查 .app 压缩包内的 .hap 文件名是否与 pack.info 中 packages[].name 完全一致（例如应为 entry-default.hap 而非 entry-default-signed.hap），且外层 .app 已使用发布证书与发布 Profile 签名。',
    };
  }

  if (
    String(retCode) === '204144692' ||
    hay.includes('version multidevice info is empty')
  ) {
    return {
      code: '204144692',
      titleEn: 'First-Time App Listing Metadata Missing (204144692)',
      titleZh: '新应用首次发版缺少多设备基础信息（204144692）',
      hintEn:
        'For a brand-new AGC app, open AGC Console once to save App Information (216x216 icons for Phone/Tablet, category, tags), Privacy Policy, and Contact SMS verification. Subsequent CI/extension releases inherit them automatically.',
      hintZh:
        '新建的 AGC 应用首次提交邀请测试前，需在 AGC 网页补全一次「应用信息」（手机/平板 216×216 图标、分类、标签）、隐私声明和联系人短信验证；之后每次发版都会自动沿用。',
    };
  }

  if (String(retCode) === '203489281' || hay.includes('invalid enum value')) {
    return {
      code: '203489281',
      titleEn: 'Invalid AGC Release Endpoint or Enum (203489281)',
      titleZh: 'AGC 发布接口参数枚举错误（203489281）',
      hintEn:
        'HarmonyOS invitation testing packages must be registered via POST /api/publish/v2/test/version/pkg instead of PUT /api/publish/v2/app-file-info.',
      hintZh:
        '鸿蒙测试版本软件包需通过 POST /api/publish/v2/test/version/pkg 注册，而非 /api/publish/v2/app-file-info。',
    };
  }

  if (hay.includes('versioncode') || hay.includes('already exist')) {
    return {
      code: 'VERSION_CONFLICT',
      titleEn: 'Version Code Must Strictly Increase',
      titleZh: 'versionCode 必须严格递增',
      hintEn:
        'Bump versionCode and versionName in AppScope/app.json5 before rebuilding and uploading a new .app package.',
      hintZh:
        '请在 AppScope/app.json5 中递增 versionCode 与 versionName 后重新打包上传。',
    };
  }

  return undefined;
}

export function describeReleaseState(state?: number, locale: 'en' | 'zh_CN' = 'en'): string {
  const map: Record<number, { en: string; zh_CN: string }> = {
    0: { en: 'Approved / Live', zh_CN: '审核通过 / 测试中' },
    1: { en: 'Rejected', zh_CN: '审核未通过' },
    2: { en: 'Removed', zh_CN: '已下架' },
    3: { en: 'Pending Submission', zh_CN: '待提交' },
    4: { en: 'Under Review', zh_CN: '审核中' },
    5: { en: 'Updating', zh_CN: '更新中' },
    6: { en: 'Draft', zh_CN: '草稿' },
    7: { en: 'Ready to Submit', zh_CN: '准备提交' },
    8: { en: 'Pending Approval', zh_CN: '待审核' },
    9: { en: 'Pre-reviewing', zh_CN: '预审中' },
    11: { en: 'Revoked', zh_CN: '已撤销' },
  };
  if (state === undefined || state === null) {
    return locale === 'zh_CN' ? '未知状态' : 'Unknown';
  }
  const hit = map[state];
  if (!hit) {
    return locale === 'zh_CN' ? `状态 ${state}` : `State ${state}`;
  }
  return hit[locale];
}
