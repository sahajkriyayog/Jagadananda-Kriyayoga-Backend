'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db/database');
const { requireAuth } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const storageSync = require('../services/storageSync');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'sahaj_kriyayoga_fallback_secret';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 25,
  message: 'Too many login attempts. Please try again in 15 minutes.'
});

// POST /api/auth/login
router.post('/login', loginLimiter, (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ success: false, error: 'Username and password are required' });
  }

  const user = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username.trim());
  if (!user) {
    return res.status(401).json({ success: false, error: 'Invalid username or password' });
  }

  const valid = bcrypt.compareSync(password, user.password);
  if (!valid) {
    return res.status(401).json({ success: false, error: 'Invalid username or password' });
  }

  const token = jwt.sign(
    { id: user.id, username: user.username, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );

  res.json({
    success: true,
    token,
    user: { username: user.username, name: user.name, role: user.role }
  });
});

// POST /api/auth/change-password (protected)
router.post('/change-password', requireAuth, async (req, res) => {
  const { oldPassword, newUsername, newPassword } = req.body;
  if (!oldPassword || !newPassword || !newUsername) {
    return res.status(400).json({ success: false, error: 'All fields are required' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ success: false, error: 'New password must be at least 6 characters' });
  }

  const user = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(req.user.id);
  if (!user || !bcrypt.compareSync(oldPassword, user.password)) {
    return res.status(401).json({ success: false, error: 'Current password is incorrect' });
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare("UPDATE admin_users SET username = ?, password = ?, updated_at = datetime('now') WHERE id = ?")
    .run(newUsername.trim(), hash, req.user.id);

  const storageSyncStatus = await storageSync.queueAndSyncSnapshot('ADMIN_CREDENTIALS_UPDATED');

  const token = jwt.sign(
    { id: user.id, username: newUsername.trim(), name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );

  res.json({ success: true, token, message: 'Credentials updated successfully', storageSync: storageSyncStatus });
});

// GET /api/auth/me (protected)
router.get('/me', requireAuth, (req, res) => {
  res.json({ success: true, user: req.user });
});

module.exports = router;
