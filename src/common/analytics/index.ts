import Container from 'typedi';
import config from '@/config';
import { ISyncStorageService } from '@/service/common/storage';
import { ANALYTICS_ENABLED_STORAGE_KEY } from '@/service/common/preference';
import { AnalyticsEventName, AnalyticsEventPayload, AnalyticsEventValue, AnalyticsEventsMap } from './events';
import packageJson from '../../../package.json';

export * from './events';

const EXTENSION_ANALYTICS_HOSTNAME = 'web-clipper.extension';

export interface AnalyticsStorageLike {
  get<T = any>(key: string, defaultValue?: T): T;
}

export interface TrackEventOptions {
  endpoint?: string;
  websiteId?: string;
  route?: string;
  language?: string;
  screenSize?: string;
  storage?: AnalyticsStorageLike;
  fetchImpl?: typeof fetch;
  respectDoNotTrack?: boolean;
}

export function isDoNotTrackEnabled(): boolean {
  if (typeof navigator === 'undefined') {
    return false;
  }
  const dnt =
    navigator.doNotTrack ||
    (typeof window !== 'undefined' ? (window as any).doNotTrack : undefined);
  return dnt === '1' || dnt === 'yes';
}

export function parseAnalyticsPreferenceValue(raw: unknown): boolean {
  if (raw === false || raw === 'off' || raw === 'false' || raw === '0') {
    return false;
  }
  return true;
}

function getStorageSafe(override?: AnalyticsStorageLike): AnalyticsStorageLike | undefined {
  if (override) {
    return override;
  }
  try {
    return Container.get(ISyncStorageService);
  } catch {
    return undefined;
  }
}

export function isAnalyticsEnabled(
  storageOverride?: AnalyticsStorageLike,
  respectDoNotTrack = true
): boolean {
  if (respectDoNotTrack && isDoNotTrackEnabled()) {
    return false;
  }
  const storage = getStorageSafe(storageOverride);
  if (!storage) {
    return true;
  }
  return parseAnalyticsPreferenceValue(storage.get(ANALYTICS_ENABLED_STORAGE_KEY));
}

/**
 * 仅上报扩展内部去标识路由（绝不携带外部网页地址、查询参数或 hash 参数）。
 */
export function sanitizeInternalRoute(rawRoute?: string): string {
  const input = (
    rawRoute ??
    (typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '/')
  ).trim();
  const pathOnly = input.split('?')[0].split('#')[0] || '/';
  if (pathOnly === '/snapshot') return '/snapshot';
  if (pathOnly.startsWith('/preference/')) {
    const section = pathOnly.split('/')[2] || 'account';
    return `/preference/${section}`;
  }
  if (pathOnly.startsWith('/plugins/')) return '/plugins';
  if (pathOnly === '/editor') return '/editor';
  if (pathOnly === '/complete') return '/complete';
  if (pathOnly === '/auth') return '/auth';
  return '/';
}

function cleanEventData(
  data?: AnalyticsEventPayload
): Record<string, AnalyticsEventValue> | undefined {
  const cleaned: Record<string, AnalyticsEventValue> = {
    version: packageJson.version,
  };
  if (data) {
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) {
        cleaned[key] = value;
      }
    }
  }
  return cleaned;
}

/**
 * 通过 Umami /api/send 直连上报匿名功能使用事件：
 * - 遵循用户设置开关（默认开启，可在「基础设置」随时关闭）与浏览器 DNT 标志；
 * - 无 Cookie（credentials: 'omit'）、无 Referrer（referrerPolicy: 'no-referrer'）；
 * - 绝不上报外部网页 URL、网页标题、剪藏正文、截图/快照内容或任何凭据。
 */
export async function trackEvent<K extends AnalyticsEventName>(
  name: K,
  data?: AnalyticsEventsMap[K],
  options: TrackEventOptions = {}
): Promise<boolean> {
  const respectDnt = options.respectDoNotTrack ?? true;
  if (!isAnalyticsEnabled(options.storage, respectDnt)) {
    return false;
  }

  const endpoint = (options.endpoint ?? config.analyticsEndpoint ?? '').trim();
  const websiteId = (options.websiteId ?? config.analyticsWebsiteId ?? '').trim();
  if (!endpoint || !websiteId) {
    return false;
  }

  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return false;
  }

  const language =
    options.language ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US');
  const screenSize =
    options.screenSize ??
    (typeof window !== 'undefined' && window.screen
      ? `${window.screen.width}x${window.screen.height}`
      : '0x0');

  const payload = {
    type: 'event',
    payload: {
      website: websiteId,
      hostname: EXTENSION_ANALYTICS_HOSTNAME,
      url: sanitizeInternalRoute(options.route),
      name,
      language,
      screen: screenSize,
      tag: 'extension',
      data: cleanEventData(data),
    },
  };

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      keepalive: true,
      body: JSON.stringify(payload),
    });
    return response.ok;
  } catch {
    return false;
  }
}
