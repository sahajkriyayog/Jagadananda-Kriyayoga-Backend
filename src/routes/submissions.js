'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { sendNotificationEmail } = require('../utils/email');
const { createRateLimiter } = require('../middleware/rateLimit');
const storageSync = require('../services/storageSync');

const router = express.Router();
const formLimiter = createRateLimiter({ windowMs: 60_000, max: 20, message: 'Too many submissions. Please wait a minute.' });

// ── Event Registrations ──────────────────────────────────────
router.post('/registrations', formLimiter, async (req, res) => {
  const { eventId, eventTitle, name, phone, city } = req.body;
  if (!eventTitle || !name?.trim() || !phone?.trim()) {
    return res.status(400).json({ success: false, error: 'eventTitle, name, and phone are required' });
  }
  const syncUid = crypto.randomUUID();
  const info = db.prepare(`
    INSERT INTO event_registrations (sync_uid, event_id, event_title, name, phone, city)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(syncUid, eventId || '', eventTitle.trim(), name.trim(), phone.trim(), city?.trim() || null);

  const row = db.prepare('SELECT * FROM event_registrations WHERE id = ?').get(Number(info.lastInsertRowid));
  await storageSync.queueAndSyncSubmissionUpsert('registration', row);

  await sendNotificationEmail({
    subject: `[Event Registration] ${eventTitle} - ${name.trim()}`,
    text: `Event: ${eventTitle}\nName: ${name}\nWhatsApp/Phone: ${phone}\nCity: ${city || '-'}`,
    html: `<p><strong>Event:</strong> ${eventTitle}</p><p><strong>Name:</strong> ${name}</p><p><strong>Phone:</strong> ${phone}</p><p><strong>City:</strong> ${city || '-'}</p>`
  });

  res.status(201).json({ success: true, id: Number(info.lastInsertRowid), message: 'Event registration confirmed.' });
});

router.get('/registrations', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM event_registrations ORDER BY created_at DESC, id DESC').all();
  res.json({ success: true, data: rows });
});

router.put('/registrations/:id', requireAuth, async (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE event_registrations SET status = COALESCE(?, status) WHERE id = ?').run(status ?? null, req.params.id);
  const row = db.prepare('SELECT * FROM event_registrations WHERE id = ?').get(req.params.id);
  if (row) await storageSync.queueAndSyncSubmissionUpsert('registration', row);
  res.json({ success: true });
});

router.delete('/registrations/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT sync_uid FROM event_registrations WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM event_registrations WHERE id = ?').run(req.params.id);
  if (row?.sync_uid) await storageSync.queueAndSyncSubmissionDelete(row.sync_uid);
  res.json({ success: true });
});

// ── Ashram Visit Requests ────────────────────────────────────
router.post('/visits', formLimiter, async (req, res) => {
  const { branchId, branchName, name, phone, email, visitDate, visitorCount, message } = req.body;
  if (!branchName || !name?.trim() || !phone?.trim()) {
    return res.status(400).json({ success: false, error: 'branchName, name, and phone are required' });
  }
  const syncUid = crypto.randomUUID();
  const info = db.prepare(`
    INSERT INTO visit_requests (sync_uid, branch_id, branch_name, name, phone, email, visit_date, visitor_count, message)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    syncUid,
    branchId || '',
    branchName.trim(),
    name.trim(),
    phone.trim(),
    email?.trim() || null,
    visitDate || null,
    visitorCount || '1',
    message?.trim() || null
  );

  const row = db.prepare('SELECT * FROM visit_requests WHERE id = ?').get(Number(info.lastInsertRowid));
  await storageSync.queueAndSyncSubmissionUpsert('visit', row);

  await sendNotificationEmail({
    subject: `[Ashram Visit Request] ${branchName} - ${name.trim()}`,
    text: `Branch: ${branchName}\nName: ${name}\nPhone: ${phone}\nVisit Date: ${visitDate || '-'}\nVisitors: ${visitorCount || '1'}\nMessage: ${message || '-'}`,
    html: `<p><strong>Branch:</strong> ${branchName}</p><p><strong>Name:</strong> ${name}</p><p><strong>Phone:</strong> ${phone}</p><p><strong>Visit Date:</strong> ${visitDate || '-'}</p><p><strong>Visitors:</strong> ${visitorCount || '1'}</p><p><strong>Message:</strong> ${message || '-'}</p>`
  });

  res.status(201).json({ success: true, id: Number(info.lastInsertRowid), message: 'Visit request received.' });
});

