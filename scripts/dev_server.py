"""
Local development server for Taiwan Book Finder.
Serves public/ static files AND implements the exact same /api/books and /api/stats
endpoints as Cloudflare Pages Functions (functions/api/), backed by local data/books.db.
"""

import json
import math
import re
import sqlite3
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT_DIR / "public"
DB_PATH = ROOT_DIR / "data" / "books.db"


UNSAFE_KEYWORDS = [
    "床上功夫", "情色", "色色", "淫", "調教", "魅魔", "發情",
    "肉慾", "春藥", "催眠", "癡漢", "18禁", "後宮", "榨乾",
    "色誘", "女體", "侵犯", "禁斷", "愛液", "肉體", "H漫",
]


def get_conn():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


NCL_AGE_GROUPS = [("嬰幼兒(0-3歲)", 0, 3), ("幼兒(3-6歲)", 3, 6), ("兒童(6-12歲)", 6, 12), ("青少年", 12, 18)]


def age_condition(token: str) -> tuple[str, list]:
    """Mirror of ageCondition() in functions/api/books.js."""
    m = re.fullmatch(r"(\d{1,2})-(\d{1,2})", token)
    if not m:
        return "age_group = ?", [token]
    lo, hi = int(m[1]), int(m[2])
    groups = [name for name, a, b in NCL_AGE_GROUPS if a < hi and b > lo]
    checked = "(age_confidence IN ('high', 'medium') AND age_min < ? AND age_max > ?)"
    if not groups:
        return checked, [hi, lo]
    marks = ",".join("?" for _ in groups)
    return (
        f"({checked} OR (age_confidence NOT IN ('high', 'medium') AND age_group IN ({marks})))",
        [hi, lo, *groups],
    )


class BookFinderHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/stats":
            return self.handle_stats()
        if parsed.path == "/api/books":
            return self.handle_books(parse_qs(parsed.query))
        return super().do_GET()

    def handle_stats(self):
        if not DB_PATH.exists():
            return self.send_json({"error": "Database not built yet. Run scripts/fetch_data.py first."}, 500)
        conn = get_conn()
        try:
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
            years = [
                dict(r) for r in conn.execute(
                    "SELECT pub_year AS year, COUNT(*) AS count FROM books WHERE pub_year >= 2015 AND pub_year <= 2030 GROUP BY pub_year ORDER BY pub_year DESC"
                ).fetchall()
            ]
            self.send_json({
                "total_books": summary["total"],
                "moc_count": summary["moc_count"],
                "moc_star_count": summary["star_count"],
                "updated_at": meta.get("updated_at", ""),
                "latest_month": meta.get("latest_month", ""),
                "age_groups": age_groups,
                "categories": categories,
                "years": years,
            })
        finally:
            conn.close()

    def handle_books(self, qs):
        if not DB_PATH.exists():
            return self.send_json({"error": "Database not built yet. Run scripts/fetch_data.py first."}, 500)

        def param(k, default=""):
            vals = qs.get(k)
            return vals[0].strip() if vals else default

        q = param("q")
        topic = param("topic")
        age = param("age")
        category = param("category")
        media_type = param("media_type")
        year = int(param("year", "0") or 0)
        year_from = int(param("year_from", "0") or 0)
        year_to = int(param("year_to", "0") or 0)
        safe = param("safe", "1") != "0"
        hide_exam = param("hide_exam", "1") != "0"
        moc_only = param("moc_only", "0") == "1"
        moc_star = param("moc_star", "0") == "1"
        has_cover = param("has_cover", "0") == "1"
        award = param("award")
        sort = param("sort", "date_desc")
        page = max(1, int(param("page", "1") or 1))
        limit = min(60, max(1, int(param("limit", "24") or 24)))
        offset = (page - 1) * limit

        where = []
        binds = []

        if safe:
            where.append("rating != '限制級'")
            checks = ["(title NOT LIKE ? AND summary NOT LIKE ?)" for _ in UNSAFE_KEYWORDS]
            where.append(f"({' AND '.join(checks)})")
            for kw in UNSAFE_KEYWORDS:
                like = f"%{kw}%"
                binds.extend([like, like])
        if hide_exam:
            where.append("category NOT IN ('考試用書', '教科書', '參考書')")
            if "成人(學術)" not in age:
                where.append("age_group != '成人(學術)'")
        if moc_only:
            where.append("is_moc = 1")
        if moc_star:
            where.append("is_moc_star = 1")
        if has_cover:
            where.append("cover_url != ''")
        if award:
            where.append("award_tag LIKE ?")
            binds.append(f"%{award}%")
        if age:
            conds = [age_condition(s.strip()) for s in age.split(",") if s.strip()][:8]
            if conds:
                where.append(f"({' OR '.join(sql for sql, _ in conds)})")
                for _, values in conds:
                    binds.extend(values)
        if category:
            cats = [s.strip() for s in category.split(",") if s.strip()]
            if len(cats) == 1:
                where.append("category = ?")
                binds.append(cats[0])
            elif cats:
                where.append(f"category IN ({','.join('?' for _ in cats)})")
                binds.extend(cats)
        if media_type:
            where.append("media_type = ?")
            binds.append(media_type)
        if year > 0:
            where.append("pub_year = ?")
            binds.append(year)
        else:
            if year_from > 0:
                where.append("pub_year >= ?")
                binds.append(year_from)
            if year_to > 0:
                where.append("pub_year <= ?")
                binds.append(year_to)
        if topic:
            terms = [s.strip() for s in topic.split(",") if s.strip()][:12]
            if terms:
                or_parts = []
                for t in terms:
                    like = f"%{t}%"
                    or_parts.append("(title LIKE ? OR keywords LIKE ? OR summary LIKE ? OR subject LIKE ?)")
                    binds.extend([like] * 4)
                where.append(f"({' OR '.join(or_parts)})")
        if q:
            tokens = [t for t in q.split() if t][:6]
            for tok in tokens:
                like = f"%{tok}%"
                where.append("(title LIKE ? OR author LIKE ? OR publisher LIKE ? OR keywords LIKE ? OR isbn LIKE ? OR summary LIKE ?)")
                binds.extend([like] * 6)

        where_sql = f"WHERE {' AND '.join(where)}" if where else ""

        order_sql = "ORDER BY pub_date DESC, is_moc_star DESC, is_moc DESC, isbn DESC"
        if sort == "rich_first":
            order_sql = "ORDER BY CASE WHEN cover_url != '' THEN 0 ELSE 1 END, is_moc_star DESC, is_moc DESC, pub_date DESC, isbn DESC"
        elif sort == "moc_first":
            order_sql = "ORDER BY is_moc_star DESC, is_moc DESC, CASE WHEN cover_url != '' THEN 0 ELSE 1 END, pub_date DESC, isbn DESC"
        elif sort == "date_asc":
            order_sql = "ORDER BY pub_date ASC, isbn ASC"
        elif sort == "price_asc":
            order_sql = "ORDER BY CASE WHEN price > 0 THEN 0 ELSE 1 END, price ASC, pub_date DESC"

        conn = get_conn()
        try:
            total = conn.execute(f"SELECT COUNT(*) FROM books {where_sql}", binds).fetchone()[0]
            rows = conn.execute(
                f"""SELECT isbn, title, author, publisher, pub_date, pub_year, age_group, rating,
                           category, subject, media_type, price, keywords, summary,
                           is_moc, is_moc_star, moc_edition, moc_ages, source,
                           cover_url, enriched_at, award_tag, external_url,
                           age_min, age_max, age_source, age_confidence
                    FROM books
                    {where_sql}
                    {order_sql}
                    LIMIT ? OFFSET ?""",
                binds + [limit, offset],
            ).fetchall()
            self.send_json({
                "total": total,
                "page": page,
                "limit": limit,
                "total_pages": math.ceil(total / limit) if limit else 0,
                "items": [dict(r) for r in rows],
            })
        finally:
            conn.close()


def main():
    port = 8788
    server = ThreadingHTTPServer(("127.0.0.1", port), BookFinderHandler)
    print(f"Taiwan Book Finder dev server running at http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
