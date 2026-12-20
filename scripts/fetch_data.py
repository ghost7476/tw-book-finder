"""
Taiwan Book Finder - Open Data Ingestion Pipeline
Fetches:
  1. National Central Library (NCL) ISBN monthly CSVs (data.gov.tw dataset 6730 + isbn.ncl.edu.tw)
  2. Ministry of Culture (MOC) 中小學生讀物選介 (.ods)
Builds:
  - data/books.db (SQLite database matching Cloudflare D1 schema)
  - Optional: data/d1_seed_*.sql for Cloudflare D1 import
"""

import argparse
import concurrent.futures
import csv
import io
import json
import os
import re
import sqlite3
import ssl
import sys
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
CACHE_DIR = DATA_DIR / "cache"
DB_PATH = DATA_DIR / "books.db"
SCHEMA_PATH = ROOT_DIR / "schema.sql"

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
}


def fetch_bytes(url: str, timeout: int = 25) -> bytes:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, context=CTX, timeout=timeout) as resp:
        return resp.read()


def normalize_isbn(raw: str) -> str:
    if not raw:
        return ""
    cleaned = re.sub(r"[^0-9Xx]", "", raw).upper()
    return cleaned if len(cleaned) in (10, 13) else ""


def normalize_pub_date(raw: str, fallback_ym: str = "") -> tuple[str, int]:
    """Return (YYYY-MM, YYYY)."""
    if raw:
        m = re.search(r"(20\d{2})[-/]?(\d{1,2})", raw)
        if m:
            y = int(m.group(1))
            mo = int(m.group(2))
            if 1 <= mo <= 12:
                return f"{y:04d}-{mo:02d}", y
        m_y = re.search(r"(20\d{2})", raw)
        if m_y:
            y = int(m_y.group(1))
            return f"{y:04d}-01", y
    if fallback_ym and len(fallback_ym) == 6:
        y = int(fallback_ym[:4])
        mo = int(fallback_ym[4:6])
        return f"{y:04d}-{mo:02d}", y
    return "", 0


def parse_price(raw: str) -> int:
    if not raw:
        return 0
    m = re.search(r"\d+", raw.replace(",", ""))
    return int(m.group(0)) if m else 0


def map_moc_category(raw_cat: str) -> str:
    c = re.sub(r"\s+", "", raw_cat or "")
    if "漫畫" in c:
        return "漫畫書"
    if "圖畫書" in c or "繪本" in c:
        return "兒童讀物"
    if "自然" in c or "科普" in c:
        return "自然科普"
    if "人文" in c or "社科" in c:
        return "人文史地"
    if "文學" in c:
        return "文學"
    if "叢書" in c or "工具" in c:
        return "兒童讀物"
    return c or "兒童讀物"


def map_moc_age_group(moc_ages: str) -> str:
    a = moc_ages or ""
    if "學齡前" in a:
        return "幼兒(3-6歲)"
    if "小學" in a:
        return "兒童(6-12歲)"
    if "國中" in a or "高中" in a:
        return "青少年"
    return "兒童(6-12歲)"


def discover_datagov_6730() -> list[tuple[str, str]]:
    """Return list of (label_ym, url) from data.gov.tw dataset 6730."""
    url = "https://data.gov.tw/api/v2/rest/dataset/6730"
    results = []
    try:
        raw = fetch_bytes(url, timeout=20)
        data = json.loads(raw.decode("utf-8", errors="replace"))
        dists = data.get("result", {}).get("distribution", [])
        for d in dists:
            dl = d.get("resourceDownloadUrl") or ""
            desc = d.get("resourceDescription") or ""
            if not dl:
                continue
            # Extract ROC year/month from description like "提供115年9月份..."
            m = re.search(r"(\d{3})年(\d{1,2})月", desc)
            ym = ""
            if m:
                y = int(m.group(1)) + 1911
                mo = int(m.group(2))
                ym = f"{y:04d}{mo:02d}"
            else:
                m2 = re.search(r"(20\d{4})_isbn\.csv", dl)
                if m2:
                    ym = m2.group(1)
            results.append((ym or "latest", dl))
    except Exception as e:
        print(f"[WARN] Failed to query data.gov.tw 6730: {e}", file=sys.stderr)
    return results


def generate_ym_range(start_ym: str, end_ym: str) -> list[str]:
    sy, sm = int(start_ym[:4]), int(start_ym[4:6])
    ey, em = int(end_ym[:4]), int(end_ym[4:6])
    out = []
    y, m = sy, sm
    while (y, m) <= (ey, em):
        out.append(f"{y:04d}{m:02d}")
        m += 1
        if m > 12:
            m = 1
            y += 1
    return out


