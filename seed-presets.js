'use strict';
/**
 * Built-in presets. These are *generic, original* layouts (colours, stripes, text) - not copies of any real
 * agency's or game's artwork. Everything is stored as editable layout data relative to each template's content box:
 *   sections: { left|right|front|back|top|other: [ object, ... ] }
 * Coordinates are fractions (0..1) of the section's content box so a preset works on any vehicle, whatever its template size.
 * Object kinds: rect{x,y,w,h,fill,angle,opacity}, ellipse{x,y,w,h,fill,stroke,strokeWidth}, polygon{points,fill},
 *               line{x1,y1,x2,y2,stroke,strokeWidth}, text{cx,cy,size,text,fill,font,bold,angle,spacing}
 */
const { get, insert } = require('./db');
const { publicId } = require('./security');

const R = (x, y, w, h, fill, extra = {}) => ({ type: 'rect', x, y, w, h, fill, ...extra });
const T = (cx, cy, size, text, fill, extra = {}) => ({ type: 'text', cx, cy, size, text, fill, font: 'Arial Black', bold: true, ...extra });
const P = (points, fill, extra = {}) => ({ type: 'polygon', points, fill, ...extra });
const E = (x, y, w, h, fill, extra = {}) => ({ type: 'ellipse', x, y, w, h, fill, ...extra });

function checker(y, h, cols, c1, c2, rows = 2) {
  const out = []; const cw = 1 / cols; const rh = h / rows;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(R(c * cw, y + r * rh, cw + 0.0005, rh + 0.0005, (r + c) % 2 ? c2 : c1, { name: `Checker ${r + 1}-${c + 1}` }));
  return out;
}
function chevrons(y, h, count, c1, c2, flip) {
  const out = []; const bh = h / count;
  for (let i = 0; i < count; i++) {
    const top = y + i * bh; const mid = top + bh * 0.5;
    const pts = flip ? [[0, top], [0.5, mid], [1, top], [1, top + bh * 0.5], [0.5, top + bh], [0, top + bh * 0.5]] : [[0, top + bh * 0.5], [0.5, top], [1, top + bh * 0.5], [1, top + bh], [0.5, mid + bh * 0.5], [0, top + bh]];
    out.push(P(pts, i % 2 ? c2 : c1, { name: `Chevron ${i + 1}` }));
  }
  return out;
}

