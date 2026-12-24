import { lazy, Suspense } from 'react';
import { AdvisorContactModal } from './components/AdvisorContactModal';
import { AiConsultantWidget } from './components/AiConsultantWidget';
import { Footer, MobileBottomNav } from './components/Footer';
import { Header } from './components/Header';
import { CompareFloatingBar, ToastHost } from './components/ToastHost';
import { ViewingModal } from './components/ViewingModal';
import { AppProvider, useApp } from './context/AppContext';
import { AboutContactPage } from './pages/AboutContactPage';
import { AdminPage } from './pages/AdminPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { ComparePage, FavoritesPage } from './pages/FavoritesComparePage';
import { HomePage } from './pages/HomePage';
import { PropertyDetailPage } from './pages/PropertyDetailPage';
import { SearchPage } from './pages/SearchPage';
import { SubmitPropertyPage } from './pages/SubmitPropertyPage';

const TourDemoPage = lazy(() => import('./pages/TourDemoPage').then(m=>({default:m.TourDemoPage})));

function AppRouter() {
  const { pathname } = useApp();

  if (pathname === '/tour-demo' || pathname === '/tour-demo/') {
    return <Suspense fallback={<div dir="rtl" className="p-8">در حال آماده سازی محیط آزمایش...</div>}><TourDemoPage /></Suspense>;
  }

  // Admin panel uses its own dedicated workspace shell (without public header/footer/mobile bar)
  if (pathname.startsWith('/admin')) {
    return (
      <>
        <AdminPage />
        <AdvisorContactModal />
        <ToastHost />
      </>
    );
  }

  let content: React.ReactNode = <HomePage />;
  if (pathname === '/' || pathname === '') {
    content = <HomePage />;
  } else if (pathname.startsWith('/search')) {
    content = <SearchPage />;
  } else if (pathname.startsWith('/property/')) {
    const idOrSlug = decodeURIComponent(pathname.replace('/property/', '').split('/')[0]);
    content = <PropertyDetailPage idOrSlug={idOrSlug} />;
  } else if (pathname.startsWith('/submit')) {
    content = <SubmitPropertyPage />;
  } else if (pathname.startsWith('/auth')) {
    content = <AuthPage />;
  } else if (pathname.startsWith('/dashboard')) {
    content = <DashboardPage />;
  } else if (pathname.startsWith('/favorites')) {
    content = <FavoritesPage />;
  } else if (pathname.startsWith('/compare')) {
    content = <ComparePage />;
  } else if (pathname.startsWith('/about')) {
    content = <AboutContactPage defaultFocus="about" />;
  } else if (pathname.startsWith('/contact')) {
    content = <AboutContactPage defaultFocus="contact" />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#18181B]">
      <Header />
      <div className="flex-1">{content}</div>
      <Footer />
      <MobileBottomNav />
      <CompareFloatingBar />
      <AiConsultantWidget />
      <ViewingModal />
      <AdvisorContactModal />
      <ToastHost />
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppRouter />
    </AppProvider>
  );
}
