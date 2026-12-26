import { useEffect, useState } from 'react';

interface UseListKeyboardNavOptions<T> {
  items: T[];
  onOpen: (item: T) => void;
  /** Resets highlight when search/filter/page changes */
  resetKey?: string | number;
  disabled?: boolean;
  /** Selector attribute prefix used to scroll the active row into view */
  rowIdPrefix?: string;
}

/**
 * Adds ArrowUp / ArrowDown row highlighting and Enter-to-open support to any list/table page
 * without disturbing mouse clicks or normal form typing.
 */
export function useListKeyboardNav<T>({
  items,
  onOpen,
  resetKey,
  disabled = false,
  rowIdPrefix = 'kb-list-row',
}: UseListKeyboardNavOptions<T>) {
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setActiveIndex(-1);
  }, [resetKey, items.length]);

  useEffect(() => {
    if (activeIndex < 0) return;
    const el = document.querySelector(`[data-kb-row="${rowIdPrefix}-${activeIndex}"]`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, rowIdPrefix]);

  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditingOther =
        tag === 'textarea' ||
        tag === 'select' ||
        Boolean(target?.isContentEditable) ||
        (tag === 'input' && !(target as HTMLInputElement).dataset.kbListSearch);

      // Allow arrows + Enter directly from the page's search input or when not editing a field
      if (isEditingOther) return;
      if (items.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev < items.length - 1 ? prev + 1 : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : items.length - 1));
      } else if (e.key === 'Enter' && activeIndex >= 0 && items[activeIndex]) {
        e.preventDefault();
        onOpen(items[activeIndex]);
      } else if (e.key === 'Escape' && activeIndex >= 0) {
        setActiveIndex(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, activeIndex, onOpen, disabled]);

  const rowProps = (index: number) => ({
    'data-kb-row': `${rowIdPrefix}-${index}`,
  });

  const isRowActive = (index: number) => index === activeIndex;

  return {
    activeIndex,
    setActiveIndex,
    rowProps,
    isRowActive,
  };
}
