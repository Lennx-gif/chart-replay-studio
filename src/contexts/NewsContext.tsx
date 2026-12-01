import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { NewsEventRecord, NewsImpact } from '@/lib/db';
import { clearNewsEvents, listNewsEvents, saveNewsEvents } from '@/lib/store';
import { parseNewsFile } from '@/lib/newsParser';
import { SAMPLE_NEWS_EVENTS } from '@/lib/sampleNews';

export type NewsDateScope = 'day' | 'week' | 'all';

interface NewsContextValue {
  events: NewsEventRecord[];
  loaded: boolean;
  importing: boolean;
  /** Pre-indexed map by uppercase currency code */
  eventsByCurrency: Map<string, NewsEventRecord[]>;
  /** Fast O(1) lookup by YYYY-MM-DD in the given tzOffset (cached per tzOffset) */
  getEventsByDate: (tzOffset: number) => Map<string, NewsEventRecord[]>;
  /** Filter events in memory (<5ms) */
  filterEvents: (params: {
    tzOffset: number;
    selectedCurrency: string;
    targetCurrencies: string[];
    selectedImpact: NewsImpact | 'ALL';
    selectedDate: string | null;
    dateScope: NewsDateScope;
  }) => NewsEventRecord[];
  /** Persistent UI filter state across tab/view switches */
  selectedCurrency: string;
  setSelectedCurrency: (currency: string) => void;
  selectedImpact: NewsImpact | 'ALL';
  setSelectedImpact: (impact: NewsImpact | 'ALL') => void;
  selectedDate: string | null;
  setSelectedDate: (date: string | null) => void;
  dateScope: NewsDateScope;
  setDateScope: (scope: NewsDateScope) => void;
  showCalendar: boolean;
  setShowCalendar: React.Dispatch<React.SetStateAction<boolean>>;
  importNewsFile: (file: File) => Promise<number>;
  resetToSampleNews: () => Promise<void>;
  refreshNews: () => Promise<void>;
}

const NewsContext = createContext<NewsContextValue | null>(null);

