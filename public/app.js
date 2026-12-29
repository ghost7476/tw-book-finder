const state = {
  q: "",
  rawQuery: "",
  topicKey: "",
  topicTerms: "",
  age: "",
  category: "",
  media_type: "",
  year: "",
  year_from: "",
  year_to: "",
  sort: "moc_first",
  safe: true,
  hide_exam: true,
  moc_only: false,
  moc_star: false,
  has_cover: false,
  award: "",
  page: 1,
  limit: 24,
  activePreset: "",
  parsedSummary: [],
};

const TOPIC_SYNONYMS = {
  "武俠": ["武俠", "武林", "大俠", "俠客", "劍尊", "魔教", "少林", "劍法", "刀法", "門派", "江湖游俠", "闖江湖", "北劍江湖"],
  "推理": ["推理", "偵探", "懸疑", "密室", "破案", "福爾摩斯", "名偵探"],
  "恐龍": ["恐龍", "暴龍", "霸王龍", "三角龍", "翼龍", "侏羅紀", "白堊紀"],
  "科普": ["科普", "科學實驗", "科學漫畫", "科學遊戲", "物理", "化學", "天文", "宇宙", "自然觀察", "昆蟲", "生態"],
  "歷史": ["歷史", "三國", "戰國", "朝代", "台灣史", "臺灣史", "世界史", "古文明"],
  "奇幻": ["奇幻", "魔法", "勇者", "精靈", "巫師", "異世界", "魔導"],
  "幽默": ["幽默", "爆笑", "搞笑", "笑話", "逗趣"],
  "運動": ["棒球", "籃球", "足球", "排球", "網球", "羽球", "田徑", "泳隊"],
  "理財": ["理財", "存錢", "財商", "零用錢", "股票", "ETF", "基金", "被動收入"],
  "料理": ["料理", "美食", "烘焙", "甜點", "食譜", "烹飪"],
};

const FICTION_TOPICS = new Set(["武俠", "推理", "奇幻"]);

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
  hasCoverCheck: document.getElementById("hasCoverCheck"),
  yearSinceCheck: document.getElementById("yearSinceCheck"),
  yearBeforeCheck: document.getElementById("yearBeforeCheck"),
  smartBanner: document.getElementById("smartBanner"),
  homeShelves: document.getElementById("homeShelves"),
  recommendedShelf: document.getElementById("recommendedShelf"),
  latestShelf: document.getElementById("latestShelf"),
  moreRecommendedBtn: document.getElementById("moreRecommendedBtn"),
  moreLatestBtn: document.getElementById("moreLatestBtn"),
  dailyPicks: document.getElementById("dailyPicks"),
  pickTabs: document.getElementById("pickTabs"),
  pickGrid: document.getElementById("pickGrid"),
  results: document.getElementById("results"),
  resultCount: document.getElementById("resultCount"),
  bookGrid: document.getElementById("bookGrid"),
  topPager: document.getElementById("topPager"),
  bottomPager: document.getElementById("bottomPager"),
  modal: document.getElementById("detailModal"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  modalBadges: document.getElementById("modalBadges"),
  modalCoverWrap: document.getElementById("modalCoverWrap"),
  modalTitle: document.getElementById("modalTitle"),
  modalMeta: document.getElementById("modalMeta"),
  modalSummaryWrap: document.getElementById("modalSummaryWrap"),
  modalSummary: document.getElementById("modalSummary"),
  modalEnrichHint: document.getElementById("modalEnrichHint"),
  modalKeywordsWrap: document.getElementById("modalKeywordsWrap"),
  modalLinks: document.getElementById("modalLinks"),
};

const COVER_THEMES = {
  "漫畫書": ["#ea580c", "#9a3412"],
  "兒童讀物": ["#059669", "#065f46"],
  "小說": ["#4f46e5", "#312e81"],
  "文學": ["#7c3aed", "#4c1d95"],
  "自然科普": ["#0284c7", "#075985"],
  "人文史地": ["#b45309", "#78350f"],
  "心理勵志": ["#db2777", "#831843"],
  "社會科學": ["#0f766e", "#134e4a"],
  "藝術": ["#c026d3", "#701a75"],
  "商業理財": ["#1d4ed8", "#1e3a8a"],
  "生活風格": ["#65a30d", "#3f6212"],
};

function escHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Bump when the shape of /api/books items changes, so 15-day edge-cached responses are not reused
const API_VERSION = "9";

const AGE_LABELS = {
  "0-3": "3 歲以下",
  "0-6": "6 歲以下",
  "6-8": "國小低年級（6–8 歲）",
  "8-10": "國小中年級（8–10 歲）",
  "10-12": "國小高年級（10–12 歲）",
  "6-12": "國小全部（6–12 歲）",
  "12-15": "國中（12–15 歲）",
  "15-18": "高中（15–18 歲）",
  "12-18": "國高中全部（12–18 歲）",
  "成人(一般)": "成人（一般）",
  "成人(學術)": "成人（學術）",
};

// NCL's coarse groups shown as explicit ages (same ranges as NCL_AGE_GROUPS in functions/api/books.js)
const NCL_AGE_LABELS = {
  "嬰幼兒(0-3歲)": "3 歲以下",
  "幼兒(3-6歲)": "3–6 歲",
  "兒童(6-12歲)": "6–12 歲",
  "青少年": "12 歲以上",
};

// Words that mean different ages to different people: never turned into an age filter
const VAGUE_AGE_WORDS = /小朋友|小孩子?|孩子|孩童|兒童(?!讀物)|兒少|嬰幼兒|幼兒(?!園)|寶寶|青少年/g;

