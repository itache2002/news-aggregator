const express = require('express');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const { NEWSDATA_API_KEY, GNEWS_API_KEY, PORT = 3000 } = process.env;
// ponytail: no JWT_SECRET -> random per-process secret. Safe, and loses nothing since users are in-memory too;
// set JWT_SECRET once users are persisted or more than one instance runs.
const JWT_SECRET = process.env.JWT_SECRET || require('node:crypto').randomBytes(32).toString('hex');

// News providers, tried in order (only those with a key). Each maps its response to one article shape.
const providers = [
  NEWSDATA_API_KEY && {
    url: (q) => `https://newsdata.io/api/2/news?${new URLSearchParams({ apikey: NEWSDATA_API_KEY, language: 'en', ...(q && { q }) })}`,
    articles: (body) => (body.results ?? []).map((a) => ({
      title: a.title, description: a.meta_description, url: a.url,
      image: a.media?.image_url ?? null, publishedAt: a.published_at, source: a.source?.name,
    })),
  },
  GNEWS_API_KEY && {
    url: (q) => `https://gnews.io/api/v4/${q ? 'search' : 'top-headlines'}?${new URLSearchParams({ apikey: GNEWS_API_KEY, lang: 'en', max: '10', ...(q && { q }) })}`,
    articles: (body) => (body.articles ?? []).map((a) => ({
      title: a.title, description: a.description, url: a.url,
      image: a.image ?? null, publishedAt: a.publishedAt, source: a.source?.name,
    })),
  },
].filter(Boolean);
if (!providers.length) console.warn('No NEWSDATA_API_KEY or GNEWS_API_KEY set: GET /news will return an empty list');

const NEWS_TTL_MS = 10 * 60 * 1000;
// ponytail: in-memory stores, lost on restart; swap for a DB when persistence matters
const users = new Map(); // email -> { name, email, passwordHash, preferences }
const newsCache = new Map(); // query -> { at, articles }; unbounded, use an LRU if query variety grows

const httpError = (status, message) => Object.assign(new Error(message), { status });
const isEmail = (s) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const isPreferences = (p) => Array.isArray(p) && p.every((x) => typeof x === 'string' && x.trim());

const app = express();
app.use(express.json());

function auth(req, res, next) {
  const [scheme, token] = req.headers.authorization?.split(' ') ?? [];
  let payload;
  try {
    payload = scheme === 'Bearer' && jwt.verify(token, JWT_SECRET);
  } catch {}
  req.user = payload && users.get(payload.email);
  if (!req.user) return res.status(401).json({ error: 'Invalid or missing token' });
  next();
}

app.post('/users/signup', async (req, res) => {
  const { name, email, password, preferences = [] } = req.body ?? {};
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'name is required' });
  if (!isEmail(email)) return res.status(400).json({ error: 'A valid email is required' });
  if (typeof password !== 'string' || password.length < 8)
    return res.status(400).json({ error: 'password must be at least 8 characters' });
  if (!isPreferences(preferences)) return res.status(400).json({ error: 'preferences must be an array of strings' });

  const key = email.toLowerCase();
  if (users.has(key)) return res.status(409).json({ error: 'Email already registered' });
  users.set(key, {
    name: name.trim(),
    email: key,
    passwordHash: await bcrypt.hash(password, 10),
    preferences: preferences.map((p) => p.trim()),
  });
  res.status(200).json({ message: 'User registered successfully' });
});

app.post('/users/login', async (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string')
    return res.status(400).json({ error: 'email and password are required' });

  const user = users.get(email.toLowerCase());
  if (!user || !(await bcrypt.compare(password, user.passwordHash)))
    return res.status(401).json({ error: 'Invalid email or password' });
  res.json({ token: jwt.sign({ email: user.email }, JWT_SECRET, { expiresIn: '1h' }) });
});

app.get('/users/preferences', auth, (req, res) => res.json({ preferences: req.user.preferences }));

app.put('/users/preferences', auth, (req, res) => {
  const { preferences } = req.body ?? {};
  if (!isPreferences(preferences)) return res.status(400).json({ error: 'preferences must be an array of strings' });
  req.user.preferences = preferences.map((p) => p.trim());
  res.json({ preferences: req.user.preferences });
});

async function fetchNews(preferences) {
  // No preferences -> latest/top headlines; otherwise search for any of them ("a" OR "b").
  const q = [...preferences].sort().map((p) => `"${p.replace(/"/g, '')}"`).join(' OR ');
  const hit = newsCache.get(q);
  if (hit && Date.now() - hit.at < NEWS_TTL_MS) return hit.articles;

  if (!providers.length) return [];
  for (const provider of providers) {
    const r = await fetch(provider.url(q), { signal: AbortSignal.timeout(5000) }).catch(() => null);
    const body = r?.ok && (await r.json().catch(() => null));
    if (!body) continue; // fall through to the next provider
    const articles = provider.articles(body);
    newsCache.set(q, { at: Date.now(), articles });
    return articles;
  }
  throw httpError(502, 'News providers unavailable');
}

app.get('/news', auth, async (req, res) => res.json({ news: await fetchNews(req.user.preferences) }));

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  if (!err.status || err.status >= 500) console.error(err);
  res.status(err.status ?? 500).json({ error: err.status ? err.message : 'Internal server error' });
});

if (require.main === module) app.listen(PORT, () => console.log(`News aggregator API listening on port ${PORT}`));

module.exports = app;
