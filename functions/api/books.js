// Cloudflare Pages Function: GET /api/books
// Queries Cloudflare D1 database (binding: env.DB)

const UNSAFE_KEYWORDS = [
  "床上功夫", "情色", "色色", "淫", "調教", "魅魔", "發情",
  "肉慾", "春藥", "催眠", "癡漢", "18禁", "後宮", "榨乾",
  "色誘", "女體", "侵犯", "禁斷", "愛液", "肉體", "H漫"
];

const EXAM_TITLE_KEYWORDS = [
  "歷屆題庫", "試題解析", "模擬試題", "考前猜題", "專業能力測驗",
  "速成總整理", "上榜筆記", "講義", "測驗題庫", "導入結案報告"
];

export async function onRequestGet({ request, env }) {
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
  const safe = p.get("safe") !== "0"; // default hide 限制級
  const hideExam = p.get("hide_exam") !== "0"; // default hide 考試用書 / 教科書
  const mocOnly = p.get("moc_only") === "1";
  const mocStarOnly = p.get("moc_star") === "1";
  const hasCover = p.get("has_cover") === "1";
  const publishedOnly = p.get("published_only") === "1";
  const award = (p.get("award") || "").trim();
  const maxPubDate = new Date().toISOString().slice(0, 7);
  const sort = p.get("sort") || "date_desc";
  const page = Math.max(1, parseInt(p.get("page") || "1", 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(p.get("limit") || "24", 10) || 24));
  const offset = (page - 1) * limit;

  const where = [];
  const binds = [];

  if (safe) {
    where.push("rating != '限制級'");
    const unsafeChecks = UNSAFE_KEYWORDS.map(() => "(title NOT LIKE ? AND summary NOT LIKE ?)");
    where.push(`(${unsafeChecks.join(" AND ")})`);
    for (const kw of UNSAFE_KEYWORDS) {
      const like = `%${kw}%`;
      binds.push(like, like);
    }
  }
  if (hideExam) {
    where.push("category NOT IN ('考試用書', '教科書', '參考書')");
    if (!age.includes("成人(學術)")) {
      where.push("age_group != '成人(學術)'");
    }
    const examChecks = EXAM_TITLE_KEYWORDS.map(() => "title NOT LIKE ?");
    where.push(`(${examChecks.join(" AND ")})`);
    for (const kw of EXAM_TITLE_KEYWORDS) {
      binds.push(`%${kw}%`);
    }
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
    where.push("pub_date != '' AND pub_date <= ? AND age_group != '成人(學術)' AND category != ''");
    binds.push(maxPubDate);
  }
  if (award) {
    where.push("award_tag LIKE ?");
    binds.push(`%${award}%`);
  }
  if (age) {
    const ages = age.split(",").map((s) => s.trim()).filter(Boolean);
    if (ages.length === 1) {
      where.push("age_group = ?");
      binds.push(ages[0]);
    } else if (ages.length > 1) {
      where.push(`age_group IN (${ages.map(() => "?").join(",")})`);
      binds.push(...ages);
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
    // Support space-separated multi-keyword AND search
    const tokens = q.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const tok of tokens) {
      const like = `%${tok}%`;
      where.push("(title LIKE ? OR author LIKE ? OR publisher LIKE ? OR keywords LIKE ? OR isbn LIKE ? OR summary LIKE ?)");
      binds.push(like, like, like, like, like, like);
    }
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  let orderSql = `ORDER BY CASE WHEN pub_date <= '${maxPubDate}' THEN 0 ELSE 1 END, pub_date DESC, is_moc_star DESC, is_moc DESC, isbn DESC`;
  if (sort === "rich_first") {
    orderSql = `ORDER BY CASE WHEN cover_url != '' THEN 0 ELSE 1 END, is_moc_star DESC, is_moc DESC, CASE WHEN pub_date <= '${maxPubDate}' THEN 0 ELSE 1 END, pub_date DESC, isbn DESC`;
  } else if (sort === "moc_first") {
    orderSql = `ORDER BY is_moc_star DESC, is_moc DESC, CASE WHEN cover_url != '' THEN 0 ELSE 1 END, CASE WHEN pub_date <= '${maxPubDate}' THEN 0 ELSE 1 END, pub_date DESC, isbn DESC`;
  } else if (sort === "date_asc") {
    orderSql = "ORDER BY pub_date ASC, isbn ASC";
  } else if (sort === "price_asc") {
    orderSql = "ORDER BY CASE WHEN price > 0 THEN 0 ELSE 1 END, price ASC, pub_date DESC";
  }

  try {
    const countStmt = env.DB.prepare(`SELECT COUNT(*) AS total FROM books ${whereSql}`).bind(...binds);
    const countRes = await countStmt.first();
    const total = countRes ? countRes.total : 0;

    const listStmt = env.DB.prepare(
      `SELECT isbn, title, author, publisher, pub_date, pub_year, age_group, rating,
              category, subject, media_type, price, keywords, summary,
              is_moc, is_moc_star, moc_edition, moc_ages, source,
              cover_url, enriched_at, award_tag, external_url
       FROM books
       ${whereSql}
       ${orderSql}
       LIMIT ? OFFSET ?`
    ).bind(...binds, limit, offset);
    const { results } = await listStmt.all();

    return Response.json(
      {
        total,
        page,
        limit,
        total_pages: Math.ceil(total / limit),
        items: results || [],
      },
      {
        headers: {
          "Cache-Control": "public, max-age=120",
        },
      }
    );
  } catch (err) {
    return Response.json({ error: String(err) }, { status: 500 });
  }
}
