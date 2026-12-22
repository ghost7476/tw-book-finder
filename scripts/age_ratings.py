"""
適讀年齡查核工具。

books 新增欄位：
  age_min / age_max   適讀年齡（歲）；查過但無法判斷時為 NULL
  age_source          moc = 文化部評審, ai = AI 推估, web = 上網查證
  age_confidence      high / medium / low
  age_checked_at      查核日期；空字串 = 還沒查過（新書同步進來時自動為空）

age_ratings.csv（納入 git）是查核結果的正本。books.db 重建後執行 init 即可還原。

用法：
  python scripts/age_ratings.py init                      加欄位、還原正本、匯入文化部年齡
  python scripts/age_ratings.py status                    各年齡層已查／未查數量
  python scripts/age_ratings.py refresh                   抓國圖最近兩個月新書到本機資料庫
  python scripts/age_ratings.py pending --limit 100       匯出待查清單 data/age_pending.csv
  python scripts/age_ratings.py apply 結果.csv             匯入判讀結果
  python scripts/age_ratings.py export                    產生 D1 用的 SQL（不會自動上傳）

apply 的 CSV 欄位：isbn,age_min,age_max,age_source,age_confidence
"""

import argparse
import csv
import sqlite3
import sys
from datetime import date
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DB_PATH = DATA_DIR / "books.db"
LEDGER = ROOT_DIR / "age_ratings.csv"

COLUMNS = {
    "age_min": "INTEGER",
    "age_max": "INTEGER",
    "age_source": "TEXT DEFAULT ''",
    "age_confidence": "TEXT DEFAULT ''",
    "age_checked_at": "TEXT DEFAULT ''",
}
FIELDS = ["isbn", *COLUMNS]
SOURCES = {"moc", "ai", "web"}
CONFIDENCES = {"high", "medium", "low"}
MOC_AGES = {
    "學齡前": (3, 6),
    "小學低年級": (6, 8),
    "小學中年級": (8, 10),
    "小學高年級": (10, 12),
    "國中": (12, 15),
    "高中職": (15, 18),
}
KID_GROUPS = ("嬰幼兒(0-3歲)", "幼兒(3-6歲)", "兒童(6-12歲)")


def parse_moc_ages(text: str) -> tuple[int, int] | None:
    spans = [span for label, span in MOC_AGES.items() if label in (text or "")]
    if not spans:
        return None
    return min(s[0] for s in spans), max(s[1] for s in spans)


def validate(row: dict) -> dict:
    """檢查並正規化一筆結果；不合法時丟出 ValueError。"""
    isbn = (row.get("isbn") or "").strip()
    if not isbn:  # Openbook 來源的書用 OB 開頭代碼，因此不檢查 ISBN 格式
        raise ValueError("缺少 isbn")
    raw = [str(row.get(k) or "").strip() for k in ("age_min", "age_max")]
    if any(raw) and not all(raw):
        raise ValueError(f"{isbn}：age_min 與 age_max 必須同時填或同時留空")
    ages = [int(v) for v in raw] if all(raw) else [None, None]
    if ages[0] is not None and not 0 <= ages[0] <= ages[1] <= 99:
        raise ValueError(f"{isbn}：年齡範圍不正確 {ages}")
    source = (row.get("age_source") or "").strip()
    confidence = (row.get("age_confidence") or "").strip()
    if source not in SOURCES:
        raise ValueError(f"{isbn}：age_source 不正確 {source!r}")
    if confidence not in CONFIDENCES:
        raise ValueError(f"{isbn}：age_confidence 不正確 {confidence!r}")
    return {
        "isbn": isbn,
        "age_min": ages[0],
        "age_max": ages[1],
        "age_source": source,
        "age_confidence": confidence,
        "age_checked_at": (row.get("age_checked_at") or "").strip() or date.today().isoformat(),
    }


def read_ledger() -> dict[str, dict]:
    if not LEDGER.exists():
        return {}
    with LEDGER.open(encoding="utf-8", newline="") as f:
        return {r["isbn"]: validate(r) for r in csv.DictReader(f)}


def write_ledger(ledger: dict[str, dict]) -> None:
    with LEDGER.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows(ledger[k] for k in sorted(ledger))


def connect() -> sqlite3.Connection:
    if not DB_PATH.exists():
        sys.exit(f"找不到 {DB_PATH}，請先執行 python scripts/fetch_data.py")
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def ensure_columns(conn: sqlite3.Connection) -> None:
    existing = {r[1] for r in conn.execute("PRAGMA table_info(books)")}
    for name, ddl in COLUMNS.items():
        if name not in existing:
            conn.execute(f"ALTER TABLE books ADD COLUMN {name} {ddl}")


def write_to_db(conn: sqlite3.Connection, rows) -> None:
    sets = ", ".join(f"{c} = :{c}" for c in COLUMNS)
    conn.executemany(f"UPDATE books SET {sets} WHERE isbn = :isbn", list(rows))


