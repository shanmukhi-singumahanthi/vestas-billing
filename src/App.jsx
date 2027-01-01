import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  PackagePlus,
  FileText,
  Pill,
  Boxes,
  Users,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  PlusCircle,
  AlertTriangle,
  ShieldCheck,
  Crown,
  Wifi,
  WifiOff,
  RefreshCw,
  Download,
  Smartphone,
} from 'lucide-react';
import {
  apiRequest,
  getAuthToken,
  setAuthToken,
  synchronizeOfflineQueue,
} from './utils/api';
import {
  idbGetAll,
  idbGetKv,
  computeLocalDashboard,
  isBrowserOffline,
  isSimulatedOffline,
  setSimulatedOffline,
  getPendingSyncQueue,
  getSyncHistory,
  saveAutomaticLocalBackup,
} from './utils/offlineDb';
import LoginView from './components/LoginView';
import DashboardView from './components/DashboardView';
import BillingView from './components/BillingView';
import PurchaseView from './components/PurchaseView';
import InvoiceModal, { VestasLogo } from './components/InvoiceModal';
import InvoicesView from './components/InvoicesView';
import ProductsView from './components/ProductsView';
import InventoryView from './components/InventoryView';
import CustomersView from './components/CustomersView';
import ReportsView from './components/ReportsView';
import SettingsView from './components/SettingsView';

