import { describe, it, expect } from 'vitest';
import { encodeQrMatrix, qrMatrixToSvgDataUri } from '../qrEncoder';

describe('qrEncoder (ISO 18004 Byte mode)', () => {
  it('encodes short text into a Version 1 (21x21) matrix with valid finder and timing patterns', () => {
    const qr = encodeQrMatrix('HELLO WORLD');
    expect(qr.version).toBe(1);
    expect(qr.size).toBe(21);
    expect(qr.modules).toHaveLength(21);

    // Top-left 7x7 finder outer border must be dark, inner ring light, center 3x3 dark
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[1][1]).toBe(false);
    expect(qr.modules[3][3]).toBe(true);

    // Top-right and bottom-left finder corners
    expect(qr.modules[0][20]).toBe(true);
    expect(qr.modules[20][0]).toBe(true);

    // Dark module always at (4*version + 9, 8)
    expect(qr.modules[4 * qr.version + 9][8]).toBe(true);

    // Timing pattern alternating along row 6 between columns 8..12
    expect(qr.modules[6][8]).toBe(true);
    expect(qr.modules[6][9]).toBe(false);
    expect(qr.modules[6][10]).toBe(true);
  });

  it('encodes 450+ char BunkCalc share link into appropriate QR version and generates valid SVG data URI', () => {
    const sampleShareUrl = `bunkcalc://import?d=BUNK1:${'A'.repeat(450)}`;
    const qr = encodeQrMatrix(sampleShareUrl);

    expect(qr.version).toBeGreaterThanOrEqual(13);
    expect(qr.size).toBe(21 + 4 * (qr.version - 1));

    const svgUri = qrMatrixToSvgDataUri(qr);
    expect(svgUri.startsWith('data:image/svg+xml')).toBe(true);
  });

  it('throws clear error if payload exceeds max QR capacity', () => {
    expect(() => encodeQrMatrix('X'.repeat(1200))).toThrow(/too large/i);
  });
});
