'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const storageSync = require('../services/storageSync');

const router = express.Router();

// GET /api/storage/status — admin
router.get('/status', requireAuth, async (req, res) => {
  const status = req.query.probe === 'true'
    ? await storageSync.checkRemoteHealth()
    : storageSync.getSyncStatus();
  res.json({ success: true, data: status });
});

// POST /api/storage/push — push all local data & pending outbox to Spring Boot
router.post('/push', requireAuth, async (req, res, next) => {
  try {
    const status = await storageSync.forcePushAllToSpringBoot();
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
});

// POST /api/storage/pull — pull latest data from Spring Boot into local cache
router.post('/pull', requireAuth, async (req, res, next) => {
  try {
    const force = req.query.force === 'true' || req.body?.force === true;
    const status = await storageSync.pullFromSpringBoot({ force });
    res.json({ success: true, data: status });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
