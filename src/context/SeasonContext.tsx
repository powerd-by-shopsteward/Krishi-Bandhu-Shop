import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import type { Season } from '../shared/types.ts';
import { SEASON_ALL, SEASON_UNTAGGED, computeNextSeasonName, seasonLabelForId } from '../shared/seasons.ts';
import { todayStr } from '../shared/formatters.ts';
import { useApp } from './AppContext.tsx';

export interface UndoEntry {
  id: string;
  label: string;
  undo: () => Promise<void>;
}

export interface SeasonGuardResult {
  proceed: boolean;
  /** undefined = auto by date; string = explicit season UUID; null = untagged/off-season */
  seasonId?: string | null;
}

export interface NoActiveSeasonPromptState {
  actionLabel: string;
  resolve: (result: SeasonGuardResult) => void;
}

interface SeasonContextValue {
  seasons: Season[];
  seasonsConfigured: boolean;
  seasonsLoading: boolean;
  activeSeason: Season | null;
  selectedSeason: string;
  selectedSeasonLabel: string;
  seasonVersion: number;
  managerOpen: boolean;
  setManagerOpen: (open: boolean) => void;
  setSelectedSeason: (id: string) => void;
  refreshSeasons: () => Promise<Season[]>;
  bumpSeasonVersion: () => void;
  startSeason: (input: { name?: string; started_at?: string; notes?: string }) => Promise<Season>;
  updateSeason: (id: string, input: { name: string; status: 'active' | 'ended'; started_at: string; ended_at?: string | null; notes?: string }) => Promise<{ season: Season; recalculated: number }>;
  endSeason: (id: string, endedAt?: string) => Promise<boolean>;
  reopenSeason: (id: string) => Promise<void>;
  deleteSeason: (id: string) => Promise<boolean>;
  recalcByDate: () => Promise<number>;
  assignRecordSeason: (
    table: 'invoices' | 'payments' | 'supplier_invoices' | 'supplier_payments' | 'returns' | 'expenses',
    recordId: string,
    seasonId: string | null,
    previousSeasonId?: string | null
  ) => Promise<void>;
  /** Prompts smart 3-choice guard when no season is active; returns immediately otherwise. */
  ensureSeasonOrPrompt: (actionLabel: string, explicitSeasonOverride?: string | null) => Promise<SeasonGuardResult>;
  noActivePrompt: NoActiveSeasonPromptState | null;
  resolveNoActivePrompt: (result: SeasonGuardResult) => void;
  /** Global Undo stack */
  undoCount: number;
  lastUndoLabel: string | null;
  undoBusy: boolean;
  pushUndo: (entry: { label: string; undo: () => Promise<void> }) => void;
  performUndo: () => Promise<void>;
}

const STORAGE_KEY = 'kb_selected_season';
const MAX_UNDO = 20;

const SeasonContext = createContext<SeasonContextValue | null>(null);

