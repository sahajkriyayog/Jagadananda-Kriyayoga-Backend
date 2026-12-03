'use strict';

// Netlify Server entry point.
// Re-exports the existing Express app (the same app the Vercel entry in api/index.js uses).
// Netlify wraps an exported Express app in its own HTTP server, so there is no listen() here.
// Local SQLite data lives in /tmp (the only writable path) and is hydrated from SPRING_BOOT_URL
// on the first request of each instance, exactly as on other serverless hosts.
//
// This file is CommonJS on purpose, like the rest of the app (package.json "type": "commonjs").
// An ES module entry that imports the CommonJS app gets bundled without its npm dependencies,
// and the server then fails to start with "Cannot find module 'dotenv'".
module.exports = require('../../src/server');
