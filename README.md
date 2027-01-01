# 台灣圖書分齡探索站 (TW Book Finder)

> 🤖 **製作聲明**：本專案由 AI 協助製作。

整合台灣官方開放資料，讓家長與讀者可以依**適讀年齡層**、**書店分類**、**分級註記（自動隱藏限制級）**與**文化部評選好書**快速找書，並一鍵查詢博客來與全國圖書館館藏。

## 資料來源、圖片來源與授權聲明

本專案僅作為台灣圖書分齡檢索與閱讀推廣之非商業工具，所有書封圖片、書名、簡介與評審推薦語之著作權均歸原出版社、作者及原資料來源單位所有：

### 📚 書目資料來源
1. **國家圖書館「臺灣出版新書預告書訊」**（[政府資料開放平臺資料集 6730](https://data.gov.tw/dataset/6730) / `isbn.ncl.edu.tw`）
   - 收錄 **2024 年 1 月起**至今逾 18 萬筆台灣 ISBN 新書資料（國圖免帳號公開下載之開放資料起始月份為 2024/01；2023 年以前之歷史批次檔僅限圖書館或出版機構申請專用帳號下載）
   - 內建「適讀對象」、「分級註記」、「建議上架分類」、「實體/電子書」等欄位
2. **文化部「中小學生讀物選介」**（[book.moc.gov.tw](https://book.moc.gov.tw/)）
   - 收錄官方評審精選兒少好書（639 本）與「精選之星」，附細分適讀年齡與專家推薦簡介
3. **Openbook 閱讀誌「Openbook 好書獎」**（[openbook.org.tw](https://www.openbook.org.tw/)）
   - 收錄 2020–2026 歷屆 280 本年度好書、年度童書與年度青少年圖書，附評審推薦語與完整書評連結

### 🖼️ 封面圖片與簡介來源
1. **文化部「中小學生讀物選介」**：官方獲選書目封面圖（`book.moc.gov.tw`）與評選推薦簡介
2. **Openbook 閱讀誌**：歷年好書獎專題封面圖（`openbook.org.tw`）與評審推薦語
3. **Google Books API**（[developers.google.com/books](https://developers.google.com/books)）：透過 `/api/enrich` 依 ISBN 與書名＋出版社備援即時查詢封面與內容簡介，並快取至 Cloudflare D1（需設定 `GOOGLE_BOOKS_API_KEY`）
4. **Open Library Covers API**（[openlibrary.org](https://openlibrary.org/dev/docs/api/covers)）：開放圖書封面備援來源
5. **本站虛擬書封**：若上述開放來源皆無收錄封面，前端會依分類配色自動呈現仿實體書封排版

### 🔎 外部查詢導流
書籍詳情卡片提供一鍵導向連結，方便讀者直接查詢購書與借閱：
- 博客來網路書店（`search.books.com.tw`）
- 全國圖書書目資訊網 NBINet（`nbinet3.ncl.edu.tw`）
- 臺北市立圖書館館藏查詢（`book.tpml.edu.tw`）
- Openbook 評審完整書評原頁（`openbook.org.tw`）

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

專案內建 [`.github/workflows/sync-books.yml`](.github/workflows/sync-books.yml)，每月 5、6 號與 20、21 號會自動抓取國圖最新兩個月的開放書目（每天處理一半，避免超過 D1 每日寫入上限；沒有變動的書會略過），並增量寫入 Cloudflare D1（保留既有封面與簡介）。接著用 `scripts/fetch_new_covers.py` 向 Google 圖書補近 6 個月實體新書的封面，首頁「最新出版實體新書」只顯示有封面的書。

啟用方式：在 GitHub Repository 的 **Settings → Secrets and variables → Actions** 新增以下 2 個 Secrets：
- `CLOUDFLARE_API_TOKEN`（需具備 `Account > D1 > Edit` 權限）
- `CLOUDFLARE_ACCOUNT_ID`（你的 Cloudflare Account ID）

## 首頁「今天看什麼書」

書單是 `public/picks/` 裡的靜態檔，不會用到 D1 讀取額度。只收文化部或 Openbook 評選、同時有封面和簡介的書，每天依序換 6 本。文化部網站有時會擋外站嵌入書封，所以書單改用 Google 圖書的封面，Google 也沒有的就不收。封面、簡介或年齡更新後，執行 `python scripts/build_picks.py` 再部署。

## 適讀年齡查核

國圖的「適讀對象」級距太粗，因此另外用 `age_min`、`age_max`、`age_source`、`age_confidence` 記錄較細的適讀年齡。`age_checked_at` 為空字串代表**還沒查過**，每月同步進來的新書會自動是這個狀態。

```powershell
python scripts/age_ratings.py init              # 加欄位、還原 age_ratings.csv、匯入文化部年齡
python scripts/age_ratings.py refresh           # 抓最近兩個月新書到本機
python scripts/age_ratings.py status            # 看已查／未查數量
python scripts/age_ratings.py pending           # 匯出待查清單
python scripts/age_ratings.py apply 結果.csv     # 匯入判讀結果
python scripts/age_ratings.py export            # 產生要匯入 D1 的 SQL
```

網站的年齡篩選以「範圍有重疊」為準；可信度 `low` 或還沒查過的書，沿用國圖的 `age_group`。

查核結果的正本是 `age_ratings.csv`（納入 git）。`books.db` 重建後執行 `init` 即可還原。
