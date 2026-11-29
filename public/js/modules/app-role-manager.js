// Habitat fork: the role list and member picker share Haven's permission-filtered assignment snapshot.
const copy = (key, values) => t(`habitat.roleManager.${key}`, values);
const byId = id => document.getElementById(id);
const isDefault = role => role.scope === 'server' && !!role.auto_assign;
const holds = (user, role) => user.currentRoles.some(r => (r.role_id ?? r.id) === role.id && r.channel_id == null);
const matches = (text, query) => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

export default {
  _initRoleManager() {
    byId('role-list-search').oninput = () => this._renderRolesPreview();
    byId('role-assignment-center-btn').onclick = () => this._openRoleAssignCenter();
    const modal = byId('role-modal');
    const close = async () => {
      modal.style.display = 'flex';
      if (!await this._canLeaveRoleDraft()) return;
      modal.style.display = 'none';
      this._roleDirty = false;
      const opener = modal._dialogOpener;
      delete modal._dialogOpener;
      const id = opener?.closest('[data-role-id]')?.dataset.roleId || this._selectedRoleId;
      const row = byId('roles-list-preview').querySelector('[data-role-id="' + id + '"]');
      (opener?.isConnected && opener.getClientRects().length ? opener : row?.querySelector('button') || byId('role-list-search')).focus();
    };
    byId('close-role-modal-btn').onclick = close;
    modal.addEventListener('modal-dismiss', close);
    modal.onclick = e => { if (e.target === modal) close(); };
  },

  async _canLeaveRoleDraft() {
    if (this._roleSaving) return false;
    if (!this._roleDirty) return true;
    return this._showConfirmModal(t('settings.admin.perm_matrix.unsaved_title'), t('settings.admin.perm_matrix.unsaved_body'), { danger: true, confirmLabel: t('settings.admin.perm_matrix.discard') });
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

  _renderRolesPreview() {
    const list = byId('roles-list-preview');
    const query = byId('role-list-search').value;
    const roles = [...this._allRoles].sort((a, b) => Number(isDefault(a)) - Number(isDefault(b)) || b.level - a.level);
    const counts = new Map();
    for (const user of this._roleRoster?.users || []) {
      for (const r of user.currentRoles) {
        const id = r.role_id ?? r.id;
        if (r.channel_id == null) counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    const focused = list.contains(document.activeElement) && document.activeElement.closest('[data-role-id]')?.dataset.roleId;
    list.innerHTML = roles.filter(role => matches(this._roleDisplayName(role), query)).map(role => {
      const canMove = !isDefault(role) && role.level > 0 && (this.user.isAdmin || role.level < this.user.effectiveLevel);
      const count = counts.get(role.id) || 0;
      return `<div class="hb-role-row" data-role-id="${role.id}" data-default="${isDefault(role)}">
        ${canMove ? `<span class="hb-role-grip" draggable="true" title="${copy('move')}" aria-hidden="true">⠿</span>` : ''}
        <button type="button" class="role-preview-item">
          <span class="role-color-dot" style="background:${this._roleFill(role, 'var(--text-muted)')}"></span>
          <span class="role-name">${this._escapeHtml(this._roleDisplayName(role))}</span>
          <span class="hb-role-count" aria-label="${this._roleRoster ? copy('count', { count }) : t('modals.common.loading')}"><span data-habitat-mark="members" aria-hidden="true">👥</span> ${this._roleRoster ? count : '—'}</span>
          <span aria-hidden="true">›</span>
        </button></div>`;
    }).join('') || `<p class="surface-state" role="status">${copy('empty')}</p>`;
    for (const row of list.querySelectorAll('[data-role-id]')) {
      const id = Number(row.dataset.roleId);
      const btn = row.querySelector('button');
      if (focused === String(id)) btn.focus();
      btn.onclick = () => { this._selectedRoleId = id; this._openRoleModal(); };
      const grip = row.querySelector('[draggable]');
      if (!grip) continue;
      grip.ondragstart = e => { this._dragRole = id; e.dataTransfer.setData('text/plain', String(id)); };
      grip.ondragend = () => { this._dragRole = null; };
      row.ondragover = e => { if (this._dragRole) e.preventDefault(); };
      row.ondrop = e => {
        e.preventDefault();
        const source = roles.find(r => r.id === this._dragRole);
        if (!source || source.id === id) return;
        const others = roles.filter(r => r !== source && r.level && !isDefault(r));
        const at = others.findIndex(r => r.id === id);
        const after = e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
        const index = at + Number(after);
        const low = (others[index]?.level || 0) + 1;
        const high = Math.min((others[index - 1]?.level ?? 100) - 1, this.user.isAdmin ? 99 : this.user.effectiveLevel - 1);
        if (low > high) return this._showToast(copy('noLevel'), 'error');
        this._roleEmit('update-role', { roleId: source.id, level: Math.min(high, Math.max(low, source.level)) }, res => {
          if (res.error) this._showToast(res.error, 'error');
          else this._loadRoles();
        });
      };
    }
    this._renderChannelCreatorRoleSelect();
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
    list.innerHTML = users.map(u => `<div class="hb-role-member"><span>${this._escapeHtml(u.displayName)} <small>@${this._escapeHtml(u.username)}</small></span>
      <button class="btn-sm" data-remove="${u.id}" aria-label="${this._escapeHtml(copy('remove', { name: u.displayName }))}" ${add.disabled ? 'disabled' : ''}>×</button></div>`).join('') || `<p class="surface-state" role="status">${copy('empty')}</p>`;
    for (const btn of list.querySelectorAll('[data-remove]')) btn.onclick = async () => {
      btn.disabled = true;
      await this._changeRoleMember('revoke-role', role.id, Number(btn.dataset.remove));
      this._refreshRoleRoster();
      if (search.isConnected && byId('role-modal').style.display !== 'none' && !byId('role-held-pane').hidden) search.focus();
    };
  },

  _changeRoleMember(event, roleId, userId) {
    return new Promise(resolve => {
      this.socket.timeout(10000).emit(event, { roleId, userId, channelId: null }, (err, res) => {
        const error = err || !res ? t('toasts.role_server_no_response') : res.error;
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
      list.innerHTML = visible.map(u => `<label class="hb-role-member"><span>${this._escapeHtml(u.displayName)} <small>@${this._escapeHtml(u.username)}</small></span>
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
