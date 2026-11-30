// Habitat fork: the role list and member picker share Haven's permission-filtered assignment snapshot.
const copy = (key, values) => t(`habitat.roleManager.${key}`, values);
const byId = id => document.getElementById(id);
const defaultRole = roles => {
  const automatic = roles.find(r => r.scope === 'server' && r.auto_assign);
  return automatic || roles.filter(r => r.scope === 'server' && r.name === 'Member').sort((a, b) => a.id - b.id)[0];
};
const orderedRoles = roles => {
  const member = defaultRole(roles);
  return [...roles].sort((a, b) => Number(a === member) - Number(b === member) || b.level - a.level || a.id - b.id);
};
const holds = (user, role) => user.currentRoles.some(r => (r.role_id ?? r.id) === role.id && r.channel_id == null);
const matches = (text, query) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

export default {
  _initRoleManager() {
    byId('role-list-search').oninput = () => this._renderRolesPreview();
    byId('role-assignment-center-btn').onclick = () => this._openRoleAssignCenter();
    byId('role-editor-back').onclick = () => this._leaveRoleEditor(true);
    byId('role-sidebar-create').onclick = () => {
      if (this._canLeaveRoleDraft()) this._openRoleTemplatePicker();
    };
    document.addEventListener('haven:presence-change', () => {
      if (byId('role-modal').hidden || byId('role-held-pane')?.hidden !== false) return;
      const presence = this._roleMemberPresence();
      for (const dot of document.querySelectorAll('.hb-role-member .user-status-dot')) {
        const state = presence.get(Number(dot.parentElement.dataset.habitatAvatarId)) || 'offline';
        dot.className = 'user-status-dot ' + state;
        dot.setAttribute('aria-label', t(`app.profile.${state}`));
      }
    });
    // Habitat fork: navigation uses the same draft guard as the editor's Back button.
    const settings = byId('settings-modal');
    const navigate = event => {
      if (byId('role-modal').hidden || this._spBusy) return;
      const target = event.target;
      if (target !== settings && !target.closest('#close-settings-btn, #settings-tab-bar button, .sp-cat, .sp-page-picker, .settings-nav-item, #settings-search')) return;
      if (target.matches('select') && event.type !== 'change') return;
      if (event.type === 'keydown' && (!target.closest('.sp-cat') || !['Enter', ' '].includes(event.key))) return;
      if (this._leaveRoleEditor(false)) return;
      if (target.matches('.sp-page-picker')) target.value = this._spPage.admin;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const type of ['click', 'change', 'keydown', 'beforeinput']) settings.addEventListener(type, navigate, true);
  },

  _leaveRoleEditor(restoreFocus) {
    if (!this._canLeaveRoleDraft()) return false;
    byId('role-modal').hidden = true;
    byId('settings-body-admin').style.display = '';
    if (restoreFocus) {
      const list = byId('roles-list-preview');
      const selector = `[data-role-id="${this._selectedRoleId}"]`;
      if (!list.querySelector(selector) && byId('role-list-search').value) {
        byId('role-list-search').value = '';
        this._renderRolesPreview();
      }
      (list.querySelector(selector)?.querySelector('button') || byId('role-list-search')).focus();
    }
    return true;
  },

  _canLeaveRoleDraft() {
    if (this._roleDirty && !document.documentElement.classList.contains('reduce-motion')) {
      const bar = byId('role-save-bar');
      bar.getAnimations().forEach(animation => animation.cancel());
      bar.animate(['0', '-.375rem', '.375rem', '0'].map(translate => ({ translate })), 200);
    }
    return !this._roleDirty && !this._roleSaving;
  },

  async _refreshRoleRoster() {
    const host = byId('role-roster-status');
    const pending = HabitatSurface.line('modals.common.loading');
    host.replaceChildren(pending);
    const read = async event => {
      const res = await this.socket.timeout(10000).emitWithAck(event, {});
      if (!Array.isArray(res?.users)) throw new Error(res?.error || t('toasts.role_server_no_response'));
      return res;
    };
    try {
      // Assignment data includes channel roles but only people sharing a room. The owner's
      // permissions panel also knows server-wide members who have never joined a room.
      const [assignments, directory] = await Promise.all([
        read('get-role-assignment-data'), this.user.isAdmin ? read('get-perm-panel') : null
      ]);
      if (pending.parentElement !== host) return;
      if (directory) {
        const known = new Map(assignments.users.map(u => [u.id, u]));
        for (const user of directory.users) {
          if (known.has(user.id)) continue;
          const currentRoles = user.roleIds.map(id => ({ role_id: id, channel_id: null }));
          known.set(user.id, { ...user, currentRoles });
        }
        assignments.users = [...known.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
      }
      this._roleRoster = assignments;
      this._allRoles = assignments.roles;
      this._rememberRoleCatalog(assignments.roles);
      host.replaceChildren();
    } catch {
      if (pending.parentElement !== host) return;
      this._roleRoster = null;
      host.replaceChildren(HabitatSurface.line('toasts.role_server_no_response', () => this._refreshRoleRoster()));
    }
    this._renderRolesPreview();
    this._renderHeldMembers();
  },

  _roleError(message) {
    if (/(?:your level|below your own) \(\d+\)$/i.test(message)) return copy('hierarchyDenied');
    return message;
  },

  _rolePositionLabel(catalog, id) {
    const roles = orderedRoles(catalog.filter(r => r.level > 0));
    const index = roles.findIndex(r => r.id === id);
    return index < 0 ? '' : copy('position', { position: index + 1, count: roles.length });
  },

  _hierarchyCeiling(catalog) {
    const held = new Set((this.user.roles || []).filter(r => r.channel_id == null).map(r => r.id));
    if (this.user.isAdmin && this.serverSettings?.admin_role_id) held.add(Number(this.serverSettings.admin_role_id));
    const highest = Math.max(0, ...catalog.filter(r => held.has(r.id) && r.scope === 'server').map(r => r.level));
    const effective = this.user.isAdmin ? 100 : (this._roleRoster?.callerLevel ?? this.user.effectiveLevel ?? 0);
    return Math.min(effective, highest || effective);
  },

  // Work from a fresh catalog because another administrator can reorder the list.
  // A null source reserves a place for creation without publishing a temporary role.
  _planRolePosition(catalog, sourceId, targetId, after) {
    const roles = orderedRoles(catalog.filter(r => r.level > 0));
    const ceiling = this._hierarchyCeiling(roles);
    const source = roles.find(r => r.id === sourceId);
    const member = defaultRole(roles);
    if (sourceId != null && (!source || source === member || source.level >= ceiling)) return null;
    const next = roles.filter(r => r !== source);
    const target = sourceId == null ? member : next.find(r => r.id === targetId);
    if (source && !target) return null;
    const index = target ? next.indexOf(target) + Number(after && target !== member) : next.length;
    if (next[index]?.level >= ceiling) return null;
    const moved = source || { id: null };
    next.splice(index, 0, moved);

    const stock = r => r === member || String(r.id) === String(this.serverSettings?.admin_role_id) ||
      (r.name === 'Admin' && r.scope === 'server') ||
      (r.name === 'Mod' && r.scope === 'server') || (r.name === 'Channel Mod' && r.scope === 'channel');
    const stockOrder = next.filter(stock);
    if (roles.filter(stock).some((r, i) => r !== stockOrder[i])) return null;
    if (source && roles.every((r, i) => r === next[i])) return [];
    const high = Math.min(ceiling, next[index - 1]?.level ?? 100);
    const low = next[index + 1]?.level ?? 0;
    if (high - low > 1 && next.every((r, i) => r === moved || !i || next[i - 1] === moved || next[i - 1].level > r.level)) {
      return [{ roleId: moved.id, level: Math.floor((high + low) / 2) }];
    }

    // Redistribute the editable suffix. Keep stock ranks when their gaps suffice.
    const start = next.findIndex(r => r === moved || r.level < ceiling);
    const editable = next.slice(start);
    if (editable.some(r => r.level >= ceiling) || editable.length >= ceiling) return null;
    const changes = [];
    let upper = ceiling;
    let first = 0;
    for (let i = 0; i <= editable.length; i++) {
      const r = editable[i];
      if (r && (!stock(r) || r === moved || upper - r.level < i - first + 1 || r.level < editable.length - i)) continue;
      const lower = r?.level ?? 0;
      for (let j = first; j < i; j++) {
        const level = upper - Math.floor((upper - lower) * (j - first + 1) / (i - first + 1));
        if (editable[j].level !== level) changes.push({ roleId: editable[j].id, level });
      }
      upper = lower;
      first = i + 1;
    }
    return changes;
  },

  async _writeRolePosition(sourceId, targetId, after, creation) {
    if (this._rolePositionBusy) return;
    this._rolePositionBusy = true;
    const request = async (event, payload) => {
      const res = await this.socket.timeout(10000).emitWithAck(event, payload);
      if (!res || res.error) throw new Error(res?.error ? this._roleError(res.error) : t('toasts.role_server_no_response'));
      return res;
    };
    try {
      const { roles } = await request('get-roles', {});
      const updates = this._planRolePosition(roles, sourceId, targetId, after);
      if (!updates) throw new Error(copy('noPosition'));
      let created;
      // Make room before moving the source. If a write fails, the other rows keep their order.
      const levels = new Map(roles.map(r => [r.id, r.level]));
      const others = updates.filter(u => u.roleId != null && u.roleId !== sourceId);
      const raising = others.filter(u => u.level > levels.get(u.roleId)).sort((a, b) => b.level - a.level);
      const lowering = others.filter(u => u.level < levels.get(u.roleId)).sort((a, b) => a.level - b.level);
      const source = updates.find(u => sourceId != null && u.roleId === sourceId);
      const writes = [...raising, ...lowering];
      if (source) writes.push(source);
      for (const update of writes) {
        const response = await request('update-role', update);
        levels.set(update.roleId, update.level);
        if (response.roles && (response.roles.length !== levels.size ||
            response.roles.some(r => r.level !== levels.get(r.id)))) throw new Error(copy('orderChanged'));
      }
      if (creation) created = await request('create-role', { ...creation, level: updates.find(u => u.roleId == null).level });
      return created;
    } catch (err) {
      this._showToast(err.message === 'operation has timed out' ? t('toasts.role_server_no_response') : err.message, 'error');
    } finally {
      this._rolePositionBusy = false;
      this._loadRoles();
    }
  },

  async _createPositionedRole({ group, ...fields }, done) {
    if (group) return this._roleEmit('create-role', { ...fields, level: 0 }, done);
    const result = await this._writeRolePosition(null, null, false, fields);
    if (result) done(result);
  },

  _renderRolesPreview() {
    this._renderRoleRows(byId('roles-list-preview'), byId('role-list-search').value, false);
    const editor = byId('role-modal');
    if (editor && !editor.hidden) this._renderRoleRows(byId('role-list-sidebar'), '', true);
    this._renderAutomodRoleSelect?.();
    this._renderChannelCreatorRoleSelect();
  },

  _renderRoleRows(list, query, sidebar) {
    const ranked = orderedRoles(this._allRoles.filter(r => r.level > 0));
    const roles = [...this._allRoles.filter(r => !r.level), ...ranked];
    const member = defaultRole(ranked);
    const ceiling = this._hierarchyCeiling(ranked);
    const counts = new Map();
    for (const user of this._roleRoster?.users || []) {
      for (const r of user.currentRoles) {
        const id = r.role_id ?? r.id;
        if (r.channel_id == null) counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    const focused = list.contains(document.activeElement) && document.activeElement.closest('[data-role-id]')?.dataset.roleId;
    const visible = roles.filter(role => matches(this._roleDisplayName(role), query));
    const hasGroups = visible.some(r => !r.level);
    list.innerHTML = visible.map((role, i) => {
      const canMove = role !== member && role.level > 0 && role.level < ceiling;
      const count = counts.get(role.id) || 0;
      const label = hasGroups && (i === 0 || (role.level && !visible[i - 1].level))
        ? `<p class="role-sidebar-section-label">${t(role.level ? 'settings.admin.roles_title' : 'modals.role_management.groups_label')}</p>` : '';
      return `${label}<div class="hb-role-row" data-role-id="${role.id}" data-default="${role === member}">
        ${canMove ? `<span class="hb-role-grip" draggable="true" title="${copy('move')}" aria-hidden="true">⠿</span>` : ''}
        <button type="button" class="${sidebar ? 'role-sidebar-item' + (role.id === this._selectedRoleId ? ' active' : '') : 'role-preview-item'}" ${sidebar ? `aria-pressed="${role.id === this._selectedRoleId}"` : ''}>
          <span class="role-color-dot" style="background:${this._roleFill(role, 'var(--text-muted)')}"></span>
          <span class="role-name">${this._escapeHtml(this._roleDisplayName(role))}</span>
          ${sidebar ? '' : `<span class="hb-role-count" aria-label="${this._roleRoster ? copy('count', { count }) : t('modals.common.loading')}"><span data-habitat-mark="members" aria-hidden="true">👥</span> ${this._roleRoster ? count : '—'}</span>
          <span aria-hidden="true">›</span>`}
        </button></div>`;
    }).join('') || `<p class="surface-state" role="status">${copy('empty')}</p>`;
    for (const row of list.querySelectorAll('[data-role-id]')) {
      const id = Number(row.dataset.roleId);
      const btn = row.querySelector('button');
      if (focused === String(id)) btn.focus();
      btn.onclick = () => { if (!sidebar || id !== this._selectedRoleId) this._openRoleEditor(id); };
      const grip = row.querySelector('[draggable]');
      const role = roles.find(r => r.id === id);
      if (!role.level) continue;
      if (grip) {
        btn.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
        btn.onkeydown = e => {
          if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          const down = e.key === 'ArrowDown';
          const target = visible[visible.indexOf(role) + (down ? 1 : -1)];
          if (target?.level && target !== member) this._writeRolePosition(id, target.id, down);
        };
        grip.ondragstart = e => { this._dragRole = id; e.dataTransfer.setData('text/plain', String(id)); };
        grip.ondragend = () => { this._dragRole = null; };
      }
      row.ondragover = e => { if (this._dragRole) e.preventDefault(); };
      row.ondrop = e => {
        e.preventDefault();
        if (!this._dragRole || this._dragRole === id) return;
        const after = e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
        this._writeRolePosition(this._dragRole, id, after);
      };
    }
  },

  // Habitat fork: the assignment directory has no presence field. A member may be in another shared room.
  _roleMemberPresence() {
    const states = new Map();
    for (const roster of this._onlineByChannel?.values() || []) {
      for (const member of roster) {
        const state = this._statusDotClass(member);
        if (state !== 'offline') states.set(member.id, state);
      }
    }
    states.set(this.user.id, this._statusDotClass(this._ownPresence()));
    return states;
  },

  _roleMemberIdentity(user, presence) {
    const esc = value => this._escapeHtml(value);
    const state = presence.get(user.id) || 'offline';
    const face = user.avatar
      ? `<img class="user-item-avatar avatar-circle" src="${esc(user.avatar)}" alt="">`
      : `<span class="user-item-avatar avatar-circle" style="background-color:${this._getUserColor(user.username)}">${esc(user.displayName.charAt(0))}</span>`;
    return `<span class="user-avatar-wrapper" data-habitat-avatar-id="${user.id}">${face}<span class="user-status-dot ${state}" role="img" aria-label="${esc(t(`app.profile.${state}`))}"></span></span>
      <span class="hb-role-member-name">${esc(user.displayName)}<small>@${esc(user.username)}</small></span>`;
  },

  _canAssignServerRole(role) {
    return this._roleRoster?.callerCanServerWide && (this.user.isAdmin || role.level < this._roleRoster.callerLevel);
  },

  _renderHeldMembers() {
    const list = byId('role-held-list');
    if (!list) return;
    const role = this._allRoles.find(r => r.id === this._selectedRoleId);
    if (!role) return;
    const add = byId('role-members-add');
    add.disabled = !this._canAssignServerRole(role);
    add.onclick = () => this._openRoleMembersModal(role);
    const search = byId('role-held-search');
    search.oninput = () => this._renderHeldMembers();
    if (!this._roleRoster) {
      const failed = byId('role-roster-status').querySelector('button');
      list.replaceChildren(failed ? HabitatSurface.line('toasts.role_server_no_response', () => this._refreshRoleRoster())
        : HabitatSurface.line('modals.common.loading'));
      return;
    }
    const users = this._roleRoster.users.filter(u => holds(u, role) && matches(u.displayName + ' ' + u.username, search.value));
    const presence = this._roleMemberPresence();
    list.innerHTML = users.map(u => `<div class="hb-role-member">${this._roleMemberIdentity(u, presence)}
      <button class="btn-sm" data-remove="${u.id}" aria-label="${this._escapeHtml(copy('remove', { name: u.displayName }))}" ${add.disabled ? 'disabled' : ''}>×</button></div>`).join('') || `<p class="surface-state" role="status">${copy('empty')}</p>`;
    for (const btn of list.querySelectorAll('[data-remove]')) btn.onclick = async () => {
      btn.disabled = true;
      await this._changeRoleMember('revoke-role', role.id, Number(btn.dataset.remove));
      this._refreshRoleRoster();
      if (search.isConnected && !byId('role-modal').hidden && !byId('role-held-pane').hidden) search.focus();
    };
  },

  _changeRoleMember(event, roleId, userId) {
    return new Promise(resolve => {
      this.socket.timeout(10000).emit(event, { roleId, userId, channelId: null }, (err, res) => {
        const error = err || !res ? t('toasts.role_server_no_response') : this._roleError(res.error);
        if (error) this._showToast(error, 'error');
        resolve(!error);
      });
    });
  },

  _openRoleMembersModal(role) {
    const modal = byId('role-members-modal');
    document.getElementById('role-members-modal-title').textContent = (this._roleDisplayName?.(role) ?? role.name);
    const search = byId('role-members-search');
    const submit = byId('role-members-add-btn');
    const list = byId('role-members-list');
    const chosen = new Set();
    const users = this._roleRoster.users.filter(u => !holds(u, role));
    let saving = false;
    const render = () => {
      const visible = users.filter(u => matches(u.displayName + ' ' + u.username, search.value));
      const presence = this._roleMemberPresence();
      list.innerHTML = visible.map(u => `<label class="hb-role-member">${this._roleMemberIdentity(u, presence)}
        <input type="checkbox" value="${u.id}" ${chosen.has(u.id) ? 'checked' : ''}></label>`).join('') || `<p class="surface-state" role="status">${copy('empty')}</p>`;
      submit.disabled = !chosen.size;
    };
    list.onchange = e => {
      const box = e.target;
      if (box.checked) chosen.add(Number(box.value));
      else chosen.delete(Number(box.value));
      submit.disabled = !chosen.size;
    };
    const close = () => {
      if (saving) { modal.style.display = 'flex'; return; }
      modal.style.display = 'none';
      modal.removeEventListener('modal-dismiss', close);
      delete modal._dialogOpener;
      byId('role-members-add')?.focus();
    };
    submit.onclick = async () => {
      if (saving) return;
      saving = true;
      submit.disabled = search.disabled = list.inert = true;
      for (const userId of [...chosen]) {
        if (await this._changeRoleMember('assign-role', role.id, userId)) {
          chosen.delete(userId);
          users.splice(users.findIndex(u => u.id === userId), 1);
        }
      }
      saving = search.disabled = list.inert = false;
      this._refreshRoleRoster();
      if (!chosen.size) close();
      else { render(); search.focus(); }
    };
    search.value = '';
    search.oninput = render;
    modal.style.display = 'flex';
    modal.style.zIndex = '100004';
    modal._dialogOpener = byId('role-members-add');
    byId('role-members-close-btn').onclick = close;
    modal.onclick = e => { if (e.target === modal) close(); };
    modal.addEventListener('modal-dismiss', close);
    render();
    requestAnimationFrame(() => { if (modal.style.display === 'flex') search.focus(); });
  }
};
