import { useCallback, useEffect, useState } from 'react';
import { Modal } from './Modal';

interface Toggle {
  key: string;
  label: string;
  description: string;
  defaultOn: boolean;
}

const TOGGLES: Toggle[] = [
  { key: 'billing_show_discount_column', label: 'Discount column', description: 'Show the discount column on the cart.', defaultOn: true },
  { key: 'billing_show_tax_column', label: 'Tax column', description: 'Show the tax column on the cart.', defaultOn: true },
  { key: 'billing_show_unit_column', label: 'Unit column', description: 'Show the unit column on the cart.', defaultOn: true },
  { key: 'billing_show_stock_column', label: 'Stock column', description: 'Show the stock column on the cart.', defaultOn: true },
  { key: 'billing_show_price_column', label: 'Price column', description: 'Show the price column on the cart.', defaultOn: true },
  { key: 'billing_show_qty_column', label: 'Qty column', description: 'Show the qty column on the cart.', defaultOn: true },
];

interface Props {
  open: boolean;
  onClose: () => void;
}

export function SaleSettingsDrawer({ open, onClose }: Props) {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoaded(false);
    window.api.settings
      .getAll()
      .then((m) => {
        setSettings(m as Record<string, string>);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, [open]);

  const onToggle = useCallback(
    async (key: string, value: boolean) => {
      const next = value ? '1' : '0';
      setSettings((s) => ({ ...s, [key]: next }));
      try {
        await window.api.settings.set(key, next);
      } catch {
        /* the settings store is the truth — a failed write is reported by the service */
      }
    },
    []
  );

  const filtered = TOGGLES.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return t.label.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  });

  if (!open) return null;

  return (
    <Modal onClose={onClose} title="Sale settings" label="Sale settings">
      <div className="field" style={{ marginBottom: 12 }}>
        <input
          type="text"
          placeholder="Search a setting…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {!loaded && <p className="muted">Loading…</p>}
      {loaded && (
        <div className="form-grid">
          {filtered.map((t) => {
            const raw = settings[t.key];
            const on = raw === undefined ? t.defaultOn : raw !== '0' && raw !== 'false' && raw !== '';
            return (
              <label key={t.key} className="field span-2" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={(e) => onToggle(t.key, e.target.checked)}
                />
                <span>{t.label}</span>
                <span className="muted" style={{ fontSize: 12 }}>{t.description}</span>
              </label>
            );
          })}
        </div>
      )}
    </Modal>
  );
}