import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  KotTemplateRow,
  Product,
  TableOrderItemRow,
  TableOrderRow,
  TableRow,
} from '../../../shared/types';
import { formatMoney } from '../utils/currency';
import { Modal } from '../components/Modal';
import { KeyboardInput } from '../components/KeyboardInput';
import { useListKeyboard } from '../hooks/useListKeyboard';
import { useKeyboardScope } from '../hooks/useKeyboardScope';

type Notice = { kind: 'ok' | 'warn' | 'error'; text: string };

interface TableForm {
  name: string;
  zone: string;
  capacity: number;
}

interface ItemForm {
  product_id: number;
  qty: number;
  price: number;
  unit: string;
  discount_percent: number;
  tax_percent: number;
  modifier_notes: string;
}

interface PayForm {
  mode: string;
  amount: number;
  tip: number;
}

const EMPTY_TABLE: TableForm = { name: '', zone: '', capacity: 4 };
const EMPTY_ITEM: ItemForm = {
  product_id: 0,
  qty: 1,
  price: 0,
  unit: '',
  discount_percent: 0,
  tax_percent: 0,
  modifier_notes: '',
};

/**
 * The Restaurant page (Phase J).
 *
 * The page only exists while the `restaurant` feature toggle is ON — the menu
 * hides it, the route guard refuses it and every service call refuses, so a
 * retail shop never sees it.
 */
