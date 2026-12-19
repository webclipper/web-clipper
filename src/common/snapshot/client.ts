import Container from 'typedi';
import { IPermissionsService, Permissions } from '@/service/common/permissions';
import { IContentScriptService } from '@/service/common/contentScript';
import {
  SnapshotAccount,
  SnapshotAccountType,
  SnapshotConnectionTestResult,
  SnapshotUploadResult,
} from './types';
import {
  DEFAULT_CUSTOM_API_FILE_FIELD,
  DEFAULT_HAMSTERBASE_ENDPOINT,
  buildHamsterBaseInboxUrl,
  formatAuthorizationHeader,
  getSnapshotEndpointPermissionOrigin,
  normalizeSnapshotEndpoint,
} from './utils';

export function buildSnapshotPermissions(
  type: SnapshotAccountType,
  endpoint?: string
): Permissions {
  const permissions: string[] = ['pageCapture'];
  const origins: string[] = [];

  if (type === 'hamsterbase') {
    const origin = getSnapshotEndpointPermissionOrigin(endpoint || DEFAULT_HAMSTERBASE_ENDPOINT);
    if (origin) {
      origins.push(origin);
    }
  } else if (type === 'custom_api') {
    const origin = getSnapshotEndpointPermissionOrigin(endpoint);
    if (origin) {
      origins.push(origin);
    }
  }

  return origins.length > 0 ? { permissions, origins } : { permissions };
}

/**
 * 在用户点击手势的同步回调中第一时间申请可选权限（pageCapture + 目标域名），
 * 避免对未启用快照功能的存量用户触发权限变更弹窗。
 */
export async function requestSnapshotPermissions(
  type: SnapshotAccountType,
  endpoint?: string
): Promise<boolean> {
  const permissionsService = Container.get(IPermissionsService);
  const request = buildSnapshotPermissions(type, endpoint);
  try {
    return await permissionsService.request(request);
  } catch {
    // 兼容不支持 pageCapture 可选权限的浏览器（如 Firefox）：若存在 origins 仍尝试单独申请 host 权限
    if (request.origins && request.origins.length > 0) {
      try {
        return await permissionsService.request({ origins: request.origins });
      } catch {
        return false;
      }
    }
    return false;
  }
}

export function isPageCaptureSupported(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.pageCapture?.saveAsMHTML === 'function';
}

function waitAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => setTimeout(resolve, 30));
    } else {
      setTimeout(resolve, 30);
    }
  });
}

/**
 * 抓取当前标签页的完整 MHTML 快照（含全部图片与样式）。
 * 抓取前暂时隐藏剪藏侧边栏 iframe，避免全屏遮罩层被一并写入快照 DOM。
 */
export async function captureTabAsMhtml(tabId: number): Promise<Blob> {
  if (!isPageCaptureSupported()) {
    throw new Error('PAGE_CAPTURE_UNSUPPORTED');
  }

  const contentScriptService = Container.get(IContentScriptService);
  let hidden = false;
  try {
    await contentScriptService.hide();
    hidden = true;
    await waitAnimationFrame();
  } catch {
    // 忽略隐藏失败，继续尝试抓取
  }

  try {
    return await new Promise<Blob>((resolve, reject) => {
      chrome.pageCapture.saveAsMHTML({ tabId }, (mhtmlData) => {
        const lastError = chrome.runtime?.lastError;
        if (lastError) {
          reject(new Error(lastError.message || 'Failed to capture page as MHTML'));
          return;
        }
        if (!mhtmlData || mhtmlData.size === 0) {
          reject(new Error('Captured MHTML snapshot is empty'));
          return;
        }
        resolve(mhtmlData);
      });
    });
  } finally {
    if (hidden) {
      try {
        await contentScriptService.show();
      } catch {
        // 忽略恢复显示异常
      }
    }
  }
}

/**
 * 通过 HEAD 请求验证 HamsterBase 本地收件箱连通性与访问令牌。
 */
