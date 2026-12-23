// Cloudflare Pages Function: GET /api/books
// Optimized for Cloudflare D1 free tier:
//   - Cloudflare Edge Cache (0 D1 reads on repeat/homepage requests)
//   - Pre-computed indexed is_safe & is_exam columns (eliminates full-table NOT LIKE scans)
//   - Optional no_count=1 for shelves + pre-computed default_total for default landing

// NCL's coarse groups, used when a book has no trustworthy fine-grained age yet
const NCL_AGE_GROUPS = [
  ["嬰幼兒(0-3歲)", 0, 3],
  ["幼兒(3-6歲)", 3, 6],
  ["兒童(6-12歲)", 6, 12],
  ["青少年", 12, 18],
];

// "6-8" → books whose checked age range overlaps 6-8. Unchecked or low-confidence books
// fall back to age_group. Any other value (e.g. "成人(一般)") matches age_group exactly.
function ageCondition(token) {
  const m = token.match(/^(\d{1,2})-(\d{1,2})$/);
  if (!m) return { sql: "age_group = ?", binds: [token] };
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  const groups = NCL_AGE_GROUPS.filter(([, a, b]) => a < hi && b > lo).map(([name]) => name);
  const checked = "(age_confidence IN ('high', 'medium') AND age_min < ? AND age_max > ?)";
  if (!groups.length) return { sql: checked, binds: [hi, lo] };
  return {
    sql: `(${checked} OR (age_confidence NOT IN ('high', 'medium') AND age_group IN (${groups.map(() => "?").join(",")})))`,
    binds: [hi, lo, ...groups],
  };
}

