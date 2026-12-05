export interface QrMatrix {
  version: number;
  size: number;
  modules: boolean[][];
}

// ISO/IEC 18004 Error Correction Level L table for Versions 1..20
// Tuple: [totalCodewords, ecCodewordsPerBlock, group1Blocks, group1DataCodewords, group2Blocks, group2DataCodewords]
const EC_L_TABLE: Array<[number, number, number, number, number, number]> = [
  [0, 0, 0, 0, 0, 0], // placeholder index 0
  [26, 7, 1, 19, 0, 0], // v1
  [44, 10, 1, 34, 0, 0], // v2
  [70, 15, 1, 55, 0, 0], // v3
  [100, 20, 1, 80, 0, 0], // v4
  [134, 26, 1, 108, 0, 0], // v5
  [172, 18, 2, 68, 0, 0], // v6
  [196, 20, 2, 78, 0, 0], // v7
  [242, 24, 2, 97, 0, 0], // v8
  [292, 30, 2, 116, 0, 0], // v9
  [346, 18, 2, 68, 2, 69], // v10
  [404, 20, 4, 81, 0, 0], // v11
  [466, 24, 2, 92, 2, 93], // v12
  [532, 26, 4, 107, 0, 0], // v13
  [581, 30, 3, 115, 1, 116], // v14
  [655, 22, 5, 87, 1, 88], // v15
  [733, 24, 5, 98, 1, 99], // v16
  [815, 28, 1, 107, 5, 108], // v17
  [901, 30, 5, 120, 1, 121], // v18
  [991, 28, 3, 113, 4, 114], // v19
  [1085, 28, 3, 107, 5, 108], // v20
];

function getAlignmentPositions(version: number): number[] {
  if (version <= 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const step =
    version === 32
      ? 26
      : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = version * 4 + 10; result.length < numAlign; pos -= step) {
    result.splice(1, 0, pos);
  }
  return result;
}

