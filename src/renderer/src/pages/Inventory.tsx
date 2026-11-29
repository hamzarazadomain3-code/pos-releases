import { useCallback, useEffect, useRef, useState } from 'react';
import bwipjs from 'bwip-js';
import { formatDateTimeAdmin } from '../utils/dateUtils';
import type { Category, ExpiringRow, LastPurchaseInfo, Product, ProductImportResult, ProductInput, ProductMasters, StockMovement, Unit } from '../../../shared/types';
import { DateRangePicker, SearchInput, MultiSelectDropdown, FilterBar, FilterRow } from '../components/filters';
import { useBarcodeScan } from '../hooks/useBarcodeScan';
import { Modal } from '../components/Modal';
import { ProductMastersModal } from '../components/ProductMastersModal';
import { KeyboardInput } from '../components/KeyboardInput';
import { ImageField } from '../components/ImageField';
import { DateInput } from '../components/DateInput';
import { useListKeyboard } from '../hooks/useListKeyboard';
import { useKeyboardScope } from '../hooks/useKeyboardScope';
import { downloadBytes } from '../utils/download';
import { toBase64Payload, fileBytesFromResult } from '../../../shared/binaryTransfer';

interface ProductBatch {
  id: number;
  product_id: number;
  batch_number: string;
  quantity: number;
  cost_price: number;
  expiry_date: string | null;
  received_date: string;
  created_at: string;
}

interface ProductUnit {
  id?: number;
  level: 0 | 1 | 2;
  name: string;
  quantity_in_base_units: number;
  barcode: string;
  price: string;
  is_base: boolean;
}

interface FormState {
  name: string;
  sku: string;
  barcode: string;
  category_id: string;
  unit_id: string;
  cost_price: string;
  sale_price: string;
  wholesale_price: string;
  shelf_location: string;
  stock_qty: string;
  low_stock_threshold: string;
  min_stock_level: string;
  reorder_qty: string;
  tax_rate: string;
  expiry_date: string;
  net_weight: string;
  is_loose: boolean;
  is_test: boolean;
  mfg_date: string;
  batch_no: string;
  image: string;
  units: ProductUnit[];
  company_id: string;
  sub_category_id: string;
  tax_group_id: string;
  group_id: string;
  group_qty: string;
}

const EMPTY_FORM: FormState = {
  name: '',
  sku: '',
  barcode: '',
  category_id: '',
  unit_id: '',
  cost_price: '',
  sale_price: '',
  wholesale_price: '',
  shelf_location: '',
  stock_qty: '',
  low_stock_threshold: '',
  min_stock_level: '',
  reorder_qty: '',
  tax_rate: '',
  expiry_date: '',
  net_weight: '',
  is_loose: false,
  is_test: false,
  mfg_date: '',
  batch_no: '',
  image: '',
  units: [
    { level: 0, name: 'Piece', quantity_in_base_units: 1, barcode: '', price: '', is_base: true },
  ],
  company_id: '',
  sub_category_id: '',
  tax_group_id: '',
  group_id: '',
  group_qty: '1',
};

function BarcodeCanvas({ text }: { text: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setVisible(true);
        });
      },
      { rootMargin: '100px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!ref.current || !text || !visible) return;
    try {
      bwipjs.toCanvas(ref.current, { bcid: 'ean13', text, scale: 1, height: 8, includetext: true, textxalign: 'center' });
    } catch {
      /* ignore: invalid or unsupported barcode text */
    }
  }, [text, visible]);

  return <canvas ref={ref} className="barcode-canvas" />;
}

