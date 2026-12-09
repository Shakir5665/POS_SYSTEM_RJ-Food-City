const express = require('express')
const { body, param, query } = require('express-validator')
const multer = require('multer')
const path = require('path')
const fs = require('fs')
const productController = require('../controllers/productController')
const { authenticate, authorize } = require('../middleware/auth')
const validate = require('../middleware/validate')
const { isValidCategory, isValidUnitForCategory, getBaseUnit, getDefaultPricingUnit } = require('../utils/uom')

const router = express.Router()

// Multer config for product image uploads
const uploadDir = path.join(__dirname, '..', '..', 'uploads', 'products')
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true })

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname)
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`)
  },
})
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp']
    const ext = path.extname(file.originalname).toLowerCase()
    if (allowed.includes(ext)) cb(null, true)
    else cb(new Error('Only image files are allowed'))
  },
})

const productValidation = [
  body('name').notEmpty().trim().withMessage('Name is required'),
  body('sku').notEmpty().trim().withMessage('SKU is required'),
  body('category_id').optional({ nullable: true }).isString().trim().notEmpty().withMessage('Valid category ID is required'),
  body('brand_id').optional({ nullable: true, checkFalsy: true }).isString().trim(),
  body('variation_id').optional({ nullable: true, checkFalsy: true }).isString().trim(),
  body('variation_value').optional({ nullable: true, checkFalsy: true }).isString().trim(),
  body('unit_category').optional().isIn(['COUNT', 'WEIGHT', 'VOLUME', 'LENGTH']).withMessage('Unit category must be COUNT, WEIGHT, VOLUME, or LENGTH'),
  body('base_unit').optional().isString().trim(),
  body('pricing_unit').optional().isString().trim(),
  body('price').optional().isFloat({ min: 0.01 }).withMessage('Price must be greater than 0'),
  body('usual_price').optional().isFloat({ min: 0.01 }).withMessage('Market price must be greater than 0'),
  body('our_price').optional().isFloat({ min: 0 }).withMessage('Our price must be >= 0')
    .custom((val, { req }) => {
      const usual = req.body.usual_price !== undefined ? parseFloat(req.body.usual_price) : (req.body.price !== undefined ? parseFloat(req.body.price) : undefined)
      if (usual !== undefined && parseFloat(val) > usual) {
        throw new Error('Our price cannot exceed market price')
      }
      if (req.body.cost_price !== undefined && req.body.cost_price !== null && req.body.cost_price !== '') {
        const cp = parseFloat(req.body.cost_price)
        if (!isNaN(cp) && parseFloat(val) < cp) {
          throw new Error('Our price cannot be lower than cost price')
        }
      }
      return true
    }),
  body().custom((val, { req }) => {
    if (req.body.usual_price === undefined && req.body.price === undefined) {
      throw new Error('Price or usual price is required')
    }
    return true
  }),
  body('cost_price').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Cost price must be >= 0'),
  body('wholesale_price').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Wholesale price must be >= 0'),
  body('quantity').optional().isFloat({ min: 0 }).withMessage('Quantity must be >= 0')
    .custom((val, { req }) => {
      const cat = req.body.unit_category || 'COUNT'
      if (cat === 'COUNT' && !Number.isInteger(Number(val))) {
        throw new Error('Quantity must be an integer for count products')
      }
      return true
    }),
  body('low_stock_threshold').optional().isFloat({ min: 0 }).withMessage('Threshold must be >= 0')
    .custom((val, { req }) => {
      const cat = req.body.unit_category || 'COUNT'
      if (cat === 'COUNT' && !Number.isInteger(Number(val))) {
        throw new Error('Threshold must be an integer for count products')
      }
      return true
    }),
]

const categoryValidation = [
  body('name').notEmpty().trim().withMessage('Category name is required'),
]

// All routes require authentication
router.use(authenticate)

// Category routes — must be before /:id to avoid being shadowed
router.get(
  '/categories',
  [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be >= 1'),
    query('per_page').optional().isInt({ min: 1, max: 100 }).withMessage('Per page must be 1-100'),
    query('search').optional().isString().trim(),
  ],
  validate,
  productController.listCategories
)
router.post('/categories', authorize(['ADMIN', 'MANAGER']), categoryValidation, validate, productController.createCategory)
router.put('/categories/:id', authorize(['ADMIN', 'MANAGER']), param('id').isString().trim().notEmpty().withMessage('Invalid category ID'), categoryValidation, validate, productController.updateCategory)
router.delete('/categories/:id', authorize(['ADMIN', 'MANAGER']), param('id').isString().trim().notEmpty().withMessage('Invalid category ID'), validate, productController.deleteCategory)

// Product routes
router.get('/', listProductsValidation(), validate, productController.listProducts)
router.get('/barcode/:code', productController.getProductByBarcode)
router.get('/pos-exact', [
  query('code').isString().trim().notEmpty().isLength({ max: 200 }),
  query('category_id').optional().isString().trim().isLength({ max: 100 }),
  query('field').optional().isIn(['barcode', 'sku']),
], validate, productController.getPosExactProduct)
router.post('/pos-bulk', [
  body('ids').isArray({ min: 1, max: 200 }).withMessage('Product IDs array (1-200) is required'),
  body('ids.*').isString().trim().notEmpty().withMessage('Each product ID must be a non-empty string'),
], validate, productController.getPosProductsBulk)
router.get('/pos-sync', [
  query('since').isISO8601().withMessage('Valid ISO8601 timestamp is required'),
  query('after_id').optional().isString().trim().isLength({ min: 1, max: 100 }),
  query('limit').optional().isInt({ min: 1, max: 500 }).toInt(),
], validate, productController.syncPosProducts)
router.get('/pos-search', [
  query('search').optional().isString().trim().isLength({ max: 200 }),
  query('category_id').optional().isString().trim().isLength({ max: 100 }),
  query('offset').optional().isInt({ min: 0, max: 1000000 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
], validate, async (req, res, next) => {
  try {
    const data = await require('../services/productSearch').searchPosProducts(req.query.search || '', {
      category_id: req.query.category_id || null,
      offset: req.query.offset || 0,
      limit: req.query.limit || 100,
    })
    res.json({ success: true, data })
  } catch (error) { next(error) }
})
router.get('/:id', param('id').isString().trim().notEmpty().withMessage('Invalid product ID'), validate, productController.getProduct)
router.post('/', authorize(['ADMIN', 'MANAGER']), upload.single('image'), productValidation, validate, productController.createProduct)
router.put('/:id', authorize(['ADMIN', 'MANAGER']), upload.single('image'), updateProductValidation(), validate, productController.updateProduct)
router.delete('/:id', authorize(['ADMIN']), param('id').isString().trim().notEmpty().withMessage('Invalid product ID'), validate, productController.deleteProduct)

function listProductsValidation() {
  return [
    query('page').optional().isInt({ min: 1 }).withMessage('Page must be >= 1'),
    query('per_page').optional().isInt({ min: 1, max: 500 }).withMessage('Per page must be 1-500'),
    query('search').optional().isString().trim(),
    query('category_id').optional().isString().trim(),
    query('brand_id').optional().isString().trim(),
  ]
}

function updateProductValidation() {
  return [
    param('id').isString().trim().notEmpty().withMessage('Invalid product ID'),
    body('category_id').optional({ nullable: true }).isString().trim().notEmpty().withMessage('Valid category ID is required'),
    body('brand_id').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('variation_id').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('variation_value').optional({ nullable: true, checkFalsy: true }).isString().trim(),
    body('unit_category').optional().isIn(['COUNT', 'WEIGHT', 'VOLUME', 'LENGTH']).withMessage('Unit category must be COUNT, WEIGHT, VOLUME, or LENGTH'),
    body('base_unit').optional().isString().trim(),
    body('pricing_unit').optional().isString().trim(),
    body('price').optional().isFloat({ min: 0.01 }).withMessage('Price must be > 0'),
    body('usual_price').optional().isFloat({ min: 0.01 }).withMessage('Market price must be > 0'),
    body('our_price').optional().isFloat({ min: 0 }).withMessage('Our price must be >= 0')
      .custom((val, { req }) => {
        if (req.body.usual_price !== undefined && parseFloat(val) > parseFloat(req.body.usual_price)) {
          throw new Error('Our price cannot exceed market price')
        }
        if (req.body.cost_price !== undefined && req.body.cost_price !== null && req.body.cost_price !== '') {
          const cp = parseFloat(req.body.cost_price)
          if (!isNaN(cp) && parseFloat(val) < cp) {
            throw new Error('Our price cannot be lower than cost price')
          }
        }
        return true
      }),
    body('cost_price').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Cost price must be >= 0'),
    body('quantity').optional().isFloat({ min: 0 }).withMessage('Quantity must be >= 0'),
    body('low_stock_threshold').optional().isFloat({ min: 0 }).withMessage('Threshold must be >= 0'),
  ]
}

module.exports = router
