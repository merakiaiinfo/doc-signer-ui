import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { docService } from '../services/docService';

const SlaScheduleModal = ({ onClose, onSaved }) => {
    const [time, setTime] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        setTime(null);
        docService.getSlaSchedule().then((response) => {
            if (cancelled) return;
            const schedule = response?.schedule ?? response?.data ?? response;
            if (!validTime(schedule?.run_at)) throw new Error('The server returned an unexpected schedule.');
            setTime(schedule.run_at);
        }).catch((err) => {
            if (!cancelled) setError(err.message || 'Could not load the SLA schedule.');
        }).finally(() => {
            if (!cancelled) setLoading(false);
        });
        return () => { cancelled = true; };
    }, [attempt]);

    const save = async (event) => {
        event.preventDefault();
        if (!validTime(time)) {
            setError('Enter a valid time in HH:mm format.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            await docService.updateSlaSchedule({ run_at: time });
            onSaved();
        } catch (err) {
            setError(err.message || 'Could not save the SLA schedule.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
            <section role="dialog" aria-modal="true" aria-labelledby="sla-schedule-title" className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
                <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                        <h2 id="sla-schedule-title" className="text-lg font-bold text-slate-800">Daily SLA alert schedule</h2>
                        <p className="mt-1 text-sm text-slate-500">The time uses the server's local timezone.</p>
                    </div>
                    <button type="button" aria-label="Close" disabled={saving} onClick={onClose} className="rounded p-1 text-slate-500"><X size={18} /></button>
                </div>
                {loading ? <p className="text-sm text-slate-500">Loading schedule...</p> : time === null ? (
                    <div>
                        <p role="alert" className="text-sm text-ruby">{error}</p>
                        <button type="button" onClick={() => setAttempt((value) => value + 1)} className="mt-3 text-sm font-semibold text-primary">Try again</button>
                    </div>
                ) : (
                    <form onSubmit={save}>
                        <label className="block space-y-1.5 text-xs font-semibold text-slate-600">
                            <span>Daily run time</span>
                            <input type="time" step="60" required value={time} onChange={(event) => setTime(event.target.value)}
                                className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800" />
                        </label>
                        {error && <p role="alert" className="mt-4 text-sm text-ruby">{error}</p>}
                        <div className="mt-6 flex justify-end gap-2">
                            <button type="button" disabled={saving} onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button>
                            <button type="submit" disabled={saving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving...' : 'Save schedule'}</button>
                        </div>
                    </form>
                )}
            </section>
        </div>
    );
};

const validTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

export default SlaScheduleModal;
