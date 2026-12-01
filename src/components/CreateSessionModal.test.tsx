import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateSessionModal } from './CreateSessionModal';
import { db } from '@/lib/db';
import { saveDataset } from '@/lib/store';
import { makeBars } from '@/test/helpers';

beforeEach(async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  await Promise.all([db.datasets.clear(), db.bars.clear(), db.sessions.clear()]);
});

describe('CreateSessionModal dataset switching', () => {
  it('updates dataset metadata, date range, and default name when switched', async () => {
    const short = await saveDataset('EURUSD', makeBars(8, 5, 1.1));
    const long = await saveDataset('BTCUSD', makeBars(16, 15, 60000));
    render(
      <CreateSessionModal
        open
        onClose={vi.fn()}
        dataset={short}
        datasets={[short, long]}
        onCreated={vi.fn()}
      />,
    );

    await screen.findByText(/Base TF:/);
    fireEvent.click(screen.getByRole('combobox', { name: 'Select dataset' }));
    fireEvent.click(await screen.findByRole('option', { name: /BTCUSD/ }));

    await waitFor(() => {
      expect(screen.getByText(/Base TF: 15m · 16 bars/)).toBeInTheDocument();
      expect(screen.getByDisplayValue(`BTCUSD · ${new Date(long.firstTime * 1000).toISOString().slice(0, 10)} Backtest`)).toBeInTheDocument();
    });
    expect(screen.getAllByText(new RegExp(`${new Date(long.firstTime * 1000).toISOString().slice(0, 10)} → ${new Date(long.lastTime * 1000).toISOString().slice(0, 10)}`))).toHaveLength(2);
  });
});
