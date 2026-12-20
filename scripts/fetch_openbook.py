"""
Fetch Openbook 好書獎 (2020–2026) across all 4 award categories:
  - 年度童書 / 年度青少年圖書 (BestBooksforChildrenandYoungAdults)
  - 年度中文創作 (ChineseBooksoftheYear)
  - 年度翻譯書 (BestBooksinTranslation)
  - 年度生活書 (BestLifestyleandGeneralNonfictionBooks)

Matches against existing NCL ISBNs in data/books.db when possible, or inserts
new records with key OB-{article_id} so 2020-2023 classics are also searchable.
Exports data/d1_openbook_awards.sql for instant Cloudflare D1 sync.
"""

import concurrent.futures
import html as html_mod
import re
import sqlite3
import ssl
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "books.db"
OUT_SQL = ROOT_DIR / "data" / "d1_openbook_awards.sql"

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
}

CATEGORIES = [
    ("BestBooksforChildrenandYoungAdults", "Openbook童書/青少年"),
    ("ChineseBooksoftheYear", "Openbook中文創作"),
    ("BestBooksinTranslation", "Openbook翻譯書"),
    ("BestLifestyleandGeneralNonfictionBooks", "Openbook生活書"),
]


def fetch_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=CTX, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def norm_title(t: str) -> str:
    t = html_mod.unescape(t or "")
    t = re.sub(r"[\s　:：\-—─（）()【】\[\]《》「」『』,，.。!！?？·・‧=＝～~]+", "", t)
    return t.lower()


def clean_book_title(raw_article_title: str) -> tuple[str, str]:
    """Return (award_sublabel, clean_title) from e.g. '2026Openbook好書獎．年度青少年圖書》島嶼來電：...'"""
    t = html_mod.unescape(raw_article_title or "").strip()
    m = re.search(r"[》〉>]\s*(.+)$", t)
    sub = ""
    if "年度童書" in t:
        sub = "Openbook童書"
    elif "年度青少年" in t:
        sub = "Openbook青少年"
    elif "中文創作" in t:
        sub = "Openbook中文創作"
    elif "翻譯書" in t:
        sub = "Openbook翻譯書"
    elif "生活書" in t:
        sub = "Openbook生活書"
    book_title = m.group(1).strip() if m else t
    return sub, book_title


def fetch_listing(year: int, slug: str, default_tag: str) -> list[dict]:
    url = f"https://www.openbook.org.tw/{year}{slug}"
    try:
        body = fetch_text(url)
    except Exception:
        return []

    # Match each <li> containing /article/p-... and title
    items = []
    seen_paths = set()
    pattern = re.compile(
        r'<a\s+href="(/article/p-\d+)"[^>]*>\s*<img[^>]+src="([^"]+)"[^>]*>.*?<div class="views-field views-field-title">.*?<a[^>]+href="/article/p-\d+"[^>]*>(.*?)</a>',
        re.S | re.I,
    )
    for path, img_src, raw_title in pattern.findall(body):
        if path in seen_paths:
            continue
        seen_paths.add(path)
        sub_tag, title = clean_book_title(re.sub(r"<[^>]+>", "", raw_title))
        if not title or "評審報告" in raw_title or "入圍" in raw_title or "專題" in raw_title:
            continue
        img_url = img_src if img_src.startswith("http") else f"https://www.openbook.org.tw{img_src}"
        img_url = html_mod.unescape(img_url)
        items.append({
            "year": year,
            "path": path,
            "external_url": f"https://www.openbook.org.tw{path}",
            "title": title,
            "award_tag": sub_tag or default_tag,
            "thumb_url": img_url,
        })
    return items


def enrich_article(item: dict) -> dict:
    try:
        art = fetch_text(item["external_url"], timeout=15)
        # og:description -> judge's review excerpt
        m_desc = re.search(r'<meta[^>]+property="og:description"[^>]+content="([^"]+)"', art, re.I)
        desc = html_mod.unescape(m_desc.group(1)).strip() if m_desc else ""
        # og:image -> high-res image
        m_img = re.search(r'<meta[^>]+property="og:image"[^>]+content="([^"]+)"', art, re.I)
        cover = html_mod.unescape(m_img.group(1)).strip() if m_img else item["thumb_url"]

        plain = re.sub(r"<[^>]+>", "\n", art)
        plain = html_mod.unescape(plain)

        # Extract publisher & price
        pub = ""
        m_pub = re.search(r"出版[社]?[：:]\s*([^\n\r定價]{2,40})", plain)
        if m_pub:
            pub = m_pub.group(1).strip().rstrip("，,、。")

        price = 0
        m_price = re.search(r"定價[：:]\s*(\d{2,5})", plain)
        if m_price:
            price = int(m_price.group(1))

        author = ""
        m_auth = re.search(r"作者[：:]\s*([^\n\r出版譯]{2,50})", plain)
        if m_auth:
            author = m_auth.group(1).strip().rstrip("，,、。")

        item["summary"] = desc[:600]
        item["cover_url"] = cover
        item["publisher"] = pub
        item["price"] = price
        item["author"] = author
    except Exception:
        item["summary"] = ""
        item["cover_url"] = item["thumb_url"]
        item["publisher"] = ""
        item["price"] = 0
        item["author"] = ""
    return item


