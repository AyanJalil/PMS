import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import CompanyPicker from '../../components/CompanyPicker';
import { setVendorCompanies } from '../../services/vendors';

// The companies (GSK, Abbott…) whose medicines a vendor supplies. Their
// medicines can then be ordered from this vendor.
const VendorCompanies = ({ vendorId, companies, onSaved }: { vendorId: string; companies: string[]; onSaved: (list: string[]) => void }) => {
  const [list, setList] = useState(companies);
  const [saving, setSaving] = useState(false);

  useEffect(() => setList(companies), [companies]);

  const changed = useMemo(() => [...list].sort().join('|') !== [...companies].sort().join('|'), [list, companies]);

  const save = async () => {
    setSaving(true);
    const res = await setVendorCompanies(vendorId, list);
    setSaving(false);
    if (!res.success) {
      toast.error(res.message);
      return;
    }
    toast.success(res.message ?? 'Saved');
    onSaved(res.data.companies);
  };

  return (
    <div className="card mb-6">
      <div className="card-header flex-wrap">
        <div>
          <h3 className="card-title">Companies</h3>
          <p className="text-xs text-body">This vendor can be picked for every medicine of these companies.</p>
        </div>
        <div className="flex gap-2">
          {changed && (
            <button className="btn-outline btn-sm" onClick={() => setList(companies)} disabled={saving}>
              Undo
            </button>
          )}
          <button className="btn-primary btn-sm" onClick={save} disabled={!changed || saving}>
            {saving ? 'Saving…' : 'Save companies'}
          </button>
        </div>
      </div>
      <div className="p-5">
        <CompanyPicker list={list} onChange={setList} />
      </div>
    </div>
  );
};

export default VendorCompanies;
