// Habitat fork: Discord's quick way to give someone a role.
//
// The owner found the assignment center too much for the everyday case: a new
// member arrives and should get one role across the server. A member menu
// (member row, message author, voice participant) gets Roles, a list of
// checkboxes, and a profile card gets a + after its role pills and an x on
// each pill. Every tick is one server-wide assign-role or revoke-role, shown
// at once and put back with a toast when the server refuses.
//
// What may be offered is decided as the assignment center decides it, from
// its own data (get-role-assignment-data): a target is listed there only when
// the actor may change their roles, and a role is offered only below the
// actor's level and only when it carries no permission the actor lacks. The
// server still checks every change. Channel-scoped roles stay in the center,
// which the picker links to.

import { ADMIN_ONLY_PERMS } from './perm-catalog.js?v=4.24.15';

// More roles than this and the list starts with a search field.
const SEARCH_AFTER = 8;
// A profile card reuses a recent answer instead of asking on every hover.
const DATA_TTL_MS = 15000;
const DATA_DEADLINE_MS = 10000;

export default {

// Assign Role permission, as the existing menus gate role management. Only
// the admin may change their own roles; the server refuses everyone else.
_quickRolesAllowed(userId) {
  if (!this.user || userId == null) return false;
  if (this.user.isAdmin) return true;
  return Number(userId) !== Number(this.user.id) && !!this._hasPerm?.('promote_user');
},

// The roles offered for this person, highest first, each ticked when they
// hold it server-wide. null when the actor may not change their roles.
_quickRoleChoices(data, userId) {
  if (!data || !Array.isArray(data.roles)) return null;
  const target = (data.users || []).find(u => Number(u.id) === Number(userId));
  if (!target) return null;
  const mine = new Set(data.callerPerms || []);
  const mayGrant = role => !!data.callerIsAdmin || (Number(role.level) < Number(data.callerLevel) &&
    (role.permissions || []).every(p => !ADMIN_ONLY_PERMS.includes(p) && (mine.has('*') || mine.has(p))));
  const held = new Set((target.currentRoles || []).filter(r => r.channel_id == null).map(r => Number(r.role_id)));
  return data.roles
    .filter(role => role.scope !== 'channel' && mayGrant(role))
    .map(role => ({
      id: Number(role.id),
      role,
      label: String(this._roleDisplayName?.(role) ?? role.name),
      checked: held.has(Number(role.id)),
    }));
},

// One request with a deadline: the panel shows Retry rather than waiting.
_quickRoleEmit(event, payload, cb) {
  this.socket.timeout(DATA_DEADLINE_MS).emit(event, payload, (err, res) => cb(err ? null : res, !!err));
},

_quickRoleData(cb, { fresh = false } = {}) {
  const cached = this._quickRoleCache;
  if (!fresh && cached && Date.now() - cached.at < DATA_TTL_MS) { cb(cached.data); return; }
  this._quickRoleEmit('get-role-assignment-data', {}, (res, timedOut) => {
    if (!res || res.error) { cb(null, res?.error || (timedOut ? t('toasts.role_server_no_response') : null)); return; }
    this._rememberRoleCatalog?.(res.roles);
    this._quickRoleCache = { at: Date.now(), data: res };
    cb(res);
  });
},

// Keep the cached answer in step with a change that succeeded.
_quickRoleRemember(userId, roleId, on) {
  const target = this._quickRoleCache?.data?.users?.find(u => Number(u.id) === Number(userId));
  if (!target) return;
  target.currentRoles = (target.currentRoles || []).filter(r => !(Number(r.role_id) === roleId && r.channel_id == null));
  if (on) target.currentRoles.push({ role_id: roleId, channel_id: null });
},

// The list of checkboxes, its search field and the link to the center. Used
// inside the member menu's side menu and in the popover a profile + opens.
_renderQuickRolePicker(host, userId, { search = false, focus = null, onReady = null } = {}) {
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const state = make('p', 'surface-state muted-text habitat-role-state', t('habitat.quickRoles.loading'));
  state.setAttribute('role', 'status');
  host.replaceChildren(state);
  this._quickRoleData((data, error) => {
    if (!data) {
      state.textContent = error || t('habitat.quickRoles.failed');
      const retry = make('button', 'habitat-role-retry', t('habitat.quickRoles.retry'));
      retry.type = 'button';
      retry.tabIndex = -1;
      retry.addEventListener('click', ev => {
        ev.stopPropagation();
        this._renderQuickRolePicker(host, userId, { search, focus: 'first', onReady });
      });
      host.replaceChildren(state, retry);
      if (focus) retry.focus();
      onReady?.();
      return;
    }
    const choices = this._quickRoleChoices(data, userId);
    const nodes = [];
    let field = null;
    const options = [];
    if (!choices) {
      state.textContent = t('habitat.quickRoles.notAllowed');
      nodes.push(state);
    } else if (!choices.length) {
      state.textContent = t('habitat.quickRoles.empty');
      nodes.push(state);
    } else {
      if (search || choices.length > SEARCH_AFTER) {
        field = make('input', 'habitat-role-search');
        field.type = 'search';
        field.placeholder = t('habitat.quickRoles.search');
        field.setAttribute('aria-label', t('habitat.quickRoles.search'));
        field.setAttribute('autocomplete', 'off');
        nodes.push(field);
      }
      const list = make('div', 'habitat-role-list');
      list.setAttribute('role', 'group');
      for (const choice of choices) {
        const option = make('button', 'habitat-role-option');
        option.type = 'button';
        option.tabIndex = -1;
        option.dataset.roleId = String(choice.id);
        option.setAttribute('role', 'menuitemcheckbox');
        option.setAttribute('aria-checked', String(choice.checked));
        const dot = make('span', 'habitat-role-dot');
        dot.setAttribute('aria-hidden', 'true');
        dot.style.background = this._roleFill?.(choice.role, 'var(--text-muted)') || 'var(--text-muted)';
        const box = make('span', 'habitat-role-box');
        box.setAttribute('aria-hidden', 'true');
        option.append(dot, make('span', 'habitat-role-name', choice.label), box);
        option.addEventListener('click', ev => {
          ev.stopPropagation();
          this._toggleQuickRole(userId, choice, option);
        });
        options.push({ option, text: choice.label.toLocaleLowerCase() });
        list.appendChild(option);
      }
      const none = make('p', 'surface-state muted-text habitat-role-none', t('habitat.quickRoles.noMatch'));
      none.hidden = true;
      list.appendChild(none);
      nodes.push(list);
      if (field) {
        field.addEventListener('input', () => {
          const q = field.value.trim().toLocaleLowerCase();
          let shown = 0;
          for (const { option, text } of options) {
            option.hidden = !!q && !text.includes(q);
            if (!option.hidden) shown++;
          }
          none.hidden = shown > 0;
        });
        // The menu keys skip text fields: Down leaves the field for the list.
        field.addEventListener('keydown', ev => {
          if (ev.key !== 'ArrowDown') return;
          const first = options.find(o => !o.option.hidden)?.option;
          if (!first) return;
          ev.preventDefault();
          ev.stopPropagation();
          first.focus();
        });
        // Up from the first visible role returns to the field.
        list.addEventListener('keydown', ev => {
          if (ev.key !== 'ArrowUp' || ev.ctrlKey || ev.altKey || ev.metaKey) return;
          const first = options.find(o => !o.option.hidden)?.option;
          if (ev.target !== first) return;
          ev.preventDefault();
          ev.stopPropagation();
          field.focus();
        });
      }
    }
    const divider = make('div', 'user-ctx-divider');
    const advanced = make('button', 'habitat-role-advanced', t('habitat.quickRoles.channelScoped'));
    advanced.type = 'button';
    advanced.tabIndex = -1;
    advanced.setAttribute('role', 'menuitem');
    advanced.addEventListener('click', ev => {
      ev.stopPropagation();
      this._hideUserContextMenu?.();
      this._closeVoiceUserMenu?.();
      this._openRoleAssignCenter?.(userId);
    });
    nodes.push(divider, advanced);
    host.replaceChildren(...nodes);
    if (focus === 'search' && field) field.focus();
    else if (focus) (options[0]?.option || advanced).focus();
    onReady?.();
  });
},

// One tick: shown at once, sent server-wide, put back when refused.
_toggleQuickRole(userId, choice, option) {
  if (option.getAttribute('aria-busy') === 'true') return;
  const on = option.getAttribute('aria-checked') !== 'true';
  option.setAttribute('aria-checked', String(on));
  option.setAttribute('aria-busy', 'true');
  this._quickRoleEmit(on ? 'assign-role' : 'revoke-role', { userId: Number(userId), roleId: choice.id, channelId: null }, (res, timedOut) => {
    option.removeAttribute('aria-busy');
    if (!res || res.error) {
      option.setAttribute('aria-checked', String(!on));
      this._showToast(res?.error || (timedOut ? t('toasts.role_server_no_response') : t('habitat.quickRoles.changeFailed')), 'error');
      return;
    }
    choice.checked = on;
    this._quickRoleRemember(Number(userId), choice.id, on);
    this._syncProfileRolePills(Number(userId), choice, on);
  });
},

// The Roles side menu of the member menu.
_addQuickRoleMenu(menu, userId, name) {
  if (!this._quickRolesAllowed(userId)) return;
  const wrap = document.createElement('div');
  wrap.className = 'user-ctx-submenu-wrapper';
  wrap.dataset.habitatRoles = '';
  const trigger = document.createElement('button');
  trigger.className = 'user-ctx-submenu-trigger';
  trigger.append(`🛡️ ${t('habitat.quickRoles.menu')} `);
  const arrow = document.createElement('span');
  arrow.className = 'user-ctx-arrow';
  arrow.textContent = '▸';
  trigger.appendChild(arrow);
  const panel = document.createElement('div');
  panel.className = 'user-ctx-submenu habitat-role-panel';
  panel.setAttribute('aria-label', t('habitat.quickRoles.pickerLabel', { name }));
  wrap.append(trigger, panel);
  menu.appendChild(wrap);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'menu');
  const expand = open => this._toggleContextSubmenu(panel, trigger, open);
  // As Invite to Channel: hover opens the side menu, touch and keys toggle it.
  let pointerType = '';
  trigger.addEventListener('pointerdown', ev => { pointerType = ev.pointerType; });
  trigger.addEventListener('click', ev => {
    const mouse = ev.detail !== 0 && (ev.pointerType || pointerType) === 'mouse';
    expand(mouse || trigger.getAttribute('aria-expanded') !== 'true');
    pointerType = '';
  });
  wrap.addEventListener('pointerenter', ev => { if (ev.pointerType === 'mouse') expand(true); });
  wrap.addEventListener('pointerleave', ev => {
    if (ev.pointerType === 'mouse' && !panel.contains(document.activeElement)) expand(false);
  });
  this._renderQuickRolePicker(panel, userId, {
    onReady: () => { if (trigger.getAttribute('aria-expanded') === 'true') expand(true); },
  });
},

