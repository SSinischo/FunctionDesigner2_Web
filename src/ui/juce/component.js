// juce::Component and its world: mouse/keyboard dispatch, focus, repainting, timers, drag and drop.
import { Rectangle, Point } from './geometry.js';
import { Graphics } from './graphics.js';

export const MouseCursor = Object.freeze({
  NormalCursor: 'default', PointingHandCursor: 'pointer', DraggingHandCursor: 'grabbing', IBeamCursor: 'text',
  CrosshairCursor: 'crosshair', UpDownResizeCursor: 'ns-resize', LeftRightResizeCursor: 'ew-resize',
  UpDownLeftRightResizeCursor: 'move', CopyingCursor: 'copy', NoCursor: 'none', WaitCursor: 'wait',
});

export class ModifierKeys {
  constructor(flags = 0) { this.flags = flags; }
  static shiftModifier = 1; static ctrlModifier = 2; static altModifier = 4; static leftButtonModifier = 16;
  static rightButtonModifier = 32; static middleButtonModifier = 64; static commandModifier = 8;
  static popupMenuClickModifier = 32; static noModifiers = 0;
  static current = new ModifierKeys();
  static fromEvent(e, buttons = null) {
    let f = 0;
    if (e.shiftKey) f |= 1;
    if (e.ctrlKey) f |= 2;
    if (e.altKey) f |= 4;
    if (e.metaKey || e.ctrlKey) f |= 8;
    const b = buttons ?? e.buttons ?? 0;
    if (b & 1) f |= 16;
    if (b & 2) f |= 32;
    if (b & 4) f |= 64;
    return new ModifierKeys(f);
  }
  isShiftDown() { return (this.flags & 1) !== 0; }
  isCtrlDown() { return (this.flags & 2) !== 0; }
  isAltDown() { return (this.flags & 4) !== 0; }
  isCommandDown() { return (this.flags & 8) !== 0; }
  isLeftButtonDown() { return (this.flags & 16) !== 0; }
  isRightButtonDown() { return (this.flags & 32) !== 0; }
  isMiddleButtonDown() { return (this.flags & 64) !== 0; }
  isPopupMenu() { return (this.flags & 32) !== 0; }
  isAnyMouseButtonDown() { return (this.flags & 112) !== 0; }
  isAnyModifierKeyDown() { return (this.flags & 15) !== 0; }
  getRawFlags() { return this.flags; }
  withoutMouseButtons() { return new ModifierKeys(this.flags & 15); }
}

export class KeyPress {
  // As in JUCE, keys without a character carry extendedKeyModifier, so none of them equals a typed character
  // (otherwise '(' would be downKey, '.' deleteKey, '&' upKey...).
  static extendedKeyModifier = 0x10000;
  static spaceKey = 32; static escapeKey = 27; static returnKey = 13; static tabKey = 9; static backspaceKey = 8;
  static deleteKey = 0x10000 | 46; static insertKey = 0x10000 | 45; static upKey = 0x10000 | 38; static downKey = 0x10000 | 40;
  static leftKey = 0x10000 | 37; static rightKey = 0x10000 | 39; static pageUpKey = 0x10000 | 33; static pageDownKey = 0x10000 | 34;
  static homeKey = 0x10000 | 36; static endKey = 0x10000 | 35; static F1Key = 0x10000 | 112; static F2Key = 0x10000 | 113;
  constructor(code = 0, mods = new ModifierKeys(), ch = '') {
    this.code = code; this.mods = mods instanceof ModifierKeys ? mods : new ModifierKeys(mods); this.ch = ch;
  }
  static fromEvent(e) {
    const K = KeyPress;
    const map = { ' ': K.spaceKey, Escape: K.escapeKey, Enter: K.returnKey, Tab: K.tabKey, Delete: K.deleteKey, Backspace: K.backspaceKey,
      Insert: K.insertKey, ArrowUp: K.upKey, ArrowDown: K.downKey, ArrowLeft: K.leftKey, ArrowRight: K.rightKey, PageUp: K.pageUpKey,
      PageDown: K.pageDownKey, Home: K.homeKey, End: K.endKey, F1: K.F1Key, F2: K.F2Key };
    let code = map[e.key];
    let ch = e.key.length === 1 ? e.key : '';
    if (code === undefined) {
      if (e.key.length === 1) {
        // JUCE gives letter keys as their upper-case code; the character keeps the shift state.
        const c = e.key;
        code = /[a-z]/i.test(c) ? c.toUpperCase().charCodeAt(0) : c.charCodeAt(0);
        if (e.code && /^Digit\d$/.test(e.code)) code = e.code.charCodeAt(5);
      } else code = e.keyCode ? (K.extendedKeyModifier | e.keyCode) : 0;
    }
    return new KeyPress(code, ModifierKeys.fromEvent(e, 0).withoutMouseButtons(), ch);
  }
  getKeyCode() { return this.code; }
  getModifiers() { return this.mods; }
  getTextCharacter() { return this.ch; }
  isKeyCode(c) { return this.code === c; }
  /** Matches juce::KeyPress (code, mods): letters compare case-insensitively. */
  matches(code, mods = 0) {
    if (typeof code === 'string') code = code.toUpperCase().charCodeAt(0);
    const m = mods instanceof ModifierKeys ? mods.flags : mods;
    const norm = (f) => (f & 1) | ((f & 10) ? 8 : 0) | (f & 4);
    return this.code === code && norm(this.mods.flags) === norm(m);
  }
}

