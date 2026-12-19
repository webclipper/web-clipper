/**
 * 真机 Chromium 扩展端到端测试脚本：
 * 1. 本地启动 HTTP 服务（模拟 HamsterBase 本地收件箱 + 测试文章页 + Umami 埋点接收端）；
 * 2. 使用构建产物 dist/chrome 启动真实 Chromium 并加载扩展；
 * 3. 验证侧边栏双 Tab、后台快照账户 Deep Link、基础设置埋点开关持久化、更新后的隐私政策；
 * 4. 在真实 chrome-extension://<id> 源内发起跨域 HEAD / POST multipart/form-data 上传，
 *    验证本地 HTTP 服务真实收到完整的 .mhtml 快照数据与正确鉴权头。
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_CHROME = path.join(ROOT_DIR, 'dist/chrome');
const TEST_TOKEN = 'hb-browser-e2e-token-987654';

function findChromiumBinary() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cacheRoot = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const dirs = fs
      .readdirSync(cacheRoot)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const candidates = [
        path.join(
          cacheRoot,
          dir,
          'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
        ),
        path.join(
          cacheRoot,
          dir,
          'chrome-mac/Chromium.app/Contents/MacOS/Chromium'
        ),
        path.join(cacheRoot, dir, 'chrome-linux/chrome'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  throw new Error(
    '未找到可用的 Chromium / Chrome for Testing 可执行文件，可通过环境变量 CHROME_PATH 指定。'
  );
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

async function startLocalServer() {
  const receivedUploads = [];
  const receivedAnalytics = [];
  const importedHashes = new Set();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const method = (req.method || 'GET').toUpperCase();
    const origin = req.headers.origin;

    if (origin && /^(?:chrome-extension|moz-extension):\/\//i.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
    }
    console.log(`[Server] ${method} ${url.pathname} origin=${origin || '-'}`);

    if (method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'HEAD, POST, PUT, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Filename, X-Library-Scope'
      );
      res.statusCode = 204;
      res.end();
      return;
    }

    if (url.pathname === '/article' && method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        '<!doctype html><html><head><title>E2E Test Article</title></head><body><h1>E2E Test Article</h1><p>Snapshot content with embedded assets.</p></body></html>'
      );
      return;
    }

    if (url.pathname === '/api/send' && method === 'POST') {
      const body = await readBody(req);
      receivedAnalytics.push(JSON.parse(body.toString('utf8')));
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (url.pathname === '/inbox') {
      if (req.headers.authorization !== `Bearer ${TEST_TOKEN}`) {
        res.statusCode = 401;
        res.setHeader('Content-Type', 'application/json');
        res.end(method === 'HEAD' ? undefined : JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
      if (method === 'HEAD') {
        res.statusCode = 200;
        res.end();
        return;
      }
      if (method === 'POST') {
        const body = await readBody(req);
        const formData = await new Response(new Uint8Array(body), {
          headers: { 'content-type': req.headers['content-type'] || '' },
        }).formData();
        const file = formData.get('file');
        if (!(file instanceof File)) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: 'Missing file' }));
          return;
        }
        const content = await file.text();
        const sha256 = crypto.createHash('sha256').update(content).digest('hex');
        const duplicate = importedHashes.has(sha256);
        importedHashes.add(sha256);
        receivedUploads.push({
          origin,
          fileName: file.name,
          pageUrl: formData.get('url'),
          content,
          sha256,
        });
        res.statusCode = duplicate ? 200 : 201;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            ok: true,
            status: duplicate ? 'duplicate' : 'imported',
            id: `e2e-${sha256.slice(0, 8)}`,
          })
        );
        return;
      }
    }

    res.statusCode = 404;
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    receivedUploads,
    receivedAnalytics,
  };
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval failed'
      );
    }
    return res.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function waitFor(fn, timeoutMs = 15000, intervalMs = 200) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw lastError || new Error(`Timed out after ${timeoutMs}ms`);
}

async function main() {
  if (!fs.existsSync(path.join(DIST_CHROME, 'manifest.json'))) {
    throw new Error('dist/chrome/manifest.json 不存在，请先运行 webpack 构建。');
  }

  const chromeBin = findChromiumBinary();
  const { server, baseUrl, receivedUploads } = await startLocalServer();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-clipper-e2e-'));
  const debugPort = 9222 + Math.floor(Math.random() * 500);

  const chrome = spawn(
    chromeBin,
    [
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      `--disable-extensions-except=${DIST_CHROME}`,
      `--load-extension=${DIST_CHROME}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--use-mock-keychain',
      '--password-store=basic',
      '--no-proxy-server',
      '--disable-features=LocalNetworkAccessChecks',
      '--headless=new',
      `${baseUrl}/article`,
    ],
    { stdio: 'ignore' }
  );

  let cdp;
  try {
    // 1. 等待 Web Clipper 扩展 service worker 启动并提取真实 extensionId
    const swTarget = await waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const targets = await res.json();
      const candidates = targets.filter(
        (t) =>
          t.type === 'service_worker' &&
          typeof t.url === 'string' &&
          t.url.startsWith('chrome-extension://') &&
          t.url.includes('background.js')
      );
      for (const candidate of candidates) {
        const probe = new CDPClient(candidate.webSocketDebuggerUrl);
        try {
          await probe.connect();
          const name = await probe.eval('chrome.runtime.getManifest().name');
          if (name === 'Web Clipper') {
            return candidate;
          }
        } catch {
          // ignore built-in extensions
        } finally {
          probe.close();
        }
      }
      return null;
    });
    const extId = new URL(swTarget.url).hostname;
    console.log(`[E2E] Loaded Web Clipper extension ID: ${extId}`);

    // 2. 通过扩展 Service Worker 打开 Deep Link 页面，确保处于真实扩展上下文
    const deepLinkUrl = `chrome-extension://${extId}/tool.html#/preference/account?tab=snapshot&create=hamsterbase`;
    const swCdp = new CDPClient(swTarget.webSocketDebuggerUrl);
    await swCdp.connect();
    await swCdp.send('Runtime.enable');
    await swCdp.eval(`chrome.tabs.create({ url: ${JSON.stringify(deepLinkUrl)} })`);
    swCdp.close();

    const target = await waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const targets = await res.json();
      return targets.find(
        (t) =>
          t.type === 'page' &&
          typeof t.url === 'string' &&
          t.url.startsWith(`chrome-extension://${extId}/tool.html`)
      );
    });
    cdp = new CDPClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');

    // 验证 Deep Link 自动切到快照账户 Tab 并弹出 HamsterBase 配置框
    try {
      await waitFor(
        async () => {
          const state = await cdp.eval(`({
            text: document.body ? document.body.innerText : '',
            inputs: Array.from(document.querySelectorAll('input')).map(i => i.value),
            hash: location.hash,
          })`);
          return (
            state &&
            state.text.includes('HamsterBase') &&
            state.inputs.some((v) => v.includes('127.0.0.1:38412/inbox'))
          );
        },
        8000
      );
    } catch (err) {
      const debugState = await cdp.eval(`({
        href: location.href,
        htmlLen: document.body ? document.body.innerHTML.length : 0,
        text: document.body ? document.body.innerText.slice(0, 400) : '',
        inputs: Array.from(document.querySelectorAll('input')).map(i => i.value),
      })`);
      throw new Error(`${err.message} | debug=${JSON.stringify(debugState)}`);
    }
    console.log('[E2E] Verified Deep Link auto-opens HamsterBase snapshot modal');

    // 3. 在真实扩展页面内从 chrome-extension://<extId> 发起跨域 HEAD + POST multipart/form-data 到本地 HTTP 服务
    const uploadCheck = await cdp.eval(`(async () => {
      const headRes = await fetch(${JSON.stringify(`${baseUrl}/inbox`)}, {
        method: 'HEAD',
        headers: { Authorization: ${JSON.stringify(`Bearer ${TEST_TOKEN}`)} },
        signal: AbortSignal.timeout(5000),
      });
      if (!headRes.ok) throw new Error('HEAD failed: ' + headRes.status);

      const mhtml = [
        'From: <Saved by Web Clipper Real Browser E2E>',
        'MIME-Version: 1.0',
        'Content-Type: multipart/related; boundary="----BROWSERBOUNDARY"',
        '',
        '------BROWSERBOUNDARY',
        'Content-Type: text/html; charset="utf-8"',
        '',
        '<html><body><h1>Real Extension Origin Upload</h1></body></html>',
        '------BROWSERBOUNDARY--',
      ].join('\\r\\n');
      const form = new FormData();
      form.append('file', new File([new Blob([mhtml], { type: 'multipart/related' })], 'Browser E2E.mhtml', { type: 'multipart/related' }));
      form.append('url', ${JSON.stringify(`${baseUrl}/article`)});

      const postRes = await fetch(${JSON.stringify(`${baseUrl}/inbox`)}, {
        method: 'POST',
        headers: { Authorization: ${JSON.stringify(`Bearer ${TEST_TOKEN}`)} },
        body: form,
        signal: AbortSignal.timeout(5000),
      });
      const json = await postRes.json();
      return { headStatus: headRes.status, postStatus: postRes.status, json };
    })()`);

    if (uploadCheck.headStatus !== 200 || uploadCheck.postStatus !== 201 || !uploadCheck.json.ok) {
      throw new Error(`Unexpected upload response: ${JSON.stringify(uploadCheck)}`);
    }
    if (receivedUploads.length !== 1) {
      throw new Error(`Expected 1 upload on local HTTP server, got ${receivedUploads.length}`);
    }
    if (receivedUploads[0].origin !== `chrome-extension://${extId}`) {
      throw new Error(`Unexpected Origin header: ${receivedUploads[0].origin}`);
    }
    if (!receivedUploads[0].content.includes('Real Extension Origin Upload')) {
      throw new Error('Uploaded MHTML content mismatch');
    }
    console.log(
      `[E2E] Verified real chrome-extension:// CORS upload received by local HTTP server (${receivedUploads[0].fileName}, sha256=${receivedUploads[0].sha256.slice(0, 12)})`
    );

    // 4. 写入快照账户到 chrome.storage.sync，切到 /snapshot 验证侧边栏正常渲染日常归档态
    await cdp.eval(`(async () => {
      const account = [{
        id: 'e2e-hb',
        type: 'hamsterbase',
        name: 'HamsterBase E2E',
        endpoint: ${JSON.stringify(`${baseUrl}/inbox`)},
        token: ${JSON.stringify(TEST_TOKEN)},
      }];
      await new Promise((resolve) =>
        chrome.storage.sync.set(
          { snapshotAccounts: JSON.stringify(account), defaultSnapshotAccountId: 'e2e-hb' },
          resolve
        )
      );
      location.hash = '#/snapshot';
    })()`);

    await waitFor(async () => {
      const text = await cdp.eval('document.body.innerText');
      return text && text.includes('HamsterBase E2E') && text.includes('.mhtml');
    });
    console.log('[E2E] Verified /snapshot sidebar renders saved snapshot account');

    // 5. 验证基础设置中的「匿名使用统计」开关可关闭并写入 chrome.storage.sync
    await cdp.eval(`location.hash = '#/preference/base'`);
    await waitFor(async () => {
      const text = await cdp.eval('document.body.innerText');
      return text && (text.includes('匿名使用统计') || text.includes('Anonymous Usage Analytics'));
    });

    const toggledOff = await cdp.eval(`(async () => {
      const switches = Array.from(document.querySelectorAll('button[role="switch"]'));
      const analyticsSwitch = switches[switches.length - 1];
      if (!analyticsSwitch) throw new Error('Analytics switch not found');
      const before = analyticsSwitch.getAttribute('aria-checked');
      analyticsSwitch.click();
      await new Promise((r) => setTimeout(r, 300));
      const stored = await new Promise((resolve) =>
        chrome.storage.sync.get(['analyticsEnabled'], resolve)
      );
      return { before, after: analyticsSwitch.getAttribute('aria-checked'), stored: stored.analyticsEnabled };
    })()`);

    if (toggledOff.before !== 'true' || toggledOff.after !== 'false' || toggledOff.stored !== 'off') {
      throw new Error(`Analytics opt-out toggle failed: ${JSON.stringify(toggledOff)}`);
    }
    console.log('[E2E] Verified Analytics opt-out switch defaults ON and persists OFF to storage');

    // 6. 验证隐私政策页面已更新（包含 Umami 与关闭说明）
    await cdp.eval(`location.hash = '#/preference/privacy'`);
    await waitFor(async () => {
      const text = await cdp.eval('document.body.innerText');
      return text && text.includes('Umami') && text.includes('Do Not Track');
    });
    console.log('[E2E] Verified updated Privacy Policy renders Umami & opt-out documentation');

    console.log('\n✅ ALL BROWSER E2E CHECKS PASSED!');
  } finally {
    cdp?.close();
    chrome.kill('SIGKILL');
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ E2E FAILED:', err);
  process.exit(1);
});
