'use strict';

const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const os = require('os');

/**
 * Resolves a writable directory path, falling back to OS temp directory
 * if the deployment filesystem is read-only (e.g. Vercel-like platforms).
 */
function resolveWritableDir(envValue, defaultDir, tempSubdir) {
  if (envValue) {
    fs.mkdirSync(envValue, { recursive: true });
    return path.resolve(envValue);
  }
  try {
    fs.mkdirSync(defaultDir, { recursive: true });
    fs.accessSync(defaultDir, fs.constants.W_OK);
    return path.resolve(defaultDir);
  } catch {
    const tmpDir = path.join(os.tmpdir(), tempSubdir);
    fs.mkdirSync(tmpDir, { recursive: true });
    return tmpDir;
  }
}

const dataDir = resolveWritableDir(
  process.env.DB_DIR,
  path.join(__dirname, '../../data'),
  'sahaj-kriyayoga-data'
);
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(dataDir, 'ashram.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const UPLOAD_DIR = resolveWritableDir(
  process.env.UPLOAD_DIR,
  path.join(__dirname, '../../uploads'),
  'sahaj-kriyayoga-uploads'
);

const db = new DatabaseSync(DB_PATH);

// Enable WAL mode and foreign keys
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

/**
 * Synchronous transaction helper supporting nested SAVEPOINT transactions.
 */
let txDepth = 0;

