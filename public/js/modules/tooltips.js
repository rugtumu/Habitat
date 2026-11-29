// Hover tooltips drawn by Haven in place of the browser's own.
//
// The browser draws a title tooltip up to 800px wide and only keeps it on the
// screen, not in the window, so a long hint ran far past the edge of the app
// and of Haven Desktop's window. This one wraps at a readable width, stays
// inside the window and follows the theme. While it shows, the element's
// title is set aside so the browser does not draw its own as well, and it is
// put back when the pointer leaves. Touch has no hover, so it is left alone.

// Habitat fork: hover waits briefly so crossing a toolbar does not flash every hint.
const SHOW_DELAY = 300;
const WARM_DELAY = 60;    // moving straight from one tooltip to the next
const WARM_FOR = 400;
const EDGE = 8;           // kept clear of the window's edges
const BELOW = 18;         // under the pointer, clear of the cursor arrow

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
      if (!anchor.hasAttribute('title')) anchor.setAttribute('title', text);
      if (anchor.dataset.tipLabel) {
        anchor.removeAttribute('aria-label');
        delete anchor.dataset.tipLabel;
      }
      anchor = null;
    }
  };

  const take = (el, immediate = false) => {
    anchor = el;
    text = el.getAttribute('title') || '';
    el.removeAttribute('title');
    // An icon button's title is its only name; keep it named while hovered.
    if (!el.hasAttribute('aria-label') && !el.textContent.trim()) {
      el.setAttribute('aria-label', text);
      el.dataset.tipLabel = '1';
    }
    // The page may change the title meanwhile (a Copy button saying Copied):
    // take the new text and show that.
    watch = new win.MutationObserver(() => {
      const next = anchor && anchor.getAttribute('title');
      if (next === null || next === undefined) return;
      anchor.removeAttribute('title');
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
    const next = e.target.closest('[title]');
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
    if (!next || next.tagName === 'IFRAME' || !next.getAttribute('title').trim()) return;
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
    if (next.tagName !== 'IFRAME' && next.getAttribute('title')?.trim()) take(next, true);
  }, true);
  doc.addEventListener('focusout', e => { if (e.target === anchor) release(); }, true);
  for (const type of ['wheel', 'scroll']) doc.addEventListener(type, dismiss, { capture: true, passive: true });
  doc.addEventListener('pointerout', (e) => { if (!e.relatedTarget) release(); }, true);
  win.addEventListener('blur', release);
}