def cmd_init(_args) -> None:
    ledger = read_ledger()
    with connect() as conn:
        ensure_columns(conn)
        added = 0
        for r in conn.execute("SELECT isbn, moc_ages FROM books WHERE moc_ages != ''").fetchall():
            span = parse_moc_ages(r["moc_ages"])
            # 文化部評審年齡優先於 AI 推估；已是 moc 的保留原查核日期
            if span and ledger.get(r["isbn"], {}).get("age_source") != "moc":
                ledger[r["isbn"]] = validate({
                    "isbn": r["isbn"], "age_min": span[0], "age_max": span[1],
                    "age_source": "moc", "age_confidence": "high",
                })
                added += 1
        write_to_db(conn, ledger.values())
    write_ledger(ledger)
    print(f"欄位已就緒；新匯入文化部年齡 {added} 本，正本共 {len(ledger)} 本")


def cmd_status(_args) -> None:
    with connect() as conn:
        rows = conn.execute(
            "SELECT age_group, COUNT(*) n, SUM(age_checked_at != '') checked, "
            "SUM(age_checked_at != '' AND age_min IS NULL) unknown "
            "FROM books WHERE is_safe = 1 AND is_exam = 0 GROUP BY age_group ORDER BY n DESC"
        ).fetchall()
    print("年齡層\t總數\t已查\t未查\t查過但無法判斷")
    for r in rows:
        print(f"{r['age_group'] or '(未標)'}\t{r['n']}\t{r['checked']}\t{r['n'] - r['checked']}\t{r['unknown']}")


def cmd_refresh(_args) -> None:
    import sync_latest

    sync_latest.main()
    with connect() as conn:
        ensure_columns(conn)
        before = conn.execute("SELECT COUNT(*) FROM books").fetchone()[0]
        conn.executescript(sync_latest.OUT_SQL.read_text(encoding="utf-8"))
        after = conn.execute("SELECT COUNT(*) FROM books").fetchone()[0]
    print(f"本機資料庫新增 {after - before} 本，皆列為未查")


def cmd_pending(args) -> None:
    groups = args.group or KID_GROUPS
    where = f"age_checked_at = '' AND is_safe = 1 AND is_exam = 0 AND age_group IN ({','.join('?' * len(groups))})"
    if not args.all_media:
        where += " AND media_type = '圖書'"
    with connect() as conn:
        rows = conn.execute(
            f"SELECT isbn, title, author, publisher, age_group, category, subject, keywords FROM books "
            f"WHERE {where} ORDER BY publisher, title LIMIT ?", (*groups, args.limit),
        ).fetchall()
        total = conn.execute(f"SELECT COUNT(*) FROM books WHERE {where}", groups).fetchone()[0]
    out = DATA_DIR / "age_pending.csv"
    with out.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["isbn", "title", "author", "publisher", "age_group", "category", "subject", "keywords"])
        w.writerows(tuple(r) for r in rows)
    print(f"待查共 {total} 本，已匯出 {len(rows)} 本到 {out}")


def cmd_apply(args) -> None:
    with open(args.file, encoding="utf-8-sig", newline="") as f:
        rows = [validate(r) for r in csv.DictReader(f)]
    ledger = read_ledger()
    with connect() as conn:
        known = {r["isbn"] for r in rows
                 if conn.execute("SELECT 1 FROM books WHERE isbn = ?", (r["isbn"],)).fetchone()}
        missing = [r["isbn"] for r in rows if r["isbn"] not in known]
        if missing:
            sys.exit(f"資料庫沒有這些 ISBN，未匯入任何資料：{missing[:10]}")
        kept = [r for r in rows if r["age_source"] == "moc" or ledger.get(r["isbn"], {}).get("age_source") != "moc"]
        ledger.update({r["isbn"]: r for r in kept})
        write_to_db(conn, kept)
    write_ledger(ledger)
    print(f"已匯入 {len(kept)} 本；略過 {len(rows) - len(kept)} 本（已有文化部年齡）")


def sql_value(v) -> str:
    if v is None:
        return "NULL"
    return str(v) if isinstance(v, int) else "'" + v.replace("'", "''") + "'"


def cmd_export(_args) -> None:
    migration = DATA_DIR / "d1_age_columns.sql"
    migration.write_text(
        "\n".join(f"ALTER TABLE books ADD COLUMN {n} {d};" for n, d in COLUMNS.items()) + "\n", encoding="utf-8")
    ledger = read_ledger()
    data = DATA_DIR / "d1_age_ratings.sql"
    data.write_text("".join(
        "UPDATE books SET " + ", ".join(f"{c} = {sql_value(r[c])}" for c in COLUMNS)
        + f" WHERE isbn = {sql_value(r['isbn'])};\n" for r in ledger.values()), encoding="utf-8")
    print(f"欄位（只需執行一次）：{migration}\n查核結果（{len(ledger)} 本，可重複執行）：{data}")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="適讀年齡查核工具")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name, fn in (("init", cmd_init), ("status", cmd_status), ("refresh", cmd_refresh), ("export", cmd_export)):
        sub.add_parser(name).set_defaults(fn=fn)
    s = sub.add_parser("pending")
    s.add_argument("--limit", type=int, default=100)
    s.add_argument("--group", action="append", help="國圖年齡層，可重複指定；預設為 0-12 歲")
    s.add_argument("--all-media", action="store_true", help="包含電子書與有聲書")
    s.set_defaults(fn=cmd_pending)
    s = sub.add_parser("apply")
    s.add_argument("file")
    s.set_defaults(fn=cmd_apply)
    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