db.transaction = function transaction(fn) {
  return (...args) => {
    const isOuter = txDepth === 0;
    const spName = isOuter ? null : `sp_${txDepth}`;
    txDepth += 1;
    db.exec(isOuter ? 'BEGIN' : `SAVEPOINT ${spName}`);
    try {
      const result = fn(...args);
      db.exec(isOuter ? 'COMMIT' : `RELEASE SAVEPOINT ${spName}`);
      return result;
    } catch (err) {
      db.exec(isOuter ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${spName}`);
      if (!isOuter) db.exec(`RELEASE SAVEPOINT ${spName}`);
      throw err;
    } finally {
      txDepth -= 1;
    }
  };
};

// ============================================================
// SCHEMA
// ============================================================
db.exec(`
  CREATE TABLE IF NOT EXISTS admin_users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    username    TEXT    UNIQUE NOT NULL,
    password    TEXT    NOT NULL,
    name        TEXT    NOT NULL DEFAULT 'Ashram Administrator',
    role        TEXT    NOT NULL DEFAULT 'Super Admin',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ashram_info (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    data        TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS notices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    text        TEXT    NOT NULL,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS gallery_items (
    id          TEXT    PRIMARY KEY,
    type        TEXT    NOT NULL DEFAULT 'photo',
    title       TEXT    NOT NULL,
    category    TEXT    NOT NULL DEFAULT 'Ashram & Temple',
    url         TEXT    NOT NULL,
    thumbnail   TEXT,
    video_url   TEXT,
    youtube_id  TEXT,
    duration    TEXT,
    speaker     TEXT,
    caption     TEXT    NOT NULL DEFAULT '',
    date        TEXT,
    location    TEXT,
    featured    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id          TEXT    PRIMARY KEY,
    title       TEXT    NOT NULL,
    start_date  TEXT    NOT NULL,
    end_date    TEXT,
    time        TEXT    NOT NULL,
    location    TEXT    NOT NULL,
    branch_id   TEXT    NOT NULL DEFAULT '',
    description TEXT    NOT NULL DEFAULT '',
    category    TEXT    NOT NULL DEFAULT 'Special Event',
    is_upcoming INTEGER NOT NULL DEFAULT 1,
    speaker     TEXT    NOT NULL DEFAULT '',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS branches (
    id              TEXT    PRIMARY KEY,
    name            TEXT    NOT NULL,
    branch_name     TEXT,
    state           TEXT    NOT NULL,
    location        TEXT    NOT NULL,
    address         TEXT,
    phone           TEXT,
    email           TEXT,
    description     TEXT    NOT NULL DEFAULT '',
    about           TEXT,
    surroundings    TEXT,
    image           TEXT    NOT NULL DEFAULT '',
    images          TEXT    DEFAULT '[]',
    is_headquarters INTEGER NOT NULL DEFAULT 0,
    google_maps_url TEXT,
    activities      TEXT    DEFAULT '[]',
    lat             REAL    NOT NULL DEFAULT 0,
    lng             REAL    NOT NULL DEFAULT 0,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS youtube_videos (
    id          TEXT    PRIMARY KEY,
    youtube_id  TEXT    NOT NULL,
    title       TEXT    NOT NULL,
    category    TEXT    NOT NULL DEFAULT 'Kriya Yoga',
    duration    TEXT    NOT NULL DEFAULT '',
    speaker     TEXT    NOT NULL DEFAULT '',
    views       TEXT    NOT NULL DEFAULT '0',
    date        TEXT    NOT NULL,
    thumbnail   TEXT    NOT NULL DEFAULT '',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS channel_info (
    id              INTEGER PRIMARY KEY CHECK (id = 1),
    name            TEXT    NOT NULL DEFAULT 'Satyananda Sannyas Ashram - Kriyayoga',
    handle          TEXT    NOT NULL DEFAULT '@SatyanandAshram',
    url             TEXT    NOT NULL DEFAULT 'https://www.youtube.com/@SatyanandAshram',
    latest_videos   TEXT    NOT NULL DEFAULT '[]',
    updated_at      TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS discourses (
    id          TEXT    PRIMARY KEY,
    title       TEXT    NOT NULL,
    category    TEXT    NOT NULL DEFAULT 'Kriya Yoga',
    speaker     TEXT    NOT NULL DEFAULT '',
    description TEXT    NOT NULL DEFAULT '',
    thumbnail   TEXT    NOT NULL DEFAULT '',
    youtube_id  TEXT,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS guru_parampara (
    id                  TEXT    PRIMARY KEY,
    name                TEXT    NOT NULL,
    sanskrit_name       TEXT,
    title               TEXT    NOT NULL DEFAULT '',
    title_hindi         TEXT,
    period              TEXT    NOT NULL DEFAULT '',
    image               TEXT    NOT NULL DEFAULT '',
    bio                 TEXT    NOT NULL DEFAULT '',
    bio_hindi           TEXT,
    key_teachings       TEXT    DEFAULT '[]',
    key_teachings_hindi TEXT    DEFAULT '[]',
    quote               TEXT    NOT NULL DEFAULT '',
    quote_hindi         TEXT,
    sort_order          INTEGER NOT NULL DEFAULT 0,
    extra_data          TEXT    DEFAULT '{}',
    created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS books (
    id             TEXT    PRIMARY KEY,
    title          TEXT    NOT NULL,
    author         TEXT    NOT NULL,
    language       TEXT    NOT NULL DEFAULT 'English',
    pages          INTEGER NOT NULL DEFAULT 0,
    description    TEXT    NOT NULL DEFAULT '',
    cover_image    TEXT    NOT NULL DEFAULT '',
    price_inr      REAL,
    pdf_sample_url TEXT,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS testimonials (
    id                 TEXT    PRIMARY KEY,
    name               TEXT    NOT NULL,
    location           TEXT    NOT NULL,
    association_years  INTEGER NOT NULL DEFAULT 0,
    quote              TEXT    NOT NULL,
    full_story         TEXT    NOT NULL DEFAULT '',
    role_or_profession TEXT,
    created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS faqs (
    id          TEXT    PRIMARY KEY,
    question    TEXT    NOT NULL,
    answer      TEXT    NOT NULL,
    category    TEXT    NOT NULL DEFAULT 'General',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS teachings (
    id                TEXT    PRIMARY KEY,
    title             TEXT    NOT NULL,
    hindi_title       TEXT,
    bengali_title     TEXT,
    subtitle          TEXT    NOT NULL DEFAULT '',
    short_description TEXT    NOT NULL DEFAULT '',
    full_description  TEXT    NOT NULL DEFAULT '',
    icon_name         TEXT    NOT NULL DEFAULT 'Sparkles',
    benefits          TEXT    NOT NULL DEFAULT '[]',
    practice_overview TEXT    NOT NULL DEFAULT '',
    sort_order        INTEGER NOT NULL DEFAULT 0,
    created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS youtube_playlists (
    id                 TEXT    PRIMARY KEY,
    playlist_id        TEXT    NOT NULL,
    title              TEXT    NOT NULL,
    url                TEXT    NOT NULL DEFAULT '',
    video_count        INTEGER NOT NULL DEFAULT 0,
    description        TEXT    NOT NULL DEFAULT '',
    thumbnail          TEXT    NOT NULL DEFAULT '',
    featured_video_ids TEXT    NOT NULL DEFAULT '[]',
    sort_order         INTEGER NOT NULL DEFAULT 0,
    created_at         TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS hq_photos (
    id           TEXT    PRIMARY KEY,
    title        TEXT    NOT NULL,
    caption      TEXT    NOT NULL DEFAULT '',
    description  TEXT    NOT NULL DEFAULT '',
    category     TEXT    NOT NULL DEFAULT '',
    image_url    TEXT    NOT NULL,
    alt          TEXT    NOT NULL DEFAULT '',
    aspect_ratio TEXT    NOT NULL DEFAULT '4:3',
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS hq_landmark_albums (
    id              TEXT    PRIMARY KEY,
    number          TEXT    NOT NULL DEFAULT '',
    title           TEXT    NOT NULL,
    subtitle        TEXT    NOT NULL DEFAULT '',
    description     TEXT    NOT NULL DEFAULT '',
    cover_image     TEXT    NOT NULL DEFAULT '',
    is_video        INTEGER NOT NULL DEFAULT 0,
    video_embed_url TEXT,
    video_link      TEXT,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS audio_tracks (
    id             TEXT    PRIMARY KEY,
    title          TEXT    NOT NULL,
    sanskrit_title TEXT    NOT NULL DEFAULT '',
    duration       TEXT    NOT NULL DEFAULT '',
    file_name      TEXT    NOT NULL DEFAULT '',
    audio_url      TEXT    NOT NULL,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- Scaling tables: public submissions & inquiries
  CREATE TABLE IF NOT EXISTS contact_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_uid    TEXT,
    name        TEXT    NOT NULL,
    phone       TEXT    NOT NULL,
    email       TEXT,
    city        TEXT,
    purpose     TEXT    NOT NULL DEFAULT 'General Inquiry',
    message     TEXT    NOT NULL,
    is_read     INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS event_registrations (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_uid    TEXT,
    event_id    TEXT    NOT NULL DEFAULT '',
    event_title TEXT    NOT NULL,
    name        TEXT    NOT NULL,
    phone       TEXT    NOT NULL,
    city        TEXT,
    status      TEXT    NOT NULL DEFAULT 'pending',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS visit_requests (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_uid      TEXT,
    branch_id     TEXT    NOT NULL DEFAULT '',
    branch_name   TEXT    NOT NULL,
    name          TEXT    NOT NULL,
    phone         TEXT    NOT NULL,
    email         TEXT,
    visit_date    TEXT,
    visitor_count TEXT    NOT NULL DEFAULT '1',
    message       TEXT,
    status        TEXT    NOT NULL DEFAULT 'pending',
    created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS book_orders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_uid    TEXT,
    book_id     TEXT    NOT NULL DEFAULT '',
    book_title  TEXT    NOT NULL,
    name        TEXT    NOT NULL,
    phone       TEXT    NOT NULL,
    address     TEXT    NOT NULL,
    status      TEXT    NOT NULL DEFAULT 'pending',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS newsletter_subscribers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_uid    TEXT,
    email       TEXT    UNIQUE NOT NULL,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- External Spring Boot Home Lab Sync Outbox & Metadata
  CREATE TABLE IF NOT EXISTS sync_outbox (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    op_type     TEXT    NOT NULL,
    op_key      TEXT    NOT NULL,
    payload     TEXT    NOT NULL DEFAULT '{}',
    attempts    INTEGER NOT NULL DEFAULT 0,
    last_error  TEXT,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    UNIQUE(op_type, op_key)
  );

  CREATE TABLE IF NOT EXISTS sync_metadata (
    id                INTEGER PRIMARY KEY CHECK (id = 1),
    last_pulled_at    TEXT,
    last_pushed_at    TEXT,
    remote_revision   INTEGER NOT NULL DEFAULT 0,
    springboot_online INTEGER NOT NULL DEFAULT 0,
    last_error        TEXT,
    updated_at        TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  INSERT OR IGNORE INTO sync_metadata (id) VALUES (1);
`);

// Safe migration: ensure sync_uid exists & is backfilled on pre-existing submission tables
const submissionTables = [
  'contact_messages',
  'event_registrations',
  'visit_requests',
  'book_orders',
  'newsletter_subscribers'
];

for (const table of submissionTables) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  const hasSyncUid = cols.some((c) => c.name === 'sync_uid');
  if (!hasSyncUid) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN sync_uid TEXT`);
  }
  const missing = db.prepare(`SELECT id FROM ${table} WHERE sync_uid IS NULL OR sync_uid = ''`).all();
  if (missing.length > 0) {
    const upd = db.prepare(`UPDATE ${table} SET sync_uid = ? WHERE id = ?`);
    for (const row of missing) {
      upd.run(crypto.randomUUID(), row.id);
    }
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${table}_sync_uid ON ${table}(sync_uid)`);
}

db.DB_PATH = DB_PATH;
db.UPLOAD_DIR = UPLOAD_DIR;

module.exports = db;
