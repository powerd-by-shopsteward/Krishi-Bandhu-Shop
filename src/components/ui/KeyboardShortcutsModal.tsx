import { Keyboard } from 'lucide-react';
import { Modal } from './Primitives.tsx';

interface ShortcutEntry {
  keys: string[];
  label: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutEntry[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Fast Billing (New Invoice)',
    items: [
      { keys: ['Enter'], label: 'Move through Customer -> Product -> Qty -> Price -> next Product' },
      { keys: ['F2'], label: 'Jump to Product search' },
      { keys: ['F4'], label: 'Jump to Customer search' },
      { keys: ['F6'], label: 'Jump to Discount' },
      { keys: ['F7'], label: 'Jump to Paid Now' },
      { keys: ['F8'], label: 'Mark Full Paid (fills total automatically)' },
      { keys: ['F9', 'Ctrl+Enter'], label: 'Save Invoice' },
      { keys: ['F10', 'Ctrl+Shift+Enter'], label: 'Save & Print Invoice' },
      { keys: ['Alt+Backspace'], label: 'Remove the focused item row' },
    ],
  },
  {
    title: 'Global Navigation',
    items: [
      { keys: ['Ctrl+K'], label: 'Open Global Search (customers, products, bills, pages)' },
      { keys: ['Ctrl+I'], label: 'Create a New Invoice' },
      { keys: ['Ctrl+Z'], label: 'Undo latest action' },
      { keys: ['Alt+C'], label: 'Create New (context-aware on every page, New Invoice, or menu)' },
      { keys: ['Alt+='], label: 'Toggle Calculator' },
      { keys: ['Alt+S'], label: 'Open Season Switcher' },
      { keys: ['Alt+1'], label: 'Dashboard' },
      { keys: ['Alt+2'], label: 'Customers' },
      { keys: ['Alt+3'], label: 'Products' },
      { keys: ['Alt+4'], label: 'Invoices' },
      { keys: ['Alt+5'], label: 'Suppliers' },
      { keys: ['Alt+6'], label: 'Purchases' },
      { keys: ['Alt+7'], label: 'Returns' },
      { keys: ['Alt+8'], label: 'Expenses' },
      { keys: ['Alt+9'], label: 'Analytics' },
      { keys: ['Alt+0'], label: 'My Shop' },
      { keys: ['?'], label: 'Show this Keyboard Shortcuts Cheat Sheet' },
    ],
  },
  {
    title: 'Lists, Invoices & Modals',
    items: [
      { keys: ['/'], label: 'Jump straight into the page search box' },
      { keys: ['↑', '↓'], label: 'Move highlight across rows in lists' },
      { keys: ['Enter'], label: 'Open highlighted customer, invoice, supplier, or product' },
      { keys: ['P'], label: 'Print 58mm receipt on an Invoice View page' },
      { keys: ['Ctrl+Enter'], label: 'Save open modal form (Customer, Product, Payment, Bill)' },
      { keys: ['Esc'], label: 'Close open modal, popup, or dropdown' },
    ],
  },
];

function KeyCap({ text }: { text: string }) {
  return (
    <kbd className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700/60 shadow-[0_1px_0_rgba(6,78,59,0.12)] whitespace-nowrap">
      {text}
    </kbd>
  );
}

export function KeyboardShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard Shortcuts" maxWidth="max-w-3xl">
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200">
          <Keyboard className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>
            Mouse control always stays active. Press <KeyCap text="?" /> anytime outside a text box to reopen this guide.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section
              key={group.title}
              className={`flex flex-col gap-2 ${
                group.title === 'Global Navigation' ? 'md:row-span-2' : ''
              }`}
            >
              <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-emerald-800 dark:text-emerald-400 pb-1 border-b border-slate-100 dark:border-neutral-800">
                {group.title}
              </h3>
              <ul className="flex flex-col divide-y divide-slate-100 dark:divide-neutral-800/80">
                {group.items.map((item) => (
                  <li
                    key={`${group.title}-${item.label}`}
                    className="py-1.5 flex items-center justify-between gap-3"
                  >
                    <span className="text-xs text-slate-700 dark:text-neutral-300 leading-snug">
                      {item.label}
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0">
                      {item.keys.map((k, idx) => (
                        <span key={k} className="inline-flex items-center gap-1">
                          {idx > 0 && (
                            <span className="text-[10px] text-slate-400 dark:text-neutral-500">
                              {item.keys.length === 2 && k === '↓' ? '' : '/'}
                            </span>
                          )}
                          <KeyCap text={k} />
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}
