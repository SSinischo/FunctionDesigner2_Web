// Port of src/core/Parser.{h,cpp}: formula text to tree.
import { NodeKind, makeNumber, makeVariable, makeParam, makeOperator, makeCall, makeEmpty } from './node.js';
import { Library } from './library.js';
import { isDigit, isAlpha, isAlnum, isSpace } from './util.js';

const Tok = { Number: 0, Ident: 1, Op: 2, LParen: 3, RParen: 4, Comma: 5, Underscore: 6, Tilde: 7, End: 8 };

class ParseError {
  constructor(message, pos) { this.message = message; this.pos = pos; }
}

export class ParseResult {
  constructor() { this.root = null; this.error = ''; this.errorPosition = -1; }
  ok() { return this.root != null && this.error === ''; }
}

function tokenize(s) {
  const out = [];
  let i = 0;
  const push = (type, text, pos, value = 0) => out.push({ type, text, pos, value });

  while (i < s.length) {
    const c = s[i];
    const start = i;
    if (isSpace(c)) { ++i; continue; }
    if (c === '×') { push(Tok.Op, '*', start); ++i; continue; }
    if (c === '÷') { push(Tok.Op, '/', start); ++i; continue; }
    if (c === '−') { push(Tok.Op, '-', start); ++i; continue; }

    if (isDigit(c) || (c === '.' && i + 1 < s.length && isDigit(s[i + 1]))) {
      let j = i;
      while (j < s.length && isDigit(s[j])) ++j;
      if (j < s.length && s[j] === '.') {
        ++j;
        while (j < s.length && isDigit(s[j])) ++j;
      }
      if (j < s.length && (s[j] === 'e' || s[j] === 'E')) {
        let k = j + 1;
        if (k < s.length && (s[k] === '+' || s[k] === '-')) ++k;
        if (k < s.length && isDigit(s[k])) {
          while (k < s.length && isDigit(s[k])) ++k;
          j = k;
        }
      }
      const text = s.substring(i, j);
      push(Tok.Number, text, start, parseFloat(text));
      i = j;
      continue;
    }

    if (isAlpha(c) || c === '_') {
      let j = i;
      while (j < s.length && (isAlnum(s[j]) || s[j] === '_')) ++j;
      const text = s.substring(i, j);
      push(text === '_' ? Tok.Underscore : Tok.Ident, text, start);
      i = j;
      continue;
    }

    if (c === '(') { push(Tok.LParen, '(', start); ++i; continue; }
    if (c === ')') { push(Tok.RParen, ')', start); ++i; continue; }
    if (c === ',') { push(Tok.Comma, ',', start); ++i; continue; }
    if (c === '~') { push(Tok.Tilde, '~', start); ++i; continue; }

    const two = s.substr(i, 2);
    if (['<=', '>=', '==', '!=', '&&', '||', '**'].includes(two)) {
      push(Tok.Op, two === '**' ? '^' : two, start);
      i += 2;
      continue;
    }

    if ('+-*/%^<>!'.includes(c)) { push(Tok.Op, c, start); ++i; continue; }
    if (c === '=') throw new ParseError('Use == to compare (a single = is not allowed)', start);
    throw new ParseError("Unexpected character '" + c + "'", start);
  }

  push(Tok.End, '', s.length);
  return out;
}

class Parser {
  constructor(toks, lib) { this.toks = toks; this.lib = lib; this.p = 0; }
  peek() { return this.toks[this.p]; }
  next() { return this.toks[this.p++]; }
  isOp(s) { const t = this.peek(); return t.type === Tok.Op && t.text === s; }
  binary(sym, a, b) { return makeOperator(sym, [a, b]); }

  parseAll() {
    if (this.peek().type === Tok.End) throw new ParseError('The formula is empty', 0);
    const n = this.parseOr();
    if (this.peek().type !== Tok.End) {
      if (this.peek().type === Tok.RParen) throw new ParseError("Unmatched ')'", this.peek().pos);
      throw new ParseError("Unexpected '" + this.peek().text + "'", this.peek().pos);
    }
    return n;
  }

  parseOr() {
    let n = this.parseAnd();
    while (this.isOp('||')) { this.next(); n = this.binary('||', n, this.parseAnd()); }
    return n;
  }

  parseAnd() {
    let n = this.parseCompare();
    while (this.isOp('&&')) { this.next(); n = this.binary('&&', n, this.parseCompare()); }
    return n;
  }

