import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';
import { KeyboardInput } from './KeyboardInput';
import { formatMoney } from '../utils/currency';
import type { AreaCustomerRow, AreaRow, BulkCollectResult } from '../../../shared/types';

/**
 * The BULK COLLECTION dialog (Phase 6, M6.C).
 *
 * The collector picks an AREA, ONE payment mode for the whole round, and how
 * much to take from each customer (their whole balance, or a fixed amount —
 * which is capped at what they actually owe). The customers can be picked one
 * by one when the collector did not get money from everybody.
 *
 * The dialog holds NO ledger logic: it calls `payments:bulkIn`, and the main
 * process does the one transaction.
 */

const PAY_MODES = ['Cash', 'Bank', 'Card', 'Easypaisa', 'JazzCash'];

export interface BulkCollectModalProps {
  onClose: () => void;
  /** Called with the finished round. */
  onSaved: (result: BulkCollectResult) => void;
}

export function BulkCollectModal({ onClose, onSaved }: BulkCollectModalProps) {
  const [areas, setAreas] = useState<AreaRow[]>([]);
  const [areaId, setAreaId] = useState<number | ''>('');
  const [newArea, setNewArea] = useState('');
  const [customers, setCustomers] = useState<AreaCustomerRow[]>([]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState('Cash');
  const [full, setFull] = useState(true);
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAreas = useCallback(async () => {
    const list = await window.api.payments.areas();
    setAreas(list);
    return list;
  }, []);

  const loadCustomers = useCallback(async (id: number | '') => {
    const list = await window.api.payments.areaCustomers(id === '' ? null : id);
    setCustomers(list);
    // Everybody who owes something is picked by default.
    setPicked(new Set(list.filter((c) => c.balance > 0).map((c) => c.customer_id)));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const list = await loadAreas();
        if (list.length > 0) {
          setAreaId(list[0].id);
          await loadCustomers(list[0].id);
        } else {
          await loadCustomers('');
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [loadAreas, loadCustomers]);

  const onAreaChange = async (value: string) => {
    const id = value === '' ? '' : Number(value);
    setAreaId(id);
    await loadCustomers(id);
  };

  const createArea = async () => {
    const clean = newArea.trim();
    if (!clean) return;
    try {
      const area = await window.api.payments.areaCreate(clean);
      setNewArea('');
      await loadAreas();
      setAreaId(area.id);
      await loadCustomers(area.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const chosen = useMemo(
    () => customers.filter((c) => picked.has(c.customer_id) && c.balance > 0),
    [customers, picked]
  );

  const total = useMemo(() => {
    if (full) return chosen.reduce((s, c) => s + c.balance, 0);
    const each = Number(amount) || 0;
    return chosen.reduce((s, c) => s + Math.min(each, c.balance), 0);
  }, [chosen, full, amount]);

  const toggle = (id: number) => {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  async function submit() {
    if (busy) return;
    if (chosen.length === 0) {
      setError('Pick at least one customer who owes something.');
      return;
    }
    const each = full ? 'full' : Number(amount);
    if (each !== 'full' && (!Number.isFinite(each) || each <= 0)) {
      setError('Enter an amount greater than zero.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await window.api.payments.bulkIn({
        area_id: areaId === '' ? null : areaId,
        customer_ids: chosen.map((c) => c.customer_id),
        mode,
        amount: each,
        name: name.trim() || undefined,
        note: note.trim() || undefined,
      });
      onSaved(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Modal
      onClose={onClose}
      onSubmit={submit}
      title="Bulk collection"
      label="Collect"
      style={{ maxWidth: 720 }}
      actions={{ save: () => void submit() }}
      shortcuts={[
        { keys: 'Enter', label: 'Collect (last field)' },
        { keys: 'Esc', label: 'Close' },
      ]}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={busy} data-guide-id="bulk.form.save">
            {busy ? 'Collecting…' : `Collect ${formatMoney(total)}`}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label>
          Area
          <select
            value={areaId}
            onChange={(e) => void onAreaChange(e.target.value)}
            data-guide-id="bulk.form.area"
          >
            <option value="">All customers</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.customer_count})
              </option>
            ))}
          </select>
        </label>
        <label>
          New area
          <span style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              value={newArea}
              onChange={(e) => setNewArea(e.target.value)}
              placeholder="e.g. Model Town"
            />
            <button type="button" className="btn btn-sm" onClick={() => void createArea()} disabled={!newArea.trim()}>
              Add
            </button>
          </span>
        </label>
        <label>
          Payment mode (one for the whole round)
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            data-guide-id="bulk.form.mode"
          >
            {PAY_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label>
          Amount
          <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
              Full balance
            </label>
            {!full && (
              <KeyboardInput
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
              />
            )}
          </span>
        </label>
        <label>
          Round name (optional)
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Tuesday round"
            data-guide-id="bulk.form.name"
          />
        </label>
        <label>
          Note (optional)
          <input type="text" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>

      {error && <div className="notice error">{error}</div>}

      <div className="table-wrap" style={{ marginTop: 12, maxHeight: 280, overflowY: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr>
              <th></th>
              <th>Customer</th>
              <th>Phone</th>
              <th className="num">Outstanding</th>
              <th className="num">Collecting</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => {
              const each = full ? c.balance : Math.min(Number(amount) || 0, c.balance);
              return (
                <tr key={c.customer_id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={picked.has(c.customer_id)}
                      disabled={c.balance <= 0}
                      onChange={() => toggle(c.customer_id)}
                    />
                  </td>
                  <td>{c.name}</td>
                  <td>{c.phone ?? '—'}</td>
                  <td className="num">{formatMoney(c.balance)}</td>
                  <td className="num">{picked.has(c.customer_id) ? formatMoney(each) : '—'}</td>
                </tr>
              );
            })}
            {customers.length === 0 && (
              <tr>
                <td colSpan={5} className="muted center">
                  No customer in this area.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ marginTop: 8 }}>
        The round is saved under one name, so the owner can find it again. Every collection lowers
        the customer's balance and joins the cash drawer when the mode is cash.
      </p>
    </Modal>
  );
}