// The popover a profile + or a voice participant's Roles opens. It is the
// member menu element, so Escape, outside clicks and the phone sheet treat
// it as that menu.
_openQuickRolePicker(anchor, userId, name) {
  this._hideUserContextMenu?.();
  const menu = document.createElement('div');
  menu.id = 'user-context-menu';
  menu.className = 'user-context-menu habitat-role-popover';
  menu.dataset.habitatRolePicker = '';
  menu.setAttribute('aria-label', t('habitat.quickRoles.pickerLabel', { name }));
  const header = document.createElement('div');
  header.className = 'user-ctx-header';
  header.textContent = t('habitat.quickRoles.menu');
  const body = document.createElement('div');
  body.className = 'habitat-role-panel';
  menu.append(header, body);
  const rect = anchor.getBoundingClientRect();
  this._placeUserContextMenu(menu, { clientX: rect.left, clientY: rect.bottom + 4, target: anchor });
  // A touch phone keeps its keyboard down until the search field is tapped.
  const phone = globalThis.matchMedia?.('(max-width: 768px) and (pointer: coarse)')?.matches;
  this._renderQuickRolePicker(body, userId, {
    search: true, focus: phone ? 'first' : 'search',
    onReady: () => { if (menu.isConnected) this._fitCtxMenu(menu, rect); },
  });
},