export default function Inventory() {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: number; name: string }[]>([]);
  const [lowStockCount, setLowStockCount] = useState(0);
  const [search, setSearch] = useState('');
  // ── Staged search (Enter 1x select, 2x open Edit) + barcode scan ──
  const [searchStage, setSearchStage] = useState<'idle' | 'select'>('idle');
  const [searchSelIdx, setSearchSelIdx] = useState(-1);
  const [scanHighlight, setScanHighlight] = useState<number | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const [categoryId, setCategoryId] = useState<number | ''>('');
  const [stockStatus, setStockStatus] = useState<'in_stock' | 'low_stock' | 'out_of_stock' | 'negative_stock' | ''>('');
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [expiryFrom, setExpiryFrom] = useState('');
  const [expiryTo, setExpiryTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [masters, setMasters] = useState<ProductMasters>({
    companies: [],
    sub_categories: [],
    tax_groups: [],
    groups: [],
  });
  const [mastersOpen, setMastersOpen] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  /** The last purchase of the product being edited (read-only). */
  const [lastPurchase, setLastPurchase] = useState<LastPurchaseInfo | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [newCategory, setNewCategory] = useState('');

  const [stockModal, setStockModal] = useState<{ product: Product } | null>(null);
  const [stockQty, setStockQty] = useState('');
  const [stockReason, setStockReason] = useState('Stock in');

  const [movements, setMovements] = useState<{ product: Product; rows: StockMovement[] } | null>(null);
  const [batches, setBatches] = useState<{ product: Product; rows: ProductBatch[] } | null>(null);
  const [stockReceived, setStockReceived] = useState<{ product: Product; batch: ProductBatch }[] | null>(null);

  const [importResult, setImportResult] = useState<ProductImportResult | null>(null);

  const [expirySort, setExpirySort] = useState<'none' | 'expiry_asc' | 'expiry_desc'>('none');
  const [expiryDays, setExpiryDays] = useState(30);
  const [expiring, setExpiring] = useState<ExpiringRow[]>([]);

  const daysUntil = (d: string | null): number | null => {
    if (!d) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((new Date(d + 'T00:00:00').getTime() - today.getTime()) / 86400000);
  };

  const expiryClass = (d: string | null) => {
    const n = daysUntil(d);
    if (n === null) return '';
    return n < 0 ? 'row-expired' : n <= 7 ? 'row-expiring' : '';
  };

  const load = useCallback(async () => {
    const [prod, cats, unis, low, sups] = await Promise.all([
      window.api.inventory.list(
        search || undefined,
        false,
        categoryId || undefined,
        stockStatus || undefined,
        supplierId || undefined,
        expiryFrom || undefined,
        expiryTo || undefined
      ),
      window.api.inventory.categories(),
      window.api.inventory.units(),
      window.api.inventory.lowStock(),
      window.api.purchases.suppliers(),
    ]);
    setProducts(prod);
    setCategories(cats);
    setUnits(unis);
    setLowStockCount(low.length);
    setSuppliers(sups.map(s => ({ id: s.id, name: s.name })));
  }, [search, categoryId, stockStatus, supplierId, expiryFrom, expiryTo]);

  useEffect(() => {
    window.api.settings
      .getAll()
      .then((m) => {
        const n = Number(m.expiry_warning_days);
        if (Number.isFinite(n) && n > 0) setExpiryDays(Math.floor(n));
      })
      .catch(() => undefined);
    window.api.reports
      .expiringSoon()
      .then(setExpiring)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load().catch((e) => setNotice(e.message));
  }, [load]);

  const loadMasters = useCallback(async () => {
    try {
      setMasters(await window.api.productDimensions.masters());
    } catch {
      /* the masters are optional — the form still works without them */
    }
  }, []);

  useEffect(() => {
    void loadMasters();
  }, [loadMasters]);

  function openCreate(prefillBarcode = '') {
    setEditing(null);
    setLastPurchase(null);
    setForm(prefillBarcode ? { ...EMPTY_FORM, barcode: prefillBarcode } : EMPTY_FORM);
    setFormOpen(true);
  }

  async function openEdit(p: Product) {
    setEditing(p);
    // The last purchase of this product — a READ-ONLY block the owner can
    // trust (it comes from the purchases, never from a copy).
    setLastPurchase(null);
    window.api.purchases
      .lastPurchase(p.id)
      .then(setLastPurchase)
      .catch(() => undefined);
    // Load product units
    const productUnits = await window.api.inventory.getUnits(p.id);
    const groups = await window.api.productDimensions.groupsForProduct(p.id).catch(() => []);
    const units: ProductUnit[] = productUnits.map(u => ({
      id: u.id,
      level: u.level,
      name: u.name,
      quantity_in_base_units: u.quantity_in_base_units,
      barcode: u.barcode ?? '',
      price: u.price != null ? String(u.price) : '',
      is_base: !!u.is_base,
    }));
    setForm({
      name: p.name,
      sku: p.sku ?? '',
      barcode: p.barcode ?? '',
      category_id: p.category_id != null ? String(p.category_id) : '',
      unit_id: p.unit_id != null ? String(p.unit_id) : '',
      cost_price: p.cost_price != null ? String(p.cost_price) : '',
      sale_price: p.sale_price != null ? String(p.sale_price) : '',
      wholesale_price: p.wholesale_price != null ? String(p.wholesale_price) : '',
      shelf_location: p.shelf_location ?? '',
      stock_qty: '',
      low_stock_threshold: p.low_stock_threshold != null ? String(p.low_stock_threshold) : '',
      min_stock_level: p.min_stock_level != null ? String(p.min_stock_level) : '',
      reorder_qty: p.reorder_qty != null ? String(p.reorder_qty) : '',
      tax_rate: p.tax_rate != null ? String(p.tax_rate) : '',
      expiry_date: p.expiry_date ?? '',
      net_weight: p.net_weight ?? '',
      is_loose: !!p.is_loose,
      is_test: p.is_test === 1,
      mfg_date: p.mfg_date ?? '',
      batch_no: p.batch_no ?? '',
      image: p.image ?? '',
      units,
      company_id: p.company_id != null ? String(p.company_id) : '',
      sub_category_id: p.sub_category_id != null ? String(p.sub_category_id) : '',
      tax_group_id: p.tax_group_id != null ? String(p.tax_group_id) : '',
      group_id: groups.length ? String(groups[0].id) : '',
      group_qty: groups.length ? String(groups[0].qty ?? 1) : '1',
    });
    setFormOpen(true);
  }

  function updateUnit(index: number, patch: Partial<ProductUnit>) {
    setForm((f) => ({
      ...f,
      units: f.units.map((u, i) => (i === index ? { ...u, ...patch } : u)),
    }));
  }

  function addPackagingLevel() {
    setForm((f) => {
      const nextLevel = (Math.max(0, ...f.units.map((u) => u.level)) + 1) as 0 | 1 | 2;
      return {
        ...f,
        units: [
          ...f.units,
          { level: nextLevel, name: '', quantity_in_base_units: 2, barcode: '', price: '', is_base: false },
        ],
      };
    });
  }

  function removeUnit(index: number) {
    setForm((f) => ({ ...f, units: f.units.filter((_, i) => i !== index) }));
  }

  async function handleSave() {
    setBusy(true);
    try {
      for (const u of form.units) {
        if (!u.name.trim()) {
          setNotice('Each selling unit needs a name.');
          setBusy(false);
          return;
        }
        if (!u.is_base && (!u.quantity_in_base_units || u.quantity_in_base_units <= 0)) {
          setNotice(`Packaging level "${u.name}" must contain a positive quantity of base units.`);
          setBusy(false);
          return;
        }
      }

      const unitsPayload = form.units.map((u, i) => ({
        level: i as 0 | 1 | 2,
        name: u.name.trim(),
        quantity_in_base_units: u.is_base ? 1 : u.quantity_in_base_units,
        barcode: u.barcode.trim() || null,
        price: u.price ? Number(u.price) : null,
        is_base: u.is_base,
      }));
      if (!unitsPayload.some((u) => u.is_base)) {
        const baseName = units.find((u) => u.id === Number(form.unit_id))?.name || 'Piece';
        unitsPayload.unshift({ level: 0, name: baseName, quantity_in_base_units: 1, barcode: null, price: null, is_base: true });
      }

      const input: ProductInput = {
        name: form.name,
        sku: form.sku || null,
        barcode: form.barcode || null,
        category_id: form.category_id ? Number(form.category_id) : null,
        unit_id: form.unit_id ? Number(form.unit_id) : null,
        cost_price: form.cost_price ? Number(form.cost_price) : 0,
        sale_price: form.sale_price ? Number(form.sale_price) : 0,
        wholesale_price: form.wholesale_price ? Number(form.wholesale_price) : null,
        shelf_location: form.shelf_location.trim() || null,
        low_stock_threshold: form.low_stock_threshold ? Number(form.low_stock_threshold) : 0,
        min_stock_level: form.min_stock_level ? Number(form.min_stock_level) : form.low_stock_threshold ? Number(form.low_stock_threshold) : 0,
        reorder_qty: form.reorder_qty ? Number(form.reorder_qty) : null,
        tax_rate: form.tax_rate ? Number(form.tax_rate) : 0,
        expiry_date: form.expiry_date || null,
        net_weight: form.net_weight.trim() || null,
        is_loose: form.is_loose ? 1 : 0,
        is_test: form.is_test ? 1 : 0,
        mfg_date: form.mfg_date || null,
        batch_no: form.batch_no.trim() || null,
        image: form.image || null,
        units: unitsPayload,
        company_id: form.company_id ? Number(form.company_id) : null,
        sub_category_id: form.sub_category_id ? Number(form.sub_category_id) : null,
        tax_group_id: form.tax_group_id ? Number(form.tax_group_id) : null,
      };
      let savedId = editing?.id ?? null;
      if (editing) {
        await window.api.inventory.update(editing.id, input);
      } else {
        input.stock_qty = form.stock_qty ? Number(form.stock_qty) : 0;
        const made = await window.api.inventory.create(input);
        savedId = made?.id ?? null;
      }
      // The product's GROUP (the bundle it belongs to). The link table is the
      // truth, so the product may be in more than one group.
      if (savedId && form.group_id) {
        try {
          await window.api.productDimensions.addGroupItem(
            Number(form.group_id),
            savedId,
            Number(form.group_qty) || 1
          );
        } catch {
          /* the bundle already holds this product — the service updates it */
        }
      }
      setFormOpen(false);
      await load();
      await loadMasters();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(p: Product) {
    if (!window.confirm(`Delete product "${p.name}"? This also removes its stock history.`)) return;
    try {
      await window.api.inventory.remove(p.id);
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleAddCategory() {
    const name = newCategory.trim();
    if (!name) return;
    try {
      const cat = await window.api.inventory.createCategory(name);
      setCategories(await window.api.inventory.categories());
      setForm({ ...form, category_id: String(cat.id) });
      setNewCategory('');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleStock() {
    if (!stockModal) return;
    const qty = Number(stockQty);
    if (!qty || Number.isNaN(qty)) return;
    try {
      await window.api.inventory.adjustStock(stockModal.product.id, qty, stockReason.trim() || 'Stock adjustment');
      setStockModal(null);
      setStockQty('');
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function openMovements(p: Product) {
    try {
      const rows = await window.api.inventory.movements(p.id);
      setMovements({ product: p, rows });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function openBatches(p: Product) {
    try {
      const rows = await window.api.inventory.getBatches(p.id);
      setBatches({ product: p, rows });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function openStockReceived() {
    try {
      const allProducts = await window.api.inventory.list(undefined, true);
      const received: { product: Product; batch: ProductBatch }[] = [];
      for (const p of allProducts) {
        const batches = await window.api.inventory.getBatches(p.id);
        for (const b of batches) {
          received.push({ product: p, batch: b });
        }
      }
      received.sort((a, b) => {
        const dateA = a.batch.received_date || '';
        const dateB = b.batch.received_date || '';
        return dateB.localeCompare(dateA); // Most recent first
      });
      setStockReceived(received);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  const importFileRef = useRef<HTMLInputElement | null>(null);

  async function handleImport() {
    // Use a file input so the import works in the browser build too (where
    // there is no native file dialog). On the desktop the same path runs.
    importFileRef.current?.click();
  }

  async function handleImportFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      // Base64, not raw bytes: the web transport is JSON, where a Uint8Array
      // would arrive as a plain object and break the parser.
      const res = await window.api.excel.importProductsFromData(toBase64Payload(new Uint8Array(buf)));
      if (res) setImportResult(res);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      // Reset so the same file can be picked again.
      if (importFileRef.current) importFileRef.current.value = '';
    }
  }

  async function handleExport() {
    try {
      const res = await window.api.excel.exportProducts({
        search: search || undefined,
        includeInactive: false,
        categoryId: categoryId || undefined,
        stockStatus: stockStatus || undefined,
        supplierId: supplierId || undefined,
        expiryFrom: expiryFrom || undefined,
        expiryTo: expiryTo || undefined,
      });
      const bytes = fileBytesFromResult(res);
      if (bytes) {
        downloadBytes(bytes, 'products.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        setNotice('Inventory exported to Excel.');
      } else if (res) {
        setNotice('Inventory exported to Excel.');
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleTemplate() {
    try {
      const res = await window.api.excel.downloadTemplate();
      const bytes = fileBytesFromResult(res);
      if (bytes) {
        downloadBytes(bytes, 'product-template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else if (res) {
        setNotice('Template downloaded.');
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  const low = (p: Product) => p.low_stock_threshold > 0 && p.stock_qty <= p.low_stock_threshold;

  const shown = (() => {
    let list = products;
    if (expirySort === 'expiry_asc') {
      list = [...list].sort(
        (a, b) => (daysUntil(a.expiry_date) ?? Infinity) - (daysUntil(b.expiry_date) ?? Infinity)
      );
    }
    if (expirySort === 'expiry_desc') {
      list = [...list].sort(
        (a, b) => (daysUntil(b.expiry_date) ?? -Infinity) - (daysUntil(a.expiry_date) ?? -Infinity)
      );
    }
    return list;
  })();

  const flashRow = (id: number) => {
    setScanHighlight(null);
    requestAnimationFrame(() => setScanHighlight(id));
    if (scanTimerRef.current) window.clearTimeout(scanTimerRef.current);
    scanTimerRef.current = window.setTimeout(() => setScanHighlight(null), 2500) as unknown as number;
  };

  const scrollToRow = (id: number) => {
    const el = document.querySelector(`[data-row-id="${id}"]`);
    (el as HTMLElement | undefined)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  useBarcodeScan({
    enabled: true,
    onScan: async (code) => {
      if (formOpen || stockModal || movements || batches || stockReceived || importResult) return;
      try {
        const p = await window.api.inventory.getByBarcode(code.trim());
        if (!p) {
          const ok = window.confirm(`Barcode "${code}" not found. Add a new product with this barcode?`);
          if (ok) openCreate(code.trim());
          return;
        }
        setSearch('');
        setCategoryId('');
        setStockStatus('');
        setSupplierId('');
        setExpiryFrom('');
        setExpiryTo('');
        setSearchStage('idle');
        setSearchSelIdx(-1);
        const fresh = await window.api.inventory.list();
        setProducts(fresh);
        requestAnimationFrame(() => {
          flashRow(p.id);
          scrollToRow(p.id);
        });
        openEdit(p);
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
      }
    },
  });

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const count = shown.length;
      if (count === 0) return;
      e.preventDefault();
      setSearchSelIdx((prev) => {
        const base = prev < 0 ? 0 : prev;
        const next = e.key === 'ArrowDown' ? (base + 1) % count : (base - 1 + count) % count;
        const el = document.querySelector(`[data-row-id="${shown[next].id}"]`);
        (el as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
        return next;
      });
      setSearchStage('idle');
      return;
    }
    if (e.key === 'Enter' || e.key === '\r' || e.key === '\n') {
      if (shown.length === 0) return;
      e.preventDefault();
      if (searchStage === 'select' && searchSelIdx >= 0 && searchSelIdx < shown.length) {
        openEdit(shown[searchSelIdx]);
        setSearchStage('idle');
        setSearchSelIdx(-1);
        return;
      }
      const sel = searchSelIdx >= 0 && searchSelIdx < shown.length ? searchSelIdx : 0;
      setSearchSelIdx(sel);
      const el = document.querySelector(`[data-row-id="${shown[sel].id}"]`);
      (el as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
      flashRow(shown[sel].id);
      setSearchStage('select');
      return;
    }
    if (e.key === 'Escape' || e.key === 'Esc') {
      setSearchStage('idle');
      setSearchSelIdx(-1);
    }
  };

  const selectedShownProduct = () => {
    if (searchStage === 'idle') return undefined;
    const sel = searchSelIdx >= 0 && searchSelIdx < shown.length ? shown[searchSelIdx] : undefined;
    if (sel) return sel;
    return shown.length > 0 ? shown[0] : undefined;
  };

  const categoryOptions = categories.map(c => ({ value: c.id, label: c.name }));
  const stockStatusOptions = [
    { value: 'in_stock', label: 'In Stock' },
    { value: 'low_stock', label: 'Low Stock' },
    { value: 'out_of_stock', label: 'Out of Stock' },
    { value: 'negative_stock', label: 'Negative Stock' },
    { value: 'below_cost', label: 'Below Cost' },
    { value: 'test', label: 'Test products' },
  ];
  const supplierOptions = suppliers.map(s => ({ value: s.id, label: s.name }));

  const handleClearFilters = () => {
    setSearch('');
    setCategoryId('');
    setStockStatus('');
    setSupplierId('');
    setExpiryFrom('');
    setExpiryTo('');
  };

  const searchWrapRef = useRef<HTMLDivElement>(null);

  // ── Keyboard: arrow through products; Enter edits; Delete removes ──
  const productList = useListKeyboard({
    count: shown.length,
    onOpen: (i) => { const p = shown[i]; if (p) openEdit(p); },
    onDelete: (i) => { const p = shown[i]; if (p) handleDelete(p); },
  });

  useKeyboardScope({
    kind: 'page',
    label: 'Inventory',
    actions: {
      new_record: () => openCreate(),
      search: () => searchWrapRef.current?.querySelector('input')?.focus(),
      save: () => { if (formOpen) handleSave(); },
    },
    shortcuts: [
      { action: 'new_record', label: 'Add product' },
      { action: 'search', label: 'Focus product search' },
      { keys: '↑ / ↓', label: 'Move between products' },
      { keys: 'Enter', label: 'Edit highlighted product' },
      { keys: 'Delete', label: 'Delete highlighted product' },
    ],
  });

  return (
    <div className="page">
      <div className="page-header">
        <h1>Inventory</h1>
        <FilterBar
          onClear={handleClearFilters}
          onApply={load}
        >
          <FilterRow>
            <div ref={searchWrapRef} style={{ display: 'contents' }}>
            <SearchInput
              value={search}
              onChange={(e) => {
                setSearch(e);
                setSearchStage('idle');
                setSearchSelIdx(-1);
              }}
              placeholder="Search name, SKU, barcode... (Enter: select, Enter again: Edit)"
              debounceMs={300}
              onKeyDown={handleSearchKeyDown}
            />
            </div>
            <select
              className="field-select"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value ? Number(e.target.value) : '')}
              style={{ width: '160px' }}
            >
              <option value="">All Categories</option>
              {categoryOptions.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <select
              className="field-select"
              value={stockStatus}
              onChange={(e) => setStockStatus(e.target.value as any)}
              style={{ width: '140px' }}
            >
              <option value="">All Stock Status</option>
              {stockStatusOptions.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <select
              className="field-select"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : '')}
              style={{ width: '180px' }}
            >
              <option value="">All Suppliers</option>
              {supplierOptions.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </FilterRow>
          <FilterRow>
            <DateRangePicker
              from={expiryFrom}
              to={expiryTo}
              onChange={(from: string, to: string) => { setExpiryFrom(from); setExpiryTo(to); }}
              labelFrom="Expiry From"
              labelTo="Expiry To"
            />
            <select
              className="field-select"
              value={expirySort}
              onChange={(e) => setExpirySort(e.target.value as 'none' | 'expiry_asc' | 'expiry_desc')}
              style={{ width: '160px' }}
            >
              <option value="none">Sort: default</option>
              <option value="expiry_asc">Sort: expiry nearest</option>
              <option value="expiry_desc">Sort: expiry farthest</option>
            </select>
          </FilterRow>
          <input
            ref={importFileRef}
            type="file"
            accept=".xlsx,.xls"
            style={{ display: 'none' }}
            onChange={handleImportFileChange}
          />
          <FilterRow style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-sm" onClick={handleTemplate}>
              Template
            </button>
            <button className="btn btn-sm" onClick={handleImport}>
              Import Excel
            </button>
            <button className="btn btn-sm" onClick={handleExport}>
              Export Excel
            </button>
            <button className="btn btn-sm" onClick={openStockReceived}>
              Stock Received
            </button>
            <button className="btn btn-sm" onClick={() => setMastersOpen(true)} data-guide-id="inventory.masters">
              Master data
            </button>
            <button className="btn btn-primary" data-guide-id="inventory.add" onClick={() => openCreate()}>
              + Add Product
            </button>
          </FilterRow>
        </FilterBar>
      </div>

      {notice && (
        <div className="notice" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}

      {expiring.length > 0 && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <div className="panel-title">Expiring Soon (within {expiryDays} days)</div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th className="num">Stock</th>
                  <th>Expiry Date</th>
                  <th className="num">Days Left</th>
                </tr>
              </thead>
              <tbody>
                {expiring.map((e) => (
                  <tr key={e.id} className={e.days_left < 0 ? 'row-expired' : e.days_left <= 7 ? 'row-expiring' : ''}>
                    <td>{e.name}</td>
                    <td>{e.category_name ?? '—'}</td>
                    <td className="num">{Number(e.stock_qty.toFixed(3))}</td>
                    <td>{e.expiry_date}</td>
                    <td className={`num ${e.days_left < 0 ? 'text-warn' : e.days_left <= 7 ? 'text-warn' : ''}`}>
                      {e.days_left < 0 ? `expired ${Math.abs(e.days_left)}d ago` : `${e.days_left}d`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {searchStage === 'select' && selectedShownProduct() && (
        <div className="search-result-item highlighted">
          <span className="psr-name">{selectedShownProduct()!.name}</span>
          <span className="psr-meta">
            {selectedShownProduct()!.stock_qty} in stock • barcode {selectedShownProduct()!.barcode ?? '—'}
          </span>
          <span className="search-hint">Enter ×1 = selected, press Enter again to open Edit</span>
        </div>
      )}

      <div className="table-wrap" {...productList.getContainerProps()}>
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Barcode</th>
              <th>Category</th>
              <th>Unit</th>
              <th>Cost</th>
              <th>Sale</th>
              <th>Whole</th>
              <th>Shelf</th>
              <th className="num">Stock</th>
              <th>Expiry</th>
              <th>Batches</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p, i) => {
              const dn = daysUntil(p.expiry_date);
              const isHighlight = scanHighlight === p.id;
              return (
                <tr
                  key={p.id}
                  data-row-id={p.id}
                  className={`${expiryClass(p.expiry_date) || (low(p) ? 'row-low' : '')}${isHighlight ? ' row-highlight' : ''}`}
                  {...productList.getRowProps(i)}
                >
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {p.image ? (
                        <img src={p.image} alt="" className="product-thumb" loading="lazy" />
                      ) : (
                        <div className="product-thumb-placeholder">ðŸ–¼</div>
                      )}
                      <div>
                        <strong>{p.name}</strong>
                        <div className="muted small">{p.sku}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    {p.barcode ? (
                      <div className="barcode-cell">
                        <BarcodeCanvas text={p.barcode} />
                      </div>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{p.category_name ?? '—'}</td>
                  <td>{p.unit_symbol ?? '—'}</td>
                  <td>{p.cost_price.toLocaleString()}</td>
                  <td>{p.sale_price.toLocaleString()}</td>
                  <td>{p.wholesale_price != null ? p.wholesale_price.toLocaleString() : '—'}</td>
                  <td>{p.shelf_location ?? '—'}</td>
                  <td className={`num ${p.stock_qty < 0 ? 'text-danger' : low(p) ? 'text-warn' : ''}`} style={p.stock_qty < 0 ? { color: 'var(--danger)', fontWeight: 700 } : undefined}>
                    {Number(p.stock_qty.toFixed(3))} {p.low_stock_threshold > 0 && low(p) ? '(low)' : ''}{p.stock_qty < 0 ? ' (oversold)' : ''}
                  </td>
                  <td>
                    {p.expiry_date ? (
                      dn !== null && dn < 0 ? (
                        <span className="text-warn">{p.expiry_date} (expired)</span>
                      ) : dn !== null && dn <= 7 ? (
                        <span className="text-warn">{p.expiry_date} ({dn}d)</span>
                      ) : (
                        <span>{p.expiry_date} ({dn}d)</span>
                      )
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <div className="row-actions">
                      <button className="btn btn-sm" onClick={() => openEdit(p)}>
                        Edit
                      </button>
                      <button className="btn btn-sm" onClick={() => setStockModal({ product: p })}>
                        Stock
                      </button>
                      <button className="btn btn-sm" onClick={() => openMovements(p)}>
                        History
                      </button>
                      <button className="btn btn-sm" onClick={() => openBatches(p)}>
                        Batches
                      </button>
                      <button className="btn btn-sm" onClick={() => {
                        window.api.printing.printLabel(p.id, 1)
                          .then((r) => { if (r && r.ok === false) setNotice(r.message); })
                          .catch((e) => setNotice(e instanceof Error ? e.message : String(e)));
                      }} title="Sticker with shop name, product name, price, expiry date and barcode">
                        Label
                      </button>
                      <button className="btn btn-sm" onClick={() => {
                        window.api.printing.printBarcodeLabel(p.id, 1)
                          .then((r) => { if (r && r.ok === false) setNotice(r.message); })
                          .catch((e) => setNotice(e instanceof Error ? e.message : String(e)));
                      }} title="Barcode-only sticker (shop name and barcode, no name or price)">
                        Barcode
                      </button>
                      <button className="btn btn-sm btn-danger" onClick={() => handleDelete(p)}>
                        Del
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr>
                <td colSpan={11} className="muted center">
                  No products found{search ? ` for "${search}"` : ''}. Click "Add Product" to start.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {formOpen && (
        <Modal
          onClose={() => setFormOpen(false)}
          onSubmit={handleSave}
          title={editing ? 'Edit Product' : 'Add Product'}
          label="Product"
          shortcuts={[{ action: 'save', label: 'Save product' }]}
        >
            <div className="form-grid">
              <label className="field span-2">
                <span>Name *</span>
                <input
                  value={form.name}
                  data-guide-id="inventory.form.name"
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Dalda Ghee 1kg"
                />
              </label>
              <label className="field">
                <span>SKU</span>
                <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="auto" />
              </label>
              <label className="field">
                <span>Barcode</span>
                <div className="inline-row">
                  <input
                    value={form.barcode}
                    onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                    placeholder="auto-generate"
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={async () => {
                      const bc = await window.api.inventory.generateBarcode();
                      setForm({ ...form, barcode: bc });
                    }}
                  >
                    Generate
                  </button>
                </div>
              </label>
              <label className="field">
                <span>Category</span>
                <select
                  value={form.category_id}
                  onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                >
                  <option value="">— none —</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Unit</span>
                <select
                  value={form.unit_id}
                  onChange={(e) => {
                    const unitId = e.target.value;
                    const isKg =
                      units.find((u) => u.id === Number(unitId))?.name.toLowerCase() === 'kilogram';
                    setForm((f) => {
                      const hasGram = f.units.some((u) => u.name.trim().toLowerCase() === 'gram');
                      if (isKg && !hasGram) {
                        const nextLevel = (Math.max(0, ...f.units.map((u) => u.level)) + 1) as 0 | 1 | 2;
                        return {
                          ...f,
                          unit_id: unitId,
                          units: [
                            ...f.units,
                            { level: nextLevel, name: 'Gram', quantity_in_base_units: 0.001, barcode: '', price: '', is_base: false },
                          ],
                        };
                      }
                      return { ...f, unit_id: unitId };
                    });
                  }}
                >
                  <option value="">— none —</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.symbol})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Company</span>
                <select
                  value={form.company_id}
                  onChange={(e) => setForm({ ...form, company_id: e.target.value })}
                  data-guide-id="inventory.form.company"
                >
                  <option value="">— none —</option>
                  {masters.companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Sub-Category</span>
                <select
                  value={form.sub_category_id}
                  onChange={(e) => setForm({ ...form, sub_category_id: e.target.value })}
                  data-guide-id="inventory.form.subCategory"
                >
                  <option value="">— none —</option>
                  {masters.sub_categories
                    .filter((s) => !form.category_id || String(s.category_id) === form.category_id)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field">
                <span>Tax Group</span>
                <select
                  value={form.tax_group_id}
                  onChange={(e) => {
                    const id = e.target.value;
                    const group = masters.tax_groups.find((g) => String(g.id) === id);
                    setForm((f) => ({
                      ...f,
                      tax_group_id: id,
                      // While the group is set, the group's first rate IS the
                      // product's tax rate (the group overrides it).
                      tax_rate:
                        group && group.rates.length ? String(group.rates[0].rate) : f.tax_rate,
                    }));
                  }}
                  data-guide-id="inventory.form.taxGroup"
                >
                  <option value="">— none —</option>
                  {masters.tax_groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                      {g.rates.length
                        ? ` (${g.rates.map((r) => `${r.rate_name} ${r.rate}%`).join(', ')})`
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Bundle / Group</span>
                <select
                  value={form.group_id}
                  onChange={(e) => setForm({ ...form, group_id: e.target.value })}
                  data-guide-id="inventory.form.group"
                >
                  <option value="">— none —</option>
                  {masters.groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              {form.group_id && (
                <label className="field">
                  <span>Qty in the bundle</span>
                  <KeyboardInput
                    type="number"
                    value={form.group_qty}
                    onChange={(e) => setForm({ ...form, group_qty: e.target.value })}
                  />
                </label>
              )}
              {!form.category_id && (
                <div className="field span-2">
                  <div className="inline-row">
                    <input
                      placeholder="New category name"
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value)}
                    />
                    <button type="button" className="btn btn-sm" onClick={handleAddCategory}>
                      Add
                    </button>
                  </div>
                </div>
              )}
              <label className="field">
                <span>Cost Price</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.cost_price}
                  onChange={(e) => setForm({ ...form, cost_price: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Sale Price *</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.sale_price}
                  onChange={(e) => setForm({ ...form, sale_price: e.target.value })}
                />
              </label>
              {Number(form.cost_price || 0) > 0 &&
                Number(form.sale_price || 0) > 0 &&
                Number(form.sale_price) < Number(form.cost_price) && (
                  <div className="notice warning span-2" style={{ padding: 8 }}>
                    Warning: sale price is below cost.
                  </div>
                )}
              <label className="field">
                <span>Wholesale Price</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.wholesale_price}
                  onChange={(e) => setForm({ ...form, wholesale_price: e.target.value })}
                  placeholder="optional"
                />
                <span className="muted small">Used when billing in Wholesale mode. Blank = retail price.</span>
              </label>
              <label className="field">
                <span>Shelf / Rack Location</span>
                <input
                  value={form.shelf_location}
                  onChange={(e) => setForm({ ...form, shelf_location: e.target.value })}
                  placeholder="e.g. Aisle 2, Rack 3"
                />
              </label>
              {!editing && (
                <label className="field">
                  <span>Initial Stock</span>
                  <KeyboardInput
                    type="text"
                    decimals
                    data-guide-id="inventory.form.quantity"
                    value={form.stock_qty}
                    onChange={(e) => setForm({ ...form, stock_qty: e.target.value })}
                  />
                </label>
              )}
              <label className="field">
                <span>Low Stock Alert</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.low_stock_threshold}
                  onChange={(e) => setForm({ ...form, low_stock_threshold: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Reorder Level</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.min_stock_level}
                  onChange={(e) => setForm({ ...form, min_stock_level: e.target.value })}
                  placeholder="The stock at (or under) which the shop reorders"
                  data-testid="inv-min-stock"
                />
              </label>
              <label className="field">
                <span>Reorder Qty</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.reorder_qty}
                  onChange={(e) => setForm({ ...form, reorder_qty: e.target.value })}
                  placeholder="How much to order when it is low"
                  data-testid="inv-reorder-qty"
                />
              </label>
              {editing && lastPurchase && (
                <div className="field" style={{ gridColumn: '1 / -1' }} data-testid="inv-last-purchase">
                  <span>Last purchase (read-only)</span>
                  <div className="muted small">
                    Cost: {lastPurchase.last_cost != null ? Number(lastPurchase.last_cost).toFixed(2) : '—'} · Supplier:{' '}
                    {lastPurchase.last_supplier_name ?? '—'} · Received:{' '}
                    {lastPurchase.last_received_at ? formatDateTimeAdmin(lastPurchase.last_received_at) : '—'}
                  </div>
                </div>
              )}
              <label className="field">
                <span>Tax %</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={form.tax_rate}
                  onChange={(e) => setForm({ ...form, tax_rate: e.target.value })}
                />
              </label>
              <label className="field">
                <span>Expiry Date</span>
                <DateInput
                  value={form.expiry_date}
                  onChange={(v) => setForm({ ...form, expiry_date: v })}
                />
              </label>
              <label className="field">
                <span>Net Weight</span>
                <KeyboardInput
                  type="text"
                  value={form.net_weight}
                  onChange={(e) => setForm({ ...form, net_weight: e.target.value })}
                  placeholder="e.g. 100 g, 500 ml"
                />
              </label>
              <label className="field">
                <span>Mfg Date</span>
                <DateInput
                  value={form.mfg_date}
                  onChange={(v) => setForm({ ...form, mfg_date: v })}
                />
              </label>
              <label className="field">
                <span>Batch No</span>
                <KeyboardInput
                  type="text"
                  value={form.batch_no}
                  onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
                  placeholder="Optional"
                />
              </label>
              <label className="field span-2" style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  checked={form.is_loose}
                  onChange={(e) => setForm({ ...form, is_loose: e.target.checked })}
                />
                <span>Loose product (sold by weight — labels print a <b>±</b> approximate marker)</span>
              </label>
              <label className="field span-2" style={{ flexDirection: 'row', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  checked={form.is_test}
                  onChange={(e) => setForm({ ...form, is_test: e.target.checked })}
                />
                <span>Mark as test product</span>
              </label>
              <div className="field span-2">
                <span>Product Image</span>
                <ImageField
                  value={form.image}
                  onChange={(v) => setForm({ ...form, image: v })}
                  maxDim={800}
                  buttonText={form.image ? 'Change Image' : 'Upload from PC'}
                  hint="PNG, JPG, WebP or GIF. Large photos are resized automatically."
                />
              </div>
              <div className="field span-2">
                <span>Selling Units</span>
                <div className="units-config">
                  {form.units.map((u, i) => (
                    <div key={i} className="unit-row">
                      {u.is_base ? (
                        <>
                          <input
                            className="unit-name"
                            value={u.name}
                            onChange={(e) => updateUnit(i, { name: e.target.value })}
                            placeholder="Base unit name"
                          />
                          <span className="unit-qty-fixed muted">1 × base</span>
                          <span className="badge badge-primary">Base</span>
                        </>
                      ) : (
                        <>
                          <input
                            className="unit-name"
                            value={u.name}
                            onChange={(e) => updateUnit(i, { name: e.target.value })}
                            placeholder="e.g. Box"
                          />
                          <KeyboardInput
                            className="unit-qty"
                            type="text"
                            decimals
                            value={u.quantity_in_base_units}
                            onChange={(e) => updateUnit(i, { quantity_in_base_units: Number(e.target.value) })}
                            title="Base units in this packaging level"
                          />
                          <input
                            className="unit-barcode"
                            value={u.barcode}
                            onChange={(e) => updateUnit(i, { barcode: e.target.value })}
                            placeholder="barcode (optional)"
                          />
                          <KeyboardInput
                            className="unit-price"
                            type="text"
                            decimals
                            value={u.price}
                            onChange={(e) => updateUnit(i, { price: e.target.value })}
                            placeholder="price (optional)"
                          />
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => removeUnit(i)}
                            title="Remove level"
                          >
                            ×
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                  <button type="button" className="btn btn-sm" onClick={addPackagingLevel}>
                    + Add Packaging Level
                  </button>
                </div>
                <span className="muted small">
                  Base unit (qty 1) cannot be removed. Packaging levels convert to base units when sold.
                  Products with a Kilogram base unit automatically get a <strong>Gram</strong> selling
                  option — the cashier can then type e.g. 250 and the system calculates the price from
                  the Kilogram rate.
                </span>
              </div>
            </div>
            {form.barcode && (
              <div className="form-barcode-preview">
                <BarcodeCanvas text={form.barcode} />
              </div>
            )}
            <div className="modal-actions">
              <button className="btn" onClick={() => setFormOpen(false)}>
                Cancel
              </button>
              <button className="btn btn-primary" data-guide-id="inventory.form.save" onClick={handleSave} disabled={busy || !form.name.trim()}>
                {busy ? 'Saving...' : 'Save '}
              </button>
            </div>
        </Modal>
      )}

      {mastersOpen && (
        <ProductMastersModal
          onClose={() => setMastersOpen(false)}
          onChanged={() => {
            void loadMasters();
          }}
        />
      )}

      {stockModal && (
        <Modal
          onClose={() => setStockModal(null)}
          onSubmit={handleStock}
          title="Stock Adjustment"
          className="modal-sm"
          label="Stock Adjustment"
          shortcuts={[{ action: 'save', label: 'Apply adjustment' }]}
        >
            <p className="muted">
              {stockModal.product.name} — current stock: <strong>{Number(stockModal.product.stock_qty.toFixed(3))}</strong>
            </p>
            <label className="field">
              <span>Quantity (+in / −out)</span>
              <KeyboardInput
                type="text"
                decimals
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                placeholder="e.g. 10 or -3"
              />
            </label>
            <label className="field">
              <span>Reason</span>
              <input value={stockReason} onChange={(e) => setStockReason(e.target.value)} />
            </label>
            <div className="modal-actions">
              <button className="btn" onClick={() => setStockModal(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={handleStock} disabled={!stockQty}>
                Apply
              </button>
            </div>
        </Modal>
      )}

      {movements && (
        <Modal
          onClose={() => setMovements(null)}
          title={`Stock History — ${movements.product.name}`}
          label="Stock History"
        >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Change</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.rows.map((m) => (
                    <tr key={m.id}>
                      <td>{m.created_at ? formatDateTimeAdmin(m.created_at) : '—'}</td>
                      <td className={m.change_qty >= 0 ? 'text-ok' : 'text-warn'}>
                        {m.change_qty > 0 ? '+' : ''}
                        {m.change_qty}
                      </td>
                      <td>{m.reason ?? '—'}</td>
                    </tr>
                  ))}
                  {movements.rows.length === 0 && (
                    <tr>
                      <td colSpan={3} className="muted center">
                        No movements recorded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setMovements(null)}>
                Close
              </button>
            </div>
        </Modal>
      )}
      {importResult && (
        <Modal
          onClose={() => setImportResult(null)}
          title="Import Result"
          label="Import Result"
        >
            <p>
              <strong>{importResult.inserted}</strong> product(s) imported successfully.
              {importResult.errors.length > 0 && (
                <span className="text-warn">
                  {' '}
                  <strong>{importResult.errors.length}</strong> row(s) failed.
                </span>
              )}
            </p>
            {importResult.errors.length > 0 && (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th className="num">Row</th>
                      <th>Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importResult.errors.map((e, i) => (
                      <tr key={i}>
                        <td className="num">{e.row}</td>
                        <td className="text-warn">{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="modal-actions">
              <button
                className="btn btn-primary"
                onClick={async () => {
                  setImportResult(null);
                  await load();
                }}
              >
                OK
              </button>
            </div>
        </Modal>
      )}
      {batches && (
        <Modal
          onClose={() => setBatches(null)}
          title={`Batch Details — ${batches.product.name}`}
          className="modal-wide"
          label="Batch Details"
        >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Batch #</th>
                    <th className="num">Qty</th>
                    <th className="num">Cost</th>
                    <th>Expiry Date</th>
                    <th>Received</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.rows.map((b) => (
                    <tr key={b.id}>
                      <td><strong>{b.batch_number}</strong></td>
                      <td className="num">{b.quantity}</td>
                      <td className="num">{b.cost_price.toLocaleString()}</td>
                      <td>{b.expiry_date ?? '—'}</td>
                      <td>{b.received_date ? formatDateTimeAdmin(b.received_date) : '—'}</td>
                    </tr>
                  ))}
                  {batches.rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="muted center">No batches recorded.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setBatches(null)}>
                Close
              </button>
            </div>
        </Modal>
      )}

      {stockReceived && (
        <Modal
          onClose={() => setStockReceived(null)}
          title="Stock Received Log"
          className="modal-wide"
          label="Stock Received Log"
        >
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Batch #</th>
                    <th className="num">Qty</th>
                    <th className="num">Cost</th>
                    <th>Expiry</th>
                    <th>Received Date</th>
                  </tr>
                </thead>
                <tbody>
                  {stockReceived.map(({ product, batch: b }) => (
                      <tr key={b.id}>
                        <td>{product.name}</td>
                        <td><strong>{b.batch_number}</strong></td>
                        <td className="num">{b.quantity}</td>
                        <td className="num">{b.cost_price.toLocaleString()}</td>
                        <td>{b.expiry_date ?? '—'}</td>
                        <td>{b.received_date ? formatDateTimeAdmin(b.received_date) : '—'}</td>
                      </tr>
                    ))}
                  {stockReceived.length === 0 && (
                    <tr>
                      <td colSpan={6} className="muted center">No stock received records.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button className="btn" onClick={() => setStockReceived(null)}>
                Close
              </button>
            </div>
        </Modal>
      )}
    </div>
  );
}
