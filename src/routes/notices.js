'use strict';

const express = require('express');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/notices — public
router.get('/', (req, res) => {
  const rows = db.prepare('SELECT text FROM notices ORDER BY sort_order ASC, id ASC').all();
  res.json({ success: true, data: rows.map((r) => r.text) });
});

// POST /api/notices — protected
router.post('/', requireAuth, async (req, res) => {
  const { text } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ success: false, error: 'Notice text is required' });
  }
  const minRow = db.prepare('SELECT MIN(sort_order) AS m FROM notices').get();
  const nextOrder = minRow && minRow.m != null ? minRow.m - 1 : 0;
  db.prepare('INSERT INTO notices (text, sort_order) VALUES (?, ?)').run(text.trim(), nextOrder);
  const rows = db.prepare('SELECT text FROM notices ORDER BY sort_order ASC, id ASC').all();
  const syncStatus = await storageSync.queueAndSyncSnapshot('NOTICE_ADDED');
  res.status(201).json({ success: true, data: rows.map((r) => r.text), storageSync: syncStatus });
});

// PUT /api/notices/:index — protected
router.put('/:index', requireAuth, async (req, res) => {
  const idx = parseInt(req.params.index, 10);
  const { text } = req.body;
  if (!text || !text.trim()) {
    return res.status(400).json({ success: false, error: 'Notice text is required' });
  }
  const rows = db.prepare('SELECT id FROM notices ORDER BY sort_order ASC, id ASC').all();
  if (Number.isNaN(idx) || idx < 0 || idx >= rows.length) {
    return res.status(404).json({ success: false, error: 'Notice not found' });
  }
  db.prepare('UPDATE notices SET text = ? WHERE id = ?').run(text.trim(), rows[idx].id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('NOTICE_UPDATED');
  res.json({ success: true, message: 'Notice updated', storageSync: syncStatus });
});

// DELETE /api/notices/:index — protected
router.delete('/:index', requireAuth, async (req, res) => {
  const idx = parseInt(req.params.index, 10);
  const rows = db.prepare('SELECT id FROM notices ORDER BY sort_order ASC, id ASC').all();
  if (Number.isNaN(idx) || idx < 0 || idx >= rows.length) {
    return res.status(404).json({ success: false, error: 'Notice not found' });
  }
  db.prepare('DELETE FROM notices WHERE id = ?').run(rows[idx].id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('NOTICE_DELETED');
  res.json({ success: true, message: 'Notice deleted', storageSync: syncStatus });
});

// PUT /api/notices — reorder
router.put('/', requireAuth, async (req, res) => {
  const { notices } = req.body;
  if (!Array.isArray(notices)) {
    return res.status(400).json({ success: false, error: 'notices array required' });
  }
  const updateAll = db.transaction(() => {
    db.prepare('DELETE FROM notices').run();
    const insert = db.prepare('INSERT INTO notices (text, sort_order) VALUES (?, ?)');
    notices.forEach((text, i) => insert.run(String(text), i));
  });
  updateAll();
  const syncStatus = await storageSync.queueAndSyncSnapshot('NOTICES_REORDERED');
  res.json({ success: true, message: 'Notices reordered', storageSync: syncStatus });
});

module.exports = router;