const STYLES = {
  checker(s) {
    const side = (word) => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), ...checker(0.5, 0.16, 14, s.c1, s.c2), R(0, 0.66, 1, 0.025, s.c3, { name: 'Accent line' }), T(0.5, 0.36, 0.13, word, s.textColor, { name: 'Department name' }), E(0.82, 0.3, 0.1, 0.16, s.c1, { name: 'Badge', stroke: s.c2, strokeWidth: 0.008 })];
    return { left: side(s.text), right: side(s.text), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), ...checker(0.58, 0.14, 8, s.c1, s.c2), T(0.5, 0.35, 0.12, s.text, s.textColor, { name: 'Department name' })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), ...checker(0.55, 0.16, 8, s.c1, s.c2), T(0.5, 0.32, 0.12, s.text, s.textColor, { name: 'Department name' })], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.5, 0.14, s.unit || 'P1', s.textColor, { name: 'Roof ID' })] };
  },
  band(s) {
    const side = () => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.52, 1, 0.14, s.c1, { name: 'Main stripe' }), R(0, 0.68, 1, 0.025, s.c2, { name: 'Accent stripe' }), T(0.5, 0.37, 0.13, s.text, s.textColor, { name: 'Department name' }), T(0.14, 0.4, 0.09, s.unit || '01', s.textColor, { name: 'Unit number' })];
    return { left: side(), right: side(), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.6, 1, 0.12, s.c1, { name: 'Main stripe' }), T(0.5, 0.38, 0.11, s.text, s.textColor, { name: 'Department name' })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.58, 1, 0.12, s.c1, { name: 'Main stripe' }), T(0.5, 0.36, 0.12, s.text, s.textColor, { name: 'Department name' })], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.5, 0.14, s.unit || '01', s.textColor, { name: 'Roof ID' })] };
  },
  chevron(s) {
    const side = () => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.55, 1, 0.1, s.c1, { name: 'Main stripe' }), P([[0.82, 0.55], [1, 0.55], [1, 0.65], [0.92, 0.65]], s.c2, { name: 'Rear flash' }), T(0.45, 0.38, 0.13, s.text, s.textColor, { name: 'Department name' })];
    return { left: side(), right: side(), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.62, 1, 0.1, s.c1, { name: 'Main stripe' }), T(0.5, 0.4, 0.11, s.text, s.textColor, { name: 'Department name' })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), ...chevrons(0.5, 0.42, 6, s.c1, s.c2, false), T(0.5, 0.3, 0.12, s.text, s.textColor, { name: 'Department name' })], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.5, 0.14, s.unit || '01', s.textColor, { name: 'Roof ID' })] };
  },
  diagonal(s) {
    const side = () => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), P([[0.05, 1], [0.38, 0.38], [0.52, 0.38], [0.2, 1]], s.c1, { name: 'Swoosh 1' }), P([[0.24, 1], [0.54, 0.38], [0.6, 0.38], [0.3, 1]], s.c2, { name: 'Swoosh 2' }), T(0.72, 0.52, 0.12, s.text, s.textColor, { name: 'Department name' })];
    return { left: side(), right: side(), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), P([[0, 0.8], [0.5, 0.5], [1, 0.8], [1, 1], [0, 1]], s.c1, { name: 'Lower wedge' }), T(0.5, 0.3, 0.11, s.text, s.textColor, { name: 'Department name' })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), P([[0, 0.8], [0.5, 0.5], [1, 0.8], [1, 1], [0, 1]], s.c1, { name: 'Lower wedge' }), T(0.5, 0.3, 0.12, s.text, s.textColor, { name: 'Department name' })], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.5, 0.14, s.unit || '01', s.textColor, { name: 'Roof ID' })] };
  },
  plain(s) {
    const side = () => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.45, 0.14, s.text, s.textColor, { name: 'Department name' })];
    return { left: side(), right: side(), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.45, 0.12, s.text, s.textColor, { name: 'Department name' })], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' })] };
  },
  fire(s) {
    const side = () => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.62, 1, 0.38, s.c1, { name: 'Lower body' }), R(0, 0.6, 1, 0.025, s.c2, { name: 'Gold stripe' }), T(0.5, 0.4, 0.14, s.text, s.textColor, { name: 'Department name' }), T(0.14, 0.78, 0.1, s.unit || 'E1', s.textColor2 || s.textColor, { name: 'Unit number' })];
    return { left: side(), right: side(), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.65, 1, 0.35, s.c1, { name: 'Lower body' }), T(0.5, 0.35, 0.11, s.text, s.textColor, { name: 'Department name' })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), ...chevrons(0.45, 0.5, 8, s.c2, s.base, true)], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.5, 0.14, s.unit || 'E1', s.textColor, { name: 'Roof ID' })] };
  },
  ems(s) {
    const side = () => [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.58, 1, 0.12, s.c1, { name: 'Main stripe' }), R(0, 0.72, 1, 0.03, s.c2, { name: 'Accent stripe' }), E(0.7, 0.2, 0.14, 0.24, s.c2, { name: 'Emblem' }), T(0.35, 0.38, 0.12, s.text, s.textColor, { name: 'Department name' })];
    return { left: side(), right: side(), front: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), R(0, 0.6, 1, 0.1, s.c1, { name: 'Main stripe' }), T(0.5, 0.38, 0.1, s.text, s.textColor, { name: 'Department name', angle: 0 })], back: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), ...chevrons(0.5, 0.45, 6, s.c1, s.c2, false)], top: [R(0, 0, 1, 1, s.base, { name: 'Base colour' }), T(0.5, 0.5, 0.14, s.unit || 'M1', s.textColor, { name: 'Roof ID' })] };
  },
};