function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree: number): Uint8Array {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsComputeRemainder(data: Uint8Array, divisor: Uint8Array): Uint8Array {
  const result = new Uint8Array(divisor.length);
  for (const byte of data) {
    const factor = byte ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

function appendBits(val: number, len: number, out: number[]): void {
  for (let i = len - 1; i >= 0; i--) {
    out.push((val >>> i) & 1);
  }
}

function selectVersion(byteLength: number): number {
  for (let v = 1; v < EC_L_TABLE.length; v++) {
    const [, , g1Blocks, g1Data, g2Blocks, g2Data] = EC_L_TABLE[v];
    const dataBytes = g1Blocks * g1Data + g2Blocks * g2Data;
    const countBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + countBits + byteLength * 8;
    if (neededBits <= dataBytes * 8) {
      return v;
    }
  }
  throw new Error('Timetable payload is too large for a single QR code. Use file or link share instead.');
}

function buildFinalCodewords(dataBytes: Uint8Array, version: number): Uint8Array {
  const [totalCodewords, ecLen, g1Blocks, g1Data, g2Blocks, g2Data] = EC_L_TABLE[version];
  const dataCapacityBytes = g1Blocks * g1Data + g2Blocks * g2Data;

  const bits: number[] = [];
  // Byte mode indicator (0100)
  appendBits(0b0100, 4, bits);
  appendBits(dataBytes.length, version <= 9 ? 8 : 16, bits);
  for (const b of dataBytes) {
    appendBits(b, 8, bits);
  }

  // Terminator up to 4 zeros
  const capBits = dataCapacityBytes * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const paddedBytes = new Uint8Array(dataCapacityBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i + b];
    }
    paddedBytes[byteIdx++] = val;
  }

  for (let pad = 0; byteIdx < dataCapacityBytes; pad++) {
    paddedBytes[byteIdx++] = pad % 2 === 0 ? 0xec : 0x11;
  }

  // Split into RS blocks & interleave
  const blocksData: Uint8Array[] = [];
  const blocksEc: Uint8Array[] = [];
  const divisor = rsComputeDivisor(ecLen);
  let offset = 0;

  for (let i = 0; i < g1Blocks; i++) {
    const slice = paddedBytes.subarray(offset, offset + g1Data);
    blocksData.push(slice);
    blocksEc.push(rsComputeRemainder(slice, divisor));
    offset += g1Data;
  }
  for (let i = 0; i < g2Blocks; i++) {
    const slice = paddedBytes.subarray(offset, offset + g2Data);
    blocksData.push(slice);
    blocksEc.push(rsComputeRemainder(slice, divisor));
    offset += g2Data;
  }

  const result = new Uint8Array(totalCodewords);
  let outIdx = 0;
  const maxBlockData = Math.max(g1Data, g2Data);

  for (let i = 0; i < maxBlockData; i++) {
    for (const block of blocksData) {
      if (i < block.length) result[outIdx++] = block[i];
    }
  }
  for (let i = 0; i < ecLen; i++) {
    for (const ec of blocksEc) {
      result[outIdx++] = ec[i];
    }
  }

  return result;
}

function drawFunctionPatterns(version: number): {
  size: number;
  modules: boolean[][];
  isFunction: boolean[][];
} {
  const size = 21 + 4 * (version - 1);
  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark;
    isFunction[r][c] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  // Finder patterns + separators
  const drawFinder = (topR: number, leftC: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = topR + dy;
        const c = leftC + dx;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const maxDist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        setFn(r, c, maxDist !== 2 && maxDist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const alignPos = getAlignmentPositions(version);
  for (let i = 0; i < alignPos.length; i++) {
    for (let j = 0; j < alignPos.length; j++) {
      const isFinderCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === alignPos.length - 1) ||
        (i === alignPos.length - 1 && j === 0);
      if (isFinderCorner) continue;
      const cr = alignPos[i];
      const cc = alignPos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          setFn(cr + dy, cc + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format info strips & dark module
  for (let i = 0; i <= 8; i++) {
    if (!isFunction[8][i]) setFn(8, i, false);
    if (!isFunction[i][8]) setFn(i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    setFn(8, i, false);
    setFn(i, 8, false);
  }
  setFn(4 * version + 9, 8, true);

  // Version bits for version >= 7
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFn(b, a, dark);
      setFn(a, b, dark);
    }
  }

  return { size, modules, isFunction };
}

function drawFormatBits(modules: boolean[][], size: number, mask: number): void {
  // EC Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i++) modules[i][8] = ((bits >>> i) & 1) !== 0;
  modules[7][8] = ((bits >>> 6) & 1) !== 0;
  modules[8][8] = ((bits >>> 7) & 1) !== 0;
  modules[8][7] = ((bits >>> 8) & 1) !== 0;
  for (let i = 9; i < 15; i++) modules[8][14 - i] = ((bits >>> i) & 1) !== 0;

  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = ((bits >>> i) & 1) !== 0;
  for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = ((bits >>> i) & 1) !== 0;
}

function placeCodewords(
  modules: boolean[][],
  isFunction: boolean[][],
  size: number,
  codewords: Uint8Array
): void {
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = rightCol - dx;
        if (!isFunction[r][c]) {
          let dark = false;
          if (bitIndex < totalBits) {
            const byteVal = codewords[bitIndex >>> 3];
            dark = ((byteVal >>> (7 - (bitIndex & 7))) & 1) !== 0;
            bitIndex++;
          }
          modules[r][c] = dark;
        }
      }
    }
    upward = !upward;
  }
}

function applyMask(
  modules: boolean[][],
  isFunction: boolean[][],
  mask: number
): boolean[][] {
  return modules.map((row, r) =>
    row.map((cell, c) => {
      if (isFunction[r][c]) return cell;
      let invert = false;
      switch (mask) {
        case 0: invert = (r + c) % 2 === 0; break;
        case 1: invert = r % 2 === 0; break;
        case 2: invert = c % 3 === 0; break;
        case 3: invert = (r + c) % 3 === 0; break;
        case 4: invert = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
        case 5: invert = ((r * c) % 2) + ((r * c) % 3) === 0; break;
        case 6: invert = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; break;
        case 7: invert = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; break;
      }
      return invert ? !cell : cell;
    })
  );
}

function computePenalty(modules: boolean[][], size: number): number {
  let penalty = 0;
  let darkCount = 0;

  // Rule 1 & Rule 3 helper along rows and columns
  const evalLine = (getCell: (i: number) => boolean) => {
    let runColor = false;
    let runLen = 0;
    const history: number[] = [];

    for (let i = 0; i < size; i++) {
      const color = getCell(i);
      if (i === 0 || color === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        history.push(runLen);
        runLen = 1;
      }
      runColor = color;
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
    history.push(runLen);

    // Check 1:1:3:1:1 finder-like sequence (dark/light boundaries)
    for (let idx = 0; idx + 4 < history.length; idx++) {
      const base = history[idx];
      if (
        base > 0 &&
        history[idx + 1] === base &&
        history[idx + 2] === base * 3 &&
        history[idx + 3] === base &&
        history[idx + 4] === base
      ) {
        penalty += 40;
      }
    }
  };

  for (let r = 0; r < size; r++) {
    evalLine((c) => modules[r][c]);
    evalLine((c) => modules[c][r]);
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
      if (
        r + 1 < size &&
        c + 1 < size &&
        modules[r][c] === modules[r + 1][c] &&
        modules[r][c] === modules[r][c + 1] &&
        modules[r][c] === modules[r + 1][c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  const total = size * size;
  const k = Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1;
  penalty += Math.max(0, k) * 10;
  return penalty;
}

export function encodeQrMatrix(text: string): QrMatrix {
  const dataBytes = new TextEncoder().encode(text);
  const version = selectVersion(dataBytes.length);
  const codewords = buildFinalCodewords(dataBytes, version);
  const { size, modules: baseModules, isFunction } = drawFunctionPatterns(version);

  placeCodewords(baseModules, isFunction, size, codewords);

  let bestMask = 0;
  let minPenalty = Infinity;
  let bestModules = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const masked = applyMask(baseModules, isFunction, mask);
    drawFormatBits(masked, size, mask);
    const score = computePenalty(masked, size);
    if (score < minPenalty) {
      minPenalty = score;
      bestMask = mask;
      bestModules = masked;
    }
  }

  void bestMask;
  return { version, size, modules: bestModules };
}

function qrMatrixToSvgString(qr: QrMatrix, quietZone = 4): string {
  const total = qr.size + quietZone * 2;
  const rects: string[] = [];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        rects.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${rects.join('')}" fill="#0f172a"/></svg>`;
}

export function qrMatrixToSvgDataUri(qr: QrMatrix, quietZone = 4): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrMatrixToSvgString(qr, quietZone))}`;
}

export function qrMatrixToPngBase64(qr: QrMatrix, scale = 12, quietZone = 4): string {
  const total = qr.size + quietZone * 2;
  const px = total * scale;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#0f172a';
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        ctx.fillRect((c + quietZone) * scale, (r + quietZone) * scale, scale, scale);
      }
    }
  }
  const dataUrl = canvas.toDataURL('image/png');
  const comma = dataUrl.indexOf(',');
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}
