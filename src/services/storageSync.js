'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db/database');
const { getFullWebsitePackage } = require('../db/queries');
const { ensureSeeded, importWebsitePackage } = require('../db/seed');

let initPromise = null;
let flushInFlight = null;
let backgroundTimer = null;

const DEFAULT_SPRING_BOOT_URL = 'https://jagadanandakriyayoga.api.kaushikghorai.in';

function normalizeStorageUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function getConfig() {
  const hasEnv = Object.prototype.hasOwnProperty.call(process.env, 'SPRING_BOOT_URL');
  const rawUrl = hasEnv ? process.env.SPRING_BOOT_URL : DEFAULT_SPRING_BOOT_URL;
  const url = normalizeStorageUrl(rawUrl);
  const secret = (process.env.STORAGE_API_SECRET || '').trim();
  const timeoutMs = parseInt(process.env.STORAGE_SYNC_TIMEOUT_MS || '5000', 10);
  const retryIntervalMs = parseInt(process.env.SYNC_RETRY_INTERVAL_MS || '30000', 10);
  return {
    enabled: Boolean(url),
    url,
    secret,
    timeoutMs,
    retryIntervalMs
  };
}

function updateSyncMeta(fields) {
  const sets = [];
  const params = [];
  if (fields.lastPulledAt !== undefined) { sets.push('last_pulled_at = ?'); params.push(fields.lastPulledAt); }
  if (fields.lastPushedAt !== undefined) { sets.push('last_pushed_at = ?'); params.push(fields.lastPushedAt); }
  if (fields.remoteRevision !== undefined) { sets.push('remote_revision = ?'); params.push(fields.remoteRevision); }
  if (fields.springbootOnline !== undefined) { sets.push('springboot_online = ?'); params.push(fields.springbootOnline ? 1 : 0); }
  if (fields.lastError !== undefined) { sets.push('last_error = ?'); params.push(fields.lastError); }
  sets.push("updated_at = datetime('now')");
  db.prepare(`UPDATE sync_metadata SET ${sets.join(', ')} WHERE id = 1`).run(...params);
}

function sanitizeSyncError(err) {
  const msg = String(err?.message || 'Remote storage error');
  if (err?.name === 'TimeoutError') return 'Remote storage connection timed out';
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(msg)) return 'Remote storage server unreachable';
  return msg;
}

async function callSpringBoot(method, apiPath, { jsonBody, formData, rawResponse = false } = {}) {
  const cfg = getConfig();
  if (!cfg.enabled) {
    throw new Error('Remote storage synchronization is not configured');
  }
  const headers = {};
  if (cfg.secret) headers['X-Storage-Secret'] = cfg.secret;
  let body;
  if (jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(jsonBody);
  } else if (formData !== undefined) {
    body = formData;
  }

  const res = await fetch(`${cfg.url}${apiPath}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(cfg.timeoutMs)
  });

  if (rawResponse) {
    if (!res.ok) throw new Error(`Remote storage HTTP ${res.status}`);
    return res;
  }

  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Invalid JSON from remote storage (${res.status})`);
  }
  if (!res.ok || parsed.success === false) {
    throw new Error(parsed.error || `Remote storage returned HTTP ${res.status}`);
  }
  return parsed;
}

function getAllAdminUsersForSync() {
  return db.prepare('SELECT username, password AS passwordHash, name, role FROM admin_users').all()
    .map((r) => ({ username: r.username, passwordHash: r.passwordHash, name: r.name, role: r.role }));
}

function getAllLocalSubmissionsForSync() {
  const list = [];
  for (const r of db.prepare('SELECT * FROM contact_messages').all()) {
    list.push({
      syncUid: r.sync_uid,
      type: 'contact',
      payload: { name: r.name, phone: r.phone, email: r.email, city: r.city, purpose: r.purpose, message: r.message },
      status: r.is_read ? 'read' : 'unread',
      isRead: Boolean(r.is_read),
      createdAt: r.created_at
    });
  }
  for (const r of db.prepare('SELECT * FROM event_registrations').all()) {
    list.push({
      syncUid: r.sync_uid,
      type: 'registration',
      payload: { eventId: r.event_id, eventTitle: r.event_title, name: r.name, phone: r.phone, city: r.city },
      status: r.status || 'pending',
      isRead: false,
      createdAt: r.created_at
    });
  }
  for (const r of db.prepare('SELECT * FROM visit_requests').all()) {
    list.push({
      syncUid: r.sync_uid,
      type: 'visit',
      payload: { branchId: r.branch_id, branchName: r.branch_name, name: r.name, phone: r.phone, email: r.email, visitDate: r.visit_date, visitorCount: r.visitor_count, message: r.message },
      status: r.status || 'pending',
      isRead: false,
      createdAt: r.created_at
    });
  }
  for (const r of db.prepare('SELECT * FROM book_orders').all()) {
    list.push({
      syncUid: r.sync_uid,
      type: 'book_order',
      payload: { bookId: r.book_id, bookTitle: r.book_title, name: r.name, phone: r.phone, address: r.address },
      status: r.status || 'pending',
      isRead: false,
      createdAt: r.created_at
    });
  }
  for (const r of db.prepare('SELECT * FROM newsletter_subscribers').all()) {
    list.push({
      syncUid: r.sync_uid,
      type: 'newsletter',
      payload: { email: r.email },
      status: 'subscribed',
      isRead: false,
      createdAt: r.created_at
    });
  }
  return list;
}

