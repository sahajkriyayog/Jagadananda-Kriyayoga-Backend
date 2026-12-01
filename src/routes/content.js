'use strict';

const express = require('express');
const crypto = require('crypto');
const db = require('../db/database');
const {
  mapBookRow,
  mapTestimonialRow,
  mapFaqRow,
  mapTeachingRow,
  mapYoutubePlaylistRow,
  mapHqPhotoRow,
  mapHqAlbumRow,
  mapAudioTrackRow
} = require('../db/queries');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// ── Books ────────────────────────────────────────────────────
router.get('/books', (req, res) => {
  res.json({ success: true, data: db.prepare('SELECT * FROM books ORDER BY rowid ASC').all().map(mapBookRow) });
});

router.post('/books', requireAuth, async (req, res) => {
  const { title, author, language, pages, description, coverImage, priceINR, pdfSampleUrl } = req.body;
  if (!title || !author) return res.status(400).json({ success: false, error: 'title and author required' });
  const id = `book-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO books (id, title, author, language, pages, description, cover_image, price_inr, pdf_sample_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, title.trim(), author.trim(), language || 'English', pages ?? 0, description || '', coverImage || '', priceINR ?? null, pdfSampleUrl || null);
  const created = mapBookRow(db.prepare('SELECT * FROM books WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('BOOK_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

router.put('/books/:id', requireAuth, async (req, res) => {
  const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ success: false, error: 'Book not found' });
  const { title, author, language, pages, description, coverImage, priceINR, pdfSampleUrl } = req.body;
  db.prepare(`
    UPDATE books SET
      title = COALESCE(?, title),
      author = COALESCE(?, author),
      language = COALESCE(?, language),
      pages = COALESCE(?, pages),
      description = COALESCE(?, description),
      cover_image = COALESCE(?, cover_image),
      price_inr = ?,
      pdf_sample_url = ?
    WHERE id = ?
  `).run(
    title ?? null,
    author ?? null,
    language ?? null,
    pages ?? null,
    description ?? null,
    coverImage ?? null,
    priceINR !== undefined ? (priceINR ?? null) : existing.price_inr,
    pdfSampleUrl !== undefined ? (pdfSampleUrl || null) : existing.pdf_sample_url,
    req.params.id
  );
  const updated = mapBookRow(db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('BOOK_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

router.delete('/books/:id', requireAuth, async (req, res) => {
  if (!db.prepare('SELECT id FROM books WHERE id = ?').get(req.params.id)) return res.status(404).json({ success: false, error: 'Book not found' });
  db.prepare('DELETE FROM books WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('BOOK_DELETED');
  res.json({ success: true, message: 'Book deleted', storageSync: syncStatus });
});

// ── Testimonials ─────────────────────────────────────────────
router.get('/testimonials', (req, res) => {
  res.json({ success: true, data: db.prepare('SELECT * FROM testimonials ORDER BY created_at DESC, rowid ASC').all().map(mapTestimonialRow) });
});

router.post('/testimonials', requireAuth, async (req, res) => {
  const { name, location, associationYears, quote, fullStory, roleOrProfession } = req.body;
  if (!name || !quote) return res.status(400).json({ success: false, error: 'name and quote required' });
  const id = `test-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare(`
    INSERT INTO testimonials (id, name, location, association_years, quote, full_story, role_or_profession)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, name.trim(), location || '', associationYears ?? 0, quote.trim(), fullStory || '', roleOrProfession || null);
  const created = mapTestimonialRow(db.prepare('SELECT * FROM testimonials WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('TESTIMONIAL_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

router.put('/testimonials/:id', requireAuth, async (req, res) => {
  const existing = db.prepare('SELECT * FROM testimonials WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ success: false, error: 'Testimonial not found' });
  const { name, location, associationYears, quote, fullStory, roleOrProfession } = req.body;
  db.prepare(`
    UPDATE testimonials SET
      name = COALESCE(?, name),
      location = COALESCE(?, location),
      association_years = COALESCE(?, association_years),
      quote = COALESCE(?, quote),
      full_story = COALESCE(?, full_story),
      role_or_profession = ?
    WHERE id = ?
  `).run(
    name ?? null,
    location ?? null,
    associationYears ?? null,
    quote ?? null,
    fullStory ?? null,
    roleOrProfession !== undefined ? (roleOrProfession || null) : existing.role_or_profession,
    req.params.id
  );
  const updated = mapTestimonialRow(db.prepare('SELECT * FROM testimonials WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('TESTIMONIAL_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

router.delete('/testimonials/:id', requireAuth, async (req, res) => {
  if (!db.prepare('SELECT id FROM testimonials WHERE id = ?').get(req.params.id)) return res.status(404).json({ success: false, error: 'Testimonial not found' });
  db.prepare('DELETE FROM testimonials WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('TESTIMONIAL_DELETED');
  res.json({ success: true, message: 'Testimonial deleted', storageSync: syncStatus });
});

// ── FAQs ─────────────────────────────────────────────────────
router.get('/faqs', (req, res) => {
  res.json({ success: true, data: db.prepare('SELECT * FROM faqs ORDER BY rowid ASC').all().map(mapFaqRow) });
});

router.post('/faqs', requireAuth, async (req, res) => {
  const { question, answer, category } = req.body;
  if (!question || !answer) return res.status(400).json({ success: false, error: 'question and answer required' });
  const id = `faq-${crypto.randomUUID().slice(0, 8)}`;
  db.prepare('INSERT INTO faqs (id, question, answer, category) VALUES (?, ?, ?, ?)').run(id, question.trim(), answer.trim(), category || 'General');
  const created = mapFaqRow(db.prepare('SELECT * FROM faqs WHERE id = ?').get(id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('FAQ_ADDED');
  res.status(201).json({ success: true, data: created, storageSync: syncStatus });
});

router.put('/faqs/:id', requireAuth, async (req, res) => {
  const r = db.prepare('SELECT id FROM faqs WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ success: false, error: 'FAQ not found' });
  const { question, answer, category } = req.body;
  db.prepare('UPDATE faqs SET question = COALESCE(?, question), answer = COALESCE(?, answer), category = COALESCE(?, category) WHERE id = ?')
    .run(question ?? null, answer ?? null, category ?? null, req.params.id);
  const updated = mapFaqRow(db.prepare('SELECT * FROM faqs WHERE id = ?').get(req.params.id));
  const syncStatus = await storageSync.queueAndSyncSnapshot('FAQ_UPDATED');
  res.json({ success: true, data: updated, storageSync: syncStatus });
});

router.delete('/faqs/:id', requireAuth, async (req, res) => {
  if (!db.prepare('SELECT id FROM faqs WHERE id = ?').get(req.params.id)) return res.status(404).json({ success: false, error: 'FAQ not found' });
  db.prepare('DELETE FROM faqs WHERE id = ?').run(req.params.id);
  const syncStatus = await storageSync.queueAndSyncSnapshot('FAQ_DELETED');
  res.json({ success: true, message: 'FAQ deleted', storageSync: syncStatus });
});

// ── Teachings, Playlists, HQ Photos & Albums, Audio Tracks ───
router.get('/teachings', (req, res) => {
  res.json({ success: true, data: db.prepare('SELECT * FROM teachings ORDER BY sort_order ASC, rowid ASC').all().map(mapTeachingRow) });
});

router.get('/youtube-playlists', (req, res) => {
  res.json({ success: true, data: db.prepare('SELECT * FROM youtube_playlists ORDER BY sort_order ASC, rowid ASC').all().map(mapYoutubePlaylistRow) });
});

router.get('/hq-photos', (req, res) => {
  res.json({
    success: true,
    data: {
      photos: db.prepare('SELECT * FROM hq_photos ORDER BY sort_order ASC, rowid ASC').all().map(mapHqPhotoRow),
      albums: db.prepare('SELECT * FROM hq_landmark_albums ORDER BY sort_order ASC, rowid ASC').all().map(mapHqAlbumRow)
    }
  });
});

router.get('/audio-tracks', (req, res) => {
  res.json({ success: true, data: db.prepare('SELECT * FROM audio_tracks ORDER BY sort_order ASC, rowid ASC').all().map(mapAudioTrackRow) });
});

module.exports = router;