// "8歲", "6歲以下", "10到12歲" → the narrowest age filter that covers it. val is "" when the range is
// wider than every filter (e.g. "3-12歲"); null when the text has no usable age.
const AGE_FILTERS = ["0-3", "6-8", "8-10", "10-12", "12-15", "15-18", "0-6", "6-12", "12-18"];

function parseExplicitAge(text) {
  const covering = (lo, hi) => AGE_FILTERS.find((v) => {
    const [a, b] = v.split("-").map(Number);
    return a <= lo && b >= hi;
  });
  const range = text.match(/(\d{1,2})\s*歲?\s*(?:[-–~～至到])\s*(\d{1,2})\s*歲/);
  if (range) return { val: covering(Number(range[1]), Number(range[2])) || "", match: range[0] };
  const below = text.match(/(\d{1,2})\s*歲\s*以下/);
  if (below) return { val: covering(0, Number(below[1])) || "", match: below[0] };
  const single = text.match(/(\d{1,2})\s*歲(?!\s*以上)/);
  if (!single) return null;
  const n = Number(single[1]);
  const val = covering(n, n + 1);
  return val ? { val, match: single[0] } : null;
}

// Next wider age filter to offer when results are scarce ("" = no age limit)
const AGE_RELAX = { "6-8": "6-12", "8-10": "6-12", "10-12": "6-12", "6-12": "" };

const AGE_SOURCES = { moc: "文化部", ai: "AI 推估", web: "上網查證" };
const AGE_CONFIDENCES = { high: "高", medium: "中" };

// Checked age range, or null when it is unknown / low-confidence and age_group should be shown instead
function getCheckedAge(book) {
  if (!AGE_CONFIDENCES[book.age_confidence] || book.age_min == null || book.age_max == null) return null;
  let range = `${book.age_min}–${book.age_max} 歲`;
  if (book.age_max >= 18) range = `${book.age_min} 歲以上`;
  else if (book.age_min === 0) range = `${book.age_max} 歲以下`;
  return { range, source: AGE_SOURCES[book.age_source] || "" };
}

function buildAgeBadge(book) {
  const checked = getCheckedAge(book);
  if (checked) {
    const cls = book.age_min < 12 ? "badge-age-kid" : "badge-age-teen";
    return `<span class="badge ${cls}">適讀 ${escHtml(checked.range)}・${escHtml(checked.source)}</span>`;
  }
  if (!book.age_group) return "";
  const nclAge = NCL_AGE_LABELS[book.age_group];
  const label = nclAge ? `適讀 ${nclAge}・國圖` : book.age_group;
  return `<span class="badge ${getAgeBadgeClass(book.age_group)}">${escHtml(label)}</span>`;
}

function buildAgeMeta(book) {
  const checked = getCheckedAge(book);
  const rows = [];
  if (checked) {
    const note = book.age_source === "ai"
      ? `AI 依書目資料推估，可信度${AGE_CONFIDENCES[book.age_confidence]}`
      : book.age_source === "moc" ? "文化部評審建議" : checked.source;
    rows.push(`<div><strong>適讀年齡：</strong>${escHtml(checked.range)}（${escHtml(note)}）</div>`);
  }
  if (book.age_group) rows.push(`<div><strong>國圖適讀對象：</strong>${escHtml(NCL_AGE_LABELS[book.age_group] || book.age_group)}</div>`);
  return rows.join("");
}

function getAgeBadgeClass(age) {
  if (!age) return "badge-age-adult";
  if (age.includes("嬰幼兒") || age.includes("幼兒") || age.includes("兒童")) return "badge-age-kid";
  if (age.includes("青少年")) return "badge-age-teen";
  return "badge-age-adult";
}

function getCoverColors(book) {
  if (COVER_THEMES[book.category]) return COVER_THEMES[book.category];
  const palettes = Object.values(COVER_THEMES);
  let hash = 0;
  const s = book.isbn || book.title || "";
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return palettes[hash % palettes.length];
}

function buildCoverHtml(book) {
  const [c1, c2] = getCoverColors(book);
  const virtualHtml = `
    <div class="virtual-cover" style="--vc-a:${c1};--vc-b:${c2}">
      <div class="vc-cat">${escHtml(book.category || book.subject || "圖書")}</div>
      <div class="vc-title">${escHtml(book.title)}</div>
      <div class="vc-pub">${escHtml(book.publisher || "")}</div>
    </div>
  `;
  if (book.cover_url) {
    return `
      <div class="book-cover" data-isbn="${escHtml(book.isbn)}">
        <img src="${escHtml(book.cover_url)}" alt="${escHtml(book.title)}" loading="lazy" referrerpolicy="no-referrer" />
      </div>
    `;
  }
  return `<div class="book-cover" data-isbn="${escHtml(book.isbn)}">${virtualHtml}</div>`;
}

function attachCoverFallback(container, book) {
  const img = container.querySelector(".book-cover img");
  if (!img) return;
  img.addEventListener("error", () => {
    const [c1, c2] = getCoverColors(book);
    img.parentElement.innerHTML = `
      <div class="virtual-cover" style="--vc-a:${c1};--vc-b:${c2}">
        <div class="vc-cat">${escHtml(book.category || book.subject || "圖書")}</div>
        <div class="vc-title">${escHtml(book.title)}</div>
        <div class="vc-pub">${escHtml(book.publisher || "")}</div>
      </div>
    `;
  });
}

