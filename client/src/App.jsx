import { Component, Suspense, lazy, useEffect, useState } from 'react'
import { Routes, Route, Navigate, Link } from 'react-router-dom'
import { useAuth } from './hooks/useAuth'
import AppSplashScreen from './components/loading/AppSplashScreen'
import SystemLockedPage from './pages/SystemLockedPage'
import LoginPage from './pages/LoginPage'
import POSPage from './pages/POSPage'

const ProductsPage = lazy(() => import('./pages/ProductsPage'))
const ProductFormPage = lazy(() => import('./pages/ProductFormPage'))
const ProductCategoriesPage = lazy(() => import('./pages/ProductCategoriesPage'))
const VariationsPage = lazy(() => import('./pages/VariationsPage'))
const BrandsPage = lazy(() => import('./pages/BrandsPage'))
const InventoryPage = lazy(() => import('./pages/InventoryPage'))
const CustomersPage = lazy(() => import('./pages/CustomersPage'))
const CustomerDetailPage = lazy(() => import('./pages/CustomerDetailPage'))
const SuppliersPage = lazy(() => import('./pages/SuppliersPage'))
const PurchasesPage = lazy(() => import('./pages/PurchasesPage'))
const SalesPage = lazy(() => import('./pages/SalesPage'))
const SalesReturnsPage = lazy(() => import('./pages/SalesReturnsPage'))
const CreateSaleReturnPage = lazy(() => import('./pages/CreateSaleReturnPage'))
const FinancePage = lazy(() => import('./pages/FinancePage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const ReportsPage = lazy(() => import('./pages/ReportsPage'))
const UsersPage = lazy(() => import('./pages/UsersPage'))
const SettingsPage = lazy(() => import('./pages/SettingsPage'))
const MigrationPage = lazy(() => import('./pages/MigrationPage'))
const SystemAdminPage = lazy(() => import('./pages/SystemAdminPage'))

function isChunkLoadError(error) {
  if (!error) return false
  if (error.name === 'ChunkLoadError') return true
  const message = String(error.message || '')
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .* failed|Loading CSS chunk .* failed|error loading dynamically imported module/i.test(message)
}

class RouteLoadBoundary extends Component {
  state = { hasError: false, isChunkError: false }

  static getDerivedStateFromError(error) {
    return { hasError: true, isChunkError: isChunkLoadError(error) }
  }

  componentDidCatch(error, errorInfo) {
    if (isChunkLoadError(error)) {
      console.error('Page chunk failed to load:', error)
    } else {
      console.error('Page render error:', error, errorInfo)
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.state.isChunkError) {
        return (
          <main className="mx-auto mt-12 max-w-lg rounded-xl border border-amber-200 bg-amber-50 p-5 text-slate-800" role="alert">
            <h1 className="font-bold">This page couldn’t be loaded.</h1>
            <p className="my-2 text-sm">Refresh the page to try loading it again.</p>
            <button type="button" className="text-sm font-semibold text-blue-700 underline" onClick={() => window.location.reload()}>
              Refresh page
            </button>
          </main>
        )
      }
      return (
        <main className="mx-auto mt-12 max-w-lg rounded-xl border border-rose-200 bg-rose-50 p-5 text-slate-800" role="alert">
          <h1 className="font-bold">Something went wrong on this page.</h1>
          <p className="my-2 text-sm">Try refreshing the page. If the problem continues, contact support.</p>
          <div className="flex items-center gap-4">
            <button type="button" className="text-sm font-semibold text-blue-700 underline" onClick={() => window.location.reload()}>
              Refresh page
            </button>
            <button
              type="button"
              className="text-sm font-semibold text-slate-700 underline"
              onClick={() => this.setState({ hasError: false, isChunkError: false })}
            >
              Try again
            </button>
          </div>
        </main>
      )
    }
    return this.props.children
  }
}

function ProtectedRoute({ children, roles }) {
  const { isAuthenticated, isLoading, initializationError, user } = useAuth()

  if (isLoading || initializationError) return null
  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (roles && user.role !== 'SUPERADMIN' && !roles.includes(user.role)) return (
    <main className="mx-auto mt-16 max-w-md rounded-xl bg-white p-6">
      <h1 className="font-bold">This page is for other staff roles</h1>
      <p className="my-3">Ask your store admin if you need access.</p>
      <Link className="text-blue-700 underline" to="/pos">Back to the till</Link>
    </main>
  )

  return children
}

function PublicRoute({ children }) {
  const { isAuthenticated, isLoading, initializationError, user } = useAuth()

  if (isLoading || initializationError) return null
  if (isAuthenticated) {
    const destination = user.role === 'SUPERADMIN'
      ? '/system-admin'
      : (['ADMIN', 'MANAGER'].includes(user.role) ? '/dashboard' : '/pos')
    return <Navigate to={destination} replace />
  }

  return children
}

export default function App() {
  const {
    isLoading,
    initializationError,
    initializationAttempt,
    retryInitialization,
    systemLocked,
    systemLockMessage,
  } = useAuth()
  const [slowAttempt, setSlowAttempt] = useState(null)
  const [fadeCompleteAttempt, setFadeCompleteAttempt] = useState(null)

  const isSlow = isLoading && !initializationError && slowAttempt === initializationAttempt
  const isSplashExiting = !isLoading && !initializationError && fadeCompleteAttempt !== initializationAttempt
  const splashVisible = isLoading || initializationError || isSplashExiting

  useEffect(() => {
    window.__nextillBootHandoff?.()
  }, [])

  useEffect(() => {
    if (!isLoading || initializationError) {
      return undefined
    }
    const timer = window.setTimeout(() => setSlowAttempt(initializationAttempt), 8000)
    return () => window.clearTimeout(timer)
  }, [isLoading, initializationError, initializationAttempt])

  useEffect(() => {
    if (isLoading || initializationError) return undefined
    const timer = window.setTimeout(() => setFadeCompleteAttempt(initializationAttempt), 260)
    return () => window.clearTimeout(timer)
  }, [isLoading, initializationError, initializationAttempt])

  if (systemLocked) return <SystemLockedPage onRetry={retryInitialization} message={systemLockMessage} />

  return (
    <>
    <RouteLoadBoundary>
    <Suspense fallback={(
      <main className="flex min-h-[40vh] items-center justify-center text-sm font-medium text-slate-500" role="status" aria-live="polite">
        Loading page…
      </main>
    )}>
    <Routes>
      {/* Public */}
      <Route
        path="/login"
        element={
          <PublicRoute>
            <LoginPage />
          </PublicRoute>
        }
      />
      <Route
        path="/register"
        element={<Navigate to="/login" replace />}
      />

      {/* Cashier + above */}
      <Route
        path="/pos"
        element={
          <ProtectedRoute roles={['CASHIER', 'MANAGER', 'ADMIN']}>
            <POSPage />
          </ProtectedRoute>
        }
      />

      {/* Products Module Routes (both /app/... and legacy paths) */}
      <Route
        path="/app/products"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/products"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/products/new"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/products/new"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/products/:id/edit"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/products/:id/edit"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductFormPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/product-categories"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductCategoriesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/product-categories"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ProductCategoriesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/variations"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <VariationsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/variations"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <VariationsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/brands"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <BrandsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/brands"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <BrandsPage />
          </ProtectedRoute>
        }
      />

      {/* Sales Module Routes (both /app/... and legacy paths) */}
      <Route
        path="/app/sales"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <SalesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/sales"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <SalesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/sale-return"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <SalesReturnsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/sale-return"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <SalesReturnsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/app/sale-return/create"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <CreateSaleReturnPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/sale-return/create"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <CreateSaleReturnPage />
          </ProtectedRoute>
        }
      />

      {/* Other Manager + above routes */}
      <Route
        path="/inventory"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <InventoryPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/customers"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <CustomersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/customers/:id"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <CustomerDetailPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/suppliers"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <SuppliersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/purchases"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <PurchasesPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/finance"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN', 'CASHIER']}>
            <FinancePage />
          </ProtectedRoute>
        }
      />

      {/* Manager + Admin */}
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <DashboardPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/reports"
        element={
          <ProtectedRoute roles={['MANAGER', 'ADMIN']}>
            <ReportsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/users"
        element={
        <ProtectedRoute roles={['ADMIN', 'SUPERADMIN']}>
            <UsersPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/settings"
        element={
          <ProtectedRoute roles={['ADMIN']}>
            <SettingsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/migration"
        element={
          <ProtectedRoute roles={['SUPERADMIN']}>
            <MigrationPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/system-admin"
        element={
          <ProtectedRoute roles={['SUPERADMIN']}>
            <SystemAdminPage />
          </ProtectedRoute>
        }
      />

      {/* Redirects */}
      <Route path="/" element={<Navigate to="/pos" replace />} />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
    </Suspense>
    </RouteLoadBoundary>
    {splashVisible && (
      <AppSplashScreen
        isSlow={isSlow}
        hasError={initializationError}
        isExiting={isSplashExiting}
        onRetry={retryInitialization}
      />
    )}
    </>
  )
}
