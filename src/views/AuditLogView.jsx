import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { History, Search, Download, ShieldCheck, Mail, FileText, CheckCircle2, Clock, Filter, AlertTriangle, Timer } from 'lucide-react';
import { docService } from '../services/docService';

const AUDIT_LOG_PAGE_SIZE = 50;
const actionOf = (log) => String(log.action_taken || log.action || '').toUpperCase().replaceAll('_', ' ');
const hasSignature = (log) => Boolean(
    log?.has_author_signature ||
    log?.metadata?.signature_image ||
    log?.metadata?.signature_data
);
const isAuthorPublish = (log) => ['APPROVE', 'APPROVED', 'PUBLISH', 'PUBLISHED', 'SUBMIT', 'SUBMITTED', 'RESUBMIT', 'RESUBMITTED'].includes(actionOf(log).replaceAll(' ', '_')) &&
    ((Number(log.from_stage) === 1 && Number(log.to_stage) === 2) ||
        (log.docAuthorId != null && String(log.performer_id ?? log.user_id) === String(log.docAuthorId)));
const isReviewAction = (log) => ['REVIEW', 'COMMENT'].some((term) => actionOf(log).includes(term)) ||
    (Number(log.from_stage) === 2 && Number(log.to_stage) === 3);
const dayValue = (value) => value ? new Date(value).toISOString().slice(0, 10) : '';
const normalizeAuditEvent = (event) => ({
    ...event,
    docTitle: event.title,
    docId: event.doc_id,
    docVersion: event.version,
    docAuthorId: event.author_id,
    docAuthorSigned: Boolean(event.has_author_signature),
});
const matchesActionFilter = (log, actionFilter) => {
    const action = actionOf(log);
    const authorPublish = isAuthorPublish(log);
    const authorSign = authorPublish && hasSignature(log);
    if (actionFilter === 'ALL') return true;
    if (actionFilter === 'PUBLISH') return authorPublish && !authorSign;
    if (actionFilter === 'PUBLISH_SIGN') return authorSign;
    if (actionFilter === 'VIEW') return ['VIEW', 'OPEN'].some((item) => action.includes(item));
    if (actionFilter === 'REVIEWED') return isReviewAction(log);
    if (actionFilter === 'APPROVE') return !authorPublish && !isReviewAction(log) && action.includes('APPROVE');
    if (actionFilter === 'SIGNER_REMOVED') return action.includes('SIGNER REMOVED');
    if (actionFilter === 'RETURNED') return ['RETURN', 'RETURNED', 'DECLINE', 'REJECT'].some((item) => action.includes(item));
    return true;
};
const auditActionQuery = (actionFilter) => {
    if (actionFilter === 'APPROVE') return 'APPROVED';
    if (actionFilter === 'SIGNER_REMOVED') return 'SIGNER_REMOVED';
    return '';
};
const getDurationLabel = (duration) => {
    if (typeof duration === 'string') return duration;
    if (!duration || typeof duration !== 'object') return '-';
    const entries = Object.entries(duration);
    return entries.length ? entries.map(([unit, value]) => `${value}${unit[0]}`).join(' ') : '0s';
};
const getPriorReturnTimesByDocument = (events) => {
    const timesByDocument = new Map();
    events.forEach((event) => {
        const action = String(event.action_taken || event.action || '').toUpperCase();
        if (!['RETURN', 'RETURNED', 'RETURNED_FOR_FIX'].includes(action)) return;
        const docId = String(event.docId);
        const timestamp = new Date(event.created_at || event.timestamp).getTime();
        if (!Number.isFinite(timestamp)) return;
        const times = timesByDocument.get(docId) || [];
        times.push(timestamp);
        timesByDocument.set(docId, times);
    });
    return timesByDocument;
};
const getAuditDisplayAction = (log, priorReturnTimesByDocument) => {
    const action = String(log.action_taken || log.action || '').toUpperCase();
    const logTime = new Date(log.created_at || log.timestamp).getTime();
    const hasPriorReturn = (priorReturnTimesByDocument.get(String(log.docId)) || [])
        .some((timestamp) => timestamp < logTime);
    const isResubmit = log.is_resubmission === true ||
        (hasPriorReturn && Number(log.from_stage) === 1 && Number(log.to_stage) === 2 &&
            ['APPROVE', 'APPROVED'].includes(action));
    return isResubmit
        ? (hasSignature(log) ? 'SIGN+RESUBMIT' : 'APPROVE+RESUBMIT')
        : action;
};