const SyncCenterModal = lazy(() => import('./components/SyncCenterModal'));
const InstallAppModal = lazy(() => import('./components/InstallAppModal'));

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Owner Dashboard', shortLabel: 'Home', icon: LayoutDashboard, ownerOnly: true },
  { id: 'billing', label: 'Sale (New Bill)', shortLabel: 'Sale', icon: ShoppingCart },
  { id: 'purchase', label: 'Purchase (Stock In)', shortLabel: 'Purchase', icon: PackagePlus },
  { id: 'invoices', label: 'Invoices & Reprint', shortLabel: 'Invoices', icon: FileText },
  { id: 'products', label: 'Medicines & Batches', shortLabel: 'Medicines', icon: Pill },
  { id: 'inventory', label: 'Inventory & Stock', shortLabel: 'Stock', icon: Boxes },
  { id: 'customers', label: 'Customers & Dues', shortLabel: 'Customers', icon: Users },
  { id: 'reports', label: 'Reports & Profit', shortLabel: 'Reports', icon: BarChart3, ownerOnly: true },
  { id: 'settings', label: 'Settings & Backup', shortLabel: 'Settings', icon: Settings, ownerOnly: true },
];

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [activeTab]);

  // Core synchronized database state
  const [settings, setSettings] = useState({});
  const [dashboard, setDashboard] = useState(null);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [invoices, setInvoices] = useState([]);

  // Offline & Synchronization State
  const [isOffline, setIsOffline] = useState(isBrowserOffline());
  const [simOffline, setSimOffline] = useState(isSimulatedOffline());
  const [pendingQueue, setPendingQueue] = useState([]);
  const [syncHistory, setSyncHistory] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncBannerMessage, setSyncBannerMessage] = useState(null);

  // Active Invoice Preview / Print / PDF Modal
  const [selectedInvoice, setSelectedInvoice] = useState(null);

  // PWA Native App Download / Installation State
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState(null);
  const [isAppInstalled, setIsAppInstalled] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);

  useEffect(() => {
    const checkStandalone = () => {
      const standalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true;
      setIsAppInstalled(standalone);
    };
    checkStandalone();

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsAppInstalled(true);
      setDeferredInstallPrompt(null);
      setInstallModalOpen(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleTriggerNativeInstall = async () => {
    if (!deferredInstallPrompt) {
      setInstallModalOpen(true);
      return;
    }
    try {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsAppInstalled(true);
        setDeferredInstallPrompt(null);
        setInstallModalOpen(false);
      }
    } catch {
      setInstallModalOpen(true);
    }
  };

  const refreshSyncQueueState = useCallback(async () => {
    try {
      const [q, h] = await Promise.all([getPendingSyncQueue(), getSyncHistory()]);
      setPendingQueue(q || []);
      setSyncHistory(h || []);
    } catch {
      // ignore
    }
  }, []);

  const fetchAllCoreData = useCallback(async () => {
    if (!getAuthToken()) return;
    try {
      const boot = await apiRequest('/api/bootstrap');
      if (boot && (boot.settings || boot.products || boot.dashboard)) {
        if (boot.settings) setSettings(boot.settings);
        if (boot.dashboard) setDashboard(boot.dashboard);
        if (Array.isArray(boot.products)) setProducts(boot.products);
        if (Array.isArray(boot.customers)) setCustomers(boot.customers);
        if (Array.isArray(boot.invoices)) setInvoices(boot.invoices);
        await refreshSyncQueueState();
        return;
      }
    } catch {
      // Fallback to individual endpoints if needed
    }
    try {
      const [settingsRes, dashRes, prodRes, custRes] = await Promise.all([
        apiRequest('/api/settings'),
        apiRequest('/api/dashboard'),
        apiRequest('/api/products'),
        apiRequest('/api/customers'),
      ]);
      setSettings(settingsRes || {});
      setDashboard(dashRes || null);
      setProducts(prodRes || []);
      setCustomers(custRes || []);
      await refreshSyncQueueState();
    } catch (err) {
      console.error('Data sync error:', err);
    }
  }, [refreshSyncQueueState]);

  const syncingRef = useRef(false);

  const handleRunSync = useCallback(async () => {
    if (isBrowserOffline() || syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const res = await synchronizeOfflineQueue();
      if (res.syncedCount > 0 || res.skippedDuplicates > 0) {
        setSyncBannerMessage(
          `Synchronized ${res.syncedCount} offline transaction(s) to central database (${res.skippedDuplicates} duplicates prevented).`
        );
        setTimeout(() => setSyncBannerMessage(null), 6000);
      }
      await fetchAllCoreData();
    } catch (err) {
      console.error('Offline sync error:', err);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [fetchAllCoreData]);

  // 1. Automatic Cloud DB Pre-Warm & Keep-Warm (prevents Neon idle sleep while app is open)
  useEffect(() => {
    const pingHealth = () => {
      if (isBrowserOffline()) return;
      if (document.visibilityState === 'hidden') return;
      fetch('/api/health', { method: 'GET', cache: 'no-store' }).catch(() => {});
    };

    // Wake DB immediately on first page load (even while on Login screen)
    pingHealth();

    // Keep Neon compute warm every 4 minutes while the tab is open during shop hours
    const keepWarmInterval = setInterval(pingHealth, 4 * 60 * 1000);

    // Immediately wake DB when returning to the browser tab
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        pingHealth();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(keepWarmInterval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // 2. Automatic Background Offline Sync Watcher (retries every 20s whenever pending items exist)
  useEffect(() => {
    if (!user || pendingQueue.length === 0) return;

    const tryAutoSync = async () => {
      if (isSimulatedOffline() || syncingRef.current) return;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch('/api/health', {
          method: 'GET',
          cache: 'no-store',
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          setIsOffline(false);
          await handleRunSync();
        }
      } catch {
        // Still offline — will automatically retry in 20s
      }
    };

    const syncInterval = setInterval(tryAutoSync, 20000);
    window.addEventListener('focus', tryAutoSync);
    return () => {
      clearInterval(syncInterval);
      window.removeEventListener('focus', tryAutoSync);
    };
  }, [user, pendingQueue.length, handleRunSync]);

  // 3. Automatic Daily Local Snapshot + Automatic Weekly JSON Backup Download (Owner only)
  useEffect(() => {
    if (!user || user.role === 'worker') return;

    // Always maintain silent rolling 7-day automatic snapshots in IndexedDB
    saveAutomaticLocalBackup();

    const WEEKLY_ENABLED_KEY = 'vestas_auto_weekly_backup_enabled';
    const WEEKLY_LAST_KEY = 'vestas_last_weekly_backup_at';
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

    if (localStorage.getItem(WEEKLY_ENABLED_KEY) === 'false') return;
    if (isBrowserOffline()) return;

    const lastAt = Number(localStorage.getItem(WEEKLY_LAST_KEY) || 0);
    if (lastAt && Date.now() - lastAt < SEVEN_DAYS_MS) return;

    let triggered = false;
    const triggerWeeklyAutoDownload = async () => {
      if (triggered || isBrowserOffline()) return;
      triggered = true;
      try {
        // Record timestamp first to guarantee it never double-triggers across tabs
        localStorage.setItem(WEEKLY_LAST_KEY, String(Date.now()));
        const data = await apiRequest('/api/backup');
        const dateStamp = new Date().toISOString().split('T')[0];
        const fileName = `Vestas_Auto_Weekly_Backup_${dateStamp}.json`;
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        setSyncBannerMessage(`Automatic weekly backup saved to your device (${fileName}).`);
        setTimeout(() => setSyncBannerMessage(null), 6000);
      } catch {
        // If fetch failed (e.g. offline), clear timestamp so it tries again next time online
        if (lastAt) {
          localStorage.setItem(WEEKLY_LAST_KEY, String(lastAt));
        } else {
          localStorage.removeItem(WEEKLY_LAST_KEY);
        }
      }
    };

    // Wait for the Owner's first click so the browser always permits the automatic download
    window.addEventListener('pointerdown', triggerWeeklyAutoDownload, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', triggerWeeklyAutoDownload);
    };
  }, [user]);

  // Listen for online/offline events & sync queue updates
  useEffect(() => {
    const updateConnectivity = () => {
      const nowOff = isBrowserOffline();
      setIsOffline(nowOff);
      setSimOffline(isSimulatedOffline());
      if (!nowOff) {
        handleRunSync();
      } else {
        fetchAllCoreData();
      }
    };

    window.addEventListener('online', updateConnectivity);
    window.addEventListener('offline', updateConnectivity);
    window.addEventListener('vestas-connectivity-change', updateConnectivity);
    window.addEventListener('vestas-sync-queue-updated', refreshSyncQueueState);

    return () => {
      window.removeEventListener('online', updateConnectivity);
      window.removeEventListener('offline', updateConnectivity);
      window.removeEventListener('vestas-connectivity-change', updateConnectivity);
      window.removeEventListener('vestas-sync-queue-updated', refreshSyncQueueState);
    };
  }, [handleRunSync, fetchAllCoreData, refreshSyncQueueState]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }

    let cancelled = false;

    // 1. Instant Stale-While-Revalidate Hydration from IndexedDB (<50ms boot)
    (async () => {
      try {
        const [cachedUser, cachedSettings, cachedProducts, cachedCustomers, cachedInvoices, cachedDash] =
          await Promise.all([
            idbGetKv('owner_profile', null),
            idbGetKv('settings', null),
            idbGetAll('products'),
            idbGetAll('customers'),
            idbGetAll('invoices'),
            computeLocalDashboard().catch(() => null),
          ]);
        if (cancelled) return;
        if (cachedUser && cachedUser.id) {
          setUser((prev) => prev || cachedUser);
          if (cachedUser.role === 'worker') {
            setActiveTab('billing');
          }
          setAuthChecking(false);
        }
        if (cachedSettings) setSettings((prev) => (prev?.id ? prev : cachedSettings));
        if (cachedProducts?.length) setProducts((prev) => (prev.length ? prev : cachedProducts));
        if (cachedCustomers?.length) setCustomers((prev) => (prev.length ? prev : cachedCustomers));
        if (cachedInvoices?.length) setInvoices((prev) => (prev.length ? prev : cachedInvoices));
        if (cachedDash && cachedDash.totalProducts > 0) {
          setDashboard((prev) => prev || cachedDash);
        }
      } catch {
        // ignore local cache hydration errors
      }
    })();

    // 2. Concurrent Network Verification & Fresh Data Sync
    Promise.all([apiRequest('/api/auth/me'), fetchAllCoreData()])
      .then(([u]) => {
        if (cancelled) return;
        setUser(u);
        if (u && u.role === 'worker') {
          setActiveTab((prev) => (prev === 'dashboard' ? 'billing' : prev));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fetchAllCoreData]);

  const handleLoginSuccess = (loggedInUser) => {
    setUser(loggedInUser);
    setActiveTab(loggedInUser.role === 'worker' ? 'billing' : 'dashboard');
    fetchAllCoreData();
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    try {
      localStorage.removeItem('vestas_active_billing_draft_v1');
    } catch {
      // ignore
    }
  };

  const handleBillCreated = (savedInvoice) => {
    // Open the Invoice Print/PDF Modal immediately (0ms wait) and refresh data in the background
    setSelectedInvoice(savedInvoice);
    fetchAllCoreData();
  };

  const handleToggleSimulatedOffline = (val) => {
    setSimulatedOffline(val);
  };

  if (authChecking) {
    return (
      <div className="min-h-screen pharma-app-bg flex items-center justify-center text-sm font-medium text-slate-600">
        Loading Vestas Pharmaceuticals System...
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginView
          onLoginSuccess={handleLoginSuccess}
          onOpenInstallModal={() => setInstallModalOpen(true)}
          canNativeInstall={!!deferredInstallPrompt}
          isAppInstalled={isAppInstalled}
          onTriggerNativeInstall={handleTriggerNativeInstall}
        />
        {installModalOpen && (
          <Suspense fallback={null}>
            <InstallAppModal
              isOpen={installModalOpen}
              onClose={() => setInstallModalOpen(false)}
              canNativeInstall={!!deferredInstallPrompt}
              isInstalled={isAppInstalled}
              onTriggerNativeInstall={handleTriggerNativeInstall}
            />
          </Suspense>
        )}
      </>
    );
  }

  const isWorker = user?.role === 'worker';
  const visibleNavItems = NAV_ITEMS.filter((item) => !(isWorker && item.ownerOnly));
  const alertCount =
    Number(dashboard?.lowStockCount || 0) + Number(dashboard?.outOfStockCount || 0);

  // Mobile Bottom Bar items (up to 5 core tabs for thumb navigation)
  const mobileBottomItems = isWorker
    ? visibleNavItems.slice(0, 5)
    : [
        NAV_ITEMS[0], // Home
        NAV_ITEMS[1], // POS Bill
        NAV_ITEMS[2], // Invoices
        NAV_ITEMS[3], // Medicines
        NAV_ITEMS[4], // Stock
      ];

  return (
    <div className="min-h-dvh pharma-app-bg flex flex-col lg:pl-64 pb-16 lg:pb-0 print:p-0 print:pl-0 print:bg-white print:min-h-0">
      {/* Mobile Header */}
      <div className="lg:hidden bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 py-2.5 flex items-center justify-between sticky top-0 z-30 shadow-2xs no-print">
        <div className="flex items-center gap-2">
          <VestasLogo logoUrl={settings.logo_url} size="sm" variant="full" />
        </div>
        <div className="flex items-center gap-1.5">
          {!isAppInstalled && (
            <button
              type="button"
              onClick={() =>
                deferredInstallPrompt ? handleTriggerNativeInstall() : setInstallModalOpen(true)
              }
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-sky-600 hover:bg-sky-700 text-white flex items-center gap-1 shadow-2xs cursor-pointer"
              title="Download Mobile App"
            >
              <Download className="w-3.5 h-3.5" />
              <span>App</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSyncModalOpen(true)}
            className={`px-2 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 ${
              isOffline
                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}
          >
            {isOffline ? <WifiOff className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5" />}
            <span className="hidden xs:inline">{isOffline ? 'Offline' : 'Online'}</span>
            {pendingQueue.length > 0 && ` (${pendingQueue.length})`}
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-2xs z-30 lg:hidden"
        />
      )}

      {/* Sidebar Navigation (Viewport-Fixed Left Taskbar on Desktop & App, Slide Drawer on Mobile) */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 w-72 max-w-[82vw] h-dvh bg-white/98 backdrop-blur-md border-r border-slate-200/90 flex flex-col transition-transform duration-200 lg:translate-x-0 lg:w-64 shadow-xs overflow-hidden ${
          mobileMenuOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
      >
        {/* Official Brand Header with Vestas Double-Triangle Logo */}
        <div className="shrink-0 px-4 py-3 border-b border-slate-100 flex flex-col items-center text-center bg-gradient-to-b from-white to-slate-50/60">
          <VestasLogo logoUrl={settings.logo_url} size="md" variant="full" />
          {isWorker ? (
            <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border bg-emerald-50 text-emerald-800 border-emerald-200">
              <Users className="w-3 h-3 text-emerald-600" />
              Counter Staff Edition
            </div>
          ) : (
            <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border bg-sky-50 text-sky-800 border-sky-200">
              <Crown className="w-3 h-3 text-amber-600" />
              Single Owner Edition
            </div>
          )}
        </div>

        {/* Navigation Links (Flex-fill & internally scrollable on very short viewports) */}
        <nav className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-2.5 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  isActive
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'inventory' && alertCount > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      isActive ? 'bg-white text-slate-900' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {alertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Bottom User, Download App & Offline/Online Sync Status (Anchored cleanly at bottom) */}
        <div className="shrink-0 p-3 border-t border-slate-100 space-y-2 bg-white">
          {/* Download / Install App Card */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              if (deferredInstallPrompt) {
                handleTriggerNativeInstall();
              } else {
                setInstallModalOpen(true);
              }
            }}
            className="w-full p-2.5 rounded-xl bg-gradient-to-r from-sky-600 to-indigo-600 hover:from-sky-700 hover:to-indigo-700 text-white text-xs font-bold flex items-center justify-between shadow-xs transition cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Smartphone className="w-4 h-4 text-amber-300 shrink-0" />
              <span className="truncate">
                {isAppInstalled ? 'App Installed (Guide)' : 'Download Mobile / PC App'}
              </span>
            </span>
            <Download className="w-4 h-4 shrink-0" />
          </button>

          <div
            onClick={() => setSyncModalOpen(true)}
            className={`p-2.5 rounded-xl border text-[11px] cursor-pointer transition ${
              isOffline
                ? 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100/70'
                : 'bg-emerald-50/80 border-emerald-200/80 text-emerald-800 hover:bg-emerald-100/60'
            }`}
          >
            <div className="font-bold flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                {isOffline ? (
                  <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                ) : (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                {isOffline ? 'Offline Mode Active' : 'Online & Synced'}
              </span>
              {pendingQueue.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold">
                  {pendingQueue.length} Pending
                </span>
              )}
            </div>
            <div className="mt-0.5 opacity-80">
              {isOffline
                ? 'Saving to local IndexedDB queue'
                : 'PostgreSQL + IndexedDB Mirror'}
            </div>
          </div>

          <div className="flex items-center justify-between px-1 pt-0.5">
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-800 truncate">{user.fullName}</div>
              <div className="text-[11px] text-slate-500">
                {isWorker ? 'Counter Staff / Chemist' : `Proprietor (@${user.username})`}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 transition cursor-pointer shrink-0"
              title="Secure Logout"
            >
              <LogOut className="w-4 h-4" />
              Logout
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area (Native Window Scrolling on Right Panel for Accurate Mouse Wheel Control) */}
      <div className="no-print flex-1 flex flex-col min-w-0 min-h-dvh">
        {/* Top Desktop Bar */}
        <header className="bg-white/95 backdrop-blur-md border-b border-slate-200/90 px-3 sm:px-6 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 sticky top-0 z-20 shadow-2xs">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Vestas Pharmaceuticals'}
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-500 truncate">
              {settings.business_name || 'Vestas Pharmaceuticals'} • Governorpet, Vijayawada •
              GSTIN: {settings.gstin || '37BHCPS0456G1ZB'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Download App Button on Desktop/Tablet */}
            <button
              type="button"
              onClick={() =>
                deferredInstallPrompt ? handleTriggerNativeInstall() : setInstallModalOpen(true)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-xs font-bold transition cursor-pointer"
              title="Download Mobile & PC App"
            >
              <Download className="w-3.5 h-3.5 text-indigo-600" />
              <span>{isAppInstalled ? 'App Guide' : 'Download App'}</span>
            </button>

            {/* Online / Offline Mode & Queue Status Button */}
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                isOffline
                  ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-800'
                  : pendingQueue.length > 0
                  ? 'bg-sky-50 hover:bg-sky-100 border-sky-300 text-sky-800'
                  : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
              }`}
            >
              {isOffline ? (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                  <span className="hidden sm:inline">Offline Mode</span> ({pendingQueue.length})
                </>
              ) : pendingQueue.length > 0 ? (
                <>
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  Sync ({pendingQueue.length})
                </>
              ) : (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="hidden sm:inline">Online & Synced</span>
                </>
              )}
            </button>

            {alertCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('inventory')}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-semibold transition cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                <span>{alertCount}</span>
                <span className="hidden sm:inline">Alert(s)</span>
              </button>
            )}

            {activeTab !== 'billing' && (
              <button
                type="button"
                onClick={() => setActiveTab('billing')}
                className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <PlusCircle className="w-4 h-4" />
                <span>New Bill</span>
              </button>
            )}
          </div>
        </header>

        {/* Right Panel Content */}
        <div className="flex-1 flex flex-col">
          {/* Notification Banner when Offline or Just Synchronized */}
          {syncBannerMessage && (
            <div className="mx-3 sm:mx-6 mt-3 p-3 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-between shadow-sm">
              <span>✓ {syncBannerMessage}</span>
              <button
                type="button"
                onClick={() => setSyncBannerMessage(null)}
                className="p-1 hover:opacity-80 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <main
            className={`p-2.5 sm:p-4 lg:p-5 w-full mx-auto flex-1 ${
              activeTab === 'billing' || activeTab === 'purchase' ? 'max-w-full' : 'max-w-[1600px]'
            }`}
          >
          <Suspense
            fallback={
              <div className="py-16 text-center text-xs font-semibold text-slate-500">
                Loading module...
              </div>
            }
          >
            {activeTab === 'dashboard' && (
              <DashboardView
                dashboard={dashboard}
                settings={settings}
                onNavigate={setActiveTab}
                onViewInvoice={setSelectedInvoice}
                onRefresh={fetchAllCoreData}
                user={user}
              />
            )}

            {activeTab === 'billing' && (
              <BillingView
                products={products}
                customers={customers}
                invoices={invoices}
                settings={settings}
                onBillCreated={handleBillCreated}
                onPreviewInvoice={setSelectedInvoice}
                onRefresh={fetchAllCoreData}
                user={user}
              />
            )}

            {activeTab === 'purchase' && (
              <PurchaseView
                products={products}
                settings={settings}
                onRefresh={fetchAllCoreData}
                user={user}
              />
            )}

            {activeTab === 'invoices' && (
              <InvoicesView
                settings={settings}
                onViewInvoice={setSelectedInvoice}
                onRefresh={fetchAllCoreData}
                user={user}
              />
            )}

            {activeTab === 'products' && (
              <ProductsView
                products={products}
                settings={settings}
                onRefresh={fetchAllCoreData}
                onGoToBilling={() => setActiveTab('billing')}
                user={user}
              />
            )}

            {activeTab === 'inventory' && (
              <InventoryView
                products={products}
                settings={settings}
                onRefresh={fetchAllCoreData}
                user={user}
              />
            )}

            {activeTab === 'customers' && (
              <CustomersView
                customers={customers}
                settings={settings}
                onRefresh={fetchAllCoreData}
                onViewInvoice={setSelectedInvoice}
                user={user}
              />
            )}

            {activeTab === 'reports' && (!isWorker ? <ReportsView settings={settings} /> : null)}

            {activeTab === 'settings' &&
              (!isWorker ? (
                <SettingsView
                  settings={settings}
                  onSettingsSaved={(newSettings) => setSettings(newSettings)}
                  onFullRefresh={fetchAllCoreData}
                />
              ) : null)}
          </Suspense>
          </main>
        </div>
      </div>

      {/* Mobile Bottom Thumb-Friendly Navigation Bar */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1.5 py-1 flex items-center justify-around shadow-lg safe-area-bottom">
        {mobileBottomItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`relative flex-1 py-1.5 px-1 rounded-xl flex flex-col items-center justify-center gap-0.5 transition cursor-pointer ${
                isActive ? 'text-sky-600 font-bold' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <div
                className={`p-1 rounded-lg transition ${
                  isActive ? 'bg-sky-100/80 text-sky-700' : ''
                }`}
              >
                <Icon className="w-4 h-4" />
              </div>
              <span className="text-[10px] leading-tight truncate max-w-[64px]">
                {item.shortLabel || item.label}
              </span>
              {item.id === 'inventory' && alertCount > 0 && (
                <span className="absolute top-1 right-2 w-4 h-4 rounded-full bg-amber-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {alertCount > 9 ? '9+' : alertCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Invoice Print & PDF Modal */}
      {selectedInvoice && (
        <InvoiceModal
          invoice={selectedInvoice}
          settings={settings}
          onClose={() => setSelectedInvoice(null)}
        />
      )}

      {/* Offline Storage & Sync Queue Modal */}
      {syncModalOpen && (
        <Suspense fallback={null}>
          <SyncCenterModal
            isOpen={syncModalOpen}
            onClose={() => setSyncModalOpen(false)}
            isOffline={isOffline}
            simulatedOffline={simOffline}
            onToggleSimulatedOffline={handleToggleSimulatedOffline}
            pendingQueue={pendingQueue}
            syncHistory={syncHistory}
            syncing={syncing}
            onSyncNow={handleRunSync}
          />
        </Suspense>
      )}

      {/* Download / Install Mobile & Desktop App Modal */}
      {installModalOpen && (
        <Suspense fallback={null}>
          <InstallAppModal
            isOpen={installModalOpen}
            onClose={() => setInstallModalOpen(false)}
            canNativeInstall={!!deferredInstallPrompt}
            isInstalled={isAppInstalled}
            onTriggerNativeInstall={handleTriggerNativeInstall}
          />
        </Suspense>
      )}
    </div>
  );
}
