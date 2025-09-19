// popup.js
const SHELF_NAME = "read";

/* ---------------- Elements: Tabs ---------------- */
const tabMineBtn = document.getElementById("tabMine");
const tabGiftBtn = document.getElementById("tabGift");
const tabMineView = document.getElementById("tabMineView");
const tabGiftView = document.getElementById("tabGiftView");
const MY_SHELF_TTL_MS = 15 * 60 * 1000;   // 15 min cache for your own shelves
const FRIEND_TTL_MS = 5 * 60 * 1000;   // 5 min cache for friends

/* ---------------- Elements: Your books ---------------- */
const userIdInput = document.getElementById("userId");
const fetchBtn = document.getElementById("fetchBtn");
const prog = document.getElementById("prog");
const statusEl = document.getElementById("status");
const welcomeEl = document.getElementById("welcome");
const resultsEl = document.getElementById("results");
const bookListEl = document.getElementById("bookList");
const detectedHint = document.getElementById("detectedHint");

/* ---------------- Elements: Gift a book ---------------- */
const giftFindBtn = document.getElementById("giftFindBtn");
const giftProg = document.getElementById("giftProg");
const giftStatus = document.getElementById("giftStatus");
const giftResults = document.getElementById("giftResults");
const giftMatchesSec = document.getElementById("giftMatchesSec");
const giftMatchesWrap = document.getElementById("giftMatchesWrap");
const giftAllSec = document.getElementById("giftAllSec");
const giftAllToRead = document.getElementById("giftAllToRead");
const giftContext = document.getElementById("giftContext");
const toggleAllBtn = document.getElementById("toggleAllBtn");

function showDetectedHint(suggested) {
  const hintEl = document.getElementById("detectedHint");
  const linkEl = document.getElementById("detectedHintLink");
  const input = document.getElementById("userId");

  if (!hintEl || !linkEl || !input || input.value) return;

  linkEl.textContent = `Use ${suggested}`;
  hintEl.style.display = "block";

  linkEl.onclick = () => {
    input.value = suggested;

    // Persist for later
    const parsed = parseIdName(suggested);
    const first = firstNameCap(parsed.name);
    chrome.storage.sync.set({ lastUserId: parsed.id, lastUserName: first || "" });
    // Optional: auto-fetch
    // fetchBtn.click();
  };
}



/* ---------------- Init ---------------- */
document.addEventListener("DOMContentLoaded", async () => {
  try {
    // 1) Restore saved ID if we have it
    const { lastUserId, lastUserName } = await chrome.storage.sync.get(["lastUserId", "lastUserName"]);
    const userInput = document.getElementById("userId");
    if (lastUserId) {
      userInput.value = lastUserName ? `${lastUserId}-${lastUserName}` : `${lastUserId}`;
    }

    // 2) Gift tab context/setup (existing logic)
    const url = await getActiveTabUrl();
    const isOnGoodreads = isGoodreads(url);
    const friend = parseGoodreadsIdNameFromUrl(url);

    // Gift CTA visible if on Goodreads
    const syncIds = await chrome.storage.sync.get(["lastUserId"]);
    const myId = String(syncIds.lastUserId || "");
    if (friend?.id && friend.id !== myId) {
      giftFindBtn.style.display = "inline-block";
    } else {
      giftFindBtn.style.display = "none";
    }

    // Hide intro if a profile is detected
    const giftIntro = document.getElementById("giftIntro");
    if (giftIntro) giftIntro.style.display = friend?.id ? "none" : "block";

    if (isOnGoodreads) {
      const syncIds = await chrome.storage.sync.get(["lastUserId"]);
      const myId = String(syncIds.lastUserId || "");
      if (friend?.id && friend.id !== myId) {
        const first = firstNameCap(friend.name);
        giftContext.textContent = `Books for ${first || "Unknown"} (ID ${friend.id}).`;
      } else if (friend?.id && friend.id === myId) {
        giftContext.textContent = "This is your own profile, dummy 🤦 Go make some friends!";
        giftFindBtn.style.display = "none";
      }
    } else {
      giftContext.textContent = "";
    }

    // 3) If we don't have a saved ID and we're on Goodreads, ask the content script for it
    if (!lastUserId && isOnGoodreads) {
      const tab = await new Promise((resolve) =>
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs?.[0]))
      );
      if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, { type: "getLoggedInUser" }, (resp) => {
          if (chrome.runtime.lastError) {
            // content script may not be on non-goodreads pages; ignore
            return;
          }
          if (resp && resp.ok) {
            const suggested = `${resp.userId}-${resp.userName || ""}`;
            showDetectedHint(suggested);
          }
        });
      }
    }

    await refreshUI();
  } catch (e) {
    console.error(e);
  }
});