export class MouseEvent {
  constructor(o) { Object.assign(this, o); }
  get position() { return new Point(this.x, this.y); }
  getPosition() { return new Point(Math.trunc(this.x), Math.trunc(this.y)); }
  getMouseDownPosition() { return new Point(this.mouseDownX, this.mouseDownY); }
  getMouseDownX() { return this.mouseDownX; }
  getMouseDownY() { return this.mouseDownY; }
  getDistanceFromDragStart() { return Math.round(Math.hypot(this.x - this.mouseDownX, this.y - this.mouseDownY)); }
  getDistanceFromDragStartX() { return this.x - this.mouseDownX; }
  getDistanceFromDragStartY() { return this.y - this.mouseDownY; }
  getOffsetFromDragStart() { return new Point(this.x - this.mouseDownX, this.y - this.mouseDownY); }
  mouseWasDraggedSinceMouseDown() { return this.wasDragged; }
  mouseWasClicked() { return !this.wasDragged; }
  getNumberOfClicks() { return this.clicks; }
  getScreenPosition() { return new Point(this.screenX, this.screenY); }
  /** The same event with coordinates relative to another component. */
  getEventRelativeTo(c) {
    const o = c.getScreenPosition();
    return new MouseEvent({ ...this, eventComponent: c, x: this.screenX - o.x, y: this.screenY - o.y,
      mouseDownX: this.downScreenX - o.x, mouseDownY: this.downScreenY - o.y });
  }
}

let desktop = null;
export function getDesktop() { return desktop; }

/** Base of everything on screen. Subclasses override paint(g), resized(), mouse*(e), keyPressed(key). */
export class Component {
  constructor(name = '') {
    this.name = name;
    this.bounds = new Rectangle();
    this.children = [];
    this.parent = null;
    this.visible = false;
    this.enabled = true;
    this.interceptsSelf = true;
    this.interceptsChildren = true;
    this.wantsFocus = false;
    this.alwaysOnTop = false;
    this.cursor = MouseCursor.NormalCursor;
    this.tooltip = '';
    this.alpha = 1;
    this.lookAndFeel = null;
    this.mouseListeners = [];
    this.timerId = null;
    this.properties = {};
  }

