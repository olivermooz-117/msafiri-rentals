import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPin, Search, ShieldCheck, ArrowRight, LogOut, User, Lock } from 'lucide-react';
import type {
  City,
  HireMode,
  UserRole,
  Vehicle,
  VehicleCategory,
  KycSubmission,
  Booking,
  PlatformSettings,
  HubOption,
} from './types/marketplace';
import { formatKes } from './utils/format';
import { apiJson, apiRequest, setCsrfToken } from './utils/api';
import { VehicleImage } from './components/VehicleImage';
import { BookingModal } from './components/BookingModal';
import { KycModal } from './components/KycModal';
import { TripsView } from './components/TripsView';
import { HostView } from './components/HostView';
import { AdminView } from './components/AdminView';
import { ArchitectureView } from './components/ArchitectureView';

type ActiveTab = 'fleet' | 'trips' | 'host' | 'admin' | 'blueprint';

interface UserSession {
  id: string;
  role: UserRole;
  fullName: string;
  phone: string;
}

export default function App() {
  const [user, setUser] = useState<UserSession | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [csrfToken, setCsrfTokenState] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState<boolean>(false);

  const [data, setData] = useState<{ hubs: HubOption[]; vehicles: Vehicle[]; settings: PlatformSettings } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [kycSubmissions, setKycSubmissions] = useState<KycSubmission[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('fleet');
  const [cityFilter, setCityFilter] = useState<City | 'All'>('All');
  const [hubFilter, setHubFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<VehicleCategory | 'All'>('All');
  const [modeFilter, setModeFilter] = useState<HireMode | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const [bookingVehicle, setBookingVehicle] = useState<Vehicle | null>(null);
  const [kycOpen, setKycOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authError, setAuthError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      if (res.ok) {
        const json = await res.json();
        setUser(json.user);
        const csrfRes = await fetch('/api/auth/csrf-token', { credentials: 'include' });
        if (csrfRes.ok) {
          const csrfJson = await csrfRes.json();
          const token = csrfJson.csrfToken;
          setCsrfToken(token);
          setCsrfTokenState(token);
        }
      } else {
        setUser(null);
        setCsrfToken(null);
        setCsrfTokenState(null);
      }
      // Detect whether the backend is running in demonstration mode so the UI
      // can label simulated actions correctly.
      try {
        const demoRes = await fetch('/api/demo/status', { credentials: 'include' });
        if (demoRes.ok) {
          const demoJson = await demoRes.json();
          setDemoMode(Boolean(demoJson.demoMode));
        }
      } catch {
        setDemoMode(false);
      }
    } catch {
      setUser(null);
      setCsrfToken(null);
      setCsrfTokenState(null);
      setDemoMode(false);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const loadPublic = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error('Failed to load marketplace data.');
      const json = await res.json();
      setData({
        hubs: json.hubs,
        vehicles: json.vehicles,
        settings: json.settings,
      });
    } catch {
      setLoadError('Unable to reach the Msafiri backend service.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMyData = useCallback(async () => {
    if (!user) return;
    const [kycRes, bookingsRes] = await Promise.all([
      fetch('/api/kyc/me', { credentials: 'include' }),
      fetch('/api/bookings', { credentials: 'include' }),
    ]);
    if (kycRes.ok) setKycSubmissions(await kycRes.json());
    if (bookingsRes.ok) setBookings(await bookingsRes.json());
  }, [user]);

  useEffect(() => {
    void loadSession();
    void loadPublic();
  }, [loadSession, loadPublic]);

  useEffect(() => {
    if (user) void loadMyData();
  }, [user, loadMyData]);

  const handleAuth = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setAuthError(null);
      const formData = new FormData(e.currentTarget as HTMLFormElement);
      const fullName = formData.get('fullName') as string;
      const phone = formData.get('phone') as string;
      const email = formData.get('email') as string;
      const password = formData.get('password') as string;
      const role = formData.get('role') as 'renter' | 'host';

      try {
        if (authMode === 'register') {
          await apiRequest('/api/auth/register', {
            method: 'POST',
            body: JSON.stringify({ fullName, phone, email, password, role }),
          });
        } else {
          await apiRequest('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ phone, password }),
          });
        }
        await loadSession();
        setAuthOpen(false);
        setAuthError(null);
      } catch {
        setAuthError(authMode === 'register' ? 'Registration failed.' : 'Invalid phone number or password.');
      }
    },
    [authMode, loadSession]
  );

  const handleQuickLogin = useCallback(
    async (phone: string) => {
      try {
        await apiRequest('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ phone, password: 'DemoPass123' }),
        });
        await loadSession();
        setAuthOpen(false);
        setAuthError(null);
      } catch {
        setAuthError('Demo login failed. Is the API running with DEMO_MODE=true?');
      }
    },
    [loadSession]
  );

  const handleLogout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', {
        method: 'POST',
        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : {},
      });
    } catch {
      // ignore
    }
    setUser(null);
    setCsrfTokenState(null);
    setCsrfToken(null);
    setAuthOpen(false);
  }, [csrfToken]);

  const availableHubs = useMemo(() => {
    if (!data) return [];
    return cityFilter === 'All'
      ? data.hubs
      : data.hubs.filter((h) => h.city === cityFilter);
  }, [data, cityFilter]);

  const filteredVehicles = useMemo(() => {
    if (!data) return [];
    return data.vehicles.filter((v) => {
      if (cityFilter !== 'All' && v.city !== cityFilter) return false;
      if (hubFilter !== 'All' && v.hub !== hubFilter) return false;
      if (categoryFilter !== 'All' && v.category !== categoryFilter) return false;
      if (modeFilter !== 'All' && !v.supportedModes.includes(modeFilter)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${v.make} ${v.model} ${v.city} ${v.hub} ${v.plateNumber} ${v.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, cityFilter, hubFilter, categoryFilter, modeFilter, searchQuery]);

  const isAdmin = user?.role === 'super_admin';
  const isHost = user?.role === 'host' || isAdmin;

  const verifiedCount = useMemo(
    () => kycSubmissions.filter((k) => k.status === 'verified').length,
    [kycSubmissions]
  );

  function handleCitySelect(next: City | 'All') {
    setCityFilter(next);
    setHubFilter('All');
  }

  const requireAuthFor = (tab: ActiveTab) => {
    if (!user) {
      setAuthMode('login');
      setAuthOpen(true);
      return false;
    }
    if (tab === 'admin' && !isAdmin) {
      setLoadError('Admin access is restricted to super administrators.');
      setActiveTab('fleet');
      return false;
    }
    return true;
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#111827]">
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-[#E5E7EB]">
        <div className="max-w-[1200px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('fleet')}
            className="font-display text-xl font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0 text-left"
          >
            Msafiri
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#4B5563]">
            {(
              [
                { id: 'fleet', label: 'Fleet' },
                { id: 'trips', label: 'My Trips' },
                { id: 'host', label: 'Host Fleet' },
                ...(isAdmin ? [{ id: 'admin', label: 'Admin' }] : []),
                { id: 'blueprint', label: 'Blueprint' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  const tabId = item.id as ActiveTab;
                  if (tabRequiresAuth(tabId) && !requireAuthFor(tabId)) return;
                  setActiveTab(tabId);
                }}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'border-[#047857] text-[#111827]'
                    : 'border-transparent hover:text-[#111827]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {!user && (
              <button
                type="button"
                onClick={() => { setAuthMode('login'); setAuthOpen(true); }}
                className="px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign in
              </button>
            )}
            {user && (
              <>
                <button
                  type="button"
                  onClick={() => setKycOpen(true)}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  My KYC
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-4 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-4 h-4 shrink-0 mr-2" />
                  Sign out
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex md:hidden items-center gap-4 px-6 pb-2.5 overflow-x-auto text-xs font-medium text-[#4B5563]">
          {(
            [
              { id: 'fleet', label: 'Fleet' },
              { id: 'trips', label: 'My Trips' },
              { id: 'host', label: 'Host Fleet' },
              ...(isAdmin ? [{ id: 'admin', label: 'Admin' }] : []),
              { id: 'blueprint', label: 'Blueprint' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                const tabId = item.id as ActiveTab;
                if (tabRequiresAuth(tabId) && !requireAuthFor(tabId)) return;
                setActiveTab(tabId);
              }}
              className={`pb-1 border-b-2 whitespace-nowrap shrink-0 ${
                activeTab === item.id ? 'border-[#047857] text-[#111827]' : 'border-transparent'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-6 py-8">
        {authLoading && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-8">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-80 rounded-xl bg-white border border-[#E5E7EB] animate-pulse" />
            ))}
          </div>
        )}

        {!authLoading && loading && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-8">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-80 rounded-xl bg-white border border-[#E5E7EB] animate-pulse" />
            ))}
          </div>
        )}

        {!authLoading && loadError && (
          <div className="p-6 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
            {loadError}
          </div>
        )}

        {!authLoading && !loading && data && activeTab === 'fleet' && (
          <div className="space-y-10">
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-between bg-white border border-[#E5E7EB] rounded-xl p-6 sm:p-8">
                <div className="space-y-4">
                  <p className="text-xs font-medium text-[#047857]">
                    Nairobi · Mombasa · Kisumu
                  </p>
                  <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#111827] leading-tight [text-wrap:balance]">
                    Verified car hire across Kenya&apos;s airports, SGR hubs, and cities.
                  </h1>
                  <p className="text-sm sm:text-base text-[#4B5563] leading-relaxed max-w-xl">
                    Book self-drive saloons, chauffeur-driven SUVs, and 4x4 Land Cruisers with NTSA-verified hosts, Safaricom M-Pesa Express escrow deposits, and digital handover checklists.
                  </p>
                </div>
                <div className="mt-8 pt-6 border-t border-[#E5E7EB] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#4B5563] mb-1">
                        City
                      </label>
                      <select
                        value={cityFilter}
                        onChange={(e) => handleCitySelect(e.target.value as City | 'All')}
                        className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                      >
                        <option value="All">All Cities (NBO, MBA, KIS)</option>
                        <option value="Nairobi">Nairobi</option>
                        <option value="Mombasa">Mombasa</option>
                        <option value="Kisumu">Kisumu</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#4B5563] mb-1">
                        Airport / SGR Pickup Hub
                      </label>
                      <select
                        value={hubFilter}
                        onChange={(e) => setHubFilter(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                      >
                        <option value="All">All Pickup Hubs</option>
                        {availableHubs.map((hub) => (
                          <option key={hub.id} value={hub.name}>
                            {hub.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search Prado, Demio, Rav4, JKIA..."
                        className="w-full pl-9 pr-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white text-[#111827] focus:outline-none focus:border-[#047857]"
                      />
                    </div>
                    <a
                      href="#fleet-grid"
                      className="inline-flex items-center justify-center gap-2 px-5 py-2 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>Browse {filteredVehicles.length} Cars</span>
                      <ArrowRight className="w-4 h-4" />
                    </a>
                  </div>
                </div>
              </div>
              <div className="lg:col-span-6 relative rounded-xl overflow-hidden border border-[#E5E7EB] min-h-[300px]">
                <VehicleImage
                  src="/src/assets/images/hero_kenya_suv_1796819601419.jpg"
                  alt="Toyota Land Cruiser Prado on scenic Kenyan highland road"
                  title="Kenya Executive & Safari Fleet"
                  className="w-full h-full lg:h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent flex flex-col justify-end p-6 text-white">
                  <p className="text-xs text-white/80">
                    NTSA Inspected · Comprehensive & PSV Cover
                  </p>
                  <p className="font-display text-lg font-semibold mt-0.5">
                    Self-Drive, Chauffeur & One-Way Intercity Transfers
                  </p>
                </div>
              </div>
            </section>

            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
                <p className="text-xs text-[#6B7280]">Nairobi Hubs</p>
                <p className="text-sm font-semibold text-[#111827] mt-1">
                  JKIA · Wilson · SGR Syokimau
                </p>
              </div>
              <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
                <p className="text-xs text-[#6B7280]">Mombasa Hubs</p>
                <p className="text-sm font-semibold text-[#111827] mt-1">
                  Moi Airport · SGR Miritini · Nyali
                </p>
              </div>
              <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
                <p className="text-xs text-[#6B7280]">Kisumu Hubs</p>
                <p className="text-sm font-semibold text-[#111827] mt-1">
                  Kisumu Airport · Milimani
                </p>
              </div>
              <div className="bg-white border border-[#E5E7EB] rounded-xl p-4">
                <p className="text-xs text-[#6B7280]">Compliance & Escrow</p>
                <p className="text-sm font-semibold text-[#047857] mt-1">
                  M-Pesa STK · {verifiedCount} Verified KYC
                </p>
              </div>
            </section>

            <section id="fleet-grid" className="space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-[#E5E7EB]">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg w-fit">
                  {(
                    ['All', 'Economy', 'Mid-Size SUV', '4x4 Safari', 'Van & Minibus'] as const
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        categoryFilter === cat
                          ? 'bg-white text-[#111827] shadow-sm'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {cat === 'All' ? 'All Classes' : cat}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F3F4F6] rounded-lg w-fit">
                  {(
                    ['All', 'Self-Drive', 'Chauffeur-Driven', 'Airport Transfer'] as const
                  ).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setModeFilter(mode)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        modeFilter === mode
                          ? 'bg-white text-[#111827] shadow-sm'
                          : 'text-[#6B7280] hover:text-[#111827]'
                      }`}
                    >
                      {mode === 'All' ? 'All Hire Modes' : mode}
                    </button>
                  ))}
                </div>
              </div>
              {filteredVehicles.length === 0 ? (
                <div className="bg-white border border-[#E5E7EB] rounded-xl p-12 text-center">
                  <p className="text-base font-medium text-[#111827]">
                    No vehicles match those city or class filters
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCityFilter('All');
                      setHubFilter('All');
                      setCategoryFilter('All');
                      setModeFilter('All');
                      setSearchQuery('');
                    }}
                    className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#047857] rounded-lg"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredVehicles.map((vehicle) => (
                    <article
                      key={vehicle.id}
                      className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5 hover:shadow-md"
                    >
                      <div className="aspect-[4/3] bg-[#F3F4F6] overflow-hidden">
                        <VehicleImage
                          src={vehicle.imageUrl}
                          alt={`${vehicle.make} ${vehicle.model} in ${vehicle.city}`}
                          title={`${vehicle.make} ${vehicle.model}`}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                        <div>
                          <div className="flex items-center gap-1.5 text-xs text-[#6B7280]">
                            <MapPin className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                            <span className="truncate">
                              {vehicle.city} · {vehicle.hub}
                            </span>
                          </div>
                          <h2 className="text-base font-semibold text-[#111827] mt-1">
                            {vehicle.make} {vehicle.model} ({vehicle.year})
                          </h2>
                          <p className="text-xs text-[#6B7280] mt-1">
                            {vehicle.category} · {vehicle.seats} Seats · {vehicle.transmission} ·{' '}
                            <span className="font-mono-tabular">{vehicle.plateNumber}</span>
                          </p>
                          <p className="text-xs text-[#4B5563] mt-1.5">
                            {vehicle.supportedModes.join(' / ')}
                          </p>
                        </div>
                        <div className="pt-4 border-t border-[#E5E7EB] flex items-center justify-between gap-3">
                          <div>
                            <p className="text-base font-semibold font-mono-tabular text-[#111827]">
                              {formatKes(vehicle.dailyRateKes)}
                              <span className="text-xs font-normal text-[#6B7280]"> / day</span>
                            </p>
                            <p className="text-xs text-[#6B7280] font-mono-tabular">
                              Deposit {formatKes(vehicle.securityDepositKes)}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={!user}
                            onClick={() => {
                              if (!user) {
                                setAuthMode('login');
                                setAuthOpen(true);
                                return;
                              }
                              setBookingVehicle(vehicle);
                            }}
                            className={`px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                              !user ? 'opacity-60 cursor-not-allowed' : ''
                            }`}
                          >
                            Book Now
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {!authLoading && !loading && data && activeTab === 'trips' && user && (
          <TripsView
            bookings={bookings}
            transactions={[]}
            csrfToken={csrfToken}
            onRefresh={loadMyData}
            onExploreFleet={() => setActiveTab('fleet')}
          />
        )}

        {!authLoading && !loading && data && activeTab === 'host' && user && (
          <HostView
            vehicles={data.vehicles}
            hubs={data.hubs}
            transactions={[]}
            onRefresh={loadPublic}
            csrfToken={csrfToken}
          />
        )}

        {!authLoading && !loading && data && activeTab === 'admin' && user && isAdmin && (
          <AdminView
            vehicles={data.vehicles}
            settings={data.settings}
            onRefresh={loadPublic}
            csrfToken={csrfToken}
            demoMode={demoMode}
          />
        )}

        {!authLoading && !loading && activeTab === 'blueprint' && <ArchitectureView />}
      </main>

      <footer className="border-t border-[#E5E7EB] bg-white mt-12">
        <div className="max-w-[1200px] mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#6B7280]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#047857]" />
            <span>Msafiri Mobility Kenya · Nairobi, Mombasa & Kisumu</span>
          </div>
          <div className="flex items-center gap-6">
            <button type="button" onClick={() => setActiveTab('fleet')} className="hover:text-[#111827]">
              Fleet Directory
            </button>
            <button type="button" onClick={() => setActiveTab('host')} className="hover:text-[#111827]">
              Host Onboarding
            </button>
            <button type="button" onClick={() => setActiveTab('blueprint')} className="hover:text-[#111827]">
              System Architecture
            </button>
          </div>
        </div>
      </footer>

      {bookingVehicle && user && data && (
        <BookingModal
          vehicle={bookingVehicle}
          hubs={data.hubs}
          settings={data.settings}
          user={user}
          kycSubmissions={kycSubmissions}
          csrfToken={csrfToken}
          demoMode={demoMode}
          initialMode={modeFilter}
          onClose={() => setBookingVehicle(null)}
          onOpenKyc={() => {
            setBookingVehicle(null);
            setKycOpen(true);
          }}
          onBookingCompleted={loadMyData}
        />
      )}

      {kycOpen && user && (
        <KycModal
          kycSubmissions={kycSubmissions.filter((k) => k.userId === user.id)}
          csrfToken={csrfToken}
          demoMode={demoMode}
          onClose={() => setKycOpen(false)}
          onSubmitted={loadMyData}
        />
      )}

      {authOpen && (
        <AuthModal
          mode={authMode}
          onClose={() => setAuthOpen(false)}
          onSubmit={handleAuth}
          demoMode={demoMode}
          onQuickLogin={handleQuickLogin}
          error={authError}
          onToggleMode={() => {
            setAuthMode((m) => (m === 'login' ? 'register' : 'login'));
            setAuthError(null);
          }}
          onClearError={() => setAuthError(null)}
        />
      )}
    </div>
  );
}

function tabRequiresAuth(tab: ActiveTab): boolean {
  return tab !== 'fleet' && tab !== 'blueprint';
}

interface AuthModalProps {
  mode: 'login' | 'register';
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => Promise<void>;
  demoMode: boolean;
  onQuickLogin: (phone: string) => Promise<void>;
  error: string | null;
  onToggleMode: () => void;
  onClearError: () => void;
}

function AuthModal({
  mode,
  onClose,
  onSubmit,
  demoMode,
  onQuickLogin,
  error,
  onToggleMode,
  onClearError,
}: AuthModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'login' ? 'Sign in' : 'Create account'}
    >
      <div className="bg-white border border-[#E5E7EB] rounded-xl w-full max-w-md shadow-xl overflow-hidden my-8">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E7EB]">
          <div>
            <p className="text-xs text-[#6B7280]">
              {mode === 'login' ? 'Welcome back to Msafiri' : 'Join Msafiri'}
            </p>
            <h2 className="text-lg font-semibold text-[#111827]">
              {mode === 'login' ? 'Sign in to your account' : 'Create your account'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-[#6B7280] hover:text-[#111827] rounded-lg hover:bg-[#F3F4F6] transition-colors"
            aria-label="Close"
          >
            <Lock className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
              {error}
            </div>
          )}
          {demoMode && mode === 'login' && (
            <div className="p-3 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0]">
              <p className="text-xs font-medium text-[#065F46] mb-2">
                Demo mode: sign in with one click (sample data only)
              </p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  ['Renter', '254700000001'],
                  ['Host', '254700000002'],
                  ['Admin', '254700000003'],
                ].map(([label, phone]) => (
                  <button
                    key={phone}
                    type="button"
                    onClick={() => void onQuickLogin(phone)}
                    className="px-2 py-2 text-xs font-medium text-[#065F46] bg-white border border-[#A7F3D0] rounded-lg hover:bg-[#D1FAE5]"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <form onSubmit={onSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Full Legal Name
                  </label>
                  <input
                    name="fullName"
                    type="text"
                    required
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                  />
                </div>
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      Email Address
                    </label>
                    <input
                      name="email"
                      type="email"
                      required
                      placeholder="driver@example.com"
                      className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg focus:outline-none focus:border-[#047857]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#374151] mb-1">
                    Role
                  </label>
                  <select
                    name="role"
                    className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg bg-white focus:outline-none focus:border-[#047857]"
                  >
                    <option value="renter">Renter</option>
                    <option value="host">Host / Agency</option>
                  </select>
                </div>
              </>
            )}
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Phone Number
              </label>
              <input
                name="phone"
                type="tel"
                required
                placeholder="0712 345 678"
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">
                Password
              </label>
              <input
                name="password"
                type="password"
                required
                minLength={8}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm border border-[#E5E7EB] rounded-lg font-mono-tabular focus:outline-none focus:border-[#047857]"
              />
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-[#6B7280]">
                {mode === 'login' ? "Don't have an account?" : 'Already have an account?'}
              </span>
              <button
                type="button"
                onClick={() => {
                  onToggleMode();
                  onClearError();
                }}
                className="text-xs font-medium text-[#047857] hover:underline"
              >
                {mode === 'login' ? 'Create account' : 'Sign in'}
              </button>
            </div>
            <button
              type="submit"
              className="w-full px-5 py-2.5 text-sm font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