export async function testHamsterBaseConnection(
  endpoint: string,
  token: string,
  libraryScope?: string,
  fetchImpl: typeof fetch = fetch
): Promise<SnapshotConnectionTestResult> {
  const url = buildHamsterBaseInboxUrl(endpoint, libraryScope);
  const authHeader = formatAuthorizationHeader(token, 'bearer');
  const headers: Record<string, string> = {};
  if (authHeader) {
    headers.Authorization = authHeader;
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'HEAD',
      headers,
    });
  } catch (error) {
    return {
      ok: false,
      code: 'network_error',
      message: error instanceof Error ? error.message : String(error),
    };
  }

  if (response.ok) {
    return { ok: true };
  }
  if (response.status === 401) {
    return { ok: false, code: 'unauthorized', status: 401 };
  }
  if (response.status === 404) {
    return { ok: false, code: 'library_not_open', status: 404 };
  }
  if (response.status === 409) {
    return { ok: false, code: 'no_open_library', status: 409 };
  }
  return {
    ok: false,
    code: 'http_error',
    status: response.status,
    message: response.statusText,
  };
}

/**
 * 将 MHTML 快照以 multipart/form-data 上传到 HamsterBase 本地收件箱或自定义 HTTP API。
 */
export async function uploadSnapshotToEndpoint(params: {
  account: SnapshotAccount;
  blob: Blob;
  filename: string;
  pageUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<SnapshotUploadResult> {
  const { account, blob, filename, pageUrl, fetchImpl = fetch } = params;

  const targetUrl =
    account.type === 'hamsterbase'
      ? buildHamsterBaseInboxUrl(account.endpoint, account.libraryScope)
      : normalizeSnapshotEndpoint(account.endpoint);

  const formData = new FormData();
  const fieldName =
    account.type === 'custom_api'
      ? (account.fileFieldName || DEFAULT_CUSTOM_API_FILE_FIELD).trim() ||
        DEFAULT_CUSTOM_API_FILE_FIELD
      : 'file';

  const file =
    typeof File !== 'undefined'
      ? new File([blob], filename, { type: 'multipart/related' })
      : blob;
  formData.append(fieldName, file, filename);

  if (pageUrl && /^https?:\/\//i.test(pageUrl)) {
    formData.append('url', pageUrl);
  }

  const headers: Record<string, string> = {};
  const authHeader = formatAuthorizationHeader(
    account.token,
    account.type === 'hamsterbase' ? 'bearer' : 'auto'
  );
  if (authHeader) {
    headers.Authorization = authHeader;
  }

  let response: Response;
  try {
    response = await fetchImpl(targetUrl, {
      method: 'POST',
      headers,
      body: formData,
    });
  } catch (error) {
    return {
      ok: false,
      code: 'network_error',
      isNetworkError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  let jsonBody: Record<string, any> | undefined;
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      jsonBody = await response.json();
    }
  } catch {
    // 忽略非 JSON 响应体
  }

  if (response.ok) {
    if (account.type === 'hamsterbase') {
      const status =
        response.status === 201 || jsonBody?.status === 'imported' ? 'imported' : 'duplicate';
      return {
        ok: true,
        status,
        id: typeof jsonBody?.id === 'string' ? jsonBody.id : undefined,
      };
    }
    return {
      ok: true,
      status: 'uploaded',
      id: typeof jsonBody?.id === 'string' ? jsonBody.id : undefined,
    };
  }

  const serverMessage =
    typeof jsonBody?.error === 'string' ? jsonBody.error : response.statusText || undefined;

  if (response.status === 401) {
    return { ok: false, code: 'unauthorized', status: 401, message: serverMessage };
  }
  if (response.status === 404) {
    return { ok: false, code: 'library_not_open', status: 404, message: serverMessage };
  }
  if (response.status === 409) {
    return { ok: false, code: 'no_open_library', status: 409, message: serverMessage };
  }
  if (response.status === 413) {
    return { ok: false, code: 'payload_too_large', status: 413, message: serverMessage };
  }
  if (response.status === 422) {
    return { ok: false, code: 'invalid_content', status: 422, message: serverMessage };
  }

  return {
    ok: false,
    code: 'http_error',
    status: response.status,
    message: serverMessage,
  };
}

/**
 * 触发浏览器下载本地 .mhtml 文件。
 */
export function downloadBlobAsFile(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 10000);
}