  parseCompare() {
    let n = this.parseAdd();
    while (this.isOp('<') || this.isOp('>') || this.isOp('<=') || this.isOp('>=') || this.isOp('==') || this.isOp('!=')) {
      const sym = this.next().text;
      n = this.binary(sym, n, this.parseAdd());
    }
    return n;
  }

  parseAdd() {
    let n = this.parseMul();
    while (this.isOp('+') || this.isOp('-')) {
      const sym = this.next().text;
      n = this.binary(sym, n, this.parseMul());
    }
    return n;
  }

  startsPrimary() {
    const t = this.peek().type;
    return t === Tok.Number || t === Tok.Ident || t === Tok.LParen || t === Tok.Underscore;
  }

  parseMul() {
    let n = this.parseUnary();
    for (;;) {
      if (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
        const sym = this.next().text;
        n = this.binary(sym, n, this.parseUnary());
      } else if (this.startsPrimary()) {
        n = this.binary('*', n, this.parseUnary());
      } else break;
    }
    return n;
  }

  parseUnary() {
    if (this.isOp('-')) {
      this.next();
      const operand = this.parseUnary();
      if (operand.kind === NodeKind.Number && !operand.bypassed) {
        operand.number = -operand.number;
        return operand;
      }
      return makeOperator('neg', [operand]);
    }
    if (this.isOp('+')) { this.next(); return this.parseUnary(); }
    if (this.isOp('!')) { this.next(); return makeOperator('!', [this.parseUnary()]); }
    if (this.peek().type === Tok.Tilde) {
      this.next();
      const operand = this.parseUnary();
      if (operand.canBypass()) operand.bypassed = true;
      return operand;
    }
    return this.parsePower();
  }

  parsePower() {
    const base = this.parsePrimary();
    if (this.isOp('^')) {
      this.next();
      return this.binary('^', base, this.parseUnary());
    }
    return base;
  }

  parsePrimary() {
    const t = this.peek();
    switch (t.type) {
      case Tok.Number: return makeNumber(this.next().value);
      case Tok.Underscore: this.next(); return makeEmpty();
      case Tok.LParen: {
        const openPos = t.pos;
        this.next();
        if (this.peek().type === Tok.RParen) throw new ParseError('Empty parentheses', openPos);
        const inner = this.parseOr();
        if (this.peek().type !== Tok.RParen) throw new ParseError("Missing ')'", openPos);
        this.next();
        return inner;
      }
      case Tok.Ident: return this.parseIdentifier();
      case Tok.End: throw new ParseError('The formula ends too early', t.pos);
      default: throw new ParseError("Unexpected '" + t.text + "'", t.pos);
    }
  }

  parseIdentifier() {
    const tok = this.next();
    const name = tok.text;
    const f = this.lib.function(name);
    if (f) {
      const args = [];
      if (this.peek().type === Tok.LParen) {
        const openPos = this.peek().pos;
        this.next();
        if (this.peek().type !== Tok.RParen) {
          for (;;) {
            args.push(this.parseOr());
            if (this.peek().type === Tok.Comma) { this.next(); continue; }
            if (this.peek().type === Tok.RParen) break;
            throw new ParseError("Expected ',' or ')' in " + name + '(...)', this.peek().pos);
          }
        }
        if (this.peek().type !== Tok.RParen) throw new ParseError("Missing ')' for " + name, openPos);
        this.next();
      }
      if (args.length > f.args.length)
        throw new ParseError(name + ' takes ' + f.args.length + ' input' + (f.args.length === 1 ? '' : 's') + ': ' + f.signature(), tok.pos);
      while (args.length < f.args.length) args.push(makeEmpty());
      return makeCall(name, args);
    }
    const v = this.lib.variable(name);
    if (v != null) return makeVariable(v.name); // aliases (x, z) become the variable they stand for
    if (this.peek().type === Tok.LParen) throw new ParseError("Unknown function '" + name + "'", tok.pos);
    return makeParam(name);
  }
}

export function parseFormula(text, library = null) {
  const result = new ParseResult();
  try {
    const parser = new Parser(tokenize(text), library || Library.instance());
    result.root = parser.parseAll();
  } catch (e) {
    if (!(e instanceof ParseError)) throw e;
    result.root = null;
    result.error = e.message;
    result.errorPosition = e.pos;
  }
  return result;
}
