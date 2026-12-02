// Port of src/core/Completion.{h,cpp}: the logic behind the formula editors' autocomplete.
import { Category } from './library.js';
import { isAlpha, isAlnum } from './util.js';

export const CompletionKind = Object.freeze({ Function: 0, Variable: 1, Constant: 2, Parameter: 3 });

const isIdentChar = (c) => isAlnum(c) || c === '_';
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function itemForFunction(f) {
  return { kind: CompletionKind.Function, name: f.name, category: f.category, signature: f.signature(), description: f.description, argCount: f.args.length };
}
function itemForVariable(v) {
  return { kind: v.isConstant ? CompletionKind.Constant : CompletionKind.Variable, name: v.name, category: v.category, signature: '', description: v.description, argCount: 0 };
}
function parameterItem(name) {
  return { kind: CompletionKind.Parameter, name, category: Category.Variable, signature: '',
    description: 'Parameter, controlled by its knob in the Parameters panel.', argCount: 0 };
}

/** The identifier being typed: [start, end) is the whole word, prefix is what sits before the caret. */
export function wordAtCaret(text, caret) {
  const n = text.length;
  caret = clampInt(caret, 0, n);
  let start = caret;
  while (start > 0 && isIdentChar(text[start - 1])) --start;
  let end = caret;
  while (end < n && isIdentChar(text[end])) ++end;
  // Something must be typed already, and a name starts with a letter (so "2e" or "_" never completes).
  if (start === caret || !isAlpha(text[start])) return { valid: false, start: 0, end: 0, prefix: '' };
  return { valid: true, start, end, prefix: text.slice(start, caret) };
}

/** Functions, variables and parameters matching the word before the caret. Empty when nothing is worth offering. */
export function completionsAtCaret(text, caret, parameterNames, library, maxItems = 8) {
  const out = { word: wordAtCaret(text, caret), items: [] };
  if (!out.word.valid) return out;
  const prefix = out.word.prefix.toLowerCase();
  const matches = [];
  const consider = (item) => {
    const name = item.name.toLowerCase();
    const at = name.indexOf(prefix);
    if (at < 0 || (at > 0 && prefix.length < 2)) return; // anywhere in the name only once two letters are typed
    matches.push({ rank: name === prefix ? 0 : (at === 0 ? 1 : 2), item });
  };
  for (const f of library.functions()) if (!f.isSample) consider(itemForFunction(f)); // sample() comes from importing audio
  for (const v of library.variables()) consider(itemForVariable(v));
  for (const p of parameterNames) consider(parameterItem(p));

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  matches.sort((a, b) => a.rank - b.rank || a.item.name.length - b.item.name.length || cmp(a.item.name, b.item.name));

  // Nothing to add when the word is already complete: a lone variable, or a function that already has its '('.
  if (matches.length === 1 && matches[0].item.name === out.word.prefix) {
    const hasParen = out.word.end < text.length && text[out.word.end] === '(';
    if (matches[0].item.kind !== CompletionKind.Function || hasParen) return out;
  }
  for (const m of matches) {
    if (out.items.length >= maxItems) break;
    out.items.push(m.item);
  }
  return out;
}

/** The function call the caret is inside, and which of its inputs the caret is in. */
export function callAtCaret(text, caret, library) {
  caret = clampInt(caret, 0, text.length);
  let depth = 0, commas = 0;
  for (let i = caret - 1; i >= 0; --i) {
    const c = text[i];
    if (c === ')') {
      ++depth;
    } else if (c === ',' && depth === 0) {
      ++commas;
    } else if (c === '(') {
      if (depth > 0) { --depth; continue; }
      let end = i;
      while (end > 0 && text[end - 1] === ' ') --end;
      let start = end;
      while (start > 0 && isIdentChar(text[start - 1])) --start;
      if (start < end) {
        const f = library.function(text.slice(start, end));
        if (f) return { function: f, argIndex: commas, nameStart: start };
      }
      commas = 0; // plain grouping parentheses: look at the call around them
    }
  }
  return { function: null, argIndex: 0, nameStart: 0 };
}

/** Replaces the word with the item. A function gets its parentheses, with the caret inside when it has inputs. */
export function applyCompletion(text, word, item) {
  const before = text.slice(0, word.start) + item.name;
  const after = text.slice(word.end);
  if (item.kind !== CompletionKind.Function) return { text: before + after, caret: before.length };
  if (after.length > 0 && after[0] === '(') return { text: before + after, caret: before.length + 1 };
  return { text: before + '()' + after, caret: before.length + (item.argCount > 0 ? 1 : 2) };
}

/** True when typing ')' should step over the ')' after the caret instead of adding another. */
export function shouldStepOverClosingParen(text, caret) {
  if (caret < 0 || caret >= text.length || text[caret] !== ')') return false;
  let open = 0;
  for (let i = 0; i < caret; ++i) open += text[i] === '(' ? 1 : (text[i] === ')' ? -1 : 0);
  return open > 0;
}
