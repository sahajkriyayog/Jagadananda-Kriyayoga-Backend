'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

// Create isolated temporary SQLite DB and uploads directory for this test suite
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sahaj-homelab-sync-test-'));
const tempDbPath = path.join(tempRoot, 'test-ashram.db');
const tempUploadDir = path.join(tempRoot, 'uploads');
const SHARED_SECRET = 'test_homelab_secret_12345';

process.env.DB_PATH = tempDbPath;
process.env.UPLOAD_DIR = tempUploadDir;
process.env.STORAGE_API_SECRET = SHARED_SECRET;
process.env.STORAGE_SYNC_TIMEOUT_MS = '2000';

// Clear SPRING_BOOT_URL first; we'll point it to our simulated Home Lab server before init
process.env.SPRING_BOOT_URL = '';

// Mock Home Lab Spring Boot persistent storage state
const remoteStore = {
  hasData: false,
  revision: 0,
  updatedAt: null,
  websiteData: null,
  adminUsers: [],
  submissions: new Map(), // syncUid -> record
  media: new Map()        // "/uploads/folder/file" -> { folder, filename, contentType, buffer }
};

function parseMultipartForm(bodyBuffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!m) throw new Error('Missing multipart boundary');
  const boundary = m[1] || m[2];
  const delim = Buffer.from(`--${boundary}`);
  const fields = {};
  let filePart = null;

  let start = bodyBuffer.indexOf(delim);
  while (start !== -1) {
    start += delim.length;
    if (bodyBuffer.slice(start, start + 2).toString() === '--') break;
    if (bodyBuffer.slice(start, start + 2).toString() === '\r\n') start += 2;
    const next = bodyBuffer.indexOf(delim, start);
    if (next === -1) break;

    const part = bodyBuffer.slice(start, next - 2); // strip trailing \r\n
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
    if (headerEnd !== -1) {
      const headersStr = part.slice(0, headerEnd).toString('utf8');
      const content = part.slice(headerEnd + 4);
      const nameMatch = /name="([^"]+)"/.exec(headersStr);
      const fileMatch = /filename="([^"]+)"/.exec(headersStr);
      const ctMatch = /content-type:\s*([^\r\n]+)/i.exec(headersStr);
      if (nameMatch) {
        if (fileMatch) {
          filePart = {
            fieldname: nameMatch[1],
            originalname: fileMatch[1],
            contentType: ctMatch ? ctMatch[1].trim() : 'application/octet-stream',
            buffer: content
          };
        } else {
          fields[nameMatch[1]] = content.toString('utf8');
        }
      }
    }
    start = next;
  }

  return { fields, filePart };
}

