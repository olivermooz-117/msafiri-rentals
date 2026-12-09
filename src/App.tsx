import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPin, Search, ShieldCheck, ArrowRight } from 'lucide-react';
import type {
  BootstrapPayload,
  City,
  HireMode,
  Vehicle,
  VehicleCategory,
} from './types/marketplace';
import { formatKes } from './utils/format';
import { VehicleImage } from './components/VehicleImage';
import { BookingModal } from './components/BookingModal';
import { KycModal } from './components/KycModal';
import { TripsView } from './components/TripsView';
import { HostView } from './components/HostView';
import { AdminView } from './components/AdminView';
import { ArchitectureView } from './components/ArchitectureView';

type ActiveTab = 'fleet' | 'trips' | 'host' | 'admin' | 'blueprint';

export default function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('fleet');
  const [cityFilter, setCityFilter] = useState<City | 'All'>('All');
  const [hubFilter, setHubFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<VehicleCategory | 'All'>('All');
  const [modeFilter, setModeFilter] = useState<HireMode | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const [bookingVehicle, setBookingVehicle] = useState<Vehicle | null>(null);
  const [kycOpen, setKycOpen] = useState(false);

  const fetchBootstrap = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error('Failed to load marketplace data.');
      const json = (await res.json()) as BootstrapPayload;
      setData(json);
    } catch {
      setLoadError('Unable to reach the Msafiri backend service.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchBootstrap();
  }, [fetchBootstrap]);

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

  const verifiedCount = useMemo(
    () => data?.kycSubmissions.filter((k) => k.status === 'Verified').length ?? 0,
    [data]
  );

  function handleCitySelect(next: City | 'All') {
    setCityFilter(next);
    setHubFilter('All');
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#111827]">
      {/* Strict 3-Zone Top Navigation Contract */}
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
                { id: 'admin', label: 'Admin' },
                { id: 'blueprint', label: 'Blueprint' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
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
            <button
              type="button"
              onClick={() => setKycOpen(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Verify KYC
            </button>
          </div>
        </div>

        {/* Mobile compact tab strip (kept slim for <=15% sticky height) */}
        <div className="flex md:hidden items-center gap-4 px-6 pb-2.5 overflow-x-auto text-xs font-medium text-[#4B5563]">
          {(
            [
              { id: 'fleet', label: 'Fleet' },
              { id: 'trips', label: 'My Trips' },
              { id: 'host', label: 'Host Fleet' },
              { id: 'admin', label: 'Admin' },
              { id: 'blueprint', label: 'Blueprint' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`pb-1 border-b-2 whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'border-[#047857] text-[#111827]'
                  : 'border-transparent'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-6 py-8">
        {loading && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-8">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-80 rounded-xl bg-white border border-[#E5E7EB] animate-pulse"
              />
            ))}
          </div>
        )}

        {loadError && (
          <div className="p-6 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-sm text-[#B91C1C]">
            {loadError}
          </div>
        )}

        {!loading && data && activeTab === 'fleet' && (
          <div className="space-y-10">
            {/* Hero Split Section */}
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

                {/* Hub Search Controls */}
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

            {/* Full-Width 4-Column Operational Coverage Strip */}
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

            {/* Fleet Filter Bar & 3-Column Marketplace Grid */}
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
                            onClick={() => setBookingVehicle(vehicle)}
                            className="px-4 py-2 text-xs font-medium text-white bg-[#047857] hover:bg-[#065F46] rounded-lg transition-colors whitespace-nowrap shrink-0"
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

        {!loading && data && activeTab === 'trips' && (
          <TripsView
            bookings={data.bookings}
            transactions={data.transactions}
            onRefresh={fetchBootstrap}
            onExploreFleet={() => setActiveTab('fleet')}
          />
        )}

        {!loading && data && activeTab === 'host' && (
          <HostView
            vehicles={data.vehicles}
            hubs={data.hubs}
            transactions={data.transactions}
            onRefresh={fetchBootstrap}
          />
        )}

        {!loading && data && activeTab === 'admin' && (
          <AdminView
            kycSubmissions={data.kycSubmissions}
            bookings={data.bookings}
            vehicles={data.vehicles}
            telemetryEvents={data.telemetryEvents}
            settings={data.settings}
            onRefresh={fetchBootstrap}
          />
        )}

        {!loading && data && activeTab === 'blueprint' && <ArchitectureView />}
      </main>

      <footer className="border-t border-[#E5E7EB] bg-white mt-12">
        <div className="max-w-[1200px] mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#6B7280]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#047857]" />
            <span>Msafiri Mobility Kenya · Nairobi, Mombasa & Kisumu</span>
          </div>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('fleet')}
              className="hover:text-[#111827]"
            >
              Fleet Directory
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('host')}
              className="hover:text-[#111827]"
            >
              Host Onboarding
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('blueprint')}
              className="hover:text-[#111827]"
            >
              System Architecture
            </button>
          </div>
        </div>
      </footer>

      {bookingVehicle && data && (
        <BookingModal
          vehicle={bookingVehicle}
          hubs={data.hubs}
          kycSubmissions={data.kycSubmissions}
          settings={data.settings}
          initialMode={modeFilter}
          onClose={() => setBookingVehicle(null)}
          onOpenKyc={() => {
            setBookingVehicle(null);
            setKycOpen(true);
          }}
          onBookingCompleted={fetchBootstrap}
        />
      )}

      {kycOpen && data && (
        <KycModal
          kycSubmissions={data.kycSubmissions}
          onClose={() => setKycOpen(false)}
          onSubmitted={fetchBootstrap}
        />
      )}
    </div>
  );
}