function externalLinks(isbn, title, publisher) {
  const isRealIsbn = /^(?:97[89]\d{10}|\d{9}[\dX])$/i.test(isbn || "");
  const q = encodeURIComponent(isRealIsbn ? isbn : title);
  const googleQ = encodeURIComponent([title || "", publisher || ""].filter(Boolean).join(" "));
  return {
    books: `https://search.books.com.tw/search/query/key/${q}/cat/all`,
    nbinet: `https://nbinet.primo.exlibrisgroup.com/nde/search?query=any,contains,${q}&vid=886NCL_NBINET:NBINET&lang=zh-tw`,
    tpml: isRealIsbn
      ? `https://book.tpml.edu.tw/search?searchField=ISBN&searchInput=${encodeURIComponent(isbn)}`
      : `https://book.tpml.edu.tw/search?searchField=FullText&searchInput=${encodeURIComponent(title)}`,
    google: `https://www.google.com/search?q=${googleQ}`,
  };
}

function syncControlsFromState() {
  els.qInput.value = state.rawQuery || state.q;
  els.ageSelect.value = state.age;
  els.categorySelect.value = state.category;
  els.mediaSelect.value = state.media_type;
  els.yearSelect.value = state.year;
  els.sortSelect.value = state.sort;
  els.safeCheck.checked = state.safe;
  els.hideExamCheck.checked = state.hide_exam;
  els.mocOnlyCheck.checked = state.moc_only;
  els.hasCoverCheck.checked = state.has_cover;
  els.yearSinceCheck.checked = Boolean(state.year && state.year_from && !state.year_to);
  els.yearBeforeCheck.checked = Boolean(state.year && state.year_to && !state.year_from);

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    const isActive = btn.dataset.preset === state.activePreset;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
  document.querySelectorAll(".topic-chip").forEach((btn) => {
    const isActive = btn.dataset.topic === state.topicKey;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

function parseNaturalQuery(raw) {
  let text = (raw || "").trim();
  const parsed = { age: "", category: "", media_type: "", year: "", year_from: "", year_to: "", topicKey: "", topicTerms: "", remainingQ: text, notes: [] };
  if (!text || /^[0-9Xx\-]{10,17}$/.test(text)) return parsed;

  // 0. Detect year / year range (e.g. 2024-2026, 2025之後, 2025以前, 2025年, 2025)
  const rangeMatch = text.match(/(20\d{2})\s*年?\s*(?:[-~～至到])\s*(20\d{2})\s*年?/);
  if (rangeMatch) {
    parsed.year_from = rangeMatch[1];
    parsed.year_to = rangeMatch[2];
    parsed.notes.push(`年份「${rangeMatch[1]}–${rangeMatch[2]} 年」`);
    text = text.replace(rangeMatch[0], " ");
  } else {
    const afterMatch = text.match(/(20\d{2})\s*年?\s*(?:之後|以後|起|以上)/);
    const beforeMatch = text.match(/(20\d{2})\s*年?\s*(?:之前|以前|以下)/);
    const singleMatch = text.match(/(?:^|[^\d])(20[1-2]\d)\s*年?(?:$|[^\d])/);
    if (afterMatch) {
      parsed.year_from = afterMatch[1];
      parsed.notes.push(`年份「${afterMatch[1]} 年以後」`);
      text = text.replace(afterMatch[0], " ");
    } else if (beforeMatch) {
      parsed.year_to = beforeMatch[1];
      parsed.notes.push(`年份「${beforeMatch[1]} 年以前」`);
      text = text.replace(beforeMatch[0], " ");
    } else if (singleMatch) {
      parsed.year = singleMatch[1];
      parsed.notes.push(`年份「${singleMatch[1]} 年」`);
      text = text.replace(new RegExp(singleMatch[1] + "\\s*年?"), " ");
    }
  }

  // 1. Detect age intent
  const ageRules = [
    { re: /(幼兒園|幼稚園|學齡前)/g, val: "0-6" },
    { re: /(國小|小學)?低年級/g, val: "6-8" },
    { re: /(國小|小學)?中年級/g, val: "8-10" },
    { re: /(國小|小學)?高年級/g, val: "10-12" },
    { re: /(國小生|小學生|國小|小學)/g, val: "6-12" },
    { re: /(國中生|國中)/g, val: "12-15" },
    { re: /(高中生|高中)/g, val: "15-18" },
    { re: /(中學生|中學)/g, val: "12-18" },
    { re: /(大人看|大人|成人)/g, val: "成人(一般)" },
  ];
  const explicit = parseExplicitAge(text);
  if (explicit) {
    parsed.age = explicit.val;
    parsed.anyAge = !explicit.val; // clear an age chosen earlier
    parsed.notes.push(explicit.val ? `年齡「${AGE_LABELS[explicit.val]}」` : `「${explicit.match}」範圍較廣，未限制年齡`);
    text = text.replace(explicit.match, " ");
  }
  for (const r of ageRules) {
    if (parsed.age) break;
    if (r.re.test(text)) {
      parsed.age = r.val;
      parsed.notes.push(`年齡「${AGE_LABELS[r.val]}」`);
      text = text.replace(r.re, " ");
      break;
    }
  }

  const vague = text.match(VAGUE_AGE_WORDS);
  if (vague) {
    text = text.replace(VAGUE_AGE_WORDS, " ");
    if (!parsed.age) parsed.notes.push(`「${vague[0]}」沒有明確歲數，請用「適讀年齡層」選擇`);
  }

  // 2. Detect category intent
  const catRules = [
    { re: /(漫畫書|漫畫)/g, val: "漫畫書", label: "漫畫書" },
    { re: /(繪本|圖畫書|童書|兒童讀物|橋梁書|橋樑書)/g, val: "兒童讀物", label: "兒童讀物" },
    { re: /(輕小說|小說)/g, val: "小說", label: "小說" },
    { re: /(心理勵志|勵志)/g, val: "心理勵志", label: "心理勵志" },
    { re: /(商業理財)/g, val: "商業理財", label: "商業理財" },
    { re: /(人文史地)/g, val: "人文史地", label: "人文史地" },
  ];
  for (const r of catRules) {
    if (r.re.test(text)) {
      parsed.category = r.val;
      parsed.notes.push(`分類「${r.label}」`);
      text = text.replace(r.re, " ");
      break;
    }
  }

  // 3. Detect media type
  if (/電子書/.test(text)) {
    parsed.media_type = "數位平台電子書";
    parsed.notes.push("電子書");
    text = text.replace(/電子書/g, " ");
  } else if (/實體書/.test(text)) {
    parsed.media_type = "圖書";
    parsed.notes.push("實體書");
    text = text.replace(/實體書/g, " ");
  }

  // 4. Strip conversational filler words
  text = text.replace(/(適合|可以看的|可以看|給|想找|想要|推薦|好看的|有趣的|的書|書籍|讀物|看|的|跟|和|與)/g, " ").trim();

  // 5. Match topic synonym groups
  for (const [key, syns] of Object.entries(TOPIC_SYNONYMS)) {
    const hit = syns.find((s) => text.includes(s));
    if (hit) {
      parsed.topicKey = key;
      parsed.topicTerms = syns.join(",");
      parsed.notes.push(`主題「${key}」(自動涵蓋 ${syns.slice(0, 4).join("／")}…)`);
      text = text.replace(new RegExp(hit, "g"), " ").trim();
      break;
    }
  }

  parsed.remainingQ = text.replace(/\s+/g, " ").trim();
  if (parsed.remainingQ && parsed.notes.length > 0) {
    parsed.notes.push(`關鍵字「${parsed.remainingQ}」`);
  }
  return parsed;
}

function renderSmartBanner(total) {
  const parts = [];
  if (state.parsedSummary.length > 0) {
    parts.push(`<span>🔍 已智慧解析：<strong>${state.parsedSummary.join(" ＋ ")}</strong></span>`);
  } else if (state.topicKey) {
    const syns = TOPIC_SYNONYMS[state.topicKey] || [];
    parts.push(`<span>🏷️ 主題標籤：<strong>${escHtml(state.topicKey)}</strong>（自動比對 ${syns.slice(0, 5).join("、")}…）</span>`);
  }

  // Offer 1-click age relaxation when kid results are scarce
  let relaxBtn = "";
  const relaxTo = AGE_RELAX[state.age];
  if (total < 8 && relaxTo !== undefined) {
    relaxBtn = `<button class="smart-relax-btn" id="relaxAgeBtn">放寬為「${AGE_LABELS[relaxTo] || "不限年齡"}」看看 →</button>`;
  }

  if (!parts.length && !relaxBtn) {
    els.smartBanner.hidden = true;
    return;
  }

  els.smartBanner.hidden = false;
  els.smartBanner.innerHTML = parts.join("") + relaxBtn;

  const rb = document.getElementById("relaxAgeBtn");
  if (rb) {
    rb.addEventListener("click", () => {
      state.age = relaxTo;
      state.parsedSummary = relaxTo
        ? state.parsedSummary.map((n) => (n.startsWith("年齡") ? `年齡「${AGE_LABELS[relaxTo]}」` : n))
        : state.parsedSummary.filter((n) => !n.startsWith("年齡"));
      state.page = 1;
      syncControlsFromState();
      loadBooks();
    });
  }
}

function applyPreset(name) {
  state.page = 1;
  state.q = "";
  state.rawQuery = "";
  state.topicKey = "";
  state.topicTerms = "";
  state.parsedSummary = [];
  state.age = "";
  state.category = "";
  state.media_type = "";
  state.year = "";
  state.year_from = "";
  state.year_to = "";
  state.sort = "moc_first";
  state.safe = true;
  state.hide_exam = true;
  state.moc_only = false;
  state.moc_star = false;
  state.has_cover = false;
  state.award = "";
  state.activePreset = name === "reset" ? "" : name;

  if (name === "moc_all") {
    state.moc_only = true;
    state.sort = "moc_first";
  } else if (name === "moc_star") {
    state.moc_only = true;
    state.moc_star = true;
    state.sort = "moc_first";
  } else if (name === "openbook_all") {
    state.award = "Openbook";
    state.sort = "date_desc";
  } else if (name === "latest_print") {
    state.media_type = "圖書";
    state.sort = "date_desc";
  }

  syncControlsFromState();
  loadBooks(true);
}

async function loadStats() {
  try {
    const res = await fetch("/api/stats");
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    const totalStr = Number(data.total_books || 0).toLocaleString("zh-TW");
    const mocStr = Number(data.moc_count || 0).toLocaleString("zh-TW");
    els.statsPill.textContent = `收錄 ${totalStr} 本台灣圖書｜含 ${mocStr} 本文化部評選好書`;

    const catFrag = document.createDocumentFragment();
    (data.categories || []).forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.name;
      opt.textContent = `${c.name} (${Number(c.count).toLocaleString("zh-TW")})`;
      catFrag.appendChild(opt);
    });
    els.categorySelect.appendChild(catFrag);

    const yearFrag = document.createDocumentFragment();
    (data.years || []).forEach((y) => {
      const opt = document.createElement("option");
      opt.value = String(y.year);
      opt.textContent = `${y.year} 年 (${Number(y.count).toLocaleString("zh-TW")})`;
      yearFrag.appendChild(opt);
    });
    els.yearSelect.appendChild(yearFrag);
  } catch {
    els.statsPill.textContent = "無法載入統計資料";
  }
}

function renderPager(container, page, totalPages, hasNext) {
  const canNext = typeof hasNext === "boolean" ? hasNext : (totalPages ? page < totalPages : false);
  if (page <= 1 && !canNext) {
    container.innerHTML = "";
    return;
  }
  const pageLabel = totalPages
    ? `第 ${page} / ${totalPages.toLocaleString("zh-TW")} 頁`
    : `第 ${page} 頁`;
  container.innerHTML = `
    <button class="page-btn" data-dir="prev" ${page <= 1 ? "disabled" : ""}>← 上一頁</button>
    <span class="page-info">${pageLabel}</span>
    <button class="page-btn" data-dir="next" ${!canNext ? "disabled" : ""}>下一頁 →</button>
  `;
  container.querySelectorAll(".page-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.page += btn.dataset.dir === "next" ? 1 : -1;
      loadBooks();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });
}