/* ---------------- Tabs ---------------- */
tabMineBtn.addEventListener("click", () => setTab("mine"));
tabGiftBtn.addEventListener("click", () => setTab("gift"));
function setTab(which) {
  const mine = which === "mine";
  tabMineBtn.classList.toggle("active", mine);
  tabGiftBtn.classList.toggle("active", !mine);
  tabMineView.classList.toggle("active", mine);
  tabGiftView.classList.toggle("active", !mine);
}

/* ---------------- Your books: input persistence ---------------- */
userIdInput.addEventListener("input", async () => {
  const parsed = parseIdName(userIdInput.value.trim());
  if (parsed.id) {
    const first = firstNameCap(parsed.name);
    await chrome.storage.sync.set({ lastUserId: parsed.id, lastUserName: first || "" });
    await refreshUI();
  }
});

/* ---------------- Your books: load read shelf ---------------- */
fetchBtn.addEventListener("click", async () => {
  clearStatus(statusEl);
  const parsed = parseIdName(userIdInput.value.trim());
  if (!parsed.id) {
    setStatus(statusEl, "Please enter in the format: 1234567-yourname (numeric ID required).", "err");
    return;
  }
  const first = firstNameCap(parsed.name);
  await chrome.storage.sync.set({ lastUserId: parsed.id, lastUserName: first || "" });

  try {
    showLoader(prog, statusEl, "Loading books from your shelf…");
    const { items } = await fetchShelfRssWithErrors(parsed.id, SHELF_NAME);
    setStatus(statusEl, `Saved ${items.length} book(s) under "${SHELF_NAME}".`, "ok");
    const hint = document.getElementById("detectedHint");
    if (hint) hint.style.display = "none";

    await refreshUI();

    // After successful save, ensure tabs show and switch to "Your books"
    const tabsBarNow = document.getElementById("tabsBar");
    if (tabsBarNow) tabsBarNow.style.display = "flex";
    setTab("mine");
  } catch (e) {
    console.error(e);
    setStatus(statusEl, friendlyMessage(e), "err", true);
  } finally {
    hideLoader(prog);
  }
});

