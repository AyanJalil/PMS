import React, { ReactNode, Suspense, useState } from 'react';
import Header from '../components/Header/index';
import Sidebar from '../components/Sidebar/index';
import Loader from '../common/Loader';

// Shown only in the content area: the sidebar and header stay mounted while a
// page chunk that has not been prefetched yet finishes loading.
const PageLoader = () => (
  <div className="flex min-h-[60vh] items-center justify-center">
    <Loader fullScreen={false} />
  </div>
);

const DefaultLayout: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="dark:bg-boxdark-2 dark:text-bodydark">
      <div className="flex h-screen overflow-hidden">
        <Sidebar sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />

        <div className="relative flex flex-1 flex-col overflow-y-auto overflow-x-hidden">
          <Header sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />

          <main className="main-content-container">
            <div className="mx-auto max-w-screen-2xl p-4 md:px-8 md:py-7">
              <Suspense fallback={<PageLoader />}>{children}</Suspense>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

export default DefaultLayout;
