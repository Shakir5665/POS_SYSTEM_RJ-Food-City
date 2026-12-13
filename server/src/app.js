require('dotenv').config()
const express = require('express')
const cors = require('cors')
const helmet = require('helmet')
const cookieParser = require('cookie-parser')
const morgan = require('morgan')
const path = require('path')
const fs = require('fs')

const { logger, morganStream } = require('./middleware/logger')
const compressionMiddleware = require('./middleware/compression')
const errorHandler = require('./middleware/errorHandler')
const { authenticate } = require('./middleware/auth')
const salesController = require('./controllers/salesController')
const salesReturnController = require('./controllers/salesReturnController')
const authRoutes = require('./routes/auth')
const productRoutes = require('./routes/products')
const inventoryRoutes = require('./routes/inventory')
const salesRoutes = require('./routes/sales')
const customerRoutes = require('./routes/customers')
const reportRoutes = require('./routes/reports')
const userRoutes = require('./routes/users')
const settingsRoutes = require('./routes/settings')
const paymentRoutes = require('./routes/payments')
const supplierRoutes = require('./routes/suppliers')
const purchaseRoutes = require('./routes/purchases')
const financeRoutes = require('./routes/finance')
const migrationRoutes = require('./routes/migration')
const brandRoutes = require('./routes/brands')
const variationRoutes = require('./routes/variations')
const systemAdminRoutes = require('./routes/systemAdmin')

const app = express()

// Allow Cloudinary images, local image previews in Settings, and single-fetch blob audio in POS.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
      'media-src': ["'self'", 'blob:'],
    },
  },
}))

// CORS — allow frontend origin with credentials (for cookies)
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    credentials: true,
  })
)

// Request parsing. JSON bodies are small (product images are multipart, via
// multer), so keep the default limit low. Migration routes support large JSON payloads
// (up to 150mb) for validating and importing workbooks with large datasets.
const PAYSTACK_WEBHOOK_PATH = '/api/payments/paystack/webhook'
const defaultJsonParser = express.json({
  limit: '100kb',
  verify: (req, _res, buf) => {
    if (req.originalUrl.split('?')[0] === PAYSTACK_WEBHOOK_PATH) req.rawBody = buf.toString()
  },
})
const migrationJsonParser = express.json({
  limit: '150mb',
})

app.use((req, res, next) => {
  if (req.originalUrl.startsWith('/api/migration')) {
    return migrationJsonParser(req, res, next)
  }
  return defaultJsonParser(req, res, next)
})
app.use(express.urlencoded({ extended: true, limit: '150mb' }))
app.use(cookieParser())

// HTTP request logging and built-in gzip/brotli response compression
app.use(morgan('combined', { stream: morganStream }))
app.use(compressionMiddleware)

// Static files for uploaded product images (unique/uploaded filenames safe for 24h cache)
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), {
  maxAge: '1d',
  setHeaders(res) {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
  },
}))

// Health & Readiness Checks
app.get(['/health', '/api/health'], (req, res) => {
  res.status(200).json({
    success: true,
    data: { status: 'ok', timestamp: new Date().toISOString() },
    message: 'Server is running',
  })
})

app.get(['/health/ready', '/api/health/ready'], async (req, res) => {
  try {
    const prisma = require('./utils/prismaClient')
    await prisma.$queryRaw`SELECT 1`
    res.status(200).json({
      success: true,
      data: { status: 'ready', database: 'connected', timestamp: new Date().toISOString() },
      message: 'Server and database ready',
    })
  } catch (err) {
    res.status(503).json({
      success: false,
      data: { status: 'unhealthy', database: 'disconnected', error: err.message },
      message: 'Database connection failed',
    })
  }
})

// START temporary API latency simulation (after health checks and CORS)
if (process.env.API_DELAY_ENABLED === 'true') {
  const local = ['development', 'local'].includes(process.env.NODE_ENV)
  const isolatedStaging = process.env.NODE_ENV === 'isolated-staging'
  const requestedMs = Number(process.env.API_DELAY_MS)

  if ((local || isolatedStaging) && Number.isInteger(requestedMs) && requestedMs > 0) {
    const delayMs = Math.min(requestedMs, 10000)
    app.use('/api', (req, _res, next) => {
      if (req.method === 'OPTIONS') return next()
      if (local && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
        return next()
      }
      setTimeout(next, delayMs)
    })
  }
}
// END temporary API latency simulation

// API Routes (never cache authenticated/dynamic API payloads in shared or browser caches)
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
})
app.use('/api/auth', authRoutes)
app.use('/api/system-admin', systemAdminRoutes)
app.use('/api/products', productRoutes)
app.use('/api/inventory', inventoryRoutes)
app.use('/api/sales', salesRoutes)
app.use('/api/customers', customerRoutes)
app.use('/api/reports', reportRoutes)
app.use('/api/users', userRoutes)
app.use('/api/settings', settingsRoutes)
app.use('/api/payments', paymentRoutes)
app.use('/api/suppliers', supplierRoutes)
app.use('/api/purchases', purchaseRoutes)
app.use('/api/finance', financeRoutes)
app.use('/api/migration', migrationRoutes)
app.use('/api/brands', brandRoutes)
app.use('/api/variations', variationRoutes)

// Direct PDF download compatibility routes
app.get('/api/sale-pdf-download/:id', authenticate, salesController.downloadInvoicePdf)
app.get('/api/sale-return-pdf-download/:id', authenticate, salesReturnController.downloadCreditNotePdf)

// Serve frontend SPA in production when client/dist exists
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist')
if (fs.existsSync(clientDist)) {
  const hashedAssetPattern = /[\\/]assets[\\/]/
  app.use(express.static(clientDist, {
    setHeaders(res, filePath) {
      if (hashedAssetPattern.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      } else if (path.basename(filePath) === 'index.html') {
        res.setHeader('Cache-Control', 'no-cache')
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800')
      }
    },
  }))
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next()
    }
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(path.join(clientDist, 'index.html'))
  })
}

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found`,
    },
  })
})

// Global error handler (must be last)
app.use(errorHandler)

// Start server only when run directly (not when imported in tests)
if (require.main === module) {
  const PORT = process.env.PORT || 3001
  app.listen(PORT, () => {
    logger.info(`Server running on port ${PORT} in ${process.env.NODE_ENV || 'development'} mode`)
    const { retryProductImageCleanup } = require('./services/productImageService')
    retryProductImageCleanup()
  })
}

module.exports = app
