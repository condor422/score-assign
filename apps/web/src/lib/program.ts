import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { Season } from './types';

const storageKey = 'scoreassign.programId';

/** The program the director is working on, shared by every page. */
export function useCurrentProgram(): {
  programs: Season[] | undefined;
  program: Season | null;
  setProgramId(id: string): void;
} {
  const seasons = useQuery({ queryKey: ['seasons'], queryFn: () => api<Season[]>('/seasons') });
  const [programId, setProgramIdState] = useState<string | null>(() => localStorage.getItem(storageKey));

  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key === storageKey) setProgramIdState(event.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const programs = seasons.data;
  const program = programs?.find((s) => s.id === programId) ?? programs?.[0] ?? null;
  return {
    programs,
    program,
    setProgramId(id: string) {
      localStorage.setItem(storageKey, id);
      setProgramIdState(id);
    },
  };
}

export function formatProgramDate(value: string | null): string {
  if (!value) return 'No date set';
  return new Date(value).toLocaleDateString(undefined, {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}