// Profile card: a + after the pills and an x on each server-wide role the
// actor may take away. The pills follow every change made here.
_habitatProfileRoles(popup, profile) {
  if (!popup || !profile || !this._quickRolesAllowed(profile.id)) return;
  const details = popup.querySelector('.profile-popup-details');
  if (!details) return;
  let pills = popup.querySelector('.profile-popup-roles');
  if (!pills) {
    const label = document.createElement('div');
    label.className = 'profile-popup-section-label';
    label.textContent = t('users.profile_roles_label');
    pills = document.createElement('div');
    pills.className = 'profile-popup-roles';
    pills.dataset.habitatRolesEmpty = '';
    label.hidden = pills.hidden = true;
    details.append(label, pills);
  }
  const name = profile.displayName || profile.username;
  this._quickRoleData(data => {
    if (!popup.isConnected || this._openProfileUserId !== profile.id) return;
    const choices = this._quickRoleChoices(data, profile.id);
    if (!choices) return;
    if (pills.hasAttribute('data-habitat-roles-empty')) {
      pills.hidden = false;
      if (pills.previousElementSibling) pills.previousElementSibling.hidden = false;
    }
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'habitat-role-add';
    add.setAttribute('aria-label', t('habitat.quickRoles.add'));
    add.setAttribute('aria-haspopup', 'menu');
    add.title = t('habitat.quickRoles.add');
    const mark = document.createElement('span');
    mark.dataset.habitatMark = 'plus';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '+';
    add.appendChild(mark);
    add.addEventListener('click', ev => {
      ev.stopPropagation();
      this._openQuickRolePicker(add, profile.id, name);
    });
    pills.querySelector('.habitat-role-add')?.remove();
    pills.appendChild(add);
    for (const pill of pills.querySelectorAll('.profile-popup-role[data-role-id]')) {
      const choice = choices.find(c => c.id === Number(pill.dataset.roleId));
      if (choice?.checked) this._addRoleRemover(pill, profile.id, choice);
    }
  });
},

