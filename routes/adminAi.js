const { Router, json } = require('express');
const { rateLimit } = require('express-rate-limit');
const { createAssistant } = require('../lib/adminAi');

module.exports = function adminAiRoutes({ pool, auth, csrf, assistant = createAssistant({ pool }) }) {
  const router = Router();
  if (!pool) return router;
  router.post('/admin/ai', auth.requireRole('admin', 'editor', 'viewer'),
    json({ limit: '8kb' }), csrf.verify,
    rateLimit({ windowMs: 5 * 60 * 1000, limit: 12, keyGenerator: req => String(req.user.user_id),
      standardHeaders: 'draft-8', legacyHeaders: false,
      handler: (req, res) => res.status(429).json({ error: 'You have made several AI requests. Please wait a few minutes and try again.' }) }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try { return res.json(await assistant(req.body || {})); }
      catch (error) {
        if (!error.status) console.error('[admin-ai] Request failed', error.code || error.name);
        return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not load the records for this request. Please try again.' });
      }
    });
  return router;
};