/* ---------------- Gift a book: find matches ---------------- */
giftFindBtn.addEventListener("click", async () => {
  clearStatus(giftStatus);

  // Must have my read shelf first
  const myShelves = (await chrome.storage.local.get(["grShelves"])).grShelves || {};
  const myRead = myShelves?.[SHELF_NAME]?.books || [];
  if (myRead.length === 0) {
    setStatus(giftStatus, 'Please load your read shelf first in "Your books".', "err");
    return;
  }

  // Need a friend's profile/shelf URL to extract their ID
  const url = await getActiveTabUrl();
  if (!isGoodreads(url)) {
    setStatus(giftStatus, "Open Goodreads to use this.", "err");
    return;
  }
  const friend = parseGoodreadsIdNameFromUrl(url);
  if (!friend?.id) {
    setStatus(giftStatus, "Open a Goodreads profile or shelf page to pick a person.", "err");
    return;
  }
  const friendFirst = firstNameCap(friend.name);

  try {
    showLoader(giftProg, giftStatus, "Loading books from their shelf…");
    let theirToRead = await getCachedToRead(friend.id);
    if (theirToRead && Array.isArray(theirToRead)) {
      // Use cached data; no need to keep the loader on
      clearStatus(giftStatus);
      hideLoader(giftProg);
    } else {
      const res = await fetchShelfRssWithErrors(friend.id, "to-read");
      theirToRead = res.items || [];
      await setCachedToRead(friend.id, theirToRead);
    }

    // My recency map (index 0 = most recent if RSS sorts that way)
    const myOrder = new Map();
    const myKeys = new Set();
    myRead.forEach((b, idx) => {
      const k = makeKey(b);
      if (!myOrder.has(k)) myOrder.set(k, idx);
      myKeys.add(k);
    });

    // Intersection & sort by my recency
    const matches = [];
    for (const b of theirToRead) {
      const k = makeKey(b);
      if (myKeys.has(k)) matches.push({ ...b, _idx: myOrder.get(k) ?? Number.MAX_SAFE_INTEGER });
    }
    matches.sort((a, b) => a._idx - b._idx);

    // ---------- Render: single card for matches ----------
    giftMatchesWrap.innerHTML = "";
    giftAllToRead.innerHTML = "";
    giftMatchesSec.classList.add("hide");
    giftAllSec.classList.add("hide");

    if (matches.length > 0) {
      const card = document.createElement("div");
      card.className = "card";

      const header = document.createElement("div");
      header.className = "card-header";
      header.textContent = `Overlap with ${friendFirst || "their"}’s to-read`;
      card.appendChild(header);

      const list = document.createElement("ol");
      list.className = "list-reset";

      for (const m of matches) {
        const li = document.createElement("li");
        const strong = document.createElement("strong");
        strong.textContent = m.title?.trim() || "(Untitled)";
        li.appendChild(strong);
        if (m.author?.trim()) li.appendChild(document.createTextNode(` by ${m.author.trim()}`));
        list.appendChild(li);
      }

      card.appendChild(list);
      giftMatchesWrap.appendChild(card);
      giftMatchesSec.classList.remove("hide");
      clearStatus(giftStatus); // remove "Loading..." copy
    } else {
      setStatus(giftStatus, `No overlaps found with ${friendFirst || "this user"} yet.`, "muted");
    }

    // ---------- Build full to-read (collapsed behind link) ----------
    for (const t of theirToRead) {
      const li = document.createElement("li");
      const strong = document.createElement("strong");
      strong.textContent = t.title?.trim() || "(Untitled)";
      li.appendChild(strong);
      if (t.author?.trim()) li.appendChild(document.createTextNode(` by ${t.author.trim()}`));
      giftAllToRead.appendChild(li);
    }

    // Toggle link shows the count
    toggleAllBtn.style.display = "inline";
    toggleAllBtn.textContent = `Show all to-read (${theirToRead.length})`;
    toggleAllBtn.onclick = () => {
      const hidden = giftAllSec.classList.contains("hide");
      if (hidden) {
        giftAllSec.classList.remove("hide");
        toggleAllBtn.textContent = "Hide full to-read";
      } else {
        giftAllSec.classList.add("hide");
        toggleAllBtn.textContent = `Show all to-read (${theirToRead.length})`;
      }
    };

    giftResults.style.display = "block";
  } catch (e) {
    console.error(e);
    setStatus(giftStatus, friendlyMessage(e), "err", true);
  } finally {
    hideLoader(giftProg);
  }
});

