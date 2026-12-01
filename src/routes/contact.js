'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { sendNotificationEmail } = require('../utils/email');
const { createRateLimiter } = require('../middleware/rateLimit');
const storageSync = require('../services/storageSync');

const router = express.Router();
const formLimiter = createRateLimiter({ windowMs: 60_000, max: 15, message: 'Too many submissions. Please wait a minute.' });

// POST /api/contact — public
router.post('/', formLimiter, async (req, res) => {
  const { name, phone, email, city, purpose, message } = req.body;
  if (!name || !name.trim() || !phone || !phone.trim() || !message || !message.trim()) {
    return res.status(400).json({ success: false, error: 'name, phone, and message are required' });
  }

  const syncUid = crypto.randomUUID();
  const info = db.prepare(`INSERT INTO contact_messages (sync_uid, name, phone, email, city, purpose, message) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(syncUid, name.trim(), phone.trim(), email?.trim() || null, city?.trim() || null, purpose || 'General Inquiry', message.trim());

  const row = db.prepare('SELECT * FROM contact_messages WHERE id = ?').get(Number(info.lastInsertRowid));
  await storageSync.queueAndSyncSubmissionUpsert('contact', row);

  await sendNotificationEmail({
    subject: `[Ashram Contact] ${purpose || 'General Inquiry'} - ${name.trim()}`,
    text: `Name: ${name}\nPhone: ${phone}\nEmail: ${email || '-'}\nCity: ${city || '-'}\nPurpose: ${purpose}\n\nMessage:\n${message}`,
    html: `<p><strong>Name:</strong> ${name}</p><p><strong>Phone:</strong> ${phone}</p><p><strong>Email:</strong> ${email || '-'}</p><p><strong>City:</strong> ${city || '-'}</p><p><strong>Purpose:</strong> ${purpose}</p><hr/><p>${String(message).replace(/\n/g, '<br/>')}</p>`
  });

  res.status(201).json({ success: true, message: 'Message received. We will contact you shortly.' });
});

// GET /api/contact — admin only
router.get('/', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM contact_messages ORDER BY created_at DESC, id DESC').all();
  res.json({ success: true, data: rows });
});

// PUT /api/contact/:id/read — mark as read
router.put('/:id/read', requireAuth, async (req, res) => {
  db.prepare('UPDATE contact_messages SET is_read = 1 WHERE id = ?').run(req.params.id);
  const row = db.prepare('SELECT * FROM contact_messages WHERE id = ?').get(req.params.id);
  if (row) await storageSync.queueAndSyncSubmissionUpsert('contact', row);
  res.json({ success: true });
});

// DELETE /api/contact/:id
router.delete('/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT sync_uid FROM contact_messages WHERE id = ?').get(req.params.id);
  db.prepare('DELETE FROM contact_messages WHERE id = ?').run(req.params.id);
  if (row?.sync_uid) await storageSync.queueAndSyncSubmissionDelete(row.sync_uid);
  res.json({ success: true });
});

module.exports = router;
