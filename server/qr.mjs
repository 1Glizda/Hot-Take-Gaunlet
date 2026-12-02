/**
 * Zero-dependency QR Code generator (Byte mode, ECC Level M, Versions 1..6)
 * Produces an exact clean SVG string + boolean module matrix for Big Screen Lobby.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg) {
  let p = [1];
  for (let i = 0; i < deg; i++) {
    const q = [1, GF_EXP[i]];
    const next = new Array(p.length + 1).fill(0);
    for (let a = 0; a < p.length; a++) {
      for (let b = 0; b < 2; b++) {
        next[a + b] ^= gfMul(p[a], q[b]);
      }
    }
    p = next;
  }
  return p;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Version specs for ECC Level M: [ver, size, totalDataBytes, ecBytesPerBlock, blocks, alignPositions]
const VERSION_M = [
  null,
  [1, 21, 16, 10, 1, []],
  [2, 25, 28, 16, 1, [6, 18]],
  [3, 29, 44, 26, 1, [6, 22]],
  [4, 33, 64, 18, 2, [6, 26]],
  [5, 37, 86, 24, 2, [6, 30]],
  [6, 41, 108, 16, 4, [6, 34]],
];

function chooseVersion(byteLen) {
  for (let v = 1; v < VERSION_M.length; v++) {
    const capBits = VERSION_M[v][2] * 8;
    const needed = 4 + 8 + byteLen * 8;
    if (needed <= capBits) return VERSION_M[v];
  }
  throw new Error('QR payload too long for offline URL');
}

function encodeCodewords(bytes, spec) {
  const [, , totalData, ecPerBlock, numBlocks] = spec;
  const bits = [];
  const pushBits = (val, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const capBits = totalData * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (bits.length < capBits) {
    pushBits(padBytes[pi & 1], 8);
    pi++;
  }
  const dataBytes = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
    dataBytes[i] = v;
  }

  // Split into blocks (for v1..v6 Level M all blocks have identical size: totalData % numBlocks == 0)
  const blockLen = Math.floor(totalData / numBlocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let i = 0; i < numBlocks; i++) {
    const blk = dataBytes.slice(i * blockLen, (i + 1) * blockLen);
    dataBlocks.push(blk);
    ecBlocks.push(rsEncode(blk, ecPerBlock));
  }

  const out = [];
  for (let col = 0; col < blockLen; col++) {
    for (let b = 0; b < numBlocks; b++) out.push(dataBlocks[b][col]);
  }
  for (let col = 0; col < ecPerBlock; col++) {
    for (let b = 0; b < numBlocks; b++) out.push(ecBlocks[b][col]);
  }
  return out;
}

function createMatrix(size, alignPos) {
  const mat = Array.from({ length: size }, () => new Int8Array(size)); // 0 empty, 1/-1 dark/light, 2/-2 func dark/light
  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r, cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const on =
          r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        mat[rr][cc] = on ? 2 : -2;
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0 ? 2 : -2;
    if (mat[6][i] === 0) mat[6][i] = dark;
    if (mat[i][6] === 0) mat[i][6] = dark;
  }
  // Dark module
  mat[size - 8][8] = 2;

  // Alignment patterns
  for (const r of alignPos) {
    for (const c of alignPos) {
      if (mat[r][c] !== 0) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          mat[r + dr][c + dc] = on ? 2 : -2;
        }
      }
    }
  }

  // Reserve format info strips
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      if (mat[8][i] === 0) mat[8][i] = -2;
      if (mat[i][8] === 0) mat[i][8] = -2;
    }
  }
  for (let i = 0; i < 8; i++) {
    if (mat[8][size - 1 - i] === 0) mat[8][size - 1 - i] = -2;
    if (mat[size - 1 - i][8] === 0) mat[size - 1 - i][8] = -2;
  }
  return mat;
}

function formatBits(mask) {
  // ECC M = 00 -> 5-bit data = (0 << 3) | mask
  const data = mask & 7;
  let rem = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function applyDataAndMask(baseMat, codewords, maskIdx) {
  const size = baseMat.length;
  const mat = baseMat.map((row) => new Int8Array(row));
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ][maskIdx];

  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let dir = -1;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let rowStep = 0; rowStep < size; rowStep++) {
      const r = dir === -1 ? size - 1 - rowStep : rowStep;
      for (const dc of [0, -1]) {
        const c = col + dc;
        if (mat[r][c] !== 0) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        if (maskFn(r, c)) bit ^= 1;
        mat[r][c] = bit ? 1 : -1;
      }
    }
    dir = -dir;
  }

  // Write 15-bit format string per ISO/IEC 18004 Fig. 25 (bit 14 = MSB -> bit 0 = LSB)
  const fmt = formatBits(maskIdx);
  const fbit = (b) => (((fmt >> b) & 1) ? 2 : -2);

  // Copy 1: around top-left finder
  const tlRow8Cols = [0, 1, 2, 3, 4, 5, 7, 8]; // bits 14..7
  for (let i = 0; i < tlRow8Cols.length; i++) {
    mat[8][tlRow8Cols[i]] = fbit(14 - i);
  }
  const tlCol8Rows = [7, 5, 4, 3, 2, 1, 0]; // bits 6..0
  for (let i = 0; i < tlCol8Rows.length; i++) {
    mat[tlCol8Rows[i]][8] = fbit(6 - i);
  }

  // Copy 2: bottom-left col 8 (bits 14..8) & top-right row 8 (bits 7..0)
  for (let i = 0; i < 7; i++) {
    mat[size - 1 - i][8] = fbit(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    mat[8][size - 8 + i] = fbit(7 - i);
  }
  return mat;
}

function penaltyScore(mat) {
  const n = mat.length;
  const dark = (r, c) => mat[r][c] > 0;
  let score = 0;
  // Rule 1: 5+ consecutive same color
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (dark(r, c) === dark(r, c - 1)) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (dark(r, c) === dark(r - 1, c)) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const d = dark(r, c);
      if (d === dark(r, c + 1) && d === dark(r + 1, c) && d === dark(r + 1, c + 1)) score += 3;
    }
  }
  return score;
}

export function generateQrMatrix(text) {
  const bytes = Buffer.from(text, 'utf8');
  const spec = chooseVersion(bytes.length);
  const codewords = encodeCodewords(bytes, spec);
  const base = createMatrix(spec[1], spec[5]);
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = applyDataAndMask(base, codewords, mask);
    const sc = penaltyScore(m);
    if (sc < bestScore) {
      bestScore = sc;
      best = m;
    }
  }
  return best.map((row) => Array.from(row, (v) => v > 0));
}

export function generateQrSvg(text, { dark = '#000000', light = '#FFFFFF', margin = 4 } = {}) {
  const mat = generateQrMatrix(text);
  const n = mat.length;
  const total = n + margin * 2;
  let path = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) path += `M${c + margin},${r + margin}h1v1h-1z`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
}
