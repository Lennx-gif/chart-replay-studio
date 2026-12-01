import { useEffect, useRef, useCallback, useState } from 'react';
import type { IChartApi, ISeriesApi } from 'lightweight-charts';
import type { Drawing, DrawingType, DrawingPoint, LineStyle } from '@/lib/drawings';
import { createDrawingId, DEFAULT_COLORS, DEFAULT_FIB_LEVELS, DEFAULT_FIB_EXT_LEVELS, getClicksNeeded } from '@/lib/drawings';
import { getPositionPnl, type Order } from '@/lib/tradeEngine';
import { priceDiffToPips } from '@/lib/currency';
import { DrawingFloatingToolbar } from './DrawingFloatingToolbar';

interface DrawingOverlayProps {
  chart: IChartApi | null;
  series: ISeriesApi<'Candlestick'> | null;
  activeTool: DrawingType | null;
  symbol: string;
  precision: number;
  onToolChange?: (tool: DrawingType | null) => void;
  drawings: Drawing[];
  onDrawingsChange: (drawings: Drawing[]) => void;
  containerRef: React.RefObject<HTMLDivElement>;
  timeframe?: number;
  orders?: Order[];
  orderDefaultSize?: number;
  pickingPendingPrice?: boolean;
  onPickPendingPrice?: (price: number) => void;
  onUpdateOrder?: (
    orderId: string,
    updates: { stopLoss?: number; takeProfit?: number; limitPrice?: number; entryPrice?: number; size?: number },
  ) => void;
  onPlacePendingOrder?: (side: 'buy' | 'sell', price: number, sl?: number, tp?: number, size?: number) => void;
}

function setLineDash(ctx: CanvasRenderingContext2D, style: LineStyle) {
  switch (style) {
    case 'dashed': ctx.setLineDash([6, 4]); break;
    case 'dotted': ctx.setLineDash([2, 3]); break;
    default: ctx.setLineDash([]); break;
  }
}

const NUBIAN_LONG = '#4caf50';
const NUBIAN_SHORT = '#e05347';
const NUBIAN_GOLD = '#d4a54a';
const NUBIAN_AMBER = '#c47d2e';

