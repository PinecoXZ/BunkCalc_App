import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  isAiScanConfigured,
  resolveAiEndpoint,
  extractTimetableWithAi,
} from '../aiTimetable';
import {
  shouldUseOcrForPdfText,
  validateTimetableFile,
  parsePastedTimetableText,
  MAX_TIMETABLE_FILE_BYTES,
} from '../timetableExtractors';

describe('aiTimetable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses gemini-3.8-flash by default and falls back to gemini-3.6-flash on 404', async () => {
    const express = resolveAiEndpoint('AQ.Ab8RN6DemoKey');
    expect(express.url).toContain('gemini-3.8-flash');
    expect(express.url).toContain('https://aiplatform.googleapis.com/v1/publishers/google/models/');
    expect(express.headers['x-goog-api-key']).toBe('AQ.Ab8RN6DemoKey');

    const studio = resolveAiEndpoint('AIzaDemoKey');
    expect(studio.url).toContain('gemini-3.8-flash');
    expect(studio.url).toContain('https://generativelanguage.googleapis.com/v1beta/models/');
    expect(studio.url).not.toContain('?key=');
    expect(studio.headers['x-goog-api-key']).toBe('AIzaDemoKey');

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: { message: 'Model not found' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sections: [
                        {
                          sectionName: 'Class Timetable',
                          subjects: [
                            {
                              name: 'Chemistry',
                              credits: 3,
                              isLab: false,
                              schedule: [{ day: 2, slot: '10:00' }],
                            },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await extractTimetableWithAi(
      [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
      { apiKey: 'AIzaDemoKey' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('gemini-3.8-flash');
    expect(String(fetchMock.mock.calls[1][0])).toContain('gemini-3.6-flash');
    expect(res.sections[0].subjects[0].name).toBe('Chemistry');
  });

  it('auto-switches to the next available model on 503 or 429 overload errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: { message: 'Model currently unavailable' } }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Resource exhausted' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sections: [
                        {
                          sectionName: 'Class Timetable',
                          subjects: [
                            {
                              name: 'Mathematics',
                              credits: 4,
                              isLab: false,
                              schedule: [{ day: 3, slot: '11:00' }],
                            },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await extractTimetableWithAi(
      [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
      { apiKey: 'AIzaDemoKey' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[0][0])).toContain('gemini-3.8-flash');
    expect(String(fetchMock.mock.calls[1][0])).toContain('gemini-3.6-flash');
    expect(String(fetchMock.mock.calls[2][0])).toContain('gemini-3.5-flash');
    expect(res.sections[0].subjects[0].name).toBe('Mathematics');
  });

  it('reports configured status cleanly and requires a valid key when scanning', async () => {
    expect(typeof isAiScanConfigured()).toBe('boolean');

    await expect(
      extractTimetableWithAi(
        [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
        { apiKey: '   ' }
      )
    ).rejects.toThrow(/AI/i);
  });

  it('parses structured AI JSON output, sanitizes fields, and matches section hints', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    sections: [
                      {
                        sectionName: 'CSE-1',
                        subjects: [
                          {
                            name: 'DBMS',
                            credits: 3,
                            isLab: false,
                            schedule: [{ day: 1, slot: '09:00' }],
                          },
                        ],
                      },
                      {
                        sectionName: 'CSE-2',
                        subjects: [
                          {
                            name: 'Machine Learning <script>alert(1)</script>',
                            credits: 4,
                            isLab: false,
                            room: 'R-405',
                            faculty: 'Dr. Nair',
                            schedule: [
                              { day: 2, slot: '10:00' },
                              { day: 4, slot: '10:00' },
                            ],
                          },
                        ],
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await extractTimetableWithAi(
      [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
      { apiKey: 'AIza-demo', sectionHint: 'cse-2' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.sourceEngine).toBe('ai-vision');
    expect(res.rawSectionHintMatched).toBe(true);
    expect(res.sections).toHaveLength(1);
    expect(res.sections[0].sectionName).toBe('CSE-2');
    expect(res.sections[0].subjects[0].name).toBe('Machine Learning');
    expect(res.sections[0].subjects[0].room).toBe('R-405');
    expect(res.sections[0].subjects[0].schedule).toHaveLength(2);
  });

  it('falls back from Vertex Express to generativelanguage endpoint when AQ. key returns 403', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({ error: { message: 'Wrong gateway' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sections: [
                        {
                          sectionName: 'Class Timetable',
                          subjects: [
                            {
                              name: 'Physics',
                              credits: 3,
                              isLab: false,
                              schedule: [{ day: 1, slot: '09:00' }],
                            },
                          ],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const res = await extractTimetableWithAi(
      [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
      { apiKey: 'AQ.StudioKey123' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain('aiplatform.googleapis.com');
    expect(String(fetchMock.mock.calls[1][0])).toContain('generativelanguage.googleapis.com');
    expect(res.sections[0].subjects[0].name).toBe('Physics');
  });

  it('surfaces generic AI errors on 401/403 and 429 without exposing provider branding', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        json: async () => ({ error: { message: 'API key expired' } }),
      })
    );

    let errMsg = '';
    try {
      await extractTimetableWithAi(
        [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
        { apiKey: 'bad-key' }
      );
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }
    expect(errMsg).toMatch(/API key|expired/i);
    expect(errMsg.toLowerCase()).not.toContain('gemini');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Resource exhausted' } }),
      })
    );

    let rateMsg = '';
    try {
      await extractTimetableWithAi(
        [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
        { apiKey: 'quota-key' }
      );
    } catch (e) {
      rateMsg = e instanceof Error ? e.message : String(e);
    }
    expect(rateMsg).toMatch(/rate limit|quota/i);
    expect(rateMsg.toLowerCase()).not.toContain('gemini');
  });

  it('does not retry across fallback models on HTTP 400 bad request', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'Invalid image payload' } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      extractTimetableWithAi([{ mimeType: 'image/jpeg', base64Data: 'AAAA' }], {
        apiKey: 'AIzaDemoKey',
      })
    ).rejects.toThrow(/400/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('routes requests through the keyless Vercel proxy when no client API key is bundled', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    sections: [
                      {
                        sectionName: 'Class Timetable',
                        subjects: [
                          {
                            name: 'Networks',
                            credits: 3,
                            isLab: false,
                            schedule: [{ day: 4, slot: '10:00' }],
                          },
                        ],
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await extractTimetableWithAi([
      { mimeType: 'image/jpeg', base64Data: 'AAAA' },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toContain('/api/scan');
    const hdrs = (init.headers || {}) as Record<string, string>;
    expect(hdrs['x-goog-api-key']).toBeUndefined();
    expect(res.sections[0].subjects[0].name).toBe('Networks');
  });
});

describe('timetableExtractors validation & scanned-PDF threshold', () => {
  it('flags PDF pages with < 20 chars of text for visual scanning fallback', () => {
    expect(shouldUseOcrForPdfText([])).toBe(true);
    expect(shouldUseOcrForPdfText(['  Hi  '])).toBe(true);
    expect(shouldUseOcrForPdfText(['Monday 09:00 Data Structures R-304'])).toBe(false);
  });

  it('validates file MIME types and 15 MB size limit', () => {
    const tooBig = new File(['x'], 'huge.pdf', { type: 'application/pdf' });
    Object.defineProperty(tooBig, 'size', { value: MAX_TIMETABLE_FILE_BYTES + 1 });
    expect(validateTimetableFile(tooBig).valid).toBe(false);

    const badMime = new File(['x'], 'notes.txt', { type: 'text/plain' });
    expect(validateTimetableFile(badMime).valid).toBe(false);

    const okPdf = new File(['%PDF-1.4'], 'tt.pdf', { type: 'application/pdf' });
    expect(validateTimetableFile(okPdf).valid).toBe(true);

    const okPng = new File(['png'], 'tt.png', { type: 'image/png' });
    expect(validateTimetableFile(okPng).valid).toBe(true);
  });

  it('parses pasted tab/pipe-delimited timetable text cleanly offline', () => {
    const pasted = [
      'Day | 09:00 | 10:00',
      'Monday | Linear Algebra R-101 | Physics Lab',
      'Wednesday | Linear Algebra | Free',
    ].join('\n');

    const res = parsePastedTimetableText(pasted);
    expect(res.sections).toHaveLength(1);
    const subjects = res.sections[0].subjects;
    const linear = subjects.find((s) => s.name === 'Linear Algebra');
    expect(linear).toBeDefined();
    expect(linear!.schedule.map((s) => `${s.day}-${s.slot}`)).toEqual(['1-09:00', '3-09:00']);
  });
});
