// Left nav, right contents, header and search behaviour.
// Works with Material's instant navigation: per-page work runs on document$.

/* ---------- search: every typed word must match ----------
   Rewrites the query before Material's search worker sees it:
   "group query attention" -> "+group +query +attention*"
   (lunr syntax: + = required, trailing * = prefix match while typing).
   Queries that already use search syntax (quotes, +, -, :, *) pass through. */
(function () {
  const STOP = new Set(["a", "an", "and", "the", "of", "in", "on", "to", "for", "is", "with", "by", "or"]);
  const send = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (msg, ...rest) {
    if (msg && msg.type === 2 && typeof msg.data === "string" && !/["+\-:*~^]/.test(msg.data)) {
      const words = msg.data.trim().split(/\s+/).filter(Boolean);
      if (words.length > 1) {
        const q = words.map((w, i) => {
          const last = i === words.length - 1;
          if (STOP.has(w.toLowerCase())) return last ? w + "*" : w;
          return "+" + w + (last ? "*" : "");
        });
        msg = { type: msg.type, data: q.join(" ") };
      }
    }
    return send.call(this, msg, ...rest);
  };
})();

/* ---------- left pane: Material's centring, except right after a click in it ----
   Material scrolls the left pane to centre the current page when a page loads.
   That is right when you arrive from search or a link, but after a click inside
   the pane it moves the item you just clicked; so it is ignored for a moment
   after such a click (the clicked item is kept in place instead). */
let holdPaneUntil = 0;
(function () {
  const scrollTo = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (...args) {
    if (Date.now() < holdPaneUntil && this.classList &&
        this.classList.contains("md-sidebar__scrollwrap") &&
        this.closest(".md-sidebar--primary")) return;
    return scrollTo.apply(this, args);
  };
})();

/* ---------- helpers ---------- */
function slugify(s) {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[-\s]+/g, "-");
}
const SECTION = '.md-nav--primary nav[data-md-level="1"] > ul > li.md-nav__item--nested > label.md-nav__link';
const sectionLabels = () => Array.from(document.querySelectorAll(SECTION));
function categoryHref(label) {
  const cat = label.closest('nav[data-md-level="1"]').parentElement;
  const a = cat.querySelector(":scope > .md-nav__container > a.md-nav__link, :scope > a.md-nav__link");
  return a ? a.href.split("#")[0] : null;
}
const here = () => location.href.split("#")[0];
// phones: Material shows the left nav as a drawer with one panel per level
const isMobile = () => window.matchMedia("(max-width: 59.984375em)").matches;
function go(url) {
  // a real link click lets Material's instant navigation handle it
  const a = document.createElement("a");
  a.href = url;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/* Open the dropdowns on the path to `el` (plus `el`'s own toggle); close their siblings. */
function openOnly(el, alsoOwn) {
  const keep = new Set();
  let li = el && el.closest("li.md-nav__item--nested");
  if (alsoOwn && li) {
    const own = li.querySelector(":scope > input.md-nav__toggle");
    if (own) keep.add(own);
    li = li.parentElement.closest("li.md-nav__item--nested");
  }
  while (li) {
    const t = li.querySelector(":scope > input.md-nav__toggle");
    if (t) keep.add(t);
    li = li.parentElement.closest("li.md-nav__item--nested");
  }
  if (isMobile()) {
    // phones: the drawer shows one level at a time, so everything else closes
    document.querySelectorAll(".md-nav--primary input.md-nav__toggle").forEach((t) => {
      t.checked = keep.has(t);
    });
    return;
  }
  // desktop: one open dropdown per level. Open the path; close the siblings of
  // each opened item; leave the opened items' own children as they are.
  keep.forEach((t) => {
    t.checked = true;
    const li = t.closest("li.md-nav__item--nested");
    if (!li || !li.parentElement) return;
    li.parentElement.querySelectorAll(":scope > li.md-nav__item--nested > input.md-nav__toggle").forEach((s) => {
      if (!keep.has(s)) s.checked = false;
    });
  });
}

/* Left nav: exactly one highlighted item - the clicked section on a category
   page, otherwise the current page. Scrolling does not change it. */
function setLeftActive() {
  const nav = document.querySelector(".md-nav--primary");
  if (!nav) return;
  const slug = decodeURIComponent(location.hash.slice(1));
  let pick = slug && sectionLabels().find((l) => categoryHref(l) === here() && slugify(l.textContent) === slug);
  if (!pick) {
    const links = Array.from(nav.querySelectorAll("a.md-nav__link"));
    pick = links.find((a) => a.href.split("#")[0] === here());
  }
  nav.querySelectorAll(".md-nav__link--active").forEach((el) => el.classList.remove("md-nav__link--active"));
  if (pick) {
    pick.classList.add("md-nav__link--active");
    // on phones the current page is shown by its contents entry (label for __toc)
    const toc = pick.previousElementSibling;
    if (toc && toc.matches('label[for="__toc"]')) toc.classList.add("md-nav__link--active");
    // phones: one panel per level, so also mark the subcategory and category
    // that lead to the current item (desktop keeps a single highlight)
    if (isMobile()) {
      let li = pick.closest("li.md-nav__item--nested");
      if (pick.matches("label") && li) li = li.parentElement.closest("li.md-nav__item--nested");
      while (li) {
        const entry = li.querySelector(":scope > label.md-nav__link, :scope > .md-nav__container > a.md-nav__link");
        if (entry) entry.classList.add("md-nav__link--active");
        li = li.parentElement.closest("li.md-nav__item--nested");
      }
    }
    if (!restoreAnchor()) revealInSidebar(pick);
  }
}

/* Keep the highlighted item visible in the left pane: collapsing other sections
   shifts it, and Material scrolls the pane to its own idea of "active" on load. */
/* If the selected item is out of sight in the left pane, scroll just enough to
   show it. If it is visible, leave the pane alone. */
function revealInSidebar(el) {
  const wrap = el.closest(".md-sidebar__scrollwrap");
  if (!wrap) return;
  const settle = () => {
    const w = wrap.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < w.top) wrap.scrollTop -= w.top - r.top + 8;
    else if (r.bottom > w.bottom) wrap.scrollTop += r.bottom - w.bottom + 8;
  };
  requestAnimationFrame(() => requestAnimationFrame(settle)); // after collapse/expand
  // Material sets the pane's height a moment after a page loads; check again then
  [200, 500, 1000].forEach((ms) => setTimeout(settle, ms));
}

