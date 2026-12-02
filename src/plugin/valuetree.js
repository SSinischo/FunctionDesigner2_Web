// A small juce::ValueTree stand-in, with the same XML form (so .fd2patch files are shared with the desktop app).
export class ValueTree {
  constructor(type = '') { this.type = type; this.props = new Map(); this.children = []; }
  isValid() { return this.type !== ''; }
  hasType(t) { return this.type === t; }
  setProperty(k, v) { this.props.set(k, v); return this; }
  hasProperty(k) { return this.props.has(k); }
  getProperty(k, def = undefined) { return this.props.has(k) ? this.props.get(k) : def; }
  getString(k, def = '') { const v = this.getProperty(k); return v === undefined ? def : String(v); }
  getNumber(k, def = 0) { const v = this.getProperty(k); if (v === undefined) return def; const n = parseFloat(v); return Number.isFinite(n) ? n : def; }
  getInt(k, def = 0) { const v = this.getProperty(k); if (v === undefined) return def; const n = parseInt(v, 10); return Number.isFinite(n) ? n : def; }
  getBool(k, def = false) {
    const v = this.getProperty(k);
    if (v === undefined) return def;
    if (typeof v === 'boolean') return v;
    const s = String(v).trim().toLowerCase();
    return s === 'true' || s === '1' || (parseFloat(s) || 0) !== 0;
  }
  appendChild(c) { this.children.push(c); return this; }
  getChildWithName(t) { return this.children.find((c) => c.type === t) || new ValueTree(); }

  static valueText(v) {
    if (typeof v === 'boolean') return v ? '1' : '0';
    return String(v);
  }

  toXml(indent = '') {
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
    let s = indent + '<' + this.type;
    for (const [k, v] of this.props) s += ' ' + k + '="' + esc(ValueTree.valueText(v)) + '"';
    if (this.children.length === 0) return s + '/>';
    s += '>\n';
    for (const c of this.children) s += c.toXml(indent + '  ') + '\n';
    return s + indent + '</' + this.type + '>';
  }

  toXmlDocument() { return '<?xml version="1.0" encoding="UTF-8"?>\n\n' + this.toXml() + '\n'; }

  static fromElement(el) {
    const t = new ValueTree(el.tagName);
    for (const a of el.attributes) t.props.set(a.name, a.value);
    for (const c of el.children) t.children.push(ValueTree.fromElement(c));
    return t;
  }

  static fromXmlString(text) {
    try {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length > 0) return null;
      return ValueTree.fromElement(doc.documentElement);
    } catch { return null; }
  }
}
