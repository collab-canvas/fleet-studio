'use strict';
/** Identify what a template file represents from its filename. Works for any number of sections per vehicle. */
const ROLE_ORDER = ['left', 'right', 'front', 'back', 'top', 'bottom', 'other'];
const ROLE_PATTERNS = [
  ['left', /\b(left|driver|lh|lhs)\b/i],
  ['right', /\b(right|passenger|rh|rhs)\b/i],
  ['front', /\b(front|hood|bonnet|nose|grille)\b/i],
  ['back', /\b(back|rear|trunk|boot|tail)\b/i],
  ['top', /\b(top|roof)\b/i],
  ['bottom', /\b(bottom|under|underside)\b/i],
];

function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'section';
}

function parseSection(filename) {
  const base = String(filename).replace(/\.[^.]+$/, '').trim();
  // Split camelCase / separators so "LeftSide2" or "left_2" both match
  const spaced = base.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ');
  let role = 'other';
  for (const [r, re] of ROLE_PATTERNS) if (re.test(spaced)) { role = r; break; }
  const num = spaced.match(/(\d+)\s*$/) || spaced.match(/\b(\d+)\b/);
  return { key: slugify(base), label: base, role, number: num ? Number(num[1]) : 0 };
}

function sortSections(list) {
  return list.slice().sort((a, b) => {
    const ra = ROLE_ORDER.indexOf(a.role); const rb = ROLE_ORDER.indexOf(b.role);
    if (ra !== rb) return ra - rb;
    const na = a.number || 0; const nb = b.number || 0;
    if (na !== nb) return na - nb;
    return String(a.label).localeCompare(String(b.label), undefined, { numeric: true });
  });
}

/** Which role mirrors which when copying artwork between sides. */
const MIRROR_ROLE = { left: 'right', right: 'left' };

module.exports = { parseSection, sortSections, slugify, ROLE_ORDER, MIRROR_ROLE };
