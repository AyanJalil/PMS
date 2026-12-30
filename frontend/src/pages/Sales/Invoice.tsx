import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import { PrinterIcon } from '@heroicons/react/24/outline';
import Breadcrumb from '../../components/Breadcrumbs/Breadcrumb';
import EmptyState from '../../components/EmptyState';
import InvoiceSheet from '../../components/InvoiceSheet';
import Loader from '../../common/Loader';
import { getSale } from '../../services/sales';
import useStore from '../../store/store';
import type { Sale } from '../../types';

const Invoice = () => {
  const isAdmin = useStore((st) => st.userDetails?.role) === 'admin';
  const { id = '' } = useParams();
  // ?print=1 (opened from the sale screen with P): print straight away.
  const [params] = useSearchParams();
  const autoPrint = params.get('print') === '1';
  const [sale, setSale] = useState<Sale | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    getSale(id).then((res) => {
      if (!res.success) {
        setNotFound(true);
        toast.error(res.message);
        return;
      }
      setSale(res.data);
    });
  }, [id]);

  useEffect(() => {
    if (!sale || !autoPrint) return;
    const t = setTimeout(() => window.print(), 300);
    return () => clearTimeout(t);
  }, [sale, autoPrint]);

  if (notFound) return <EmptyState text="Invoice not found" />;
  if (!sale) return <Loader fullScreen={false} />;

  const back = isAdmin
    ? { to: '/sales', label: 'Sales & Invoices' }
    : { to: '/sales/new', label: 'POS' };

  return (
    <>
      <Breadcrumb
        back={back}
        pageName={`Invoice ${sale.invoiceNo}`}
        actions={
          <>
            <Link to="/sales/new" className="btn-outline">New sale</Link>
            <button className="btn-primary" onClick={() => window.print()}>
              <PrinterIcon className="h-4 w-4" /> Print
            </button>
          </>
        }
      />

      <InvoiceSheet sale={sale} />
    </>
  );
};

export default Invoice;