let autoEnrichPaused = false;
let currentRenderToken = 0;

async function enrichBookOnDemand(book, cardEl) {
  if (!book || book.enriched_at || (book.cover_url && book.summary)) return null;
  try {
    const res = await fetch(`/api/enrich?isbn=${encodeURIComponent(book.isbn)}`);
    if (!res.ok) return null;
    const data = await res.json();
    if (data.rate_limited) {
      autoEnrichPaused = true;
      return data;
    }
    book.enriched_at = "done";
    if (data.cover_url && !book.cover_url) {
      book.cover_url = data.cover_url;
      if (cardEl) {
        const cov = cardEl.querySelector(".book-cover");
        if (cov) {
          cov.innerHTML = `<img src="${escHtml(book.cover_url)}" alt="${escHtml(book.title)}" referrerpolicy="no-referrer" />`;
          attachCoverFallback(cardEl, book);
        }
      }
    }
    if (data.summary && !book.summary) {
      book.summary = data.summary;
      if (cardEl && !cardEl.querySelector(".book-summary")) {
        const actions = cardEl.querySelector(".card-actions");
        if (actions) {
          const sumEl = document.createElement("div");
          sumEl.className = "book-summary";
          sumEl.textContent = book.summary;
          cardEl.insertBefore(sumEl, actions);
        }
      }
    }
    return data;
  } catch {
    return null;
  }
}

