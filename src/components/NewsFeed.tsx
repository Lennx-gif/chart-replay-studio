import { useState, useMemo, useRef, useEffect } from 'react';
import {
  Calendar,
  Upload,
  RefreshCw,
  AlertCircle,
  Clock,
  ArrowRight,
  Compass,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { toast } from 'sonner';
import type { NewsImpact } from '@/lib/db';
import { getReplayEventStatus } from '@/lib/newsParser';
import { useNews } from '@/contexts/NewsContext';
import { WaybackCalendar, type WaybackDayIndicator } from './WaybackCalendar';
import { StudioSelect } from './ui/StudioSelect';
import { formatBarTime } from '@/lib/replay';

interface NewsFeedProps {
  currentReplayTime?: number;
  tzOffset?: number;
  symbol?: string;
  onJumpToTime?: (unixSec: number) => void;
}

const EVENTS_PER_PAGE = 100;

export function NewsFeed({ currentReplayTime = 0, symbol = 'EURUSD', tzOffset = 0, onJumpToTime }: NewsFeedProps) {
  const {
    events,
    loaded,
    importing,
    getEventsByDate,
    filterEvents,
    selectedCurrency,
    setSelectedCurrency,
    selectedImpact,
    setSelectedImpact,
    selectedDate,
    setSelectedDate,
    dateScope,
    setDateScope,
    showCalendar,
    setShowCalendar,
    importNewsFile,
    resetToSampleNews,
  } = useNews();
  const [page, setPage] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const offsetSeconds = tzOffset * 3600;

  // Derive current replay date string (YYYY-MM-DD)
  const currentReplayYmd = useMemo(() => {
    if (!currentReplayTime || currentReplayTime <= 0) return null;
    return formatBarTime(currentReplayTime, tzOffset).slice(0, 10);
  }, [currentReplayTime, tzOffset]);

  // Initial selected date follows replay candle if not set
  useEffect(() => {
    if (currentReplayYmd && !selectedDate) {
      setSelectedDate(currentReplayYmd);
    }
  }, [currentReplayYmd, selectedDate, setSelectedDate]);

  const handleFileUpload = async (file: File) => {
    try {
      const count = await importNewsFile(file);
      if (count === 0) {
        toast.error('No valid economic calendar events detected in file');
        return;
      }
      toast.success(`Imported ${count} economic events`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to import news CSV');
    }
  };

  const handleResetToSample = async () => {
    await resetToSampleNews();
    toast.success('Restored sample economic calendar');
  };

  // Derive target currencies for auto-filtering
  const targetCurrencies = useMemo(() => {
    if (selectedCurrency !== 'AUTO') return [selectedCurrency];
    const s = (symbol || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (s.length >= 6) {
      return [s.slice(0, 3), s.slice(3, 6)];
    }
    return ['USD', 'EUR'];
  }, [selectedCurrency, symbol]);

  // 1. Day indicators for WaybackCalendar computed from pre-indexed date buckets (<5ms)
  const dayIndicators = useMemo(() => {
    const map: Record<string, WaybackDayIndicator> = {};
    const dateBuckets = getEventsByDate(tzOffset);

    dateBuckets.forEach((dayEvents, dateStr) => {
      let high = 0;
      let medium = 0;
      let low = 0;

      for (const e of dayEvents) {
        if (selectedCurrency !== 'ALL') {
          if (e.currency !== 'ALL' && !targetCurrencies.includes(e.currency.toUpperCase())) {
            continue;
          }
        }
        if (selectedImpact !== 'ALL' && e.impact !== selectedImpact) {
          continue;
        }
        if (e.impact === 'high') high++;
        else if (e.impact === 'medium') medium++;
        else if (e.impact === 'low') low++;
      }

      if (high > 0 || medium > 0 || low > 0) {
        map[dateStr] = { newsImpacts: { high, medium, low } };
      }
    });

    return map;
  }, [getEventsByDate, selectedCurrency, targetCurrencies, selectedImpact, tzOffset]);

  // 2. Filter events in memory via pre-indexed cache (<5ms)
  const filteredEvents = useMemo(
    () =>
      filterEvents({
        tzOffset,
        selectedCurrency,
        targetCurrencies,
        selectedImpact,
        selectedDate,
        dateScope,
      }),
    [filterEvents, tzOffset, selectedCurrency, targetCurrencies, selectedImpact, selectedDate, dateScope],
  );

  useEffect(() => setPage(0), [filteredEvents]);
  const pageCount = Math.ceil(filteredEvents.length / EVENTS_PER_PAGE);
  const currentPage = Math.max(0, Math.min(page, pageCount - 1));
  const visibleEvents = filteredEvents.slice(currentPage * EVENTS_PER_PAGE, (currentPage + 1) * EVENTS_PER_PAGE);
  const currencies = useMemo(
    () => ['ALL', 'AUTO', ...Array.from(new Set(events.map((event) => event.currency))).filter((currency) => currency !== 'ALL').sort()],
    [events],
  );
  const loading = !loaded;

  // Jump chart to the start of the currently selected calendar date
  const handleJumpToSelectedDay = () => {
    if (!selectedDate || !onJumpToTime) return;
    const [y, m, d] = selectedDate.split('-').map(Number);
    const dayStartUnix = Date.UTC(y, m - 1, d) / 1000;
    onJumpToTime(dayStartUnix - offsetSeconds);
  };

  const handleSyncToChart = () => {
    if (currentReplayYmd) {
      setSelectedDate(currentReplayYmd);
      setDateScope('day');
    }
  };

  const isSyncedToReplay = selectedDate === currentReplayYmd;

  return (
    <div className="flex flex-col h-full overflow-hidden select-none text-xs">
      {/* 1. Header & Controls */}
      <div className="p-2.5 border-b border-border bg-secondary/30 space-y-2 shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-semibold text-foreground">
            <Calendar size={13} className="text-primary" />
            <span>Economic Calendar</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setShowCalendar((p) => !p)}
              className={`p-1 rounded text-xs flex items-center gap-1 transition-colors ${
                showCalendar
                  ? 'bg-primary/15 text-primary border border-primary/30'
                  : 'text-muted-foreground hover:text-foreground hover:bg-secondary'
              }`}
              title="Toggle Wayback Calendar"
            >
              <span className="text-[10px] font-mono">Wayback</span>
              {showCalendar ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importing || loading}
              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
              title="Import CSV Calendar"
              aria-label="Import CSV calendar"
            >
              <Upload size={12} />
            </button>
            <button
              onClick={handleResetToSample}
              disabled={importing || loading}
              className="p-1 rounded text-muted-foreground hover:text-primary hover:bg-secondary transition-colors"
              title="Reset to bundled sample calendar"
            >
              <RefreshCw size={12} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileUpload(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* Currency & Impact Filters Row */}
        <div className="grid grid-cols-2 gap-1.5">
          <StudioSelect
            size="xs"
            value={selectedCurrency}
            onValueChange={setSelectedCurrency}
            ariaLabel="Filter by currency"
            options={currencies.map((c) => ({
              value: c,
              label: c === 'AUTO' ? `Pair (${targetCurrencies.join('/')})` : c === 'ALL' ? 'All Currencies' : c,
            }))}
          />

          <StudioSelect
            size="xs"
            value={selectedImpact}
            onValueChange={(v) => setSelectedImpact(v as NewsImpact | 'ALL')}
            ariaLabel="Filter by impact"
            options={[
              { value: 'ALL', label: 'All Impacts' },
              { value: 'high', label: 'High Impact' },
              { value: 'medium', label: 'Medium Impact' },
              { value: 'low', label: 'Low Impact' },
            ]}
          />
        </div>
      </div>

      {/* 2. Compact Wayback Calendar Container */}
      {showCalendar && (
        <div className="p-2 border-b border-border bg-card/60 shrink-0">
          <WaybackCalendar
            tzOffset={tzOffset}
            mode="compact"
            currentReplayTime={currentReplayTime}
            selectedDate={selectedDate ?? undefined}
            onSelectDate={(ymd) => {
              setSelectedDate(ymd);
              if (dateScope === 'all') setDateScope('day');
            }}
            dayIndicators={dayIndicators}
          />
        </div>
      )}

      {/* 3. Active Historical Date Scope Banner */}
      <div className="px-2.5 py-1.5 bg-secondary/50 border-b border-border flex items-center justify-between text-[10px] font-mono shrink-0">
        <div className="flex items-center gap-1.5 truncate">
          <Clock size={11} className="text-primary shrink-0" />
          <span className="font-bold text-foreground truncate">
            {dateScope === 'all' || !selectedDate ? 'All Events' : selectedDate}
          </span>
          <span className="text-muted-foreground">({filteredEvents.length})</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Day / Week / All toggles */}
          <div className="flex items-center bg-card rounded border border-border p-0.5">
            <button
              onClick={() => setDateScope('day')}
              className={`px-1 py-0.2 rounded text-[9px] ${
                dateScope === 'day' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Day
            </button>
            <button
              onClick={() => setDateScope('week')}
              className={`px-1 py-0.2 rounded text-[9px] ${
                dateScope === 'week' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Wk
            </button>
            <button
              onClick={() => setDateScope('all')}
              className={`px-1 py-0.2 rounded text-[9px] ${
                dateScope === 'all' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              All
            </button>
          </div>

          {/* Jump Chart Here action */}
          {selectedDate && onJumpToTime && (
            <button
              onClick={handleJumpToSelectedDay}
              className="px-1.5 py-0.5 rounded bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30 flex items-center gap-0.5 cursor-pointer"
              title="Jump chart replay to this date"
            >
              <Compass size={10} />
              <span>Jump</span>
            </button>
          )}

          {/* Sync to Chart button if desynchronized */}
          {!isSyncedToReplay && currentReplayYmd && (
            <button
              onClick={handleSyncToChart}
              className="p-1 rounded hover:bg-secondary text-primary cursor-pointer"
              title="Sync calendar to active chart bar date"
            >
              <RotateCcw size={11} />
            </button>
          )}
        </div>
      </div>

      {/* 4. Events Feed List */}
      {pageCount > 1 && (
        <div className="flex items-center justify-between border-b border-border px-2 py-1">
          <button className="toolbar-btn" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
          <span className="text-muted-foreground">{currentPage + 1} / {pageCount}</span>
          <button className="toolbar-btn" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
        </div>
      )}
      <div key={currentPage} className="flex-1 overflow-y-auto divide-y divide-border">
        {importing ? (
          <div role="status" className="p-6 text-center text-muted-foreground">Importing calendar…</div>
        ) : loading ? (
          <div className="p-6 text-center text-muted-foreground">Loading calendar...</div>
        ) : filteredEvents.length === 0 ? (
          <div className="p-6 text-center text-muted-foreground space-y-1.5">
            <AlertCircle size={20} className="mx-auto text-muted-foreground opacity-50" />
            <div>No events found for {selectedDate || 'selection'}</div>
            <div className="text-[10px] opacity-75">
              Click &quot;All&quot; above or pick another date with colored impact dots on the Wayback Calendar.
            </div>
            {dateScope !== 'all' && (
              <button
                onClick={() => setDateScope('all')}
                className="mt-2 text-primary hover:underline text-[10px] font-semibold"
              >
                View all upcoming releases
              </button>
            )}
          </div>
        ) : (
          visibleEvents.map((event) => {
            const status = currentReplayTime > 0 ? getReplayEventStatus(event.time, currentReplayTime) : 'passed';
            const isHigh = event.impact === 'high';
            const isMed = event.impact === 'medium';

            return (
              <div
                key={event.id}
                className={`p-2.5 transition-colors group hover:bg-muted/30 ${
                  status === 'active'
                    ? 'bg-primary/10 border-l-2 border-primary'
                    : status === 'upcoming'
                    ? 'bg-card'
                    : 'opacity-75'
                }`}
              >
                {/* Top line: Date/Time + Currency + Impact */}
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-[9px] font-mono font-bold px-1 py-0.2 rounded ${
                        event.currency === 'USD'
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : event.currency === 'EUR'
                          ? 'bg-blue-500/20 text-blue-400'
                          : 'bg-secondary text-primary'
                      }`}
                    >
                      {event.currency}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">
                      {formatBarTime(event.time, tzOffset)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        isHigh ? 'bg-red-500' : isMed ? 'bg-amber-500' : 'bg-yellow-400'
                      }`}
                      title={`${event.impact.toUpperCase()} Impact`}
                    />
                    {status === 'active' && (
                      <span className="text-[9px] font-mono font-bold px-1 rounded bg-primary text-primary-foreground animate-pulse">
                        LIVE
                      </span>
                    )}
                    {status === 'upcoming' && (
                      <span className="text-[9px] font-mono text-primary flex items-center gap-0.5">
                        <Clock size={9} />
                      </span>
                    )}
                  </div>
                </div>

                {/* Event Title */}
                <div className="font-semibold text-foreground text-xs leading-snug">
                  {event.title}
                </div>

                {/* Actual vs Forecast vs Previous */}
                {(event.actual || event.forecast || event.previous) && (
                  <div className="mt-1.5 grid grid-cols-3 gap-1 text-[10px] font-mono p-1 rounded bg-secondary/40 border border-border/50">
                    <div>
                      <span className="text-muted-foreground block text-[8px] uppercase">Act</span>
                      <span className="font-semibold text-foreground">{event.actual || '—'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[8px] uppercase">Fcst</span>
                      <span className="text-foreground/80">{event.forecast || '—'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block text-[8px] uppercase">Prev</span>
                      <span className="text-muted-foreground">{event.previous || '—'}</span>
                    </div>
                  </div>
                )}

                {/* Direct Jump to event bar */}
                {onJumpToTime && (
                  <div className="mt-1.5 flex justify-end">
                    <button
                      onClick={() => onJumpToTime(event.time)}
                      className="text-[10px] text-primary hover:underline flex items-center gap-1 font-semibold cursor-pointer opacity-75 group-hover:opacity-100 transition-opacity"
                      title="Seek chart directly to this event's candle"
                    >
                      <Compass size={11} />
                      <span>Jump Chart Here</span>
                      <ArrowRight size={10} />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
