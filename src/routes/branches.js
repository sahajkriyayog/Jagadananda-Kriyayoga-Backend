'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const { mapBranchRow } = require('../db/queries');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/branches
router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM branches ORDER BY is_headquarters DESC, rowid ASC').all();
  res.json({ success: true, data: rows.map(mapBranchRow) });
});

// POST /api/branches
router.post('/', requireAuth, async (req, res) => {
  const { name, branchName, state, location, address, phone, email, description, about, surroundings, image, images, isHeadquarters, googleMapsUrl, activities, coordinates } = req.body;
  if (!name || !state) return res.status(400).json({ success: false, error: 'name and state are required' });
  const id = `branch-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO branches (id, name, branch_name, state, location, address, phone, email, description, about, surroundings, image, images, is_headquarters, google_maps_url, activities, lat, lng)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    name.trim(),
    branchName ?? null,
    state.trim(),
    location || '',
    address ?? null,
    phone ?? null,
    email ?? null,
    description || '',
    about ?? null,
    surroundings ?? null,
    image || '',
    JSON.stringify(images || []),
    isHeadquarters ? 1 : 0,
    googleMapsUrl ?? null,
    JSON.stringify(activities || []),
    coordinates?.lat ?? 0,
    coordinates?.lng ?? 0
  );
  const created = mapBranchRow(db.prepare('SELECT * FROM branches WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('BRANCH_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

// PUT /api/branches/:id
router.put('/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT * FROM branches WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'Branch not found' });
  const b = req.body;
  db.prepare(`
    UPDATE branches SET
      name = COALESCE(?, name),
      branch_name = ?,
      state = COALESCE(?, state),
      location = COALESCE(?, location),
      address = ?,
      phone = ?,
      email = ?,
      description = COALESCE(?, description),
      about = ?,
      surroundings = ?,
      image = COALESCE(?, image),
      images = COALESCE(?, images),
      is_headquarters = COALESCE(?, is_headquarters),
      google_maps_url = ?,
      activities = COALESCE(?, activities),
      lat = COALESCE(?, lat),
      lng = COALESCE(?, lng)
    WHERE id = ?
  `).run(
    b.name ?? null,
    b.branchName !== undefined ? (b.branchName || null) : r.branch_name,
    b.state ?? null,
    b.location ?? null,
    b.address !== undefined ? (b.address || null) : r.address,
    b.phone !== undefined ? (b.phone || null) : r.phone,
    b.email !== undefined ? (b.email || null) : r.email,
    b.description ?? null,
    b.about !== undefined ? (b.about || null) : r.about,
    b.surroundings !== undefined ? (b.surroundings || null) : r.surroundings,
    b.image ?? null,
    b.images ? JSON.stringify(b.images) : null,
    b.isHeadquarters != null ? (b.isHeadquarters ? 1 : 0) : null,
    b.googleMapsUrl !== undefined ? (b.googleMapsUrl || null) : r.google_maps_url,
    b.activities ? JSON.stringify(b.activities) : null,
    b.coordinates?.lat ?? null,
    b.coordinates?.lng ?? null,
    req.params.id
  );
  const updated = mapBranchRow(db.prepare('SELECT * FROM branches WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('BRANCH_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

// DELETE /api/branches/:id
router.delete('/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT id FROM branches WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'Branch not found' });
  db.prepare('DELETE FROM branches WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('BRANCH_DELETED');
  res.json({ success: true, message: 'Branch deleted', storageSync: syncStatus });
});

module.exports = router;