const AuditLogView = () => {
    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [hasMore, setHasMore] = useState(false);
    const [nextCursor, setNextCursor] = useState(null);
    const [auditError, setAuditError] = useState('');
    const [loadMoreError, setLoadMoreError] = useState('');
    const [exporting, setExporting] = useState(false);
    const [exportError, setExportError] = useState('');
    const [userDirectory, setUserDirectory] = useState([]);
    const [userDirectoryError, setUserDirectoryError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedUser, setSelectedUser] = useState('');
    const [fromDate, setFromDate] = useState(() => dayValue(new Date(Date.now() - 29 * 86400000)));
    const [toDate, setToDate] = useState(() => dayValue(new Date()));
    const [actionFilter, setActionFilter] = useState('ALL');
    const [agingData, setAgingData] = useState(null);
    const [bottlenecks, setBottlenecks] = useState([]);
    const [analyticsLoading, setAnalyticsLoading] = useState(true);
    const [analyticsError, setAnalyticsError] = useState('');
    const priorReturnTimesByDocument = useMemo(() => getPriorReturnTimesByDocument(logs), [logs]);
    const auditRequestIdRef = useRef(0);
    const loadingMoreRef = useRef(false);
    const loadMoreControllerRef = useRef(null);
    const scrollContainerRef = useRef(null);
    const loadMoreSentinelRef = useRef(null);

    useEffect(() => {
        let cancelled = false;
        docService.getUsers()
            .then((result) => {
                if (cancelled) return;
                const users = Array.isArray(result) ? result : result?.users;
                if (!Array.isArray(users)) {
                    throw new Error('User directory API returned an invalid response.');
                }
                setUserDirectory(users);
                setUserDirectoryError('');
            })
            .catch((error) => {
                if (!cancelled) {
                    setUserDirectoryError(error.message || 'Could not load user filter options.');
                }
            });
        return () => { cancelled = true; };
    }, []);

    const auditFilters = useMemo(() => ({
        user_id: selectedUser,
        from: fromDate,
        to: toDate,
        action: auditActionQuery(actionFilter),
        q: searchTerm,
    }), [selectedUser, fromDate, toDate, actionFilter, searchTerm]);

    useEffect(() => {
        const requestId = ++auditRequestIdRef.current;
        const controller = new AbortController();
        loadMoreControllerRef.current?.abort();
        loadMoreControllerRef.current = null;
        loadingMoreRef.current = false;
        setLoading(true);
        setLoadingMore(false);
        setAuditError('');
        setLoadMoreError('');
        setLogs([]);
        setNextCursor(null);
        setHasMore(false);
        scrollContainerRef.current?.scrollTo({ top: 0 });

        const timer = window.setTimeout(async () => {
            try {
                const page = await docService.getAuditLogs(
                    { ...auditFilters, page_size: AUDIT_LOG_PAGE_SIZE },
                    { signal: controller.signal }
                );
                if (requestId !== auditRequestIdRef.current) return;
                setLogs(page.events.map(normalizeAuditEvent));
                setNextCursor(page.next_cursor);
                setHasMore(page.has_more);
            } catch (error) {
                if (!controller.signal.aborted && requestId === auditRequestIdRef.current) {
                    setAuditError(error.message || 'Could not load audit events.');
                }
            } finally {
                if (!controller.signal.aborted && requestId === auditRequestIdRef.current) {
                    setLoading(false);
                }
            }
        }, searchTerm.trim() ? 300 : 0);

        return () => {
            window.clearTimeout(timer);
            controller.abort();
            if (requestId === auditRequestIdRef.current) {
                auditRequestIdRef.current += 1;
            }
        };
    }, [auditFilters, searchTerm]);

    const loadMore = useCallback(async () => {
        if (!hasMore || !nextCursor || loading || loadingMoreRef.current) return;

        const requestId = auditRequestIdRef.current;
        const controller = new AbortController();
        loadingMoreRef.current = true;
        loadMoreControllerRef.current = controller;
        setLoadingMore(true);
        setLoadMoreError('');
        try {
            const page = await docService.getAuditLogs(
                { ...auditFilters, page_size: AUDIT_LOG_PAGE_SIZE, cursor: nextCursor },
                { signal: controller.signal }
            );
            if (controller.signal.aborted || requestId !== auditRequestIdRef.current) return;
            setLogs((current) => {
                const existingIds = new Set(current.map((log) => String(log.log_id)));
                const newEvents = page.events
                    .map(normalizeAuditEvent)
                    .filter((log) => !existingIds.has(String(log.log_id)));
                return [...current, ...newEvents];
            });
            setNextCursor(page.next_cursor);
            setHasMore(page.has_more);
        } catch (error) {
            if (!controller.signal.aborted && requestId === auditRequestIdRef.current) {
                setLoadMoreError(error.message || 'Could not load more audit events.');
            }
        } finally {
            if (requestId === auditRequestIdRef.current) {
                loadingMoreRef.current = false;
                loadMoreControllerRef.current = null;
                setLoadingMore(false);
            }
        }
    }, [hasMore, nextCursor, loading, auditFilters]);

    useEffect(() => {
        const root = scrollContainerRef.current;
        const sentinel = loadMoreSentinelRef.current;
        if (!root || !sentinel || !hasMore || loading || loadingMore || loadMoreError) return undefined;

        const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) loadMore();
        }, { root, rootMargin: '250px 0px' });
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [hasMore, loading, loadingMore, loadMoreError, loadMore]);

    useEffect(() => {
        const timer = window.setTimeout(async () => {
            setAnalyticsLoading(true);
            setAnalyticsError('');
            const filters = {
                user_id: /^\d+$/.test(selectedUser) ? selectedUser : '',
                from: fromDate,
                to: toDate,
                action: actionFilter,
                q: searchTerm,
            };
            const results = await Promise.allSettled([
                docService.getAnalytics(filters),
                docService.getBottlenecks(filters),
            ]);
            if (results[0].status === 'fulfilled') setAgingData(results[0].value);
            if (results[1].status === 'fulfilled') {
                const result = results[1].value;
                const rows = Array.isArray(result) ? result : result?.bottlenecks || result?.data || [];
                setBottlenecks(Array.isArray(rows) ? rows : []);
            }
            const errors = results.filter((result) => result.status === 'rejected')
                .map((result) => result.reason?.message).filter(Boolean);
            setAnalyticsError(errors.join(' · '));
            setAnalyticsLoading(false);
        }, searchTerm.trim() ? 300 : 0);
        return () => window.clearTimeout(timer);
    }, [selectedUser, fromDate, toDate, actionFilter, searchTerm]);

    const filteredLogs = useMemo(
        () => logs.filter((log) => matchesActionFilter(log, actionFilter)),
        [logs, actionFilter]
    );

    const performers = useMemo(() => {
        const options = new Map();
        userDirectory.forEach((user) => {
            if (user.user_id == null) return;
            const value = String(user.user_id);
            options.set(value, {
                value,
                label: user.full_name || user.name || user.email || `User ${value}`,
            });
        });
        logs.forEach((log) => {
            const id = log.performer_id ?? log.user_id;
            if (id == null) return;
            const value = String(id);
            if (!options.has(value)) {
                options.set(value, {
                    value,
                    label: log.performer_name || `User ${value}`,
                });
            }
        });
        return [...options.values()];
    }, [logs, userDirectory]);

    const handleExport = async () => {
        setExporting(true);
        setExportError('');
        try {
            const allEvents = (await docService.getAllAuditLogs({
                ...auditFilters,
                action: '',
            })).map(normalizeAuditEvent);
            const priorReturnTimes = getPriorReturnTimesByDocument(allEvents);
            const exportRows = allEvents.filter((log) => matchesActionFilter(log, actionFilter));
            const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
            const rows = [
                ['Timestamp', 'Document ID', 'Document Title', 'Performer', 'Action', 'Duration', 'Comments'],
                ...exportRows.map((log) => [
                    new Date(log.created_at || log.timestamp).toLocaleString(),
                    log.docId,
                    log.docTitle,
                    log.performer_name || 'System',
                    getAuditDisplayAction(log, priorReturnTimes),
                    getDurationLabel(log.duration_in_stage),
                    log.comments && !String(log.comments).toLowerCase().includes('lifecycle')
                        ? log.comments
                        : '-',
                ]),
            ];
            const csvContent = rows.map((row) => row.map(csvCell).join(',')).join('\n');
            const encodedUri = `data:text/csv;charset=utf-8,${encodeURIComponent(csvContent)}`;
            const link = document.createElement('a');
            link.setAttribute('href', encodedUri);
            link.setAttribute('download', `doc_signer_system_ledger_${new Date().toISOString().split('T')[0]}.csv`);
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        } catch (error) {
            setExportError(error.message || 'Could not export the audit log.');
        } finally {
            setExporting(false);
        }
    };

    if (loading) return (
        <div className="flex-1 flex items-center justify-center bg-slate-50 min-h-[400px]">
            <div className="flex flex-col items-center gap-3">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-primary"></div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Retrieving System Ledger...</span>
            </div>
        </div>
    );

    return (
        <div className="audit-log-view flex-1 flex flex-col min-h-0 bg-[#F8FAFC]">
            
            {/* Header */}
            <header className="audit-log-header sticky top-0 z-10 bg-white border-b border-slate-200/80 px-8 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 select-none shrink-0">
                <div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-400 mb-1.5 font-bold uppercase tracking-wider">
                        <span>Ledger</span>
                        <span>/</span>
                        <span className="text-slate-600">Audit Audit History</span>
                    </div>
                    <h1 className="text-xl font-bold text-slate-800 tracking-tight leading-tight flex items-center gap-2">
                        System Audit Ledger
                    </h1>
                    <div className="flex items-center gap-2 mt-1.5">
                        <span className="flex items-center gap-1 bg-emerald/5 text-emerald px-2 py-0.5 rounded text-[9px] font-black border border-emerald/10 uppercase tracking-widest">
                            <ShieldCheck size={12} className="fill-emerald/20" /> SOC 2 AUDITED
                        </span>
                        <p className="text-xs text-slate-500 font-medium">Immutable cryptographically-sealed transaction ledger of all workflow state actions.</p>
                    </div>
                </div>
                <div>
                    <button 
                        onClick={handleExport}
                        disabled={exporting}
                        className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-650 hover:bg-slate-50 transition-colors flex items-center gap-1.5 shadow-sm disabled:cursor-wait disabled:opacity-60"
                    >
                        <Download size={14} /> {exporting ? 'Preparing CSV…' : 'Export CSV Ledger'}
                    </button>
                </div>
            </header>

            {/* Content Container */}
            <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-8 space-y-6">

                <section className="grid gap-4 xl:grid-cols-2">
                    <article className="audit-log-panel rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
                        <div className="mb-4 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600"><Timer size={16} className="text-primary" /> Document aging</div>
                        <div className="grid grid-cols-3 gap-3">
                            {[
                                { label: 'Active', value: agingData?.summary_metrics?.total_active_docs ?? agingData?.summary_metrics?.total_active ?? '—' },
                                { label: 'Overdue', value: agingData?.summary_metrics?.total_overdue ?? '—' },
                                { label: 'Average cycle', value: agingData?.summary_metrics?.avg_total_cycle_time ?? agingData?.summary_metrics?.avg_cycle_time ?? '—' },
                            ].map((metric) => <div key={metric.label} className="rounded-lg bg-slate-50 p-3"><div className="text-xl font-bold tabular-nums text-slate-800">{analyticsLoading ? '—' : metric.value}</div><div className="mt-1 text-[10px] font-semibold text-slate-500">{metric.label}</div></div>)}
                        </div>
                    </article>
                    <article className="audit-log-panel overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600"><AlertTriangle size={15} className="text-amber-600" /> Workflow bottlenecks</div><span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">{bottlenecks.length}</span></div>
                        {analyticsLoading ? <p className="px-5 py-6 text-center text-xs text-slate-400">Updating analytics…</p> : bottlenecks.length === 0 ? <p className="px-5 py-6 text-center text-xs text-slate-400">No bottleneck items returned.</p> : <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto">{bottlenecks.map((item, index) => <div key={item.doc_id || item.document_id || index} className="flex items-center justify-between gap-3 px-5 py-3"><div className="min-w-0"><div className="truncate text-xs font-semibold text-slate-700">{item.title || item.document_title || `Document ${item.doc_id || item.document_id || ''}`}</div><div className="mt-0.5 truncate text-[10px] text-slate-400">{item.current_holder || item.owner_name || item.bottleneck_stage || item.stage || item.department || 'Workflow stage unavailable'}</div></div><span className="shrink-0 rounded bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">{item.days_pending != null ? `${item.days_pending}d` : item.age_days != null ? `${item.age_days}d` : 'Pending'}</span></div>)}</div>}
                    </article>
                </section>
                {analyticsError && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">Analytics request failed: {analyticsError}</div>}
                {userDirectoryError && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">User filter options may be incomplete: {userDirectoryError}</div>}
                
                {/* Audit filters */}
                <div className="audit-log-panel rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
                    <div className="mb-3 flex items-center gap-2 text-xs font-bold text-slate-700"><Filter size={15} className="text-primary" /> Filter audit history</div>
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">User
                            <select value={selectedUser} onChange={(event) => setSelectedUser(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium normal-case tracking-normal text-slate-700 outline-none focus:border-primary">
                                <option value="">All users</option>{performers.map((performer) => <option key={performer.value} value={performer.value}>{performer.label}</option>)}
                            </select>
                        </label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">From date<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700 outline-none focus:border-primary" /></label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">To date<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-medium text-slate-700 outline-none focus:border-primary" /></label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Action
                            <select value={actionFilter} onChange={(event) => setActionFilter(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium normal-case tracking-normal text-slate-700 outline-none focus:border-primary">
                                <option value="ALL">All actions</option><option value="VIEW">View</option><option value="PUBLISH">Publish</option><option value="PUBLISH_SIGN">Publish + Sign</option><option value="REVIEWED">Reviewed</option><option value="APPROVE">Approve</option><option value="SIGNER_REMOVED">Signer Removed</option><option value="RETURNED">Returned / declined</option>
                            </select>
                        </label>
                        <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Search
                            <div className="relative mt-1.5"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-450" size={14} /><input type="text" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Document or user" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-xs font-medium normal-case tracking-normal text-slate-700 outline-none placeholder:text-slate-400 focus:border-primary" /></div>
                        </label>
                    </div>
                </div>
                {exportError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">{exportError}</div>}
                {auditError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">{auditError}</div>}

                {/* Audit table */}
                {filteredLogs.length === 0 ? (
                    <div className="audit-log-panel bg-white rounded-xl border border-slate-100 p-16 text-center text-slate-400 flex flex-col items-center justify-center gap-4">
                        <History size={48} className="text-slate-300 opacity-60 animate-pulse" />
                        <div>
                            <h3 className="font-bold text-slate-700 text-sm">No transaction records</h3>
                            <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">There are no records Matching the filter terms inside the system ledger.</p>
                        </div>
                    </div>
                ) : (
                    <div className="audit-log-panel bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden select-none flex flex-col">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="audit-log-table-header bg-slate-50/20 text-slate-400 font-bold uppercase tracking-wider text-[9px] border-b border-slate-100">
                                        <th className="px-6 py-4">Verification Time</th>
                                        <th className="px-6 py-4">Document Details</th>
                                        <th className="px-6 py-4">Performer Identity</th>
                                        <th className="px-6 py-4">Action Taken</th>
                                        <th className="px-6 py-4">Duration in Stage</th>
                                        <th className="px-6 py-4">Ledger Notes</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredLogs.map((log, i) => {
                                        const displayAction = getAuditDisplayAction(log, priorReturnTimesByDocument);
                                        return (
                                        <tr key={log.log_id ?? `${log.docId}-${log.created_at}-${i}`} className="hover:bg-slate-50/25 transition-all">
                                            <td className="px-6 py-4 whitespace-nowrap text-slate-500 font-mono text-[10px] leading-none">
                                                {new Date(log.created_at).toLocaleString()}
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                                                    <FileText size={12} className="text-primary/70" />
                                                    <span>{log.docTitle}</span>
                                                </div>
                                                <div className="flex items-center gap-1.5 mt-1 text-[9px] text-slate-400 font-mono">
                                                    <span className="bg-slate-100 text-slate-650 px-1 py-0.2 rounded font-bold">v{log.docVersion}.0</span>
                                                    <span>ID: {log.docId}</span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="flex items-center gap-2">
                                                    <div className="w-6.5 h-6.5 rounded-full bg-slate-100 flex items-center justify-center font-bold text-[9px] text-slate-650 shadow-inner shrink-0">
                                                        {log.performer_name?.charAt(0) || 'S'}
                                                    </div>
                                                    <span className="font-bold text-slate-750 text-xs">{log.performer_name || 'System Automator'}</span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className={`px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-wider border ${
                                                    displayAction === 'APPROVED' || displayAction === 'SIGN+RESUBMIT' ? 'bg-emerald/5 border-emerald/20 text-emerald' :
                                                        displayAction === 'RETURN' ? 'bg-amber-50 border-amber-100 text-amber-700' :
                                                            'bg-blue-50 border-blue-100 text-primary'
                                                }`}>
                                                    {displayAction}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-slate-600 font-mono text-[10px] leading-none">
                                                {getDurationLabel(log.duration_in_stage)}
                                            </td>
                                            <td className="px-6 py-4 text-slate-500 text-xs max-w-xs truncate font-medium">
                                                {log.comments && !String(log.comments).toLowerCase().includes('lifecycle') ? log.comments : '-'}
                                            </td>
                                        </tr>
                                    )})}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
                {loadingMore && (
                    <div className="py-4 text-center text-xs font-medium text-slate-500" role="status">
                        Loading more audit events…
                    </div>
                )}
                {loadMoreError && (
                    <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800" role="alert">
                        <span>{loadMoreError}</span>
                        <button type="button" onClick={loadMore} className="font-bold underline">Retry</button>
                    </div>
                )}
                {hasMore && <div ref={loadMoreSentinelRef} aria-hidden="true" className="h-1" />}
            </div>
        </div>
    );
};

export default AuditLogView;
