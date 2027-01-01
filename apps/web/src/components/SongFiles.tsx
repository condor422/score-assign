import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, apiBlob, apiUpload } from '../lib/api';
import type { BoardPart, SongFile } from '../lib/types';
import { TrashIcon } from './Icons';

export type SongFilePartTag = Pick<BoardPart, 'id' | 'instrumentId' | 'instrumentName' | 'partNumber' | 'partLabel'>;

interface Props {
  librarySongId: string;
  /** Parts to tag PDFs with. */
  parts: SongFilePartTag[];
  /** Whether the current user can upload or delete part PDFs. */
  canEdit?: boolean;
}

const partKey = (instrumentId: string, partNumber: number): string => `${instrumentId}:${partNumber}`;

/**
 * Part PDFs, stored on the library song so every program using the song shares
 * them. They are attached to the parts email musicians receive.
 */
export function SongFiles({ librarySongId, parts, canEdit = true }: Props): JSX.Element {
  const queryClient = useQueryClient();
  const queryKey = ['song-files', librarySongId];
  const files = useQuery({
    queryKey,
    queryFn: () => api<SongFile[]>(`/library/songs/${librarySongId}/files`),
  });
  const tags = [...new Map(parts.map((p) => [partKey(p.instrumentId, p.partNumber), p])).values()];
  const [tag, setTag] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const selected = tags.find((p) => partKey(p.instrumentId, p.partNumber) === tag) ?? tags[0];

  const fail = (caught: unknown): void =>
    setError(caught instanceof ApiError ? caught.message : 'Something went wrong');
  const upload = useMutation({
    mutationFn: () =>
      apiUpload<SongFile>(
        `/library/songs/${librarySongId}/files?instrumentId=${selected!.instrumentId}&partNumber=${selected!.partNumber}`,
        file!,
      ),
    onSuccess: () => {
      setError(null);
      setFile(null);
      setInputKey((k) => k + 1);
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/library/songs/${librarySongId}/files/${id}`, { method: 'DELETE' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey }),
    onError: fail,
  });

  async function download(entry: SongFile): Promise<void> {
    try {
      const blob = await apiBlob(`/library/songs/${librarySongId}/files/${entry.id}/download`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (caught) {
      fail(caught);
    }
  }

  const labelFor = (entry: SongFile): string => {
    const part = tags.find((p) => p.instrumentId === entry.instrumentId && p.partNumber === entry.partNumber);
    return part ? `${part.instrumentName} ${part.partLabel}` : `Part ${entry.partLabel}`;
  };

  return (
    <div className="mt-4 border-t border-slate-200 pt-3">
      <p className="label">Part PDFs</p>
      <p className="hint mb-2">Shared by every program using this song and attached when you email parts.</p>
      {error ? (
        <div className="mb-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>
      ) : null}
      {files.data && files.data.length > 0 ? (
        <ul className="mb-3 divide-y divide-slate-100 text-sm">
          {files.data.map((entry) => (
            <li key={entry.id} className="flex items-center gap-2 py-1.5">
              <span className="w-40 shrink-0 font-medium">{labelFor(entry)}</span>
              <button
                type="button"
                className="flex-1 truncate text-left text-teal underline-offset-2 hover:underline"
                onClick={() => void download(entry)}
              >
                {entry.filename}
              </button>
              {canEdit ? (
                <button
                  type="button"
                  className="text-slate-400 hover:text-red-600"
                  title={`Delete ${entry.filename}`}
                  onClick={() => {
                    if (window.confirm(`Delete ${entry.filename}?`)) remove.mutate(entry.id);
                  }}
                >
                  <TrashIcon />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint mb-3">No PDFs yet.</p>
      )}
      {canEdit ? (
        tags.length === 0 ? (
          <p className="hint">Add parts to tag PDFs with.</p>
        ) : (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (file && selected) upload.mutate();
            }}
          >
            <div>
              <label className="label" htmlFor={`pdf-part-${librarySongId}`}>
                Instrument part
              </label>
              <select
                id={`pdf-part-${librarySongId}`}
                className="input"
                value={selected ? partKey(selected.instrumentId, selected.partNumber) : ''}
                onChange={(e) => setTag(e.target.value)}
              >
                {tags.map((p) => (
                  <option key={p.id} value={partKey(p.instrumentId, p.partNumber)}>
                    {p.instrumentName} {p.partLabel}
                  </option>
                ))}
              </select>
            </div>
            <input
              key={inputKey}
              type="file"
              accept="application/pdf,.pdf"
              className="text-sm"
              aria-label="PDF file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <button className="btn-primary" type="submit" disabled={!file || upload.isPending}>
              {upload.isPending ? 'Uploading…' : 'Upload PDF'}
            </button>
          </form>
        )
      ) : null}
    </div>
  );
}
