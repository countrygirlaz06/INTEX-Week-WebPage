// One place that decides what each account type can see.
//
// The site is the same for everyone. The only thing that changes after log in is the extra
// tab(s) in the navigation bar and where the person lands. Add a new account type here
// (and in the `roles` table in db/accounts.sql) and the rest of the site picks it up.
const tab = (key, label, href) => ({ key, label, href });

const ROLE_INFO = {
  admin: { label: 'Admin', home: '/admin', tabs: [tab('admin', 'Admin', '/admin'), tab('field-app', 'Field App', '/field-app')] },
  editor: { label: 'Editor', home: '/admin', tabs: [tab('admin', 'Admin', '/admin')] },
  viewer: { label: 'Viewer', home: '/admin', tabs: [tab('admin', 'Admin', '/admin')] },
  employee: { label: 'Employee', home: '/field-app', tabs: [tab('field-app', 'Field App', '/field-app')] },
  partner: { label: 'Partner', home: '/portal', tabs: [tab('portal', 'Partner Portal', '/portal')] },
  funder: { label: 'Funder', home: '/portal', tabs: [tab('portal', 'Funder Portal', '/portal')] },
  donor: { label: 'Donor', home: '/portal', tabs: [tab('portal', 'My Giving', '/portal')] },
};

const roleKeys = Object.keys(ROLE_INFO);
const isPortalRole = (key) => ['partner', 'funder', 'donor'].includes(key);

module.exports = { ROLE_INFO, roleKeys, isPortalRole };
