import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { docService } from '../services/docService';

const DEFAULT_REMINDERS = [14, 7, 1];
const DURATION_FIELDS = [
    ['review_sla_days', 'Review duration'],
    ['approval_sla_days', 'Approval duration'],
    ['returned_sla_days', 'Returned document duration'],
];

const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10';

const SlaConfigModal = ({ department, isGlobal = false, onClose, onSaved }) => {
    const departmentId = department?.dept_id;
    const [form, setForm] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [loadAttempt, setLoadAttempt] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        setForm(null);
        const request = isGlobal ? docService.getGlobalSla() : docService.getDepartmentSla(departmentId);
        request.then((response) => {
            if (cancelled) return;
            const config = response?.config ?? response?.sla ?? response?.data ?? response;
            if (!config || !DURATION_FIELDS.every(([key]) => config[key] != null)) {
                throw new Error('The server returned an unexpected SLA configuration.');
            }
            const reminders = config.reminder_days_before ?? DEFAULT_REMINDERS;
            if (!Array.isArray(reminders) || reminders.length !== 3) {
                throw new Error('The server returned an unexpected reminder schedule.');
            }
            setForm({
                ...Object.fromEntries(DURATION_FIELDS.map(([key]) => [key, String(config[key])])),
                reminder_days_before: reminders.map(String),
            });
        }).catch((err) => {
            if (!cancelled) setError(err.message || 'Could not load SLA settings.');
        }).finally(() => {
            if (!cancelled) setLoading(false);
        });
        return () => { cancelled = true; };
    }, [departmentId, isGlobal, loadAttempt]);

    const save = async (event) => {
        event.preventDefault();
        const durations = Object.fromEntries(DURATION_FIELDS.map(([key]) => [key, Number(form[key])]));
        const reminders = form.reminder_days_before.map(Number);
        if (!Object.values(durations).every((value) => Number.isInteger(value) && value > 0) ||
            reminders.length !== 3 || !reminders.every((value) => Number.isInteger(value) && value > 0)) {
            setError('Enter a positive whole number of days for each duration and all three reminders.');
            return;
        }
        if (new Set(reminders).size !== 3) {
            setError('Enter three distinct reminder offsets.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const payload = {
                ...durations,
                reminder_days_before: reminders,
            };
            if (isGlobal) await docService.updateGlobalSla(payload);
            else await docService.updateDepartmentSla(departmentId, payload);
            onSaved();
        } catch (err) {
            setError(err.message || 'Could not save SLA settings.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
            <section role="dialog" aria-modal="true" aria-labelledby="department-sla-title" className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
                <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                        <h2 id="department-sla-title" className="text-lg font-bold text-slate-800">{isGlobal ? 'Global fallback SLA' : 'Department SLA'}</h2>
                        <p className="mt-1 text-sm text-slate-500">{isGlobal ? 'Used when no department configuration applies.' : department.name}</p>
                    </div>
                    <button type="button" aria-label="Close" disabled={saving} onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
                </div>
                {loading ? <p className="text-sm text-slate-500">Loading SLA settings...</p> : !form ? (
                    <div>
                        <p role="alert" className="text-sm text-ruby">{error}</p>
                        <button type="button" onClick={() => setLoadAttempt((value) => value + 1)} className="mt-3 text-sm font-semibold text-primary">Try again</button>
                    </div>
                ) : (
                    <form onSubmit={save}>
                        <div className="grid gap-4 sm:grid-cols-2">
                            {DURATION_FIELDS.map(([key, label]) => (
                                <label key={key} className="space-y-1.5 text-xs font-semibold text-slate-600">
                                    <span>{label} (days)</span>
                                    <input type="number" min="1" step="1" required className={inputClass} value={form[key]}
                                        onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
                                </label>
                            ))}
                        </div>
                        <fieldset className="mt-5">
                            <legend className="text-xs font-semibold text-slate-600">Reminder days before deadline</legend>
                            <div className="mt-2 grid grid-cols-3 gap-3">
                                {form.reminder_days_before.map((value, index) => (
                                    <input key={index} aria-label={`Reminder ${index + 1} in days`} type="number" min="1" step="1" required
                                        className={inputClass} value={value} onChange={(event) => {
                                            const reminders = [...form.reminder_days_before];
                                            reminders[index] = event.target.value;
                                            setForm({ ...form, reminder_days_before: reminders });
                                        }} />
                                ))}
                            </div>
                        </fieldset>
                        {error && <p role="alert" className="mt-4 text-sm text-ruby">{error}</p>}
                        <div className="mt-6 flex justify-end gap-2">
                            <button type="button" disabled={saving} onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button>
                            <button type="submit" disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving...' : 'Save SLA'}</button>
                        </div>
                    </form>
                )}
            </section>
        </div>
    );
};

export default SlaConfigModal;
