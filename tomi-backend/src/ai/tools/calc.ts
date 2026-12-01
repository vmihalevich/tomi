/**
 * Arithmetic for the `calculate` tool: a recursive-descent parser over a closed grammar.
 *
 * Never eval, never Function: the input is written by a model that just read text a user
 * typed. Anything outside the grammar — a letter that is not a known name, a quote, a
 * bracket, a dot after an identifier — is a syntax error, not something to try.
 *
 *   expr    := term (('+' | '-') term)*
 *   term    := unary (('*' | '/' | '%') unary)*
 *   unary   := ('-' | '+') unary | power
 *   power   := primary ('^' unary)?          right-associative; -2^2 = -4
 *   primary := number | const | name '(' expr (',' expr)* ')' | '(' expr ')'
 */

export class CalcError extends Error {
  constructor(readonly code: 'syntax' | 'too_long' | 'too_deep' | 'unknown_name' | 'not_finite' | 'bad_arity', message: string) {
    super(message);
  }
}

export const CALC_MAX_LENGTH = 200;
export const CALC_MAX_DEPTH = 20;
const MAX_TOKENS = 120;

type Tok = { t: 'num'; v: number } | { t: 'name'; v: string } | { t: 'op'; v: string };

const CONSTS: Record<string, number> = { pi: Math.PI, 'π': Math.PI, e: Math.E };

const round = (x: number, digits = 0): number => {
  const d = Math.max(0, Math.min(12, Math.trunc(digits)));
  const f = 10 ** d;
  return Math.round(x * f) / f;
};

const FUNCS: Record<string, { arity: [number, number]; fn: (...a: number[]) => number }> = {
  sqrt: { arity: [1, 1], fn: Math.sqrt },
  abs: { arity: [1, 1], fn: Math.abs },
  round: { arity: [1, 2], fn: round },
  floor: { arity: [1, 1], fn: Math.floor },
  ceil: { arity: [1, 1], fn: Math.ceil },
  ln: { arity: [1, 1], fn: Math.log },
  log: { arity: [1, 1], fn: Math.log10 },
  exp: { arity: [1, 1], fn: Math.exp },
  sin: { arity: [1, 1], fn: Math.sin },
  cos: { arity: [1, 1], fn: Math.cos },
  tan: { arity: [1, 1], fn: Math.tan },
  min: { arity: [1, 10], fn: Math.min },
  max: { arity: [1, 10], fn: Math.max },
};

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    const num = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const name = /^(?:[a-z]+|π)/i.exec(src.slice(i));
    if (name) {
      out.push({ t: 'name', v: name[0].toLowerCase() });
      i += name[0].length;
      continue;
    }
    // the typographic signs a person (or a model quoting one) actually writes
    const op = ({ '×': '*', '·': '*', '÷': '/', '−': '-', '*': '*', '/': '/', '+': '+', '-': '-', '%': '%', '^': '^', '(': '(', ')': ')', ',': ',' } as Record<string, string>)[c];
    if (!op) throw new CalcError('syntax', `unexpected character at position ${i + 1}`);
    // `**` is the other common spelling of a power
    if (op === '*' && src[i + 1] === '*') { out.push({ t: 'op', v: '^' }); i += 2; continue; }
    out.push({ t: 'op', v: op });
    i++;
  }
  if (out.length > MAX_TOKENS) throw new CalcError('too_long', 'expression is too long');
  return out;
}

export function evaluate(expression: string): number {
  if (typeof expression !== 'string' || !expression.trim()) throw new CalcError('syntax', 'empty expression');
  if (expression.length > CALC_MAX_LENGTH) throw new CalcError('too_long', `at most ${CALC_MAX_LENGTH} characters`);
  const toks = tokenize(expression);
  let pos = 0;
  let depth = 0;

  const peek = (): Tok | undefined => toks[pos];
  const isOp = (v: string): boolean => { const t = toks[pos]; return t?.t === 'op' && t.v === v; };
  const expect = (v: string): void => {
    if (!isOp(v)) throw new CalcError('syntax', `expected "${v}"`);
    pos++;
  };
  const enter = (): void => {
    if (++depth > CALC_MAX_DEPTH) throw new CalcError('too_deep', `nesting deeper than ${CALC_MAX_DEPTH}`);
  };

  const expr = (): number => {
    let v = term();
    while (isOp('+') || isOp('-')) {
      const op = (toks[pos++] as { v: string }).v;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = unary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = (toks[pos++] as { v: string }).v;
      const r = unary();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  };
  const unary = (): number => {
    if (isOp('-') || isOp('+')) {
      const neg = (toks[pos++] as { v: string }).v === '-';
      enter();
      const v = unary();
      depth--;
      return neg ? -v : v;
    }
    return power();
  };
  const power = (): number => {
    const base = primary();
    if (isOp('^')) {
      pos++;
      enter();
      const ex = unary();
      depth--;
      return base ** ex;
    }
    return base;
  };
  const primary = (): number => {
    const t = peek();
    if (!t) throw new CalcError('syntax', 'unexpected end of expression');
    if (t.t === 'num') { pos++; return t.v; }
    if (t.t === 'op' && t.v === '(') {
      pos++;
      enter();
      const v = expr();
      expect(')');
      depth--;
      return v;
    }
    if (t.t === 'name') {
      pos++;
      if (t.v in CONSTS && !isOp('(')) return CONSTS[t.v];
      const f = Object.prototype.hasOwnProperty.call(FUNCS, t.v) ? FUNCS[t.v] : undefined;
      if (!f) throw new CalcError('unknown_name', `unknown name "${t.v.slice(0, 20)}"`);
      expect('(');
      enter();
      const args = [expr()];
      while (isOp(',')) { pos++; args.push(expr()); }
      expect(')');
      depth--;
      if (args.length < f.arity[0] || args.length > f.arity[1]) {
        throw new CalcError('bad_arity', `${t.v} takes ${f.arity[0]}${f.arity[1] > f.arity[0] ? `-${f.arity[1]}` : ''} argument(s)`);
      }
      return f.fn(...args);
    }
    throw new CalcError('syntax', `unexpected "${t.v}"`);
  };

  const v = expr();
  if (pos < toks.length) throw new CalcError('syntax', 'unexpected text after the expression');
  if (!Number.isFinite(v)) throw new CalcError('not_finite', 'the result is not a finite number');
  return v;
}

/** Twelve significant digits: enough for anything a person asks, short of float noise. */
export function formatNumber(v: number): string {
  if (Object.is(v, -0)) return '0';
  const s = Number(v.toPrecision(12));
  return String(s);
}
