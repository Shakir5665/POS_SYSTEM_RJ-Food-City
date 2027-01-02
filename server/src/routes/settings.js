const express = require('express')
const multer = require('multer')
const { body } = require('express-validator')
const { authenticate, authorize } = require('../middleware/auth')
const settingsController = require('../controllers/settingsController')
const validate = require('../middleware/validate')
const { AppError } = require('../utils/errors')

const router = express.Router()

// Multer memory storage for logo uploads up to 10MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml', 'image/gif']
    if (allowed.includes(file.mimetype)) {
      cb(null, true)
    } else {
      cb(new Error('Only image files (JPEG, PNG, WebP, SVG, GIF) under 10MB are allowed'))
    }
  },
})

const productImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) return cb(null, true)
    cb(new AppError('Choose a JPEG, PNG, or WebP image.', 400, 'INVALID_IMAGE'))
  },
}).single('image')

router.use(authenticate)

router.get('/', settingsController.getSettings)
router.put('/', authorize(['ADMIN']),
  body('store_name_color').optional().matches(/^#[\da-f]{6}$/i).withMessage('Store name color must be a six-digit hex color'),
  body('card_payment_fee_percent').optional().isFloat({ min: 0, max: 100 }).withMessage('Card payment fee must be between 0 and 100'),
  validate,
  settingsController.updateSettings,
)
router.post('/logo', authorize(['ADMIN']), upload.single('logo'), settingsController.uploadLogo)
router.delete('/logo', authorize(['ADMIN']), settingsController.removeLogo)
router.post('/unified-product-image', authorize(['ADMIN']), (req, res, next) => {
  productImageUpload(req, res, (err) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      return next(new AppError('Image must be 10 MB or smaller.', 413, 'FILE_TOO_LARGE'))
    }
    next(err)
  })
}, settingsController.uploadUnifiedProductImage)

module.exports = router
