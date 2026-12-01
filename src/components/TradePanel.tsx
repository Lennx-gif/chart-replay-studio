import { useState, useMemo, useEffect } from 'react';
import {
  TrendingUp,
  TrendingDown,
  X,
  ChevronRight,
  ChevronLeft,
  Calculator,
  Shield,
  Check,
  Edit2,
  Crosshair,
  Maximize2,
  Minimize2,
  Trash2,
} from 'lucide-react';
import type { Order, OrderSide, SessionLedger } from '@/lib/tradeEngine';
import { calculateRiskPositionSize } from '@/lib/tradeEngine';
import { getInstrumentSpec, LOT_PRESETS, PIP_PRESETS, type InstrumentSpec } from '@/lib/currency';
import { NewsFeed } from './NewsFeed';
import { SessionAnalytics } from './SessionAnalytics';
import { TimezoneSelector } from './TimezoneSelector';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable';

export interface OrderDefaults {
  size: number;
  slPips: number;
  tpPips: number;
  useSL: boolean;
  useTP: boolean;
  riskMode: 'percent' | 'cash';
  riskValue: number;
}

export const DEFAULT_ORDER_DEFAULTS: OrderDefaults = {
  size: 1.0,
  slPips: 20,
  tpPips: 40,
  useSL: true,
  useTP: true,
  riskMode: 'percent',
  riskValue: 1.0,
};

export type PanelTab = 'trade' | 'positions' | 'news' | 'analytics';
type BottomTab = 'news' | 'positions' | 'analytics';
type OrderExecutionType = 'market' | 'limit' | 'stop';

interface TradePanelProps {
  currentPrice: number;
  symbol?: string;
  tzOffset?: number;
  onOffsetChange?: (offset: number) => void;
  onPlaceOrder: (side: OrderSide, size: number, sl?: number, tp?: number) => void;
  onPlacePending?: (
    side: OrderSide,
    price: number,
    sl?: number,
    tp?: number,
    size?: number,
    type?: 'limit' | 'stop',
  ) => void;
  onCloseOrder: (orderId: string) => void;
  onPartialClose?: (orderId: string, ratio: number) => void;
  onSetBreakEven?: (orderId: string) => void;
  onUpdateOrder?: (
    orderId: string,
    updates: { stopLoss?: number; takeProfit?: number; limitPrice?: number; entryPrice?: number; size?: number },
  ) => void;
  onCancelOrder?: (orderId: string) => void;
  onCloseAll?: () => void;
  orders?: Order[];
  ledger?: SessionLedger;
  startingBalance?: number;
  currentReplayTime?: number;
  onSeekTime?: (time: number) => void;
  collapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  activeTab?: PanelTab;
  onTabChange?: (tab: PanelTab) => void;
  orderDefaults?: OrderDefaults;
  onOrderDefaultsChange?: (next: OrderDefaults) => void;
  pickingPendingPrice?: boolean;
  onTogglePickPendingPrice?: () => void;
  pickedPendingPrice?: { price: number; seq: number } | null;

  // Legacy fallback support
  openOrders?: {
    id: string;
    side: OrderSide;
    fillPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    size: number;
    unrealizedPnl: number;
  }[];
  pendingOrders?: {
    id: string;
    side: OrderSide;
    type?: 'limit' | 'stop';
    limitPrice?: number;
    stopLoss?: number;
    takeProfit?: number;
    size: number;
  }[];
}

