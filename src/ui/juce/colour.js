// juce::Colour, juce::Colours and juce::ColourGradient.
const u8 = (v) => Math.max(0, Math.min(255, v | 0));
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export class Colour {
  /** new Colour(0xffrrggbb) or new Colour(r, g, b, alpha01) */
  constructor(a = 0, g, b, alpha) {
    if (g === undefined) {
      const v = a >>> 0;
      this.a = (v >>> 24) & 255; this.r = (v >>> 16) & 255; this.g = (v >>> 8) & 255; this.b = v & 255;
    } else {
      this.r = u8(a); this.g = u8(g); this.b = u8(b);
      this.a = alpha === undefined ? 255 : (Number.isInteger(alpha) && alpha > 1 ? u8(alpha) : u8(Math.round(clamp01(alpha) * 255)));
    }
  }
  static fromRGB(r, g, b) { return new Colour(r, g, b, 255); }
  static fromRGBA(r, g, b, a) { const c = new Colour(r, g, b); c.a = u8(a); return c; }
  static fromFloatRGBA(r, g, b, a) { return Colour.fromRGBA(Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), Math.round(a * 255)); }
  static fromHSV(h, s, v, a) { return Colour.fromHSB(h, s, v, a); }
  static fromHSB(h, s, v, alpha) {
    const c = new Colour(0xff000000);
    v = clamp01(v);
    const iv = Math.round(v * 255);
    if (s <= 0) { c.r = c.g = c.b = iv; }
    else {
      s = Math.min(1, s);
      const hue = (h - Math.floor(h)) * 6.0;
      const f = hue - Math.floor(hue);
      const x = Math.round(v * (1.0 - s) * 255);
      if (hue < 1.0) { c.r = iv; c.g = Math.round(v * (1.0 - (s * (1.0 - f))) * 255); c.b = x; }
      else if (hue < 2.0) { c.r = Math.round(v * (1.0 - s * f) * 255); c.g = iv; c.b = x; }
      else if (hue < 3.0) { c.r = x; c.g = iv; c.b = Math.round(v * (1.0 - (s * (1.0 - f))) * 255); }
      else if (hue < 4.0) { c.r = x; c.g = Math.round(v * (1.0 - s * f) * 255); c.b = iv; }
      else if (hue < 5.0) { c.r = Math.round(v * (1.0 - (s * (1.0 - f))) * 255); c.g = x; c.b = iv; }
      else { c.r = iv; c.g = x; c.b = Math.round(v * (1.0 - s * f) * 255); }
    }
    c.a = u8(Math.round(clamp01(alpha === undefined ? 1 : alpha) * 255));
    return c;
  }
  static fromString(s) {
    s = String(s).trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]+$/.test(s)) return new Colour(0);
    if (s.length === 6) s = 'ff' + s;
    return new Colour(parseInt(s, 16) >>> 0);
  }
  clone() { return Colour.fromRGBA(this.r, this.g, this.b, this.a); }
  getARGB() { return ((this.a << 24) | (this.r << 16) | (this.g << 8) | this.b) >>> 0; }
  toString() { return this.getARGB().toString(16).padStart(8, '0'); }
  toDisplayString(includeAlpha = true) { const s = this.getARGB().toString(16).padStart(8, '0').toUpperCase(); return includeAlpha ? s : s.slice(2); }
  equals(o) { return o instanceof Colour && o.getARGB() === this.getARGB(); }
  getRed() { return this.r; }
  getGreen() { return this.g; }
  getBlue() { return this.b; }
  getAlpha() { return this.a; }
  getFloatRed() { return this.r / 255; }
  getFloatGreen() { return this.g / 255; }
  getFloatBlue() { return this.b / 255; }
  getFloatAlpha() { return this.a / 255; }
  isTransparent() { return this.a === 0; }
  isOpaque() { return this.a === 255; }

  withAlpha(a) {
    const c = this.clone();
    c.a = (Number.isInteger(a) && a > 1) ? u8(a) : u8(Math.round(clamp01(a) * 255));
    return c;
  }
  withMultipliedAlpha(m) { const c = this.clone(); c.a = u8(Math.round(this.a * clamp01(m))); return c; }

  getHSB() {
    const r = this.r, g = this.g, b = this.b;
    const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
    let h = 0, s = 0;
    if (hi > 0) {
      s = (hi - lo) / hi;
      if (s > 0) {
        const invDiff = 1.0 / (hi - lo);
        const red = (hi - r) * invDiff, green = (hi - g) * invDiff, blue = (hi - b) * invDiff;
        if (r === hi) h = blue - green;
        else if (g === hi) h = 2.0 + red - blue;
        else h = 4.0 + green - red;
        h /= 6.0;
        if (h < 0) h += 1.0;
      }
    }
    return { h, s, v: hi / 255 };
  }
  getHue() { return this.getHSB().h; }
  getSaturation() { return this.getHSB().s; }
  getBrightness() { return this.getHSB().v; }
  getLightness() { const hi = Math.max(this.r, this.g, this.b), lo = Math.min(this.r, this.g, this.b); return (hi + lo) / 510; }
  getPerceivedBrightness() {
    const r = this.getFloatRed(), g = this.getFloatGreen(), b = this.getFloatBlue();
    return Math.sqrt(r * r * 0.241 + g * g * 0.691 + b * b * 0.068);
  }
  withHue(h) { const c = this.getHSB(); return Colour.fromHSB(h, c.s, c.v, this.getFloatAlpha()); }
  withSaturation(s) { const c = this.getHSB(); return Colour.fromHSB(c.h, s, c.v, this.getFloatAlpha()); }
  withBrightness(v) { const c = this.getHSB(); return Colour.fromHSB(c.h, c.s, v, this.getFloatAlpha()); }
  withMultipliedBrightness(m) { const c = this.getHSB(); return Colour.fromHSB(c.h, c.s, clamp01(c.v * m), this.getFloatAlpha()); }
  withMultipliedSaturation(m) { const c = this.getHSB(); return Colour.fromHSB(c.h, clamp01(c.s * m), c.v, this.getFloatAlpha()); }
  withRotatedHue(amount) { const c = this.getHSB(); return Colour.fromHSB(c.h + amount, c.s, c.v, this.getFloatAlpha()); }

  brighter(amount = 0.4) {
    amount = 1.0 / (1.0 + amount);
    return Colour.fromRGBA(u8(255 - amount * (255 - this.r)), u8(255 - amount * (255 - this.g)), u8(255 - amount * (255 - this.b)), this.a);
  }
  darker(amount = 0.4) {
    amount = 1.0 / (1.0 + amount);
    return Colour.fromRGBA(u8(amount * this.r), u8(amount * this.g), u8(amount * this.b), this.a);
  }
  contrasting(amount = 1.0) {
    return this.overlaidWith((this.getPerceivedBrightness() >= 0.5 ? Colours.black : Colours.white).withAlpha(amount));
  }
  static contrastingPair(c1, c2) {
    const b1 = c1.getPerceivedBrightness(), b2 = c2.getPerceivedBrightness();
    let best = 0, bestDist = 0;
    for (let i = 0; i < 50; ++i) {
      const b = i * 0.02, d = Math.min(Math.abs(b - b1), Math.abs(b - b2));
      if (d > bestDist) { bestDist = d; best = b; }
    }
    return Colour.fromHSB(0, 0, best, 1);
  }

  /** Premultiplied tween, as juce::PixelARGB::tween. */
  interpolatedWith(other, proportion) {
    if (proportion <= 0) return this.clone();
    if (proportion >= 1) return other.clone();
    const amount = Math.round(proportion * 255);
    const pm = (c) => [c.a, Math.trunc((c.r * c.a + 127) / 255), Math.trunc((c.g * c.a + 127) / 255), Math.trunc((c.b * c.a + 127) / 255)];
    const p1 = pm(this), p2 = pm(other);
    const t = p1.map((v, i) => (v + (((p2[i] - v) * amount) >> 8)) & 255);
    const a = t[0];
    if (a === 0) return Colour.fromRGBA(0, 0, 0, 0);
    if (a === 255) return Colour.fromRGBA(t[1], t[2], t[3], 255);
    const m = 0xff00 / a;
    return Colour.fromRGBA(Math.min(255, (t[1] * m) >> 8), Math.min(255, (t[2] * m) >> 8), Math.min(255, (t[3] * m) >> 8), a);
  }

  overlaidWith(src) {
    const destAlpha = this.a;
    if (destAlpha <= 0) return src.clone();
    const invA = 255 - src.a;
    const resA = 255 - (((255 - destAlpha) * invA) >> 8);
    if (resA <= 0) return this.clone();
    const da = (invA * destAlpha) / resA;
    return Colour.fromRGBA(Math.trunc(src.r + (this.r - src.r) * da / 255), Math.trunc(src.g + (this.g - src.g) * da / 255),
      Math.trunc(src.b + (this.b - src.b) * da / 255), resA);
  }

  /** CSS colour string, with an extra opacity multiplier. */
  css(opacity = 1) {
    const a = (this.a / 255) * opacity;
    return 'rgba(' + this.r + ',' + this.g + ',' + this.b + ',' + (Math.round(a * 1000) / 1000) + ')';
  }
}