const applyRemoteStateToLocal = db.transaction((remote) => {
  if (remote.websiteData) {
    importWebsitePackage(remote.websiteData, { replace: true });
  }

  if (Array.isArray(remote.adminUsers) && remote.adminUsers.length > 0) {
    db.prepare('DELETE FROM admin_users').run();
    const stmt = db.prepare(`
      INSERT INTO admin_users (username, password, name, role, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
    `);
    for (const u of remote.adminUsers) {
      if (u.username && u.passwordHash) {
        stmt.run(u.username, u.passwordHash, u.name || 'Ashram Administrator', u.role || 'Super Admin');
      }
    }
  }

  if (Array.isArray(remote.submissions)) {
    db.prepare('DELETE FROM contact_messages').run();
    db.prepare('DELETE FROM event_registrations').run();
    db.prepare('DELETE FROM visit_requests').run();
    db.prepare('DELETE FROM book_orders').run();
    db.prepare('DELETE FROM newsletter_subscribers').run();

    const insContact = db.prepare('INSERT INTO contact_messages (sync_uid, name, phone, email, city, purpose, message, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const insReg = db.prepare('INSERT INTO event_registrations (sync_uid, event_id, event_title, name, phone, city, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insVisit = db.prepare('INSERT INTO visit_requests (sync_uid, branch_id, branch_name, name, phone, email, visit_date, visitor_count, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const insOrder = db.prepare('INSERT INTO book_orders (sync_uid, book_id, book_title, name, phone, address, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const insNews = db.prepare('INSERT OR IGNORE INTO newsletter_subscribers (sync_uid, email, created_at) VALUES (?, ?, ?)');

    for (const s of remote.submissions) {
      const p = s.payload || {};
      const uid = s.syncUid || crypto.randomUUID();
      const createdAt = s.createdAt || new Date().toISOString();
      if (s.type === 'contact') {
        insContact.run(uid, p.name || '', p.phone || '', p.email ?? null, p.city ?? null, p.purpose || 'General Inquiry', p.message || '', s.isRead ? 1 : 0, createdAt);
      } else if (s.type === 'registration') {
        insReg.run(uid, p.eventId || '', p.eventTitle || '', p.name || '', p.phone || '', p.city ?? null, s.status || 'pending', createdAt);
      } else if (s.type === 'visit') {
        insVisit.run(uid, p.branchId || '', p.branchName || '', p.name || '', p.phone || '', p.email ?? null, p.visitDate ?? null, p.visitorCount || '1', p.message ?? null, s.status || 'pending', createdAt);
      } else if (s.type === 'book_order') {
        insOrder.run(uid, p.bookId || '', p.bookTitle || '', p.name || '', p.phone || '', p.address || '', s.status || 'pending', createdAt);
      } else if (s.type === 'newsletter' && p.email) {
        insNews.run(uid, String(p.email).toLowerCase(), createdAt);
      }
    }
  }
});

async function downloadMediaFile(folder, filename) {
  if (!folder || !filename) return false;
  const localDir = path.join(db.UPLOAD_DIR, folder);
  fs.mkdirSync(localDir, { recursive: true });
  const localPath = path.join(localDir, filename);
  if (fs.existsSync(localPath)) return true;

  const res = await callSpringBoot(
    'GET',
    `/api/storage/media/${encodeURIComponent(folder)}/${encodeURIComponent(filename)}`,
    { rawResponse: true }
  );
  const arrayBuf = await res.arrayBuffer();
  fs.writeFileSync(localPath, Buffer.from(arrayBuf));
  return true;
}

async function fetchMediaIfMissing(relativeUrlPath) {
  const cfg = getConfig();
  if (!cfg.enabled) return false;
  const match = /^\/uploads\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(relativeUrlPath || '');
  if (!match) return false;
  const [, folder, filename] = match;
  try {
    return await downloadMediaFile(folder, filename);
  } catch {
    return false;
  }
}

async function pushSnapshotToSpringBoot(sourceAction = 'SNAPSHOT_SYNC') {
  const websiteData = getFullWebsitePackage();
  const adminUsers = getAllAdminUsersForSync();
  const res = await callSpringBoot('PUT', '/api/storage/snapshot', {
    jsonBody: { websiteData, adminUsers, sourceAction }
  });
  updateSyncMeta({
    lastPushedAt: new Date().toISOString(),
    remoteRevision: res.revision || 0,
    springbootOnline: true,
    lastError: null
  });
  return res;
}

async function uploadMediaFileToSpringBoot(folder, filename) {
  const filePath = path.join(db.UPLOAD_DIR, folder, filename);
  if (!fs.existsSync(filePath)) return;
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filename).toLowerCase();
  const mimeMap = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml'
  };
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeMap[ext] || 'application/octet-stream' }), filename);
  form.append('folder', folder);
  form.append('filename', filename);
  await callSpringBoot('POST', '/api/storage/media', { formData: form });
}