def download_csv(ym: str, url: str) -> tuple[str, bytes | None]:
    cache_file = CACHE_DIR / f"ncl_{ym}.csv"
    if cache_file.exists() and cache_file.stat().st_size > 1000:
        return ym, cache_file.read_bytes()
    try:
        raw = fetch_bytes(url, timeout=25)
        if len(raw) > 500 and (b"ISBN" in raw[:1000] or b"\xe7\x94\xb3\xe8\xab\x8b\xe6\x9b\xb8\xe5\x90\x8d" in raw[:1000]):
            cache_file.write_bytes(raw)
            return ym, raw
    except Exception:
        pass
    return ym, None


def parse_ncl_csv(ym: str, raw: bytes) -> list[dict]:
    text = raw.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    records = []
    for row in reader:
        isbn = normalize_isbn(row.get("ISBN", ""))
        title = (row.get("申請書名") or "").strip()
        if not isbn or not title:
            continue
        pub_date, pub_year = normalize_pub_date(row.get("預訂出版日", ""), ym)
        age_group = (row.get("適讀對象") or "").strip()
        rating = (row.get("分級註記") or "普遍級").strip() or "普遍級"
        category = (row.get("建議上架分類") or "").strip()
        subject = (row.get("圖書主題") or "").strip()
        media_type = (row.get("資料類型") or "圖書").strip() or "圖書"

        kw_parts = [
            (row.get("關鍵字") or "").strip(),
            (row.get("0-3歲嬰幼兒圖書分齡主題詞") or "").strip(),
            (row.get("3-6歲幼兒圖書分齡主題詞") or "").strip(),
        ]
        keywords = " ".join(p for p in kw_parts if p)

        records.append({
            "isbn": isbn,
            "title": title,
            "author": (row.get("作者") or "").strip(),
            "publisher": (row.get("出版機構") or "").strip(),
            "pub_date": pub_date,
            "pub_year": pub_year,
            "age_group": age_group,
            "rating": rating,
            "category": category,
            "subject": subject,
            "media_type": media_type,
            "price": parse_price(row.get("定價", "")),
            "keywords": keywords,
            "summary": "",
            "is_moc": 0,
            "is_moc_star": 0,
            "moc_edition": "",
            "moc_ages": "",
            "source": "NCL",
        })
    return records


def fetch_and_parse_moc(edition: int = 48) -> list[dict]:
    url = f"https://book.moc.gov.tw/book/new/doc/{edition}.ods"
    cache_file = CACHE_DIR / f"moc_{edition}.ods"
    if cache_file.exists() and cache_file.stat().st_size > 1000:
        raw = cache_file.read_bytes()
    else:
        print(f"Downloading MOC edition {edition}: {url}")
        raw = fetch_bytes(url, timeout=25)
        cache_file.write_bytes(raw)

    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        xml_data = z.read("content.xml")

    root = ET.fromstring(xml_data)
    ns = {
        "table": "urn:oasis:names:tc:opendocument:xmlns:table:1.0",
        "text": "urn:oasis:names:tc:opendocument:xmlns:text:1.0",
    }

    def read_sheet(sheet_el):
        rows = []
        for tr in sheet_el.findall("table:table-row", ns):
            cells = []
            for tc in tr.findall("table:table-cell", ns):
                rep = int(tc.attrib.get("{urn:oasis:names:tc:opendocument:xmlns:table:1.0}number-columns-repeated", "1"))
                txt = "".join(p.text or "" for p in tc.findall(".//text:p", ns)).strip()
                cells.extend([txt] * min(rep, 25))
            while cells and cells[-1] == "":
                cells.pop()
            if cells:
                rows.append(cells)
        return rows

    sheets = root.findall(".//table:table", ns)
    star_isbns = set()
    books = []

    # Second pass: find star sheet first
    for s in sheets:
        sname = s.attrib.get("{urn:oasis:names:tc:opendocument:xmlns:table:1.0}name", "")
        if "精選之星" in sname:
            srows = read_sheet(s)
            header_idx = next((i for i, r in enumerate(srows) if "ISBN" in r), None)
            if header_idx is not None:
                hdr = srows[header_idx]
                isbn_i = hdr.index("ISBN")
                for r in srows[header_idx + 1:]:
                    if len(r) > isbn_i:
                        isbn = normalize_isbn(r[isbn_i])
                        if isbn:
                            star_isbns.add(isbn)

    # First sheet: full selected list
    for s in sheets:
        sname = s.attrib.get("{urn:oasis:names:tc:opendocument:xmlns:table:1.0}name", "")
        if "總獲選" in sname or "獲選" in sname or s == sheets[0]:
            srows = read_sheet(s)
            header_idx = next((i for i, r in enumerate(srows) if "ISBN" in r and "書名" in r), None)
            if header_idx is None:
                continue
            hdr = srows[header_idx]

            def get_col(row, name):
                if name in hdr:
                    idx = hdr.index(name)
                    return row[idx].strip() if idx < len(row) else ""
                return ""

            for r in srows[header_idx + 1:]:
                isbn = normalize_isbn(get_col(r, "ISBN"))
                title = get_col(r, "書名")
                if not isbn or not title:
                    continue
                raw_cat = get_col(r, "類別")
                moc_ages = re.sub(r"\s+", "", get_col(r, "適讀年齡"))
                author = get_col(r, "作者")
                translator = get_col(r, "譯者")
                if translator:
                    author = f"{author} / 譯：{translator}" if author else f"譯：{translator}"
                is_star = 1 if (isbn in star_isbns or "★" in get_col(r, "評審精選")) else 0
                books.append({
                    "isbn": isbn,
                    "title": title,
                    "author": author,
                    "publisher": get_col(r, "出版社"),
                    "pub_date": "2025-01",
                    "pub_year": 2025,
                    "age_group": map_moc_age_group(moc_ages),
                    "rating": "普遍級",
                    "category": map_moc_category(raw_cat),
                    "subject": re.sub(r"\s+", "", raw_cat),
                    "media_type": "圖書",
                    "price": 0,
                    "keywords": f"中小學生讀物選介 {re.sub(r'\\s+', '', raw_cat)} {moc_ages}".strip(),
                    "summary": get_col(r, "書籍簡介"),
                    "is_moc": 1,
                    "is_moc_star": is_star,
                    "moc_edition": get_col(r, "次別") or f"第{edition}次",
                    "moc_ages": moc_ages,
                    "source": "MOC",
                })
            break
    return books


