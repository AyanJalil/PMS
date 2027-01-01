import { Link } from 'react-router-dom';
import { BuildingStorefrontIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import VendorMedicineTable from './VendorMedicineTable';

// Admin: every medicine with the vendors who supply it, by vendor, company or
// formula; set prices and the default vendor here.
const VendorMedicines = () => (
  <>
    <Breadcrumb
      pageName="Vendor Medicines"
      subtitle="Who supplies each medicine and at what price. New purchase requests pick the default vendor, else the lowest price."
      actions={
        <Link to="/vendors" className="btn-outline">
          <BuildingStorefrontIcon className="h-4 w-4" /> Vendors
        </Link>
      }
    />
    <div className="card">
      <VendorMedicineTable />
    </div>
  </>
);

export default VendorMedicines;
