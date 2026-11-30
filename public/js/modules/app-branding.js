// Server branding: the server icon and name in the sidebar, the tab icon,
// and the admin controls that set them.

export default {

/* ── Server Branding (icon + name) ──────────────────── */

_applyServerBranding() {
  // server_name_effective folds in SERVER_NAME from the environment, so a
  // server named only through docker doesn't read as "HAVEN" in here. (#5489)
  // Habitat fork: an unnamed server uses the same name as the rest of the interface.
  const name = this.serverSettings.server_name || this.serverSettings.server_name_effective || 'Habitat';
  const icon = this.serverSettings.server_icon || '';

  // Sidebar brand text
  const brandText = document.querySelector('.brand-text');
  if (brandText) {
    brandText.textContent = name;
    // Keep glitch scramble system in sync. The scrambler captures each element's
    // original text in a data-original-text attribute and restores it at the end of
    // every animation. If the cache is stale (e.g. "HAVEN" from the HTML default) it
    // will overwrite the real server name on every tick.
    // We also abort any in-progress animation: the animation closure captures
    // trueOriginal as a const at start time, so updating the attribute alone won't
    // prevent that specific closure from writing the stale name when it finishes.
    brandText.dataset.originalText = name;
    if (brandText._scrambleInterval) {
      clearInterval(brandText._scrambleInterval);
      brandText._scrambleInterval = null;
    }
    brandText._scrambling = false;
    brandText.classList.remove('scrambling');
  }

  // Sidebar brand icon
  const logoSm = document.querySelector('.logo-sm');
  if (logoSm) {
    if (icon) {
      logoSm.style.display = 'none';
      let brandIcon = document.querySelector('.brand-icon');
      if (!brandIcon) {
        brandIcon = document.createElement('img');
        brandIcon.className = 'brand-icon';
        logoSm.parentNode.insertBefore(brandIcon, logoSm);
      }
      brandIcon.src = icon;
      brandIcon.style.display = '';
    } else {
      logoSm.style.display = '';
      const brandIcon = document.querySelector('.brand-icon');
      if (brandIcon) brandIcon.style.display = 'none';
    }
  }

  // Server bar icon
  const homeServer = document.getElementById('home-server');
  if (homeServer) {
    const existingImg = homeServer.querySelector('img');
    const iconText = homeServer.querySelector('.server-icon-text');
    // Habitat fork: keep the named monogram ready when the server picture fails or is removed.
    if (iconText) iconText.textContent = this._serverInitials(name);
    if (icon) {
      const img = existingImg || document.createElement('img');
      img.onerror = () => {
        img.style.display = 'none';
        if (iconText) iconText.style.display = '';
      };
      img.alt = '';
      img.style.display = '';
      if (iconText) iconText.style.display = 'none';
      if (!existingImg) homeServer.insertBefore(img, homeServer.firstChild);
      img.src = icon;
    } else {
      if (existingImg) existingImg.style.display = 'none';
      if (iconText) iconText.style.display = '';
    }
    homeServer.title = name;
  }

  // Admin preview
  const preview = document.getElementById('server-icon-preview');
  if (preview) {
    if (icon) {
      preview.innerHTML = `<img src="${icon}" alt="${t('media.server_icon_alt')}">`;
    } else {
      // Habitat fork: preview the same initials the rail will display.
      preview.innerHTML = '<span class="server-icon-text"></span>';
      preview.firstElementChild.textContent = this._serverInitials(name);
    }
  }

  // Browser tab branding (issue #5284)
  // Refresh the document title with the new server name, and swap the favicon
  // to the server icon when one is set so multi-server tab juggling is easier.
  this._updateTabTitle?.();
  this._applyFaviconBranding?.(icon);
},

_applyFaviconBranding(iconUrl) {
  let link = document.querySelector('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  if (iconUrl) {
    // Remember the original (default) favicon so we can restore it if the
    // server icon is later removed.
    if (!this._defaultFaviconHref) this._defaultFaviconHref = link.getAttribute('href') || '';
    if (!this._defaultFaviconType) this._defaultFaviconType = link.getAttribute('type') || '';
    link.removeAttribute('type');
    link.href = iconUrl;
    // Habitat fork: a square server icon reads as a hard tile in the tab strip, so the tab gets a rounded copy.
    this._roundFavicon(link, iconUrl);
  } else if (this._defaultFaviconHref) {
    if (this._defaultFaviconType) link.type = this._defaultFaviconType;
    link.href = this._defaultFaviconHref;
  }
},

// Habitat fork: while you are muted or deafened in a call the tab icon becomes
// the theme's own mic-off or voice-off drawing on its danger colour, and the
// usual icon comes back afterwards. Returns false when the theme has no such icon.
_applyCallFavicon(state) {
  const link = document.querySelector('link[rel="icon"]');
  if (!link) return false;
  if (!state) {
    if (this._callFaviconState) {
      link.href = this._callFaviconRestore;
      this._callFaviconState = '';
    }
    return true;
  }
  const css = getComputedStyle(document.documentElement);
  const mask = css.getPropertyValue(state === 'deafened' ? '--hb-icon-voice-off' : '--hb-icon-mic-off').trim();
  const svg = /^url\("(data:image\/svg\+xml,.*)"\)$/.exec(mask)?.[1];
  if (!svg) return false;
  if (this._callFaviconState === state) return true;
  if (!this._callFaviconState) this._callFaviconRestore = link.href;
  this._callFaviconState = state;
  const img = new Image();
  img.onload = () => {
    if (this._callFaviconState !== state) return; // The state changed while the drawing loaded.
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = css.getPropertyValue('--danger').trim() || '#d83c3e';
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, size * 0.22);
    ctx.fill();
    ctx.drawImage(img, 8, 8, size - 16, size - 16);
    link.href = canvas.toDataURL('image/png');
  };
  const ink = encodeURIComponent(css.getPropertyValue('--danger-text').trim() || '#ffffff');
  img.src = svg.replace(/stroke='black'/g, `stroke='${ink}'`).replace("stroke-width='1.75'", "stroke-width='2.5'");
  return true;
},

