// Pages that appear only after log in: the partner/funder/donor portal and the employee Field App page.
const { Router } = require('express');
const { partnerGiving, employeeImpact } = require('../lib/impact');
const { listProjects } = require('../lib/projects');
const { projectPhotos } = require('../lib/projectPhotos');

module.exports = function portalRoutes({ pool, auth }) {
  const router = Router();
  if (!pool) return router;

  router.get('/portal', auth.requireRole('partner', 'funder', 'donor'), async (req, res) => {
    const giving = await partnerGiving(pool, req.user.user_id);
    const all = await listProjects(pool);
    const bySlug = new Map(all.map((p) => [p.slug, p]));
    // One clickable blurb per project/business this person has given to, biggest first.
    const supported = [...giving.projectTotals.values()]
      .map((t) => ({ ...t, project: bySlug.get(t.slug) }))
      .filter((t) => t.project)
      .map(t => ({ ...t, photo: projectPhotos(t.project)[0] }))
      .sort((a, b) => b.total - a.total);
    const since = giving.payments.length ? giving.payments[giving.payments.length - 1].donated_on : null;
    res.render('portal', { page: 'portal', title: 'Partner Portal | SR&C', giving, supported, since });
  });

  router.get('/field-app', auth.requireRole('employee', 'admin'), async (req, res) => {
    const impact = await employeeImpact(pool, req.user.user_id);
    res.render('field-app', {
      page: 'field-app', title: 'Field App | SR&C', impact, fieldAppUrl: process.env.FIELD_APP_URL || '/field',
    });
  });

  return router;
};
