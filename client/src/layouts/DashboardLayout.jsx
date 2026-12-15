import { navigateSelect } from '../utils/arrowNavigation'
import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useSettings } from '../hooks/useSettings'
import { LogoutModal } from '../components/LogoutModal'
import toast from 'react-hot-toast'
import './DashboardSidebar.css'

// The icon key also selects the navigation item's color pair.
const iconColors = {
  pos: ['#4f46e5', '#e0e7ff'],
  dashboard: ['#2563eb', '#dbeafe'],
  sales: ['#059669', '#d1fae5'],
  salesReturn: ['#d60072', '#fce7f3'],
  customers: ['#0891b2', '#cffafe'],
  products: ['#d97706', '#fef3c7'],
  categories: ['#4f46e5', '#e0e7ff'],
  variations: ['#0891b2', '#cffafe'],
  brands: ['#9333ea', '#f3e8ff'],
  inventory: ['#9333ea', '#f3e8ff'],
  purchases: ['#0d9488', '#ccfbf1'],
  suppliers: ['#ea580c', '#ffedd5'],
  finance: ['#16a34a', '#dcfce7'],
  reports: ['#c026d3', '#fae8ff'],
  settings: ['#6d28d9', '#ede9fe'],
  users: ['#e11d48', '#ffe4e6'],
  migration: ['#a21caf', '#fae8ff'],
}

function DecorativeWave() {
  const id = useId()
  return (
    <svg className="sidebar-wave" viewBox="0 0 240 80" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="var(--wave-start)" stopOpacity="0" />
          <stop offset=".52" stopColor="var(--wave-start)" />
          <stop offset="1" stopColor="var(--wave-end)" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        <path opacity=".19" d="M0 80C58 74 76 22 131 39S195 11 240 3V80Z" />
        <path opacity=".29" d="M22 80C94 71 115 67 157 40S208 28 240 17V80Z" />
      </g>
    </svg>
  )
}

function SidebarBrand({ logoUrl, storeName, storeNameColor }) {
  return (
    <div className="sidebar-brand">
      <DecorativeWave />
      <img src={logoUrl || '/logo.png'} alt="Store Logo" />
      <div className="sidebar-identity">
        <p style={{ color: storeNameColor || '#1e40af' }} title={storeName || 'Store'}>
          {storeName || 'Store'}
        </p>
      </div>
    </div>
  )
}

function SidebarGroup({ title, children }) {
  return (
    <section className="sidebar-group sidebar-panel" aria-label={title}>
      {children}
    </section>
  )
}

function NavContent({ icon, label, active }) {
  const [ink, tint] = iconColors[icon]
  return (
    <>
      {active && <DecorativeWave />}
      <span className="sidebar-icon" aria-hidden="true" style={{ '--ink': ink, '--tint': tint }}>
        {icons[icon]}
      </span>
      <span className="sidebar-label">{label}</span>
    </>
  )
}

function NavItem({ to, icon, label, end = false, onClick }) {
  return (
    <NavLink to={to} end={end} onClick={onClick} className="sidebar-item">
      {({ isActive }) => <NavContent icon={icon} label={label} active={isActive} />}
    </NavLink>
  )
}

