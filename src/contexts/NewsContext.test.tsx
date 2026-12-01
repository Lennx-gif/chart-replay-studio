import 'fake-indexeddb/auto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { NewsProvider, useNews } from './NewsContext';
import { db, type NewsEventRecord } from '@/lib/db';
import { saveNewsEvents } from '@/lib/store';

const events: NewsEventRecord[] = [
  { id: 'usd-a', time: Date.UTC(2024, 0, 8, 9) / 1000, currency: 'USD', title: 'Payrolls', impact: 'high' },
  { id: 'eur-a', time: Date.UTC(2024, 0, 8, 11) / 1000, currency: 'EUR', title: 'Sentiment', impact: 'medium' },
  { id: 'usd-b', time: Date.UTC(2024, 0, 9, 9) / 1000, currency: 'USD', title: 'Inflation', impact: 'high' },
];

const wrapper = ({ children }: { children: React.ReactNode }) => <NewsProvider>{children}</NewsProvider>;

beforeEach(async () => {
  await db.newsEvents.clear();
  await saveNewsEvents(events);
});

describe('NewsContext', () => {
  it('loads once and serves cached date and currency filters', async () => {
    const { result } = renderHook(() => useNews(), { wrapper });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.events).toHaveLength(3);

    const dateIndex = result.current.getEventsByDate(0);
    expect(result.current.getEventsByDate(0)).toBe(dateIndex);
    expect(dateIndex.get('2024-01-08')).toHaveLength(2);
    expect(result.current.eventsByCurrency.get('USD')).toHaveLength(2);

    const started = performance.now();
    const filtered = result.current.filterEvents({
      tzOffset: 0,
      selectedCurrency: 'USD',
      targetCurrencies: ['USD'],
      selectedImpact: 'high',
      selectedDate: '2024-01-08',
      dateScope: 'day',
    });
    expect(performance.now() - started).toBeLessThan(5);
    expect(filtered.map((event) => event.id)).toEqual(['usd-a']);
    const weekly = result.current.filterEvents({
      tzOffset: 0,
      selectedCurrency: 'USD',
      targetCurrencies: ['USD'],
      selectedImpact: 'ALL',
      selectedDate: '2024-01-08',
      dateScope: 'week',
    });
    expect(weekly.map((event) => event.id)).toEqual(['usd-a', 'usd-b']);

    act(() => result.current.setSelectedCurrency('USD'));
    expect(result.current.selectedCurrency).toBe('USD');
  });
});
