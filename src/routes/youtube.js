'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const { mapYoutubeVideoRow, mapChannelRow, mapDiscourseRow } = require('../db/queries');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/youtube/videos
router.get('/videos', (req, res) => {
  const rows = db.prepare('SELECT * FROM youtube_videos ORDER BY rowid ASC').all();
  res.json({ success: true, data: rows.map(mapYoutubeVideoRow) });
});

// POST /api/youtube/videos
router.post('/videos', requireAuth, async (req, res) => {
  const { youtubeId, title, category, duration, speaker, views, date, thumbnail } = req.body;
  if (!youtubeId || !title) return res.status(400).json({ success: false, error: 'youtubeId and title are required' });
  const id = `yt-${crypto.randomUUID().slice(0, 8)}`;
  const thumb = thumbnail || `https://img.youtube.com/vi/${youtubeId}/hqdefault.jpg`;
  db.prepare(`
    INSERT INTO youtube_videos (id, youtube_id, title, category, duration, speaker, views, date, thumbnail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    youtubeId.trim(),
    title.trim(),
    category || 'Kriya Yoga',
    duration || '',
    speaker || '',
    views || '0',
    date || new Date().toISOString().slice(0, 10),
    thumb
  );
  const created = mapYoutubeVideoRow(db.prepare('SELECT * FROM youtube_videos WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('YOUTUBE_VIDEO_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

// PUT /api/youtube/videos/:id
router.put('/videos/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT id FROM youtube_videos WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'Video not found' });
  const { youtubeId, title, category, duration, speaker, views, date, thumbnail } = req.body;
  db.prepare(`
    UPDATE youtube_videos SET
      youtube_id = COALESCE(?, youtube_id),
      title = COALESCE(?, title),
      category = COALESCE(?, category),
      duration = COALESCE(?, duration),
      speaker = COALESCE(?, speaker),
      views = COALESCE(?, views),
      date = COALESCE(?, date),
      thumbnail = COALESCE(?, thumbnail)
    WHERE id = ?
  `).run(
    youtubeId ?? null,
    title ?? null,
    category ?? null,
    duration ?? null,
    speaker ?? null,
    views ?? null,
    date ?? null,
    thumbnail ?? null,
    req.params.id
  );
  const updated = mapYoutubeVideoRow(db.prepare('SELECT * FROM youtube_videos WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('YOUTUBE_VIDEO_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

// DELETE /api/youtube/videos/:id
router.delete('/videos/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT id FROM youtube_videos WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'Video not found' });
  db.prepare('DELETE FROM youtube_videos WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('YOUTUBE_VIDEO_DELETED');
  res.json({ success: true, message: 'Video deleted', storageSync: syncStatus });
});

// GET /api/youtube/channel
router.get('/channel', (req, res) => {
  const row = db.prepare('SELECT * FROM channel_info WHERE id = 1').get();
  if (!row) return res.status(404).json({ success: false, error: 'Channel info not found' });
  res.json({ success: true, data: mapChannelRow(row) });
});

// PUT /api/youtube/channel
router.put('/channel', requireAuth, async (req, res) => {
  const { name, handle, url, latestVideos } = req.body;
  const exists = db.prepare('SELECT * FROM channel_info WHERE id = 1').get();
  if (exists) {
    db.prepare(`
      UPDATE channel_info SET
        name = COALESCE(?, name),
        handle = COALESCE(?, handle),
        url = COALESCE(?, url),
        latest_videos = COALESCE(?, latest_videos),
        updated_at = datetime('now')
      WHERE id = 1
    `).run(
      name ?? null,
      handle ?? null,
      url ?? null,
      latestVideos ? JSON.stringify(latestVideos) : null
    );
  } else {
    db.prepare(`
      INSERT INTO channel_info (id, name, handle, url, latest_videos)
      VALUES (1, ?, ?, ?, ?)
    `).run(
      name || 'Satyananda Sannyas Ashram - Kriyayoga',
      handle || '@SatyanandAshram',
      url || 'https://www.youtube.com/@SatyanandAshram',
      JSON.stringify(latestVideos || [])
    );
  }
  const updated = mapChannelRow(db.prepare('SELECT * FROM channel_info WHERE id = 1').get());
  const syncStatus = await storageSync.queueAndSyncSnapshot('YOUTUBE_CHANNEL_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

// GET /api/youtube/discourses
router.get('/discourses', (req, res) => {
  const rows = db.prepare('SELECT * FROM discourses ORDER BY rowid ASC').all();
  res.json({ success: true, data: rows.map(mapDiscourseRow) });
});

module.exports = router;