function createMockSpringBootHandler() {
  return async (req, res) => {
    const urlPath = req.url.split('?')[0];
    const sendJson = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'GET' && urlPath === '/api/storage/health') {
      return sendJson(200, {
        success: true,
        status: 'UP',
        hasData: remoteStore.hasData,
        revision: remoteStore.revision,
        mediaCount: remoteStore.media.size,
        submissionCount: remoteStore.submissions.size
      });
    }

    // All other endpoints require X-Storage-Secret
    if (req.headers['x-storage-secret'] !== SHARED_SECRET) {
      return sendJson(401, { success: false, error: 'Unauthorized storage access' });
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyBuf = Buffer.concat(chunks);

    if (req.method === 'GET' && urlPath === '/api/storage/sync') {
      const mediaFiles = Array.from(remoteStore.media.entries()).map(([relativePath, item]) => ({
        relativePath,
        folder: item.folder,
        filename: item.filename,
        contentType: item.contentType,
        sizeBytes: item.buffer.length
      }));
      return sendJson(200, {
        success: true,
        hasData: remoteStore.hasData,
        revision: remoteStore.revision,
        updatedAt: remoteStore.updatedAt,
        websiteData: remoteStore.websiteData,
        adminUsers: remoteStore.adminUsers,
        submissions: Array.from(remoteStore.submissions.values()),
        mediaFiles
      });
    }

    if (req.method === 'PUT' && urlPath === '/api/storage/snapshot') {
      const parsed = JSON.parse(bodyBuf.toString('utf8'));
      remoteStore.hasData = true;
      remoteStore.revision += 1;
      remoteStore.updatedAt = new Date().toISOString();
      remoteStore.websiteData = parsed.websiteData;
      if (Array.isArray(parsed.adminUsers)) remoteStore.adminUsers = parsed.adminUsers;
      return sendJson(200, {
        success: true,
        revision: remoteStore.revision,
        updatedAt: remoteStore.updatedAt
      });
    }

    if (req.method === 'POST' && urlPath === '/api/storage/submissions/upsert') {
      const parsed = JSON.parse(bodyBuf.toString('utf8'));
      remoteStore.submissions.set(parsed.syncUid, parsed);
      return sendJson(200, { success: true, syncUid: parsed.syncUid });
    }

    if (req.method === 'DELETE' && urlPath.startsWith('/api/storage/submissions/')) {
      const uid = decodeURIComponent(urlPath.slice('/api/storage/submissions/'.length));
      remoteStore.submissions.delete(uid);
      return sendJson(200, { success: true, syncUid: uid });
    }

    if (req.method === 'POST' && urlPath === '/api/storage/media') {
      const { fields, filePart } = parseMultipartForm(bodyBuf, req.headers['content-type']);
      const folder = fields.folder || 'gallery';
      const filename = fields.filename || (filePart && filePart.originalname);
      const relativePath = `/uploads/${folder}/${filename}`;
      remoteStore.media.set(relativePath, {
        folder,
        filename,
        contentType: filePart ? filePart.contentType : 'application/octet-stream',
        buffer: filePart ? filePart.buffer : Buffer.alloc(0)
      });
      return sendJson(200, { success: true, relativePath });
    }

    if (req.method === 'GET' && urlPath.startsWith('/api/storage/media/')) {
      const rest = urlPath.slice('/api/storage/media/'.length);
      const [folder, filename] = rest.split('/').map(decodeURIComponent);
      const item = remoteStore.media.get(`/uploads/${folder}/${filename}`);
      if (!item) return sendJson(404, { success: false, error: 'Not found' });
      res.writeHead(200, { 'Content-Type': item.contentType });
      return res.end(item.buffer);
    }

    if (req.method === 'DELETE' && urlPath.startsWith('/api/storage/media/')) {
      const rest = urlPath.slice('/api/storage/media/'.length);
      const [folder, filename] = rest.split('/').map(decodeURIComponent);
      remoteStore.media.delete(`/uploads/${folder}/${filename}`);
      return sendJson(200, { success: true });
    }

    return sendJson(404, { success: false, error: 'Not found' });
  };
}

let homeLabServer;
let homeLabPort;
let homeLabUrl;

let app;
let storageSync;
let nodeServer;
let nodeBaseUrl;
let nodeRootUrl;
let authToken;

async function startHomeLab(port = 0) {
  homeLabServer = http.createServer(createMockSpringBootHandler());
  await new Promise((resolve) => {
    homeLabServer.listen(port, '127.0.0.1', () => {
      homeLabPort = homeLabServer.address().port;
      homeLabUrl = `http://127.0.0.1:${homeLabPort}`;
      resolve();
    });
  });
}

async function stopHomeLab() {
  if (!homeLabServer) return;
  await new Promise((resolve) => homeLabServer.close(resolve));
  homeLabServer = null;
}

test.before(async () => {
  await startHomeLab(0);

  // Require server now, load test fixture into temp DB, then configure it for the mock Home Lab
  app = require('../src/server');
  storageSync = require('../src/services/storageSync');
  const { ensureSeeded, importWebsitePackage } = require('../src/db/seed');
  ensureSeeded();
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ashramTestSeed.json'), 'utf8'));
  importWebsitePackage(fixture, { replace: true });

  process.env.SPRING_BOOT_URL = homeLabUrl;
  process.env.STORAGE_API_SECRET = SHARED_SECRET;
  process.env.STORAGE_SYNC_TIMEOUT_MS = '2000';
  storageSync.resetInitForTests();

  await new Promise((resolve) => {
    nodeServer = app.listen(0, '127.0.0.1', () => {
      const addr = nodeServer.address();
      nodeRootUrl = `http://127.0.0.1:${addr.port}`;
      nodeBaseUrl = `${nodeRootUrl}/api`;
      resolve();
    });
  });
});