  // ---- hierarchy ----------------------------------------------------------------------
  addAndMakeVisible(c, zOrder = -1) { this.addChildComponent(c, zOrder); c.setVisible(true); return c; }
  addChildComponent(c, zOrder = -1) {
    if (c.parent) c.parent.removeChildComponent(c);
    c.parent = this;
    if (zOrder < 0 || zOrder >= this.children.length) this.children.push(c); else this.children.splice(zOrder, 0, c);
    this.sortAlwaysOnTop();
    c.parentHierarchyChanged();
    c.repaint();
    return c;
  }
  removeChildComponent(c) {
    const i = this.children.indexOf(c);
    if (i < 0) return;
    if (desktop) desktop.componentRemoved(c);
    this.repaintArea(c.bounds);
    this.children.splice(i, 1);
    c.parent = null;
    c.parentHierarchyChanged();
  }
  removeAllChildren() { for (const c of [...this.children]) this.removeChildComponent(c); }
  getParentComponent() { return this.parent; }
  getChildren() { return this.children; }
  getNumChildComponents() { return this.children.length; }
  getChildComponent(i) { return this.children[i] || null; }
  getTopLevelComponent() { let c = this; while (c.parent) c = c.parent; return c; }
  isParentOf(c) { while (c) { c = c.parent; if (c === this) return true; } return false; }
  findParentComponentOfClass(cls) { let p = this.parent; while (p) { if (p instanceof cls) return p; p = p.parent; } return null; }
  sortAlwaysOnTop() {
    const normal = this.children.filter((c) => !c.alwaysOnTop), top = this.children.filter((c) => c.alwaysOnTop);
    this.children = normal.concat(top);
  }
  toFront() {
    if (!this.parent) return;
    const p = this.parent;
    p.children.splice(p.children.indexOf(this), 1);
    p.children.push(this);
    p.sortAlwaysOnTop();
    this.repaint();
  }
  toBack() { if (!this.parent) return; const p = this.parent; p.children.splice(p.children.indexOf(this), 1); p.children.unshift(this); p.sortAlwaysOnTop(); this.repaint(); }
  setAlwaysOnTop(b) { this.alwaysOnTop = b; if (this.parent) this.parent.sortAlwaysOnTop(); }
  parentHierarchyChanged() {}

  // ---- geometry -------------------------------------------------------------------------
  getX() { return this.bounds.x; }
  getY() { return this.bounds.y; }
  getWidth() { return this.bounds.w; }
  getHeight() { return this.bounds.h; }
  getRight() { return this.bounds.getRight(); }
  getBottom() { return this.bounds.getBottom(); }
  getBounds() { return this.bounds.clone(); }
  getLocalBounds() { return new Rectangle(0, 0, this.bounds.w, this.bounds.h); }
  getPosition() { return new Point(this.bounds.x, this.bounds.y); }
  setBounds(x, y, w, h) {
    if (x instanceof Rectangle) { ({ x, y, w, h } = x); }
    x = Math.round(x); y = Math.round(y); w = Math.max(0, Math.round(w)); h = Math.max(0, Math.round(h));
    const b = this.bounds;
    const moved = b.x !== x || b.y !== y, sized = b.w !== w || b.h !== h;
    if (!moved && !sized) return;
    if (this.parent) this.parent.repaintArea(b);
    this.bounds = new Rectangle(x, y, w, h);
    this.repaint();
    if (sized) this.resized();
    if (moved) this.moved();
  }
  setSize(w, h) { this.setBounds(this.bounds.x, this.bounds.y, w, h); }
  setTopLeftPosition(x, y) { if (x instanceof Point) { y = x.y; x = x.x; } this.setBounds(x, y, this.bounds.w, this.bounds.h); }
  setCentrePosition(x, y) { this.setBounds(x - this.bounds.w / 2, y - this.bounds.h / 2, this.bounds.w, this.bounds.h); }
  centreWithSize(w, h) { const p = this.parent; this.setBounds(((p ? p.getWidth() : w) - w) / 2, ((p ? p.getHeight() : h) - h) / 2, w, h); }
  resized() {}
  moved() {}
  /** Position of this component's origin in canvas coordinates. */
  getScreenPosition() { let x = 0, y = 0; for (let c = this; c; c = c.parent) { x += c.bounds.x; y += c.bounds.y; } return new Point(x, y); }
  getScreenBounds() { const p = this.getScreenPosition(); return new Rectangle(p.x, p.y, this.bounds.w, this.bounds.h); }
  getLocalPoint(source, pt) {
    const a = source ? source.getScreenPosition() : new Point(), b = this.getScreenPosition();
    return new Point(pt.x + a.x - b.x, pt.y + a.y - b.y);
  }
  getLocalArea(source, r) { const p = this.getLocalPoint(source, r.getPosition()); return new Rectangle(p.x, p.y, r.w, r.h); }
  localPointToGlobal(pt) { const o = this.getScreenPosition(); return new Point(pt.x + o.x, pt.y + o.y); }
  localAreaToGlobal(r) { const o = this.getScreenPosition(); return r.translated(o.x, o.y); }
  getMouseXYRelative() { const d = desktop; if (!d) return new Point(); const o = this.getScreenPosition(); return new Point(d.mouseX - o.x, d.mouseY - o.y); }
  contains(pt) { return this.getLocalBounds().contains(pt) && this.hitTest(pt.x, pt.y); }
  hitTest(x, y) { return true; }
  reallyContains(pt) { return this.contains(pt); }

