import { useRef, useState } from 'react';
import { playKeyClick, playSwitchDetent } from '../lib/sounds';
import type { SkinId } from '../types/models';

/** Physical extruded keycap button (depresses 3px on press, springs back on release). */
export function Keycap({
  children,
  onClick,
  title,
  accent = false,
  size = 30,
  wide = false,
  pressed = false,
  led,
  disabled = false,
  className = '',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  title?: string;
  accent?: boolean;
  size?: number;
  wide?: boolean;
  pressed?: boolean;
  led?: string | null;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={pressed || undefined}
      disabled={disabled}
      data-pressed={pressed ? 'true' : undefined}
      onClick={(e) => {
        e.stopPropagation();
        playKeyClick();
        onClick?.();
      }}
      className={`relative inline-flex items-center justify-center gap-1.5 rounded-[9px] cursor-pointer select-none disabled:opacity-60 ${
        accent ? 'nb-keycap-accent' : 'nb-keycap'
      } ${wide ? 'h-8 px-3 text-[12.5px] font-bold' : ''} ${className}`}
      style={wide ? undefined : { width: size, height: size }}
    >
      {children}
      {led && (
        <span
          className="absolute top-1 right-1 w-[5px] h-[5px] rounded-full"
          style={{ background: led, boxShadow: `0 0 6px ${led}` }}
        />
      )}
    </button>
  );
}

/** Recessed rocker rail with a raised active keycap segment. */
export function Rocker<T extends string>({
  options,
  value,
  onChange,
  vertical = false,
}: {
  options: { value: T; label: React.ReactNode; badge?: string | null }[];
  value: T;
  onChange: (v: T) => void;
  vertical?: boolean;
}) {
  return (
    <div className={`nb-well rounded-[12px] p-1 flex ${vertical ? 'flex-col gap-1' : 'gap-1'}`}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => {
              if (!active) {
                playSwitchDetent(true);
                onChange(opt.value);
              }
            }}
            className={`relative rounded-[9px] text-[12.5px] font-bold cursor-pointer transition-colors ${
              // min-h (not h) so a label that wraps grows the key instead of spilling out of it
              vertical ? 'h-10 px-3 flex items-center justify-between' : 'min-h-8 px-3 py-1 leading-tight'
            } ${active ? 'nb-keycap' : 'nb-ink-muted hover:opacity-80'}`}
          >
            {opt.label}
            {opt.badge && (
              <span
                className="w-[6px] h-[6px] rounded-full ml-2"
                style={{ background: opt.badge, boxShadow: `0 0 6px ${opt.badge}` }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Warm Amber (!Habits) Mechanical Pill Switch */
export function TactileSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        const next = !checked;
        playSwitchDetent(next);
        onChange(next);
      }}
      className="relative w-11 h-6 rounded-full p-0.5 transition-colors duration-200 cursor-pointer shrink-0 nb-well"
      style={{
        background: checked ? 'var(--nb-accent)' : undefined,
      }}
    >
      <span
        className="block w-5 h-5 rounded-full bg-white shadow-[0_2px_5px_rgba(0,0,0,0.4)] transition-transform duration-300"
        style={{
          transform: checked ? 'translateX(20px)' : 'translateX(0px)',
          transitionTimingFunction: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
        }}
      />
    </button>
  );
}

/** Interactive 3D Spatial Tilt / Drag-Spring Wrapper (!Weather 31° DNA) */
export function Interactive3DStage({
  children,
  className = '',
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, active: false });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    setTilt({
      rx: -ny * 7,
      ry: nx * 9,
      active: true,
    });
  };

  const resetTilt = () => setTilt({ rx: 0, ry: 0, active: false });

  return (
    <div
      ref={ref}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      onClick={() => {
        if (onClick) {
          playKeyClick();
          onClick();
        }
      }}
      className={className}
      style={{
        perspective: '700px',
      }}
    >
      <div
        className="w-full h-full"
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transition: tilt.active
            ? 'transform 60ms ease-out'
            : 'transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1)',
          transformStyle: 'preserve-3d',
        }}
      >
        {children}
      </div>
    </div>
  );
}

