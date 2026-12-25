import React, { useEffect, useMemo, useState } from 'react';
import {
    Activity, CheckCircle2, Clock3, Download, FileText, Filter, RefreshCw,
    RotateCcw, Search, UserRound, AlertTriangle, Timer,
} from 'lucide-react';
import { docService } from '../services/docService';
import { hasAuthorSignedToPublish } from '../utils/auditLog';

const rawActionName = (log) => String(log.action_taken || log.action || 'EVENT').replaceAll('_', ' ').toUpperCase();
const hasSignatureMetadata = (event) => Boolean(
    event?.metadata?.signature_image || event?.metadata?.signature_data || event?.metadata?.signature
);
const isReviewerAction = (event) => {
    const action = rawActionName(event);
    const role = String(event.performer_role || event.role_name || '').toLowerCase();
    return isAction(action, ['REVIEW', 'COMMENT']) ||
        (Number(event.from_stage) === 2 && Number(event.to_stage) === 3) ||
        (role.includes('review') && isAction(action, ['APPROVE', 'SIGN']));
};
const isApproverAction = (event) => {
    const action = rawActionName(event);
    const role = String(event.performer_role || event.role_name || '').toLowerCase();
    return (Number(event.from_stage) === 3 && Number(event.to_stage) === 4) ||
        (role.includes('approv') && isAction(action, ['APPROVE', 'SIGN'])) ||
        (!isAuthorPublish(event) && !isReviewerAction(event) && isAction(action, ['APPROVE']));
};
const isAuthorPublish = (event) => {
    const action = rawActionName(event).replaceAll(' ', '_');
    const publishAction = ['APPROVE', 'APPROVED', 'PUBLISH', 'PUBLISHED', 'SUBMIT', 'SUBMITTED', 'RESUBMIT', 'RESUBMITTED'].includes(action);
    const isInitialWorkflowTransition = Number(event.from_stage) === 1 && Number(event.to_stage) === 2;
    return publishAction && (isInitialWorkflowTransition ||
        (event.docAuthorId != null && String(event.performerId) === String(event.docAuthorId)) ||
        String(event.performer_role || event.role_name || '').toLowerCase().includes('author'));
};
const actionName = (event) => {
    if (isAuthorPublish(event)) return hasSignatureMetadata(event) || event.docAuthorSigned ? 'PUBLISH + SIGN' : 'PUBLISH';
    const action = rawActionName(event);
    return action === 'SIGN' ? 'APPROVE' : action;
};
const logDate = (log) => log.created_at || log.timestamp || log.performed_at || null;
const dateInputValue = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};
const displayDate = (value) => value ? new Date(value).toLocaleString() : 'Time unavailable';
const isAction = (action, terms) => terms.some((term) => action.includes(term));

