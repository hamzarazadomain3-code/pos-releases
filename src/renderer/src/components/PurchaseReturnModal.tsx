import { useState } from 'react';
import { Modal } from './Modal';
import { KeyboardInput } from './KeyboardInput';
import { formatMoney } from '../utils/currency';
import type { PurchaseReturnDetail, ReturnablePurchaseLine } from '../../../shared/types';

/**
 * The PURCHASE RETURN dialog (Phase 6, M6.C).
 *
 * The owner picks how much of a received purchase line goes back to the
 * supplier, why, and how the refund was paid. The dialog holds NO ledger
 * logic — the service owns the rules (you can never return more than was
 * received, the stock comes off the shelf over the real FIFO engine, and the
 * supplier's payable drops by the returned amount).
 */

const REFUND_MODES = ['Cash', 'Bank', 'Cheque', 'Online'];

export interface PurchaseReturnModalProps {
  line: ReturnablePurchaseLine;
  onClose: () => void;
  /** Called with the finished return. */
  onSaved: (result: PurchaseReturnDetail) => void;
}

export function PurchaseReturnModal({ line, onClose, onSaved }: PurchaseReturnModalProps) {
  const [qty, setQty] = useState(String(line.returnable_qty));
  const [reason, setReason] = useState('');
  const [refundMode, setRefundMode] = useState('Cash');
  const [refundAmount, setRefundAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const qtyNum = Number(qty);
  const unitPrice = Number(line.unit_cost) || 0;
  const total = Number.isFinite(qtyNum) ? qtyNum * unitPrice : 0;
  const refundNum = refundAmount.trim() === '' ? 0 : Number(refundAmount);

  async function submit() {
    if (busy) return;
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError('Enter a quantity greater than zero.');
      return;
    }
    if (qtyNum > line.returnable_qty + 1e-9) {
      setError(`Only ${line.returnable_qty} of this line is still returnable.`);
      return;
    }
    if (!Number.isFinite(refundNum) || refundNum < 0) {
      setError('The refund cannot be negative.');
      return;
    }
    if (refundNum > total + 0.01) {
      setError('The refund cannot be more than the returned amount.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await window.api.purchaseReturns.create({
        supplier_id: line.supplier_id,
        purchase_order_id: line.purchase_order_id,
        lines: [{ purchase_item_id: line.purchase_item_id, qty: qtyNum }],
        reason: reason.trim() || undefined,
        refund_mode: refundNum > 0 ? refundMode : null,
        refund_amount: refundNum,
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
      title={`Return to supplier — ${line.product_name ?? 'Item'}`}
      label="Create return"
      style={{ maxWidth: 560 }}
      actions={{ save: () => void submit() }}
      shortcuts={[
        { keys: 'Enter', label: 'Create the return (last field)' },
        { keys: 'Esc', label: 'Close' },
      ]}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn-primary" onClick={submit} disabled={busy} data-guide-id="return.form.save">
            {busy ? 'Saving…' : `Return ${qtyNum > 0 ? qtyNum : 0}`}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label>
          Supplier
          <input type="text" value={line.supplier_name ?? ''} readOnly tabIndex={-1} />
        </label>
        <label>
          Purchase order
          <input
            type="text"
            value={line.po_reference_no || `#${line.purchase_order_id}`}
            readOnly
            tabIndex={-1}
          />
        </label>
        <label>
          Quantity to return
          <KeyboardInput
            type="number"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            autoFocus
            data-guide-id="return.form.qty"
          />
        </label>
        <label>
          Returnable
          <input type="text" value={`${line.returnable_qty} of ${line.received_qty}`} readOnly tabIndex={-1} />
        </label>
        <label>
          Reason
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. damaged in the shop"
            data-guide-id="return.form.reason"
          />
        </label>
        <label>
          Refund mode
          <select value={refundMode} onChange={(e) => setRefundMode(e.target.value)}>
            {REFUND_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label>
          Refund amount (optional)
          <KeyboardInput
            type="number"
            value={refundAmount}
            onChange={(e) => setRefundAmount(e.target.value)}
            placeholder="0.00"
            data-guide-id="return.form.refund"
          />
        </label>
        <label>
          Return value
          <input type="text" value={formatMoney(total)} readOnly tabIndex={-1} />
        </label>
      </div>

      {error && <div className="notice error">{error}</div>}
      <p className="muted" style={{ marginTop: 8 }}>
        The stock comes off the shelf over the real FIFO engine and the supplier&apos;s payable drops
        by {formatMoney(total)}. A cash refund joins the drawer.
      </p>
    </Modal>
  );
}