function ExpandableNavGroup({ icon, label, children, activePaths = [] }) {
  const submenuId = useId()
  const location = useLocation()
  const isAnyChildActive = activePaths.some(
    (p) => location.pathname === p || location.pathname.startsWith(`${p}/`)
  )
  const [userToggled, setUserToggled] = useState(null)
  const [prevActive, setPrevActive] = useState(isAnyChildActive)

  // Adjust state during render when active status changes from route navigation
  if (prevActive !== isAnyChildActive) {
    setPrevActive(isAnyChildActive)
    setUserToggled(null)
  }

  const isOpen = userToggled !== null ? userToggled : isAnyChildActive

  return (
    <div>
      <button
        type="button"
        onClick={() => setUserToggled(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={submenuId}
        className="sidebar-item"
        data-active={isAnyChildActive}
      >
        <NavContent icon={icon} label={label} active={isAnyChildActive} />
        <svg className="sidebar-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
      </button>
      <div className="sidebar-submenu" id={submenuId} inert={!isOpen}>
        <div>
          <div className="sidebar-children">{children}</div>
        </div>
      </div>
    </div>
  )
}

const icons = {
  salesReturn: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 4l-6 6 6 6M3 10h10a8 8 0 018 8v2" />
    </svg>
  ),
  categories: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeLinejoin="round">
      <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
    </svg>
  ),
  variations: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round">
      <path d="M3 7h3m6 0h9M3 17h9m6 0h3" />
      <circle cx="9" cy="7" r="3" />
      <circle cx="15" cy="17" r="3" />
    </svg>
  ),
  brands: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeLinejoin="round">
      <path d="M3 3h9l10 10-9 9L3 12Z" />
      <circle cx="8" cy="8" r="1" />
    </svg>
  ),
  pos: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
    </svg>
  ),
  products: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
    </svg>
  ),
  inventory: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
    </svg>
  ),
  customers: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  ),
  sales: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M16 15v-1a4 4 0 00-4-4H8m0 0l3 3m-3-3l3-3m9 14V5a2 2 0 00-2-2H6a2 2 0 00-2 2v16l4-2 4 2 4-2 4 2z" />
    </svg>
  ),
  dashboard: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 5a1 1 0 011-1h4a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1V5zm0 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1H5a1 1 0 01-1-1v-4zm10-10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1V5zm0 10a1 1 0 011-1h4a1 1 0 011 1v4a1 1 0 01-1 1h-4a1 1 0 01-1-1v-4z" />
    </svg>
  ),
  reports: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  ),
  users: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  ),
  purchases: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
    </svg>
  ),
  suppliers: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 14v3m4-3v3m4-3v3M3 21h18M3 10h18M3 7l9-4 9 4M4 10h16v11H4V10z" />
    </svg>
  ),
  finance: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  ),
  migration: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4" />
    </svg>
  ),
  settings: (
    <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  ),
}

function SidebarProfile({ user, onLogout }) {
  return (
    <div className="sidebar-profile">
      <span className="sidebar-avatar" aria-hidden="true">{user?.full_name?.[0]?.toUpperCase()}</span>
      <div className="sidebar-identity">
        <p title={user?.full_name}>{user?.full_name}</p>
        <span>{user?.role}</span>
      </div>
      <button type="button" onClick={onLogout} title="Sign out" aria-label="Sign out">
        <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
        </svg>
      </button>
    </div>
  )
}

