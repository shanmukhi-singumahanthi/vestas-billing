import React, { useState, useEffect, useMemo, useDeferredValue, lazy, Suspense } from 'react';
import {
  PackagePlus,
  Search,
  Plus,
  Trash2,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  History,
  FileSpreadsheet,
  ChevronDown,
  ChevronUp,
  X,
  Truck,
  Calendar,
} from 'lucide-react';
import { apiRequest } from '../utils/api';
import { formatCurrency, formatDateShort, exportToExcel } from '../utils/exportAndPdf';

const BillScannerModal = lazy(() => import('./BillScannerModal'));

function sanitizeIntInput(raw) {
  const str = String(raw ?? '').trim();
  if (str === '') return '';
  const digits = str.replace(/[^\d]/g, '');
  if (digits === '') return '';
  return digits.replace(/^0+(?=\d)/, '');
}

function sanitizeDecimalInput(raw, maxVal = null) {
  const str = String(raw ?? '').trim();
  if (str === '') return '';
  let cleaned = str.replace(/[^\d.]/g, '');
  const firstDot = cleaned.indexOf('.');
  if (firstDot !== -1) {
    cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
  }
  if (cleaned === '') return '';
  cleaned = cleaned.replace(/^0+(?=\d)/, '');
  if (maxVal !== null) {
    const num = parseFloat(cleaned);
    if (!isNaN(num) && num > maxVal) return String(maxVal);
  }
  return cleaned;
}

function PurchaseStepperInput({
  value,
  onChange,
  min = 0,
  max = Infinity,
  step = 1,
  decimal = false,
  placeholder = '',
  wrapperClass = 'w-20 border-slate-300 bg-white focus-within:border-emerald-600',
  inputClass = 'text-right font-semibold text-slate-800',
  borderDividerClass = 'border-slate-200',
  btnClass = 'text-slate-500 hover:bg-slate-100 hover:text-slate-900',
}) {
  const applyStep = (delta) => {
    const raw = String(value ?? '').trim();
    const curr = raw === '' ? (delta > 0 ? Math.max(0, min - step) : min) : parseFloat(raw);
    const base = isNaN(curr) ? 0 : curr;
    let next = +(base + delta).toFixed(decimal ? 2 : 0);
    if (next < min) next = min;
    if (next > max) next = max;
    onChange(String(next));
  };

  return (
    <div
      className={`inline-flex items-stretch rounded-lg border overflow-hidden transition ${wrapperClass}`}
    >
      <input
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            applyStep(step);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            applyStep(-step);
          }
        }}
        placeholder={placeholder}
        className={`min-w-0 flex-1 w-full px-1.5 py-1 bg-transparent outline-none ${inputClass}`}
      />
      <div className={`flex flex-col w-4 shrink-0 border-l ${borderDividerClass}`}>
        <button
          type="button"
          tabIndex={-1}
          onClick={() => applyStep(step)}
          aria-label="Increase"
          className={`flex-1 flex items-center justify-center leading-none border-b ${borderDividerClass} cursor-pointer select-none ${btnClass}`}
        >
          <ChevronUp className="w-2.5 h-2.5 stroke-[2.5]" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          onClick={() => applyStep(-step)}
          aria-label="Decrease"
          className={`flex-1 flex items-center justify-center leading-none cursor-pointer select-none ${btnClass}`}
        >
          <ChevronDown className="w-2.5 h-2.5 stroke-[2.5]" />
        </button>
      </div>
    </div>
  );
}