const HIT_THRESHOLD = 8;

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToLine(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
  const t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export type DragAnchor = 'body' | 'p0' | 'p1' | 'p2' | 'sl' | 'tp' | 'entry';

export function DrawingOverlay({
  chart,
  series,
  activeTool,
  symbol,
  precision,
  onToolChange,
  drawings,
  onDrawingsChange,
  containerRef,
  timeframe = 60,
  orders,
  orderDefaultSize = 1,
  pickingPendingPrice = false,
  onPickPendingPrice,
  onUpdateOrder,
  onPlacePendingOrder,
}: DrawingOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pendingPointsRef = useRef<DrawingPoint[]>([]);
  const mouseRef = useRef<{ x: number; y: number } | null>(null);
  const boundsRef = useRef<{ width: number; height: number; dpr: number }>({ width: 0, height: 0, dpr: 1 });
  const renderFnRef = useRef<(() => void) | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [hoveredDrawingId, setHoveredDrawingId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; drawingId: string } | null>(null);
  const [dragState, setDragState] = useState<{
    drawingId: string;
    anchor: DragAnchor;
    startMouse: { x: number; y: number };
    startCoord: { time: number; price: number };
    originalPoints: DrawingPoint[];
    originalDrawing: Drawing;
  } | null>(null);
  const [orderDragState, setOrderDragState] = useState<{
    orderId: string;
    type: 'entry' | 'sl' | 'tp';
    startPrice: number;
    currentPrice: number;
    side: 'buy' | 'sell';
    entryPrice: number;
    size: number;
  } | null>(null);
  const previewDrawingRef = useRef<Drawing | null>(null);
  const orderDragRef = useRef<{
    orderId: string;
    type: 'entry' | 'sl' | 'tp';
    startPrice: number;
    currentPrice: number;
    side: 'buy' | 'sell';
    entryPrice: number;
    size: number;
  } | null>(null);
  const undoStackRef = useRef<Drawing[][]>([]);
  const isBrushing = useRef(false);
  const brushPointsRef = useRef<{ x: number; y: number }[]>([]);
  const isDraggingRef = useRef(false);
  const isShiftHeldRef = useRef(false);

  // Track Shift key for geometric constraint snapping
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      isShiftHeldRef.current = e.shiftKey;
      renderFnRef.current?.();
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('keyup', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('keyup', handleKey);
    };
  }, []);

  const selectedDrawing = drawings.find(d => d.id === selectedDrawingId) || null;

  /**
   * Resilient time-scale wrapper that supports future blank areas and empty charts.
   * Extrapolates time and coordinates from the logical axis when data points are unrendered.
   */
  const getSafeTimeScale = useCallback((timeScale: any) => {
    const intervalSec = Math.max(60, Math.round((timeframe || 60) * 60));
    return {
      timeToCoordinate: (time: any): number | null => {
        const direct = timeScale.timeToCoordinate(time);
        if (direct !== null) return direct;
        const range = timeScale.getVisibleLogicalRange();
        if (!range) return null;
        const fromX = timeScale.logicalToCoordinate(range.from as any);
        const fromTime = fromX !== null ? (timeScale.coordinateToTime(fromX) as number | null) : null;
        if (fromTime !== null && fromX !== null) {
          const targetLogical = (range.from as number) + (Number(time) - fromTime) / intervalSec;
          return timeScale.logicalToCoordinate(targetLogical as any);
        }
        return null;
      },
      coordinateToTime: (x: number): number | null => {
        const direct = timeScale.coordinateToTime(x);
        if (direct !== null) return direct;
        const logical = timeScale.coordinateToLogical(x);
        if (logical !== null) {
          const range = timeScale.getVisibleLogicalRange();
          if (range) {
            const fromX = timeScale.logicalToCoordinate(range.from as any);
            const fromTime = fromX !== null ? (timeScale.coordinateToTime(fromX) as number | null) : null;
            if (fromTime !== null) {
              return Math.round(fromTime + ((logical as number) - (range.from as number)) * intervalSec);
            }
          }
          return Math.round(Date.now() / 1000 + (logical as number) * intervalSec);
        }
        return null;
      },
      coordinateToLogical: (x: number) => timeScale.coordinateToLogical(x),
      logicalToCoordinate: (l: any) => timeScale.logicalToCoordinate(l),
      getVisibleLogicalRange: () => timeScale.getVisibleLogicalRange(),
    };
  }, [timeframe]);

  /**
   * Resilient series wrapper that supports blank charts without rendered bars.
   */
  const getSafeSeries = useCallback((seriesApi: any, containerHeight = 500) => {
    return {
      priceToCoordinate: (price: number): number | null => {
        const direct = seriesApi.priceToCoordinate(price);
        if (direct !== null) return direct;
        if (containerHeight > 0) {
          return containerHeight * (1 - Math.max(0, Math.min(100, price)) / 100);
        }
        return null;
      },
      coordinateToPrice: (y: number): number | null => {
        const direct = seriesApi.coordinateToPrice(y);
        if (direct !== null) return direct;
        if (containerHeight > 0) {
          return Math.max(0, 100 * (1 - y / containerHeight));
        }
        return null;
      },
    };
  }, []);

  const getBarAndPrice = useCallback((e: MouseEvent): DrawingPoint | null => {
    if (!chart || !series || !containerRef.current) return null;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const safeTimeScale = getSafeTimeScale(chart.timeScale());
    const safeSeries = getSafeSeries(series, rect.height);

    const timeCoord = safeTimeScale.coordinateToTime(x);
    const priceCoord = safeSeries.coordinateToPrice(y);
    if (timeCoord === null || priceCoord === null) return null;
    return { time: timeCoord, price: priceCoord };
  }, [chart, series, containerRef, getSafeTimeScale, getSafeSeries]);

  const snapPrice = useCallback((price: number) => {
    return Number(price.toFixed(precision));
  }, [precision]);

  const hitTestDrawing = useCallback((mx: number, my: number): Drawing | null => {
    if (!chart || !series) return null;
    const timeScale = chart.timeScale();
    let best: Drawing | null = null;
    let bestDist = HIT_THRESHOLD;

    for (const d of drawings) {
      if (d.locked || d.visible === false) continue;
      let dist = Infinity;

      if (d.type === 'horizontal' && d.points[0]) {
        const y = series.priceToCoordinate(d.points[0].price);
        if (y !== null) dist = Math.abs(my - y);
      } else if (d.type === 'vertical' && d.points[0]) {
        const x = timeScale.timeToCoordinate(d.points[0].time as any);
        if (x !== null) dist = Math.abs(mx - x);
      } else if (d.type === 'text' && d.points[0]) {
        const x = timeScale.timeToCoordinate(d.points[0].time as any);
        const y = series.priceToCoordinate(d.points[0].price);
        if (x !== null && y !== null) dist = Math.hypot(mx - x, my - y);
      } else if (['trendline', 'fibonacci', 'fib_extension', 'info_line', 'measure', 'price_range'].includes(d.type) && d.points.length === 2) {
        const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
        const y1 = series.priceToCoordinate(d.points[0].price);
        const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
        const y2 = series.priceToCoordinate(d.points[1].price);
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          dist = distToSegment(mx, my, x1, y1, x2, y2);
        }
      } else if ((d.type === 'ray' || d.type === 'extended_line') && d.points.length === 2) {
        const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
        const y1 = series.priceToCoordinate(d.points[0].price);
        const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
        const y2 = series.priceToCoordinate(d.points[1].price);
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          dist = distToLine(mx, my, x1, y1, x2, y2);
        }
      } else if ((d.type === 'rectangle' || d.type === 'ellipse') && d.points.length === 2) {
        const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
        const y1 = series.priceToCoordinate(d.points[0].price);
        const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
        const y2 = series.priceToCoordinate(d.points[1].price);
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
          const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
          if (mx >= rx - HIT_THRESHOLD && mx <= rx + rw + HIT_THRESHOLD && my >= ry - HIT_THRESHOLD && my <= ry + rh + HIT_THRESHOLD) {
            const dLeft = Math.abs(mx - rx);
            const dRight = Math.abs(mx - (rx + rw));
            const dTop = Math.abs(my - ry);
            const dBottom = Math.abs(my - (ry + rh));
            dist = Math.min(dLeft, dRight, dTop, dBottom);
            if (mx >= rx && mx <= rx + rw && my >= ry && my <= ry + rh) dist = 0;
          }
        }
      } else if ((d.type === 'position_long' || d.type === 'position_short') && d.entryPrice != null) {
        const entryY = series.priceToCoordinate(d.entryPrice);
        const slY = d.stopLoss != null ? series.priceToCoordinate(d.stopLoss) : null;
        const tpY = d.takeProfit != null ? series.priceToCoordinate(d.takeProfit) : null;
        const x1 = d.points[0] ? timeScale.timeToCoordinate(d.points[0].time as any) : null;
        const boxWidth = 280;
        const leftX = x1 !== null ? x1 - 30 : 0;
        const rightX = x1 !== null ? x1 + boxWidth + 50 : 3000;

        if (mx >= leftX && mx <= rightX) {
          const dists: number[] = [];
          if (entryY !== null) dists.push(Math.abs(my - entryY));
          if (slY !== null) dists.push(Math.abs(my - slY));
          if (tpY !== null) dists.push(Math.abs(my - tpY));
          if (dists.length > 0) dist = Math.min(...dists);

          const allYs = ([entryY, slY, tpY].filter((y) => y !== null) as unknown[]) as number[];
          if (allYs.length > 0) {
            const minY = Math.min(...allYs);
            const maxY = Math.max(...allYs);
            if (my >= minY - 8 && my <= maxY + 8) dist = 0;
          }
        }
      } else if (d.type === 'triangle' && d.points.length === 3) {
        // Hit test on edges of triangle
        for (let i = 0; i < 3; i++) {
          const j = (i + 1) % 3;
          const xi = timeScale.timeToCoordinate(d.points[i].time as any);
          const yi = series.priceToCoordinate(d.points[i].price);
          const xj = timeScale.timeToCoordinate(d.points[j].time as any);
          const yj = series.priceToCoordinate(d.points[j].price);
          if (xi !== null && yi !== null && xj !== null && yj !== null) {
            dist = Math.min(dist, distToSegment(mx, my, xi, yi, xj, yj));
          }
        }
      } else if (d.type === 'pitchfork' && d.points.length === 3) {
        const x0 = timeScale.timeToCoordinate(d.points[0].time as any);
        const y0 = series.priceToCoordinate(d.points[0].price);
        if (x0 !== null && y0 !== null) {
          dist = Math.hypot(mx - x0, my - y0);
        }
      }

      if (dist < bestDist) {
        bestDist = dist;
        best = d;
      }
    }
    return best;
  }, [chart, series, drawings]);

  const findAnchorHit = useCallback((mx: number, my: number, d: Drawing): DragAnchor | null => {
    if (!chart || !series || d.locked || d.visible === false) return null;
    const timeScale = chart.timeScale();

    // Position-specific anchors (Entry, SL, TP)
    if ((d.type === 'position_long' || d.type === 'position_short') && d.entryPrice != null) {
      const entryY = series.priceToCoordinate(d.entryPrice);
      const slY = d.stopLoss != null ? series.priceToCoordinate(d.stopLoss) : null;
      const tpY = d.takeProfit != null ? series.priceToCoordinate(d.takeProfit) : null;
      const x1 = d.points[0] ? timeScale.timeToCoordinate(d.points[0].time as any) : null;
      const boxWidth = 280;
      const leftX = x1 !== null ? x1 - 30 : 0;
      const rightX = x1 !== null ? x1 + boxWidth + 50 : 3000;

      if (mx >= leftX && mx <= rightX) {
        if (slY !== null && Math.abs(my - slY) <= 18) return 'sl';
        if (tpY !== null && Math.abs(my - tpY) <= 18) return 'tp';
        if (entryY !== null && Math.abs(my - entryY) <= 14) return 'entry';
        const allYs = ([entryY, slY, tpY].filter((y) => y !== null) as unknown[]) as number[];
        if (allYs.length > 0) {
          const minY = Math.min(...allYs);
          const maxY = Math.max(...allYs);
          if (my >= minY && my <= maxY) return 'body';
        }
      }
    }

    // Anchor points p0, p1, p2
    if (d.points && d.points.length > 0) {
      if (d.points[0]) {
        const x0 = timeScale.timeToCoordinate(d.points[0].time as any);
        const y0 = series.priceToCoordinate(d.points[0].price);
        if (x0 !== null && y0 !== null && Math.hypot(mx - x0, my - y0) <= 14) return 'p0';
      }
      if (d.points[1]) {
        const x1 = timeScale.timeToCoordinate(d.points[1].time as any);
        const y1 = series.priceToCoordinate(d.points[1].price);
        if (x1 !== null && y1 !== null && Math.hypot(mx - x1, my - y1) <= 14) return 'p1';
      }
      if (d.points[2]) {
        const x2 = timeScale.timeToCoordinate(d.points[2].time as any);
        const y2 = series.priceToCoordinate(d.points[2].price);
        if (x2 !== null && y2 !== null && Math.hypot(mx - x2, my - y2) <= 14) return 'p2';
      }
    }

    return null;
  }, [chart, series]);

  /** Snaps line angle to exact 0°, 45°, or 90° increments relative to anchor coordinate. */
  const snapAngle45 = useCallback((
    anchor: { x: number; y: number },
    target: { x: number; y: number }
  ): { x: number; y: number; isHorizontal: boolean; isVertical: boolean } => {
    const dx = target.x - anchor.x;
    const dy = target.y - anchor.y;
    if (dx === 0 && dy === 0) return { x: target.x, y: target.y, isHorizontal: true, isVertical: false };
    const theta = Math.atan2(dy, dx);
    const step = Math.PI / 4;
    const snappedAngle = Math.round(theta / step) * step;
    const dist = Math.hypot(dx, dy);

    const isHorizontal = Math.abs(Math.sin(snappedAngle)) < 0.001;
    const isVertical = Math.abs(Math.cos(snappedAngle)) < 0.001;

    const sx = isVertical ? anchor.x : anchor.x + dist * Math.cos(snappedAngle);
    const sy = isHorizontal ? anchor.y : anchor.y + dist * Math.sin(snappedAngle);
    return { x: sx, y: sy, isHorizontal, isVertical };
  }, []);

  // Click handler
  const handleClick = useCallback((e: MouseEvent) => {
    setContextMenu(null);
    if (!containerRef.current) return;

    if (pickingPendingPrice && series) {
      const rect = containerRef.current.getBoundingClientRect();
      const my = e.clientY - rect.top;
      const priceCoord = series.coordinateToPrice(my);
      if (priceCoord !== null) {
        onPickPendingPrice?.(snapPrice(priceCoord));
      }
      return;
    }

    const rect = containerRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (!activeTool) {
      const hit = hitTestDrawing(mx, my);
      if (hit) {
        setSelectedDrawingId(hit.id);
      } else {
        setSelectedDrawingId(null);
      }
      return;
    }

    if (activeTool === 'brush') return; // handled by mousedown/up

    const rawPoint = getBarAndPrice(e);
    if (!rawPoint) return;
    const point = { ...rawPoint, price: snapPrice(rawPoint.price) };
    const needed = getClicksNeeded(activeTool);

    if (needed === 1) {
      const drawing: Drawing = {
        id: createDrawingId(),
        type: activeTool,
        points: [point],
        color: DEFAULT_COLORS[activeTool],
        lineWidth: activeTool === 'horizontal' ? 1 : 2,
        lineStyle: activeTool === 'horizontal' ? 'dashed' : 'solid',
        text: activeTool === 'text' ? 'Note' : undefined,
        showLabel: true,
      };
      undoStackRef.current.push(drawings);
      onDrawingsChange([...drawings, drawing]);
      setSelectedDrawingId(drawing.id);
      onToolChange?.(null);
      pendingPointsRef.current = [];
    } else if (needed === 3) {
      const pts = [...pendingPointsRef.current, point];
      if (pts.length < 3) {
        pendingPointsRef.current = pts;
      } else {
        let createdDrawing: Drawing | null = null;
        if (activeTool === 'position_long' || activeTool === 'position_short') {
          const entry = pts[0].price;
          const sl = pts[1].price;
          const tp = pts[2].price;
          const risk = Math.abs(entry - sl);
          const reward = Math.abs(tp - entry);
          const rr = risk > 0 ? reward / risk : 0;
          createdDrawing = {
            id: createDrawingId(),
            type: activeTool,
            points: pts,
            color: DEFAULT_COLORS[activeTool],
            lineWidth: 1,
            lineStyle: 'solid',
            entryPrice: entry,
            stopLoss: sl,
            takeProfit: tp,
            riskRewardRatio: rr,
            showLabel: true,
          };
        } else if (activeTool === 'triangle') {
          createdDrawing = {
            id: createDrawingId(),
            type: activeTool,
            points: pts,
            color: DEFAULT_COLORS[activeTool],
            lineWidth: 2,
            lineStyle: 'solid',
            fillOpacity: 0.1,
            showLabel: true,
          };
        } else if (activeTool === 'pitchfork') {
          createdDrawing = {
            id: createDrawingId(),
            type: activeTool,
            points: pts,
            color: DEFAULT_COLORS[activeTool],
            lineWidth: 2,
            lineStyle: 'solid',
            showLabel: true,
          };
        } else if (activeTool === 'fib_extension') {
          createdDrawing = {
            id: createDrawingId(),
            type: activeTool,
            points: pts,
            color: DEFAULT_COLORS[activeTool],
            lineWidth: 1,
            lineStyle: 'solid',
            fibLevels: DEFAULT_FIB_EXT_LEVELS,
            showLabel: true,
          };
        }
        if (createdDrawing) {
          undoStackRef.current.push(drawings);
          onDrawingsChange([...drawings, createdDrawing]);
          setSelectedDrawingId(createdDrawing.id);
          onToolChange?.(null);
        }
        pendingPointsRef.current = [];
      }
    } else {
      if (pendingPointsRef.current.length === 0) {
        pendingPointsRef.current = [point];
      } else {
        const p0 = pendingPointsRef.current[0];
        let p1 = point;

        if (e.shiftKey && chart && series) {
          const safeTimeScale = getSafeTimeScale(chart.timeScale());
          const x0 = safeTimeScale.timeToCoordinate(p0.time as any);
          const y0 = series.priceToCoordinate(p0.price);
          if (x0 !== null && y0 !== null) {
            if (activeTool === 'trendline' || activeTool === 'ray' || activeTool === 'extended_line' || activeTool === 'info_line') {
              const snapped = snapAngle45({ x: x0, y: y0 }, { x: mx, y: my });
              if (snapped.isHorizontal) {
                p1 = { ...p1, price: p0.price };
              } else if (snapped.isVertical) {
                p1 = { ...p1, time: p0.time };
              } else {
                const pCoord = series.coordinateToPrice(snapped.y);
                if (pCoord !== null) p1 = { ...p1, price: snapPrice(pCoord) };
                const tCoord = safeTimeScale.coordinateToTime(snapped.x);
                if (tCoord !== null) p1 = { ...p1, time: tCoord };
              }
            } else if (activeTool === 'rectangle') {
              const maxDist = Math.max(Math.abs(mx - x0), Math.abs(my - y0));
              const sx = x0 + Math.sign((mx - x0) || 1) * maxDist;
              const sy = y0 + Math.sign((my - y0) || 1) * maxDist;
              const pCoord = series.coordinateToPrice(sy);
              const tCoord = safeTimeScale.coordinateToTime(sx);
              p1 = {
                time: tCoord ?? p1.time,
                price: pCoord !== null ? snapPrice(pCoord) : p1.price,
              };
            }
          }
        }

        const drawing: Drawing = {
          id: createDrawingId(),
          type: activeTool,
          points: [p0, p1],
          color: DEFAULT_COLORS[activeTool],
          lineWidth: 2,
          lineStyle: 'solid',
          ...(activeTool === 'fibonacci' ? { fibLevels: DEFAULT_FIB_LEVELS } : {}),
          fillOpacity: activeTool === 'ellipse' ? 0.1 : undefined,
          showLabel: true,
        };
        undoStackRef.current.push(drawings);
        onDrawingsChange([...drawings, drawing]);
        setSelectedDrawingId(drawing.id);
        onToolChange?.(null);
        pendingPointsRef.current = [];
      }
    }
  }, [activeTool, drawings, onDrawingsChange, getBarAndPrice, snapPrice, hitTestDrawing, containerRef, onToolChange, chart, series, getSafeTimeScale, snapAngle45, pickingPendingPrice, onPickPendingPrice]);

  // Mouse move
  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!containerRef.current || !chart || !series) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    mouseRef.current = { x: mx, y: my };

    // Brush drawing
    if (isBrushing.current && activeTool === 'brush') {
      brushPointsRef.current.push({ x: mx, y: my });
      renderFnRef.current?.();
      return;
    }

    // Order SL / TP drag in progress
    if (orderDragState) {
      const priceCoord = series.coordinateToPrice(my);
      if (priceCoord !== null) {
        const snapP = snapPrice(priceCoord);
        setOrderDragState(prev => prev ? { ...prev, currentPrice: snapP } : null);
        if (canvasRef.current) canvasRef.current.style.cursor = 'ns-resize';
      }
      return;
    }

    // Drawing drag in progress
    if (dragState) {
      const priceCoord = series.coordinateToPrice(my);
      if (priceCoord === null) return;

      const snapP = snapPrice(priceCoord);
      const timeCoord = chart.timeScale().coordinateToTime(mx);
      const timeSec = (timeCoord as number | null) ?? dragState.startCoord.time;

      const d = drawings.find(dd => dd.id === dragState.drawingId);
      if (!d) return;

      let updated: Drawing | null = null;

      if (dragState.anchor === 'body') {
        let dt = timeCoord !== null ? timeSec - dragState.startCoord.time : 0;
        let dp = snapP - dragState.startCoord.price;

        // Shift constraint: lock translation strictly along single dominant axis
        if (e.shiftKey) {
          const mouseDx = mx - dragState.startMouse.x;
          const mouseDy = my - dragState.startMouse.y;
          if (Math.abs(mouseDx) >= Math.abs(mouseDy)) {
            dp = 0; // Pure horizontal time-shift at constant price
          } else {
            dt = 0; // Pure vertical price-shift at constant time
          }
        }

        if (d.type === 'horizontal' && d.points[0]) {
          updated = {
            ...d,
            points: [{ ...d.points[0], price: snapP }],
          };
        } else if (d.type === 'vertical' && d.points[0]) {
          if (timeCoord !== null) {
            updated = {
              ...d,
              points: [{ ...d.points[0], time: timeSec }],
            };
          }
        } else if (d.type === 'position_long' || d.type === 'position_short') {
          const newEntry = snapPrice((dragState.originalDrawing.entryPrice ?? d.points[0]?.price) + dp);
          const newSL = dragState.originalDrawing.stopLoss != null ? snapPrice(dragState.originalDrawing.stopLoss + dp) : undefined;
          const newTP = dragState.originalDrawing.takeProfit != null ? snapPrice(dragState.originalDrawing.takeProfit + dp) : undefined;
          const newPoints = dragState.originalPoints.map(p => ({
            time: p.time + dt,
            price: snapPrice(p.price + dp),
          }));
          updated = {
            ...d,
            entryPrice: newEntry,
            stopLoss: newSL,
            takeProfit: newTP,
            points: newPoints,
          };
        } else {
          const newPoints = dragState.originalPoints.map(p => ({
            time: p.time + dt,
            price: snapPrice(p.price + dp),
          }));
          updated = { ...d, points: newPoints };
        }
      } else if (dragState.anchor === 'p0' || dragState.anchor === 'p1') {
        const isP0 = dragState.anchor === 'p0';
        const newPoints = [...d.points];
        let pTarget = {
          time: timeCoord !== null ? timeSec : (newPoints[isP0 ? 0 : 1]?.time ?? 0),
          price: snapP,
        };

        // Shift constraint for line angle snapping (0°, 45°, 90°) or rectangle 1:1 aspect ratio
        if (e.shiftKey) {
          const otherIdx = isP0 ? 1 : 0;
          const otherPt = d.points[otherIdx];
          if (otherPt) {
            const safeTimeScale = getSafeTimeScale(chart.timeScale());
            const xOther = safeTimeScale.timeToCoordinate(otherPt.time as any);
            const yOther = series.priceToCoordinate(otherPt.price);
            if (xOther !== null && yOther !== null) {
              if (d.type === 'trendline' || d.type === 'ray' || d.type === 'extended_line' || d.type === 'info_line') {
                const snapped = snapAngle45({ x: xOther, y: yOther }, { x: mx, y: my });
                if (snapped.isHorizontal) {
                  pTarget.price = otherPt.price;
                  pTarget.time = safeTimeScale.coordinateToTime(snapped.x) ?? pTarget.time;
                } else if (snapped.isVertical) {
                  pTarget.time = otherPt.time;
                  const pCoord = series.coordinateToPrice(snapped.y);
                  if (pCoord !== null) pTarget.price = snapPrice(pCoord);
                } else {
                  pTarget.time = safeTimeScale.coordinateToTime(snapped.x) ?? pTarget.time;
                  const pCoord = series.coordinateToPrice(snapped.y);
                  if (pCoord !== null) pTarget.price = snapPrice(pCoord);
                }
              } else if (d.type === 'rectangle') {
                const maxDist = Math.max(Math.abs(mx - xOther), Math.abs(my - yOther));
                const sx = xOther + Math.sign((mx - xOther) || 1) * maxDist;
                const sy = yOther + Math.sign((my - yOther) || 1) * maxDist;
                pTarget.time = safeTimeScale.coordinateToTime(sx) ?? pTarget.time;
                const pCoord = series.coordinateToPrice(sy);
                if (pCoord !== null) pTarget.price = snapPrice(pCoord);
              }
            }
          }
        }

        if (isP0) {
          newPoints[0] = pTarget;
          updated = { ...d, points: newPoints };
          if (d.type === 'position_long' || d.type === 'position_short') {
            updated.entryPrice = pTarget.price;
            if (updated.stopLoss != null && updated.takeProfit != null) {
              const risk = Math.abs(pTarget.price - updated.stopLoss);
              const reward = Math.abs(updated.takeProfit - pTarget.price);
              updated.riskRewardRatio = risk > 0 ? reward / risk : 0;
            }
          }
        } else {
          if (newPoints.length > 1) {
            newPoints[1] = pTarget;
            updated = { ...d, points: newPoints };
          }
        }
      } else if (dragState.anchor === 'p2') {
        const newPoints = [...d.points];
        if (newPoints.length > 2) {
          newPoints[2] = { time: timeCoord !== null ? timeSec : (newPoints[2]?.time ?? 0), price: snapP };
          updated = { ...d, points: newPoints };
        }
      } else if (dragState.anchor === 'sl') {
        const entry = d.entryPrice ?? d.points[0]?.price ?? snapP;
        const tp = d.takeProfit ?? (d.points[2]?.price ?? entry);
        const risk = Math.abs(entry - snapP);
        const reward = Math.abs(tp - entry);
        const rr = risk > 0 ? reward / risk : 0;
        const newPoints = [...d.points];
        if (newPoints[1]) newPoints[1] = { ...newPoints[1], price: snapP };
        updated = {
          ...d,
          stopLoss: snapP,
          riskRewardRatio: rr,
          points: newPoints,
        };
      } else if (dragState.anchor === 'tp') {
        const entry = d.entryPrice ?? d.points[0]?.price ?? snapP;
        const sl = d.stopLoss ?? (d.points[1]?.price ?? entry);
        const risk = Math.abs(entry - sl);
        const reward = Math.abs(snapP - entry);
        const rr = risk > 0 ? reward / risk : 0;
        const newPoints = [...d.points];
        if (newPoints[2]) newPoints[2] = { ...newPoints[2], price: snapP };
        updated = {
          ...d,
          takeProfit: snapP,
          riskRewardRatio: rr,
          points: newPoints,
        };
      } else if (dragState.anchor === 'entry') {
        const oldEntry = d.entryPrice ?? snapP;
        const diff = snapP - oldEntry;
        const newSL = d.stopLoss != null ? snapPrice(d.stopLoss + diff) : undefined;
        const newTP = d.takeProfit != null ? snapPrice(d.takeProfit + diff) : undefined;
        const newPoints = [...d.points];
        if (newPoints[0]) newPoints[0] = { ...newPoints[0], price: snapP };
        if (newPoints[1] && newSL != null) newPoints[1] = { ...newPoints[1], price: newSL };
        if (newPoints[2] && newTP != null) newPoints[2] = { ...newPoints[2], price: newTP };
        updated = {
          ...d,
          entryPrice: snapP,
          stopLoss: newSL,
          takeProfit: newTP,
          points: newPoints,
        };
      }

      if (updated) {
        previewDrawingRef.current = updated;
        renderFnRef.current?.();
      }
      return;
    }

    if (!activeTool && canvasRef.current) {
      // Check live order Entry (pending) / SL / TP hover
      let hitOrderLevel = false;
      if (orders && orders.length > 0) {
        for (const o of orders) {
          if (o.status !== 'filled' && o.status !== 'pending') continue;
          if (o.status === 'pending' && o.limitPrice != null) {
            const entryY = series.priceToCoordinate(o.limitPrice);
            if (entryY !== null && Math.abs(my - entryY) <= 16) {
              canvasRef.current.style.cursor = 'ns-resize';
              hitOrderLevel = true;
              break;
            }
          }
          if (o.stopLoss != null) {
            const slY = series.priceToCoordinate(o.stopLoss);
            if (slY !== null && Math.abs(my - slY) <= 16) {
              canvasRef.current.style.cursor = 'ns-resize';
              hitOrderLevel = true;
              break;
            }
          }
          if (o.takeProfit != null) {
            const tpY = series.priceToCoordinate(o.takeProfit);
            if (tpY !== null && Math.abs(my - tpY) <= 16) {
              canvasRef.current.style.cursor = 'ns-resize';
              hitOrderLevel = true;
              break;
            }
          }
        }
      }

      if (!hitOrderLevel) {
        if (selectedDrawing) {
          const anchor = findAnchorHit(mx, my, selectedDrawing);
          if (anchor === 'p0' || anchor === 'p1' || anchor === 'p2') {
            canvasRef.current.style.cursor = 'crosshair';
          } else if (anchor === 'sl' || anchor === 'tp' || anchor === 'entry') {
            canvasRef.current.style.cursor = 'ns-resize';
          } else if (anchor === 'body') {
            canvasRef.current.style.cursor = 'grab';
          } else {
            const hit = hitTestDrawing(mx, my);
            canvasRef.current.style.cursor = hit ? 'grab' : 'default';
            setHoveredDrawingId(hit?.id || null);
          }
        } else {
          const hit = hitTestDrawing(mx, my);
          if (hit) {
            const anchor = findAnchorHit(mx, my, hit);
            if (anchor === 'sl' || anchor === 'tp' || anchor === 'entry') {
              canvasRef.current.style.cursor = 'ns-resize';
            } else {
              canvasRef.current.style.cursor = 'grab';
            }
          } else {
            canvasRef.current.style.cursor = 'default';
          }
          setHoveredDrawingId(hit?.id || null);
        }
      }
    }
    if (activeTool) {
      renderFnRef.current?.();
    }
  }, [containerRef, chart, series, activeTool, dragState, orderDragState, drawings, snapPrice, onDrawingsChange, selectedDrawing, findAnchorHit, hitTestDrawing, orders]);

  // Mouse down - start drag or brush
  const handleMouseDown = useCallback((e: MouseEvent) => {
    if (activeTool === 'brush' && e.button === 0 && containerRef.current) {
      isBrushing.current = true;
      const rect = containerRef.current.getBoundingClientRect();
      brushPointsRef.current = [{ x: e.clientX - rect.left, y: e.clientY - rect.top }];
      e.preventDefault();
      return;
    }

    if (activeTool || e.button !== 0 || !containerRef.current || !chart || !series) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const priceCoord = series.coordinateToPrice(my);
    if (priceCoord === null) return;
    const timeCoord = chart.timeScale().coordinateToTime(mx);
    const timeSec = (timeCoord as number | null) ?? 0;

    // 1. Check active live orders Entry (pending), SL and TP drag
    if (orders && orders.length > 0) {
      for (const o of orders) {
        if (o.status !== 'filled' && o.status !== 'pending') continue;
        const entry = o.fillPrice ?? o.limitPrice;
        if (!entry) continue;

        // Check Pending Order Entry line
        if (o.status === 'pending' && o.limitPrice != null) {
          const entryY = series.priceToCoordinate(o.limitPrice);
          if (entryY !== null && Math.abs(my - entryY) <= 16) {
            e.preventDefault();
            e.stopPropagation();
            isDraggingRef.current = true;
            chart.applyOptions({ handleScroll: false, handleScale: false });
            setOrderDragState({
              orderId: o.id,
              type: 'entry',
              startPrice: o.limitPrice,
              currentPrice: o.limitPrice,
              side: o.side,
              entryPrice: o.limitPrice,
              size: o.size,
            });
            return;
          }
        }

        // Check SL
        if (o.stopLoss != null) {
          const slY = series.priceToCoordinate(o.stopLoss);
          if (slY !== null && Math.abs(my - slY) <= 16) {
            e.preventDefault();
            e.stopPropagation();
            isDraggingRef.current = true;
            chart.applyOptions({ handleScroll: false, handleScale: false });
            setOrderDragState({
              orderId: o.id,
              type: 'sl',
              startPrice: o.stopLoss,
              currentPrice: o.stopLoss,
              side: o.side,
              entryPrice: entry,
              size: o.size,
            });
            return;
          }
        }

        // Check TP
        if (o.takeProfit != null) {
          const tpY = series.priceToCoordinate(o.takeProfit);
          if (tpY !== null && Math.abs(my - tpY) <= 16) {
            e.preventDefault();
            e.stopPropagation();
            isDraggingRef.current = true;
            chart.applyOptions({ handleScroll: false, handleScale: false });
            setOrderDragState({
              orderId: o.id,
              type: 'tp',
              startPrice: o.takeProfit,
              currentPrice: o.takeProfit,
              side: o.side,
              entryPrice: entry,
              size: o.size,
            });
            return;
          }
        }
      }
    }

    // 2. Check currently selected drawing first
    if (selectedDrawing && !selectedDrawing.locked && selectedDrawing.visible !== false) {
      const anchor = findAnchorHit(mx, my, selectedDrawing);
      if (anchor) {
        e.preventDefault();
        e.stopPropagation();
        isDraggingRef.current = true;
        chart.applyOptions({ handleScroll: false, handleScale: false });
        setDragState({
          drawingId: selectedDrawing.id,
          anchor,
          startMouse: { x: mx, y: my },
          startCoord: { time: timeSec || (selectedDrawing.points[0]?.time ?? 0), price: snapPrice(priceCoord) },
          originalPoints: selectedDrawing.points.map(p => ({ ...p })),
          originalDrawing: { ...selectedDrawing },
        });
        return;
      }
    }

    // 3. Check hit against any drawing
    const hit = hitTestDrawing(mx, my);
    if (hit && !hit.locked && hit.visible !== false) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedDrawingId(hit.id);
      isDraggingRef.current = true;
      chart.applyOptions({ handleScroll: false, handleScale: false });

      const anchor = findAnchorHit(mx, my, hit) || 'body';
      setDragState({
        drawingId: hit.id,
        anchor,
        startMouse: { x: mx, y: my },
        startCoord: { time: timeSec || (hit.points[0]?.time ?? 0), price: snapPrice(priceCoord) },
        originalPoints: hit.points.map(p => ({ ...p })),
        originalDrawing: { ...hit },
      });
    }
  }, [activeTool, containerRef, chart, series, selectedDrawing, findAnchorHit, hitTestDrawing, snapPrice, orders]);

  const handleMouseUp = useCallback(() => {
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      chart?.applyOptions({ handleScroll: true, handleScale: true });
    }

    if (orderDragState) {
      if (orderDragState.currentPrice !== orderDragState.startPrice) {
        if (orderDragState.type === 'entry') {
          onUpdateOrder?.(orderDragState.orderId, {
            limitPrice: orderDragState.currentPrice,
            entryPrice: orderDragState.currentPrice,
          });
        } else if (orderDragState.type === 'sl') {
          onUpdateOrder?.(orderDragState.orderId, { stopLoss: orderDragState.currentPrice });
        } else if (orderDragState.type === 'tp') {
          onUpdateOrder?.(orderDragState.orderId, { takeProfit: orderDragState.currentPrice });
        }
      }
      setOrderDragState(null);
      if (canvasRef.current) canvasRef.current.style.cursor = 'default';
    }

    if (previewDrawingRef.current) {
      const finalDrawing = previewDrawingRef.current;
      undoStackRef.current.push(structuredClone(drawings));
      onDrawingsChange(drawings.map(dd => dd.id === finalDrawing.id ? finalDrawing : dd));
      previewDrawingRef.current = null;
    }

    if (dragState) {
      setDragState(null);
      if (canvasRef.current) canvasRef.current.style.cursor = 'default';
    }

    // Finish brush stroke
    if (isBrushing.current && activeTool === 'brush' && brushPointsRef.current.length > 2) {
      const drawing: Drawing = {
        id: createDrawingId(),
        type: 'brush',
        points: [], // brush uses brushPoints instead
        color: DEFAULT_COLORS.brush,
        lineWidth: 2,
        lineStyle: 'solid',
        brushPoints: [...brushPointsRef.current],
      };
      undoStackRef.current.push(structuredClone(drawings));
      onDrawingsChange([...drawings, drawing]);
      onToolChange?.(null);
    }
    isBrushing.current = false;
    brushPointsRef.current = [];
  }, [orderDragState, dragState, activeTool, drawings, onDrawingsChange, onUpdateOrder, onToolChange]);

  // Right-click context menu
  const handleContextMenu = useCallback((e: MouseEvent) => {
    if (pendingPointsRef.current.length > 0) {
      e.preventDefault();
      pendingPointsRef.current = [];
      return;
    }
    if (activeTool) {
      e.preventDefault();
      onToolChange?.(null);
      return;
    }
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = hitTestDrawing(mx, my);
    if (hit) {
      e.preventDefault();
      setSelectedDrawingId(hit.id);
      setContextMenu({ x: mx, y: my, drawingId: hit.id });
    }
  }, [activeTool, hitTestDrawing, containerRef, onToolChange]);

  // Keyboard: Delete/Backspace
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') {
        if (activeTool) onToolChange?.(null);
        pendingPointsRef.current = [];
        isBrushing.current = false;
        brushPointsRef.current = [];
        previewDrawingRef.current = null;
        if (isDraggingRef.current) {
          isDraggingRef.current = false;
          chart?.applyOptions({ handleScroll: true, handleScale: true });
        }
        setOrderDragState(null);
        setDragState(null);
        renderFnRef.current?.();
        setSelectedDrawingId(null);
        setContextMenu(null);
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingId) {
        e.preventDefault();
        undoStackRef.current.push(structuredClone(drawings));
        onDrawingsChange(drawings.filter(d => d.id !== selectedDrawingId));
        setSelectedDrawingId(null);
      }
      // Ctrl+Z / Cmd+Z undo last drawing action
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
        e.preventDefault();
        const prev = undoStackRef.current.pop();
        if (prev) {
          onDrawingsChange(prev);
          setSelectedDrawingId(null);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedDrawingId, drawings, onDrawingsChange, activeTool, onToolChange, chart]);

  useEffect(() => {
    pendingPointsRef.current = [];
    isBrushing.current = false;
    brushPointsRef.current = [];
    renderFnRef.current?.();
  }, [activeTool]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.addEventListener('click', handleClick);
    el.addEventListener('mousemove', handleMouseMove);
    el.addEventListener('pointermove', handleMouseMove as any);
    el.addEventListener('mousedown', handleMouseDown, { capture: true });
    el.addEventListener('pointerdown', handleMouseDown as any, { capture: true });
    el.addEventListener('mouseup', handleMouseUp);
    el.addEventListener('pointerup', handleMouseUp as any);
    el.addEventListener('pointercancel', handleMouseUp as any);
    el.addEventListener('contextmenu', handleContextMenu);
    return () => {
      el.removeEventListener('click', handleClick);
      el.removeEventListener('mousemove', handleMouseMove);
      el.removeEventListener('pointermove', handleMouseMove as any);
      el.removeEventListener('mousedown', handleMouseDown, { capture: true });
      el.removeEventListener('pointerdown', handleMouseDown as any, { capture: true });
      el.removeEventListener('mouseup', handleMouseUp);
      el.removeEventListener('pointerup', handleMouseUp as any);
      el.removeEventListener('pointercancel', handleMouseUp as any);
      el.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [handleClick, handleMouseMove, handleMouseDown, handleMouseUp, handleContextMenu, containerRef]);

  // Window drag isolation: prevents mouse gestures from panning/zooming the chart while dragging
  useEffect(() => {
    if (!dragState && !orderDragState) return;

    const onWindowMove = (e: MouseEvent) => {
      e.stopPropagation();
      handleMouseMove(e);
    };
    const onWindowUp = (e: MouseEvent) => {
      e.stopPropagation();
      handleMouseUp();
    };

    window.addEventListener('mousemove', onWindowMove, { capture: true });
    window.addEventListener('pointermove', onWindowMove as any, { capture: true });
    window.addEventListener('mouseup', onWindowUp, { capture: true });
    window.addEventListener('pointerup', onWindowUp as any, { capture: true });
    window.addEventListener('pointercancel', onWindowUp as any, { capture: true });

    return () => {
      window.removeEventListener('mousemove', onWindowMove, { capture: true });
      window.removeEventListener('pointermove', onWindowMove as any, { capture: true });
      window.removeEventListener('mouseup', onWindowUp, { capture: true });
      window.removeEventListener('pointerup', onWindowUp as any, { capture: true });
      window.removeEventListener('pointercancel', onWindowUp as any, { capture: true });
    };
  }, [dragState, orderDragState, handleMouseMove, handleMouseUp]);

  // Render loop
  useEffect(() => {
    if (!chart || !series || !canvasRef.current || !containerRef.current) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    let rafId: number | null = null;

    // Fast resize observer that only resets canvas bitmap when physical layout dimensions change
    const updateCanvasSize = (w: number, h: number) => {
      const dpr = window.devicePixelRatio || 1;
      if (w <= 0 || h <= 0) return;
      if (boundsRef.current.width !== w || boundsRef.current.height !== h || boundsRef.current.dpr !== dpr) {
        boundsRef.current = { width: w, height: h, dpr };
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
      }
    };

    const initialRect = container.getBoundingClientRect();
    updateCanvasSize(initialRect.width, initialRect.height);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          updateCanvasSize(width, height);
          scheduleRender();
        }
      }
    });
    ro.observe(container);
    const handleWindowResize = () => {
      const rect = container.getBoundingClientRect();
      updateCanvasSize(rect.width, rect.height);
      scheduleRender();
    };
    window.addEventListener('resize', handleWindowResize);

    const render = () => {
      const { width, height, dpr } = boundsRef.current;
      if (width <= 0 || height <= 0) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const timeScale = chart.timeScale();

      for (const rawDrawing of drawings) {
        const drawing = (previewDrawingRef.current && previewDrawingRef.current.id === rawDrawing.id)
          ? previewDrawingRef.current
          : rawDrawing;
        if (drawing.visible === false) continue;
        const isSelected = drawing.id === selectedDrawingId;
        const isHovered = drawing.id === hoveredDrawingId;
        const alpha = drawing.opacity ?? 1;

        ctx.strokeStyle = drawing.color;
        ctx.fillStyle = drawing.color;
        ctx.lineWidth = drawing.lineWidth;
        ctx.globalAlpha = alpha;
        setLineDash(ctx, drawing.lineStyle);

        ctx.lineWidth = Math.max(1, drawing.lineWidth);
        if (isSelected) {
          ctx.shadowColor = drawing.color;
          ctx.shadowBlur = 4;
        } else if (isHovered) {
          ctx.shadowColor = drawing.color;
          ctx.shadowBlur = 2;
        }

        if (drawing.locked) ctx.globalAlpha = alpha * 0.5;

        // --- Draw each type ---
        if (drawing.type === 'horizontal' && drawing.points[0]) {
          renderHorizontal(ctx, drawing, series, width, isSelected);
        } else if (drawing.type === 'vertical' && drawing.points[0]) {
          renderVertical(ctx, drawing, timeScale, height, isSelected);
        } else if (drawing.type === 'trendline' && drawing.points.length === 2) {
          renderTrendline(ctx, drawing, series, timeScale, isSelected, width);
        } else if (drawing.type === 'ray' && drawing.points.length === 2) {
          renderRay(ctx, drawing, series, timeScale, isSelected, width);
        } else if (drawing.type === 'extended_line' && drawing.points.length === 2) {
          renderExtendedLine(ctx, drawing, series, timeScale, isSelected, width);
        } else if (drawing.type === 'info_line' && drawing.points.length === 2) {
          renderInfoLine(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'rectangle' && drawing.points.length === 2) {
          renderRectangle(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'ellipse' && drawing.points.length === 2) {
          renderEllipse(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'triangle' && drawing.points.length === 3) {
          renderTriangle(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'fibonacci' && drawing.points.length === 2) {
          renderFibonacci(ctx, drawing, series, timeScale, width, isSelected);
        } else if (drawing.type === 'fib_extension' && drawing.points.length === 3) {
          renderFibExtension(ctx, drawing, series, timeScale, width, isSelected);
        } else if (drawing.type === 'pitchfork' && drawing.points.length === 3) {
          renderPitchfork(ctx, drawing, series, timeScale, isSelected, width);
        } else if ((drawing.type === 'position_long' || drawing.type === 'position_short') && drawing.points.length >= 3) {
          renderPosition(ctx, drawing, series, timeScale, width, isSelected);
        } else if (drawing.type === 'measure' && drawing.points.length === 2) {
          renderMeasure(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'price_range' && drawing.points.length === 2) {
          renderPriceRange(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'text' && drawing.points[0]) {
          renderText(ctx, drawing, series, timeScale, isSelected);
        } else if (drawing.type === 'brush' && drawing.brushPoints && drawing.brushPoints.length > 1) {
          renderBrush(ctx, drawing);
        }

        ctx.shadowBlur = 0;
        ctx.shadowColor = 'transparent';
        ctx.globalAlpha = 1;
        ctx.setLineDash([]);
      }

      // Live order draggable badges & ghost lines
      if (orders && orders.length > 0) {
        for (const o of orders) {
          if (o.status !== 'filled' && o.status !== 'pending') continue;
          const entry = o.fillPrice ?? o.limitPrice;
          if (!entry) continue;

          const isDraggingEntry = orderDragState?.orderId === o.id && orderDragState.type === 'entry';
          const isDraggingSL = orderDragState?.orderId === o.id && orderDragState.type === 'sl';
          const isDraggingTP = orderDragState?.orderId === o.id && orderDragState.type === 'tp';

          const activeEntry = isDraggingEntry ? orderDragState.currentPrice : entry;
          const activeSL = isDraggingSL ? orderDragState.currentPrice : o.stopLoss;
          const activeTP = isDraggingTP ? orderDragState.currentPrice : o.takeProfit;

          // Render Pending Entry Draggable Badge
          if (o.status === 'pending' && activeEntry != null) {
            const entryY = series.priceToCoordinate(activeEntry);
            if (entryY !== null) {
              const badgeW = 112;
              const badgeH = 20;
              const badgeX = width - badgeW - 65;
              const typeTag = o.type === 'stop' ? 'STP' : 'LMT';
              const sideTag = o.side === 'buy' ? 'BUY' : 'SELL';
              ctx.save();
              ctx.fillStyle = isDraggingEntry ? '#f59e0b' : '#181715eb';
              ctx.strokeStyle = isDraggingEntry ? '#f59e0b' : '#5b9bd5';
              ctx.lineWidth = isDraggingEntry ? 2 : 1.5;
              ctx.beginPath();
              ctx.roundRect(badgeX, entryY - badgeH / 2, badgeW, badgeH, 4);
              ctx.fill();
              ctx.stroke();

              ctx.font = 'bold 9px JetBrains Mono, monospace';
              ctx.fillStyle = isDraggingEntry ? '#141413' : '#7cb7ec';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(
                `${sideTag} ${typeTag} ${activeEntry.toFixed(activeEntry > 10 ? 2 : 4)} ↕`,
                badgeX + badgeW / 2,
                entryY,
              );

              if (isDraggingEntry) {
                const deltaPips = priceDiffToPips(activeEntry - orderDragState.startPrice, symbol, activeEntry);
                const dirSign = activeEntry >= orderDragState.startPrice ? '+' : '-';
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = '#f59e0b';
                ctx.beginPath(); ctx.moveTo(0, entryY); ctx.lineTo(width, entryY); ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle = '#f59e0b';
                ctx.fillText(`${dirSign}${deltaPips.toFixed(1)}p · ${o.size}L`, badgeX - 52, entryY);
              }
              ctx.restore();
            }
          }

          // Render SL Draggable Badge
          if (activeSL != null) {
            const slY = series.priceToCoordinate(activeSL);
            if (slY !== null) {
              const badgeW = 96;
              const badgeH = 20;
              const badgeX = width - badgeW - 65;
              ctx.save();
              ctx.fillStyle = isDraggingSL ? '#e05347' : '#1e1412e6';
              ctx.strokeStyle = '#e05347';
              ctx.lineWidth = isDraggingSL ? 2 : 1.5;
              ctx.beginPath();
              ctx.roundRect(badgeX, slY - badgeH / 2, badgeW, badgeH, 4);
              ctx.fill();
              ctx.stroke();

              ctx.font = 'bold 9px JetBrains Mono, monospace';
              ctx.fillStyle = isDraggingSL ? '#ffffff' : '#e05347';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`SL ${activeSL.toFixed(activeSL > 10 ? 2 : 4)} ↕`, badgeX + badgeW / 2, slY);

              // Projected loss / pips tag
              const { pnl, pnlPips } = getPositionPnl({ ...o, fillPrice: entry }, activeSL, symbol);
              const infoText = `${pnlPips.toFixed(1)}p (${pnl < 0 ? '-' : '+'}$${Math.abs(pnl).toFixed(2)})`;

              if (isDraggingSL) {
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = '#e05347';
                ctx.beginPath(); ctx.moveTo(0, slY); ctx.lineTo(width, slY); ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle = '#ff7b72';
                ctx.fillText(infoText, badgeX - 52, slY);
              } else {
                ctx.font = '8px JetBrains Mono, monospace';
                ctx.fillStyle = '#e05347a0';
                ctx.fillText(infoText, badgeX - 44, slY);
              }
              ctx.restore();
            }
          }

          // Render TP Draggable Badge
          if (activeTP != null) {
            const tpY = series.priceToCoordinate(activeTP);
            if (tpY !== null) {
              const badgeW = 96;
              const badgeH = 20;
              const badgeX = width - badgeW - 65;
              ctx.save();
              ctx.fillStyle = isDraggingTP ? '#4caf50' : '#121e14e6';
              ctx.strokeStyle = '#4caf50';
              ctx.lineWidth = isDraggingTP ? 2 : 1.5;
              ctx.beginPath();
              ctx.roundRect(badgeX, tpY - badgeH / 2, badgeW, badgeH, 4);
              ctx.fill();
              ctx.stroke();

              ctx.font = 'bold 9px JetBrains Mono, monospace';
              ctx.fillStyle = isDraggingTP ? '#ffffff' : '#4caf50';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(`TP ${activeTP.toFixed(activeTP > 10 ? 2 : 4)} ↕`, badgeX + badgeW / 2, tpY);

              // Projected profit / pips tag
              const { pnl, pnlPips } = getPositionPnl({ ...o, fillPrice: entry }, activeTP, symbol);
              const infoText = `${pnlPips.toFixed(1)}p (${pnl < 0 ? '-' : '+'}$${Math.abs(pnl).toFixed(2)})`;

              if (isDraggingTP) {
                ctx.setLineDash([4, 4]);
                ctx.strokeStyle = '#4caf50';
                ctx.beginPath(); ctx.moveTo(0, tpY); ctx.lineTo(width, tpY); ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle = '#7ee787';
                ctx.fillText(infoText, badgeX - 52, tpY);
              } else {
                ctx.font = '8px JetBrains Mono, monospace';
                ctx.fillStyle = '#4caf50a0';
                ctx.fillText(infoText, badgeX - 44, tpY);
              }
              ctx.restore();
            }
          }
        }
      }

      // Brush in progress
      if (isBrushing.current && brushPointsRef.current.length > 1) {
        ctx.strokeStyle = DEFAULT_COLORS.brush;
        ctx.lineWidth = 2;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(brushPointsRef.current[0].x, brushPointsRef.current[0].y);
        for (let i = 1; i < brushPointsRef.current.length; i++) {
          ctx.lineTo(brushPointsRef.current[i].x, brushPointsRef.current[i].y);
        }
        ctx.stroke();
      }

      // Pending preview
      renderPendingPreview(ctx, series, timeScale, width, height);
    };

    const scheduleRender = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        render();
      });
    };

    renderFnRef.current = scheduleRender;
    scheduleRender();
    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleRender);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(scheduleRender);
      ro.disconnect();
      window.removeEventListener('resize', handleWindowResize);
    };
  }, [chart, series, drawings, activeTool, containerRef, selectedDrawingId, hoveredDrawingId, snapPrice, orders, orderDragState, symbol, precision]);

  // --- Render helpers ---

  function drawAnchor(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, show: boolean) {
    if (!show) return;
    ctx.setLineDash([]);
    ctx.fillStyle = '#1a1510';
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.stroke();
  }

  function renderHorizontal(ctx: CanvasRenderingContext2D, d: Drawing, series: any, width: number, isSelected: boolean) {
    const y = series.priceToCoordinate(d.points[0].price);
    if (y === null) return;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    ctx.setLineDash([]);
    if (d.showLabel !== false) {
      ctx.font = '10px JetBrains Mono, monospace';
      const text = d.label || d.points[0].price.toFixed(4);
      const tw = ctx.measureText(text).width;
      const lx = width - tw - 16;
      ctx.fillStyle = d.color + '25';
      ctx.beginPath(); ctx.roundRect(lx, y - 10, tw + 12, 20, 3); ctx.fill();
      ctx.fillStyle = d.color;
      ctx.fillText(text, lx + 6, y + 4);
    }
    if (isSelected) {
      drawAnchor(ctx, 60, y, d.color, true);
      drawAnchor(ctx, width - 60, y, d.color, true);
    }
  }

  function renderVertical(ctx: CanvasRenderingContext2D, d: Drawing, timeScale: any, height: number, isSelected: boolean) {
    const x = timeScale.timeToCoordinate(d.points[0].time as any);
    if (x === null) return;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    if (isSelected) {
      drawAnchor(ctx, x, 40, d.color, true);
      drawAnchor(ctx, x, height - 40, d.color, true);
    }
  }

  function renderTrendline(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean, width: number) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;

    let sx = x1, sy = y1, ex = x2, ey = y2;
    const dx = x2 - x1, dy = y2 - y1;

    if (d.extendLeft && dx !== 0) {
      const t = (0 - x1) / dx;
      sx = 0; sy = y1 + dy * t;
    }
    if (d.extendRight && dx !== 0) {
      const t = (width - x1) / dx;
      ex = width; ey = y1 + dy * t;
    }

    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();

    if (d.showLabel !== false) {
      const angle = Math.atan2(y2 - y1, x2 - x1) * (180 / Math.PI);
      ctx.setLineDash([]);
      ctx.font = '9px JetBrains Mono, monospace';
      ctx.fillStyle = d.color + '90';
      ctx.fillText(`${angle.toFixed(1)}°`, (x1 + x2) / 2 + 6, (y1 + y2) / 2 - 6);
    }

    drawAnchor(ctx, x1, y1, d.color, isSelected);
    drawAnchor(ctx, x2, y2, d.color, isSelected);
    if (isSelected) drawAnchor(ctx, (x1 + x2) / 2, (y1 + y2) / 2, d.color, true);
  }

  function renderRay(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean, width: number) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    const dx = x2 - x1, dy = y2 - y1;
    const extX = dx > 0 ? width + 100 : -100;
    const t = dx !== 0 ? (extX - x1) / dx : 10;
    const extY = y1 + dy * t;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(extX, extY); ctx.stroke();
    drawAnchor(ctx, x1, y1, d.color, isSelected);
    drawAnchor(ctx, x2, y2, d.color, isSelected);
  }

  function renderExtendedLine(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean, width: number) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    const dx = x2 - x1, dy = y2 - y1;
    if (dx === 0 && dy === 0) return;
    const tLeft = dx !== 0 ? (-100 - x1) / dx : -10;
    const tRight = dx !== 0 ? (width + 100 - x1) / dx : 10;
    ctx.beginPath();
    ctx.moveTo(x1 + dx * Math.min(tLeft, tRight), y1 + dy * Math.min(tLeft, tRight));
    ctx.lineTo(x1 + dx * Math.max(tLeft, tRight), y1 + dy * Math.max(tLeft, tRight));
    ctx.stroke();
    drawAnchor(ctx, x1, y1, d.color, isSelected);
    drawAnchor(ctx, x2, y2, d.color, isSelected);
  }

  function renderInfoLine(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

    // Info display
    const priceDiff = d.points[1].price - d.points[0].price;
    const timeDiff = d.points[1].time - d.points[0].time;
    const bars = Math.round(timeDiff / 60);
    const pips = Math.abs(priceDiff) * (d.points[0].price > 10 ? 100 : 10000);

    ctx.setLineDash([]);
    ctx.font = '10px JetBrains Mono, monospace';
    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const infoText = `${priceDiff >= 0 ? '+' : ''}${priceDiff.toFixed(5)} (${pips.toFixed(0)}p) | ${bars} bars`;
    const tw = ctx.measureText(infoText).width;

    ctx.fillStyle = '#1a1510e0';
    ctx.beginPath(); ctx.roundRect(midX - tw / 2 - 6, midY - 20, tw + 12, 18, 4); ctx.fill();
    ctx.fillStyle = d.color;
    ctx.fillText(infoText, midX - tw / 2, midY - 8);

    drawAnchor(ctx, x1, y1, d.color, isSelected);
    drawAnchor(ctx, x2, y2, d.color, isSelected);
  }

  function renderRectangle(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    const rx = Math.min(x1, x2), ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1), rh = Math.abs(y2 - y1);
    ctx.globalAlpha = (d.fillOpacity ?? 0.1) * (d.opacity ?? 1);
    ctx.fillStyle = d.fillColor || d.color;
    ctx.fillRect(rx, ry, rw, rh);
    ctx.globalAlpha = d.opacity ?? 1;
    ctx.strokeRect(rx, ry, rw, rh);

    // Permanent 50% middle equilibrium line
    const midY = ry + rh / 2;
    ctx.save();
    ctx.strokeStyle = d.color;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(rx, midY);
    ctx.lineTo(rx + rw, midY);
    ctx.stroke();
    // 50% / Equilibrium label
    ctx.font = '9px JetBrains Mono, monospace';
    ctx.fillStyle = d.color;
    ctx.globalAlpha = (d.opacity ?? 1) * 0.85;
    ctx.fillText('0.5', rx + 4, midY - 3);
    ctx.restore();

    if (isSelected) {
      drawAnchor(ctx, x1, y1, d.color, true);
      drawAnchor(ctx, x2, y2, d.color, true);
      drawAnchor(ctx, x1, y2, d.color, true);
      drawAnchor(ctx, x2, y1, d.color, true);
      drawAnchor(ctx, rx + rw / 2, midY, d.color, true);
    }
  }

  function renderEllipse(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
    ctx.globalAlpha = (d.fillOpacity ?? 0.1) * (d.opacity ?? 1);
    ctx.fillStyle = d.fillColor || d.color;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = d.opacity ?? 1;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
    if (isSelected) {
      drawAnchor(ctx, x1, y1, d.color, true);
      drawAnchor(ctx, x2, y2, d.color, true);
    }
  }

  function renderTriangle(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const coords = d.points.map(p => ({
      x: timeScale.timeToCoordinate(p.time as any),
      y: series.priceToCoordinate(p.price),
    }));
    if (coords.some(c => c.x === null || c.y === null)) return;
    ctx.globalAlpha = (d.fillOpacity ?? 0.1) * (d.opacity ?? 1);
    ctx.fillStyle = d.fillColor || d.color;
    ctx.beginPath();
    ctx.moveTo(coords[0].x!, coords[0].y!);
    ctx.lineTo(coords[1].x!, coords[1].y!);
    ctx.lineTo(coords[2].x!, coords[2].y!);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = d.opacity ?? 1;
    ctx.stroke();
    if (isSelected) {
      coords.forEach(c => drawAnchor(ctx, c.x!, c.y!, d.color, true));
    }
  }

  function renderFibonacci(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, width: number, isSelected: boolean) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;
    const levels = d.fibLevels || DEFAULT_FIB_LEVELS;
    const priceDiff = d.points[1].price - d.points[0].price;
    ctx.font = '10px JetBrains Mono, monospace';
    const fibColors = ['#d4a54a', '#c47d2e', '#a0855c', '#8b6914', '#d4a54a', '#c47d2e', '#a0855c'];
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      const price = d.points[0].price + priceDiff * level;
      const y = series.priceToCoordinate(price);
      if (y !== null) {
        ctx.strokeStyle = fibColors[i % fibColors.length];
        ctx.globalAlpha = 0.6 * (d.opacity ?? 1);
        ctx.setLineDash(level === 0 || level === 1 ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(Math.min(x1, x2), y);
        ctx.lineTo(Math.max(x1, x2) + 60, y);
        ctx.stroke();
        ctx.globalAlpha = d.opacity ?? 1;
        ctx.setLineDash([]);
        ctx.fillStyle = fibColors[i % fibColors.length];
        ctx.fillText(`${(level * 100).toFixed(1)}% — ${price.toFixed(4)}`, Math.max(x1, x2) + 8, y + 4);
      }
    }
    for (let i = 0; i < levels.length - 1; i++) {
      const p1 = d.points[0].price + priceDiff * levels[i];
      const p2 = d.points[0].price + priceDiff * levels[i + 1];
      const cy1 = series.priceToCoordinate(p1);
      const cy2 = series.priceToCoordinate(p2);
      if (cy1 !== null && cy2 !== null) {
        ctx.fillStyle = fibColors[i % fibColors.length];
        ctx.globalAlpha = 0.04 + (i * 0.012);
        ctx.fillRect(Math.min(x1, x2), Math.min(cy1, cy2), Math.abs(x2 - x1) + 60, Math.abs(cy2 - cy1));
        ctx.globalAlpha = 1;
      }
    }
    if (isSelected) {
      drawAnchor(ctx, x1, y1, d.color, true);
      drawAnchor(ctx, x2, y2, d.color, true);
    }
  }

  function renderFibExtension(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, width: number, isSelected: boolean) {
    if (d.points.length < 3) return;
    const coords = d.points.map(p => ({
      x: timeScale.timeToCoordinate(p.time as any),
      y: series.priceToCoordinate(p.price),
    }));
    if (coords.some(c => c.x === null || c.y === null)) return;

    // Draw the ABC segments
    ctx.strokeStyle = d.color;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(coords[0].x!, coords[0].y!);
    ctx.lineTo(coords[1].x!, coords[1].y!);
    ctx.lineTo(coords[2].x!, coords[2].y!);
    ctx.stroke();

    // Extension levels from point C
    const levels = d.fibLevels || DEFAULT_FIB_EXT_LEVELS;
    const priceDiff = d.points[1].price - d.points[0].price;
    ctx.font = '10px JetBrains Mono, monospace';
    const fibColors = ['#d4a54a', '#c47d2e', '#a0855c', '#8b6914', '#d4a54a', '#c47d2e', '#a0855c'];

    for (let i = 0; i < levels.length; i++) {
      const price = d.points[2].price + priceDiff * levels[i];
      const y = series.priceToCoordinate(price);
      if (y !== null) {
        ctx.strokeStyle = fibColors[i % fibColors.length];
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(coords[2].x!, y);
        ctx.lineTo(coords[2].x! + 300, y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.setLineDash([]);
        ctx.fillStyle = fibColors[i % fibColors.length];
        ctx.fillText(`${(levels[i] * 100).toFixed(1)}% — ${price.toFixed(4)}`, coords[2].x! + 310, y + 4);
      }
    }

    if (isSelected) {
      coords.forEach(c => drawAnchor(ctx, c.x!, c.y!, d.color, true));
    }
  }

  function renderPitchfork(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean, width: number) {
    if (d.points.length < 3) return;
    const coords = d.points.map(p => ({
      x: timeScale.timeToCoordinate(p.time as any) as number,
      y: series.priceToCoordinate(p.price) as number,
    }));
    if (coords.some(c => c.x === null || c.y === null)) return;

    // Median point between B and C
    const midX = (coords[1].x + coords[2].x) / 2;
    const midY = (coords[1].y + coords[2].y) / 2;

    // Median line from A through midpoint
    const dx = midX - coords[0].x;
    const dy = midY - coords[0].y;
    const t = dx !== 0 ? (width - coords[0].x) / dx : 5;
    const extX = coords[0].x + dx * t;
    const extY = coords[0].y + dy * t;

    ctx.beginPath(); ctx.moveTo(coords[0].x, coords[0].y); ctx.lineTo(extX, extY); ctx.stroke();

    // Upper and lower prongs
    const halfW = Math.hypot(coords[2].x - coords[1].x, coords[2].y - coords[1].y) / 2;
    const perpX = -(coords[2].y - coords[1].y) / (halfW * 2) * halfW;
    const perpY = (coords[2].x - coords[1].x) / (halfW * 2) * halfW;

    ctx.setLineDash([4, 4]);
    ctx.globalAlpha = 0.5;
    // Upper
    ctx.beginPath();
    ctx.moveTo(coords[1].x, coords[1].y);
    ctx.lineTo(coords[1].x + dx * t, coords[1].y + dy * t);
    ctx.stroke();
    // Lower
    ctx.beginPath();
    ctx.moveTo(coords[2].x, coords[2].y);
    ctx.lineTo(coords[2].x + dx * t, coords[2].y + dy * t);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Connect B-C
    ctx.beginPath();
    ctx.moveTo(coords[1].x, coords[1].y);
    ctx.lineTo(coords[2].x, coords[2].y);
    ctx.stroke();

    if (isSelected) {
      coords.forEach(c => drawAnchor(ctx, c.x, c.y, d.color, true));
    }
  }

  function renderPosition(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, width: number, isSelected: boolean) {
    const entryPrice = d.entryPrice!;
    const slPrice = d.stopLoss!;
    const tpPrice = d.takeProfit!;
    const isLong = d.type === 'position_long';
    const entryY = series.priceToCoordinate(entryPrice);
    const slY = series.priceToCoordinate(slPrice);
    const tpY = series.priceToCoordinate(tpPrice);
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    if (entryY === null || slY === null || tpY === null || x1 === null) return;

    const boxWidth = 280;

    // TP zone gradient
    const tpGrad = ctx.createLinearGradient(x1, Math.min(entryY, tpY), x1, Math.max(entryY, tpY));
    tpGrad.addColorStop(0, NUBIAN_LONG + '18');
    tpGrad.addColorStop(1, NUBIAN_LONG + '05');
    ctx.fillStyle = tpGrad;
    ctx.fillRect(x1, Math.min(entryY, tpY), boxWidth, Math.abs(tpY - entryY));
    ctx.strokeStyle = NUBIAN_LONG;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath(); ctx.moveTo(x1, tpY); ctx.lineTo(x1 + boxWidth, tpY); ctx.stroke();

    // SL zone gradient
    const slGrad = ctx.createLinearGradient(x1, Math.min(entryY, slY), x1, Math.max(entryY, slY));
    slGrad.addColorStop(0, NUBIAN_SHORT + '05');
    slGrad.addColorStop(1, NUBIAN_SHORT + '18');
    ctx.fillStyle = slGrad;
    ctx.fillRect(x1, Math.min(entryY, slY), boxWidth, Math.abs(slY - entryY));
    ctx.strokeStyle = NUBIAN_SHORT;
    ctx.setLineDash([5, 3]);
    ctx.beginPath(); ctx.moveTo(x1, slY); ctx.lineTo(x1 + boxWidth, slY); ctx.stroke();
    ctx.setLineDash([]);

    // Entry line
    ctx.strokeStyle = NUBIAN_GOLD;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x1, entryY); ctx.lineTo(x1 + boxWidth, entryY); ctx.stroke();

    // Direction arrow
    ctx.fillStyle = isLong ? NUBIAN_LONG : NUBIAN_SHORT;
    const arrowX = x1 + boxWidth - 20;
    ctx.beginPath();
    if (isLong) {
      ctx.moveTo(arrowX, entryY - 15); ctx.lineTo(arrowX - 6, entryY - 5); ctx.lineTo(arrowX + 6, entryY - 5);
    } else {
      ctx.moveTo(arrowX, entryY + 15); ctx.lineTo(arrowX - 6, entryY + 5); ctx.lineTo(arrowX + 6, entryY + 5);
    }
    ctx.fill();

    // Labels
    ctx.font = '10px JetBrains Mono, monospace';
    const rr = d.riskRewardRatio || 0;

    // TP label
    const tpText = `TP ${tpPrice.toFixed(5)}  +${Math.abs(tpPrice - entryPrice).toFixed(5)}`;
    const tpTw = ctx.measureText(tpText).width;
    ctx.fillStyle = NUBIAN_LONG + '20';
    ctx.beginPath(); ctx.roundRect(x1 + 4, tpY + (tpY < entryY ? -18 : 4), tpTw + 10, 16, 3); ctx.fill();
    ctx.fillStyle = NUBIAN_LONG;
    ctx.fillText(tpText, x1 + 9, tpY + (tpY < entryY ? -6 : 16));

    // SL label
    const slText = `SL ${slPrice.toFixed(5)}  -${Math.abs(entryPrice - slPrice).toFixed(5)}`;
    const slTw = ctx.measureText(slText).width;
    ctx.fillStyle = NUBIAN_SHORT + '20';
    ctx.beginPath(); ctx.roundRect(x1 + 4, slY + (slY > entryY ? 4 : -18), slTw + 10, 16, 3); ctx.fill();
    ctx.fillStyle = NUBIAN_SHORT;
    ctx.fillText(slText, x1 + 9, slY + (slY > entryY ? 16 : -6));

    // Entry label
    const entryText = `${isLong ? '▲ LONG' : '▼ SHORT'} @ ${entryPrice.toFixed(5)}  R:R 1:${rr.toFixed(1)}`;
    const entryTw = ctx.measureText(entryText).width;
    ctx.fillStyle = NUBIAN_GOLD + '20';
    ctx.beginPath(); ctx.roundRect(x1 + 4, entryY - 20, entryTw + 10, 16, 3); ctx.fill();
    ctx.fillStyle = NUBIAN_GOLD;
    ctx.fillText(entryText, x1 + 9, entryY - 8);

    // Pips
    const risk = Math.abs(entryPrice - slPrice);
    const reward = Math.abs(tpPrice - entryPrice);
    ctx.font = '9px JetBrains Mono, monospace';
    ctx.fillStyle = NUBIAN_LONG + '80';
    ctx.fillText(`+${priceDiffToPips(reward, symbol, entryPrice).toFixed(1)}p`, x1 + boxWidth + 4, (entryY + tpY) / 2 + 3);
    ctx.fillStyle = NUBIAN_SHORT + '80';
    ctx.fillText(`-${priceDiffToPips(risk, symbol, entryPrice).toFixed(1)}p`, x1 + boxWidth + 4, (entryY + slY) / 2 + 3);

    // Draggable Level Grab Handles
    const drawLevelHandle = (px: number, py: number, color: string, label: string, isDraggingThis: boolean) => {
      ctx.save();
      ctx.fillStyle = isDraggingThis ? color : '#14100ce6';
      ctx.strokeStyle = color;
      ctx.lineWidth = isDraggingThis ? 2 : 1.5;
      ctx.beginPath();
      ctx.roundRect(px - 24, py - 9, 48, 18, 4);
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 9px JetBrains Mono, monospace';
      ctx.fillStyle = isDraggingThis ? '#ffffff' : color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px, py);
      ctx.restore();
    };

    const isDraggingSL = dragState?.drawingId === d.id && dragState.anchor === 'sl';
    const isDraggingTP = dragState?.drawingId === d.id && dragState.anchor === 'tp';
    const isDraggingEntry = dragState?.drawingId === d.id && dragState.anchor === 'entry';

    drawLevelHandle(x1 + boxWidth / 2, slY, NUBIAN_SHORT, 'SL ↕', isDraggingSL);
    drawLevelHandle(x1 + boxWidth / 2, tpY, NUBIAN_LONG, 'TP ↕', isDraggingTP);
    drawLevelHandle(x1 + boxWidth / 2, entryY, NUBIAN_GOLD, 'MOVE ✢', isDraggingEntry);

    if (isSelected) {
      drawAnchor(ctx, x1, entryY, NUBIAN_GOLD, true);
      drawAnchor(ctx, x1 + boxWidth, entryY, NUBIAN_GOLD, true);
      drawAnchor(ctx, x1, slY, NUBIAN_SHORT, true);
      drawAnchor(ctx, x1 + boxWidth, slY, NUBIAN_SHORT, true);
      drawAnchor(ctx, x1, tpY, NUBIAN_LONG, true);
      drawAnchor(ctx, x1 + boxWidth, tpY, NUBIAN_LONG, true);
    }
  }

  function renderMeasure(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;

    // Dashed line
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);

    // Measurement box
    const priceDiff = d.points[1].price - d.points[0].price;
    const pips = Math.abs(priceDiff) * (d.points[0].price > 10 ? 100 : 10000);
    const timeDiff = Math.abs(d.points[1].time - d.points[0].time);
    const bars = Math.round(timeDiff / 60);
    const percent = ((priceDiff / d.points[0].price) * 100).toFixed(2);

    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    ctx.font = '10px JetBrains Mono, monospace';
    const lines = [
      `${priceDiff >= 0 ? '+' : ''}${priceDiff.toFixed(5)}`,
      `${pips.toFixed(0)} pips (${percent}%)`,
      `${bars} bars`,
    ];
    const maxW = Math.max(...lines.map(l => ctx.measureText(l).width));
    const boxH = lines.length * 14 + 8;
    const boxX = midX - maxW / 2 - 8;
    const boxY = midY - boxH / 2;

    ctx.fillStyle = '#1a1510e0';
    ctx.beginPath(); ctx.roundRect(boxX, boxY, maxW + 16, boxH, 5); ctx.fill();
    ctx.strokeStyle = d.color + '40';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(boxX, boxY, maxW + 16, boxH, 5); ctx.stroke();

    ctx.fillStyle = priceDiff >= 0 ? NUBIAN_LONG : NUBIAN_SHORT;
    ctx.fillText(lines[0], boxX + 8, boxY + 16);
    ctx.fillStyle = '#a0855c';
    ctx.fillText(lines[1], boxX + 8, boxY + 30);
    ctx.fillText(lines[2], boxX + 8, boxY + 44);

    drawAnchor(ctx, x1, y1, d.color, isSelected);
    drawAnchor(ctx, x2, y2, d.color, isSelected);
  }

  function renderPriceRange(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const x1 = timeScale.timeToCoordinate(d.points[0].time as any);
    const y1 = series.priceToCoordinate(d.points[0].price);
    const x2 = timeScale.timeToCoordinate(d.points[1].time as any);
    const y2 = series.priceToCoordinate(d.points[1].price);
    if (x1 === null || y1 === null || x2 === null || y2 === null) return;

    const rx = Math.min(x1, x2), rw = Math.abs(x2 - x1);
    const ry = Math.min(y1, y2), rh = Math.abs(y2 - y1);
    const priceDiff = d.points[1].price - d.points[0].price;
    const color = priceDiff >= 0 ? NUBIAN_LONG : NUBIAN_SHORT;

    ctx.fillStyle = color + '12';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = color + '60';
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    // Arrow
    const midX = rx + rw / 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(midX, y1); ctx.lineTo(midX, y2); ctx.stroke();
    // Arrow head
    const dir = y2 < y1 ? -1 : 1;
    ctx.beginPath();
    ctx.moveTo(midX, y2);
    ctx.lineTo(midX - 5, y2 - dir * 8);
    ctx.lineTo(midX + 5, y2 - dir * 8);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();

    // Label
    const pips = Math.abs(priceDiff) * (d.points[0].price > 10 ? 100 : 10000);
    ctx.font = '10px JetBrains Mono, monospace';
    const text = `${priceDiff >= 0 ? '+' : ''}${priceDiff.toFixed(5)} (${pips.toFixed(0)}p)`;
    ctx.fillStyle = color;
    ctx.fillText(text, midX + 10, (y1 + y2) / 2 + 4);

    drawAnchor(ctx, x1, y1, d.color, isSelected);
    drawAnchor(ctx, x2, y2, d.color, isSelected);
  }

  function renderText(ctx: CanvasRenderingContext2D, d: Drawing, series: any, timeScale: any, isSelected: boolean) {
    const x = timeScale.timeToCoordinate(d.points[0].time as any);
    const y = series.priceToCoordinate(d.points[0].price);
    if (x === null || y === null) return;

    const text = d.text || d.label || 'Note';
    ctx.font = `${12 + d.lineWidth}px Outfit, sans-serif`;
    const tw = ctx.measureText(text).width;

    ctx.fillStyle = '#1a1510cc';
    ctx.beginPath(); ctx.roundRect(x - 4, y - 14, tw + 8, 20, 4); ctx.fill();
    ctx.fillStyle = d.color;
    ctx.fillText(text, x, y);

    if (isSelected) {
      ctx.strokeStyle = d.color + '60';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(x - 6, y - 16, tw + 12, 24);
      ctx.setLineDash([]);
      drawAnchor(ctx, x - 4, y - 4, d.color, true);
    }
  }

  function renderBrush(ctx: CanvasRenderingContext2D, d: Drawing) {
    if (!d.brushPoints || d.brushPoints.length < 2) return;
    ctx.strokeStyle = d.color;
    ctx.lineWidth = d.lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(d.brushPoints[0].x, d.brushPoints[0].y);
    for (let i = 1; i < d.brushPoints.length; i++) {
      ctx.lineTo(d.brushPoints[i].x, d.brushPoints[i].y);
    }
    ctx.stroke();
  }

  function renderPendingPreview(ctx: CanvasRenderingContext2D, series: any, timeScale: any, width: number, height: number) {
    if (!activeTool || !mouseRef.current) return;

    if (pendingPointsRef.current.length > 0) {
      const pts = pendingPointsRef.current;
      ctx.strokeStyle = DEFAULT_COLORS[activeTool] || '#aaa';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);

      if (activeTool === 'position_long' || activeTool === 'position_short') {
        for (const pt of pts) {
          const y = series.priceToCoordinate(pt.price);
          if (y !== null) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
            ctx.setLineDash([]);
            ctx.font = '10px JetBrains Mono, monospace';
            ctx.fillStyle = NUBIAN_GOLD;
            ctx.fillText(pt.price.toFixed(5), 60, y - 4);
            ctx.setLineDash([3, 3]);
          }
        }
        if (mouseRef.current) {
          const mousePrice = series.coordinateToPrice(mouseRef.current.y);
          if (mousePrice !== null) {
            ctx.strokeStyle = NUBIAN_AMBER + '60';
            ctx.beginPath(); ctx.moveTo(0, mouseRef.current.y); ctx.lineTo(width, mouseRef.current.y); ctx.stroke();
            ctx.setLineDash([]);
            ctx.font = '10px JetBrains Mono, monospace';
            ctx.fillStyle = NUBIAN_AMBER;
            ctx.fillText(snapPrice(mousePrice).toFixed(5), 60, mouseRef.current.y - 4);
          }
        }
        // Step indicator
        ctx.setLineDash([]);
        ctx.font = '11px Outfit, sans-serif';
        const labels = ['① Entry', '② Stop Loss', '③ Take Profit'];
        const bgText = labels[pts.length] || '';
        const tw = ctx.measureText(bgText).width;
        ctx.fillStyle = '#1a1510e0';
        ctx.beginPath(); ctx.roundRect(54, 6, tw + 16, 22, 5); ctx.fill();
        ctx.fillStyle = NUBIAN_GOLD;
        ctx.fillText(bgText, 62, 21);
      } else {
        const x1 = timeScale.timeToCoordinate(pts[0].time as any);
        const y1 = series.priceToCoordinate(pts[0].price);
        if (x1 !== null && y1 !== null) {
          ctx.beginPath();
          let targetX = mouseRef.current.x;
          let targetY = mouseRef.current.y;

          if (isShiftHeldRef.current && (activeTool === 'trendline' || activeTool === 'ray' || activeTool === 'extended_line' || activeTool === 'info_line')) {
            const snapped = snapAngle45({ x: x1, y: y1 }, { x: targetX, y: targetY });
            targetX = snapped.x;
            targetY = snapped.y;
          } else if (isShiftHeldRef.current && activeTool === 'rectangle') {
            const maxDist = Math.max(Math.abs(targetX - x1), Math.abs(targetY - y1));
            targetX = x1 + Math.sign((targetX - x1) || 1) * maxDist;
            targetY = y1 + Math.sign((targetY - y1) || 1) * maxDist;
          }

          if (activeTool === 'rectangle' || activeTool === 'ellipse' || activeTool === 'price_range') {
            const rx = Math.min(x1, targetX);
            const ry = Math.min(y1, targetY);
            const rw = Math.abs(targetX - x1);
            const rh = Math.abs(targetY - y1);
            ctx.strokeRect(rx, ry, rw, rh);
            if (activeTool === 'rectangle') {
              const midY = ry + rh / 2;
              ctx.save();
              ctx.setLineDash([4, 3]);
              ctx.beginPath();
              ctx.moveTo(rx, midY);
              ctx.lineTo(rx + rw, midY);
              ctx.stroke();
              ctx.restore();
            }
          } else {
            ctx.moveTo(x1, y1);
            ctx.lineTo(targetX, targetY);
            ctx.stroke();
          }
          // For 3-click tools with 1 or 2 points placed
          if (pts.length >= 1 && (activeTool === 'triangle' || activeTool === 'pitchfork' || activeTool === 'fib_extension')) {
            for (const pt of pts) {
              const px = timeScale.timeToCoordinate(pt.time as any);
              const py = series.priceToCoordinate(pt.price);
              if (px !== null && py !== null) {
                drawAnchor(ctx, px, py, DEFAULT_COLORS[activeTool], true);
              }
            }
          }
        }
      }
      ctx.setLineDash([]);
    }

    // Step hint for position tools (no points yet)
    if ((activeTool === 'position_long' || activeTool === 'position_short') && pendingPointsRef.current.length === 0) {
      ctx.font = '11px Outfit, sans-serif';
      const bgText = '① Click to set Entry Price';
      const tw = ctx.measureText(bgText).width;
      ctx.fillStyle = '#1a1510e0';
      ctx.beginPath(); ctx.roundRect(54, 6, tw + 16, 22, 5); ctx.fill();
      ctx.fillStyle = NUBIAN_GOLD;
      ctx.fillText(bgText, 62, 21);
    }

    // Crosshair snap for other tools
    if (activeTool && !['position_long', 'position_short', 'brush'].includes(activeTool) && pendingPointsRef.current.length === 0 && mouseRef.current) {
      const mousePrice = series.coordinateToPrice(mouseRef.current.y);
      if (mousePrice !== null) {
        ctx.strokeStyle = NUBIAN_AMBER + '40';
        ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.moveTo(0, mouseRef.current.y); ctx.lineTo(width, mouseRef.current.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.fillStyle = NUBIAN_AMBER;
        ctx.fillText(snapPrice(mousePrice).toFixed(5), mouseRef.current.x + 10, mouseRef.current.y - 6);
      }
    }
  }

  const handleUpdateDrawing = useCallback((updated: Drawing) => {
    undoStackRef.current.push(drawings);
    onDrawingsChange(drawings.map(d => d.id === updated.id ? updated : d));
  }, [drawings, onDrawingsChange]);

  const handleDeleteDrawing = useCallback((id: string) => {
    undoStackRef.current.push(drawings);
    onDrawingsChange(drawings.filter(d => d.id !== id));
    setSelectedDrawingId(null);
    setContextMenu(null);
  }, [drawings, onDrawingsChange]);

  const handleDuplicateDrawing = useCallback((id: string) => {
    const d = drawings.find(dd => dd.id === id);
    if (!d) return;
    const clone: Drawing = {
      ...d,
      id: createDrawingId(),
      points: d.points.map(p => ({ ...p, price: p.price + (d.type === 'vertical' ? 0 : 0.0005) })),
    };
    if (clone.entryPrice) clone.entryPrice = clone.entryPrice + 0.0005;
    if (clone.stopLoss) clone.stopLoss = clone.stopLoss + 0.0005;
    if (clone.takeProfit) clone.takeProfit = clone.takeProfit + 0.0005;
    undoStackRef.current.push(drawings);
    onDrawingsChange([...drawings, clone]);
    setSelectedDrawingId(clone.id);
    setContextMenu(null);
  }, [drawings, onDrawingsChange]);

  const handlePlaceOrderFromDrawing = useCallback((id: string) => {
    const d = drawings.find(dd => dd.id === id);
    if (!d || !onPlacePendingOrder) return;
    if (d.type === 'position_long' && d.entryPrice != null) {
      onPlacePendingOrder('buy', d.entryPrice, d.stopLoss, d.takeProfit, orderDefaultSize);
    } else if (d.type === 'position_short' && d.entryPrice != null) {
      onPlacePendingOrder('sell', d.entryPrice, d.stopLoss, d.takeProfit, orderDefaultSize);
    }
    setContextMenu(null);
  }, [drawings, onPlacePendingOrder, orderDefaultSize]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 pointer-events-none"
        style={{ zIndex: 10, cursor: pickingPendingPrice ? 'crosshair' : dragState ? 'grabbing' : (hoveredDrawingId && !activeTool ? 'pointer' : undefined) }}
      />

      {/* Compact single-row bottom-left customization pill banner */}
      {selectedDrawing && (
        <DrawingFloatingToolbar
          drawing={selectedDrawing}
          onUpdate={handleUpdateDrawing}
          onDelete={handleDeleteDrawing}
          onDuplicate={handleDuplicateDrawing}
          onPlaceOrder={(selectedDrawing.type === 'position_long' || selectedDrawing.type === 'position_short') ? () => handlePlaceOrderFromDrawing(selectedDrawing.id) : undefined}
          onClose={() => setSelectedDrawingId(null)}
        />
      )}

      {/* Context menu */}
      {contextMenu && (
        <div
          className="absolute z-50 bg-card/95 backdrop-blur-sm border border-border rounded-lg shadow-2xl py-1 min-w-[180px] animate-in fade-in zoom-in-95 duration-100"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          {(() => {
            const d = drawings.find(dd => dd.id === contextMenu.drawingId);
            if (!d) return null;
            const isPosition = d.type === 'position_long' || d.type === 'position_short';
            return (
              <>
                {isPosition && onPlacePendingOrder && (
                  <button
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-primary/10 text-primary flex items-center gap-2 transition-colors"
                    onClick={() => handlePlaceOrderFromDrawing(d.id)}
                  >
                    📋 Place as Pending Order
                  </button>
                )}
                <button
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-secondary text-foreground flex items-center gap-2 transition-colors"
                  onClick={() => { handleUpdateDrawing({ ...d, locked: !d.locked }); setContextMenu(null); }}
                >
                  {d.locked ? '🔓 Unlock' : '🔒 Lock'}
                </button>
                <button
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-secondary text-foreground flex items-center gap-2 transition-colors"
                  onClick={() => { handleUpdateDrawing({ ...d, visible: d.visible === false ? true : false }); setContextMenu(null); }}
                >
                  {d.visible === false ? '👁️ Show' : '🙈 Hide'}
                </button>
                <button
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-secondary text-foreground flex items-center gap-2 transition-colors"
                  onClick={() => handleDuplicateDrawing(d.id)}
                >
                  📄 Duplicate
                </button>
                <div className="border-t border-border my-1" />
                <button
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-destructive/10 text-destructive flex items-center gap-2 transition-colors"
                  onClick={() => handleDeleteDrawing(d.id)}
                >
                  🗑️ Delete
                </button>
                <button
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-destructive/10 text-destructive/60 flex items-center gap-2 transition-colors"
                  onClick={() => {
                    undoStackRef.current.push(drawings);
                    onDrawingsChange(drawings.filter(dd => dd.type !== d.type));
                    setContextMenu(null);
                    setSelectedDrawingId(null);
                  }}
                >
                  🗑️ Remove all {d.type.replace('_', ' ')}s
                </button>
              </>
            );
          })()}
        </div>
      )}
    </>
  );
}
