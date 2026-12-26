import React, { useEffect, useRef, useState } from 'react';
import {
  CalendarRange,
  Check,
  ChevronDown,
  Copy,
  Edit3,
  Hash,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react';
import { useSeason } from '../../context/SeasonContext.tsx';
import { useApp } from '../../context/AppContext.tsx';
import { api } from '../../lib/api.ts';
import { SEASON_ALL, SEASON_UNTAGGED, computeNextSeasonName } from '../../shared/seasons.ts';
import { fmtDate, todayStr } from '../../shared/formatters.ts';
import type { Season } from '../../shared/types.ts';
import { Button, Input, Label, Modal, Select } from './Primitives.tsx';

export function HeaderUndoButton({ compact = false }: { compact?: boolean }) {
  const { undoCount, lastUndoLabel, undoBusy, performUndo } = useSeason();
  const title = lastUndoLabel
    ? `Undo: ${lastUndoLabel} (Ctrl+Z)`
    : 'Undo latest action (Ctrl+Z)';

  if (compact) {
    return (
      <button
        type="button"
        onClick={() => void performUndo()}
        disabled={undoCount === 0 || undoBusy}
        title={title}
        aria-label={title}
        className="w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 text-emerald-50 flex items-center justify-center cursor-pointer transition-colors disabled:cursor-not-allowed"
      >
        <Undo2 className={`w-4 h-4 ${undoBusy ? 'animate-spin' : ''}`} strokeWidth={2} />
      </button>
    );
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={undoCount === 0 || undoBusy}
      onClick={() => void performUndo()}
      title={title}
      aria-label={title}
      className="hidden md:inline-flex gap-1.5 !px-2.5"
    >
      <Undo2 className={`w-3.5 h-3.5 ${undoBusy ? 'animate-spin' : ''}`} />
      <span className="hidden xl:inline text-xs">Undo</span>
    </Button>
  );
}

export function HeaderSeasonSwitcher() {
  const {
    seasons,
    seasonsConfigured,
    activeSeason,
    selectedSeason,
    selectedSeasonLabel,
    setSelectedSeason,
    setManagerOpen,
  } = useSeason();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onToggle = () => setOpen((o) => !o);
    window.addEventListener('kb:toggle-season', onToggle);
    return () => window.removeEventListener('kb:toggle-season', onToggle);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const dotClass = !seasonsConfigured
    ? 'bg-slate-400'
    : activeSeason
      ? 'bg-emerald-500'
      : 'bg-amber-500';

  return (
    <div ref={wrapRef} className="relative hidden md:block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Switch active season view or manage seasons"
        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer transition-colors max-w-[190px]"
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
        <CalendarRange className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
        <span className="truncate">{selectedSeasonLabel}</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-50 overflow-hidden">
          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>View Perspective</span>
            {activeSeason ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium normal-case">
                ON: {activeSeason.name}
              </span>
            ) : (
              <span className="text-amber-600 dark:text-amber-400 font-medium normal-case">
                No Active Season
              </span>
            )}
          </div>

          <div className="max-h-64 overflow-y-auto py-1">
            <button
              type="button"
              onClick={() => {
                setSelectedSeason(SEASON_ALL);
                setOpen(false);
              }}
              className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
            >
              <span className="font-medium text-slate-800 dark:text-slate-100">All Time</span>
              {selectedSeason === SEASON_ALL && <Check className="w-3.5 h-3.5 text-emerald-600" />}
            </button>

            {seasons.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setSelectedSeason(s.id);
                  setOpen(false);
                }}
                className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-800 dark:text-slate-100 truncate flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        s.status === 'active' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                    />
                    <span className="truncate">{s.name}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 pl-3">
                    {fmtDate(s.started_at)} → {s.ended_at ? fmtDate(s.ended_at) : 'Present'}
                  </div>
                </div>
                {selectedSeason === s.id && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
              </button>
            ))}

            {seasonsConfigured && (
              <button
                type="button"
                onClick={() => {
                  setSelectedSeason(SEASON_UNTAGGED);
                  setOpen(false);
                }}
                className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="text-slate-600 dark:text-slate-300">Untagged / Off-Season</span>
                {selectedSeason === SEASON_UNTAGGED && (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                )}
              </button>
            )}
          </div>

          <div className="border-t border-slate-100 dark:border-slate-800 p-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setManagerOpen(true);
              }}
              className="w-full px-2.5 py-2 rounded-lg text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CalendarRange className="w-3.5 h-3.5" />
              <span>{activeSeason ? 'Manage / End Season' : 'Start / Manage Seasons'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function MobileSeasonButton() {
  const { activeSeason, setManagerOpen } = useSeason();
  return (
    <button
      type="button"
      onClick={() => setManagerOpen(true)}
      aria-label="Manage Seasons"
      title={activeSeason ? `Active season: ${activeSeason.name}` : 'Start / Manage Seasons'}
      className="relative w-9 h-9 rounded-lg bg-white/15 hover:bg-white/25 text-emerald-50 flex items-center justify-center cursor-pointer transition-colors"
    >
      <CalendarRange className="w-4 h-4" strokeWidth={2} />
      <span
        className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ring-1 ring-emerald-900 ${
          activeSeason ? 'bg-emerald-400' : 'bg-amber-400'
        }`}
      />
    </button>
  );
}

export function SeasonOverrideSelect({
  value,
  onChange,
  label = 'Season (auto by date)',
  autoLabel = 'Auto (by date range)',
  optionDetails,
  helperText,
  className = '',
}: {
  value: string | null | undefined;
  onChange: (next: string | null | undefined) => void;
  label?: string;
  autoLabel?: string;
  optionDetails?: Record<string, string>;
  helperText?: string;
  className?: string;
}) {
  const { seasons, seasonsConfigured } = useSeason();
  if (!seasonsConfigured || seasons.length === 0) return null;

  const selectValue =
    value === undefined ? '__AUTO__' : value === null ? '__NONE__' : value;

  return (
    <div className={className}>
      {label && <Label>{label}</Label>}
      <Select
        value={selectValue}
        onChange={(e) => {
          const v = e.target.value;
          if (v === '__AUTO__') onChange(undefined);
          else if (v === '__NONE__') onChange(null);
          else onChange(v);
        }}
      >
        <option value="__AUTO__">{autoLabel}</option>
        {seasons.map((s) => {
          const detail = optionDetails?.[s.id];
          const activeTag = s.status === 'active' ? ' (Active)' : '';
          return (
            <option key={s.id} value={s.id}>
              {s.name}
              {activeTag}
              {detail ? ` — ${detail}` : ''}
            </option>
          );
        })}
        <option value="__NONE__">
          Off-Season / Untagged{optionDetails?.['untagged'] ? ` — ${optionDetails['untagged']}` : ''}
        </option>
      </Select>
      {helperText && (
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
          {helperText}
        </p>
      )}
    </div>
  );
}

export function SeasonManagerModal() {
  const { toast, confirmAction } = useApp();
  const {
    seasons,
    seasonsConfigured,
    activeSeason,
    selectedSeason,
    managerOpen,
    setManagerOpen,
    setSelectedSeason,
    startSeason,
    updateSeason,
    endSeason,
    reopenSeason,
    deleteSeason,
    recalcByDate,
    refreshSeasons,
  } = useSeason();

  const [newName, setNewName] = useState('');
  const [newStart, setNewStart] = useState(todayStr());
  const [newNotes, setNewNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState<Season | null>(null);
  const [editName, setEditName] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editNotes, setEditNotes] = useState('');

  useEffect(() => {
    if (managerOpen) {
      setNewName('');
      setNewStart(todayStr());
      setNewNotes('');
      setEditing(null);
    }
  }, [managerOpen]);

  async function handleCopySql() {
    try {
      const res = await api.get<{ sql: string }>('/api/schema/seasons');
      await navigator.clipboard.writeText(res.sql);
      toast('Seasons SQL copied — paste it in Supabase SQL Editor and click Run', 'success');
    } catch {
      toast('Could not copy SQL automatically. Check supabase/seasons_migration.sql', 'error');
    }
  }

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await startSeason({
        name: newName.trim() || undefined,
        started_at: newStart,
        notes: newNotes.trim(),
      });
      setNewName('');
      setNewNotes('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start season', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    try {
      await updateSeason(editing.id, {
        name: editName.trim() || editing.name,
        status: editing.status,
        started_at: editStart,
        ended_at: editing.status === 'ended' ? editEnd || null : null,
        notes: editNotes.trim(),
      });
      setEditing(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update season', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={managerOpen}
      title="Seasons Manager"
      onClose={() => setManagerOpen(false)}
      maxWidth="max-w-2xl"
    >
      {!seasonsConfigured ? (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-3">
          <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            One-time database setup needed
          </p>
          <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
            Run the Seasons migration SQL once in your Supabase SQL Editor. It creates the{' '}
            <strong>seasons</strong> table, starts your default active season{' '}
            <strong>2026 amon</strong>, and tags all existing invoices, payments, purchases,
            returns, and expenses into it safely.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => void handleCopySql()}>
              <Copy className="w-3.5 h-3.5" />
              Copy Migration SQL
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void refreshSeasons()}>
              <RefreshCw className="w-3.5 h-3.5" />
              I ran it — Refresh
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Active season status card */}
          {activeSeason ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-sm font-bold text-emerald-950 dark:text-emerald-200">
                    Active: {activeSeason.name}
                  </span>
                </div>
                <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                  Started {fmtDate(activeSeason.started_at)} · New transactions tag here automatically
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setSelectedSeason(activeSeason.id);
                    setManagerOpen(false);
                  }}
                >
                  View Season
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busy}
                  onClick={() => void endSeason(activeSeason.id)}
                >
                  <Square className="w-3 h-3" />
                  End Season
                </Button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleStart(e)}
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-4 space-y-3"
            >
              <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                No active season — Start a new season
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>Season Name (optional)</Label>
                  <Input
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={`e.g. ${computeNextSeasonName(seasons)} or Rabi 2026`}
                  />
                </div>
                <div>
                  <Label>Start Date *</Label>
                  <Input
                    type="date"
                    required
                    max={todayStr()}
                    value={newStart}
                    onChange={(e) => setNewStart(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <Label>Notes (optional)</Label>
                <Input
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Any season reminder..."
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" variant="primary" disabled={busy}>
                  <Play className="w-3.5 h-3.5" />
                  Start Season
                </Button>
              </div>
            </form>
          )}

          {/* Switch perspective quickly */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="sm"
                variant={selectedSeason === SEASON_ALL ? 'primary' : 'secondary'}
                onClick={() => {
                  setSelectedSeason(SEASON_ALL);
                  setManagerOpen(false);
                }}
              >
                All Time View
              </Button>
              <Button
                size="sm"
                variant={selectedSeason === SEASON_UNTAGGED ? 'primary' : 'secondary'}
                onClick={() => {
                  setSelectedSeason(SEASON_UNTAGGED);
                  setManagerOpen(false);
                }}
              >
                Untagged View
              </Button>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await recalcByDate();
                } finally {
                  setBusy(false);
                }
              }}
              title="Re-match every invoice, payment, purchase, return, and expense to the season date range"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Recalc by Dates
            </Button>
          </div>

          {/* Inline Edit Form */}
          {editing && (
            <form
              onSubmit={(e) => void handleSaveEdit(e)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Edit Season: {editing.name}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label>Name *</Label>
                  <Input
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Start Date *</Label>
                  <Input
                    type="date"
                    required
                    value={editStart}
                    onChange={(e) => setEditStart(e.target.value)}
                  />
                </div>
                {editing.status === 'ended' && (
                  <div>
                    <Label>End Date</Label>
                    <Input
                      type="date"
                      value={editEnd}
                      onChange={(e) => setEditEnd(e.target.value)}
                    />
                  </div>
                )}
              </div>
              <div>
                <Label>Notes</Label>
                <Input value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Changing start/end dates automatically re-matches records by date and recalculates all reports.
              </p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
                <Button size="sm" variant="primary" type="submit" disabled={busy}>
                  Save Changes
                </Button>
              </div>
            </form>
          )}

          {/* Start another season even while active (auto-ends current) */}
          {activeSeason && (
            <details className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <summary className="text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                + Start a brand new season (ends &ldquo;{activeSeason.name}&rdquo; automatically)
              </summary>
              <form onSubmit={(e) => void handleStart(e)} className="mt-3 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>New Season Name (optional)</Label>
                    <Input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder={`Auto: ${computeNextSeasonName(seasons)}`}
                    />
                  </div>
                  <div>
                    <Label>Start Date *</Label>
                    <Input
                      type="date"
                      required
                      max={todayStr()}
                      value={newStart}
                      onChange={(e) => setNewStart(e.target.value)}
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" size="sm" variant="primary" disabled={busy}>
                    <Play className="w-3.5 h-3.5" />
                    Switch to New Season
                  </Button>
                </div>
              </form>
            </details>
          )}

          {/* Seasons list */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              All Seasons ({seasons.length})
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {seasons.map((s) => (
                <div
                  key={s.id}
                  className="p-3 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          s.status === 'active' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                        }`}
                      />
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {s.name}
                      </span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {s.status === 'active' ? 'Active' : 'Ended'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 pl-4 mt-0.5">
                      {fmtDate(s.started_at)} → {s.ended_at ? fmtDate(s.ended_at) : 'Present'}
                      {s.notes ? ` · ${s.notes}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    <Button
                      size="sm"
                      variant={selectedSeason === s.id ? 'primary' : 'ghost'}
                      onClick={() => {
                        setSelectedSeason(s.id);
                        setManagerOpen(false);
                      }}
                    >
                      {selectedSeason === s.id ? 'Viewing' : 'View'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      title="Renumber all regular invoices in this season (KB-YY-A/B-0001...)"
                      onClick={async () => {
                        const ok = await confirmAction({
                          title: `Renumber "${s.name}" invoices?`,
                          message:
                            'All regular invoices (excluding OLD- and RET-) in this season will be renumbered in date order starting from 0001 (e.g. KB-27-B-0001, KB-27-B-0002...).',
                          confirmLabel: 'Renumber Now',
                        });
                        if (!ok) return;
                        setBusy(true);
                        try {
                          const res = await api.post<{ updated: number; prefix: string; count: number }>(
                            `/api/seasons/${s.id}/renumber`
                          );
                          toast(
                            res.updated > 0
                              ? `Renumbered ${res.updated} invoice(s) to ${res.prefix}0001…`
                              : res.count > 0
                                ? `All ${res.count} invoice(s) already use ${res.prefix} numbering`
                                : 'No regular invoices found in this season',
                            'success'
                          );
                          await refreshSeasons();
                        } catch (err) {
                          toast(
                            err instanceof Error ? err.message : 'Could not renumber invoices',
                            'error'
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Hash className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Edit name, dates & notes"
                      onClick={() => {
                        setEditing(s);
                        setEditName(s.name);
                        setEditStart(s.started_at);
                        setEditEnd(s.ended_at || todayStr());
                        setEditNotes(s.notes || '');
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </Button>
                    {s.status === 'ended' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Reopen season"
                        onClick={() => void reopenSeason(s.id)}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Delete (only if 0 records)"
                      onClick={() => void deleteSeason(s.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-red-500" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Customer &amp; Supplier dues carry forward across all seasons as real khata balances.
            Product stock is always universal across seasons.
          </p>
        </div>
      )}
    </Modal>
  );
}

export function NoActiveSeasonModal() {
  const { seasons, noActivePrompt, resolveNoActivePrompt, startSeason } = useSeason();
  const { toast } = useApp();
  const [newName, setNewName] = useState('');
  const [pickSeasonId, setPickSeasonId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (noActivePrompt) {
      setNewName('');
      setPickSeasonId(seasons[0]?.id || '');
    }
  }, [noActivePrompt, seasons]);

  if (!noActivePrompt) return null;

  async function handleStartAndContinue() {
    setBusy(true);
    try {
      const created = await startSeason({
        name: newName.trim() || undefined,
        started_at: todayStr(),
      });
      resolveNoActivePrompt({ proceed: true, seasonId: created.id });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not start season', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="No Active Season"
      onClose={() => resolveNoActivePrompt({ proceed: false })}
      maxWidth="max-w-md"
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Choose how to save this <strong>{noActivePrompt.actionLabel}</strong>:
        </p>

        {/* Option 1: Start New Season */}
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-2.5">
          <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
            1. Start a New Season &amp; Continue (Recommended)
          </div>
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={`Auto: ${computeNextSeasonName(seasons)} (or type name)`}
          />
          <Button
            size="sm"
            variant="primary"
            className="w-full"
            disabled={busy}
            onClick={() => void handleStartAndContinue()}
          >
            <Play className="w-3.5 h-3.5" />
            Start Season &amp; Save
          </Button>
        </div>

        {/* Option 2: Override to an existing season */}
        {seasons.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              2. Save into a Previous Season (Override)
            </div>
            <Select value={pickSeasonId} onChange={(e) => setPickSeasonId(e.target.value)}>
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({fmtDate(s.started_at)})
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="secondary"
              className="w-full"
              disabled={!pickSeasonId || busy}
              onClick={() => resolveNoActivePrompt({ proceed: true, seasonId: pickSeasonId })}
            >
              Use Selected Season
            </Button>
          </div>
        )}

        {/* Option 3: Save Untagged */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => resolveNoActivePrompt({ proceed: true, seasonId: null })}
          >
            3. Save Without Season
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => resolveNoActivePrompt({ proceed: false })}
          >
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}