  // ---- state ----------------------------------------------------------------------------
  setVisible(v) {
    if (this.visible === v) return;
    this.visible = v;
    if (this.parent) this.parent.repaintArea(this.bounds);
    if (!v && desktop) desktop.componentHidden(this);
    this.visibilityChanged();
  }
  isVisible() { return this.visible; }
  isShowing() { for (let c = this; c; c = c.parent) { if (!c.visible) return false; if (!c.parent) return c === (desktop && desktop.root); } return false; }
  visibilityChanged() {}
  setEnabled(e) { if (this.enabled !== e) { this.enabled = e; this.enablementChanged(); this.repaint(); } }
  isEnabled() { for (let c = this; c; c = c.parent) if (!c.enabled) return false; return true; }
  enablementChanged() {}
  setInterceptsMouseClicks(self, children) { this.interceptsSelf = self; this.interceptsChildren = children; }
  setMouseCursor(c) { this.cursor = c; if (desktop) desktop.updateCursor(); }
  setTooltip(t) { this.tooltip = t || ''; }
  getTooltip() { return this.tooltip; }
  setAlpha(a) { this.alpha = a; this.repaint(); }
  getAlpha() { return this.alpha; }
  setName(n) { this.name = n; }
  getName() { return this.name; }
  setComponentID(id) { this.componentID = id; }
  setOpaque() {}
  setBufferedToImage() {}
  setPaintingIsUnclipped() {}
  setRepaintsOnMouseActivity(b) { this.repaintsOnMouseActivity = b; }
  setLookAndFeel(l) { this.lookAndFeel = l; this.repaint(); }
  getLookAndFeel() { for (let c = this; c; c = c.parent) if (c.lookAndFeel) return c.lookAndFeel; return desktop ? desktop.defaultLookAndFeel : null; }
  isMouseOver(includeChildren = false) {
    if (!desktop || !desktop.hover) return false;
    return desktop.hover === this || (includeChildren && this.isParentOf(desktop.hover));
  }
  isMouseOverOrDragging(includeChildren = false) { return this.isMouseOver(includeChildren) || this.isMouseButtonDown(); }
  isMouseButtonDown() { return !!(desktop && desktop.captured === this); }
  addMouseListener(l, wantsChildEvents) { this.mouseListeners.push({ l, wantsChildEvents }); }
  removeMouseListener(l) { this.mouseListeners = this.mouseListeners.filter((m) => m.l !== l); }