def esc(v) -> str:
    if isinstance(v, int):
        return str(v)
    return "'" + str(v or "").replace("'", "''").replace("\r", " ").replace("\n", " ") + "'"


def ensure_columns(conn: sqlite3.Connection):
    cols = {r[1] for r in conn.execute("PRAGMA table_info(books)").fetchall()}
    if "award_tag" not in cols:
        conn.execute("ALTER TABLE books ADD COLUMN award_tag TEXT DEFAULT ''")
    if "external_url" not in cols:
        conn.execute("ALTER TABLE books ADD COLUMN external_url TEXT DEFAULT ''")
    conn.commit()


def main():
    print("1. Discovering Openbook 好書獎 (2020–2026) listings...")
    tasks = [(y, slug, tag) for y in range(2020, 2027) for slug, tag in CATEGORIES]
    all_items = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(lambda t: fetch_listing(*t), tasks):
            all_items.extend(res)

    # Deduplicate by path
    uniq = {it["path"]: it for it in all_items}
    items = list(uniq.values())
    print(f"   Found {len(items)} award-winning books across 2020–2026.")

    print("2. Fetching judge reviews, covers, and metadata...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        items = list(ex.map(enrich_article, items))

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    ensure_columns(conn)

    # Build quick lookup from existing NCL books by normalized title
    existing_by_title: dict[str, str] = {}
    for row in conn.execute("SELECT isbn, title FROM books WHERE rating != '限制級'"):
        nt = norm_title(row["title"])
        if nt and nt not in existing_by_title:
            existing_by_title[nt] = row["isbn"]

    now_str = datetime.now().strftime("%Y-%m-%d")
    sql_lines = []
    matched_ncl = 0
    inserted_new = 0

    for it in items:
        nt = norm_title(it["title"])
        isbn = existing_by_title.get(nt, "")
        if not isbn:
            base = norm_title(it["title"].split("：")[0].split(":")[0])
            if len(base) >= 3:
                isbn = existing_by_title.get(base, "")

        award_label = f"{it['year']}{it['award_tag']}"
        if "童書" in it["award_tag"]:
            age_group = "兒童(6-12歲)"
            category = "兒童讀物"
        elif "青少年" in it["award_tag"]:
            age_group = "青少年"
            category = "文學"
        elif "生活書" in it["award_tag"]:
            age_group = "成人(一般)"
            category = "生活風格"
        else:
            age_group = "成人(一般)"
            category = "文學"

        if isbn:
            matched_ncl += 1
            conn.execute(
                """UPDATE books
                   SET award_tag = ?,
                       external_url = ?,
                       cover_url = CASE WHEN cover_url = '' THEN ? ELSE cover_url END,
                       summary = CASE WHEN summary = '' THEN ? ELSE summary END,
                       enriched_at = ?
                   WHERE isbn = ?""",
                (award_label, it["external_url"], it["cover_url"], it["summary"], now_str, isbn),
            )
            sql_lines.append(
                f"UPDATE books SET award_tag={esc(award_label)}, external_url={esc(it['external_url'])}, "
                f"cover_url=CASE WHEN cover_url='' THEN {esc(it['cover_url'])} ELSE cover_url END, "
                f"summary=CASE WHEN summary='' THEN {esc(it['summary'])} ELSE summary END, "
                f"enriched_at={esc(now_str)} WHERE isbn={esc(isbn)};"
            )
        else:
            inserted_new += 1
            art_id = re.sub(r"[^0-9]", "", it["path"])
            syn_isbn = f"OB{it['year']}{art_id}"
            pub_date = f"{it['year']}-11"
            vals = (
                syn_isbn, it["title"], it["author"], it["publisher"], pub_date, it["year"],
                age_group, "普遍級", category, it["award_tag"], "圖書", it["price"],
                f"Openbook好書獎 {award_label}", it["summary"], 0, 0, "", "",
                "Openbook", it["cover_url"], now_str, award_label, it["external_url"]
            )
            conn.execute(
                """INSERT OR REPLACE INTO books
                   (isbn, title, author, publisher, pub_date, pub_year, age_group, rating,
                    category, subject, media_type, price, keywords, summary, is_moc, is_moc_star,
                    moc_edition, moc_ages, source, cover_url, enriched_at, award_tag, external_url)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                vals,
            )
            sql_lines.append(
                "INSERT OR REPLACE INTO books "
                "(isbn,title,author,publisher,pub_date,pub_year,age_group,rating,category,subject,"
                "media_type,price,keywords,summary,is_moc,is_moc_star,moc_edition,moc_ages,source,"
                "cover_url,enriched_at,award_tag,external_url) VALUES ("
                + ",".join(esc(v) for v in vals)
                + ");"
            )

    sql_lines.append("INSERT OR REPLACE INTO meta (key, value) VALUES ('total_books', CAST((SELECT COUNT(*) FROM books) AS TEXT));")
    conn.commit()
    conn.close()

    OUT_SQL.write_text("\n".join(sql_lines), encoding="utf-8")
    print(f"3. Done! Openbook books: matched_existing={matched_ncl}, inserted_new={inserted_new}. Wrote {OUT_SQL}")


if __name__ == "__main__":
    main()
