-- Cloudflare D1 / SQLite Schema for Taiwan Book Finder

CREATE TABLE IF NOT EXISTS books (
    isbn TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    author TEXT DEFAULT '',
    publisher TEXT DEFAULT '',
    pub_date TEXT DEFAULT '',          -- YYYY-MM format (e.g. '2026-04')
    pub_year INTEGER DEFAULT 0,        -- e.g. 2026
    age_group TEXT DEFAULT '',         -- Standardized: 嬰幼兒(0-3歲), 幼兒(3-6歲), 兒童(6-12歲), 青少年, 成人(一般), 成人(學術)
    rating TEXT DEFAULT '普遍級',       -- 普遍級 / 限制級
    category TEXT DEFAULT '',          -- 建議上架分類: 漫畫書, 兒童讀物, 小說, ...
    subject TEXT DEFAULT '',           -- 圖書主題 / 文化部類別
    media_type TEXT DEFAULT '圖書',     -- 圖書, 數位平台電子書, 有聲出版品
    price INTEGER DEFAULT 0,
    keywords TEXT DEFAULT '',
    summary TEXT DEFAULT '',           -- 書籍簡介 (from MOC or future enrichment)
    is_moc INTEGER DEFAULT 0,          -- 1 if selected by 文化部中小學生讀物選介
    is_moc_star INTEGER DEFAULT 0,     -- 1 if 精選之星
    moc_edition TEXT DEFAULT '',       -- e.g. 第48次
    moc_ages TEXT DEFAULT '',          -- Fine-grained ages from MOC, e.g. 小學低年級、小學中年級
    source TEXT DEFAULT 'NCL',         -- NCL / MOC / NCL+MOC
    cover_url TEXT DEFAULT '',         -- Book cover image URL (MOC / Google Books / Openbook)
    enriched_at TEXT DEFAULT '',       -- Timestamp or 'checked' when external API was queried
    award_tag TEXT DEFAULT '',         -- e.g. 'Openbook童書', 'Openbook好書獎', '金漫獎'
    external_url TEXT DEFAULT '',      -- Optional link to official award review page
    is_safe INTEGER DEFAULT 1,         -- Pre-computed: 0 if 限制級 or unsafe keywords
    is_exam INTEGER DEFAULT 0,         -- Pre-computed: 1 if 考試/教科書/學術書/題庫
    age_min INTEGER,                   -- 適讀年齡下限（歲）；查過但無法判斷時為 NULL
    age_max INTEGER,                   -- 適讀年齡上限（歲）
    age_source TEXT DEFAULT '',        -- moc=文化部評審 / ai=AI 推估 / web=上網查證
    age_confidence TEXT DEFAULT '',    -- high / medium / low
    age_checked_at TEXT DEFAULT ''     -- 查核日期；空字串 = 還沒查過
);

CREATE INDEX IF NOT EXISTS idx_books_default_browse ON books(is_safe, is_exam, is_moc_star DESC, is_moc DESC, pub_date DESC);
CREATE INDEX IF NOT EXISTS idx_books_latest_print ON books(is_safe, is_exam, media_type, pub_date DESC);
CREATE INDEX IF NOT EXISTS idx_books_age_browse ON books(is_safe, is_exam, age_group, pub_date DESC);
CREATE INDEX IF NOT EXISTS idx_books_cat_browse ON books(is_safe, is_exam, category, pub_date DESC);
CREATE INDEX IF NOT EXISTS idx_books_award_browse ON books(is_safe, is_exam, award_tag, pub_date DESC);

CREATE INDEX IF NOT EXISTS idx_books_age ON books(age_group);
CREATE INDEX IF NOT EXISTS idx_books_category ON books(category);
CREATE INDEX IF NOT EXISTS idx_books_rating ON books(rating);
CREATE INDEX IF NOT EXISTS idx_books_pub_date ON books(pub_date DESC);
CREATE INDEX IF NOT EXISTS idx_books_pub_year ON books(pub_year DESC);
CREATE INDEX IF NOT EXISTS idx_books_media_type ON books(media_type);
CREATE INDEX IF NOT EXISTS idx_books_is_moc ON books(is_moc);
CREATE INDEX IF NOT EXISTS idx_books_filter_combo ON books(rating, age_group, category, pub_date DESC);

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
