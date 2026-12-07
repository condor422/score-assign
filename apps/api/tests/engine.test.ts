import { describe, expect, it } from 'vitest';
import {
  runAssignment,
  validateManualMove,
  type EngineMusician,
  type EnginePart,
} from '@score-assign/shared';

const PICC = 'picc';
const FLUTE = 'flute';
const ALTO = 'alto';

function part(id: string, instrumentId: string, partNumber: number, extra: Partial<EnginePart> = {}): EnginePart {
  return {
    id,
    songId: 'song1',
    instrumentId,
    partNumber,
    difficulty: 'moderate',
    minPlayers: 1,
    maxPlayers: 1,
    order: partNumber,
    ...extra,
  };
}

function musician(id: string, instruments: string[], extra: Partial<EngineMusician> = {}): EngineMusician {
  return {
    id,
    preferences: instruments.map((instrumentId, index) => ({ instrumentId, rank: index + 1 })),
    willingToDouble: null,
    experienceLevel: null,
    difficultyPreference: null,
    ...extra,
  };
}

describe('runAssignment', () => {
  it('fills every part when enough capable musicians exist', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', FLUTE, 2), part('p3', ALTO, 1)];
    const musicians = [
      musician('m1', [FLUTE]),
      musician('m2', [FLUTE]),
      musician('m3', [ALTO]),
    ];

    const result = runAssignment(musicians, parts);

    expect(result.stats.partsUnfilled).toBe(0);
    expect(result.assignments).toHaveLength(3);
    expect(result.warnings).toHaveLength(0);
  });

  it('never places a musician on an instrument they do not play', () => {
    const parts = [part('p1', PICC, 1), part('p2', FLUTE, 1)];
    const musicians = [musician('m1', [FLUTE]), musician('m2', [FLUTE])];

    const result = runAssignment(musicians, parts);

    expect(result.assignments.every((a) => a.instrumentId === FLUTE)).toBe(true);
    expect(result.warnings.some((w) => w.code === 'part_no_candidates' && w.partId === 'p1')).toBe(true);
  });

  it('spreads parts evenly rather than loading one musician', () => {
    const parts = Array.from({ length: 6 }, (_, i) => part(`p${i}`, FLUTE, i + 1));
    const musicians = ['m1', 'm2', 'm3'].map((id) => musician(id, [FLUTE]));

    const result = runAssignment(musicians, parts);

    expect(result.stats.maxAssignmentsPerMusician - result.stats.minAssignmentsPerMusician).toBeLessThanOrEqual(1);
    expect(result.stats.assignmentsCreated).toBe(6);
  });

  it('lets a multi-instrument musician double across instruments', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', PICC, 1)];
    const musicians = [musician('m1', [FLUTE, PICC], { willingToDouble: true })];

    const result = runAssignment(musicians, parts);

    expect(result.assignments).toHaveLength(2);
    expect(new Set(result.assignments.map((a) => a.instrumentId))).toEqual(new Set([FLUTE, PICC]));
  });

  it('keeps a musician who declined doubling on a single instrument', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', PICC, 1)];
    const musicians = [musician('m1', [FLUTE, PICC], { willingToDouble: false })];

    const result = runAssignment(musicians, parts);

    const instruments = new Set(result.assignments.map((a) => a.instrumentId));
    expect(instruments.size).toBe(1);
    expect(result.warnings.some((w) => w.code === 'part_unfilled')).toBe(true);
  });

  it('still allows extra parts on the same instrument when doubling is declined', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', FLUTE, 2)];
    const musicians = [musician('m1', [FLUTE], { willingToDouble: false })];

    const result = runAssignment(musicians, parts);

    expect(result.assignments).toHaveLength(2);
  });

  it('prefers the musician who ranked the instrument first', () => {
    const parts = [part('p1', PICC, 1)];
    const musicians = [
      musician('m1', [FLUTE, PICC]), // piccolo is second choice
      musician('m2', [PICC, FLUTE]), // piccolo is first choice
    ];

    const result = runAssignment(musicians, parts);

    expect(result.assignments[0]?.musicianId).toBe('m2');
  });

  it('fills a scarce instrument before its only player is used elsewhere', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', ALTO, 1)];
    // m1 is the only alto player and also plays flute.
    const musicians = [musician('m1', [FLUTE, ALTO], { willingToDouble: false }), musician('m2', [FLUTE])];

    const result = runAssignment(musicians, parts);

    expect(result.assignments.find((a) => a.partId === 'p2')?.musicianId).toBe('m1');
    expect(result.assignments.find((a) => a.partId === 'p1')?.musicianId).toBe('m2');
  });

  it('respects a per-musician assignment cap', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', FLUTE, 2), part('p3', FLUTE, 3)];
    const musicians = [musician('m1', [FLUTE], { maxAssignments: 1 })];

    const result = runAssignment(musicians, parts);

    expect(result.assignments).toHaveLength(1);
  });

  it('leaves locked assignments untouched', () => {
    const parts = [part('p1', FLUTE, 1), part('p2', FLUTE, 2)];
    const musicians = [musician('m1', [FLUTE]), musician('m2', [FLUTE])];
    const locked = [{ partId: 'p1', musicianId: 'm2', instrumentId: FLUTE, locked: true }];

    const result = runAssignment(musicians, parts, locked);

    expect(result.assignments.find((a) => a.partId === 'p1')?.musicianId).toBe('m2');
    expect(result.assignments.find((a) => a.partId === 'p2')?.musicianId).toBe('m1');
  });

  it('seats surplus musicians on parts that allow extra players', () => {
    const parts = [part('p1', FLUTE, 1, { maxPlayers: 3 })];
    const musicians = ['m1', 'm2', 'm3'].map((id) => musician(id, [FLUTE]));

    const result = runAssignment(musicians, parts);

    expect(result.assignments).toHaveLength(3);
    expect(result.stats.musiciansAssigned).toBe(3);
  });

  it('reports musicians it could not place', () => {
    const parts = [part('p1', FLUTE, 1)];
    const musicians = [musician('m1', [FLUTE]), musician('m2', [ALTO])];

    const result = runAssignment(musicians, parts);

    expect(result.warnings.some((w) => w.code === 'musician_unassigned' && w.musicianId === 'm2')).toBe(true);
  });

  it('produces identical output for identical input', () => {
    const parts = Array.from({ length: 8 }, (_, i) => part(`p${i}`, i % 2 === 0 ? FLUTE : ALTO, (i % 4) + 1));
    const musicians = ['m1', 'm2', 'm3', 'm4'].map((id) => musician(id, [FLUTE, ALTO], { willingToDouble: true }));

    const first = runAssignment(musicians, parts);
    const second = runAssignment(musicians, parts);

    expect(second.assignments).toEqual(first.assignments);
  });

  it('matches difficulty preference when candidates are otherwise equal', () => {
    const parts = [part('p1', FLUTE, 1, { difficulty: 'challenging' })];
    const musicians = [
      musician('m1', [FLUTE], { difficultyPreference: 'easier', experienceLevel: 'intermediate' }),
      musician('m2', [FLUTE], { difficultyPreference: 'challenging', experienceLevel: 'graduate_professional' }),
    ];

    const result = runAssignment(musicians, parts);

    expect(result.assignments[0]?.musicianId).toBe('m2');
  });

  describe('with groups', () => {
    const MON = 'monday';
    const WED = 'wednesday';
    const groupPart = (id: string, songId: string, groups: string[], n: number): EnginePart =>
      part(id, FLUTE, n, { songId, groupIds: groups });
    const only = (members: EngineMusician[], groups: string[]): Set<string> =>
      new Set(members.filter((m) => m.groupIds?.some((g) => groups.includes(g))).map((m) => m.id));

    it('gives a musician in two groups a full share in each group', () => {
      const musicians = [
        musician('both', [FLUTE], { groupIds: [MON, WED] }),
        musician('mon', [FLUTE], { groupIds: [MON] }),
        musician('wed', [FLUTE], { groupIds: [WED] }),
      ];
      const parts = [
        ...[1, 2, 3, 4].map((n) => groupPart(`m${n}`, 'monSong', [MON], n)),
        ...[1, 2, 3, 4].map((n) => groupPart(`w${n}`, 'wedSong', [WED], n)),
      ].map((p) => ({ ...p, eligibleMusicianIds: only(musicians, p.groupIds!) }));

      const result = runAssignment(musicians, parts);
      const held = (id: string, prefix: string): number =>
        result.assignments.filter((a) => a.musicianId === id && a.partId.startsWith(prefix)).length;

      expect(held('both', 'm')).toBe(2);
      expect(held('both', 'w')).toBe(2);
      expect(held('mon', 'm')).toBe(2);
      expect(held('wed', 'w')).toBe(2);
    });

    it('applies the assignment cap separately in each group', () => {
      const musicians = [musician('both', [FLUTE], { groupIds: [MON, WED], maxAssignments: 1 })];
      const parts = [groupPart('m1', 'monSong', [MON], 1), groupPart('w1', 'wedSong', [WED], 1)];

      const result = runAssignment(musicians, parts);

      expect(result.assignments).toHaveLength(2);
    });

    it('fills a combined song once from both groups', () => {
      const musicians = [
        musician('mon', [FLUTE], { groupIds: [MON] }),
        musician('wed', [FLUTE], { groupIds: [WED] }),
      ];
      const parts = [groupPart('c1', 'combined', [MON, WED], 1)].map((p) => ({
        ...p,
        eligibleMusicianIds: only(musicians, [MON, WED]),
      }));

      const result = runAssignment(musicians, parts);

      expect(result.assignments).toHaveLength(1);
    });

    it('keeps every group even when combined and single-group parts mix', () => {
      const musicians = [
        musician('both', [FLUTE], { groupIds: [MON, WED] }),
        musician('mon', [FLUTE], { groupIds: [MON] }),
        musician('wed1', [FLUTE], { groupIds: [WED] }),
        musician('wed2', [FLUTE], { groupIds: [WED] }),
      ];
      const parts = [
        ...[1, 2, 3].map((n) => groupPart(`c${n}`, 'combined', [MON, WED], n)),
        ...[1, 2, 3].map((n) => groupPart(`m${n}`, 'monSong', [MON], n)),
        ...[1, 2].map((n) => groupPart(`w${n}`, 'wedSong', [WED], n)),
      ].map((p) => ({ ...p, eligibleMusicianIds: only(musicians, p.groupIds!) }));

      const result = runAssignment(musicians, parts);
      const groupOf = (partId: string): string[] =>
        parts.find((p) => p.id === partId)!.groupIds!;
      for (const group of [MON, WED]) {
        const loads = musicians
          .filter((m) => m.groupIds!.includes(group))
          .map(
            (m) =>
              result.assignments.filter(
                (a) => a.musicianId === m.id && groupOf(a.partId).includes(group),
              ).length,
          );
        expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(1);
      }
      expect(result.stats.partsUnfilled).toBe(0);
    });

    it('does not report musicians outside every group in the program', () => {
      const musicians = [
        musician('mon', [FLUTE], { groupIds: [MON] }),
        musician('other', [FLUTE], { groupIds: ['chamber'] }),
      ];
      const parts = [groupPart('m1', 'monSong', [MON], 1)].map((p) => ({
        ...p,
        eligibleMusicianIds: only(musicians, [MON]),
      }));

      const result = runAssignment(musicians, parts);

      expect(result.warnings.some((w) => w.musicianId === 'other')).toBe(false);
    });
  });
});

