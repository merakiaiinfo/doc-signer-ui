import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, UserPlus, X } from 'lucide-react';
import { docService } from '../services/docService';

const ReplaceSignerModal = ({ document, signer, signers, onCancel, onReplace, busy = false }) => {
    const [available, setAvailable] = useState([]);
    const [selectedId, setSelectedId] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const stage = Number(document?.current_stage_id);
    const role = stage === 2 ? 'Reviewer' : stage === 3 ? 'Approver' : '';

    useEffect(() => {
        let cancelled = false;
        docService.getSigners()
            .then((users) => {
                if (cancelled) return;
                const assignedIds = new Set((signers || []).map((item) => String(item.user_id)));
                const candidates = (Array.isArray(users) ? users : []).filter((user) => {
                    const userRole = String(user.role_name || user.role || user.roles || user.role_names || '').toLowerCase();
                    const roleMatches = role === 'Reviewer' ? userRole.includes('review') : userRole.includes('approv');
                    return roleMatches && !assignedIds.has(String(user.user_id));
                });
                setAvailable(candidates);
                if (!candidates.length) setError(`No unassigned ${role.toLowerCase()}s are available.`);
            })
            .catch((loadError) => {
                if (!cancelled) setError(loadError.message || 'Could not load eligible replacement signers.');
            })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [role, signers]);

    const selected = useMemo(() => available.find((user) => String(user.user_id) === selectedId), [available, selectedId]);
    if (!role) return null;

    return (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="replace-signer-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600"><AlertTriangle size={19} /></div><div><h2 id="replace-signer-title" className="text-base font-bold text-slate-800">Replace the only stage signer</h2><p className="mt-1 text-xs leading-5 text-red-600">Choose a new {role.toLowerCase()} before removing <strong className="font-semibold">{signer?.full_name || signer?.name || 'the current signer'}</strong>.</p></div></div>
                    <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50" aria-label="Close"><X size={18} /></button>
                </div>
                <label className="mt-5 block text-[10px] font-bold uppercase tracking-wide text-slate-500">New {role}
                    <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)} disabled={loading || busy || available.length === 0} className="mt-2 block w-full rounded-lg border border-slate-200 bg-white px-3 py-3 text-sm font-medium text-slate-700 outline-none focus:border-primary disabled:bg-slate-50">
                        <option value="">{loading ? 'Loading eligible signers…' : `Select a ${role.toLowerCase()}`}</option>
                        {available.map((user) => <option key={user.user_id} value={String(user.user_id)}>{user.full_name || user.name || user.email}{user.email ? ` · ${user.email}` : ''}</option>)}
                    </select>
                </label>
                {error && <p role="alert" className="mt-3 text-xs font-medium text-amber-700">{error}</p>}
                <div className="mt-6 flex justify-end gap-2">
                    <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
                    <button type="button" onClick={() => selected && onReplace(selected)} disabled={!selected || loading || busy} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-xs font-bold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"><UserPlus size={14} />{busy ? 'Replacing…' : 'Add replacement & remove'}</button>
                </div>
            </section>
        </div>
    );
};

export default ReplaceSignerModal;
