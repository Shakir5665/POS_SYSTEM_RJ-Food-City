import { SearchableSelect } from './SearchableSelect'
import { suppliersService } from '../services/suppliers'

function supplierContact(supplier) {
  return [supplier.phone, supplier.email, supplier.contact_person, supplier.address].filter(Boolean).join(' · ')
}

function matchesSupplier(supplier, term) {
  return [supplier.name, supplier.phone, supplier.email, supplier.contact_person]
    .some((value) => value?.toLowerCase().includes(term))
}

async function searchSuppliers(search, signal) {
  const { data } = await suppliersService.list({ search, per_page: 10, is_active: true }, signal)
  return data.data || []
}

export function PurchaseSupplierPicker({ id, suppliers, selected, onSelect }) {
  return (
    <SearchableSelect
      id={id}
      label="Supplier"
      placeholder="Search suppliers by name or contact details"
      options={suppliers}
      selected={selected}
      onSelect={onSelect}
      onSearch={searchSuppliers}
      matches={matchesSupplier}
      describeOption={supplierContact}
      limit={10}
      required
      clearSelectionOnType
    />
  )
}