def build_sqlite(all_books: dict[str, dict], months_loaded: list[str]):
    if DB_PATH.exists():
        DB_PATH.unlink()
    conn = sqlite3.connect(DB_PATH)
    conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))

    cols = [
        "isbn", "title", "author", "publisher", "pub_date", "pub_year",
        "age_group", "rating", "category", "subject", "media_type",
        "price", "keywords", "summary", "is_moc", "is_moc_star",
        "moc_edition", "moc_ages", "source"
    ]
    placeholders = ",".join("?" for _ in cols)
    sql = f"INSERT OR REPLACE INTO books ({','.join(cols)}) VALUES ({placeholders})"

    rows = [tuple(b[c] for c in cols) for b in all_books.values()]
    conn.executemany(sql, rows)

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    meta_rows = [
        ("updated_at", now_str),
        ("total_books", str(len(all_books))),
        ("months_loaded", ",".join(sorted(months_loaded))),
        ("latest_month", max(months_loaded) if months_loaded else ""),
    ]
    conn.executemany("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", meta_rows)
    conn.commit()
    conn.close()
    print(f"SQLite DB written to {DB_PATH} ({len(all_books):,} books, {DB_PATH.stat().st_size / 1024 / 1024:.2f} MB)")


def export_d1_sql(all_books: dict[str, dict], months_loaded: list[str] | None = None, chunk_size: int = 10000, batch_size: int = 50):
    out_dir = DATA_DIR / "d1_import"
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("*.sql"):
        old.unlink()

    def esc(v):
        if isinstance(v, int):
            return str(v)
        return "'" + str(v or "").replace("'", "''").replace("\r", " ").replace("\n", " ") + "'"

    cols = [
        "isbn", "title", "author", "publisher", "pub_date", "pub_year",
        "age_group", "rating", "category", "subject", "media_type",
        "price", "keywords", "summary", "is_moc", "is_moc_star",
        "moc_edition", "moc_ages", "source"
    ]
    col_list = ",".join(cols)
    items = list(all_books.values())
    file_idx = 1
    for i in range(0, len(items), chunk_size):
        chunk = items[i:i + chunk_size]
        lines = []
        for j in range(0, len(chunk), batch_size):
            batch = chunk[j:j + batch_size]
            val_tuples = [
                "(" + ",".join(esc(b[c]) for c in cols) + ")"
                for b in batch
            ]
            lines.append(f"INSERT OR REPLACE INTO books ({col_list}) VALUES " + ",".join(val_tuples) + ";")
        p = out_dir / f"seed_{file_idx:03d}.sql"
        p.write_text("\n".join(lines), encoding="utf-8")
        file_idx += 1

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ml = sorted(months_loaded or [])
    meta_lines = [
        f"INSERT OR REPLACE INTO meta (key, value) VALUES ('updated_at', {esc(now_str)});",
        f"INSERT OR REPLACE INTO meta (key, value) VALUES ('total_books', {esc(str(len(items)))});",
        f"INSERT OR REPLACE INTO meta (key, value) VALUES ('months_loaded', {esc(','.join(ml))});",
        f"INSERT OR REPLACE INTO meta (key, value) VALUES ('latest_month', {esc(max(ml) if ml else '')});",
    ]
    (out_dir / "seed_999_meta.sql").write_text("\n".join(meta_lines), encoding="utf-8")
    print(f"Exported {file_idx - 1} D1 SQL chunks + meta to {out_dir}")


