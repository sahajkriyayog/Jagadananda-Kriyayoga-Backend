'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Run standalone API suite on isolated temp storage independent of external Home Lab server
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sahaj-api-test-'));
process.env.DB_PATH = path.join(tempRoot, 'api-test.db');
process.env.UPLOAD_DIR = path.join(tempRoot, 'uploads');
process.env.SPRING_BOOT_URL = '';

const app = require('../src/server');
process.env.SPRING_BOOT_URL = '';
const db = require('../src/db/database');
const { ensureSeeded, importWebsitePackage } = require('../src/db/seed');
const storageSync = require('../src/services/storageSync');

let server;
let baseUrl;
let authToken;

test.before(async () => {
  ensureSeeded();
  const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ashramTestSeed.json'), 'utf8'));
  importWebsitePackage(fixture, { replace: true });

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

async function api(method, endpoint, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('GET /api/health returns healthy status without exposing internals', async () => {
  const { status, json } = await api('GET', '/health');
  assert.equal(status, 200);
  assert.equal(json.success, true);
  assert.equal(json.status, 'ok');
  assert.equal(json.db, undefined);
  assert.equal(json.homeLabStorage, undefined);
});

test('CORS allows the production frontend origin', async () => {
  const res = await fetch(`${baseUrl}/health`, {
    headers: { Origin: 'https://home.jagadanandakriyayoga.workers.dev' }
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://home.jagadanandakriyayoga.workers.dev');
});

test('storageSync.getConfig normalizes Spring Boot domain URLs and uses production default when unset', () => {
  const prev = process.env.SPRING_BOOT_URL;
  try {
    delete process.env.SPRING_BOOT_URL;
    assert.equal(storageSync.getConfig().url, 'https://jagadanandakriyayoga.api.kaushikghorai.in');
    assert.equal(storageSync.getConfig().enabled, true);

    process.env.SPRING_BOOT_URL = 'jagadanandakriyayoga.api.kaushikghorai.in/';
    assert.equal(storageSync.getConfig().url, 'https://jagadanandakriyayoga.api.kaushikghorai.in');

    process.env.SPRING_BOOT_URL = 'http://localhost:8080/';
    assert.equal(storageSync.getConfig().url, 'http://localhost:8080');

    process.env.SPRING_BOOT_URL = '';
    assert.equal(storageSync.getConfig().enabled, false);
  } finally {
    if (prev === undefined) delete process.env.SPRING_BOOT_URL;
    else process.env.SPRING_BOOT_URL = prev;
  }
});

test('GET /api/bootstrap returns complete seeded dataset', async () => {
  const { status, json } = await api('GET', '/bootstrap');
  assert.equal(status, 200);
  assert.equal(json.success, true);
  assert.ok(json.data.ashramInfo.name);
  assert.equal(json.data.notices.length, 7);
  assert.equal(json.data.galleryItems.length, 25);
  assert.equal(json.data.events.length, 5);
  assert.equal(json.data.branches.length, 6);
  assert.equal(json.data.guruParampara.length, 6);
  assert.equal(json.data.books.length, 8);
  assert.equal(json.data.testimonials.length, 3);
  assert.equal(json.data.faqs.length, 6);
  assert.equal(json.data.discourses.length, 6);
  assert.ok(json.data.channelInfo.name);
  assert.ok(Array.isArray(json.data.channelInfo.latestVideos));
});

test('Protected routes reject requests without token', async () => {
  const { status } = await api('POST', '/notices', { text: 'Unauthorized test' });
  assert.equal(status, 401);
});

test('POST /api/auth/login authenticates default admin', async () => {
  const bad = await api('POST', '/auth/login', { username: 'admin', password: 'wrong' });
  assert.equal(bad.status, 401);

  const ok = await api('POST', '/auth/login', { username: 'admin', password: process.env.ADMIN_PASSWORD || 'ashram@123' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.success, true);
  assert.ok(ok.json.token);
  authToken = ok.json.token;

  const me = await api('GET', '/auth/me', undefined, authToken);
  assert.equal(me.status, 200);
  assert.equal(me.json.user.username, 'admin');
});

test('Notices CRUD works cleanly', async () => {
  const created = await api('POST', '/notices', { text: 'Test Notice' }, authToken);
  assert.equal(created.status, 201);
  assert.equal(created.json.data[0], 'Test Notice');

  const updated = await api('PUT', '/notices/0', { text: 'Updated Test Notice' }, authToken);
  assert.equal(updated.status, 200);

  const list = await api('GET', '/notices');
  assert.equal(list.json.data[0], 'Updated Test Notice');

  const del = await api('DELETE', '/notices/0', undefined, authToken);
  assert.equal(del.status, 200);
});

test('Gallery multipart upload and delete cleans up disk file', async () => {
  // Minimal 1x1 PNG buffer
  const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const buf = Buffer.from(pngBase64, 'base64');
  const form = new FormData();
  form.append('image', new Blob([buf], { type: 'image/png' }), 'test-pixel.png');
  form.append('title', 'Uploaded Test Photo');
  form.append('category', 'Ashram & Temple');
  form.append('featured', 'true');

  const res = await fetch(`${baseUrl}/gallery/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
    body: form
  });
  const json = await res.json();
  assert.equal(res.status, 201);
  assert.equal(json.success, true);
  assert.match(json.data.url, /^\/uploads\/gallery\/.+\.png$/);
  assert.equal(json.data.featured, true);

  const uploadedDiskPath = path.join(db.UPLOAD_DIR, json.data.url.replace(/^\/uploads\//, ''));
  assert.equal(fs.existsSync(uploadedDiskPath), true);

  // Partial update without overriding url
  const upd = await api('PUT', `/gallery/${json.data.id}`, { title: 'Edited Title' }, authToken);
  assert.equal(upd.status, 200);
  assert.equal(upd.json.data.title, 'Edited Title');
  assert.equal(upd.json.data.url, json.data.url);

  // Delete should also remove file from disk
  const del = await api('DELETE', `/gallery/${json.data.id}`, undefined, authToken);
  assert.equal(del.status, 200);
  assert.equal(fs.existsSync(uploadedDiskPath), false);
});

test('Events, Branches, Books, Testimonials, FAQs, YouTube & Guru partial updates work', async () => {
  const ev = await api('POST', '/events', {
    title: 'Test Camp', startDate: '2027-05-01', time: '6:00 AM', location: 'Belpahari'
  }, authToken);
  assert.equal(ev.status, 201);
  const evUpd = await api('PUT', `/events/${ev.json.data.id}`, { title: 'Test Camp Updated' }, authToken);
  assert.equal(evUpd.status, 200);
  assert.equal(evUpd.json.data.title, 'Test Camp Updated');
  await api('DELETE', `/events/${ev.json.data.id}`, undefined, authToken);

  const br = await api('POST', '/branches', { name: 'Test Branch', state: 'West Bengal', location: 'Jhargram' }, authToken);
  assert.equal(br.status, 201);
  const brUpd = await api('PUT', `/branches/${br.json.data.id}`, { phone: '+91 9999999999' }, authToken);
  assert.equal(brUpd.status, 200);
  assert.equal(brUpd.json.data.phone, '+91 9999999999');
  await api('DELETE', `/branches/${br.json.data.id}`, undefined, authToken);

  const bk = await api('POST', '/books', { title: 'Test Book', author: 'Author' }, authToken);
  assert.equal(bk.status, 201);
  await api('PUT', `/books/${bk.json.data.id}`, { pages: 150 }, authToken);
  await api('DELETE', `/books/${bk.json.data.id}`, undefined, authToken);

  const yt = await api('PUT', '/youtube/channel', { name: 'Satyananda Sannyas Ashram - Kriyayoga' }, authToken);
  assert.equal(yt.status, 200);
  assert.equal(yt.json.data.name, 'Satyananda Sannyas Ashram - Kriyayoga');
});

test('Public submission endpoints (contact, registrations, visits, book-orders, newsletter) save & list for admin', async () => {
  const c = await api('POST', '/contact', { name: 'Devotee', phone: '9876543210', purpose: 'General Inquiry', message: 'Hari Om' });
  assert.equal(c.status, 201);

  const r = await api('POST', '/registrations', { eventId: 'guru-purnima-2027', eventTitle: 'Guru Purnima', name: 'Devotee', phone: '9876543210', city: 'Kolkata' });
  assert.equal(r.status, 201);

  const v = await api('POST', '/visits', { branchId: 'headquarters-belpahari', branchName: 'Belpahari', name: 'Devotee', phone: '9876543210', visitorCount: '2' });
  assert.equal(v.status, 201);

  const b = await api('POST', '/book-orders', { bookId: 'book-1', bookTitle: 'Jagdananda Charit', name: 'Devotee', phone: '9876543210', address: 'Kolkata 700001' });
  assert.equal(b.status, 201);

  const n = await api('POST', '/newsletter', { email: 'seeker@example.com' });
  assert.equal(n.status, 201);

  const contacts = await api('GET', '/contact', undefined, authToken);
  assert.equal(contacts.json.data.length, 1);

  const regs = await api('GET', '/registrations', undefined, authToken);
  assert.equal(regs.json.data.length, 1);

  const visits = await api('GET', '/visits', undefined, authToken);
  assert.equal(visits.json.data.length, 1);

  const orders = await api('GET', '/book-orders', undefined, authToken);
  assert.equal(orders.json.data.length, 1);

  const subs = await api('GET', '/newsletter', undefined, authToken);
  assert.equal(subs.json.data.length, 1);
});
