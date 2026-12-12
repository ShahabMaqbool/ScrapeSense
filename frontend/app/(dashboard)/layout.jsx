'use client';
import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { authAPI, subscriptionAPI } from '../../lib/api';
import { LogOut, Menu, X } from 'lucide-react';

// ─── Navigation links configuration (includes dedicated Subscription link) ──
const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/scraping', label: 'Lead Scraping' },
  { href: '/scraper', label: 'Lead Pipeline' },
  { href: '/outreach', label: 'Outreach' },
  { href: '/analytics', label: 'Analytics' },
  { href: '/subscription', label: 'Subscription' },
  { href: '/profile', label: 'Profile & Billing' },
];

// ─── Mobile / fallback sidebar navigation ─────────────────
function Sidebar({ onClose }) {
  const pathname = usePathname();
  const router   = useRouter();

  // Clear backend HttpOnly session cookie and redirect to login
  const handleLogout = async () => {
    try { await authAPI.logout(); } catch {}
    router.push('/login');
  };

  return (
    <div className="flex h-full flex-col bg-[#201d4b] text-white">
      {/* Brand header and mobile close trigger */}
      <div className="flex h-14 flex-shrink-0 items-center justify-between px-3">
        <div className="text-[13px] font-bold tracking-[-0.2px]">
          Scrape<span className="text-[#aaa5ff]">Sense</span>
        </div>
        {onClose && (
          <button onClick={onClose} aria-label="Close navigation" className="text-white/60 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Sidebar route list */}
      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-[10px] pt-1">
        <div className="space-y-[3px]">
          {NAV.map(item => {
            const active = item.href === pathname || item.activePaths?.includes(pathname);
            const disabled = item.disabled;

            return (
              <Link
                key={item.label}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                aria-disabled={disabled || undefined}
                onClick={disabled ? e => e.preventDefault() : onClose}
                className={`flex h-[29px] items-center rounded-[6px] px-[9px] text-[11px] font-medium transition-colors
                  ${active ? 'bg-[#5946e8] text-white shadow-sm' : 'text-[#c4c0dc] hover:bg-white/10 hover:text-white'}
                  ${disabled ? 'cursor-not-allowed opacity-50' : ''}
                `}
              >
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Sign out action at bottom of sidebar */}
      <div className="flex-shrink-0 p-[10px]">
        <button
          onClick={handleLogout}
          className="flex h-[29px] w-full items-center gap-2 rounded-[6px] px-[9px] text-left text-[11px] font-medium text-[#c4c0dc] transition-colors hover:bg-white/10 hover:text-white"
        >
          <LogOut className="h-[14px] w-[14px]" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );
}

// ─── Sticky top navigation bar for main dashboard routes ──
function TopNavigation({ pathname }) {
  const router = useRouter();

  // Clear backend HttpOnly session cookie and redirect to login
  const handleLogout = async () => {
    try { await authAPI.logout(); } catch {}
    router.push('/login');
  };

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#15112c]">
      <div className="mx-auto flex h-[62px] max-w-[1600px] items-center gap-5 px-4 sm:px-6">
        {/* Brand logo link */}
        <Link href="/dashboard" aria-label="ScrapeSense dashboard" className="flex shrink-0 items-center gap-1.5">
          <span className="dashboard-brand-float shrink-0">
            <svg aria-hidden="true" viewBox="0 0 32 32" className="dashboard-brand-spin h-8 w-8">
              <path d="M16 1.8 29.5 9.5v13L16 30.2 2.5 22.5v-13L16 1.8Z" fill="#7460ff" fillOpacity=".22" stroke="#a49aff" strokeWidth="1.5" />
              <path d="M16 1.8v13.8m13.5-6.1L16 15.6 2.5 9.5M16 15.6v14.6m0-14.6 13.5 6.9M16 15.6 2.5 22.5" fill="none" stroke="#a49aff" strokeWidth="1.1" />
            </svg>
          </span>
          <span className="text-[17px] font-bold tracking-[-0.45px] text-[#eeecff]">
            Scrape<span className="text-[#a49aff]">Sense</span>
          </span>
        </Link>

        {/* Primary horizontal navigation links */}
        <nav aria-label="Main navigation" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {NAV.map(item => {
            const active = item.href === pathname || item.activePaths?.includes(pathname);
            return (
              <Link
                key={item.label}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-[40px] shrink-0 items-center rounded-[9px] px-3 text-[12px] font-medium transition-colors ${
                  active
                    ? 'bg-[#704cff] text-white shadow-[0_5px_18px_rgba(112,76,255,0.28)]'
                    : 'text-[#b8b2d1] hover:bg-white/[0.07] hover:text-white'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Header sign-out button */}
        <button
          type="button"
          onClick={handleLogout}
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-2 text-[12px] font-medium text-[#c5bfdc] transition hover:text-white"
        >
          <span className="hidden sm:inline">Sign out</span>
          <LogOut aria-hidden="true" className="h-4 w-4 sm:hidden" />
        </button>
      </div>
    </header>
  );
}

// ─── Shared layout shell for authenticated dashboard pages ─
export default function DashboardLayout({ children }) {
  const router   = useRouter();
  const pathname = usePathname();
  const [user,         setUser]         = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [sidebarOpen,  setSidebarOpen]  = useState(false);

  const isDashboard = pathname === '/dashboard';
  // Routes that render the top navigation bar instead of the side drawer
  const usesTopNavigation = isDashboard
    || pathname === '/scraping'
    || pathname === '/scraper'
    || pathname === '/outreach'
    || pathname === '/analytics'
    || pathname === '/profile'
    || pathname === '/subscription';

  // Verify HttpOnly session cookie via /auth/me and load subscription status
  useEffect(() => {
    let active = true;

    Promise.all([
      authAPI.getMe(),
      subscriptionAPI.getStatus(),
    ])
      .then(([meRes, subRes]) => {
        if (!active) return;
        setUser(meRes.data.user);
        setSubscription(subRes.data.subscription);
      })
      .catch(() => {
        if (!active) return;
        router.replace('/login');
      });

    return () => { active = false; };
  }, [router]);

  return (
    <div className={`min-h-screen flex ${usesTopNavigation ? 'bg-[#0d0a1f]' : 'bg-slate-50'}`}>

      {/* Desktop fixed sidebar (used only on non-top-nav routes) */}
      {!usesTopNavigation && (
        <aside className="hidden lg:flex flex-col w-32 flex-shrink-0 h-screen sticky top-0">
          <Sidebar />
        </aside>
      )}

      {/* Mobile sidebar drawer and backdrop */}
      {!usesTopNavigation && sidebarOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 z-50 w-40 lg:hidden">
            <Sidebar
              onClose={() => setSidebarOpen(false)}
            />
          </div>
        </>
      )}

      {/* Main content column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {usesTopNavigation && <TopNavigation pathname={pathname} />}

        {/* Mobile menu trigger button for sidebar routes */}
        {!usesTopNavigation && (
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
            className="fixed left-3 top-3 z-30 flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 shadow-sm lg:hidden"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}

        {/* Active route content */}
        <main className={`flex-1 overflow-auto ${usesTopNavigation ? 'p-0' : 'p-5 pt-14 sm:p-8 sm:pt-14 lg:pt-8'}`}>
          {children}
        </main>
      </div>
    </div>
  );
}