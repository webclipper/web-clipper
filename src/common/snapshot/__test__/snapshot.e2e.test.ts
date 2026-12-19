import http from 'node:http';
import crypto from 'node:crypto';
import { AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  SnapshotAccount,
  testHamsterBaseConnection,
  uploadSnapshotToEndpoint,
} from '../index';
import { trackEvent, AnalyticsStorageLike } from '@/common/analytics';
import { ANALYTICS_ENABLED_STORAGE_KEY } from '@/service/common/preference';

interface ReceivedUpload {
  path: string;
  libraryScope: string | null;
  authorization: string | undefined;
  fileFieldName: string;
  fileName: string;
  fileContent: string;
  pageUrl: string | null;
  sha256: string;
}

interface ReceivedAnalytics {
  type: string;
  payload: Record<string, any>;
}

const VALID_TOKEN = 'hb-e2e-secret-token-123456';

async function readBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

describe('snapshot & analytics local HTTP E2E', () => {
  let server: http.Server;
  let baseUrl: string;
  let openLibrary = 'personal';
  const importedHashes = new Set<string>();
  const receivedUploads: ReceivedUpload[] = [];
  const receivedAnalytics: ReceivedAnalytics[] = [];

  beforeAll(async () => {
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const method = (req.method || 'GET').toUpperCase();

      res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
      res.setHeader('Access-Control-Allow-Methods', 'HEAD, POST, PUT, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Filename, X-Library-Scope'
      );
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }

      if (method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }

      // 模拟 Umami /api/send
      if (url.pathname === '/api/send' && method === 'POST') {
        const body = await readBody(req);
        const parsed = JSON.parse(body.toString('utf8'));
        receivedAnalytics.push(parsed);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      // 模拟自定义 HTTP API（支持自定义 fileFieldName 与 Basic 鉴权）
      if (url.pathname === '/custom-upload' && method === 'POST') {
        const body = await readBody(req);
        const contentType = req.headers['content-type'] || '';
        const formData = await new Response(new Uint8Array(body), {
          headers: { 'content-type': contentType },
        }).formData();

        let matchedField = '';
        let uploadedFile: File | undefined;
        formData.forEach((value, key) => {
          if (!uploadedFile && value instanceof File) {
            matchedField = key;
            uploadedFile = value;
          }
        });
        if (!uploadedFile) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Missing file' }));
          return;
        }
        const text = await uploadedFile.text();
        const sha256 = crypto.createHash('sha256').update(text).digest('hex');
        receivedUploads.push({
          path: url.pathname,
          libraryScope: null,
          authorization: req.headers.authorization,
          fileFieldName: matchedField,
          fileName: uploadedFile.name,
          fileContent: text,
          pageUrl: typeof formData.get('url') === 'string' ? (formData.get('url') as string) : null,
          sha256,
        });
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, id: 'custom-1' }));
        return;
      }

      // 模拟 HamsterBase 本地收件箱 (/inbox)
      if (url.pathname === '/inbox') {
        const auth = req.headers.authorization;
        if (auth !== `Bearer ${VALID_TOKEN}`) {
          res.statusCode = 401;
          res.setHeader('Content-Type', 'application/json');
          res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Unauthorized' }));
          return;
        }

        const scope = url.searchParams.get('library');
        if (!openLibrary) {
          res.statusCode = 409;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            method === 'HEAD' ? undefined : JSON.stringify({ error: 'No library is currently open' })
          );
          return;
        }
        if (scope && scope !== openLibrary) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            method === 'HEAD' ? undefined : JSON.stringify({ error: 'Target library is not open' })
          );
          return;
        }

        if (method === 'HEAD') {
          res.statusCode = 200;
          res.end();
          return;
        }

        if (method === 'POST') {
          const body = await readBody(req);
          const contentType = req.headers['content-type'] || '';
          const formData = await new Response(new Uint8Array(body), {
            headers: { 'content-type': contentType },
          }).formData();

          const file = formData.get('file');
          if (!(file instanceof File)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Missing file field' }));
            return;
          }

          const text = await file.text();
          const sha256 = crypto.createHash('sha256').update(text).digest('hex');
          const isDuplicate = importedHashes.has(sha256);
          importedHashes.add(sha256);

          receivedUploads.push({
            path: url.pathname,
            libraryScope: scope,
            authorization: auth,
            fileFieldName: 'file',
            fileName: file.name,
            fileContent: text,
            pageUrl:
              typeof formData.get('url') === 'string' ? (formData.get('url') as string) : null,
            sha256,
          });

          res.statusCode = isDuplicate ? 200 : 201;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              ok: true,
              status: isDuplicate ? 'duplicate' : 'imported',
              id: `doc-${sha256.slice(0, 8)}`,
            })
          );
          return;
        }
      }

      res.statusCode = 404;
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('verifies HamsterBase HEAD connection against real local HTTP server', async () => {
    const inboxUrl = `${baseUrl}/inbox`;

    expect(await testHamsterBaseConnection(inboxUrl, VALID_TOKEN, 'personal')).toEqual({
      ok: true,
    });
    expect(await testHamsterBaseConnection(inboxUrl, 'wrong-token')).toEqual({
      ok: false,
      code: 'unauthorized',
      status: 401,
    });
    expect(await testHamsterBaseConnection(inboxUrl, VALID_TOKEN, 'closed-lib')).toEqual({
      ok: false,
      code: 'library_not_open',
      status: 404,
    });

    openLibrary = '';
    expect(await testHamsterBaseConnection(inboxUrl, VALID_TOKEN)).toEqual({
      ok: false,
      code: 'no_open_library',
      status: 409,
    });
    openLibrary = 'personal';
  });

  it('uploads real MHTML multipart/form-data to local HTTP server and handles deduplication', async () => {
    const account: SnapshotAccount = {
      id: 'hb-e2e',
      type: 'hamsterbase',
      name: 'HamsterBase Local',
      endpoint: `${baseUrl}/inbox`,
      token: VALID_TOKEN,
      libraryScope: 'personal',
    };
    const mhtmlPayload = [
      'From: <Saved by Web Clipper E2E>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----E2EBOUNDARY"',
      '',
      '------E2EBOUNDARY',
      'Content-Type: text/html; charset="utf-8"',
      '',
      '<html><body><h1>Offline Snapshot E2E</h1><p>Image preserved.</p></body></html>',
      '------E2EBOUNDARY--',
    ].join('\r\n');
    const blob = new Blob([mhtmlPayload], { type: 'multipart/related' });

    const first = await uploadSnapshotToEndpoint({
      account,
      blob,
      filename: 'Offline Snapshot E2E.mhtml',
      pageUrl: 'https://mp.weixin.qq.com/s/test-article',
    });
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.status).toBe('imported');
    }

    const received = receivedUploads[receivedUploads.length - 1];
    expect(received.path).toBe('/inbox');
    expect(received.libraryScope).toBe('personal');
    expect(received.authorization).toBe(`Bearer ${VALID_TOKEN}`);
    expect(received.fileFieldName).toBe('file');
    expect(received.fileName).toBe('Offline Snapshot E2E.mhtml');
    expect(received.pageUrl).toBe('https://mp.weixin.qq.com/s/test-article');
    expect(received.fileContent).toBe(mhtmlPayload);

    // 相同内容二次上传应命中去重返回 duplicate
    const second = await uploadSnapshotToEndpoint({
      account,
      blob,
      filename: 'Offline Snapshot E2E.mhtml',
      pageUrl: 'https://mp.weixin.qq.com/s/test-article',
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.status).toBe('duplicate');
    }
  });

  it('uploads to custom HTTP API with custom fileFieldName and Basic auth', async () => {
    const customAccount: SnapshotAccount = {
      id: 'custom-e2e',
      type: 'custom_api',
      name: 'Self-Hosted Archive',
      endpoint: `${baseUrl}/custom-upload`,
      token: 'Basic dXNlcjpwYXNz',
      fileFieldName: 'snapshot_file',
    };
    const mhtml = 'MIME-Version: 1.0\r\n<html><body>Custom API</body></html>';
    const res = await uploadSnapshotToEndpoint({
      account: customAccount,
      blob: new Blob([mhtml], { type: 'multipart/related' }),
      filename: 'custom.mhtml',
      pageUrl: 'https://example.com/custom',
    });
    expect(res).toEqual({ ok: true, status: 'uploaded', id: 'custom-1' });

    const received = receivedUploads[receivedUploads.length - 1];
    expect(received.path).toBe('/custom-upload');
    expect(received.authorization).toBe('Basic dXNlcjpwYXNz');
    expect(received.fileFieldName).toBe('snapshot_file');
    expect(received.fileContent).toBe(mhtml);
  });

  it('sends Umami analytics events to local HTTP server and stops completely when disabled', async () => {
    let enabledSetting = 'on';
    const storage: AnalyticsStorageLike = {
      get<T = any>(key: string, defaultValue?: T): T {
        if (key === ANALYTICS_ENABLED_STORAGE_KEY) {
          return enabledSetting as unknown as T;
        }
        return defaultValue as T;
      },
    };

    const sent = await trackEvent(
      'snapshot_save',
      { snapshot_type: 'hamsterbase', result: 'imported' },
      {
        endpoint: `${baseUrl}/api/send`,
        websiteId: 'test-website-id-0001',
        route: '/snapshot?secret=should-strip',
        language: 'zh-CN',
        screenSize: '1440x900',
        storage,
        respectDoNotTrack: false,
      }
    );
    expect(sent).toBe(true);
    expect(receivedAnalytics).toHaveLength(1);
    expect(receivedAnalytics[0]).toMatchObject({
      type: 'event',
      payload: {
        website: 'test-website-id-0001',
        hostname: 'web-clipper.extension',
        url: '/snapshot',
        name: 'snapshot_save',
        language: 'zh-CN',
        screen: '1440x900',
        tag: 'extension',
        data: {
          snapshot_type: 'hamsterbase',
          result: 'imported',
        },
      },
    });
    // 确认未泄露查询参数
    expect(JSON.stringify(receivedAnalytics[0])).not.toContain('should-strip');

    // 用户在设置中关闭埋点后，不应再发出任何请求
    enabledSetting = 'off';
    const skipped = await trackEvent(
      'tab_switch',
      { to: 'snapshot' },
      {
        endpoint: `${baseUrl}/api/send`,
        websiteId: 'test-website-id-0001',
        route: '/snapshot',
        storage,
        respectDoNotTrack: false,
      }
    );
    expect(skipped).toBe(false);
    expect(receivedAnalytics).toHaveLength(1);
  });
});
