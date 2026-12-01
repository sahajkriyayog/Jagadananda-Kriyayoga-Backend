'use strict';

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const db = require('./db/database');
const storageSync = require('./services/storageSync');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const PORT = process.env.PORT || 5000;

// Parse allowed CORS origins (comma-separated in .env)
const rawOrigins = process.env.CORS_ORIGIN || 'https://home.jagadanandakriyayoga.workers.dev,http://localhost:3000,http://localhost:5173';
const allowedOrigins = rawOrigins
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

// ── Security & CORS Middleware ───────────────────────────────
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(cors({
  origin(origin, callback) {
    const normalized = origin ? origin.replace(/\/+$/, '') : origin;
    if (!normalized || allowedOrigins.includes('*') || allowedOrigins.includes(normalized)) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked origin: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Ensure cold-start hydration from Spring Boot Home Lab storage before handling API traffic
app.use('/api', async (req, res, next) => {
  if (req.path === '/health') return next();
  try {
    await storageSync.ensureInitialized();
    next();
  } catch (err) {
    next(err);
  }
});

// Lazy-cache fallback for uploaded media files missing after cloud restart
app.use('/uploads', async (req, res, next) => {
  const relPath = `/uploads${req.path}`;
  const diskPath = path.join(db.UPLOAD_DIR, req.path);
  if (!fs.existsSync(diskPath)) {
    await storageSync.fetchMediaIfMissing(relPath);
  }
  next();
}, express.static(db.UPLOAD_DIR));

// ── Health check ─────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  const row = db.prepare('SELECT 1 AS ok').get();
  if (row?.ok !== 1) {
    return res.status(503).json({ success: false, status: 'unavailable' });
  }
  res.json({
    success: true,
    status: 'ok',
    timestamp: new Date().toISOString()
  });
});

// ── API Routes ───────────────────────────────────────────────
app.use('/api/bootstrap',      require('./routes/bootstrap'));
app.use('/api/auth',           require('./routes/auth'));
app.use('/api/ashram-info',    require('./routes/ashramInfo'));
app.use('/api/notices',        require('./routes/notices'));
app.use('/api/gallery',        require('./routes/gallery'));
app.use('/api/events',         require('./routes/events'));
app.use('/api/branches',       require('./routes/branches'));
app.use('/api/youtube',        require('./routes/youtube'));
app.use('/api/guru-parampara', require('./routes/guruParampara'));
app.use('/api/contact',        require('./routes/contact'));
app.use('/api/backup',         require('./routes/backup'));
app.use('/api/storage',        require('./routes/storage'));
app.use('/api',                require('./routes/content'));      // books, testimonials, faqs
app.use('/api',                require('./routes/submissions'));  // registrations, visits, book-orders, newsletter

// ── 404 handler ──────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, error: `Route ${req.method} ${req.path} not found` });
});

// ── Global error handler ─────────────────────────────────────
app.use((err, req, res, _next) => {
  console.error('[Error]', err.message);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ success: false, error: 'File too large. Maximum 10 MB allowed.' });
  }
  const status = err.status || 500;
  const message = status >= 500 && process.env.NODE_ENV === 'production'
    ? 'Internal server error'
    : (err.message || 'Internal server error');
  res.status(status).json({ success: false, error: message });
});

// ── Start ─────────────────────────────────────────────────────
if (require.main === module) {
  storageSync.ensureInitialized()
    .then(() => {
      storageSync.startBackgroundSyncWorker();
      app.listen(PORT, () => {
        console.log(`\n🕉️  Sahaj Kriyayoga Backend running on http://localhost:${PORT}`);
        console.log(`📋  API Health: http://localhost:${PORT}/api/health`);
        console.log(`📦  External storage sync: ${process.env.SPRING_BOOT_URL ? 'enabled' : 'disabled'}\n`);
      });
    })
    .catch((err) => {
      console.error('Startup error:', err);
      process.exit(1);
    });
}

module.exports = app;
