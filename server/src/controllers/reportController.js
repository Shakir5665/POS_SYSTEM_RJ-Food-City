const reportService = require('../services/reportService')

async function getSalesSummary(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getSalesSummary({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getSalesByDay(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getSalesByDay({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getTopProducts(req, res, next) {
  try {
    const { start_date, end_date, limit = 10, by = 'revenue', is_legacy_import } = req.query
    const data = await reportService.getTopProducts({ start_date, end_date, limit: parseInt(limit), by, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getCategoryPerformance(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getCategoryPerformance({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getCashierPerformance(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getCashierPerformance({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getInventoryStatus(_req, res, next) {
  try {
    const data = await reportService.getInventoryStatus()
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getProfitReport(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getProfitReport({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getFinancialStatement(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getFinancialStatement({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getPurchasesSummary(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import } = req.query
    const data = await reportService.getPurchasesSummary({ start_date, end_date, is_legacy_import })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getSalesReturnsReport(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import, page, per_page, export_all } = req.query
    const data = await reportService.getSalesReturnsReport({ start_date, end_date, is_legacy_import, page, per_page, export_all })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getPurchaseReturnsReport(req, res, next) {
  try {
    const { start_date, end_date, is_legacy_import, page, per_page, export_all } = req.query
    const data = await reportService.getPurchaseReturnsReport({ start_date, end_date, is_legacy_import, page, per_page, export_all })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

async function getDashboardSummary(req, res, next) {
  try {
    const allowedSections = new Set(['summary', 'charts', 'inventory'])
    const sections = req.query.sections
      ? String(req.query.sections).split(',').map((section) => section.trim()).filter((section) => allowedSections.has(section))
      : ['summary', 'charts', 'inventory']
    const data = await reportService.getDashboardOverview({
      sections,
      start_date: req.query.start_date,
      end_date: req.query.end_date,
    })
    res.json({ success: true, data })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  getSalesSummary,
  getPurchasesSummary,
  getSalesReturnsReport,
  getPurchaseReturnsReport,
  getSalesByDay,
  getTopProducts,
  getCategoryPerformance,
  getCashierPerformance,
  getInventoryStatus,
  getProfitReport,
  getFinancialStatement,
  getDashboardSummary,
}