  // ---- painting -------------------------------------------------------------------------
  repaint(x, y, w, h) {
    if (x instanceof Rectangle) this.repaintArea(x);
    else if (x !== undefined) this.repaintArea(new Rectangle(x, y, w, h));
    else this.repaintArea(this.getLocalBounds());
  }
  repaintArea(localRect) {
    if (!desktop || !this.visible) return;
    const p = this.getScreenPosition();
    desktop.invalidate(localRect.translated(p.x, p.y));
  }
  paint(g) {}
  paintOverChildren(g) {}
  paintEntireComponent(g, clip) {
    if (!this.visible || this.bounds.w <= 0 || this.bounds.h <= 0) return;
    const local = clip.translated(-this.bounds.x, -this.bounds.y).getIntersection(this.getLocalBounds());
    if (local.isEmpty()) return;
    g.saveState();
    g.ctx.translate(this.bounds.x, this.bounds.y);
    const savedClip = g.state.clipBounds;
    g.state.clipBounds = null;
    g.ctx.beginPath(); g.ctx.rect(0, 0, this.bounds.w, this.bounds.h); g.ctx.clip();
    g.state.clipBounds = local.clone();
    if (this.alpha < 1) g.ctx.globalAlpha *= this.alpha;
    try {
      g.saveState();
      this.paint(g);
      g.restoreState();
      for (const c of this.children) if (c.visible && c.bounds.intersects(local)) c.paintEntireComponent(g, local);
      g.saveState();
      this.paintOverChildren(g);
      g.restoreState();
    } catch (err) { console.error(err); }
    g.state.clipBounds = savedClip;
    g.restoreState();
  }
  /** A snapshot of this component (for drag images). */
  createComponentSnapshot(area = this.getLocalBounds()) {
    const c = document.createElement('canvas');
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.ceil(area.w * dpr)); c.height = Math.max(1, Math.ceil(area.h * dpr));
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr); ctx.translate(-area.x, -area.y);
    const g = new Graphics(ctx);
    const saved = this.bounds; this.bounds = new Rectangle(0, 0, saved.w, saved.h);
    const vis = this.visible; this.visible = true;
    this.paintEntireComponent(g, area);
    this.bounds = saved; this.visible = vis;
    return { canvas: c, width: area.w, height: area.h };
  }

  // ---- input ----------------------------------------------------------------------------
  mouseMove(e) {}
  mouseEnter(e) {}
  mouseExit(e) {}
  mouseDown(e) {}
  mouseDrag(e) {}
  mouseUp(e) {}
  mouseDoubleClick(e) {}
  mouseWheelMove(e, wheel) { if (this.parent) this.parent.mouseWheelMove(e.getEventRelativeTo(this.parent), wheel); }
  mouseMagnify(e, scale) {}
  keyPressed(key) { return false; }
  keyStateChanged(isDown) { return false; }
  setWantsKeyboardFocus(b) { this.wantsFocus = b; }
  setMouseClickGrabsKeyboardFocus(b) { this.mouseClickGrabsFocus = b; }
  getWantsKeyboardFocus() { return this.wantsFocus; }
  grabKeyboardFocus() { if (desktop) desktop.setFocus(this); }
  giveAwayKeyboardFocus() { if (desktop && desktop.focus === this) desktop.setFocus(null); }
  hasKeyboardFocus(trueIfChild = false) {
    if (!desktop || !desktop.focus) return false;
    return desktop.focus === this || (trueIfChild && this.isParentOf(desktop.focus));
  }
  focusGained() {}
  focusLost() {}
  static getCurrentlyFocusedComponent() { return desktop ? desktop.focus : null; }

  // ---- timers (juce::Timer) ---------------------------------------------------------------
  startTimer(ms) { this.stopTimer(); this.timerInterval = ms; this.timerId = setInterval(() => { try { this.timerCallback(); } catch (e) { console.error(e); } }, Math.max(4, ms)); }
  startTimerHz(hz) { this.startTimer(Math.round(1000 / hz)); }
  stopTimer() { if (this.timerId !== null) { clearInterval(this.timerId); this.timerId = null; } }
  isTimerRunning() { return this.timerId !== null; }
  getTimerInterval() { return this.timerId !== null ? this.timerInterval : 0; }
  timerCallback() {}
}

/** juce::Timer for non-components. */
export class Timer {
  constructor(callback = null) { this.id = null; if (callback) this.timerCallback = callback; }
  startTimer(ms) { this.stopTimer(); this.interval = ms; this.id = setInterval(() => this.timerCallback(), Math.max(4, ms)); }
  startTimerHz(hz) { this.startTimer(Math.round(1000 / hz)); }
  stopTimer() { if (this.id !== null) { clearInterval(this.id); this.id = null; } }
  isTimerRunning() { return this.id !== null; }
  timerCallback() {}
  static callAfterDelay(ms, fn) { setTimeout(fn, ms); }
}

export function callAsync(fn) { setTimeout(fn, 0); }

/** juce::DragAndDropTarget::SourceDetails */
export class SourceDetails {
  constructor(description, sourceComponent, localPosition) {
    this.description = description; this.sourceComponent = sourceComponent; this.localPosition = localPosition;
  }
}

