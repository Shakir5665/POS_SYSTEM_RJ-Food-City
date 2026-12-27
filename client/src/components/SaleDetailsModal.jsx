import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { Modal } from './Modal'
import { Receipt } from './Receipt'
import { Button } from './Button'
import { Badge } from './Badge'
import { salesService } from '../services/sales'
import { useSettings } from '../hooks/useSettings'
import { formatCurrency } from '../utils/formatCurrency'
import { saleStatus, PAYMENT_METHOD_LABELS } from '../utils/saleStatus'
import { getReceiptDataModel } from '../utils/receiptModel'

export async function handleDownloadInvoicePdf(sale, format = 'a4') {
  try {
    toast.loading('Generating Invoice PDF...', { id: 'sale-pdf' })
    const res = await salesService.downloadPdf(sale.id, format)
    const blob = new Blob([res.data], { type: 'application/pdf' })
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Invoice-${sale.transaction_id || sale.id}.pdf`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    window.URL.revokeObjectURL(url)
    toast.success('Invoice downloaded successfully', { id: 'sale-pdf' })
  } catch {
    toast.error('Failed to download invoice PDF', { id: 'sale-pdf' })
  }
}

export function SaleDetailsModal({ ref }) {
  const settings = useSettings()
  const fmt = (v) => formatCurrency(v, settings.currency_symbol || 'LKR')
  const [detailsSale, setDetailsSale] = useState(null)
  const [receiptSale, setReceiptSale] = useState(null)
  const [loadingDetails, setLoadingDetails] = useState(false)
  const request = useRef(0)

  useLayoutEffect(() => () => { request.current++ }, [])

  function closeDetails() {
    request.current++
    setLoadingDetails(false)
    setDetailsSale(null)
  }

  useImperativeHandle(ref, () => ({
    async open(saleId, receiptOnly = false) {
      if (!saleId) return
      const current = ++request.current
      setReceiptSale(null)
      setDetailsSale(null)
      setLoadingDetails(!receiptOnly)
      try {
        const res = await salesService.get(saleId)
        if (current !== request.current) return
        const sale = res.data?.data
        if (!sale || sale.id !== saleId) throw new Error('Missing sale details')
        if (receiptOnly) setReceiptSale(sale)
        else setDetailsSale(sale)
      } catch {
        if (current === request.current) toast.error(receiptOnly ? 'Failed to load receipt' : 'Failed to load sale details')
      } finally {
        if (current === request.current) setLoadingDetails(false)
      }
    },
  }), [])

  return (
    <>
      <Modal
        isOpen={loadingDetails || !!detailsSale}
        onClose={closeDetails}
        title={`Sale Details: ${detailsSale?.transaction_id || ''}`}
        size="lg"
      >
        {loadingDetails ? (
          <div className="py-12 text-center text-sm text-gray-500">Loading invoice details…</div>
        ) : detailsSale && (() => {
          const receiptModel = getReceiptDataModel(detailsSale)
          const computedItems = receiptModel.items || []
          const receiptSummary = receiptModel.summary || {}
          const changeGiven = detailsSale.payment?.change_given ?? detailsSale.payments?.[0]?.change_given ?? detailsSale.change_amount ?? 0
          return (
            <div className="space-y-5 text-xs text-slate-700">
              {/* Header info bar */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-2xl border border-white/90 bg-gradient-to-br from-white/85 via-blue-50/55 to-indigo-50/45 p-3 shadow-[0_8px_22px_-18px_rgba(37,99,235,0.35),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md">
                <div>
                  <span className="text-slate-500">Transaction ID:</span>
                  <p className="font-mono font-bold text-slate-900">{detailsSale.transaction_id}</p>
                </div>
                <div>
                  <span className="text-slate-500">Sale Date:</span>
                  <p className="font-semibold text-slate-900">
                    {new Date(detailsSale.sale_date || detailsSale.created_at).toLocaleString()}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Customer:</span>
                  <p className="font-semibold text-slate-900">{detailsSale.customer?.name || 'Walk-in'}</p>
                  {detailsSale.customer?.phone && (
                    <p className="text-3xs text-slate-500">{detailsSale.customer.phone}</p>
                  )}
                </div>
                <div>
                  <span className="text-slate-500">Cashier:</span>
                  <p className="font-semibold text-slate-900">{detailsSale.user?.full_name || 'Staff'}</p>
                </div>
                <div>
                  <span className="text-slate-500">Payment Method:</span>
                  <p className="font-semibold text-slate-900">{PAYMENT_METHOD_LABELS[detailsSale.payment_method] || detailsSale.payment_method}</p>
                </div>
                <div>
                  <span className="text-slate-500">Payment Status:</span>
                  <div>
                    {detailsSale.is_cancelled ? (
                      <Badge variant="danger">CANCELLED</Badge>
                    ) : (
                      <Badge variant={saleStatus(detailsSale).variant}>{saleStatus(detailsSale).label}</Badge>
                    )}
                  </div>
                </div>
                {detailsSale.is_cancelled && (
                  <div>
                    <span className="text-slate-500">Cancellation Reason:</span>
                    <p className="text-danger-700 italic">{detailsSale.cancellation_reason || 'Cancelled'}</p>
                  </div>
                )}
              </div>

              {/* Order Items Table */}
              <div>
                <h3 className="font-semibold text-slate-800 text-sm mb-2">Order Items</h3>
                <div className="overflow-x-auto rounded-xl border border-white/90 bg-white/65 shadow-[0_6px_18px_-16px_rgba(15,23,42,0.35)] backdrop-blur-md">
                  <table className="min-w-full divide-y divide-slate-200/80 text-xs">
                    <thead className="bg-gradient-to-r from-slate-50/95 via-blue-50/75 to-indigo-50/65">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium text-gray-600">Product</th>
                        <th className="px-2 py-2 text-left font-medium text-gray-600 whitespace-nowrap">Qty</th>
                        <th className="px-2 py-2 text-right font-medium text-gray-600">සා.මිල</th>
                        
                        <th className="px-2 py-2 text-right font-medium text-gray-600">අපේ මිල</th>
                        <th className="px-3 py-2 text-right font-medium text-gray-600">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white/75">
                      {computedItems.map((rItem, idx) => {
                        const origItem = (detailsSale.items || [])[idx] || {}
                        const ret = parseFloat(origItem.returned_quantity || 0)
                        return (
                          <tr key={origItem.id || idx}>
                            <td className="px-3 py-2">
                              <p className="font-semibold text-slate-900">{rItem.name}</p>
                              <p className="text-2xs font-mono text-slate-400">{origItem.product?.sku || origItem.product_sku || ''}</p>
                              {ret > 0 && (
                                <span className="text-3xs text-amber-700 bg-amber-50 px-1 py-0.5 rounded border border-amber-200 font-medium">
                                  {ret} returned
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-left font-mono font-bold text-primary-800 whitespace-nowrap">{rItem.qty}{rItem.unitLabel}</td>
                            <td className="px-2 py-2 text-right font-mono text-slate-600">{rItem.unitMarketPrice}.00</td>
                            
                            <td className="px-2 py-2 text-right font-mono font-bold text-primary-800">{rItem.unitOurPrice}.00</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-slate-900">{rItem.lineTotal}.00</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Financial Summary & Payment Breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Payment transactions snapshot */}
                <div className="rounded-xl border border-white/90 bg-gradient-to-br from-white/80 via-slate-50/70 to-blue-50/45 p-3 shadow-[0_6px_18px_-16px_rgba(15,23,42,0.3),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md">
                  <h4 className="font-semibold text-slate-800 text-xs mb-2">Payment Records</h4>
                  {detailsSale.payments && detailsSale.payments.length > 0 ? (
                    <div className="space-y-1.5">
                      {detailsSale.payments.map((p) => (
                        <div
                          key={p.id}
                          className={`p-2 rounded border text-2xs flex justify-between items-center ${
                            p.is_void ? 'bg-rose-50/80 border-rose-200 text-rose-700' : 'bg-white/85 border-white/90 text-slate-800 shadow-sm'
                          }`}
                        >
                          <div>
                            <p className="font-semibold">
                              {PAYMENT_METHOD_LABELS[p.method || p.payment_method] || p.method || p.payment_method}
                              {p.reference && <span className="font-mono text-slate-500 font-normal ml-1">({p.reference})</span>}
                            </p>
                            <p className="text-slate-400">{new Date(p.created_at).toLocaleTimeString()}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono font-bold">{fmt(p.amount)}</p>
                            {p.is_void ? (
                              <Badge variant="danger">VOID</Badge>
                            ) : (
                              <span className="text-success-700 font-medium">COMPLETED</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-400 italic">No direct payment records found.</p>
                  )}
                </div>

                {/* Financial Totals */}
                <div className="rounded-xl border border-white/90 bg-gradient-to-br from-white/85 via-blue-50/55 to-indigo-50/50 p-3 space-y-2 shadow-[0_6px_18px_-16px_rgba(37,99,235,0.35),inset_0_1px_0_rgba(255,255,255,0.95)] backdrop-blur-md">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal:</span>
                    <span className="font-mono">{fmt(receiptSummary.marketSubtotal ?? (detailsSale.subtotal_amount || detailsSale.total_amount))}</span>
                  </div>
                  {((receiptSummary.totalDiscounts ?? 0) > 0 || parseFloat(detailsSale.discount_amount || 0) > 0) && (
                    <div className="flex justify-between text-success-700 font-medium">
                      <span>Total Discounts (වට්ටම්):</span>
                      <span className="font-mono">{fmt(receiptSummary.totalDiscounts ?? detailsSale.discount_amount)}</span>
                    </div>
                  )}
                  {parseFloat(detailsSale.tax_amount || 0) > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Tax:</span>
                      <span className="font-mono">+{fmt(detailsSale.tax_amount)}</span>
                    </div>
                  )}
                  {receiptSummary.additionalCharge > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Additional Charge:</span>
                      <span className="font-mono">{fmt(receiptSummary.additionalCharge)}</span>
                    </div>
                  )}
                  <div className="border-t border-slate-200 pt-1.5 flex justify-between font-bold text-slate-900 text-sm">
                    <span>Grand Total (එකතුව):</span>
                    <span className="font-mono">{fmt(detailsSale.total_amount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Amount Paid:</span>
                    <span className="font-mono font-semibold text-success-800">{fmt(detailsSale.amount_paid ?? detailsSale.total_amount)}</span>
                  </div>
                  {parseFloat(changeGiven || 0) > 0 && (
                    <div className="flex justify-between text-slate-500">
                      <span>Change Given:</span>
                      <span className="font-mono">{fmt(changeGiven)}</span>
                    </div>
                  )}
                  {parseFloat(detailsSale.balance_due || 0) > 0 && (
                    <div className="flex justify-between text-danger-700 font-semibold">
                      <span>Balance Due:</span>
                      <span className="font-mono">{fmt(detailsSale.balance_due)}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/80">
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleDownloadInvoicePdf(detailsSale, 'a4')}
                    className="flex items-center gap-1.5"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    Invoice PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setReceiptSale(detailsSale)}
                    className="flex items-center gap-1.5"
                  >
                    Thermal Receipt
                  </Button>
                </div>
                <Button variant="secondary" onClick={closeDetails}>
                  Close
                </Button>
              </div>
            </div>
          )
        })()}
      </Modal>
      <Modal isOpen={!!receiptSale} onClose={() => setReceiptSale(null)} title="Receipt" size="sm">
        <Receipt sale={receiptSale} onClose={() => setReceiptSale(null)} />
      </Modal>
    </>
  )
}
