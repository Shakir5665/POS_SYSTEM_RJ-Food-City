import { useState } from 'react'
import { Button } from './Button'
import { Input } from './Input'
import { fieldErrors, staffMessage } from '../utils/staffMessage'

export function PurchaseSupplierForm({ action, supplier, saving, onSave, onCancel }) {
  const [errors, setErrors] = useState({})
  const deleting = action === 'Delete'

  async function submit(e) {
    e.preventDefault()
    if (saving) return
    const details = Object.fromEntries(
      Array.from(new FormData(e.currentTarget), ([key, value]) => [key, value.trim() || null]),
    )
    if (!deleting && !details.name) {
      setErrors({ name: 'Supplier name is required' })
      return
    }

    setErrors({})
    try {
      await onSave(details)
    } catch (err) {
      const fields = fieldErrors(err)
      setErrors({
        ...fields,
        message: fields.name || fields.email ? '' : staffMessage(err, deleting ? 'Could not delete supplier' : 'Could not save supplier'),
      })
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {deleting ? (
        <p className="text-sm text-slate-700">
          Remove <strong>{supplier.name}</strong> from new purchase orders? Previous orders and payment history will be kept.
        </p>
      ) : (
        <fieldset disabled={saving} className="space-y-4">
          <Input label="Supplier Name *" name="name" defaultValue={supplier?.name ?? ''} error={errors.name} autoFocus required />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Contact Person" name="contact_person" defaultValue={supplier?.contact_person ?? ''} />
            <Input label="Phone" name="phone" type="tel" defaultValue={supplier?.phone ?? ''} />
          </div>
          <Input label="Email" name="email" type="email" defaultValue={supplier?.email ?? ''} error={errors.email} />
          {[['address', 'Address'], ['notes', 'Notes']].map(([name, label]) => (
            <label key={name} className="block space-y-1.5 text-xs font-semibold text-slate-700">
              <span>{label}</span>
              <textarea
                name={name}
                rows={2}
                defaultValue={supplier?.[name] ?? ''}
                className="block w-full rounded-xl border border-slate-200/90 bg-white/90 px-3.5 py-2 text-sm font-normal focus:outline-none focus:ring-2 focus:ring-primary-500/20"
              />
            </label>
          ))}
        </fieldset>
      )}
      {errors.message && <p role="alert" className="text-xs text-danger-700">{errors.message}</p>}
      <div className="flex justify-end gap-2.5">
        <Button type="button" variant="secondary" disabled={saving} onClick={onCancel} autoFocus={deleting}>Cancel</Button>
        <Button type="submit" variant={deleting ? 'danger' : 'primary'} isLoading={saving}>
          {action === 'Edit' ? 'Save Changes' : `${action} Supplier`}
        </Button>
      </div>
    </form>
  )
}
