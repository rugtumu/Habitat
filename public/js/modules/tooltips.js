// Hover tooltips drawn by Haven in place of the browser's own.
//
// The browser draws a title tooltip up to 800px wide and only keeps it on the
// screen, not in the window, so a long hint ran far past the edge of the app
// and of Haven Desktop's window. This one wraps at a readable width, stays
// inside the window and follows the theme. While it shows, the element's
// title is set aside so the browser does not draw its own as well, and it is
// put back when the pointer leaves. Touch has no hover, so it is left alone.
//
// Habitat fork: a tooltip is reserved for information not visible otherwise.
// Most of Haven's titles only repeat a control's name, which the owner found
// noisy, and editing hundreds of call sites would fight upstream. So the rule
// lives here: a title on a control becomes its aria-label (when it has no
// other name) and is set aside in data-hb-title, where no browser draws it.
// A bubble still opens for an element marked [data-tooltip], for the kinds in
// INFORMATIVE, for non-interactive marks (status icons, presence dots), for an
// explanation on a disabled control, for a shortcut hint, and for any element
// whose own text is cut off by an ellipsis.

// Habitat fork: hover waits briefly so crossing a toolbar does not flash every hint.
const SHOW_DELAY = 300;
const WARM_DELAY = 60;    // moving straight from one tooltip to the next
const WARM_FOR = 400;
const EDGE = 8;           // kept clear of the window's edges
const BELOW = 18;         // under the pointer, clear of the cursor arrow

const INFORMATIVE = [
  '[data-tooltip]',
  '.chat-timestamp',     // the full date and time
  '.reaction-badge',     // who reacted
  '.profile-badge',      // a badge's name and description
];
const CONTROLS = [
  'button', 'a', 'input', 'select', 'textarea', 'summary', '[tabindex]',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="option"]', '[role="switch"]',
  '[role="checkbox"]', '[role="radio"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]', '[role="treeitem"]', '.channel-item', '.server-icon',
];
const SHORTCUT = /\b(?:Ctrl|Cmd|Alt|Shift|Option)\s*\+|[⌘⌥⇧]/;
const squash = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
const any = (el, list) => list.some(selector => { try { return el.matches(selector); } catch { return false; } });

// Habitat fork: 'info' keeps the title and its bubble; 'name' only repeats
// what the control is called, so it is moved out of the title.
export function tooltipKind(el, title = el.getAttribute('title')) {
  const tip = squash(title);
  if (!tip) return 'name';
  if (any(el, INFORMATIVE) || el.hasAttribute('aria-keyshortcuts') || SHORTCUT.test(title)) return 'info';
  const label = squash(el.getAttribute('aria-label'));
  const text = squash(el.textContent);
  const control = any(el, CONTROLS);
  const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
  // A disabled control's title usually says why; a status mark's says what it means.
  if (disabled && tip !== label && !text.includes(tip)) return 'info';
  if (control || text.includes(tip)) return 'name';
  return 'info';
}

// Habitat fork: the title moves out where the browser does not draw it. An
// icon control whose title was its only name is named by aria-label instead.
export function setTitleAside(el, title = el.getAttribute('title')) {
  const text = String(el.textContent || '');
  if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !/[\p{L}\p{N}]/u.test(text)) {
    el.setAttribute('aria-label', title);
  }
  el.setAttribute('data-hb-title', title);
  el.removeAttribute('title');
}

// Habitat fork: an ellipsized name may show its full text in the bubble.
function truncated(el, win) {
  if (typeof win.getComputedStyle !== 'function' || typeof el.querySelectorAll !== 'function') return false;
  const nodes = [el, ...[...el.querySelectorAll('*')].slice(0, 30)];
  return nodes.some(node => {
    const style = win.getComputedStyle(node);
    const clamp = style.webkitLineClamp && style.webkitLineClamp !== 'none';
    return (style.textOverflow === 'ellipsis' && node.scrollWidth > node.clientWidth + 1)
      || (clamp && node.scrollHeight > node.clientHeight + 1);
  });
}

