import { describe, it, expect } from 'vitest';
import {
  encodeSectionShareCode,
  buildSectionShareLink,
  buildSectionShareFileJson,
  decodeSectionShareInput,
  isSectionSharePayload,
} from '../sectionShare';
import type { Subject } from '../types';

const sampleSubjects: Subject[] = [
  {
    id: 'private-user-uuid-1',
    name: 'Data Structures',
    code: 'CS201',
    credits: 4,
    threshold: 0.75,
    isLab: false,
    room: 'LH-3',
    faculty: 'Prof. Roy',
    attendedSoFar: 18,
    missedSoFar: 4,
    schedule: [
      { day: 1, slot: '09:00', room: 'LH-3', faculty: 'Prof. Roy' },
      { day: 3, slot: '11:00', room: 'LH-3', faculty: 'Prof. Roy' },
    ],
  },
  {
    id: 'private-user-uuid-2',
    name: 'Operating Systems Lab',
    credits: 1,
    threshold: 0.75,
    isLab: true,
    schedule: [{ day: 5, slot: '14:00' }],
  },
];

describe('sectionShare codec', () => {
  it('encodes compacted BUNK1 code stripping private IDs and attendance counts, then round-trips cleanly', async () => {
    const code = await encodeSectionShareCode(sampleSubjects, 'CSE-2');
    expect(code.startsWith('BUNK1:') || code.startsWith('BUNK0:')).toBe(true);
    expect(code).not.toContain('private-user-uuid-1');
    expect(isSectionSharePayload(code)).toBe(true);

    const decoded = await decodeSectionShareInput(code);
    expect(decoded.sourceEngine).toBe('section-share');
    expect(decoded.sections).toHaveLength(1);
    expect(decoded.sections[0].sectionName).toBe('CSE-2');
    expect(decoded.sections[0].subjects).toHaveLength(2);

    const ds = decoded.sections[0].subjects[0];
    expect(ds.name).toBe('Data Structures');
    expect(ds.code).toBe('CS201');
    expect(ds.credits).toBe(4);
    expect(ds.isLab).toBe(false);
    expect(ds.room).toBe('LH-3');
    expect(ds.faculty).toBe('Prof. Roy');
    expect(ds.schedule).toHaveLength(2);

    const lab = decoded.sections[0].subjects[1];
    expect(lab.isLab).toBe(true);
    expect(lab.schedule).toEqual([{ day: 5, slot: '14:00', room: undefined, faculty: undefined }]);
  });

  it('decodes bunkcalc://import deep-link URLs and HTTPS query URLs', async () => {
    const link = await buildSectionShareLink(sampleSubjects, 'ECE-A');
    expect(link.startsWith('bunkcalc://import?d=')).toBe(true);
    expect(isSectionSharePayload(link)).toBe(true);

    const decoded = await decodeSectionShareInput(link);
    expect(decoded.sections[0].sectionName).toBe('ECE-A');
    expect(decoded.sections[0].subjects).toHaveLength(2);
  });

  it('decodes .bunkcalc JSON file contents and rejects invalid/corrupt payloads', async () => {
    const fileJson = buildSectionShareFileJson(sampleSubjects, 'IT-1');
    const parsed = JSON.parse(fileJson);
    expect(parsed.subjects[0].attendedSoFar).toBeUndefined();
    expect(parsed.subjects[0].id).toBeUndefined();

    const decoded = await decodeSectionShareInput(fileJson);
    expect(decoded.sections[0].sectionName).toBe('IT-1');
    expect(decoded.sections[0].subjects).toHaveLength(2);

    await expect(decodeSectionShareInput('BUNK1:not_valid_base64!!')).rejects.toThrow();
    await expect(decodeSectionShareInput('random text')).rejects.toThrow();
    await expect(
      decodeSectionShareInput('{"type":"bunkcalc-section","subjects":[],"__proto__":{"polluted":true}}')
    ).rejects.toThrow(/unsafe/i);
    await expect(decodeSectionShareInput('{' + 'a'.repeat(1024 * 1024 + 10) + '}')).rejects.toThrow(
      /maximum allowed size/i
    );
  });
});