// [category, name, description, style, colours]
const W = '#f4f6f8'; const K = '#10131a';
const SCHEMES = [
  ['Police', 'Black & White Classic', 'Black doors on white body', 'diagonal', { base: W, c1: K, c2: '#c8102e', text: 'POLICE', textColor: K, unit: '12' }],
  ['Police', 'Blue Stripe Patrol', 'White with blue stripe', 'band', { base: W, c1: '#123f9a', c2: '#c8102e', text: 'POLICE', textColor: '#123f9a', unit: '21' }],
  ['Police', 'Stealth Gray', 'Gray with subtle reflective stripe', 'band', { base: '#555b63', c1: '#2a2e35', c2: '#c8cdd4', text: 'POLICE', textColor: '#ffffff', unit: '33' }],
  ['Police', 'Dark Blue Interceptor', 'Dark blue with white swoosh', 'diagonal', { base: '#0f2557', c1: W, c2: '#c8102e', text: 'POLICE', textColor: W, unit: '45' }],
  ['Sheriff', 'Tan & Brown', 'Tan body, brown stripe', 'band', { base: '#cdb48b', c1: '#4a3220', c2: '#e6d3ad', text: 'SHERIFF', textColor: '#4a3220', unit: 'S1' }],
  ['Sheriff', 'Green & White', 'White with green stripes', 'band', { base: W, c1: '#1c6b38', c2: '#d4af37', text: 'SHERIFF', textColor: '#1c6b38', unit: 'S2' }],
  ['Sheriff', 'Black Star', 'Black with gold stripe', 'band', { base: K, c1: '#d4af37', c2: W, text: 'SHERIFF', textColor: '#d4af37', unit: 'S3' }],
  ['Sheriff', 'Rural Gray', 'Gray with orange stripe', 'diagonal', { base: '#808790', c1: '#ee7d12', c2: W, text: 'SHERIFF', textColor: K, unit: 'S4' }],
  ['State Trooper', 'Trooper Blue', 'Solid blue with gold lettering', 'plain', { base: '#14275a', text: 'STATE TROOPER', textColor: '#e0b43c' }],
  ['State Trooper', 'Trooper Two-Tone', 'Gray lower, white upper', 'band', { base: W, c1: '#6e7480', c2: '#14275a', text: 'STATE TROOPER', textColor: '#14275a', unit: 'T9' }],
  ['State Trooper', 'Trooper Black & Gold', 'Black with gold chevrons', 'chevron', { base: K, c1: '#d4af37', c2: '#d4af37', text: 'TROOPER', textColor: '#d4af37', unit: 'T7' }],
  ['State Trooper', 'Trooper Tan', 'Tan with navy stripe', 'band', { base: '#c9b690', c1: '#14275a', c2: '#e0b43c', text: 'STATE TROOPER', textColor: '#14275a', unit: 'T5' }],
  ['Highway Patrol', 'Highway Black & White', 'Black hood and doors on white', 'diagonal', { base: W, c1: K, c2: '#f2b705', text: 'HIGHWAY PATROL', textColor: K, unit: 'H1' }],
  ['Highway Patrol', 'Highway Tan & Green', 'Tan with green stripe', 'band', { base: '#cdbb94', c1: '#235a3a', c2: '#f2b705', text: 'HIGHWAY PATROL', textColor: '#235a3a', unit: 'H2' }],
  ['Highway Patrol', 'Highway Blue Chevron', 'Blue with reflective chevrons', 'chevron', { base: '#173c80', c1: W, c2: '#f2b705', text: 'HIGHWAY PATROL', textColor: W, unit: 'H3' }],
  ['Highway Patrol', 'Highway Silver', 'Silver with red stripe', 'band', { base: '#c5cad2', c1: '#b0121b', c2: '#14275a', text: 'HIGHWAY PATROL', textColor: '#14275a', unit: 'H4' }],
  ['Fire Department', 'Fire Red & White', 'Red upper, white lower', 'fire', { base: '#c1121f', c1: W, c2: '#d4af37', text: 'FIRE DEPT', textColor: W, textColor2: '#c1121f', unit: 'E1' }],
  ['Fire Department', 'Fire Lime Yellow', 'Hi-vis lime with red band', 'fire', { base: '#d4e600', c1: '#c1121f', c2: W, text: 'FIRE RESCUE', textColor: '#c1121f', textColor2: W, unit: 'E2' }],
  ['Fire Department', 'Fire All Red', 'Red with chrome-look stripe', 'band', { base: '#b3101c', c1: '#d9dde3', c2: '#d4af37', text: 'FIRE', textColor: '#ffffff', unit: 'E3' }],
  ['Fire Department', 'Fire Black Truck', 'Black with red stripe', 'band', { base: K, c1: '#c1121f', c2: W, text: 'FIRE RESCUE', textColor: '#ffffff', unit: 'E4' }],
  ['EMS', 'EMS Star Blue', 'White with blue stripe and star emblem', 'ems', { base: W, c1: '#1b6ec2', c2: '#1b6ec2', text: 'EMS', textColor: '#1b6ec2', unit: 'M1' }],
  ['EMS', 'EMS Orange', 'White with orange stripes', 'ems', { base: W, c1: '#ff7a00', c2: '#14275a', text: 'EMS', textColor: '#14275a', unit: 'M2' }],
  ['EMS', 'EMS Green', 'White with green stripes', 'ems', { base: W, c1: '#1c8a4e', c2: '#14275a', text: 'PARAMEDIC', textColor: '#1c8a4e', unit: 'M3' }],
  ['EMS', 'EMS Dark Response', 'Dark with hi-vis stripe', 'band', { base: '#1f2630', c1: '#c6e600', c2: W, text: 'EMS', textColor: '#c6e600', unit: 'M4' }],
  ['Ambulance', 'Ambulance White & Red', 'White with red stripes', 'ems', { base: W, c1: '#c1121f', c2: '#c1121f', text: 'AMBULANCE', textColor: '#c1121f', unit: 'A2' }],
  ['Ambulance', 'Ambulance Chevron Rear', 'White with orange-red rear chevrons', 'chevron', { base: W, c1: '#e8480c', c2: '#ffd400', text: 'AMBULANCE', textColor: '#e8480c', unit: 'A3' }],
  ['Ambulance', 'Ambulance Blue', 'Blue and white', 'ems', { base: W, c1: '#1b4faf', c2: '#ffd400', text: 'AMBULANCE', textColor: '#1b4faf', unit: 'A4' }],
  ['Security', 'Security Black & Yellow', 'Black with yellow band', 'band', { base: K, c1: '#ffd400', c2: W, text: 'SECURITY', textColor: '#ffd400', unit: 'SEC' }],
  ['Security', 'Security White & Navy', 'White with navy stripe', 'band', { base: W, c1: '#14275a', c2: '#ffd400', text: 'SECURITY', textColor: '#14275a', unit: 'SEC' }],
  ['Security', 'Security Red', 'Red with white text', 'plain', { base: '#a8111c', text: 'SECURITY', textColor: W }],
  ['Security', 'Security Gray', 'Gray with green accent', 'band', { base: '#7b828c', c1: '#2bb36a', c2: W, text: 'SECURITY', textColor: W, unit: 'SEC' }],
  ['Civilian', 'Taxi Yellow', 'Yellow cab with checker band', 'checker', { base: '#ffcc00', c1: K, c2: '#ffcc00', c3: K, text: 'TAXI', textColor: K, unit: 'T1' }],
  ['Civilian', 'Delivery White', 'Plain white with blue lettering', 'plain', { base: W, text: 'DELIVERY', textColor: '#1b4faf' }],
  ['Civilian', 'Roadside Recovery', 'Orange with black stripe', 'band', { base: '#ff7a00', c1: K, c2: W, text: 'RECOVERY', textColor: K, unit: 'R1' }],
  ['Civilian', 'Rideshare Black', 'Black with teal stripe', 'band', { base: '#111418', c1: '#2dd4bf', c2: W, text: 'RIDESHARE', textColor: '#2dd4bf', unit: '07' }],
  ['Custom Departments', 'Starter: Solid Base + Name', 'Clean starting point - recolour and rename', 'plain', { base: '#e9edf1', text: 'YOUR DEPT', textColor: '#14275a' }],
  ['Custom Departments', 'Starter: Racing Stripes', 'Twin racing stripes over a base colour', 'band', { base: '#14275a', c1: W, c2: '#2dd4bf', text: 'YOUR DEPT', textColor: W, unit: '01' }],
  ['Custom Departments', 'Starter: Chevron Rear', 'Rear chevrons with side stripe', 'chevron', { base: W, c1: '#c1121f', c2: '#14275a', text: 'YOUR DEPT', textColor: '#14275a', unit: '01' }],
  ['Custom Departments', 'Starter: Diagonal Swoosh', 'Diagonal swoosh stripes', 'diagonal', { base: '#e9edf1', c1: '#14275a', c2: '#2dd4bf', text: 'YOUR DEPT', textColor: '#14275a', unit: '01' }],
];

function buildPreset([category, name, description, style, colours]) {
  return { category, name, description, data: { version: 1, style, sections: STYLES[style](colours) } };
}

function seedPresets() {
  // Older databases may still hold non-ER:LC built-ins (UK styles, Battenburg): retire them and rename the US category.
  try {
    const { run } = require('./db');
    run("UPDATE presets SET status = 'removed' WHERE is_system = 1 AND status != 'removed' AND (category = 'UK Police' OR name LIKE '%Battenburg%')");
    run("UPDATE presets SET category = 'Police' WHERE is_system = 1 AND category = 'US Police'");
  } catch { /* fresh database */ }
  if (get('SELECT 1 FROM presets WHERE is_system = 1 LIMIT 1')) return 0;
  for (const s of SCHEMES) {
    const p = buildPreset(s);
    insert('INSERT INTO presets(public_id, name, category, description, author_id, is_system, vehicle_scope, data, status) VALUES (?,?,?,?,NULL,1,?,?,?)', publicId(), p.name, p.category, p.description, '*', JSON.stringify(p.data), 'published');
  }
  return SCHEMES.length;
}

module.exports = { seedPresets, SCHEMES, buildPreset, STYLES };
