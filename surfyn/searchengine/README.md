# Surfyn — private search

A minimal, self-hosted search engine that fetches Google results without tracking you.

**No cookies. No logs. No JS trackers. No redirect links.**

---

## Quick Start

```bash
# Clone / copy this folder, then:
docker compose up -d
```

Open → http://localhost:3000

---

## How it works

- Your browser talks **only** to your local Docker container
- The container fetches Google on your behalf, strips all tracking params and redirect URLs from results
- Google sees the server's IP, not yours
- No query history is stored anywhere

## Stack

| Layer     | Tech                          |
|-----------|-------------------------------|
| Runtime   | Node.js 20 (Alpine)           |
| Framework | Express                       |
| Parsing   | Cheerio (HTML scraper)        |
| Frontend  | Vanilla HTML/CSS/JS           |
| Container | Docker + Compose              |

## Commands

```bash
# Start
docker compose up -d

# View logs
docker compose logs -f

# Stop
docker compose down

# Rebuild after changes
docker compose up -d --build
```

## Privacy features

- Strips all Google redirect/tracking URLs from results
- Removes common tracking query params (utm_*, fbclid, gclid, etc.)
- Rotates User-Agent headers
- Rate limited to 30 requests/minute to prevent abuse
- Runs as non-root user in a read-only container filesystem
- No persistent storage or logging

## Notes

- Google may occasionally serve CAPTCHAs if the server sends too many requests.
  If this happens, wait a few minutes.
- For better reliability behind a reverse proxy, consider adding an Nginx container.