/** The canvas host: the root component, event routing, focus, tooltips and repainting. */
export class Desktop {
  constructor(canvas, root, defaultLookAndFeel) {
    desktop = this;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.root = root;
    this.defaultLookAndFeel = defaultLookAndFeel;
    this.dirty = null;
    this.frame = 0;
    this.hover = null; this.captured = null; this.focus = null;
    this.mouseX = -1; this.mouseY = -1;
    this.down = null;
    this.lastClick = { time: 0, x: 0, y: 0, comp: null, count: 0 };
    this.drag = null; // { description, source, image, offset, target }
    this.modalStack = [];
    this.overlays = [];
    this.scale = 1; this.minWidth = 0; this.minHeight = 0; this.resizeListeners = [];
    this.tooltipListeners = [];
    root.visible = true;
    this.installEvents();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** Below this size the whole UI is scaled down to fit the window (the desktop editor's resize limits). */
  setMinimumSize(w, h) { this.minWidth = w; this.minHeight = h; this.resize(); }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const iw = window.innerWidth, ih = window.innerHeight;
    const scale = Math.min(1, this.minWidth ? iw / this.minWidth : 1, this.minHeight ? ih / this.minHeight : 1);
    const w = Math.round(iw / scale), h = Math.round(ih / scale);
    this.dpr = dpr;
    this.scale = scale;
    this.canvas.style.width = iw + 'px';
    this.canvas.style.height = ih + 'px';
    this.canvas.width = Math.round(iw * dpr);
    this.canvas.height = Math.round(ih * dpr);
    this.root.setBounds(0, 0, w, h);
    this.invalidate(new Rectangle(0, 0, w, h));
    for (const f of this.resizeListeners || []) f();
  }

  invalidate(r) {
    const full = new Rectangle(0, 0, this.root.getWidth(), this.root.getHeight());
    r = r.getSmallestIntegerContainer().expanded(1).getIntersection(full);
    if (r.isEmpty()) return;
    this.dirty = this.dirty ? this.dirty.getUnion(r) : r;
    if (!this.frame) this.frame = requestAnimationFrame(() => this.paint());
  }

  paint() {
    this.frame = 0;
    const r = this.dirty;
    this.dirty = null;
    if (!r) return;
    const ctx = this.ctx;
    const k = this.dpr * (this.scale || 1);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    const g = new Graphics(ctx);
    g.state.clipBounds = r.clone();
    this.root.paintEntireComponent(g, r);
    if (this.drag && this.drag.image) {
      const d = this.drag;
      ctx.globalAlpha = 0.6;
      ctx.drawImage(d.image.canvas, this.mouseX - d.offset.x, this.mouseY - d.offset.y, d.image.width, d.image.height);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // ---- hit testing --------------------------------------------------------------------------
  componentAt(x, y, from = this.root) {
    const modal = this.modalStack.length ? this.modalStack[this.modalStack.length - 1] : null;
    const hit = this.hitIn(from, x, y);
    if (modal && hit && !(hit === modal || modal.isParentOf(hit))) return modal.blocksOutside === false ? hit : null;
    return hit;
  }
  hitIn(c, x, y) {
    if (!c.visible || !c.bounds.contains(x, y)) return null;
    const lx = x - c.bounds.x, ly = y - c.bounds.y;
    if (!c.hitTest(lx, ly)) return null;
    if (c.interceptsChildren) {
      for (let i = c.children.length - 1; i >= 0; --i) {
        const h = this.hitIn(c.children[i], lx, ly);
        if (h) return h;
      }
    }
    return c.interceptsSelf ? c : null;
  }

  makeEvent(comp, e, extra = {}) {
    const o = comp.getScreenPosition();
    const d = this.down || { x: this.mouseX, y: this.mouseY };
    return new MouseEvent({
      eventComponent: comp, originalComponent: comp,
      x: this.mouseX - o.x, y: this.mouseY - o.y, screenX: this.mouseX, screenY: this.mouseY,
      mouseDownX: d.x - o.x, mouseDownY: d.y - o.y, downScreenX: d.x, downScreenY: d.y,
      mods: extra.mods || ModifierKeys.current, clicks: extra.clicks || (this.down ? this.down.clicks : 1),
      wasDragged: this.down ? this.down.dragged : false, eventTime: performance.now(),
    });
  }

  dispatch(comp, method, ev, ...args) {
    if (!comp) return;
    if (method !== 'mouseEnter' && method !== 'mouseExit' && !comp.isEnabled()) return;
    comp[method](ev, ...args);
    for (let c = comp; c; c = c.parent)
      for (const m of c.mouseListeners)
        if (c === comp || m.wantsChildEvents) m.l[method]?.(ev.getEventRelativeTo(c), ...args);
  }

  setHover(c, e) {
    if (c === this.hover) return;
    const old = this.hover;
    this.hover = c;
    if (old && old.parent !== null || old === this.root) this.dispatch(old, 'mouseExit', this.makeEvent(old, e));
    if (old && old.repaintsOnMouseActivity) old.repaint();
    if (c) {
      this.dispatch(c, 'mouseEnter', this.makeEvent(c, e));
      if (c.repaintsOnMouseActivity) c.repaint();
    }
    this.updateCursor();
    for (const l of this.tooltipListeners) l.hoverChanged(c);
  }

  updateCursor() {
    const c = this.captured || this.hover;
    this.canvas.style.cursor = c ? (c.cursor || 'default') : 'default';
  }

  componentRemoved(c) {
    const inside = (x) => x && (x === c || c.isParentOf(x));
    if (inside(this.hover)) this.hover = null;
    if (inside(this.captured)) this.captured = null;
    if (inside(this.focus)) this.setFocus(null);
    this.modalStack = this.modalStack.filter((m) => !inside(m));
  }
  componentHidden(c) { this.componentRemoved(c); }

  setFocus(c) {
    if (c === this.focus) return;
    const old = this.focus;
    this.focus = c;
    if (old) { old.focusLost(); old.repaint(); }
    if (c) { c.focusGained(); c.repaint(); }
  }

  enterModal(c) { this.modalStack.push(c); }
  exitModal(c) { this.modalStack = this.modalStack.filter((m) => m !== c); }

  // ---- drag and drop ------------------------------------------------------------------------
  startDragging(description, source, image = null) {
    const o = source.getScreenPosition();
    const offset = image ? new Point(this.mouseX - o.x, this.mouseY - o.y) : new Point();
    this.drag = { description, source, image, offset, target: null };
    this.invalidate(new Rectangle(0, 0, this.root.getWidth(), this.root.getHeight()));
  }
  isDragAndDropActive() { return !!this.drag; }
  findDropTarget(x, y) {
    let c = this.componentAt(x, y);
    const details = (t) => new SourceDetails(this.drag.description, this.drag.source, t.getLocalPoint(null, new Point(x, y)));
    while (c) {
      if (typeof c.isInterestedInDragSource === 'function' && c.isInterestedInDragSource(details(c))) return c;
      c = c.parent;
    }
    return null;
  }
  updateDrag() {
    const d = this.drag;
    if (!d) return;
    const t = this.findDropTarget(this.mouseX, this.mouseY);
    const details = (c) => new SourceDetails(d.description, d.source, c.getLocalPoint(null, new Point(this.mouseX, this.mouseY)));
    if (t !== d.target) {
      if (d.target) d.target.itemDragExit?.(details(d.target));
      d.target = t;
      if (t) t.itemDragEnter?.(details(t));
    } else if (t) t.itemDragMove?.(details(t));
    if (d.image) this.invalidate(new Rectangle(0, 0, this.root.getWidth(), this.root.getHeight()));
  }
  endDrag(dropped) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.target) {
      const det = new SourceDetails(d.description, d.source, d.target.getLocalPoint(null, new Point(this.mouseX, this.mouseY)));
      if (dropped) d.target.itemDropped?.(det); else d.target.itemDragExit?.(det);
    }
    d.source.dragOperationEnded?.(d.description);
    this.invalidate(new Rectangle(0, 0, this.root.getWidth(), this.root.getHeight()));
  }

  // ---- DOM events -----------------------------------------------------------------------------
  installEvents() {
    const cv = this.canvas;
    const pos = (e) => { const r = cv.getBoundingClientRect(), k = this.scale || 1; this.mouseX = (e.clientX - r.left) / k; this.mouseY = (e.clientY - r.top) / k; };
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener('pointerdown', (e) => {
      pos(e);
      try { cv.setPointerCapture(e.pointerId); } catch { /* a synthetic or already-released pointer */ }
      const buttons = e.button === 2 ? 2 : e.button === 1 ? 4 : 1;
      ModifierKeys.current = ModifierKeys.fromEvent(e, buttons);
      const c = this.componentAt(this.mouseX, this.mouseY);
      for (const o of this.overlays) o.mouseDownAnywhere?.(c, e);
      if (!c) return;
      const now = performance.now(), lc = this.lastClick;
      const sameSpot = Math.hypot(lc.x - this.mouseX, lc.y - this.mouseY) < 5 && lc.comp === c && now - lc.time < 400;
      lc.count = sameSpot ? lc.count + 1 : 1;
      lc.time = now; lc.x = this.mouseX; lc.y = this.mouseY; lc.comp = c;
      this.down = { x: this.mouseX, y: this.mouseY, dragged: false, clicks: lc.count };
      this.captured = c;
      this.setHover(c, e);
      // focus: the clicked component, or its nearest parent that wants focus
      if (c.mouseClickGrabsFocus !== false) {
        let f = c;
        while (f && !f.wantsFocus) f = f.parent;
        if (f) this.setFocus(f);
        else if (this.focus && !this.focus.keepsFocusOnOutsideClick) this.setFocus(null);
      }
      const ev = this.makeEvent(c, e, { clicks: lc.count });
      this.dispatch(c, 'mouseDown', ev);
      if (lc.count === 2 && this.captured === c) this.dispatch(c, 'mouseDoubleClick', this.makeEvent(c, e, { clicks: 2 }));
      e.preventDefault();
    });
    cv.addEventListener('pointermove', (e) => {
      pos(e);
      const buttons = this.captured ? (ModifierKeys.current.flags & 112) : 0;
      ModifierKeys.current = new ModifierKeys((ModifierKeys.fromEvent(e, 0).flags & 15) | buttons);
      if (this.captured) {
        if (this.down && !this.down.dragged && Math.hypot(this.mouseX - this.down.x, this.mouseY - this.down.y) > 2) this.down.dragged = true;
        if (this.down && this.down.dragged) this.dispatch(this.captured, 'mouseDrag', this.makeEvent(this.captured, e));
        if (this.drag) this.updateDrag();
        this.updateCursor();
      } else {
        const c = this.componentAt(this.mouseX, this.mouseY);
        this.setHover(c, e);
        if (c) this.dispatch(c, 'mouseMove', this.makeEvent(c, e));
      }
    });
    const up = (e) => {
      pos(e);
      const c = this.captured;
      const ev = c ? this.makeEvent(c, e) : null;
      ModifierKeys.current = new ModifierKeys(ModifierKeys.fromEvent(e, 0).flags & 15);
      if (this.drag) this.endDrag(e.type === 'pointerup');
      this.captured = null;
      if (c && ev) { ev.mods = new ModifierKeys(ev.mods.flags); this.dispatch(c, 'mouseUp', ev); }
      this.down = null;
      const h = this.componentAt(this.mouseX, this.mouseY);
      this.setHover(h, e);
      this.updateCursor();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', (e) => { if (!this.captured) this.setHover(null, e); });
    cv.addEventListener('wheel', (e) => {
      pos(e);
      ModifierKeys.current = ModifierKeys.fromEvent(e, 0);
      const c = this.componentAt(this.mouseX, this.mouseY);
      if (!c) return;
      e.preventDefault();
      const scale = e.deltaMode === 1 ? 1 / 3 : e.deltaMode === 2 ? 3 : 1 / 100;
      const wheel = { deltaX: -e.deltaX * scale * 0.25, deltaY: -e.deltaY * scale * 0.25, isReversed: false, isSmooth: e.deltaMode === 0, isInertial: false };
      if (e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaY) < 10 && e.deltaX === 0 && c.mouseMagnify !== Component.prototype.mouseMagnify) {
        this.dispatch(c, 'mouseMagnify', this.makeEvent(c, e), Math.exp(-e.deltaY / 100));
        return;
      }
      this.dispatch(c, 'mouseWheelMove', this.makeEvent(c, e), wheel);
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      ModifierKeys.current = new ModifierKeys((ModifierKeys.current.flags & 112) | (ModifierKeys.fromEvent(e, 0).flags & 15));
      const key = KeyPress.fromEvent(e);
      let c = this.focus || this.root;
      if (this.modalStack.length && !(this.modalStack[this.modalStack.length - 1] === c || this.modalStack[this.modalStack.length - 1].isParentOf(c)))
        c = this.modalStack[this.modalStack.length - 1];
      for (; c; c = c.parent) {
        if (c.isShowing() !== false && c.keyPressed(key)) { e.preventDefault(); return; }
      }
      if (e.key === ' ' || e.key === 'Backspace' || (e.key.startsWith('Arrow'))) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      ModifierKeys.current = new ModifierKeys((ModifierKeys.current.flags & 112) | (ModifierKeys.fromEvent(e, 0).flags & 15));
      for (let c = this.focus; c; c = c.parent) if (c.keyStateChanged(false)) break;
    });
  }
}
