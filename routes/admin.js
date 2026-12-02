// Admin area: create accounts, choose each person's account type, disable, resend invitations.
// Admins can change things. Editors and viewers can look but not change (read-only).
const { Router } = require('express');
const passwords = require('../lib/passwords');
const mailer = require('../lib/mailer');
const { audit } = require('../lib/audit');
const { roleKeys, ROLE_INFO } = require('../lib/roles');
const { recentInquiryContacts } = require('../lib/inquirySource');
const { withTransaction } = require('../lib/db');
const { inquiryTypes } = require('../site-content');

const INVITE_HOURS = 72;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PLEDGE_STATUSES = ['Pending', 'Received', 'Cancelled']; // must match donation_pledges.status in db/schema.sql

module.exports = function adminRoutes({ pool, auth, csrf }) {
  const router = Router();
  if (!pool) return router;

  const viewers = auth.requireRole('admin', 'editor', 'viewer');
  const adminOnly = auth.requireRole('admin');

  async function loadPage() {
    const accounts = (await pool.query(
      `SELECT u.user_id, u.email, concat_ws(' ', u.first_name, u.middle_name, u.last_name) AS full_name, u.phone, u.organization, u.status, u.last_login_at, r.role_key, r.label
         FROM srca.users u JOIN srca.roles r USING (role_id) ORDER BY u.created_at DESC`,
    )).rows;
    return { accounts, contacts: await recentInquiryContacts(pool) };
  }

  const renderAdmin = async (req, res, extra = {}) => res.render('admin/users', await pageData(req, extra));

  router.get('/admin', viewers, (req, res) => renderAdmin(req, res));

  router.get('/admin/activity', viewers, async (req, res) => {
    const rows = (await pool.query(
      `SELECT a.occurred_at, a.action, a.detail, a.ip, actor.email AS actor, target.email AS target
         FROM srca.audit_log a
         LEFT JOIN srca.users actor ON actor.user_id = a.actor_user_id
         LEFT JOIN srca.users target ON target.user_id = a.target_user_id
        ORDER BY a.occurred_at DESC LIMIT 200`,
    )).rows;
    res.render('admin/activity', { page: 'admin', section: 'activity', title: 'Activity | SR&C Admin', rows });
  });

  // Lite CRM: every inquiry-form submission, newest first. Read-only for now (a view over the
  // inquiries table); pillars and support types come back as readable labels.
  router.get('/admin/inquiries', viewers, async (req, res) => {
    const rows = (await pool.query(
      `SELECT i.*, concat_ws(' ', i.first_name, i.middle_name, i.last_name) AS name, concat_ws(' ', u.first_name, u.middle_name, u.last_name) AS owner,
              (SELECT string_agg(p.label, ', ' ORDER BY p.pillar_id) FROM srca.inquiry_pillars ip
                 JOIN srca.pillars p USING (pillar_id) WHERE ip.inquiry_id = i.inquiry_id) AS pillars,
              (SELECT string_agg(s.label, ', ' ORDER BY s.support_type_id) FROM srca.inquiry_support_types ist
                 JOIN srca.support_types s USING (support_type_id) WHERE ist.inquiry_id = i.inquiry_id) AS support
         FROM srca.inquiries i
         LEFT JOIN srca.users u ON u.user_id = i.owner_id
        ORDER BY i.received_at DESC
        LIMIT 500`,
    )).rows;
    res.render('admin/inquiries', {
      page: 'admin', section: 'inquiries', title: 'Inquiries | SR&C Admin', rows, inquiryTypes,
    });
  });

  // Quick donations: every /donate/quick pledge, newest first. Anyone in the admin area can look;
  // only admins change the status (Pending -> Received once the money arrives, or Cancelled).
  router.get('/admin/donations', viewers, async (req, res) => {
    const rows = (await pool.query(
      `SELECT d.*, concat_ws(' ', d.first_name, d.middle_name, d.last_name) AS name,
              p.label AS pillar, concat_ws(' ', u.first_name, u.last_name) AS updated_by_name
         FROM srca.donation_pledges d
         LEFT JOIN srca.pillars p USING (pillar_id)
         LEFT JOIN srca.users u ON u.user_id = d.updated_by
        ORDER BY d.received_at DESC
        LIMIT 500`,
    )).rows;
    res.render('admin/donations', {
      page: 'admin', section: 'donations', title: 'Quick Donations | SR&C Admin', rows,
      statuses: PLEDGE_STATUSES, canEdit: req.user.role_key === 'admin',
    });
  });

  router.post('/admin/donations/:id/status', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const status = String(req.body.status || '');
    if (!Number.isInteger(id) || !PLEDGE_STATUSES.includes(status)) return res.redirect('/admin/donations');
    const { rowCount } = await pool.query(
      `UPDATE srca.donation_pledges SET status = $2, updated_by = $3, updated_at = now()
        WHERE pledge_id = $1 AND status <> $2`,
      [id, status, req.user.user_id],
    );
    if (rowCount) await audit(pool, req, 'pledge_status_changed', null, { pledge_id: id, status });
    req.session.flash = { type: 'ok', text: rowCount ? `Donation marked ${status}.` : 'No change.' };
    return res.redirect('/admin/donations');
  });

  // Create an account and send the invitation.
  router.post('/admin/users', adminOnly, csrf.verify, async (req, res) => {
    const form = {
      first_name: String(req.body.first_name || '').trim().slice(0, 60),
      middle_name: String(req.body.middle_name || '').trim().slice(0, 60),
      last_name: String(req.body.last_name || '').trim().slice(0, 60),
      phone: String(req.body.phone || '').trim().slice(0, 40),
      email: String(req.body.email || '').trim().slice(0, 254),
      organization: String(req.body.organization || '').trim().slice(0, 160),
      role_key: String(req.body.role_key || ''),
    };
    const sendEmail = req.body.send_email === 'yes';
    let temp = String(req.body.temp_password || '').trim();

    if (!form.first_name || !form.last_name) {
      return res.status(422).render('admin/users', await pageData(req, { form, formError: 'Enter the person’s first and last name.' }));
    }
    if (!EMAIL_RE.test(form.email)) return res.status(422).render('admin/users', await pageData(req, { form, formError: 'Enter a valid email address.' }));
    if (!roleKeys.includes(form.role_key)) return res.status(422).render('admin/users', await pageData(req, { form, formError: 'Choose an account type.' }));
    if (!temp) temp = passwords.generateTemporaryPassword();
    if (temp.length < 8 || Buffer.byteLength(temp) > 72) {
      return res.status(422).render('admin/users', await pageData(req, { form, formError: 'The temporary password must be 8 to 72 characters.' }));
    }

    const { token, tokenHash } = passwords.newToken();
    let userId;
    try {
      userId = await withTransaction(pool, async (client) => {
        const created = await client.query(
          `INSERT INTO srca.users (email, first_name, middle_name, last_name, phone, organization, role_id, password_hash, created_by)
           VALUES ($1, $2, NULLIF($3, ''), $4, NULLIF($5, ''), NULLIF($6, ''),
                   (SELECT role_id FROM srca.roles WHERE role_key = $7), $8, $9)
           RETURNING user_id`,
          [form.email, form.first_name, form.middle_name, form.last_name, form.phone, form.organization, form.role_key,
            await passwords.hash(temp), req.user.user_id],
        );
        await client.query(
          `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at)
           VALUES ($1, 'invite', $2, now() + make_interval(hours => $3))`,
          [created.rows[0].user_id, tokenHash, INVITE_HOURS],
        );
        return created.rows[0].user_id;
      });
    } catch (error) {
      if (error.code === '23505') {
        return res.status(422).render('admin/users', await pageData(req, { form, formError: 'An account with that email already exists.' }));
      }
      throw error;
    }
    await audit(pool, req, 'account_created', userId, { role: form.role_key });

    req.session.flash = await deliverInvite({ to: form, roleKey: form.role_key, temp, token, sendEmail });
    return res.redirect('/admin');
  });

  async function pageData(req, extra) {
    return {
      page: 'admin', section: 'users', title: 'Users & Roles | SR&C Admin',
      ...(await loadPage()), roleKeys, ROLE_INFO, canEdit: req.user.role_key === 'admin',
      form: { first_name: '', middle_name: '', last_name: '', phone: '', email: '', organization: '', role_key: 'partner' }, formError: '', ...extra,
    };
  }

  async function deliverInvite({ to, roleKey, temp, token, sendEmail }) {
    if (!sendEmail) {
      return { type: 'ok', text: `Account created for ${to.email}. No email was sent. Temporary password: ${temp}` };
    }
    try {
      const message = mailer.buildInvite({
        firstName: to.first_name, email: to.email, roleLabel: ROLE_INFO[roleKey].label, tempPassword: temp,
        link: mailer.setPasswordLink(token), hours: INVITE_HOURS,
      });
      const { delivered } = await mailer.send(to.email, message);
      return delivered
        ? { type: 'ok', text: `Account created and an invitation was emailed to ${to.email}.` }
        : { type: 'ok', text: `Account created for ${to.email}. Email is not configured on this server, so the invitation was printed in the server log. Temporary password: ${temp}` };
    } catch (error) {
      console.error('Could not send invitation', error.code || error.name);
      return { type: 'err', text: `Account created for ${to.email}, but the email could not be sent. Temporary password: ${temp}. Use “Resend invite” to try again.` };
    }
  }

  // Change someone's account type.
  router.post('/admin/users/:id/role', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const roleKey = String(req.body.role_key || '');
    if (!Number.isInteger(id) || !roleKeys.includes(roleKey)) return res.redirect('/admin');
    if (id === req.user.user_id) {
      req.session.flash = { type: 'err', text: 'You cannot change your own account type. Ask another admin.' };
      return res.redirect('/admin');
    }
    await pool.query(
      'UPDATE srca.users SET role_id = (SELECT role_id FROM srca.roles WHERE role_key = $2) WHERE user_id = $1',
      [id, roleKey],
    );
    await audit(pool, req, 'role_changed', id, { role: roleKey });
    req.session.flash = { type: 'ok', text: 'Account type updated.' };
    return res.redirect('/admin');
  });

  // Disable or re-enable an account (never deletes history).
  router.post('/admin/users/:id/status', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const disable = req.body.action === 'disable';
    if (!Number.isInteger(id)) return res.redirect('/admin');
    if (id === req.user.user_id) {
      req.session.flash = { type: 'err', text: 'You cannot disable your own account.' };
      return res.redirect('/admin');
    }
    await pool.query(
      `UPDATE srca.users SET status = CASE WHEN $2 THEN 'disabled'
                                                    WHEN must_change_password THEN 'invited' ELSE 'active' END WHERE user_id = $1`,
      [id, disable],
    );
    // Remove their existing logins so a disabled person is signed out immediately.
    if (disable) await pool.query(`DELETE FROM srca.session WHERE (sess->>'userId')::bigint = $1`, [id]);
    await audit(pool, req, disable ? 'account_disabled' : 'account_enabled', id);
    req.session.flash = { type: 'ok', text: disable ? 'Account disabled.' : 'Account enabled.' };
    return res.redirect('/admin');
  });

  // New temporary password + fresh link (old link stops working).
  router.post('/admin/users/:id/resend', adminOnly, csrf.verify, async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await pool.query(
      `SELECT u.user_id, u.email, u.first_name, r.role_key FROM srca.users u JOIN srca.roles r USING (role_id)
        WHERE u.user_id = $1 AND u.status <> 'disabled'`, [id],
    );
    if (!rows[0]) return res.redirect('/admin');
    const temp = passwords.generateTemporaryPassword();
    const { token, tokenHash } = passwords.newToken();
    const passwordHash = await passwords.hash(temp);
    await withTransaction(pool, async (client) => {
      await client.query(`UPDATE srca.auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'invite' AND used_at IS NULL`, [id]);
      await client.query(
        `UPDATE srca.users SET password_hash = $2, must_change_password = TRUE, status = 'invited', failed_attempts = 0, locked_until = NULL WHERE user_id = $1`,
        [id, passwordHash],
      );
      await client.query(
        `INSERT INTO srca.auth_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, 'invite', $2, now() + make_interval(hours => $3))`,
        [id, tokenHash, INVITE_HOURS],
      );
    });
    await pool.query(`DELETE FROM srca.session WHERE (sess->>'userId')::bigint = $1`, [id]);
    await audit(pool, req, 'invite_resent', id);
    req.session.flash = await deliverInvite({ to: rows[0], roleKey: rows[0].role_key, temp, token, sendEmail: true });
    return res.redirect('/admin');
  });

  return router;
};
