// Cloudflare Pages Function: GET /api/stats
// Returns database summary, age group counts, top categories, and available years

export async function onRequestGet({ env }) {
  try {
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
    for (const row of metaRes.results || []) {
      meta[row.key] = row.value;
    }

    return Response.json(
      {
        total_books: mocRes?.total || 0,
        moc_count: mocRes?.moc_count || 0,
        moc_star_count: mocRes?.star_count || 0,
        updated_at: meta.updated_at || "",
        latest_month: meta.latest_month || "",
        age_groups: ageRes.results || [],
        categories: catRes.results || [],
        years: yearRes.results || [],
      },
      {
        headers: {
          "Cache-Control": "public, max-age=600",
        },
      }
    );
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
