// Cloudflare Pages Function: GET /api/enrich?isbn=...
// Multi-tier on-demand enrichment with automatic Cloudflare D1 caching:
//   1. Google Books exact ISBN lookup
//   2. Google Books raw ISBN lookup (verified by industryIdentifiers)
//   3. Google Books title + publisher fallback (catches ebook editions of print books)
//   4. Open Library Covers API fallback

function normTitle(str) {
  return String(str || "")
    .replace(/[\s　:：\-—─（）()【】\[\]《》「」『』,，.。!！?？·・‧=＝～~]+/g, "")
    .toLowerCase();
}

function cleanBaseTitle(str) {
  return String(str || "")
    .replace(/\s*\(第\d+冊\)\s*/g, "")
    .replace(/\s*\.\s*\d+\s*$/g, "")
    .replace(/\s*[\(（]全[\)）]\s*/g, "")
    .split("=")[0]
    .trim();
}

async function queryGoogleBooks(query, apiKey) {
  let url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=5`;
  if (apiKey) {
    url += `&key=${encodeURIComponent(apiKey)}`;
  }
  const resp = await fetch(url, {
    headers: { "User-Agent": "TW-Book-Finder/1.0" },
  });
  if (resp.status === 429) {
    return { status: 429, items: [] };
  }
  if (!resp.ok) {
    return { status: resp.status, items: [] };
  }
  const data = await resp.json();
  return { status: 200, items: data.items || [] };
}

function extractVolume(item) {
  const vol = item.volumeInfo || {};
  const imgLinks = vol.imageLinks || {};
  let cover = imgLinks.thumbnail || imgLinks.smallThumbnail || "";
  if (cover.startsWith("http://")) {
    cover = "https://" + cover.slice("http://".length);
  }
  const summary = (vol.description || "").trim();
  return { cover_url: cover, summary };
}

async function checkOpenLibraryCover(isbn) {
  const url = `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-M.jpg?default=false`;
  try {
    const r = await fetch(url, { method: "HEAD" });
    if (r.ok && (r.headers.get("Content-Type") || "").startsWith("image/")) {
      return `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-M.jpg`;
    }
  } catch {
    // ignore
  }
  return "";
}

async function lookupCoverAndSummary(row, apiKey) {
  const isbn = row.isbn;
  try {
    // 1. Exact ISBN lookup on Google Books
    const r1 = await queryGoogleBooks(`isbn:${isbn}`, apiKey);
    if (r1.status === 429) return { cover_url: "", summary: "", ok: false, rate_limited: true };
    if (r1.status === 200 && r1.items.length > 0) {
      const ex = extractVolume(r1.items[0]);
      if (ex.cover_url || ex.summary) return { ...ex, ok: true, rate_limited: false };
    }

    // 2. Fallback raw ISBN query (verified via industryIdentifiers)
    const r2 = await queryGoogleBooks(isbn, apiKey);
    if (r2.status === 429) return { cover_url: "", summary: "", ok: false, rate_limited: true };
    if (r2.status === 200 && r2.items.length > 0) {
      const matched = r2.items.find((it) => {
        const ids = (it.volumeInfo && it.volumeInfo.industryIdentifiers) || [];
        return ids.some((x) => String(x.identifier || "").replace(/[^0-9Xx]/g, "").toUpperCase() === isbn);
      });
      if (matched) {
        const ex = extractVolume(matched);
        if (ex.cover_url || ex.summary) return { ...ex, ok: true, rate_limited: false };
      }
    }

    // 3. Title + Publisher fallback on Google Books (finds ebook edition covers for print books)
    const baseTitle = cleanBaseTitle(row.title);
    const normTarget = normTitle(baseTitle);
    if (normTarget.length >= 2) {
      const pub = (row.publisher || "").trim();
      const q3 = pub ? `intitle:${baseTitle} ${pub}` : `intitle:${baseTitle}`;
      const r3 = await queryGoogleBooks(q3, apiKey);
      if (r3.status === 429) return { cover_url: "", summary: "", ok: false, rate_limited: true };
      if (r3.status === 200 && r3.items.length > 0) {
        const best = r3.items.find((it) => {
          const vt = normTitle((it.volumeInfo && it.volumeInfo.title) || "");
          if (!vt) return false;
          const img = it.volumeInfo && it.volumeInfo.imageLinks;
          return img && (vt === normTarget || vt.includes(normTarget) || normTarget.includes(vt));
        });
        if (best) {
          const ex = extractVolume(best);
          if (ex.cover_url || ex.summary) return { ...ex, ok: true, rate_limited: false };
        }
      }
    }

    // 4. Open Library cover fallback
    const olCover = await checkOpenLibraryCover(isbn);
    if (olCover) {
      return { cover_url: olCover, summary: "", ok: true, rate_limited: false };
    }

    return { cover_url: "", summary: "", ok: r1.status === 200, rate_limited: false };
  } catch {
    return { cover_url: "", summary: "", ok: false, rate_limited: false };
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const isbn = (url.searchParams.get("isbn") || "").replace(/[^0-9Xx]/g, "").toUpperCase();
  const force = url.searchParams.get("force") === "1";
  if (!isbn || (isbn.length !== 10 && isbn.length !== 13)) {
    return Response.json({ error: "Invalid ISBN" }, { status: 400 });
  }

  try {
    const row = await env.DB.prepare(
      "SELECT isbn, title, publisher, cover_url, summary, enriched_at FROM books WHERE isbn = ?"
    )
      .bind(isbn)
      .first();

    if (!row) {
      return Response.json({ error: "Book not found" }, { status: 404 });
    }

    if (row.enriched_at && !force) {
      return Response.json(
        {
          isbn: row.isbn,
          cover_url: row.cover_url || "",
          summary: row.summary || "",
          cached: true,
          rate_limited: false,
        },
        { headers: { "Cache-Control": "public, max-age=3600" } }
      );
    }

    const apiKey = env.GOOGLE_BOOKS_API_KEY || "";
    const res = await lookupCoverAndSummary(row, apiKey);
    const finalCover = row.cover_url || res.cover_url || "";
    const finalSummary = row.summary || res.summary || "";

    if (res.ok) {
      const stamp = finalCover || finalSummary ? new Date().toISOString().slice(0, 10) : "checked";
      await env.DB.prepare(
        "UPDATE books SET cover_url = ?, summary = ?, enriched_at = ? WHERE isbn = ?"
      )
        .bind(finalCover, finalSummary, stamp, isbn)
        .run();
    }

    return Response.json(
      {
        isbn,
        cover_url: finalCover,
        summary: finalSummary,
        cached: false,
        rate_limited: Boolean(res.rate_limited),
      },
      { headers: { "Cache-Control": "public, max-age=300" } }
    );
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
