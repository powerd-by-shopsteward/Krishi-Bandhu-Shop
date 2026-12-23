import { useCallback, useEffect, useState } from 'react';
import { X, Delete } from 'lucide-react';
import { useApp } from '../../context/AppContext.tsx';
import { api } from '../../lib/api.ts';

const KEYS = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '=', '+', 'C', 'BK'];

export function CalculatorWidget() {
  const { calcOpen, setCalcOpen } = useApp();
  const [display, setDisplay] = useState('0');
  const [evaluating, setEvaluating] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const flashKey = useCallback((k: string) => {
    setActiveKey(k);
    setTimeout(() => setActiveKey((curr) => (curr === k ? null : curr)), 120);
  }, []);

  const press = useCallback(
    async (key: string) => {
      flashKey(key);
      if (key === 'C') {
        setDisplay('0');
        return;
      }
      if (key === 'BK') {
        setDisplay((prev) => (prev.length > 1 && prev !== 'Err' ? prev.slice(0, -1) : '0'));
        return;
      }
      if (key === '=') {
        setEvaluating(true);
        try {
          const res = await api.post<{ result: string }>('/api/calculator/eval', {
            expression: display,
          });
          setDisplay(res.result);
        } catch {
          setDisplay('Err');
        } finally {
          setEvaluating(false);
        }
        return;
      }
      setDisplay((prev) => (prev === '0' || prev === 'Err' ? key : prev + key));
    },
    [display, flashKey]
  );

  useEffect(() => {
    if (!calcOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }

      if (/^[0-9+\-*/.()]$/.test(e.key)) {
        e.preventDefault();
        void press(e.key);
      } else if (e.key === 'Enter' || e.key === '=') {
        e.preventDefault();
        void press('=');
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        void press('BK');
      } else if (e.key === 'Delete' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void press('C');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setCalcOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [calcOpen, press, setCalcOpen]);

  if (!calcOpen) return null;

  return (
    <div
      className="fixed bottom-20 sm:bottom-5 right-4 z-50 w-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-3.5"
      role="dialog"
      aria-label="Calculator"
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          Calculator
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-400 hidden sm:inline">Alt+C to close</span>
          <button
            type="button"
            onClick={() => setCalcOpen(false)}
            aria-label="Close calculator"
            className="p-1 rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono text-xl text-right px-3 py-2.5 rounded-lg mb-2.5 overflow-x-auto whitespace-nowrap tabular-nums">
        {evaluating ? '...' : display}
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {KEYS.map((k) => {
          const isOp = ['/', '*', '-', '+', '='].includes(k);
          const isActive = activeKey === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => void press(k)}
              className={`min-h-[42px] rounded-lg text-sm font-semibold flex items-center justify-center transition-all cursor-pointer active:scale-95 ${
                isActive ? 'scale-95 ring-2 ring-emerald-500/60' : ''
              } ${
                isOp
                  ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-100'
              }`}
            >
              {k === 'BK' ? <Delete className="w-4 h-4" /> : k}
            </button>
          );
        })}
      </div>
    </div>
  );
}
