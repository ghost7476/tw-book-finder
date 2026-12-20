// Cloudflare Pages Function: GET /api/enrich?isbn=...
// On-demand enrichment via Google Books API (supports optional env.GOOGLE_BOOKS_API_KEY)
// with automatic Cloudflare D1 caching.

async function queryGoogleBooks(query, apiKey) {
  let url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=3`;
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

async function lookupGoogleBooks(isbn, apiKey) {
  try {
    // 1. Exact ISBN lookup
    const r1 = await queryGoogleBooks(`isbn:${isbn}`, apiKey);
    if (r1.status === 429) return { cover_url: "", summary: "", ok: false, rate_limited: true };
    if (r1.status === 200 && r1.items.length > 0) {
      return { ...extractVolume(r1.items[0]), ok: true, rate_limited: false };
    }

    // 2. Fallback raw ISBN query (matches books where Google indexed ISBN in identifiers)
    const r2 = await queryGoogleBooks(isbn, apiKey);
    if (r2.status === 429) return { cover_url: "", summary: "", ok: false, rate_limited: true };
    if (r2.status === 200 && r2.items.length > 0) {
      const matched = r2.items.find((it) => {
        const ids = (it.volumeInfo && it.volumeInfo.industryIdentifiers) || [];
        return ids.some((x) => String(x.identifier || "").replace(/[^0-9Xx]/g, "").toUpperCase() === isbn);
      });
      if (matched) {
        return { ...extractVolume(matched), ok: true, rate_limited: false };
      }
    }

    return { cover_url: "", summary: "", ok: r1.status === 200, rate_limited: false };
  } catch {
    return { cover_url: "", summary: "", ok: false, rate_limited: false };
  }
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const isbn = (url.searchParams.get("isbn") || "").replace(/[^0-9Xx]/g, "").toUpperCase();
  if (!isbn || (isbn.length !== 10 && isbn.length !== 13)) {
    return Response.json({ error: "Invalid ISBN" }, { status: 400 });
  }

  try {
    const row = await env.DB.prepare(
      "SELECT isbn, cover_url, summary, enriched_at FROM books WHERE isbn = ?"
    )
      .bind(isbn)
      .first();

    if (!row) {
      return Response.json({ error: "Book not found" }, { status: 404 });
    }

    // Already enriched or checked before -> return cached D1 result immediately
    if (row.enriched_at) {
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
    const res = await lookupGoogleBooks(isbn, apiKey);
    const finalCover = row.cover_url || res.cover_url || "";
    const finalSummary = row.summary || res.summary || "";

    // Only persist to D1 when Google Books returned a valid 200 response (never cache 429)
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
