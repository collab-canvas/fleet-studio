'use strict';
/**
 * Allowlist SVG sanitiser. Uploaded SVGs are rewritten so only drawing primitives and presentation attributes survive.
 * No scripts, event handlers, external references, foreignObject, style blocks, DOCTYPE/ENTITY declarations.
 */
const TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'use', 'title', 'desc', 'pattern', 'symbol', 'image']);
const CANON = { lineargradient: 'linearGradient', radialgradient: 'radialGradient', clippath: 'clipPath' };
const ATTRS = new Set(['id', 'class', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'points', 'transform', 'viewbox', 'preserveaspectratio',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset',
  'opacity', 'clip-path', 'clip-rule', 'mask', 'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform', 'fx', 'fy', 'patternunits', 'patterntransform', 'patterncontentunits',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'dx', 'dy', 'xmlns', 'xmlns:xlink', 'version', 'href', 'xlink:href', 'display', 'visibility', 'spreadmethod', 'maskunits', 'clippathunits']);
const CAMEL = { viewbox: 'viewBox', preserveaspectratio: 'preserveAspectRatio', gradientunits: 'gradientUnits', gradienttransform: 'gradientTransform', patternunits: 'patternUnits', patterntransform: 'patternTransform', patterncontentunits: 'patternContentUnits', spreadmethod: 'spreadMethod', maskunits: 'maskUnits', clippathunits: 'clipPathUnits' };

class SvgError extends Error { constructor(m) { super(m); this.status = 400; } }

function safeValue(name, value) {
  const v = value.trim();
  if (/(javascript:|expression\(|@import|<|\bon\w+\s*=)/i.test(v)) return null;
  if (name === 'href' || name === 'xlink:href') {
    if (v.startsWith('#')) return v;
    if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
    return null;      // no external references
  }
  // url() may only point to local ids
  const urls = v.match(/url\(([^)]*)\)/gi) || [];
  for (const u of urls) if (!/^url\(\s*['"]?#[\w-]+['"]?\s*\)$/i.test(u)) return null;
  return v;
}

function sanitizeSvg(input) {
  let text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input);
  if (text.length > 2 * 1024 * 1024) throw new SvgError('SVG is larger than 2MB');
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(text)) throw new SvgError('SVG contains unsupported declarations');
  text = text.replace(/<\?xml[^>]*\?>/gi, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (m, c) => c.replace(/[<>&]/g, ''));
  if (!/<svg[\s>]/i.test(text)) throw new SvgError('File is not an SVG');
  const re = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let out = ''; let last = 0; let m; const stack = [];
  const textOk = () => stack.some((t) => t === 'text' || t === 'tspan' || t === 'title' || t === 'desc');
  const addText = (s) => { if (textOk()) out += s.replace(/[<>]/g, '').replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;'); };
  let skipDepth = 0;
  while ((m = re.exec(text))) {
    const between = text.slice(last, m.index); last = re.lastIndex;
    if (!skipDepth) addText(between);
    const closing = m[1] === '/'; const tag = m[2].toLowerCase(); const selfClose = m[4] === '/';
    const allowed = TAGS.has(tag);
    if (!allowed) {
      // drop the element and everything inside it (script/style/foreignObject/etc.)
      if (!closing && !selfClose) skipDepth++;
      else if (closing && skipDepth) skipDepth--;
      continue;
    }
    if (skipDepth) continue;
    if (closing) { out += `</${CANON[tag] || tag}>`; stack.pop(); continue; }
    let attrs = '';
    const attrRe = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let am;
    while ((am = attrRe.exec(m[3]))) {
      const name = am[1].toLowerCase();
      if (name.startsWith('on') || !ATTRS.has(name)) continue;
      if ((tag === 'use' || tag === 'image') && !(name === 'href' || name === 'xlink:href') && false) continue;
      const val = safeValue(name, am[2] !== undefined ? am[2] : am[3]);
      if (val === null) continue;
      attrs += ` ${CAMEL[name] || name}="${val.replace(/"/g, '&quot;')}"`;
    }
    if (tag === 'svg' && !/xmlns=/.test(attrs)) attrs += ' xmlns="http://www.w3.org/2000/svg"';
    out += `<${CANON[tag] || tag}${attrs}${selfClose ? '/' : ''}>`;
    if (!selfClose) stack.push(tag);
  }
  if (!skipDepth) addText(text.slice(last));
  while (stack.length) { const t = stack.pop(); out += `</${CANON[t] || t}>`; }
  if (!/^<svg[\s>]/.test(out.trim())) throw new SvgError('Could not read SVG content');
  return out.trim();
}

module.exports = { sanitizeSvg, SvgError };
