'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const { mapEventRow } = require('../db/queries');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/events
router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM events ORDER BY start_date ASC, rowid ASC').all();
  res.json({ success: true, data: rows.map(mapEventRow) });
});

// POST /api/events
router.post('/', requireAuth, async (req, res) => {
  const { title, startDate, endDate, time, location, branchId, description, category, isUpcoming, speaker } = req.body;
  if (!title || !startDate || !time) {
    return res.status(400).json({ success: false, error: 'title, startDate and time are required' });
  }
  const id = `evt-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO events (id, title, start_date, end_date, time, location, branch_id, description, category, is_upcoming, speaker)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    title.trim(),
    startDate,
    endDate || null,
    time.trim(),
    location || '',
    branchId || '',
    description || '',
    category || 'Special Event',
    isUpcoming === false ? 0 : 1,
    speaker || ''
  );
  const created = mapEventRow(db.prepare('SELECT * FROM events WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('EVENT_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

// PUT /api/events/:id
router.put('/:id', requireAuth, async (req, res) => {
  const existing = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ success: false, error: 'Event not found' });
  const { title, startDate, endDate, time, location, branchId, description, category, isUpcoming, speaker } = req.body;
  db.prepare(`
    UPDATE events SET
      title = COALESCE(?, title),
      start_date = COALESCE(?, start_date),
      end_date = ?,
      time = COALESCE(?, time),
      location = COALESCE(?, location),
      branch_id = COALESCE(?, branch_id),
      description = COALESCE(?, description),
      category = COALESCE(?, category),
      is_upcoming = COALESCE(?, is_upcoming),
      speaker = COALESCE(?, speaker)
    WHERE id = ?
  `).run(
    title ?? null,
    startDate ?? null,
    endDate !== undefined ? (endDate || null) : existing.end_date,
    time ?? null,
    location ?? null,
    branchId ?? null,
    description ?? null,
    category ?? null,
    isUpcoming != null ? (isUpcoming ? 1 : 0) : null,
    speaker ?? null,
    req.params.id
  );
  const updated = mapEventRow(db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('EVENT_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

// DELETE /api/events/:id
router.delete('/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT id FROM events WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'Event not found' });
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('EVENT_DELETED');
  res.json({ success: true, message: 'Event deleted', storageSync: syncStatus });
});

module.exports = router;
