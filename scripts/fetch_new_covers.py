"""
Find covers for recently published print books through Google Books' Dynamic Links API
(public, keyless, many ISBNs per request) and write data/d1_new_covers.sql.

  python scripts/fetch_new_covers.py                    # candidates from data/books.db (also updated)
  python scripts/fetch_new_covers.py candidates.json    # candidates from `wrangler d1 execute --json`

Only fills empty cover_url. Books marked "checked" (nothing found earlier) become unchecked again,
so opening them fetches their summary.
"""

import json
import re
import sqlite3
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "books.db"
OUT_SQL = ROOT_DIR / "data" / "d1_new_covers.sql"
MONTHS = 6
BATCH = 100
API = "https://books.google.com/books?jscmd=viewapi&bibkeys="


def month_range() -> tuple[str, str]:
    today = date.today()
    first = today.year * 12 + today.month - 1 - (MONTHS - 1)
    return f"{first // 12}-{first % 12 + 1:02d}", f"{today:%Y-%m}"


def candidates_sql() -> str:
    lo, hi = month_range()
    return (
        "SELECT isbn FROM books WHERE media_type = '圖書' AND is_safe = 1 AND is_exam = 0 "
        f"AND pub_date BETWEEN '{lo}' AND '{hi}' AND (cover_url = '' OR cover_url IS NULL)"
    )


def lookup(isbns: list[str]) -> dict[str, str] | None:
    """isbn -> cover URL for one batch, or None when the request failed."""
    req = urllib.request.Request(
        API + ",".join(f"ISBN:{i}" for i in isbns), headers={"User-Agent": "Mozilla/5.0"}
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            text = r.read().decode("utf-8")
        data = json.loads(text[text.index("{"): text.rindex("}") + 1])
    except Exception as e:
        print(f"  [WARN] batch failed: {e}", file=sys.stderr)
        return None
    found = {}
    for key, info in data.items():
        m = re.search(r"[?&]id=([\w-]+)", info.get("thumbnail_url", ""))
        if m:
            found[key.removeprefix("ISBN:")] = (
                f"https://books.google.com/books/content?id={m[1]}&printsec=frontcover&img=1&zoom=1"
            )
    return found


def main():
    if sys.argv[1:] == ["--sql"]:
        sys.stdout.reconfigure(encoding="utf-8")
        print(candidates_sql())
        return

    conn = None
    if len(sys.argv) > 1:
        rows = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))[0]["results"]
        isbns = [r["isbn"] for r in rows]
    else:
        conn = sqlite3.connect(DB_PATH)
        isbns = [r[0] for r in conn.execute(candidates_sql())]
    isbns = [i for i in isbns if re.fullmatch(r"97[89]\d{10}", i)]

    batches = [isbns[i:i + BATCH] for i in range(0, len(isbns), BATCH)]
    with ThreadPoolExecutor(max_workers=3) as ex:
        results = list(ex.map(lookup, batches))
    failed = sum(r is None for r in results)
    covers = {k: v for r in results if r for k, v in r.items()}

    if batches and failed == len(batches):
        print("Every request failed; nothing written.", file=sys.stderr)
        sys.exit(1)

    retry = "enriched_at = CASE WHEN enriched_at = 'checked' THEN '' ELSE enriched_at END"
    where = "WHERE isbn = {} AND (cover_url = '' OR cover_url IS NULL)"
    OUT_SQL.write_text(
        "".join(f"UPDATE books SET cover_url = '{u}', {retry} {where.format(repr(i))};\n" for i, u in covers.items())
        or "SELECT 1;\n",
        encoding="utf-8",
        newline="\n",
    )
    if conn:
        conn.executemany(f"UPDATE books SET cover_url = ?, {retry} {where.format('?')}", [(u, i) for i, u in covers.items()])
        conn.commit()
        conn.close()
    print(f"Checked {len(isbns):,} books in {len(batches)} requests ({failed} failed): {len(covers):,} covers -> {OUT_SQL}")


if __name__ == "__main__":
    main()
