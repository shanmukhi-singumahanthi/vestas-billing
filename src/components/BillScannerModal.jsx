import React, { useState, useRef } from 'react';
import {
  Upload,
  Camera,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Plus,
  RefreshCw,
  FileText,
  X,
  Sparkles,
  PackagePlus,
  IndianRupee,
  Layers,
} from 'lucide-react';
import { apiRequest } from '../utils/api';
import { formatCurrency } from '../utils/exportAndPdf';

export default function BillScannerModal({ onClose, onStockUpdated, settings = {} }) {
  const [selectedFileData, setSelectedFileData] = useState(null); // { dataUrl, mimeType, fileName, isPdf }
  const [imagePreview, setImagePreview] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [stockDirection, setStockDirection] = useState('INWARD'); // 'INWARD' | 'OUTWARD' | 'SET_EXACT'

  // Extracted Bill State
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [partyName, setPartyName] = useState('');
  const [partyAddress, setPartyAddress] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [partyGstin, setPartyGstin] = useState('');
  const [partyDl, setPartyDl] = useState('');
  const [billItems, setBillItems] = useState([]);
  const [hasScanned, setHasScanned] = useState(false);

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  // Compress & normalize any large photo (JPEG/JPG/PNG/WEBP/BMP/GIF) so mobile 5-15MB photos never fail upload limits
  const optimizeImageForOcr = (rawDataUrl, file) =>
    new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const MAX_DIM = 1280;
          let { width, height } = img;
          if (width > MAX_DIM || height > MAX_DIM) {
            const scale = MAX_DIM / Math.max(width, height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const optimizedDataUrl = canvas.toDataURL('image/jpeg', 0.8);
          resolve({
            dataUrl: optimizedDataUrl,
            mimeType: 'image/jpeg',
            fileName: file.name || 'bill.jpg',
            isPdf: false,
          });
        } catch {
          resolve({
            dataUrl: rawDataUrl,
            mimeType: file.type === 'image/jpg' ? 'image/jpeg' : file.type || 'image/jpeg',
            fileName: file.name || 'bill.jpg',
            isPdf: false,
          });
        }
      };
      img.onerror = () => {
        // Formats like HEIC/TIFF that browser <img> cannot decode directly are passed raw to Gemini Vision backend
        resolve({
          dataUrl: rawDataUrl,
          mimeType: file.type === 'image/jpg' ? 'image/jpeg' : file.type || 'image/jpeg',
          fileName: file.name || 'bill',
          isPdf: false,
        });
      };
      img.src = rawDataUrl;
    });

  const processSelectedFile = (file) => {
    if (!file) return;
    setFeedback(null);

    const lowerName = (file.name || '').toLowerCase();
    const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');

    const reader = new FileReader();
    reader.onload = async (ev) => {
      const rawDataUrl = ev.target.result;
      if (isPdf) {
        const pdfPayload = {
          dataUrl: rawDataUrl,
          mimeType: 'application/pdf',
          fileName: file.name || 'bill.pdf',
          isPdf: true,
        };
        setSelectedFileData(pdfPayload);
        setImagePreview(null);
        performBillScan(pdfPayload);
      } else {
        const optimized = await optimizeImageForOcr(rawDataUrl, file);
        setSelectedFileData(optimized);
        setImagePreview(optimized.dataUrl);
        performBillScan(optimized);
      }
    };
    reader.onerror = () => {
      setFeedback({ type: 'error', text: 'Failed to read the selected bill file. Please try again.' });
    };
    reader.readAsDataURL(file);
  };

  const handleImageSelect = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
    // Reset input so re-selecting the same file always triggers onChange
    e.target.value = '';
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
  };

  const performBillScan = async (filePayload) => {
    if (!filePayload?.dataUrl) return;
    setIsScanning(true);
    setFeedback({
      type: 'info',
      text: `Scanning ${filePayload.fileName || 'bill'} using backend AI Vision OCR (all image & PDF formats supported)...`,
    });

    try {
      const response = await apiRequest('/api/inventory/scan-bill-image', {
        method: 'POST',
        body: JSON.stringify({
          image: filePayload.dataUrl,
          mimeType: filePayload.mimeType,
          fileName: filePayload.fileName,
        }),
      });

      setInvoiceNumber(response.invoice_number || '');
      setInvoiceDate(response.invoice_date || new Date().toISOString().split('T')[0]);
      setPartyName(response.party_name || '');
      setPartyAddress(response.party_address || '');
      setPartyPhone(response.party_phone || '');
      setPartyGstin(response.party_gstin || '');
      setPartyDl(response.party_dl || '');

      const items = (response.items || []).map((it, idx) => ({
        id: idx + 1,
        product_name: it.product_name || '',
        batch_number: it.batch_number || '',
        expiry_date: it.expiry_date || '2028-03-31',
        pack_size: it.packing || it.pack_size || '1*10',
        hsn_code: it.hsn_code || '3004',
        quantity: it.quantity ?? 1,
        free_quantity: it.free_quantity ?? 0,
        purchase_price: it.purchase_price ?? 0,
        selling_price: it.selling_price ?? it.ptr ?? it.purchase_price ?? 0,
        mrp: it.mrp ?? it.selling_price ?? 0,
        gst_percentage: it.gst_percentage ?? 12.0,
      }));

      setBillItems(items);
      setHasScanned(true);
      if (items.length > 0) {
        setFeedback({
          type: 'success',
          text: `Detected ${items.length} medicine(s) from ${filePayload.fileName || 'bill'}! Verify quantities and batch numbers below before saving.`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: 'Could not detect clear medicine rows from this file. Please try a clearer photo/PDF or click "+ Add Item" below.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: `Scan error: ${err.message}. You can retry with a clearer photo/PDF or click "+ Add Item" below.`,
      });
      setHasScanned(true);
    } finally {
      setIsScanning(false);
    }
  };

  const handleItemChange = (index, field, value) => {
    const updated = [...billItems];
    updated[index] = { ...updated[index], [field]: value };
    setBillItems(updated);
  };

  const handleAddItem = () => {
    setBillItems([
      ...billItems,
      {
        id: Date.now(),
        product_name: 'TELVEST-40',
        batch_number: `BAT-${Date.now().toString().slice(-5)}`,
        expiry_date: '2028-06-30',
        pack_size: '1*10',
        hsn_code: '3004',
        quantity: 10,
        free_quantity: 0,
        purchase_price: 59.00,
        selling_price: 65.00,
        mrp: 85.00,
        gst_percentage: 12.0,
      },
    ]);
  };

  const handleRemoveItem = (index) => {
    setBillItems(billItems.filter((_, i) => i !== index));
  };

  const totalInwardUnits = billItems.reduce(
    (sum, it) => sum + (Number(it.quantity) || 0) + (Number(it.free_quantity) || 0),
    0
  );
  const totalTaxable = billItems.reduce(
    (sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.purchase_price) || 0),
    0
  );

  const handleSaveAndInward = async () => {
    if (billItems.length === 0) {
      setFeedback({ type: 'error', text: 'No medicine items to update.' });
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      const payload = {
        invoice_number: invoiceNumber.trim(),
        invoice_date: invoiceDate,
        direction: stockDirection,
        party: {
          name: partyName.trim(),
          address: partyAddress.trim(),
          phone: partyPhone.trim(),
          gstin: partyGstin.trim(),
          dl: partyDl.trim(),
        },
        items: billItems,
      };

      const res = await apiRequest('/api/inventory/inward-scanned-bill', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const actionLabel =
        stockDirection === 'OUTWARD'
          ? `Successfully outwarded (deducted) ${totalInwardUnits} units`
          : stockDirection === 'SET_EXACT'
          ? `Successfully updated/edited exact stock (${totalInwardUnits} units)`
          : `Successfully inwarded (added) ${totalInwardUnits} units`;

      setFeedback({
        type: 'success',
        text: `${actionLabel} across ${res.updated_batches_count || billItems.length} batch(es)! Inventory updated.`,
      });

      if (onStockUpdated) {
        onStockUpdated();
      }

      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message || 'Failed to update stock.' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-sky-800 to-indigo-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-white/10 backdrop-blur-md">
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                Smart Bill Scanner — Inward / Outward & Stock Update
              </h2>
              <p className="text-xs text-sky-200">
                Upload or capture any bill image/PDF — choose Inward (+ Add), Outward (- Deduct), or Update Existing Stock
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Feedback alert */}
        {feedback && (
          <div
            className={`px-5 py-3 text-xs font-medium border-b flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : feedback.type === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : 'bg-sky-50 text-sky-800 border-sky-200'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : feedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
            ) : (
              <RefreshCw className="w-4 h-4 text-sky-600 shrink-0 animate-spin" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Upload / Camera Controls */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-4 flex flex-col gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.jpg,.jpeg,.jpe,.jfif,.png,.webp,.gif,.bmp,.tif,.tiff,.heic,.heif,.avif,.pdf,application/pdf"
                onChange={handleImageSelect}
                className="hidden"
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*,.jpg,.jpeg,.png,.webp,.heic"
                capture="environment"
                onChange={handleImageSelect}
                className="hidden"
              />

              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition flex flex-col items-center justify-center min-h-[170px] ${
                  isDragging
                    ? 'border-sky-600 bg-sky-100/70'
                    : 'border-sky-300 hover:border-sky-500 bg-sky-50/50 hover:bg-sky-50'
                }`}
              >
                {selectedFileData?.isPdf ? (
                  <div className="space-y-2 w-full flex flex-col items-center">
                    <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center">
                      <FileText className="w-7 h-7 text-red-600" />
                    </div>
                    <p className="text-xs font-bold text-slate-900 truncate max-w-full px-2">
                      {selectedFileData.fileName}
                    </p>
                    <p className="text-[11px] font-semibold text-sky-700">
                      PDF Bill Loaded — Click to upload another
                    </p>
                  </div>
                ) : imagePreview ? (
                  <div className="space-y-2 w-full">
                    <img
                      src={imagePreview}
                      alt="Bill preview"
                      className="max-h-32 mx-auto rounded-lg object-contain shadow-xs border border-slate-200"
                    />
                    <p className="text-[11px] font-semibold text-sky-700 truncate px-2">
                      {selectedFileData?.fileName || 'Bill loaded'} — Click to change
                    </p>
                  </div>
                ) : (
                  <>
                    <Upload className="w-8 h-8 text-sky-600 mb-2" />
                    <span className="text-xs font-bold text-slate-800">
                      Upload Any Bill Image or PDF
                    </span>
                    <span className="text-[11px] text-slate-500 mt-1">
                      Drag & drop or browse — supports JPG, JPEG, PNG, WEBP, HEIC, BMP, TIFF & PDF
                    </span>
                  </>
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shadow-2xs transition cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-sky-600" />
                  Take Photo (Camera)
                </button>
                {selectedFileData && (
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => performBillScan(selectedFileData)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-2xs transition cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                    Re-scan
                  </button>
                )}
              </div>

              <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>AI Vision OCR active automatically on backend across all devices.</span>
              </div>
            </div>

            {/* Bill Header Info (Detected) */}
            <div className="md:col-span-8 bg-slate-50/80 p-4 rounded-2xl border border-slate-200 space-y-3">
              <div className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center justify-between">
                <span>Detected Invoice & Party Details</span>
                {hasScanned && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    Bill Scanned
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Invoice Number</label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="e.g., DRV0211"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Invoice Date</label>
                  <input
                    type="date"
                    value={invoiceDate}
                    onChange={(e) => setInvoiceDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Party / Store Name</label>
                  <input
                    type="text"
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder="e.g., GOPALAKRISHNA MEDICAL AGENCIES"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Party GSTIN</label>
                  <input
                    type="text"
                    value={partyGstin}
                    onChange={(e) => setPartyGstin(e.target.value)}
                    placeholder="e.g., 37AADPY7820R1ZQ"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none uppercase font-mono text-[11px]"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Party DL No</label>
                  <input
                    type="text"
                    value={partyDl}
                    onChange={(e) => setPartyDl(e.target.value)}
                    placeholder="e.g., 20b-141 21b-141"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 font-medium mb-1">Party Phone</label>
                  <input
                    type="text"
                    value={partyPhone}
                    onChange={(e) => setPartyPhone(e.target.value)}
                    placeholder="e.g., 08662562640"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Detected Medicines Table (Batch-wise) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <PackagePlus className="w-4 h-4 text-sky-600" />
                  Medicines & Batch Stock to Inward ({billItems.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Review extracted batches, quantities, scheme free units, and rates before updating inventory
                </p>
              </div>

              <button
                type="button"
                onClick={handleAddItem}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Line Item
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs text-left bg-white">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Medicine Name *</th>
                    <th className="py-2.5 px-2 font-semibold">Batch No *</th>
                    <th className="py-2.5 px-2 font-semibold">Expiry *</th>
                    <th className="py-2.5 px-2 font-semibold text-center">Billed Qty</th>
                    <th className="py-2.5 px-2 font-semibold text-center">Free Qty</th>
                    <th className="py-2.5 px-2 font-semibold text-center text-sky-700 bg-sky-50/50">
                      Total Inward
                    </th>
                    <th className="py-2.5 px-2 font-semibold text-right">Purchase (PTS)</th>
                    <th className="py-2.5 px-2 font-semibold text-right">Selling (PTR)</th>
                    <th className="py-2.5 px-2 font-semibold text-right">MRP</th>
                    <th className="py-2.5 px-2 font-semibold text-center">GST %</th>
                    <th className="py-2.5 px-2 font-semibold text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {billItems.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-slate-400">
                        Upload or photograph a bill above to detect medicines automatically.
                      </td>
                    </tr>
                  ) : (
                    billItems.map((item, idx) => {
                      const totalUnits =
                        (Number(item.quantity) || 0) + (Number(item.free_quantity) || 0);
                      return (
                        <tr key={item.id || idx} className="hover:bg-slate-50/60">
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={item.product_name}
                              onChange={(e) =>
                                handleItemChange(idx, 'product_name', e.target.value)
                              }
                              className="w-40 px-2 py-1 rounded border border-slate-300 font-semibold text-slate-900 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={item.batch_number}
                              onChange={(e) =>
                                handleItemChange(idx, 'batch_number', e.target.value)
                              }
                              className="w-28 px-2 py-1 rounded border border-slate-300 font-mono text-slate-800 outline-none focus:border-sky-600 uppercase"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={item.expiry_date}
                              onChange={(e) =>
                                handleItemChange(idx, 'expiry_date', e.target.value)
                              }
                              placeholder="YYYY-MM-DD"
                              className="w-24 px-2 py-1 rounded border border-slate-300 text-slate-700 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="number"
                              min="0"
                              value={item.quantity}
                              onChange={(e) =>
                                handleItemChange(idx, 'quantity', parseInt(e.target.value, 10) || 0)
                              }
                              className="w-16 px-1.5 py-1 text-center font-bold rounded border border-slate-300 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="number"
                              min="0"
                              value={item.free_quantity}
                              onChange={(e) =>
                                handleItemChange(
                                  idx,
                                  'free_quantity',
                                  parseInt(e.target.value, 10) || 0
                                )
                              }
                              className="w-16 px-1.5 py-1 text-center font-medium text-emerald-700 rounded border border-emerald-300 bg-emerald-50/40 outline-none focus:border-emerald-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-center font-bold text-sky-800 bg-sky-50/50">
                            {totalUnits}
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={item.purchase_price}
                              onChange={(e) =>
                                handleItemChange(idx, 'purchase_price', parseFloat(e.target.value) || 0)
                              }
                              className="w-20 px-1.5 py-1 text-right rounded border border-slate-300 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={item.selling_price}
                              onChange={(e) =>
                                handleItemChange(idx, 'selling_price', parseFloat(e.target.value) || 0)
                              }
                              className="w-20 px-1.5 py-1 text-right font-medium rounded border border-slate-300 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              value={item.mrp}
                              onChange={(e) =>
                                handleItemChange(idx, 'mrp', parseFloat(e.target.value) || 0)
                              }
                              className="w-20 px-1.5 py-1 text-right text-slate-500 rounded border border-slate-300 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="number"
                              value={item.gst_percentage}
                              onChange={(e) =>
                                handleItemChange(idx, 'gst_percentage', parseFloat(e.target.value) || 0)
                              }
                              className="w-14 px-1 py-1 text-center rounded border border-slate-300 outline-none focus:border-sky-600"
                            />
                          </td>
                          <td className="py-2 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(idx)}
                              className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50 cursor-pointer"
                              title="Remove item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Stock Movement Direction Selector (Inward / Outward / Update Existing) */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">
                Stock Action Mode (Inward / Outward / Edit Existing Data)
              </div>
              <p className="text-[11px] text-slate-500">
                Choose whether this scanned bill should add stock, deduct stock, or update existing batch quantities & rates
              </p>
            </div>
            <div className="grid grid-cols-3 gap-1.5 bg-white p-1 rounded-xl border border-slate-200 text-xs font-bold shrink-0">
              <button
                type="button"
                onClick={() => setStockDirection('INWARD')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  stockDirection === 'INWARD'
                    ? 'bg-emerald-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-800'
                }`}
              >
                + Inward Stock
              </button>
              <button
                type="button"
                onClick={() => setStockDirection('OUTWARD')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  stockDirection === 'OUTWARD'
                    ? 'bg-red-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-red-50 hover:text-red-800'
                }`}
              >
                - Outward Stock
              </button>
              <button
                type="button"
                onClick={() => setStockDirection('SET_EXACT')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  stockDirection === 'SET_EXACT'
                    ? 'bg-sky-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:bg-sky-50 hover:text-sky-800'
                }`}
              >
                = Edit / Set Stock
              </button>
            </div>
          </div>

          {/* Totals Summary Banner */}
          {billItems.length > 0 && (
            <div
              className={`border rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
                stockDirection === 'OUTWARD'
                  ? 'bg-red-50 border-red-200'
                  : stockDirection === 'SET_EXACT'
                  ? 'bg-sky-50 border-sky-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="flex flex-wrap items-center gap-5">
                <div>
                  <span className="text-slate-500">Total Medicines: </span>
                  <span className="font-bold text-slate-900">{billItems.length}</span>
                </div>
                <div>
                  <span className="text-slate-500">
                    {stockDirection === 'OUTWARD'
                      ? 'Total Outward Units: '
                      : stockDirection === 'SET_EXACT'
                      ? 'New Exact Stock Total: '
                      : 'Total Inward Units: '}
                  </span>
                  <span
                    className={`font-bold ${
                      stockDirection === 'OUTWARD'
                        ? 'text-red-700'
                        : stockDirection === 'SET_EXACT'
                        ? 'text-sky-800'
                        : 'text-emerald-800'
                    }`}
                  >
                    {stockDirection === 'OUTWARD' ? `-${totalInwardUnits}` : totalInwardUnits} units
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Total Value: </span>
                  <span className="font-bold text-slate-900">{formatCurrency(totalTaxable, '₹')}</span>
                </div>
              </div>

              <div className="text-[11px] font-semibold text-slate-700">
                {stockDirection === 'OUTWARD'
                  ? 'Units will be deducted from matching existing batches.'
                  : stockDirection === 'SET_EXACT'
                  ? 'Existing batches will be updated to these exact quantities, expiries & prices.'
                  : 'Units will be added to matching batch numbers (or created as new batches).'}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={isSaving || billItems.length === 0}
            onClick={handleSaveAndInward}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-50 ${
              stockDirection === 'OUTWARD'
                ? 'bg-red-600 hover:bg-red-700'
                : stockDirection === 'SET_EXACT'
                ? 'bg-sky-600 hover:bg-sky-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            {isSaving
              ? 'Updating Inventory...'
              : stockDirection === 'OUTWARD'
              ? 'Confirm & Outward Stock (- Deduct)'
              : stockDirection === 'SET_EXACT'
              ? 'Confirm & Update Existing Stock Data'
              : 'Confirm & Inward Stock (+ Add)'}
          </button>
        </div>
      </div>
    </div>
  );
}
