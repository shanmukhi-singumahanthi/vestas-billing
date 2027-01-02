import React, { useState, useEffect, useMemo, useDeferredValue, lazy, Suspense } from 'react';
import {
  Search,
  Plus,
  Trash2,
  ShoppingBag,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Barcode,
  User,
  UserPlus,
  X,
  Eye,
  Edit3,
  Layers,
  Sparkles,
  Maximize2,
  Minimize2,
  ChevronDown,
  ChevronUp,
  History,
  Package,
} from 'lucide-react';
import { apiRequest } from '../utils/api';
import { formatCurrency, formatDateShort } from '../utils/exportAndPdf';

const BillScannerModal = lazy(() => import('./BillScannerModal'));

const BILLING_DRAFT_KEY = 'vestas_active_billing_draft_v1';

function readSavedBillingDraft() {
  try {
    const raw = localStorage.getItem(BILLING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function formatSeriesBillNo(series, yy, seq) {
  const s = String(series || 'VCS').toUpperCase() === 'VCR' ? 'VCR' : 'VCS';
  const yr = String(yy || String(new Date().getFullYear()).slice(-2)).slice(-2).padStart(2, '0');
  const n = Math.max(1, parseInt(seq, 10) || 1);
  return `${s}${yr}${n < 10 ? String(n).padStart(2, '0') : String(n)}`;
}

function normalizeMedicineKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function StepperNumberInput({
  value,
  onChange,
  min = 0,
  max = Infinity,
  step = 1,
  decimal = false,
  placeholder = '',
  title = '',
  wrapperClass = 'w-20 border-slate-300 bg-white focus-within:border-sky-600',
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
      title={title}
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

export default function BillingView({
  products = [],
  customers = [],
  invoices = [],
  settings = {},
  onBillCreated,
  onPreviewInvoice,
  onRefresh,
  user,
}) {
  const isWorker = user?.role === 'worker';
  const symbol = settings?.currency_symbol || '₹';
  const paymentMethods = Array.isArray(settings?.payment_methods)
    ? settings.payment_methods
    : ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Credit'];

  const initialDraft = useMemo(() => readSavedBillingDraft(), []);

  const [invoiceSeries, setInvoiceSeries] = useState(() =>
    initialDraft?.invoiceSeries === 'VCR' ? 'VCR' : 'VCS'
  );
  const [seriesCounters, setSeriesCounters] = useState(() => {
    const yy = String(new Date().getFullYear()).slice(-2).padStart(2, '0');
    return {
      year: yy,
      vcsSeq: 1,
      vcrSeq: 1,
    };
  });
  const [customInvoiceNo, setCustomInvoiceNo] = useState(() => initialDraft?.customInvoiceNo || '');
  const [invoiceDateMode, setInvoiceDateMode] = useState(() => initialDraft?.invoiceDateMode || 'live'); // 'live' | 'custom'
  const [customInvoiceDate, setCustomInvoiceDate] = useState(() => {
    if (initialDraft?.customInvoiceDate) return initialDraft.customInvoiceDate;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(
      now.getHours()
    )}:${pad(now.getMinutes())}`;
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  // Inline Medicine Name Search inside Bill Table + Live Medicine Stock Header Display
  const [newRowMedQuery, setNewRowMedQuery] = useState('');
  const [activeMedPicker, setActiveMedPicker] = useState(null); // { rowUid: 'NEW' | string, query: string, rect: { top, left, width } }
  const [medHighlightIdx, setMedHighlightIdx] = useState(0);
  const [focusedMedName, setFocusedMedName] = useState('');
  const [showStockHistoryTable, setShowStockHistoryTable] = useState(false);

  // Cart items (persisted across tab switches so checking Inventory/Stock never clears the cart!)
  const [cart, setCart] = useState(() => (Array.isArray(initialDraft?.cart) ? initialDraft.cart : []));

  const [showBillScanner, setShowBillScanner] = useState(false);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [showMedicineCatalog, setShowMedicineCatalog] = useState(false);

  useEffect(() => {
    if (!isFullScreen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setIsFullScreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullScreen]);

  // Manual Medicine / New Batch Entry Form inside Billing
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [manualItem, setManualItem] = useState({
    name: '',
    sku: '',
    batch_number: '',
    expiry_date: '2028-06-30',
    quantity: 1,
    purchase_price: '',
    selling_price: '',
    mrp: '',
    item_discount_percent: '',
    gst_percentage: 5,
    stock: 50,
    save_to_inventory: true,
  });

  // Customer selection (Optional — never compulsory; persisted with active bill draft)
  const [selectedCustomerId, setSelectedCustomerId] = useState(() => initialDraft?.selectedCustomerId || '');
  const [customerName, setCustomerName] = useState(() => initialDraft?.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(() => initialDraft?.customerPhone || '');
  const [customerAddress, setCustomerAddress] = useState(() => initialDraft?.customerAddress || '');
  const [customerGstin, setCustomerGstin] = useState(() => initialDraft?.customerGstin || '');
  const [customerDl, setCustomerDl] = useState(() => initialDraft?.customerDl || '');
  const [doctorName, setDoctorName] = useState(() => initialDraft?.doctorName || '');
  const [showExtraCustomerFields, setShowExtraCustomerFields] = useState(false);
  const [customerPickerQuery, setCustomerPickerQuery] = useState(() => initialDraft?.customerPickerQuery || '');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [customerHighlightIdx, setCustomerHighlightIdx] = useState(0);

  // Quick Add New Customer directly from Billing screen
  const [showQuickAddCustomer, setShowQuickAddCustomer] = useState(false);
  const [quickCustomerForm, setQuickCustomerForm] = useState({
    customer_code: '',
    name: '',
    phone: '',
    email: '',
    address: '',
    gstin: '',
    dl_number: '',
  });
  const [savingQuickCustomer, setSavingQuickCustomer] = useState(false);
  const [quickCustomerError, setQuickCustomerError] = useState('');

  // Tax & Discount controls
  const [enableGst, setEnableGst] = useState(settings?.enable_gst !== false);
  const [taxInclusive, setTaxInclusive] = useState(Boolean(settings?.tax_inclusive));
  const [discountType, setDiscountType] = useState(() => initialDraft?.discountType || 'amount'); // 'amount' | 'percent'
  const [discountValue, setDiscountValue] = useState(() => initialDraft?.discountValue || '');

  // Payment controls
  const [paymentMethod, setPaymentMethod] = useState(() => initialDraft?.paymentMethod || 'Cash');
  const [customAmountPaid, setCustomAmountPaid] = useState(() => initialDraft?.customAmountPaid || '');
  const [notes, setNotes] = useState(() => initialDraft?.notes || '');

  // Automatically persist active billing cart & customer draft so checking Inventory/Stock NEVER clears it
  useEffect(() => {
    try {
      const hasDraft =
        cart.length > 0 ||
        Boolean(selectedCustomerId || customerName.trim() || customerPhone.trim() || customInvoiceNo.trim() || notes.trim());
      if (!hasDraft) {
        localStorage.removeItem(BILLING_DRAFT_KEY);
        return;
      }
      localStorage.setItem(
        BILLING_DRAFT_KEY,
        JSON.stringify({
          cart,
          selectedCustomerId,
          customerPickerQuery,
          customerName,
          customerPhone,
          customerAddress,
          customerGstin,
          customerDl,
          doctorName,
          invoiceSeries,
          customInvoiceNo,
          invoiceDateMode,
          customInvoiceDate,
          discountType,
          discountValue,
          paymentMethod,
          customAmountPaid,
          notes,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [
    cart,
    selectedCustomerId,
    customerPickerQuery,
    customerName,
    customerPhone,
    customerAddress,
    customerGstin,
    customerDl,
    doctorName,
    invoiceSeries,
    customInvoiceNo,
    invoiceDateMode,
    customInvoiceDate,
    discountType,
    discountValue,
    paymentMethod,
    customAmountPaid,
    notes,
  ]);

  // Keep cart items' available_stock synced if user updated stock in Inventory & Stock tab
  useEffect(() => {
    if (!products.length || !cart.length) return;
    const stockMap = new Map(products.map((p) => [p.id, Number(p.stock || 0)]));
    setCart((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        if (stockMap.has(item.product_id)) {
          const freshStock = stockMap.get(item.product_id);
          if (freshStock !== item.available_stock) {
            changed = true;
            return { ...item, available_stock: freshStock };
          }
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [products]);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const activeYearTwoDigit = useMemo(() => {
    if (invoiceDateMode === 'custom' && customInvoiceDate) {
      const d = new Date(customInvoiceDate);
      if (!isNaN(d.getTime())) return String(d.getFullYear()).slice(-2).padStart(2, '0');
    }
    return String(new Date().getFullYear()).slice(-2).padStart(2, '0');
  }, [invoiceDateMode, customInvoiceDate]);

  const [seriesMeta, setSeriesMeta] = useState({
    vcs: { usedCount: 0, recentUsedNumbers: [], missingNumbers: [] },
    vcr: { usedCount: 0, recentUsedNumbers: [], missingNumbers: [] },
  });

  // Compute accurate separate VCS & VCR next numbers + used/missing numbers directly from actual invoices
  useEffect(() => {
    setEnableGst(settings?.enable_gst !== false);
    setTaxInclusive(Boolean(settings?.tax_inclusive));

    const yy = activeYearTwoDigit;
    const vcsRe = new RegExp(`^VCS${yy}(\\d+)$`, 'i');
    const vcrRe = new RegExp(`^VCR${yy}(\\d+)$`, 'i');
    const vcsUsed = new Set();
    const vcrUsed = new Set();
    let maxVcs = 0;
    let maxVcr = 0;
    for (const inv of invoices) {
      const str = String(inv.invoice_number || '').trim();
      const mv = str.match(vcsRe);
      if (mv) {
        const val = parseInt(mv[1], 10);
        if (!isNaN(val) && val > 0) {
          vcsUsed.add(val);
          if (val > maxVcs) maxVcs = val;
        }
      }
      const mr = str.match(vcrRe);
      if (mr) {
        const val = parseInt(mr[1], 10);
        if (!isNaN(val) && val > 0) {
          vcrUsed.add(val);
          if (val > maxVcr) maxVcr = val;
        }
      }
    }

    const buildLocalMeta = (ser, set, maxN) => {
      const sorted = [...set].sort((a, b) => a - b);
      const missing = [];
      for (let i = 1; i <= Math.min(maxN, 2000); i++) {
        if (!set.has(i)) {
          missing.push(formatSeriesBillNo(ser, yy, i));
          if (missing.length >= 10) break;
        }
      }
      return {
        usedCount: sorted.length,
        recentUsedNumbers: sorted.slice(-5).map((n) => formatSeriesBillNo(ser, yy, n)),
        missingNumbers: missing,
      };
    };

    // Always match real remaining invoices so deleting a wrong bill rolls back cleanly (e.g. back to VCS2701)
    setSeriesCounters({
      year: yy,
      vcsSeq: maxVcs + 1,
      vcrSeq: maxVcr + 1,
    });
    setSeriesMeta({
      vcs: buildLocalMeta('VCS', vcsUsed, maxVcs),
      vcr: buildLocalMeta('VCR', vcrUsed, maxVcr),
    });
  }, [settings, invoices, activeYearTwoDigit]);

  const fetchNextNumber = async () => {
    try {
      const dateParam =
        invoiceDateMode === 'custom' && customInvoiceDate
          ? `&date=${encodeURIComponent(new Date(customInvoiceDate).toISOString())}`
          : '';
      const res = await apiRequest(`/api/invoices/next-number?series=${invoiceSeries}${dateParam}`);
      if (res?.vcs && res?.vcr) {
        setSeriesCounters({
          year: res.year || activeYearTwoDigit,
          vcsSeq: Number(res.vcs.nextSeq || 1),
          vcrSeq: Number(res.vcr.nextSeq || 1),
        });
        setSeriesMeta({
          vcs: {
            usedCount: res.vcs.usedCount || 0,
            recentUsedNumbers: res.vcs.recentUsedNumbers || [],
            missingNumbers: res.vcs.missingNumbers || [],
          },
          vcr: {
            usedCount: res.vcr.usedCount || 0,
            recentUsedNumbers: res.vcr.recentUsedNumbers || [],
            missingNumbers: res.vcr.missingNumbers || [],
          },
        });
      }
    } catch {
      // fallback
    }
  };

  useEffect(() => {
    fetchNextNumber();
  }, [activeYearTwoDigit]);

  const nextVcsNumber = formatSeriesBillNo('VCS', seriesCounters.year, seriesCounters.vcsSeq);
  const nextVcrNumber = formatSeriesBillNo('VCR', seriesCounters.year, seriesCounters.vcrSeq);
  const nextInvoiceNo = invoiceSeries === 'VCR' ? nextVcrNumber : nextVcsNumber;
  const activeSeriesMeta = invoiceSeries === 'VCR' ? seriesMeta.vcr : seriesMeta.vcs;

  const isManualNoDuplicate = useMemo(() => {
    const typed = customInvoiceNo.trim().toLowerCase();
    if (!typed) return false;
    return invoices.some((inv) => String(inv.invoice_number || '').trim().toLowerCase() === typed);
  }, [customInvoiceNo, invoices]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const categories = useMemo(() => {
    const set = new Set(['All']);
    products.forEach((p) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  // Pre-index products once for instant search + FEFO (First-Expiry-First-Out) batch recommendations
  const { indexedProducts, bestBatchIds, expiringSoonIds, inStockByName } = useMemo(() => {
    const now = Date.now();
    const ninetyDaysMs = 90 * 24 * 60 * 60 * 1000;
    const byName = new Map();
    const expSoon = new Set();

    const indexed = products.map((p) => {
      const nameLower = (p.name || '').toLowerCase();
      const skuLower = (p.sku || '').toLowerCase();
      const searchBlob = `${nameLower} ${skuLower} ${normalizeMedicineKey(p.name)} ${normalizeMedicineKey(p.sku)} ${(p.barcode || '').toLowerCase()} ${(p.batch_number || '').toLowerCase()} ${(p.manufacturer || '').toLowerCase()}`;
      const expStr = p.expiry_date || '';
      const expMs = expStr
        ? new Date(expStr.length === 7 ? `${expStr}-28` : expStr).getTime()
        : Number.MAX_SAFE_INTEGER;
      const isExpired = !isNaN(expMs) && expMs < now;
      const isExpSoon = !isNaN(expMs) && expMs >= now && expMs - now <= ninetyDaysMs;
      if (isExpSoon) expSoon.add(p.id);

      if (Number(p.stock || 0) > 0) {
        if (!byName.has(nameLower)) byName.set(nameLower, []);
        byName.get(nameLower).push({ product: p, expMs: isNaN(expMs) ? Number.MAX_SAFE_INTEGER : expMs, isExpired });
      }
      return { product: p, searchBlob };
    });

    const bestIds = new Set();
    for (const [, list] of byName.entries()) {
      if (list.length > 1) {
        const nonExpired = list.filter((x) => !x.isExpired).sort((a, b) => a.expMs - b.expMs);
        if (nonExpired.length > 0) {
          bestIds.add(nonExpired[0].product.id);
        }
      }
    }

    return {
      indexedProducts: indexed,
      bestBatchIds: bestIds,
      expiringSoonIds: expSoon,
      inStockByName: byName,
    };
  }, [products]);

  const cartQtyByProductId = useMemo(() => {
    const m = new Map();
    for (const item of cart) {
      const q = item.quantity;
      m.set(item.product_id, q === '' || q === null || q === undefined ? 'Added' : q);
    }
    return m;
  }, [cart]);

  const filteredProducts = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const out = [];
    for (let i = 0; i < indexedProducts.length; i++) {
      const { product: p, searchBlob } = indexedProducts[i];
      if (selectedCategory !== 'All' && p.category !== selectedCategory) continue;
      if (q && !searchBlob.includes(q)) continue;
      out.push(p);
    }
    return out;
  }, [indexedProducts, deferredSearchQuery, selectedCategory]);

  // Inline autocomplete matches when typing directly inside the MEDICINE NAME column (matches Code or Name!)
  const inlineMedMatches = useMemo(() => {
    const q = (activeMedPicker?.query || '').trim().toLowerCase();
    const qNorm = normalizeMedicineKey(q);
    if (!activeMedPicker) return [];
    const list = [];
    for (let i = 0; i < indexedProducts.length; i++) {
      const { product: p, searchBlob } = indexedProducts[i];
      if (q && !searchBlob.includes(q) && !(qNorm && searchBlob.includes(qNorm))) continue;
      list.push(p);
    }
    const rank = (p) => {
      const name = (p.name || '').toLowerCase();
      const sku = (p.sku || '').toLowerCase();
      const skuNorm = normalizeMedicineKey(sku);
      const nameNorm = normalizeMedicineKey(name);
      const inStockPenalty = Number(p.stock || 0) > 0 ? 0 : 10;
      if (!q) return inStockPenalty;
      if (sku === q || (qNorm && skuNorm === qNorm)) return inStockPenalty + 0;
      if (sku.startsWith(q) || (qNorm && skuNorm.startsWith(qNorm))) return inStockPenalty + 1;
      if (name === q || (qNorm && nameNorm === qNorm)) return inStockPenalty + 2;
      if (name.startsWith(q) || (qNorm && nameNorm.startsWith(qNorm))) return inStockPenalty + 3;
      return inStockPenalty + 4;
    };
    return list
      .sort((a, b) => rank(a) - rank(b) || (a.name || '').localeCompare(b.name || ''))
      .slice(0, 35);
  }, [indexedProducts, activeMedPicker]);

  const openMedPickerForInput = (rowUid, query, inputEl) => {
    if (!inputEl) return;
    const r = inputEl.getBoundingClientRect();
    const dropdownWidth = Math.min(Math.max(r.width, 420), window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - dropdownWidth - 12));
    const spaceBelow = window.innerHeight - r.bottom;
    const top = spaceBelow >= 220 ? r.bottom + 4 : Math.max(12, r.top - 280);
    setActiveMedPicker({
      rowUid,
      query,
      rect: { top, left, width: dropdownWidth },
    });
    setMedHighlightIdx(0);
  };

  const handleSelectInlineMedicine = (product) => {
    if (!product) return;
    setFocusedMedName(product.name || '');
    if (activeMedPicker?.rowUid && activeMedPicker.rowUid !== 'NEW') {
      switchCartRowBatch(activeMedPicker.rowUid, product);
    } else {
      addProductBatchToBill(product);
      setNewRowMedQuery('');
    }
    setActiveMedPicker(null);
    setMedHighlightIdx(0);
  };

  // Live Stock Display for the Particular Medicine being searched or billed (shown right above table!)
  const activeMedicineStockPanel = useMemo(() => {
    let targetName = '';
    let highlightProd = null;

    if (activeMedPicker && inlineMedMatches.length > 0) {
      highlightProd = inlineMedMatches[medHighlightIdx] || inlineMedMatches[0];
      targetName = highlightProd?.name || '';
    } else if (focusedMedName) {
      targetName = focusedMedName;
    } else if (cart.length > 0) {
      targetName = cart[cart.length - 1]?.product_name || '';
    }

    const normKey = normalizeMedicineKey(targetName);
    if (!normKey) return null;

    const allRelatedBatches = products.filter((p) => normalizeMedicineKey(p.name) === normKey);
    if (allRelatedBatches.length === 0) return null;

    const breakdown = stockBreakdownByNormName.get(normKey);
    const primaryProd = highlightProd || allRelatedBatches[0];
    const codes = [...new Set(allRelatedBatches.map((p) => p.sku).filter(Boolean))].join(', ');

    const relatedIds = new Set(allRelatedBatches.map((p) => Number(p.id)));
    const relatedSkus = new Set(
      allRelatedBatches.map((p) => String(p.sku || '').trim().toLowerCase()).filter(Boolean)
    );

    const previouslyBilled = [];
    let totalPreviouslyBilledQty = 0;
    for (const inv of invoices) {
      for (const it of inv.items || []) {
        const itNorm = normalizeMedicineKey(it.product_name);
        const itSku = String(it.sku || '').trim().toLowerCase();
        if (
          (it.product_id && relatedIds.has(Number(it.product_id))) ||
          (itSku && relatedSkus.has(itSku)) ||
          itNorm === normKey
        ) {
          const qty = Number(it.quantity || 0);
          totalPreviouslyBilledQty += qty;
          previouslyBilled.push({
            invoiceId: inv.id,
            invoiceNumber: inv.invoice_number,
            date: inv.created_at,
            customerName: inv.customer_name || 'Walk-in Customer',
            batchNumber: it.batch_number || '-',
            quantity: qty,
            freeQty: Number(it.free_quantity || 0),
            unitPrice: Number(it.unit_price || 0),
            lineTotal: Number(it.line_total || 0),
          });
        }
      }
    }

    return {
      title: primaryProd.name,
      codes,
      primaryProd,
      oldBatches: breakdown?.oldBatches || [],
      newBatches: breakdown?.newBatches || [primaryProd],
      batches: [...(breakdown?.oldBatches || []), ...(breakdown?.newBatches || [])],
      oldStockQty: breakdown ? breakdown.oldStockQty : 0,
      newStockQty: breakdown ? breakdown.newStockQty : Number(primaryProd.stock || 0),
      totalStockQty: breakdown ? breakdown.totalStockQty : Number(primaryProd.stock || 0),
      previouslyBilled: previouslyBilled.slice(0, 8),
      totalPreviouslyBilledCount: previouslyBilled.length,
      totalPreviouslyBilledQty,
      lastBilledRate: previouslyBilled.length > 0 ? previouslyBilled[0].unitPrice : null,
    };
  }, [activeMedPicker, inlineMedMatches, medHighlightIdx, focusedMedName, cart, products, stockBreakdownByNormName, invoices]);

  // Selected Customer Object (for pending due badge)
  const selectedCustomerObj = useMemo(() => {
    if (!selectedCustomerId) return null;
    return customers.find((c) => String(c.id) === String(selectedCustomerId)) || null;
  }, [customers, selectedCustomerId]);

  // Live Rate & Margin Guardrails for current bill items
  const liveBillHints = useMemo(() => {
    const hints = [];
    for (const item of cart) {
      const rate = Number(item.unit_price || 0);
      const mrp = Number(item.mrp || 0);
      const purch = Number(item.purchase_price || 0);
      if (rate > 0 && mrp > 0 && rate > mrp) {
        hints.push({
          type: 'error',
          text: `"${item.product_name}" rate (${formatCurrency(rate, symbol)}) is higher than MRP (${formatCurrency(mrp, symbol)}).`,
        });
      } else if (!isWorker && rate > 0 && purch > 0 && rate < purch) {
        hints.push({
          type: 'warn',
          text: `"${item.product_name}" rate (${formatCurrency(rate, symbol)}) is below Purchase Cost (${formatCurrency(purch, symbol)}).`,
        });
      }
    }
    return hints;
  }, [cart, isWorker, symbol]);

  // Out-of-stock alternate batch suggestion
  const [altBatchSuggestion, setAltBatchSuggestion] = useState(null);

  // Old Stock vs New Stock breakdown by normalized medicine name (so every bill row shows Old Stock & New Stock live!)
  const stockBreakdownByNormName = useMemo(() => {
    const groups = new Map();
    for (const p of products) {
      const key = normalizeMedicineKey(p.name);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }

    const result = new Map();
    const getExpMs = (p) => {
      const exp = p.expiry_date || '';
      const ms = exp ? new Date(exp.length === 7 ? `${exp}-28` : exp).getTime() : Number.MAX_SAFE_INTEGER;
      return isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
    };

    for (const [key, list] of groups.entries()) {
      const sorted = [...list].sort((a, b) => {
        const diff = getExpMs(a) - getExpMs(b);
        if (diff !== 0) return diff;
        return Number(a.id || 0) - Number(b.id || 0);
      });

      let oldBatches = [];
      let newBatches = [];
      if (sorted.length >= 2) {
        newBatches = [sorted[sorted.length - 1]];
        oldBatches = sorted.slice(0, sorted.length - 1);
      } else {
        newBatches = sorted;
        oldBatches = [];
      }

      const oldStockQty = oldBatches.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0);
      const newStockQty = newBatches.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0);
      const batchRoleById = new Map();
      oldBatches.forEach((p) => batchRoleById.set(Number(p.id), 'OLD'));
      newBatches.forEach((p) => batchRoleById.set(Number(p.id), oldBatches.length > 0 ? 'NEW' : 'SINGLE'));

      const firstInStockOld = oldBatches.find((p) => Number(p.stock || 0) > 0) || null;
      const firstInStockNew = newBatches.find((p) => Number(p.stock || 0) > 0) || null;

      result.set(key, {
        oldBatches,
        newBatches,
        oldStockQty,
        newStockQty,
        totalStockQty: oldStockQty + newStockQty,
        batchRoleById,
        firstInStockOld,
        firstInStockNew,
        hasMultipleBatches: sorted.length >= 2,
      });
    }
    return result;
  }, [products]);

  const switchCartRowBatch = (rowUid, targetBatch) => {
    if (!targetBatch) return;
    setError('');
    const availStock = Number(targetBatch.stock || 0);
    const ptsVal = Number(targetBatch.purchase_price || 0);
    const ptrVal = Number(targetBatch.selling_price || 0);
    const mrpVal = Number(targetBatch.mrp || ptrVal || ptsVal || 0);
    const unitPriceVal = ptrVal > 0 ? ptrVal : ptsVal;

    setCart((prev) =>
      prev.map((it) => {
        if (it.row_uid !== rowUid) return it;
        const currQty = parseInt(it.quantity, 10) || 1;
        const cappedQty = availStock > 0 ? Math.min(currQty, availStock) : currQty;
        return {
          ...it,
          product_id: targetBatch.id,
          client_uid: targetBatch.client_uid || null,
          product_name: targetBatch.name,
          sku: targetBatch.sku || it.sku,
          batch_number: targetBatch.batch_number,
          expiry_date: targetBatch.expiry_date,
          available_stock: availStock,
          quantity: String(cappedQty),
          purchase_price: String(ptsVal),
          ptr: String(ptrVal),
          mrp: String(mrpVal),
          unit_price: String(unitPriceVal),
          ref_pts: ptsVal,
          ref_ptr: ptrVal,
          ref_mrp: mrpVal,
        };
      })
    );
  };

  const activeCustomers = useMemo(
    () => customers.filter((c) => c.is_active !== false),
    [customers]
  );

  const filteredPickerCustomers = useMemo(() => {
    const q = customerPickerQuery.trim().toLowerCase();
    if (!q) return activeCustomers.slice(0, 60);
    const matched = activeCustomers.filter((c) => {
      const code = (c.customer_code || '').toLowerCase();
      const name = (c.name || '').toLowerCase();
      const phone = (c.phone || '').toLowerCase();
      const gstin = (c.gstin || '').toLowerCase();
      const address = (c.address || '').toLowerCase();
      return (
        code.includes(q) ||
        name.includes(q) ||
        phone.includes(q) ||
        gstin.includes(q) ||
        address.includes(q)
      );
    });

    const rank = (c) => {
      const code = (c.customer_code || '').toLowerCase();
      const name = (c.name || '').toLowerCase();
      if (code && code === q) return 0;
      if (code && code.startsWith(q)) return 1;
      if (name.startsWith(q)) return 2;
      if (code && code.includes(q)) return 3;
      return 4;
    };

    return matched
      .sort((a, b) => rank(a) - rank(b) || (a.name || '').localeCompare(b.name || ''))
      .slice(0, 60);
  }, [activeCustomers, customerPickerQuery]);

  const handleSelectExistingCustomer = (custId, directObj = null) => {
    setSelectedCustomerId(custId ? String(custId) : '');
    setShowCustomerDropdown(false);
    setCustomerHighlightIdx(0);
    if (!custId && !directObj) {
      setCustomerPickerQuery('');
      setCustomerName('');
      setCustomerPhone('');
      setCustomerAddress('');
      setCustomerGstin('');
      setCustomerDl('');
      return;
    }
    const found = directObj || customers.find((c) => String(c.id) === String(custId));
    if (found) {
      setSelectedCustomerId(String(found.id));
      setCustomerPickerQuery(
        found.customer_code ? `${found.customer_code} — ${found.name}` : found.name || ''
      );
      setCustomerName(found.name || '');
      setCustomerPhone(found.phone || '');
      setCustomerAddress(found.address || '');
      setCustomerGstin(found.gstin || '');
      setCustomerDl(found.dl_number || '');
    }
  };

  const handleQuickAddCustomer = async (e) => {
    e.preventDefault();
    if (!quickCustomerForm.name.trim()) {
      setQuickCustomerError('Customer name is required.');
      return;
    }
    setSavingQuickCustomer(true);
    setQuickCustomerError('');
    try {
      const created = await apiRequest('/api/customers', {
        method: 'POST',
        body: JSON.stringify(quickCustomerForm),
      });
      handleSelectExistingCustomer(created.id, created);
      setQuickCustomerForm({
        customer_code: '',
        name: '',
        phone: '',
        email: '',
        address: '',
        gstin: '',
        dl_number: '',
      });
      setShowQuickAddCustomer(false);
      if (onRefresh) onRefresh();
    } catch (err) {
      setQuickCustomerError(err.message || 'Failed to add customer.');
    } finally {
      setSavingQuickCustomer(false);
    }
  };

  const addProductBatchToBill = (product, preferredRate = null) => {
    setError('');
    setAltBatchSuggestion(null);
    const availStock = Number(product.stock || 0);
    if (availStock <= 0) {
      const altList = inStockByName.get((product.name || '').toLowerCase()) || [];
      const altBatch = altList.sort((a, b) => a.expMs - b.expMs)[0]?.product || null;
      if (altBatch) {
        setAltBatchSuggestion({ requested: product, alternative: altBatch });
      }
      setError(
        `"${product.name}" (Batch: ${product.batch_number}) has 0 stock.${
          altBatch
            ? ` Suggested available batch: ${altBatch.batch_number} (Stock: ${altBatch.stock}).`
            : ' Please select another batch or add stock.'
        }`
      );
      return;
    }

    setCart((prev) => {
      const existingIndex = prev.findIndex((item) => item.product_id === product.id);
      if (existingIndex > -1) {
        const currentQty = parseInt(prev[existingIndex].quantity, 10) || 0;
        const nextQty = currentQty + 1;
        if (nextQty > availStock) {
          setError(
            `Cannot add more of "${product.name}" (Batch: ${product.batch_number}). Max available in this batch: ${availStock}.`
          );
          return prev;
        }
        const updated = [...prev];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: String(nextQty),
        };
        return updated;
      }

      const ptsVal = Number(product.purchase_price || 0);
      const ptrVal = Number(product.selling_price || 0);
      const mrpVal = Number(product.mrp || ptrVal || ptsVal || 0);
      const unitPriceVal =
        preferredRate && Number(preferredRate) > 0
          ? Number(preferredRate)
          : ptrVal > 0
          ? ptrVal
          : ptsVal;

      return [
        ...prev,
        {
          row_uid: `row-${product.id}-${Date.now()}`,
          product_id: product.id,
          client_uid: product.client_uid || null,
          product_name: product.name,
          sku: product.sku,
          hsn_code: product.hsn_code || '3004',
          batch_number: product.batch_number,
          expiry_date: product.expiry_date,
          pack_size: product.pack_size || '',
          available_stock: availStock,
          quantity: '1',
          free_quantity: '0',
          purchase_price: String(ptsVal),
          ptr: String(ptrVal),
          mrp: String(mrpVal),
          unit_price: String(unitPriceVal),
          item_discount_percent: '0',
          gst_percentage: '5',
          ref_pts: ptsVal,
          ref_ptr: ptrVal,
          ref_mrp: mrpVal,
        },
      ];
    });
  };

  const handleAddManualItem = async (e) => {
    e.preventDefault();
    setError('');
    const cleanName = manualItem.name.trim();
    const cleanBatch = manualItem.batch_number.trim();
    const qty = Math.max(1, parseInt(manualItem.quantity || 1, 10));
    const sellPrice = Math.max(0, parseFloat(manualItem.selling_price || 0));
    const purchPrice = Math.max(0, parseFloat(manualItem.purchase_price || 0));
    const mrpVal = Math.max(0, parseFloat(manualItem.mrp || sellPrice));
    const stockQty = Math.max(qty, parseInt(manualItem.stock || qty, 10));

    if (!cleanName || !cleanBatch) {
      setError('Please enter Medicine Name and Batch Number.');
      return;
    }

    let createdBatch = null;
    if (manualItem.save_to_inventory) {
      try {
        createdBatch = await apiRequest('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            name: cleanName,
            sku: manualItem.sku.trim() || `MED-${Date.now().toString().slice(-4)}`,
            batch_number: cleanBatch,
            expiry_date: manualItem.expiry_date || '2028-12-31',
            purchase_price: purchPrice,
            selling_price: sellPrice,
            mrp: mrpVal,
            gst_percentage: parseFloat(manualItem.gst_percentage || 5),
            stock: stockQty,
            min_stock_level: 20,
          }),
        });
        if (onRefresh) onRefresh();
      } catch (err) {
        // If batch already exists, let user know or still add to bill
        setError(err.message);
        return;
      }
    }

    setCart((prev) => [
      ...prev,
      {
        row_uid: `manual-${Date.now()}`,
        product_id: createdBatch ? createdBatch.id : `manual-${Date.now()}`,
        client_uid: createdBatch?.client_uid || null,
        product_name: cleanName,
        sku: createdBatch?.sku || manualItem.sku || 'MANUAL',
        hsn_code: '3004',
        batch_number: cleanBatch,
        expiry_date: manualItem.expiry_date || '2028-12-31',
        pack_size: '10 Tabs',
        available_stock: createdBatch ? Number(createdBatch.stock) : 9999,
        quantity: manualItem.quantity ? String(qty) : '',
        free_quantity: '',
        purchase_price: manualItem.purchase_price !== '' ? String(purchPrice) : '',
        ptr: manualItem.selling_price !== '' ? String(sellPrice) : '',
        mrp: manualItem.mrp !== '' ? String(mrpVal) : '',
        unit_price: manualItem.selling_price !== '' ? String(sellPrice) : '',
        item_discount_percent: manualItem.item_discount_percent !== '' ? String(manualItem.item_discount_percent) : '',
        gst_percentage: parseFloat(manualItem.gst_percentage || 5),
        ref_pts: purchPrice,
        ref_ptr: sellPrice,
        ref_mrp: mrpVal,
      },
    ]);

    setManualItem({
      name: '',
      sku: '',
      batch_number: '',
      expiry_date: '2028-06-30',
      quantity: 1,
      purchase_price: '',
      selling_price: '',
      mrp: '',
      item_discount_percent: '',
      gst_percentage: 5,
      stock: 50,
      save_to_inventory: true,
    });
    setShowManualEntry(false);
  };

  const sanitizeIntInput = (raw) => {
    const str = String(raw ?? '').trim();
    if (str === '') return '';
    const digits = str.replace(/[^\d]/g, '');
    if (digits === '') return '';
    return digits.replace(/^0+(?=\d)/, '');
  };

  const sanitizeDecimalInput = (raw, maxVal = null) => {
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
  };

  const updateCartItem = (rowUid, field, value) => {
    setError('');
    setCart((prev) =>
      prev.map((item) => {
        if (item.row_uid !== rowUid) return item;
        if (field === 'quantity') {
          const cleaned = sanitizeIntInput(value);
          if (cleaned === '') return { ...item, quantity: '' };
          const val = parseInt(cleaned, 10);
          if (val > item.available_stock) {
            setError(
              `Only ${item.available_stock} units of "${item.product_name}" (Batch: ${item.batch_number}) are available.`
            );
            return { ...item, quantity: String(item.available_stock) };
          }
          return { ...item, quantity: cleaned };
        }
        if (field === 'free_quantity') {
          return { ...item, free_quantity: sanitizeIntInput(value) };
        }
        if (field === 'unit_price' || field === 'mrp' || field === 'purchase_price' || field === 'ptr') {
          return { ...item, [field]: sanitizeDecimalInput(value) };
        }
        if (field === 'item_discount_percent') {
          return { ...item, item_discount_percent: sanitizeDecimalInput(value, 100) };
        }
        if (field === 'gst_percentage') {
          return { ...item, gst_percentage: sanitizeDecimalInput(value, 28) };
        }
        return { ...item, [field]: value };
      })
    );
  };

  const removeCartItem = (rowUid) => {
    setCart((prev) => prev.filter((item) => item.row_uid !== rowUid));
  };

  const clearBill = () => {
    setCart([]);
    setSelectedCustomerId('');
    setCustomerPickerQuery('');
    setShowCustomerDropdown(false);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerAddress('');
    setCustomerGstin('');
    setCustomerDl('');
    setDoctorName('');
    setDiscountValue('');
    setCustomAmountPaid('');
    setCustomInvoiceNo('');
    setInvoiceDateMode('live');
    setNotes('');
    setError('');
    setAltBatchSuggestion(null);
    try {
      localStorage.removeItem(BILLING_DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  // Medicine Code / Search Insight: Old Stock vs New Stock + Previously Billed History (0ms instant!)
  const medicineCodeInsight = useMemo(() => {
    const q = deferredSearchQuery.trim();
    if (!q || filteredProducts.length === 0) return null;

    // Group matched products by normalized medicine name (e.g. "JOCERIN GM" & "JOCERIN-GM" group together)
    const matchedNormNames = new Set(filteredProducts.map((p) => normalizeMedicineKey(p.name)));
    // Show focused insight when user typed a specific medicine code/name (1 to 3 distinct medicines)
    if (matchedNormNames.size === 0 || matchedNormNames.size > 3) return null;

    // Collect ALL batches in inventory belonging to those matched medicine name(s)
    const allRelatedBatches = products.filter((p) =>
      matchedNormNames.has(normalizeMedicineKey(p.name))
    );
    if (allRelatedBatches.length === 0) return null;

    const getBatchSortTime = (p) => {
      const exp = p.expiry_date || '';
      const expMs = exp
        ? new Date(exp.length === 7 ? `${exp}-28` : exp).getTime()
        : Number.MAX_SAFE_INTEGER;
      return isNaN(expMs) ? Number.MAX_SAFE_INTEGER : expMs;
    };

    const sortedBatches = [...allRelatedBatches].sort((a, b) => {
      const diff = getBatchSortTime(a) - getBatchSortTime(b);
      if (diff !== 0) return diff;
      return Number(a.id || 0) - Number(b.id || 0);
    });

    // Classify batches into Old Stock vs New Stock
    let oldStockBatches = [];
    let newStockBatches = [];
    if (sortedBatches.length >= 2) {
      // Latest expiry / newest arrival batch is New Stock; earlier batch(es) are Old Stock
      newStockBatches = [sortedBatches[sortedBatches.length - 1]];
      oldStockBatches = sortedBatches.slice(0, sortedBatches.length - 1);
    } else {
      newStockBatches = sortedBatches;
      oldStockBatches = [];
    }

    const oldStockQty = oldStockBatches.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0);
    const newStockQty = newStockBatches.reduce((s, p) => s + Math.max(0, Number(p.stock || 0)), 0);
    const totalStockQty = oldStockQty + newStockQty;

    const batchTagMap = new Map();
    oldStockBatches.forEach((p) => batchTagMap.set(p.id, 'OLD STOCK'));
    newStockBatches.forEach((p) =>
      batchTagMap.set(p.id, oldStockBatches.length > 0 ? 'NEW STOCK' : 'CURRENT STOCK')
    );

    // Collect all previous bills containing this medicine (by product_id, SKU, or normalized name)
    const relatedIds = new Set(allRelatedBatches.map((p) => Number(p.id)));
    const relatedSkus = new Set(
      allRelatedBatches.map((p) => String(p.sku || '').trim().toLowerCase()).filter(Boolean)
    );

    const previouslyBilled = [];
    let totalPreviouslyBilledQty = 0;

    for (const inv of invoices) {
      for (const it of inv.items || []) {
        const itNorm = normalizeMedicineKey(it.product_name);
        const itSku = String(it.sku || '').trim().toLowerCase();
        const isMatch =
          (it.product_id && relatedIds.has(Number(it.product_id))) ||
          (itSku && relatedSkus.has(itSku)) ||
          (itNorm && matchedNormNames.has(itNorm));
        if (isMatch) {
          const qty = Number(it.quantity || 0);
          totalPreviouslyBilledQty += qty;
          previouslyBilled.push({
            invoiceId: inv.id,
            invoiceNumber: inv.invoice_number,
            date: inv.created_at,
            customerName: inv.customer_name || 'Walk-in Customer',
            batchNumber: it.batch_number || '-',
            quantity: qty,
            freeQty: Number(it.free_quantity || 0),
            unitPrice: Number(it.unit_price || 0),
            lineTotal: Number(it.line_total || 0),
            productName: it.product_name,
          });
        }
      }
    }

    const primaryName =
      matchedNormNames.size === 1
        ? sortedBatches[0].name
        : `${sortedBatches[0].name} (+${matchedNormNames.size - 1} related)`;
    const primaryCodes = [...new Set(allRelatedBatches.map((p) => p.sku).filter(Boolean))].join(', ');

    return {
      title: primaryName,
      codes: primaryCodes,
      oldStockBatches,
      newStockBatches,
      oldStockQty,
      newStockQty,
      totalStockQty,
      batchTagMap,
      previouslyBilled: previouslyBilled.slice(0, 10),
      totalPreviouslyBilledCount: previouslyBilled.length,
      totalPreviouslyBilledQty,
      lastBilledRate: previouslyBilled.length > 0 ? previouslyBilled[0].unitPrice : null,
    };
  }, [deferredSearchQuery, filteredProducts, products, invoices]);

  // Real-time Bill Calculations
  const calculations = useMemo(() => {
    let subtotal = 0;
    let totalItemTax = 0;

    const computedItems = cart.map((item) => {
      const qty = Math.max(0, Number(item.quantity || 0));
      const unitPrice = Math.max(0, Number(item.unit_price || 0));
      const itemDiscPct = Math.max(0, Math.min(100, Number(item.item_discount_percent || 0)));
      const gross = unitPrice * qty;
      const itemDiscAmt = +(gross * (itemDiscPct / 100)).toFixed(2);
      const afterItemDisc = +(gross - itemDiscAmt).toFixed(2);

      const gstPct = enableGst
        ? Math.max(0, Number(item.gst_percentage === '' || item.gst_percentage == null ? 0 : item.gst_percentage))
        : 0;
      let taxable = afterItemDisc;
      let gstAmt = 0;
      let lineTotal = afterItemDisc;

      if (enableGst && gstPct > 0) {
        if (taxInclusive) {
          taxable = +(afterItemDisc / (1 + gstPct / 100)).toFixed(2);
          gstAmt = +(afterItemDisc - taxable).toFixed(2);
          lineTotal = afterItemDisc;
        } else {
          taxable = afterItemDisc;
          gstAmt = +(taxable * (gstPct / 100)).toFixed(2);
          lineTotal = +(taxable + gstAmt).toFixed(2);
        }
      }

      subtotal += taxable;
      totalItemTax += gstAmt;

      return {
        ...item,
        taxable_amount: taxable,
        gst_amount: gstAmt,
        line_total: lineTotal,
      };
    });

    subtotal = +subtotal.toFixed(2);

    const discVal = Math.max(0, parseFloat(discountValue || 0));
    let billDiscountAmount = 0;
    if (discountType === 'percent') {
      billDiscountAmount = +(subtotal * (Math.min(100, discVal) / 100)).toFixed(2);
    } else {
      billDiscountAmount = Math.min(subtotal, +discVal.toFixed(2));
    }

    const discountRatio = subtotal > 0 ? (subtotal - billDiscountAmount) / subtotal : 1;
    const taxAmount = +(totalItemTax * discountRatio).toFixed(2);
    const exactGrandTotal = +(subtotal - billDiscountAmount + taxAmount).toFixed(2);
    const grandTotal = Math.round(exactGrandTotal);
    const roundOff = +(grandTotal - exactGrandTotal).toFixed(2);

    const effectivePaid =
      customAmountPaid !== ''
        ? Math.max(0, parseFloat(customAmountPaid) || 0)
        : paymentMethod === 'Credit'
        ? 0
        : grandTotal;

    const balanceDue = Math.max(0, +(grandTotal - effectivePaid).toFixed(2));
    const totalUnits = cart.reduce(
      (sum, it) => sum + (Number(it.quantity) || 0) + (Number(it.free_quantity) || 0),
      0
    );

    return {
      computedItems,
      subtotal,
      billDiscountAmount,
      taxAmount,
      roundOff,
      grandTotal,
      effectivePaid,
      balanceDue,
      totalUnits,
    };
  }, [cart, enableGst, taxInclusive, discountType, discountValue, customAmountPaid, paymentMethod]);

  const effectiveInvoiceCreatedAt = () => {
    if (invoiceDateMode === 'custom' && customInvoiceDate) {
      const parsed = new Date(customInvoiceDate);
      if (!isNaN(parsed.getTime())) return parsed.toISOString();
    }
    return new Date().toISOString();
  };

  const handlePreviewDraftBill = () => {
    if (cart.length === 0) {
      setError('Add at least one medicine to preview the invoice.');
      return;
    }
    const effNo = customInvoiceNo.trim() || nextInvoiceNo;
    const draftInvoice = {
      invoice_number: `${effNo} (PREVIEW)`,
      customer_name: customerName.trim() || 'Walk-in Customer',
      customer_phone: customerPhone,
      customer_address: customerAddress,
      customer_gstin: customerGstin,
      customer_dl: customerDl,
      doctor_name: doctorName,
      subtotal: calculations.subtotal,
      discount_amount: calculations.billDiscountAmount,
      tax_amount: calculations.taxAmount,
      round_off: calculations.roundOff,
      grand_total: calculations.grandTotal,
      payment_method: paymentMethod,
      payment_status: calculations.balanceDue > 0 ? 'Partial / Credit' : 'Paid',
      amount_paid: calculations.effectivePaid,
      balance_due: calculations.balanceDue,
      created_at: effectiveInvoiceCreatedAt(),
      items: calculations.computedItems,
    };
    if (onPreviewInvoice) onPreviewInvoice(draftInvoice);
  };

  const handleSaveAndGenerateInvoice = async () => {
    setError('');
    if (cart.length === 0) {
      setError('Please add at least one medicine to the bill before finalizing.');
      return;
    }

    const missingQtyItem = cart.find((it) => (parseInt(it.quantity, 10) || 0) < 1);
    if (missingQtyItem) {
      setError(
        `Please enter Qty (at least 1) for "${missingQtyItem.product_name}" before saving the invoice.`
      );
      return;
    }

    const normalizedItems = cart.map((it) => ({
      ...it,
      quantity: Math.max(1, parseInt(it.quantity, 10) || 1),
      free_quantity: Math.max(0, parseInt(it.free_quantity, 10) || 0),
      purchase_price: Math.max(0, parseFloat(it.purchase_price || 0) || 0),
      ptr: Math.max(0, parseFloat(it.ptr || 0) || 0),
      mrp: Math.max(0, parseFloat(it.mrp || 0) || 0),
      unit_price: Math.max(0, parseFloat(it.unit_price || 0) || 0),
      item_discount_percent: Math.max(0, Math.min(100, parseFloat(it.item_discount_percent || 0) || 0)),
      gst_percentage:
        it.gst_percentage === '' || it.gst_percentage === null || it.gst_percentage === undefined
          ? 5
          : Math.max(0, parseFloat(it.gst_percentage) || 0),
    }));

    setSubmitting(true);
    try {
      const clientInvoiceUid = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const savedInvoice = await apiRequest('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          client_invoice_uid: clientInvoiceUid,
          invoice_number: customInvoiceNo.trim() || undefined,
          invoice_series: invoiceSeries,
          customer_id: selectedCustomerId || null,
          customer_name: customerName.trim() || 'Walk-in Customer',
          customer_phone: customerPhone,
          customer_address: customerAddress,
          customer_gstin: customerGstin,
          customer_dl: customerDl,
          doctor_name: doctorName,
          items: normalizedItems,
          discount_type: discountType,
          discount_value: parseFloat(discountValue || 0),
          enable_gst: enableGst,
          tax_inclusive: taxInclusive,
          payment_method: paymentMethod,
          amount_paid: calculations.effectivePaid,
          notes,
          created_at: effectiveInvoiceCreatedAt(),
        }),
      });

      const savedNo = String(savedInvoice?.invoice_number || '').trim();
      clearBill();
      // Optimistically bump ONLY the used series (VCS or VCR) by +1 in 0ms
      const mSaved = savedNo.match(/^(VCS|VCR)(\d{2})(\d+)$/i);
      if (mSaved) {
        const usedSer = mSaved[1].toUpperCase();
        const usedSeq = parseInt(mSaved[3], 10);
        setSeriesCounters((prev) => ({
          ...prev,
          vcsSeq: usedSer === 'VCS' ? Math.max(prev.vcsSeq, usedSeq + 1) : prev.vcsSeq,
          vcrSeq: usedSer === 'VCR' ? Math.max(prev.vcrSeq, usedSeq + 1) : prev.vcrSeq,
        }));
      } else {
        setSeriesCounters((prev) => ({
          ...prev,
          vcsSeq: invoiceSeries === 'VCS' ? prev.vcsSeq + 1 : prev.vcsSeq,
          vcrSeq: invoiceSeries === 'VCR' ? prev.vcrSeq + 1 : prev.vcrSeq,
        }));
      }
      if (onBillCreated) {
        onBillCreated(savedInvoice);
      }
      fetchNextNumber();
    } catch (err) {
      setError(err.message || 'Failed to save bill.');
    } finally {
      setSubmitting(false);
    }
  };

  const showSearchResultsGrid = Boolean(showMedicineCatalog);

  return (
    <div
      className={
        isFullScreen
          ? 'fixed inset-0 z-40 bg-slate-100 overflow-y-auto p-3 sm:p-5 space-y-4'
          : 'space-y-4 w-full'
      }
    >
      {/* FULL-WIDTH ACTIVE POS BILL & CHECKOUT */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
        {/* Bill Header */}
        <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                New Customer Bill / Tax Invoice
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500">
                Auto Invoice No:{' '}
                <span className="font-bold text-sky-700">{nextInvoiceNo}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsFullScreen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition cursor-pointer"
            >
              {isFullScreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Full Screen</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Full Screen</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handlePreviewDraftBill}
              disabled={cart.length === 0}
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 disabled:opacity-50 transition cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview</span>
            </button>
            <button
              type="button"
              onClick={clearBill}
              className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className="p-3 sm:p-5 space-y-4 sm:space-y-5">
          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Invoice Series (VCS27 / VCR27), Number & Date Selection */}
          <div className="bg-sky-50/60 rounded-xl p-3.5 border border-sky-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Invoice Series (Separate 1 to N)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceSeries('VCS');
                    if (paymentMethod === 'Credit') setPaymentMethod('Cash');
                  }}
                  className={`px-2 py-1.5 rounded-lg border text-left transition cursor-pointer ${
                    invoiceSeries === 'VCS'
                      ? 'bg-sky-600 text-white border-sky-600 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-extrabold text-[11px] leading-tight">
                    VCS{seriesCounters.year} (Cash)
                  </div>
                  <div
                    className={`font-mono text-[10px] ${
                      invoiceSeries === 'VCS' ? 'text-sky-100' : 'text-slate-500'
                    }`}
                  >
                    Next: {nextVcsNumber}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceSeries('VCR');
                    setPaymentMethod('Credit');
                  }}
                  className={`px-2 py-1.5 rounded-lg border text-left transition cursor-pointer ${
                    invoiceSeries === 'VCR'
                      ? 'bg-amber-600 text-white border-amber-600 shadow-2xs'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="font-extrabold text-[11px] leading-tight">
                    VCR{seriesCounters.year} (Credit)
                  </div>
                  <div
                    className={`font-mono text-[10px] ${
                      invoiceSeries === 'VCR' ? 'text-amber-100' : 'text-slate-500'
                    }`}
                  >
                    Next: {nextVcrNumber}
                  </div>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Invoice Number (Auto or Manual)
              </label>
              <input
                type="text"
                value={customInvoiceNo}
                onChange={(e) => setCustomInvoiceNo(e.target.value)}
                placeholder={`Auto: ${nextInvoiceNo}`}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold text-sky-800 focus:border-sky-600 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Invoice Date Mode
              </label>
              <select
                value={invoiceDateMode}
                onChange={(e) => setInvoiceDateMode(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 focus:border-sky-600 outline-none"
              >
                <option value="live">Up to Date (Live Current Date & Time)</option>
                <option value="custom">Select Previous Day, Month, or Year</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {invoiceDateMode === 'live' ? 'Current Invoice Timestamp' : 'Choose Date & Time'}
              </label>
              {invoiceDateMode === 'live' ? (
                <div className="px-3 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-800 font-semibold flex items-center justify-between">
                  <span>Live / Up-to-Date</span>
                  <button
                    type="button"
                    onClick={() => setInvoiceDateMode('custom')}
                    className="text-[11px] text-sky-600 hover:underline font-bold cursor-pointer"
                  >
                    Change Date
                  </button>
                </div>
              ) : (
                <input
                  type="datetime-local"
                  value={customInvoiceDate}
                  onChange={(e) => setCustomInvoiceDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-sky-400 bg-white font-semibold text-slate-900 outline-none"
                />
              )}
            </div>

            {/* Live VCS27 / VCR27 Sequence Status & Deleted/Missing Number Reuse */}
            <div className="sm:col-span-2 lg:col-span-4 pt-2 border-t border-sky-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-bold text-slate-700">
                  {invoiceSeries}
                  {seriesCounters.year} Status:
                </span>
                {activeSeriesMeta.usedCount === 0 ? (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-bold font-mono">
                    Fresh Series — Starting at {nextInvoiceNo}
                  </span>
                ) : (
                  <>
                    <span className="text-slate-600">
                      Saved ({activeSeriesMeta.usedCount}):{' '}
                      <strong className="font-mono text-slate-800">
                        {activeSeriesMeta.recentUsedNumbers.join(', ')}
                      </strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-900 font-bold font-mono">
                      Next Auto: {nextInvoiceNo}
                    </span>
                  </>
                )}
                {isManualNoDuplicate && (
                  <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-800 font-bold">
                    Warning: &quot;{customInvoiceNo.trim()}&quot; already exists — choose another or delete old bill
                  </span>
                )}
              </div>

              {activeSeriesMeta.missingNumbers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-amber-800 font-bold">Deleted / Reuse Available:</span>
                  {activeSeriesMeta.missingNumbers.map((gapNo) => (
                    <button
                      key={gapNo}
                      type="button"
                      onClick={() => setCustomInvoiceNo(gapNo)}
                      className="px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 font-mono font-bold cursor-pointer"
                      title={`Click to reuse deleted invoice number ${gapNo}`}
                    >
                      {gapNo}
                    </button>
                  ))}
                  {customInvoiceNo && (
                    <button
                      type="button"
                      onClick={() => setCustomInvoiceNo('')}
                      className="px-1.5 py-0.5 rounded text-slate-500 hover:text-slate-800 underline cursor-pointer"
                    >
                      Use Auto ({nextInvoiceNo})
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Customer Details (Optional — Never Compulsory) */}
          <div className="bg-slate-50/80 rounded-xl p-4 border border-slate-200/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-sky-600" />
                Customer Information (Optional — Leave blank for Walk-in Customer)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setQuickCustomerError('');
                    setQuickCustomerForm({
                      customer_code: '',
                      name: customerName || '',
                      phone: customerPhone || '',
                      email: '',
                      address: customerAddress || '',
                      gstin: customerGstin || '',
                      dl_number: customerDl || '',
                    });
                    setShowQuickAddCustomer(true);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold shadow-2xs transition cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  + Add Customer
                </button>
                <button
                  type="button"
                  onClick={() => setShowExtraCustomerFields(!showExtraCustomerFields)}
                  className="text-xs font-semibold text-sky-600 hover:text-sky-800 cursor-pointer"
                >
                  {showExtraCustomerFields
                    ? 'Hide Wholesale / Doctor Fields'
                    : '+ Address / GSTIN / DL / Doctor'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Search Customer by Code or Name ({activeCustomers.length}) — Press Enter
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={customerPickerQuery}
                    onFocus={() => {
                      setShowCustomerDropdown(true);
                      setCustomerHighlightIdx(0);
                    }}
                    onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 180)}
                    onChange={(e) => {
                      setCustomerPickerQuery(e.target.value);
                      setShowCustomerDropdown(true);
                      setCustomerHighlightIdx(0);
                      if (!e.target.value.trim() && selectedCustomerId) {
                        setSelectedCustomerId('');
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setShowCustomerDropdown(true);
                        setCustomerHighlightIdx((prev) =>
                          filteredPickerCustomers.length === 0
                            ? 0
                            : (prev + 1) % filteredPickerCustomers.length
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setShowCustomerDropdown(true);
                        setCustomerHighlightIdx((prev) =>
                          filteredPickerCustomers.length === 0
                            ? 0
                            : (prev - 1 + filteredPickerCustomers.length) %
                              filteredPickerCustomers.length
                        );
                      } else if (e.key === 'Enter') {
                        if (filteredPickerCustomers.length > 0 && customerPickerQuery.trim()) {
                          e.preventDefault();
                          const target =
                            filteredPickerCustomers[customerHighlightIdx] ||
                            filteredPickerCustomers[0];
                          if (target) handleSelectExistingCustomer(target.id, target);
                        }
                      } else if (e.key === 'Escape') {
                        setShowCustomerDropdown(false);
                      }
                    }}
                    placeholder="Type customer code (e.g. VJSB, DR KR) or name & press Enter..."
                    className="w-full pl-8 pr-7 py-2 text-xs font-semibold rounded-lg border border-sky-300 bg-white focus:border-sky-600 focus:ring-2 focus:ring-sky-100 outline-none"
                  />
                  {(customerPickerQuery || selectedCustomerId) && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectExistingCustomer('');
                      }}
                      title="Clear selection (Walk-in / Manual)"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {showCustomerDropdown && (
                  <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100">
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectExistingCustomer('');
                      }}
                      className="w-full text-left px-3 py-2 text-xs text-slate-500 hover:bg-slate-50 font-medium cursor-pointer"
                    >
                      -- Direct Walk-in / Manual Type --
                    </button>
                    {filteredPickerCustomers.length === 0 ? (
                      <div className="px-3 py-3 text-xs text-slate-400 text-center">
                        No matching customer code or name. Click &quot;+ Add Customer&quot; above.
                      </div>
                    ) : (
                      filteredPickerCustomers.map((c, idx) => {
                        const isHighlighted = idx === customerHighlightIdx;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onMouseEnter={() => setCustomerHighlightIdx(idx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectExistingCustomer(c.id, c);
                            }}
                            className={`w-full text-left px-3 py-2 text-xs transition cursor-pointer ${
                              isHighlighted
                                ? 'bg-sky-100/90'
                                : String(selectedCustomerId) === String(c.id)
                                ? 'bg-sky-50/70'
                                : 'hover:bg-sky-50'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {c.customer_code && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-extrabold shrink-0">
                                    {c.customer_code}
                                  </span>
                                )}
                                <span className="font-bold text-slate-900 truncate">{c.name}</span>
                              </div>
                              {isHighlighted && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[9px] font-bold shrink-0">
                                  ↵ Enter
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 flex flex-wrap gap-x-2 mt-0.5">
                              {c.phone && <span>Ph: {c.phone}</span>}
                              {c.address && <span className="truncate max-w-[160px]">{c.address}</span>}
                              {c.gstin && <span className="font-mono">{c.gstin}</span>}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1 flex items-center justify-between">
                  <span>Customer Name (Optional — Type Directly)</span>
                  {selectedCustomerObj?.customer_code && (
                    <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 font-mono text-[10px] font-extrabold">
                      Code: {selectedCustomerObj.customer_code}
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Walk-in Customer (or type name)"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:border-sky-600 outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Phone Number (Optional)
                </label>
                <input
                  type="text"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="Optional Mobile No."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:border-sky-600 outline-none"
                />
              </div>
            </div>

            {!showExtraCustomerFields && (customerAddress || customerGstin || customerDl) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 rounded-lg bg-sky-50/70 border border-sky-200/80 text-[11px] text-slate-700">
                {customerAddress && (
                  <span>
                    <strong className="text-slate-600">Address:</strong> {customerAddress}
                  </span>
                )}
                {customerGstin && (
                  <span>
                    <strong className="text-slate-600">GSTIN:</strong>{' '}
                    <span className="font-mono">{customerGstin}</span>
                  </span>
                )}
                {customerDl && (
                  <span>
                    <strong className="text-slate-600">DL:</strong> {customerDl}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowExtraCustomerFields(true)}
                  className="ml-auto text-sky-700 font-semibold hover:underline cursor-pointer"
                >
                  Edit details
                </button>
              </div>
            )}

            {showExtraCustomerFields && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200/70">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Customer Address
                  </label>
                  <input
                    type="text"
                    value={customerAddress}
                    onChange={(e) => setCustomerAddress(e.target.value)}
                    placeholder="City / Street Address"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Customer GSTIN
                  </label>
                  <input
                    type="text"
                    value={customerGstin}
                    onChange={(e) => setCustomerGstin(e.target.value)}
                    placeholder="Optional GSTIN"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Buyer Drug License
                  </label>
                  <input
                    type="text"
                    value={customerDl}
                    onChange={(e) => setCustomerDl(e.target.value)}
                    placeholder="Optional DL No."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Prescribed By (Doctor)
                  </label>
                  <input
                    type="text"
                    value={doctorName}
                    onChange={(e) => setDoctorName(e.target.value)}
                    placeholder="Dr. Name (Optional)"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white outline-none"
                  />
                </div>
              </div>
            )}
            {selectedCustomerObj && Number(selectedCustomerObj.balance || 0) > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                <span className="font-semibold">
                  Pending Account Balance for {selectedCustomerObj.name}:{' '}
                  <strong className="text-red-700">
                    {formatCurrency(selectedCustomerObj.balance, symbol)}
                  </strong>
                </span>
                <span className="text-[10px] text-amber-700">
                  Tip: Collect dues or confirm payment mode before credit billing
                </span>
              </div>
            )}
          </div>

          {/* Alternate In-Stock Batch Suggestion Banner */}
          {altBatchSuggestion && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-amber-900">
                <span className="font-bold">Available Alternate Batch Found:</span>{' '}
                <strong>{altBatchSuggestion.alternative.name}</strong> — Batch{' '}
                <span className="font-mono font-bold">
                  {altBatchSuggestion.alternative.batch_number}
                </span>{' '}
                (Exp: {altBatchSuggestion.alternative.expiry_date}, Stock:{' '}
                {altBatchSuggestion.alternative.stock})
              </div>
              <button
                type="button"
                onClick={() => addProductBatchToBill(altBatchSuggestion.alternative)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Available Batch
              </button>
            </div>
          )}

          {/* PARTICULAR MEDICINE STOCK DISPLAY BAR & QUICK ACTIONS (Search happens directly inside Medicine Name column below!) */}
          <div className="rounded-xl border border-sky-200/90 bg-slate-50/80 overflow-hidden">
            <div className="p-3 sm:p-3.5 space-y-2.5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                {activeMedicineStockPanel ? (
                  <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Package className="w-4 h-4 text-sky-600 shrink-0" />
                        {activeMedicineStockPanel.codes && (
                          <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 font-mono text-[11px] font-extrabold shrink-0">
                            {activeMedicineStockPanel.codes}
                          </span>
                        )}
                        <span className="text-xs sm:text-sm font-extrabold text-slate-900 truncate">
                          {activeMedicineStockPanel.title}
                        </span>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-extrabold shrink-0 ${
                          activeMedicineStockPanel.totalStockQty > 0
                            ? 'bg-sky-100 text-sky-900 border-sky-200'
                            : 'bg-red-100 text-red-700 border-red-200'
                        }`}
                      >
                        Total Avail: {activeMedicineStockPanel.totalStockQty}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-white text-slate-700 border border-slate-200 text-[11px] font-semibold shrink-0">
                        {!isWorker && `PTS ${formatCurrency(activeMedicineStockPanel.primaryProd.purchase_price, symbol)} • `}
                        PTR {formatCurrency(activeMedicineStockPanel.primaryProd.selling_price, symbol)} • MRP {formatCurrency(activeMedicineStockPanel.primaryProd.mrp, symbol)}
                      </span>
                      {activeMedicineStockPanel.totalPreviouslyBilledCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowStockHistoryTable((prev) => !prev)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-bold cursor-pointer shrink-0"
                        >
                          <History className="w-3 h-3" />
                          <span>
                            Billed Before: {activeMedicineStockPanel.totalPreviouslyBilledQty} ({activeMedicineStockPanel.totalPreviouslyBilledCount})
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Explicit Old Batch & New Batch Stock Availability Pills (1-Click Add to Bill!) */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {activeMedicineStockPanel.oldBatches.length > 0 ? (
                        activeMedicineStockPanel.oldBatches.map((ob) => (
                          <button
                            key={ob.id}
                            type="button"
                            disabled={Number(ob.stock || 0) <= 0}
                            onClick={() => addProductBatchToBill(ob)}
                            title="Click to add this Old Batch to the bill"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 disabled:opacity-55 text-amber-950 border border-amber-300 font-bold transition cursor-pointer"
                          >
                            <span className="uppercase text-[10px] font-extrabold text-amber-800">
                              Old Batch:
                            </span>
                            <span className="font-mono">{ob.batch_number}</span>
                            <span className="text-[10px] font-medium text-amber-800">
                              (Exp {ob.expiry_date})
                            </span>
                            <span className="px-1.5 py-0.2 rounded bg-white text-amber-900 font-extrabold">
                              Avail: {ob.stock}
                            </span>
                          </button>
                        ))
                      ) : (
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 border border-slate-200 font-semibold">
                          Old Batch: None (0)
                        </span>
                      )}

                      {activeMedicineStockPanel.newBatches.map((nb) => (
                        <button
                          key={nb.id}
                          type="button"
                          disabled={Number(nb.stock || 0) <= 0}
                          onClick={() => addProductBatchToBill(nb)}
                          title="Click to add this New Batch to the bill"
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-bold transition cursor-pointer disabled:opacity-55 ${
                            Number(nb.stock || 0) > 0
                              ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-950 border-emerald-300'
                              : 'bg-red-50 text-red-700 border-red-200'
                          }`}
                        >
                          <span className="uppercase text-[10px] font-extrabold">
                            New Batch:
                          </span>
                          <span className="font-mono">{nb.batch_number}</span>
                          <span className="text-[10px] font-medium opacity-80">
                            (Exp {nb.expiry_date})
                          </span>
                          <span className="px-1.5 py-0.2 rounded bg-white font-extrabold">
                            {Number(nb.stock || 0) > 0 ? `Avail: ${nb.stock}` : 'Out of Stock (0)'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-600 flex-1 min-w-0">
                    <Layers className="w-4 h-4 text-sky-600 shrink-0" />
                    <span className="font-bold text-slate-900">Medicine Stock ({products.length} batches):</span>
                    <span className="text-slate-500 truncate">
                      Type a <strong>Medicine Code</strong> (e.g. BHD3, VPJGM, VESTEL) or <strong>Name</strong> below to see Old &amp; New Batch availability
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowMedicineCatalog((prev) => !prev)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                      showMedicineCatalog
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {showMedicineCatalog ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                    <span>{showMedicineCatalog ? 'Hide Catalog' : 'Browse All'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBillScanner(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-sky-600 hover:from-indigo-700 hover:to-sky-700 text-white text-xs font-bold transition cursor-pointer"
                    title="Scan Bill Image & Inward Batches"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>Scan Bill</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualEntry(!showManualEntry)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showManualEntry ? 'Close Manual' : 'Manual'}</span>
                  </button>
                </div>
              </div>

              {/* Optional expandable Previously Billed History for active medicine */}
              {showStockHistoryTable &&
                activeMedicineStockPanel &&
                activeMedicineStockPanel.previouslyBilled.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                    <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5 text-sky-600" />
                        Previously Billed History — {activeMedicineStockPanel.title}
                      </span>
                      {activeMedicineStockPanel.lastBilledRate !== null && (
                        <span className="text-[11px] font-bold text-emerald-700">
                          Last Billed Rate: {formatCurrency(activeMedicineStockPanel.lastBilledRate, symbol)}
                        </span>
                      )}
                    </div>
                    <div className="overflow-x-auto max-h-36 overflow-y-auto">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-200">
                          <tr>
                            <th className="py-1.5 px-2.5 font-semibold">Invoice No</th>
                            <th className="py-1.5 px-2 font-semibold">Date</th>
                            <th className="py-1.5 px-2 font-semibold">Customer</th>
                            <th className="py-1.5 px-2 font-semibold">Batch</th>
                            <th className="py-1.5 px-2 font-semibold text-center">Qty</th>
                            <th className="py-1.5 px-2 font-semibold text-right">Billed Rate</th>
                            <th className="py-1.5 px-2.5 font-semibold text-right">Line Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeMedicineStockPanel.previouslyBilled.map((b, i) => (
                            <tr key={`${b.invoiceId}-${i}`} className="hover:bg-slate-50">
                              <td className="py-1.5 px-2.5 font-bold text-sky-700">{b.invoiceNumber}</td>
                              <td className="py-1.5 px-2 text-slate-600 whitespace-nowrap">
                                {formatDateShort(b.date)}
                              </td>
                              <td className="py-1.5 px-2 font-semibold text-slate-800 max-w-[180px] truncate">
                                {b.customerName}
                              </td>
                              <td className="py-1.5 px-2 font-mono text-slate-700">{b.batchNumber}</td>
                              <td className="py-1.5 px-2 text-center font-bold text-slate-900">
                                {b.quantity}
                                {b.freeQty > 0 ? ` (+${b.freeQty})` : ''}
                              </td>
                              <td className="py-1.5 px-2 text-right font-bold text-emerald-700">
                                {formatCurrency(b.unitPrice, symbol)}
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-semibold text-slate-800">
                                {formatCurrency(b.lineTotal, symbol)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

              {/* Category Filter & Catalog Search (only when Browse All is toggled open) */}
              {showSearchResultsGrid && (
                <div className="space-y-2 pt-1 border-t border-slate-200/80">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter full catalog by name, batch, or SKU..."
                      className="w-full pl-9 pr-8 py-1.5 text-xs bg-white rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSelectedCategory(cat)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 transition cursor-pointer ${
                          selectedCategory === cat
                            ? 'bg-sky-600 text-white'
                            : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Manual Medicine / New Batch Entry Form */}
              {showManualEntry && (
                <form
                  onSubmit={handleAddManualItem}
                  className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5 text-xs"
                >
                  <div className="font-bold text-emerald-900">
                    Manually Type Medicine & Batch Details
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      required
                      value={manualItem.name}
                      onChange={(e) => setManualItem({ ...manualItem, name: e.target.value })}
                      placeholder="Medicine Name *"
                      className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white outline-none font-semibold"
                    />
                    <input
                      type="text"
                      required
                      value={manualItem.batch_number}
                      onChange={(e) => setManualItem({ ...manualItem, batch_number: e.target.value })}
                      placeholder="Batch Number *"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white outline-none font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={manualItem.expiry_date}
                      onChange={(e) => setManualItem({ ...manualItem, expiry_date: e.target.value })}
                      placeholder="Expiry YYYY-MM-DD *"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600">PTS / Purchase ({symbol})</label>
                      <input
                        type="number"
                        step="0.01"
                        value={manualItem.purchase_price}
                        onChange={(e) =>
                          setManualItem({ ...manualItem, purchase_price: e.target.value })
                        }
                        placeholder="PTS"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-emerald-800">
                        PTR / Selling ({symbol}) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={manualItem.selling_price}
                        onChange={(e) =>
                          setManualItem({ ...manualItem, selling_price: e.target.value })
                        }
                        placeholder="PTR"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-emerald-400 bg-white font-bold outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600">MRP ({symbol})</label>
                      <input
                        type="number"
                        step="0.01"
                        value={manualItem.mrp}
                        onChange={(e) => setManualItem({ ...manualItem, mrp: e.target.value })}
                        placeholder="MRP"
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-sky-800">Bill Qty *</label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={manualItem.quantity}
                        onChange={(e) => setManualItem({ ...manualItem, quantity: e.target.value })}
                        className="w-full px-2 py-1.5 rounded-lg border border-sky-400 bg-white font-bold outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500">Disc %</label>
                      <input
                        type="number"
                        step="0.5"
                        value={manualItem.item_discount_percent}
                        onChange={(e) =>
                          setManualItem({ ...manualItem, item_discount_percent: e.target.value })
                        }
                        placeholder="0"
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500">Batch Stock</label>
                      <input
                        type="number"
                        min="1"
                        value={manualItem.stock}
                        onChange={(e) => setManualItem({ ...manualItem, stock: e.target.value })}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={manualItem.save_to_inventory}
                        onChange={(e) =>
                          setManualItem({ ...manualItem, save_to_inventory: e.target.checked })
                        }
                      />
                      Also save as new batch in Inventory (5% GST)
                    </label>
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                    >
                      + Add to Bill
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Full-Width Multi-Column Search Results / Catalog Grid (Shows Old/New Stock, Previously Billed & PTS/PTR/MRP!) */}
            {showSearchResultsGrid && (
              <div className="border-t border-slate-200 max-h-[420px] overflow-y-auto p-2.5 bg-white space-y-3">
                {/* Medicine Code Stock & Previous Billing Intelligence Panel */}
                {medicineCodeInsight && (
                  <div className="rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/60 via-white to-sky-50/60 p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Package className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span className="font-extrabold text-slate-900 text-xs sm:text-sm">
                          {medicineCodeInsight.title}
                        </span>
                        {medicineCodeInsight.codes && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 font-mono text-[10px] font-bold">
                            Code: {medicineCodeInsight.codes}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-200 font-bold">
                          Old Stock: {medicineCodeInsight.oldStockQty}
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold">
                          New Stock: {medicineCodeInsight.newStockQty}
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-sky-100 text-sky-900 border border-sky-200 font-bold">
                          Total Stock: {medicineCodeInsight.totalStockQty}
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 border border-slate-200 font-bold">
                          Billed Before: {medicineCodeInsight.totalPreviouslyBilledQty} units ({medicineCodeInsight.totalPreviouslyBilledCount} bill{medicineCodeInsight.totalPreviouslyBilledCount === 1 ? '' : 's'})
                        </span>
                      </div>
                    </div>

                    {/* Previously Billed History for This Medicine */}
                    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                      <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5 text-sky-600" />
                          Previously Billed History ({medicineCodeInsight.totalPreviouslyBilledCount})
                        </span>
                        {medicineCodeInsight.lastBilledRate !== null && (
                          <span className="text-[11px] font-bold text-emerald-700">
                            Last Billed Rate: {formatCurrency(medicineCodeInsight.lastBilledRate, symbol)}
                          </span>
                        )}
                      </div>
                      {medicineCodeInsight.previouslyBilled.length === 0 ? (
                        <div className="px-3 py-2.5 text-[11px] text-slate-400">
                          This medicine has not been billed in recent invoices yet.
                        </div>
                      ) : (
                        <div className="overflow-x-auto max-h-36 overflow-y-auto">
                          <table className="w-full text-[11px] text-left">
                            <thead className="bg-slate-50/80 text-slate-500 border-b border-slate-200">
                              <tr>
                                <th className="py-1.5 px-2.5 font-semibold">Invoice No</th>
                                <th className="py-1.5 px-2 font-semibold">Date</th>
                                <th className="py-1.5 px-2 font-semibold">Customer</th>
                                <th className="py-1.5 px-2 font-semibold">Batch</th>
                                <th className="py-1.5 px-2 font-semibold text-center">Qty</th>
                                <th className="py-1.5 px-2 font-semibold text-right">Billed Rate</th>
                                <th className="py-1.5 px-2.5 font-semibold text-right">Line Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {medicineCodeInsight.previouslyBilled.map((b, i) => (
                                <tr key={`${b.invoiceId}-${i}`} className="hover:bg-slate-50">
                                  <td className="py-1.5 px-2.5 font-bold text-sky-700">
                                    {b.invoiceNumber}
                                  </td>
                                  <td className="py-1.5 px-2 text-slate-600 whitespace-nowrap">
                                    {formatDateShort(b.date)}
                                  </td>
                                  <td className="py-1.5 px-2 font-semibold text-slate-800 max-w-[180px] truncate">
                                    {b.customerName}
                                  </td>
                                  <td className="py-1.5 px-2 font-mono text-slate-700">
                                    {b.batchNumber}
                                  </td>
                                  <td className="py-1.5 px-2 text-center font-bold text-slate-900">
                                    {b.quantity}
                                    {b.freeQty > 0 ? ` (+${b.freeQty})` : ''}
                                  </td>
                                  <td className="py-1.5 px-2 text-right font-bold text-emerald-700">
                                    {formatCurrency(b.unitPrice, symbol)}
                                  </td>
                                  <td className="py-1.5 px-2.5 text-right font-semibold text-slate-800">
                                    {formatCurrency(b.lineTotal, symbol)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {filteredProducts.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    No medicine batches match &quot;{searchQuery}&quot;. Click &quot;+ Manual&quot; above to enter it directly.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {filteredProducts.map((product) => {
                      const outOfStock = Number(product.stock) <= 0;
                      const lowStock =
                        Number(product.stock) > 0 &&
                        Number(product.stock) <= Number(product.min_stock_level);
                      const inCartQty = cartQtyByProductId.get(product.id);
                      const isBestBatch = bestBatchIds.has(product.id);
                      const isExpSoon = expiringSoonIds.has(product.id);
                      const stockAgeTag = medicineCodeInsight?.batchTagMap?.get(product.id) || null;

                      return (
                        <div
                          key={product.id}
                          onClick={() => addProductBatchToBill(product)}
                          className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition ${
                            outOfStock
                              ? 'opacity-65 bg-slate-50 border-slate-200 hover:bg-amber-50/40 cursor-pointer'
                              : 'bg-white border-slate-200 hover:border-sky-400 hover:bg-sky-50/50 cursor-pointer'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                                {product.name}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[10px] font-bold">
                                {product.batch_number}
                              </span>
                              {stockAgeTag === 'OLD STOCK' && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-bold">
                                  OLD STOCK
                                </span>
                              )}
                              {stockAgeTag === 'NEW STOCK' && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold">
                                  NEW STOCK
                                </span>
                              )}
                              {isBestBatch && (
                                <span
                                  className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold"
                                  title="Earliest non-expired batch (FEFO recommended)"
                                >
                                  Best Batch
                                </span>
                              )}
                              {isExpSoon && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                  Exp Soon
                                </span>
                              )}
                              {inCartQty !== undefined && (
                                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800">
                                  {inCartQty === 'Added' ? 'In Bill' : `In Bill: ${inCartQty}`}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {!isWorker && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold">
                                  PTS: {formatCurrency(product.purchase_price, symbol)}
                                </span>
                              )}
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                                PTR: {formatCurrency(product.selling_price, symbol)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-semibold">
                                MRP: {formatCurrency(product.mrp, symbol)}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-500 flex flex-wrap gap-x-2.5">
                              <span>Exp: {product.expiry_date}</span>
                              <span
                                className={`font-bold ${
                                  outOfStock
                                    ? 'text-red-600'
                                    : lowStock
                                    ? 'text-amber-600'
                                    : 'text-emerald-600'
                                }`}
                              >
                                {outOfStock ? 'Out of Stock' : `Stock: ${product.stock}`}
                              </span>
                              <span>Code: {product.sku}</span>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={outOfStock}
                            onClick={(e) => {
                              e.stopPropagation();
                              addProductBatchToBill(product);
                            }}
                            className="w-8 h-8 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white flex items-center justify-center shadow-2xs transition shrink-0 cursor-pointer"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Editable Line Items Table (Full-Width with PTS, PTR, MRP & Bill Rate all visible) */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-700 uppercase border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-2.5 font-semibold min-w-[175px]">
                      Medicine Name
                    </th>
                    <th className="py-2.5 px-2 font-semibold w-28">Batch & Exp</th>
                    <th className="py-2.5 px-1 font-semibold text-center w-14">Qty</th>
                    <th className="py-2.5 px-1 font-semibold text-center w-14 text-emerald-700 bg-emerald-50">Free</th>
                    {!isWorker && (
                      <th className="py-2.5 px-1.5 font-semibold text-right w-20 text-indigo-800 bg-indigo-50/70">
                        PTS ({symbol})
                      </th>
                    )}
                    <th className="py-2.5 px-1.5 font-semibold text-right w-20 text-sky-800 bg-sky-50/70">
                      PTR ({symbol})
                    </th>
                    <th className="py-2.5 px-1.5 font-semibold text-right w-20">
                      MRP ({symbol})
                    </th>
                    <th className="py-2.5 px-1.5 font-semibold text-right w-24 text-emerald-800 bg-emerald-50/70">
                      Bill Rate ({symbol})
                    </th>
                    <th className="py-2.5 px-1.5 font-semibold text-right w-16">Disc%</th>
                    {enableGst && (
                      <th className="py-2.5 px-1.5 font-semibold text-right w-16">GST%</th>
                    )}
                    <th className="py-2.5 px-2.5 font-semibold text-right min-w-[92px]">Total</th>
                    <th className="py-2.5 px-1.5 text-center w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {calculations.computedItems.map((item) => {
                      const ptsQuickVal =
                        item.purchase_price !== '' && Number(item.purchase_price) > 0
                          ? item.purchase_price
                          : Number(item.ref_pts || 0) > 0
                          ? String(item.ref_pts)
                          : '';
                      const ptrQuickVal =
                        item.ptr !== '' && Number(item.ptr) > 0
                          ? item.ptr
                          : Number(item.ref_ptr || 0) > 0
                          ? String(item.ref_ptr)
                          : '';
                      const stockInfo = stockBreakdownByNormName.get(
                        normalizeMedicineKey(item.product_name)
                      );
                      const thisRole = stockInfo?.batchRoleById?.get(Number(item.product_id));
                      const oldStockQty = stockInfo ? stockInfo.oldStockQty : 0;
                      const newStockQty = stockInfo
                        ? stockInfo.newStockQty
                        : Number(item.available_stock || 0);
                      const switchToOldBatch =
                        stockInfo?.hasMultipleBatches &&
                        thisRole !== 'OLD' &&
                        stockInfo.firstInStockOld &&
                        Number(stockInfo.firstInStockOld.id) !== Number(item.product_id)
                          ? stockInfo.firstInStockOld
                          : null;
                      const switchToNewBatch =
                        stockInfo?.hasMultipleBatches &&
                        thisRole === 'OLD' &&
                        stockInfo.firstInStockNew &&
                        Number(stockInfo.firstInStockNew.id) !== Number(item.product_id)
                          ? stockInfo.firstInStockNew
                          : null;
                      return (
                      <tr key={item.row_uid} className="hover:bg-slate-50">
                        <td className="py-2 px-2.5">
                          <input
                            type="text"
                            value={item.product_name}
                            onFocus={(e) => {
                              setFocusedMedName(item.product_name || '');
                              openMedPickerForInput(item.row_uid, item.product_name, e.currentTarget);
                            }}
                            onBlur={() =>
                              setTimeout(
                                () =>
                                  setActiveMedPicker((prev) =>
                                    prev?.rowUid === item.row_uid ? null : prev
                                  ),
                                180
                              )
                            }
                            onChange={(e) => {
                              updateCartItem(item.row_uid, 'product_name', e.target.value);
                              setFocusedMedName(e.target.value);
                              openMedPickerForInput(item.row_uid, e.target.value, e.currentTarget);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowDown' && inlineMedMatches.length > 0) {
                                e.preventDefault();
                                setMedHighlightIdx((prev) => (prev + 1) % inlineMedMatches.length);
                              } else if (e.key === 'ArrowUp' && inlineMedMatches.length > 0) {
                                e.preventDefault();
                                setMedHighlightIdx(
                                  (prev) => (prev - 1 + inlineMedMatches.length) % inlineMedMatches.length
                                );
                              } else if (
                                e.key === 'Enter' &&
                                activeMedPicker?.rowUid === item.row_uid &&
                                inlineMedMatches.length > 0
                              ) {
                                e.preventDefault();
                                const chosen =
                                  inlineMedMatches[medHighlightIdx] || inlineMedMatches[0];
                                if (chosen) handleSelectInlineMedicine(chosen);
                              } else if (e.key === 'Escape') {
                                setActiveMedPicker(null);
                              }
                            }}
                            placeholder="Type medicine name or code to search..."
                            className="w-full px-2 py-1 font-bold text-slate-900 rounded-lg border border-slate-200 focus:border-sky-600 focus:ring-2 focus:ring-sky-100 outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-1 mt-1 pl-0.5 text-[10px]">
                            <span className="text-slate-500 font-semibold">
                              Avail: {item.available_stock}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded font-bold border ${
                                oldStockQty > 0
                                  ? 'bg-amber-50 text-amber-900 border-amber-200'
                                  : 'bg-slate-50 text-slate-400 border-slate-200'
                              }`}
                            >
                              Old Stock: {oldStockQty}
                            </span>
                            <span className="px-1.5 py-0.2 rounded font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              New Stock: {newStockQty}
                            </span>
                            {thisRole === 'OLD' && (
                              <span className="px-1 py-0.2 rounded bg-amber-500 text-white font-bold text-[9px]">
                                BILLING OLD
                              </span>
                            )}
                            {thisRole === 'NEW' && stockInfo?.hasMultipleBatches && (
                              <span className="px-1 py-0.2 rounded bg-emerald-600 text-white font-bold text-[9px]">
                                BILLING NEW
                              </span>
                            )}
                            {switchToOldBatch && (
                              <button
                                type="button"
                                onClick={() => switchCartRowBatch(item.row_uid, switchToOldBatch)}
                                className="px-1.5 py-0.2 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold underline cursor-pointer"
                                title={`Switch to Old Stock batch ${switchToOldBatch.batch_number} (Exp: ${switchToOldBatch.expiry_date})`}
                              >
                                Use Old ({switchToOldBatch.batch_number})
                              </button>
                            )}
                            {switchToNewBatch && (
                              <button
                                type="button"
                                onClick={() => switchCartRowBatch(item.row_uid, switchToNewBatch)}
                                className="px-1.5 py-0.2 rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-900 font-bold underline cursor-pointer"
                                title={`Switch to New Stock batch ${switchToNewBatch.batch_number} (Exp: ${switchToNewBatch.expiry_date})`}
                              >
                                Use New ({switchToNewBatch.batch_number})
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-2 space-y-1">
                          <input
                            type="text"
                            value={item.batch_number}
                            onChange={(e) =>
                              updateCartItem(item.row_uid, 'batch_number', e.target.value)
                            }
                            placeholder="Batch"
                            className="w-24 px-1.5 py-0.5 font-mono text-[11px] rounded border border-slate-200 focus:border-sky-600 outline-none"
                          />
                          <input
                            type="text"
                            value={item.expiry_date}
                            onChange={(e) =>
                              updateCartItem(item.row_uid, 'expiry_date', e.target.value)
                            }
                            placeholder="YYYY-MM-DD"
                            className="w-24 px-1.5 py-0.5 text-[10px] text-slate-600 rounded border border-slate-200 focus:border-sky-600 outline-none"
                          />
                        </td>
                        <td className="py-2 px-1 text-center">
                          <StepperNumberInput
                            value={item.quantity}
                            onChange={(val) => updateCartItem(item.row_uid, 'quantity', val)}
                            min={1}
                            max={item.available_stock}
                            step={1}
                            placeholder="Qty"
                            title="Quantity (use ▲/▼ or type directly)"
                            wrapperClass="w-18 border-slate-300 bg-white focus-within:border-sky-600"
                            inputClass="text-center font-bold text-slate-900"
                          />
                        </td>
                        <td className="py-2 px-1 text-center">
                          <StepperNumberInput
                            value={item.free_quantity}
                            onChange={(val) => updateCartItem(item.row_uid, 'free_quantity', val)}
                            min={0}
                            step={1}
                            placeholder="Free"
                            title="Free Quantity (use ▲/▼ or type directly)"
                            wrapperClass="w-16 border-emerald-300 bg-emerald-50 focus-within:border-emerald-600"
                            inputClass="text-center font-bold text-emerald-800"
                            borderDividerClass="border-emerald-200"
                            btnClass="text-emerald-700 hover:bg-emerald-100"
                          />
                        </td>
                        {!isWorker && (
                          <td className="py-2 px-1.5 text-right bg-indigo-50/30">
                            <StepperNumberInput
                              value={item.purchase_price}
                              onChange={(val) =>
                                updateCartItem(item.row_uid, 'purchase_price', val)
                              }
                              min={0}
                              step={1}
                              decimal
                              placeholder="PTS"
                              title="PTS (Price to Stockist / Purchase Rate)"
                              wrapperClass="w-22 border-indigo-200 bg-white focus-within:border-indigo-500"
                              inputClass="text-right font-semibold text-indigo-800"
                              borderDividerClass="border-indigo-100"
                              btnClass="text-indigo-500 hover:bg-indigo-50 hover:text-indigo-800"
                            />
                          </td>
                        )}
                        <td className="py-2 px-1.5 text-right bg-sky-50/30">
                          <StepperNumberInput
                            value={item.ptr}
                            onChange={(val) => updateCartItem(item.row_uid, 'ptr', val)}
                            min={0}
                            step={1}
                            decimal
                            placeholder="PTR"
                            title="PTR (Price to Retailer)"
                            wrapperClass="w-22 border-sky-200 bg-white focus-within:border-sky-600"
                            inputClass="text-right font-semibold text-sky-800"
                            borderDividerClass="border-sky-100"
                            btnClass="text-sky-600 hover:bg-sky-50 hover:text-sky-900"
                          />
                        </td>
                        <td className="py-2 px-1.5 text-right">
                          <StepperNumberInput
                            value={item.mrp}
                            onChange={(val) => updateCartItem(item.row_uid, 'mrp', val)}
                            min={0}
                            step={1}
                            decimal
                            placeholder="MRP"
                            title="MRP (Maximum Retail Price)"
                            wrapperClass="w-22 border-slate-200 bg-white focus-within:border-sky-600"
                            inputClass="text-right font-semibold text-slate-700"
                          />
                        </td>
                        <td className="py-2 px-1.5 text-right bg-emerald-50/30">
                          <StepperNumberInput
                            value={item.unit_price}
                            onChange={(val) => updateCartItem(item.row_uid, 'unit_price', val)}
                            min={0}
                            step={1}
                            decimal
                            placeholder="Rate"
                            title="Active Bill Rate used to calculate invoice total"
                            wrapperClass="w-24 border-emerald-400 bg-white focus-within:border-emerald-600"
                            inputClass="text-right font-bold text-emerald-900"
                            borderDividerClass="border-emerald-200"
                            btnClass="text-emerald-700 hover:bg-emerald-50 hover:text-emerald-900"
                          />
                          {(ptsQuickVal || ptrQuickVal) && (
                            <div className="flex justify-end gap-1 mt-1">
                              {!isWorker && ptsQuickVal && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCartItem(item.row_uid, 'unit_price', ptsQuickVal)
                                  }
                                  className="px-1 py-0.2 rounded text-[9px] font-bold bg-indigo-100 hover:bg-indigo-200 text-indigo-800 cursor-pointer"
                                  title={`Click to set Bill Rate = PTS (${symbol}${ptsQuickVal})`}
                                >
                                  PTS
                                </button>
                              )}
                              {ptrQuickVal && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateCartItem(item.row_uid, 'unit_price', ptrQuickVal)
                                  }
                                  className="px-1 py-0.2 rounded text-[9px] font-bold bg-sky-100 hover:bg-sky-200 text-sky-800 cursor-pointer"
                                  title={`Click to set Bill Rate = PTR (${symbol}${ptrQuickVal})`}
                                >
                                  PTR
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-1.5 text-right">
                          <StepperNumberInput
                            value={item.item_discount_percent}
                            onChange={(val) =>
                              updateCartItem(item.row_uid, 'item_discount_percent', val)
                            }
                            min={0}
                            max={100}
                            step={1}
                            decimal
                            placeholder="Disc%"
                            title="Item Discount %"
                            wrapperClass="w-18 border-slate-300 bg-white focus-within:border-sky-600"
                            inputClass="text-right text-slate-800"
                          />
                        </td>
                        {enableGst && (
                          <td className="py-2 px-1.5 text-right">
                            <StepperNumberInput
                              value={item.gst_percentage}
                              onChange={(val) =>
                                updateCartItem(item.row_uid, 'gst_percentage', val)
                              }
                              min={0}
                              max={28}
                              step={1}
                              decimal
                              placeholder="5"
                              title="GST %"
                              wrapperClass="w-16 border-slate-300 bg-white focus-within:border-sky-600"
                              inputClass="text-right font-semibold text-slate-800"
                            />
                          </td>
                        )}
                        <td className="py-2 px-2.5 text-right font-bold text-slate-900">
                          {formatCurrency(item.line_total, symbol)}
                        </td>
                        <td className="py-2 px-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => removeCartItem(item.row_uid)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition cursor-pointer"
                            title="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                    })}

                  {/* ALWAYS-READY INLINE MEDICINE SEARCH ROW (Type right inside Medicine Name & press Enter!) */}
                  <tr className="bg-sky-50/40 hover:bg-sky-50/70">
                    <td className="py-2.5 px-2.5">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-sky-600 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={newRowMedQuery}
                          onFocus={(e) =>
                            openMedPickerForInput('NEW', newRowMedQuery, e.currentTarget)
                          }
                          onBlur={() =>
                            setTimeout(
                              () =>
                                setActiveMedPicker((prev) =>
                                  prev?.rowUid === 'NEW' ? null : prev
                                ),
                              180
                            )
                          }
                          onChange={(e) => {
                            setNewRowMedQuery(e.target.value);
                            openMedPickerForInput('NEW', e.target.value, e.currentTarget);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown' && inlineMedMatches.length > 0) {
                              e.preventDefault();
                              setMedHighlightIdx((prev) => (prev + 1) % inlineMedMatches.length);
                            } else if (e.key === 'ArrowUp' && inlineMedMatches.length > 0) {
                              e.preventDefault();
                              setMedHighlightIdx(
                                (prev) =>
                                  (prev - 1 + inlineMedMatches.length) % inlineMedMatches.length
                              );
                            } else if (e.key === 'Enter' && inlineMedMatches.length > 0) {
                              e.preventDefault();
                              const chosen =
                                inlineMedMatches[medHighlightIdx] ||
                                inlineMedMatches.find((p) => Number(p.stock) > 0) ||
                                inlineMedMatches[0];
                              if (chosen) handleSelectInlineMedicine(chosen);
                            } else if (e.key === 'Escape') {
                              setActiveMedPicker(null);
                            }
                          }}
                          placeholder="+ Type medicine name, code, or batch & press Enter..."
                          className="w-full pl-8 pr-7 py-1.5 font-semibold text-slate-900 rounded-lg border-2 border-dashed border-sky-400 bg-white focus:border-solid focus:border-sky-600 focus:ring-2 focus:ring-sky-100 outline-none"
                        />
                        {newRowMedQuery && (
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setNewRowMedQuery('');
                              setActiveMedPicker(null);
                            }}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                    <td
                      colSpan={(!isWorker ? 1 : 0) + (enableGst ? 1 : 0) + 9}
                      className="py-2.5 px-3 text-[11px] text-slate-400 italic"
                    >
                      Type medicine name or code in the box on the left — live Old/New Stock appears above &amp; press <strong className="text-sky-700 not-italic">Enter</strong> to add to bill
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Unclipped Floating Autocomplete Dropdown for Inline Medicine Name Search */}
          {activeMedPicker && (activeMedPicker.query.trim() || activeMedPicker.rowUid === 'NEW') && (
            <div
              style={{
                position: 'fixed',
                top: `${activeMedPicker.rect.top}px`,
                left: `${activeMedPicker.rect.left}px`,
                width: `${activeMedPicker.rect.width}px`,
              }}
              className="z-50 bg-white border border-sky-300 rounded-xl shadow-2xl max-h-72 overflow-y-auto divide-y divide-slate-100"
            >
              {inlineMedMatches.length === 0 ? (
                <div className="px-3.5 py-4 text-xs text-slate-400 text-center">
                  No medicine matched &quot;{activeMedPicker.query}&quot;. Click &quot;+ Manual&quot; above to enter it directly.
                </div>
              ) : (
                inlineMedMatches.map((p, idx) => {
                  const isHighlighted = idx === medHighlightIdx;
                  const outOfStock = Number(p.stock || 0) <= 0;
                  const sb = stockBreakdownByNormName.get(normalizeMedicineKey(p.name));
                  const role = sb?.batchRoleById?.get(Number(p.id));
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onMouseEnter={() => setMedHighlightIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectInlineMedicine(p);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition cursor-pointer ${
                        isHighlighted ? 'bg-sky-100/90' : 'hover:bg-sky-50'
                      } ${outOfStock ? 'opacity-60' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          {p.sku && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-extrabold shrink-0">
                              {p.sku}
                            </span>
                          )}
                          <span className="font-extrabold text-slate-900 truncate">{p.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[10px] font-bold">
                            {p.batch_number}
                          </span>
                          {role === 'OLD' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 text-[9px] font-extrabold">
                              OLD BATCH
                            </span>
                          )}
                          {role === 'NEW' && sb?.hasMultipleBatches && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[9px] font-extrabold">
                              NEW BATCH
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                              outOfStock
                                ? 'bg-red-100 text-red-700'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {outOfStock ? 'Out of Stock' : `Stock: ${p.stock}`}
                          </span>
                          {isHighlighted && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[9px] font-bold">
                              ↵ Enter
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 mt-0.5">
                        <span>Exp: {p.expiry_date}</span>
                        {!isWorker && (
                          <span className="font-semibold text-indigo-700">
                            PTS: {formatCurrency(p.purchase_price, symbol)}
                          </span>
                        )}
                        <span className="font-bold text-emerald-700">
                          PTR: {formatCurrency(p.selling_price, symbol)}
                        </span>
                        <span className="font-semibold text-slate-700">
                          MRP: {formatCurrency(p.mrp, symbol)}
                        </span>
                        {p.sku && <span className="font-mono">Code: {p.sku}</span>}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* Live Rate & Margin Guardrail Suggestions */}
          {liveBillHints.length > 0 && (
            <div className="space-y-1.5">
              {liveBillHints.map((hint, idx) => (
                <div
                  key={idx}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center gap-2 ${
                    hint.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{hint.text}</span>
                </div>
              ))}
            </div>
          )}

          {/* Discounts, Tax Settings & Payment Summary */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 pt-2">
            <div className="md:col-span-6 space-y-3.5 text-xs">
              <div className="flex flex-wrap items-center gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableGst}
                    onChange={(e) => setEnableGst(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  Apply GST Tax
                </label>

                {enableGst && (
                  <label className="inline-flex items-center gap-2 font-medium text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taxInclusive}
                      onChange={(e) => setTaxInclusive(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    Rates are GST-Inclusive
                  </label>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Additional Bill Discount (Editable)
                </label>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-slate-300 p-0.5 bg-slate-50">
                    <button
                      type="button"
                      onClick={() => setDiscountType('amount')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        discountType === 'amount' ? 'bg-sky-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      {symbol} Flat
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiscountType('percent')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                        discountType === 'percent' ? 'bg-sky-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      % Percent
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    placeholder={discountType === 'percent' ? 'Discount %' : 'Discount Amount'}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => {
                      const nextMethod = e.target.value;
                      setPaymentMethod(nextMethod);
                      if (!customInvoiceNo.trim()) {
                        setInvoiceSeries(nextMethod === 'Credit' ? 'VCR' : 'VCS');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800 focus:border-sky-600 outline-none"
                  >
                    {paymentMethods.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                    Amount Paid ({symbol})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={customAmountPaid}
                    onChange={(e) => setCustomAmountPaid(e.target.value)}
                    placeholder={`Default: ${calculations.grandTotal}`}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none font-semibold"
                  />
                </div>
              </div>
            </div>

            {/* Right Summary Box */}
            <div className="md:col-span-6 bg-slate-50 rounded-2xl p-4 border border-slate-200 flex flex-col justify-between">
              <div className="space-y-2 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Taxable Subtotal ({cart.length} items):</span>
                  <span className="font-semibold text-slate-900">
                    {formatCurrency(calculations.subtotal, symbol)}
                  </span>
                </div>
                {calculations.billDiscountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Bill Discount:</span>
                    <span className="font-semibold">
                      - {formatCurrency(calculations.billDiscountAmount, symbol)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <span>GST Tax (CGST + SGST):</span>
                  <span className="font-semibold text-slate-900">
                    {formatCurrency(calculations.taxAmount, symbol)}
                  </span>
                </div>
                {calculations.roundOff !== 0 && (
                  <div className="flex justify-between text-slate-500">
                    <span>Round Off:</span>
                    <span>{formatCurrency(calculations.roundOff, symbol)}</span>
                  </div>
                )}

                <div className="pt-2.5 border-t border-slate-200 flex justify-between items-baseline">
                  <span className="text-sm font-bold text-slate-900">GRAND TOTAL:</span>
                  <span className="text-2xl font-bold text-sky-700">
                    {formatCurrency(calculations.grandTotal, symbol)}
                  </span>
                </div>

                {calculations.balanceDue > 0 && (
                  <div className="flex justify-between text-red-600 font-semibold pt-1">
                    <span>Balance Due (Credit):</span>
                    <span>{formatCurrency(calculations.balanceDue, symbol)}</span>
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={cart.length === 0}
                  onClick={handlePreviewDraftBill}
                  className="py-3 px-3.5 rounded-xl border border-sky-300 bg-white hover:bg-sky-50 disabled:opacity-50 text-sky-700 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Eye className="w-4 h-4" />
                  Preview
                </button>
                <button
                  type="button"
                  disabled={submitting || cart.length === 0}
                  onClick={handleSaveAndGenerateInvoice}
                  className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-bold text-sm shadow-sm flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <CheckCircle2 className="w-5 h-5" />
                  {submitting
                    ? 'Saving Invoice...'
                    : `Save & Print Invoice (${formatCurrency(calculations.grandTotal, symbol)})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quick Add New Customer Modal (Directly inside Billing — never leaves cart) */}
      {showQuickAddCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-sky-600" />
                Add Customer to Directory
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickAddCustomer(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleQuickAddCustomer} className="p-5 space-y-3 text-xs">
              {quickCustomerError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-medium">
                  {quickCustomerError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Customer Code</label>
                  <input
                    type="text"
                    value={quickCustomerForm.customer_code}
                    onChange={(e) =>
                      setQuickCustomerForm({
                        ...quickCustomerForm,
                        customer_code: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="e.g. VJSB"
                    className="w-full px-3 py-2 rounded-lg border border-indigo-200 font-mono font-bold uppercase focus:border-sky-600 outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Customer Name *</label>
                  <input
                    type="text"
                    required
                    value={quickCustomerForm.name}
                    onChange={(e) =>
                      setQuickCustomerForm({ ...quickCustomerForm, name: e.target.value })
                    }
                    placeholder="Pharmacy / Doctor / Customer Name"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={quickCustomerForm.phone}
                    onChange={(e) =>
                      setQuickCustomerForm({ ...quickCustomerForm, phone: e.target.value })
                    }
                    placeholder="Optional Phone"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={quickCustomerForm.email}
                    onChange={(e) =>
                      setQuickCustomerForm({ ...quickCustomerForm, email: e.target.value })
                    }
                    placeholder="Optional Email"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={quickCustomerForm.address}
                  onChange={(e) =>
                    setQuickCustomerForm({ ...quickCustomerForm, address: e.target.value })
                  }
                  placeholder="Street / Area / City"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">GST Number</label>
                  <input
                    type="text"
                    value={quickCustomerForm.gstin}
                    onChange={(e) =>
                      setQuickCustomerForm({ ...quickCustomerForm, gstin: e.target.value })
                    }
                    placeholder="Optional GSTIN"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Drug License No.</label>
                  <input
                    type="text"
                    value={quickCustomerForm.dl_number}
                    onChange={(e) =>
                      setQuickCustomerForm({ ...quickCustomerForm, dl_number: e.target.value })
                    }
                    placeholder="Optional DL No."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:border-sky-600 outline-none"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowQuickAddCustomer(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingQuickCustomer}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer"
                >
                  {savingQuickCustomer ? 'Saving...' : 'Save & Select for Bill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bill Scanner & Batch Inward Modal */}
      {showBillScanner && (
        <Suspense fallback={null}>
          <BillScannerModal
            settings={settings}
            onClose={() => setShowBillScanner(false)}
            onStockUpdated={onRefresh}
          />
        </Suspense>
      )}
    </div>
  );
}
