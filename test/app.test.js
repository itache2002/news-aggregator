process.env.JWT_SECRET = 'test-secret';
process.env.NEWSDATA_API_KEY = 'test-key';
process.env.GNEWS_API_KEY = 'test-key';

const { test, before, after } = require('node:test');
const assert = require('node:assert');

// Stub the news providers; requests to our own server go through the real fetch.
const realFetch = fetch;
const fakes = {
  'newsdata.io': { results: [{ title: 'ND', meta_description: 'd', url: 'u', media: { image_url: null }, published_at: 't', source: { name: 's' } }] },
  'gnews.io': { articles: [{ title: 'GN', description: 'd', url: 'u', image: null, publishedAt: 't', source: { name: 's' } }] },
};
const newsCalls = [];
const down = new Set();
global.fetch = async (url, opts) => {
  const host = new URL(url).host;
  if (!fakes[host]) return realFetch(url, opts);
  newsCalls.push(host);
  return down.has(host) ? new Response('', { status: 500 }) : Response.json(fakes[host]);
};

const app = require('../app');
let server, base, token;

before(() => new Promise((resolve) => {
  server = app.listen(0, () => {
    base = `http://localhost:${server.address().port}`;
    resolve();
  });
}));
after(() => {
  server.closeAllConnections();
  server.close();
});

const call = async (method, path, { body, auth } = {}) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(auth && { authorization: `Bearer ${auth}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};

const user = { name: 'Clark Kent', email: 'clark@superman.com', password: 'Krypt()n8', preferences: ['movies', 'comics'] };

test('signup', async () => {
  assert.equal((await call('POST', '/users/signup', { body: user })).status, 200);
  assert.equal((await call('POST', '/users/signup', { body: user })).status, 409);
  assert.equal((await call('POST', '/users/signup', { body: { name: 'x', password: 'password1' } })).status, 400);
  assert.equal((await call('POST', '/users/signup', { body: { ...user, email: 'a@b.co', password: 'short' } })).status, 400);
});

test('login', async () => {
  const ok = await call('POST', '/users/login', { body: { email: user.email, password: user.password } });
  assert.equal(ok.status, 200);
  token = ok.body.token;
  assert.ok(token);
  assert.equal((await call('POST', '/users/login', { body: { email: user.email, password: 'wrongpassword' } })).status, 401);
  assert.equal((await call('POST', '/users/login', { body: {} })).status, 400);
});

test('preferences', async () => {
  assert.deepEqual((await call('GET', '/users/preferences', { auth: token })).body.preferences, user.preferences);
  assert.equal((await call('GET', '/users/preferences')).status, 401);
  assert.equal((await call('GET', '/users/preferences', { auth: 'garbage' })).status, 401);

  const updated = ['movies', 'comics', 'games'];
  assert.equal((await call('PUT', '/users/preferences', { auth: token, body: { preferences: updated } })).status, 200);
  assert.deepEqual((await call('GET', '/users/preferences', { auth: token })).body.preferences, updated);
  assert.equal((await call('PUT', '/users/preferences', { auth: token, body: { preferences: 'games' } })).status, 400);
});

test('news (normalized, cached, auth required, provider fallback)', async () => {
  const getNews = () => call('GET', '/news', { auth: token });
  const setPrefs = (preferences) => call('PUT', '/users/preferences', { auth: token, body: { preferences } });

  const first = await getNews();
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.news, [{ title: 'ND', description: 'd', url: 'u', image: null, publishedAt: 't', source: 's' }]);
  await getNews();
  assert.deepEqual(newsCalls, ['newsdata.io'], 'second request should be served from cache');

  assert.equal((await call('GET', '/news')).status, 401);

  down.add('newsdata.io');
  await setPrefs(['uncached']);
  assert.equal((await getNews()).body.news[0].title, 'GN', 'falls back to GNews');

  down.add('gnews.io');
  await setPrefs(['uncached too']);
  assert.equal((await getNews()).status, 502);
});
