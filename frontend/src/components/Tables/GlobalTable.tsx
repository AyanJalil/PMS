import DataTable, { TableColumn } from 'react-data-table-component';
import isPropValid from '@emotion/is-prop-valid';
import { StyleSheetManager } from 'styled-components';
import Loader from '../../common/Loader';
import EmptyState from '../EmptyState';

// styled-components v6 passes every prop to the DOM; the table's layout props
// (right, center, …) are not HTML attributes and made React warn.
const forwardProp = (prop: string, target: unknown) => typeof target !== 'string' || isPropValid(prop);

// Same look as the HVAC GlobalTable; searching is done by each page against
// the API, so this one only renders and paginates.
const customStyles = {
  headRow: {
    style: {
      background: '#EDF2F7',
      borderTopLeftRadius: '12px',
      borderTopRightRadius: '12px',
      boxShadow: '0px -1px 0px 0px #CEDBE980 inset',
      minHeight: '44px',
    },
  },
  headCells: {
    style: {
      color: '#505780',
      fontSize: '11px',
      fontWeight: '600',
      textTransform: 'uppercase' as const,
    },
  },
  rows: {
    highlightOnHoverStyle: {
      backgroundColor: '#F0FDF4',
      borderBottomColor: '#FFFFFF',
      outline: '1px solid #FFFFFF',
    },
    style: {
      color: '#4A5568',
      fontSize: '14px',
      fontWeight: '400',
      minHeight: '54px',
      '&:not(:last-of-type)': {
        borderBottomStyle: 'solid' as const,
        borderBottomWidth: '1px',
        borderBottomColor: '#e3e3e3',
      },
    },
  },
};

interface GlobalTableProps<T> {
  columns: TableColumn<T>[];
  data: T[];
  loading?: boolean;
  onRowClicked?: (row: T) => void;
  emptyText?: string;
  pagination?: boolean;
  pageSize?: number;
}

function GlobalTable<T>({
  columns,
  data,
  loading = false,
  onRowClicked,
  emptyText = 'No records found',
  pagination = true,
  pageSize = 10,
}: GlobalTableProps<T>) {
  return (
    <StyleSheetManager shouldForwardProp={forwardProp}>
      <DataTable
        columns={columns}
        data={data}
        customStyles={customStyles}
        progressPending={loading}
        progressComponent={
          <div className="py-10">
            <Loader fullScreen={false} />
          </div>
        }
        noDataComponent={<EmptyState text={emptyText} />}
        pagination={pagination}
        paginationPerPage={pageSize}
        paginationRowsPerPageOptions={[10, 25, 50, 100]}
        highlightOnHover
        pointerOnHover={!!onRowClicked}
        onRowClicked={onRowClicked}
        responsive
      />
    </StyleSheetManager>
  );
}

export default GlobalTable;
