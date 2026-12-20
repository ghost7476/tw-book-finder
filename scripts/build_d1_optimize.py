"""
Applies D1 read-optimization columns (is_safe, is_exam), composite indexes,
and pre-computed stats_json / default_total into local data/books.db,
and exports a single self-contained data/d1_optimize.sql for remote Cloudflare D1.
"""

import json
import sqlite3
from datetime import datetime
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "books.db"
OUT_SQL = ROOT_DIR / "data" / "d1_optimize.sql"

UNSAFE_KEYWORDS = [
    "床上功夫", "情色", "色色", "淫", "調教", "魅魔", "發情",
    "肉慾", "春藥", "催眠", "癡漢", "18禁", "後宮", "榨乾",
    "色誘", "女體", "侵犯", "禁斷", "愛液", "肉體", "H漫",
]

EXAM_TITLE_KEYWORDS = [
    "歷屆題庫", "試題解析", "模擬試題", "考前猜題", "專業能力測驗",
    "速成總整理", "上榜筆記", "講義", "測驗題庫", "導入結案報告",
]


def esc(v: str) -> str:
    return "'" + str(v or "").replace("'", "''") + "'"


def main():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cols = {r[1] for r in conn.execute("PRAGMA table_info(books)").fetchall()}

    if "is_safe" not in cols:
        conn.execute("ALTER TABLE books ADD COLUMN is_safe INTEGER DEFAULT 1")
    if "is_exam" not in cols:
        conn.execute("ALTER TABLE books ADD COLUMN is_exam INTEGER DEFAULT 0")

    unsafe_cond = " OR ".join(
        f"(title LIKE '%{kw}%' OR summary LIKE '%{kw}%')" for kw in UNSAFE_KEYWORDS
    )
    exam_cond = " OR ".join(f"title LIKE '%{kw}%'" for kw in EXAM_TITLE_KEYWORDS)

    conn.execute("UPDATE books SET is_safe = 1, is_exam = 0")
    conn.execute(f"UPDATE books SET is_safe = 0 WHERE rating = '限制級' OR {unsafe_cond}")
    conn.execute(
        f"UPDATE books SET is_exam = 1 WHERE category IN ('考試用書', '教科書', '參考書') OR age_group = '成人(學術)' OR {exam_cond}"
    )

    index_stmts = [
        "CREATE INDEX IF NOT EXISTS idx_books_default_browse ON books(is_safe, is_exam, is_moc_star DESC, is_moc DESC, pub_date DESC);",
        "CREATE INDEX IF NOT EXISTS idx_books_latest_print ON books(is_safe, is_exam, media_type, pub_date DESC);",
        "CREATE INDEX IF NOT EXISTS idx_books_age_browse ON books(is_safe, is_exam, age_group, pub_date DESC);",
        "CREATE INDEX IF NOT EXISTS idx_books_cat_browse ON books(is_safe, is_exam, category, pub_date DESC);",
        "CREATE INDEX IF NOT EXISTS idx_books_award_browse ON books(is_safe, is_exam, award_tag, pub_date DESC);",
    ]
    for stmt in index_stmts:
        conn.execute(stmt)

    # Pre-compute stats_json and default_total
    meta = dict(conn.execute("SELECT key, value FROM meta").fetchall())
    summary = conn.execute(
        "SELECT COUNT(*) AS total, COALESCE(SUM(is_moc), 0) AS moc_count, COALESCE(SUM(is_moc_star), 0) AS star_count FROM books"
    ).fetchone()
    age_groups = [
        dict(r) for r in conn.execute(
            "SELECT age_group AS name, COUNT(*) AS count FROM books WHERE age_group != '' GROUP BY age_group ORDER BY count DESC"
        ).fetchall()
    ]
    categories = [
        dict(r) for r in conn.execute(
            "SELECT category AS name, COUNT(*) AS count FROM books WHERE category != '' GROUP BY category ORDER BY count DESC LIMIT 30"
        ).fetchall()
    ]
    cur_year = datetime.now().year
    years = [
        dict(r) for r in conn.execute(
            "SELECT pub_year AS year, COUNT(*) AS count FROM books WHERE pub_year >= 2015 AND pub_year <= ? GROUP BY pub_year ORDER BY pub_year DESC",
            (cur_year,),
        ).fetchall()
    ]
    default_total = conn.execute(
        "SELECT COUNT(*) FROM books WHERE is_safe = 1 AND is_exam = 0"
    ).fetchone()[0]

    stats_payload = {
        "total_books": summary["total"],
        "moc_count": summary["moc_count"],
        "moc_star_count": summary["star_count"],
        "updated_at": meta.get("updated_at", ""),
        "latest_month": meta.get("latest_month", ""),
        "age_groups": age_groups,
        "categories": categories,
        "years": years,
    }
    stats_json = json.dumps(stats_payload, ensure_ascii=False)

    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('stats_json', ?)", (stats_json,))
    conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('default_total', ?)", (str(default_total),))
    conn.commit()

    unsafe_cnt = conn.execute("SELECT COUNT(*) FROM books WHERE is_safe = 0").fetchone()[0]
    exam_cnt = conn.execute("SELECT COUNT(*) FROM books WHERE is_exam = 1").fetchone()[0]
    conn.close()

    sql_lines = [
        "ALTER TABLE books ADD COLUMN is_safe INTEGER DEFAULT 1;",
        "ALTER TABLE books ADD COLUMN is_exam INTEGER DEFAULT 0;",
        f"UPDATE books SET is_safe = 0 WHERE rating = '限制級' OR {unsafe_cond};",
        f"UPDATE books SET is_exam = 1 WHERE category IN ('考試用書', '教科書', '參考書') OR age_group = '成人(學術)' OR {exam_cond};",
        *index_stmts,
        f"INSERT OR REPLACE INTO meta (key, value) VALUES ('stats_json', {esc(stats_json)});",
        f"INSERT OR REPLACE INTO meta (key, value) VALUES ('default_total', {esc(str(default_total))});",
    ]
    OUT_SQL.write_text("\n".join(sql_lines), encoding="utf-8")
    print(f"Optimized local DB & exported {OUT_SQL}")
    print(f"  is_safe=0: {unsafe_cnt:,} | is_exam=1: {exam_cnt:,} | default_total: {default_total:,}")


if __name__ == "__main__":
    main()