export const Colours = {
  transparentBlack: new Colour(0x00000000), transparentWhite: new Colour(0x00ffffff),
  black: new Colour(0xff000000), white: new Colour(0xffffffff), grey: new Colour(0xff808080),
  lightgrey: new Colour(0xffd3d3d3), darkgrey: new Colour(0xff555555), red: new Colour(0xffff0000),
  green: new Colour(0xff008000), blue: new Colour(0xff0000ff), yellow: new Colour(0xffffff00),
  orange: new Colour(0xffffa500), cyan: new Colour(0xff00ffff), magenta: new Colour(0xffff00ff),
};

export class ColourGradient {
  /** ColourGradient(c1, x1, y1, c2, x2, y2, radial) */
  constructor(c1, x1, y1, c2, x2, y2, isRadial = false) {
    if (x1 && typeof x1 === 'object') { // (c1, point1, c2, point2, radial)
      const p1 = x1, cc2 = y1, p2 = c2; isRadial = x2 || false;
      x1 = p1.x; y1 = p1.y; c2 = cc2; x2 = p2.x; y2 = p2.y;
    }
    this.x1 = x1; this.y1 = y1; this.x2 = x2; this.y2 = y2; this.isRadial = !!isRadial;
    this.stops = [{ p: 0, c: c1 }, { p: 1, c: c2 }];
  }
  static vertical(c1, y1, c2, y2) { return new ColourGradient(c1, 0, y1, c2, 0, y2, false); }
  static horizontal(c1, x1, c2, x2) { return new ColourGradient(c1, x1, 0, c2, x2, 0, false); }
  addColour(p, c) {
    p = clamp01(p);
    let i = 0;
    while (i < this.stops.length && this.stops[i].p <= p) ++i;
    this.stops.splice(i, 0, { p, c });
    return this.stops.length - 1;
  }
  clearColours() { this.stops = []; }
  getColourAtPosition(pos) {
    const s = this.stops;
    if (pos <= s[0].p) return s[0].c;
    for (let i = 1; i < s.length; ++i)
      if (pos <= s[i].p) return s[i - 1].c.interpolatedWith(s[i].c, (pos - s[i - 1].p) / Math.max(1e-9, s[i].p - s[i - 1].p));
    return s[s.length - 1].c;
  }
  multiplyOpacity(m) { for (const s of this.stops) s.c = s.c.withMultipliedAlpha(m); }
  /** A canvas gradient (in the current transform's coordinates). */
  toCanvas(ctx, opacity = 1) {
    let g;
    if (this.isRadial) g = ctx.createRadialGradient(this.x1, this.y1, 0, this.x1, this.y1, Math.max(1e-6, Math.hypot(this.x2 - this.x1, this.y2 - this.y1)));
    else g = ctx.createLinearGradient(this.x1, this.y1, this.x2, this.y2);
    for (const s of this.stops) g.addColorStop(clamp01(s.p), s.c.css(opacity));
    return g;
  }
}
