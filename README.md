# 台灣圖書分齡探索站 (TW Book Finder)

整合台灣官方開放資料，讓家長與讀者可以依**適讀年齡層**、**書店分類**、**分級註記（自動隱藏限制級）**與**文化部評選好書**快速找書，並一鍵查詢博客來與全國圖書館館藏。

## 資料來源

1. **國家圖書館「臺灣出版新書預告書訊」**（政府資料開放平臺資料集 `6730` + `isbn.ncl.edu.tw`）
   - 收錄 2024 年 1 月至今逾 18 萬筆台灣 ISBN 新書資料
   - 內建「適讀對象」、「分級註記」、「建議上架分類」、「實體/電子書」等欄位
2. **文化部「中小學生讀物選介」**（`book.moc.gov.tw`）
   - 收錄官方評審精選兒少好書與「精選之星」，附細分適讀年齡與專家推薦簡介

## 本機快速啟動（零套件依賴）

只需 Python 3.10+：

```powershell
# 1. 下載開放資料並建立本機 SQLite 資料庫 (data/books.db)
python scripts/fetch_data.py

# 2. 啟動本機開發伺服器 (http://127.0.0.1:8788)
python scripts/dev_server.py
```

## 部署到 Cloudflare Pages + D1

本專案原生採用 **Cloudflare Pages（靜態前端 `public/`）+ Pages Functions（`functions/api/`）+ Cloudflare D1（SQLite）**，完全在免費額度內運行：

1. 建立 D1 資料庫並初始化 Schema：
   ```powershell
   npx wrangler d1 create tw-book-finder-db
   # 將回傳的 database_id 填入 wrangler.toml
   npx wrangler d1 execute tw-book-finder-db --remote --file=schema.sql
   ```
2. 匯出分批 SQL 並匯入 D1：
   ```powershell
   python scripts/fetch_data.py --export-sql
   # 依序匯入 data/d1_import/seed_*.sql
   Get-ChildItem data\d1_import\*.sql | ForEach-Object {
     npx wrangler d1 execute tw-book-finder-db --remote --file=$_.FullName
   }
   ```
3. 在 Cloudflare Pages 連結此 GitHub Repository：
   - Build output directory：`public`
   - Settings → Functions → D1 database bindings：新增 `DB` 綁定至 `tw-book-finder-db`

## GitHub Actions 自動定時更新新書

專案內建 [`.github/workflows/sync-books.yml`](.github/workflows/sync-books.yml)，每月 5 號與 20 號會自動抓取國圖最新兩個月的開放書目，並增量寫入 Cloudflare D1（保留既有封面與簡介）。

啟用方式：在 GitHub Repository 的 **Settings → Secrets and variables → Actions** 新增以下 2 個 Secrets：
- `CLOUDFLARE_API_TOKEN`（需具備 `Account > D1 > Edit` 權限）
- `CLOUDFLARE_ACCOUNT_ID`（你的 Cloudflare Account ID）
