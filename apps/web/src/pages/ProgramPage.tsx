import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { SongCard } from '../components/SongCard';
import type { Board, BoardPart, Instrument, Season, Song } from '../lib/types';

type Difficulty = BoardPart['difficulty'];

export function ProgramPage(): JSX.Element {
  const queryClient = useQueryClient();
  const [songTitle, setSongTitle] = useState('');
  const [composer, setComposer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [expandedSongId, setExpandedSongId] = useState<string | null>(null);
  const [partForm, setPartForm] = useState({
    songId: '',
    instrumentId: '',
    count: 2,
    difficulty: 'moderate' as Difficulty,
    minPlayers: 1,
    maxPlayers: 1,
  });

  const seasons = useQuery({ queryKey: ['seasons'], queryFn: () => api<Season[]>('/seasons') });
  const seasonId = seasons.data?.[0]?.id ?? null;
  const instruments = useQuery({
    queryKey: ['instruments'],
    queryFn: () => api<Instrument[]>('/instruments'),
  });
  const songs = useQuery({
    queryKey: ['songs', seasonId],
    queryFn: () => api<Song[]>(`/seasons/${seasonId}/songs`),
    enabled: Boolean(seasonId),
  });
  const board = useQuery({
    queryKey: ['board', seasonId],
    queryFn: () => api<Board>(`/seasons/${seasonId}/board`),
    enabled: Boolean(seasonId),
  });

  function refreshParts(): void {
    void queryClient.invalidateQueries({ queryKey: ['board', seasonId] });
    void queryClient.invalidateQueries({ queryKey: ['parts', seasonId] });
    void queryClient.invalidateQueries({ queryKey: ['usage'] });
  }

  const fail = (caught: unknown): void =>
    setError(caught instanceof ApiError ? caught.message : 'Something went wrong');

  const addSong = useMutation({
    mutationFn: () =>
      api<{ id: string }>(`/seasons/${seasonId}/songs`, {
        method: 'POST',
        body: { title: songTitle, ...(composer ? { composer } : {}) },
      }),
    onSuccess: () => {
      setSongTitle('');
      setComposer('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['songs', seasonId] });
    },
    onError: fail,
  });

  const addParts = useMutation({
    mutationFn: () =>
      api<{ created: number }>(`/seasons/${seasonId}/parts/bulk`, {
        method: 'POST',
        body: {
          songId: partForm.songId,
          instrumentId: partForm.instrumentId,
          count: partForm.count,
          difficulty: partForm.difficulty,
          minPlayers: partForm.minPlayers,
          maxPlayers: partForm.maxPlayers,
        },
      }),
    onSuccess: () => {
      setError(null);
      setExpandedSongId(partForm.songId);
      refreshParts();
    },
    onError: fail,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Program</h1>
        <p className="hint">
          A part is one instrument line in one song — C Flute 1st, Piccolo 2nd, and so on.
        </p>
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <form
          className="card space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            addSong.mutate();
          }}
        >
          <h2 className="text-sm font-semibold">Add a song</h2>
          <div>
            <label className="label" htmlFor="song-title">
              Title
            </label>
            <input
              id="song-title"
              className="input"
              value={songTitle}
              onChange={(e) => setSongTitle(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="composer">
              Composer or arranger
            </label>
            <input
              id="composer"
              className="input"
              value={composer}
              onChange={(e) => setComposer(e.target.value)}
            />
          </div>
          <button className="btn-primary" type="submit" disabled={addSong.isPending}>
            Add song
          </button>
        </form>

        <form
          className="card space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            addParts.mutate();
          }}
        >
          <h2 className="text-sm font-semibold">Add parts</h2>
          <div>
            <label className="label" htmlFor="part-song">
              Song
            </label>
            <select
              id="part-song"
              className="input"
              value={partForm.songId}
              onChange={(e) => setPartForm((prev) => ({ ...prev, songId: e.target.value }))}
              required
            >
              <option value="">Choose…</option>
              {songs.data?.map((song) => (
                <option key={song.id} value={song.id}>
                  {song.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="part-instrument">
              Instrument
            </label>
            <select
              id="part-instrument"
              className="input"
              value={partForm.instrumentId}
              onChange={(e) => setPartForm((prev) => ({ ...prev, instrumentId: e.target.value }))}
              required
            >
              <option value="">Choose…</option>
              {instruments.data?.map((instrument) => (
                <option key={instrument.id} value={instrument.id}>
                  {instrument.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <label className="label" htmlFor="part-count">
                How many
              </label>
              <input
                id="part-count"
                className="input"
                type="number"
                min={1}
                max={30}
                value={partForm.count}
                onChange={(e) => setPartForm((prev) => ({ ...prev, count: Number(e.target.value) }))}
              />
              <p className="hint">Creates 1st…{partForm.count}</p>
            </div>
            <div>
              <label className="label" htmlFor="part-difficulty">
                Difficulty
              </label>
              <select
                id="part-difficulty"
                className="input"
                value={partForm.difficulty}
                onChange={(e) =>
                  setPartForm((prev) => ({ ...prev, difficulty: e.target.value as Difficulty }))
                }
              >
                <option value="easier">Easier</option>
                <option value="moderate">Moderate</option>
                <option value="challenging">Challenging</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="part-min">
                Min players
              </label>
              <input
                id="part-min"
                className="input"
                type="number"
                min={1}
                max={50}
                value={partForm.minPlayers}
                onChange={(e) => setPartForm((prev) => ({ ...prev, minPlayers: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label className="label" htmlFor="part-max">
                Max players
              </label>
              <input
                id="part-max"
                className="input"
                type="number"
                min={1}
                max={50}
                value={partForm.maxPlayers}
                onChange={(e) => setPartForm((prev) => ({ ...prev, maxPlayers: Number(e.target.value) }))}
              />
            </div>
          </div>
          <button className="btn-primary" type="submit" disabled={addParts.isPending}>
            Add parts
          </button>
        </form>
      </div>

      <div>
        <div className="mb-2 flex items-baseline justify-between">
          <h2 className="text-sm font-semibold">Songs ({songs.data?.length ?? 0})</h2>
          <p className="hint">Click a song to see its parts. Drag the handle to reorder them.</p>
        </div>
        {songs.data?.length === 0 ? (
          <div className="card text-sm text-slate-500">No songs yet. Add one above.</div>
        ) : (
          <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
            {songs.data?.map((song) => (
              <SongCard
                key={song.id}
                song={song}
                parts={board.data?.parts.filter((p) => p.songId === song.id) ?? []}
                instruments={instruments.data ?? []}
                expanded={expandedSongId === song.id}
                onToggle={() => setExpandedSongId((id) => (id === song.id ? null : song.id))}
                onChanged={refreshParts}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
