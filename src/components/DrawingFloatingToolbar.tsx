import { useState } from 'react';
import type { Drawing, LineStyle } from '@/lib/drawings';
import {
  Trash2,
  Lock,
  Unlock,
  Copy,
  X,
  ShoppingCart,
  Eye,
  EyeOff,
  Settings,
} from 'lucide-react';

interface DrawingFloatingToolbarProps {
  drawing: Drawing;
  onUpdate: (updated: Drawing) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onPlaceOrder?: () => void;
  onClose: () => void;
}

const QUICK_COLORS = [
  '#f59e0b', '#d4a54a', '#4caf50', '#e05347', '#2196f3',
  '#9c27b0', '#ff9800', '#00bcd4', '#ffffff', '#607d8b',
];
const LINE_WIDTHS = [1, 2, 3];
const STROKE_STYLES: { value: LineStyle; label: string; preview: string }[] = [
  { value: 'solid', label: 'Solid', preview: '──' },
  { value: 'dashed', label: 'Dashed', preview: '╌╌' },
];

export function DrawingFloatingToolbar({
  drawing,
  onUpdate,
  onDelete,
  onDuplicate,
  onPlaceOrder,
  onClose,
}: DrawingFloatingToolbarProps) {
  const [activePopover, setActivePopover] = useState<'color' | 'fill' | 'settings' | null>(null);

  const isPosition = drawing.type === 'position_long' || drawing.type === 'position_short';
  const supportsExtend = ['trendline', 'ray', 'extended_line', 'horizontal'].includes(drawing.type);
  const supportsFill = ['rectangle', 'ellipse', 'triangle', 'price_range'].includes(drawing.type);
  const opacity = drawing.opacity ?? 1;

  const togglePopover = (key: 'color' | 'fill' | 'settings') => {
    setActivePopover((prev) => (prev === key ? null : key));
  };

  return (
    <div
      className="absolute z-40 left-[52px] bottom-[36px] flex flex-col items-start animate-in fade-in duration-150 select-none"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Upward Popovers (never clip bottom axis or collide with right-side SL/TP badges) */}
      {activePopover === 'color' && (
        <div className="mb-1.5 flex items-center gap-1 bg-[#181715]/95 backdrop-blur-md border border-[#2a2926] rounded-lg shadow-2xl px-2 py-1.5">
          {QUICK_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`w-4 h-4 rounded-full border transition-all cursor-pointer ${
                drawing.color === c ? 'border-white scale-110 ring-1 ring-[#f59e0b]' : 'border-[#2a2926] hover:scale-105'
              }`}
              style={{ backgroundColor: c }}
              onClick={() => {
                onUpdate({ ...drawing, color: c });
                setActivePopover(null);
              }}
              title={c}
            />
          ))}
          <div className="w-px h-4 bg-[#2a2926] mx-0.5" />
          <input
            type="color"
            value={drawing.color}
            onChange={(e) => onUpdate({ ...drawing, color: e.target.value })}
            className="w-5 h-5 bg-transparent border border-[#2a2926] rounded cursor-pointer"
            title="Custom stroke color"
          />
        </div>
      )}

      {activePopover === 'fill' && supportsFill && (
        <div className="mb-1.5 bg-[#181715]/95 backdrop-blur-md border border-[#2a2926] rounded-lg shadow-2xl px-2.5 py-2 space-y-2 min-w-[210px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase text-muted-foreground">Fill Color</span>
            <div className="flex items-center gap-1">
              {['#f59e0b', '#4caf50', '#e05347', '#2196f3', '#9c27b0'].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`w-4 h-4 rounded-full border cursor-pointer ${
                    drawing.fillColor === c ? 'border-white ring-1 ring-[#f59e0b]' : 'border-[#2a2926]'
                  }`}
                  style={{ backgroundColor: c }}
                  onClick={() => onUpdate({ ...drawing, fillColor: c })}
                />
              ))}
              <input
                type="color"
                value={drawing.fillColor || drawing.color}
                onChange={(e) => onUpdate({ ...drawing, fillColor: e.target.value })}
                className="w-4 h-4 bg-transparent border border-[#2a2926] rounded cursor-pointer"
                title="Custom fill color"
              />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-mono uppercase text-muted-foreground">Fill Alpha</span>
            <div className="flex items-center gap-1.5">
              <input
                type="range"
                min={0}
                max={0.8}
                step={0.05}
                value={drawing.fillOpacity ?? 0.15}
                onChange={(e) => onUpdate({ ...drawing, fillOpacity: parseFloat(e.target.value) })}
                className="w-20 h-1 accent-[#f59e0b] cursor-pointer"
              />
              <span className="text-[10px] font-mono text-foreground w-8 text-right">
                {Math.round((drawing.fillOpacity ?? 0.15) * 100)}%
              </span>
            </div>
          </div>
        </div>
      )}

      {activePopover === 'settings' && (
        <div className="mb-1.5 bg-[#181715]/95 backdrop-blur-md border border-[#2a2926] rounded-lg shadow-2xl px-3 py-2.5 space-y-2 min-w-[235px]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono text-muted-foreground uppercase">Opacity</span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={opacity}
                onChange={(e) => onUpdate({ ...drawing, opacity: parseFloat(e.target.value) })}
                className="w-20 h-1 accent-[#f59e0b] cursor-pointer"
              />
              <span className="text-[10px] font-mono text-foreground w-8 text-right">
                {Math.round(opacity * 100)}%
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono text-muted-foreground uppercase">Dotted</span>
            <button
              type="button"
              onClick={() => onUpdate({ ...drawing, lineStyle: drawing.lineStyle === 'dotted' ? 'solid' : 'dotted' })}
              className={`px-2 py-0.5 text-[10px] font-mono rounded cursor-pointer ${
                drawing.lineStyle === 'dotted'
                  ? 'bg-[#292620] text-[#f59e0b] border border-[#f59e0b]/40'
                  : 'bg-[#141413] text-muted-foreground border border-[#2a2926]'
              }`}
            >
              ┈┈ Dotted
            </button>
          </div>

          {supportsExtend && (
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono text-muted-foreground uppercase">Extend</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className={`px-2 py-0.5 text-[10px] rounded cursor-pointer ${
                    drawing.extendLeft ? 'bg-[#292620] text-[#f59e0b]' : 'bg-[#141413] text-muted-foreground'
                  }`}
                  onClick={() => onUpdate({ ...drawing, extendLeft: !drawing.extendLeft })}
                >
                  ← Left
                </button>
                <button
                  type="button"
                  className={`px-2 py-0.5 text-[10px] rounded cursor-pointer ${
                    drawing.extendRight ? 'bg-[#292620] text-[#f59e0b]' : 'bg-[#141413] text-muted-foreground'
                  }`}
                  onClick={() => onUpdate({ ...drawing, extendRight: !drawing.extendRight })}
                >
                  Right →
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono text-muted-foreground uppercase">Label</span>
            <button
              type="button"
              className={`w-8 h-4 rounded-full transition-colors relative cursor-pointer ${
                drawing.showLabel !== false ? 'bg-[#f59e0b]' : 'bg-[#2a2926]'
              }`}
              onClick={() => onUpdate({ ...drawing, showLabel: drawing.showLabel === false })}
            >
              <div
                className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                  drawing.showLabel !== false ? 'left-4' : 'left-0.5'
                }`}
              />
            </button>
          </div>

          {drawing.type === 'text' && (
            <div>
              <span className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Note</span>
              <input
                type="text"
                value={drawing.text || ''}
                onChange={(e) => onUpdate({ ...drawing, text: e.target.value })}
                placeholder="Enter text..."
                className="w-full bg-[#141413] text-foreground border border-[#2a2926] rounded px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
              />
            </div>
          )}

          {isPosition && drawing.entryPrice != null && (
            <div className="pt-1.5 border-t border-[#2a2926] text-[10px] font-mono space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Entry</span>
                <span className="text-foreground">{drawing.entryPrice.toFixed(5)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">R:R</span>
                <span className="text-[#f59e0b] font-semibold">1:{drawing.riskRewardRatio?.toFixed(1) ?? '—'}</span>
              </div>
            </div>
          )}

          <div className="pt-1.5 border-t border-[#2a2926] flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={() => onUpdate({ ...drawing, visible: drawing.visible === false })}
              className="flex items-center gap-1 px-2 py-1 rounded bg-[#141413] hover:bg-[#292620] border border-[#2a2926] text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              {drawing.visible === false ? <EyeOff size={11} /> : <Eye size={11} />}
              <span>{drawing.visible === false ? 'Show' : 'Hide'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(drawing.id)}
              className="flex items-center gap-1 px-2 py-1 rounded bg-[#141413] hover:bg-[#292620] border border-[#2a2926] text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <Copy size={11} />
              <span>Clone</span>
            </button>
            {onPlaceOrder && (
              <button
                type="button"
                onClick={onPlaceOrder}
                className="flex items-center gap-1 px-2 py-1 rounded bg-[#f59e0b]/15 hover:bg-[#f59e0b]/25 border border-[#f59e0b]/35 text-[10px] font-semibold text-[#f59e0b] cursor-pointer"
              >
                <ShoppingCart size={11} />
                <span>Order</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Single-Row Pill Banner (height: 30px, max-width: 340px) */}
      <div className="h-[30px] max-w-[340px] px-2 gap-1.5 rounded-full border border-[#2a2926] bg-[#181715]/95 backdrop-blur-md shadow-2xl flex items-center">
        {/* Color Dot */}
        <button
          type="button"
          className="w-4 h-4 rounded-full border border-white/25 hover:scale-110 transition-transform shrink-0 cursor-pointer"
          style={{ backgroundColor: drawing.color }}
          onClick={() => togglePopover('color')}
          title="Stroke color"
          aria-label="Stroke color"
        />

        {/* Fill Dot (shapes / zones) */}
        {supportsFill && (
          <button
            type="button"
            className="w-4 h-4 rounded-full border border-white/25 hover:scale-110 transition-transform shrink-0 cursor-pointer relative"
            style={{ backgroundColor: drawing.fillColor || drawing.color, opacity: Math.max(0.35, drawing.fillOpacity ?? 0.35) }}
            onClick={() => togglePopover('fill')}
            title="Fill color & opacity"
            aria-label="Fill color"
          />
        )}

        <div className="w-px h-3.5 bg-[#2a2926] shrink-0" />

        {/* Line Weight (1 / 2 / 3px) */}
        <div className="flex items-center gap-0.5 shrink-0">
          {LINE_WIDTHS.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => onUpdate({ ...drawing, lineWidth: w })}
              className={`w-5 h-5 flex items-center justify-center rounded-full transition-colors cursor-pointer ${
                drawing.lineWidth === w
                  ? 'bg-[#292620] text-[#f59e0b]'
                  : 'text-muted-foreground hover:text-foreground hover:bg-[#292620]/60'
              }`}
              title={`${w}px stroke`}
            >
              <span
                className="block rounded-full bg-current"
                style={{ width: 10, height: w }}
              />
            </button>
          ))}
        </div>

        <div className="w-px h-3.5 bg-[#2a2926] shrink-0" />

        {/* Stroke Style (Solid / Dash) */}
        <div className="flex items-center gap-0.5 shrink-0">
          {STROKE_STYLES.map((s) => (
            <button
              key={s.value}
              type="button"
              onClick={() => onUpdate({ ...drawing, lineStyle: s.value })}
              className={`px-1.5 h-5 flex items-center justify-center rounded-full text-[10px] font-mono leading-none transition-colors cursor-pointer ${
                drawing.lineStyle === s.value
                  ? 'bg-[#292620] text-[#f59e0b]'
                  : 'text-muted-foreground hover:text-foreground hover:bg-[#292620]/60'
              }`}
              title={s.label}
            >
              {s.preview}
            </button>
          ))}
        </div>

        <div className="w-px h-3.5 bg-[#2a2926] shrink-0" />

        {/* Settings */}
        <button
          type="button"
          onClick={() => togglePopover('settings')}
          className={`w-5 h-5 flex items-center justify-center rounded-full transition-colors shrink-0 cursor-pointer ${
            activePopover === 'settings'
              ? 'bg-[#292620] text-[#f59e0b]'
              : 'text-muted-foreground hover:text-foreground hover:bg-[#292620]/60'
          }`}
          title="Settings & more"
          aria-label="Drawing settings"
        >
          <Settings size={12} />
        </button>

        {/* Lock */}
        <button
          type="button"
          onClick={() => onUpdate({ ...drawing, locked: !drawing.locked })}
          className={`w-5 h-5 flex items-center justify-center rounded-full transition-colors shrink-0 cursor-pointer ${
            drawing.locked
              ? 'bg-[#292620] text-[#f59e0b]'
              : 'text-muted-foreground hover:text-foreground hover:bg-[#292620]/60'
          }`}
          title={drawing.locked ? 'Unlock' : 'Lock'}
          aria-label={drawing.locked ? 'Unlock drawing' : 'Lock drawing'}
        >
          {drawing.locked ? <Lock size={11} /> : <Unlock size={11} />}
        </button>

        {/* Delete */}
        <button
          type="button"
          onClick={() => onDelete(drawing.id)}
          className="w-5 h-5 flex items-center justify-center rounded-full text-destructive hover:bg-destructive/15 transition-colors shrink-0 cursor-pointer"
          title="Delete (Del)"
          aria-label="Delete drawing"
        >
          <Trash2 size={11} />
        </button>

        {/* Close */}
        <button
          type="button"
          onClick={onClose}
          className="w-4 h-4 flex items-center justify-center rounded-full text-muted-foreground hover:text-foreground transition-colors shrink-0 cursor-pointer"
          title="Deselect"
          aria-label="Close toolbar"
        >
          <X size={10} />
        </button>
      </div>
    </div>
  );
}
