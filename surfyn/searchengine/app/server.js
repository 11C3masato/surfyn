const express = require("express");
const axios = require("axios");
const cheerio = require("cheerio");
const rateLimit = require("express-rate-limit");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: { error: "Too many requests, slow down." },
});

app.use(limiter);
app.use(express.static(path.join(__dirname, "public")));
app.use(express.json());

const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:122.0) Gecko/20100101 Firefox/122.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_2) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15",
];

function randomUA() {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

function stripTracking(url) {
  if (!url) return url;
  try {
    if (url.startsWith("/url?")) {
      const params = new URLSearchParams(url.slice(5));
      return params.get("q") || url;
    }
    const u = new URL(url);
    const tracking = [
      "utm_source","utm_medium","utm_campaign","utm_term","utm_content",
      "fbclid","gclid","msclkid","ref","source","ved","usg","sa",
    ];
    tracking.forEach((p) => u.searchParams.delete(p));
    return u.toString();
  } catch {
    return url;
  }
}

async function googleFetch(url) {
  const response = await axios.get(url, {
    headers: {
      "User-Agent": randomUA(),
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Accept-Encoding": "gzip, deflate, br",
      "DNT": "1",
      "Connection": "keep-alive",
      "Upgrade-Insecure-Requests": "1",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Cache-Control": "max-age=0",
    },
    timeout: 12000,
    maxRedirects: 3,
  });
  return response.data;
}

// ── WEB RESULTS ──────────────────────────────────────────────
function parseWebResults(html) {
  const $ = cheerio.load(html);
  const results = [];

  $("div.g, div[data-sokoban-container]").each((_, el) => {
    const $el = $(el);
    const title = $el.find("h3").first().text().trim();
    const rawUrl = $el.find("a[href]").first().attr("href") || "";
    const url = stripTracking(rawUrl);
    const snippet = $el.find("[data-sncf], .VwiC3b, .yXK7lf, span.aCOpRe").first().text().trim();

    if (title && url && url.startsWith("http") && !url.includes("google.com")) {
      let displayUrl = "";
      try {
        const u = new URL(url);
        displayUrl = u.hostname.replace("www.", "") + u.pathname;
        if (displayUrl.length > 60) displayUrl = displayUrl.slice(0, 60) + "…";
      } catch { displayUrl = url; }
      results.push({ title, url, displayUrl, snippet });
    }
  });

  const seen = new Set();
  return results.filter((r) => {
    if (seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });
}

function parseInfoBox(html) {
  const $ = cheerio.load(html);
  const box = {};
  const kpTitle = $("[data-attrid='title'] span, .qrShPb span").first().text().trim();
  if (kpTitle) box.title = kpTitle;
  const kpDesc = $("[data-attrid='description'] span, .kno-rdesc span").first().text().trim();
  if (kpDesc) box.description = kpDesc.split(". ").slice(0, 3).join(". ") + ".";
  const featured = $(".hgKElc, .LGOjhe, [data-tts='answers']").first().text().trim();
  if (featured && !box.description) box.featured = featured;
  return Object.keys(box).length ? box : null;
}

// ── IMAGE RESULTS ─────────────────────────────────────────────
function parseImageResults(html) {
  const images = [];

  // Method 1: extract from Google's embedded JSON using "ou" (original URL) pattern
  const scriptBlocks = html.match(/<script[^>]*>([\s\S]*?)<\/script>/gi) || [];

  for (const block of scriptBlocks) {
    const ouMatches = block.match(/"ou":"(https?:\/\/[^"]+\.(?:jpg|jpeg|png|gif|webp)[^"]*)"/gi) || [];
    const ptMatches = block.match(/"pt":"([^"]{3,100})"/gi) || [];
    const ruMatches = block.match(/"ru":"(https?:\/\/[^"]+)"/gi) || [];

    ouMatches.forEach((m, i) => {
      if (images.length >= 20) return;
      const imgUrl = m.replace(/"ou":"/, "").replace(/"$/, "");
      const title = ptMatches[i] ? ptMatches[i].replace(/"pt":"/, "").replace(/"$/, "") : "Image";
      const pageUrl = ruMatches[i] ? ruMatches[i].replace(/"ru":"/, "").replace(/"$/, "") : imgUrl;
      let source = "";
      try { source = new URL(pageUrl).hostname.replace("www.", ""); } catch {}
      images.push({ title, url: pageUrl, imgUrl, source });
    });

    if (images.length >= 20) break;
  }

  // Method 2: fallback — scrape data-src / src from img tags in results
  if (images.length < 4) {
    const $ = cheerio.load(html);
    $("img[src^='http'], img[data-src^='http']").each((_, el) => {
      if (images.length >= 20) return false;
      const src = $(el).attr("data-src") || $(el).attr("src");
      if (!src || src.includes("google") || src.length < 20) return;
      images.push({ title: $(el).attr("alt") || "Image", url: src, imgUrl: src, source: "" });
    });
  }

  const seen = new Set();
  return images.filter((img) => {
    if (seen.has(img.imgUrl)) return false;
    seen.add(img.imgUrl);
    return true;
  }).slice(0, 20);
}

