import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_HAMSTERBASE_ENDPOINT,
  buildHamsterBaseInboxUrl,
  buildMhtmlFilename,
  formatAuthorizationHeader,
  getHamsterBaseInboxDocsUrl,
  getHamsterBaseWebsiteUrl,
  getSnapshotEndpointPermissionOrigin,
  isSnapshotFeatureSupported,
  normalizeSnapshotEndpoint,
  buildSnapshotPermissions,
  testHamsterBaseConnection,
  uploadSnapshotToEndpoint,
  getSnapshotAccounts,
  getDefaultSnapshotAccountId,
  addSnapshotAccount,
  updateSnapshotAccount,
  deleteSnapshotAccount,
  setDefaultSnapshotAccountId,
  SnapshotStorageLike,
  SnapshotAccount,
} from '../index';

function createMemoryStorage(): SnapshotStorageLike {
  const map = new Map<string, any>();
  return {
    get<T = any>(key: string, defaultValue?: T): T {
      return map.has(key) ? map.get(key) : (defaultValue as T);
    },
    async set(key: string, value: any) {
      map.set(key, value);
    },
    async delete(key: string) {
      map.delete(key);
    },
  };
}

describe('snapshot utils', () => {
  it('normalizes endpoints and builds HamsterBase inbox URLs', () => {
    expect(normalizeSnapshotEndpoint('127.0.0.1:38412/inbox')).toBe(DEFAULT_HAMSTERBASE_ENDPOINT);
    expect(normalizeSnapshotEndpoint('', DEFAULT_HAMSTERBASE_ENDPOINT)).toBe(
      DEFAULT_HAMSTERBASE_ENDPOINT
    );
    expect(() => normalizeSnapshotEndpoint('ftp://example.com/inbox')).toThrow();

    expect(buildHamsterBaseInboxUrl(DEFAULT_HAMSTERBASE_ENDPOINT)).toBe(
      DEFAULT_HAMSTERBASE_ENDPOINT
    );
    expect(buildHamsterBaseInboxUrl(DEFAULT_HAMSTERBASE_ENDPOINT, 'work')).toBe(
      'http://127.0.0.1:38412/inbox?library=work'
    );
  });

  it('derives permission origins and optional permissions correctly', () => {
    expect(getSnapshotEndpointPermissionOrigin('http://127.0.0.1:38412/inbox')).toBe(
      'http://127.0.0.1:38412/*'
    );
    expect(getSnapshotEndpointPermissionOrigin('https://archive.example.com/api/upload')).toBe(
      'https://archive.example.com/*'
    );

    expect(buildSnapshotPermissions('hamsterbase')).toEqual({
      permissions: ['pageCapture'],
      origins: ['http://127.0.0.1:38412/*'],
    });
    expect(buildSnapshotPermissions('local_download')).toEqual({
      permissions: ['pageCapture'],
    });
    expect(buildSnapshotPermissions('custom_api', 'https://api.example.com/v1/inbox')).toEqual({
      permissions: ['pageCapture'],
      origins: ['https://api.example.com/*'],
    });
  });

  it('formats Authorization headers cleanly', () => {
    expect(formatAuthorizationHeader('abc123', 'bearer')).toBe('Bearer abc123');
    expect(formatAuthorizationHeader('Bearer abc123', 'bearer')).toBe('Bearer abc123');
    expect(formatAuthorizationHeader('Basic dXNlcjpwYXNz', 'auto')).toBe('Basic dXNlcjpwYXNz');
    expect(formatAuthorizationHeader('raw-secret', 'auto')).toBe('Bearer raw-secret');
    expect(formatAuthorizationHeader('   ', 'bearer')).toBeUndefined();
  });

  it('builds safe .mhtml filenames and localized HamsterBase URLs', () => {
    expect(buildMhtmlFilename('Hello: World / Test?')).toBe('Hello World Test.mhtml');
    expect(buildMhtmlFilename('article.mhtml')).toBe('article.mhtml');
    expect(buildMhtmlFilename('', 'https://mp.weixin.qq.com/s/123')).toBe('mp.weixin.qq.com.mhtml');

    expect(getHamsterBaseWebsiteUrl('zh-CN', 'ext_setup')).toBe(
      'https://hamsterbase.com/zh/?utm_source=web-clipper&utm_medium=ext_setup'
    );
    expect(getHamsterBaseWebsiteUrl('en-US', 'ext_service_card')).toBe(
      'https://hamsterbase.com/?utm_source=web-clipper&utm_medium=ext_service_card'
    );
    expect(getHamsterBaseInboxDocsUrl('zh-CN')).toBe(
      'https://hamsterbase.com/next/zh/docs/inbox-api/'
    );
    expect(getHamsterBaseInboxDocsUrl('en-US')).toBe(
      'https://hamsterbase.com/next/docs/inbox-api/'
    );
  });

  it('hides snapshot feature on Firefox moz-extension origins', () => {
    expect(isSnapshotFeatureSupported('moz-extension://1234-5678/')).toBe(false);
    expect(isSnapshotFeatureSupported('chrome-extension://mhfbofiokmppgdliakminbgdgcmbhbac/')).toBe(
      true
    );
  });
});

