"""
Match MOC Edition 48 official cover images using the exact MOC titles from data/cache/moc_48.ods
so even books whose NCL title differs slightly get 100% accurate covers.
Exports data/d1_moc_covers_full.sql for remote D1 sync.
"""

import concurrent.futures
import html as html_mod
import io
import re
import sqlite3
import ssl
import urllib.parse
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DB_PATH = ROOT_DIR / "data" / "books.db"
MOC_ODS = ROOT_DIR / "data" / "cache" / "moc_48.ods"
OUT_SQL = ROOT_DIR / "data" / "d1_moc_covers_full.sql"

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
}


def norm(t: str) -> str:
    t = html_mod.unescape(t or "")
    t = re.sub(r"[\s　:：\-—─（）()【】\[\]《》「」『』,，.。!！?？·・‧=＝～~]+", "", t)
    return t.lower()


def norm_isbn(raw: str) -> str:
    c = re.sub(r"[^0-9Xx]", "", raw or "").upper()
    return c if len(c) in (10, 13) else ""


def fetch_moc_page(page_num: int) -> list[tuple[str, str]]:
    url = f"https://book.moc.gov.tw/book/new/books?type=&SORT={urllib.parse.quote('全部')}&SORT1={urllib.parse.quote('不限年齡')}&PageNum={page_num}"
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        body = urllib.request.urlopen(req, context=CTX, timeout=15).read().decode("utf-8", errors="replace")
        pattern = re.compile(r'<img\s+src="(/BookImg/[^"]+)"[^>]*>.*?<h3>\s*(.*?)\s*</h3>', re.S | re.I)
        out = []
        for img_path, raw_title in pattern.findall(body):
            title = html_mod.unescape(re.sub(r"<[^>]+>", "", raw_title)).strip()
            if title:
                out.append((title, f"https://book.moc.gov.tw{img_path}"))
        return out
    except Exception:
        return []


def read_ods_isbn_titles() -> list[tuple[str, str]]:
    with zipfile.ZipFile(MOC_ODS) as z:
        root = ET.fromstring(z.read("content.xml"))
    ns = {
        "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
        "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
    }
    sheet = root.findall(".//table:table", ns)[0]
    rows = []
    for tr in sheet.findall("table:table-row", ns):
        cells = []
        for tc in tr.findall("table:table-cell", ns):
            rep = int(tc.attrib.get("{urn:oasis:names:tc:opendocument:xmlns:table:1.0}number-columns-repeated", "1"))
            txt = "".join(p.text or "" for p in tc.findall(".//text:p", ns)).strip()
            cells.extend([txt] * min(rep, 20))
        while cells and cells[-1] == "":
            cells.pop()
        if cells:
            rows.append(cells)

    hdr_idx = next(i for i, r in enumerate(rows) if "ISBN" in r and "書名" in r)
    hdr = rows[hdr_idx]
    isbn_i = hdr.index("ISBN")
    title_i = hdr.index("書名")
    pairs = []
    for r in rows[hdr_idx + 1:]:
        isbn = norm_isbn(r[isbn_i]) if isbn_i < len(r) else ""
        title = r[title_i].strip() if title_i < len(r) else ""
        if isbn and title:
            pairs.append((isbn, title))
    return pairs


def esc_sql(v: str) -> str:
    return "'" + str(v or "").replace("'", "''") + "'"


def main():
    print("1. Fetching all 33 MOC web pages...")
    cover_by_norm: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for pairs in ex.map(fetch_moc_page, range(1, 34)):
            for title, cover in pairs:
                cover_by_norm[norm(title)] = cover

    ods_pairs = read_ods_isbn_titles()
    print(f"   Web covers: {len(cover_by_norm)}, ODS ISBNs: {len(ods_pairs)}")

    now_str = datetime.now().strftime("%Y-%m-%d")
    conn = sqlite3.connect(DB_PATH)
    sql_lines = []
    matched = 0

    for isbn, moc_title in ods_pairs:
        nt = norm(moc_title)
        cover = cover_by_norm.get(nt, "")
        if not cover:
            # Prefix/substring fallback
            for k, v in cover_by_norm.items():
                if len(nt) >= 4 and (k.startswith(nt) or nt.startswith(k)):
                    cover = v
                    break
        if cover:
            matched += 1
            conn.execute(
                "UPDATE books SET cover_url = ?, enriched_at = ? WHERE isbn = ?",
                (cover, now_str, isbn),
            )
            sql_lines.append(
                f"UPDATE books SET cover_url = {esc_sql(cover)}, enriched_at = {esc_sql(now_str)} WHERE isbn = {esc_sql(isbn)};"
            )

    conn.commit()
    conn.close()
    OUT_SQL.write_text("\n".join(sql_lines), encoding="utf-8")
    print(f"2. Matched {matched}/{len(ods_pairs)} MOC books! Wrote {OUT_SQL}")


if __name__ == "__main__":
    main()