export function SeasonProvider({ children }: { children: React.ReactNode }) {
  const { authenticated, toast, confirmAction } = useApp();
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonsConfigured, setSeasonsConfigured] = useState(true);
  const [seasonsLoading, setSeasonsLoading] = useState(false);
  const [selectedSeason, setSelectedSeasonState] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [seasonVersion, setSeasonVersion] = useState(0);
  const [managerOpen, setManagerOpen] = useState(false);
  const [noActivePrompt, setNoActivePrompt] = useState<NoActiveSeasonPromptState | null>(null);

  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [undoBusy, setUndoBusy] = useState(false);
  const undoStackRef = useRef<UndoEntry[]>([]);
  undoStackRef.current = undoStack;
  const isUndoingRef = useRef(false);

  const bumpSeasonVersion = useCallback(() => {
    setSeasonVersion((v) => v + 1);
  }, []);

  const setSelectedSeason = useCallback((id: string) => {
    setSelectedSeasonState(id || SEASON_ALL);
    try {
      localStorage.setItem(STORAGE_KEY, id || SEASON_ALL);
    } catch {
      // ignore storage errors
    }
  }, []);

  const refreshSeasons = useCallback(async (): Promise<Season[]> => {
    if (!authenticated) return [];
    setSeasonsLoading(true);
    try {
      const res = await api.get<{ seasons: Season[]; configured: boolean }>('/api/seasons');
      const list = res.seasons || [];
      setSeasons(list);
      setSeasonsConfigured(Boolean(res.configured));

      if (!res.configured) {
        setSelectedSeasonState(SEASON_ALL);
      } else {
        setSelectedSeasonState((prev) => {
          if (prev === SEASON_ALL || prev === SEASON_UNTAGGED) return prev;
          if (prev && list.some((s) => s.id === prev)) return prev;
          const active = list.find((s) => s.status === 'active');
          const next = active ? active.id : SEASON_ALL;
          try {
            localStorage.setItem(STORAGE_KEY, next);
          } catch {
            // ignore
          }
          return next;
        });
      }
      return list;
    } catch {
      return [];
    } finally {
      setSeasonsLoading(false);
    }
  }, [authenticated]);

  useEffect(() => {
    if (authenticated) {
      void refreshSeasons();
    } else {
      setSeasons([]);
      setUndoStack([]);
    }
  }, [authenticated, refreshSeasons]);

  const activeSeason = useMemo(
    () => seasons.find((s) => s.status === 'active') || null,
    [seasons]
  );

  const effectiveSelected = useMemo(() => {
    if (!seasonsConfigured) return SEASON_ALL;
    if (!selectedSeason) return activeSeason?.id || SEASON_ALL;
    if (selectedSeason === SEASON_ALL || selectedSeason === SEASON_UNTAGGED) return selectedSeason;
    return seasons.some((s) => s.id === selectedSeason)
      ? selectedSeason
      : activeSeason?.id || SEASON_ALL;
  }, [seasonsConfigured, selectedSeason, seasons, activeSeason]);

  const selectedSeasonLabel = useMemo(
    () => seasonLabelForId(effectiveSelected, seasons),
    [seasons, effectiveSelected]
  );

  const pushUndo = useCallback((entry: { label: string; undo: () => Promise<void> }) => {
    if (isUndoingRef.current) return;
    const item: UndoEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label: entry.label,
      undo: entry.undo,
    };
    setUndoStack((prev) => [item, ...prev].slice(0, MAX_UNDO));
  }, []);

  const performUndo = useCallback(async () => {
    const stack = undoStackRef.current;
    if (undoBusy || stack.length === 0) return;
    const latest = stack[0];
    setUndoBusy(true);
    isUndoingRef.current = true;
    try {
      await latest.undo();
      setUndoStack((prev) => prev.filter((item) => item.id !== latest.id));
      bumpSeasonVersion();
      await refreshSeasons();
      toast(`Undone: ${latest.label}`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not undo last action', 'error');
    } finally {
      isUndoingRef.current = false;
      setUndoBusy(false);
    }
  }, [undoBusy, bumpSeasonVersion, refreshSeasons, toast]);

  const startSeason = useCallback(
    async (input: { name?: string; started_at?: string; notes?: string }): Promise<Season> => {
      const prevActive = seasons.find((s) => s.status === 'active') || null;
      const name = (input.name || '').trim() || computeNextSeasonName(seasons);
      const started_at = input.started_at || todayStr();
      const created = await api.post<Season>('/api/seasons', {
        name,
        started_at,
        notes: input.notes || '',
      });
      await refreshSeasons();
      setSelectedSeason(created.id);
      bumpSeasonVersion();
      toast(`Started season: ${created.name}`, 'success');

      pushUndo({
        label: `Start season "${created.name}"`,
        undo: async () => {
          await api.del(`/api/seasons/${encodeURIComponent(created.id)}`);
          if (prevActive) {
            await api.put(`/api/seasons/${encodeURIComponent(prevActive.id)}`, {
              name: prevActive.name,
              status: 'active',
              started_at: prevActive.started_at,
              ended_at: null,
              notes: prevActive.notes || '',
            });
          }
        },
      });
      return created;
    },
    [seasons, refreshSeasons, setSelectedSeason, bumpSeasonVersion, toast, pushUndo]
  );

  const updateSeason = useCallback(
    async (
      id: string,
      input: { name: string; status: 'active' | 'ended'; started_at: string; ended_at?: string | null; notes?: string }
    ) => {
      const prev = seasons.find((s) => s.id === id);
      const res = await api.put<{ season: Season; recalculated: number }>(`/api/seasons/${encodeURIComponent(id)}`, input);
      await refreshSeasons();
      bumpSeasonVersion();
      if (res.recalculated > 0) {
        toast(`Season updated & ${res.recalculated} records recalculated by date`, 'success');
      } else {
        toast(`Season "${res.season.name}" updated`, 'success');
      }

      if (prev) {
        pushUndo({
          label: `Edit season "${prev.name}"`,
          undo: async () => {
            await api.put(`/api/seasons/${encodeURIComponent(id)}`, {
              name: prev.name,
              status: prev.status,
              started_at: prev.started_at,
              ended_at: prev.ended_at,
              notes: prev.notes || '',
            });
          },
        });
      }
      return res;
    },
    [seasons, refreshSeasons, bumpSeasonVersion, toast, pushUndo]
  );

  const endSeason = useCallback(
    async (id: string, endedAt?: string): Promise<boolean> => {
      const target = seasons.find((s) => s.id === id);
      if (!target) return false;
      const first = await confirmAction({
        title: 'End season (1 of 2)',
        message: `Are you sure you want to end "${target.name}"? New sales, purchases, returns, and expenses will ask you to start a new season or pick an override.`,
        confirmLabel: 'Continue',
      });
      if (!first) return false;
      const second = await confirmAction({
        title: 'Confirm end season (2 of 2)',
        message: `End "${target.name}" as of ${endedAt || todayStr()}? You can reopen or edit it anytime later.`,
        confirmLabel: 'Yes, End Season',
        destructive: true,
      });
      if (!second) return false;

      await api.put(`/api/seasons/${encodeURIComponent(id)}`, {
        name: target.name,
        status: 'ended',
        started_at: target.started_at,
        ended_at: endedAt || todayStr(),
        notes: target.notes || '',
      });
      await refreshSeasons();
      bumpSeasonVersion();
      toast(`Ended season: ${target.name}`, 'success');

      pushUndo({
        label: `End season "${target.name}"`,
        undo: async () => {
          await api.put(`/api/seasons/${encodeURIComponent(id)}`, {
            name: target.name,
            status: 'active',
            started_at: target.started_at,
            ended_at: null,
            notes: target.notes || '',
          });
        },
      });
      return true;
    },
    [seasons, confirmAction, refreshSeasons, bumpSeasonVersion, toast, pushUndo]
  );

  const reopenSeason = useCallback(
    async (id: string) => {
      const target = seasons.find((s) => s.id === id);
      if (!target) return;
      const prevActive = seasons.find((s) => s.status === 'active' && s.id !== id) || null;
      await api.put(`/api/seasons/${encodeURIComponent(id)}`, {
        name: target.name,
        status: 'active',
        started_at: target.started_at,
        ended_at: null,
        notes: target.notes || '',
      });
      await refreshSeasons();
      setSelectedSeason(id);
      bumpSeasonVersion();
      toast(`Reopened season: ${target.name}`, 'success');

      pushUndo({
        label: `Reopen season "${target.name}"`,
        undo: async () => {
          await api.put(`/api/seasons/${encodeURIComponent(id)}`, {
            name: target.name,
            status: 'ended',
            started_at: target.started_at,
            ended_at: target.ended_at || todayStr(),
            notes: target.notes || '',
          });
          if (prevActive) {
            await api.put(`/api/seasons/${encodeURIComponent(prevActive.id)}`, {
              name: prevActive.name,
              status: 'active',
              started_at: prevActive.started_at,
              ended_at: null,
              notes: prevActive.notes || '',
            });
          }
        },
      });
    },
    [seasons, refreshSeasons, setSelectedSeason, bumpSeasonVersion, toast, pushUndo]
  );

  const deleteSeason = useCallback(
    async (id: string): Promise<boolean> => {
      const target = seasons.find((s) => s.id === id);
      if (!target) return false;
      const ok = await confirmAction({
        title: `Delete "${target.name}"?`,
        message: 'Only empty seasons with 0 linked records can be deleted.',
        confirmLabel: 'Delete Season',
        destructive: true,
      });
      if (!ok) return false;
      try {
        await api.del(`/api/seasons/${encodeURIComponent(id)}`);
        if (selectedSeason === id) setSelectedSeason(SEASON_ALL);
        await refreshSeasons();
        bumpSeasonVersion();
        toast(`Deleted season "${target.name}"`, 'success');
        return true;
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not delete season', 'error');
        return false;
      }
    },
    [seasons, selectedSeason, confirmAction, setSelectedSeason, refreshSeasons, bumpSeasonVersion, toast]
  );

  const recalcByDate = useCallback(async (): Promise<number> => {
    const res = await api.post<{ updated: number; seasonsCount: number }>('/api/seasons/recalc', {});
    await refreshSeasons();
    bumpSeasonVersion();
    toast(
      res.updated > 0
        ? `Recalculated: ${res.updated} records moved by date range`
        : 'All records already match their season dates',
      'success'
    );
    return res.updated;
  }, [refreshSeasons, bumpSeasonVersion, toast]);

  const assignRecordSeason = useCallback(
    async (
      table: 'invoices' | 'payments' | 'supplier_invoices' | 'supplier_payments' | 'returns' | 'expenses',
      recordId: string,
      seasonId: string | null,
      previousSeasonId?: string | null
    ) => {
      await api.post('/api/seasons/assign', { table, id: recordId, season_id: seasonId });
      bumpSeasonVersion();
      await refreshSeasons();
      toast(`Moved to ${seasonLabelForId(seasonId || SEASON_UNTAGGED, seasons)}`, 'success');
      if (previousSeasonId !== undefined) {
        pushUndo({
          label: `Change season on record`,
          undo: async () => {
            await api.post('/api/seasons/assign', {
              table,
              id: recordId,
              season_id: previousSeasonId,
            });
          },
        });
      }
    },
    [bumpSeasonVersion, refreshSeasons, toast, seasons, pushUndo]
  );

  const ensureSeasonOrPrompt = useCallback(
    async (actionLabel: string, explicitSeasonOverride?: string | null): Promise<SeasonGuardResult> => {
      if (!seasonsConfigured) return { proceed: true };
      // If user explicitly picked a season or explicitly picked untagged, honor override immediately
      if (explicitSeasonOverride !== undefined) {
        return { proceed: true, seasonId: explicitSeasonOverride };
      }
      if (activeSeason) {
        return { proceed: true };
      }
      return new Promise<SeasonGuardResult>((resolve) => {
        setNoActivePrompt({ actionLabel, resolve });
      });
    },
    [seasonsConfigured, activeSeason]
  );

  const resolveNoActivePrompt = useCallback(
    (result: SeasonGuardResult) => {
      setNoActivePrompt((current) => {
        if (current) current.resolve(result);
        return null;
      });
    },
    []
  );

  const value = useMemo<SeasonContextValue>(
    () => ({
      seasons,
      seasonsConfigured,
      seasonsLoading,
      activeSeason,
      selectedSeason: effectiveSelected,
      selectedSeasonLabel,
      seasonVersion,
      managerOpen,
      setManagerOpen,
      setSelectedSeason,
      refreshSeasons,
      bumpSeasonVersion,
      startSeason,
      updateSeason,
      endSeason,
      reopenSeason,
      deleteSeason,
      recalcByDate,
      assignRecordSeason,
      ensureSeasonOrPrompt,
      noActivePrompt,
      resolveNoActivePrompt,
      undoCount: undoStack.length,
      lastUndoLabel: undoStack[0]?.label || null,
      undoBusy,
      pushUndo,
      performUndo,
    }),
    [
      seasons,
      seasonsConfigured,
      seasonsLoading,
      activeSeason,
      effectiveSelected,
      selectedSeasonLabel,
      seasonVersion,
      managerOpen,
      setSelectedSeason,
      refreshSeasons,
      bumpSeasonVersion,
      startSeason,
      updateSeason,
      endSeason,
      reopenSeason,
      deleteSeason,
      recalcByDate,
      assignRecordSeason,
      ensureSeasonOrPrompt,
      noActivePrompt,
      resolveNoActivePrompt,
      undoStack,
      undoBusy,
      pushUndo,
      performUndo,
    ]
  );

  return <SeasonContext.Provider value={value}>{children}</SeasonContext.Provider>;
}

export function useSeason() {
  const ctx = useContext(SeasonContext);
  if (!ctx) throw new Error('useSeason must be used inside SeasonProvider');
  return ctx;
}