const AdminDocumentProcessView = () => {
    const [users, setUsers] = useState([]);
    const [events, setEvents] = useState([]);
    const [aging, setAging] = useState(null);
    const [bottlenecks, setBottlenecks] = useState([]);
    const [analyticsError, setAnalyticsError] = useState('');
    const [loading, setLoading] = useState(true);
    const [analyticsLoading, setAnalyticsLoading] = useState(true);
    const [analyticsRefreshVersion, setAnalyticsRefreshVersion] = useState(0);
    const [error, setError] = useState('');
    const [userId, setUserId] = useState('');
    const [fromDate, setFromDate] = useState(() => dateInputValue(new Date(Date.now() - 29 * 86400000)));
    const [toDate, setToDate] = useState(() => dateInputValue(new Date()));
    const [actionFilter, setActionFilter] = useState('ALL');
    const [search, setSearch] = useState('');

    const loadReport = async () => {
        setLoading(true);
        setError('');
        try {
            const [userRows, documentRows] = await Promise.all([
                docService.getUsers(),
                docService.getDocuments(),
            ]);
            const details = await Promise.all(documentRows.map(async (document) => {
                try {
                    return await docService.getDocumentById(document.doc_id, { hydrateSignatures: false });
                } catch {
                    return document;
                }
            }));
            const flattened = details.flatMap((document) =>
                (Array.isArray(document.audit_log) ? document.audit_log : []).map((log, index) => ({
                    ...log,
                    reportKey: `${document.doc_id}-${log.id || log.audit_id || index}`,
                    docId: document.doc_id,
                    docTitle: document.title || `Document ${document.doc_id}`,
                    docVersion: document.version,
                    docAuthorId: document.author_id,
                    docAuthorSigned: hasAuthorSignedToPublish(document),
                    performerId: log.performer_id ?? log.user_id ?? log.actor_id ?? '',
                    performerName: log.performer_name || log.user_name || log.actor_name || 'System',
                }))
            ).sort((a, b) => new Date(logDate(b) || 0) - new Date(logDate(a) || 0));
            setUsers(Array.isArray(userRows) ? userRows : userRows?.users || []);
            setEvents(flattened);
        } catch (loadError) {
            setError(loadError.message || 'Could not load document process data.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { loadReport(); }, []);

    useEffect(() => {
        const timer = window.setTimeout(async () => {
            setAnalyticsLoading(true);
            const filters = { user_id: userId, from: fromDate, to: toDate, action: actionFilter, q: search };
            const results = await Promise.allSettled([
                docService.getAnalytics(filters),
                docService.getBottlenecks(filters),
            ]);
            if (results[0].status === 'fulfilled') setAging(results[0].value);
            if (results[1].status === 'fulfilled') {
                const response = results[1].value;
                const rows = Array.isArray(response) ? response : response?.bottlenecks || response?.data || [];
                setBottlenecks(Array.isArray(rows) ? rows : []);
            }
            const failures = results.filter((result) => result.status === 'rejected')
                .map((result) => result.reason?.message).filter(Boolean);
            setAnalyticsError(failures.length ? failures.join(' · ') : '');
            setAnalyticsLoading(false);
        }, search.trim() ? 300 : 0);
        return () => window.clearTimeout(timer);
    }, [userId, fromDate, toDate, actionFilter, search, analyticsRefreshVersion]);

    const filteredEvents = useMemo(() => {
        const term = search.trim().toLowerCase();
        return events.filter((event) => {
            const date = logDate(event);
            const day = date ? dateInputValue(new Date(date)) : '';
            const action = rawActionName(event);
            const authorPublish = isAuthorPublish(event);
            const selectedUser = users.find((user) => String(user.user_id) === userId);
            const matchesUser = !userId || String(event.performerId) === userId ||
                String(event.performerName).toLowerCase() === String(selectedUser?.full_name || selectedUser?.name || '').toLowerCase();
            const matchesFrom = !fromDate || !day || day >= fromDate;
            const matchesTo = !toDate || !day || day <= toDate;
            const matchesAction = actionFilter === 'ALL' ||
                (actionFilter === 'PUBLISH' && authorPublish && !hasSignatureMetadata(event)) ||
                (actionFilter === 'PUBLISH_SIGN' && authorPublish && (hasSignatureMetadata(event) || event.docAuthorSigned)) ||
                (actionFilter === 'REVIEWED' && isReviewerAction(event)) ||
                (actionFilter === 'APPROVE' && !authorPublish && isApproverAction(event)) ||
                (actionFilter === 'SIGNER_REMOVED' && isAction(action, ['SIGNER REMOVED', 'SIGNER_REMOVED'])) ||
                (actionFilter === 'RETURNED' && isAction(action, ['RETURN', 'DECLINE', 'REJECT']));
            const matchesSearch = !term || [event.docTitle, event.docId, event.performerName, action, event.comments]
                .some((value) => String(value || '').toLowerCase().includes(term));
            return matchesUser && matchesFrom && matchesTo && matchesAction && matchesSearch;
        });
    }, [events, userId, fromDate, toDate, actionFilter, search]);

    const metrics = useMemo(() => ({
        total: filteredEvents.length,
        created: filteredEvents.filter(isAuthorPublish).length,
        approved: filteredEvents.filter((event) => !isAuthorPublish(event) && isApproverAction(event)).length,
        returned: filteredEvents.filter((event) => isAction(actionName(event), ['RETURN', 'DECLINE', 'REJECT'])).length,
    }), [filteredEvents]);
    const agingMetrics = aging?.summary_metrics || aging?.summary || aging || {};
    const totalActive = agingMetrics.total_active_docs ?? agingMetrics.total_active ?? agingMetrics.active_documents ?? '—';
    const totalOverdue = agingMetrics.total_overdue ?? agingMetrics.overdue_documents ?? '—';
    const averageCycle = agingMetrics.avg_total_cycle_time ?? agingMetrics.avg_cycle_time ?? agingMetrics.average_cycle_days ?? '—';

    const exportCsv = () => {
        const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
        const rows = [
            ['Timestamp', 'User', 'Action', 'Document ID', 'Document title', 'Notes'],
            ...filteredEvents.map((event) => [
                displayDate(logDate(event)), event.performerName, actionName(event),
                event.docId, event.docTitle, event.comments || '',
            ]),
        ];
        const blob = new Blob([rows.map((row) => row.map(quote).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `document-process-report-${dateInputValue(new Date())}.csv`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const cards = [
        { label: 'Workflow events', value: metrics.total, icon: Activity, tone: 'text-primary bg-blue-50' },
        { label: 'Created / published', value: metrics.created, icon: FileText, tone: 'text-violet-600 bg-violet-50' },
        { label: 'Approvals', value: metrics.approved, icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50' },
        { label: 'Returned or declined', value: metrics.returned, icon: RotateCcw, tone: 'text-amber-600 bg-amber-50' },
    ];

    return (
        <main className="flex-1 min-h-0 overflow-y-auto bg-[#F8FAFC]">
            <header className="sticky top-0 z-10 flex flex-col gap-4 border-b border-slate-200/80 bg-white px-8 py-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <div className="mb-1.5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        <span>Governance</span><span>/</span><span className="text-slate-600">Dashboard</span>
                    </div>
                    <h1 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-800">
                        <Activity size={20} className="text-primary" /> Dashboard
                    </h1>
                    <p className="mt-1 text-xs text-slate-500">Review document workflow activity by user and date.</p>
                </div>
                <div className="flex gap-2">
                    <button onClick={() => { loadReport(); setAnalyticsRefreshVersion((version) => version + 1); }} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 shadow-sm hover:bg-slate-50 disabled:opacity-60">
                        <RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Refresh
                    </button>
                    <button onClick={exportCsv} disabled={!filteredEvents.length} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white shadow-sm hover:bg-primary/90 disabled:opacity-50">
                        <Download size={14} /> Export CSV
                    </button>
                </div>
            </header>

            <section className="space-y-5 p-6 lg:p-8">
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {cards.map(({ label, value, icon: Icon, tone }) => (
                        <article key={label} className="flex items-center gap-4 rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
                            <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${tone}`}><Icon size={20} /></div>
                            <div><div className="text-2xl font-bold tabular-nums text-slate-800">{loading ? '—' : value}</div><div className="mt-0.5 text-[11px] font-semibold text-slate-500">{label}</div></div>
                        </article>
                    ))}
                </div>

                <section className="grid gap-5 xl:grid-cols-2">
                    <article className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
                        <div className="mb-4 flex items-center gap-2"><Timer size={17} className="text-primary" /><h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">Document aging</h2></div>
                        <div className="grid grid-cols-3 gap-3">
                            {[
                                { label: 'Active', value: totalActive, color: 'text-blue-700' },
                                { label: 'Overdue', value: totalOverdue, color: 'text-red-600' },
                                { label: 'Avg. cycle', value: averageCycle === '—' ? '—' : `${averageCycle} days`, color: 'text-violet-700' },
                            ].map((item) => <div key={item.label} className="rounded-lg bg-slate-50 p-3"><div className={`text-xl font-bold tabular-nums ${item.color}`}>{loading || analyticsLoading ? '—' : item.value}</div><div className="mt-1 text-[10px] font-semibold text-slate-500">{item.label}</div></div>)}
                        </div>
                        {Array.isArray(aging?.aging_buckets) && aging.aging_buckets.length > 0 && <div className="mt-4 space-y-2">{aging.aging_buckets.map((bucket, index) => <div key={`${bucket.label || bucket.name || index}`} className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px]"><span className="text-slate-600">{bucket.label || bucket.name || bucket.range || `Bucket ${index + 1}`}</span><span className="font-bold tabular-nums text-slate-800">{bucket.count ?? bucket.total ?? 0}</span></div>)}</div>}
                    </article>

                    <article className="overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><div className="flex items-center gap-2"><AlertTriangle size={16} className="text-amber-600" /><h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">Workflow bottlenecks</h2></div><span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">{bottlenecks.length} items</span></div>
                        {analyticsLoading ? <div className="p-7 text-center text-xs text-slate-400">Updating analytics…</div> : bottlenecks.length === 0 ? <div className="p-7 text-center text-xs text-slate-400">No bottleneck items returned.</div> : <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto">{bottlenecks.map((item, index) => <div key={item.doc_id || item.document_id || index} className="flex items-center justify-between gap-4 px-5 py-3"><div className="min-w-0"><div className="truncate text-xs font-semibold text-slate-700">{item.title || item.document_title || `Document ${item.doc_id || item.document_id || ''}`}</div><div className="mt-0.5 truncate text-[10px] text-slate-400">{item.current_holder || item.owner_name || item.bottleneck_stage || item.stage || item.department || 'Workflow stage unavailable'}</div></div><div className="shrink-0 rounded-md bg-amber-50 px-2 py-1 text-[10px] font-bold tabular-nums text-amber-700">{item.days_pending != null ? `${item.days_pending}d` : item.age_days != null ? `${item.age_days}d` : item.waiting_days != null ? `${item.waiting_days}d` : 'Pending'}</div></div>)}</div>}
                    </article>
                </section>
                {analyticsError && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">Analytics could not load: {analyticsError}. Ask the backend team to grant this admin user the analytics permission.</div>}

                <section className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
                    <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-700"><Filter size={15} className="text-primary" /> Report filters</div>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            User
                            <select value={userId} onChange={(event) => setUserId(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium normal-case tracking-normal text-slate-700 outline-none focus:border-primary">
                                <option value="">All users</option>
                                {users.map((user) => <option key={user.user_id} value={String(user.user_id)}>{user.full_name || user.name || user.email}</option>)}
                            </select>
                        </label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">From date<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700 outline-none focus:border-primary" /></label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">To date<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700 outline-none focus:border-primary" /></label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            Process action
                            <select value={actionFilter} onChange={(event) => setActionFilter(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium normal-case tracking-normal text-slate-700 outline-none focus:border-primary">
                                <option value="ALL">All actions</option><option value="PUBLISH">Publish</option><option value="PUBLISH_SIGN">Publish + Sign</option><option value="REVIEWED">Reviewed</option><option value="APPROVE">Approve</option><option value="SIGNER_REMOVED">Signer Removed</option><option value="RETURNED">Returned / declined</option>
                            </select>
                        </label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                            Search
                            <div className="relative mt-1.5"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Document or user" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-xs font-medium normal-case tracking-normal text-slate-700 outline-none placeholder:text-slate-400 focus:border-primary" /></div>
                        </label>
                    </div>
                </section>

                {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">{error}</div>}

                <section className="overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
                    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                        <div><h2 className="text-sm font-bold text-slate-800">Workflow activity</h2><p className="mt-1 text-[11px] text-slate-500">{filteredEvents.length} matching event{filteredEvents.length === 1 ? '' : 's'}</p></div>
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400"><Clock3 size={13} /> Newest first</div>
                    </div>
                    {loading ? <div className="p-12 text-center text-xs font-medium text-slate-400">Loading document process…</div> : filteredEvents.length === 0 ? (
                        <div className="flex flex-col items-center gap-2 px-6 py-14 text-center"><UserRound size={28} className="text-slate-300" /><h3 className="text-sm font-bold text-slate-700">No matching workflow events</h3><p className="max-w-md text-xs text-slate-500">Try widening the date range or clearing a filter. Events come from document audit history.</p></div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[760px] text-left">
                                <thead><tr className="border-b border-slate-100 bg-slate-50/70 text-[9px] font-bold uppercase tracking-wider text-slate-400"><th className="px-5 py-3">Time</th><th className="px-5 py-3">User</th><th className="px-5 py-3">Action</th><th className="px-5 py-3">Document</th><th className="px-5 py-3">Stage / notes</th></tr></thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredEvents.map((event) => (
                                        <tr key={event.reportKey} className="hover:bg-slate-50/60">
                                            <td className="whitespace-nowrap px-5 py-3.5 text-[11px] text-slate-500">{displayDate(logDate(event))}</td>
                                            <td className="px-5 py-3.5"><div className="flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-50 text-[10px] font-bold text-primary">{event.performerName.slice(0, 1).toUpperCase()}</span><span className="text-xs font-semibold text-slate-700">{event.performerName}</span></div></td>
                                            <td className="px-5 py-3.5"><span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[9px] font-bold tracking-wide text-slate-600">{actionName(event)}</span></td>
                                            <td className="px-5 py-3.5"><div className="text-xs font-semibold text-slate-700">{event.docTitle}</div><div className="mt-0.5 text-[10px] text-slate-400">ID: {event.docId}{event.docVersion ? ` · v${event.docVersion}` : ''}</div></td>
                                            <td className="max-w-xs px-5 py-3.5 text-[11px] text-slate-500"><div>{event.to_stage != null ? `Stage ${event.from_stage ?? '—'} → ${event.to_stage}` : event.stage_name || '—'}</div>{event.comments && <div className="mt-1 truncate" title={event.comments}>{event.comments}</div>}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>
                <p className="px-1 text-[10px] text-slate-400">This screen currently filters audit events loaded from existing document APIs. The backend can later accept these filters directly for faster reporting.</p>
            </section>
        </main>
    );
};

export default AdminDocumentProcessView;
