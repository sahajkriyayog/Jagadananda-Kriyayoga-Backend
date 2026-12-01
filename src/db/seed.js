'use strict';

/**
 * seed.js — Admin credential bootstrap and WebsiteDataPackage DB import helper.
 * Website content lives in the database (MariaDB / SQLite), not pre-saved code files.
 */

require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const bcrypt = require('bcryptjs');
const db = require('./database');

function ensureAdminUser() {
  const existing = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(process.env.ADMIN_USERNAME || 'admin');
  const count = db.prepare('SELECT COUNT(*) AS c FROM admin_users').get().c;
  if (!existing && count === 0) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'ashram@123';
    const hash = bcrypt.hashSync(password, 10);
    db.prepare(`
      INSERT INTO admin_users (username, password, name, role)
      VALUES (?, ?, ?, ?)
    `).run(username, hash, 'Ashram Administrator', 'Super Admin');
    return true;
  }
  return false;
}

/**
 * Imports a full WebsiteDataPackage into the database inside a single transaction.
 * Used both for initial seeding (when tables are empty) and backup restore/reset.
 */
const importWebsitePackage = db.transaction((pkg, { replace = false } = {}) => {
  if (pkg.ashramInfo) {
    if (replace) db.prepare('DELETE FROM ashram_info').run();
    const exists = db.prepare('SELECT id FROM ashram_info WHERE id = 1').get();
    if (!exists) {
      db.prepare('INSERT INTO ashram_info (id, data) VALUES (1, ?)').run(JSON.stringify(pkg.ashramInfo));
    } else if (replace) {
      db.prepare('UPDATE ashram_info SET data = ?, updated_at = datetime(\'now\') WHERE id = 1')
        .run(JSON.stringify(pkg.ashramInfo));
    }
  }

  if (Array.isArray(pkg.notices)) {
    if (replace) db.prepare('DELETE FROM notices').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM notices').get().c === 0) {
      const stmt = db.prepare('INSERT INTO notices (text, sort_order) VALUES (?, ?)');
      pkg.notices.forEach((text, idx) => stmt.run(String(text), idx));
    }
  }

  if (Array.isArray(pkg.galleryItems)) {
    if (replace) db.prepare('DELETE FROM gallery_items').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM gallery_items').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO gallery_items
          (id, type, title, category, url, thumbnail, video_url, youtube_id, duration, speaker, caption, date, location, featured)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.galleryItems.forEach((item) => {
        stmt.run(
          item.id,
          item.type || 'photo',
          item.title,
          item.category || 'Ashram & Temple',
          item.url,
          item.thumbnail || null,
          item.videoUrl || null,
          item.youtubeId || null,
          item.duration || null,
          item.speaker || null,
          item.caption || '',
          item.date || null,
          item.location || null,
          item.featured ? 1 : 0
        );
      });
    }
  }

  if (Array.isArray(pkg.events)) {
    if (replace) db.prepare('DELETE FROM events').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM events').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO events (id, title, start_date, end_date, time, location, branch_id, description, category, is_upcoming, speaker)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.events.forEach((ev) => {
        stmt.run(
          ev.id,
          ev.title,
          ev.startDate,
          ev.endDate || null,
          ev.time || '',
          ev.location || '',
          ev.branchId || '',
          ev.description || '',
          ev.category || 'Special Event',
          ev.isUpcoming === false ? 0 : 1,
          ev.speaker || ''
        );
      });
    }
  }

  if (Array.isArray(pkg.branches)) {
    if (replace) db.prepare('DELETE FROM branches').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM branches').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO branches (id, name, branch_name, state, location, address, phone, email, description, about, surroundings, image, images, is_headquarters, google_maps_url, activities, lat, lng)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.branches.forEach((b) => {
        stmt.run(
          b.id,
          b.name,
          b.branchName || null,
          b.state || '',
          b.location || '',
          b.address || null,
          b.phone || null,
          b.email || null,
          b.description || '',
          b.about || null,
          b.surroundings || null,
          b.image || '',
          JSON.stringify(b.images || []),
          b.isHeadquarters ? 1 : 0,
          b.googleMapsUrl || null,
          JSON.stringify(b.activities || []),
          b.coordinates?.lat || 0,
          b.coordinates?.lng || 0
        );
      });
    }
  }

  if (Array.isArray(pkg.youtubeVideos)) {
    if (replace) db.prepare('DELETE FROM youtube_videos').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM youtube_videos').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO youtube_videos (id, youtube_id, title, category, duration, speaker, views, date, thumbnail)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.youtubeVideos.forEach((v) => {
        stmt.run(
          v.id,
          v.youtubeId,
          v.title,
          v.category || 'Kriya Yoga',
          v.duration || '',
          v.speaker || '',
          v.views || '0',
          v.date || '',
          v.thumbnail || ''
        );
      });
    }
  }

  if (pkg.channelInfo) {
    if (replace) db.prepare('DELETE FROM channel_info').run();
    if (!db.prepare('SELECT id FROM channel_info WHERE id = 1').get()) {
      db.prepare(`
        INSERT INTO channel_info (id, name, handle, url, latest_videos)
        VALUES (1, ?, ?, ?, ?)
      `).run(
        pkg.channelInfo.name || 'Satyananda Sannyas Ashram - Kriyayoga',
        pkg.channelInfo.handle || '@SatyanandAshram',
        pkg.channelInfo.url || 'https://www.youtube.com/@SatyanandAshram',
        JSON.stringify(pkg.channelInfo.latestVideos || [])
      );
    }
  }

  if (Array.isArray(pkg.discourses)) {
    if (replace) db.prepare('DELETE FROM discourses').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM discourses').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO discourses (id, title, category, speaker, description, thumbnail, youtube_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.discourses.forEach((d) => {
        stmt.run(d.id, d.title, d.category || 'Kriya Yoga', d.speaker || '', d.description || '', d.thumbnail || '', d.youtubeId || null);
      });
    }
  }

  if (Array.isArray(pkg.guruParampara)) {
    if (replace) db.prepare('DELETE FROM guru_parampara').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM guru_parampara').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO guru_parampara
          (id, name, sanskrit_name, title, title_hindi, period, image, bio, bio_hindi, key_teachings, key_teachings_hindi, quote, quote_hindi, sort_order, extra_data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.guruParampara.forEach((g) => {
        const {
          id, name, sanskritName, title, titleHindi, period, image, bio, bioHindi,
          keyTeachings, keyTeachingsHindi, quote, quoteHindi, order, ...extra
        } = g;
        stmt.run(
          id,
          name,
          sanskritName || null,
          title || '',
          titleHindi || null,
          period || '',
          image || '',
          bio || '',
          bioHindi || null,
          JSON.stringify(keyTeachings || []),
          JSON.stringify(keyTeachingsHindi || []),
          quote || '',
          quoteHindi || null,
          order || 0,
          JSON.stringify(extra || {})
        );
      });
    }
  }

  if (Array.isArray(pkg.books)) {
    if (replace) db.prepare('DELETE FROM books').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM books').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO books (id, title, author, language, pages, description, cover_image, price_inr, pdf_sample_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.books.forEach((b) => {
        stmt.run(
          b.id,
          b.title,
          b.author || '',
          b.language || 'Hindi / Sanskrit / English',
          b.pages || 200,
          b.description || '',
          b.coverImage || '',
          b.priceINR ?? null,
          b.pdfSampleUrl || null
        );
      });
    }
  }

  if (Array.isArray(pkg.testimonials)) {
    if (replace) db.prepare('DELETE FROM testimonials').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM testimonials').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO testimonials (id, name, location, association_years, quote, full_story, role_or_profession)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.testimonials.forEach((t) => {
        stmt.run(t.id, t.name, t.location || '', t.associationYears || 0, t.quote, t.fullStory || '', t.roleOrProfession || null);
      });
    }
  }

  if (Array.isArray(pkg.faqs)) {
    if (replace) db.prepare('DELETE FROM faqs').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM faqs').get().c === 0) {
      const stmt = db.prepare('INSERT INTO faqs (id, question, answer, category) VALUES (?, ?, ?, ?)');
      pkg.faqs.forEach((f) => stmt.run(f.id, f.question, f.answer, f.category || 'General'));
    }
  }

  if (Array.isArray(pkg.teachings)) {
    if (replace) db.prepare('DELETE FROM teachings').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM teachings').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO teachings (id, title, hindi_title, bengali_title, subtitle, short_description, full_description, icon_name, benefits, practice_overview, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.teachings.forEach((t, idx) => {
        stmt.run(
          t.id,
          t.title,
          t.hindiTitle || null,
          t.bengaliTitle || null,
          t.subtitle || '',
          t.shortDescription || '',
          t.fullDescription || '',
          t.iconName || 'Sparkles',
          JSON.stringify(t.benefits || []),
          t.practiceOverview || '',
          idx
        );
      });
    }
  }

  if (Array.isArray(pkg.youtubePlaylists)) {
    if (replace) db.prepare('DELETE FROM youtube_playlists').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM youtube_playlists').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO youtube_playlists (id, playlist_id, title, url, video_count, description, thumbnail, featured_video_ids, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.youtubePlaylists.forEach((p, idx) => {
        stmt.run(
          p.id,
          p.playlistId,
          p.title,
          p.url || '',
          p.videoCount || 0,
          p.description || '',
          p.thumbnail || '',
          JSON.stringify(p.featuredVideoIds || []),
          idx
        );
      });
    }
  }

  if (Array.isArray(pkg.hqPhotos)) {
    if (replace) db.prepare('DELETE FROM hq_photos').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM hq_photos').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO hq_photos (id, title, caption, description, category, image_url, alt, aspect_ratio, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.hqPhotos.forEach((ph, idx) => {
        stmt.run(
          ph.id,
          ph.title,
          ph.caption || '',
          ph.description || '',
          ph.category || '',
          ph.imageUrl,
          ph.alt || '',
          ph.aspectRatio || '4:3',
          idx
        );
      });
    }
  }

  if (Array.isArray(pkg.hqLandmarkAlbums)) {
    if (replace) db.prepare('DELETE FROM hq_landmark_albums').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM hq_landmark_albums').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO hq_landmark_albums (id, number, title, subtitle, description, cover_image, is_video, video_embed_url, video_link, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.hqLandmarkAlbums.forEach((a, idx) => {
        stmt.run(
          a.id,
          a.number || '',
          a.title,
          a.subtitle || '',
          a.description || '',
          a.coverImage || '',
          a.isVideo ? 1 : 0,
          a.videoEmbedUrl || null,
          a.videoLink || null,
          idx
        );
      });
    }
  }

  if (Array.isArray(pkg.audioTracks)) {
    if (replace) db.prepare('DELETE FROM audio_tracks').run();
    if (db.prepare('SELECT COUNT(*) AS c FROM audio_tracks').get().c === 0) {
      const stmt = db.prepare(`
        INSERT INTO audio_tracks (id, title, sanskrit_title, duration, file_name, audio_url, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      pkg.audioTracks.forEach((tr, idx) => {
        stmt.run(
          tr.id,
          tr.title,
          tr.sanskritTitle || '',
          tr.duration || '',
          tr.fileName || '',
          tr.audioUrl,
          idx
        );
      });
    }
  }
});

/**
 * Ensures the admin credential row exists if admin_users is completely empty.
 * Content itself is stored strictly in the database (MariaDB / SQLite) rather than auto-seeded from files.
 */
function ensureSeeded() {
  return ensureAdminUser();
}

if (require.main === module) {
  console.log('Ensuring administrator account exists in database...');
  const createdAdmin = ensureSeeded();
  if (createdAdmin) {
    console.log('✅ Default admin user created');
  } else {
    console.log('ℹ️  Admin user already exists');
  }
}

module.exports = { ensureSeeded, importWebsitePackage };
