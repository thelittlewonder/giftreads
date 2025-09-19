// detectUser.js (MV3 content script)
(function () {
  function extractFromDom() {
    // Look for profile link like /user/show/1234567-yourname
    const a = document.querySelector("a[href^='/user/show/']");
    if (a) {
      const href = a.getAttribute("href") || "";
      const m = href.match(/\/user\/show\/(\d+)(?:-([\w-]+))?/i);
      if (m) return { userId: m[1], userName: m[2] || "" };
    }
    // Fallback: sometimes meta might contain a user deep link (rare)
    const meta = document.querySelector("meta[property='al:ios:url']");
    const content = meta?.getAttribute("content") || "";
    const mm = content.match(/user\/(\d+)/);
    if (mm) return { userId: mm[1], userName: "" };
    return null;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === "getLoggedInUser") {
      const immediate = extractFromDom();
      if (immediate) {
        sendResponse({ ok: true, ...immediate });
        return; // no async
      }
      // Try again shortly (DOM might still be settling)
      setTimeout(() => {
        const later = extractFromDom();
        if (later) sendResponse({ ok: true, ...later });
        else sendResponse({ ok: false });
      }, 300);
      return true; // keep the channel open for async sendResponse
    }
  });
})();
