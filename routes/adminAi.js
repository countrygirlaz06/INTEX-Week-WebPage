// POST /admin/ai: the "Summary" and "Search" AI buttons on the admin pages (see lib/adminAi.js).
// The page's script sends JSON and gets JSON back. Staff only, CSRF-checked, and limited to 12
// requests per person every 5 minutes so the AI bill can't run away.
const { Router, json } = require('express');
const { rateLimit } = require('express-rate-limit');
const { createAssistant } = require('../lib/adminAi');

// `assistant` can be replaced in tests with a fake that doesn't call the AI.
module.exports = function adminAiRoutes({ pool, auth, csrf, assistant = createAssistant({ pool }) }) {
  const router = Router();
  if (!pool) return router; // demo mode: no database, so no AI tools
  router.post('/admin/ai', auth.requireRole('admin', 'editor', 'viewer'),
    json({ limit: '8kb' }), csrf.verify,
    // Counted per user (not per IP address), with a JSON error when the limit is hit.
    rateLimit({ windowMs: 5 * 60 * 1000, limit: 12, keyGenerator: req => String(req.user.user_id),
      standardHeaders: 'draft-8', legacyHeaders: false,
      handler: (req, res) => res.status(429).json({ error: 'You have made several AI requests. Please wait a few minutes and try again.' }) }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store'); // never cache answers that contain record details
      // Expected errors (with a status) are shown to staff as-is; unexpected ones get a generic message.
      try { return res.json(await assistant(req.body || {})); }
      catch (error) {
        if (!error.status) console.error('[admin-ai] Request failed', error.code || error.name);
        return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not load the records for this request. Please try again.' });
      }
    });
  return router;
};
