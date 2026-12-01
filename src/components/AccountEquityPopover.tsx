import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { DollarSign, ChevronRight, Check, TrendingUp, TrendingDown, Shield, X, Edit2 } from 'lucide-react';
import { toast } from 'sonner';
import { getPositionPnl, type Order, type SessionLedger } from '@/lib/tradeEngine';
import { formatBarTime } from '@/lib/replay';
import { getInstrumentSpec } from '@/lib/currency';

interface AccountEquityPopoverProps {
  ledger: SessionLedger;
  onBalanceChange: (newBalance: number) => void;
  orders?: Order[];
  currentPrice?: number;
  symbol?: string;
  tzOffset?: number;
}

export function AccountEquityPopover({
  ledger,
  onBalanceChange,
  orders = [],
  currentPrice = 0,
  symbol = 'EURUSD',
  tzOffset = 0,
}: AccountEquityPopoverProps) {
  const [open, setOpen] = useState(false);
  const [editingBalance, setEditingBalance] = useState(false);
  const [draftBalance, setDraftBalance] = useState(String(ledger.initialBalance));

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const handleSaveBalance = () => {
    const val = parseFloat(draftBalance);
    if (isNaN(val) || val <= 0 || val > 100_000_000) {
      toast.error('Enter a valid starting balance (1 – 100,000,000)');
      return;
    }
    onBalanceChange(val);
    setEditingBalance(false);
    toast.success(`Starting balance updated to $${val.toLocaleString()}`);
  };

  const isProfitable = ledger.currentEquity >= ledger.initialBalance;
  const netReturnPct =
    ledger.initialBalance > 0
      ? ((ledger.currentEquity - ledger.initialBalance) / ledger.initialBalance) * 100
      : 0;

  const digits = useMemo(
    () => getInstrumentSpec(symbol, currentPrice || 1).digits,
    [symbol, currentPrice],
  );

  const ledgerRows = useMemo(() => {
    return [...orders]
      .filter((o) => o.status === 'filled' || o.status === 'closed')
      .sort((a, b) => (b.closeTime ?? b.fillTime ?? b.createdTime) - (a.closeTime ?? a.fillTime ?? a.createdTime))
      .slice(0, 25);
  }, [orders]);

  const modal = open
    ? createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-equity-modal-title"
        >
          <div className="w-full max-w-2xl bg-[#141413] border border-[#2a2926] rounded-xl shadow-2xl flex flex-col overflow-hidden max-h-[88vh]">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-[#2a2926] bg-[#1c1b18] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-[#f59e0b]/15 border border-[#f59e0b]/30 text-[#f59e0b] flex items-center justify-center">
                  <Shield size={14} />
                </div>
                <div>
                  <h2 id="account-equity-modal-title" className="text-sm font-bold text-foreground">
                    Account Equity &amp; Margin Ledger
                  </h2>
                  <p className="text-[11px] font-mono text-muted-foreground">
                    {ledger.closedTradesCount} closed · {ledger.winRate.toFixed(0)}% win rate · {symbol}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-[#292620] transition-colors cursor-pointer"
                aria-label="Close account equity modal"
              >
                <X size={15} />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 overflow-y-auto space-y-4 font-mono">
              {/* Hero Equity Card */}
              <div className="p-3.5 rounded-xl bg-[#1c1b18] border border-[#2a2926] flex items-center justify-between">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold block">
                    Current Equity
                  </span>
                  <span className={`text-2xl font-bold ${isProfitable ? 'text-long' : 'text-short'}`}>
                    ${ledger.currentEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold block">
                    Net Return
                  </span>
                  <span className={`text-sm font-bold ${isProfitable ? 'text-long' : 'text-short'}`}>
                    {netReturnPct >= 0 ? '+' : ''}
                    {netReturnPct.toFixed(2)}%
                  </span>
                </div>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                {/* Starting Balance with clean inline edit */}
                <div className="p-3 rounded-lg bg-[#1c1b18]/70 border border-[#2a2926] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase text-muted-foreground">Starting Balance</span>
                    {!editingBalance && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraftBalance(String(ledger.initialBalance));
                          setEditingBalance(true);
                        }}
                        className="text-[#f59e0b] hover:underline flex items-center gap-0.5 text-[10px] cursor-pointer"
                        title="Edit starting balance"
                      >
                        <Edit2 size={10} /> Edit
                      </button>
                    )}
                  </div>
                  {editingBalance ? (
                    <div className="flex items-center gap-1 pt-0.5">
                      <div className="relative flex-1 min-w-0">
                        <DollarSign size={10} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                        <input
                          type="number"
                          min={1}
                          max={100000000}
                          step={500}
                          value={draftBalance}
                          onChange={(e) => setDraftBalance(e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && handleSaveBalance()}
                          className="w-full bg-[#141413] text-foreground text-xs pl-5 pr-1.5 py-0.5 rounded border border-[#f59e0b]/50 focus:outline-none"
                          autoFocus
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveBalance}
                        className="px-1.5 py-0.5 rounded bg-primary text-primary-foreground text-[10px] font-bold hover:bg-primary/90 cursor-pointer"
                        title="Apply starting balance"
                      >
                        <Check size={11} /> Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingBalance(false)}
                        className="p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                        title="Cancel"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ) : (
                    <div className="text-sm font-bold text-foreground">
                      ${ledger.initialBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  )}
                </div>

                {/* Current Balance */}
                <div className="p-3 rounded-lg bg-[#1c1b18]/70 border border-[#2a2926] space-y-1">
                  <span className="text-[10px] uppercase text-muted-foreground block">Current Balance</span>
                  <div className="text-sm font-bold text-foreground">
                    ${ledger.currentBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>

                {/* Realized P&L */}
                <div className="p-3 rounded-lg bg-[#1c1b18]/70 border border-[#2a2926] space-y-1">
                  <span className="text-[10px] uppercase text-muted-foreground flex items-center gap-1">
                    <TrendingUp size={10} className="text-long" /> Realized P&amp;L
                  </span>
                  <div className={`text-sm font-bold ${ledger.realizedPnl >= 0 ? 'text-long' : 'text-short'}`}>
                    {ledger.realizedPnl >= 0 ? '+' : ''}${ledger.realizedPnl.toFixed(2)}
                  </div>
                </div>

                {/* Unrealized P&L */}
                <div className="p-3 rounded-lg bg-[#1c1b18]/70 border border-[#2a2926] space-y-1">
                  <span className="text-[10px] uppercase text-muted-foreground flex items-center gap-1">
                    <TrendingDown size={10} className="text-[#f59e0b]" /> Unrealized P&amp;L
                  </span>
                  <div className={`text-sm font-bold ${ledger.unrealizedPnl >= 0 ? 'text-long' : 'text-short'}`}>
                    {ledger.unrealizedPnl >= 0 ? '+' : ''}${ledger.unrealizedPnl.toFixed(2)}
                  </div>
                </div>

                {/* Used Margin */}
                <div className="p-3 rounded-lg bg-[#1c1b18]/70 border border-[#2a2926] space-y-1">
                  <span className="text-[10px] uppercase text-muted-foreground block">Used Margin</span>
                  <div className="text-sm font-bold text-foreground">${ledger.usedMargin.toFixed(2)}</div>
                </div>

                {/* Free Margin */}
                <div className="p-3 rounded-lg bg-[#1c1b18]/70 border border-[#2a2926] space-y-1">
                  <span className="text-[10px] uppercase text-muted-foreground block">Free Margin</span>
                  <div className="text-sm font-bold text-[#f59e0b]">${ledger.freeMargin.toFixed(2)}</div>
                </div>
              </div>

              {/* Mini Session Ledger Table */}
              <div className="border border-[#2a2926] rounded-lg overflow-hidden bg-[#1c1b18]/40">
                <div className="px-3.5 py-2 border-b border-[#2a2926] bg-[#1c1b18] flex items-center justify-between text-[11px]">
                  <span className="font-bold text-foreground uppercase tracking-wider">Mini Session Ledger</span>
                  <span className="text-muted-foreground">{ledgerRows.length} entries</span>
                </div>

                {ledgerRows.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No executed positions in this session yet.
                  </div>
                ) : (
                  <div className="max-h-56 overflow-y-auto overflow-x-auto">
                    <table className="w-full text-[11px] text-left">
                      <thead className="bg-[#141413] text-[10px] uppercase text-muted-foreground sticky top-0 border-b border-[#2a2926]">
                        <tr>
                          <th className="py-2 px-3">Time</th>
                          <th className="py-2 px-2">Side</th>
                          <th className="py-2 px-2 text-right">Size</th>
                          <th className="py-2 px-2 text-right">Entry</th>
                          <th className="py-2 px-2 text-right">Exit / Mark</th>
                          <th className="py-2 px-2 text-center">Status</th>
                          <th className="py-2 px-3 text-right">P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2a2926]/60">
                        {ledgerRows.map((o) => {
                          const isOpen = o.status === 'filled';
                          const livePnl = isOpen
                            ? getPositionPnl(o, currentPrice || o.fillPrice || 0, symbol).pnl
                            : o.pnl ?? 0;
                          const timeVal = o.closeTime ?? o.fillTime ?? o.createdTime;
                          const markPrice = isOpen ? currentPrice : o.closePrice;

                          return (
                            <tr key={o.id} className="hover:bg-[#292620]/40">
                              <td className="py-1.5 px-3 text-muted-foreground whitespace-nowrap">
                                {timeVal ? formatBarTime(timeVal, tzOffset) : '—'}
                              </td>
                              <td className={`py-1.5 px-2 font-bold ${o.side === 'buy' ? 'text-long' : 'text-short'}`}>
                                {o.side.toUpperCase()}
                              </td>
                              <td className="py-1.5 px-2 text-right text-foreground">{o.size}</td>
                              <td className="py-1.5 px-2 text-right text-muted-foreground">
                                {o.fillPrice != null ? o.fillPrice.toFixed(digits) : '—'}
                              </td>
                              <td className="py-1.5 px-2 text-right text-muted-foreground">
                                {markPrice != null && markPrice > 0 ? markPrice.toFixed(digits) : '—'}
                              </td>
                              <td className="py-1.5 px-2 text-center">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
                                    isOpen
                                      ? 'bg-[#f59e0b]/15 text-[#f59e0b]'
                                      : o.closeReason === 'tp'
                                      ? 'bg-long/20 text-long'
                                      : o.closeReason === 'sl'
                                      ? 'bg-short/20 text-short'
                                      : 'bg-secondary text-muted-foreground'
                                  }`}
                                >
                                  {isOpen ? 'OPEN' : o.closeReason || 'CLOSED'}
                                </span>
                              </td>
                              <td
                                className={`py-1.5 px-3 text-right font-bold ${
                                  livePnl >= 0 ? 'text-long' : 'text-short'
                                }`}
                              >
                                {livePnl >= 0 ? '+' : ''}${livePnl.toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-[#2a2926] bg-[#1c1b18]/60 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-4 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors cursor-pointer"
              >
                Close Ledger
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        onClick={() => {
          setDraftBalance(String(ledger.initialBalance));
          setEditingBalance(false);
          setOpen(true);
        }}
        className={`flex items-center gap-1.5 px-2.5 h-7 rounded border text-xs font-mono transition-all cursor-pointer select-none ${
          isProfitable
            ? 'bg-long/10 border-long/40 text-long hover:bg-long/20'
            : 'bg-short/10 border-short/40 text-short hover:bg-short/20'
        }`}
        title="View Real-Time Account Equity & Margin Ledger"
      >
        <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
          Equity:
        </span>
        <span className="font-bold">
          ${ledger.currentEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </span>
        <span className="text-[9px] opacity-75">
          ({netReturnPct >= 0 ? '+' : ''}{netReturnPct.toFixed(1)}%)
        </span>
        <ChevronRight size={11} className="opacity-70" />
      </button>

      {modal}
    </>
  );
}
