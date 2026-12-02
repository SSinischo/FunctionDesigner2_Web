// Port of src/core/Printer.{h,cpp}: tree to formula text, with a span per node.
import { NodeKind } from './node.js';
import { Library } from './library.js';
import { fmtG } from './util.js';

export function formatNumber(v) {
  if (!Number.isFinite(v)) return '0';
  if (v === 0) return '0';
  if (Math.abs(v) < 1e12 && v === Math.floor(v)) return v.toFixed(0);
  return fmtG(v, 6);
}

const kLeafPrecedence = 10;
const kUnaryPrecedence = 6;

function precedenceOf(n, lib) {
  if (n.bypassed) return kLeafPrecedence;
  if (n.kind === NodeKind.Number) return n.number < 0 ? kUnaryPrecedence : kLeafPrecedence;
  if (n.kind === NodeKind.Operator) {
    const o = lib.operatorFor(n);
    if (o) return o.precedence;
  }
  return kLeafPrecedence;
}

export class PrintResult {
  constructor() { this.text = ''; this.spans = []; }
  nodeAt(offset) {
    let best = 0, bestLen = 1 << 30;
    for (const s of this.spans) {
      if (offset >= s.start && offset < s.end && (s.end - s.start) <= bestLen) { best = s.id; bestLen = s.end - s.start; }
    }
    return best;
  }
  spanFor(id) { return this.spans.find((s) => s.id === id) || null; }
}

class Printer {
  constructor(lib) { this.lib = lib; this.result = new PrintResult(); }

  print(n) {
    const r = this.result;
    const span = { id: n.id, start: r.text.length, end: 0, kind: n.kind };
    r.spans.push(span);
    if (n.bypassed && n.canBypass()) {
      r.text += '~';
      if (n.kind === NodeKind.Operator) { r.text += '('; this.printBody(n); r.text += ')'; }
      else this.printBody(n);
    } else {
      this.printBody(n);
    }
    span.end = r.text.length;
  }

  printChild(child, parens) {
    if (parens) { this.result.text += '('; this.print(child); this.result.text += ')'; }
    else this.print(child);
  }

  printBody(n) {
    const r = this.result;
    switch (n.kind) {
      case NodeKind.Number: r.text += formatNumber(n.number); break;
      case NodeKind.Variable:
      case NodeKind.Param: r.text += n.name; break;
      case NodeKind.Empty: r.text += '_'; break;
      case NodeKind.Call: {
        r.text += n.name + '(';
        let last = n.children.length;
        while (last > 0 && n.children[last - 1] && n.children[last - 1].kind === NodeKind.Empty) --last;
        for (let i = 0; i < last; ++i) {
          if (i > 0) r.text += ', ';
          if (n.children[i]) this.print(n.children[i]);
          else r.text += '_';
        }
        r.text += ')';
        break;
      }
      case NodeKind.Operator: {
        const def = this.lib.operatorFor(n);
        const prec = def ? def.precedence : kUnaryPrecedence;
        const rightAssoc = def != null && def.rightAssoc;
        if (n.children.length === 1) {
          const c = n.children[0];
          r.text += n.name === 'neg' ? '-' : n.name;
          const cp = precedenceOf(c, this.lib);
          this.printChild(c, cp < kUnaryPrecedence || (c.kind === NodeKind.Number && c.number < 0)
            || (c.kind === NodeKind.Operator && c.children.length === 1));
          break;
        }
        if (n.children.length !== 2) { r.text += '_'; break; }
        const a = n.children[0], b = n.children[1];
        const pa = precedenceOf(a, this.lib), pb = precedenceOf(b, this.lib);
        this.printChild(a, pa < prec || (pa === prec && rightAssoc));
        if (n.name === '^') r.text += '^';
        else r.text += ' ' + n.name + ' ';
        this.printChild(b, pb < prec || (pb === prec && !rightAssoc));
        break;
      }
    }
  }
}

export function printFormula(root) {
  const p = new Printer(Library.instance());
  p.print(root);
  return p.result;
}

export function toText(root) { return printFormula(root).text; }
