const express = require('express')
const { body, param, query } = require('express-validator')
const salesController = require('../controllers/salesController')
const salesReturnController = require('../controllers/salesReturnController')
const { authenticate, authorize } = require('../middleware/auth')
const validate = require('../middleware/validate')

const router = express.Router()

router.use(authenticate)

const salesReturnValidation = [
  body('sale_id').isString().trim().notEmpty().withMessage('Valid sale ID required'),
  body('reason').isString().trim().notEmpty().withMessage('Return reason is required'),
  body('refund_method').optional().isIn(['CASH', 'MOBILE_MONEY', 'CARD', 'CREDIT']).withMessage('Invalid refund method'),
  body('items').isArray({ min: 1 }).withMessage('At least one item is required'),
  body('items.*.sale_item_id').isString().trim().notEmpty().withMessage('Valid sale item ID required'),
  body('items.*.quantity').isFloat({ gt: 0 }).withMessage('Returned quantity must be > 0'),
  body('items.*.restock').optional().isBoolean(),
  body('items.*.disposition').optional().isString().trim(),
  body('notes').optional({ nullable: true }).isString().trim(),
  body('idempotency_key').optional({ nullable: true }).isString().trim(),
]

const saleValidation = [
  body('idempotency_key').optional({ nullable: true }).isUUID().withMessage('Checkout idempotency key must be a UUID'),
  body('items').isArray({ min: 1 }).withMessage('At least one item is required'),
  body('items.*.product_id').isString().trim().notEmpty().withMessage('Each item must have a valid product ID'),
  body('items.*.quantity').isFloat({ gt: 0 }).withMessage('Each item quantity must be > 0'),
  body('items.*.unit').optional().isString().trim(),
  body('items.*.predefined_discount_applied').optional().isBoolean().withMessage('Predefined discount applied must be boolean'),
  body('items.*.our_price').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Our price must be >= 0'),
  body('items.*.discount').optional().isFloat({ min: 0 }).withMessage('Item discount must be >= 0'),
  body('payment_method')
    .isIn(['CASH', 'MOBILE_MONEY', 'CARD', 'CREDIT'])
    .withMessage('Payment method must be CASH, MOBILE_MONEY, CARD, or CREDIT'),
  body('amount_paid').optional().isFloat({ min: 0 }).withMessage('Amount paid must be >= 0'),
  body('discount_amount').optional().isFloat({ min: 0 }).withMessage('Discount must be >= 0'),
  body('additional_charge').optional().isFloat({ min: 0, max: 99999999.99, decimal_digits: '0,2' }).withMessage('Additional charge must be a non-negative amount with up to two decimal places'),
  body('customer_id').optional({ nullable: true }).isString().trim().notEmpty().withMessage('Customer ID must be a valid ID'),
  body('sale_date').optional({ nullable: true }).isISO8601().withMessage('Sale date must be a valid ISO 8601 date').custom((val, { req }) => {
    if (val && req.user && !['ADMIN', 'SUPERADMIN'].includes(req.user.role)) {
      throw new Error('Backdating sales transactions requires ADMIN authorization')
    }
    return true
  }),
  body('is_legacy_import').custom((val) => {
    if (val !== undefined) {
      throw new Error('Client-supplied is_legacy_import flag is not allowed on live sales')
    }
    return true
  }),
]

// Sales Returns endpoints (must be before /:id)
router.get('/returns', authorize(['ADMIN', 'MANAGER']), salesReturnController.list)
router.get('/returns/:id', authorize(['ADMIN', 'MANAGER']), param('id').isString().trim().notEmpty().withMessage('Invalid return ID'), validate, salesReturnController.get)
router.get('/returns/:id/pdf', authorize(['ADMIN', 'MANAGER', 'CASHIER']), param('id').isString().trim().notEmpty().withMessage('Invalid return ID'), validate, salesReturnController.downloadCreditNotePdf)
router.post('/returns', authorize(['ADMIN', 'MANAGER']), salesReturnValidation, validate, salesReturnController.create)
router.delete(
  '/returns/:id',
  authorize(['ADMIN']),
  param('id').isString().trim().notEmpty().withMessage('Invalid return ID'),
  validate,
  salesReturnController.deleteReturn
)

router.post('/', saleValidation, validate, salesController.createSale)
router.get('/',
  query('payment_method').optional().isString().isIn(['CASH', 'CREDIT', 'CARD', 'MOBILE_MONEY']).withMessage('Invalid payment method'),
  validate,
  salesController.listSales
)
router.get('/:id/eligibility', authorize(['ADMIN', 'MANAGER']), param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'), validate, salesReturnController.getEligibility)
router.get('/:id', param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'), validate, salesController.getSale)
router.get('/:id/receipt', param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'), validate, salesController.getReceipt)
router.get('/:id/pdf', param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'), validate, salesController.downloadInvoicePdf)
router.get('/:id/payments', param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'), validate, salesController.getPayments)
router.post(
  '/:id/payments/:paymentId/void',
  authorize(['ADMIN']),
  param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'),
  param('paymentId').isString().trim().notEmpty().withMessage('Invalid payment ID'),
  body('reason').notEmpty().trim().withMessage('Reversal reason is required'),
  validate,
  salesController.voidPayment
)
router.put(
  '/:id',
  authorize(['ADMIN', 'MANAGER']),
  param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'),
  body('additional_charge').optional().isFloat({ min: 0, max: 99999999.99, decimal_digits: '0,2' }).withMessage('Additional charge must be a non-negative amount with up to two decimal places'),
  validate,
  salesController.updateSale
)
router.delete(
  '/:id',
  authorize(['ADMIN']),
  param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'),
  validate,
  salesController.deleteSale
)
router.post(
  '/:id/refund',
  authorize(['ADMIN', 'MANAGER']),
  param('id').isString().trim().notEmpty().withMessage('Invalid sale ID'),
  validate,
  salesController.processRefund
)

module.exports = router