describe('validateManualMove', () => {
  it('warns but does not block an instrument the musician never listed', () => {
    const warnings = validateManualMove(musician('m1', [FLUTE]), part('p1', PICC, 1), []);
    expect(warnings.map((w) => w.code)).toContain('instrument_mismatch');
  });

  it('warns when a move would force doubling on someone who declined it', () => {
    const warnings = validateManualMove(
      musician('m1', [FLUTE, PICC], { willingToDouble: false }),
      part('p2', PICC, 1),
      [{ partId: 'p1', musicianId: 'm1', instrumentId: FLUTE, locked: false }],
    );
    expect(warnings.map((w) => w.code)).toContain('doubling_declined');
  });

  it('warns when the part is already at capacity', () => {
    const warnings = validateManualMove(musician('m2', [FLUTE]), part('p1', FLUTE, 1, { maxPlayers: 1 }), [
      { partId: 'p1', musicianId: 'm1', instrumentId: FLUTE, locked: false },
    ]);
    expect(warnings.map((w) => w.code)).toContain('over_capacity');
  });

  it('returns no warnings for a clean move', () => {
    const warnings = validateManualMove(musician('m1', [FLUTE]), part('p1', FLUTE, 1), []);
    expect(warnings).toEqual([]);
  });
});

describe('per-group instrument preferences', () => {
  const ranking = (...ids: string[]) => ids.map((instrumentId, i) => ({ instrumentId, rank: i + 1 }));
  // Kim wants flute in the band but piccolo in the choir; Joe wants flute everywhere,
  // but as a second choice only.
  const kim = musician('kim', [PICC, FLUTE], {
    groupIds: ['band', 'choir'],
    groupPreferences: [
      { groupId: 'band', preferences: ranking(FLUTE, PICC) },
      { groupId: 'choir', preferences: ranking(PICC, FLUTE) },
    ],
  });
  const joe = musician('joe', [ALTO, FLUTE], { groupIds: ['band', 'choir'] });

  it('scores a part with the ranking for the group playing the song', () => {
    const band = runAssignment([kim, joe], [part('flute', FLUTE, 1, { groupIds: ['band'] })]);
    expect(band.assignments.map((a) => a.musicianId)).toEqual(['kim']);
    const choir = runAssignment([kim, joe], [part('flute', FLUTE, 1, { groupIds: ['choir'] })]);
    expect(choir.assignments.map((a) => a.musicianId)).toEqual(['joe']);
  });

  it('does not place a musician on an instrument missing from that group ranking', () => {
    const lee = musician('lee', [PICC, FLUTE], {
      groupIds: ['band'],
      groupPreferences: [{ groupId: 'band', preferences: ranking(FLUTE) }],
    });
    const result = runAssignment([lee], [part('p', PICC, 1, { groupIds: ['band'] })]);
    expect(result.assignments).toHaveLength(0);
  });

  it('falls back to the global ranking for groups without their own', () => {
    const ana = musician('ana', [ALTO], { groupIds: ['band'] });
    const result = runAssignment([ana], [part('a', ALTO, 1, { groupIds: ['band'] })]);
    expect(result.assignments.map((a) => a.musicianId)).toEqual(['ana']);
  });

  it('uses the group currently being balanced on a combined song', () => {
    const combined = part('flute', FLUTE, 1, { songId: 's2', groupIds: ['choir', 'band'] });
    // Kim's busiest group is the choir (piccolo first, flute second): Joe ties on rank and wins on load.
    const choirBusy = [
      { partId: 'c1', musicianId: 'kim', instrumentId: PICC, locked: true },
    ];
    const extra = [part('c1', PICC, 1, { songId: 's1', groupIds: ['choir'] })];
    const weights = { weights: { load: 1, secondInstrument: 0 } };
    const fromChoir = runAssignment([kim, joe], [...extra, combined], choirBusy, weights);
    expect(fromChoir.assignments.find((a) => a.partId === 'flute')?.musicianId).toBe('joe');
    // Busiest in the band (flute first): Kim's first choice wins.
    const bandBusy = [{ partId: 'b1', musicianId: 'kim', instrumentId: PICC, locked: true }];
    const bandExtra = [part('b1', PICC, 1, { songId: 's1', groupIds: ['band'] })];
    const fromBand = runAssignment([kim, joe], [...bandExtra, combined], bandBusy, weights);
    expect(fromBand.assignments.find((a) => a.partId === 'flute')?.musicianId).toBe('kim');
  });

  it('validates manual moves against the group ranking', () => {
    const lee = musician('lee', [PICC], {
      groupIds: ['band'],
      groupPreferences: [{ groupId: 'band', preferences: ranking(FLUTE) }],
    });
    const warnings = validateManualMove(lee, part('p', PICC, 1, { groupIds: ['band'] }), []);
    expect(warnings.map((w) => w.code)).toContain('instrument_mismatch');
  });
});
