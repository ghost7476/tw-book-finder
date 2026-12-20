const state = {
  q: "",
  age: "",
  category: "",
  media_type: "",
  year: "",
  sort: "date_desc",
  safe: true,
  hide_exam: true,
  moc_only: false,
  moc_star: false,
  page: 1,
  limit: 24,
  activePreset: "",
};

const els = {
  statsPill: document.getElementById("statsPill"),
  qInput: document.getElementById("qInput"),
  searchBtn: document.getElementById("searchBtn"),
  ageSelect: document.getElementById("ageSelect"),
  categorySelect: document.getElementById("categorySelect"),
  mediaSelect: document.getElementById("mediaSelect"),
  yearSelect: document.getElementById("yearSelect"),
  sortSelect: document.getElementById("sortSelect"),
  safeCheck: document.getElementById("safeCheck"),
  hideExamCheck: document.getElementById("hideExamCheck"),
  mocOnlyCheck: document.getElementById("mocOnlyCheck"),
  resultCount: document.getElementById("resultCount"),
  bookGrid: document.getElementById("bookGrid"),
  topPager: document.getElementById("topPager"),
  bottomPager: document.getElementById("bottomPager"),
  modal: document.getElementById("detailModal"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  modalBadges: document.getElementById("modalBadges"),
  modalTitle: document.getElementById("modalTitle"),
  modalMeta: document.getElementById("modalMeta"),
  modalSummaryWrap: document.getElementById("modalSummaryWrap"),
  modalSummary: document.getElementById("modalSummary"),
  modalKeywordsWrap: document.getElementById("modalKeywordsWrap"),
  modalLinks: document.getElementById("modalLinks"),
};

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getAgeBadgeClass(age) {
  if (!age) return "badge-age-adult";
  if (age.includes("嬰幼兒") || age.includes("幼兒") || age.includes("兒童")) return "badge-age-kid";
  if (age.includes("青少年")) return "badge-age-teen";
  return "badge-age-adult";
}

function externalLinks(isbn, title) {
  const q = encodeURIComponent(isbn || title);
  return {
    books: `https://search.books.com.tw/search/query/key/${q}`,
    nbinet: `https://nbinet3.ncl.edu.tw/search~S10*cht/?searchtype=i&searcharg=${encodeURIComponent(isbn)}`,
    tpml: `https://book.tpml.edu.tw/search?searchField=ISBN&searchInput=${encodeURIComponent(isbn)}`,
    google: `https://www.google.com/search?q=${encodeURIComponent((title || "") + " " + (isbn || ""))}`,
  };
}

function syncControlsFromState() {
  els.qInput.value = state.q;
  els.ageSelect.value = state.age;
  els.categorySelect.value = state.category;
  els.mediaSelect.value = state.media_type;
  els.yearSelect.value = state.year;
  els.sortSelect.value = state.sort;
  els.safeCheck.checked = state.safe;
  els.hideExamCheck.checked = state.hide_exam;
  els.mocOnlyCheck.checked = state.moc_only;

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.preset === state.activePreset);
  });
}

function applyPreset(name) {
  state.page = 1;
  state.q = "";
  state.age = "";
  state.category = "";
  state.media_type = "";
  state.year = "";
  state.sort = "date_desc";
  state.safe = true;
  state.hide_exam = true;
  state.moc_only = false;
  state.moc_star = false;
  state.activePreset = name === "reset" ? "" : name;

  if (name === "kid_comics") {
    state.age = "幼兒(3-6歲),兒童(6-12歲)";
    state.category = "漫畫書";
    state.sort = "moc_first";
  } else if (name === "moc_all") {
    state.moc_only = true;
    state.sort = "moc_first";
  } else if (name === "moc_star") {
    state.moc_only = true;
    state.moc_star = true;
    state.sort = "moc_first";
  } else if (name === "toddler") {
    state.age = "幼兒(3-6歲)";
    state.sort = "moc_first";
  } else if (name === "teen_comics") {
    state.age = "青少年";
    state.category = "漫畫書";
    state.media_type = "圖書";
  } else if (name === "latest_print") {
    state.media_type = "圖書";
    state.sort = "date_desc";
  }

  syncControlsFromState();
  loadBooks();
}