router.get('/visits', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM visit_requests ORDER BY created_at DESC, id DESC').all();
  res.json({ success: true, data: rows });
});

router.put('/visits/:id', requireAuth, async (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE visit_requests SET status = COALESCE(?, status) WHERE id = ?').run(status ?? null, req.params.id);
  const row = db.prepare('SELECT * FROM visit_requests WHERE id = ?').get(req.params.id);
  if (row) await storageSync.queueAndSyncSubmissionUpsert('visit', row);
  res.json({ success: true });
});

router.delete('/visits/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT sync_uid FROM visit_requests WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM visit_requests WHERE id = ?').run(req.params.id);
  if (row?.sync_uid) await storageSync.queueAndSyncSubmissionDelete(row.sync_uid);
  res.json({ success: true });
});

// ── Book Order Requests ──────────────────────────────────────
router.post('/book-orders', formLimiter, async (req, res) => {
  const { bookId, bookTitle, name, phone, address } = req.body;
  if (!bookTitle || !name?.trim() || !phone?.trim() || !address?.trim()) {
    return res.status(400).json({ success: false, error: 'bookTitle, name, phone, and address are required' });
  }
  const syncUid = crypto.randomUUID();
  const info = db.prepare(`
    INSERT INTO book_orders (sync_uid, book_id, book_title, name, phone, address)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(syncUid, bookId || '', bookTitle.trim(), name.trim(), phone.trim(), address.trim());

  const row = db.prepare('SELECT * FROM book_orders WHERE id = ?').get(Number(info.lastInsertRowid));
  await storageSync.queueAndSyncSubmissionUpsert('book_order', row);

  await sendNotificationEmail({
    subject: `[Book Order] ${bookTitle} - ${name.trim()}`,
    text: `Book: ${bookTitle}\nName: ${name}\nWhatsApp/Phone: ${phone}\nDelivery Address:\n${address}`,
    html: `<p><strong>Book:</strong> ${bookTitle}</p><p><strong>Name:</strong> ${name}</p><p><strong>Phone:</strong> ${phone}</p><p><strong>Address:</strong> ${address}</p>`
  });

  res.status(201).json({ success: true, id: Number(info.lastInsertRowid), message: 'Book order request received.' });
});

router.get('/book-orders', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM book_orders ORDER BY created_at DESC, id DESC').all();
  res.json({ success: true, data: rows });
});

router.put('/book-orders/:id', requireAuth, async (req, res) => {
  const { status } = req.body;
  db.prepare('UPDATE book_orders SET status = COALESCE(?, status) WHERE id = ?').run(status ?? null, req.params.id);
  const row = db.prepare('SELECT * FROM book_orders WHERE id = ?').get(req.params.id);
  if (row) await storageSync.queueAndSyncSubmissionUpsert('book_order', row);
  res.json({ success: true });
});

router.delete('/book-orders/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT sync_uid FROM book_orders WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM book_orders WHERE id = ?').run(req.params.id);
  if (row?.sync_uid) await storageSync.queueAndSyncSubmissionDelete(row.sync_uid);
  res.json({ success: true });
});

// ── Newsletter Subscribers ───────────────────────────────────
router.post('/newsletter', formLimiter, async (req, res) => {
  const { email } = req.body;
  const trimmed = email?.trim().toLowerCase();
  if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return res.status(400).json({ success: false, error: 'Valid email address is required' });
  }
  const existing = db.prepare('SELECT * FROM newsletter_subscribers WHERE email = ?').get(trimmed);
  if (!existing) {
    const syncUid = crypto.randomUUID();
    db.prepare('INSERT INTO newsletter_subscribers (sync_uid, email) VALUES (?, ?)').run(syncUid, trimmed);
    const row = db.prepare('SELECT * FROM newsletter_subscribers WHERE email = ?').get(trimmed);
    await storageSync.queueAndSyncSubmissionUpsert('newsletter', row);
  }
  res.status(201).json({ success: true, message: 'Subscribed successfully.' });
});

router.get('/newsletter', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM newsletter_subscribers ORDER BY created_at DESC, id DESC').all();
  res.json({ success: true, data: rows });
});

router.delete('/newsletter/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT sync_uid FROM newsletter_subscribers WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM newsletter_subscribers WHERE id = ?').run(req.params.id);
  if (row?.sync_uid) await storageSync.queueAndSyncSubmissionDelete(row.sync_uid);
  res.json({ success: true });
});

module.exports = router;
