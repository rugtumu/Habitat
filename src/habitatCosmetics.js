'use strict';

// Habitat fork: avatar decorations and profile effects are drawings shipped in
// public/habitat-cosmetics. A member may only pick one listed in its manifest,
// so the stored value is always a known file name and never a path or a URL.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'public', 'habitat-cosmetics');

function readIds(file) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    return new Set(list.map(item => item?.id).filter(id => typeof id === 'string' && /^[a-z0-9-]{1,40}$/.test(id)));
  } catch (err) {
    console.warn('[cosmetics] could not read ' + file + ':', err.message);
    return new Set();
  }
}

// Read once at startup; the drawings only change with a deploy.
const DECORATIONS = readIds('decorations/manifest.json');
const PROFILE_EFFECTS = readIds('effects/manifest.json');

// null clears; a listed id is kept; anything else is refused (undefined).
function cleanCosmetic(list, value) {
  if (value === null) return null;
  return typeof value === 'string' && list.has(value) ? value : undefined;
}

const cleanDecoration = value => cleanCosmetic(DECORATIONS, value);
const cleanProfileEffect = value => cleanCosmetic(PROFILE_EFFECTS, value);

// A stored value read back from the database: shown only while it is still listed.
const shownDecoration = value => (typeof value === 'string' && DECORATIONS.has(value) ? value : null);
const shownProfileEffect = value => (typeof value === 'string' && PROFILE_EFFECTS.has(value) ? value : null);

module.exports = {
  DECORATIONS, PROFILE_EFFECTS, cleanDecoration, cleanProfileEffect, shownDecoration, shownProfileEffect,
};
