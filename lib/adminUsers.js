const { roleKeys } = require('./roles');
const { fullNameSql } = require('./names');
const { mfaRequiredSql } = require('./mfa');

const SORTS = [
  { key: 'recent', label: 'Recent', order: 'u.created_at DESC, u.user_id DESC' },
  { key: 'oldest', label: 'Oldest', order: 'u.created_at, u.user_id' },
  { key: 'name', label: 'Name (A–Z)', order: `lower(${fullNameSql('u')}), u.user_id` },
  { key: 'last-login', label: 'Last login', order: 'u.last_login_at DESC NULLS LAST, u.user_id DESC' },
];
const STATUSES = ['active', 'invited', 'disabled'];
const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;

function filters(input = {}) {
  return {
    sort: SORTS.some(s => s.key === input.sort) ? input.sort : 'recent',
    role: roleKeys.includes(input.role) ? input.role : '',
    status: STATUSES.includes(input.status) ? input.status : '',
    q: typeof input.q === 'string' ? input.q.replace(/\0/g, '').trim().slice(0, 160) : '',
  };
}

function queryString(value) {
  const params = new URLSearchParams();
  for (const key of ['sort', 'role', 'status', 'q']) {
    if (value[key] && !(key === 'sort' && value[key] === 'recent')) params.set(key, value[key]);
  }
  return params.size ? `?${params}` : '';
}

async function list(pool, value) {
  const order = SORTS.find(s => s.key === value.sort).order;
  const search = value.q ? `%${value.q.replace(/[\\%_]/g, '\\$&')}%` : '';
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

async function find(pool, id, lock = false) {
  if (!validId(id)) return null;
  const { rows } = await pool.query(`SELECT u.user_id, u.email, ${fullNameSql('u')} AS full_name, u.phone, u.organization,
      u.status, u.created_at, u.last_login_at, r.role_key, r.label, ${mfaRequiredSql('u')} AS mfa_required
    FROM srca.users u JOIN srca.roles r USING (role_id) WHERE u.user_id = $1
    ${lock ? 'FOR UPDATE OF u' : ''}`, [id]);
  return rows[0] || null;
}

function editUrl(value, id) {
  const params = new URLSearchParams(queryString(value).slice(1));
  params.set('edit', id);
  return `/admin/users?${params}#account-${id}`;
}

module.exports = { SORTS, STATUSES, filters, queryString, list, find, editUrl };
