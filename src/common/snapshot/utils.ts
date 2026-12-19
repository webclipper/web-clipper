import filenamify from 'filenamify';
import { SnapshotAccountType } from './types';

export const DEFAULT_HAMSTERBASE_ENDPOINT = 'http://127.0.0.1:38412/inbox';
export const DEFAULT_CUSTOM_API_FILE_FIELD = 'file';
export const SNAPSHOT_ACCOUNTS_STORAGE_KEY = 'snapshotAccounts';
export const DEFAULT_SNAPSHOT_ACCOUNT_ID_KEY = 'defaultSnapshotAccountId';
export const SNAPSHOT_TAB_SEEN_KEY = 'snapshotTabSeen';

export const HAMSTERBASE_ICON_PATH = 'icons/hamsterbase.png';

export function isChineseLocale(locale?: string): boolean {
  return Boolean(locale && locale.toLowerCase().startsWith('zh'));
}

export function getHamsterBaseWebsiteUrl(locale: string, medium: string): string {
  const base = isChineseLocale(locale) ? 'https://hamsterbase.com/zh/' : 'https://hamsterbase.com/';
  return `${base}?utm_source=web-clipper&utm_medium=${encodeURIComponent(medium)}`;
}

export function getHamsterBaseInboxDocsUrl(locale: string): string {
  return isChineseLocale(locale)
    ? 'https://hamsterbase.com/next/zh/docs/inbox-api/'
    : 'https://hamsterbase.com/next/docs/inbox-api/';
}

/**
 * 规整快照接口地址，仅允许 http:// 或 https:// 协议。
 */
export function normalizeSnapshotEndpoint(rawEndpoint?: string, fallback?: string): string {
  const trimmed = (rawEndpoint || '').trim() || (fallback || '').trim();
  if (!trimmed) {
    throw new Error('Endpoint URL is required');
  }
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) {
    throw new Error('Only HTTP or HTTPS endpoint URLs are supported');
  }
  const withScheme = hasScheme ? trimmed : `http://${trimmed}`;
  const url = new URL(withScheme);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP or HTTPS endpoint URLs are supported');
  }
  return url.href;
}

/**
 * 构造 HamsterBase 本地收件箱请求 URL，按需附加 library scope 查询参数。
 */
export function buildHamsterBaseInboxUrl(endpoint?: string, libraryScope?: string): string {
  const normalized = normalizeSnapshotEndpoint(endpoint, DEFAULT_HAMSTERBASE_ENDPOINT);
  const url = new URL(normalized);
  const scope = (libraryScope || '').trim();
  if (scope) {
    url.searchParams.set('library', scope);
  }
  return url.href;
}

/**
 * 根据接口地址计算浏览器可选 host 权限匹配模式（例如 http://127.0.0.1:38412/*）。
 */
export function getSnapshotEndpointPermissionOrigin(endpoint?: string): string | undefined {
  if (!endpoint || !endpoint.trim()) {
    return undefined;
  }
  try {
    const normalized = normalizeSnapshotEndpoint(endpoint);
    const url = new URL(normalized);
    return `${url.origin}/*`;
  } catch {
    return undefined;
  }
}

/**
 * 构造 Authorization 请求头。
 * - HamsterBase 固定使用 Bearer 令牌（若用户粘贴时已带 Bearer 前缀会自动去重）。
 * - 自定义 API 若包含显式 Scheme（Bearer/Basic/Token）则原样透传，否则默认按 Bearer 发送。
 */
export function formatAuthorizationHeader(
  rawToken?: string,
  mode: 'bearer' | 'auto' = 'bearer'
): string | undefined {
  const trimmed = (rawToken || '').trim();
  if (!trimmed) {
    return undefined;
  }
  if (mode === 'bearer') {
    const stripped = trimmed.replace(/^bearer\s+/i, '').trim();
    return stripped ? `Bearer ${stripped}` : undefined;
  }
  if (/^(?:bearer|basic|token)\s+\S/i.test(trimmed)) {
    return trimmed;
  }
  return `Bearer ${trimmed}`;
}

/**
 * 将网页标题规整为合法的 .mhtml 文件名。
 */
export function buildMhtmlFilename(title?: string, pageUrl?: string): string {
  let stem = (title || '').trim();
  if (!stem && pageUrl) {
    try {
      const parsed = new URL(pageUrl);
      stem = parsed.hostname;
    } catch {
      stem = '';
    }
  }
  stem = stem.replace(/\.(?:mhtml|mht|html|htm)$/i, '').trim();
  const safe = filenamify(stem, { replacement: ' ' }).replace(/\s+/g, ' ').trim();
  const truncated = Array.from(safe).slice(0, 100).join('').trim();
  const finalStem = truncated || `snapshot-${Date.now()}`;
  return `${finalStem}.mhtml`;
}

export function isValidSnapshotAccountType(value?: string | null): value is SnapshotAccountType {
  return value === 'hamsterbase' || value === 'custom_api' || value === 'local_download';
}

/**
 * 离线快照依赖 Chromium 的 pageCapture (MHTML) 能力；
 * Firefox (moz-extension://) 暂不支持该 API，直接隐藏离线快照入口避免用户白配置。
 */
export function isSnapshotFeatureSupported(runtimeUrl?: string): boolean {
  const url =
    runtimeUrl ??
    (typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function'
      ? chrome.runtime.getURL('')
      : '');
  return !url.startsWith('moz-extension://');
}
