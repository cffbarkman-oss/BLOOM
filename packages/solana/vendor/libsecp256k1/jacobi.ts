/**
 * Jacobi symbol modulo p = 2^255 - 19. MODIFIED: adapted to TypeScript from libsecp256k1 v0.8.0,
 * src/modinv64_impl.h (posdivsteps_62_var, update_fg_62_var and jacobi64_maybe_var).
 *
 * Copyright (c) 2013 Pieter Wuille
 * Copyright (c) 2020 Peter Dettman
 * Distributed under the MIT software license, see ../LICENSE. What was changed: ../README.md.
 */

const P = 2n ** 255n - 19n;

// jacobiModP holds its integers as ten 26-bit limbs, lowest first, and handles 26 bits per batch.
const LIMBS = 10;
const LIMB_BITS = 26;
const LIMB = 2 ** LIMB_BITS;

function toLimbs(value: bigint): Float64Array {
  const limbs = new Float64Array(LIMBS);
  for (let i = 0; i < LIMBS; i += 2) {
    const pair = Number(BigInt.asUintN(2 * LIMB_BITS, value >> BigInt(LIMB_BITS * i)));
    const high = Math.floor(pair / LIMB);
    limbs[i] = pair - high * LIMB;
    limbs[i + 1] = high;
  }
  return limbs;
}

const P_LIMBS = toLimbs(P);
/**
 * Random inputs settle in about 26 to 34 batches. A few special ones (p - 8, for example) converge far more
 * slowly; those run out here and take the slower fallback, with the same answer.
 */
const MAX_BATCHES = 64;

/**
 * Jacobi symbol (a / p) for 0 < a < p: 1 when a is a non-zero square mod p, -1 when it is not (p is
 * prime, so this is the Legendre symbol that Euler's criterion computes). Returns 0, "not decided",
 * when `maxBatches` run out first. For src/ed25519.ts and this package's tests only.
 *
 * Starts from f = p, g = a and keeps three facts true: f is odd and positive, g is not negative and
 * coprime to f, and (a / p) = (g / f), negated when `flips` is odd. Three moves, each an exact identity:
 * - g even: g becomes g / 2^z. For odd z this negates the symbol when f is 3 or 5 mod 8.
 * - g odd: swap f and g. Quadratic reciprocity: this negates the symbol when both are 3 mod 4.
 * - g becomes g + w * f. The symbol depends on g mod f only, so nothing changes.
 * At f = 1 the symbol (g / 1) is 1 and only `flips` is left. An answer therefore never rests on
 * how fast the loop converges; `eta` only picks the moves that make it converge (the positive-divstep
 * variant of Bernstein-Yang safegcd).
 *
 * The moves for the next 26 divisions by two depend on the low bits of f and g alone, so they run
 * on 32-bit integers and are collected in a matrix: 2^26 * f' = u * f + v * g, 2^26 * g' = q * f + r * g.
 * The entries are never negative and u + v and q + r are at most 2^26, so every sum below stays under
 * 2^53 and is exact. With i divisions left the low words are still right in their lowest i + 6 bits, more than
 * the 3 bits the sign rules and the i bits the moves read. f and g never grow past p.
 */
export function jacobiModP(a: bigint, maxBatches: number = MAX_BATCHES): number {
  const f = Float64Array.from(P_LIMBS);
  const g = toLimbs(a);
  let used = LIMBS;
  let eta = -1;
  let flips = 0;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    let fLow = (f[0] as number) | ((f[1] as number) << LIMB_BITS);
    let gLow = (g[0] as number) | ((g[1] as number) << LIMB_BITS);
    let u = 1;
    let v = 0;
    let q = 0;
    let r = 1;
    let left = LIMB_BITS;
    for (;;) {
      const marked = gLow | (-1 << left); // stops the count of trailing zeros at `left`
      const zeros = 31 - Math.clz32(marked & -marked);
      gLow >>= zeros;
      u *= 1 << zeros;
      v *= 1 << zeros;
      eta -= zeros;
      left -= zeros;
      flips ^= zeros & ((fLow >> 1) ^ (fLow >> 2));
      if (left === 0) break;
      if (eta < 0) {
        eta = -eta;
        let swap = fLow; fLow = gLow; gLow = swap;
        swap = u; u = q; q = swap;
        swap = v; v = r; r = swap;
        flips ^= (fLow & gLow) >> 1;
      }
      // f * (f^2 - 2) is -1 / f mod 64 for odd f, so this w clears up to 6 low bits of g + w * f.
      const bits = Math.min(eta + 1, left, 6);
      const w = Math.imul(Math.imul(fLow, gLow), Math.imul(fLow, fLow) - 2) & ((1 << bits) - 1);
      gLow = (gLow + Math.imul(fLow, w)) | 0;
      q += u * w;
      r += v * w;
    }

    // Apply the matrix. The lowest limb of each sum is 0 by construction; dropping it divides by 2^26.
    let fCarry = (u * (f[0] as number) + v * (g[0] as number)) / LIMB;
    let gCarry = (q * (f[0] as number) + r * (g[0] as number)) / LIMB;
    for (let i = 1; i < used; i += 1) {
      const fSum = fCarry + u * (f[i] as number) + v * (g[i] as number);
      const gSum = gCarry + q * (f[i] as number) + r * (g[i] as number);
      fCarry = Math.floor(fSum / LIMB);
      gCarry = Math.floor(gSum / LIMB);
      f[i - 1] = fSum - fCarry * LIMB;
      g[i - 1] = gSum - gCarry * LIMB;
    }
    f[used - 1] = fCarry;
    g[used - 1] = gCarry;
    while (used > 1 && f[used - 1] === 0 && g[used - 1] === 0) used -= 1;

    if (f[0] === 1) {
      let top = used - 1;
      while (top > 0 && f[top] === 0) top -= 1;
      if (top === 0) return (flips & 1) === 0 ? 1 : -1;
    }
  }
  return 0;
}
