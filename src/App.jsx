import React, { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useLocation } from 'react-router-dom';
import {
    LayoutDashboard, FileText, Settings, History, User, LogOut, Shield, ChevronDown, Edit3, Home
} from 'lucide-react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

import { getUserRoles, hasRole } from './utils/userRoles';
import ThemeToggle from './components/ThemeToggle';

const LoginView = lazy(() => import('./views/LoginView'));
const HomeView = lazy(() => import('./views/HomeView'));
const DashboardView = lazy(() => import('./views/DashboardView'));
const DocumentsListView = lazy(() => import('./views/DocumentsListView'));
const DocumentReviewView = lazy(() => import('./views/DocumentReviewView'));
const AuditLogView = lazy(() => import('./views/AuditLogView'));
const AdminManagementView = lazy(() => import('./views/AdminManagementView'));
const ProfileView = lazy(() => import('./views/ProfileView'));

function cn(...inputs) { return twMerge(clsx(inputs)); }

const PageLoading = () => (
    <div className="flex min-h-screen flex-1 items-center justify-center text-sm font-medium text-slate-500">
        Loading page...
    </div>
);

// Role-permission map (mirrors DB)
const ROLE_NAV = {
    Author:   ['home', 'documents', 'profile'],
    Reviewer: ['home', 'documents', 'profile'],
    Approver: ['home', 'documents', 'dashboard', 'profile'],
    Admin:    ['home', 'documents', 'dashboard', 'audit-log', 'admin', 'profile'],
};

const ROLE_BADGE = {
    Author:   { color: 'bg-violet-100 text-violet-700', label: 'Creator' },
    Reviewer: { color: 'bg-amber-100  text-amber-700',  label: 'Reviewer' },
    Approver: { color: 'bg-emerald-100 text-emerald-700', label: 'Approver' },
    Admin:    { color: 'bg-rose-100   text-rose-700',   label: 'Admin' },
};

const ALL_NAV = [
    { id: 'home',        title: 'Home',               icon: Home,            path: '/'         },
    { id: 'documents',   title: 'My Documents',       icon: FileText,        path: '/documents' },
    { id: 'profile',     title: 'Your Profile',       icon: User,            path: '/profile'   },
    { id: 'dashboard',   title: 'Executive Summary',  icon: LayoutDashboard, path: '/dashboard' },
    { id: 'audit-log',   title: 'Audit Log',          icon: History,         path: '/audit-log' },
    { id: 'admin',       title: 'System Management',  icon: Settings,        path: '/admin'     },
];

const Sidebar = ({ currentUser, onLogout, theme, onToggleTheme }) => {
    const location = useLocation();
    const roles = getUserRoles(currentUser);
const allowed = new Set(roles.flatMap((role) => ROLE_NAV[role] || []));
const navItems = ALL_NAV.filter((item) => allowed.has(item.id));
const roleLabel =
  roles.map((role) => ROLE_BADGE[role]?.label || role).join(" / ") ||
  ROLE_BADGE.Author.label;

    // Hide sidebar on review screen
    if (location.pathname.match(/^\/documents\/[^/]+$/)) return null;

    return (
        <aside className="w-64 bg-white border-r border-slate-200 h-screen sticky top-0 flex flex-col z-20 shrink-0 select-none">
            <div className="p-6 flex items-center gap-3 border-b border-slate-100">
                <div className="w-8 h-8 bg-primary rounded-lg flex items-center justify-center text-white">
                    <Shield size={18} />
                </div>
                <div>
                    <h1 className="text-base font-bold text-slate-800 tracking-tight uppercase leading-none">Doc Signer</h1>
                    <span className="text-[10px] font-bold text-slate-400 tracking-wider uppercase block mt-1">{roleLabel || 'User'} Access</span>
                </div>
                <ThemeToggle theme={theme} onToggle={onToggleTheme} className="ml-auto" />
            </div>

            <nav className="flex-1 p-4 space-y-1.5">
                {navItems.map((item) => {
                    const isActive = location.pathname === item.path ||
                        (item.path !== '/' && item.path !== '/admin' && location.pathname.startsWith(item.path));
                    return (
                        <Link
                            key={item.path}
                            to={item.path}
                            className={cn(
                                "flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all text-sm font-medium",
                                isActive
                                    ? "bg-primary/10 text-primary font-semibold"
                                    : "text-slate-600 hover:bg-slate-50"
                            )}
                        >
                            <item.icon size={18} className={cn(isActive ? "text-primary" : "text-slate-400")} />
                            <span>{item.title}</span>
                        </Link>
                    );
                })}
            </nav>

            {/* User identity card */}
            <div className="p-4 border-t border-slate-100 space-y-3">
                <div className="p-3 bg-slate-50 border border-slate-100 rounded-lg flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-primary flex items-center justify-center font-bold text-white text-sm shrink-0 shadow-inner">
                        {currentUser?.full_name?.charAt(0) || '?'}
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="text-xs font-bold text-slate-800 truncate">{currentUser?.full_name}</div>
                        <div className="text-[9px] text-slate-400 font-medium truncate uppercase tracking-tight mt-0.5">{currentUser?.dept}</div>
                    </div>
                </div>
                <button
                    onClick={onLogout}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600 transition-all text-xs font-bold border border-slate-200/60"
                >
                    <LogOut size={12} /> Sign Out
                </button>
            </div>
        </aside>
    );
};

