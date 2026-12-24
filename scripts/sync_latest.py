"""
Incremental open-data sync for GitHub Actions -> Cloudflare D1.
Downloads only the latest 2 months from data.gov.tw dataset 6730 (NCL ISBN CSV)
and writes an UPSERT SQL file (data/d1_sync_latest.sql) that preserves existing
cover_url, summary, enriched_at, and MOC metadata.

D1's free tier allows 100,000 row writes a day and one book costs about 15 (every index counts).
So unchanged books are skipped, and each run takes half of the books: odd days one half, even
days the other. The workflow runs on two days in a row to cover both.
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


KEEP_IF_EMPTY = ("age_group", "category", "subject", "keywords")
UPDATES = {
    c: f"CASE WHEN excluded.{c}!='' THEN excluded.{c} ELSE books.{c} END" if c in KEEP_IF_EMPTY else f"excluded.{c}"
    for c in (
        "title", "author", "publisher", "pub_date", "pub_year", "age_group", "rating", "category",
        "subject", "media_type", "keywords", "is_safe", "is_exam",
    )
}
UPDATES["price"] = "CASE WHEN excluded.price>0 THEN excluded.price ELSE books.price END"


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
    half = datetime.now().day % 2
    items = [b for b in all_books.values() if (b["isbn"][-1] in "13579") == half]
    set_sql = ", ".join(f"{c}={v}" for c, v in UPDATES.items())
    changed_sql = " OR ".join(f"books.{c} IS NOT {v}" for c, v in UPDATES.items())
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
            + f" ON CONFLICT(isbn) DO UPDATE SET {set_sql} WHERE {changed_sql};"
        )
        lines.append(stmt)

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    latest_ym = max(loaded_months)
    lines.append(f"INSERT OR REPLACE INTO meta (key, value) VALUES ('updated_at', {esc(now_str)});")
    lines.append(f"INSERT OR REPLACE INTO meta (key, value) VALUES ('latest_month', {esc(latest_ym)});")
    lines.append("INSERT OR REPLACE INTO meta (key, value) VALUES ('total_books', CAST((SELECT COUNT(*) FROM books) AS TEXT));")
    # The homepage reads its book count from stats_json
    lines.append(
        "UPDATE meta SET value = json_set(value, '$.total_books', "
        "(SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'total_books')) WHERE key = 'stats_json';"
    )

    OUT_SQL.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {len(items):,} of {len(all_books):,} book upserts ({len(lines)} SQL statements) to {OUT_SQL}")


if __name__ == "__main__":
    main()