/* ---------------- UI: render my data ---------------- */
async function refreshUI() {
  const { grShelves = {} } = await chrome.storage.local.get(["grShelves"]);
  const shelf = grShelves?.[SHELF_NAME];
  const count = shelf?.count || 0;

  // Tabs visibility; do NOT force tab when books exist
  const tabsBar = document.getElementById("tabsBar");
  const url = await getActiveTabUrl();
  const friend = parseGoodreadsIdNameFromUrl(url);
  const { lastUserId } = await chrome.storage.sync.get(["lastUserId"]);

  if (count > 0) {
    const hint = document.getElementById("detectedHint");
    if (hint) hint.style.display = "none";
    if (tabsBar) tabsBar.style.display = "flex";
    // If I'm on a friend's profile, default to Gift tab
    if (friend?.id && friend.id !== String(lastUserId || "")) {
      setTab("gift");
    } else {
      setTab("mine");
    }
  } else {
    if (tabsBar) tabsBar.style.display = "none";
    setTab("mine");
  }

  // Greeting
  const { lastUserName } = await chrome.storage.sync.get(["lastUserName"]);
  let name = (lastUserName || "").trim();
  if (name) name = firstNameCap(name);
  else {
    const fromInput = parseIdName(userIdInput.value.trim());
    name = firstNameCap(fromInput.name) || "reader";
  }

  // Welcome card
  if (count > 0) {
    const updated = shelf?.updatedAt ? formatPrettyDate(new Date(shelf.updatedAt)) : "unknown";
    welcomeEl.className = "welcome-box";
    welcomeEl.innerHTML = "";

    const msg = document.createElement("div");
    msg.className = "welcome-text";
    msg.textContent = `Hi ${name}. You have read ${count} book${count === 1 ? "" : "s"}.`;

    const meta = document.createElement("div");
    meta.className = "welcome-meta";
    meta.textContent = `Last saved on ${updated}.`;

    const btn = document.createElement("button");
    btn.className = "view-btn";
    btn.textContent = "View them";
    btn.addEventListener("click", (e) => { e.preventDefault(); showBooks(); });

    welcomeEl.appendChild(msg);
    welcomeEl.appendChild(meta);
    welcomeEl.appendChild(btn);
  } else {
    welcomeEl.className = "";
    welcomeEl.textContent = "";
    resultsEl.style.display = "none";
  }
}

async function showBooks() {
  const { grShelves = {} } = await chrome.storage.local.get(["grShelves"]);
  const shelf = grShelves?.[SHELF_NAME];

  if (!shelf || !Array.isArray(shelf.books) || shelf.count === 0) {
    setStatus(statusEl, `No local data found for "${SHELF_NAME}". Try loading first.`, "muted");
    resultsEl.style.display = "none";
    return;
  }

  bookListEl.innerHTML = "";
  for (const b of shelf.books) {
    const li = document.createElement("li");
    const strong = document.createElement("strong");
    strong.textContent = (b.title || "(Untitled)").trim();
    li.appendChild(strong);
    if (b.author?.trim()) li.appendChild(document.createTextNode(` by ${b.author.trim()}`));
    bookListEl.appendChild(li);
  }

  resultsEl.style.display = "block";
  clearStatus(statusEl);
}

/* ---------------- Loaders & status helpers ---------------- */
function showLoader(progressEl, statusTarget, msg) {
  progressEl.style.display = "block";
  progressEl.removeAttribute("value");
  setStatus(statusTarget, msg, "muted");
}
function hideLoader(progressEl) { progressEl.style.display = "none"; }
function setStatus(el, text, cls = "muted", isHTML = false) {
  el.className = cls;
  if (isHTML) el.innerHTML = text; else el.textContent = text;
}
function clearStatus(el) { setStatus(el, "", "muted"); }