describe('snapshot storage', () => {
  it('supports adding, updating, default selection, and deleting snapshot accounts', async () => {
    const storage = createMemoryStorage();
    expect(getSnapshotAccounts(storage)).toEqual([]);
    expect(getDefaultSnapshotAccountId(storage)).toBeUndefined();

    const first: SnapshotAccount = {
      id: 'hb-1',
      type: 'hamsterbase',
      name: 'HamsterBase',
      endpoint: DEFAULT_HAMSTERBASE_ENDPOINT,
      token: 'secret-token',
    };
    await addSnapshotAccount(first, storage);
    expect(getSnapshotAccounts(storage)).toEqual([first]);
    expect(getDefaultSnapshotAccountId(storage)).toBe('hb-1');

    const second: SnapshotAccount = {
      id: 'local-1',
      type: 'local_download',
      name: 'Local Download',
    };
    await addSnapshotAccount(second, storage);
    expect(getSnapshotAccounts(storage)).toHaveLength(2);
    expect(getDefaultSnapshotAccountId(storage)).toBe('hb-1');

    await setDefaultSnapshotAccountId('local-1', storage);
    expect(getDefaultSnapshotAccountId(storage)).toBe('local-1');

    await updateSnapshotAccount({ ...first, name: 'HamsterBase Work', libraryScope: 'work' }, storage);
    expect(getSnapshotAccounts(storage)[0].name).toBe('HamsterBase Work');
    expect(getSnapshotAccounts(storage)[0].libraryScope).toBe('work');

    await deleteSnapshotAccount('local-1', storage);
    expect(getSnapshotAccounts(storage)).toHaveLength(1);
    expect(getDefaultSnapshotAccountId(storage)).toBe('hb-1');

    await deleteSnapshotAccount('hb-1', storage);
    expect(getSnapshotAccounts(storage)).toEqual([]);
    expect(getDefaultSnapshotAccountId(storage)).toBeUndefined();
  });
});

describe('snapshot HTTP client', () => {
  it('maps HEAD testHamsterBaseConnection status codes accurately', async () => {
    const okFetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const okRes = await testHamsterBaseConnection(
      DEFAULT_HAMSTERBASE_ENDPOINT,
      'tok123',
      'personal',
      okFetch as any
    );
    expect(okRes).toEqual({ ok: true });
    expect(okFetch).toHaveBeenCalledWith('http://127.0.0.1:38412/inbox?library=personal', {
      method: 'HEAD',
      headers: { Authorization: 'Bearer tok123' },
    });

    const unauthFetch = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    expect(
      await testHamsterBaseConnection(DEFAULT_HAMSTERBASE_ENDPOINT, 'bad', undefined, unauthFetch as any)
    ).toEqual({ ok: false, code: 'unauthorized', status: 401 });

    const noLibFetch = vi.fn().mockResolvedValue(new Response(null, { status: 409 }));
    expect(
      await testHamsterBaseConnection(DEFAULT_HAMSTERBASE_ENDPOINT, 'tok', undefined, noLibFetch as any)
    ).toEqual({ ok: false, code: 'no_open_library', status: 409 });

    const netErrFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const netRes = await testHamsterBaseConnection(
      DEFAULT_HAMSTERBASE_ENDPOINT,
      'tok',
      undefined,
      netErrFetch as any
    );
    expect(netRes.ok).toBe(false);
    if (!netRes.ok) {
      expect(netRes.code).toBe('network_error');
    }
  });

  it('uploads MHTML via multipart/form-data and handles imported, duplicate, and network errors', async () => {
    const account: SnapshotAccount = {
      id: 'hb-1',
      type: 'hamsterbase',
      name: 'HamsterBase',
      endpoint: DEFAULT_HAMSTERBASE_ENDPOINT,
      token: 'tok-xyz',
    };
    const blob = new Blob(['MIME-Version: 1.0\r\n'], { type: 'multipart/related' });

    const importFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, status: 'imported', id: 'doc-1' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    );
    const importRes = await uploadSnapshotToEndpoint({
      account,
      blob,
      filename: 'test.mhtml',
      pageUrl: 'https://example.com/post',
      fetchImpl: importFetch as any,
    });
    expect(importRes).toEqual({ ok: true, status: 'imported', id: 'doc-1' });
    const [url, init] = importFetch.mock.calls[0];
    expect(url).toBe(DEFAULT_HAMSTERBASE_ENDPOINT);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer tok-xyz' });
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get('url')).toBe('https://example.com/post');

    const dupFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, status: 'duplicate', id: 'doc-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const dupRes = await uploadSnapshotToEndpoint({
      account,
      blob,
      filename: 'test.mhtml',
      fetchImpl: dupFetch as any,
    });
    expect(dupRes).toEqual({ ok: true, status: 'duplicate', id: 'doc-1' });

    const offlineFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const offlineRes = await uploadSnapshotToEndpoint({
      account,
      blob,
      filename: 'test.mhtml',
      fetchImpl: offlineFetch as any,
    });
    expect(offlineRes.ok).toBe(false);
    if (!offlineRes.ok) {
      expect(offlineRes.isNetworkError).toBe(true);
      expect(offlineRes.code).toBe('network_error');
    }
  });
});
