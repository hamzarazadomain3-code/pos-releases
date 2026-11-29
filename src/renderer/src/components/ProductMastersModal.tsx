import { useCallback, useEffect, useState } from 'react';
import { Modal } from './Modal';
import { KeyboardInput } from './KeyboardInput';
import type {
  CompanyRow,
  ProductGroupItemRow,
  ProductGroupRow,
  SubCategoryRow,
  TaxGroupRow,
  TaxRate,
} from '../../../shared/types';

type Tab = 'companies' | 'subCategories' | 'taxGroups' | 'bundles';

interface Props {
  onClose: () => void;
  /** Called after every change, so the open form can refresh its pickers. */
  onChanged: () => void;
}

/**
 * The PRODUCT MASTERS — the company, the sub-category, the tax group and the
 * bundle (Phase 6, M6.D).
 *
 * One dialog for the four masters the Inventory screen's pickers read from.
 * Everything here is the app's own themed controls (no raw HTML), and every
 * change goes through the real service, so the screen and the database can
 * never disagree.
 */
export function ProductMastersModal({ onClose, onChanged }: Props) {
  const [tab, setTab] = useState<Tab>('companies');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [subCategories, setSubCategories] = useState<SubCategoryRow[]>([]);
  const [taxGroups, setTaxGroups] = useState<TaxGroupRow[]>([]);
  const [bundles, setBundles] = useState<ProductGroupRow[]>([]);
  const [categories, setCategories] = useState<{ id: number; name: string }[]>([]);

  const [companyName, setCompanyName] = useState('');
  const [subCategoryName, setSubCategoryName] = useState('');
  const [subCategoryCategory, setSubCategoryCategory] = useState('');
  const [taxGroupName, setTaxGroupName] = useState('');
  const [taxRates, setTaxRates] = useState<TaxRate[]>([{ rate_name: 'GST', rate: 0, inclusive: false }]);
  const [editingTaxGroup, setEditingTaxGroup] = useState<number | null>(null);

  const [bundleName, setBundleName] = useState('');
  const [bundleBarcode, setBundleBarcode] = useState('');
  const [bundlePrice, setBundlePrice] = useState('');
  const [editingBundle, setEditingBundle] = useState<ProductGroupRow | null>(null);
  const [bundleItems, setBundleItems] = useState<ProductGroupItemRow[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [productResults, setProductResults] = useState<{ id: number; name: string }[]>([]);
  const [itemQty, setItemQty] = useState('1');

  const load = useCallback(async () => {
    const masters = await window.api.productDimensions.masters();
    setCompanies(masters.companies);
    setSubCategories(masters.sub_categories);
    setTaxGroups(masters.tax_groups);
    setBundles(masters.groups);
    const cats = await window.api.inventory.categories();
    setCategories(cats as { id: number; name: string }[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const fail = (e: unknown) =>
    setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
  const ok = (text: string) => {
    setNotice({ kind: 'ok', text });
    onChanged();
    void load();
  };

  /* ── companies ────────────────────────────────────────────────────────── */

  const addCompany = async () => {
    try {
      await window.api.productDimensions.createCompany(companyName);
      setCompanyName('');
      ok('Company added.');
    } catch (e) {
      fail(e);
    }
  };

  const removeCompany = async (id: number) => {
    try {
      await window.api.productDimensions.deleteCompany(id);
      ok('Company removed. Its products are still there.');
    } catch (e) {
      fail(e);
    }
  };

  /* ── sub-categories ───────────────────────────────────────────────────── */

  const addSubCategory = async () => {
    try {
      await window.api.productDimensions.createSubCategory(
        subCategoryCategory ? Number(subCategoryCategory) : null,
        subCategoryName
      );
      setSubCategoryName('');
      ok('Sub-category added.');
    } catch (e) {
      fail(e);
    }
  };

  const removeSubCategory = async (id: number) => {
    try {
      await window.api.productDimensions.deleteSubCategory(id);
      ok('Sub-category removed. Its products are still there.');
    } catch (e) {
      fail(e);
    }
  };

  /* ── tax groups ───────────────────────────────────────────────────────── */

  const saveTaxGroup = async () => {
    try {
      if (editingTaxGroup) {
        await window.api.productDimensions.updateTaxGroup(editingTaxGroup, taxGroupName, taxRates);
        ok('Tax group saved.');
      } else {
        await window.api.productDimensions.createTaxGroup(taxGroupName, taxRates);
        ok('Tax group added.');
      }
      setTaxGroupName('');
      setEditingTaxGroup(null);
      setTaxRates([{ rate_name: 'GST', rate: 0, inclusive: false }]);
      onChanged();
      void load();
    } catch (e) {
      fail(e);
    }
  };

  const editTaxGroup = (g: TaxGroupRow) => {
    setEditingTaxGroup(g.id);
    setTaxGroupName(g.name);
    setTaxRates(g.rates.length ? g.rates : [{ rate_name: 'GST', rate: 0, inclusive: false }]);
    setNotice(null);
  };

  const removeTaxGroup = async (id: number) => {
    try {
      await window.api.productDimensions.deleteTaxGroup(id);
      if (editingTaxGroup === id) {
        setEditingTaxGroup(null);
        setTaxGroupName('');
      }
      ok('Tax group removed. The products keep their own tax rate.');
    } catch (e) {
      fail(e);
    }
  };

  const setRate = (index: number, patch: Partial<TaxRate>) =>
    setTaxRates((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  /* ── the bundles ──────────────────────────────────────────────────────── */

  const openBundle = async (g: ProductGroupRow) => {
    setEditingBundle(g);
    setBundleName(g.name);
    setBundleBarcode(g.barcode ?? '');
    setBundlePrice(String(g.sale_price ?? 0));
    const items = await window.api.productDimensions.groupItems(g.id);
    setBundleItems(items);
    setNotice(null);
  };

  const saveBundle = async () => {
    try {
      if (editingBundle) {
        await window.api.productDimensions.updateGroup(editingBundle.id, {
          name: bundleName,
          barcode: bundleBarcode || null,
          sale_price: Number(bundlePrice) || 0,
        });
        ok('Bundle saved.');
      } else {
        await window.api.productDimensions.createGroup({
          name: bundleName,
          barcode: bundleBarcode || null,
          sale_price: Number(bundlePrice) || 0,
        });
        ok('Bundle added. Now put the products in it.');
      }
      onChanged();
      void load();
    } catch (e) {
      fail(e);
    }
  };

  const searchProducts = async () => {
    const list = await window.api.inventory.list(productSearch.trim() || undefined);
    setProductResults(list.slice(0, 12).map((p) => ({ id: p.id, name: p.name })));
  };

  const addBundleItem = async (productId: number) => {
    if (!editingBundle) {
      setNotice({ kind: 'err', text: 'Save the bundle first, then put the products in it.' });
      return;
    }
    try {
      await window.api.productDimensions.addGroupItem(editingBundle.id, productId, Number(itemQty) || 1);
      setProductSearch('');
      setProductResults([]);
      const items = await window.api.productDimensions.groupItems(editingBundle.id);
      setBundleItems(items);
      onChanged();
      void load();
    } catch (e) {
      fail(e);
    }
  };

  const removeBundleItem = async (id: number) => {
    if (!editingBundle) return;
    try {
      await window.api.productDimensions.removeGroupItem(id);
      const items = await window.api.productDimensions.groupItems(editingBundle.id);
      setBundleItems(items);
      onChanged();
      void load();
    } catch (e) {
      fail(e);
    }
  };

  const removeBundle = async (id: number) => {
    try {
      await window.api.productDimensions.deleteGroup(id);
      if (editingBundle?.id === id) {
        setEditingBundle(null);
        setBundleName('');
        setBundleBarcode('');
        setBundlePrice('');
        setBundleItems([]);
      }
      ok('Bundle removed.');
    } catch (e) {
      fail(e);
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'companies', label: 'Companies' },
    { id: 'subCategories', label: 'Sub-categories' },
    { id: 'taxGroups', label: 'Tax groups' },
    { id: 'bundles', label: 'Bundles' },
  ];

  return (
    <Modal
      onClose={onClose}
      title="Product masters"
      label="Product masters"
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="report-toolkit" style={{ marginBottom: 12 }}>
        <div className="report-toolkit-panel">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`btn btn-sm${tab === t.id ? ' btn-primary' : ''}`}
              onClick={() => {
                setTab(t.id);
                setNotice(null);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className={`notice ${notice.kind === 'err' ? 'error' : 'success'}`} style={{ marginBottom: 10 }}>
          {notice.text}
        </div>
      )}

      {/* ── the companies ───────────────────────────────────────────────── */}
      {tab === 'companies' && (
        <div className="form-grid">
          <label className="field">
            <span>New company</span>
            <div className="inline-row">
              <input
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="e.g. Nestle Pakistan"
                data-guide-id="masters.company.name"
              />
              <button type="button" className="btn btn-sm" onClick={addCompany} data-guide-id="masters.company.add">
                Add
              </button>
            </div>
          </label>
          <div className="field span-2">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Products</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {companies.length === 0 && (
                  <tr>
                    <td colSpan={3}>No company yet.</td>
                  </tr>
                )}
                {companies.map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td>{c.product_count}</td>
                    <td>
                      <button type="button" className="btn btn-sm" onClick={() => void removeCompany(c.id)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── the sub-categories ──────────────────────────────────────────── */}
      {tab === 'subCategories' && (
        <div className="form-grid">
          <label className="field">
            <span>Category</span>
            <select value={subCategoryCategory} onChange={(e) => setSubCategoryCategory(e.target.value)}>
              <option value="">— none —</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>New sub-category</span>
            <div className="inline-row">
              <input
                value={subCategoryName}
                onChange={(e) => setSubCategoryName(e.target.value)}
                placeholder="e.g. Soft Drinks"
                data-guide-id="masters.sub.name"
              />
              <button type="button" className="btn btn-sm" onClick={addSubCategory} data-guide-id="masters.sub.add">
                Add
              </button>
            </div>
          </label>
          <div className="field span-2">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Sub-category</th>
                  <th>Category</th>
                  <th>Products</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {subCategories.length === 0 && (
                  <tr>
                    <td colSpan={4}>No sub-category yet.</td>
                  </tr>
                )}
                {subCategories.map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>{s.category_name ?? '—'}</td>
                    <td>{s.product_count}</td>
                    <td>
                      <button type="button" className="btn btn-sm" onClick={() => void removeSubCategory(s.id)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── the tax groups ──────────────────────────────────────────────── */}
      {tab === 'taxGroups' && (
        <div className="form-grid">
          <label className="field">
            <span>{editingTaxGroup ? 'Tax group name' : 'New tax group'}</span>
            <input value={taxGroupName} onChange={(e) => setTaxGroupName(e.target.value)} placeholder="e.g. Standard FMCG" data-guide-id="masters.tax.name" />
          </label>
          <div className="field span-2">
            <span>Rates</span>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Rate %</th>
                  <th>Inclusive</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {taxRates.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <input
                        value={r.rate_name}
                        onChange={(e) => setRate(i, { rate_name: e.target.value })}
                      />
                    </td>
                    <td>
                      <KeyboardInput
                        type="number"
                        value={String(r.rate)}
                        onChange={(e) => setRate(i, { rate: Number(e.target.value) || 0 })}
                        data-guide-id={i === 0 ? 'masters.tax.rate0' : undefined}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={r.inclusive}
                        onChange={(e) => setRate(i, { inclusive: e.target.checked })}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setTaxRates((prev) => prev.filter((_, j) => j !== i))}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="inline-row" style={{ marginTop: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setTaxRates((prev) => [...prev, { rate_name: '', rate: 0, inclusive: false }])}
              >
                Add a rate
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={saveTaxGroup} data-guide-id="masters.tax.save">
                {editingTaxGroup ? 'Save the group' : 'Add the group'}
              </button>
              {editingTaxGroup && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setEditingTaxGroup(null);
                    setTaxGroupName('');
                    setTaxRates([{ rate_name: 'GST', rate: 0, inclusive: false }]);
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
          <div className="field span-2">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Tax group</th>
                  <th>Rates</th>
                  <th>Products</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {taxGroups.length === 0 && (
                  <tr>
                    <td colSpan={4}>No tax group yet.</td>
                  </tr>
                )}
                {taxGroups.map((g) => (
                  <tr key={g.id}>
                    <td>{g.name}</td>
                    <td>{g.rates.map((r) => `${r.rate_name} ${r.rate}%`).join(', ')}</td>
                    <td>{g.product_count}</td>
                    <td>
                      <button type="button" className="btn btn-sm" onClick={() => editTaxGroup(g)}>
                        Edit
                      </button>{' '}
                      <button type="button" className="btn btn-sm" onClick={() => void removeTaxGroup(g.id)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── the bundles ─────────────────────────────────────────────────── */}
      {tab === 'bundles' && (
        <div className="form-grid">
          <label className="field">
            <span>{editingBundle ? 'Bundle name' : 'New bundle'}</span>
            <input value={bundleName} onChange={(e) => setBundleName(e.target.value)} placeholder="e.g. Morning Combo" data-guide-id="masters.bundle.name" />
          </label>
          <label className="field">
            <span>Barcode</span>
            <input
              value={bundleBarcode}
              onChange={(e) => setBundleBarcode(e.target.value)}
              placeholder="scan it to sell the bundle"
              data-guide-id="masters.bundle.barcode"
            />
          </label>
          <label className="field">
            <span>Bundle price</span>
            <KeyboardInput
              type="number"
              value={bundlePrice}
              onChange={(e) => setBundlePrice(e.target.value)}
              data-guide-id="masters.bundle.price"
            />
          </label>
          <div className="field">
            <span />
            <button type="button" className="btn btn-primary" onClick={saveBundle} data-guide-id="masters.bundle.save">
              {editingBundle ? 'Save the bundle' : 'Add the bundle'}
            </button>
          </div>

          <div className="field span-2">
            <span>Products in this bundle</span>
            {editingBundle ? (
              <>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Qty</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {bundleItems.length === 0 && (
                      <tr>
                        <td colSpan={3}>This bundle is empty — a bundle needs at least one product.</td>
                      </tr>
                    )}
                    {bundleItems.map((i) => (
                      <tr key={i.id}>
                        <td>{i.product_name ?? `#${i.product_id}`}</td>
                        <td>{i.qty}</td>
                        <td>
                          <button type="button" className="btn btn-sm" onClick={() => void removeBundleItem(i.id)}>
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="inline-row" style={{ marginTop: 8 }}>
                  <input
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="search a product to add"
                    data-guide-id="masters.bundle.item.search"
                  />
                  <KeyboardInput type="number" value={itemQty} onChange={(e) => setItemQty(e.target.value)} data-guide-id="masters.bundle.item.qty" />
                  <button type="button" className="btn btn-sm" onClick={searchProducts} data-guide-id="masters.bundle.item.find">
                    Search
                  </button>
                </div>
                {productResults.length > 0 && (
                  <table className="tbl" style={{ marginTop: 6 }}>
                    <tbody>
                      {productResults.map((p) => (
                        <tr key={p.id}>
                          <td>{p.name}</td>
                          <td>
                            <button type="button" className="btn btn-sm" onClick={() => void addBundleItem(p.id)} data-guide-id="masters.bundle.item.add">
                              Add
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : (
              <p className="muted">Save the bundle first, then put the products in it.</p>
            )}
          </div>

          <div className="field span-2">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Bundle</th>
                  <th>Barcode</th>
                  <th>Price</th>
                  <th>Products</th>
                  <th>Can sell</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {bundles.length === 0 && (
                  <tr>
                    <td colSpan={6}>No bundle yet.</td>
                  </tr>
                )}
                {bundles.map((g) => (
                  <tr key={g.id}>
                    <td>{g.name}</td>
                    <td>{g.barcode ?? '—'}</td>
                    <td>{g.sale_price}</td>
                    <td>{g.item_count}</td>
                    <td>{g.available}</td>
                    <td>
                      <button type="button" className="btn btn-sm" onClick={() => void openBundle(g)} data-guide-id="masters.bundle.open">
                        Open
                      </button>{' '}
                      <button type="button" className="btn btn-sm" onClick={() => void removeBundle(g.id)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
