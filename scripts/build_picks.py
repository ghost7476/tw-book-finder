"""
Build the static lists behind the homepage's 「今天看什麼書」 (public/picks/<age>.json).

  python scripts/build_picks.py

Static files cost no D1 reads and still work when the daily quota is used up. The page shows the
next few books of a list each day, so the order is shuffled here (same seed = same order).
Run again and deploy after covers, summaries or ages change.

book.moc.gov.tw blocks its cover images on other sites from time to time, so books that only have
one of those get their Google Books cover instead, or are left out when Google has none.
"""

import json
import random
import sqlite3
import sys
from pathlib import Path

from fetch_new_covers import BATCH, lookup

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "books.db"
OUT_DIR = ROOT_DIR / "public" / "picks"
# tab -> earliest and latest starting age, and the least age a book must still suit. Overlap alone
# would put 8+ books under 6-9 and picture books for 3-year-olds under 12-18.
AGES = {"0-6": (0, 3, 3), "6-9": (3, 7, 9), "9-12": (6, 10, 12), "12-18": (10, 15, 15)}
COLS = (
    "isbn, title, author, publisher, pub_date, age_group, rating, category, subject, media_type, price, "
    "keywords, summary, is_moc, is_moc_star, moc_edition, moc_ages, source, cover_url, enriched_at, "
    "award_tag, external_url, age_min, age_max, age_source, age_confidence"
)


def google_covers(conn) -> dict[str, str]:
    isbns = [r[0] for r in conn.execute("SELECT isbn FROM books WHERE cover_url LIKE '%book.moc.gov.tw%'")]
    covers = {}
    for i in range(0, len(isbns), BATCH):
        found = lookup(isbns[i:i + BATCH])
        if found is None:
            sys.exit("Google Books lookup failed; lists left unchanged.")
        covers.update(found)
    return covers


def main():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    google = google_covers(conn)
    OUT_DIR.mkdir(exist_ok=True)
    for name, (start_min, start_max, reach) in AGES.items():
        rows = conn.execute(
            f"SELECT {COLS} FROM books WHERE is_safe = 1 AND is_exam = 0 AND cover_url != '' "
            "AND LENGTH(summary) > 40 AND (is_moc = 1 OR award_tag != '') AND age_confidence IN ('high', 'medium') "
            "AND age_min BETWEEN ? AND ? AND age_max >= ? ORDER BY isbn",
            (start_min, start_max, reach),
        ).fetchall()
        books = [{k: r[k] for k in r.keys() if r[k] not in ("", None)} for r in rows]
        for b in books:
            if "book.moc.gov.tw" in b["cover_url"]:
                b["cover_url"] = google.get(b["isbn"])
        books = [b for b in books if b["cover_url"]]
        random.Random(20261223).shuffle(books)
        out = OUT_DIR / f"{name}.json"
        out.write_text(json.dumps(books, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
        print(f"{out.name}: {len(books)} books, {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