// Habitat fork: draws the icon into a rounded square and keeps the plain URL
// if the picture cannot be read (another origin without CORS, or a failed load).
_roundFavicon(link, iconUrl) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (link.href !== new URL(iconUrl, location.href).href) return; // A newer icon already replaced it.
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, size * 0.22);
    ctx.clip();
    ctx.drawImage(img, 0, 0, size, size);
    try { link.href = canvas.toDataURL('image/png'); } catch { /* tainted canvas: keep the square icon */ }
  };
  img.src = iconUrl;
},

// Banner height and offset: the member's own choice on this device if they
// made one, otherwise the default the admin set under Branding, otherwise
// 180px from the top.
_bannerDisplayPrefs() {
  const s = this.serverSettings || {};
  const num = (v, min, max, fallback) => {
    const n = parseInt(v, 10);
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  const ownHeight = localStorage.getItem('haven_banner_height');
  const ownOffset = localStorage.getItem('haven_banner_offset');
  const defHeight = num(s.banner_default_height, 80, 400, 180);
  const defOffset = num(s.banner_default_offset, 0, 100, 0);
  return {
    height: num(ownHeight, 80, 400, defHeight),
    offset: num(ownOffset, 0, 100, defOffset),
    defHeight,
    defOffset,
    own: ownHeight !== null || ownOffset !== null,
  };
},

// Habitat fork: a banner far larger than any screen is decoded again by
// Chrome each time something over it repaints. One live server had a 70
// megapixel PNG, and dragging a sidebar there ran at six frames a second
// while the page's own code sat idle. Past a 4K frame the banner is shown,
// and uploaded, as a copy scaled down to one.
_bannerCopySize(width, height) {
  const most = 3840 * 2160;
  if (!(width > 0 && height > 0) || width * height <= most) return null;
  const scale = Math.sqrt(most / (width * height));
  return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
},

// Resolves with the scaled copy, or with null when the picture is small
// enough, is animated (a copy would freeze it) or cannot be read.
_bannerCopy(url, animated) {
  return new Promise((resolve) => {
    if (!url || animated) return resolve(null);
    const source = new Image();
    source.onerror = () => resolve(null);
    source.onload = () => {
      const size = this._bannerCopySize(source.naturalWidth, source.naturalHeight);
      if (!size) return resolve(null);
      try {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = size;
        const pen = canvas.getContext('2d');
        pen.imageSmoothingQuality = 'high';
        pen.drawImage(source, 0, 0, size[0], size[1]);
        canvas.toBlob(resolve, 'image/webp', 0.92);
      } catch { resolve(null); }
    };
    source.src = url;
  });
},

_showBanner(img, url) {
  const wanted = url || '';
  if (img.dataset.bannerSource === wanted) return;
  img.dataset.bannerSource = wanted;
  if (this._bannerCopyUrl) URL.revokeObjectURL(this._bannerCopyUrl);
  this._bannerCopyUrl = null;
  img.src = wanted;
  this._bannerCopy(wanted, /\.gif($|\?)/i.test(wanted)).then((blob) => {
    // The banner may have been changed or removed while the copy was made.
    if (!blob || img.dataset.bannerSource !== wanted) return;
    this._bannerCopyUrl = URL.createObjectURL(blob);
    img.src = this._bannerCopyUrl;
  });
},

_syncBannerDefaultControls(prefs) {
  const reset = document.getElementById('banner-use-default-btn');
  if (reset) reset.style.display = prefs.own ? '' : 'none';
  const controls = [
    ['banner-default-height-slider', 'banner-default-height-value', prefs.defHeight, 'px'],
    ['banner-default-offset-slider', 'banner-default-offset-value', prefs.defOffset, '%'],
  ];
  for (const [sliderId, labelId, value, unit] of controls) {
    const slider = document.getElementById(sliderId);
    // Left alone while the admin is dragging it.
    if (!slider || slider === document.activeElement) continue;
    slider.value = value;
    const label = document.getElementById(labelId);
    if (label) label.textContent = value + unit;
  }
},

// Habitat fork: the sample combines the unsaved name with the banner defaults seen by new members.
_syncOverviewHeader() {
  const label = document.getElementById('overview-header-name');
  if (!label) return;
  const field = document.getElementById('server-name-input');
  const inherited = this.serverEnvSettings?.server_name?.value;
  label.textContent = field.value.trim() || (inherited === 'Haven' ? 'Habitat' : inherited)
    || (!this.serverSettings?.server_name && this.serverSettings?.server_name_effective) || 'Habitat';
  const initials = document.querySelector('#server-icon-preview .server-icon-text');
  if (initials) initials.textContent = this._serverInitials(label.textContent);
  const img = document.getElementById('overview-header-banner');
  const url = this.serverSettings?.server_banner;
  img.hidden = !url;
  if (!url) {
    img.removeAttribute('src');
    return;
  }
  if (img.getAttribute('src') !== url) img.src = url;
  img.style.height = document.getElementById('banner-default-height-slider').value / 32 + 'rem';
  img.style.objectPosition = 'center ' + document.getElementById('banner-default-offset-slider').value + '%';
},

_initServerBranding() {
  // Habitat fork: name edits and Reset both refresh the sample through the field's input event.
  document.getElementById('server-name-input')?.addEventListener('input', () => this._syncOverviewHeader());

  // Habitat fork: Change opens the picker and a selection uses Haven's immediate upload path.
  const bindUpload = (kind, upload) => {
    const input = document.getElementById('server-' + kind + '-file');
    const button = document.getElementById('server-' + kind + '-upload-btn');
    if (!input?.hidden) return button?.addEventListener('click', upload);
    button?.addEventListener('click', () => {
      input.value = '';
      input.click();
    });
    input.addEventListener('change', () => {
      if (input.files.length) return upload();
    });
  };

  // Server icon upload
  bindUpload('icon', async () => {
    const fileInput = document.getElementById('server-icon-file');
    if (!fileInput || !fileInput.files[0]) return this._showToast(t('settings.admin.select_image_first'), 'error');
    const form = new FormData();
    form.append('image', fileInput.files[0]);
    try {
      const res = await fetch('/api/upload-server-icon', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.token}` },
        body: form
      });
      const data = await res.json();
      if (data.error) return this._showToast(data.error, 'error');
      this.socket.emit('update-server-setting', { key: 'server_icon', value: data.url });
      this._showToast(t('settings.admin.server_icon_updated'), 'success');
      fileInput.value = '';
    } catch (err) {
      this._showToast(t('settings.admin.upload_failed'), 'error');
    }
  });

  // Server icon remove
  document.getElementById('server-icon-remove-btn')?.addEventListener('click', () => {
    this.socket.emit('update-server-setting', { key: 'server_icon', value: '' });
    this._showToast(t('settings.admin.server_icon_removed'), 'success');
  });

  // Server banner upload
  bindUpload('banner', async () => {
    const fileInput = document.getElementById('server-banner-file');
    if (!fileInput || !fileInput.files[0]) return this._showToast(t('settings.admin.select_image_first'), 'error');
    const form = new FormData();
    // Habitat fork: an oversized banner is uploaded as its scaled copy, so
    // nobody has to download and shrink the original on every visit.
    const file = fileInput.files[0];
    const fileUrl = URL.createObjectURL(file);
    const copy = await this._bannerCopy(fileUrl, file.type === 'image/gif');
    URL.revokeObjectURL(fileUrl);
    if (copy) form.append('image', copy, 'banner.' + (copy.type.split('/')[1] || 'png'));
    else form.append('image', file);
    try {
      const res = await fetch('/api/upload-server-banner', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${this.token}` },
        body: form
      });
      const data = await res.json();
      if (data.error) return this._showToast(data.error, 'error');
      this.socket.emit('update-server-setting', { key: 'server_banner', value: data.url });
      this._showToast(t('settings.admin.server_banner_updated'), 'success');
      fileInput.value = '';
    } catch (err) {
      this._showToast(t('settings.admin.upload_failed'), 'error');
    }
  });

  // Server banner remove
  document.getElementById('server-banner-remove-btn')?.addEventListener('click', () => {
    this.socket.emit('update-server-setting', { key: 'server_banner', value: '' });
    this._showToast(t('settings.admin.server_banner_removed'), 'success');
  });

  // Banner header mode dropdown (client-side / localStorage)
  document.getElementById('banner-header-mode')?.addEventListener('change', (e) => {
    localStorage.setItem('haven_banner_header_mode', e.target.value);
    this._applyServerSettings();
    const labels = {
      full: t('settings.admin.banner_mode_full'),
      shaded: t('settings.admin.banner_mode_shaded'),
      minimal: t('settings.admin.banner_mode_minimal'),
      transparent: t('settings.admin.banner_mode_transparent')
    };
    this._showToast(labels[e.target.value] || t('settings.admin.header_mode_updated'), 'success');
  });

  // Banner height slider (client-side / localStorage)
  const bannerSlider = document.getElementById('banner-height-slider');
  const bannerSliderLabel = document.getElementById('banner-height-value');
  if (bannerSlider) {
    bannerSlider.addEventListener('input', (e) => {
      if (bannerSliderLabel) bannerSliderLabel.textContent = e.target.value + 'px';
      const bd = document.getElementById('server-banner-display');
      if (bd) bd.style.height = e.target.value + 'px';
    });
    bannerSlider.addEventListener('change', (e) => {
      localStorage.setItem('haven_banner_height', e.target.value);
      this._syncBannerDefaultControls(this._bannerDisplayPrefs());
    });
  }

  // Banner vertical offset slider (client-side / localStorage)
  const bannerOffsetSlider = document.getElementById('banner-offset-slider');
  const bannerOffsetLabel = document.getElementById('banner-offset-value');
  if (bannerOffsetSlider) {
    bannerOffsetSlider.addEventListener('input', (e) => {
      if (bannerOffsetLabel) bannerOffsetLabel.textContent = e.target.value + '%';
      const img = document.getElementById('server-banner-img');
      if (img) img.style.objectPosition = 'center ' + e.target.value + '%';
    });
    bannerOffsetSlider.addEventListener('change', (e) => {
      localStorage.setItem('haven_banner_offset', e.target.value);
      this._syncBannerDefaultControls(this._bannerDisplayPrefs());
    });
  }

  // Back to the admin's default: forget this device's own height and offset.
  document.getElementById('banner-use-default-btn')?.addEventListener('click', () => {
    localStorage.removeItem('haven_banner_height');
    localStorage.removeItem('haven_banner_offset');
    this._applyServerSettings();
  });

  // The admin's default height and offset, for everyone who hasn't picked
  // their own. The banner on screen follows the slider only when the admin
  // has no choice of their own, since theirs is what they keep seeing.
  const defaults = [
    ['banner-default-height-slider', 'banner-default-height-value', 'banner_default_height', 'px',
      (v) => { const bd = document.getElementById('server-banner-display'); if (bd) bd.style.height = v + 'px'; }],
    ['banner-default-offset-slider', 'banner-default-offset-value', 'banner_default_offset', '%',
      (v) => { const img = document.getElementById('server-banner-img'); if (img) img.style.objectPosition = 'center ' + v + '%'; }],
  ];
  for (const [sliderId, labelId, key, unit, preview] of defaults) {
    const slider = document.getElementById(sliderId);
    if (!slider) continue;
    const label = document.getElementById(labelId);
    slider.addEventListener('input', (e) => {
      if (label) label.textContent = e.target.value + unit;
      if (!this._bannerDisplayPrefs().own) preview(e.target.value);
      this._syncOverviewHeader();
    });
    slider.addEventListener('change', (e) => {
      this.socket.emit('update-server-setting', { key, value: e.target.value });
      this._showToast(t('settings.admin.banner_default_saved'), 'success');
    });
  }

  // Vanity code
  document.getElementById('vanity-code-save-btn')?.addEventListener('click', () => {
    const val = document.getElementById('vanity-code-input')?.value.trim() || '';
    if (val && (val.length < 3 || val.length > 32 || !/^[a-zA-Z0-9_-]+$/.test(val))) {
      return this._showToast(t('settings.admin.vanity_invalid'), 'error');
    }
    this.socket.emit('update-server-setting', { key: 'vanity_code', value: val });
    this._showToast(t(val ? 'settings.admin.vanity_saved' : 'settings.admin.vanity_cleared'), 'success');
  });

  document.getElementById('vanity-code-clear-btn')?.addEventListener('click', () => {
    document.getElementById('vanity-code-input').value = '';
    this.socket.emit('update-server-setting', { key: 'vanity_code', value: '' });
    this._showToast(t('settings.admin.vanity_cleared'), 'success');
  });
},

};
