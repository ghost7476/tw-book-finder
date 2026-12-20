// Cloudflare Pages Function: GET /api/stats
// Uses Cloudflare Edge Cache + pre-computed meta.stats_json (1 D1 row read instead of 726k!)

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default;
  const cacheKey = new Request(request.url, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    // Fast path: 1 single row read from meta table
    const pre = await env.DB.prepare("SELECT value FROM meta WHERE key = 'stats_json'").first();
    let payload;

    if (pre && pre.value) {
      payload = JSON.parse(pre.value);
    } else {
      // Fallback if stats_json not yet built
      const [metaRes, ageRes, catRes, yearRes, mocRes] = await Promise.all([
        env.DB.prepare("SELECT key, value FROM meta").all(),
        env.DB.prepare(
          "SELECT age_group AS name, COUNT(*) AS count FROM books WHERE age_group != '' GROUP BY age_group ORDER BY count DESC"
        ).all(),
        env.DB.prepare(
          "SELECT category AS name, COUNT(*) AS count FROM books WHERE category != '' GROUP BY category ORDER BY count DESC LIMIT 30"
        ).all(),
        env.DB.prepare(
          "SELECT pub_year AS year, COUNT(*) AS count FROM books WHERE pub_year >= 2015 AND pub_year <= ? GROUP BY pub_year ORDER BY pub_year DESC"
        ).bind(new Date().getFullYear()).all(),
        env.DB.prepare(
          "SELECT COUNT(*) AS total, SUM(is_moc) AS moc_count, SUM(is_moc_star) AS star_count FROM books"
        ).first(),
      ]);
      const meta = {};
      for (const row of metaRes.results || []) meta[row.key] = row.value;
      payload = {
        total_books: mocRes?.total || 0,
        moc_count: mocRes?.moc_count || 0,
        moc_star_count: mocRes?.star_count || 0,
        updated_at: meta.updated_at || "",
        latest_month: meta.latest_month || "",
        age_groups: ageRes.results || [],
        categories: catRes.results || [],
        years: yearRes.results || [],
      };
    }

    const resp = Response.json(payload, {
      headers: {
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
      },
    });
    if (waitUntil) waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