/** Fast integer UTC day formatting without allocating Date/toISOString strings per event repeatedly */
export function unixToYmd(unixSeconds: number, tzOffsetHours: number): string {
  const shiftedMs = (unixSeconds + tzOffsetHours * 3600) * 1000;
  const d = new Date(shiftedMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return `${y}-${m < 10 ? '0' : ''}${m}-${day < 10 ? '0' : ''}${day}`;
}

export function NewsProvider({ children }: { children: React.ReactNode }) {
  const [events, setEvents] = useState<NewsEventRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [importing, setImporting] = useState(false);

  // Persistent filter preferences across tab switches
  const [selectedCurrency, setSelectedCurrency] = useState<string>('AUTO');
  const [selectedImpact, setSelectedImpact] = useState<NewsImpact | 'ALL'>('ALL');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [dateScope, setDateScope] = useState<NewsDateScope>('day');
  const [showCalendar, setShowCalendar] = useState<boolean>(true);

  // Cache date-indexed maps per (events ref, tzOffset)
  const dateIndexCacheRef = useRef<{
    eventsRef: NewsEventRecord[];
    byTz: Map<number, Map<string, NewsEventRecord[]>>;
  }>({ eventsRef: [], byTz: new Map() });

  const refreshNews = useCallback(async () => {
    try {
      const all = await listNewsEvents();
      const sorted = [...all].sort((a, b) => a.time - b.time);
      setEvents(sorted);
    } catch {
      const sorted = [...SAMPLE_NEWS_EVENTS].sort((a, b) => a.time - b.time);
      setEvents(sorted);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshNews();
  }, [refreshNews]);

  const eventsByCurrency = useMemo(() => {
    const map = new Map<string, NewsEventRecord[]>();
    for (const ev of events) {
      const key = (ev.currency || 'ALL').toUpperCase();
      let bucket = map.get(key);
      if (!bucket) {
        bucket = [];
        map.set(key, bucket);
      }
      bucket.push(ev);
    }
    return map;
  }, [events]);

  const getEventsByDate = useCallback(
    (tzOffset: number): Map<string, NewsEventRecord[]> => {
      if (dateIndexCacheRef.current.eventsRef !== events) {
        dateIndexCacheRef.current = { eventsRef: events, byTz: new Map() };
      }
      const cached = dateIndexCacheRef.current.byTz.get(tzOffset);
      if (cached) return cached;

      const map = new Map<string, NewsEventRecord[]>();
      for (const ev of events) {
        const ymd = unixToYmd(ev.time, tzOffset);
        let bucket = map.get(ymd);
        if (!bucket) {
          bucket = [];
          map.set(ymd, bucket);
        }
        bucket.push(ev);
      }
      dateIndexCacheRef.current.byTz.set(tzOffset, map);
      return map;
    },
    [events],
  );

  const filterEvents = useCallback(
    ({
      tzOffset,
      selectedCurrency: cur,
      targetCurrencies,
      selectedImpact: impact,
      selectedDate: dateStr,
      dateScope: scope,
    }: {
      tzOffset: number;
      selectedCurrency: string;
      targetCurrencies: string[];
      selectedImpact: NewsImpact | 'ALL';
      selectedDate: string | null;
      dateScope: NewsDateScope;
    }): NewsEventRecord[] => {
      let candidates: NewsEventRecord[];

      if ((scope === 'day' || scope === 'week') && dateStr) {
        // Date index means a day or week query only touches events in the selected window.
        const index = getEventsByDate(tzOffset);
        if (scope === 'day') {
          candidates = index.get(dateStr) ?? [];
        } else {
          const [year, month, day] = dateStr.split('-').map(Number);
          const selectedDay = Date.UTC(year, month - 1, day) / 1000;
          const weekday = new Date(selectedDay * 1000).getUTCDay();
          const monday = selectedDay - ((weekday + 6) % 7) * 86400;
          candidates = [];
          for (let offset = 0; offset < 7; offset++) {
            const key = unixToYmd(monday + offset * 86400, 0);
            const bucket = index.get(key);
            if (bucket) candidates.push(...bucket);
          }
        }
      } else if (cur !== 'ALL') {
        // Gather from currency index directly
        const seen = new Set<string>();
        const merged: NewsEventRecord[] = [];
        for (const c of [...targetCurrencies, 'ALL']) {
          const list = eventsByCurrency.get(c.toUpperCase());
          if (list) {
            for (const ev of list) {
              if (!seen.has(ev.id)) {
                seen.add(ev.id);
                merged.push(ev);
              }
            }
          }
        }
        merged.sort((a, b) => a.time - b.time);
        candidates = merged;
      } else {
        candidates = events;
      }

      return candidates.filter((e) => {
        if (cur !== 'ALL') {
          const c = (e.currency || '').toUpperCase();
          if (c !== 'ALL' && !targetCurrencies.includes(c)) {
            return false;
          }
        }
        if (impact !== 'ALL' && e.impact !== impact) {
          return false;
        }
        return true;
      });
    },
    [events, eventsByCurrency, getEventsByDate],
  );

  const importNewsFile = useCallback(
    async (file: File): Promise<number> => {
      setImporting(true);
      try {
        const parsed = await parseNewsFile(file);
        if (parsed.length === 0) return 0;
        await saveNewsEvents(parsed);
        setSelectedCurrency('ALL');
        setSelectedImpact('ALL');
        setDateScope('all');
        await refreshNews();
        return parsed.length;
      } finally {
        setImporting(false);
      }
    },
    [refreshNews],
  );

  const resetToSampleNews = useCallback(async () => {
    await clearNewsEvents();
    await saveNewsEvents(SAMPLE_NEWS_EVENTS);
    await refreshNews();
  }, [refreshNews]);

  const value = useMemo<NewsContextValue>(
    () => ({
      events,
      loaded,
      importing,
      eventsByCurrency,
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
      refreshNews,
    }),
    [
      events,
      loaded,
      importing,
      eventsByCurrency,
      getEventsByDate,
      filterEvents,
      selectedCurrency,
      selectedImpact,
      selectedDate,
      dateScope,
      showCalendar,
      importNewsFile,
      resetToSampleNews,
      refreshNews,
    ],
  );

  return <NewsContext.Provider value={value}>{children}</NewsContext.Provider>;
}

export function useNews(): NewsContextValue {
  const ctx = useContext(NewsContext);
  if (!ctx) {
    throw new Error('useNews must be used inside NewsProvider');
  }
  return ctx;
}