export interface SkinMeta {
  id: SkinId;
  name: string;
  sku: string;
  topFace: string;
  leftFace: string;
  rightFace: string;
  dotColor: string;
  swatchBg: string;
}

export const SKINS: SkinMeta[] = [
  {
    id: 'graphite',
    name: 'Graphite',
    sku: 'SKNx001',
    topFace: '#262831',
    leftFace: '#14151a',
    rightFace: '#08080a',
    dotColor: '#FFA000',
    swatchBg: '#09090b',
  },
  {
    id: 'chroma',
    name: 'Chroma',
    sku: 'SKNx002',
    topFace: '#FFFFFF',
    leftFace: '#E2E4EE',
    rightFace: '#C9CDD9',
    dotColor: '#38BDF8',
    swatchBg: '#EFEFF4',
  },
  {
    id: 'tokyo',
    name: 'Tokyo Night',
    sku: 'SKNx003',
    topFace: '#3b4261',
    leftFace: '#24283b',
    rightFace: '#16161e',
    dotColor: '#7aa2f7',
    swatchBg: '#1a1b26',
  },
  {
    id: 'stone',
    name: 'Stone',
    sku: 'SKNx004',
    topFace: '#F2EEE6',
    leftFace: '#D6D0C4',
    rightFace: '#B6AFA1',
    dotColor: '#FF3B30',
    swatchBg: '#CFC9BD',
  },
];

/** 3D Isometric Cube Skin Swatch (!Habits / !Weather SKINS Carousel) */
export function SkinCubeCard({
  skin,
  active,
  onSelect,
}: {
  skin: SkinMeta;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="group relative flex flex-col items-center p-3 rounded-[16px] nb-keycap cursor-pointer"
      style={{
        outline: active ? '2px solid var(--nb-accent)' : '2px solid transparent',
        outlineOffset: '2px',
      }}
    >
      <div
        className="w-16 h-16 rounded-[12px] flex items-center justify-center mb-2 relative overflow-hidden"
        style={{ background: skin.swatchBg }}
      >
        <svg
          viewBox="0 0 64 64"
          className="w-12 h-12 drop-shadow-[0_6px_8px_rgba(0,0,0,0.32)] transition-transform duration-300 group-hover:-translate-y-0.5"
        >
          {/* Top face */}
          <polygon points="32,10 52,21 32,32 12,21" fill={skin.topFace} />
          {/* Left face */}
          <polygon points="12,21 32,32 32,54 12,43" fill={skin.leftFace} />
          {/* Right face */}
          <polygon points="52,21 32,32 32,54 52,43" fill={skin.rightFace} />
          {/* Subtle brand accent jewel on top face */}
          <circle cx="32" cy="21" r="3.4" fill={skin.dotColor} />
        </svg>
      </div>
      <span className="text-[12.5px] font-bold tracking-tight" style={{ color: 'var(--nb-ink)' }}>
        {skin.name}
      </span>
      <span
        className="font-mono text-[10px] uppercase tracking-wider mt-0.5"
        style={{ color: 'var(--nb-ink-subtle)' }}
      >
        {skin.sku}
      </span>
    </button>
  );
}

/** !Habits-style Frosted Floating Top Toast Capsule */
export function ToastCapsule({
  title,
  subtitle,
  offsetTop = false,
}: {
  title: string;
  subtitle?: string;
  offsetTop?: boolean;
}) {
  return (
    <div
      className={`fixed left-1/2 z-50 nb-toast-enter px-4 py-2 rounded-full flex items-center gap-2.5 shadow-2xl border ${
        offsetTop ? 'top-16' : 'top-4'
      }`}
      style={{
        background: 'rgba(18, 18, 22, 0.88)',
        backdropFilter: 'blur(20px)',
        borderColor: 'rgba(255, 255, 255, 0.14)',
        color: '#F5F3EE',
      }}
    >
      <span className="w-2 h-2 rounded-full bg-[#FFA000] shadow-[0_0_8px_#FFA000]" />
      <span className="text-[12px] font-bold tracking-tight">{title}</span>
      {subtitle && <span className="text-[11.5px] text-zinc-400">{subtitle}</span>}
    </div>
  );
}