const App = () => {
    const [theme, setTheme] = useState(() => localStorage.getItem('ds_theme') === 'dark' ? 'dark' : 'light');
    const [currentUser, setCurrentUser] = useState(() => {
        const saved = localStorage.getItem('ds_current_user');
        return saved ? JSON.parse(saved) : null;
    });

    useLayoutEffect(() => {
        document.documentElement.classList.toggle('dark', theme === 'dark');
        document.documentElement.style.colorScheme = theme;
        localStorage.setItem('ds_theme', theme);
    }, [theme]);

    const toggleTheme = () => setTheme((currentTheme) => currentTheme === 'dark' ? 'light' : 'dark');

    const handleLogin = (user) => {
        const userRoles = getUserRoles(user);
        localStorage.setItem('ds_current_user', JSON.stringify(user));
        localStorage.setItem('sim_user_id', user.user_id.toString());
        localStorage.setItem('sim_user_role', userRoles.join(','));
        setCurrentUser(user);
    };

    const handleLogout = () => {
        localStorage.removeItem('ds_current_user');
        localStorage.removeItem('sim_user_id');
        localStorage.removeItem('sim_user_role');
        setCurrentUser(null);
    };

    if (!currentUser) {
        return (
            <Suspense fallback={<PageLoading />}>
                <LoginView onLogin={handleLogin} theme={theme} onToggleTheme={toggleTheme} />
            </Suspense>
        );
    }

    const roles = currentUser.roles || [currentUser.role].filter(Boolean);
    const canViewDashboard = roles.some(role => ['Admin', 'Approver'].includes(role));
    const isAdmin = roles.includes('Admin');

    return (
        <Router>
            <div className="flex h-screen overflow-hidden bg-professional-mist">
                <Sidebar currentUser={currentUser} onLogout={handleLogout} theme={theme} onToggleTheme={toggleTheme} />
                <div className="flex-1 flex h-full min-h-0 flex-col min-w-0 overflow-hidden">
                    <Suspense fallback={<PageLoading />}>
                        <Routes>
                            {/* Home dashboard for every role */}
                            <Route path="/" element={<HomeView currentUser={currentUser} />} />

                            {(hasRole(currentUser, 'Admin') || hasRole(currentUser, 'Approver')) && (
                                <Route path="/dashboard" element={<DashboardView />} />
                            )}

                            <Route path="/documents" element={<DocumentsListView currentUser={currentUser} />} />
                            <Route path="/documents/:id" element={<DocumentReviewView currentUser={currentUser} theme={theme} onToggleTheme={toggleTheme} />} />
                            <Route path="/profile" element={<ProfileView currentUser={currentUser} />} />

                            {hasRole(currentUser, 'Admin') && (
                                <>
                                    <Route path="/audit-log" element={<AuditLogView />} />
                                    <Route path="/admin" element={<AdminManagementView />} />
                                </>
                            )}
                        </Routes>
                    </Suspense>
                </div>
            </div>
        </Router>
    );
};

export default App;