async function runBackgroundEnrich(queue, renderToken) {
  if (autoEnrichPaused || !queue.length) return;
  const targets = queue.slice(0, 8);
  let idx = 0;
  async function worker() {
    while (idx < targets.length && !autoEnrichPaused && renderToken === currentRenderToken) {
      const { book, card } = targets[idx++];
      await enrichBookOnDemand(book, card);
    }
  }
  await Promise.all([worker(), worker()]);
}

function detectCoverSource(url) {
  if (!url) return "本站虛擬書封";
  if (url.includes("book.moc.gov.tw")) return "文化部中小學生讀物選介";
  if (url.includes("openbook.org.tw")) return "Openbook 閱讀誌";
  if (url.includes("books.google.com") || url.includes("googleusercontent.com")) return "Google Books API";
  if (url.includes("openlibrary.org")) return "Open Library Covers";
  return "外部開放來源";
}

function formatDataSource(src) {
  const map = {
    NCL: "國家圖書館 ISBN 開放資料",
    MOC: "文化部中小學生讀物選介",
    "NCL+MOC": "國家圖書館 ISBN ＋ 文化部讀物選介",
    Openbook: "Openbook 好書獎",
  };
  return map[src] || src || "國家圖書館 ISBN 開放資料";
}

function openModal(book, cardEl) {
  const badges = [];
  if (book.award_tag) badges.push(`<span class="badge badge-award">🏅 ${escHtml(book.award_tag)}</span>`);
  if (book.is_moc_star) badges.push(`<span class="badge badge-moc">⭐ 文化部精選之星 (${escHtml(book.moc_edition)})</span>`);
  else if (book.is_moc) badges.push(`<span class="badge badge-moc">🌟 文化部讀物選介 (${escHtml(book.moc_edition)})</span>`);
  badges.push(buildAgeBadge(book));
  if (book.category) badges.push(`<span class="badge badge-cat">${escHtml(book.category)}</span>`);
  if (book.media_type && book.media_type !== "圖書") badges.push(`<span class="badge badge-ebook">${escHtml(book.media_type)}</span>`);
  els.modalBadges.innerHTML = badges.join("");

  els.modalCoverWrap.innerHTML = buildCoverHtml(book);
  attachCoverFallback(els.modalCoverWrap, book);

  els.modalTitle.textContent = book.title;
  els.modalMeta.innerHTML = `
    <div><strong>作者：</strong>${escHtml(book.author || "—")}</div>
    <div><strong>出版社：</strong>${escHtml(book.publisher || "—")}</div>
    <div><strong>出版年月：</strong>${escHtml(book.pub_date || "—")}</div>
    <div><strong>ISBN：</strong><code>${escHtml(book.isbn)}</code></div>
    <div><strong>定價：</strong>${book.price > 0 ? `NT$${book.price}` : "—"}</div>
    <div><strong>分級／形式：</strong>${escHtml(book.rating)} / ${escHtml(book.media_type)}</div>
    ${buildAgeMeta(book)}
    ${book.moc_ages ? `<div><strong>文化部細分年齡：</strong>${escHtml(book.moc_ages)}</div>` : ""}
    ${book.subject ? `<div><strong>主題類別：</strong>${escHtml(book.subject)}</div>` : ""}
    <div><strong>書目來源：</strong>${escHtml(formatDataSource(book.source))}${book.award_tag ? ` / ${escHtml(book.award_tag)}` : ""}</div>
    <div><strong>封面來源：</strong><span id="modalCoverSource">${escHtml(detectCoverSource(book.cover_url))}</span></div>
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

  const links = externalLinks(book.isbn, book.title, book.publisher);
  els.modalLinks.innerHTML = `
    ${book.external_url ? `<a class="link-btn" href="${escHtml(book.external_url)}" target="_blank" rel="noopener">📰 閱讀評審完整書評</a>` : ""}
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

  els.modalEnrichHint.hidden = true;
  els.modal.showModal();

  // If missing cover or summary and not yet checked, query /api/enrich live
  if (!book.enriched_at && (!book.cover_url || !book.summary)) {
    els.modalEnrichHint.hidden = false;
    els.modalEnrichHint.textContent = "正在嘗試從 Google Books 補抓封面與簡介…";
    enrichBookOnDemand(book, cardEl).then((data) => {
      if (!els.modal.open || els.modalTitle.textContent !== book.title) return;
      if (data && (data.cover_url || data.summary)) {
        els.modalCoverWrap.innerHTML = buildCoverHtml(book);
        attachCoverFallback(els.modalCoverWrap, book);
        const cs = document.getElementById("modalCoverSource");
        if (cs) cs.textContent = detectCoverSource(book.cover_url);
        if (book.summary) {
          els.modalSummaryWrap.hidden = false;
          els.modalSummary.textContent = book.summary;
        }
      }
      if (book.summary) {
        els.modalEnrichHint.hidden = true;
      } else if (book.cover_url) {
        els.modalEnrichHint.textContent = "目前查不到這本書的內容簡介，可點擊下方「博客來查詢」或「全國圖書館」查看介紹。";
      } else {
        els.modalEnrichHint.textContent = "此書暫未收錄於 Google Books／Open Library 開放圖庫（台灣多數實體書封屬書商授權資源），可點擊下方「博客來查詢」或「全國圖書館」查看實體書封與完整書訊。";
      }
    });
  }
}

