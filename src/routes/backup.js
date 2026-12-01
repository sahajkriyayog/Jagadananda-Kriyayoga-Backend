'use strict';

const express = require('express');
const { getFullWebsitePackage } = require('../db/queries');
const { importWebsitePackage } = require('../db/seed');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/backup/export — admin
router.get('/export', requireAuth, (req, res) => {
  const pkg = getFullWebsitePackage();
  res.json({ success: true, data: pkg });
});

// POST /api/backup/import — admin
router.post('/import', requireAuth, async (req, res) => {
  const pkg = req.body;
  if (!pkg || !pkg.ashramInfo || !Array.isArray(pkg.galleryItems)) {
    return res.status(400).json({ success: false, error: 'Invalid backup file structure. Missing core ashram data.' });
  }
  importWebsitePackage(pkg, { replace: true });
  const fresh = getFullWebsitePackage();
  const syncStatus = await storageSync.queueAndSyncSnapshot('BACKUP_IMPORTED');
  res.json({ success: true, data: fresh, message: 'Backup restored successfully.', storageSync: syncStatus });
});

module.exports = router;
