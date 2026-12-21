/**
 * Gerador compacto de QR Code em SVG puro (modo Byte, ECC nível M/H).
 * Permite colocar o logo da IBJP no centro mantendo leitura confiável em qualquer celular.
 */
(function (global) {
  'use strict';

  const EXP = new Array(256);
  const LOG = new Array(256);
  for (let i = 0; i < 8; i++) EXP[i] = 1 << i;
  for (let i = 8; i < 256; i++) EXP[i] = EXP[i - 4] ^ EXP[i - 5] ^ EXP[i - 6] ^ EXP[i - 8];
  for (let i = 0; i < 255; i++) LOG[EXP[i]] = i;

  function glog(n) { if (n < 1) throw new Error('glog'); return LOG[n]; }
  function gexp(n) { while (n < 0) n += 255; while (n >= 256) n -= 255; return EXP[n]; }

  class Poly {
    constructor(num, shift) {
      let off = 0;
      while (off < num.length && num[off] === 0) off++;
      this.num = new Array(num.length - off + shift);
      for (let i = 0; i < num.length - off; i++) this.num[i] = num[i + off];
    }
    get(i) { return this.num[i]; }
    len() { return this.num.length; }
    mul(e) {
      const n = new Array(this.len() + e.len() - 1).fill(0);
      for (let i = 0; i < this.len(); i++)
        for (let j = 0; j < e.len(); j++)
          n[i + j] ^= gexp(glog(this.get(i)) + glog(e.get(j)));
      return new Poly(n, 0);
    }
    mod(e) {
      if (this.len() - e.len() < 0) return this;
      const ratio = glog(this.get(0)) - glog(e.get(0));
      const n = this.num.slice();
      for (let i = 0; i < e.len(); i++) n[i] ^= gexp(glog(e.get(i)) + ratio);
      return new Poly(n, 0).mod(e);
    }
  }

  function rsGenPoly(ecLen) {
    let a = new Poly([1], 0);
    for (let i = 0; i < ecLen; i++) a = a.mul(new Poly([1, gexp(i)], 0));
    return a;
  }

  // RS blocks para ECC H (High - 30% recuperação, ideal para logo central), versões 1..10
  const RS_H = {
    1: [[1, 26, 9]],
    2: [[1, 44, 16]],
    3: [[2, 35, 13]],
    4: [[4, 25, 9]],
    5: [[2, 33, 11], [2, 34, 12]],
    6: [[4, 43, 15]],
    7: [[4, 39, 13], [1, 40, 14]],
    8: [[4, 40, 14], [2, 41, 15]],
    9: [[4, 36, 12], [4, 37, 13]],
    10: [[6, 43, 15], [2, 44, 16]]
  };

  const ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]
  };

  function bchDigit(d) { let dig = 0; while (d !== 0) { dig++; d >>>= 1; } return dig; }
  function bchTypeInfo(data) {
    let d = data << 10;
    while (bchDigit(d) - bchDigit(1335) >= 0) d ^= (1335 << (bchDigit(d) - bchDigit(1335)));
    return ((data << 10) | d) ^ 21522;
  }
  function bchTypeNumber(data) {
    let d = data << 12;
    while (bchDigit(d) - bchDigit(7973) >= 0) d ^= (7973 << (bchDigit(d) - bchDigit(7973)));
    return (data << 12) | d;
  }

  function expandRSBlocks(ver) {
    const list = [];
    for (const [count, total, data] of RS_H[ver]) {
      for (let i = 0; i < count; i++) list.push({ totalCount: total, dataCount: data });
    }
    return list;
  }

  function makeQRMatrix(text) {
    const bytes = Array.from(new TextEncoder().encode(String(text || '')));
    // Escolhe menor versão 1..10 que comporta os bytes em ECC H
    let ver = 0;
    for (let v = 1; v <= 10; v++) {
      const blocks = expandRSBlocks(v);
      const cap = blocks.reduce((s, b) => s + b.dataCount, 0);
      const lenBits = v < 10 ? 8 : 16;
      if (4 + lenBits + bytes.length * 8 <= cap * 8) { ver = v; break; }
    }
    if (!ver) ver = 10;

    const blocks = expandRSBlocks(ver);
    const totalData = blocks.reduce((s, b) => s + b.dataCount, 0);

    // Bit buffer
    const bits = [];
    const put = (num, len) => { for (let i = len - 1; i >= 0; i--) bits.push((num >>> i) & 1); };
    put(4, 4); // Byte mode
    put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach(b => put(b, 8));
    if (bits.length + 4 <= totalData * 8) put(0, 4);
    while (bits.length % 8 !== 0) bits.push(0);
    const pads = [0xEC, 0x11];
    let pi = 0;
    while (bits.length < totalData * 8) { put(pads[pi % 2], 8); pi++; }

    const dataBytes = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataBytes.push(v);
    }

    let offset = 0;
    const dcData = [];
    const ecData = [];
    let maxDc = 0, maxEc = 0;
    blocks.forEach((b, r) => {
      const dc = dataBytes.slice(offset, offset + b.dataCount);
      offset += b.dataCount;
      dcData[r] = dc;
      maxDc = Math.max(maxDc, dc.length);
      const ecLen = b.totalCount - b.dataCount;
      maxEc = Math.max(maxEc, ecLen);
      const gen = rsGenPoly(ecLen);
      const raw = new Poly(dc, gen.len() - 1);
      const mod = raw.mod(gen);
      const ec = new Array(ecLen).fill(0);
      for (let i = 0; i < ecLen; i++) {
        const idx = i + mod.len() - ecLen;
        ec[i] = idx >= 0 ? mod.get(idx) : 0;
      }
      ecData[r] = ec;
    });

    const codewords = [];
    for (let i = 0; i < maxDc; i++) for (let r = 0; r < blocks.length; r++) if (i < dcData[r].length) codewords.push(dcData[r][i]);
    for (let i = 0; i < maxEc; i++) for (let r = 0; r < blocks.length; r++) if (i < ecData[r].length) codewords.push(ecData[r][i]);

    const size = ver * 4 + 17;
    const mods = Array.from({ length: size }, () => new Array(size).fill(null));

    function setProbe(row, col) {
      for (let r = -1; r <= 7; r++) {
        if (row + r <= -1 || size <= row + r) continue;
        for (let c = -1; c <= 7; c++) {
          if (col + c <= -1 || size <= col + c) continue;
          const dark = (0 <= r && r <= 6 && (c === 0 || c === 6)) ||
            (0 <= c && c <= 6 && (r === 0 || r === 6)) ||
            (2 <= r && r <= 4 && 2 <= c && c <= 4);
          mods[row + r][col + c] = dark;
        }
      }
    }
    setProbe(0, 0);
    setProbe(size - 7, 0);
    setProbe(0, size - 7);

    // Alignment patterns
    const pos = ALIGN[ver];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        const row = pos[i], col = pos[j];
        if (mods[row][col] !== null) continue;
        for (let r = -2; r <= 2; r++)
          for (let c = -2; c <= 2; c++)
            mods[row + r][col + c] = (Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0));
      }
    }

    // Timing
    for (let i = 8; i < size - 8; i++) {
      if (mods[i][6] === null) mods[i][6] = (i % 2 === 0);
      if (mods[6][i] === null) mods[6][i] = (i % 2 === 0);
    }

    // Format info (ECC H = 0b10 -> 2, Mask pattern 0 = (r+c)%2===0)
    const maskPattern = 0;
    const fmtBits = bchTypeInfo((2 << 3) | maskPattern);
    for (let i = 0; i < 15; i++) {
      const bit = ((fmtBits >>> i) & 1) === 1;
      if (i < 6) mods[i][8] = bit;
      else if (i < 8) mods[i + 1][8] = bit;
      else mods[size - 15 + i][8] = bit;

      if (i < 8) mods[8][size - i - 1] = bit;
      else if (i < 9) mods[8][15 - i] = bit;
      else mods[8][15 - i - 1] = bit;
    }
    mods[size - 8][8] = true;

    // Version info for >= 7
    if (ver >= 7) {
      const vbits = bchTypeNumber(ver);
      for (let i = 0; i < 18; i++) {
        const bit = ((vbits >>> i) & 1) === 1;
        mods[Math.floor(i / 3)][(i % 3) + size - 11] = bit;
        mods[(i % 3) + size - 11][Math.floor(i / 3)] = bit;
      }
    }

    // Map data
    let inc = -1, row = size - 1, bitIdx = 7, byteIdx = 0;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      while (true) {
        for (let c = 0; c < 2; c++) {
          if (mods[row][col - c] === null) {
            let dark = false;
            if (byteIdx < codewords.length) dark = (((codewords[byteIdx] >>> bitIdx) & 1) === 1);
            if ((row + (col - c)) % 2 === 0) dark = !dark;
            mods[row][col - c] = dark;
            bitIdx--;
            if (bitIdx === -1) { byteIdx++; bitIdx = 7; }
          }
        }
        row += inc;
        if (row < 0 || size <= row) { row -= inc; inc = -inc; break; }
      }
    }
    return mods;
  }

  function toSVG(text, color) {
    const mods = makeQRMatrix(text);
    const n = mods.length;
    const fg = color || '#58100E';
    let path = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mods[r][c]) path += `M${c},${r}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#FFFFFF"/><path d="${path}" fill="${fg}"/></svg>`;
  }

  global.QRMini = { makeQRMatrix, toSVG };
})(window);
