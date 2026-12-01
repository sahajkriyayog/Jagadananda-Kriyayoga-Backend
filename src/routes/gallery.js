'use strict';

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('../db/database');
const { mapGalleryRow } = require('../db/queries');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

const uploadDir = path.join(db.UPLOAD_DIR, 'gallery');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `${crypto.randomUUID()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: parseInt(process.env.MAX_FILE_SIZE || '10485760', 10) },
  fileFilter: (req, file, cb) => {
    const allowedExt = /\.(jpe?g|png|gif|webp|svg)$/i;
    const allowedMime = /^image\/(jpeg|jpg|png|gif|webp|svg\+xml)$/i;
    if (allowedExt.test(file.originalname) && allowedMime.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only image files (JPG, PNG, GIF, WEBP, SVG) are allowed'));
    }
  }
});

// GET /api/gallery — public
router.get('/', (req, res) => {
  const { type, category } = req.query;
  let query = 'SELECT * FROM gallery_items';
  const conditions = [];
  const params = [];
  if (type && type !== 'all') { conditions.push('type = ?'); params.push(type); }
  if (category && category !== 'All') { conditions.push('category = ?'); params.push(category); }
  if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
  query += ' ORDER BY created_at DESC, rowid ASC';
  const rows = db.prepare(query).all(...params);
  res.json({ success: true, data: rows.map(mapGalleryRow) });
});

// POST /api/gallery — protected (URL-based photo or video)
router.post('/', requireAuth, async (req, res) => {
  const { title, category, url, thumbnail, videoUrl, youtubeId, duration, speaker, caption, date, location, featured, type } = req.body;
  if (!title || !url) return res.status(400).json({ success: false, error: 'title and url are required' });
  const id = `gal-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO gallery_items (id, type, title, category, url, thumbnail, video_url, youtube_id, duration, speaker, caption, date, location, featured)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    type || 'photo',
    title.trim(),
    category || 'Ashram & Temple',
    url.trim(),
    thumbnail ?? null,
    videoUrl ?? null,
    youtubeId ?? null,
    duration ?? null,
    speaker ?? null,
    caption || '',
    date ?? null,
    location ?? null,
    featured ? 1 : 0
  );
  const created = mapGalleryRow(db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('GALLERY_ITEM_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

// POST /api/gallery/upload — protected (multipart file upload)
router.post('/upload', requireAuth, upload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'No image file uploaded' });
  const { title, category, caption, date, location, featured } = req.body;
  const fileUrl = `/uploads/gallery/${req.file.filename}`;
  const id = `gal-${crypto.randomUUID().slice(0, 8)}`;
  const isFeatured = featured === true || featured === 'true' || featured === '1' ? 1 : 0;
  db.prepare(`
    INSERT INTO gallery_items (id, type, title, category, url, caption, date, location, featured)
    VALUES (?, 'photo', ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    (title && title.trim()) || req.file.originalname,
    category || 'Ashram & Temple',
    fileUrl,
    caption || '',
    date ?? null,
    location ?? null,
    isFeatured
  );
  const created = mapGalleryRow(db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(id));
  await storageSync.queueAndSyncMediaUpload('gallery', req.file.filename, fileUrl);
  const syncStatus = await storageSync.queueAndSyncSnapshot('GALLERY_PHOTO_UPLOADED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

// PUT /api/gallery/:id — protected
router.put('/:id', requireAuth, async (req, res) => {
  const existing = db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ success: false, error: 'Gallery item not found' });
  const { title, category, url, thumbnail, videoUrl, youtubeId, duration, speaker, caption, date, location, featured, type } = req.body;
  db.prepare(`
    UPDATE gallery_items SET
      title = COALESCE(?, title),
      category = COALESCE(?, category),
      url = COALESCE(?, url),
      thumbnail = ?,
      video_url = ?,
      youtube_id = ?,
      duration = ?,
      speaker = ?,
      caption = COALESCE(?, caption),
      date = ?,
      location = ?,
      featured = COALESCE(?, featured),
      type = COALESCE(?, type)
    WHERE id = ?
  `).run(
    title ?? null,
    category ?? null,
    url ?? null,
    thumbnail !== undefined ? (thumbnail || null) : existing.thumbnail,
    videoUrl !== undefined ? (videoUrl || null) : existing.video_url,
    youtubeId !== undefined ? (youtubeId || null) : existing.youtube_id,
    duration !== undefined ? (duration || null) : existing.duration,
    speaker !== undefined ? (speaker || null) : existing.speaker,
    caption ?? null,
    date !== undefined ? (date || null) : existing.date,
    location !== undefined ? (location || null) : existing.location,
    featured != null ? (featured ? 1 : 0) : null,
    type ?? null,
    req.params.id
  );
  const updated = mapGalleryRow(db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('GALLERY_ITEM_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

// DELETE /api/gallery/:id — protected
router.delete('/:id', requireAuth, async (req, res) => {
  const row = db.prepare('SELECT * FROM gallery_items WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ success: false, error: 'Gallery item not found' });

  const uploadMatch = /^\/uploads\/([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/.exec(row.url || '');
  if (uploadMatch) {
    const [, folder, filename] = uploadMatch;
    const filePath = path.join(db.UPLOAD_DIR, folder, filename);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    await storageSync.queueAndSyncMediaDelete(folder, filename, row.url);
  }
  db.prepare('DELETE FROM gallery_items WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('GALLERY_ITEM_DELETED');
  res.json({ success: true, message: 'Gallery item deleted', storageSync: syncStatus });
});

module.exports = router;