function isDefaultLanding() {
  return (
    !state.q &&
    !state.rawQuery &&
    !state.topicTerms &&
    !state.age &&
    !state.category &&
    !state.media_type &&
    !state.year &&
    !state.year_from &&
    !state.year_to &&
    !state.moc_only &&
    !state.moc_star &&
    !state.has_cover &&
    !state.award &&
    state.safe &&
    state.hide_exam &&
    state.sort === "moc_first" &&
    state.page === 1
  );
}

function renderShelfRow(container, books, autoEnrich = false) {
  if (!books || !books.length) {
    container.innerHTML = `<span class="shelf-sub">暫無資料</span>`;
    return;
  }
  const frag = document.createDocumentFragment();
  const q = [];
  books.forEach((book) => {
    const el = document.createElement("div");
    el.className = "shelf-card";
    const tag = book.award_tag
      ? `🏅 ${book.award_tag}`
      : book.is_moc_star
      ? "⭐ 文化部精選之星"
      : book.category || book.age_group || "";
    el.innerHTML = `
      ${buildCoverHtml(book)}
      <div class="shelf-card-title">${escHtml(book.title)}</div>
      <div class="shelf-card-meta">${escHtml(tag)} · ${escHtml(book.pub_date || "")}</div>
    `;
    attachCoverFallback(el, book);
    el.addEventListener("click", () => openModal(book, el));
    if (autoEnrich && !book.enriched_at && !book.cover_url) {
      q.push({ book, card: el });
    }
    frag.appendChild(el);
  });
  container.innerHTML = "";
  container.appendChild(frag);
  if (q.length > 0 && !autoEnrichPaused) {
    runBackgroundEnrich(q, currentRenderToken);
  }
}

async function loadHomeShelves() {
  try {
    const [obRes, mocRes, latestRes] = await Promise.all([
      fetch(`/api/books?v=${API_VERSION}&award=Openbook&no_count=1&sort=date_desc&limit=5`).then((r) => r.json()),
      fetch(`/api/books?v=${API_VERSION}&moc_star=1&has_cover=1&no_count=1&sort=date_desc&limit=5`).then((r) => r.json()),
      fetch(`/api/books?v=${API_VERSION}&media_type=%E5%9C%96%E6%9B%B8&safe=1&hide_exam=1&published_only=1&has_cover=1&no_count=1&sort=date_desc&limit=10`).then((r) => r.json()),
    ]);
    if (obRes.error || mocRes.error || latestRes.error) {
      els.homeShelves.hidden = true;
      return;
    }
    const rec = [...(obRes.items || []), ...(mocRes.items || [])];
    renderShelfRow(els.recommendedShelf, rec, false);
    renderShelfRow(els.latestShelf, latestRes.items || [], true);
  } catch {
    els.homeShelves.hidden = true;
  }
}

function buildBookCard(book) {
  const card = document.createElement("article");
  card.className = `book-card${book.is_moc ? " is-moc" : ""}`;
  const links = externalLinks(book.isbn, book.title, book.publisher);

  const badges = [];
  if (book.award_tag) badges.push(`<span class="badge badge-award">🏅 ${escHtml(book.award_tag)}</span>`);
  if (book.is_moc_star) badges.push(`<span class="badge badge-moc">⭐ 精選之星</span>`);
  else if (book.is_moc) badges.push(`<span class="badge badge-moc">🌟 文化部推薦</span>`);
  badges.push(buildAgeBadge(book));
  if (book.category) badges.push(`<span class="badge badge-cat">${escHtml(book.category)}</span>`);
  if (book.media_type && book.media_type !== "圖書") badges.push(`<span class="badge badge-ebook">電子書</span>`);

  card.innerHTML = `
    <div class="card-main">
      ${buildCoverHtml(book)}
      <div class="card-body">
        <div class="badges">${badges.join("")}</div>
        <h3 class="book-title">${escHtml(book.title)}</h3>
        <div class="book-meta">
          <span>${escHtml(book.author || "作者未標示")}</span>
          <span>${escHtml(book.publisher || "—")} · ${escHtml(book.pub_date || "—")}${book.price > 0 ? ` · NT$${book.price}` : ""}</span>
        </div>
      </div>
    </div>
    ${book.summary ? `<div class="book-summary">${escHtml(book.summary)}</div>` : ""}
    <div class="card-actions">
      <a class="link-btn" href="${links.books}" target="_blank" rel="noopener">博客來</a>
      <a class="link-btn" href="${links.nbinet}" target="_blank" rel="noopener">全國圖書館</a>
      <a class="link-btn" href="${links.tpml}" target="_blank" rel="noopener">北市圖</a>
      <a class="link-btn" href="${links.google}" target="_blank" rel="noopener">Google</a>
      <button class="link-btn detail-btn">詳情</button>
    </div>
  `;

  attachCoverFallback(card, book);
  card.querySelector(".book-cover").addEventListener("click", () => openModal(book, card));
  card.querySelector(".book-title").addEventListener("click", () => openModal(book, card));
  card.querySelector(".detail-btn").addEventListener("click", () => openModal(book, card));
  return card;
}

