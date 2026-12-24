import { useEffect, useMemo, useRef, useState } from 'react';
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

interface SearchSelectProps {
  items: SearchSelectOption[];
  value: string;
  placeholder?: string;
  allowAddLabel?: string;
  clearOnSelect?: boolean;
  onSelect: (option: SearchSelectOption | null) => void;
  onAdd?: () => void;
}

export function SearchSelect({
  items,
  value,
  placeholder = 'Search...',
  allowAddLabel,
  clearOnSelect = false,
  onSelect,
  onAdd,
}: SearchSelectProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = useMemo(() => items.find((i) => i.id === value) || null, [items, value]);
  const [query, setQuery] = useState(
    selected ? `${selected.label}${selected.sublabel ? ` - ${selected.sublabel}` : ''}` : ''
  );
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);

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
    if (!q || (selected && q === `${selected.label}${selected.sublabel ? ` - ${selected.sublabel}` : ''}`.toLowerCase())) {
      return items;
    }
    return items.filter((it) => it.searchText.toLowerCase().includes(q));
  }, [items, query, selected]);

  function pick(item: SearchSelectOption) {
    if (clearOnSelect) {
      setQuery('');
      setOpen(false);
      setActiveIdx(-1);
      onSelect(item);
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    setQuery(`${item.label}${item.sublabel ? ` - ${item.sublabel}` : ''}`);
    setOpen(false);
    setActiveIdx(-1);
    onSelect(item);
  }

  function clear() {
    setQuery('');
    setActiveIdx(-1);
    onSelect(null);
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
          setActiveIdx(-1);
          setOpen(true);
          if (value) onSelect(null);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx((i) => Math.min(i + 1, filtered.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter' && activeIdx >= 0 && filtered[activeIdx]) {
            e.preventDefault();
            pick(filtered[activeIdx]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {(query || value) && (
        <button
          type="button"
          onClick={clear}
          aria-label="Clear selection"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-red-600 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
      {open && (
        <div className="absolute left-0 right-0 top-full mt-1 z-40 max-h-64 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg">
          {filtered.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-slate-400">No matches found</div>
          ) : (
            filtered.map((it, idx) => (
              <button
                key={it.id}
                type="button"
                onClick={() => pick(it)}
                className={`w-full text-left px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-b-0 flex items-center justify-between gap-3 cursor-pointer ${
                  idx === activeIdx
                    ? 'bg-emerald-50 dark:bg-emerald-950/50'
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