export function DashboardLayout({ children }) {
  const { user, logout } = useAuth()
  const { logo_url: logoUrl, store_name: storeName, store_name_color: storeNameColor } = useSettings()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const sidebarRef = useRef(null)
  const menuButtonRef = useRef(null)
  const closeSidebar = () => setSidebarOpen(false)
  const [showLogoutModal, setShowLogoutModal] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  useEffect(() => {
    if (sidebarOpen) sidebarRef.current?.focus()
  }, [sidebarOpen])

  async function handleConfirmLogout() {
    setLogoutError('')
    setIsLoggingOut(true)
    try {
      await logout()
      setShowLogoutModal(false)
      navigate('/login')
      toast.success('Logged out successfully')
    } catch {
      setLogoutError('Sign-out could not be confirmed. Stay at this till and try signing out again.')
    } finally {
      setIsLoggingOut(false)
    }
  }

  const isSuperAdmin = user?.role === 'SUPERADMIN'
  const isAdmin = user?.role === 'ADMIN' || isSuperAdmin
  const isManager = user?.role === 'MANAGER' || isAdmin

  return (
    <div className="app-shell flex h-screen overflow-hidden">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs lg:hidden transition-opacity"
          onClick={closeSidebar}
        />
      )}

      <aside
        id="dashboard-sidebar"
        ref={sidebarRef}
        tabIndex={-1}
        aria-label="Store menu"
        onKeyDown={(event) => {
          if (sidebarOpen && event.key === 'Escape') {
            closeSidebar()
            menuButtonRef.current?.focus()
          }
        }}
        className={`app-sidebar fixed inset-y-0 left-0 z-50 flex flex-col lg:relative lg:translate-x-0
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <DecorativeWave />
        <SidebarBrand logoUrl={logoUrl} storeName={storeName} storeNameColor={storeNameColor} />

        <nav className="sidebar-navigation" aria-label="Main navigation">
          <SidebarGroup title="Operations">
            <NavItem to="/pos" icon="pos" label="Point of Sale" end onClick={closeSidebar} />
            {isManager && (
              <>
                <NavItem to="/dashboard" icon="dashboard" label="Dashboard" onClick={closeSidebar} />
                <ExpandableNavGroup icon="sales" label="Sales" activePaths={['/app/sales', '/sales', '/app/sale-return']}>
                  <NavItem to="/app/sales" icon="sales" label="Sales" onClick={closeSidebar} />
                  <NavItem to="/app/sale-return" icon="salesReturn" label="Sales Return" onClick={closeSidebar} />
                </ExpandableNavGroup>
                <NavItem to="/customers" icon="customers" label="Customers" onClick={closeSidebar} />
              </>
            )}
          </SidebarGroup>

          {isManager && (
            <>
              <SidebarGroup title="Inventory & Catalog">
                <ExpandableNavGroup
                  icon="products"
                  label="Products"
                  activePaths={['/app/products', '/products', '/app/product-categories', '/app/variations', '/app/brands']}
                >
                  <NavItem to="/app/products" icon="products" label="Products List" onClick={closeSidebar} />
                  <NavItem to="/app/product-categories" icon="categories" label="Product Categories" onClick={closeSidebar} />
                  <NavItem to="/app/variations" icon="variations" label="Variations" onClick={closeSidebar} />
                  <NavItem to="/app/brands" icon="brands" label="Brands" onClick={closeSidebar} />
                </ExpandableNavGroup>
                <NavItem to="/inventory" icon="inventory" label="Inventory" onClick={closeSidebar} />
              </SidebarGroup>
              <SidebarGroup title="Procurement">
                <NavItem to="/purchases" icon="purchases" label="Purchases" onClick={closeSidebar} />
                <NavItem to="/suppliers" icon="suppliers" label="Suppliers" onClick={closeSidebar} />
              </SidebarGroup>
              <SidebarGroup title="Finance & Analytics">
                <NavItem to="/finance" icon="finance" label="Finance" onClick={closeSidebar} />
                <NavItem to="/reports" icon="reports" label="Reports" onClick={closeSidebar} />
              </SidebarGroup>
            </>
          )}

          {isAdmin && (
            <SidebarGroup title="Administration">
              {isSuperAdmin && (
                <NavItem to="/system-admin" icon="settings" label="System control" onClick={closeSidebar} />
              )}
              <NavItem to="/users" icon="users" label="Users & Access" onClick={closeSidebar} />
              {isSuperAdmin && <NavItem to="/migration" icon="migration" label="Legacy Migration" onClick={closeSidebar} />}
            </SidebarGroup>
          )}
        </nav>

        {isAdmin && (
          <div className="sidebar-panel sidebar-settings">
            <NavItem to="/settings" icon="settings" label="Settings" onClick={closeSidebar} />
          </div>
        )}
        <SidebarProfile user={user} onLogout={() => { setLogoutError(''); setShowLogoutModal(true) }} />
      </aside>

      {/* Main content area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile topbar */}
        <header className="app-topbar lg:hidden flex items-center justify-between px-4 py-3 bg-white/80 backdrop-blur-md border-b border-slate-200/80 z-20">
          <div className="flex min-w-0 items-center gap-3">
            <button
              ref={menuButtonRef}
              onClick={() => setSidebarOpen(true)}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-600 focus-visible:ring-2 focus-visible:ring-blue-700"
              aria-label="Open menu"
              aria-controls="dashboard-sidebar"
              aria-expanded={sidebarOpen}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <img src={logoUrl || '/logo.png'} alt="Store Logo" className="h-7 w-auto max-w-[84px] object-contain flex-shrink-0" />
            <span className="h-7 w-px flex-shrink-0 bg-gradient-to-b from-transparent via-blue-200 to-transparent" />
            <span className="min-w-0 truncate text-sm font-bold tracking-tight" style={{ color: storeNameColor || '#1e40af' }} title={storeName || 'Store'}>
              {storeName || 'Store'}
            </span>
          </div>
        </header>

        {/* Page content */}
        <main onKeyDown={navigateSelect} className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>

      {/* Glassmorphic Logout Confirmation Modal */}
      <LogoutModal
        isOpen={showLogoutModal}
        error={logoutError}
        onClose={() => setShowLogoutModal(false)}
        onConfirm={handleConfirmLogout}
        isLoading={isLoggingOut}
      />
    </div>
  )
}