// Where the tooltip goes: under the pointer, or above it when there is no
// room below, and always inside the window.
export function placeTooltip(pointer, size, view, bubble, anchor) {
  // Habitat fork: rail names sit beside the bubble, clear of the scrolling server list.
  if (bubble && bubble.right + EDGE + size.width <= view.width - EDGE) {
    const top = bubble.top + (bubble.height - size.height) / 2;
    return { left: bubble.right + EDGE, top: Math.max(EDGE, Math.min(top, view.height - size.height - EDGE)), rail: true };
  }
  // Habitat fork: focus has no pointer coordinates. Use the same anchor edge for both inputs.
  if (anchor) {
    const center = (anchor.left + anchor.right) / 2;
    const left = Math.max(EDGE, Math.min(center - size.width / 2, view.width - size.width - EDGE));
    const above = anchor.bottom + EDGE + size.height > view.height - EDGE && anchor.top >= size.height + EDGE;
    const top = above ? anchor.top - EDGE - size.height : anchor.bottom + EDGE;
    return { left, top: Math.max(EDGE, Math.min(top, view.height - size.height - EDGE)), side: above ? 'above' : 'below' };
  }
  const left = Math.max(EDGE, Math.min(pointer.x, view.width - size.width - EDGE));
  let top = pointer.y + BELOW;
  const above = top + size.height > view.height - EDGE;
  if (above) top = pointer.y - size.height - EDGE;
  return { left, top: Math.max(EDGE, top), side: above ? 'above' : 'below', pointer: true };
}

