import React from 'react';
import { Moon, Sun } from 'lucide-react';

const ThemeToggle = ({ theme, onToggle, className = '' }) => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    const Icon = theme === 'dark' ? Sun : Moon;

    return (
        <button
            type="button"
            onClick={onToggle}
            aria-label={`Switch to ${nextTheme} mode`}
            aria-pressed={theme === 'dark'}
            title={`Switch to ${nextTheme} mode`}
            className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 p-0 text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 ${className}`}
        >
            <Icon size={15} aria-hidden="true" />
        </button>
    );
};

export default ThemeToggle;