// ── VIDEO RESULTS ─────────────────────────────────────────────
function extractYouTubeId(url) {
  if (!url) return null;
  const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return m ? m[1] : null;
}

function parseVideoResults(html) {
  const $ = cheerio.load(html);
  const videos = [];

  // Scan all links for YouTube
  $("a[href]").each((_, el) => {
    if (videos.length >= 16) return false;
    const $a = $(el);
    const href = $a.attr("href") || "";
    const url = stripTracking(href);
    const ytId = extractYouTubeId(url);

    if (!ytId) return;

    // Walk up to find the result container
    const $card = $a.closest("div.g, div[data-sokoban-container], div[data-hveid]").first();
    const title = ($card.find("h3").first().text() ||
                   $a.find("h3").text() ||
                   $a.closest("div").find("h3").text()).trim();

    if (!title || title.length < 3) return;

    const channel = $card.find(".hDeAhf, .sCuL3, .pcJO7e, [aria-label]").first().text().trim();
    const duration = $card.find(".J1mWY, .dG8ngd, .wCIBKb").first().text().trim();
    const snippet = $card.find(".VwiC3b, .aCOpRe").first().text().trim();
    const thumbnail = `https://img.youtube.com/vi/${ytId}/mqdefault.jpg`;

    videos.push({ title, url, channel, duration, thumbnail, source: "youtube.com", snippet, ytId });
  });

  // Also parse general video cards (Vimeo, Dailymotion, etc.)
  $("div.g, div[data-sokoban-container]").each((_, el) => {
    if (videos.length >= 16) return false;
    const $el = $(el);
    const title = $el.find("h3").first().text().trim();
    const rawUrl = $el.find("a[href]").first().attr("href") || "";
    const url = stripTracking(rawUrl);

    if (!title || !url.startsWith("http")) return;
    if (extractYouTubeId(url)) return; // already handled

    const isVideoSite = ["vimeo.com","dailymotion.com","twitch.tv","tiktok.com"].some(s => url.includes(s));
    if (!isVideoSite) return;

    let source = "";
    try { source = new URL(url).hostname.replace("www.", ""); } catch {}
    const channel = $el.find(".hDeAhf, .sCuL3").first().text().trim();
    const snippet = $el.find(".VwiC3b, .aCOpRe").first().text().trim();
    const thumbnail = null;

    videos.push({ title, url, channel, duration: "", thumbnail, source, snippet, ytId: null });
  });

  const seen = new Set();
  return videos.filter((v) => {
    if (seen.has(v.url)) return false;
    seen.add(v.url);
    return true;
  }).slice(0, 16);
}

// ── ROUTES ────────────────────────────────────────────────────
app.get("/api/search", async (req, res) => {
  const { q, page = 0, type = "web", safe = "off" } = req.query;

  if (!q || q.trim().length === 0) return res.status(400).json({ error: "Query required" });
  if (q.length > 500) return res.status(400).json({ error: "Query too long" });

  let googleUrl;
  if (type === "images") {
    googleUrl = `https://www.google.com/search?q=${encodeURIComponent(q.trim())}&tbm=isch&safe=${safe}&hl=en`;
  } else if (type === "videos") {
    googleUrl = `https://www.google.com/search?q=${encodeURIComponent(q.trim())}&tbm=vid&safe=${safe}&hl=en`;
  } else {
    const start = parseInt(page) * 10;
    googleUrl = `https://www.google.com/search?q=${encodeURIComponent(q.trim())}&start=${start}&safe=${safe}&hl=en&num=10`;
  }

  try {
    const html = await googleFetch(googleUrl);

    if (html.includes("captcha")) {
      return res.status(429).json({ error: "Google is rate-limiting this server. Try again in a moment." });
    }

    let payload;
    if (type === "images") {
      const results = parseImageResults(html);
      payload = { query: q.trim(), page: 0, type, results, count: results.length };
    } else if (type === "videos") {
      const results = parseVideoResults(html);
      payload = { query: q.trim(), page: 0, type, results, count: results.length };
    } else {
      const results = parseWebResults(html);
      const infoBox = parseInfoBox(html);
      payload = { query: q.trim(), page: parseInt(page), type, results, infoBox, count: results.length };
    }

    res.json(payload);
  } catch (err) {
    console.error(`[${type}] error:`, err.message);
    if (err.response?.status === 429) {
      return res.status(429).json({ error: "Rate limited by Google. Wait a moment and retry." });
    }
    res.status(500).json({ error: "Search failed. Google may be blocking requests." });
  }
});

app.get("/api/health", (_, res) => res.json({ status: "ok", name: "surfyn" }));
app.get("*", (_, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Surfyn running on http://0.0.0.0:${PORT}`);
});
