import { describe, expect, it } from 'vitest';
import {
  experienceRank,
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
    const parts = Array.from({ length: 6 }, (_, i) => part(`p${i}`, FLUTE, 1, { songId: `s${i + 1}` }));
    const musicians = ['m1', 'm2', 'm3'].map((id) => musician(id, [FLUTE]));

    const result = runAssignment(musicians, parts);

    expect(result.stats.maxAssignmentsPerMusician - result.stats.minAssignmentsPerMusician).toBeLessThanOrEqual(1);
    expect(result.stats.assignmentsCreated).toBe(6);
  });

  it('lets a multi-instrument musician double across different songs', () => {
    const parts = [part('p1', FLUTE, 1, { songId: 's1' }), part('p2', PICC, 1, { songId: 's2' })];
    const musicians = [musician('m1', [FLUTE, PICC], { willingToDouble: true })];

    const result = runAssignment(musicians, parts);

    expect(result.assignments).toHaveLength(2);
    expect(new Set(result.assignments.map((a) => a.instrumentId))).toEqual(new Set([FLUTE, PICC]));
  });

  it('keeps a musician who declined doubling on a single instrument across songs', () => {
    const parts = [part('p1', FLUTE, 1, { songId: 's1' }), part('p2', PICC, 1, { songId: 's2' })];
    const musicians = [musician('m1', [FLUTE, PICC], { willingToDouble: false })];

    const result = runAssignment(musicians, parts);

    const instruments = new Set(result.assignments.map((a) => a.instrumentId));
    expect(instruments.size).toBe(1);
    expect(result.warnings.some((w) => w.code === 'part_unfilled')).toBe(true);
  });

  it('still allows extra parts on the same instrument when doubling is declined', () => {
    const parts = [part('p1', FLUTE, 1, { songId: 's1' }), part('p2', FLUTE, 1, { songId: 's2' })];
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
        ...[1, 2, 3, 4].map((n) => groupPart(`m${n}`, `monSong${n}`, [MON], 1)),
        ...[1, 2, 3, 4].map((n) => groupPart(`w${n}`, `wedSong${n}`, [WED], 1)),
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
        ...[1, 2, 3].map((n) => groupPart(`c${n}`, `combined${n}`, [MON, WED], 1)),
        ...[1, 2, 3].map((n) => groupPart(`m${n}`, `monSong${n}`, [MON], 1)),
        ...[1, 2].map((n) => groupPart(`w${n}`, `wedSong${n}`, [WED], 1)),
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

describe('experience ceiling, intermediate_advanced, doubling split, and song+instrument uniqueness', () => {
  it('ranks intermediate_advanced between intermediate and advanced', () => {
    expect(experienceRank.intermediate).toBe(1);
    expect(experienceRank.intermediate_advanced).toBe(2);
    expect(experienceRank.advanced).toBe(3);
    expect(experienceRank.collegiate).toBe(4);
    expect(experienceRank.graduate_professional).toBe(5);
  });

  it('blocks auto-run parts above stated experience while allowing null experience anywhere', () => {
    const parts = [
      part('easy', FLUTE, 1, { songId: 's1', difficulty: 'easier' }),
      part('mod', FLUTE, 1, { songId: 's2', difficulty: 'moderate' }),
      part('hard', FLUTE, 1, { songId: 's3', difficulty: 'challenging' }),
    ];

    const inter = musician('inter', [FLUTE], { experienceLevel: 'intermediate' });
    const interRes = runAssignment([inter], parts);
    expect(interRes.assignments.map((a) => a.partId)).toEqual(['easy']);

    const interAdv = musician('interAdv', [FLUTE], { experienceLevel: 'intermediate_advanced' });
    const interAdvRes = runAssignment([interAdv], parts);
    expect(interAdvRes.assignments.map((a) => a.partId).sort()).toEqual(['easy', 'mod']);

    const adv = musician('adv', [FLUTE], { experienceLevel: 'advanced' });
    const advRes = runAssignment([adv], parts);
    expect(advRes.assignments.map((a) => a.partId).sort()).toEqual(['easy', 'hard', 'mod']);

    const unspecified = musician('unspecified', [FLUTE], { experienceLevel: null });
    const unspecifiedRes = runAssignment([unspecified], parts);
    expect(unspecifiedRes.assignments.map((a) => a.partId).sort()).toEqual(['easy', 'hard', 'mod']);
  });

  it('warns on manual moves above stated experience without blocking', () => {
    const inter = musician('inter', [FLUTE], { experienceLevel: 'intermediate' });
    const hardPart = part('hard', FLUTE, 1, { difficulty: 'challenging' });
    const warnings = validateManualMove(inter, hardPart, []);
    expect(warnings.some((w) => w.code === 'experience_exceeded')).toBe(true);

    const unspecified = musician('unspecified', [FLUTE], { experienceLevel: null });
    expect(validateManualMove(unspecified, hardPart, [])).toEqual([]);
  });

  it('steers doublers toward their declared doubling split', () => {
    const songs = ['s1', 's2', 's3', 's4'];
    const parts = songs.flatMap((songId, idx) => [
      part(`f${idx}`, FLUTE, 1, { songId }),
      part(`p${idx}`, PICC, 1, { songId }),
    ]);
    // Both m1 and m2 rank Flute=1, Piccolo=2 and can double, but m1 wants 75% Piccolo / 25% Flute
    // while m2 wants 75% Flute / 25% Piccolo.
    const m1 = musician('m1', [FLUTE, PICC], {
      willingToDouble: true,
      doublingSplit: [
        { instrumentId: FLUTE, percent: 25 },
        { instrumentId: PICC, percent: 75 },
      ],
    });
    const m2 = musician('m2', [FLUTE, PICC], {
      willingToDouble: true,
      doublingSplit: [
        { instrumentId: FLUTE, percent: 75 },
        { instrumentId: PICC, percent: 25 },
      ],
    });

    const result = runAssignment([m1, m2], parts, [], {
      weights: { doublingSplit: 200, secondInstrument: 0 },
    });

    const m1Picc = result.assignments.filter((a) => a.musicianId === 'm1' && a.instrumentId === PICC).length;
    const m2Flute = result.assignments.filter((a) => a.musicianId === 'm2' && a.instrumentId === FLUTE).length;
    expect(m1Picc).toBeGreaterThanOrEqual(3);
    expect(m2Flute).toBeGreaterThanOrEqual(3);
  });

  it('enforces one part per musician per song in auto-run and rebalance even for different instruments', () => {
    // Two flute parts and one piccolo part in the same song s1: a solo doubler holds at most one part.
    const sameSongParts = [
      part('f1', FLUTE, 1, { songId: 's1' }),
      part('f2', FLUTE, 2, { songId: 's1' }),
      part('p1', PICC, 1, { songId: 's1' }),
    ];
    const solo = musician('m1', [FLUTE, PICC], { willingToDouble: true });
    const result = runAssignment([solo], sameSongParts);

    expect(result.assignments).toHaveLength(1);

    // Rebalance must not hand a light musician a second part in a song where they already hold a part (even a different instrument).
    const m1 = musician('m1', [FLUTE, PICC], { willingToDouble: true });
    const m2 = musician('m2', [FLUTE, PICC], { willingToDouble: true });
    const rebalanceParts = [
      part('s1f1', FLUTE, 1, { songId: 's1' }),
      part('s1p1', PICC, 1, { songId: 's1' }),
      part('s2f1', FLUTE, 1, { songId: 's2' }),
      part('s3f1', FLUTE, 1, { songId: 's3' }),
    ];
    const locked = [
      { partId: 's1f1', musicianId: 'm1', instrumentId: FLUTE, locked: true },
      { partId: 's2f1', musicianId: 'm2', instrumentId: FLUTE, locked: true },
      { partId: 's3f1', musicianId: 'm2', instrumentId: FLUTE, locked: true },
    ];
    const rebalanced = runAssignment([m1, m2], rebalanceParts, locked);
    const m1InS1 = rebalanced.assignments.filter(
      (a) => a.musicianId === 'm1' && (a.partId === 's1f1' || a.partId === 's1p1'),
    );
    expect(m1InS1).toHaveLength(1);
    expect(rebalanced.assignments.find((a) => a.partId === 's1p1')?.musicianId).toBe('m2');
  });

  it('gives contested slots to the musician with higher instrument rank even under higher load', () => {
    const parts = [
      part('s1f1', FLUTE, 1, { songId: 's1' }),
      part('s2f1', FLUTE, 1, { songId: 's2' }),
      part('s3p1', PICC, 1, { songId: 's3' }),
    ];
    // m1 ranks Piccolo #1 (and is already loaded on s1, s2); m2 ranks Piccolo #3 with zero load.
    const m1 = musician('m1', [PICC, FLUTE, ALTO], { willingToDouble: true });
    const m2 = musician('m2', [ALTO, FLUTE, PICC], { willingToDouble: true });
    const locked = [
      { partId: 's1f1', musicianId: 'm1', instrumentId: FLUTE, locked: true },
      { partId: 's2f1', musicianId: 'm1', instrumentId: FLUTE, locked: true },
    ];
    const result = runAssignment([m1, m2], parts, locked);
    expect(result.assignments.find((a) => a.partId === 's3p1')?.musicianId).toBe('m1');
  });

  it('uses live scarcity in a song so overlapping pools fill every required part', () => {
    // In song s1: P1 (Flute) has candidates m1, m2; P2 (Picc) has candidates m1, m3; P3 (Alto) has only m3.
    // Once m3 takes P3, P2 only has m1 left — dynamic scarcity fills P2 with m1 and P1 with m2 so all 3 fill.
    const parts = [
      part('p1', FLUTE, 1, { songId: 's1', order: 1 }),
      part('p2', PICC, 1, { songId: 's1', order: 2 }),
      part('p3', ALTO, 1, { songId: 's1', order: 3 }),
    ];
    const m1 = musician('m1', [FLUTE, PICC], { willingToDouble: true });
    const m2 = musician('m2', [FLUTE]);
    const m3 = musician('m3', [PICC, ALTO], { willingToDouble: true });

    const result = runAssignment([m1, m2, m3], parts);

    expect(result.stats.partsUnfilled).toBe(0);
    expect(result.assignments.find((a) => a.partId === 'p3')?.musicianId).toBe('m3');
    expect(result.assignments.find((a) => a.partId === 'p2')?.musicianId).toBe('m1');
    expect(result.assignments.find((a) => a.partId === 'p1')?.musicianId).toBe('m2');
  });

  it('preserves locked same-song duplicates verbatim and emits same_song_conflict warning', () => {
    const parts = [
      part('f1', FLUTE, 1, { songId: 's1' }),
      part('p1', PICC, 1, { songId: 's1' }),
    ];
    const m1 = musician('m1', [FLUTE, PICC], { willingToDouble: true });
    const locked = [
      { partId: 'f1', musicianId: 'm1', instrumentId: FLUTE, locked: true },
      { partId: 'p1', musicianId: 'm1', instrumentId: PICC, locked: true },
    ];
    const result = runAssignment([m1], parts, locked);
    expect(result.assignments).toHaveLength(2);
    expect(
      result.warnings.some((w) => w.code === 'same_song_conflict' && w.musicianId === 'm1'),
    ).toBe(true);
  });

  it('produces no warning on manual move onto a second part in the same song', () => {
    const f1 = part('f1', FLUTE, 1, { songId: 's1' });
    const f2 = part('f2', FLUTE, 2, { songId: 's1' });
    const p1 = part('p1', PICC, 1, { songId: 's1' });
    const m1 = musician('m1', [FLUTE, PICC], { willingToDouble: true });
    const existing = [{ partId: 'f1', musicianId: 'm1', instrumentId: FLUTE, locked: false }];

    expect(validateManualMove(m1, f2, existing, [f1, f2, p1])).toEqual([]);
    expect(validateManualMove(m1, p1, existing, [f1, f2, p1])).toEqual([]);
  });
});
