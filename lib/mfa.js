// Who must enter an emailed sign-in code (MFA) after their password. Email only, never SMS.
//
// The rule, in order:
//   1. MFA_EMAIL=off (the default) turns codes off for everyone, whatever the per-user setting.
//      Use it for local development or a server whose email is not working yet.
//   2. MFA_EMAIL=staff covers admin, editor, viewer and employee accounts; MFA_EMAIL=all covers
//      every account. Accounts outside the covered roles never get a code.
//   3. For a covered account, users.mfa_required decides. It defaults to TRUE, so a covered account
//      needs a code unless an admin has turned it off for that person on Users & Roles.
//      Admins cannot turn off their own (see routes/admin.js).
// Account types that count as staff for MFA_EMAIL=staff.
const STAFF_ROLES = ['admin', 'editor', 'viewer', 'employee'];
// The allowed values of MFA_EMAIL.
const MODES = ['off', 'staff', 'all'];

// Reads MFA_EMAIL from the environment. Anything unrecognised counts as 'off'.
function mfaMode() {
  const mode = String(process.env.MFA_EMAIL || 'off').trim().toLowerCase();
  return MODES.includes(mode) ? mode : 'off';
}

// Does MFA_EMAIL cover this account type at all?
const roleCovered = (roleKey, mode = mfaMode()) => mode === 'all' || (mode === 'staff' && STAFF_ROLES.includes(roleKey));

// Missing or null means required: the secure default.
// True when this account must enter an emailed code at log in (rules 2 and 3 above).
const needsMfa = (roleKey, mfaRequired) => roleCovered(roleKey) && mfaRequired !== false;

// SQL for an account's setting that still works before the mfa_required column has been added
// (reads it through to_jsonb, so a deploy that lands before the ALTER TABLE does not break log in).
const mfaRequiredSql = (alias) => `COALESCE((to_jsonb(${alias})->>'mfa_required')::boolean, TRUE)`;

module.exports = { STAFF_ROLES, mfaMode, roleCovered, needsMfa, mfaRequiredSql };
