"""
Enrich Taiwan Book Finder database with:
  1. Official cover images for all MOC Edition 48 curated books (from book.moc.gov.tw)
  2. Google Books API covers & descriptions for kid-friendly comics
Exports a compact UPDATE-only SQL file (data/d1_enrich_update.sql) for instant D1 sync.
"""

import concurrent.futures
import html as html_mod
import json
import re
import sqlite3
import ssl
import time
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "books.db"
UPDATE_SQL_PATH = ROOT_DIR / "data" / "d1_enrich_update.sql"

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
}


def fetch_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=CTX, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def norm_title(t: str) -> str:
    t = html_mod.unescape(t or "")
    t = re.sub(r"[\s　:：\-—─（）()【】\[\]《》「」『』,，.。!！?？·・‧]+", "", t)
    return t.lower()


def fetch_moc_page(page_num: int) -> list[tuple[str, str]]:
    url = f"https://book.moc.gov.tw/book/new/books?type=&SORT={urllib.parse.quote('全部')}&SORT1={urllib.parse.quote('不限年齡')}&PageNum={page_num}"
    try:
        body = fetch_text(url)
        # Extract each card's img src and h3 title
        pattern = re.compile(
            r'<img\s+src="(/BookImg/[^"]+)"[^>]*>.*?<h3>\s*(.*?)\s*</h3>',
            re.S | re.I,
        )
        out = []
        for img_path, raw_title in pattern.findall(body):
            title = html_mod.unescape(re.sub(r"<[^>]+>", "", raw_title)).strip()
            cover = f"https://book.moc.gov.tw{img_path}"
            if title:
                out.append((title, cover))
        return out
    except Exception:
        return []


def fetch_google_books(isbn: str) -> tuple[str, str, str]:
    """Return (isbn, cover_url, summary)."""
    url = f"https://www.googleapis.com/books/v1/volumes?q=isbn:{urllib.parse.quote(isbn)}"
    try:
        raw = fetch_text(url, timeout=10)
        data = json.loads(raw)
        items = data.get("items") or []
        if not items:
            return isbn, "", ""
        vol = items[0].get("volumeInfo") or {}
        img_links = vol.get("imageLinks") or {}
        cover = img_links.get("thumbnail") or img_links.get("smallThumbnail") or ""
        if cover.startswith("http://"):
            cover = "https://" + cover[len("http://"):]
        summary = (vol.get("description") or "").strip()
        return isbn, cover, summary
    except Exception:
        return isbn, "", ""


def ensure_columns(conn: sqlite3.Connection):
    cols = {r[1] for r in conn.execute("PRAGMA table_info(books)").fetchall()}
    if "cover_url" not in cols:
        conn.execute("ALTER TABLE books ADD COLUMN cover_url TEXT DEFAULT ''")
    if "enriched_at" not in cols:
        conn.execute("ALTER TABLE books ADD COLUMN enriched_at TEXT DEFAULT ''")
    conn.commit()


def esc_sql(v: str) -> str:
    return "'" + str(v or "").replace("'", "''").replace("\r", " ").replace("\n", " ") + "'"


def main():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    ensure_columns(conn)

    now_str = datetime.now().strftime("%Y-%m-%d")
    updates: dict[str, tuple[str, str, str]] = {}  # isbn -> (cover_url, summary, enriched_at)

    # 1. Fetch MOC Edition 48 covers (33 pages)
    print("1. Fetching MOC Edition 48 cover images (33 pages)...")
    moc_title_map: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for pairs in ex.map(fetch_moc_page, range(1, 34)):
            for title, cover in pairs:
                moc_title_map[norm_title(title)] = cover

    print(f"   Found {len(moc_title_map)} MOC cover entries.")

    moc_rows = conn.execute("SELECT isbn, title, summary FROM books WHERE is_moc = 1").fetchall()
    matched = 0
    for r in moc_rows:
        nt = norm_title(r["title"])
        cover = moc_title_map.get(nt, "")
        if not cover:
            # Prefix fallback (NCL title sometimes has subtitle or English title after =)
            base = norm_title(r["title"].split("=")[0].split("：")[0].split(":")[0])
            for k, v in moc_title_map.items():
                if len(base) >= 3 and (k.startswith(base) or base.startswith(k)):
                    cover = v
                    break
        if cover:
            matched += 1
            updates[r["isbn"]] = (cover, r["summary"] or "", now_str)

    print(f"   Matched {matched}/{len(moc_rows)} MOC books with official covers!")

    # 2. Enrich kid-friendly comics via Google Books API
    kid_comics = conn.execute(
        """SELECT isbn, title, summary FROM books
           WHERE rating != '限制級'
             AND category = '漫畫書'
             AND age_group IN ('嬰幼兒(0-3歲)', '幼兒(3-6歲)', '兒童(6-12歲)')
             AND (cover_url = '' OR cover_url IS NULL)"""
    ).fetchall()
    print(f"2. Enriching {len(kid_comics)} kid-friendly comics via Google Books API...")
    gb_found = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = [ex.submit(fetch_google_books, r["isbn"]) for r in kid_comics]
        summary_map = {r["isbn"]: r["summary"] or "" for r in kid_comics}
        for fut in concurrent.futures.as_completed(futs):
            isbn, cover, summary = fut.result()
            if cover or summary:
                gb_found += 1
                final_summary = summary_map[isbn] or summary
                updates[isbn] = (cover, final_summary, now_str)
            else:
                # Mark as checked so we don't re-query unnecessarily
                if isbn not in updates:
                    updates[isbn] = ("", summary_map[isbn], "checked")

    print(f"   Google Books found covers/summaries for {gb_found}/{len(kid_comics)} kid comics.")

    # 3. Apply to local SQLite & export compact UPDATE SQL for D1
    sql_lines = []
    for isbn, (cover, summary, enriched_at) in updates.items():
        conn.execute(
            "UPDATE books SET cover_url = ?, summary = CASE WHEN summary = '' THEN ? ELSE summary END, enriched_at = ? WHERE isbn = ?",
            (cover, summary, enriched_at, isbn),
        )
        sql_lines.append(
            f"UPDATE books SET cover_url = {esc_sql(cover)}, "
            f"summary = CASE WHEN summary = '' THEN {esc_sql(summary)} ELSE summary END, "
            f"enriched_at = {esc_sql(enriched_at)} WHERE isbn = {esc_sql(isbn)};"
        )

    conn.commit()
    conn.close()

    UPDATE_SQL_PATH.write_text("\n".join(sql_lines), encoding="utf-8")
    print(f"3. Updated local SQLite and exported {len(sql_lines)} UPDATE statements to {UPDATE_SQL_PATH}")


if __name__ == "__main__":
    main()
