// The public inquiry form is rate limited per visitor (brief: spam protection and rate limiting).
// Runs the real app in demo mode (no database), so nothing is saved and no email is sent.
delete process.env.DATABASE_URL;
delete process.env.INQUIRY_HOURLY_LIMIT;
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../index');

const server = app.listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const send = (fields) => fetch(`${origin}/inquiry`, {
  method: 'POST', redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(fields),
});
const valid = (n) => ({
  type: 'volunteer', firstName: 'Rate', lastName: `Tester${n}`, email: `rate${n}@example.test`,
  country: 'Other', otherCountry: 'Testland', pillars: 'not-sure', support: 'funding',
  message: `Test inquiry ${n}`, consent: 'yes',
});

test('mistyped forms do not use up the hourly allowance', async () => {
  for (let i = 0; i < 3; i += 1) assert.equal((await send({ firstName: 'Missing fields' })).status, 422);
});

test('five inquiries an hour are accepted; the sixth is refused with what was typed kept', async () => {
  for (let i = 1; i <= 5; i += 1) assert.equal((await send(valid(i))).status, 200, `inquiry ${i} accepted (demo receipt)`);
  const blocked = await send(valid(6));
  assert.equal(blocked.status, 429);
  assert.match(blocked.headers.get('ratelimit-policy') || '', /5-in-1hr/);
  const page = await blocked.text();
  assert.match(page, /received several inquiries from you in a short time/);
  assert.match(page, /value="Tester6"/, 'the visitor keeps what they typed');
});