// 「今天看什麼書」: each day shows the next PICKS_PER_DAY books of a pre-shuffled static list
const PICKS_PER_DAY = 6;
let pickAge = "6-9";
try {
  const saved = localStorage.getItem("pickAge");
  if (els.pickTabs.querySelector(`[data-age="${saved}"]`)) pickAge = saved;
} catch {}

async function loadDailyPicks(age) {
  pickAge = age;
  els.pickTabs.querySelectorAll("button").forEach((btn) => {
    const on = btn.dataset.age === age;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", String(on));
  });
  try {
    const res = await fetch(`/picks/${age}.json`);
    if (!res.ok) throw new Error(res.status);
    const books = await res.json();
    if (pickAge !== age) return;
    const day = Math.floor((Date.now() + 8 * 3600 * 1000) / 86400000); // Taiwan date
    const start = day * PICKS_PER_DAY;
    const today = Array.from({ length: Math.min(PICKS_PER_DAY, books.length) }, (_, i) => books[(start + i) % books.length]);
    els.pickGrid.replaceChildren(...today.map(buildBookCard));
  } catch {
    if (pickAge === age) els.pickGrid.innerHTML = `<div class="empty-state">暫時無法載入推薦書單，請稍後再試。</div>`;
  }
}

async function loadBooks(allowAutoRelax = false) {
  const landing = isDefaultLanding();
  els.homeShelves.hidden = !landing;
  els.dailyPicks.hidden = !landing;
  els.results.hidden = landing;
  if (landing) {
    els.smartBanner.hidden = true;
    return;
  }
  els.bookGrid.innerHTML = `<div class="empty-state">正在查詢書庫…</div>`;

  const params = new URLSearchParams({ v: API_VERSION });
  if (state.q) params.set("q", state.q);
  if (state.topicTerms) {
    params.set("topic", state.topicTerms);
    if (FICTION_TOPICS.has(state.topicKey)) {
      params.set("topic_fiction", "1");
    }
  }
  if (state.age) params.set("age", state.age);
  if (state.category) params.set("category", state.category);
  if (state.media_type) params.set("media_type", state.media_type);
  if (state.year_from || state.year_to) {
    if (state.year_from) params.set("year_from", state.year_from);
    if (state.year_to) params.set("year_to", state.year_to);
  } else if (state.year) {
    params.set("year", state.year);
  }
  params.set("sort", state.sort);
  params.set("safe", state.safe ? "1" : "0");
  params.set("hide_exam", state.hide_exam ? "1" : "0");
  if (state.moc_only) params.set("moc_only", "1");
  if (state.moc_star) params.set("moc_star", "1");
  if (state.has_cover) params.set("has_cover", "1");
  if (state.award) params.set("award", state.award);
  params.set("page", String(state.page));
  params.set("limit", String(state.limit));

  try {
    const res = await fetch(`/api/books?${params.toString()}`);
    const data = await res.json();
    if (isDefaultLanding()) return; // reset while this search was still loading
    if (data.error) throw new Error(data.error);

    // If user typed a specific search query and got 0 results due to stale filters, auto-relax and retry once
    const hasRestrictiveFilters = Boolean(
      state.age || state.category || state.media_type || state.year || state.moc_only || state.has_cover || state.topicTerms || state.award
    );
    const itemCount = (data.items || []).length;
    if (allowAutoRelax && itemCount === 0 && state.rawQuery && hasRestrictiveFilters) {
      state.age = "";
      state.category = "";
      state.media_type = "";
      state.year = "";
      state.year_from = "";
      state.year_to = "";
      state.moc_only = false;
      state.moc_star = false;
      state.has_cover = false;
      state.award = "";
      state.topicKey = "";
      state.topicTerms = "";
      state.q = state.rawQuery;
      state.parsedSummary = [`已自動放寬先前篩選條件，於全書庫搜尋「${state.rawQuery}」`];
      syncControlsFromState();
      return loadBooks(false);
    }

    const effectiveCount = data.total !== null && data.total !== undefined ? data.total : (data.has_next ? 99 : itemCount);
    if (data.total !== null && data.total !== undefined) {
      els.resultCount.innerHTML = `共找到 <strong>${Number(data.total).toLocaleString("zh-TW")}</strong> 本符合條件的圖書`;
    } else {
      const shownEnd = (data.page - 1) * data.limit + itemCount;
      els.resultCount.innerHTML = `目前顯示第 <strong>${(data.page - 1) * data.limit + 1}–${shownEnd}</strong> 本（還有更多，請按下一頁瀏覽）`;
    }
    renderSmartBanner(effectiveCount);
    renderPager(els.topPager, data.page, data.total_pages, data.has_next);
    renderPager(els.bottomPager, data.page, data.total_pages, data.has_next);

    if (!data.items || data.items.length === 0) {
      els.bookGrid.innerHTML = `<div class="empty-state">找不到符合條件的書籍，試著放寬篩選條件或換個關鍵字吧！</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    const enrichQueue = [];
    const renderToken = ++currentRenderToken;
    data.items.forEach((book) => {
      const card = buildBookCard(book);
      if (!book.enriched_at && !book.cover_url) {
        enrichQueue.push({ book, card });
      }
      frag.appendChild(card);
    });

    els.bookGrid.innerHTML = "";
    els.bookGrid.appendChild(frag);

    // Automatically enrich up to 8 un-enriched cards on this page in the background
    if (enrichQueue.length > 0 && !autoEnrichPaused) {
      runBackgroundEnrich(enrichQueue, renderToken);
    }
  } catch (err) {
    const msg = String(err.message || err);
    if (/read limit|daily|quota|exceeded/i.test(msg)) {
      els.bookGrid.innerHTML = `<div class="empty-state">今天的搜尋額度已用完，每天<strong>早上 8 點</strong>恢復，請到時候再來。</div>`;
    } else {
      els.bookGrid.innerHTML = `<div class="empty-state">載入失敗：${escHtml(msg)}</div>`;
    }
  }
}

function onSmartSearch() {
  const raw = els.qInput.value.trim();
  state.rawQuery = raw;
  state.activePreset = "";
  state.page = 1;

  const parsed = parseNaturalQuery(raw);
  if (parsed.notes.length > 0) {
    if (parsed.age || parsed.anyAge) state.age = parsed.age;
    if (parsed.category) state.category = parsed.category;
    if (parsed.media_type) state.media_type = parsed.media_type;
    if (parsed.year) {
      state.year = parsed.year;
      state.year_from = "";
      state.year_to = "";
    } else if (parsed.year_from || parsed.year_to) {
      state.year = parsed.year_from || parsed.year_to;
      state.year_from = parsed.year_from;
      state.year_to = parsed.year_to;
    }
    if (parsed.topicKey) {
      state.topicKey = parsed.topicKey;
      state.topicTerms = parsed.topicTerms;
    }
    state.q = parsed.remainingQ;
    state.parsedSummary = parsed.notes;
  } else {
    state.q = raw;
    state.parsedSummary = [];
  }

  syncControlsFromState();
  loadBooks(true);
}

function onFilterChange() {
  state.age = els.ageSelect.value;
  state.category = els.categorySelect.value;
  state.media_type = els.mediaSelect.value;
  state.year = els.yearSelect.value;
  if (state.year && els.yearSinceCheck.checked) {
    state.year_from = state.year;
    state.year_to = "";
  } else if (state.year && els.yearBeforeCheck.checked) {
    state.year_from = "";
    state.year_to = state.year;
  } else {
    state.year_from = "";
    state.year_to = "";
  }
  state.sort = els.sortSelect.value;
  state.safe = els.safeCheck.checked;
  state.hide_exam = els.hideExamCheck.checked;
  state.moc_only = els.mocOnlyCheck.checked;
  state.has_cover = els.hasCoverCheck.checked;
  state.moc_star = false;
  state.activePreset = "";
  state.parsedSummary = [];
  state.page = 1;
  syncControlsFromState();
  loadBooks(false);
}

els.searchBtn.addEventListener("click", onSmartSearch);
els.qInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) onSmartSearch();
});
[els.ageSelect, els.categorySelect, els.mediaSelect, els.yearSelect, els.sortSelect, els.safeCheck, els.hideExamCheck, els.mocOnlyCheck, els.hasCoverCheck].forEach(
  (el) => el.addEventListener("change", onFilterChange)
);
els.yearSinceCheck.addEventListener("change", () => {
  if (els.yearSinceCheck.checked) els.yearBeforeCheck.checked = false;
  if (!els.yearSelect.value && els.yearSinceCheck.checked) els.yearSelect.value = "2024";
  onFilterChange();
});
els.yearBeforeCheck.addEventListener("change", () => {
  if (els.yearBeforeCheck.checked) els.yearSinceCheck.checked = false;
  if (!els.yearSelect.value && els.yearBeforeCheck.checked) els.yearSelect.value = "2024";
  onFilterChange();
});

document.querySelectorAll(".topic-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.topic;
    if (state.topicKey === key) {
      state.topicKey = "";
      state.topicTerms = "";
    } else {
      state.topicKey = key;
      state.topicTerms = (TOPIC_SYNONYMS[key] || [key]).join(",");
    }
    state.parsedSummary = [];
    state.page = 1;
    syncControlsFromState();
    loadBooks();
  });
});

document.querySelectorAll(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
});

els.closeModalBtn.addEventListener("click", () => els.modal.close());
els.modal.addEventListener("click", (e) => {
  if (e.target === els.modal) els.modal.close();
});

if (els.moreRecommendedBtn) {
  els.moreRecommendedBtn.addEventListener("click", () => applyPreset("openbook_all"));
}
if (els.moreLatestBtn) {
  els.moreLatestBtn.addEventListener("click", () => {
    applyPreset("reset");
    state.media_type = "圖書";
    state.has_cover = true;
    state.sort = "date_desc";
    syncControlsFromState();
    loadBooks(false);
  });
}

els.pickTabs.addEventListener("click", (e) => {
  const age = e.target.dataset.age;
  if (!age) return;
  try {
    localStorage.setItem("pickAge", age);
  } catch {}
  loadDailyPicks(age);
});

// Init
syncControlsFromState();
loadStats();
loadHomeShelves();
loadDailyPicks(pickAge);
loadBooks();