async function processOutboxItem(item) {
  const payload = JSON.parse(item.payload || '{}');
  if (item.op_type === 'SNAPSHOT') {
    await pushSnapshotToSpringBoot(payload.sourceAction || 'ADMIN_EDIT');
  } else if (item.op_type === 'SUBMISSION_UPSERT') {
    await callSpringBoot('POST', '/api/storage/submissions/upsert', { jsonBody: payload });
  } else if (item.op_type === 'SUBMISSION_DELETE') {
    await callSpringBoot('DELETE', `/api/storage/submissions/${encodeURIComponent(item.op_key)}`);
  } else if (item.op_type === 'MEDIA_UPLOAD') {
    await uploadMediaFileToSpringBoot(payload.folder, payload.filename);
  } else if (item.op_type === 'MEDIA_DELETE') {
    await callSpringBoot(
      'DELETE',
      `/api/storage/media/${encodeURIComponent(payload.folder)}/${encodeURIComponent(payload.filename)}`
    );
  }
}

async function flushOutbox() {
  const cfg = getConfig();
  if (!cfg.enabled) return getSyncStatus();

  if (flushInFlight) return flushInFlight;

  flushInFlight = (async () => {
    const items = db.prepare('SELECT * FROM sync_outbox ORDER BY id ASC').all();
    for (const item of items) {
      try {
        await processOutboxItem(item);
        db.prepare('DELETE FROM sync_outbox WHERE id = ?').run(item.id);
        updateSyncMeta({
          lastPushedAt: new Date().toISOString(),
          springbootOnline: true,
          lastError: null
        });
      } catch (err) {
        const safeErr = sanitizeSyncError(err);
        db.prepare("UPDATE sync_outbox SET attempts = attempts + 1, last_error = ?, updated_at = datetime('now') WHERE id = ?")
          .run(safeErr, item.id);
        updateSyncMeta({ springbootOnline: false, lastError: safeErr });
        break; // Stop on connection failure to preserve order
      }
    }
    return getSyncStatus();
  })();

  try {
    return await flushInFlight;
  } finally {
    flushInFlight = null;
  }
}

