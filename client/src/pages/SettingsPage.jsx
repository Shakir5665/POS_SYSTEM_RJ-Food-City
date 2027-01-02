import { fieldErrors, staffMessage } from '../utils/staffMessage'
import { useState, useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import { DashboardLayout } from '../layouts/DashboardLayout'
import { RefreshPageButton } from '../components/RefreshPageButton'
import { Button } from '../components/Button'
import { Input } from '../components/Input'
import { settingsService } from '../services/settings'
import { useSettings } from '../hooks/useSettings'

function SkeletonField() {
  return (
    <div className="animate-pulse space-y-2">
      <div className="h-3 bg-slate-200/70 rounded-md w-1/4" />
      <div className="h-10 bg-slate-200/50 rounded-xl" />
    </div>
  )
}

const getFields = (symbol = 'LKR') => [
  { key: 'store_name', label: 'Store Name', type: 'text', placeholder: 'My POS Store' },
  { key: 'store_address', label: 'Store Address', type: 'text', placeholder: '123 Main St, Colombo' },
  { key: 'store_phone', label: 'Store Phone', type: 'text', placeholder: '0XX-XXX-XXXX' },
  { key: 'currency_symbol', label: 'Currency Symbol', type: 'text', placeholder: symbol || 'LKR' },
  { key: 'tax_rate', label: 'Tax Rate (%)', type: 'number', placeholder: '0', min: 0, max: 100, step: 'any' },
  { key: 'card_payment_fee_percent', label: 'Card Payment Fee (%)', type: 'number', placeholder: '0', min: 0, max: 100, step: 'any' },
  {
    key: 'loyalty_points_rate',
    label: `Loyalty Points Rate (${symbol || 'LKR'} per 1 point)`,
    type: 'number',
    placeholder: '10',
    min: 1,
    step: 'any',
  },
  { key: 'receipt_footer', label: 'Receipt Footer Message', type: 'text', placeholder: 'Thank you for your business!' },
]

export default function SettingsPage() {
  const { updateSettings } = useSettings()
  const [settings, setSettings] = useState({})
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [isUploadingLogo, setIsUploadingLogo] = useState(false)
  const [logoPreview, setLogoPreview] = useState('')
  const [productImageFile, setProductImageFile] = useState(null)
  const [productImagePreview, setProductImagePreview] = useState('')
  const [isUploadingProductImage, setIsUploadingProductImage] = useState(false)
  const [errors, setErrors] = useState({})
  const fileInputRef = useRef(null)
  const productImageInputRef = useRef(null)

  useEffect(() => {
    setIsLoading(true)
    setLoadError(false)
    settingsService.get()
      .then((settingsRes) => {
        const data = settingsRes.data?.data || {}
        setSettings(data)
        if (data.logo_url) {
          setLogoPreview(data.logo_url)
        }
        if (updateSettings) updateSettings(data)

      })
      .catch(() => setLoadError(true))
      .finally(() => setIsLoading(false))
  }, [updateSettings, loadAttempt])

  useEffect(() => {
    if (!productImagePreview) return
    return () => URL.revokeObjectURL(productImagePreview)
  }, [productImagePreview])

  function handleProductImageSelect(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error('Choose a JPEG, PNG, or WebP image.')
      return
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Image must be 10 MB or smaller.')
      return
    }
    setProductImageFile(file)
    setProductImagePreview(URL.createObjectURL(file))
  }

  function clearProductImageSelection() {
    setProductImageFile(null)
    setProductImagePreview('')
  }

  async function handleProductImageUpload() {
    setIsUploadingProductImage(true)
    try {
      const { data: { data: imageSetting } } = await settingsService.uploadUnifiedProductImage(productImageFile)
      setSettings((previous) => ({ ...previous, ...imageSetting }))
      updateSettings(imageSetting)
      clearProductImageSelection()
      toast.success('Unified product image saved')
    } catch (err) {
      toast.error(staffMessage(err, 'Could not upload the unified product image'))
    } finally {
      setIsUploadingProductImage(false)
    }
  }

  async function handleLogoSelect(e) {
    const file = e.target.files?.[0]
    if (!file) return

    // Enforce 10MB limit
    const MAX_SIZE_MB = 10
    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      toast.error(`Image exceeds maximum size of ${MAX_SIZE_MB}MB. Please select a smaller image.`)
      e.target.value = ''
      return
    }

    // Client preview
    const previewUrl = URL.createObjectURL(file)
    setLogoPreview(previewUrl)

    const formData = new FormData()
    formData.append('logo', file)

    setIsUploadingLogo(true)
    const toastId = toast.loading('Uploading store logo...')
    try {
      const res = await settingsService.uploadLogo(formData)
      const newLogoUrl = res.data?.data?.logo_url
      if (newLogoUrl) {
        setLogoPreview(newLogoUrl)
        setSettings((prev) => ({ ...prev, logo_url: newLogoUrl }))
        if (updateSettings) updateSettings({ logo_url: newLogoUrl })
        toast.success('Store logo updated successfully!', { id: toastId })
      }
    } catch (err) {
      toast.error(staffMessage(err, 'Could not upload logo'), { id: toastId })
      // Revert preview on failure
      setLogoPreview(settings.logo_url || '')
    } finally {
      setIsUploadingLogo(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  async function handleRemoveLogo() {
    const toastId = toast.loading('Removing store logo...')
    try {
      await settingsService.removeLogo()
      setLogoPreview('')
      setSettings((prev) => ({ ...prev, logo_url: '' }))
      if (updateSettings) updateSettings({ logo_url: '' })
      toast.success('Logo removed and reset to default', { id: toastId })
    } catch {
      // Fallback: update settings directly
      try {
        await settingsService.update({ ...settings, logo_url: '' })
        setLogoPreview('')
        setSettings((prev) => ({ ...prev, logo_url: '' }))
        if (updateSettings) updateSettings({ logo_url: '' })
        toast.success('Logo reset to default', { id: toastId })
      } catch (err) {
        toast.error(staffMessage(err, 'Could not remove logo'), { id: toastId })
      }
    }
  }

  function validate() {
    const errs = {}
    const taxRate = parseFloat(settings.tax_rate)
    if (isNaN(taxRate) || taxRate < 0 || taxRate > 100) {
      errs.tax_rate = 'Tax rate must be between 0 and 100'
    }
    const cardPaymentFeePercent = parseFloat(settings.card_payment_fee_percent ?? '0')
    if (isNaN(cardPaymentFeePercent) || cardPaymentFeePercent < 0 || cardPaymentFeePercent > 100) {
      errs.card_payment_fee_percent = 'Card payment fee must be between 0 and 100'
    }
    const loyaltyRate = parseFloat(settings.loyalty_points_rate)
    if (isNaN(loyaltyRate) || loyaltyRate < 1) {
      errs.loyalty_points_rate = 'Loyalty points rate must be at least 1'
    }
    if (!settings.store_name?.trim()) {
      errs.store_name = 'Store name is required'
    }
    if (!settings.currency_symbol?.trim()) {
      errs.currency_symbol = 'Currency symbol is required'
    }
    return errs
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const errs = validate()
    if (Object.keys(errs).length > 0) {
      setErrors(errs)
      return
    }
    setErrors({})
    setIsSaving(true)
    try {
      const res = await settingsService.update(settings)
      const updated = res.data?.data || settings
      setSettings(updated)
      if (updateSettings) updateSettings(updated)
      toast.success('Settings saved successfully')
    } catch (err) {
      setErrors(previous => ({ ...previous, ...fieldErrors(err) }))
      toast.error(staffMessage(err, 'Could not save settings'))
    } finally {
      setIsSaving(false)
    }
  }

  function handleChange(key, value) {
    setSettings((prev) => ({ ...prev, [key]: value }))
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }))
  }

  if (loadError) return <DashboardLayout><section role="alert" className="rounded-xl bg-amber-50 p-4"><p>Couldn’t load your store settings.</p><Button onClick={() => setLoadAttempt(n => n + 1)}>Try again</Button></section></DashboardLayout>

  const fields = getFields(settings.currency_symbol)
  const storeNameColor = /^#[\da-f]{6}$/i.test(settings.store_name_color || '') ? settings.store_name_color : '#1e40af'
  const savedProductImage = settings.unified_product_image_url
  const displayedProductImage = productImagePreview || savedProductImage

  return (
    <DashboardLayout>
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Settings</h1>
            <p className="text-xs font-medium text-slate-500 mt-1">Configure store information, branding, tax, and currency settings.</p>
          </div>
          <RefreshPageButton />
        </div>

        {/* Store Branding & Logo Card */}
        <div className="bg-white/85 backdrop-blur-md rounded-2xl border border-white/90 shadow-glass-sm p-6 sm:p-8 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Store Logo & Branding</h2>
          
            </div>
            <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-50 text-blue-700 border border-blue-200/80">
              Max size 10 MB
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6 pt-2">
            {/* Logo Display Box */}
            <div className="w-48 h-20 rounded-2xl bg-slate-50/80 border border-slate-200/90 flex items-center justify-center p-3 shadow-inner relative overflow-hidden group flex-shrink-0">
              {logoPreview ? (
                <img
                  src={logoPreview}
                  alt="Store Logo Preview"
                  className="max-h-full max-w-full object-contain drop-shadow-xs"
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-slate-400">
                  <img src="/logo.png" alt="Default NexTill" className="h-8 w-auto opacity-40 grayscale object-contain mb-1" />
                  <span className="text-[10px] font-medium text-slate-400">Default Logo</span>
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="space-y-2 flex-1 w-full text-center sm:text-left">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/svg+xml,image/gif"
                onChange={handleLogoSelect}
                className="hidden"
                id="store-logo-file-input"
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  isLoading={isUploadingLogo}
                  onClick={() => fileInputRef.current?.click()}
                  className="shadow-2xs font-bold"
                >
                  <svg className="w-4 h-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                  </svg>
                  Upload New Logo
                </Button>

                {logoPreview && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleRemoveLogo}
                    className="text-rose-600 hover:text-rose-700 hover:bg-rose-50 font-semibold"
                  >
                    Reset to Default
                  </Button>
                )}
              </div>
              <p className="text-sm text-slate-400">
                Supported formats: PNG, JPG, WebP, SVG
              </p>
            </div>
          </div>
        </div>

        <section aria-labelledby="unified-product-image-heading" className="bg-white/85 backdrop-blur-md rounded-2xl border border-white/90 shadow-glass-sm p-6 sm:p-8 space-y-4">
          <div className="pb-3 border-b border-slate-100">
            <h2 id="unified-product-image-heading" className="text-sm font-bold text-slate-900">Unified Product Image</h2>
            <p className="mt-1 text-sm text-slate-500">Shown for every product on the POS.</p>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex h-24 w-36 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
              {displayedProductImage ? (
                <img src={displayedProductImage} alt="Unified product image preview" className="h-full w-full object-cover" />
              ) : (
                <span className="text-xs text-slate-500">{isLoading ? 'Loading…' : 'No image set'}</span>
              )}
            </div>
            <div className="space-y-2">
              <input
                ref={productImageInputRef}
                type="file"
                aria-label="Unified product image file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleProductImageSelect}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant={productImageFile ? 'ghost' : 'primary'} size="sm"
                  onClick={() => productImageInputRef.current?.click()}
                  disabled={isLoading || isUploadingProductImage}>
                  Choose Image
                </Button>
                {productImageFile && (
                  <>
                    <Button type="button" size="sm" variant="primary" onClick={handleProductImageUpload}
                      disabled={isSaving || isUploadingProductImage} isLoading={isUploadingProductImage}>
                      {savedProductImage ? 'Replace Image' : 'Upload Image'}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={clearProductImageSelection}
                      disabled={isUploadingProductImage}>
                      Cancel
                    </Button>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500">JPEG, PNG, or WebP up to 10 MB</p>
            </div>
          </div>
        </section>

        {/* Store Settings Form */}
        <form onSubmit={handleSubmit} noValidate>
          <div className="bg-white/85 backdrop-blur-md rounded-2xl border border-white/90 shadow-glass-sm p-6 sm:p-8 space-y-5">
            {isLoading
              ? Array.from({ length: 7 }).map((_, i) => <SkeletonField key={i} />)
              : fields.map(({ key, label, type, placeholder, min, max, step }) => key === 'store_name' ? (
                  <div key={key} className="grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,1fr)_180px] sm:items-end">
                    <Input
                      label={label}
                      type={type}
                      placeholder={placeholder}
                      value={settings[key] ?? ''}
                      onChange={(e) => handleChange(key, e.target.value)}
                      error={errors[key]}
                    />
                    <div className="flex flex-col gap-1.5">
                      <label htmlFor="store-name-color" className="text-xs font-semibold text-slate-700 tracking-wide">
                        Store Name Color
                      </label>
                      <div className="flex h-10 items-center gap-3 rounded-xl border border-slate-200/90 bg-white/90 px-3">
                        <input
                          id="store-name-color"
                          type="color"
                          value={storeNameColor}
                          onChange={(e) => handleChange('store_name_color', e.target.value)}
                          aria-label="Choose store name color"
                          className="h-7 w-9 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <span className="text-xs font-mono uppercase text-slate-600">
                          {storeNameColor}
                        </span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <Input
                    key={key}
                    label={label}
                    type={type}
                    min={min}
                    max={max}
                    step={step}
                    placeholder={placeholder}
                    value={settings[key] ?? ''}
                    onChange={(e) => handleChange(key, e.target.value)}
                    error={errors[key]}
                  />
                ))}

            <div className="pt-4 border-t border-slate-100 flex justify-end">
              <Button type="submit" variant="primary" isLoading={isSaving} disabled={isLoading || isUploadingProductImage}>
                Save Settings
              </Button>
            </div>
          </div>
        </form>
      </div>
    </DashboardLayout>
  )
}
