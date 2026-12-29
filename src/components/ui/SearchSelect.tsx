import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Input } from './Primitives.tsx';

export interface SearchSelectOption {
  id: string;
  label: string;
  sublabel?: string;
  searchText: string;
  metaPrimary?: string;
  metaSecondary?: string;
  metaPrimaryDanger?: boolean;
}

export interface SearchSelectHandle {
  focus: () => void;
  open: () => void;
  getQuery: () => string;
}

interface SearchSelectProps {
  items: SearchSelectOption[];
  value: string;
  placeholder?: string;
  allowAddLabel?: string;
  clearOnSelect?: boolean;
  onSelect: (option: SearchSelectOption | null) => void;
  /** Called only when user explicitly picks an option (Enter or click), ideal for Enter-chain focus jumps */
  onPicked?: (option: SearchSelectOption) => void;
  /** Called when user presses Enter while empty/closed so Enter can advance to the next field (e.g. Walk-in customer) */
  onEnterSkip?: () => void;
  onAdd?: () => void;
}

export const SearchSelect = React.forwardRef<SearchSelectHandle, SearchSelectProps>(
  function SearchSelect(
    {
      items,
      value,
      placeholder = 'Search...',
      allowAddLabel,
      clearOnSelect = false,
      onSelect,
      onPicked,
      onEnterSkip,
      onAdd,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const selected = useMemo(() => items.find((i) => i.id === value) || null, [items, value]);
    const [query, setQuery] = useState(
      selected ? `${selected.label}${selected.sublabel ? ` - ${selected.sublabel}` : ''}` : ''
    );
    const [open, setOpen] = useState(false);
    const [activeIdx, setActiveIdx] = useState(-1);

    useImperativeHandle(ref, () => ({
      focus: () => {
        inputRef.current?.focus();
        inputRef.current?.select();
      },
      open: () => {
        inputRef.current?.focus();
        setOpen(true);
      },
      getQuery: () => query,
    }));

    useEffect(() => {
      if (clearOnSelect) return;
      if (selected) {
        setQuery(`${selected.label}${selected.sublabel ? ` - ${selected.sublabel}` : ''}`);
      } else if (!value) {
        setQuery('');
      }
    }, [selected, value, clearOnSelect]);

    useEffect(() => {
      function handleOutside(e: MouseEvent) {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
          setOpen(false);
        }
      }
      document.addEventListener('mousedown', handleOutside);
      return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const filtered = useMemo(() => {
      const q = query.toLowerCase().trim();
      if (
        !q ||
        (selected &&
          q === `${selected.label}${selected.sublabel ? ` - ${selected.sublabel}` : ''}`.toLowerCase())
      ) {
        return items;
      }
      return items.filter((it) => it.searchText.toLowerCase().includes(q));
    }, [items, query, selected]);

    // Auto-highlight first match while actively searching so Enter picks immediately
    useEffect(() => {
      if (!open) return;
      const q = query.trim();
      if (q && filtered.length > 0) {
        setActiveIdx((idx) => (idx >= 0 && idx < filtered.length ? idx : 0));
      } else if (filtered.length === 0) {
        setActiveIdx(-1);
      }
    }, [query, filtered.length, open]);

    // Keep highlighted item visible while arrowing
    useEffect(() => {
      if (!open || activeIdx < 0 || !listRef.current) return;
      const optEl = listRef.current.querySelector(`[data-ss-idx="${activeIdx}"]`);
      if (optEl && typeof optEl.scrollIntoView === 'function') {
        optEl.scrollIntoView({ block: 'nearest' });
      }
    }, [activeIdx, open]);

    function pick(item: SearchSelectOption) {
      if (clearOnSelect) {
        setQuery('');
        setOpen(false);
        setActiveIdx(-1);
        onSelect(item);
        if (onPicked) {
          onPicked(item);
        } else {
          requestAnimationFrame(() => inputRef.current?.focus());
        }
        return;
      }
      setQuery(`${item.label}${item.sublabel ? ` - ${item.sublabel}` : ''}`);
      setOpen(false);
      setActiveIdx(-1);
      onSelect(item);
      if (onPicked) {
        onPicked(item);
      }
    }

    function clear() {
      setQuery('');
      setActiveIdx(-1);
      onSelect(null);
      inputRef.current?.focus();
    }

    return (
      <div className="relative" ref={containerRef}>
        <Input
          ref={inputRef}
          type="text"
          value={query}
          placeholder={placeholder}
          autoComplete="off"
          className="pr-9"
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIdx(e.target.value.trim() ? 0 : -1);
            setOpen(true);
            if (value) onSelect(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              setOpen(false);
              return;
            }
            if (!open && e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActiveIdx(filtered.length > 0 ? 0 : -1);
              return;
            }
            if (e.key === 'ArrowDown' && open) {
              e.preventDefault();
              if (filtered.length > 0) {
                setActiveIdx((i) => Math.min(i + 1, filtered.length - 1));
              }
            } else if (e.key === 'ArrowUp' && open) {
              e.preventDefault();
              if (filtered.length > 0) {
                setActiveIdx((i) => Math.max(i - 1, 0));
              }
            } else if (e.key === 'Enter') {
              if (open && filtered.length > 0) {
                // If user has typed or highlighted an option, pick it immediately
                const pickIdx = activeIdx >= 0 ? activeIdx : query.trim() ? 0 : -1;
                if (pickIdx >= 0 && filtered[pickIdx]) {
                  e.preventDefault();
                  pick(filtered[pickIdx]);
                  return;
                }
              }
              if (onEnterSkip) {
                e.preventDefault();
                setOpen(false);
                onEnterSkip();
              }
            } else if (e.key === 'Escape') {
              if (open) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }
            }
          }}
        />
        {(query || value) && (
          <button
            type="button"
            tabIndex={-1}
            onClick={clear}
            aria-label="Clear selection"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-red-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        {open && (
          <div
            ref={listRef}
            className="absolute left-0 right-0 top-full mt-1 z-40 max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg"
          >
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400">No matches found</div>
            ) : (
              filtered.map((it, idx) => (
                <button
                  key={it.id}
                  data-ss-idx={idx}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => pick(it)}
                  className={`w-full text-left px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 flex items-center justify-between gap-3 cursor-pointer ${
                    idx === activeIdx
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 ring-1 ring-inset ring-emerald-500/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {it.label}
                    </div>
                    {it.sublabel && (
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {it.sublabel}
                      </div>
                    )}
                  </div>
                  {(it.metaPrimary || it.metaSecondary) && (
                    <div className="text-right shrink-0 tabular-nums">
                      {it.metaPrimary && (
                        <div
                          className={`text-xs font-medium ${
                            it.metaPrimaryDanger
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {it.metaPrimary}
                        </div>
                      )}
                      {it.metaSecondary && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {it.metaSecondary}
                        </div>
                      )}
                    </div>
                  )}
                </button>
              ))
            )}
            {allowAddLabel && onAdd && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onAdd();
                }}
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800/80 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-xs font-semibold flex items-center justify-center gap-1.5 border-t border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {allowAddLabel}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);
SearchSelect.displayName = 'SearchSelect';
