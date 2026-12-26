import React, { useEffect, useState } from 'react';
import { Sprout } from 'lucide-react';
import realPaddyFieldImg from '../../assets/images/real_paddy_fullbleed_1798254800542.jpg';

interface HighlightSlide {
  title: string;
  detail: string;
}

const HIGHLIGHTS: HighlightSlide[] = [
  {
    title: 'Fast keyboard billing at the counter',
    detail: 'Create full invoices with Enter-key flow, quick F2–F10 shortcuts, and instant search.',
  },
  {
    title: 'Season-wise ledgers & carryover dues',
    detail: 'Track Kharip, Robi, and Boro accounts cleanly while preserving every customer balance.',
  },
  {
    title: 'Crisp 58mm thermal receipts',
    detail: 'Print clean shop-branded bills in seconds right after saving any customer invoice.',
  },
  {
    title: 'One-click season backups & PDF reports',
    detail: 'Export season JSON backups alongside due summary PDFs whenever you need peace of mind.',
  },
];

const MOTES = [
  { left: '16%', bottom: '24%', size: 3.5, delay: '0s', duration: '9.5s' },
  { left: '29%', bottom: '32%', size: 3, delay: '2.1s', duration: '8.6s' },
  { left: '46%', bottom: '28%', size: 4, delay: '3.4s', duration: '10.8s' },
  { left: '63%', bottom: '36%', size: 3, delay: '0.9s', duration: '9.2s' },
  { left: '78%', bottom: '26%', size: 4, delay: '2.8s', duration: '11.4s' },
  { left: '88%', bottom: '42%', size: 2.5, delay: '4.3s', duration: '8.8s' },
];