/* Phones: when the menu opens or a level slides in, scroll that level so its
   highlighted entry sits in the middle instead of starting at the top. */
function centerActiveInDrawer() {
  if (!isMobile()) return;
  document.querySelectorAll(".md-nav--primary .md-nav__link--active").forEach((el) => {
    if (!el.offsetParent) return; // hidden
    let box = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) {
      box = box.parentElement;
    }
    if (!box || box === document.documentElement) return;
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    box.scrollTop += r.top - b.top - (box.clientHeight - r.height) / 2;
  });
}
document.addEventListener("change", (e) => {
  const t = e.target;
  if (!(t instanceof HTMLInputElement)) return;
  if (!isMobile() && t.checked && t.matches(".md-nav--primary input.md-nav__toggle")) {
    setTimeout(() => revealBlock(t.closest("li")), 260);
  }
  if ((t.id === "__drawer" && t.checked) || t.matches(".md-nav--primary input.md-nav__toggle")) {
    setTimeout(centerActiveInDrawer, 300); // after the slide-in transition
  }
});

/* ---------- section-in-view highlighting ---------- */
let lastId = null, lastY = window.scrollY;
function currentHeadingId() {
  const hs = Array.from(document.querySelectorAll(".md-content h2[id], .md-content h3[id]"));
  if (!hs.length) return null;
  const header = document.querySelector(".md-header");
  const top = (header ? header.offsetHeight : 48) + 52; // just below the header
  const view = window.innerHeight;
  const remaining = document.documentElement.scrollHeight - view - window.scrollY;
  // Reading line: near the top of the screen, sliding down to the bottom over the
  // last screenful, so short final sections each get their turn.
  const line = remaining < view ? top + (view - top) * (1 - Math.max(remaining, 0) / view) : top;
  let idx = 0;
  hs.forEach((h, i) => { if (h.getBoundingClientRect().top <= line) idx = i; });
  // jumped to a short section at the very bottom: keep that one, but only if its
  // heading is actually on screen (a subcategory far up the page must not win)
  const hash = decodeURIComponent(location.hash.slice(1));
  if (remaining <= 4 && hash) {
    const hi = hs.findIndex((h) => h.id === hash);
    const ht = hi >= 0 ? hs[hi].getBoundingClientRect().top : -1;
    if (hi >= 0 && ht >= 0 && ht <= view) idx = hi;
  }
  // Scrolling up: only move to an earlier section once its heading is on screen.
  const up = window.scrollY < lastY;
  lastY = window.scrollY;
  const li = hs.findIndex((h) => h.id === lastId);
  if (up && li >= 0 && idx < li && hs[idx + 1] && hs[idx + 1].getBoundingClientRect().top > top) {
    const prevVisible = hs[idx].getBoundingClientRect().top >= 48;
    if (!prevVisible) idx = li;
  }
  if (window.scrollY <= 2) idx = 0; // back at the top of the page: first section
  lastId = hs[idx].id;
  return lastId;
}
function sync() {
  const id = currentHeadingId();
  if (!id) return;
  // right-hand contents (and the contents inside the phone menu): one highlight,
  // ours only; scroll its pane only when that entry is out of sight
  document.querySelectorAll(".md-nav--secondary").forEach((toc) => {
    const links = toc.querySelectorAll("a.md-nav__link");
    // links may be absolute under instant navigation: compare by hash
    const target = Array.from(links).find((a) => a.hash === "#" + id);
    links.forEach((a) => a.classList.toggle("wiki-toc-active", a === target));
    const wrap = target && target.closest(".md-sidebar--secondary .md-sidebar__scrollwrap");
    if (wrap && target.offsetParent) {
      const w = wrap.getBoundingClientRect(), r = target.getBoundingClientRect();
      if (target === links[0]) wrap.scrollTop = 0; // first entry: show the pane from its top
      else if (r.top < w.top) wrap.scrollTop -= w.top - r.top + 8;
      else if (r.bottom > w.bottom) wrap.scrollTop += r.bottom - w.bottom + 8;
    }
  });
}
let raf = 0;
const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setTimeout(sync, 0)); };

