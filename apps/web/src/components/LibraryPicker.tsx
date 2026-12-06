import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import type { Group, LibrarySong, Song } from '../lib/types';
import { GroupPicker } from './GroupPicker';

interface Props {
  programId: string;
  /** Songs already in the program, to mark library songs already added. */
  songs: Song[];
  /** Groups performing in the program. */
  groups: Group[];
  onAdded(songId: string): void;
}

/** Adds a workspace library song to the program with a copy of its parts. */
export function LibraryPicker({ programId, songs, groups, onAdded }: Props): JSX.Element {
  const queryClient = useQueryClient();
  const library = useQuery({ queryKey: ['library-songs'], queryFn: () => api<LibrarySong[]>('/library/songs') });
  const [librarySongId, setLibrarySongId] = useState('');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const inProgram = new Set(songs.map((s) => s.librarySongId).filter(Boolean));

  const add = useMutation({
    mutationFn: () =>
      api<{ id: string; partsCopied: number }>(`/seasons/${programId}/songs`, {
        method: 'POST',
        body: { librarySongId, groupIds: groupIds.filter((id) => groups.some((g) => g.id === id)) },
      }),
    onSuccess: (created) => {
      setLibrarySongId('');
      setGroupIds([]);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['songs', programId] });
      void queryClient.invalidateQueries({ queryKey: ['library-songs'] });
      void queryClient.invalidateQueries({ queryKey: ['usage'] });
      onAdded(created.id);
    },
    onError: (caught) => setError(caught instanceof ApiError ? caught.message : 'Could not add that song'),
  });

  const chosen = library.data?.find((s) => s.id === librarySongId);

  return (
    <form
      className="card space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (librarySongId) add.mutate();
      }}
    >
      <div>
        <h2 className="text-sm font-semibold">Add from library</h2>
        <p className="hint">
          Reuse a song from another program. Its parts are copied, so changes here stay in this program.
        </p>
      </div>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <div>
        <label className="label" htmlFor="library-song">
          Library song
        </label>
        <select
          id="library-song"
          className="input"
          value={librarySongId}
          onChange={(e) => setLibrarySongId(e.target.value)}
        >
          <option value="">Choose a song…</option>
          {library.data?.map((song) => (
            <option key={song.id} value={song.id}>
              {song.title}
              {song.composer ? ` — ${song.composer}` : ''} ({song.parts.length} part{song.parts.length === 1 ? '' : 's'})
              {inProgram.has(song.id) ? ' · already in this program' : ''}
            </option>
          ))}
        </select>
        {library.data?.length === 0 ? <p className="hint mt-1">Songs you add to any program appear here.</p> : null}
      </div>
      {chosen && chosen.parts.length === 0 ? (
        <p className="hint">This song has no parts saved in the library yet; add them after adding it.</p>
      ) : null}
      {groups.length > 0 ? (
        <div>
          <span className="label">Played by</span>
          <GroupPicker groups={groups} value={groupIds} onChange={setGroupIds} allLabel="All groups" />
        </div>
      ) : null}
      <button className="btn-primary" type="submit" disabled={!librarySongId || add.isPending}>
        Add to program
      </button>
    </form>
  );
}
