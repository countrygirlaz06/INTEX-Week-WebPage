// Donor update drafts (admins and editors). Staff pick a period; the server computes figures from
// approved field entries; the AI may draft text around them. Nothing is stored or sent: staff
// review, edit and copy the draft into their own email or newsletter tool.
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');
const { audit } = require('../lib/audit');
const { createDonorUpdateDrafter } = require('../lib/adminAi');
const donorUpdate = require('../lib/donorUpdate');

module.exports = function donorUpdateRoutes({ pool, auth, csrf, draftDonorUpdate = createDonorUpdateDrafter() }) {
  const router = Router();
  if (!pool) return router;
  const staff = auth.requireRole('admin', 'editor');

  // Shows the Donor Update page with whatever we have so far (period, figures, draft, errors).
  const render = (res, { status = 200, range, data = null, draft = null, error = '', aiError = '' }) => res.status(status).render('admin/donor-update', {
    page: 'admin', section: 'donor-update', title: 'Donor Update | SR&C Admin', range, data, draft, error, aiError,
  });

  // Loads the figures and stories for the period. Returns { data } or { error }.
  async function load(range) {
    try {
      return { data: await donorUpdate.gather(pool, range) };
    } catch (error) {
      console.error('Could not load donor update figures', error.code || error.name);
      return { error: 'The field entries could not be loaded. Please try again.' };
    }
  }

  // The page: pick a period (last month by default) and see its figures. No AI yet.
  router.get('/admin/donor-update', staff, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const range = donorUpdate.readRange(req.query);
    if (range.error) return render(res, { status: 422, range, error: range.error });
    const { data, error } = await load(range);
    return render(res, { status: error ? 503 : 200, range, data, error });
  });

  // "Draft with AI": recompute the figures, ask the AI for a draft (10 per person every 5 minutes),
  // and show it with every figure linked to its source entries. If the AI fails, the figures are
  // still shown so staff can write the update themselves.
  router.post('/admin/donor-update', staff, csrf.verify,
    rateLimit({ windowMs: 5 * 60 * 1000, limit: 10, keyGenerator: (req) => String(req.user.user_id),
      standardHeaders: 'draft-8', legacyHeaders: false,
      handler: (req, res) => render(res, { status: 429, range: donorUpdate.readRange(req.body), error: 'Please wait a few minutes before drafting another update.' }) }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const range = donorUpdate.readRange(req.body || {});
      if (range.error) return render(res, { status: 422, range, error: range.error });
      const { data, error } = await load(range);
      if (error) return render(res, { status: 503, range, error });
      if (!data.figures.length) return render(res, { status: 422, range, data, error: 'There are no approved field entries in this period to write about.' });
      try {
        const answer = await draftDonorUpdate(donorUpdate.aiInput(range, data));
        const draft = { subject: answer.subject, ...donorUpdate.renderDraft(answer.body, data.figures, data.stories) };
        await audit(pool, req, 'donor_update_drafted', null, { from: range.from, to: range.to, figures: data.figures.length, stories: data.stories.length });
        return render(res, { range, data, draft });
      } catch (aiFailure) {
        if (!aiFailure.status) console.error('[admin-ai] Donor update draft failed', aiFailure.code || aiFailure.name);
        const aiError = aiFailure.status ? aiFailure.message : 'The AI draft could not be generated.';
        return render(res, { range, data, aiError });
      }
    });

  return router;
};