_addRoleRemover(pill, userId, choice) {
  if (pill.querySelector('.habitat-role-remove')) return;
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'habitat-role-remove';
  const label = t('habitat.quickRoles.remove', { role: choice.label });
  remove.setAttribute('aria-label', label);
  remove.title = label;
  const mark = document.createElement('span');
  mark.dataset.habitatMark = 'close';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = '×';
  remove.appendChild(mark);
  remove.addEventListener('click', ev => {
    ev.stopPropagation();
    if (remove.disabled) return;
    remove.disabled = true;
    // Shown gone at once; it comes back if the server refuses.
    pill.hidden = true;
    this._quickRoleEmit('revoke-role', { userId: Number(userId), roleId: choice.id, channelId: null }, (res, timedOut) => {
      remove.disabled = false;
      if (!res || res.error) {
        pill.hidden = false;
        remove.focus();
        this._showToast(res?.error || (timedOut ? t('toasts.role_server_no_response') : t('habitat.quickRoles.changeFailed')), 'error');
        return;
      }
      choice.checked = false;
      this._quickRoleRemember(Number(userId), choice.id, false);
      const next = pill.parentElement?.querySelector('.habitat-role-add');
      this._syncProfileRolePills(Number(userId), choice, false);
      if (!pill.isConnected || pill.hidden) next?.focus();
    });
  });
  pill.appendChild(remove);
},

// Add or drop the pill for a role on the open card of this person.
_syncProfileRolePills(userId, choice, on) {
  const popup = document.getElementById('profile-popup');
  if (!popup || Number(this._openProfileUserId) !== userId) return;
  const pills = popup.querySelector('.profile-popup-roles');
  if (!pills) return;
  const pill = pills.querySelector(`.profile-popup-role[data-role-id="${choice.id}"]`);
  if (!on) {
    // A copy of the role held in a channel keeps its pill.
    const target = this._quickRoleCache?.data?.users?.find(u => Number(u.id) === userId);
    const inChannel = (target?.currentRoles || []).some(r => Number(r.role_id) === choice.id && r.channel_id != null);
    if (!pill) return;
    if (inChannel) { pill.hidden = false; pill.querySelector('.habitat-role-remove')?.remove(); }
    else pill.remove();
    return;
  }
  if (pill) { pill.hidden = false; this._addRoleRemover(pill, userId, choice); return; }
  const r = this._memberDisplayRole ? this._memberDisplayRole(choice.role) : choice.role;
  const next = document.createElement('span');
  next.className = 'profile-popup-role';
  next.dataset.roleId = String(choice.id);
  next.style.borderColor = this._safeColor?.(r.color, 'var(--border-light)') || 'var(--border-light)';
  next.style.color = this._safeColor?.(r.color, 'var(--text-secondary)') || 'var(--text-secondary)';
  const dot = document.createElement('span');
  dot.className = 'profile-role-dot';
  dot.style.background = this._roleFill?.(r, 'var(--text-muted)') || 'var(--text-muted)';
  const label = document.createElement('span');
  label.textContent = choice.label;
  next.append(dot, label);
  // Pills read highest role first, as the server sends them.
  const level = Number(choice.role.level) || 0;
  const after = [...pills.querySelectorAll('.profile-popup-role[data-role-id]')].find(el => {
    const other = this._quickRoleCache?.data?.roles?.find(x => Number(x.id) === Number(el.dataset.roleId));
    return other && Number(other.level) < level;
  });
  pills.insertBefore(next, after || pills.querySelector('.habitat-role-add'));
  this._addRoleRemover(next, userId, choice);
  if (pills.hasAttribute('data-habitat-roles-empty')) {
    pills.hidden = false;
    if (pills.previousElementSibling) pills.previousElementSibling.hidden = false;
  }
},

};