async function pullFromSpringBoot({ force = false } = {}) {
  const cfg = getConfig();
  if (!cfg.enabled) {
    return { pulled: false, reason: 'Remote storage synchronization is not configured', ...getSyncStatus() };
  }

  const pendingCount = db.prepare('SELECT COUNT(*) AS c FROM sync_outbox').get().c;
  if (pendingCount > 0 && !force) {
    await flushOutbox();
    const remaining = db.prepare('SELECT COUNT(*) AS c FROM sync_outbox').get().c;
    if (remaining > 0) {
      throw new Error(`Cannot pull while ${remaining} unsynced local edit(s) are queued.`);
    }
  }

  const remote = await callSpringBoot('GET', '/api/storage/sync');
  if (remote.hasData) {
    applyRemoteStateToLocal(remote);
    if (force) db.prepare('DELETE FROM sync_outbox').run();
    if (Array.isArray(remote.mediaFiles)) {
      for (const mf of remote.mediaFiles) {
        try {
          await downloadMediaFile(mf.folder, mf.filename);
        } catch (err) {
          console.warn(`[StorageSync] Failed to download media ${mf.relativePath}:`, err.message);
        }
      }
    }
    updateSyncMeta({
      lastPulledAt: new Date().toISOString(),
      remoteRevision: remote.revision || 0,
      springbootOnline: true,
      lastError: null
    });
    return { pulled: true, seededRemote: false, ...getSyncStatus() };
  } else {
    // Spring Boot is completely empty -> push local SQLite data if local DB holds content
    ensureSeeded();
    const localPkg = getFullWebsitePackage();
    const hasLocalContent = Boolean(
      localPkg.ashramInfo ||
      localPkg.notices.length ||
      localPkg.galleryItems.length ||
      localPkg.events.length ||
      localPkg.branches.length
    );
    if (!hasLocalContent) {
      updateSyncMeta({
        lastPulledAt: new Date().toISOString(),
        springbootOnline: true,
        lastError: null
      });
      return { pulled: false, seededRemote: false, ...getSyncStatus() };
    }
    const res = await pushSnapshotToSpringBoot('INITIAL_SEED');
    for (const sub of getAllLocalSubmissionsForSync()) {
      await callSpringBoot('POST', '/api/storage/submissions/upsert', { jsonBody: sub });
    }
    updateSyncMeta({
      lastPulledAt: new Date().toISOString(),
      lastPushedAt: new Date().toISOString(),
      remoteRevision: res.revision || 1,
      springbootOnline: true,
      lastError: null
    });
    return { pulled: false, seededRemote: true, ...getSyncStatus() };
  }
}

async function ensureInitialized() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    // 1. Always ensure local SQLite has at least default seed data
    ensureSeeded();

    // 2. If Home Lab Spring Boot URL is configured, sync on startup
    const cfg = getConfig();
    if (!cfg.enabled) return;

    try {
      const pendingCount = db.prepare('SELECT COUNT(*) AS c FROM sync_outbox').get().c;
      if (pendingCount > 0) {
        await flushOutbox();
      }
      const remaining = db.prepare('SELECT COUNT(*) AS c FROM sync_outbox').get().c;
      if (remaining === 0) {
        await pullFromSpringBoot();
      }
    } catch (err) {
      const safeErr = sanitizeSyncError(err);
      console.warn(`[StorageSync] Remote storage unreachable during startup sync (${safeErr}) — serving from local cache.`);
      updateSyncMeta({ springbootOnline: false, lastError: safeErr });
    }
  })();

  return initPromise;
}

function enqueueOp(opType, opKey, payloadObj) {
  db.prepare(`
    INSERT INTO sync_outbox (op_type, op_key, payload, attempts, updated_at)
    VALUES (?, ?, ?, 0, datetime('now'))
    ON CONFLICT(op_type, op_key) DO UPDATE SET
      payload = excluded.payload,
      attempts = 0,
      last_error = NULL,
      updated_at = datetime('now')
  `).run(opType, opKey, JSON.stringify(payloadObj || {}));
}

async function queueAndSyncSnapshot(sourceAction = 'ADMIN_EDIT') {
  if (!getConfig().enabled) return getSyncStatus();
  enqueueOp('SNAPSHOT', 'SNAPSHOT', { sourceAction });
  return flushOutbox();
}

async function queueAndSyncSubmissionUpsert(type, row) {
  if (!getConfig().enabled || !row?.sync_uid) return getSyncStatus();
  let payload = {};
  let status = row.status || 'pending';
  let isRead = false;

  if (type === 'contact') {
    payload = { name: row.name, phone: row.phone, email: row.email, city: row.city, purpose: row.purpose, message: row.message };
    isRead = Boolean(row.is_read);
    status = isRead ? 'read' : 'unread';
  } else if (type === 'registration') {
    payload = { eventId: row.event_id, eventTitle: row.event_title, name: row.name, phone: row.phone, city: row.city };
  } else if (type === 'visit') {
    payload = { branchId: row.branch_id, branchName: row.branch_name, name: row.name, phone: row.phone, email: row.email, visitDate: row.visit_date, visitorCount: row.visitor_count, message: row.message };
  } else if (type === 'book_order') {
    payload = { bookId: row.book_id, bookTitle: row.book_title, name: row.name, phone: row.phone, address: row.address };
  } else if (type === 'newsletter') {
    payload = { email: row.email };
    status = 'subscribed';
  }

  enqueueOp('SUBMISSION_UPSERT', row.sync_uid, {
    syncUid: row.sync_uid,
    type,
    payload,
    status,
    isRead,
    createdAt: row.created_at
  });
  return flushOutbox();
}

