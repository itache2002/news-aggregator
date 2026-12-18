# News Aggregator API

REST API for personalized news, built with Express 5, bcrypt, JWT, and the [NewsData.io](https://newsdata.io) and [GNews](https://gnews.io) APIs.

## Setup

```bash
npm install
cp .env.example .env   # set JWT_SECRET and NEWSDATA_API_KEY and/or GNEWS_API_KEY
npm start              # http://localhost:3000
npm test               # AirTribe's tap suite + our own tests; no keys or network needed
```

Requires Node 22.9 or newer, which provides built-in `fetch`, `--env-file-if-exists` and `node --test`.

## Endpoints

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| POST | `/users/signup` | – | `{ name, email, password (min 8), preferences?: string[] }` | `200`, `400` invalid input, `409` email taken |
| POST | `/users/login` | – | `{ email, password }` | `200 { token }`, `400`, `401` |
| GET | `/users/preferences` | Bearer | – | `200 { preferences }` |
| PUT | `/users/preferences` | Bearer | `{ preferences: string[] }` | `200 { preferences }`, `400` |
| GET | `/news` | Bearer | – | `200 { news: Article[] }`, `502` providers down |

Send the token as `Authorization: Bearer <token>`. Tokens expire after 1 hour. A missing or invalid token returns `401`.

`/news` searches for articles that match any of the user's preferences. With no preferences set, it returns the latest headlines. NewsData.io is tried first and GNews is the fallback; only providers with a key set are used. Articles from both come back in the same shape: `{ title, description, url, image, publishedAt, source }`. Results are cached in memory for 10 minutes for each set of preferences. If no news API key is set, `/news` returns an empty list and the server logs a warning at startup.

## Notes

- Users and the cache are stored in memory, so they reset when the server restarts.
- If `JWT_SECRET` isn't set, a random secret is generated at startup, so tokens also stop working after a restart.