export default function Restaurant() {
  const { t } = useTranslation();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [tables, setTables] = useState<TableRow[]>([]);
  const [orders, setOrders] = useState<TableOrderRow[]>([]);
  const [templates, setTemplates] = useState<KotTemplateRow[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<TableOrderRow | null>(null);
  const [orderItems, setOrderItems] = useState<TableOrderItemRow[]>([]);

  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [editingTable, setEditingTable] = useState<TableRow | null>(null);
  const [tableForm, setTableForm] = useState<TableForm>(EMPTY_TABLE);

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderForm, setOrderForm] = useState({ covers: 1, customer_name: '', customer_phone: '' });

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [itemForm, setItemForm] = useState<ItemForm>(EMPTY_ITEM);
  const [productSearch, setProductSearch] = useState('');

  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payForm, setPayForm] = useState<PayForm>({ mode: 'cash', amount: 0, tip: 0 });

  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [splitTableId, setSplitTableId] = useState<number | null>(null);
  const [splitItemIds, setSplitItemIds] = useState<number[]>([]);

  const tableKeys = useListKeyboard({ count: tables.length });
  const orderKeys = useListKeyboard({ count: orders.length });

  function notify(kind: Notice['kind'], text: string) {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice(null), 4000);
  }

  function errText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  // ── Loading ──────────────────────────────────────────────────────────────
  async function loadAll() {
    try {
      const [tbls, ords, tmpl] = await Promise.all([
        window.api.restaurant.tables(),
        window.api.restaurant.orders(),
        window.api.restaurant.kotTemplates(),
      ]);
      setTables(tbls);
      setOrders(ords);
      setTemplates(tmpl);
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function loadProducts() {
    try {
      const list = await window.api.inventory.list();
      setProducts(list);
    } catch {
      setProducts([]);
    }
  }

  useEffect(() => {
    loadAll();
    loadProducts();
  }, []);

  // The open order of the selected table.
  useEffect(() => {
    if (!selectedTableId) {
      setActiveOrder(null);
      setOrderItems([]);
      return;
    }
    const open = orders.find((o) => o.table_id === selectedTableId && (o.status === 'open' || o.status === 'held'));
    setActiveOrder(open ?? null);
    if (open) {
      window.api.restaurant
        .getOrderItems(open.id)
        .then(setOrderItems)
        .catch(() => setOrderItems([]));
    } else {
      setOrderItems([]);
    }
  }, [selectedTableId, orders]);

  // ── Tables ───────────────────────────────────────────────────────────────
  function openTableModal(table: TableRow | null) {
    setEditingTable(table);
    setTableForm(table ? { name: table.name, zone: table.zone ?? '', capacity: table.capacity } : EMPTY_TABLE);
    setTableModalOpen(true);
  }

  async function saveTable() {
    try {
      const res = editingTable
        ? await window.api.restaurant.updateTable(editingTable.id, tableForm)
        : await window.api.restaurant.createTable(tableForm);
      if (!res.ok) {
        notify('error', res.message || t('restaurant.table.saveFailed'));
        return;
      }
      setTableModalOpen(false);
      notify('ok', t('restaurant.table.saved'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function removeTable(table: TableRow) {
    try {
      const res = await window.api.restaurant.deleteTable(table.id);
      if (!res.ok) {
        notify('error', res.message || t('restaurant.table.deleteFailed'));
        return;
      }
      if (selectedTableId === table.id) setSelectedTableId(null);
      notify('ok', t('restaurant.table.deleted'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  /** The floor status of a table (the one the owner sets by hand: clean / dirty). */
  async function setTableStatus(table: TableRow, status: 'free' | 'dirty') {
    try {
      const res = await window.api.restaurant.updateTable(table.id, { status });
      if (!res.ok) {
        notify('error', res.message || t('restaurant.table.saveFailed'));
        return;
      }
      notify('ok', t('restaurant.table.saved'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  // ── Orders ───────────────────────────────────────────────────────────────
  async function startOrder(table: TableRow) {
    setSelectedTableId(table.id);
    setOrderForm({ covers: 1, customer_name: '', customer_phone: '' });
    setOrderModalOpen(true);
  }

  async function createOrder() {
    if (!selectedTableId) return;
    try {
      const res = await window.api.restaurant.createOrder({
        table_id: selectedTableId,
        covers: orderForm.covers,
        customer_name: orderForm.customer_name,
        customer_phone: orderForm.customer_phone,
      });
      if (!res.ok) {
        notify('error', res.message || t('restaurant.order.createFailed'));
        return;
      }
      setOrderModalOpen(false);
      notify('ok', t('restaurant.order.created'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const list = q
      ? products.filter((p) => p.name.toLowerCase().includes(q) || (p.sku ?? '').toLowerCase().includes(q))
      : products;
    return list.slice(0, 40);
  }, [products, productSearch]);

  function pickProduct(product: Product) {
    setItemForm({
      ...EMPTY_ITEM,
      product_id: product.id,
      price: Number(product.sale_price ?? 0),
      unit: product.unit_symbol ?? product.unit_name ?? '',
      tax_percent: Number(product.tax_rate ?? 0),
    });
  }

  async function addItem() {
    if (!activeOrder) return;
    try {
      const res = await window.api.restaurant.addOrderItem(activeOrder.id, {
        product_id: itemForm.product_id,
        qty: itemForm.qty,
        price: itemForm.price,
        unit: itemForm.unit,
        discount_percent: itemForm.discount_percent,
        tax_percent: itemForm.tax_percent,
        modifier_notes: itemForm.modifier_notes,
      });
      if (!res.ok) {
        notify('error', res.message || t('restaurant.item.addFailed'));
        return;
      }
      setItemModalOpen(false);
      setItemForm(EMPTY_ITEM);
      setProductSearch('');
      notify('ok', t('restaurant.item.added'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function setOrderStatus(status: 'open' | 'held' | 'cancelled') {
    if (!activeOrder) return;
    try {
      const res = await window.api.restaurant.updateOrderStatus(activeOrder.id, status);
      if (!res.ok) {
        notify('error', res.message || t('restaurant.order.statusFailed'));
        return;
      }
      notify('ok', t('restaurant.order.statusOk'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function printKot() {
    if (!activeOrder) return;
    try {
      const res = await window.api.restaurant.printKot(activeOrder.id);
      if (!res.ok) {
        notify('error', res.message || t('restaurant.kot.failed'));
        return;
      }
      notify('ok', t('restaurant.kot.printed'));
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function splitOrder() {
    if (!activeOrder || !splitTableId || splitItemIds.length === 0) return;
    try {
      const res = await window.api.restaurant.splitOrder(
        activeOrder.id,
        splitItemIds.map((id) => ({ item_id: id, new_table_id: splitTableId }))
      );
      if (!res.ok) {
        notify('error', res.message || t('restaurant.order.splitFailed'));
        return;
      }
      setSplitModalOpen(false);
      setSplitItemIds([]);
      setSplitTableId(null);
      notify('ok', t('restaurant.order.splitOk'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function mergeOrder(otherOrderId: number) {
    if (!activeOrder) return;
    try {
      const res = await window.api.restaurant.mergeOrders(otherOrderId, activeOrder.id);
      if (!res.ok) {
        notify('error', res.message || t('restaurant.order.mergeFailed'));
        return;
      }
      notify('ok', t('restaurant.order.mergeOk'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  async function payOrder() {
    if (!activeOrder) return;
    const due = Number(activeOrder.total_amount ?? 0) + Number(payForm.tip ?? 0);
    try {
      const res = await window.api.restaurant.payOrder(activeOrder.id, [
        { mode: payForm.mode, amount: due, tip_amount: payForm.tip },
      ]);
      if (!res.ok) {
        notify('error', res.message || t('restaurant.order.payFailed'));
        return;
      }
      setPayModalOpen(false);
      setPayForm({ mode: 'cash', amount: 0, tip: 0 });
      notify('ok', t('restaurant.order.paid'));
      loadAll();
    } catch (e) {
      notify('error', errText(e));
    }
  }

  // ── Keyboard ─────────────────────────────────────────────────────────────
  useKeyboardScope({
    kind: 'page',
    label: t('restaurant.title'),
    actions: {
      new_record: (e: KeyboardEvent) => {
        e.preventDefault();
        openTableModal(null);
      },
    },
    shortcuts: [{ keys: 'Ctrl+N', label: t('restaurant.table.add') }],
  });

  // ── Render helpers ───────────────────────────────────────────────────────
  const fmt = (n: number) => formatMoney(Number(n ?? 0));

  const tableStatusClass = (s: TableRow['status']) =>
    s === 'free' ? 'restaurant-table-free' :
    s === 'occupied' ? 'restaurant-table-occupied' :
    s === 'reserved' ? 'restaurant-table-reserved' :
    'restaurant-table-dirty';

  const orderStatusBadge = (s: TableOrderRow['status']) =>
    s === 'open' ? <span className="badge badge-ok">{t('restaurant.order.status.open')}</span> :
    s === 'held' ? <span className="badge badge-warn">{t('restaurant.order.status.held')}</span> :
    s === 'paid' ? <span className="badge badge-info">{t('restaurant.order.status.paid')}</span> :
    <span className="badge badge-danger">{t('restaurant.order.status.cancelled')}</span>;

  const selectedTable = tables.find((x) => x.id === selectedTableId) ?? null;
  const mergeCandidates = orders.filter((o) => o.status === 'open' && o.id !== activeOrder?.id);
  const dueNow = Number(activeOrder?.total_amount ?? 0);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('restaurant.title')}</h1>
        <span className="muted">{t('restaurant.hint')}</span>
      </div>

      {notice && (
        <div className={`notice notice-${notice.kind}`} onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}

      <div className="restaurant-layout">
        {/* ── The floor plan ── */}
        <div className="panel restaurant-floor">
          <div className="panel-head">
            <span className="panel-title">{t('restaurant.floor.title')}</span>
            <button className="btn btn-primary btn-sm" onClick={() => openTableModal(null)}>
              {t('restaurant.table.add')}
            </button>
          </div>

          {tables.length === 0 ? (
            <p className="muted pad">{t('restaurant.table.none')}</p>
          ) : (
            <div className="restaurant-grid" {...tableKeys.getContainerProps()}>
              {tables.map((table, i) => (
                <div
                  key={table.id}
                  {...tableKeys.getRowProps(i)}
                  className={`restaurant-table ${tableStatusClass(table.status)} ${selectedTableId === table.id ? 'selected' : ''}`}
                  onClick={() => setSelectedTableId(table.id)}
                >
                  <div className="restaurant-table-name">{table.name}</div>
                  <div className="restaurant-table-meta">
                    {table.zone ? `${table.zone} · ` : ''}
                    {t(`restaurant.table.status.${table.status}`)}
                  </div>
                  <div className="restaurant-table-capacity">{t('restaurant.table.covers')} {table.capacity}</div>
                  <button
                    className="btn btn-sm restaurant-table-edit"
                    onClick={(e) => {
                      e.stopPropagation();
                      openTableModal(table);
                    }}
                  >
                    {t('restaurant.table.edit')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── The selected table ── */}
        <div className="panel restaurant-order">
          {!selectedTable ? (
            <p className="muted pad">{t('restaurant.floor.pick')}</p>
          ) : (
            <>
              <div className="panel-head">
                <span className="panel-title">
                  {selectedTable.name}
                  {activeOrder ? ` — ${t(`restaurant.order.status.${activeOrder.status}`)}` : ''}
                </span>
                <div className="restaurant-order-actions">
                  {activeOrder ? (
                    <>
                      <button className="btn btn-sm" onClick={() => setItemModalOpen(true)}>{t('restaurant.item.add')}</button>
                      <button className="btn btn-sm" onClick={printKot}>{t('restaurant.kot.print')}</button>
                      {activeOrder.status === 'open' && (
                        <>
                          <button className="btn btn-sm" onClick={() => setOrderStatus('held')}>{t('restaurant.order.hold')}</button>
                          <button className="btn btn-sm" onClick={() => setSplitModalOpen(true)}>{t('restaurant.order.split')}</button>
                          <button
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              setPayForm({ mode: 'cash', amount: dueNow, tip: 0 });
                              setPayModalOpen(true);
                            }}
                          >
                            {t('restaurant.order.pay')}
                          </button>
                          <button className="btn btn-sm btn-danger" onClick={() => setOrderStatus('cancelled')}>
                            {t('restaurant.order.cancel')}
                          </button>
                        </>
                      )}
                      {activeOrder.status === 'held' && (
                        <button className="btn btn-sm btn-primary" onClick={() => setOrderStatus('open')}>
                          {t('restaurant.order.resume')}
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {selectedTable.status !== 'free' && (
                        <button
                          className="btn btn-sm"
                          onClick={() => setTableStatus(selectedTable, 'free')}
                        >
                          {t('restaurant.table.markClean')}
                        </button>
                      )}
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => startOrder(selectedTable)}
                        disabled={selectedTable.status !== 'free'}
                      >
                        {t('restaurant.order.start')}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {activeOrder && (
                <>
                  {activeOrder.customer_name && (
                    <p className="muted small">
                      {t('restaurant.order.guest')}: {activeOrder.customer_name}
                      {activeOrder.customer_phone ? ` · ${activeOrder.customer_phone}` : ''}
                      {' · '}
                      {t('restaurant.table.covers')} {activeOrder.covers}
                    </p>
                  )}

                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>{t('restaurant.item.item')}</th>
                          <th>{t('restaurant.item.qty')}</th>
                          <th>{t('restaurant.item.price')}</th>
                          <th>{t('restaurant.item.discount')}</th>
                          <th>{t('restaurant.item.tax')}</th>
                          <th>{t('restaurant.item.amount')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderItems.length === 0 ? (
                          <tr><td colSpan={6} className="muted center pad">{t('restaurant.item.none')}</td></tr>
                        ) : (
                          orderItems.map((item) => (
                            <tr key={item.id}>
                              <td>
                                {item.product_name}
                                {item.unit ? ` (${item.unit})` : ''}
                                {item.modifier_notes ? (
                                  <div className="muted small">* {item.modifier_notes}</div>
                                ) : null}
                              </td>
                              <td>{item.qty}</td>
                              <td>{fmt(item.price)}</td>
                              <td>{item.discount_percent}%</td>
                              <td>{item.tax_percent}%</td>
                              <td>
                                {fmt(
                                  item.price * item.qty -
                                    item.discount_amount +
                                    // An INCLUSIVE tax is already inside the price —
                                    // adding it here would show the guest too much.
                                    (item.tax_inclusive ? 0 : item.tax_amount)
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="restaurant-totals">
                    <div><span>{t('restaurant.order.subtotal')}</span><span>{fmt(activeOrder.subtotal)}</span></div>
                    <div><span>{t('restaurant.order.discount')}</span><span>{fmt(activeOrder.discount_amount)}</span></div>
                    <div><span>{t('restaurant.order.tax')}</span><span>{fmt(activeOrder.tax_amount)}</span></div>
                    <div><span>{t('restaurant.order.serviceCharge')}</span><span>{fmt(activeOrder.service_charge_amount)}</span></div>
                    {activeOrder.tip_amount > 0 && (
                      <div><span>{t('restaurant.order.tip')}</span><span>{fmt(activeOrder.tip_amount)}</span></div>
                    )}
                    <div className="restaurant-total"><span>{t('restaurant.order.total')}</span><span>{fmt(activeOrder.total_amount)}</span></div>
                  </div>

                  {mergeCandidates.length > 0 && activeOrder.status === 'open' && (
                    <div className="restaurant-merge">
                      <span className="muted small">{t('restaurant.order.mergeWith')}</span>
                      <select
                        value=""
                        onChange={(e) => {
                          const id = Number(e.target.value);
                          if (id) mergeOrder(id);
                        }}
                      >
                        <option value="">{t('restaurant.order.pickOrder')}</option>
                        {mergeCandidates.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.table_name ?? `#${o.table_id}`} — {fmt(o.total_amount)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── The recent orders ── */}
      <div className="panel">
        <div className="panel-head">
          <span className="panel-title">{t('restaurant.orders.title')}</span>
        </div>
        <div className="table-wrap" {...orderKeys.getContainerProps()}>
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>{t('restaurant.orders.table')}</th>
                <th>{t('restaurant.orders.status')}</th>
                <th>{t('restaurant.orders.guest')}</th>
                <th>{t('restaurant.orders.covers')}</th>
                <th>{t('restaurant.orders.total')}</th>
                <th>{t('restaurant.orders.time')}</th>
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 ? (
                <tr><td colSpan={7} className="muted center pad">{t('restaurant.orders.none')}</td></tr>
              ) : (
                orders.map((o, i) => (
                  <tr key={o.id} {...orderKeys.getRowProps(i)} onClick={() => setSelectedTableId(o.table_id)}>
                    <td>{o.id}</td>
                    <td>{o.table_name ?? `#${o.table_id}`}</td>
                    <td>{orderStatusBadge(o.status)}</td>
                    <td>{o.customer_name ?? '—'}</td>
                    <td>{o.covers}</td>
                    <td>{fmt(o.total_amount)}</td>
                    <td>{o.created_at}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Table modal ── */}
      {tableModalOpen && (
      <Modal
        title={editingTable ? t('restaurant.table.edit') : t('restaurant.table.add')}
        onClose={() => setTableModalOpen(false)}
        onSubmit={saveTable}
      >
        <div className="form-grid">
          <label className="field">
            <span>{t('restaurant.table.name')}</span>
            <input
              value={tableForm.name}
              onChange={(e) => setTableForm({ ...tableForm, name: e.target.value })}
              autoFocus
            />
          </label>
          <label className="field">
            <span>{t('restaurant.table.zone')}</span>
            <input
              value={tableForm.zone}
              onChange={(e) => setTableForm({ ...tableForm, zone: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.table.capacity')}</span>
            <KeyboardInput
              decimals={false}
              value={tableForm.capacity}
              onChange={(e) => setTableForm({ ...tableForm, capacity: Number(e.target.value) || 0 })}
            />
          </label>
        </div>
        {editingTable && (
          <button className="btn btn-danger btn-sm" onClick={() => removeTable(editingTable)}>
            {t('restaurant.table.delete')}
          </button>
        )}
      </Modal>
      )}

      {/* ── New order modal ── */}
      {orderModalOpen && (
      <Modal
        title={t('restaurant.order.start')}
        onClose={() => setOrderModalOpen(false)}
        onSubmit={createOrder}
      >
        <div className="form-grid">
          <label className="field">
            <span>{t('restaurant.table.covers')}</span>
            <KeyboardInput
              decimals={false}
              value={orderForm.covers}
              onChange={(e) => setOrderForm({ ...orderForm, covers: Number(e.target.value) || 1 })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.order.guest')}</span>
            <input
              value={orderForm.customer_name}
              onChange={(e) => setOrderForm({ ...orderForm, customer_name: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.order.phone')}</span>
            <input
              value={orderForm.customer_phone}
              onChange={(e) => setOrderForm({ ...orderForm, customer_phone: e.target.value })}
            />
          </label>
        </div>
      </Modal>
      )}

      {/* ── Add item modal ── */}
      {itemModalOpen && (
      <Modal
        title={t('restaurant.item.add')}
        onClose={() => setItemModalOpen(false)}
        onSubmit={addItem}
      >
        <label className="field">
          <span>{t('restaurant.item.search')}</span>
          <input
            value={productSearch}
            onChange={(e) => setProductSearch(e.target.value)}
            placeholder={t('restaurant.item.searchPlaceholder')}
          />
        </label>
        <div className="restaurant-product-list">
          {filteredProducts.map((p) => (
            <button
              key={p.id}
              className={`restaurant-product ${itemForm.product_id === p.id ? 'selected' : ''}`}
              onClick={() => pickProduct(p)}
            >
              <span>{p.name}</span>
              <span className="muted small">{fmt(p.sale_price)}</span>
            </button>
          ))}
        </div>
        <div className="form-grid">
          <label className="field">
            <span>{t('restaurant.item.qty')}</span>
            <KeyboardInput
              decimals={true}
              value={itemForm.qty}
              onChange={(e) => setItemForm({ ...itemForm, qty: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.item.price')}</span>
            <KeyboardInput
              decimals={true}
              value={itemForm.price}
              onChange={(e) => setItemForm({ ...itemForm, price: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.item.discount')}</span>
            <KeyboardInput
              decimals={true}
              value={itemForm.discount_percent}
              onChange={(e) => setItemForm({ ...itemForm, discount_percent: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.item.tax')}</span>
            <KeyboardInput
              decimals={true}
              value={itemForm.tax_percent}
              onChange={(e) => setItemForm({ ...itemForm, tax_percent: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="field">
            <span>{t('restaurant.item.modifier')}</span>
            <input
              value={itemForm.modifier_notes}
              onChange={(e) => setItemForm({ ...itemForm, modifier_notes: e.target.value })}
              placeholder={t('restaurant.item.modifierPlaceholder')}
            />
          </label>
        </div>
      </Modal>
      )}

      {/* ── Pay modal ── */}
      {payModalOpen && (
      <Modal
        title={t('restaurant.order.pay')}
        onClose={() => setPayModalOpen(false)}
        onSubmit={payOrder}
      >
        <div className="form-grid">
          <label className="field">
            <span>{t('restaurant.order.mode')}</span>
            <select value={payForm.mode} onChange={(e) => setPayForm({ ...payForm, mode: e.target.value })}>
              <option value="cash">{t('restaurant.mode.cash')}</option>
              <option value="card">{t('restaurant.mode.card')}</option>
              <option value="easypaisa">{t('restaurant.mode.easypaisa')}</option>
              <option value="jazzcash">{t('restaurant.mode.jazzcash')}</option>
            </select>
          </label>
          <label className="field">
            <span>{t('restaurant.order.tip')}</span>
            <KeyboardInput
              decimals={true}
              value={payForm.tip}
              onChange={(e) => setPayForm({ ...payForm, tip: Number(e.target.value) || 0 })}
            />
          </label>
        </div>
        <p className="muted">
          {t('restaurant.order.due')}: <strong>{fmt(dueNow + payForm.tip)}</strong>
        </p>
      </Modal>
      )}

      {/* ── Split modal ── */}
      {splitModalOpen && (
      <Modal
        title={t('restaurant.order.split')}
        onClose={() => setSplitModalOpen(false)}
        onSubmit={splitOrder}
      >
        <label className="field">
          <span>{t('restaurant.order.newTable')}</span>
          <select value={splitTableId ?? ''} onChange={(e) => setSplitTableId(Number(e.target.value) || null)}>
            <option value="">{t('restaurant.order.pickTable')}</option>
            {tables
              .filter((x) => x.status === 'free' && x.id !== selectedTableId)
              .map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
          </select>
        </label>
        <div className="restaurant-product-list">
          {orderItems.map((item) => (
            <label key={item.id} className="restaurant-product">
              <input
                type="checkbox"
                checked={splitItemIds.includes(item.id)}
                onChange={(e) =>
                  setSplitItemIds((ids) =>
                    e.target.checked ? [...ids, item.id] : ids.filter((x) => x !== item.id)
                  )
                }
              />
              <span>{item.product_name}</span>
              <span className="muted small">× {item.qty}</span>
            </label>
          ))}
        </div>
      </Modal>
      )}

      {/* ── KOT templates ── */}
      <div className="panel">
        <div className="panel-head">
          <span className="panel-title">{t('restaurant.kot.templates')}</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('restaurant.kot.name')}</th>
                <th>{t('restaurant.kot.printer')}</th>
                <th>{t('restaurant.kot.copies')}</th>
                <th>{t('restaurant.kot.header')}</th>
              </tr>
            </thead>
            <tbody>
              {templates.length === 0 ? (
                <tr><td colSpan={4} className="muted center pad">{t('restaurant.kot.none')}</td></tr>
              ) : (
                templates.map((tmpl) => (
                  <tr key={tmpl.id}>
                    <td>{tmpl.name}</td>
                    <td>{tmpl.printer_key ?? 'kitchen'}</td>
                    <td>{tmpl.copies}</td>
                    <td>{tmpl.header_text ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
