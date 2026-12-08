// Marks on the menu's links to OneLightCRM's pages: the Inbox's unread conversations (a number) and
// a dot on Today for what came since one last looked. Twenty draws no counts on its menu and gives
// an app no way to, so the web app asks a route of OneLightCRM's next-actions module
// (POST /s/menu-badges, as the person signed in: their session cookie, which Twenty's API takes
// from the web app with the x-twenty-session-cookie header) and draws what it answers on the
// links (a.navigation-drawer-item to /page/<id>): at the label's end, or on the icon while the
// menu is folded. It asks every minute while the tab is in sight, at once on coming back to it and
// on opening another page, and a moment after a click on a page the module counts (opening a
// conversation reads it). Without the module (404) it stops until the page is loaded again. A
// page that counts for itself says so in its own markup (an element with data-olcrm-count and
// data-olcrm-title, the Inbox's unread): while it's open, its link shows that number as it
// changes, so the menu and the page never disagree. One with a dot for what's new says up to when
// it has shown what there is (data-olcrm-seen, Today's newest card), sent along as seen, so what
// comes after is new whenever one leaves it.
// brand.mjs puts this file in index.html as it is.
(() => {
  const ROUTE = '/s/menu-badges';
  const EVERY_MS = 60 * 1000;
  const AFTER_CLICK_MS = 1500;
  const AFTER_MOVE_MS = 300;
  const MARK = 'data-olcrm-badge';
  const BLUE = 'var(--t-color-blue)';

  // what the route answered: the marks, and the pages it counts (a click there may change them)
  let badges = [];
  let counted = new Set();
  let stopped = false;
  let asking = false;
  let again = false;
  let asked = false;
  let timer = 0;
  let path = location.pathname;
  // what each page said it has shown up to (data-olcrm-seen), sent with every ask
  const shown = {};

  const pageOf = (href) => (/^\/page\/([0-9a-f-]{36})(?:[/?#]|$)/.exec(href || '') || [])[1] || null;
  const links = () => Array.from(document.querySelectorAll('a.navigation-drawer-item[href^="/page/"]'));
  const inSight = () => document.visibilityState === 'visible';
  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(ask, ms);
  };

  async function ask() {
    if (stopped || !inSight()) return;
    const pages = Array.from(new Set(links().map((link) => pageOf(link.getAttribute('href'))).filter(Boolean)));
    // signed out, or no page of ours in the menu
    if (pages.length === 0) return;
    if (asking) {
      again = true;
      return;
    }
    asking = true;
    asked = true;
    try {
      const response = await fetch(ROUTE, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json', 'x-twenty-session-cookie': '1' },
        body: JSON.stringify({ open: pageOf(location.pathname), pages, seen: shown }),
      });
      if (response.status === 404) {
        stopped = true;
        badges = [];
      } else if (response.ok) {
        const answer = await response.json();
        badges = Array.isArray(answer && answer.badges) ? answer.badges.filter((badge) => badge && typeof badge.page === 'string') : [];
        counted = new Set(Array.isArray(answer && answer.counted) ? answer.counted : badges.map((badge) => badge.page));
      }
      draw();
    } catch (failure) {
      // the next time
    } finally {
      asking = false;
      if (again) {
        again = false;
        later(0);
      }
    }
  }

  const style = (element, values) => {
    for (const [name, value] of Object.entries(values)) element.style.setProperty(name, value);
  };
  const round = { 'border-radius': '999px', 'corner-shape': 'round', background: BLUE, 'flex-shrink': '0' };

  // each link as its mark says, changed only where it differs (so drawing sets nothing off again)
  function draw() {
    const byPage = new Map(badges.map((badge) => [badge.page, badge]));
    // the open page's own count (and its words, data-olcrm-title), over what the route said
    const own = document.querySelector('[data-olcrm-count]');
    const here = pageOf(location.pathname);
    if (own && here) {
      const count = Number(own.getAttribute('data-olcrm-count'));
      if (Number.isFinite(count)) byPage.set(here, { page: here, count, title: own.getAttribute('data-olcrm-title') || '' });
    }
    for (const link of links()) {
      const badge = byPage.get(pageOf(link.getAttribute('href')));
      const label = link.querySelector('.navigation-drawer-item-label');
      const open = Boolean(label && label.offsetWidth > 0);
      const icon = link.firstElementChild && link.firstElementChild.firstElementChild;
      const count = badge && Number(badge.count) > 0 ? (Number(badge.count) > 99 ? '99+' : String(Math.floor(Number(badge.count)))) : '';
      const want = badge && (count || badge.dot) && (open || icon) ? `${open ? 'label' : 'icon'}:${count || 'dot'}` : '';
      const mark = link.querySelector(`[${MARK}]`);
      if ((mark ? mark.getAttribute(MARK) : '') === want) continue;
      if (mark) mark.remove();
      if (label) label.style.removeProperty('color');
      if (!want) continue;
      const element = document.createElement('span');
      element.setAttribute(MARK, want);
      element.setAttribute('aria-label', String(badge.title || ''));
      element.title = String(badge.title || '');
      if (!open) {
        // folded: a dot on the icon, as Twenty marks its own unread
        style(element, { ...round, position: 'absolute', top: '-2px', right: '-2px', width: '6px', height: '6px', 'pointer-events': 'none' });
        icon.style.position = icon.style.position || 'relative';
        icon.append(element);
      } else if (count) {
        element.textContent = count;
        style(element, {
          ...round, 'margin-left': 'auto', 'min-width': '16px', height: '16px', padding: '0 5px', 'box-sizing': 'border-box',
          color: '#fff', 'font-size': '11px', 'font-weight': '600', 'line-height': '16px', 'text-align': 'center',
        });
        label.append(element);
        // the label as Twenty's unread ones: in the primary colour
        label.style.setProperty('color', 'var(--t-font-color-primary)');
      } else {
        style(element, { ...round, 'margin-left': 'auto', 'margin-right': '5px', 'align-self': 'center', width: '6px', height: '6px' });
        label.append(element);
      }
    }
  }

  // the web app redraws the menu as it likes: marks go back on, and a new page asks at once
  let pending = false;
  const tick = () => {
    pending = false;
    // a page's new mark of what it has shown: told at once, so it holds when one leaves right after
    const mark = document.querySelector('[data-olcrm-seen]');
    const here = pageOf(location.pathname);
    const at = mark && mark.getAttribute('data-olcrm-seen');
    if (here && at && shown[here] !== at) {
      shown[here] = at;
      later(AFTER_MOVE_MS);
    }
    if (location.pathname !== path) {
      path = location.pathname;
      later(AFTER_MOVE_MS);
    } else if (!asked && links().length > 0) {
      later(0);
    }
    draw();
  };
  const start = () => {
    new MutationObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(tick);
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-olcrm-count', 'data-olcrm-title', 'data-olcrm-seen'] });
    document.addEventListener('visibilitychange', () => {
      if (inSight()) later(0);
    });
    // the menu folding or opening changes widths, not the page
    document.addEventListener('transitionend', () => draw(), true);
    document.addEventListener('click', () => {
      if (counted.has(pageOf(location.pathname))) later(AFTER_CLICK_MS);
    }, true);
    setInterval(() => {
      if (inSight() && !asking) ask();
    }, EVERY_MS);
    later(0);
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