export default function PurchaseView({ products = [], settings = {}, onRefresh, user }) {
  const isWorker = user?.role === 'worker';
  const symbol = settings?.currency_symbol || '₹';

  const [subTab, setSubTab] = useState('entry'); // 'entry' | 'history'
  const [showBillScanner, setShowBillScanner] = useState(false);

  // Supplier / Purchase Header State
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [supplierGstin, setSupplierGstin] = useState('');
  const [purchaseNumber, setPurchaseNumber] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() => {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  });
  const [paymentMethod, setPaymentMethod] = useState('Credit');
  const [amountPaid, setAmountPaid] = useState('');
  const [notes, setNotes] = useState('');

  // Search & Catalog State
  const [searchQuery, setSearchQuery] = useState('');
  const [showCatalog, setShowCatalog] = useState(false);
  const deferredSearch = useDeferredValue(searchQuery);

  // New Medicine / New Batch Quick Add Form
  const [showNewForm, setShowNewForm] = useState(false);
  const [newMed, setNewMed] = useState({
    product_name: '',
    sku: '',
    batch_number: '',
    expiry_date: '2028-06-30',
    quantity: '10',
    free_quantity: '0',
    purchase_price: '',
    selling_price: '',
    mrp: '',
    gst_percentage: '5',
  });

  // Active Purchase Line Items
  const [items, setItems] = useState([]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Purchase History State
  const [purchases, setPurchases] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [expandedId, setExpandedId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const loadPurchases = async () => {
    setLoadingHistory(true);
    try {
      const data = await apiRequest('/api/purchases');
      setPurchases(Array.isArray(data) ? data : []);
    } catch {
      // ignore
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    loadPurchases();
  }, []);

  const filteredProducts = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.batch_number || '').toLowerCase().includes(q) ||
        (p.manufacturer || '').toLowerCase().includes(q)
    );
  }, [products, deferredSearch]);

  const addProductToPurchase = (product) => {
    setFeedback(null);
    setItems((prev) => {
      const idx = prev.findIndex((it) => Number(it.product_id) === Number(product.id));
      if (idx > -1) {
        const updated = [...prev];
        const curr = parseInt(updated[idx].quantity, 10) || 0;
        updated[idx] = { ...updated[idx], quantity: String(curr + 1) };
        return updated;
      }
      return [
        ...prev,
        {
          row_uid: `pur-${product.id}-${Date.now()}`,
          product_id: product.id,
          product_name: product.name,
          sku: product.sku || '',
          hsn_code: product.hsn_code || '3004',
          category: product.category || 'Tablets',
          manufacturer: product.manufacturer || '',
          pack_size: product.pack_size || '1*10',
          batch_number: product.batch_number || '',
          expiry_date: product.expiry_date || '2028-06-30',
          current_stock: Number(product.stock || 0),
          quantity: '10',
          free_quantity: '0',
          purchase_price: String(Number(product.purchase_price || 0)),
          selling_price: String(Number(product.selling_price || 0)),
          mrp: String(Number(product.mrp || 0)),
          gst_percentage: String(Number(product.gst_percentage ?? 5)),
        },
      ];
    });
  };

  const handleAddNewMedRow = (e) => {
    e.preventDefault();
    if (!newMed.product_name.trim() || !newMed.batch_number.trim()) {
      setFeedback({ type: 'error', text: 'Medicine Name and Batch Number are required.' });
      return;
    }
    setItems((prev) => [
      ...prev,
      {
        row_uid: `new-${Date.now()}`,
        product_id: `new-${Date.now()}`,
        product_name: newMed.product_name.trim(),
        sku: newMed.sku.trim(),
        hsn_code: '3004',
        category: 'Tablets',
        manufacturer: supplierName.trim(),
        pack_size: '1*10',
        batch_number: newMed.batch_number.trim(),
        expiry_date: newMed.expiry_date.trim() || '2028-06-30',
        current_stock: 0,
        quantity: newMed.quantity || '1',
        free_quantity: newMed.free_quantity || '0',
        purchase_price: newMed.purchase_price || '0',
        selling_price: newMed.selling_price || '0',
        mrp: newMed.mrp || '0',
        gst_percentage: newMed.gst_percentage || '5',
      },
    ]);
    setNewMed({
      product_name: '',
      sku: '',
      batch_number: '',
      expiry_date: '2028-06-30',
      quantity: '10',
      free_quantity: '0',
      purchase_price: '',
      selling_price: '',
      mrp: '',
      gst_percentage: '5',
    });
    setShowNewForm(false);
  };

  const updateItem = (rowUid, field, value) => {
    setItems((prev) =>
      prev.map((it) => {
        if (it.row_uid !== rowUid) return it;
        if (field === 'quantity' || field === 'free_quantity') {
          return { ...it, [field]: sanitizeIntInput(value) };
        }
        if (field === 'purchase_price' || field === 'selling_price' || field === 'mrp') {
          return { ...it, [field]: sanitizeDecimalInput(value) };
        }
        if (field === 'gst_percentage') {
          return { ...it, gst_percentage: sanitizeDecimalInput(value, 28) };
        }
        return { ...it, [field]: value };
      })
    );
  };

  const removeItem = (rowUid) => {
    setItems((prev) => prev.filter((it) => it.row_uid !== rowUid));
  };

  const resetPurchaseForm = () => {
    setSupplierName('');
    setSupplierPhone('');
    setSupplierGstin('');
    setPurchaseNumber('');
    setPaymentMethod('Credit');
    setAmountPaid('');
    setNotes('');
    setItems([]);
    setFeedback(null);
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let taxAmount = 0;
    let totalUnits = 0;

    const computedItems = items.map((it) => {
      const qty = Math.max(0, parseInt(it.quantity, 10) || 0);
      const freeQty = Math.max(0, parseInt(it.free_quantity, 10) || 0);
      const pts = Math.max(0, parseFloat(it.purchase_price || 0) || 0);
      const gstPct = Math.max(0, parseFloat(it.gst_percentage === '' ? 0 : it.gst_percentage) || 0);
      const taxable = +(pts * qty).toFixed(2);
      const gstAmt = +(taxable * (gstPct / 100)).toFixed(2);
      const lineTotal = +(taxable + gstAmt).toFixed(2);

      subtotal += taxable;
      taxAmount += gstAmt;
      totalUnits += qty + freeQty;

      return { ...it, taxable_amount: taxable, gst_amount: gstAmt, line_total: lineTotal };
    });

    subtotal = +subtotal.toFixed(2);
    taxAmount = +taxAmount.toFixed(2);
    const exactTotal = +(subtotal + taxAmount).toFixed(2);
    const grandTotal = Math.round(exactTotal);
    const roundOff = +(grandTotal - exactTotal).toFixed(2);
    const effectivePaid =
      amountPaid !== ''
        ? Math.max(0, parseFloat(amountPaid) || 0)
        : paymentMethod === 'Credit'
        ? 0
        : grandTotal;
    const balanceDue = Math.max(0, +(grandTotal - effectivePaid).toFixed(2));

    return {
      computedItems,
      subtotal,
      taxAmount,
      roundOff,
      grandTotal,
      totalUnits,
      effectivePaid,
      balanceDue,
    };
  }, [items, amountPaid, paymentMethod]);

  const handleSavePurchase = async () => {
    setFeedback(null);
    if (items.length === 0) {
      setFeedback({ type: 'error', text: 'Please add at least one medicine to record a purchase.' });
      return;
    }

    const emptyQtyItem = items.find(
      (it) => (parseInt(it.quantity, 10) || 0) + (parseInt(it.free_quantity, 10) || 0) <= 0
    );
    if (emptyQtyItem) {
      setFeedback({
        type: 'error',
        text: `Please enter Qty or Free quantity for "${emptyQtyItem.product_name}".`,
      });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        purchase_number: purchaseNumber.trim() || undefined,
        supplier_name: supplierName.trim() || 'Supplier',
        supplier_phone: supplierPhone.trim(),
        supplier_gstin: supplierGstin.trim(),
        payment_method: paymentMethod,
        amount_paid: totals.effectivePaid,
        notes: notes.trim(),
        purchase_date: purchaseDate ? new Date(`${purchaseDate}T12:00:00`).toISOString() : new Date().toISOString(),
        items: items.map((it) => ({
          ...it,
          quantity: Math.max(0, parseInt(it.quantity, 10) || 0),
          free_quantity: Math.max(0, parseInt(it.free_quantity, 10) || 0),
          purchase_price: Math.max(0, parseFloat(it.purchase_price || 0) || 0),
          selling_price: Math.max(0, parseFloat(it.selling_price || 0) || 0),
          mrp: Math.max(0, parseFloat(it.mrp || 0) || 0),
          gst_percentage: it.gst_percentage === '' ? 5 : Math.max(0, parseFloat(it.gst_percentage) || 0),
        })),
      };

      const saved = await apiRequest('/api/purchases', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      resetPurchaseForm();
      setFeedback({
        type: 'success',
        text: `Purchase Bill ${saved.purchase_number} saved! +${saved.total_units} units added to stock.`,
      });
      loadPurchases();
      if (onRefresh) onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to save purchase bill.' });
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePurchase = async (purch) => {
    const ok = window.confirm(
      `Delete Purchase Bill "${purch.purchase_number}" (${purch.supplier_name})?\n\nThis will reverse/deduct ${purch.total_units} unit(s) back out of inventory stock.`
    );
    if (!ok) return;

    setDeletingId(purch.id);
    setFeedback(null);
    try {
      await apiRequest(`/api/purchases/${purch.id}`, { method: 'DELETE' });
      setFeedback({
        type: 'success',
        text: `Deleted Purchase Bill ${purch.purchase_number} and reversed stock.`,
      });
      loadPurchases();
      if (onRefresh) onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to delete purchase bill.' });
    } finally {
      setDeletingId(null);
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return purchases;
    return purchases.filter(
      (p) =>
        (p.purchase_number || '').toLowerCase().includes(q) ||
        (p.supplier_name || '').toLowerCase().includes(q) ||
        (p.items || []).some((it) => (it.product_name || '').toLowerCase().includes(q))
    );
  }, [purchases, historySearch]);

  const historySummary = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    let totalValue = 0;
    let monthValue = 0;
    let totalUnits = 0;
    for (const p of purchases) {
      const val = Number(p.grand_total || 0);
      totalValue += val;
      totalUnits += Number(p.total_units || 0);
      if (new Date(p.purchase_date || p.created_at) >= monthStart) {
        monthValue += val;
      }
    }
    return { totalValue, monthValue, totalUnits, count: purchases.length };
  }, [purchases]);

  const handleExportHistory = () => {
    const rows = filteredHistory.map((p) => ({
      'Purchase Bill No': p.purchase_number,
      Date: formatDateShort(p.purchase_date || p.created_at),
      Supplier: p.supplier_name,
      GSTIN: p.supplier_gstin || '-',
      'Items Count': (p.items || []).length,
      'Units Added': Number(p.total_units || 0),
      Subtotal: Number(p.subtotal || 0),
      'GST Amt': Number(p.tax_amount || 0),
      'Grand Total': Number(p.grand_total || 0),
      'Payment Mode': p.payment_method,
      Status: p.payment_status,
    }));
    exportToExcel(rows, `Vestas_Purchase_History_${new Date().toISOString().slice(0, 10)}`);
  };

  const showResultsGrid = Boolean(searchQuery.trim() || showCatalog);

  return (
    <div className="space-y-4 w-full">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-emerald-200/80 shadow-2xs p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <Truck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Purchase (Stock Inward)
            </h2>
            <p className="text-xs text-slate-500">
              Record supplier purchase bills — automatically adds Qty + Free units to medicine batch stock
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200">
            <button
              type="button"
              onClick={() => setSubTab('entry')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                subTab === 'entry'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              + New Purchase Bill
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('history');
                loadPurchases();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 ${
                subTab === 'history'
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Purchase History ({purchases.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowBillScanner(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 hover:from-indigo-700 hover:to-sky-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-amber-300" />
            Scan Purchase Bill (OCR)
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between text-xs font-semibold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {subTab === 'entry' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="p-4 sm:p-5 space-y-4">
            {/* Supplier & Bill Details */}
            <div className="bg-emerald-50/50 rounded-xl p-3.5 border border-emerald-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Supplier / Company Name *
                </label>
                <input
                  type="text"
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g., Manufacturer / Stockist Name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold focus:border-emerald-600 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Supplier Bill / Invoice No
                </label>
                <input
                  type="text"
                  value={purchaseNumber}
                  onChange={(e) => setPurchaseNumber(e.target.value)}
                  placeholder="Auto: PUR-..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-emerald-800 focus:border-emerald-600 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Purchase Date
                </label>
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold focus:border-emerald-600 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Supplier GSTIN / Phone
                </label>
                <input
                  type="text"
                  value={supplierGstin}
                  onChange={(e) => setSupplierGstin(e.target.value)}
                  placeholder="Optional GSTIN"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:border-emerald-600 outline-none"
                />
              </div>
            </div>

            {/* Medicine Search Bar for Purchase */}
            <div className="rounded-xl border border-emerald-200/90 bg-slate-50/80 overflow-hidden">
              <div className="p-3 space-y-2.5">
                <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
                  <div className="flex items-center gap-2 shrink-0">
                    <PackagePlus className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="text-xs sm:text-sm font-bold text-slate-900">
                      Add Medicine to Purchase ({filteredProducts.length})
                    </span>
                  </div>
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && searchQuery.trim() && filteredProducts.length > 0) {
                          e.preventDefault();
                          addProductToPurchase(filteredProducts[0]);
                          setSearchQuery('');
                        }
                      }}
                      placeholder="Search existing medicine name, code (SKU), or batch to restock & press Enter..."
                      className="w-full pl-10 pr-8 py-2 text-xs sm:text-sm bg-white rounded-xl border border-slate-300 focus:border-emerald-600 outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowCatalog((prev) => !prev)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        showCatalog
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {showCatalog ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      <span>{showCatalog ? 'Hide All' : 'Browse All'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewForm((prev) => !prev)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{showNewForm ? 'Close New' : 'New Medicine / Batch'}</span>
                    </button>
                  </div>
                </div>

                {showNewForm && (
                  <form
                    onSubmit={handleAddNewMedRow}
                    className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2 text-xs"
                  >
                    <div className="font-bold text-emerald-900">
                      Add New Medicine or New Batch to Purchase Bill
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        required
                        value={newMed.product_name}
                        onChange={(e) => setNewMed({ ...newMed, product_name: e.target.value })}
                        placeholder="Medicine Name *"
                        className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold outline-none"
                      />
                      <input
                        type="text"
                        required
                        value={newMed.batch_number}
                        onChange={(e) => setNewMed({ ...newMed, batch_number: e.target.value })}
                        placeholder="Batch Number *"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono outline-none"
                      />
                      <input
                        type="text"
                        value={newMed.expiry_date}
                        onChange={(e) => setNewMed({ ...newMed, expiry_date: e.target.value })}
                        placeholder="Expiry YYYY-MM-DD"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <input
                        type="number"
                        min="0"
                        value={newMed.quantity}
                        onChange={(e) => setNewMed({ ...newMed, quantity: e.target.value })}
                        placeholder="Qty"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-bold outline-none"
                      />
                      <input
                        type="number"
                        min="0"
                        value={newMed.free_quantity}
                        onChange={(e) => setNewMed({ ...newMed, free_quantity: e.target.value })}
                        placeholder="Free"
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white outline-none"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={newMed.purchase_price}
                        onChange={(e) => setNewMed({ ...newMed, purchase_price: e.target.value })}
                        placeholder="PTS (₹)"
                        className="px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white outline-none"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={newMed.selling_price}
                        onChange={(e) => setNewMed({ ...newMed, selling_price: e.target.value })}
                        placeholder="PTR (₹)"
                        className="px-2.5 py-1.5 rounded-lg border border-sky-300 bg-white outline-none"
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={newMed.mrp}
                        onChange={(e) => setNewMed({ ...newMed, mrp: e.target.value })}
                        placeholder="MRP (₹)"
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        + Add Row
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {showResultsGrid && (
                <div className="border-t border-slate-200 max-h-72 overflow-y-auto p-2.5 bg-white">
                  {filteredProducts.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-400">
                      No matching medicine found. Click &quot;+ New Medicine / Batch&quot; above.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                      {filteredProducts.map((p) => (
                        <div
                          key={p.id}
                          onClick={() => addProductToPurchase(p)}
                          className="p-2.5 rounded-xl border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 flex items-center justify-between gap-2 cursor-pointer transition"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-xs text-slate-900 truncate">
                                {p.name}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px] font-bold text-slate-700">
                                {p.batch_number}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                              <span className="text-indigo-700">
                                PTS: {formatCurrency(p.purchase_price, symbol)}
                              </span>
                              <span className="text-sky-700">
                                PTR: {formatCurrency(p.selling_price, symbol)}
                              </span>
                              <span className="text-slate-600">
                                MRP: {formatCurrency(p.mrp, symbol)}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Current Stock: <strong className="text-emerald-700">{p.stock}</strong> • Exp: {p.expiry_date}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addProductToPurchase(p);
                            }}
                            className="w-8 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Purchase Line Items Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-100 text-slate-700 uppercase border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-2.5 font-semibold min-w-[175px]">Medicine Name</th>
                      <th className="py-2.5 px-2 font-semibold w-28">Batch & Exp</th>
                      <th className="py-2.5 px-1 font-semibold text-center w-16">Qty</th>
                      <th className="py-2.5 px-1 font-semibold text-center w-16 text-emerald-700 bg-emerald-50">Free</th>
                      <th className="py-2.5 px-1.5 font-semibold text-right w-22 text-indigo-800 bg-indigo-50/70">
                        PTS ({symbol})
                      </th>
                      <th className="py-2.5 px-1.5 font-semibold text-right w-22 text-sky-800 bg-sky-50/70">
                        PTR ({symbol})
                      </th>
                      <th className="py-2.5 px-1.5 font-semibold text-right w-22">MRP ({symbol})</th>
                      <th className="py-2.5 px-1.5 font-semibold text-right w-16">GST%</th>
                      <th className="py-2.5 px-2.5 font-semibold text-right min-w-[92px]">Total</th>
                      <th className="py-2.5 px-1.5 text-center w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {totals.computedItems.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-12 text-center text-slate-400">
                          Search a medicine above, click &quot;New Medicine / Batch&quot;, or use &quot;Scan Purchase Bill (OCR)&quot; to add stock.
                        </td>
                      </tr>
                    ) : (
                      totals.computedItems.map((it) => (
                        <tr key={it.row_uid} className="hover:bg-slate-50">
                          <td className="py-2 px-2.5">
                            <input
                              type="text"
                              value={it.product_name}
                              onChange={(e) => updateItem(it.row_uid, 'product_name', e.target.value)}
                              className="w-full px-2 py-1 font-bold text-slate-900 rounded-lg border border-slate-200 focus:border-emerald-600 outline-none"
                            />
                            <div className="text-[10px] text-slate-400 mt-0.5 pl-1">
                              Current Stock: {it.current_stock} → After Save:{' '}
                              <strong className="text-emerald-700">
                                {it.current_stock +
                                  (parseInt(it.quantity, 10) || 0) +
                                  (parseInt(it.free_quantity, 10) || 0)}
                              </strong>
                            </div>
                          </td>
                          <td className="py-2 px-2 space-y-1">
                            <input
                              type="text"
                              value={it.batch_number}
                              onChange={(e) => updateItem(it.row_uid, 'batch_number', e.target.value)}
                              placeholder="Batch"
                              className="w-24 px-1.5 py-0.5 font-mono text-[11px] rounded border border-slate-200 focus:border-emerald-600 outline-none"
                            />
                            <input
                              type="text"
                              value={it.expiry_date}
                              onChange={(e) => updateItem(it.row_uid, 'expiry_date', e.target.value)}
                              placeholder="YYYY-MM-DD"
                              className="w-24 px-1.5 py-0.5 text-[10px] text-slate-600 rounded border border-slate-200 focus:border-emerald-600 outline-none"
                            />
                          </td>
                          <td className="py-2 px-1 text-center">
                            <PurchaseStepperInput
                              value={it.quantity}
                              onChange={(val) => updateItem(it.row_uid, 'quantity', val)}
                              min={0}
                              step={1}
                              placeholder="Qty"
                              wrapperClass="w-18 border-slate-300 bg-white focus-within:border-emerald-600"
                              inputClass="text-center font-bold text-slate-900"
                            />
                          </td>
                          <td className="py-2 px-1 text-center">
                            <PurchaseStepperInput
                              value={it.free_quantity}
                              onChange={(val) => updateItem(it.row_uid, 'free_quantity', val)}
                              min={0}
                              step={1}
                              placeholder="Free"
                              wrapperClass="w-16 border-emerald-300 bg-emerald-50 focus-within:border-emerald-600"
                              inputClass="text-center font-bold text-emerald-800"
                              borderDividerClass="border-emerald-200"
                              btnClass="text-emerald-700 hover:bg-emerald-100"
                            />
                          </td>
                          <td className="py-2 px-1.5 text-right bg-indigo-50/30">
                            <PurchaseStepperInput
                              value={it.purchase_price}
                              onChange={(val) => updateItem(it.row_uid, 'purchase_price', val)}
                              min={0}
                              step={1}
                              decimal
                              placeholder="PTS"
                              wrapperClass="w-22 border-indigo-200 bg-white focus-within:border-indigo-500"
                              inputClass="text-right font-bold text-indigo-800"
                              borderDividerClass="border-indigo-100"
                              btnClass="text-indigo-500 hover:bg-indigo-50"
                            />
                          </td>
                          <td className="py-2 px-1.5 text-right bg-sky-50/30">
                            <PurchaseStepperInput
                              value={it.selling_price}
                              onChange={(val) => updateItem(it.row_uid, 'selling_price', val)}
                              min={0}
                              step={1}
                              decimal
                              placeholder="PTR"
                              wrapperClass="w-22 border-sky-200 bg-white focus-within:border-sky-600"
                              inputClass="text-right font-semibold text-sky-800"
                              borderDividerClass="border-sky-100"
                              btnClass="text-sky-600 hover:bg-sky-50"
                            />
                          </td>
                          <td className="py-2 px-1.5 text-right">
                            <PurchaseStepperInput
                              value={it.mrp}
                              onChange={(val) => updateItem(it.row_uid, 'mrp', val)}
                              min={0}
                              step={1}
                              decimal
                              placeholder="MRP"
                              wrapperClass="w-22 border-slate-200 bg-white focus-within:border-emerald-600"
                              inputClass="text-right font-semibold text-slate-700"
                            />
                          </td>
                          <td className="py-2 px-1.5 text-right">
                            <PurchaseStepperInput
                              value={it.gst_percentage}
                              onChange={(val) => updateItem(it.row_uid, 'gst_percentage', val)}
                              min={0}
                              max={28}
                              step={1}
                              decimal
                              placeholder="5"
                              wrapperClass="w-16 border-slate-300 bg-white focus-within:border-emerald-600"
                              inputClass="text-right font-semibold text-slate-800"
                            />
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-slate-900">
                            {formatCurrency(it.line_total, symbol)}
                          </td>
                          <td className="py-2 px-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => removeItem(it.row_uid)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer Payment & Save Summary */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-2 text-xs">
              <div className="md:col-span-6 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      Payment Mode
                    </label>
                    <select
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold outline-none"
                    >
                      <option value="Credit">Credit (Pay Supplier Later)</option>
                      <option value="Cash">Cash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="UPI">UPI</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      Amount Paid Now ({symbol})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={amountPaid}
                      onChange={(e) => setAmountPaid(e.target.value)}
                      placeholder={paymentMethod === 'Credit' ? '0.00' : String(totals.grandTotal)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-bold outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Notes / Transport / LR No
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional supplier bill remarks..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white outline-none"
                  />
                </div>
              </div>

              <div className="md:col-span-6 bg-slate-50 rounded-xl p-4 border border-slate-200 space-y-2">
                <div className="flex justify-between text-slate-600">
                  <span>Units to Add to Stock (Qty + Free):</span>
                  <span className="font-extrabold text-emerald-700">+{totals.totalUnits} units</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Taxable Subtotal:</span>
                  <span className="font-semibold">{formatCurrency(totals.subtotal, symbol)}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Total GST:</span>
                  <span className="font-semibold">{formatCurrency(totals.taxAmount, symbol)}</span>
                </div>
                <div className="flex justify-between text-base font-extrabold text-slate-900 border-t border-slate-200 pt-2">
                  <span>Purchase Grand Total:</span>
                  <span className="text-emerald-700">{formatCurrency(totals.grandTotal, symbol)}</span>
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={resetPurchaseForm}
                    className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={saving || items.length === 0}
                    onClick={handleSavePurchase}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold shadow-xs transition cursor-pointer"
                  >
                    {saving ? 'Saving Purchase & Updating Stock...' : 'Save Purchase Bill & Add Stock'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* PURCHASE HISTORY TAB */
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Total Purchases</div>
              <div className="text-lg font-extrabold text-slate-900 mt-1">
                {formatCurrency(historySummary.totalValue, symbol)}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">This Month</div>
              <div className="text-lg font-extrabold text-emerald-700 mt-1">
                {formatCurrency(historySummary.monthValue, symbol)}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Purchase Bills</div>
              <div className="text-lg font-extrabold text-slate-900 mt-1">
                {historySummary.count}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Total Stock Added</div>
              <div className="text-lg font-extrabold text-sky-700 mt-1">
                +{historySummary.totalUnits} units
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Search purchase bill no, supplier, or medicine..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 outline-none focus:border-emerald-600"
                />
              </div>
              <button
                type="button"
                onClick={handleExportHistory}
                disabled={filteredHistory.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                Export Excel
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Purchase Bill No</th>
                    <th className="py-3 px-3 font-semibold">Date</th>
                    <th className="py-3 px-3 font-semibold">Supplier</th>
                    <th className="py-3 px-3 font-semibold text-center">Items / Units</th>
                    <th className="py-3 px-3 font-semibold text-center">Payment</th>
                    <th className="py-3 px-3 font-semibold text-right">Grand Total</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loadingHistory ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        Loading purchase bills...
                      </td>
                    </tr>
                  ) : filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No purchase bills recorded yet. Click &quot;+ New Purchase Bill&quot; to record your first supplier bill.
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((p) => {
                      const isExpanded = expandedId === p.id;
                      return (
                        <React.Fragment key={p.id}>
                          <tr className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono font-bold text-emerald-800">
                              {p.purchase_number}
                            </td>
                            <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                {formatDateShort(p.purchase_date || p.created_at)}
                              </span>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-bold text-slate-900">{p.supplier_name}</div>
                              {p.supplier_gstin && (
                                <div className="text-[10px] text-slate-500">GSTIN: {p.supplier_gstin}</div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-bold">
                                {(p.items || []).length} items (+{p.total_units} units)
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                                {p.payment_method} ({p.payment_status})
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right font-extrabold text-slate-900">
                              {formatCurrency(p.grand_total, symbol)}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setExpandedId(isExpanded ? null : p.id)}
                                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                                >
                                  {isExpanded ? 'Hide Items' : 'View Items'}
                                </button>
                                {!isWorker && (
                                  <button
                                    type="button"
                                    disabled={deletingId === p.id}
                                    onClick={() => handleDeletePurchase(p)}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer disabled:opacity-50"
                                    title="Delete Wrong Purchase Bill & Reverse Stock"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={7} className="p-3">
                                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                                  <table className="w-full text-[11px] text-left">
                                    <thead className="bg-slate-100 text-slate-600 border-b border-slate-200">
                                      <tr>
                                        <th className="py-1.5 px-2.5">Medicine</th>
                                        <th className="py-1.5 px-2">Batch</th>
                                        <th className="py-1.5 px-2">Exp</th>
                                        <th className="py-1.5 px-2 text-center">Qty + Free</th>
                                        <th className="py-1.5 px-2 text-right">PTS</th>
                                        <th className="py-1.5 px-2 text-right">PTR</th>
                                        <th className="py-1.5 px-2 text-right">MRP</th>
                                        <th className="py-1.5 px-2 text-right">GST%</th>
                                        <th className="py-1.5 px-2.5 text-right">Line Total</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {(p.items || []).map((it) => (
                                        <tr key={it.id}>
                                          <td className="py-1.5 px-2.5 font-bold text-slate-900">
                                            {it.product_name}
                                          </td>
                                          <td className="py-1.5 px-2 font-mono">{it.batch_number}</td>
                                          <td className="py-1.5 px-2">{it.expiry_date}</td>
                                          <td className="py-1.5 px-2 text-center font-bold text-emerald-700">
                                            {it.quantity}
                                            {Number(it.free_quantity) > 0 ? ` + ${it.free_quantity} Free` : ''}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">
                                            {formatCurrency(it.purchase_price, symbol)}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">
                                            {formatCurrency(it.selling_price, symbol)}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">
                                            {formatCurrency(it.mrp, symbol)}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">{Number(it.gst_percentage)}%</td>
                                          <td className="py-1.5 px-2.5 text-right font-bold">
                                            {formatCurrency(it.line_total, symbol)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {showBillScanner && (
        <Suspense fallback={null}>
          <BillScannerModal
            onClose={() => setShowBillScanner(false)}
            onStockUpdated={() => {
              setShowBillScanner(false);
              loadPurchases();
              if (onRefresh) onRefresh();
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