test.after(async () => {
  if (nodeServer) await new Promise((resolve) => nodeServer.close(resolve));
  await stopHomeLab();
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

async function api(method, endpoint, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${nodeBaseUrl}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  return { status: res.status, json };
}

const samplePng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
let uploadedMediaUrl = '';

test('1. Initial boot seeds empty Home Lab Spring Boot server', async () => {
  const boot = await api('GET', '/bootstrap');
  assert.equal(boot.status, 200);
  assert.equal(boot.json.success, true);

  assert.equal(remoteStore.hasData, true);
  assert.equal(remoteStore.revision, 1);
  assert.ok(remoteStore.websiteData.notices.length >= 1);
  assert.ok(remoteStore.adminUsers.length >= 1);

  const login = await api('POST', '/auth/login', {
    username: 'admin',
    password: process.env.ADMIN_PASSWORD || 'ashram@123'
  });
  assert.equal(login.status, 200);
  authToken = login.json.token;

  const statusRes = await api('GET', '/storage/status', undefined, authToken);
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.json.data.configured, true);
  assert.equal(statusRes.json.data.remoteOnline, true);
  assert.equal(statusRes.json.data.synced, true);
  assert.equal(statusRes.json.data.pendingCount, 0);
});

test('2. Admin edits and image uploads persist to Spring Boot immediately when online', async () => {
  const noticeRes = await api('POST', '/notices', { text: 'Online Home Lab Synced Notice' }, authToken);
  assert.equal(noticeRes.status, 201);
  assert.equal(noticeRes.json.storageSync.synced, true);
  assert.equal(noticeRes.json.storageSync.pendingCount, 0);
  assert.equal(remoteStore.websiteData.notices[0], 'Online Home Lab Synced Notice');

  const form = new FormData();
  form.append('image', new Blob([samplePng], { type: 'image/png' }), 'homelab-photo.png');
  form.append('title', 'Home Lab Gallery Test');
  form.append('category', 'Ashram & Temple');
  form.append('featured', 'true');

  const uploadRes = await fetch(`${nodeBaseUrl}/gallery/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
    body: form
  });
  const uploadJson = await uploadRes.json();
  assert.equal(uploadRes.status, 201);
  assert.equal(uploadJson.storageSync.synced, true);
  uploadedMediaUrl = uploadJson.data.url;

  // Verify Spring Boot actually holds the binary file
  const storedFile = remoteStore.media.get(uploadedMediaUrl);
  assert.ok(storedFile);
  assert.deepEqual(storedFile.buffer, samplePng);
});

test('3. Outage tolerance: writes & visitor forms succeed locally and queue in sync_outbox when Home Lab is offline', async () => {
  // Simulate Home Lab internet disconnecting
  await stopHomeLab();

  const evRes = await api('POST', '/events', {
    title: 'Offline Queued Sadhana Retreat',
    startDate: '2027-08-15',
    time: '6:00 AM',
    location: 'Belpahari'
  }, authToken);
  assert.equal(evRes.status, 201);
  assert.equal(evRes.json.storageSync.remoteOnline, false);
  assert.equal(evRes.json.storageSync.synced, false);
  assert.ok(evRes.json.storageSync.pendingCount >= 1);

  const contactRes = await api('POST', '/contact', {
    name: 'Offline Seeker',
    phone: '9876500000',
    purpose: 'General Inquiry',
    message: 'Submitted while Home Lab internet was down'
  });
  assert.equal(contactRes.status, 201);

  // Public visitors still see the newly added event immediately from Node.js local cache
  const bootOffline = await api('GET', '/bootstrap');
  assert.equal(bootOffline.status, 200);
  assert.ok(bootOffline.json.data.events.some((e) => e.title === 'Offline Queued Sadhana Retreat'));

  // Outbox should hold SNAPSHOT + SUBMISSION_UPSERT
  const statusOffline = await api('GET', '/storage/status', undefined, authToken);
  assert.equal(statusOffline.json.data.remoteOnline, false);
  assert.ok(statusOffline.json.data.pendingCount >= 2);
});

test('4. Recovery on reconnect: queued offline edits and visitor forms flush to Home Lab Spring Boot', async () => {
  // Bring Home Lab internet back online on the same port with its existing persistent state
  await startHomeLab(homeLabPort);

  const pushRes = await api('POST', '/storage/push', {}, authToken);
  assert.equal(pushRes.status, 200);
  assert.equal(pushRes.json.data.remoteOnline, true);
  assert.equal(pushRes.json.data.synced, true);
  assert.equal(pushRes.json.data.pendingCount, 0);

  // Confirm Spring Boot received both the offline event and the offline contact submission
  assert.ok(remoteStore.websiteData.events.some((e) => e.title === 'Offline Queued Sadhana Retreat'));
  const remoteContacts = Array.from(remoteStore.submissions.values()).filter((s) => s.type === 'contact');
  assert.equal(remoteContacts.length, 1);
  assert.equal(remoteContacts[0].payload.name, 'Offline Seeker');
});

test('5. Vercel cold start: fresh Node.js backend with empty SQLite & uploads recovers everything from Home Lab', async () => {
  const coldRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sahaj-cold-start-'));
  const coldDbPath = path.join(coldRoot, 'cold-ashram.db');
  const coldUploadDir = path.join(coldRoot, 'cold-uploads');

  const childScript = `
    const app = require(${JSON.stringify(path.join(__dirname, '../src/server.js'))});
    const srv = app.listen(0, '127.0.0.1', () => {
      process.stdout.write(JSON.stringify({ port: srv.address().port }) + '\\n');
    });
  `;

  const child = spawn(process.execPath, ['-e', childScript], {
    env: {
      ...process.env,
      DB_PATH: coldDbPath,
      UPLOAD_DIR: coldUploadDir,
      SPRING_BOOT_URL: homeLabUrl,
      STORAGE_API_SECRET: SHARED_SECRET,
      STORAGE_SYNC_TIMEOUT_MS: '3000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  try {
    const coldPort = await new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => reject(new Error(`Cold start timeout: ${stderr}`)), 10000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        const line = stdout.split('\n').find((l) => l.includes('"port"'));
        if (line) {
          clearTimeout(timer);
          resolve(JSON.parse(line).port);
        }
      });
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Cold child exited early (${code}): ${stderr}`));
      });
    });

    const coldRootUrl = `http://127.0.0.1:${coldPort}`;

    // Hit /api/bootstrap on the brand-new cold instance -> triggers ensureInitialized() -> pulls from Home Lab
    const bootRes = await fetch(`${coldRootUrl}/api/bootstrap`);
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();

    assert.equal(bootJson.data.notices[0], 'Online Home Lab Synced Notice');
    assert.ok(bootJson.data.events.some((e) => e.title === 'Offline Queued Sadhana Retreat'));

    // Log into cold instance and confirm offline contact form was restored
    const loginRes = await fetch(`${coldRootUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: process.env.ADMIN_PASSWORD || 'ashram@123'
      })
    });
    const loginJson = await loginRes.json();
    assert.equal(loginRes.status, 200);

    const contactsRes = await fetch(`${coldRootUrl}/api/contact`, {
      headers: { Authorization: `Bearer ${loginJson.token}` }
    });
    const contactsJson = await contactsRes.json();
    assert.equal(contactsJson.data.length, 1);
    assert.equal(contactsJson.data[0].name, 'Offline Seeker');

    // Uploaded image should also be available on cold instance (downloaded from Home Lab)
    const imgRes = await fetch(`${coldRootUrl}${uploadedMediaUrl}`);
    assert.equal(imgRes.status, 200);
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    assert.deepEqual(imgBuf, samplePng);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(coldRoot, { recursive: true, force: true });
  }
});
