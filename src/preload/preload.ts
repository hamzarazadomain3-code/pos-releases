import { contextBridge, ipcRenderer } from 'electron';
import type { PosBridge, PrintSaleOptions, PrintPreviewLabels, BackupSchedule, CurrencyInput, CurrencySettings, ExchangeRateInput, SyncOperation } from '../shared/types';
import type { ClientGuideLanguage, ClientGuideOpenResult } from '../shared/clientGuide';

// The browser build substitutes a shim for the `electron` module
// (cloud/web/electron-browser.ts). It tags its ipcRenderer object with
// `__platform: 'web'`; the real Electron object has no such property. This is a
// synchronous field on purpose: the renderer must know the platform on its FIRST
// render (the shortcut map and Billing's fixed keys are built then), so an IPC
// round-trip would race.
const platform: 'desktop' | 'web' =
  (ipcRenderer as unknown as { __platform?: string }).__platform === 'web' ? 'web' : 'desktop';

const bridge: PosBridge = {
  app: {
    platform,
    getVersion: () => ipcRenderer.invoke('app:get-version'),
    quit: () => ipcRenderer.invoke('app:quit'),
    onOpenSupportRecovery: (callback: () => void) => {
      const listener = () => callback();
      ipcRenderer.on('open-support-recovery', listener);
      return () => ipcRenderer.removeListener('open-support-recovery', listener);
    },
    // The client guide (Help -> Client Guide (PDF), and the F1 dialog).
    // The main process resolves the file and opens it; the browser build
    // opens the website copy. The result says what happened — it never throws.
    openClientGuide: (language?: 'auto' | ClientGuideLanguage) =>
      ipcRenderer.invoke('guide:open', language ?? 'auto') as Promise<ClientGuideOpenResult>,
  },
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    install: () => ipcRenderer.invoke('updater:install'),
    getState: () => ipcRenderer.invoke('updater:getState'),
    onStatus: (callback: (status: { state: string; detail?: string }) => void) => {
      const listener = (_e: unknown, status: { state: string; detail?: string }) => callback(status);
      ipcRenderer.on('updater:status', listener);
      return () => ipcRenderer.removeListener('updater:status', listener);
    },
  },
  inventory: {
    list: (search?: string, includeInactive?: boolean, categoryId?: number, stockStatus?: 'in_stock' | 'low_stock' | 'out_of_stock' | 'negative_stock' | 'below_cost', supplierId?: number, expiryFrom?: string, expiryTo?: string) =>
      ipcRenderer.invoke('inventory:list', search, includeInactive, categoryId, stockStatus, supplierId, expiryFrom, expiryTo),
    get: (id: number) => ipcRenderer.invoke('inventory:get', id),
    getByBarcode: (barcode: string) => ipcRenderer.invoke('inventory:getByBarcode', barcode),
    create: (input) => ipcRenderer.invoke('inventory:create', input),
    update: (id: number, input) => ipcRenderer.invoke('inventory:update', id, input),
    remove: (id: number) => ipcRenderer.invoke('inventory:remove', id),
    adjustStock: (productId: number, changeQty: number, reason: string, refType?: string | null, refId?: number | null) =>
      ipcRenderer.invoke('inventory:adjustStock', productId, changeQty, reason, refType, refId),
    movements: (productId?: number) => ipcRenderer.invoke('inventory:movements', productId),
    getBatches: (productId: number) => ipcRenderer.invoke('inventory:getBatches', productId),
    getUnits: (productId: number) => ipcRenderer.invoke('inventory:getUnits', productId),
    lowStock: () => ipcRenderer.invoke('inventory:lowStock'),
    categories: () => ipcRenderer.invoke('inventory:categories'),
    createCategory: (name: string) => ipcRenderer.invoke('inventory:createCategory', name),
    units: () => ipcRenderer.invoke('inventory:units'),
    generateBarcode: () => Promise.resolve(generateEan13Local()),
  },
  stockLedger: {
    get: (query: unknown) => ipcRenderer.invoke('stockLedger:get', query),
  },
  // ── Stock Adjustment (manual correction + CSV/XLSX import) ──
  stockAdjustment: {
    list: (opts?: { productId?: number; limit?: number }) => ipcRenderer.invoke('stockAdjustment:list', opts),
    listImports: (limit?: number) => ipcRenderer.invoke('stockAdjustment:listImports', limit),
    adjust: (input) => ipcRenderer.invoke('stockAdjustment:adjust', input),
    previewImport: (fileName: string, payload: unknown) =>
      ipcRenderer.invoke('stockAdjustment:previewImport', fileName, payload),
    import: (payload) => ipcRenderer.invoke('stockAdjustment:import', payload),
    saveTemplate: () => ipcRenderer.invoke('stockAdjustment:saveTemplate'),
    exportCsv: (opts?: { productId?: number; limit?: number }) =>
      ipcRenderer.invoke('stockAdjustment:exportCsv', opts),
  },
  productDimensions: {
    masters: () => ipcRenderer.invoke('productDimensions:masters'),
    companies: () => ipcRenderer.invoke('productDimensions:companies'),
    createCompany: (name: string) => ipcRenderer.invoke('productDimensions:createCompany', name),
    renameCompany: (id: number, name: string) =>
      ipcRenderer.invoke('productDimensions:renameCompany', id, name),
    deleteCompany: (id: number) => ipcRenderer.invoke('productDimensions:deleteCompany', id),
    subCategories: (categoryId?: number | null) =>
      ipcRenderer.invoke('productDimensions:subCategories', categoryId),
    createSubCategory: (categoryId: number | null, name: string) =>
      ipcRenderer.invoke('productDimensions:createSubCategory', categoryId, name),
    renameSubCategory: (id: number, name: string) =>
      ipcRenderer.invoke('productDimensions:renameSubCategory', id, name),
    deleteSubCategory: (id: number) => ipcRenderer.invoke('productDimensions:deleteSubCategory', id),
    taxGroups: () => ipcRenderer.invoke('productDimensions:taxGroups'),
    createTaxGroup: (name: string, rates) =>
      ipcRenderer.invoke('productDimensions:createTaxGroup', name, rates),
    updateTaxGroup: (id: number, name: string, rates) =>
      ipcRenderer.invoke('productDimensions:updateTaxGroup', id, name, rates),
    deleteTaxGroup: (id: number) => ipcRenderer.invoke('productDimensions:deleteTaxGroup', id),
    groups: () => ipcRenderer.invoke('productDimensions:groups'),
    groupByBarcode: (barcode: string) =>
      ipcRenderer.invoke('productDimensions:groupByBarcode', barcode),
    createGroup: (input) => ipcRenderer.invoke('productDimensions:createGroup', input),
    updateGroup: (id: number, input) => ipcRenderer.invoke('productDimensions:updateGroup', id, input),
    deleteGroup: (id: number) => ipcRenderer.invoke('productDimensions:deleteGroup', id),
    groupItems: (groupId: number) => ipcRenderer.invoke('productDimensions:groupItems', groupId),
    addGroupItem: (groupId: number, productId: number, qty: number) =>
      ipcRenderer.invoke('productDimensions:addGroupItem', groupId, productId, qty),
    updateGroupItem: (id: number, qty: number) =>
      ipcRenderer.invoke('productDimensions:updateGroupItem', id, qty),
    removeGroupItem: (id: number) => ipcRenderer.invoke('productDimensions:removeGroupItem', id),
    groupTaxRate: (groupId: number) => ipcRenderer.invoke('productDimensions:groupTaxRate', groupId),
    groupsForProduct: (productId: number) =>
      ipcRenderer.invoke('productDimensions:groupsForProduct', productId),
    expandBundle: (groupId: number, qty: number, price: number, discount?: number, tax?: number) =>
      ipcRenderer.invoke('productDimensions:expandBundle', groupId, qty, price, discount, tax),
  },
  warehouses: {
    list: () => ipcRenderer.invoke('warehouses:list'),
    create: (name: string) => ipcRenderer.invoke('warehouses:create', name),
    update: (id: number, name: string) => ipcRenderer.invoke('warehouses:update', id, name),
    delete: (id: number) => ipcRenderer.invoke('warehouses:delete', id),
    setDefault: (id: number) => ipcRenderer.invoke('warehouses:setDefault', id),
    stock: (productId: number) => ipcRenderer.invoke('warehouses:stock', productId),
    adjustStock: (productId: number, warehouseId: number, changeQty: number, reason: string) =>
      ipcRenderer.invoke('warehouses:adjustStock', productId, warehouseId, changeQty, reason),
    transfers: (from?: number, to?: number, status?: string) =>
      ipcRenderer.invoke('warehouses:transfers', from, to, status),
    createTransfer: (input) => ipcRenderer.invoke('warehouses:createTransfer', input),
    receiveTransfer: (id: number) => ipcRenderer.invoke('warehouses:receiveTransfer', id),
    cancelTransfer: (id: number) => ipcRenderer.invoke('warehouses:cancelTransfer', id),
  },
  serials: {
    list: (productId?: number, warehouseId?: number, status?: string) =>
      ipcRenderer.invoke('serials:list', productId, warehouseId, status),
    add: (serial: string, productId: number, warehouseId: number) =>
      ipcRenderer.invoke('serials:add', serial, productId, warehouseId),
    addBatch: (serials: string[], productId: number, warehouseId: number) =>
      ipcRenderer.invoke('serials:addBatch', serials, productId, warehouseId),
    remove: (serial: string, productId: number) =>
      ipcRenderer.invoke('serials:remove', serial, productId),
    assignToSale: (serials: string[], productId: number, saleItemId: number) =>
      ipcRenderer.invoke('serials:assignToSale', serials, productId, saleItemId),
    releaseFromSale: (saleItemId: number) =>
      ipcRenderer.invoke('serials:releaseFromSale', saleItemId),
    availableCount: (productId: number, warehouseId?: number) =>
      ipcRenderer.invoke('serials:availableCount', productId, warehouseId),
  },
  sales: {
    create: (input) => ipcRenderer.invoke('sales:create', input),
    get: (id: number) => ipcRenderer.invoke('sales:get', id),
    list: (from?: string, to?: string, includeVoided?: boolean, customerId?: number, userId?: number, paymentMode?: string, productId?: number, minAmount?: number, maxAmount?: number, saleNo?: string, sortBy?: 'date' | 'amount' | 'saleNo', sortOrder?: 'asc' | 'desc', onlyMySales?: boolean, status?: 'completed' | 'voided' | 'held' | 'returned' | 'all') => ipcRenderer.invoke('sales:list', from, to, includeVoided, customerId, userId, paymentMode, productId, minAmount, maxAmount, saleNo, sortBy, sortOrder, onlyMySales, status),
    void: (id: number, reason: string) => ipcRenderer.invoke('sales:void', id, reason),
    nextInvoiceNo: () => ipcRenderer.invoke('sales:nextInvoiceNo'),
    hold: (kind: 'held' | 'quotation', label: string, data: unknown) =>
      ipcRenderer.invoke('sales:hold', kind, label, data),
    heldBills: (kind?: 'held' | 'quotation') => ipcRenderer.invoke('sales:heldBills', kind),
    getHeld: (id: number) => ipcRenderer.invoke('sales:getHeld', id),
    resumeHeld: (id: number) => ipcRenderer.invoke('sales:resumeHeld', id),
    deleteHeld: (id: number, reason?: string) => ipcRenderer.invoke('sales:deleteHeld', id, reason),
  },
  history: {
    defaults: () => ipcRenderer.invoke('history:defaults'),
    list: (filters: unknown, page?: number, pageSize?: number) =>
      ipcRenderer.invoke('history:list', filters, page, pageSize),
    counts: (filters: unknown) => ipcRenderer.invoke('history:counts', filters),
    summary: (filters: unknown) => ipcRenderer.invoke('history:summary', filters),
    openHeldCount: () => ipcRenderer.invoke('history:openHeld'),
    detail: (eventId: number) => ipcRenderer.invoke('history:detail', eventId),
    print: (filters: unknown) => ipcRenderer.invoke('history:print', filters),
    presetRange: (preset: string) => ipcRenderer.invoke('history:presetRange', preset),
  },
  customers: {
    list: () => ipcRenderer.invoke('customers:list'),
    create: (name: string, phone?: string, openingBalance?: number) =>
      ipcRenderer.invoke('customers:create', name, phone, openingBalance),
    ledger: (customerId: number) => ipcRenderer.invoke('customers:ledger', customerId),
    receivePayment: (customerId: number, amount: number, mode: string, note?: string) =>
      ipcRenderer.invoke('customers:receivePayment', customerId, amount, mode, note),
    setCreditLimit: (customerId: number, limit: number) =>
      ipcRenderer.invoke('customers:setCreditLimit', customerId, limit),
    get: (id: number) => ipcRenderer.invoke('customers:get', id),
    save: (input: unknown, id?: number | null) => ipcRenderer.invoke('customers:save', input, id ?? null),
    deactivate: (id: number) => ipcRenderer.invoke('customers:deactivate', id),
    reactivate: (id: number) => ipcRenderer.invoke('customers:reactivate', id),
    remove: (id: number) => ipcRenderer.invoke('customers:remove', id),
    merge: (sourceId: number, targetId: number) => ipcRenderer.invoke('customers:merge', sourceId, targetId),
    findDuplicates: (opts: unknown) => ipcRenderer.invoke('customers:findDuplicates', opts),
  },
  udhaar: {
    ledger: (customerId: number) => ipcRenderer.invoke('udhaar:ledger', customerId),
    printStatement: (customerId: number, from?: string, to?: string, paper?: 'a4' | 'thermal80' | 'thermal58') =>
      ipcRenderer.invoke('udhaar:printStatement', customerId, from, to, paper),
    previewStatement: (customerId: number, from?: string, to?: string, paper?: 'a4' | 'thermal80' | 'thermal58', labels?: PrintPreviewLabels) =>
      ipcRenderer.invoke('udhaar:previewStatement', customerId, from, to, paper, labels),
    exportStatementPdf: (customerId: number, from?: string, to?: string, paper?: 'a4' | 'thermal80' | 'thermal58') =>
      ipcRenderer.invoke('udhaar:exportStatementPdf', customerId, from, to, paper),
    shareStatement: (customerId: number, from?: string, to?: string, phone?: string) =>
      ipcRenderer.invoke('udhaar:shareStatement', customerId, from, to, phone),
    lookupItem: (code: string) => ipcRenderer.invoke('udhaar:lookupItem', code),
    searchItems: (term: string) => ipcRenderer.invoke('udhaar:searchItems', term),
    createEntry: (input: unknown) => ipcRenderer.invoke('udhaar:createEntry', input),
    catalogList: () => ipcRenderer.invoke('udhaar:catalogList'),
    catalogUpsert: (item: unknown) => ipcRenderer.invoke('udhaar:catalogUpsert', item),
    catalogDelete: (id: number) => ipcRenderer.invoke('udhaar:catalogDelete', id),
    catalogExport: () => ipcRenderer.invoke('udhaar:catalogExport'),
    catalogImport: () => ipcRenderer.invoke('udhaar:catalogImport'),
    catalogExportData: () => ipcRenderer.invoke('udhaar:catalogExportData'),
    catalogImportFromData: (text: string) => ipcRenderer.invoke('udhaar:catalogImportFromData', text),
    printEntrySlip: (transactionId: number, paper?: 'thermal80' | 'thermal58') =>
      ipcRenderer.invoke('udhaar:printEntrySlip', transactionId, paper),
    shareEntrySlip: (transactionId: number, phone?: string) =>
      ipcRenderer.invoke('udhaar:shareEntrySlip', transactionId, phone),
    aging: () => ipcRenderer.invoke('udhaar:aging'),
    remind: (customerId: number, phone?: string) => ipcRenderer.invoke('udhaar:remind', customerId, phone),
    writeOff: (customerId: number, amount: number, note?: string) =>
      ipcRenderer.invoke('udhaar:writeOff', customerId, amount, note),
  },
  // BayLan Label Scale barcode handlers
  scaleBarcode: {
    parse: (barcode: string) => ipcRenderer.invoke('scaleBarcode:parse', barcode),
    isScaleItem: (barcode: string) => ipcRenderer.invoke('scaleBarcode:isScaleItem', barcode),
    listPluMappings: () => ipcRenderer.invoke('scaleBarcode:listPluMappings'),
  },
  settings: {
    getAll: () => ipcRenderer.invoke('settings:getAll'),
    set: (key: string, value: string) => ipcRenderer.invoke('settings:set', key, value),
    chooseCloudFolder: () => ipcRenderer.invoke('settings:chooseCloudFolder'),
  },
  printing: {
    // ── Documents ──
    printSale: (saleId: number, template?: string, opts?: { copies?: number; duplicate?: boolean; amendedVersion?: boolean; kickDrawer?: boolean }) => ipcRenderer.invoke('printing:printSale', saleId, template, opts),
    printLabel: (productId: number, copies?: number) => ipcRenderer.invoke('printing:printLabel', productId, copies),
    printBarcodeLabel: (productId: number, copies?: number) => ipcRenderer.invoke('printing:printBarcodeLabel', productId, copies),
    printBarcodeBatch: (productIds: number[], size?: string, copies?: number) => ipcRenderer.invoke('printing:printBarcodeBatch', productIds, size, copies),
    previewBarcodeBatch: (productIds: number[], size?: string, copies?: number, labels?: PrintPreviewLabels) => ipcRenderer.invoke('printing:previewBarcodeBatch', productIds, size, copies, labels),
    printBarcodeBatchWithOptions: (productIds: number[], size?: string, copies?: number, options?: { printer?: string; xOffset?: number; yOffset?: number; mirror?: boolean; rotation?: number; template?: unknown; run?: unknown }) => ipcRenderer.invoke('printing:printBarcodeBatchWithOptions', productIds, size, copies, options),
    exportLabelBatchToPDF: (productIds: number[], template: unknown, size?: string, copies?: number, run?: unknown) => ipcRenderer.invoke('printing:exportLabelBatchToPDF', productIds, template, size, copies, run),
    exportLabelBatchToPNG: (productIds: number[], template: unknown, size?: string, copies?: number, run?: unknown) => ipcRenderer.invoke('printing:exportLabelBatchToPNG', productIds, template, size, copies, run),
    printCalibrationLabel: (size: string) => ipcRenderer.invoke('printing:printCalibrationLabel', size),
    openCashDrawer: () => ipcRenderer.invoke('printing:openCashDrawer'),
    previewReceipt: (saleId: number, template?: string, opts?: { copies?: number; duplicate?: boolean }) => ipcRenderer.invoke('printing:previewReceipt', saleId, template, opts),
    reprintLastReceipt: () => ipcRenderer.invoke('printing:reprintLastReceipt'),
    previewInvoice: (saleId: number, opts?: PrintSaleOptions) =>
      ipcRenderer.invoke('printing:previewInvoice', saleId, opts),
    // Phase 5: X/Z reports
    printXReport: (shiftId?: number) => ipcRenderer.invoke('printing:printXReport', shiftId),
    printZReport: () => ipcRenderer.invoke('printing:printZReport'),
    previewXReport: (shiftId?: number) => ipcRenderer.invoke('printing:previewXReport', shiftId),
    previewZReport: () => ipcRenderer.invoke('printing:previewZReport'),
    printInvoice: (saleId: number) => ipcRenderer.invoke('printing:printInvoice', saleId),
    printDrawerSummary: (data: { opening_cash: number; closing_cash: number; cash_sales: number; card_sales: number; udhaar_sales: number; other_payments: number; cash_refunds: number; cash_in: number; cash_out: number; cash_expenses: number; expected_cash: number; actual_cash: number; variance: number; opened_at: string; closed_at: string; cashier: string; notes?: string }) => ipcRenderer.invoke('printing:printDrawerSummary', data),
    // ── Printer selection ──
    getPrinters: () => ipcRenderer.invoke('printing:getPrinters'),
    getPrinterSettings: () => ipcRenderer.invoke('printing:getPrinterSettings'),
    setPrinter: (slot: string, printer: string) => ipcRenderer.invoke('printing:setPrinter', slot, printer),
    setPaper: (slot: string, paper: string) => ipcRenderer.invoke('printing:setPaper', slot, paper),
    setLabelLayout: (layout: string) => ipcRenderer.invoke('printing:setLabelLayout', layout),
    printTestSheet: (paper?: string) => ipcRenderer.invoke('printing:printTestSheet', paper),
    // Web only: the browser shim intercepts this channel (`cloud:print`) and
    // prints a sample receipt with a 10 cm ruler through the web print document.
    printWebTest: () => ipcRenderer.invoke('printing:printWebTest'),
  },
  receipt: {
    getTemplates: () => ipcRenderer.invoke('receipt:getTemplates'),
    sendSms: (saleId: number, phone: string) => ipcRenderer.invoke('receipt:sendSms', saleId, phone),
    sendEmail: (saleId: number, email: string) => ipcRenderer.invoke('receipt:sendEmail', saleId, email),
    getDesign: () => ipcRenderer.invoke('receipt:design:get'),
    setDesign: (design: unknown, enabled?: boolean) => ipcRenderer.invoke('receipt:design:set', design, enabled),
    resetDesign: () => ipcRenderer.invoke('receipt:design:reset'),
    previewDesign: (design: unknown, paper: string, sample?: string) =>
      ipcRenderer.invoke('receipt:design:preview', design, paper, sample),
    getLibrary: () => ipcRenderer.invoke('receipt:library:get'),
    setLibrary: (library: unknown) => ipcRenderer.invoke('receipt:library:set', library),
    testDesign: (design: unknown, paper: string, copies?: number, draft?: boolean) =>
      ipcRenderer.invoke('receipt:design:test', design, paper, copies, draft),
  },
  licensing: {
    activate: (key: string) => ipcRenderer.invoke('licensing:activate', key),
    check: () => ipcRenderer.invoke('licensing:check'),
    trialStatus: () => ipcRenderer.invoke('licensing:trialStatus')
  },
  reports: {
    dashboard: () => ipcRenderer.invoke('reports:dashboard'),
    metrics: (options: { from: string; to: string; prevFrom: string; prevTo: string; branchId?: number | null }) =>
      ipcRenderer.invoke('dashboard:metrics', options),
    expiringSoon: (days?: number) => ipcRenderer.invoke('reports:expiringSoon', days),
    salesReport: (from?: string, to?: string) => ipcRenderer.invoke('reports:salesReport', from, to),
    profitLoss: (from?: string, to?: string) => ipcRenderer.invoke('reports:profitLoss', from, to),
    bestSellers: (from?: string, to?: string, limit?: number) => ipcRenderer.invoke('reports:bestSellers', from, to, limit),
    stockValuation: () => ipcRenderer.invoke('reports:stockValuation'),
    oversoldItems: () => ipcRenderer.invoke('reports:oversoldItems'),
    belowCostItems: () => ipcRenderer.invoke('reports:belowCostItems'),
    expenses: (from?: string, to?: string) => ipcRenderer.invoke('reports:expenses', from, to),
    addExpense: (input) => ipcRenderer.invoke('reports:addExpense', input),
    deleteExpense: (id: number) => ipcRenderer.invoke('reports:deleteExpense', id),
    getDailySalesTrend: (from?: string, to?: string) => ipcRenderer.invoke('reports:getDailySalesTrend', from, to),
    getDailySalesTrendDaily: (from?: string, to?: string) => ipcRenderer.invoke('reports:getDailySalesTrendDaily', from, to),
    getTopProducts: (limit?: number, from?: string, to?: string) => ipcRenderer.invoke('reports:getTopProducts', limit, from, to),
    getDailyStats: (from?: string, to?: string) => ipcRenderer.invoke('reports:getDailyStats', from, to),
    getReceiptSettings: () => ipcRenderer.invoke('reports:getReceiptSettings'),
    updateReceiptSetting: (key: string, value: string) => ipcRenderer.invoke('reports:updateReceiptSetting', key, value),
    getSalesAnalysis: (from?: string, to?: string) => ipcRenderer.invoke('reports:getSalesAnalysis', from, to),
    getProductPerformance: (from?: string, to?: string) => ipcRenderer.invoke('reports:getProductPerformance', from, to),
    getCustomerAnalysis: () => ipcRenderer.invoke('reports:getCustomerAnalysis'),
    getInventoryAnalysis: () => ipcRenderer.invoke('reports:getInventoryAnalysis'),
    getFinancialReport: (from?: string, to?: string) => ipcRenderer.invoke('reports:getFinancialReport', from, to),
    getTaxReport: (from?: string, to?: string) => ipcRenderer.invoke('reports:getTaxReport', from, to),
    getDailyClosing: (date: string) => ipcRenderer.invoke('reports:getDailyClosing', date),
    exportReportPDF: (reportType: string, data: unknown) => ipcRenderer.invoke('reports:exportReportPDF', reportType, data),
    exportReportExcel: (reportType: string, data: unknown) => ipcRenderer.invoke('reports:exportReportExcel', reportType, data),
  },
  whatsapp: {
    getStatus: () => ipcRenderer.invoke('whatsapp:status'),
    start: () => ipcRenderer.invoke('whatsapp:start'),
    send: (phone: string, text: string) => ipcRenderer.invoke('whatsapp:send', phone, text),
    sendSaleReceipt: (saleId: number, phone?: string) => ipcRenderer.invoke('whatsapp:sendSaleReceipt', saleId, phone),
    onQr: (callback: (qr: string | null) => void) => {
      const listener = (_e: unknown, qr: string | null) => callback(qr);
      ipcRenderer.on('whatsapp:qr', listener);
      return () => ipcRenderer.removeListener('whatsapp:qr', listener);
    },
    onStatus: (callback: (status: { connected: boolean; phone?: string | null; error?: string | null }) => void) => {
      const listener = (_e: unknown, status: { connected: boolean; phone?: string | null; error?: string | null }) => callback(status);
      ipcRenderer.on('whatsapp:status', listener);
      return () => ipcRenderer.removeListener('whatsapp:status', listener);
    },
  },
  activity: {
    list: (limit?: number) => ipcRenderer.invoke('activity:list', limit),
  },
  auth: {
    verify: (username: string, password: string) => ipcRenderer.invoke('auth:verify', username, password),
    login: (username: string, password: string) => ipcRenderer.invoke('auth:login', username, password),
    loginWithPin: (pin: string) => ipcRenderer.invoke('auth:loginWithPin', pin),
    logout: () => ipcRenderer.invoke('auth:logout'),
    currentUser: () => ipcRenderer.invoke('auth:currentUser'),
    refreshSession: () => ipcRenderer.invoke('auth:refreshSession'),
    verifyForUser: (userId: number, secret: string) => ipcRenderer.invoke('auth:verifyForUser', userId, secret),
    getSecurityPolicy: () => ipcRenderer.invoke('auth:getSecurityPolicy'),
    defaultPasswordActive: () => ipcRenderer.invoke('auth:defaultPasswordActive'),
  },
  recovery: {
    getStatus: (userId: number) => ipcRenderer.invoke('recovery:getStatus', userId),
    setSecurity: (userId: number, question: string, answer: string) =>
      ipcRenderer.invoke('recovery:setSecurity', userId, question, answer),
    clearSecurity: (userId: number) => ipcRenderer.invoke('recovery:clearSecurity', userId),
    ownerCode: () => ipcRenderer.invoke('recovery:ownerCode'),
    rotateCode: () => ipcRenderer.invoke('recovery:rotateCode'),
    getQuestion: (username: string) => ipcRenderer.invoke('recovery:getQuestion', username),
    verifyAnswer: (username: string, answer: string) => ipcRenderer.invoke('recovery:verifyAnswer', username, answer),
    supportInfo: () => ipcRenderer.invoke('recovery:supportInfo'),
    verifySupportCode: (code: string) => ipcRenderer.invoke('recovery:verifySupportCode', code),
    setNewPassword: (username: string, newPassword: string) =>
      ipcRenderer.invoke('recovery:setNewPassword', username, newPassword),
  },
  users: {
    list: () => ipcRenderer.invoke('users:list'),
    create: (input) => ipcRenderer.invoke('users:create', input),
    update: (id: number, input) => ipcRenderer.invoke('users:update', id, input),
    remove: (id: number) => ipcRenderer.invoke('users:remove', id),
  },
  shifts: {
    open: (openingCash: number) => ipcRenderer.invoke('shifts:open', openingCash),
    close: (id: number, countedCash: number, notes?: string) => ipcRenderer.invoke('shifts:close', id, countedCash, notes),
    forceClose: (id: number, countedCash?: number, notes?: string) =>
      ipcRenderer.invoke('shifts:forceClose', id, countedCash, notes),
    current: () => ipcRenderer.invoke('shifts:current'),
    list: () => ipcRenderer.invoke('shifts:list'),
    get: (id: number) => ipcRenderer.invoke('shifts:get', id),
  },

  // Phase F — HR-Lite. Every channel is owner-gated in the main process.
  hr: {
    employees: () => ipcRenderer.invoke('hr:employees:list'),
    createEmployee: (input) => ipcRenderer.invoke('hr:employees:create', input),
    updateEmployee: (id: number, input) => ipcRenderer.invoke('hr:employees:update', id, input),
    setEmployeeStatus: (id: number, status) => ipcRenderer.invoke('hr:employees:setStatus', id, status),
    structures: () => ipcRenderer.invoke('hr:structures:list'),
    createStructure: (input) => ipcRenderer.invoke('hr:structures:create', input),
    updateStructure: (id: number, input) => ipcRenderer.invoke('hr:structures:update', id, input),
    deleteStructure: (id: number) => ipcRenderer.invoke('hr:structures:delete', id),
    attendance: (from: string, to: string) => ipcRenderer.invoke('hr:attendance:list', from, to),
    setAttendance: (input) => ipcRenderer.invoke('hr:attendance:set', input),
    advances: (employeeId?: number) => ipcRenderer.invoke('hr:advances:list', employeeId),
    createAdvance: (input) => ipcRenderer.invoke('hr:advances:create', input),
    deleteAdvance: (id: number) => ipcRenderer.invoke('hr:advances:delete', id),
    payrollRuns: () => ipcRenderer.invoke('hr:payroll:list'),
    payrollRun: (id: number) => ipcRenderer.invoke('hr:payroll:get', id),
    createPayrollRun: (month: string) => ipcRenderer.invoke('hr:payroll:create', month),
    recalculatePayrollRun: (id: number) => ipcRenderer.invoke('hr:payroll:recalculate', id),
    lockPayrollRun: (id: number) => ipcRenderer.invoke('hr:payroll:lock', id),
    unlockPayrollRun: (id: number) => ipcRenderer.invoke('hr:payroll:unlock', id),
    postPayrollRun: (id: number) => ipcRenderer.invoke('hr:payroll:post', id),
    deletePayrollRun: (id: number) => ipcRenderer.invoke('hr:payroll:delete', id),
    previewPayslip: (lineId: number, paper?: 'a4' | 'thermal80', labels?) =>
      ipcRenderer.invoke('hr:payslip:preview', lineId, paper, labels),
    printPayslip: (lineId: number, paper?: 'a4' | 'thermal80') =>
      ipcRenderer.invoke('hr:payslip:print', lineId, paper),
  },

  // Phase H — E-Receipt, QR, Customer Display. Owner-gated in main process.
  qr: {
    buildVerificationUrl: (invoiceNo: string, total: number, date: string) =>
      ipcRenderer.invoke('qr:buildVerificationUrl', invoiceNo, total, date),
    verifySignature: (invoiceNo: string, total: number, date: string, sig: string) =>
      ipcRenderer.invoke('qr:verifySignature', invoiceNo, total, date, sig),
    getSecret: () => ipcRenderer.invoke('qr:getSecret'),
  },
  eReceipt: {
    generatePdf: (saleId: number) => ipcRenderer.invoke('eReceipt:generatePdf', saleId),
    generatePdfWithQr: (saleId: number) => ipcRenderer.invoke('eReceipt:generatePdfWithQr', saleId),
  },
  customerDisplay: {
    ensure: () => ipcRenderer.invoke('customer-display:ensure'),
    updateCart: (cart: { items: any[]; total: number; customer?: string }) =>
      ipcRenderer.invoke('customer-display:updateCart', cart),
    showThankYou: (sale: { invoice_no: string; total: number; payment_mode: string }) =>
      ipcRenderer.invoke('customer-display:showThankYou', sale),
    clear: () => ipcRenderer.invoke('customer-display:clear'),
    isEnabled: () => ipcRenderer.invoke('customer-display:isEnabled'),
    dispose: () => ipcRenderer.invoke('customer-display:dispose'),
  },

  // Phase I — Multi-Currency (behind setting, OFF by default). Owner-gated in main.
  currency: {
    list: () => ipcRenderer.invoke('currency:list'),
    create: (input: CurrencyInput) => ipcRenderer.invoke('currency:create', input),
    update: (code: string, input: Partial<CurrencyInput>) => ipcRenderer.invoke('currency:update', code, input),
    delete: (code: string) => ipcRenderer.invoke('currency:delete', code),
    setBase: (code: string) => ipcRenderer.invoke('currency:setBase', code),
    rates: (from?: string, to?: string, date?: string) => ipcRenderer.invoke('currency:rates', from, to, date),
    setRate: (input: ExchangeRateInput) => ipcRenderer.invoke('currency:setRate', input),
    convert: (amount: number, from: string, to: string, date?: string) => ipcRenderer.invoke('currency:convert', amount, from, to, date),
    settings: () => ipcRenderer.invoke('currency:settings'),
    updateSettings: (input: Partial<CurrencySettings>) => ipcRenderer.invoke('currency:updateSettings', input),
    base: () => ipcRenderer.invoke('currency:base'),
    symbol: (code: string) => ipcRenderer.invoke('currency:symbol', code),
    enabled: () => ipcRenderer.invoke('currency:enabled'),
  },

  // Phase J — Restaurant Module (behind the `restaurant` feature toggle, OFF by default).
  restaurant: {
    enabled: () => ipcRenderer.invoke('restaurant:enabled'),
    tables: () => ipcRenderer.invoke('restaurant:tables:list'),
    createTable: (input: { name: string; zone?: string; capacity?: number; x?: number; y?: number }) => ipcRenderer.invoke('restaurant:tables:create', input),
    updateTable: (id: number, input: { name?: string; zone?: string; capacity?: number; status?: string; x?: number; y?: number }) => ipcRenderer.invoke('restaurant:tables:update', id, input),
    deleteTable: (id: number) => ipcRenderer.invoke('restaurant:tables:delete', id),
    orders: (status?: string, tableId?: number) => ipcRenderer.invoke('restaurant:orders:list', status, tableId),
    getOrder: (id: number) => ipcRenderer.invoke('restaurant:orders:get', id),
    getOrderItems: (orderId: number) => ipcRenderer.invoke('restaurant:orders:items', orderId),
    createOrder: (input: { table_id: number; customer_name?: string; customer_phone?: string; covers?: number }) => ipcRenderer.invoke('restaurant:orders:create', input),
    addOrderItem: (orderId: number, input: { product_id: number; qty: number; price: number; unit?: string; discount_percent?: number; tax_percent?: number; modifier_notes?: string }) => ipcRenderer.invoke('restaurant:orders:addItem', orderId, input),
    updateOrderStatus: (orderId: number, status: 'open' | 'held' | 'paid' | 'cancelled') => ipcRenderer.invoke('restaurant:orders:updateStatus', orderId, status),
    payOrder: (orderId: number, payments: Array<{ mode: string; amount: number; reference?: string; tip_amount?: number }>) => ipcRenderer.invoke('restaurant:orders:pay', orderId, payments),
    splitOrder: (fromOrderId: number, itemsToMove: Array<{ item_id: number; new_table_id: number }>) => ipcRenderer.invoke('restaurant:orders:split', fromOrderId, itemsToMove),
    mergeOrders: (fromOrderId: number, toOrderId: number) => ipcRenderer.invoke('restaurant:orders:merge', fromOrderId, toOrderId),
    kotTemplates: () => ipcRenderer.invoke('restaurant:kot:list'),
    createKotTemplate: (input: { name: string; printer_key?: string; copies?: number; header_text?: string; footer_text?: string }) => ipcRenderer.invoke('restaurant:kot:create', input),
    updateKotTemplate: (id: number, input: { name?: string; printer_key?: string; copies?: number; header_text?: string; footer_text?: string; show_modifiers?: 0 | 1; show_qty?: 0 | 1; show_table?: 0 | 1; show_time?: 0 | 1 }) => ipcRenderer.invoke('restaurant:kot:update', id, input),
    deleteKotTemplate: (id: number) => ipcRenderer.invoke('restaurant:kot:delete', id),
    printKot: (orderId: number, templateId?: number) => ipcRenderer.invoke('restaurant:kot:print', orderId, templateId),
  },

  /** Phase K — the cloud sync foundation (the queue + the applier, OFF by default). */
  sync: {
    enabled: () => ipcRenderer.invoke('sync:enabled'),
    status: () => ipcRenderer.invoke('sync:status'),
    pending: (limit?: number) => ipcRenderer.invoke('sync:pending', limit),
    record: (entity: string, id: number, op?: 'upsert' | 'delete') => ipcRenderer.invoke('sync:record', entity, id, op),
    apply: (operations: SyncOperation[]) => ipcRenderer.invoke('sync:apply', operations),
    markSent: (opIds: string[], serverTime?: string | null) => ipcRenderer.invoke('sync:markSent', opIds, serverTime),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('sync:setEnabled', enabled),
    setClockOffset: (offsetMs: number) => ipcRenderer.invoke('sync:setClockOffset', offsetMs),
  },

  /** Renderer crashes reach the rotating app log (Phase F, D99). */
  log: {
    rendererError: (message: string, stack?: string) =>
      ipcRenderer.invoke('log:rendererError', message, stack),
  },

  backup: {
    run: () => ipcRenderer.invoke('backup:run'),
    restore: () => ipcRenderer.invoke('backup:restore'),
    getSchedule: () => ipcRenderer.invoke('backup:getSchedule'),
    setSchedule: (schedule: Partial<BackupSchedule>) => ipcRenderer.invoke('backup:setSchedule', schedule),
    setPassphrase: (passphrase: string) => ipcRenderer.invoke('backup:setPassphrase', passphrase),
    clearPassphrase: () => ipcRenderer.invoke('backup:clearPassphrase'),
    getStatus: () => ipcRenderer.invoke('backup:getStatus'),
    runNow: () => ipcRenderer.invoke('backup:runNow'),
  },
  exportData: {
    saveCsv: (defaultName: string, headers: string[], rows: (string | number)[][]) =>
      ipcRenderer.invoke('export:saveCsv', defaultName, headers, rows),
    saveXlsx: (defaultName: string, sheets: { name: string; headers: string[]; rows: (string | number | null)[][] }[]) =>
      ipcRenderer.invoke('export:saveXlsx', defaultName, sheets),
  },
  excel: {
    exportProducts: (filters?: { search?: string; includeInactive?: boolean; categoryId?: number; stockStatus?: 'in_stock' | 'low_stock' | 'out_of_stock' | 'negative_stock'; supplierId?: number; expiryFrom?: string; expiryTo?: string }) => ipcRenderer.invoke('excel:exportProducts', filters),
    exportSales: (from?: string, to?: string) => ipcRenderer.invoke('excel:exportSales', from, to),
    exportCustomers: (filters?: { status?: 'paid' | 'pending' | 'all'; from?: string; to?: string }) => ipcRenderer.invoke('excel:exportCustomers', filters),
    exportUdhaarStatement: (customerId: number, from?: string, to?: string) => ipcRenderer.invoke('excel:exportUdhaarStatement', customerId, from, to),
    exportPurchaseOrders: (filters?: { status?: string; from?: string; to?: string; supplierId?: number }) => ipcRenderer.invoke('excel:exportPurchaseOrders', filters),
    exportExpenses: (from?: string, to?: string) => ipcRenderer.invoke('excel:exportExpenses', from, to),
    downloadTemplate: () => ipcRenderer.invoke('excel:downloadTemplate'),
    importProducts: () => ipcRenderer.invoke('excel:importProducts'),
    importProductsFromData: (data: string) => ipcRenderer.invoke('excel:importProductsFromData', data),
  },
  purchases: {
    suppliers: () => ipcRenderer.invoke('purchases:suppliers'),
    createSupplier: (name: string, phone?: string, address?: string) =>
      ipcRenderer.invoke('purchases:createSupplier', name, phone, address),
    listOrders: (status?: string, from?: string, to?: string, supplierId?: number) => ipcRenderer.invoke('purchases:orders', status, from, to, supplierId),
    getOrder: (id: number) => ipcRenderer.invoke('purchases:getOrder', id),
    createOrder: (supplierId: number, items, options?) =>
      ipcRenderer.invoke('purchases:createOrder', supplierId, items, options),
    receiveOrder: (id: number, lines?: { item_id?: number; product_id?: number; qty: number }[]) =>
      ipcRenderer.invoke('purchases:receiveOrder', id, lines),
    cancelOrder: (id: number, reason?: string) => ipcRenderer.invoke('purchases:cancelOrder', id, reason),
    ledger: (supplierId: number) => ipcRenderer.invoke('purchases:ledger', supplierId),
    paySupplier: (supplierId: number, amount: number, mode: string, note?: string) =>
      ipcRenderer.invoke('purchases:paySupplier', supplierId, amount, mode, note),
    priceHistory: (productId: number) => ipcRenderer.invoke('purchases:priceHistory', productId),
    // ── the Purchase Order screen: the LIVE inventory master data ──
    productRow: (productId: number) => ipcRenderer.invoke('purchases:productRow', productId),
    lowStockProducts: (limit?: number) => ipcRenderer.invoke('purchases:lowStockProducts', limit),
    supplierProducts: (supplierId: number, limit?: number) =>
      ipcRenderer.invoke('purchases:supplierProducts', supplierId, limit),
    lastPurchase: (productId: number) => ipcRenderer.invoke('purchases:lastPurchase', productId),
    poSettings: () => ipcRenderer.invoke('purchases:poSettings'),
    // Phase 3 — import (Excel / CSV)
    importPickFile: () => ipcRenderer.invoke('purchases:importPickFile'),
    importParse: (filePath: string) => ipcRenderer.invoke('purchases:importParse', filePath),
    importParseData: (fileName: string, payload: string) => ipcRenderer.invoke('purchases:importParseData', fileName, payload),
    importTemplate: () => ipcRenderer.invoke('purchases:importTemplate'),
    importConfirm: (payload) => ipcRenderer.invoke('purchases:importConfirm', payload),
    importUndo: (importId?: number) => ipcRenderer.invoke('purchases:importUndo', importId),
    importLast: () => ipcRenderer.invoke('purchases:importLast'),
    importLog: (limit?: number) => ipcRenderer.invoke('purchases:importLog', limit),
    printOrder: (id: number, paper?: 'a4' | 'a5' | 'thermal80' | 'thermal58') =>
      ipcRenderer.invoke('purchases:printOrder', id, paper),
    previewOrder: (id: number, paper?: 'a4' | 'a5' | 'thermal80' | 'thermal58', labels?: PrintPreviewLabels) =>
      ipcRenderer.invoke('purchases:previewOrder', id, paper, labels),
    shareOrder: (id: number) => ipcRenderer.invoke('purchases:shareOrder', id),
    saveOrderText: (id: number) => ipcRenderer.invoke('purchases:saveOrderText', id),
  },
  // ── Phase B: Smart Reorder (purchase suggestions) ──
  reorder: {
    list: (opts?) => ipcRenderer.invoke('reorder:list', opts),
    count: () => ipcRenderer.invoke('reorder:count'),
    settings: () => ipcRenderer.invoke('reorder:settings'),
    setSettings: (patch) => ipcRenderer.invoke('reorder:setSettings', patch),
    createOrders: (items, opts?) => ipcRenderer.invoke('reorder:createOrders', items, opts),
  },
  // ── Purchase Return + Payment Out + bulk Payment In (Phase 6, M6.C) ──
  purchaseReturns: {
    create: (input) => ipcRenderer.invoke('purchaseReturns:create', input),
    list: (supplierId?: number) => ipcRenderer.invoke('purchaseReturns:list', supplierId),
    get: (id: number) => ipcRenderer.invoke('purchaseReturns:get', id),
    lines: (purchaseOrderId?: number | null, supplierId?: number | null) =>
      ipcRenderer.invoke('purchaseReturns:lines', purchaseOrderId, supplierId),
    returnableQty: (purchaseItemId: number) =>
      ipcRenderer.invoke('purchaseReturns:returnableQty', purchaseItemId),
  },
  payments: {
    // the payment OUT (paying a supplier what the shop owes)
    out: (input) => ipcRenderer.invoke('payments:out', input),
    outList: (supplierId?: number) => ipcRenderer.invoke('payments:outList', supplierId),
    outModes: () => ipcRenderer.invoke('payments:outModes'),
    // the bulk payment IN (collecting from a whole AREA of customers)
    areas: () => ipcRenderer.invoke('payments:areas'),
    areaCreate: (name: string) => ipcRenderer.invoke('payments:areaCreate', name),
    areaRename: (id: number, name: string) => ipcRenderer.invoke('payments:areaRename', id, name),
    areaDelete: (id: number) => ipcRenderer.invoke('payments:areaDelete', id),
    customerArea: (customerId: number, areaId: number | null) =>
      ipcRenderer.invoke('payments:customerArea', customerId, areaId),
    areaCustomers: (areaId?: number | null) => ipcRenderer.invoke('payments:areaCustomers', areaId),
    bulkIn: (input) => ipcRenderer.invoke('payments:bulkIn', input),
    batches: (limit?: number) => ipcRenderer.invoke('payments:batches', limit),
    batchItems: (batchId: number) => ipcRenderer.invoke('payments:batchItems', batchId),
  },
  returns: {
    create: (input) => ipcRenderer.invoke('returns:create', input),
    createBill: (input) => ipcRenderer.invoke('returns:createBill', input),
    list: (from?: string, to?: string, customerId?: number, productId?: number) => ipcRenderer.invoke('returns:list', from, to, customerId, productId),
    get: (id: number) => ipcRenderer.invoke('returns:get', id),
    createCashRefund: (amount: number, reason?: string, mode?: string) =>
      ipcRenderer.invoke('returns:createCashRefund', amount, reason, mode),
    listCashRefunds: (from?: string, to?: string) => ipcRenderer.invoke('returns:listCashRefunds', from, to),
  },
  billAmend: {
    getView: (saleId: number) => ipcRenderer.invoke('billAmend:getView', saleId),
    list: (saleId: number) => ipcRenderer.invoke('billAmend:list', saleId),
    customer: (input) => ipcRenderer.invoke('billAmend:customer', input),
    payments: (input) => ipcRenderer.invoke('billAmend:payments', input),
    notes: (input) => ipcRenderer.invoke('billAmend:notes', input),
    items: (input) => ipcRenderer.invoke('billAmend:items', input),
  },
  audits: {
    create: () => ipcRenderer.invoke('audits:create'),
    list: () => ipcRenderer.invoke('audits:list'),
    listPaginated: (page?: number, pageSize?: number, from?: string, to?: string, userId?: number, status?: 'in_progress' | 'completed' | 'cancelled') =>
      ipcRenderer.invoke('audits:listPaginated', page, pageSize, from, to, userId, status),
    get: (id: number) => ipcRenderer.invoke('audits:get', id),
    saveCounts: (auditId: number, counts) => ipcRenderer.invoke('audits:saveCounts', auditId, counts),
    cancel: (auditId: number) => ipcRenderer.invoke('audits:cancel', auditId),
    complete: (auditId: number) => ipcRenderer.invoke('audits:complete', auditId),
    discard: (auditId: number) => ipcRenderer.invoke('audits:discard', auditId),
  },
   promotions: {
    list: () => ipcRenderer.invoke('promotions:list'),
    create: (input) => ipcRenderer.invoke('promotions:create', input),
    update: (id: number, input) => ipcRenderer.invoke('promotions:update', id, input),
    remove: (id: number) => ipcRenderer.invoke('promotions:remove', id),
    resolve: (items) => ipcRenderer.invoke('promotions:resolve', items),
  },
  inventoryReports: {
    purchaseHistory: (productId?: number, dateRange?: { start: string; end: string }) =>
      ipcRenderer.invoke('inventoryReports:purchaseHistory', productId, dateRange),
    dailyInventory: (date: string) => ipcRenderer.invoke('inventoryReports:dailyInventory', date),
    weeklyInventory: (weekStart: string, weekEnd: string) =>
      ipcRenderer.invoke('inventoryReports:weeklyInventory', weekStart, weekEnd),
    monthlyInventory: (year: number, month: number) =>
      ipcRenderer.invoke('inventoryReports:monthlyInventory', year, month),
    supplierMetrics: (supplierId?: number) => ipcRenderer.invoke('inventoryReports:supplierMetrics', supplierId),
    productPurchaseSummary: (productId: number, months?: number) =>
      ipcRenderer.invoke('inventoryReports:productPurchaseSummary', productId, months),
    createDailySnapshot: (date: string) => ipcRenderer.invoke('inventoryReports:createDailySnapshot', date),
    addPurchaseOrder: (supplierId: number, items: any[], notes?: string) =>
      ipcRenderer.invoke('inventoryReports:addPurchaseOrder', supplierId, items, notes),
  },
  profitability: {
    daily: (date: string) => ipcRenderer.invoke('profitability:daily', date),
    weekly: (start: string, end: string) => ipcRenderer.invoke('profitability:weekly', start, end),
    monthly: (year: number, month: number) => ipcRenderer.invoke('profitability:monthly', year, month),
    category: (start: string, end: string) => ipcRenderer.invoke('profitability:category', start, end),
    lowProfit: (threshold?: number) => ipcRenderer.invoke('profitability:lowProfit', threshold),
    topProfit: (limit?: number, days?: number) => ipcRenderer.invoke('profitability:topProfit', limit, days),
    worstPerforming: (limit?: number, days?: number) =>
      ipcRenderer.invoke('profitability:worstPerforming', limit, days),
    breakEven: () => ipcRenderer.invoke('profitability:breakEven'),
    computePeriod: (date: string) => ipcRenderer.invoke('profitability:computePeriod', date),
  },
  sidebar: {
    badges: () => ipcRenderer.invoke('sidebar:badges'),
  },
  alerts: {
    getAll: () => ipcRenderer.invoke('alerts:getAll'),
    getUnread: () => ipcRenderer.invoke('alerts:getUnread'),
    markAsRead: (id: number) => ipcRenderer.invoke('alerts:markAsRead', id),
    resolve: (id: number, action: string) => ipcRenderer.invoke('alerts:resolve', id, action),
    checkNow: () => ipcRenderer.invoke('alerts:checkNow'),
    sendWhatsApp: () => ipcRenderer.invoke('alerts:sendWhatsApp'),
    sendDailySummary: () => ipcRenderer.invoke('alerts:sendDailySummary'),
  },
  cashDrawer: {
    open: (shiftId: number, openingCash: number) => ipcRenderer.invoke('cashDrawer:open', shiftId, openingCash),
    close: (shiftId: number, closingCash: number, notes?: string) => ipcRenderer.invoke('cashDrawer:close', shiftId, closingCash, notes),
    getCurrent: (shiftId: number) => ipcRenderer.invoke('cashDrawer:getCurrent', shiftId),
    getBreakdown: (shiftId: number) => ipcRenderer.invoke('cashDrawer:getBreakdown', shiftId),
    history: (shiftId?: number) => ipcRenderer.invoke('cashDrawer:history', shiftId),
  },
  admin: {
    shortcuts: {
      getAll: () => ipcRenderer.invoke('admin:shortcuts:getAll'),
      update: (action: string, key: string) => ipcRenderer.invoke('admin:shortcuts:update', action, key),
      setActive: (action: string, isActive: boolean) =>
        ipcRenderer.invoke('admin:shortcuts:setActive', action, isActive),
      add: (action: string, key: string) => ipcRenderer.invoke('admin:shortcuts:add', action, key),
      reset: () => ipcRenderer.invoke('admin:shortcuts:reset'),
    },
    features: {
      getAll: () => ipcRenderer.invoke('admin:features:getAll'),
      toggle: (name: string) => ipcRenderer.invoke('admin:features:toggle', name),
      isEnabled: (name: string) => ipcRenderer.invoke('admin:features:isEnabled', name),
    },
    roles: {
      getAll: () => ipcRenderer.invoke('admin:roles:getAll'),
      create: (name: string, description?: string) => ipcRenderer.invoke('admin:roles:create', name, description),
      update: (id: number, data: { name?: string; description?: string }) => ipcRenderer.invoke('admin:roles:update', id, data),
      delete: (id: number) => ipcRenderer.invoke('admin:roles:delete', id),
      getPermissions: (roleId: number) => ipcRenderer.invoke('admin:roles:getPermissions', roleId),
      setPermissions: (roleId: number, permissions: { permission_name: string; is_allowed: boolean }[]) => ipcRenderer.invoke('admin:roles:setPermissions', roleId, permissions),
    },
    settings: {
      getAll: () => ipcRenderer.invoke('admin:settings:getAll'),
      get: (key: string) => ipcRenderer.invoke('admin:settings:get', key),
      set: (key: string, value: string) => ipcRenderer.invoke('admin:settings:set', key, value),
      setBatch: (settings: Record<string, string>) => ipcRenderer.invoke('admin:settings:setBatch', settings),
      resetDefaults: () => ipcRenderer.invoke('admin:settings:resetDefaults'),
      onChange: (cb: () => void) => {
        const handler = () => cb();
        ipcRenderer.on('admin:settings:changed', handler);
        return () => { ipcRenderer.removeListener('admin:settings:changed', handler); };
      },
    },
    activity: {
      getAll: (filters?: { from?: string; to?: string; user_id?: number; action?: string; limit?: number; offset?: number }) => ipcRenderer.invoke('admin:activity:getAll', filters),
      clear: (retentionDays: number) => ipcRenderer.invoke('admin:activity:clear', retentionDays),
    },
    users: {
      getAll: () => ipcRenderer.invoke('admin:users:getAll'),
      resetPassword: (userId: number, newPassword: string) => ipcRenderer.invoke('admin:users:resetPassword', userId, newPassword),
    },
    systemHealth: () => ipcRenderer.invoke('admin:systemHealth'),
    testData: {
      preview: () => ipcRenderer.invoke('admin:testData:preview'),
      remove: (confirmText: string) => ipcRenderer.invoke('admin:testData:remove', confirmText),
    },
  },
  twoFactor: {
    isEnabled: () => ipcRenderer.invoke('2fa:isEnabled'),
    method: () => ipcRenderer.invoke('2fa:method'),
    generateOtp: (userId: number) => ipcRenderer.invoke('2fa:generateOtp', userId),
    verifyOtp: (userId: number, code: string) => ipcRenderer.invoke('2fa:verifyOtp', userId, code),
  },
  // The assistant. The key stays in the main process — the renderer only ever
  // sees whether a key is set and its last four characters.
  assistant: {
    getSettings: () => ipcRenderer.invoke('assistant:getSettings'),
    saveSettings: (patch) => ipcRenderer.invoke('assistant:saveSettings', patch),
    setKey: (key: string) => ipcRenderer.invoke('assistant:setKey', key),
    testConnection: () => ipcRenderer.invoke('assistant:testConnection'),
    activity: () => ipcRenderer.invoke('assistant:activity'),
    send: (request) => ipcRenderer.invoke('assistant:send', request),
    cancel: () => ipcRenderer.invoke('assistant:cancel'),
    pendingList: () => ipcRenderer.invoke('assistant:pendingList'),
    pendingConfirm: (id) => ipcRenderer.invoke('assistant:pendingConfirm', id),
    pendingCancel: (id) => ipcRenderer.invoke('assistant:pendingCancel', id),
    proactive: () => ipcRenderer.invoke('assistant:proactive'),
    optOut: (optedOut) =>
      optedOut === undefined
        ? ipcRenderer.invoke('assistant:optOut')
        : ipcRenderer.invoke('assistant:optOut', optedOut),
    // The voice: the recorded audio goes to the app's own offline recogniser
    // (it never leaves the computer) and the words come back.
    transcribe: (wavBase64: string) => ipcRenderer.invoke('assistant:transcribe', wavBase64),
    voiceSupport: () => ipcRenderer.invoke('assistant:voiceSupport'),
  },
  email: {
    send: (options: { to: string | string[]; subject: string; text?: string; html?: string }) => ipcRenderer.invoke('email:send', options),
    sendDailyReport: () => ipcRenderer.invoke('email:sendDailyReport'),
  },
  quotations: {
    list: (filters?: { status?: string; customer_id?: number; from_date?: string; to_date?: string; search?: string }) =>
      ipcRenderer.invoke('quotations:list', filters),
    get: (id: number) => ipcRenderer.invoke('quotations:get', id),
    create: (input: any) => ipcRenderer.invoke('quotations:create', input),
    updateStatus: (id: number, status: string) => ipcRenderer.invoke('quotations:updateStatus', id, status),
    delete: (id: number) => ipcRenderer.invoke('quotations:delete', id),
    convertToSale: (id: number, actorUserId: number) => ipcRenderer.invoke('quotations:convertToSale', id, actorUserId),
    expireOld: () => ipcRenderer.invoke('quotations:expireOld'),
  },
  templates: {
    list: (type?: string) => ipcRenderer.invoke('templates:list', type),
    get: (id: number) => ipcRenderer.invoke('templates:get', id),
    getDefault: (type: string) => ipcRenderer.invoke('templates:getDefault', type),
    create: (input: any) => ipcRenderer.invoke('templates:create', input),
    update: (id: number, input: any) => ipcRenderer.invoke('templates:update', id, input),
    delete: (id: number) => ipcRenderer.invoke('templates:delete', id),
    duplicate: (id: number, newName: string) => ipcRenderer.invoke('templates:duplicate', id, newName),
  },
  variants: {
    list: (productId: number) => ipcRenderer.invoke('variants:list', productId),
    get: (id: number) => ipcRenderer.invoke('variants:get', id),
    findByBarcode: (barcode: string) => ipcRenderer.invoke('variants:findByBarcode', barcode),
    create: (input: any) => ipcRenderer.invoke('variants:create', input),
    update: (id: number, input: any) => ipcRenderer.invoke('variants:update', id, input),
    delete: (id: number) => ipcRenderer.invoke('variants:delete', id),
    autoGenerate: (input: any) => ipcRenderer.invoke('variants:autoGenerate', input),
  },
  attributes: {
    list: () => ipcRenderer.invoke('attributes:list'),
    getValues: (attributeId: number) => ipcRenderer.invoke('attributes:getValues', attributeId),
    create: (name: string) => ipcRenderer.invoke('attributes:create', name),
    addValue: (attributeId: number, value: string) => ipcRenderer.invoke('attributes:addValue', attributeId, value),
  },
  credits: {
    check: (customerId: number, additionalAmount?: number) => ipcRenderer.invoke('credits:check', customerId, additionalAmount),
    setCustomerLimit: (customerId: number, limit: number, blockOnExceed: boolean, reason?: string, warningThresholdPct?: number) =>
      ipcRenderer.invoke('credits:setCustomerLimit', customerId, limit, blockOnExceed, reason, warningThresholdPct),
    setSupplierLimit: (supplierId: number, limit: number, blockOnExceed: boolean, warningThresholdPct?: number) =>
      ipcRenderer.invoke('credits:setSupplierLimit', supplierId, limit, blockOnExceed, warningThresholdPct),
    history: (customerId: number, limit?: number) => ipcRenderer.invoke('credits:history', customerId, limit),
    listRisks: () => ipcRenderer.invoke('credits:listRisks'),
  },
  branches: {
    list: () => ipcRenderer.invoke('branches:list'),
    get: (id: number) => ipcRenderer.invoke('branches:get', id),
    getDefault: () => ipcRenderer.invoke('branches:getDefault'),
    getCurrent: () => ipcRenderer.invoke('branches:getCurrent'),
    create: (input: any) => ipcRenderer.invoke('branches:create', input),
    update: (id: number, input: any) => ipcRenderer.invoke('branches:update', id, input),
    delete: (id: number) => ipcRenderer.invoke('branches:delete', id),
    setCurrent: (branchId: number) => ipcRenderer.invoke('branches:setCurrent', branchId),
  },
  transfers: {
    party: {
      list: () => ipcRenderer.invoke('transfers:party:list'),
      create: (input: any) => ipcRenderer.invoke('transfers:party:create', input),
    },
    bank: {
      listAccounts: () => ipcRenderer.invoke('transfers:bank:accounts'),
      createAccount: (input: any) => ipcRenderer.invoke('transfers:bank:createAccount', input),
      list: () => ipcRenderer.invoke('transfers:bank:list'),
      create: (input: any) => ipcRenderer.invoke('transfers:bank:create', input),
    },
  },
  fifo: {
    isEnabled: () => ipcRenderer.invoke('fifo:isEnabled'),
    isStrict: () => ipcRenderer.invoke('fifo:isStrict'),
    availableBatches: (productId: number) => ipcRenderer.invoke('fifo:availableBatches', productId),
    allocate: (productId: number, qty: number) => ipcRenderer.invoke('fifo:allocate', productId, qty),
    stockReport: (productId?: number) => ipcRenderer.invoke('fifo:stockReport', productId),
  },
  commissions: {
    rules: () => ipcRenderer.invoke('commissions:rules'),
    createRule: (input: any) => ipcRenderer.invoke('commissions:createRule', input),
    updateRule: (id: number, input: any) => ipcRenderer.invoke('commissions:updateRule', id, input),
    deleteRule: (id: number) => ipcRenderer.invoke('commissions:deleteRule', id),
    salesmen: () => ipcRenderer.invoke('commissions:salesmen'),
    calculate: (saleId: number) => ipcRenderer.invoke('commissions:calculate', saleId),
    list: (filters?: { salesman_id?: number; status?: string; from?: string; to?: string }) => ipcRenderer.invoke('commissions:list', filters),
    updateStatus: (id: number, status: string, userId: number) => ipcRenderer.invoke('commissions:updateStatus', id, status, userId),
    summary: (salesmanId: number, from?: string, to?: string) => ipcRenderer.invoke('commissions:summary', salesmanId, from, to),
  },
  expenses: {
    categories: () => ipcRenderer.invoke('expenses:categories'),
    createCategory: (input: any) => ipcRenderer.invoke('expenses:createCategory', input),
    updateCategory: (id: number, input: any) => ipcRenderer.invoke('expenses:updateCategory', id, input),
    deleteCategory: (id: number) => ipcRenderer.invoke('expenses:deleteCategory', id),
    list: (filters?: { category_id?: number; user_id?: number; shift_id?: number; from?: string; to?: string; status?: string }) => ipcRenderer.invoke('expenses:list', filters),
    create: (input: any) => ipcRenderer.invoke('expenses:create', input),
    get: (id: number) => ipcRenderer.invoke('expenses:get', id),
    update: (id: number, input: any) => ipcRenderer.invoke('expenses:update', id, input),
    delete: (id: number) => ipcRenderer.invoke('expenses:delete', id),
    void: (id: number, reason?: string) => ipcRenderer.invoke('expenses:void', id, reason),
    summary: (from?: string, to?: string) => ipcRenderer.invoke('expenses:summary', from, to),
  },
  customReports: {
    list: (userId?: number) => ipcRenderer.invoke('reports:custom:list', userId),
    get: (id: number) => ipcRenderer.invoke('reports:custom:get', id),
    create: (input: any) => ipcRenderer.invoke('reports:custom:create', input),
    update: (id: number, input: any) => ipcRenderer.invoke('reports:custom:update', id, input),
    delete: (id: number) => ipcRenderer.invoke('reports:custom:delete', id),
    tables: () => ipcRenderer.invoke('reports:custom:tables'),
    schema: (table: string) => ipcRenderer.invoke('reports:custom:schema', table),
    execute: (id: number, limit?: number) => ipcRenderer.invoke('reports:custom:execute', id, limit),
    schedules: () => ipcRenderer.invoke('reports:custom:schedules'),
    createSchedule: (input: any) => ipcRenderer.invoke('reports:custom:createSchedule', input),
    updateSchedule: (id: number, input: any) => ipcRenderer.invoke('reports:custom:updateSchedule', id, input),
    deleteSchedule: (id: number) => ipcRenderer.invoke('reports:custom:deleteSchedule', id),
  },
};

function generateEan13Local(): string {
  const digits = '2' + String(Date.now()).slice(-4) + Array.from({ length: 7 }, (_, i) => (i + Date.now()) % 10).join('');
  return digits.slice(0, 12);
}

contextBridge.exposeInMainWorld('api', bridge);