// juce::Point and juce::Rectangle (one class for int and float rectangles).
export class Point {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  getX() { return this.x; }
  getY() { return this.y; }
  translated(dx, dy) { return new Point(this.x + dx, this.y + dy); }
  plus(p) { return new Point(this.x + p.x, this.y + p.y); }
  minus(p) { return new Point(this.x - p.x, this.y - p.y); }
  getDistanceFrom(p) { return Math.hypot(this.x - p.x, this.y - p.y); }
  getDistanceFromOrigin() { return Math.hypot(this.x, this.y); }
  toFloat() { return new Point(this.x, this.y); }
  /** JUCE angles: 0 = up, clockwise. */
  getPointOnCircumference(r, a) { return new Point(this.x + r * Math.sin(a), this.y - r * Math.cos(a)); }
  getAngleToPoint(p) { return Math.atan2(p.x - this.x, this.y - p.y); }
  toInt() { return new Point(Math.trunc(this.x), Math.trunc(this.y)); }
  roundToInt() { return new Point(Math.round(this.x), Math.round(this.y)); }
  equals(p) { return p && p.x === this.x && p.y === this.y; }
}

export class Rectangle {
  constructor(x = 0, y = 0, w = 0, h = 0) {
    if (h === undefined || (arguments.length === 2)) { this.x = 0; this.y = 0; this.w = x; this.h = y; return; }
    this.x = x; this.y = y; this.w = w; this.h = h;
  }
  static fromSize(w, h) { return new Rectangle(0, 0, w, h); }
  static leftTopRightBottom(l, t, r, b) { return new Rectangle(l, t, r - l, b - t); }
  static fromPoints(a, b) {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    return new Rectangle(x, y, Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  }
  clone() { return new Rectangle(this.x, this.y, this.w, this.h); }
  getX() { return this.x; }
  getY() { return this.y; }
  getWidth() { return this.w; }
  getHeight() { return this.h; }
  getRight() { return this.x + this.w; }
  getBottom() { return this.y + this.h; }
  getCentreX() { return this.x + this.w / 2; }
  getCentreY() { return this.y + this.h / 2; }
  getCentre() { return new Point(this.x + this.w / 2, this.y + this.h / 2); }
  getTopLeft() { return new Point(this.x, this.y); }
  getTopRight() { return new Point(this.x + this.w, this.y); }
  getBottomLeft() { return new Point(this.x, this.y + this.h); }
  getBottomRight() { return new Point(this.x + this.w, this.y + this.h); }
  getPosition() { return new Point(this.x, this.y); }
  isEmpty() { return this.w <= 0 || this.h <= 0; }
  getAspectRatio() { return this.h !== 0 ? this.w / this.h : 0; }
  equals(r) { return r && r.x === this.x && r.y === this.y && r.w === r.w && this.h === r.h && this.w === r.w; }

  withX(x) { return new Rectangle(x, this.y, this.w, this.h); }
  withY(y) { return new Rectangle(this.x, y, this.w, this.h); }
  withWidth(w) { return new Rectangle(this.x, this.y, Math.max(0, w), this.h); }
  withHeight(h) { return new Rectangle(this.x, this.y, this.w, Math.max(0, h)); }
  withSize(w, h) { return new Rectangle(this.x, this.y, w, h); }
  withPosition(x, y) { if (x instanceof Point) return new Rectangle(x.x, x.y, this.w, this.h); return new Rectangle(x, y, this.w, this.h); }
  withZeroOrigin() { return new Rectangle(0, 0, this.w, this.h); }
  withCentre(c, cy) { const x = c instanceof Point ? c.x : c, y = c instanceof Point ? c.y : cy; return new Rectangle(x - this.w / 2, y - this.h / 2, this.w, this.h); }
  withSizeKeepingCentre(w, h) { return new Rectangle(this.x + (this.w - w) / 2, this.y + (this.h - h) / 2, w, h); }
  withLeft(l) { return new Rectangle(l, this.y, Math.max(0, this.getRight() - l), this.h); }
  withRight(r) { return new Rectangle(Math.min(this.x, r), this.y, Math.max(0, r - this.x), this.h); }
  withTop(t) { return new Rectangle(this.x, t, this.w, Math.max(0, this.getBottom() - t)); }
  withBottom(b) { return new Rectangle(this.x, Math.min(this.y, b), this.w, Math.max(0, b - this.y)); }
  withTrimmedLeft(a) { return this.withLeft(this.x + a); }
  withTrimmedRight(a) { return this.withWidth(this.w - a); }
  withTrimmedTop(a) { return this.withTop(this.y + a); }
  withTrimmedBottom(a) { return this.withHeight(this.h - a); }
  translated(dx, dy) { return new Rectangle(this.x + dx, this.y + dy, this.w, this.h); }
  reduced(dx, dy = dx) {
    const nw = this.w - dx * 2, nh = this.h - dy * 2;
    if (nw < 0 || nh < 0) return new Rectangle(this.x + this.w / 2 - Math.max(0, nw) / 2, this.y + this.h / 2 - Math.max(0, nh) / 2, Math.max(0, nw), Math.max(0, nh));
    return new Rectangle(this.x + dx, this.y + dy, nw, nh);
  }
  expanded(dx, dy = dx) { return new Rectangle(this.x - dx, this.y - dy, Math.max(0, this.w + dx * 2), Math.max(0, this.h + dy * 2)); }
  setBounds(x, y, w, h) { this.x = x; this.y = y; this.w = w; this.h = h; }
  setX(x) { this.x = x; }
  setY(y) { this.y = y; }
  setWidth(w) { this.w = w; }
  setHeight(h) { this.h = h; }
  setLeft(l) { this.w = Math.max(0, this.getRight() - l); this.x = l; }
  setRight(r) { this.x = Math.min(this.x, r); this.w = r - this.x; }
  setTop(t) { this.h = Math.max(0, this.getBottom() - t); this.y = t; }
  setBottom(b) { this.y = Math.min(this.y, b); this.h = b - this.y; }
  setCentre(cx, cy) { if (cx instanceof Point) { cy = cx.y; cx = cx.x; } this.x = cx - this.w / 2; this.y = cy - this.h / 2; }
  setSize(w, h) { this.w = w; this.h = h; }
  reduce(dx, dy = dx) { const r = this.reduced(dx, dy); this.setBounds(r.x, r.y, r.w, r.h); }
  expand(dx, dy = dx) { const r = this.expanded(dx, dy); this.setBounds(r.x, r.y, r.w, r.h); }
  translate(dx, dy) { this.x += dx; this.y += dy; }

  removeFromTop(a) { a = Math.min(Math.max(0, a), this.h); const r = new Rectangle(this.x, this.y, this.w, a); this.y += a; this.h -= a; return r; }
  removeFromBottom(a) { a = Math.min(Math.max(0, a), this.h); const r = new Rectangle(this.x, this.y + this.h - a, this.w, a); this.h -= a; return r; }
  removeFromLeft(a) { a = Math.min(Math.max(0, a), this.w); const r = new Rectangle(this.x, this.y, a, this.h); this.x += a; this.w -= a; return r; }
  removeFromRight(a) { a = Math.min(Math.max(0, a), this.w); const r = new Rectangle(this.x + this.w - a, this.y, a, this.h); this.w -= a; return r; }

  contains(px, py) {
    if (px instanceof Point) { py = px.y; px = px.x; }
    if (px instanceof Rectangle) { const o = px; return o.x >= this.x && o.y >= this.y && o.getRight() <= this.getRight() && o.getBottom() <= this.getBottom(); }
    return px >= this.x && py >= this.y && px < this.x + this.w && py < this.y + this.h;
  }
  intersects(o) { return this.x < o.getRight() && o.x < this.getRight() && this.y < o.getBottom() && o.y < this.getBottom() && this.w > 0 && this.h > 0 && o.w > 0 && o.h > 0; }
  getIntersection(o) {
    const l = Math.max(this.x, o.x), t = Math.max(this.y, o.y), r = Math.min(this.getRight(), o.getRight()), b = Math.min(this.getBottom(), o.getBottom());
    return r > l && b > t ? new Rectangle(l, t, r - l, b - t) : new Rectangle(0, 0, 0, 0);
  }
  getUnion(o) {
    if (o.isEmpty()) return this.clone();
    if (this.isEmpty()) return o.clone();
    const l = Math.min(this.x, o.x), t = Math.min(this.y, o.y);
    return new Rectangle(l, t, Math.max(this.getRight(), o.getRight()) - l, Math.max(this.getBottom(), o.getBottom()) - t);
  }
  constrainedWithin(area) {
    const w = Math.min(this.w, area.w), h = Math.min(this.h, area.h);
    const x = Math.min(Math.max(this.x, area.x), area.getRight() - w), y = Math.min(Math.max(this.y, area.y), area.getBottom() - h);
    return new Rectangle(x, y, w, h);
  }
  getProportion(px, py, pw, ph) {
    return new Rectangle(this.x + this.w * px, this.y + this.h * py, this.w * pw, this.h * ph);
  }
  toFloat() { return this.clone(); }
  toNearestInt() { return new Rectangle(Math.round(this.x), Math.round(this.y), Math.round(this.w), Math.round(this.h)); }
  toNearestIntEdges() { const l = Math.round(this.x), t = Math.round(this.y); return new Rectangle(l, t, Math.round(this.getRight()) - l, Math.round(this.getBottom()) - t); }
  getSmallestIntegerContainer() { const l = Math.floor(this.x), t = Math.floor(this.y); return new Rectangle(l, t, Math.ceil(this.getRight()) - l, Math.ceil(this.getBottom()) - t); }
  toType() { return this.clone(); }
  /** juce::Rectangle<int> arithmetic: truncates like the int type. */
  toInt() { return new Rectangle(Math.trunc(this.x), Math.trunc(this.y), Math.trunc(this.w), Math.trunc(this.h)); }
  getRelativePoint(fx, fy) { return new Point(this.x + this.w * fx, this.y + this.h * fy); }
  getConstrainedPoint(p) { return new Point(Math.min(Math.max(p.x, this.x), this.getRight()), Math.min(Math.max(p.y, this.y), this.getBottom())); }
}
