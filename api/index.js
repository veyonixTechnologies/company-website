'use strict';
/* Vercel serverless entry point: every /api, /uploads and /sitemap.xml request runs the Express app. */
const { app, ready } = require('../server/server');

module.exports = async (req, res) => {
  await ready.catch(() => {});
  return app(req, res);
};