function roundToDigits(val: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

interface PendingOrderCardProps {
  order: Order;
  spec: InstrumentSpec;
  compact?: boolean;
  onUpdateOrder?: (
    orderId: string,
    updates: { stopLoss?: number; takeProfit?: number; limitPrice?: number; entryPrice?: number; size?: number },
  ) => void;
  onCancelOrder?: (orderId: string) => void;
}

function PendingOrderCard({ order, spec, compact = false, onUpdateOrder, onCancelOrder }: PendingOrderCardProps) {
  const [editing, setEditing] = useState(false);
  const [entryStr, setEntryStr] = useState('');
  const [sizeStr, setSizeStr] = useState('');
  const [slMode, setSlMode] = useState<'price' | 'pips'>('price');
  const [tpMode, setTpMode] = useState<'price' | 'pips'>('price');
  const [slValue, setSlValue] = useState('');
  const [tpValue, setTpValue] = useState('');

  const entryPrice = order.limitPrice ?? order.entryPrice;
  const typeLabel = order.type === 'stop' ? 'STOP' : 'LIMIT';

  const openEditor = () => {
    setEntryStr(entryPrice != null ? entryPrice.toFixed(spec.digits) : '');
    setSizeStr(String(order.size));
    setSlMode('price');
    setTpMode('price');
    setSlValue(order.stopLoss != null ? order.stopLoss.toFixed(spec.digits) : '');
    setTpValue(order.takeProfit != null ? order.takeProfit.toFixed(spec.digits) : '');
    setEditing(true);
  };

  const toggleSlMode = (nextMode: 'price' | 'pips') => {
    if (nextMode === slMode) return;
    const baseEntry = parseFloat(entryStr) || entryPrice;
    const curVal = parseFloat(slValue);
    if (!isNaN(curVal) && baseEntry > 0) {
      if (nextMode === 'pips') {
        const pips = Math.abs(baseEntry - curVal) / spec.pipSize;
        setSlValue(pips.toFixed(1));
      } else {
        const price = order.side === 'buy' ? baseEntry - curVal * spec.pipSize : baseEntry + curVal * spec.pipSize;
        setSlValue(roundToDigits(price, spec.digits).toFixed(spec.digits));
      }
    }
    setSlMode(nextMode);
  };

  const toggleTpMode = (nextMode: 'price' | 'pips') => {
    if (nextMode === tpMode) return;
    const baseEntry = parseFloat(entryStr) || entryPrice;
    const curVal = parseFloat(tpValue);
    if (!isNaN(curVal) && baseEntry > 0) {
      if (nextMode === 'pips') {
        const pips = Math.abs(curVal - baseEntry) / spec.pipSize;
        setTpValue(pips.toFixed(1));
      } else {
        const price = order.side === 'buy' ? baseEntry + curVal * spec.pipSize : baseEntry - curVal * spec.pipSize;
        setTpValue(roundToDigits(price, spec.digits).toFixed(spec.digits));
      }
    }
    setTpMode(nextMode);
  };

  const handleSave = () => {
    if (!onUpdateOrder) return;
    const nextEntry = parseFloat(entryStr);
    const resolvedEntry = !isNaN(nextEntry) && nextEntry > 0 ? nextEntry : entryPrice;
    const parsedSize = parseFloat(sizeStr);
    const resolvedSize = !isNaN(parsedSize) && parsedSize >= 0.01 ? parsedSize : order.size;

    let resolvedSL: number | undefined;
    if (slValue.trim() !== '') {
      const n = parseFloat(slValue);
      if (!isNaN(n)) {
        resolvedSL =
          slMode === 'pips'
            ? roundToDigits(
                order.side === 'buy' ? resolvedEntry - n * spec.pipSize : resolvedEntry + n * spec.pipSize,
                spec.digits,
              )
            : n;
      }
    }

    let resolvedTP: number | undefined;
    if (tpValue.trim() !== '') {
      const n = parseFloat(tpValue);
      if (!isNaN(n)) {
        resolvedTP =
          tpMode === 'pips'
            ? roundToDigits(
                order.side === 'buy' ? resolvedEntry + n * spec.pipSize : resolvedEntry - n * spec.pipSize,
                spec.digits,
              )
            : n;
      }
    }

    onUpdateOrder(order.id, {
      limitPrice: resolvedEntry,
      entryPrice: resolvedEntry,
      size: resolvedSize,
      stopLoss: resolvedSL,
      takeProfit: resolvedTP,
    });
    setEditing(false);
  };

  return (
    <div className={`${compact ? 'px-2.5 py-2' : 'p-3'} hover:bg-muted/20 space-y-1.5 border-b border-border/60 last:border-b-0`}>
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className={`text-[11px] font-bold font-mono truncate ${order.side === 'buy' ? 'text-long' : 'text-short'}`}>
            {order.side.toUpperCase()} {typeLabel} {order.size}L
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onUpdateOrder && (
            <button
              type="button"
              onClick={() => (editing ? setEditing(false) : openEditor())}
              className={`p-1 rounded transition-colors cursor-pointer ${
                editing ? 'text-[#f59e0b] bg-[#292620]' : 'text-muted-foreground hover:text-[#f59e0b] hover:bg-secondary'
              }`}
              title="Edit pending order"
              aria-label="Edit pending order"
            >
              <Edit2 size={11} />
            </button>
          )}
          {onCancelOrder && (
            <button
              type="button"
              onClick={() => onCancelOrder(order.id)}
              className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
              title="Cancel order"
              aria-label="Cancel pending order"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1 text-[10px] font-mono text-muted-foreground">
        <span className="truncate">@{entryPrice != null ? entryPrice.toFixed(spec.digits) : '—'}</span>
        <span className="text-short truncate">
          SL: {order.stopLoss != null ? order.stopLoss.toFixed(spec.digits) : '—'}
        </span>
        <span className="text-long truncate">
          TP: {order.takeProfit != null ? order.takeProfit.toFixed(spec.digits) : '—'}
        </span>
      </div>

      {editing && (
        <div className="p-2 rounded-lg bg-[#141413] border border-[#f59e0b]/40 space-y-2 mt-1 animate-in fade-in duration-100">
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-0.5">Entry Price</label>
              <input
                type="number"
                step={spec.pipSize}
                value={entryStr}
                onChange={(e) => setEntryStr(e.target.value)}
                className="w-full bg-[#1c1b18] text-foreground text-[10px] font-mono px-1.5 py-1 rounded border border-[#2a2926] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
              />
            </div>
            <div>
              <label className="text-[9px] font-mono text-muted-foreground block mb-0.5">Lot Size</label>
              <input
                type="number"
                min={0.01}
                step={0.01}
                value={sizeStr}
                onChange={(e) => setSizeStr(e.target.value)}
                className="w-full bg-[#1c1b18] text-foreground text-[10px] font-mono px-1.5 py-1 rounded border border-[#2a2926] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {/* SL with Price/Pips toggle */}
            <div>
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] text-short font-mono">Stop Loss</span>
                <div className="flex rounded bg-[#1c1b18] border border-[#2a2926] overflow-hidden text-[8px] font-mono">
                  <button
                    type="button"
                    onClick={() => toggleSlMode('price')}
                    className={`px-1 cursor-pointer ${slMode === 'price' ? 'bg-[#f59e0b] text-black font-bold' : 'text-muted-foreground'}`}
                  >
                    Px
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSlMode('pips')}
                    className={`px-1 cursor-pointer ${slMode === 'pips' ? 'bg-[#f59e0b] text-black font-bold' : 'text-muted-foreground'}`}
                  >
                    Pips
                  </button>
                </div>
              </div>
              <input
                type="number"
                step={slMode === 'pips' ? 1 : spec.pipSize}
                value={slValue}
                onChange={(e) => setSlValue(e.target.value)}
                placeholder={slMode === 'pips' ? 'Pips' : 'SL price'}
                className="w-full bg-[#1c1b18] text-foreground text-[10px] font-mono px-1.5 py-1 rounded border border-[#2a2926] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
              />
            </div>

            {/* TP with Price/Pips toggle */}
            <div>
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-[9px] text-long font-mono">Take Profit</span>
                <div className="flex rounded bg-[#1c1b18] border border-[#2a2926] overflow-hidden text-[8px] font-mono">
                  <button
                    type="button"
                    onClick={() => toggleTpMode('price')}
                    className={`px-1 cursor-pointer ${tpMode === 'price' ? 'bg-[#f59e0b] text-black font-bold' : 'text-muted-foreground'}`}
                  >
                    Px
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleTpMode('pips')}
                    className={`px-1 cursor-pointer ${tpMode === 'pips' ? 'bg-[#f59e0b] text-black font-bold' : 'text-muted-foreground'}`}
                  >
                    Pips
                  </button>
                </div>
              </div>
              <input
                type="number"
                step={tpMode === 'pips' ? 1 : spec.pipSize}
                value={tpValue}
                onChange={(e) => setTpValue(e.target.value)}
                placeholder={tpMode === 'pips' ? 'Pips' : 'TP price'}
                className="w-full bg-[#1c1b18] text-foreground text-[10px] font-mono px-1.5 py-1 rounded border border-[#2a2926] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            {onCancelOrder ? (
              <button
                type="button"
                onClick={() => onCancelOrder(order.id)}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-destructive/15 text-destructive hover:bg-destructive/25 text-[10px] font-semibold cursor-pointer"
              >
                <Trash2 size={10} />
                <span>Cancel Order</span>
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="flex items-center gap-0.5 px-2.5 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-bold hover:bg-primary/90 cursor-pointer"
              >
                <Check size={10} />
                <span>Save</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function TradePanel({
  currentPrice,
  symbol = 'EURUSD',
  tzOffset = 0,
  onOffsetChange,
  onPlaceOrder,
  onPlacePending,
  onCloseOrder,
  onPartialClose,
  onSetBreakEven,
  onUpdateOrder,
  onCancelOrder,
  onCloseAll,
  orders = [],
  ledger,
  startingBalance = 10000,
  currentReplayTime = 0,
  onSeekTime,
  collapsed: externalCollapsed,
  onToggleCollapse,
  activeTab: externalActiveTab,
  onTabChange,
  orderDefaults: externalDefaults,
  onOrderDefaultsChange,
  pickingPendingPrice = false,
  onTogglePickPendingPrice,
  pickedPendingPrice,
  openOrders: fallbackOpenOrders,
  pendingOrders: fallbackPendingOrders,
}: TradePanelProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(false);
  const collapsed = externalCollapsed !== undefined ? externalCollapsed : internalCollapsed;
  const handleSetCollapsed = (val: boolean) => {
    setInternalCollapsed(val);
    onToggleCollapse?.(val);
  };

  // Bottom context deck tab (defaults to 'news' so News + Order Entry are both visible immediately)
  const [bottomTab, setBottomTab] = useState<BottomTab>('news');
  const [expandedBottom, setExpandedBottom] = useState(false);
  const [expandedTop, setExpandedTop] = useState(false);

  // Sync external tab requests (e.g. clicking top-bar stats pill -> 'analytics')
  useEffect(() => {
    if (!externalActiveTab) return;
    if (externalActiveTab === 'news' || externalActiveTab === 'positions' || externalActiveTab === 'analytics') {
      setBottomTab(externalActiveTab);
    }
  }, [externalActiveTab]);

  const handleBottomTabClick = (tab: BottomTab) => {
    setBottomTab(tab);
    onTabChange?.(tab);
  };

  const [orderType, setOrderType] = useState<OrderExecutionType>('market');
  const [pendingPrice, setPendingPrice] = useState<string>('');

  // Unified OrderDefaults state (shared across MARKET / LIMIT / STOP)
  const [internalDefaults, setInternalDefaults] = useState<OrderDefaults>(DEFAULT_ORDER_DEFAULTS);
  const defaults = externalDefaults ?? internalDefaults;
  const updateDefaults = (patch: Partial<OrderDefaults>) => {
    const next = { ...defaults, ...patch };
    if (!externalDefaults) setInternalDefaults(next);
    onOrderDefaultsChange?.(next);
  };

  const { size, slPips, tpPips, useSL, useTP, riskMode, riskValue } = defaults;

  const [showCalculator, setShowCalculator] = useState(false);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editSL, setEditSL] = useState<string>('');
  const [editTP, setEditTP] = useState<string>('');

  const spec = useMemo(() => getInstrumentSpec(symbol, currentPrice), [symbol, currentPrice]);
  const pipValuePerLot = spec.getPipValuePerLot(currentPrice);

  // Populate pendingPrice when chart price is picked
  useEffect(() => {
    if (pickedPendingPrice && pickedPendingPrice.price > 0) {
      setPendingPrice(pickedPendingPrice.price.toFixed(spec.digits));
      if (orderType === 'market') setOrderType('limit');
    }
  }, [pickedPendingPrice, spec.digits, orderType]);

  // Derived orders lists
  const openPositions = useMemo(() => {
    if (orders.length > 0) return orders.filter((o) => o.status === 'filled');
    return (fallbackOpenOrders || []) as Order[];
  }, [orders, fallbackOpenOrders]);

  const pendingList = useMemo(() => {
    if (orders.length > 0) return orders.filter((o) => o.status === 'pending');
    return (fallbackPendingOrders || []) as Order[];
  }, [orders, fallbackPendingOrders]);

  const closedHistory = useMemo(() => {
    return orders
      .filter((o) => o.status === 'closed' && o.closeTime != null)
      .sort((a, b) => (b.closeTime || 0) - (a.closeTime || 0))
      .slice(0, 15);
  }, [orders]);

  const totalEquity = ledger ? ledger.currentEquity : startingBalance;
  const isProfitable = totalEquity >= (ledger?.initialBalance ?? startingBalance);

  // Risk Calculator Sync
  const calculatedRisk = useMemo(() => {
    return calculateRiskPositionSize(
      totalEquity,
      { mode: riskMode, value: riskValue },
      slPips,
      currentPrice,
      symbol,
    );
  }, [totalEquity, riskMode, riskValue, slPips, currentPrice, symbol]);

  const handleApplyCalculatedSize = () => {
    updateDefaults({ size: calculatedRisk.size });
    setShowCalculator(false);
  };

  // Pending Entry Price preview calculation (inherits default SL/TP pips & size)
  const parsedPendingEntry = useMemo(() => {
    const val = parseFloat(pendingPrice);
    return !isNaN(val) && val > 0 ? val : currentPrice;
  }, [pendingPrice, currentPrice]);

  const pendingPreview = useMemo(() => {
    if (orderType === 'market' || parsedPendingEntry <= 0) return null;
    const buySL = useSL ? roundToDigits(parsedPendingEntry - slPips * spec.pipSize, spec.digits) : undefined;
    const buyTP = useTP ? roundToDigits(parsedPendingEntry + tpPips * spec.pipSize, spec.digits) : undefined;
    const sellSL = useSL ? roundToDigits(parsedPendingEntry + slPips * spec.pipSize, spec.digits) : undefined;
    const sellTP = useTP ? roundToDigits(parsedPendingEntry - tpPips * spec.pipSize, spec.digits) : undefined;
    return { entry: parsedPendingEntry, buySL, buyTP, sellSL, sellTP };
  }, [orderType, parsedPendingEntry, useSL, useTP, slPips, tpPips, spec.pipSize, spec.digits]);

  const handleExecute = (side: OrderSide) => {
    const basePrice = orderType !== 'market' ? parsedPendingEntry : currentPrice;
    const sl = useSL
      ? roundToDigits(
          side === 'buy' ? basePrice - slPips * spec.pipSize : basePrice + slPips * spec.pipSize,
          spec.digits,
        )
      : undefined;
    const tp = useTP
      ? roundToDigits(
          side === 'buy' ? basePrice + tpPips * spec.pipSize : basePrice - tpPips * spec.pipSize,
          spec.digits,
        )
      : undefined;

    if (orderType === 'market') {
      onPlaceOrder(side, size, sl, tp);
    } else if (onPlacePending) {
      onPlacePending(side, basePrice, sl, tp, size, orderType);
    }
  };

  const riskReward = useSL && useTP && slPips > 0 ? (tpPips / slPips).toFixed(1) : '—';
  const projectedLoss = useSL ? slPips * pipValuePerLot * size : 0;
  const projectedGain = useTP ? tpPips * pipValuePerLot * size : 0;

  const handleSaveOrderLevels = (orderId: string) => {
    if (!onUpdateOrder) return;
    const newSL = editSL ? parseFloat(editSL) : undefined;
    const newTP = editTP ? parseFloat(editTP) : undefined;
    onUpdateOrder(orderId, {
      stopLoss: !isNaN(newSL as number) ? newSL : undefined,
      takeProfit: !isNaN(newTP as number) ? newTP : undefined,
    });
    setEditingOrderId(null);
  };

  // Collapsed vertical strip
  if (collapsed) {
    return (
      <div className="w-9 bg-card border-l border-border flex flex-col items-center justify-between py-3 h-full select-none shrink-0 transition-all">
        <button
          onClick={() => handleSetCollapsed(false)}
          className="p-1 rounded hover:bg-secondary transition-colors text-muted-foreground hover:text-primary cursor-pointer"
          title="Expand Right Panel"
        >
          <ChevronLeft size={16} />
        </button>

        {(openPositions.length > 0 || pendingList.length > 0) && (
          <div
            className="w-5 h-5 rounded-full bg-primary/20 text-primary text-[10px] font-mono font-bold flex items-center justify-center cursor-pointer"
            onClick={() => handleSetCollapsed(false)}
            title={`${openPositions.length} open · ${pendingList.length} pending`}
          >
            {openPositions.length + pendingList.length}
          </div>
        )}

        <div className="writing-mode-vertical text-[10px] font-mono text-muted-foreground uppercase tracking-widest rotate-180">
          Trade &amp; News
        </div>
      </div>
    );
  }

  const renderPositionsContent = (compact: boolean) => (
    <div className="divide-y divide-border">
      {/* Active Positions */}
      <div className="px-3 py-1.5 text-[10px] text-muted-foreground uppercase tracking-wider flex items-center justify-between bg-secondary/20">
        <span className="font-semibold">Open ({openPositions.length})</span>
        {onCloseAll && openPositions.length > 1 && (
          <button
            onClick={onCloseAll}
            className="normal-case text-[10px] text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
          >
            Close all
          </button>
        )}
      </div>

      {openPositions.length === 0 ? (
        !compact && (
          <div className="p-4 text-center text-xs text-muted-foreground space-y-1">
            <div>No open positions</div>
            <div className="text-[10px] opacity-70">Execute BUY or SELL orders in Order Entry</div>
          </div>
        )
      ) : (
        openPositions.map((order) => {
          const isEditing = editingOrderId === order.id;
          const entry = order.fillPrice ?? currentPrice;
          const diff = order.side === 'buy' ? currentPrice - entry : entry - currentPrice;
          const pips = diff / spec.pipSize;
          const uPnl = (order as { unrealizedPnl?: number }).unrealizedPnl ?? pips * pipValuePerLot * order.size;

          return (
            <div key={order.id} className={`${compact ? 'px-2.5 py-2' : 'p-3'} hover:bg-muted/20 space-y-1`}>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className={`text-[11px] font-bold font-mono ${order.side === 'buy' ? 'text-long' : 'text-short'}`}>
                    {order.side === 'buy' ? '▲ BUY' : '▼ SELL'} {order.size}L
                  </span>
                  <button
                    onClick={() => {
                      if (isEditing) {
                        setEditingOrderId(null);
                      } else {
                        setEditingOrderId(order.id);
                        setEditSL(order.stopLoss != null ? String(order.stopLoss) : '');
                        setEditTP(order.takeProfit != null ? String(order.takeProfit) : '');
                      }
                    }}
                    className="p-0.5 text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                    title="Adjust SL/TP levels"
                  >
                    <Edit2 size={11} />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <div className="text-right font-mono">
                    <span className={`text-[11px] font-bold block ${uPnl >= 0 ? 'text-long' : 'text-short'}`}>
                      {uPnl >= 0 ? '+' : ''}${uPnl.toFixed(2)}
                    </span>
                    <span className={`text-[9px] ${pips >= 0 ? 'text-long' : 'text-short'}`}>
                      {pips >= 0 ? '+' : ''}{pips.toFixed(1)}p
                    </span>
                  </div>
                  <button
                    onClick={() => onCloseOrder(order.id)}
                    className="text-muted-foreground hover:text-destructive transition-colors p-0.5 rounded cursor-pointer"
                    title="Close full position"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1 text-[10px] font-mono text-muted-foreground">
                <span>@{entry.toFixed(spec.digits)}</span>
                <span className="text-short truncate">
                  SL: {order.stopLoss != null ? order.stopLoss.toFixed(spec.digits) : 'None'}
                </span>
                <span className="text-long truncate">
                  TP: {order.takeProfit != null ? order.takeProfit.toFixed(spec.digits) : 'None'}
                </span>
              </div>

              <div className="flex items-center gap-1 pt-0.5">
                {onSetBreakEven && (
                  <button
                    onClick={() => onSetBreakEven(order.id)}
                    className="px-1.5 py-0.5 rounded bg-secondary hover:bg-secondary/80 border border-border text-[9px] font-mono font-semibold text-foreground cursor-pointer"
                    title="Move Stop Loss to Break-Even"
                  >
                    BE
                  </button>
                )}
                {onPartialClose && order.size > 0.01 && (
                  <button
                    onClick={() => onPartialClose(order.id, 0.5)}
                    className="px-1.5 py-0.5 rounded bg-secondary hover:bg-secondary/80 border border-border text-[9px] font-mono font-semibold text-foreground cursor-pointer"
                    title="Close 50% of this position"
                  >
                    50% Close
                  </button>
                )}
              </div>

              {isEditing && (
                <div className="p-2 rounded bg-[#141413] border border-[#f59e0b]/40 space-y-1.5 mt-1">
                  <div className="text-[10px] font-semibold text-muted-foreground uppercase flex items-center justify-between">
                    <span>Adjust Levels</span>
                    <button
                      onClick={() => handleSaveOrderLevels(order.id)}
                      className="text-[#f59e0b] hover:underline text-[10px] font-bold flex items-center gap-0.5 cursor-pointer"
                    >
                      <Check size={11} /> Save
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-[9px] text-short font-mono block">Stop Loss:</span>
                      <input
                        type="number"
                        step={spec.pipSize}
                        value={editSL}
                        onChange={(e) => setEditSL(e.target.value)}
                        placeholder="SL price"
                        className="w-full bg-[#1c1b18] text-foreground text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#2a2926] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
                      />
                    </div>
                    <div>
                      <span className="text-[9px] text-long font-mono block">Take Profit:</span>
                      <input
                        type="number"
                        step={spec.pipSize}
                        value={editTP}
                        onChange={(e) => setEditTP(e.target.value)}
                        placeholder="TP price"
                        className="w-full bg-[#1c1b18] text-foreground text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#2a2926] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}

      {/* Pending Orders */}
      {pendingList.length > 0 && (
        <div>
          <div className="px-3 py-1.5 text-[10px] text-muted-foreground uppercase tracking-wider bg-secondary/20 font-semibold">
            Pending Orders ({pendingList.length})
          </div>
          {pendingList.map((order) => (
            <PendingOrderCard
              key={order.id}
              order={order}
              spec={spec}
              compact={compact}
              onUpdateOrder={onUpdateOrder}
              onCancelOrder={onCancelOrder}
            />
          ))}
        </div>
      )}

      {/* Closed History (full Positions tab only) */}
      {!compact && closedHistory.length > 0 && (
        <div>
          <div className="px-3 py-1.5 text-[10px] text-muted-foreground uppercase tracking-wider bg-secondary/20 font-semibold">
            Recent Closed Trades ({closedHistory.length})
          </div>
          {closedHistory.map((trade) => (
            <div key={trade.id} className="p-2.5 hover:bg-muted/10 text-[10px] font-mono flex items-center justify-between">
              <div>
                <span className={trade.side === 'buy' ? 'text-long font-bold' : 'text-short font-bold'}>
                  {trade.side.toUpperCase()} {trade.size}L
                </span>
                <span className="text-muted-foreground ml-1.5">via {trade.closeReason?.toUpperCase()}</span>
              </div>
              <div className="text-right">
                <span className={(trade.pnl ?? 0) >= 0 ? 'text-long font-bold' : 'text-short font-bold'}>
                  {(trade.pnl ?? 0) >= 0 ? '+' : ''}${trade.pnl?.toFixed(2)}
                </span>
                {trade.pnlPips != null && (
                  <span className="text-muted-foreground ml-1">
                    ({trade.pnlPips >= 0 ? '+' : ''}{trade.pnlPips.toFixed(0)}p)
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderOrderEntryTopPane = () => (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-2.5 py-1 border-b border-[#2a2926] bg-[#141413] flex items-center justify-between shrink-0">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Order Entry &amp; Active Orders</span>
        <button
          type="button"
          onClick={() => { setExpandedTop((p) => !p); setExpandedBottom(false); }}
          className="p-1 rounded text-muted-foreground hover:text-[#f59e0b] hover:bg-secondary transition-colors cursor-pointer"
          title={expandedTop ? 'Restore Two-Pane Split' : 'Expand Order Entry to Full Height'}
          aria-label={expandedTop ? 'Restore split layout' : 'Expand order entry pane'}
        >
          {expandedTop ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {/* Market / Limit / Stop toggles + Risk Calc */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-0.5 bg-secondary/80 p-0.5 rounded-lg border border-border">
            {(['market', 'limit', 'stop'] as OrderExecutionType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setOrderType(t)}
                className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase font-bold transition-all cursor-pointer ${
                  orderType === t
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowCalculator((p) => !p)}
            className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors cursor-pointer ${
              showCalculator
                ? 'bg-primary text-primary-foreground font-bold'
                : 'bg-secondary text-primary hover:bg-secondary/80 border border-primary/20'
            }`}
            title="Toggle Risk Size Calculator"
          >
            <Calculator size={11} />
            <span>Risk Calc</span>
          </button>
        </div>

        {/* Pending Price Input + Live Inherited SL/TP Preview */}
        {orderType !== 'market' && (
          <div className="p-2 rounded-lg bg-[#141413] border border-[#2a2926] space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[10px] text-muted-foreground font-semibold">
                {orderType === 'stop' ? 'Stop Entry Price' : 'Limit Entry Price'}
              </label>
              {onTogglePickPendingPrice && (
                <button
                  type="button"
                  onClick={onTogglePickPendingPrice}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono border transition-colors cursor-pointer ${
                    pickingPendingPrice
                      ? 'bg-[#f59e0b] text-black font-bold border-[#f59e0b]'
                      : 'bg-[#1c1b18] text-[#f59e0b] border-[#2a2926] hover:border-[#f59e0b]/50'
                  }`}
                  title="Click on chart to set pending entry price"
                >
                  <Crosshair size={10} />
                  <span>{pickingPendingPrice ? 'Click Chart…' : 'Pick on Chart'}</span>
                </button>
              )}
            </div>

            <input
              type="number"
              step={spec.pipSize}
              value={pendingPrice}
              onChange={(e) => setPendingPrice(e.target.value)}
              placeholder={currentPrice.toFixed(spec.digits)}
              className="w-full bg-[#1c1b18] text-foreground border border-[#2a2926] rounded px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
            />

            {pendingPreview && (
              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#2a2926] text-[9px] font-mono">
                <div className="text-muted-foreground">
                  <span className="text-long font-semibold block">BUY Preview:</span>
                  <span>SL {pendingPreview.buySL != null ? pendingPreview.buySL.toFixed(spec.digits) : 'Off'}</span>
                  {' · '}
                  <span>TP {pendingPreview.buyTP != null ? pendingPreview.buyTP.toFixed(spec.digits) : 'Off'}</span>
                </div>
                <div className="text-muted-foreground text-right">
                  <span className="text-short font-semibold block">SELL Preview:</span>
                  <span>SL {pendingPreview.sellSL != null ? pendingPreview.sellSL.toFixed(spec.digits) : 'Off'}</span>
                  {' · '}
                  <span>TP {pendingPreview.sellTP != null ? pendingPreview.sellTP.toFixed(spec.digits) : 'Off'}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Risk Calculator Section */}
        {showCalculator && (
          <div className="p-2 rounded-lg bg-secondary/70 border border-primary/40 space-y-1.5 animate-in fade-in duration-100">
            <div className="flex items-center justify-between text-[11px] font-semibold text-foreground">
              <span className="flex items-center gap-1">
                <Shield size={11} className="text-primary" />
                <span>Risk Calculator</span>
              </span>
              <span className="font-mono text-[10px] text-primary">${pipValuePerLot.toFixed(2)}/pip</span>
            </div>

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => updateDefaults({ riskMode: 'percent' })}
                className={`py-0.5 text-[10px] font-semibold rounded cursor-pointer ${
                  riskMode === 'percent' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'
                }`}
              >
                % Equity
              </button>
              <button
                type="button"
                onClick={() => updateDefaults({ riskMode: 'cash' })}
                className={`py-0.5 text-[10px] font-semibold rounded cursor-pointer ${
                  riskMode === 'cash' ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground'
                }`}
              >
                Fixed $
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground">{riskMode === 'percent' ? 'Risk %' : 'Risk $'}:</span>
              <input
                type="number"
                step={riskMode === 'percent' ? 0.25 : 25}
                min={0.1}
                value={riskValue}
                onChange={(e) => updateDefaults({ riskValue: parseFloat(e.target.value) || 1 })}
                className="w-16 bg-card text-foreground border border-border rounded px-1.5 py-0.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <span className="text-[10px] font-mono text-muted-foreground ml-auto">
                ${calculatedRisk.riskAmount.toFixed(0)} · {calculatedRisk.size}L
              </span>
            </div>

            <button
              type="button"
              onClick={handleApplyCalculatedSize}
              className="w-full py-1 rounded bg-primary text-primary-foreground text-[11px] font-semibold hover:bg-primary/90 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Check size={11} /> Apply {calculatedRisk.size} Lots
            </button>
          </div>
        )}

        {/* Lot Size & Quick Presets */}
        <div>
          <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-1">
            <span>Lot Size</span>
            <span className="font-mono text-primary">${(pipValuePerLot * size).toFixed(2)}/pip</span>
          </div>
          <div className="flex items-center gap-1">
            <input
              type="number"
              min={0.01}
              step={0.1}
              value={size}
              onChange={(e) => updateDefaults({ size: Math.max(0.01, parseFloat(e.target.value) || 0.01) })}
              className="w-16 bg-secondary text-foreground border border-border rounded px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {LOT_PRESETS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => updateDefaults({ size: s })}
                className={`flex-1 py-1 text-[10px] font-mono rounded transition-colors cursor-pointer ${
                  size === s ? 'bg-primary text-primary-foreground font-bold' : 'bg-secondary hover:bg-secondary/80 text-muted-foreground'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* SL / TP Controls */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="flex items-center justify-between text-[10px] text-muted-foreground mb-0.5">
              <span className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={useSL}
                  onChange={(e) => updateDefaults({ useSL: e.target.checked })}
                  className="rounded border-border accent-primary"
                />
                SL
              </span>
              <span className="text-short font-mono">{useSL ? `-$${projectedLoss.toFixed(1)}` : 'Off'}</span>
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                value={slPips}
                onChange={(e) => updateDefaults({ slPips: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                disabled={!useSL}
                className="w-full bg-secondary text-foreground border border-border rounded px-2 py-0.5 text-xs font-mono disabled:opacity-40 focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <span className="text-[10px] text-muted-foreground font-mono">p</span>
            </div>
          </div>

          <div>
            <label className="flex items-center justify-between text-[10px] text-muted-foreground mb-0.5">
              <span className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={useTP}
                  onChange={(e) => updateDefaults({ useTP: e.target.checked })}
                  className="rounded border-border accent-primary"
                />
                TP
              </span>
              <span className="text-long font-mono">{useTP ? `+$${projectedGain.toFixed(1)}` : 'Off'}</span>
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                value={tpPips}
                onChange={(e) => updateDefaults({ tpPips: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                disabled={!useTP}
                className="w-full bg-secondary text-foreground border border-border rounded px-2 py-0.5 text-xs font-mono disabled:opacity-40 focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <span className="text-[10px] text-muted-foreground font-mono">p</span>
            </div>
          </div>
        </div>

        {/* SL Quick Pip Presets + R:R */}
        <div className="flex items-center justify-between gap-1 text-[9px] font-mono">
          <div className="flex items-center gap-1">
            {PIP_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => updateDefaults({ slPips: p })}
                className={`px-1.5 py-0.5 rounded cursor-pointer ${
                  slPips === p ? 'bg-primary/20 text-primary font-bold' : 'bg-secondary text-muted-foreground hover:text-foreground'
                }`}
              >
                {p}p
              </button>
            ))}
          </div>
          <span className="text-primary font-bold">1:{riskReward}</span>
        </div>

        {/* BUY / SELL Action Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => handleExecute('buy')}
            className="flex items-center justify-center gap-1 py-2 rounded-lg text-xs font-bold bg-long/20 text-long border border-long/40 hover:bg-long/30 transition-all active:scale-95 cursor-pointer"
          >
            <TrendingUp size={13} />
            <span>BUY {size}L</span>
          </button>
          <button
            type="button"
            onClick={() => handleExecute('sell')}
            className="flex items-center justify-center gap-1 py-2 rounded-lg text-xs font-bold bg-short/20 text-short border border-short/40 hover:bg-short/30 transition-all active:scale-95 cursor-pointer"
          >
            <TrendingDown size={13} />
            <span>SELL {size}L</span>
          </button>
        </div>

        {/* Compact Active & Pending Orders directly accessible in Top Pane */}
        {(openPositions.length > 0 || pendingList.length > 0) && (
          <div className="border border-border rounded-lg overflow-hidden bg-secondary/20">
            {renderPositionsContent(true)}
          </div>
        )}
      </div>
    </div>
  );

  const renderBottomContextPane = () => (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Bottom Pane Tab Pills + Expand/Split Toggle */}
      <div className="px-2 py-1.5 border-b border-border bg-secondary/25 flex items-center justify-between gap-1 shrink-0">
        <div className="grid grid-cols-3 gap-1 flex-1 text-[10px] font-semibold">
          <button
            type="button"
            onClick={() => handleBottomTabClick('news')}
            className={`py-1 rounded text-center transition-all cursor-pointer ${
              bottomTab === 'news'
                ? 'bg-primary text-primary-foreground font-bold shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-secondary/60'
            }`}
          >
            News
          </button>
          <button
            type="button"
            onClick={() => handleBottomTabClick('positions')}
            className={`py-1 rounded text-center transition-all cursor-pointer ${
              bottomTab === 'positions'
                ? 'bg-primary text-primary-foreground font-bold shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-secondary/60'
            }`}
          >
            Positions
            {openPositions.length + pendingList.length > 0 && (
              <span className="ml-1 text-[8px] px-1 rounded-full bg-black/30 font-mono">
                {openPositions.length + pendingList.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleBottomTabClick('analytics')}
            className={`py-1 rounded text-center transition-all cursor-pointer ${
              bottomTab === 'analytics'
                ? 'bg-primary text-primary-foreground font-bold shadow-xs'
                : 'text-muted-foreground hover:text-foreground hover:bg-secondary/60'
            }`}
          >
            Analytics
          </button>
        </div>

        <button
          type="button"
          onClick={() => setExpandedBottom((p) => !p)}
          className="p-1 rounded text-muted-foreground hover:text-[#f59e0b] hover:bg-secondary transition-colors cursor-pointer shrink-0"
          title={expandedBottom ? 'Restore Two-Pane Split' : 'Expand Context Pane to Full Height'}
          aria-label={expandedBottom ? 'Restore split layout' : 'Expand context pane'}
        >
          {expandedBottom ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        </button>
      </div>

      {/* Bottom Pane Content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {bottomTab === 'news' && (
          <NewsFeed
            tzOffset={tzOffset}
            currentReplayTime={currentReplayTime}
            symbol={symbol}
            onJumpToTime={onSeekTime}
          />
        )}

        {bottomTab === 'positions' && (
          <div className="flex-1 overflow-y-auto">{renderPositionsContent(false)}</div>
        )}

        {bottomTab === 'analytics' && (
          <div className="flex-1 overflow-y-auto">
            {onOffsetChange && (
              <div className="flex justify-end border-b border-border px-3 py-2">
                <TimezoneSelector offset={tzOffset} onOffsetChange={onOffsetChange} />
              </div>
            )}
            <SessionAnalytics
              orders={orders}
              startingBalance={startingBalance}
              symbol={symbol}
              tzOffset={tzOffset}
            />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="w-[325px] bg-card border-l border-border flex flex-col h-full overflow-hidden select-none shrink-0 transition-all">
      {/* Compact Header with live Equity and Collapse */}
      <div className="px-3 py-2 border-b border-border bg-secondary/30 flex items-center justify-between shrink-0">
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">
              Account Equity
            </span>
            <span className={`text-xs font-mono font-bold ${isProfitable ? 'text-long' : 'text-short'}`}>
              ${totalEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </div>
          {ledger && ledger.unrealizedPnl !== 0 && (
            <div className="text-[10px] font-mono text-right mt-0.5">
              <span className={ledger.unrealizedPnl >= 0 ? 'text-long' : 'text-short'}>
                {ledger.unrealizedPnl >= 0 ? '+' : ''}${ledger.unrealizedPnl.toFixed(2)} floating
              </span>
            </div>
          )}
        </div>
        <button
          onClick={() => handleSetCollapsed(true)}
          className="ml-2 p-1 rounded hover:bg-secondary transition-colors text-muted-foreground hover:text-foreground cursor-pointer"
          title="Collapse Panel"
        >
          <ChevronRight size={14} />
        </button>
      </div>

      {/* Two-Pane Split Layout or Expanded Bottom Context */}
      {expandedBottom ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <button
            type="button"
            onClick={() => setExpandedBottom(false)}
            className="px-3 py-1.5 bg-[#141413] border-b border-[#2a2926] text-[10px] font-mono text-[#f59e0b] hover:bg-[#1c1b18] flex items-center justify-between cursor-pointer shrink-0"
          >
            <span>↑ Show Order Entry (Split View)</span>
            <Minimize2 size={11} />
          </button>
          <div className="flex-1 min-h-0 overflow-hidden">{renderBottomContextPane()}</div>
        </div>
      ) : expandedTop ? (
        <div className="flex-1 min-h-0 overflow-hidden">{renderOrderEntryTopPane()}</div>
      ) : (
        <ResizablePanelGroup direction="vertical" className="flex-1 min-h-0">
          <ResizablePanel defaultSize={50} minSize={28}>
            {renderOrderEntryTopPane()}
          </ResizablePanel>
          <ResizableHandle withHandle className="bg-[#2a2926] hover:bg-[#f59e0b]/40 transition-colors" />
          <ResizablePanel defaultSize={50} minSize={24}>
            {renderBottomContextPane()}
          </ResizablePanel>
        </ResizablePanelGroup>
      )}
    </div>
  );
}
