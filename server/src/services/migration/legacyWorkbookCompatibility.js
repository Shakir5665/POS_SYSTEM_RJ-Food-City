'use strict';

const locationAttributedModels = new Set([
  'Sale', 'Purchase', 'SalesReturn', 'PurchaseReturn', 'StockAdjustment', 'Expense',
]);
const retiredSheetNames = new Set([
  'warehouse', 'warehouses', 'warehouseallocation', 'warehouseallocations', 'warehousestock',
  'warehousestocks', 'warehousestockallocation', 'warehousestockallocations', 'branch',
  'branches', 'branchstock', 'branchstocks', 'transfer', 'transfers', 'stocktransfer', 'stocktransfers',
  'stocktransferitem', 'stocktransferitems', 'stockexchange', 'stockexchanges',
]);
function normalize(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isLegacyLocationColumn(header) {
  return normalize(header) === 'warehouseid';
}

function getIgnoredLegacyColumns(modelName, headers) {
  return locationAttributedModels.has(modelName) ? headers.filter(isLegacyLocationColumn) : [];
}

function assertSupportedWorksheet(sheetName, overrideTable, headers) {
  const columns = new Set(headers.map(normalize));
  const isTransfer = columns.has('transfernumber') || columns.has('transferid')
    || (columns.has('sourcewarehouseid') && columns.has('destinationwarehouseid'));
  const isAllocation = columns.has('warehouseid') && columns.has('productid') && columns.has('quantity');
  const isWarehouse = columns.has('warehousecode') && columns.has('warehousename');
  if (retiredSheetNames.has(normalize(sheetName)) || retiredSheetNames.has(normalize(overrideTable))
    || isTransfer || isAllocation || isWarehouse) {
    const error = new Error('This worksheet contains retired warehouse or stock transfer data. Upload a workbook containing a supported business worksheet.');
    error.code = 'RETIRED_WORKSHEET';
    throw error;
  }
}

module.exports = { assertSupportedWorksheet, getIgnoredLegacyColumns, isLegacyLocationColumn };