export function LivingPaddyBackdrop({
  shopName,
  logo,
  variant = 'panel',
}: {
  shopName: string;
  logo?: string;
  variant?: 'panel' | 'banner';
}) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });

  useEffect(() => {
    if (variant !== 'panel') return;
    const id = window.setInterval(() => {
      setSlideIndex((i) => (i + 1) % HIGHLIGHTS.length);
    }, 5200);
    return () => window.clearInterval(id);
  }, [variant]);

  function handleMouseMove(e: React.MouseEvent<HTMLElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(rect.width, 1) - 0.5) * -14;
    const ny = ((e.clientY - rect.top) / Math.max(rect.height, 1) - 0.5) * -10;
    setParallax({ x: nx, y: ny });
  }

  function handleMouseLeave() {
    setParallax({ x: 0, y: 0 });
  }

  const active = HIGHLIGHTS[slideIndex];

  if (variant === 'banner') {
    return (
      <div className="relative overflow-hidden bg-[#06160f] text-white px-6 pt-8 pb-10 min-h-[168px] flex flex-col justify-end">
        <img
          src={realPaddyFieldImg}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover object-center kb-photo-pan select-none pointer-events-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#04120b]/90 via-[#061a11]/55 to-[#04120b]/35"
        />
        <div className="relative z-10 flex items-center gap-3">
          {logo ? (
            <img
              src={logo}
              alt={shopName}
              className="w-10 h-10 rounded-xl object-cover ring-1 ring-white/25 bg-white/10 shadow-md"
            />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-emerald-950/60 ring-1 ring-emerald-200/40 flex items-center justify-center backdrop-blur-sm shadow-md">
              <Sprout className="w-5 h-5 text-[#efe096]" />
            </div>
          )}
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold tracking-tight text-white drop-shadow-sm truncate">
              {shopName}
            </h1>
            <p className="text-xs text-emerald-100/85">Shop Manager · Owner portal</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Krishi Bandhu highlights"
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#05140d] text-white p-10 xl:p-14"
    >
      {/* Subtle interactive mouse parallax wrapper + slow living Ken Burns paddy field photo */}
      <div
        aria-hidden="true"
        className="absolute inset-[-16px] transition-transform duration-700 ease-out will-change-transform"
        style={{
          transform: `translate3d(${parallax.x}px, ${parallax.y}px, 0)`,
        }}
      >
        <img
          src={realPaddyFieldImg}
          alt=""
          className="w-full h-full object-cover object-center kb-photo-pan select-none pointer-events-none"
        />
      </div>

      {/* Warm dawn sunlight veil gently breathing across the upper right horizon */}
      <div
        aria-hidden="true"
        className="absolute -top-20 -right-16 w-[30rem] h-[26rem] rounded-full bg-[radial-gradient(circle,rgba(245,222,135,0.34)_0%,rgba(245,222,135,0.12)_45%,transparent_72%)] blur-2xl pointer-events-none kb-sun-veil"
      />

      {/* Forest-emerald atmospheric color grading so photo harmonizes cleanly with the app */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[linear-gradient(175deg,rgba(4,20,13,0.72)_0%,rgba(5,22,14,0.28)_34%,rgba(4,18,12,0.22)_58%,rgba(3,14,9,0.88)_100%)] pointer-events-none"
      />

      {/* Soft left-edge scrim for ultra-crisp editorial typography contrast */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-3/4 bg-gradient-to-r from-[#04120b]/68 via-[#04120b]/30 to-transparent pointer-events-none"
      />

      {/* Subtle floating morning dew / sunlit pollen motes */}
      <div aria-hidden="true" className="absolute inset-0 pointer-events-none overflow-hidden">
        {MOTES.map((m, idx) => (
          <span
            key={idx}
            className="absolute rounded-full bg-[#fff1b5] shadow-[0_0_8px_rgba(255,241,181,0.75)] kb-mote-rise"
            style={{
              left: m.left,
              bottom: m.bottom,
              width: m.size,
              height: m.size,
              animationDelay: m.delay,
              animationDuration: m.duration,
            }}
          />
        ))}
      </div>

      {/* Top brand header */}
      <header className="relative z-10 flex items-center gap-3.5">
        {logo ? (
          <img
            src={logo}
            alt={shopName}
            className="w-11 h-11 rounded-xl object-cover ring-1 ring-white/25 bg-white/10 shadow-lg"
          />
        ) : (
          <div className="w-11 h-11 rounded-xl bg-emerald-950/55 ring-1 ring-emerald-200/35 flex items-center justify-center backdrop-blur-md shadow-lg">
            <Sprout className="w-5 h-5 text-[#efe096]" />
          </div>
        )}
        <div className="min-w-0">
          <p className="font-display text-lg font-bold tracking-tight text-white leading-tight drop-shadow-sm truncate">
            {shopName}
          </p>
          <p className="text-xs text-emerald-100/80 mt-0.5 drop-shadow-sm">
            Agricultural Shop Manager
          </p>
        </div>
      </header>

      {/* Bottom anchored editorial headline + rotating highlights — leaving the sweeping paddy terraces clear in the middle! */}
      <div className="relative z-10 flex flex-col gap-8 max-w-lg">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] uppercase text-[#efe096] mb-3 drop-shadow-sm">
            Every season · Every harvest
          </p>
          <h2 className="font-display text-3xl xl:text-[40px] font-bold tracking-tight leading-[1.12] text-white drop-shadow-[0_2px_16px_rgba(0,0,0,0.4)]">
            Quietly powering your shop ledger, season after season.
          </h2>
          <p className="mt-3 text-sm xl:text-[15px] leading-relaxed text-emerald-50/88 max-w-md drop-shadow-[0_1px_10px_rgba(0,0,0,0.45)]">
            Fast billing, crystal-clear farmer dues, stock purchases, and dependable backups in one focused workspace.
          </p>
        </div>

        {/* Clean divider + rotating highlight carousel */}
        <div className="pt-5 border-t border-white/20 max-w-md">
          <div key={slideIndex} className="kb-feature-fade min-h-[60px]">
            <p className="font-display text-[15px] font-semibold text-white drop-shadow-sm">
              {active.title}
            </p>
            <p className="text-[13px] text-emerald-100/85 mt-1 leading-relaxed drop-shadow-sm">
              {active.detail}
            </p>
          </div>

          <div className="flex items-center gap-2 mt-4" role="tablist" aria-label="Shop highlights">
            {HIGHLIGHTS.map((item, idx) => {
              const isActive = idx === slideIndex;
              return (
                <button
                  key={item.title}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Show highlight: ${item.title}`}
                  onClick={() => setSlideIndex(idx)}
                  className="relative h-1 flex-1 rounded-full bg-white/25 overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200/80"
                >
                  {isActive && (
                    <span
                      key={slideIndex}
                      className="absolute inset-0 rounded-full bg-[#efe096] kb-feature-progress"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
