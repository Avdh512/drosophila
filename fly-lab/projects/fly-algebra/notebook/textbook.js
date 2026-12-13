/* Textbook working generator.
   This is curriculum/reference material, generated from the question's
   coefficients.  It is never attributed to the fly and is always headed
   "Textbook working". */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookTextbook = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var LABEL = 'Textbook working';

  function n(v) { return Number.isFinite(v) ? v : 0; }
  function f(v, d) {
    var x = n(v);
    if (Math.abs(x) < 5e-3 && (d == null || d <= 2)) x = 0;
    return x.toFixed(d == null ? 2 : d);
  }
  function sgn(v) { return v < 0 ? '-' : '+'; }
  function signed(v, d) { return sgn(v) + ' ' + f(Math.abs(v), d); }
  function tx(v, d) { return f(v, d).replace(/−/g, '-'); }
  function step(plain, latex) { return { plain: plain, latex: latex || '' }; }

  function rootsQuad(b, c) {
    var disc = b * b - 4 * c;
    if (disc < 0) return { disc: disc, real: false };
    var r = Math.sqrt(disc);
    return { disc: disc, real: true, root: r, r1: (-b + r) / 2, r2: (-b - r) / 2 };
  }

  function textbookSteps(item) {
    if (!item || item.kind === 'progress') return [];
    var c = item.coefficients || {};
    var kind = item.kind;
    var out = [];

    if (kind === 'linear') {
      var a = n(c.a || 1), b = n(c.b), x = -b / a;
      out.push(step('Start from a·x + b = 0.', tx(a, 1) + 'x ' + signed(b, 1) + ' = 0'));
      out.push(step('Subtract b from both sides.', tx(a, 1) + 'x = ' + tx(-b, 1)));
      out.push(step('Divide both sides by a.', 'x = \\frac{' + tx(-b, 1) + '}{' + tx(a, 1) + '} = ' + tx(x)));
      out.push(step('Check: substitute the root back.', tx(a, 1) + '\\times ' + tx(x) + ' ' + signed(b, 1) + ' = 0'));
      return out;
    }

    if (kind === 'system') {
      var s = n(c.s), d = n(c.d), sx = (s + d) / 2, sy = (s - d) / 2;
      out.push(step('Add the two equations.', '(x+y)+(x-y) = ' + tx(s) + ' + ' + tx(d) + ' \\Rightarrow 2x = ' + tx(s + d)));
      out.push(step('Divide by two.', 'x = ' + tx(sx)));
      out.push(step('Subtract the equations.', '(x+y)-(x-y) = ' + tx(s) + ' - ' + tx(d) + ' \\Rightarrow 2y = ' + tx(s - d)));
      out.push(step('Divide by two.', 'y = ' + tx(sy)));
      return out;
    }

    if (kind === 'quad') {
      var bq = n(c.b), cq = n(c.c), q = rootsQuad(bq, cq);
      out.push(step('Use the discriminant.', '\\Delta = b^{2}-4c = ' + tx(bq * bq) + ' - ' + tx(4 * cq) + ' = ' + tx(q.disc)));
      if (!q.real) { out.push(step('The discriminant is negative, so there are no real roots.', '\\Delta < 0')); return out; }
      out.push(step('Take the square root.', '\\sqrt{\\Delta} = ' + tx(q.root)));
      out.push(step('Apply the quadratic formula.', 'x = \\frac{-b \\pm \\sqrt{\\Delta}}{2}'));
      out.push(step('The two roots.', 'x_1 = ' + tx(q.r1) + ',\\quad x_2 = ' + tx(q.r2)));
      return out;
    }

    if (kind === 'deriv') {
      var ad = n(c.a), nd = Math.max(1, Math.round(n(c.n)));
      out.push(step('Use the power rule.', '\\frac{d}{dx}\\left(ax^{n}\\right) = n\\,a\\,x^{n-1}'));
      out.push(step('Here n = ' + nd + ' and a = ' + f(ad, 1) + '.', 'n = ' + nd + ',\\quad a = ' + tx(ad, 1)));
      out.push(step('Multiply the coefficient by the power.', 'n\\,a = ' + nd + ' \\times ' + tx(ad, 1) + ' = ' + tx(nd * ad)));
      out.push(step('Drop the power by one.', 'n - 1 = ' + (nd - 1)));
      return out;
    }

    if (kind === 'integ') {
      var ai = n(c.a), ni = Math.max(1, Math.round(n(c.n)));
      out.push(step('Use the reverse power rule.', '\\int ax^{n}\\,dx = \\frac{a}{n+1}x^{n+1}'));
      out.push(step('Here n = ' + ni + ' and a = ' + f(ai, 1) + '.', 'n = ' + ni + ',\\quad a = ' + tx(ai, 1)));
      out.push(step('Divide by the new power.', '\\frac{' + tx(ai, 1) + '}{' + (ni + 1) + '} = ' + tx(ai / (ni + 1))));
      out.push(step('Raise the power by one.', 'n + 1 = ' + (ni + 1)));
      return out;
    }

    if (kind === 'partial') {
      var ap = n(c.a), bp = n(c.b);
      out.push(step('Hold y still and differentiate with respect to x.', '\\frac{\\partial f}{\\partial x} = 2ax'));
      out.push(step('Evaluate at x = 1.', '2a = 2(' + tx(ap, 1) + ') = ' + tx(2 * ap)));
      out.push(step('Hold x still and differentiate with respect to y.', '\\frac{\\partial f}{\\partial y} = 2by'));
      out.push(step('Evaluate at y = 1.', '2b = 2(' + tx(bp, 1) + ') = ' + tx(2 * bp)));
      return out;
    }

    if (kind === 'trig') {
      var th = n(c.th);
      out.push(step('Read the same angle on the unit circle.', '\\theta = ' + tx(th, 3) + '\\text{ rad}'));
      out.push(step('The sine is the vertical coordinate.', '\\sin\\theta = ' + tx(Math.sin(th), 3)));
      out.push(step('The cosine is the horizontal coordinate.', '\\cos\\theta = ' + tx(Math.cos(th), 3)));
      out.push(step('Check the identity.', '\\sin^{2}\\theta + \\cos^{2}\\theta = ' + tx(Math.sin(th) ** 2 + Math.cos(th) ** 2, 3)));
      return out;
    }

    if (kind === 'complex') {
      var ac = n(c.a), bc = n(c.b);
      out.push(step('Expand the square.', '(a+bi)^{2} = a^{2} + 2abi + b^{2}i^{2}'));
      out.push(step('Use i² = −1.', '= (a^{2}-b^{2}) + 2ab\\,i'));
      out.push(step('Substitute a and b.', 'a = ' + tx(ac, 1) + ',\\quad b = ' + tx(bc, 1)));
      out.push(step('The real and imaginary parts.', '\\text{real} = ' + tx(ac * ac - bc * bc) + ',\\quad \\text{imag} = ' + tx(2 * ac * bc)));
      return out;
    }

    if (kind === 'ncert') {
      var an = n(c.a || 1), bn = n(c.b), cn = n(c.c);
      out.push(step('Divide the whole equation by a.', tx(an, 1) + 'x^{2} ' + signed(bn / an, 2) + 'x ' + signed(cn / an, 2) + ' = 0'));
      var b2 = bn / an, c2 = cn / an, q2 = rootsQuad(b2, c2);
      out.push(step('Compute the discriminant.', '\\Delta = ' + tx(b2 * b2) + ' - ' + tx(4 * c2) + ' = ' + tx(q2.disc)));
      if (!q2.real) { out.push(step('The discriminant is negative, so there are no real roots.', '\\Delta < 0')); return out; }
      out.push(step('Take the square root.', '\\sqrt{\\Delta} = ' + tx(q2.root)));
      out.push(step('Use the quadratic formula.', 'x = \\frac{-b \\pm \\sqrt{\\Delta}}{2a}'));
      out.push(step('The two roots.', 'x_1 = ' + tx(q2.r1) + ',\\quad x_2 = ' + tx(q2.r2)));
      return out;
    }

    return out;
  }

  function referenceQuestion(key) {
    var base = {
      linear: { kind: 'linear', a: 1, b: -3, R: 4 },
      system: { kind: 'system', s: 7, d: 1, R: 6 },
      quad: { kind: 'quad', b: -5, c: 6, R: 6 },
      deriv: { kind: 'deriv', a: 2, n: 3, R: 6 },
      integ: { kind: 'integ', a: 3, n: 2, R: 6 },
      partial: { kind: 'partial', a: 2, b: 1, R: 6 },
      trig: { kind: 'trig', th: 1, R: 6 },
      complex: { kind: 'complex', a: 2, b: 1, R: 6 },
      ncert: { kind: 'ncert', a: 2, b: -7, c: 3, R: 8 }
    }[key];
    if (!base) return null;
    var c = {};
    if (base.kind === 'linear') { c.a = base.a; c.b = base.b; }
    if (base.kind === 'system') { c.s = base.s; c.d = base.d; }
    if (base.kind === 'quad') { c.b = base.b; c.c = base.c; }
    if (base.kind === 'deriv' || base.kind === 'integ') { c.a = base.a; c.n = base.n; }
    if (base.kind === 'partial') { c.a = base.a; c.b = base.b; }
    if (base.kind === 'trig') { c.th = base.th; }
    if (base.kind === 'complex') { c.a = base.a; c.b = base.b; }
    if (base.kind === 'ncert') { c.a = base.a; c.b = base.b; c.c = base.c; }
    return { kind: base.kind, coefficients: c, R: base.R };
  }

  return {
    LABEL: LABEL,
    textbookSteps: textbookSteps,
    referenceQuestion: referenceQuestion
  };
});
