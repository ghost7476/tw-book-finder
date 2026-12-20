// Cloudflare Pages Function: GET /api/enrich?isbn=...
// On-demand enrichment via Google Books API with automatic Cloudflare D1 caching.

async function lookupGoogleBooks(isbn) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}`;
  try {
    const resp = await fetch(url, {
      headers: { "User-Agent": "TW-Book-Finder/1.0" },
    });
    if (!resp.ok) return { cover_url: "", summary: "", ok: false };
    const data = await resp.json();
    const items = data.items || [];
    if (!items.length) return { cover_url: "", summary: "", ok: true };

    const vol = items[0].volumeInfo || {};
    const imgLinks = vol.imageLinks || {};
    let cover = imgLinks.thumbnail || imgLinks.smallThumbnail || "";
    if (cover.startsWith("http://")) {
      cover = "https://" + cover.slice("http://".length);
    }
    const summary = (vol.description || "").trim();
    return { cover_url: cover, summary, ok: true };
  } catch {
    return { cover_url: "", summary: "", ok: false };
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
        },
        { headers: { "Cache-Control": "public, max-age=3600" } }
      );
    }

    const res = await lookupGoogleBooks(isbn);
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
      },
      { headers: { "Cache-Control": "public, max-age=600" } }
    );
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
