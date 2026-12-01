'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const { mapGuruRow } = require('../db/queries');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/guru-parampara
router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM guru_parampara ORDER BY sort_order ASC').all();
  res.json({ success: true, data: rows.map(mapGuruRow) });
});

// POST /api/guru-parampara
router.post('/', requireAuth, async (req, res) => {
  const { name, sanskritName, title, titleHindi, period, image, bio, bioHindi, keyTeachings, keyTeachingsHindi, quote, quoteHindi, order, ...extra } = req.body;
  if (!name) return res.status(400).json({ success: false, error: 'name is required' });
  const id = `guru-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO guru_parampara (id, name, sanskrit_name, title, title_hindi, period, image, bio, bio_hindi, key_teachings, key_teachings_hindi, quote, quote_hindi, sort_order, extra_data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name.trim(),
    sanskritName ?? null,
    title || '',
    titleHindi ?? null,
    period || '',
    image || '',
    bio || '',
    bioHindi ?? null,
    JSON.stringify(keyTeachings || []),
    JSON.stringify(keyTeachingsHindi || []),
    quote || '',
    quoteHindi ?? null,
    order ?? 0,
    JSON.stringify(extra)
  );
  const created = mapGuruRow(db.prepare('SELECT * FROM guru_parampara WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('GURU_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

// PUT /api/guru-parampara/:id
router.put('/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT * FROM guru_parampara WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'Guru not found' });
  const { name, sanskritName, title, titleHindi, period, image, bio, bioHindi, keyTeachings, keyTeachingsHindi, quote, quoteHindi, order, ...extra } = req.body;
  const existingExtra = JSON.parse(r.extra_data || '{}');
  const mergedExtra = { ...existingExtra, ...extra };
  db.prepare(`
    UPDATE guru_parampara SET
      name = COALESCE(?, name),
      sanskrit_name = ?,
      title = COALESCE(?, title),
      title_hindi = ?,
      period = COALESCE(?, period),
      image = COALESCE(?, image),
      bio = COALESCE(?, bio),
      bio_hindi = ?,
      key_teachings = COALESCE(?, key_teachings),
      key_teachings_hindi = COALESCE(?, key_teachings_hindi),
      quote = COALESCE(?, quote),
      quote_hindi = ?,
      sort_order = COALESCE(?, sort_order),
      extra_data = ?
    WHERE id = ?
  `).run(
    name ?? null,
    sanskritName !== undefined ? (sanskritName || null) : r.sanskrit_name,
    title ?? null,
    titleHindi !== undefined ? (titleHindi || null) : r.title_hindi,
    period ?? null,
    image ?? null,
    bio ?? null,
    bioHindi !== undefined ? (bioHindi || null) : r.bio_hindi,
    keyTeachings ? JSON.stringify(keyTeachings) : null,
    keyTeachingsHindi ? JSON.stringify(keyTeachingsHindi) : null,
    quote ?? null,
    quoteHindi !== undefined ? (quoteHindi || null) : r.quote_hindi,
    order ?? null,
    JSON.stringify(mergedExtra),
    req.params.id
  );
  const updated = mapGuruRow(db.prepare('SELECT * FROM guru_parampara WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('GURU_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

module.exports = router;