def export_from_sqlite():
    if not DB_PATH.exists():
        raise FileNotFoundError(f"{DB_PATH} does not exist")
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute("SELECT * FROM books").fetchall()
    meta = dict(conn.execute("SELECT key, value FROM meta").fetchall())
    conn.close()
    all_books = {r["isbn"]: dict(r) for r in rows}
    months = [m for m in meta.get("months_loaded", "").split(",") if m]
    export_d1_sql(all_books, months)


def main():
    parser = argparse.ArgumentParser(description="Fetch Taiwan open book datasets and build SQLite DB.")
    parser.add_argument("--from-ym", default="202401", help="Earliest YYYYMM for NCL ISBN CSV (default: 202401)")
    parser.add_argument("--to-ym", default="202612", help="Latest YYYYMM for NCL ISBN CSV (default: 202612)")
    parser.add_argument("--export-sql", action="store_true", help="Also export chunked SQL files for Cloudflare D1")
    parser.add_argument("--export-only", action="store_true", help="Export D1 SQL chunks directly from existing data/books.db")
    args = parser.parse_args()

    if args.export_only:
        export_from_sqlite()
        return

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Build URL map for NCL monthly CSVs
    url_map: dict[str, str] = {}
    for ym in generate_ym_range(args.from_ym, args.to_ym):
        url_map[ym] = f"https://isbn.ncl.edu.tw/NEW_ISBNNet/opendata/{ym}_isbn.csv"

    print("1. Discovering latest distributions from data.gov.tw dataset 6730...")
    for ym, dl_url in discover_datagov_6730():
        if ym >= args.from_ym:
            url_map[ym] = dl_url

    print(f"2. Downloading NCL ISBN monthly CSVs ({len(url_map)} candidate months)...")
    all_books: dict[str, dict] = {}
    months_loaded: list[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {ex.submit(download_csv, ym, u): ym for ym, u in sorted(url_map.items())}
        for fut in concurrent.futures.as_completed(futs):
            ym, raw = fut.result()
            if raw:
                recs = parse_ncl_csv(ym, raw)
                months_loaded.append(ym)
                for r in recs:
                    # Prefer newer record if duplicate ISBN
                    existing = all_books.get(r["isbn"])
                    if not existing or r["pub_date"] >= existing["pub_date"]:
                        all_books[r["isbn"]] = r
                print(f"   [OK] {ym}: {len(recs):,} books")

    print(f"   NCL total unique ISBNs: {len(all_books):,} across {len(months_loaded)} months")

    # 3. Fetch & merge MOC curated books
    print("3. Fetching MOC 中小學生讀物選介 (Edition 48)...")
    try:
        moc_books = fetch_and_parse_moc(48)
        merged = 0
        added = 0
        for mb in moc_books:
            ex_b = all_books.get(mb["isbn"])
            if ex_b:
                ex_b["is_moc"] = 1
                ex_b["is_moc_star"] = mb["is_moc_star"]
                ex_b["moc_edition"] = mb["moc_edition"]
                ex_b["moc_ages"] = mb["moc_ages"]
                if mb["summary"]:
                    ex_b["summary"] = mb["summary"]
                ex_b["source"] = "NCL+MOC"
                merged += 1
            else:
                all_books[mb["isbn"]] = mb
                added += 1
        print(f"   [OK] MOC Edition 48: {len(moc_books)} books (merged={merged}, added={added})")
    except Exception as e:
        print(f"   [WARN] MOC fetch failed: {e}", file=sys.stderr)

    # 4. Build SQLite DB
    print("4. Building SQLite database...")
    build_sqlite(all_books, months_loaded)

    if args.export_sql:
        export_d1_sql(all_books, months_loaded)


if __name__ == "__main__":
    main()