export function startTooltips(doc = document) {
  const win = doc.defaultView;
  if (!win) return;
  let tip = null;        // made on first use
  let anchor = null;     // the element whose title is set aside
  let owns = false;      // Habitat fork: the anchor's title was taken for the hover (not data-hb-title)
  let text = '';
  let timer = 0;
  // Habitat fork: allow a pointer to cross the gap between a control and its visible hint.
  let leaveTimer = 0;
  let poll = 0;
  let watch = null;
  let hiddenAt = 0;
  // Habitat fork: touch and mouse focus must not bypass the hover delay.
  let keyboard = true;
  const pointer = { x: 0, y: 0 };
  const canPop = typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype;

  // Habitat fork: Haven code still reads el.title after the title was set
  // aside, so the property falls back to the stored text. Setting it writes
  // the attribute as before, and the watcher below settles it again.
  const proto = win.HTMLElement?.prototype;
  const native = proto && Object.getOwnPropertyDescriptor(proto, 'title');
  if (native?.set && !native.get.habitatAside) {
    const get = function () { return this.getAttribute('title') ?? this.getAttribute('data-hb-title') ?? ''; };
    get.habitatAside = true;
    Object.defineProperty(proto, 'title', { configurable: true, enumerable: native.enumerable, get, set: native.set });
  }
  const settle = el => {
    if (el === anchor || el.nodeType !== 1 || el.tagName === 'IFRAME') return;
    const title = el.getAttribute('title');
    if (title === null || !title.trim()) return;
    if (tooltipKind(el, title) === 'info') el.removeAttribute('data-hb-title');
    else setTitleAside(el, title);
  };
  const sweep = root => {
    if (root?.nodeType !== 1) return;
    settle(root);
    root.querySelectorAll?.('[title]').forEach(settle);
  };
  sweep(doc.body);
  try {
    new win.MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'attributes') settle(record.target);
        else record.addedNodes.forEach(sweep);
      }
    }).observe(doc.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
  } catch { /* the hover check below still applies the rule */ }

  // Habitat fork: the hover target is the nearest element with a title or a
  // set-aside one; a set-aside one shows only while its text is cut off.
  const eligible = el => {
    if (!el || el.tagName === 'IFRAME') return null;
    const title = el.getAttribute('title');
    if (title !== null) {
      if (!title.trim()) return null;
      if (tooltipKind(el, title) === 'info') return el;
      setTitleAside(el, title);
    }
    return el.hasAttribute('data-hb-title') && truncated(el, win) ? el : null;
  };
  const nearest = target => {
    const titled = target.closest('[title]');
    const aside = target.closest('[data-hb-title]');
    if (titled && aside) return titled.contains(aside) ? aside : titled;
    return titled || aside;
  };

  const box = () => {
    if (tip) return tip;
    tip = doc.createElement('div');
    tip.id = 'haven-tooltip';
    tip.className = 'haven-tooltip';
    tip.setAttribute('role', 'tooltip');
    // A popover sits above everything, open dialogs and fullscreen included.
    if (canPop) tip.popover = 'manual';
    else tip.hidden = true;
    doc.body.appendChild(tip);
    return tip;
  };
  const isOpen = () => !!tip && (canPop ? tip.matches(':popover-open') : !tip.hidden);

  const hide = () => {
    if (!isOpen()) return;
    // Habitat fork: restore any descriptions supplied by the control itself.
    if (anchor) {
      const other = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== tip.id);
      if (other.length) anchor.setAttribute('aria-describedby', other.join(' '));
      else anchor.removeAttribute('aria-describedby');
    }
    if (canPop) tip.hidePopover();
    else tip.hidden = true;
    hiddenAt = Date.now();
  };

  const place = () => {
    tip.style.left = '0px';
    tip.style.top = '0px';
    const r = tip.getBoundingClientRect();
    const view = { width: doc.documentElement.clientWidth || win.innerWidth, height: doc.documentElement.clientHeight || win.innerHeight };
    // Habitat fork: use the same portal, title ownership and dismissal as all Haven hints.
    const rect = anchor.getBoundingClientRect();
    const bubble = anchor.matches('.server-icon') && doc.documentElement.hasAttribute('data-habitat-layout')
      && anchor.closest('[data-haven-region="server-rail"]') && rect;
    // Habitat fork: a small control takes its hint centred under it; on a wide
    // row the hint stays by the pointer instead of half a screen away.
    const keyboard = !(pointer.x || pointer.y);
    const at = placeTooltip(pointer, r, view, bubble, keyboard || rect.width <= 320 ? rect : null);
    tip.toggleAttribute('data-rail-tooltip', !!at.rail);
    tip.dataset.side = at.rail ? 'right' : at.side;
    const midpoint = at.rail ? (rect.top + rect.bottom) / 2 - at.top : (at.pointer ? pointer.x : (rect.left + rect.right) / 2) - at.left;
    tip.style.setProperty('--hb-tip-arrow', Math.max(EDGE, Math.min(midpoint, (at.rail ? r.height : r.width) - EDGE)) + 'px');
    tip.style.left = `${at.left}px`;
    tip.style.top = `${at.top}px`;
  };

  const show = () => {
    timer = 0;
    // Habitat fork: a dismissed menu stays connected but its anchor has no layout box.
    if (!anchor || !anchor.isConnected || !anchor.getClientRects().length) return release();
    if (!text.trim()) return;
    const el = box();
    el.textContent = text;
    const ids = new Set((anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    ids.add(el.id);
    anchor.setAttribute('aria-describedby', [...ids].join(' '));
    if (canPop) { if (!isOpen()) el.showPopover(); } else el.hidden = false;
    place();
  };

  const release = () => {
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    clearTimeout(timer);
    timer = 0;
    clearInterval(poll);
    poll = 0;
    watch?.disconnect();
    watch = null;
    hide();
    if (anchor) {
      const el = anchor;
      anchor = null;
      if (owns && !el.hasAttribute('title')) el.setAttribute('title', text);
      if (el.dataset.tipLabel) {
        el.removeAttribute('aria-label');
        delete el.dataset.tipLabel;
      }
    }
  };

  const take = (el, immediate = false) => {
    anchor = el;
    owns = el.hasAttribute('title');
    text = (owns ? el.getAttribute('title') : el.getAttribute('data-hb-title')) || '';
    el.removeAttribute('title');
    // An icon button's title is its only name; keep it named while hovered.
    if (owns && !el.hasAttribute('aria-label') && !el.textContent.trim()) {
      el.setAttribute('aria-label', text);
      el.dataset.tipLabel = '1';
    }
    // The page may change the title meanwhile (a Copy button saying Copied):
    // take the new text and show that.
    watch = new win.MutationObserver(() => {
      const next = anchor && anchor.getAttribute('title');
      if (next === null || next === undefined) return;
      anchor.removeAttribute('title');
      // Habitat fork: a set-aside title stays aside when the page changes it.
      if (!owns) anchor.setAttribute('data-hb-title', next);
      text = next;
      if (anchor.dataset.tipLabel) anchor.setAttribute('aria-label', next);
      if (!next.trim()) hide();
      else if (isOpen()) { tip.textContent = next; place(); }
    });
    watch.observe(el, { attributes: true, attributeFilter: ['title'] });
    // An element taken off the page sends no pointer events on its way out.
    poll = setInterval(() => { if (anchor && (!anchor.isConnected || !anchor.getClientRects().length)) release(); }, 300);
    if (immediate) show();
    else timer = setTimeout(show, Date.now() - hiddenAt < WARM_FOR ? WARM_DELAY : SHOW_DELAY);
  };

  doc.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || !(e.target instanceof win.Element)) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    // Habitat fork: the hint owns its original title until the pointer leaves both surfaces.
    if (isOpen() && tip.contains(e.target)) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      return;
    }
    const next = eligible(nearest(e.target));
    // Still inside the same element: its title is set aside, so closest()
    // finds an ancestor's instead, which does not count.
    if (anchor && anchor.contains(e.target) && !(next && anchor.contains(next) && next !== anchor)) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      return;
    }
    if (!next && isOpen()) {
      if (!leaveTimer) leaveTimer = setTimeout(release, 300);
      return;
    }
    release();
    if (!next) return;
    take(next);
  }, true);

  doc.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || isOpen()) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }, { capture: true, passive: true });

  // A click, a key or a scroll puts the tooltip away until the pointer moves
  // to something else, as the browser's does. The title stays set aside till
  // then, or the browser would show its own right after.
  const dismiss = () => {
    clearTimeout(timer);
    timer = 0;
    hide();
  };
  // Habitat fork: keyboard navigation shares the mouse portal and restores the original title on blur.
  doc.addEventListener('pointerdown', () => { keyboard = false; dismiss(); }, true);
  // Habitat fork: keyboard and synthetic menu activation can close the anchor without a pointer event.
  doc.addEventListener('click', dismiss, true);
  doc.addEventListener('keydown', () => { keyboard = true; dismiss(); }, true);
  doc.addEventListener('focusin', e => {
    if (!keyboard || !(e.target instanceof win.Element)) return;
    // Habitat fork: a keyboard hint on a wide row belongs at the row, even after the mouse moved elsewhere.
    pointer.x = pointer.y = 0;
    const next = e.target;
    if (next === anchor) {
      // Habitat fork: keyboard focus can reclaim the hint while the pointer is crossing its gap.
      clearTimeout(leaveTimer);
      leaveTimer = 0;
      clearTimeout(timer);
      show();
      return;
    }
    release();
    if ((next.hasAttribute('title') || next.hasAttribute('data-hb-title')) && eligible(next)) take(next, true);
  }, true);
  doc.addEventListener('focusout', e => { if (e.target === anchor) release(); }, true);
  for (const type of ['wheel', 'scroll']) doc.addEventListener(type, dismiss, { capture: true, passive: true });
  doc.addEventListener('pointerout', (e) => { if (!e.relatedTarget) release(); }, true);
  win.addEventListener('blur', release);
}