async function loadStats() {
  try {
    const res = await fetch("/api/stats");
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    const totalStr = Number(data.total_books || 0).toLocaleString("zh-TW");
    const mocStr = Number(data.moc_count || 0).toLocaleString("zh-TW");
    els.statsPill.textContent = `收錄 ${totalStr} 本台灣圖書｜含 ${mocStr} 本文化部評選好書`;

    // Populate categories
    const catFrag = document.createDocumentFragment();
    (data.categories || []).forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.name;
      opt.textContent = `${c.name} (${Number(c.count).toLocaleString("zh-TW")})`;
      catFrag.appendChild(opt);
    });
    els.categorySelect.appendChild(catFrag);

    // Populate years
    const yearFrag = document.createDocumentFragment();
    (data.years || []).forEach((y) => {
      const opt = document.createElement("option");
      opt.value = String(y.year);
      opt.textContent = `${y.year} 年 (${Number(y.count).toLocaleString("zh-TW")})`;
      yearFrag.appendChild(opt);
    });
    els.yearSelect.appendChild(yearFrag);
  } catch (err) {
    els.statsPill.textContent = "無法載入統計資料";
  }
}

function renderPager(container, page, totalPages) {
  if (totalPages <= 1) {
    container.innerHTML = "";
    return;
  }
  container.innerHTML = `
    <button class="page-btn" data-dir="prev" ${page <= 1 ? "disabled" : ""}>← 上一頁</button>
    <span class="page-info">第 ${page} / ${totalPages.toLocaleString("zh-TW")} 頁</span>
    <button class="page-btn" data-dir="next" ${page >= totalPages ? "disabled" : ""}>下一頁 →</button>
  `;
  container.querySelectorAll(".page-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.page += btn.dataset.dir === "next" ? 1 : -1;
      loadBooks();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
}

function openModal(book) {
  const badges = [];
  if (book.is_moc_star) badges.push(`<span class="badge badge-moc">⭐ 文化部精選之星 (${escHtml(book.moc_edition)})</span>`);
  else if (book.is_moc) badges.push(`<span class="badge badge-moc">🌟 文化部讀物選介 (${escHtml(book.moc_edition)})</span>`);
  if (book.age_group) badges.push(`<span class="badge ${getAgeBadgeClass(book.age_group)}">${escHtml(book.age_group)}</span>`);
  if (book.category) badges.push(`<span class="badge badge-cat">${escHtml(book.category)}</span>`);
  if (book.media_type && book.media_type !== "圖書") badges.push(`<span class="badge badge-ebook">${escHtml(book.media_type)}</span>`);
  els.modalBadges.innerHTML = badges.join("");

  els.modalTitle.textContent = book.title;
  els.modalMeta.innerHTML = `
    <div><strong>作者：</strong>${escHtml(book.author || "—")}</div>
    <div><strong>出版社：</strong>${escHtml(book.publisher || "—")}</div>
    <div><strong>出版年月：</strong>${escHtml(book.pub_date || "—")}</div>
    <div><strong>ISBN：</strong><code>${escHtml(book.isbn)}</code></div>
    <div><strong>定價：</strong>${book.price > 0 ? `NT$${book.price}` : "—"}</div>
    <div><strong>分級／形式：</strong>${escHtml(book.rating)} / ${escHtml(book.media_type)}</div>
    ${book.moc_ages ? `<div><strong>文化部細分年齡：</strong>${escHtml(book.moc_ages)}</div>` : ""}
    ${book.subject ? `<div><strong>主題類別：</strong>${escHtml(book.subject)}</div>` : ""}
  `;

  if (book.summary) {
    els.modalSummaryWrap.hidden = false;
    els.modalSummary.textContent = book.summary;
  } else {
    els.modalSummaryWrap.hidden = true;
  }

  if (book.keywords) {
    els.modalKeywordsWrap.hidden = false;
    els.modalKeywordsWrap.textContent = `關鍵字：${book.keywords}`;
  } else {
    els.modalKeywordsWrap.hidden = true;
  }

  const links = externalLinks(book.isbn, book.title);
  els.modalLinks.innerHTML = `
    <a class="link-btn" href="${links.books}" target="_blank" rel="noopener">🛒 博客來查詢</a>
    <a class="link-btn" href="${links.nbinet}" target="_blank" rel="noopener">🏛️ 全國圖書館館藏 (NBINet)</a>
    <a class="link-btn" href="${links.tpml}" target="_blank" rel="noopener">📖 臺北市立圖書館</a>
    <a class="link-btn" href="${links.google}" target="_blank" rel="noopener">🔍 Google 搜尋</a>
    <button class="link-btn" id="copyIsbnBtn">📋 複製 ISBN</button>
  `;
  document.getElementById("copyIsbnBtn").addEventListener("click", async (e) => {
    await navigator.clipboard.writeText(book.isbn);
    e.target.textContent = "✅ 已複製 ISBN";
  });

  els.modal.showModal();
}

async function loadBooks() {
  els.bookGrid.innerHTML = `<div class="empty-state">正在查詢書庫…</div>`;

  const params = new URLSearchParams();
  if (state.q) params.set("q", state.q);
  if (state.age) params.set("age", state.age);
  if (state.category) params.set("category", state.category);
  if (state.media_type) params.set("media_type", state.media_type);
  if (state.year) params.set("year", state.year);
  params.set("sort", state.sort);
  params.set("safe", state.safe ? "1" : "0");
  params.set("hide_exam", state.hide_exam ? "1" : "0");
  if (state.moc_only) params.set("moc_only", "1");
  if (state.moc_star) params.set("moc_star", "1");
  params.set("page", String(state.page));
  params.set("limit", String(state.limit));

  try {
    const res = await fetch(`/api/books?${params.toString()}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    els.resultCount.innerHTML = `共找到 <strong>${Number(data.total).toLocaleString("zh-TW")}</strong> 本符合條件的圖書`;
    renderPager(els.topPager, data.page, data.total_pages);
    renderPager(els.bottomPager, data.page, data.total_pages);

    if (!data.items || data.items.length === 0) {
      els.bookGrid.innerHTML = `<div class="empty-state">找不到符合條件的書籍，試著放寬篩選條件或換個關鍵字吧！</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    data.items.forEach((book) => {
      const card = document.createElement("article");
      card.className = `book-card${book.is_moc ? " is-moc" : ""}`;
      const links = externalLinks(book.isbn, book.title);

      const badges = [];
      if (book.is_moc_star) badges.push(`<span class="badge badge-moc">⭐ 精選之星</span>`);
      else if (book.is_moc) badges.push(`<span class="badge badge-moc">🌟 文化部推薦</span>`);
      if (book.age_group) badges.push(`<span class="badge ${getAgeBadgeClass(book.age_group)}">${escHtml(book.age_group)}</span>`);
      if (book.category) badges.push(`<span class="badge badge-cat">${escHtml(book.category)}</span>`);
      if (book.media_type && book.media_type !== "圖書") badges.push(`<span class="badge badge-ebook">電子書</span>`);

      card.innerHTML = `
        <div class="badges">${badges.join("")}</div>
        <h3 class="book-title">${escHtml(book.title)}</h3>
        <div class="book-meta">
          <span>${escHtml(book.author || "作者未標示")}</span>
          <span>${escHtml(book.publisher || "—")} · ${escHtml(book.pub_date || "—")}${book.price > 0 ? ` · NT$${book.price}` : ""}</span>
          ${book.moc_ages ? `<span>📌 適讀：${escHtml(book.moc_ages)}</span>` : ""}
        </div>
        ${book.summary ? `<div class="book-summary">${escHtml(book.summary)}</div>` : ""}
        <div class="card-actions">
          <a class="link-btn" href="${links.books}" target="_blank" rel="noopener">博客來</a>
          <a class="link-btn" href="${links.nbinet}" target="_blank" rel="noopener">全國圖書館</a>
          <a class="link-btn" href="${links.tpml}" target="_blank" rel="noopener">北市圖</a>
          <button class="link-btn detail-btn">詳情</button>
        </div>
      `;

      card.querySelector(".book-title").addEventListener("click", () => openModal(book));
      card.querySelector(".detail-btn").addEventListener("click", () => openModal(book));
      frag.appendChild(card);
    });

    els.bookGrid.innerHTML = "";
    els.bookGrid.appendChild(frag);
  } catch (err) {
    els.bookGrid.innerHTML = `<div class="empty-state">載入失敗：${escHtml(err.message)}</div>`;
  }
}

// Event listeners
function onFilterChange() {
  state.q = els.qInput.value.trim();
  state.age = els.ageSelect.value;
  state.category = els.categorySelect.value;
  state.media_type = els.mediaSelect.value;
  state.year = els.yearSelect.value;
  state.sort = els.sortSelect.value;
  state.safe = els.safeCheck.checked;
  state.hide_exam = els.hideExamCheck.checked;
  state.moc_only = els.mocOnlyCheck.checked;
  state.moc_star = false;
  state.activePreset = "";
  state.page = 1;
  syncControlsFromState();
  loadBooks();
}

els.searchBtn.addEventListener("click", onFilterChange);
els.qInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") onFilterChange();
});
[els.ageSelect, els.categorySelect, els.mediaSelect, els.yearSelect, els.sortSelect, els.safeCheck, els.hideExamCheck, els.mocOnlyCheck].forEach(
  (el) => el.addEventListener("change", onFilterChange)
);

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
});

els.closeModalBtn.addEventListener("click", () => els.modal.close());
els.modal.addEventListener("click", (e) => {
  if (e.target === els.modal) els.modal.close();
});

// Init
loadStats();
loadBooks();