/* ---------------- Fetch (with clear errors) ---------------- */
async function fetchShelfRssWithErrors(userId, shelf, options = {}) {
  const isFriendShelf = shelf === "to-read";
  const ttlMs = options.ttlMs ?? (isFriendShelf ? FRIEND_TTL_MS : MY_SHELF_TTL_MS);
  const cacheKey = `rss:${userId}:${shelf}`;

  // 1) Try cache first
  const cached = await cacheGet(cacheKey);
  if (cached && Date.now() - cached.updatedAt < ttlMs && Array.isArray(cached.items)) {
    return { items: cached.items, fromCache: true };
  }

  // 2) Fetch from Goodreads RSS
  const url = `https://www.goodreads.com/review/list_rss/${userId}?shelf=${encodeURIComponent(shelf)}`;
  let res;
  try {
    res = await fetch(url, { credentials: "include" });
  } catch (netErr) {
    const err = new Error("network"); err.code = "NETWORK"; err.details = netErr?.message || ""; throw err;
  }

  if (res.status === 404) { const e = new Error("not_found"); e.code = "NOT_FOUND"; throw e; }
  if (res.status === 401 || res.status === 403) { const e = new Error("private_or_login"); e.code = "PRIVATE_OR_LOGIN"; throw e; }
  if (!res.ok) { const e = new Error("http_error"); e.code = "HTTP"; e.status = res.status; throw e; }

  const text = await res.text();
  const looksHtml = /^\s*</.test(text) && !/^<\?xml/i.test(text);
  if (looksHtml) {
    const htmlDoc = new DOMParser().parseFromString(text, "text/html");
    const title = htmlDoc.querySelector("title")?.textContent?.toLowerCase() || "";
    const body = htmlDoc.body?.textContent?.toLowerCase() || "";
    if (title.includes("sign in") || body.includes("sign in") || body.includes("log in")) {
      const e = new Error("login_required"); e.code = "PRIVATE_OR_LOGIN"; throw e;
    }
    const e = new Error("bad_xml"); e.code = "PARSE"; throw e;
  }

  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) {
    const e = new Error("bad_xml"); e.code = "PARSE"; throw e;
  }

  const items = [...doc.querySelectorAll("item")].map((it) => {
    const title = xmlText(it, "title");
    const author = xmlText(it, "author_name");
    const link = xmlText(it, "link");
    const isbn = xmlText(it, "isbn");
    const bookId = xmlText(it, "book_id");
    const guid = xmlText(it, "guid");
    const key = bookId || isbn || (slug(title) + "|" + slug(author));
    return { title, author, link, isbn, bookId, guid, key };
  });

  const deduped = dedupeByKey(items);

  // 3) Cache for short-term reuse
  await cacheSet(cacheKey, { updatedAt: Date.now(), items: deduped });

  // 4) Auto-save locally if this is MY read shelf
  if (!isFriendShelf) {
    // try to guess the username if available
    const nameFromStorage = (await chrome.storage.sync.get(["lastUserName"]))?.lastUserName || "";
    await saveShelfLocally(userId, nameFromStorage, deduped);
  }

  return { items: deduped, fromCache: false };
}

/* ---------------- Storage & parsing helpers ---------------- */
async function saveShelfLocally(a, b, c) {
  // Old signature: (shelfName, books)
  // New signature: (userId, userName, books) — we always save under your READ shelf
  let shelfName, books;
  if (Array.isArray(b) && c === undefined) {
    shelfName = a;      // "read"
    books = b;
  } else {
    shelfName = SHELF_NAME; // force "read"
    books = Array.isArray(c) ? c : [];
  }

  const now = Date.now();
  const data = (await chrome.storage.local.get(["grShelves"])).grShelves || {};
  data[shelfName] = { count: books.length, books, updatedAt: now };
  await chrome.storage.local.set({ grShelves: data });
}


function parseIdName(input) {
  // Accept "1234567" OR "1234567-name" / "1234567 first last"
  const m = input.match(/^\s*(\d+)(?:[\-\s_\.]+(.+))?\s*$/u);
  if (!m) return { id: null, name: "" };
  return { id: m[1], name: (m[2] || "").trim() };
}

function isGoodreads(url) {
  try { return /\.goodreads\.com$/i.test(new URL(url).hostname); } catch { return false; }
}

function parseGoodreadsIdNameFromUrl(url) {
  try {
    const u = new URL(url);
    if (!/goodreads\.com$/i.test(u.hostname)) return null;

    // /user/show/<id>-<slug>
    let m = u.pathname.match(/\/user\/show\/(\d+)-?([^\/]*)/i);
    if (m) return { id: m[1], name: (m[2] || "").replace(/-/g, " ") };

    // /review/list/<id>?shelf=to-read (allow any shelf)
    m = u.pathname.match(/\/review\/list\/(\d+)/i);
    if (m) return { id: m[1], name: "" };

    return null;
  } catch {
    return null;
  }
}

