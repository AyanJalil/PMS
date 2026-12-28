import { Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Loader from './common/Loader';
import PageTitle from './components/PageTitle';
import DefaultLayout from './layout/DefaultLayout';
import useStore from './store/store';
import { lazyRoute, prefetchRoutes } from './utils/lazyRoute';

const SignIn = lazyRoute(() => import('./pages/Authentication/SignIn'));
const Dashboard = lazyRoute(() => import('./pages/Dashboard/Dashboard'));
const Medicines = lazyRoute(() => import('./pages/Inventory/Medicines'));
const MedicineDetails = lazyRoute(() => import('./pages/Inventory/MedicineDetails'));
const Patients = lazyRoute(() => import('./pages/Patients/Patients'));
const PatientHistory = lazyRoute(() => import('./pages/Patients/PatientHistory'));
const NewSale = lazyRoute(() => import('./pages/Sales/NewSale'));
const SalesList = lazyRoute(() => import('./pages/Sales/SalesList'));
const MedicineSales = lazyRoute(() => import('./pages/Sales/MedicineSales'));
const Invoice = lazyRoute(() => import('./pages/Sales/Invoice'));
const DoctorRecords = lazyRoute(() => import('./pages/DoctorRecords/DoctorRecords'));
const PurchaseRequestDetails = lazyRoute(() => import('./pages/PurchaseRequests/PurchaseRequestDetails'));
const Catalogue = lazyRoute(() => import('./pages/DoctorPortal/Catalogue'));
const PurchaseRequests = lazyRoute(() => import('./pages/PurchaseRequests/PurchaseRequests'));
const Users = lazyRoute(() => import('./pages/Users/Users'));
const NotFound = lazyRoute(() => import('./pages/NotFound'));

const page = (title: string, element: JSX.Element) => (
  <DefaultLayout>
    <PageTitle title={`${title} | Pharmacy`} />
    {element}
  </DefaultLayout>
);

function App() {
  const isAuthenticated = useStore((state) => state.isAuthenticated);
  const role = useStore((state) => state.userDetails?.role);

  useEffect(() => {
    if (isAuthenticated) prefetchRoutes();
  }, [isAuthenticated]);

  if (!isAuthenticated || !role) {
    return (
      <Suspense fallback={<Loader />}>
        <Routes>
          <Route
            path="/signin"
            element={
              <>
                <PageTitle title="Sign In | Pharmacy" />
                <SignIn />
              </>
            }
          />
          <Route path="*" element={<Navigate to="/signin" replace />} />
        </Routes>
      </Suspense>
    );
  }

  // Doctor and pharmacy screens are separate route trees: a doctor cannot
  // even open an inventory or sales URL (SRS §8, §10). Admin and pharmacist
  // share the pharmacy screens; only the admin gets user management. The API
  // enforces the same split on its side.
  return (
    <Suspense fallback={<Loader />}>
      {role !== 'doctor' ? (
        <Routes>
          <Route path="/" element={page('Dashboard', <Dashboard />)} />
          <Route path="/medicines" element={page('Medicine Inventory', <Medicines />)} />
          <Route path="/medicines/:id" element={page('Medicine Details', <MedicineDetails />)} />
          <Route path="/patients" element={page('Patients', <Patients />)} />
          <Route path="/patients/:id" element={page('Patient History', <PatientHistory />)} />
          <Route path="/sales/new" element={page('New Sale', <NewSale />)} />
          <Route path="/sales" element={page('Sales & Invoices', <SalesList />)} />
          <Route path="/medicine-sales" element={page('Medicine Sales', <MedicineSales />)} />
          <Route path="/invoice/:id" element={page('Invoice', <Invoice />)} />
          <Route path="/purchase-requests" element={page('Purchase Requests', <PurchaseRequests />)} />
          {/* A doctor's sales, to make a purchase request from */}
          <Route path="/purchase-requests/doctor/:doctorId" element={page('Doctor Sales', <DoctorRecords />)} />
          <Route path="/purchase-requests/:id" element={page('Purchase Request', <PurchaseRequestDetails />)} />
          {role === 'admin' && <Route path="/users" element={page('User Management', <Users />)} />}
          <Route path="/signin" element={<Navigate to="/" replace />} />
          <Route path="*" element={page('Not Found', <NotFound />)} />
        </Routes>
      ) : (
        <Routes>
          <Route path="/" element={<Navigate to="/catalogue" replace />} />
          <Route path="/catalogue" element={page('Medicine Catalogue', <Catalogue />)} />
          {/* My Orders: medicines the pharmacy sold on this doctor's prescriptions */}
          <Route path="/orders" element={page('My Orders', <DoctorRecords />)} />
          <Route path="/purchase-requests" element={page('Purchase Requests', <PurchaseRequests />)} />
          <Route path="/purchase-requests/:id" element={page('Purchase Request', <PurchaseRequestDetails />)} />
          <Route path="/signin" element={<Navigate to="/" replace />} />
          <Route path="*" element={page('Not Found', <NotFound />)} />
        </Routes>
      )}
    </Suspense>
  );
}

export default App;
