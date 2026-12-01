'use strict';

const express = require('express');
const { getFullWebsitePackage } = require('../db/queries');

const router = express.Router();

// GET /api/bootstrap — single request returning all public website content
router.get('/', (req, res) => {
  const data = getFullWebsitePackage();
  res.json({ success: true, data });
});

module.exports = router;