function firstNameCap(name) {
  if (!name) return "";
  const cleaned = name.replace(/[_\-\.]+/g, " ").trim();
  const first = (cleaned.split(/\s+/)[0] || "").toLowerCase();
  if (!first) return "";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function makeKey(b) {
  return b.bookId || b.isbn || (slug(b.title || "") + "|" + slug(b.author || ""));
}

function slug(s = "") {
  return s.toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function dedupeByKey(arr) {
  const seen = new Set();
  const out = [];
  for (const it of arr) {
    const k = makeKey(it);
    if (!seen.has(k)) { seen.add(k); out.push(it); }
  }
  return out;
}

function textOf(parent, selector) {
  return parent.querySelector(selector)?.textContent?.trim() || "";
}

function formatPrettyDate(date) {
  if (!(date instanceof Date) || isNaN(date)) return "unknown";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  });
}

function getActiveTabUrl() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs?.[0]?.url || "");
    });
  });
}

async function sessionGet(key) {
  try {
    if (chrome.storage.session?.get) {
      const data = await chrome.storage.session.get([key]);
      return data?.[key];
    }
  } catch { }
  return undefined;
}

async function sessionSet(key, value) {
  try {
    if (chrome.storage.session?.set) {
      await chrome.storage.session.set({ [key]: value });
      return true;
    }
  } catch { }
  return false;
}

async function getCachedToRead(friendId) {
  const key = `friendToRead:${friendId}`;
  // Try session cache first
  const sess = await sessionGet(key);
  if (sess && Date.now() - (sess.updatedAt || 0) < FRIEND_TTL_MS) {
    return sess.items || [];
  }
  // Fallback to local
  const bucket = (await chrome.storage.local.get(["grFriendShelves"])).grFriendShelves || {};
  const rec = bucket[friendId];
  if (rec && Date.now() - (rec.updatedAt || 0) < FRIEND_TTL_MS) {
    return rec.items || [];
  }
  return null; // no fresh cache
}

async function setCachedToRead(friendId, items) {
  const payload = { updatedAt: Date.now(), items: items || [] };
  // Try session
  await sessionSet(`friendToRead:${friendId}`, payload);
  // Also store to local as a fallback
  const bucketWrapper = await chrome.storage.local.get(["grFriendShelves"]);
  const bucket = bucketWrapper.grFriendShelves || {};
  bucket[friendId] = payload;
  await chrome.storage.local.set({ grFriendShelves: bucket });
}

// Prefer session cache; fall back to local
async function cacheGet(key) {
  try {
    if (chrome.storage.session?.get) {
      const s = await chrome.storage.session.get([key]);
      if (s && s[key]) return s[key];
    }
  } catch { }
  try {
    const l = await chrome.storage.local.get([key]);
    return l && l[key];
  } catch { }
  return null;
}

async function cacheSet(key, value) {
  try {
    if (chrome.storage.session?.set) {
      await chrome.storage.session.set({ [key]: value });
    }
  } catch { }
  try {
    await chrome.storage.local.set({ [key]: value });
  } catch { }
}

// Safe XML node text extraction
function xmlText(parent, selector) {
  const node = parent.querySelector(selector);
  return (node?.textContent || "").trim();
}


/* ---------------- Error helper ---------------- */
function friendlyMessage(err) {
  switch (err && err.code) {
    case "NETWORK":
      return "Network error. Please check your connection and try again.";
    case "NOT_FOUND":
      return "Couldn't find that feed. Double-check the numeric User ID and that the shelf exists.";
    case "PRIVATE_OR_LOGIN":
      return "The shelf might be private or temporarily unavailable.";
    case "HTTP":
      return "Unexpected HTTP error (${err.status}). Try again later.";
    case "PARSE":
      return "The shelf might be private or temporarily unavailable.";
    default:
      return (err && (err.message || String(err))) || "Something went wrong while fetching the RSS feed.";
  }
}
