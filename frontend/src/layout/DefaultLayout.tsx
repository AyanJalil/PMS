import React, { ReactNode, Suspense, useEffect, useState } from 'react';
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

const COLLAPSED_KEY = 'sidebar-collapsed';

// fit: the page fills the screen below the header and does not scroll as a
// whole (the sale screen); its own panels scroll inside. On small screens,
// where the panels stack, the page scrolls as usual.
const DefaultLayout: React.FC<{ children: ReactNode; fit?: boolean }> = ({ children, fit = false }) => {
  // Mobile: the sidebar is a drawer. Large screens: it can be hidden for room.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSED_KEY) === '1');

  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1');
      return !c;
    });

  // Ctrl+B shows or hides the sidebar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        if (window.matchMedia('(min-width: 1024px)').matches) toggleCollapsed();
        else setSidebarOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="dark:bg-boxdark-2 dark:text-bodydark">
      <div className="flex h-screen overflow-hidden">
        <Sidebar sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} collapsed={collapsed} />

        <div
          className={`relative flex flex-1 flex-col overflow-x-hidden ${fit ? 'fit-screen overflow-y-auto xl:overflow-y-hidden' : 'overflow-y-auto'}`}
        >
          <Header
            sidebarOpen={sidebarOpen}
            setSidebarOpen={setSidebarOpen}
            collapsed={collapsed}
            toggleCollapsed={toggleCollapsed}
          />

          <main className={`main-content-container ${fit ? 'xl:min-h-0 xl:flex-1' : ''}`}>
            <div
              className={
                fit
                  ? 'h-full p-4 md:px-6 md:py-4'
                  : 'mx-auto max-w-screen-2xl p-4 md:px-8 md:py-7'
              }
            >
              <Suspense fallback={<PageLoader />}>{children}</Suspense>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
};

export default DefaultLayout;
