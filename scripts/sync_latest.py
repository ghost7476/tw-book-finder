"""
Incremental open-data sync for GitHub Actions -> Cloudflare D1.
Downloads only the latest 2 months from data.gov.tw dataset 6730 (NCL ISBN CSV)
and writes an UPSERT SQL file (data/d1_sync_latest.sql) that preserves existing
cover_url, summary, enriched_at, and MOC metadata.
"""

from datetime import datetime
from pathlib import Path
import sys

# Reuse parsers from fetch_data.py
sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_data as fd

OUT_SQL = fd.DATA_DIR / "d1_sync_latest.sql"

UNSAFE_KEYWORDS = [
    "床上功夫", "情色", "色色", "淫", "調教", "魅魔", "發情",
    "肉慾", "春藥", "催眠", "癡漢", "18禁", "後宮", "榨乾",
    "色誘", "女體", "侵犯", "禁斷", "愛液", "肉體", "H漫",
]
EXAM_TITLE_KEYWORDS = [
    "歷屆題庫", "試題解析", "模擬試題", "考前猜題", "專業能力測驗",
    "速成總整理", "上榜筆記", "講義", "測驗題庫", "導入結案報告",
]


def compute_flags(b: dict) -> tuple[int, int]:
    title = b.get("title") or ""
    summary = b.get("summary") or ""
    is_safe = 0 if (b.get("rating") == "限制級" or any(k in title or k in summary for k in UNSAFE_KEYWORDS)) else 1
    is_exam = 1 if (
        b.get("category") in ("考試用書", "教科書", "參考書")
        or b.get("age_group") == "成人(學術)"
        or any(k in title for k in EXAM_TITLE_KEYWORDS)
    ) else 0
    return is_safe, is_exam


def esc(v) -> str:
    if isinstance(v, int):
        return str(v)
    return "'" + str(v or "").replace("'", "''").replace("\r", " ").replace("\n", " ") + "'"


def main():
    fd.DATA_DIR.mkdir(parents=True, exist_ok=True)
    fd.CACHE_DIR.mkdir(parents=True, exist_ok=True)

    dists = fd.discover_datagov_6730()
    # Keep only valid YYYYMM entries and sort descending
    valid = [(ym, url) for ym, url in dists if len(ym) == 6 and ym.isdigit()]
    valid.sort(key=lambda x: x[0], reverse=True)
    latest = valid[:2]

    if not latest:
        print("No distributions found from data.gov.tw dataset 6730.", file=sys.stderr)
        sys.exit(1)

    all_books: dict[str, dict] = {}
    loaded_months: list[str] = []
    for ym, url in latest:
        print(f"Downloading {ym}: {url}")
        try:
            raw = fd.fetch_bytes(url, timeout=30)
            recs = fd.parse_ncl_csv(ym, raw)
            loaded_months.append(ym)
            for r in recs:
                all_books[r["isbn"]] = r
            print(f"  Parsed {len(recs):,} books")
        except Exception as e:
            print(f"  [WARN] Failed {ym}: {e}", file=sys.stderr)

    if not all_books:
        print("No books parsed; aborting.", file=sys.stderr)
        sys.exit(1)

    cols = [
        "isbn", "title", "author", "publisher", "pub_date", "pub_year",
        "age_group", "rating", "category", "subject", "media_type",
        "price", "keywords", "source", "is_safe", "is_exam"
    ]
    col_list = ",".join(cols)
    items = list(all_books.values())
    for b in items:
        b["is_safe"], b["is_exam"] = compute_flags(b)

    lines = []
    batch_size = 50
    for i in range(0, len(items), batch_size):
        batch = items[i:i + batch_size]
        tuples = ["(" + ",".join(esc(b[c]) for c in cols) + ")" for b in batch]
        stmt = (
            f"INSERT INTO books ({col_list}) VALUES "
            + ",".join(tuples)
            + " ON CONFLICT(isbn) DO UPDATE SET "
            "title=excluded.title, "
            "author=excluded.author, "
            "publisher=excluded.publisher, "
            "pub_date=excluded.pub_date, "
            "pub_year=excluded.pub_year, "
            "age_group=CASE WHEN excluded.age_group!='' THEN excluded.age_group ELSE books.age_group END, "
            "rating=excluded.rating, "
            "category=CASE WHEN excluded.category!='' THEN excluded.category ELSE books.category END, "
            "subject=CASE WHEN excluded.subject!='' THEN excluded.subject ELSE books.subject END, "
            "media_type=excluded.media_type, "
            "price=CASE WHEN excluded.price>0 THEN excluded.price ELSE books.price END, "
            "keywords=CASE WHEN excluded.keywords!='' THEN excluded.keywords ELSE books.keywords END, "
            "is_safe=excluded.is_safe, "
            "is_exam=excluded.is_exam;"
        )
        lines.append(stmt)

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    latest_ym = max(loaded_months)
    lines.append(f"INSERT OR REPLACE INTO meta (key, value) VALUES ('updated_at', {esc(now_str)});")
    lines.append(f"INSERT OR REPLACE INTO meta (key, value) VALUES ('latest_month', {esc(latest_ym)});")
    lines.append("INSERT OR REPLACE INTO meta (key, value) VALUES ('total_books', CAST((SELECT COUNT(*) FROM books) AS TEXT));")

    OUT_SQL.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {len(items):,} book upserts ({len(lines)} SQL statements) to {OUT_SQL}")


if __name__ == "__main__":
    main()
