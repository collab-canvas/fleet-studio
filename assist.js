'use strict';
/**
 * Assisted design: turns a plain-English description into an editable preset layout using keyword rules.
 * No external AI service. It understands colours, a handful of stripe styles, quoted/CAPS text, unit numbers and "badge".
 * It is deliberately simple and tells the user what it understood so they can correct it.
 */
const { STYLES } = require('./seed-presets');

const COLOURS = {
  white: '#f4f6f8', black: '#10131a', 'dark blue': '#14307a', navy: '#14275a', blue: '#1b4faf', 'light blue': '#56a8e8', red: '#c1121f', yellow: '#ffd400', gold: '#d4af37',
  green: '#1c8a4e', 'dark green': '#1c5a38', lime: '#9be000', orange: '#ff7a00', grey: '#808790', gray: '#808790', silver: '#c5cad2', tan: '#c9b690', brown: '#5a3d26',
  purple: '#6a3fb0', pink: '#e86aa6', teal: '#2dd4bf', cream: '#efe6cf', maroon: '#6e1423',
};
const COLOUR_KEYS = Object.keys(COLOURS).sort((a, b) => b.length - a.length);

function findColours(text) {
  const found = []; let t = ` ${text.toLowerCase()} `;
  for (const k of COLOUR_KEYS) {
    const re = new RegExp(`(?<![a-z])${k}(?![a-z])`, 'g'); let m;
    while ((m = re.exec(t))) found.push({ name: k, index: m.index, hex: COLOURS[k] });
    t = t.replace(re, (s) => ' '.repeat(s.length));
  }
  return found.sort((a, b) => a.index - b.index);
}

function generate(promptRaw) {
  const prompt = String(promptRaw || '').slice(0, 400);
  const lower = prompt.toLowerCase();
  const notes = [];
  let style = 'band';
  if (/checker|chequer|check(ed)?\b/.test(lower)) style = 'checker';
  else if (/chevron/.test(lower)) style = 'chevron';
  else if (/diagonal|swoosh|slash/.test(lower)) style = 'diagonal';
  else if (/fire|rescue/.test(lower) && !/police/.test(lower)) style = 'fire';
  else if (/ambulance|ems|paramedic/.test(lower)) style = 'ems';
  else if (/plain|solid|no stripe/.test(lower)) style = 'plain';
  notes.push(`Style: ${style}`);

  // base colour: "<colour> base/body/background" else first colour
  const cols = findColours(prompt);
  let base = null;
  const baseM = lower.match(/([a-z ]+?)\s+(?:base|body|background)/);
  if (baseM) { const c = findColours(baseM[1]); if (c.length) base = c[c.length - 1]; }
  if (!base && cols.length) base = cols[0];
  const rest = cols.filter((c) => !base || c.index !== base.index);
  const c1 = rest[0] || null; const c2 = rest[1] || null;
  const baseHex = base ? base.hex : COLOURS.white;
  const defaults = { white: ['#14307a', '#ffd400'] };
  const c1hex = c1 ? c1.hex : (defaults.white[0]); const c2hex = c2 ? c2.hex : (c1 ? c1.hex : defaults.white[1]);
  notes.push(`Base colour: ${base ? base.name : 'white (default)'}`);
  if (c1) notes.push(`Stripe colours: ${[c1, c2].filter(Boolean).map((c) => c.name).join(' + ')}`);

  // text: quoted, else known words in CAPS
  let text = null;
  const q = prompt.match(/["“']([^"”']{1,30})["”']/);
  if (q) text = q[1].toUpperCase();
  if (!text) { const caps = prompt.match(/\b([A-Z]{3,}(?:\s+[A-Z]{3,})?)\b/); if (caps && !/^(UK|US|EMS|ERLC)$/.test(caps[1])) text = caps[1]; }
  if (!text) { const w = lower.match(/\b(police|sheriff|fire|ambulance|ems|security|trooper|taxi|highway patrol|rescue|paramedic)\b/); text = w ? w[1].toUpperCase() : 'YOUR DEPT'; }
  notes.push(`Main text: ${text}`);
  const unitM = lower.match(/\b(?:unit|number|callsign)\s*#?\s*([a-z]?\d{1,3}[a-z]?)\b/); const unit = unitM ? unitM[1].toUpperCase() : '01';

  // text colour: contrast against base
  const hex = baseHex.replace('#', ''); const lum = (parseInt(hex.slice(0, 2), 16) * 299 + parseInt(hex.slice(2, 4), 16) * 587 + parseInt(hex.slice(4, 6), 16) * 114) / 1000;
  const textColor = lum > 150 ? (c1 ? c1hex : '#14307a') : '#ffffff';

  const scheme = { base: baseHex, c1: c1hex, c2: c2hex, c3: c1hex, text, textColor, unit };
  const sections = STYLES[style](scheme);
  if (/badge|crest|emblem|logo/.test(lower)) {
    for (const role of ['left', 'right']) if (sections[role] && !sections[role].some((o) => o.name === 'Badge')) sections[role].push({ type: 'ellipse', x: 0.8, y: 0.28, w: 0.1, h: 0.16, fill: c2hex, stroke: c1hex, strokeWidth: 0.008, name: 'Badge' });
    notes.push('Added a placeholder badge - upload your own crest in the Images tab and place it over it.');
  }
  return { data: { version: 1, style, sections }, understood: notes, name: `Assisted: ${text}`.slice(0, 60) };
}

module.exports = { generate, COLOURS };