async function queueAndSyncSubmissionDelete(syncUid) {
  if (!getConfig().enabled || !syncUid) return getSyncStatus();
  db.prepare("DELETE FROM sync_outbox WHERE op_type = 'SUBMISSION_UPSERT' AND op_key = ?").run(syncUid);
  enqueueOp('SUBMISSION_DELETE', syncUid, { syncUid });
  return flushOutbox();
}

async function queueAndSyncMediaUpload(folder, filename, relativePath) {
  if (!getConfig().enabled) return getSyncStatus();
  db.prepare("DELETE FROM sync_outbox WHERE op_type = 'MEDIA_DELETE' AND op_key = ?").run(relativePath);
  enqueueOp('MEDIA_UPLOAD', relativePath, { folder, filename, relativePath });
  return flushOutbox();
}

async function queueAndSyncMediaDelete(folder, filename, relativePath) {
  if (!getConfig().enabled) return getSyncStatus();
  db.prepare("DELETE FROM sync_outbox WHERE op_type = 'MEDIA_UPLOAD' AND op_key = ?").run(relativePath);
  enqueueOp('MEDIA_DELETE', relativePath, { folder, filename, relativePath });
  return flushOutbox();
}

async function forcePushAllToSpringBoot() {
  const cfg = getConfig();
  if (!cfg.enabled) {
    throw new Error('Remote storage synchronization is not configured');
  }
  enqueueOp('SNAPSHOT', 'SNAPSHOT', { sourceAction: 'MANUAL_PUSH' });

  // Also ensure all local submissions and uploaded files are queued
  for (const sub of getAllLocalSubmissionsForSync()) {
    enqueueOp('SUBMISSION_UPSERT', sub.syncUid, sub);
  }
  const galleryMedia = db.prepare("SELECT url FROM gallery_items WHERE url LIKE '/uploads/%'").all();
  for (const row of galleryMedia) {
    const match = /^\/uploads\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(row.url || '');
    if (match) {
      const [, folder, filename] = match;
      if (fs.existsSync(path.join(db.UPLOAD_DIR, folder, filename))) {
        enqueueOp('MEDIA_UPLOAD', row.url, { folder, filename, relativePath: row.url });
      }
    }
  }
  return flushOutbox();
}

async function checkRemoteHealth() {
  const cfg = getConfig();
  if (!cfg.enabled) return getSyncStatus();
  try {
    const res = await callSpringBoot('GET', '/api/storage/health');
    updateSyncMeta({
      springbootOnline: true,
      remoteRevision: res.revision ?? 0,
      lastError: null
    });
  } catch (err) {
    updateSyncMeta({ springbootOnline: false, lastError: sanitizeSyncError(err) });
  }
  return getSyncStatus();
}

function getSyncStatus() {
  const cfg = getConfig();
  const meta = db.prepare('SELECT * FROM sync_metadata WHERE id = 1').get() || {};
  const pendingItems = db.prepare('SELECT id, op_type, op_key, attempts, last_error, updated_at FROM sync_outbox ORDER BY id ASC').all();
  return {
    configured: cfg.enabled,
    remoteOnline: Boolean(meta.springboot_online),
    pendingCount: pendingItems.length,
    synced: cfg.enabled ? (pendingItems.length === 0 && Boolean(meta.springboot_online)) : true,
    remoteRevision: meta.remote_revision || 0,
    lastPulledAt: meta.last_pulled_at || null,
    lastPushedAt: meta.last_pushed_at || null,
    lastError: meta.last_error || null,
    pendingItems
  };
}

function startBackgroundSyncWorker() {
  const cfg = getConfig();
  if (!cfg.enabled || backgroundTimer) return;
  backgroundTimer = setInterval(async () => {
    try {
      const pending = db.prepare('SELECT COUNT(*) AS c FROM sync_outbox').get().c;
      if (pending > 0) {
        await flushOutbox();
      }
    } catch {
      // Errors are tracked in sync_metadata
    }
  }, cfg.retryIntervalMs);
  backgroundTimer.unref();
}

function resetInitForTests() {
  initPromise = null;
}

module.exports = {
  ensureInitialized,
  pullFromSpringBoot,
  flushOutbox,
  forcePushAllToSpringBoot,
  checkRemoteHealth,
  getSyncStatus,
  queueAndSyncSnapshot,
  queueAndSyncSubmissionUpsert,
  queueAndSyncSubmissionDelete,
  queueAndSyncMediaUpload,
  queueAndSyncMediaDelete,
  fetchMediaIfMissing,
  startBackgroundSyncWorker,
  resetInitForTests,
  getConfig
};