export async function onRequestGet({ request, env, waitUntil }) {
  const cache = caches.default;
  const cacheKey = new Request(request.url, { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const url = new URL(request.url);
  const p = url.searchParams;

  const q = (p.get("q") || "").trim();
  const topic = (p.get("topic") || "").trim();
  const topicFiction = p.get("topic_fiction") === "1";
  const age = (p.get("age") || "").trim();
  const category = (p.get("category") || "").trim();
  const mediaType = (p.get("media_type") || "").trim();
  const year = parseInt(p.get("year") || "0", 10) || 0;
  const yearFrom = parseInt(p.get("year_from") || "0", 10) || 0;
  const yearTo = parseInt(p.get("year_to") || "0", 10) || 0;
  const safe = p.get("safe") !== "0";
  const hideExam = p.get("hide_exam") !== "0";
  const mocOnly = p.get("moc_only") === "1";
  const mocStarOnly = p.get("moc_star") === "1";
  const hasCover = p.get("has_cover") === "1";
  const publishedOnly = p.get("published_only") === "1";
  const noCount = p.get("no_count") === "1";
  const award = (p.get("award") || "").trim();
  const maxPubDate = new Date().toISOString().slice(0, 7);
  const sort = p.get("sort") || "moc_first";
  const page = Math.max(1, parseInt(p.get("page") || "1", 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(p.get("limit") || "24", 10) || 24));
  const offset = (page - 1) * limit;

  const where = [];
  const binds = [];

  if (safe) {
    where.push("is_safe = 1");
  }
  if (hideExam && !age.includes("成人(學術)")) {
    where.push("is_exam = 0");
  }
  if (mocOnly) {
    where.push("is_moc = 1");
  }
  if (mocStarOnly) {
    where.push("is_moc_star = 1");
  }
  if (hasCover) {
    where.push("cover_url != ''");
  }
  if (publishedOnly) {
    where.push("pub_date <= ?");
    binds.push(maxPubDate);
  }
  if (award) {
    // award_tag > '' lets idx_books_award_browse skip the 150k books without an award
    where.push("award_tag > '' AND award_tag LIKE ?");
    binds.push(`%${award}%`);
  }
  if (age) {
    const conds = age.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8).map(ageCondition);
    if (conds.length) {
      where.push(`(${conds.map((c) => c.sql).join(" OR ")})`);
      binds.push(...conds.flatMap((c) => c.binds));
    }
  }
  if (category) {
    const cats = category.split(",").map((s) => s.trim()).filter(Boolean);
    if (cats.length === 1) {
      where.push("category = ?");
      binds.push(cats[0]);
    } else if (cats.length > 1) {
      where.push(`category IN (${cats.map(() => "?").join(",")})`);
      binds.push(...cats);
    }
  }
  if (mediaType) {
    where.push("media_type = ?");
    binds.push(mediaType);
  }
  if (year > 0) {
    where.push("pub_year = ?");
    binds.push(year);
  } else {
    if (yearFrom > 0) {
      where.push("pub_year >= ?");
      binds.push(yearFrom);
    }
    if (yearTo > 0) {
      where.push("pub_year <= ?");
      binds.push(yearTo);
    }
  }
  if (topic) {
    const terms = topic.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12);
    if (terms.length) {
      const orParts = [];
      for (const t of terms) {
        const like = `%${t}%`;
        orParts.push("(title LIKE ? OR keywords LIKE ? OR summary LIKE ?)");
        binds.push(like, like, like);
      }
      where.push(`(${orParts.join(" OR ")})`);
    }
    if (topicFiction && !category) {
      where.push("(category IN ('漫畫書', '小說', '文學', '兒童讀物', '') OR category IS NULL)");
    }
  }
  if (q) {
    const tokens = q.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const tok of tokens) {
      const like = `%${tok}%`;
      where.push("(title LIKE ? OR author LIKE ? OR publisher LIKE ? OR keywords LIKE ? OR isbn LIKE ? OR summary LIKE ?)");
      binds.push(like, like, like, like, like, like);
    }
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  // Use index-aligned ORDER BY expressions so SQLite avoids full-table temp B-tree sorts
  let orderSql = "ORDER BY pub_date DESC";
  if (sort === "moc_first") {
    orderSql = "ORDER BY is_moc_star DESC, is_moc DESC, pub_date DESC";
  } else if (sort === "rich_first") {
    orderSql = "ORDER BY CASE WHEN cover_url != '' THEN 0 ELSE 1 END, is_moc_star DESC, is_moc DESC, pub_date DESC";
  } else if (sort === "date_asc") {
    orderSql = "ORDER BY pub_date ASC";
  } else if (sort === "price_asc") {
    orderSql = "ORDER BY CASE WHEN price > 0 THEN 0 ELSE 1 END, price ASC, pub_date DESC";
  }

  const isDefaultUnfiltered =
    safe && hideExam && !q && !topic && !age && !category && !mediaType &&
    !year && !yearFrom && !yearTo && !mocOnly && !mocStarOnly && !hasCover && !publishedOnly && !award;

  try {
    // Use LIMIT + 1 pagination (zero COUNT(*) scans! Reads only ~25 rows even with 1M books)
    const { results } = await env.DB.prepare(
      `SELECT isbn, title, author, publisher, pub_date, pub_year, age_group, rating,
              category, subject, media_type, price, keywords, summary,
              is_moc, is_moc_star, moc_edition, moc_ages, source,
              cover_url, enriched_at, award_tag, external_url,
              age_min, age_max, age_source, age_confidence
       FROM books
       ${whereSql}
       ${orderSql}
       LIMIT ? OFFSET ?`
    )
      .bind(...binds, limit + 1, offset)
      .all();

    const rows = results || [];
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;

    let total = null;
    if (isDefaultUnfiltered && !noCount) {
      const metaRow = await env.DB.prepare("SELECT value FROM meta WHERE key = 'default_total'").first();
      if (metaRow) total = parseInt(metaRow.value, 10) || null;
    } else if (!hasNext) {
      total = offset + items.length;
    }

    const resp = Response.json(
      {
        total,
        has_next: hasNext,
        page,
        limit,
        total_pages: total !== null ? Math.ceil(total / limit) : null,
        items,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=3600, s-maxage=1296000",
        },
      }
    );
    if (waitUntil) waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
