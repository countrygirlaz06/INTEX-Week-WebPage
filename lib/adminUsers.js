// Data for the admin "Users & Roles" page: reading the search/sort/filter choices from the URL,
// listing accounts, and loading one account to edit.
const { roleKeys } = require('./roles');
const { fullNameSql } = require('./names');
const { mfaRequiredSql } = require('./mfa');

// The sort options in the dropdown. `order` is the SQL ORDER BY for each. It is only ever chosen
// from this fixed list (never typed by the user), so it is safe to put straight into the query.
const SORTS = [
  { key: 'recent', label: 'Recent', order: 'u.created_at DESC, u.user_id DESC' },
  { key: 'oldest', label: 'Oldest', order: 'u.created_at, u.user_id' },
  { key: 'name', label: 'Name (A–Z)', order: `lower(${fullNameSql('u')}), u.user_id` },
  { key: 'last-login', label: 'Last login', order: 'u.last_login_at DESC NULLS LAST, u.user_id DESC' },
];
// Account statuses that can be filtered on.
const STATUSES = ['active', 'invited', 'disabled'];
// True when `id` is a positive whole number that fits a PostgreSQL BIGINT.
const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;

// Reads the filters from the query string (?sort=&role=&status=&q=). Anything not on the allowed
// lists falls back to the default, and the search text is trimmed, capped at 160 characters,
// and stripped of null characters.
function filters(input = {}) {
  return {
    sort: SORTS.some(s => s.key === input.sort) ? input.sort : 'recent',
    role: roleKeys.includes(input.role) ? input.role : '',
    status: STATUSES.includes(input.status) ? input.status : '',
    q: typeof input.q === 'string' ? input.q.replace(/\0/g, '').trim().slice(0, 160) : '',
  };
}

// Turns the filters back into "?role=admin&q=..." so links and redirects keep the admin's current
// view. Empty values and the default sort are left out to keep the URL short.
function queryString(value) {
  const params = new URLSearchParams();
  for (const key of ['sort', 'role', 'status', 'q']) {
    if (value[key] && !(key === 'sort' && value[key] === 'recent')) params.set(key, value[key]);
  }
  return params.size ? `?${params}` : '';
}

// Lists the accounts that match the filters, plus the total number of accounts (for "showing X of Y").
async function list(pool, value) {
  const order = SORTS.find(s => s.key === value.sort).order;
  // Search text becomes an ILIKE pattern "%text%". \ % and _ are escaped so they match literally
  // instead of acting as wildcards.
  const search = value.q ? `%${value.q.replace(/[\\%_]/g, '\\$&')}%` : '';
  // Both queries run at the same time. Each filter is skipped when its value is '' ("$1 = '' OR ...").
  const [accounts, total] = await Promise.all([
    pool.query(`SELECT u.user_id, u.email, ${fullNameSql('u')} AS full_name, u.phone, u.organization, u.status,
        u.created_at, u.last_login_at, r.role_key, r.label, ${mfaRequiredSql('u')} AS mfa_required
      FROM srca.users u JOIN srca.roles r USING (role_id)
      WHERE ($1 = '' OR concat_ws(' ', ${fullNameSql('u')}, u.email, u.organization) ILIKE $1)
        AND ($2 = '' OR r.role_key = $2) AND ($3 = '' OR u.status = $3)
      ORDER BY ${order}`, [search, value.role, value.status]),
    pool.query('SELECT count(*)::int AS total FROM srca.users'),
  ]);
  return { accounts: accounts.rows, totalAccounts: total.rows[0].total };
}

// Loads one account by id, or null if the id is invalid or not found. Pass lock = true inside a
// transaction to lock the row (FOR UPDATE) so no one else can change it until the transaction ends.
async function find(pool, id, lock = false) {
  if (!validId(id)) return null;
  const { rows } = await pool.query(`SELECT u.user_id, u.email, ${fullNameSql('u')} AS full_name, u.phone, u.organization,
      u.status, u.created_at, u.last_login_at, r.role_key, r.label, ${mfaRequiredSql('u')} AS mfa_required
    FROM srca.users u JOIN srca.roles r USING (role_id) WHERE u.user_id = $1
    ${lock ? 'FOR UPDATE OF u' : ''}`, [id]);
  return rows[0] || null;
}

// Link that opens one account's edit form while keeping the current filters, and scrolls to that row.
function editUrl(value, id) {
  const params = new URLSearchParams(queryString(value).slice(1));
  params.set('edit', id);
  return `/admin/users?${params}#account-${id}`;
}

module.exports = { SORTS, STATUSES, filters, queryString, list, find, editUrl };
