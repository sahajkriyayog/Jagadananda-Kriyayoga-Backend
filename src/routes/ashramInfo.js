'use strict';

const express = require('express');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/ashram-info — public
router.get('/', (req, res) => {
  const row = db.prepare('SELECT data FROM ashram_info WHERE id = 1').get();
  if (!row) return res.status(404).json({ success: false, error: 'Ashram info not found' });
  res.json({ success: true, data: JSON.parse(row.data) });
});

// PUT /api/ashram-info — protected
router.put('/', requireAuth, async (req, res) => {
  const updates = req.body || {};
  const existing = db.prepare('SELECT data FROM ashram_info WHERE id = 1').get();
  let merged;
  if (!existing) {
    merged = updates;
    db.prepare('INSERT INTO ashram_info (id, data) VALUES (1, ?)').run(JSON.stringify(merged));
  } else {
    const prev = JSON.parse(existing.data);
    merged = {
      ...prev,
      ...updates,
      headquarters: updates.headquarters
        ? { ...(prev.headquarters || {}), ...updates.headquarters }
        : prev.headquarters
    };
    db.prepare("UPDATE ashram_info SET data = ?, updated_at = datetime('now') WHERE id = 1")
      .run(JSON.stringify(merged));
  }
  const syncStatus = await storageSync.queueAndSyncSnapshot('ASHRAM_INFO_UPDATED');
  res.json({ success: true, data: merged, message: 'Ashram info updated', storageSync: syncStatus });
});

module.exports = router;
