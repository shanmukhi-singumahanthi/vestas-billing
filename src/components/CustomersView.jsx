import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  UserPlus,
  Search,
  Edit3,
  Eye,
  IndianRupee,
  Phone,
  MapPin,
  Printer,
  X,
  CheckCircle2,
  Bell,
  MessageSquare,
  Mail,
  Copy,
  FileText,
  Clock,
  AlertTriangle,
  Trash2,
  Archive,
  RotateCcw,
  Users,
  Upload,
  Download,
  Building2,
  Calendar,
} from 'lucide-react';
import { apiRequest } from '../utils/api';
import {
  formatCurrency,
  formatDateTime,
  formatDateShort,
  exportToExcel,
  parseSpreadsheetFile,
} from '../utils/exportAndPdf';

const EMPTY_CUSTOMER = {
  customer_code: '',
  name: '',
  phone: '',
  email: '',
  address: '',
  gstin: '',
  dl_number: '',
  balance: 0,
  notes: '',
};

let cachedPendingSummaryMemory = null;

export default function CustomersView({
  customers = [],
  settings = {},
  onRefresh,
  onViewInvoice,
}) {
  const symbol = settings?.currency_symbol || '₹';
  const [activeSubTab, setActiveSubTab] = useState('customer_list'); // 'customer_list' | 'customers' | 'pending_bills' | 'payment_history'
  const [search, setSearch] = useState('');
  const [balanceFilter, setBalanceFilter] = useState('All');
  const [directoryStatusFilter, setDirectoryStatusFilter] = useState('active'); // 'active' | 'archived' | 'all'
  const importInputRef = useRef(null);
  const [importing, setImporting] = useState(false);

  // Pending bills & payment tracking data
  const [pendingSummary, setPendingSummary] = useState(
    () =>
      cachedPendingSummaryMemory || {
        pendingInvoices: [],
        customersWithDues: [],
        recentPayments: [],
      }
  );
  const [loadingPending, setLoadingPending] = useState(false);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [formData, setFormData] = useState(EMPTY_CUSTOMER);
  const [saving, setSaving] = useState(false);

  // Safe Delete / Archive Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState(null); // { customer, detail, loading, processing }

  // Customer Details & Purchase History Drawer/Modal
  const [selectedCustomerDetail, setSelectedCustomerDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Record Balance Payment Modal (supports Customer Balance or Specific Pending Invoice)
  const [paymentModalCustomer, setPaymentModalCustomer] = useState(null);
  const [paymentTargetInvoice, setPaymentTargetInvoice] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payNote, setPayNote] = useState('');
  const [recordingPayment, setRecordingPayment] = useState(false);

  // Payment Reminder Modal (WhatsApp / SMS / Email / Copy)
  const [reminderTarget, setReminderTarget] = useState(null); // { customerName, phone, email, balanceDue, invoices: [], singleInvoice: null }
  const [customReminderText, setCustomReminderText] = useState('');

  const [feedback, setFeedback] = useState(null);

  const loadPendingSummary = async () => {
    if (!cachedPendingSummaryMemory) {
      setLoadingPending(true);
    }
    try {
      const data = await apiRequest('/api/payments/pending-summary');
      if (data) {
        const next = {
          pendingInvoices: data.pendingInvoices || [],
          customersWithDues: data.customersWithDues || [],
          recentPayments: data.recentPayments || [],
        };
        cachedPendingSummaryMemory = next;
        setPendingSummary(next);
      }
    } catch {
      // fallback
    } finally {
      setLoadingPending(false);
    }
  };

  useEffect(() => {
    loadPendingSummary();
  }, [customers]);

  const dueMetrics = useMemo(() => {
    const customersWithDue = customers.filter((c) => Number(c.balance || 0) > 0);
    const totalCustomerReceivables = customersWithDue.reduce(
      (sum, c) => sum + Number(c.balance || 0),
      0
    );
    const pendingInvs = pendingSummary.pendingInvoices || [];
    const totalPendingBillsAmount = pendingInvs.reduce(
      (sum, inv) => sum + Number(inv.balance_due || 0),
      0
    );
    const totalOutstanding = Math.max(totalCustomerReceivables, totalPendingBillsAmount);
    const totalCollectedRecent = (pendingSummary.recentPayments || []).reduce(
      (sum, p) => sum + Number(p.amount || 0),
      0
    );
    return {
      customersWithDueCount: customersWithDue.length,
      totalCustomerReceivables,
      pendingBillsCount: pendingInvs.length,
      totalPendingBillsAmount,
      totalOutstanding,
      totalCollectedRecent,
    };
  }, [customers, pendingSummary]);

  const activeCustomersCount = useMemo(
    () => customers.filter((c) => c.is_active !== false).length,
    [customers]
  );
  const archivedCustomersCount = useMemo(
    () => customers.filter((c) => c.is_active === false).length,
    [customers]
  );

  const directoryCustomers = useMemo(() => {
    return customers.filter((c) => {
      const isActive = c.is_active !== false;
      if (directoryStatusFilter === 'active' && !isActive) return false;
      if (directoryStatusFilter === 'archived' && isActive) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        (c.customer_code || '').toLowerCase().includes(q) ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.gstin || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
      );
    });
  }, [customers, search, directoryStatusFilter]);

  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (balanceFilter === 'pending' && Number(c.balance) <= 0) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        (c.customer_code || '').toLowerCase().includes(q) ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.gstin || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
      );
    });
  }, [customers, search, balanceFilter]);

  const openAddModal = () => {
    setEditingCustomer(null);
    setFormData(EMPTY_CUSTOMER);
    setModalOpen(true);
  };

  const openEditModal = (c) => {
    setEditingCustomer(c);
    setFormData({
      customer_code: c.customer_code || '',
      name: c.name || '',
      phone: c.phone || '',
      email: c.email || '',
      address: c.address || '',
      gstin: c.gstin || '',
      dl_number: c.dl_number || '',
      balance: c.balance ?? 0,
      notes: c.notes || '',
    });
    setModalOpen(true);
  };

  const handleSaveCustomer = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      if (editingCustomer) {
        await apiRequest(`/api/customers/${editingCustomer.id}`, {
          method: 'PUT',
          body: JSON.stringify(formData),
        });
        setFeedback({
          type: 'success',
          text: `Updated customer "${formData.name}". Existing invoices and payment history remain unchanged.`,
        });
      } else {
        await apiRequest('/api/customers', {
          method: 'POST',
          body: JSON.stringify(formData),
        });
        setFeedback({ type: 'success', text: `Added new customer "${formData.name}".` });
      }
      setModalOpen(false);
      onRefresh();
      if (selectedCustomerDetail && editingCustomer && selectedCustomerDetail.id === editingCustomer.id) {
        openCustomerHistory(editingCustomer);
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const openCustomerHistory = async (customer) => {
    setLoadingDetail(true);
    try {
      const detail = await apiRequest(`/api/customers/${customer.id}`);
      setSelectedCustomerDetail(detail);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setLoadingDetail(false);
    }
  };

  const openDeleteModal = async (customer) => {
    setDeleteTarget({ customer, detail: null, loading: true, processing: false });
    try {
      const detail = await apiRequest(`/api/customers/${customer.id}`);
      setDeleteTarget({ customer, detail, loading: false, processing: false });
    } catch {
      setDeleteTarget({
        customer,
        detail: {
          ...customer,
          invoice_count: Number(customer.total_purchases || 0) > 0 ? 1 : 0,
          payment_count: 0,
          can_delete:
            Number(customer.balance || 0) <= 0 && Number(customer.total_purchases || 0) <= 0,
        },
        loading: false,
        processing: false,
      });
    }
  };

  const handleToggleArchive = async (customer, shouldArchive) => {
    setFeedback(null);
    if (deleteTarget) {
      setDeleteTarget((prev) => (prev ? { ...prev, processing: true } : prev));
    }
    try {
      await apiRequest(`/api/customers/${customer.id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: shouldArchive }),
      });
      setFeedback({
        type: 'success',
        text: shouldArchive
          ? `Archived "${customer.name}". All invoices, payments, and balances remain safely preserved.`
          : `Restored "${customer.name}" back to active Customer List.`,
      });
      setDeleteTarget(null);
      if (selectedCustomerDetail && selectedCustomerDetail.id === customer.id) {
        openCustomerHistory(customer);
      }
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      if (deleteTarget) {
        setDeleteTarget((prev) => (prev ? { ...prev, processing: false } : prev));
      }
    }
  };

  const handlePermanentDelete = async (customer) => {
    setFeedback(null);
    setDeleteTarget((prev) => (prev ? { ...prev, processing: true } : prev));
    try {
      await apiRequest(`/api/customers/${customer.id}`, {
        method: 'DELETE',
      });
      setFeedback({
        type: 'success',
        text: `Deleted customer "${customer.name}" permanently.`,
      });
      setDeleteTarget(null);
      if (selectedCustomerDetail && selectedCustomerDetail.id === customer.id) {
        setSelectedCustomerDetail(null);
      }
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      setDeleteTarget((prev) => (prev ? { ...prev, processing: false } : prev));
    }
  };

  const handleImportCustomers = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setFeedback(null);
    try {
      const rows = await parseSpreadsheetFile(file);
      if (!rows || rows.length === 0) {
        throw new Error('No customer rows found in the uploaded file.');
      }
      const res = await apiRequest('/api/customers/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ customers: rows }),
      });
      setFeedback({
        type: 'success',
        text: res.message || `Imported ${res.inserted} new customer(s).`,
      });
      onRefresh();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setImporting(false);
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const handleExportCustomers = () => {
    const exportRows = directoryCustomers.map((c) => ({
      'Customer Name': c.name || '',
      'Phone Number': c.phone || '',
      Email: c.email || '',
      Address: c.address || '',
      'GST Number': c.gstin || '',
      'DL Number': c.dl_number || '',
      'Total Purchases': Number(c.total_purchases || 0),
      'Outstanding Balance': Number(c.balance || 0),
      Status: c.is_active === false ? 'Archived' : 'Active',
      'Date Added': formatDateShort(c.created_at),
      Notes: c.notes || '',
    }));
    exportToExcel(exportRows, 'Customer_Directory', 'Vestas_Customer_Directory.xlsx');
  };

  const openPaymentModal = (customer, specificInvoice = null) => {
    setPaymentModalCustomer(customer);
    setPaymentTargetInvoice(specificInvoice);
    if (specificInvoice) {
      setPayAmount(String(specificInvoice.balance_due || ''));
      setPayNote(`Payment against Invoice ${specificInvoice.invoice_number}`);
    } else {
      setPayAmount(String(customer?.balance || ''));
      setPayNote('Pending balance payment received');
    }
    setPayMethod('Cash');
  };

  const openInvoiceOnlyPaymentModal = (inv) => {
    const matchedCust = customers.find(
      (c) =>
        (inv.customer_id && Number(c.id) === Number(inv.customer_id)) ||
        (inv.customer_phone && c.phone === inv.customer_phone)
    );
    openPaymentModal(
      matchedCust || {
        id: inv.customer_id || null,
        name: inv.customer_name || 'Walk-in Customer',
        phone: inv.customer_phone || '',
        balance: inv.balance_due,
      },
      inv
    );
  };

  const buildReminderMessage = ({ customerName, balanceDue, singleInvoice, pendingInvoices = [] }) => {
    const bizName = settings?.business_name || 'Vestas Pharmaceuticals';
    const bizPhone = settings?.phone || '9603033345';
    const formattedAmt = formatCurrency(balanceDue, symbol);
    if (singleInvoice) {
      return `Dear ${customerName || 'Customer'},\n\nGreetings from *${bizName}*.\nThis is a gentle payment reminder regarding Invoice *${singleInvoice.invoice_number}* dated ${formatDateShort(singleInvoice.created_at)} (Bill Total: ${formatCurrency(singleInvoice.grand_total, symbol)}).\n\n*Pending Balance Due: ${formattedAmt}*\n\nKindly arrange the payment at your earliest convenience. If already paid, please ignore this reminder.\n\nThank you,\n*${bizName}*\nContact: ${bizPhone}`;
    }
    const invLines =
      pendingInvoices.length > 0
        ? `\nPending Bills:\n` +
          pendingInvoices
            .slice(0, 5)
            .map(
              (i) =>
                `• ${i.invoice_number} (${formatDateShort(i.created_at)}): Due ${formatCurrency(i.balance_due, symbol)}`
            )
            .join('\n') +
          '\n'
        : '';
    return `Dear ${customerName || 'Customer'},\n\nGreetings from *${bizName}*.\nThis is a friendly reminder regarding your outstanding account balance with us.${invLines}\n*Total Outstanding Balance Due: ${formattedAmt}*\n\nKindly settle the pending amount at your earliest convenience. Please contact us at ${bizPhone} for any queries.\n\nThank you,\n*${bizName}*`;
  };

  const openReminderModalForCustomer = (customer) => {
    const custPendingBills = (pendingSummary.pendingInvoices || []).filter(
      (inv) =>
        (inv.customer_id && Number(inv.customer_id) === Number(customer.id)) ||
        (customer.phone && inv.customer_phone === customer.phone) ||
        inv.customer_name?.toLowerCase() === customer.name?.toLowerCase()
    );
    const target = {
      customerName: customer.name,
      phone: customer.phone || '',
      email: customer.email || '',
      balanceDue: Number(customer.balance || 0),
      pendingInvoices: custPendingBills,
      singleInvoice: null,
    };
    setReminderTarget(target);
    setCustomReminderText(buildReminderMessage(target));
  };

  const openReminderModalForInvoice = (inv) => {
    const matchedCust = customers.find(
      (c) =>
        (inv.customer_id && Number(c.id) === Number(inv.customer_id)) ||
        (inv.customer_phone && c.phone === inv.customer_phone)
    );
    const target = {
      customerName: inv.customer_name || matchedCust?.name || 'Customer',
      phone: inv.customer_phone || matchedCust?.phone || '',
      email: matchedCust?.email || '',
      balanceDue: Number(inv.balance_due || 0),
      pendingInvoices: [inv],
      singleInvoice: inv,
    };
    setReminderTarget(target);
    setCustomReminderText(buildReminderMessage(target));
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!paymentModalCustomer && !paymentTargetInvoice) return;
    setRecordingPayment(true);
    setFeedback(null);
    try {
      if (paymentTargetInvoice && (!paymentModalCustomer?.id || paymentTargetInvoice.id)) {
        await apiRequest(`/api/invoices/${paymentTargetInvoice.id}/payment`, {
          method: 'POST',
          body: JSON.stringify({
            amount: parseFloat(payAmount),
            payment_method: payMethod,
            reference_note: payNote,
          }),
        });
      } else {
        await apiRequest(`/api/customers/${paymentModalCustomer.id}/payment`, {
          method: 'POST',
          body: JSON.stringify({
            amount: parseFloat(payAmount),
            payment_method: payMethod,
            invoice_id: paymentTargetInvoice?.id || null,
            reference_note: payNote,
          }),
        });
      }
      setFeedback({
        type: 'success',
        text: `Recorded payment of ${formatCurrency(payAmount, symbol)} from ${
          paymentModalCustomer?.name || paymentTargetInvoice?.customer_name || 'Customer'
        }.`,
      });
      setPaymentModalCustomer(null);
      setPaymentTargetInvoice(null);
      onRefresh();
      loadPendingSummary();
      if (
        selectedCustomerDetail &&
        paymentModalCustomer?.id &&
        selectedCustomerDetail.id === paymentModalCustomer.id
      ) {
        openCustomerHistory(paymentModalCustomer);
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setRecordingPayment(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Customer Directory, Accounts & Dues ({activeCustomersCount})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage retail & wholesale pharmacy buyers, view previous invoices, and track pending balances
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleImportCustomers}
            className="hidden"
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold transition cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'Importing...' : 'Import Excel / CSV'}
          </button>
          <button
            type="button"
            onClick={handleExportCustomers}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-600" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            Add Customer
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between text-xs font-medium ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Outstanding Balances, Pending Bills & Payment Tracking Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div
          onClick={() => {
            setActiveSubTab('customers');
            setBalanceFilter('pending');
          }}
          className={`p-4 rounded-2xl border transition cursor-pointer ${
            activeSubTab === 'customers' && balanceFilter === 'pending'
              ? 'bg-red-50 border-red-400 shadow-xs'
              : 'bg-white border-slate-200 hover:border-red-300'
          }`}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-red-700 flex items-center justify-between">
            <span>Total Outstanding Balance</span>
            <AlertTriangle className="w-4 h-4 text-red-600" />
          </div>
          <div className="text-lg font-extrabold text-slate-900 mt-1">
            {formatCurrency(dueMetrics.totalOutstanding, symbol)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {dueMetrics.customersWithDueCount} customer(s) with pending dues
          </div>
        </div>

        <div
          onClick={() => setActiveSubTab('pending_bills')}
          className={`p-4 rounded-2xl border transition cursor-pointer ${
            activeSubTab === 'pending_bills'
              ? 'bg-amber-50 border-amber-400 shadow-xs'
              : 'bg-white border-slate-200 hover:border-amber-300'
          }`}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center justify-between">
            <span>Pending & Partial Bills</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-lg font-extrabold text-slate-900 mt-1">
            {formatCurrency(dueMetrics.totalPendingBillsAmount, symbol)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {dueMetrics.pendingBillsCount} unpaid / partial invoice(s)
          </div>
        </div>

        <div
          onClick={() => setActiveSubTab('payment_history')}
          className={`p-4 rounded-2xl border transition cursor-pointer ${
            activeSubTab === 'payment_history'
              ? 'bg-emerald-50 border-emerald-400 shadow-xs'
              : 'bg-white border-slate-200 hover:border-emerald-300'
          }`}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center justify-between">
            <span>Settled Balance Payments</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-lg font-extrabold text-slate-900 mt-1">
            {formatCurrency(dueMetrics.totalCollectedRecent, symbol)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {(pendingSummary.recentPayments || []).length} recorded payment transaction(s)
          </div>
        </div>

        <div
          onClick={() => {
            setActiveSubTab('customer_list');
            setDirectoryStatusFilter('active');
          }}
          className={`p-4 rounded-2xl border transition cursor-pointer ${
            activeSubTab === 'customer_list'
              ? 'bg-sky-50 border-sky-400 shadow-xs'
              : 'bg-white border-slate-200 hover:border-sky-300'
          }`}
        >
          <div className="text-[11px] font-bold uppercase tracking-wider text-sky-700 flex items-center justify-between">
            <span>Customer Directory</span>
            <Users className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-lg font-extrabold text-slate-900 mt-1">{activeCustomersCount}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {archivedCustomersCount > 0
              ? `${archivedCustomersCount} archived • Click to view list`
              : 'Click to view full customer list'}
          </div>
        </div>
      </div>

      {/* View Mode Tabs & Search Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSubTab('customer_list')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
              activeSubTab === 'customer_list'
                ? 'bg-sky-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Customer List ({activeCustomersCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('customers')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
              activeSubTab === 'customers'
                ? 'bg-sky-600 text-white shadow-2xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Customer Balances ({customers.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('pending_bills')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
              activeSubTab === 'pending_bills'
                ? 'bg-amber-600 text-white shadow-2xs'
                : 'bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Pending Bills ({dueMetrics.pendingBillsCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('payment_history')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
              activeSubTab === 'payment_history'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            Payment Tracking Log ({(pendingSummary.recentPayments || []).length})
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-2.5 flex-1 xl:max-w-xl">
          <div className="relative w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by customer code, name, phone number, or GST number..."
              className="w-full pl-10 pr-4 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 focus:border-sky-600 outline-none"
            />
          </div>

          {activeSubTab === 'customer_list' && (
            <select
              value={directoryStatusFilter}
              onChange={(e) => setDirectoryStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-white outline-none w-full sm:w-auto shrink-0"
            >
              <option value="active">Active Customers ({activeCustomersCount})</option>
              <option value="archived">Archived ({archivedCustomersCount})</option>
              <option value="all">All Customers ({customers.length})</option>
            </select>
          )}

          {activeSubTab === 'customers' && (
            <select
              value={balanceFilter}
              onChange={(e) => setBalanceFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium rounded-xl border border-slate-300 bg-white outline-none w-full sm:w-auto shrink-0"
            >
              <option value="All">All Customers</option>
              <option value="pending">With Pending Balance Due</option>
            </select>
          )}
        </div>
      </div>

      {/* TAB 0: DEDICATED CUSTOMER LIST / DIRECTORY */}
      {activeSubTab === 'customer_list' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Customer Directory ({directoryCustomers.length}{' '}
                {directoryStatusFilter === 'archived'
                  ? 'Archived'
                  : directoryStatusFilter === 'active'
                  ? 'Active'
                  : 'Total'}
                )
              </h3>
              <p className="text-xs text-slate-500">
                Click any customer to inspect contact details, total purchases, total paid, invoice history, and pending bills
              </p>
            </div>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Customer
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-semibold">Customer Name</th>
                  <th className="py-3 px-3 font-semibold">Phone Number</th>
                  <th className="py-3 px-3 font-semibold">Email</th>
                  <th className="py-3 px-3 font-semibold">Address</th>
                  <th className="py-3 px-3 font-semibold">GST Number</th>
                  <th className="py-3 px-3 font-semibold text-right">Total Purchases</th>
                  <th className="py-3 px-3 font-semibold text-right">Outstanding Balance</th>
                  <th className="py-3 px-3 font-semibold">Date Added</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {directoryCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      {search.trim()
                        ? `No customers matched "${search.trim()}".`
                        : directoryStatusFilter === 'archived'
                        ? 'No archived customers found.'
                        : 'No customers saved yet. Click "Add Customer" to add your first customer.'}
                    </td>
                  </tr>
                ) : (
                  directoryCustomers.map((c) => {
                    const hasDue = Number(c.balance || 0) > 0;
                    const isArchived = c.is_active === false;
                    return (
                      <tr
                        key={c.id}
                        className={`hover:bg-sky-50/40 transition ${
                          isArchived ? 'bg-slate-50/70 opacity-80' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => openCustomerHistory(c)}
                            className="text-left group cursor-pointer"
                          >
                            <div className="font-bold text-slate-900 group-hover:text-sky-700 text-xs sm:text-sm flex items-center gap-1.5 flex-wrap">
                              {c.customer_code && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-extrabold">
                                  {c.customer_code}
                                </span>
                              )}
                              <span>{c.name}</span>
                              {isArchived && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-semibold">
                                  Archived
                                </span>
                              )}
                            </div>
                            {c.dl_number && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                DL: {c.dl_number}
                              </div>
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-3 font-semibold text-slate-800 whitespace-nowrap">
                          {c.phone || <span className="text-slate-400 font-normal">—</span>}
                        </td>
                        <td className="py-3 px-3 text-slate-600 max-w-[180px] truncate" title={c.email || ''}>
                          {c.email || <span className="text-slate-400">—</span>}
                        </td>
                        <td className="py-3 px-3 text-slate-600 max-w-[200px] truncate" title={c.address || ''}>
                          {c.address || <span className="text-slate-400">—</span>}
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                          {c.gstin || <span className="text-slate-400 font-sans">—</span>}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold text-slate-800 whitespace-nowrap">
                          {formatCurrency(c.total_purchases, symbol)}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-full font-bold text-[11px] ${
                              hasDue
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {formatCurrency(c.balance, symbol)}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                          {formatDateShort(c.created_at)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openCustomerHistory(c)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold transition cursor-pointer"
                              title="View Customer Details & History"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Details
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                              title="Edit Customer Details"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            {isArchived ? (
                              <button
                                type="button"
                                onClick={() => handleToggleArchive(c, false)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-semibold cursor-pointer"
                                title="Restore Customer to Active List"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Restore
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openDeleteModal(c)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                title="Delete or Archive Customer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PENDING & PARTIAL BILLS TRACKER */}
      {activeSubTab === 'pending_bills' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 bg-amber-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Pending & Partial Bills Register ({dueMetrics.pendingBillsCount})
              </h3>
              <p className="text-xs text-slate-500">
                Track unpaid and partially paid invoices, collect balance payments, or send direct payment reminders
              </p>
            </div>
            <span className="px-3 py-1 rounded-full bg-red-100 text-red-800 text-xs font-bold">
              Total Bills Due: {formatCurrency(dueMetrics.totalPendingBillsAmount, symbol)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-semibold">Invoice No</th>
                  <th className="py-3 px-3 font-semibold">Bill Date & Age</th>
                  <th className="py-3 px-3 font-semibold">Customer & Phone</th>
                  <th className="py-3 px-3 font-semibold">Status</th>
                  <th className="py-3 px-3 font-semibold text-right">Bill Total</th>
                  <th className="py-3 px-3 font-semibold text-right">Paid</th>
                  <th className="py-3 px-3 font-semibold text-right">Balance Due</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {loadingPending ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      Loading pending bills...
                    </td>
                  </tr>
                ) : (pendingSummary.pendingInvoices || []).filter((inv) => {
                    if (!search.trim()) return true;
                    const q = search.trim().toLowerCase();
                    return (
                      inv.invoice_number.toLowerCase().includes(q) ||
                      (inv.customer_name && inv.customer_name.toLowerCase().includes(q)) ||
                      (inv.customer_phone && inv.customer_phone.toLowerCase().includes(q))
                    );
                  }).length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      No pending or partially paid bills found. All invoices are settled!
                    </td>
                  </tr>
                ) : (
                  (pendingSummary.pendingInvoices || [])
                    .filter((inv) => {
                      if (!search.trim()) return true;
                      const q = search.trim().toLowerCase();
                      return (
                        inv.invoice_number.toLowerCase().includes(q) ||
                        (inv.customer_name && inv.customer_name.toLowerCase().includes(q)) ||
                        (inv.customer_phone && inv.customer_phone.toLowerCase().includes(q))
                      );
                    })
                    .map((inv) => {
                      const daysOld = Math.max(
                        0,
                        Math.floor(
                          (Date.now() - new Date(inv.created_at).getTime()) / (1000 * 60 * 60 * 24)
                        )
                      );
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50/80">
                          <td className="py-3 px-4 font-bold text-sky-700">{inv.invoice_number}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-800">
                              {formatDateTime(inv.created_at)}
                            </div>
                            <div
                              className={`text-[10px] font-bold ${
                                daysOld > 30
                                  ? 'text-red-600'
                                  : daysOld > 7
                                  ? 'text-amber-600'
                                  : 'text-slate-500'
                              }`}
                            >
                              {daysOld === 0 ? 'Billed Today' : `${daysOld} day(s) pending`}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-slate-900">{inv.customer_name}</div>
                            {inv.customer_phone && (
                              <div className="text-[11px] text-slate-500">{inv.customer_phone}</div>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                                inv.payment_status === 'Partial'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {inv.payment_status} ({inv.payment_method})
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-semibold text-slate-800">
                            {formatCurrency(inv.grand_total, symbol)}
                          </td>
                          <td className="py-3 px-3 text-right text-emerald-700 font-semibold">
                            {formatCurrency(inv.amount_paid, symbol)}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <span className="inline-flex px-2.5 py-1 rounded-full font-bold text-[11px] bg-red-50 text-red-700 border border-red-200">
                              {formatCurrency(inv.balance_due, symbol)}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openInvoiceOnlyPaymentModal(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition cursor-pointer"
                              >
                                <IndianRupee className="w-3.5 h-3.5" />
                                Receive Payment
                              </button>
                              <button
                                type="button"
                                onClick={() => openReminderModalForInvoice(inv)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold transition cursor-pointer"
                                title="Send Payment Reminder"
                              >
                                <Bell className="w-3.5 h-3.5 text-amber-600" />
                                Remind
                              </button>
                              <button
                                type="button"
                                onClick={() => onViewInvoice(inv)}
                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold transition cursor-pointer"
                                title="View / Print Bill"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PAYMENT SETTLEMENT TRACKING LOG */}
      {activeSubTab === 'payment_history' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 bg-emerald-50/70 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Customer Payment & Balance Settlement Log
              </h3>
              <p className="text-xs text-slate-500">
                Chronological history of payments received against pending bills and customer credit accounts
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-semibold">Payment Date</th>
                  <th className="py-3 px-3 font-semibold">Customer Name</th>
                  <th className="py-3 px-3 font-semibold">Invoice Ref</th>
                  <th className="py-3 px-3 font-semibold">Payment Mode</th>
                  <th className="py-3 px-3 font-semibold">Reference Note</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(pendingSummary.recentPayments || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      No balance payment transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  (pendingSummary.recentPayments || []).map((pay) => (
                    <tr key={pay.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 text-slate-600">
                        {formatDateTime(pay.created_at)}
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900">
                        {pay.customer_name || 'Customer'}
                        {pay.customer_phone && (
                          <div className="text-[11px] font-normal text-slate-500">
                            {pay.customer_phone}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-bold text-sky-700">
                        {pay.invoice_number || 'Account Balance'}
                      </td>
                      <td className="py-3 px-3 font-semibold">{pay.payment_method}</td>
                      <td className="py-3 px-3 text-slate-600">{pay.reference_note}</td>
                      <td className="py-3 px-4 text-right font-bold text-emerald-700">
                        {formatCurrency(pay.amount, symbol)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 1: Customers Table */}
      {activeSubTab === 'customers' && (
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 font-semibold">Customer / Pharmacy Name</th>
                <th className="py-3 px-3 font-semibold">Phone & Contact</th>
                <th className="py-3 px-3 font-semibold">GSTIN / DL No</th>
                <th className="py-3 px-3 font-semibold text-right">Total Purchases</th>
                <th className="py-3 px-3 font-semibold text-right">Pending Balance</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    No customer records found.
                  </td>
                </tr>
              ) : (
                filteredCustomers.map((c) => {
                  const hasDue = Number(c.balance) > 0;
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900 text-xs sm:text-sm">{c.name}</div>
                        {c.address && (
                          <div className="text-[11px] text-slate-500 mt-0.5">{c.address}</div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-800">{c.phone}</div>
                        {c.email && <div className="text-[11px] text-slate-500">{c.email}</div>}
                      </td>
                      <td className="py-3 px-3 text-slate-600">
                        {c.gstin ? <div>GST: {c.gstin}</div> : null}
                        {c.dl_number ? <div>DL: {c.dl_number}</div> : null}
                        {!c.gstin && !c.dl_number && <span className="text-slate-400">Retail</span>}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-slate-800">
                        {formatCurrency(c.total_purchases, symbol)}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full font-bold text-[11px] ${
                            hasDue
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {formatCurrency(c.balance, symbol)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openCustomerHistory(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Purchase History
                          </button>
                          {hasDue && (
                            <>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition cursor-pointer"
                              >
                                Receive Payment
                              </button>
                              <button
                                type="button"
                                onClick={() => openReminderModalForCustomer(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold transition cursor-pointer"
                                title="Send Payment Reminder"
                              >
                                <Bell className="w-3.5 h-3.5 text-amber-600" />
                                Remind
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                            title="Edit Customer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {/* Add / Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingCustomer ? `Edit Customer: ${editingCustomer.name}` : 'Add Customer'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCustomer} className="p-6 space-y-4 text-xs">
              {editingCustomer && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900">
                  Editing customer contact details updates the directory profile only — existing invoices, payment records, and billing history are never modified.
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Customer Code
                  </label>
                  <input
                    type="text"
                    value={formData.customer_code}
                    onChange={(e) =>
                      setFormData({ ...formData, customer_code: e.target.value.toUpperCase() })
                    }
                    placeholder="e.g. VJSB, DR KR"
                    className="w-full px-3 py-2 rounded-lg border border-indigo-200 font-mono font-bold uppercase outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Customer / Pharmacy Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g. Sri Sai Medicals"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Phone Number (Optional)
                  </label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="Mobile or Landline"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    GST Number / GSTIN (Optional)
                  </label>
                  <input
                    type="text"
                    value={formData.gstin}
                    onChange={(e) => setFormData({ ...formData, gstin: e.target.value })}
                    placeholder="e.g. 37AADPY7820R1ZQ"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Drug License No. (Optional)
                  </label>
                  <input
                    type="text"
                    value={formData.dl_number}
                    onChange={(e) => setFormData({ ...formData, dl_number: e.target.value })}
                    placeholder="20B / 21B DL No."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Address (Optional)</label>
                <input
                  type="text"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  placeholder="Street, Area, City"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email (Optional)</label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="customer@example.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Pending Balance ({symbol})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={formData.balance}
                    onChange={(e) => setFormData({ ...formData, balance: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  placeholder="Party code, special instructions, etc."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none focus:border-sky-600"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Details, Contact Info, Pending Bills, Invoice & Payment History Modal */}
      {selectedCustomerDetail && (() => {
        const custInvoices = selectedCustomerDetail.invoices || [];
        const custPendingBills =
          selectedCustomerDetail.pending_bills ||
          custInvoices.filter((inv) => Number(inv.balance_due || 0) > 0);
        const custPayments = selectedCustomerDetail.payments || [];
        const totalPaidComputed =
          selectedCustomerDetail.total_paid !== undefined
            ? Number(selectedCustomerDetail.total_paid)
            : custInvoices.reduce((s, inv) => s + Number(inv.amount_paid || 0), 0);
        const isArchived = selectedCustomerDetail.is_active === false;

        return (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-slate-900">
                    {selectedCustomerDetail.name}
                  </h3>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      isArchived
                        ? 'bg-slate-200 text-slate-700'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {isArchived ? 'Archived' : 'Active'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Customer Profile, Invoices, Pending Bills & Payment History
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openEditModal(selectedCustomerDetail)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Info
                </button>
                {Number(selectedCustomerDetail.balance || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => openPaymentModal(selectedCustomerDetail)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <IndianRupee className="w-3.5 h-3.5" />
                    Receive Payment
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedCustomerDetail(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {/* Contact Information Card */}
              <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-4">
                <h4 className="font-bold text-slate-700 uppercase tracking-wider text-[11px] mb-3">
                  Contact & Directory Information
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="flex items-start gap-2">
                    <Phone className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[10px] uppercase text-slate-400 font-semibold">Phone</div>
                      <div className="font-semibold text-slate-800">
                        {selectedCustomerDetail.phone || 'Not provided'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Mail className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[10px] uppercase text-slate-400 font-semibold">Email</div>
                      <div className="font-semibold text-slate-800 break-all">
                        {selectedCustomerDetail.email || 'Not provided'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <MapPin className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[10px] uppercase text-slate-400 font-semibold">Address</div>
                      <div className="font-semibold text-slate-800">
                        {selectedCustomerDetail.address || 'Not provided'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Building2 className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[10px] uppercase text-slate-400 font-semibold">GST Number</div>
                      <div className="font-mono font-semibold text-slate-800">
                        {selectedCustomerDetail.gstin || 'Unregistered / N/A'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <FileText className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[10px] uppercase text-slate-400 font-semibold">Drug License No.</div>
                      <div className="font-semibold text-slate-800">
                        {selectedCustomerDetail.dl_number || 'Not provided'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Calendar className="w-3.5 h-3.5 text-sky-600 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[10px] uppercase text-slate-400 font-semibold">Date Added</div>
                      <div className="font-semibold text-slate-800">
                        {formatDateShort(selectedCustomerDetail.created_at)}
                      </div>
                    </div>
                  </div>
                </div>
                {selectedCustomerDetail.notes && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200 text-slate-600">
                    <span className="font-semibold text-slate-700">Notes: </span>
                    {selectedCustomerDetail.notes}
                  </div>
                )}
              </div>

              {/* Financial Summary Cards (Reusing Existing Invoices & Payments Data) */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200">
                  <div className="text-[10px] font-bold uppercase text-sky-700">Total Purchases</div>
                  <div className="text-base font-extrabold text-slate-900 mt-0.5">
                    {formatCurrency(selectedCustomerDetail.total_purchases, symbol)}
                  </div>
                  <div className="text-[11px] text-slate-500">{custInvoices.length} invoice(s)</div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">Total Amount Paid</div>
                  <div className="text-base font-extrabold text-emerald-800 mt-0.5">
                    {formatCurrency(totalPaidComputed, symbol)}
                  </div>
                  <div className="text-[11px] text-slate-500">{custPayments.length} settlement(s)</div>
                </div>
                <div className="p-3.5 rounded-xl bg-red-50/70 border border-red-200">
                  <div className="text-[10px] font-bold uppercase text-red-700">Outstanding Balance</div>
                  <div className="text-base font-extrabold text-red-700 mt-0.5">
                    {formatCurrency(selectedCustomerDetail.balance, symbol)}
                  </div>
                  <div className="text-[11px] text-slate-500">Current account due</div>
                </div>
                <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200">
                  <div className="text-[10px] font-bold uppercase text-amber-800">Pending Bills</div>
                  <div className="text-base font-extrabold text-amber-900 mt-0.5">
                    {custPendingBills.length} Bill(s)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Due:{' '}
                    {formatCurrency(
                      custPendingBills.reduce((s, i) => s + Number(i.balance_due || 0), 0),
                      symbol
                    )}
                  </div>
                </div>
              </div>

              {/* Pending Bills Section */}
              {custPendingBills.length > 0 && (
                <div>
                  <h4 className="font-bold text-amber-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Pending Bills ({custPendingBills.length})
                  </h4>
                  <div className="border border-amber-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left">
                      <thead className="bg-amber-50/80 text-amber-900 border-b border-amber-200">
                        <tr>
                          <th className="py-2 px-3">Invoice No</th>
                          <th className="py-2 px-3">Date</th>
                          <th className="py-2 px-3 text-right">Bill Total</th>
                          <th className="py-2 px-3 text-right">Paid</th>
                          <th className="py-2 px-3 text-right">Balance Due</th>
                          <th className="py-2 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {custPendingBills.map((inv) => (
                          <tr key={inv.id} className="hover:bg-amber-50/40">
                            <td className="py-2 px-3 font-bold text-sky-700">{inv.invoice_number}</td>
                            <td className="py-2 px-3 text-slate-600">{formatDateShort(inv.created_at)}</td>
                            <td className="py-2 px-3 text-right font-semibold">
                              {formatCurrency(inv.grand_total, symbol)}
                            </td>
                            <td className="py-2 px-3 text-right text-emerald-700">
                              {formatCurrency(inv.amount_paid, symbol)}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-red-600">
                              {formatCurrency(inv.balance_due, symbol)}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openPaymentModal(selectedCustomerDetail, inv)}
                                  className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                                >
                                  Pay Bill
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReminderModalForInvoice(inv)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold cursor-pointer"
                                >
                                  <Bell className="w-3 h-3" />
                                  Remind
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Complete Invoice History */}
              <div>
                <h4 className="font-bold text-slate-800 uppercase tracking-wider mb-2.5">
                  Invoice History ({custInvoices.length})
                </h4>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">Invoice No</th>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Method & Status</th>
                        <th className="py-2.5 px-3 text-right">Grand Total</th>
                        <th className="py-2.5 px-3 text-right">Paid</th>
                        <th className="py-2.5 px-3 text-right">Balance</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {custInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-slate-400">
                            No invoices recorded for this customer yet.
                          </td>
                        </tr>
                      ) : (
                        custInvoices.map((inv) => (
                          <tr key={inv.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3 font-bold text-sky-700">
                              {inv.invoice_number}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {formatDateTime(inv.created_at)}
                            </td>
                            <td className="py-2.5 px-3">
                              {inv.payment_method} ({inv.payment_status})
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold">
                              {formatCurrency(inv.grand_total, symbol)}
                            </td>
                            <td className="py-2.5 px-3 text-right text-emerald-700">
                              {formatCurrency(inv.amount_paid, symbol)}
                            </td>
                            <td className="py-2.5 px-3 text-right text-red-600 font-semibold">
                              {formatCurrency(inv.balance_due, symbol)}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                {Number(inv.balance_due) > 0 && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => openPaymentModal(selectedCustomerDetail, inv)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
                                    >
                                      Pay Bill
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openReminderModalForInvoice(inv)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 font-semibold cursor-pointer"
                                    >
                                      <Bell className="w-3 h-3 text-amber-600" />
                                      Remind
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onViewInvoice(inv)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-semibold cursor-pointer"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  View / Reprint
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Payment History */}
              <div>
                <h4 className="font-bold text-slate-800 uppercase tracking-wider mb-2.5">
                  Payment History ({custPayments.length})
                </h4>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Date</th>
                        <th className="py-2 px-3">Payment Mode</th>
                        <th className="py-2 px-3">Reference Note</th>
                        <th className="py-2 px-3 text-right">Amount Paid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {custPayments.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-slate-400">
                            No separate balance settlement payments recorded yet.
                          </td>
                        </tr>
                      ) : (
                        custPayments.map((pay) => (
                          <tr key={pay.id}>
                            <td className="py-2 px-3 text-slate-600">
                              {formatDateTime(pay.created_at)}
                            </td>
                            <td className="py-2 px-3 font-semibold">{pay.payment_method}</td>
                            <td className="py-2 px-3 text-slate-600">{pay.reference_note}</td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-700">
                              {formatCurrency(pay.amount, symbol)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Safe Delete / Archive Customer Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Remove / Archive Customer
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-bold text-slate-900 text-sm">
                  {deleteTarget.customer.name}
                </div>
                {deleteTarget.customer.phone && (
                  <div className="text-slate-500 mt-0.5">Phone: {deleteTarget.customer.phone}</div>
                )}
              </div>

              {deleteTarget.loading ? (
                <div className="py-6 text-center text-slate-500">
                  Checking invoices, payments, and outstanding balance...
                </div>
              ) : deleteTarget.detail?.can_delete ? (
                <>
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                    <strong>Safe to delete:</strong> This customer has <strong>0 invoices</strong>,{' '}
                    <strong>0 payment records</strong>, and{' '}
                    <strong>{formatCurrency(0, symbol)}</strong> outstanding balance.
                  </div>
                  <p className="text-slate-600">
                    You can permanently delete this customer from the directory, or archive them so you can restore them later.
                  </p>
                  <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(null)}
                      disabled={deleteTarget.processing}
                      className="px-3.5 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleteTarget.processing}
                      onClick={() => handleToggleArchive(deleteTarget.customer, true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      Archive Instead
                    </button>
                    <button
                      type="button"
                      disabled={deleteTarget.processing}
                      onClick={() => handlePermanentDelete(deleteTarget.customer)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {deleteTarget.processing ? 'Deleting...' : 'Delete Permanently'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-1.5">
                    <div className="font-bold flex items-center gap-1.5 text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      Permanent Deletion Blocked for Financial Safety
                    </div>
                    <p>
                      This customer has existing financial records (
                      <strong>{deleteTarget.detail?.invoice_count || 0} invoice(s)</strong>,{' '}
                      <strong>{deleteTarget.detail?.payment_count || 0} payment(s)</strong>,{' '}
                      Outstanding Balance:{' '}
                      <strong>{formatCurrency(deleteTarget.customer.balance, symbol)}</strong>).
                    </p>
                    <p>
                      To protect your billing history and dues ledger, please{' '}
                      <strong>Archive / Deactivate</strong> this customer instead. All invoices, payments, and balances will remain intact.
                    </p>
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(null)}
                      disabled={deleteTarget.processing}
                      className="px-4 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deleteTarget.processing}
                      onClick={() => handleToggleArchive(deleteTarget.customer, true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      {deleteTarget.processing ? 'Archiving...' : 'Archive / Deactivate Customer'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Receive Payment Modal */}
      {(paymentModalCustomer || paymentTargetInvoice) && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {paymentTargetInvoice
                  ? `Receive Payment — ${paymentTargetInvoice.invoice_number}`
                  : 'Receive Balance Payment'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPaymentModalCustomer(null);
                  setPaymentTargetInvoice(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRecordPayment} className="p-6 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  {paymentModalCustomer?.name || paymentTargetInvoice?.customer_name}
                </div>
                {paymentTargetInvoice && (
                  <div className="text-sky-700 font-semibold">
                    Bill: {paymentTargetInvoice.invoice_number} (Total:{' '}
                    {formatCurrency(paymentTargetInvoice.grand_total, symbol)})
                  </div>
                )}
                <div className="text-slate-600">
                  Pending Amount Due:{' '}
                  <strong className="text-red-600">
                    {formatCurrency(
                      paymentTargetInvoice
                        ? paymentTargetInvoice.balance_due
                        : paymentModalCustomer?.balance,
                      symbol
                    )}
                  </strong>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Amount Received ({symbol}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-emerald-400 font-bold text-sm outline-none"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white outline-none"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reference Note</label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setPaymentModalCustomer(null);
                    setPaymentTargetInvoice(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordingPayment}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                >
                  {recordingPayment ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Send Payment Reminder Modal (WhatsApp, SMS, Email, Copy) */}
      {reminderTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-amber-600" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Send Payment Reminder — {reminderTarget.customerName}
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    Outstanding Due:{' '}
                    <strong className="text-red-600">
                      {formatCurrency(reminderTarget.balanceDue, symbol)}
                    </strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReminderTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Customer Phone / WhatsApp Number
                </label>
                <input
                  type="tel"
                  value={reminderTarget.phone}
                  onChange={(e) =>
                    setReminderTarget({ ...reminderTarget, phone: e.target.value })
                  }
                  placeholder="Enter 10-digit customer mobile number"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-sky-600"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Payment Reminder Message (Editable)
                </label>
                <textarea
                  rows={7}
                  value={customReminderText}
                  onChange={(e) => setCustomReminderText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 outline-none focus:border-sky-600 leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const cleanDigits = String(reminderTarget.phone || '').replace(/\D/g, '');
                    const waPhone =
                      cleanDigits.length === 10
                        ? `91${cleanDigits}`
                        : cleanDigits;
                    const url = waPhone
                      ? `https://wa.me/${waPhone}?text=${encodeURIComponent(customReminderText)}`
                      : `https://wa.me/?text=${encodeURIComponent(customReminderText)}`;
                    window.open(url, '_blank', 'noopener,noreferrer');
                  }}
                  className="py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  Send via WhatsApp
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const cleanDigits = String(reminderTarget.phone || '').replace(/\D/g, '');
                    const plainMsg = customReminderText.replace(/\*/g, '');
                    window.location.href = `sms:${cleanDigits}?body=${encodeURIComponent(plainMsg)}`;
                  }}
                  className="py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Phone className="w-4 h-4" />
                  Send via SMS
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const plainMsg = customReminderText.replace(/\*/g, '');
                    const subj = `Payment Reminder — ${settings?.business_name || 'Vestas Pharmaceuticals'}`;
                    window.location.href = `mailto:${reminderTarget.email || ''}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(plainMsg)}`;
                  }}
                  className="py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Mail className="w-4 h-4 text-sky-600" />
                  Send via Email
                </button>

                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(customReminderText.replace(/\*/g, ''));
                    setFeedback({
                      type: 'success',
                      text: `Copied payment reminder for ${reminderTarget.customerName} to clipboard.`,
                    });
                    setReminderTarget(null);
                  }}
                  className="py-2.5 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-slate-600" />
                  Copy Reminder Text
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