/* ---------- global listeners (installed once) ---------- */
// The left pane is re-rendered on every page change, with different dropdowns
// open, so the item you clicked would end up somewhere else. Remember which item
// was clicked and where it was on screen, then put it back exactly there.
let anchor = null; // { key, y }
const paneWrap = () => document.querySelector(".md-sidebar--primary .md-sidebar__scrollwrap");
const itemKey = (el) => (el.matches("a") ? "a:" + el.href.split("#")[0] : "l:" + el.textContent.trim());
function findItem(key) {
  const nav = document.querySelector(".md-nav--primary");
  if (!nav) return null;
  return Array.from(nav.querySelectorAll("a.md-nav__link, label.md-nav__link")).find(
    (el) => el.offsetParent && itemKey(el) === key);
}
function restoreAnchor() {
  // only for a click that just happened; a stale one (e.g. an arrow click that
  // opened no page) must not position the pane for a later page from search
  if (!anchor || isMobile() || Date.now() - anchor.at > 2000) { anchor = null; return false; }
  const a = anchor;
  anchor = null;
  const apply = () => {
    const w = paneWrap();
    const el = findItem(a.key);
    if (!w || !el) return;
    w.scrollTop += el.getBoundingClientRect().top - w.getBoundingClientRect().top - a.y;
  };
  // apply right away, before the browser paints the new pane (reading positions
  // forces the layout), so the pane is never drawn in the wrong place first;
  // once more after the next frame in case fonts or images shifted it
  apply();
  requestAnimationFrame(apply);
  setTimeout(() => {
    const el = findItem(a.key);
    if (el) revealBlock(el.closest("li"));
  }, 260);
  return true;
}

/* After a dropdown opens near the bottom of the left pane, scroll up just enough
   to show what opened, without pushing the clicked item off the top. */
function revealBlock(li) {
  const w = paneWrap();
  if (!w || !li || isMobile()) return;
  const wr = w.getBoundingClientRect(), r = li.getBoundingClientRect();
  if (r.bottom <= wr.bottom) return;
  const delta = Math.min(r.bottom - wr.bottom + 8, r.top - wr.top - 8);
  if (delta > 0) w.scrollTop += delta;
}

document.addEventListener("click", (e) => {
  const item = e.target.closest(".md-nav--primary a.md-nav__link, .md-nav--primary label.md-nav__link");
  if (item && !isMobile()) {
    const w = paneWrap();
    if (w) anchor = { key: itemKey(item), y: item.getBoundingClientRect().top - w.getBoundingClientRect().top, at: Date.now() };
    holdPaneUntil = Date.now() + 2000;
  }
  // search result: remember the query so the page can highlight it, and always
  // open the page at the top (section results would otherwise jump down the page)
  const result = e.target.closest(".md-search-result__link");
  if (result) {
    anchor = null; // arriving from search: reveal the page in the left pane normally
    const input = document.querySelector(".md-search__input");
    if (input && input.value.trim()) sessionStorage.setItem("wiki-search", input.value.trim());
    sessionStorage.setItem("wiki-search-top", "1");
    if (result.hash) {
      e.preventDefault();
      e.stopPropagation();
      go(result.href.split("#")[0]);
    }
    return;
  }
  // category name in the left nav: always go to the category page; if already
  // there, each click opens or closes its dropdown in turn
  const catLink = e.target.closest(".md-nav--primary .md-nav__container > a.md-nav__link");
  if (catLink && catLink.href.split("#")[0] === here()) {
    e.preventDefault();
    e.stopPropagation();
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    window.scrollTo(0, 0);
    const li = catLink.closest("li.md-nav__item--nested");
    const toggle = li && li.querySelector(":scope > input.md-nav__toggle");
    if (toggle && toggle.checked) {
      toggle.checked = false;
    } else {
      openOnly(catLink, false);
    }
    setLeftActive();
    return;
  }
  // section label in the left nav: go to that section of the category page
  const label = e.target.closest(SECTION);
  if (label) {
    const href = categoryHref(label);
    if (!href) return;
    e.preventDefault();
    const slug = slugify(label.textContent);
    // already showing this subcategory: each click opens or closes its dropdown in turn
    const own = label.parentElement.querySelector(":scope > input.md-nav__toggle");
    if (!isMobile() && here() === href && decodeURIComponent(location.hash.slice(1)) === slug && own) {
      if (own.checked) {
        own.checked = false;
      } else {
        openOnly(label, true);
      }
      label.blur();
      restoreAnchor();
      return;
    }
    // desktop: open the section's dropdown. Phone: stay on the category's list
    // (opening the section would slide into its pages) and close the drawer.
    openOnly(label, !isMobile());
    label.blur();
    if (here() === href) { if (!restoreAnchor()) revealInSidebar(label); }
    if (isMobile()) {
      const drawer = document.getElementById("__drawer");
      if (drawer) drawer.checked = false;
    }
    if (here() === href) {
      history.pushState(null, "", "#" + slug);
      const el = document.getElementById(slug);
      if (el) el.scrollIntoView();
      setLeftActive();
      setTimeout(setLeftActive, 150);
      schedule();
    } else {
      go(href + "#" + slug);
    }
    return;
  }
  // back to top: forget the selected section and show the page as freshly opened
  if (e.target.closest(".md-top")) {
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
    const nav = document.querySelector(".md-nav--primary");
    const self = nav && Array.from(nav.querySelectorAll("a.md-nav__link")).find((a) => a.href.split("#")[0] === here());
    if (self) openOnly(self, false);
    setLeftActive();
    setTimeout(schedule, 400);
    return;
  }
  // site name at the top of the phone menu: home (and the menu closes)
  if (e.target.closest('.md-nav--primary label.md-nav__title[for="__drawer"]')) {
    const logo = document.querySelector("a.md-header__button.md-logo");
    go(logo ? logo.href : "/");
    return;
  }
}, true);
window.addEventListener("scroll", schedule, { passive: true });
window.addEventListener("hashchange", () => { setLeftActive(); schedule(); });

/* ---------- per page ---------- */
function onPage() {
  // set the restored dropdown state instantly: without this, a dropdown that should
  // stay open is drawn closed by the new page and then visibly slides open again
  const nav = document.querySelector(".md-nav--primary");
  if (nav) {
    nav.classList.add("wiki-no-anim");
    requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.remove("wiki-no-anim")));
  }
  const slug = decodeURIComponent(location.hash.slice(1));
  const label = slug && sectionLabels().find((l) => categoryHref(l) === here() && slugify(l.textContent) === slug);
  if (label) {
    openOnly(label, !isMobile());
    setTimeout(() => { const el = document.getElementById(slug); if (el) el.scrollIntoView(); schedule(); }, 50);
  } else {
    const active = document.querySelector(".md-nav--primary a.md-nav__link--active");
    if (active) openOnly(active, false);
    // on a category index page keep the category itself open
    const ownToggle = active && active.closest("li.md-nav__item--nested");
    if (ownToggle && active.closest(".md-nav__container")) {
      const t = ownToggle.querySelector(":scope > input.md-nav__toggle");
      if (t) t.checked = true;
    }
  }
  if (sessionStorage.getItem("wiki-search-top")) {
    sessionStorage.removeItem("wiki-search-top");
    window.scrollTo(0, 0);
    setTimeout(() => window.scrollTo(0, 0), 100); // after Material's own scroll restore
  }
  const q = sessionStorage.getItem("wiki-search");
  if (q) {
    sessionStorage.removeItem("wiki-search");
    highlightSearch(q);
  }
  // links to other sites open in a new tab
  document.querySelectorAll(".md-content a[href]").forEach((a) => {
    if (a.host && a.host !== location.host) {
      a.target = "_blank";
      a.rel = "noopener";
    }
  });
  setLeftActive();
  schedule();
  // re-apply once the page has settled, in case anything re-rendered the pane
  setTimeout(setLeftActive, 150);
}
if (typeof document$ !== "undefined") document$.subscribe(onPage);
else document.addEventListener("DOMContentLoaded", onPage);
