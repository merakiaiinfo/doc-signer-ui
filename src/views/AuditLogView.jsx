import React, { useState, useEffect, useMemo } from 'react';
import { History, Search, Download, ShieldCheck, Mail, FileText, CheckCircle2, Clock, Filter, AlertTriangle, Timer } from 'lucide-react';
import { docService } from '../services/docService';
import { hasAuthorSignedToPublish } from '../utils/auditLog';

const actionOf = (log) => String(log.action_taken || log.action || '').toUpperCase().replaceAll('_', ' ');
const hasSignature = (log) => Boolean(log?.metadata?.signature_image || log?.metadata?.signature_data);
const isAuthorPublish = (log) => ['APPROVE', 'APPROVED', 'PUBLISH', 'PUBLISHED', 'SUBMIT', 'SUBMITTED', 'RESUBMIT', 'RESUBMITTED'].includes(actionOf(log).replaceAll(' ', '_')) &&
    ((Number(log.from_stage) === 1 && Number(log.to_stage) === 2) ||
        (log.docAuthorId != null && String(log.performer_id ?? log.user_id) === String(log.docAuthorId)));
const isReviewAction = (log) => ['REVIEW', 'COMMENT'].some((term) => actionOf(log).includes(term)) ||
    (Number(log.from_stage) === 2 && Number(log.to_stage) === 3);
const dayValue = (value) => value ? new Date(value).toISOString().slice(0, 10) : '';

const AuditLogView = () => {
    const [logs, setLogs] = useState([]);
    const [filteredLogs, setFilteredLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedUser, setSelectedUser] = useState('');
    const [fromDate, setFromDate] = useState(() => dayValue(new Date(Date.now() - 29 * 86400000)));
    const [toDate, setToDate] = useState(() => dayValue(new Date()));
    const [actionFilter, setActionFilter] = useState('ALL');
    const [agingData, setAgingData] = useState(null);
    const [bottlenecks, setBottlenecks] = useState([]);
    const [analyticsLoading, setAnalyticsLoading] = useState(true);
    const [analyticsError, setAnalyticsError] = useState('');

    const fetchAudit = async () => {
        setLoading(true);
        try {
            const docs = await docService.getDocuments();
            const allLogs = [];
            for (const doc of docs) {
                const detail = await docService.getDocumentById(doc.doc_id);
                if (detail.audit_log) {
                    detail.audit_log.forEach(log => {
                        allLogs.push({
                            ...log,
                            docTitle: detail.title,
                            docId: detail.doc_id,
                            docVersion: detail.version,
                            docAuthorId: detail.author_id,
                            docAuthorSigned: hasAuthorSignedToPublish(detail),
                        });
                    });
                }
            }
            const sorted = allLogs.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            setLogs(sorted);
            setFilteredLogs(sorted);
        } catch (err) {
            console.error("Audit log fetch error", err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAudit();
    }, []);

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

    useEffect(() => {
        const term = searchTerm.trim().toLowerCase();
        setFilteredLogs(logs.filter((log) => {
            const action = actionOf(log);
            const timestamp = log.created_at || log.timestamp;
            const day = dayValue(timestamp);
            const authorPublish = isAuthorPublish(log);
            const authorSign = authorPublish && (hasSignature(log) || log.docAuthorSigned);
            const matchesAction = actionFilter === 'ALL' ||
                (actionFilter === 'PUBLISH' && authorPublish && !authorSign) ||
                (actionFilter === 'PUBLISH_SIGN' && authorSign) ||
                (actionFilter === 'VIEW' && ['VIEW', 'OPEN'].some((item) => action.includes(item))) ||
                (actionFilter === 'REVIEWED' && isReviewAction(log)) ||
                (actionFilter === 'APPROVE' && !authorPublish && !isReviewAction(log) && action.includes('APPROVE')) ||
                (actionFilter === 'SIGNER_REMOVED' && action.includes('SIGNER REMOVED')) ||
                (actionFilter === 'RETURNED' && ['RETURN', 'RETURNED', 'DECLINE', 'REJECT'].some((item) => action.includes(item)));
            const matchesUser = !selectedUser || String(log.performer_id ?? log.user_id ?? '') === selectedUser || log.performer_name === selectedUser;
            const matchesSearch = !term || [log.docTitle, log.docId, log.performer_name, action, log.comments]
                .some((value) => String(value || '').toLowerCase().includes(term));
            return matchesAction && matchesUser && matchesSearch && (!fromDate || !day || day >= fromDate) && (!toDate || !day || day <= toDate);
        }));
    }, [searchTerm, logs, selectedUser, fromDate, toDate, actionFilter]);

    const performers = useMemo(() => [...new Map(logs.map((log) => {
        const value = String(log.performer_id ?? log.user_id ?? log.performer_name ?? '');
        return [value, { value, label: log.performer_name || `User ${value}` }];
    }).filter(([value]) => value)).values()], [logs]);

    const handleExport = () => {
        // Export CSV logic simulation
        let csvContent = "data:text/csv;charset=utf-8,Timestamp,Document ID,Document Title,Performer,Action,Duration,Comments\n";
        filteredLogs.forEach(l => {
            const duration = l.duration_in_stage ? JSON.stringify(l.duration_in_stage).replace(/"/g, '') : '-';
            const action = String(l.action_taken || l.action || '').toUpperCase();
            const logTime = new Date(l.created_at || l.timestamp).getTime();
            const docLogs = logs.filter(log => log.docId === l.docId);
            const hasPriorReturn = docLogs.some((priorLog) => {
                const priorAction = String(priorLog.action_taken || priorLog.action || '').toUpperCase();
                const priorTime = new Date(priorLog.created_at || priorLog.timestamp).getTime();
                return (priorAction === 'RETURN' || priorAction === 'RETURNED' || priorAction === 'RETURNED_FOR_FIX') && priorTime < logTime;
            });
            const isResubmit = hasPriorReturn && Number(l.from_stage) === 1 && Number(l.to_stage) === 2 && action === 'APPROVE';
            const hasAuthorSignature = Boolean(l?.metadata?.signature_image || l?.metadata?.signature_data);
            const displayAction = isResubmit
                ? (hasAuthorSignature ? 'Sign+Resubmit' : 'Approve+Resubmit')
                : action;
            const comments = l.comments && !String(l.comments).toLowerCase().includes('lifecycle') ? l.comments : '-';
            csvContent += `${new Date(l.created_at).toLocaleString()},${l.docId},"${l.docTitle}","${l.performer_name || 'System'}",${displayAction},${duration},"${comments}"\n`;
        });
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `doc_signer_system_ledger_${new Date().toISOString().split('T')[0]}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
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
        <div className="flex-1 flex flex-col min-h-0 bg-[#F8FAFC]">
            
            {/* Header */}
            <header className="sticky top-0 z-10 bg-white border-b border-slate-200/80 px-8 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 select-none shrink-0">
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
                        className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-650 hover:bg-slate-50 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                        <Download size={14} /> Export CSV Ledger
                    </button>
                </div>
            </header>

            {/* Content Container */}
            <div className="flex-1 overflow-y-auto p-8 space-y-6">

                <section className="grid gap-4 xl:grid-cols-2">
                    <article className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
                        <div className="mb-4 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600"><Timer size={16} className="text-primary" /> Document aging</div>
                        <div className="grid grid-cols-3 gap-3">
                            {[
                                { label: 'Active', value: agingData?.summary_metrics?.total_active_docs ?? agingData?.summary_metrics?.total_active ?? '—' },
                                { label: 'Overdue', value: agingData?.summary_metrics?.total_overdue ?? '—' },
                                { label: 'Average cycle', value: agingData?.summary_metrics?.avg_total_cycle_time ?? agingData?.summary_metrics?.avg_cycle_time ?? '—' },
                            ].map((metric) => <div key={metric.label} className="rounded-lg bg-slate-50 p-3"><div className="text-xl font-bold tabular-nums text-slate-800">{analyticsLoading ? '—' : metric.value}</div><div className="mt-1 text-[10px] font-semibold text-slate-500">{metric.label}</div></div>)}
                        </div>
                    </article>
                    <article className="overflow-hidden rounded-xl border border-slate-100 bg-white shadow-sm">
                        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600"><AlertTriangle size={15} className="text-amber-600" /> Workflow bottlenecks</div><span className="rounded-full bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">{bottlenecks.length}</span></div>
                        {analyticsLoading ? <p className="px-5 py-6 text-center text-xs text-slate-400">Updating analytics…</p> : bottlenecks.length === 0 ? <p className="px-5 py-6 text-center text-xs text-slate-400">No bottleneck items returned.</p> : <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto">{bottlenecks.map((item, index) => <div key={item.doc_id || item.document_id || index} className="flex items-center justify-between gap-3 px-5 py-3"><div className="min-w-0"><div className="truncate text-xs font-semibold text-slate-700">{item.title || item.document_title || `Document ${item.doc_id || item.document_id || ''}`}</div><div className="mt-0.5 truncate text-[10px] text-slate-400">{item.current_holder || item.owner_name || item.bottleneck_stage || item.stage || item.department || 'Workflow stage unavailable'}</div></div><span className="shrink-0 rounded bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700">{item.days_pending != null ? `${item.days_pending}d` : item.age_days != null ? `${item.age_days}d` : 'Pending'}</span></div>)}</div>}
                    </article>
                </section>
                {analyticsError && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">Analytics request failed: {analyticsError}</div>}
                
                {/* Audit filters */}
                <div className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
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

                {/* Audit table */}
                {filteredLogs.length === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-100 p-16 text-center text-slate-400 flex flex-col items-center justify-center gap-4">
                        <History size={48} className="text-slate-300 opacity-60 animate-pulse" />
                        <div>
                            <h3 className="font-bold text-slate-700 text-sm">No transaction records</h3>
                            <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">There are no records Matching the filter terms inside the system ledger.</p>
                        </div>
                    </div>
                ) : (
                    <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden select-none flex flex-col">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/20 text-slate-400 font-bold uppercase tracking-wider text-[9px] border-b border-slate-100">
                                        <th className="px-6 py-4">Verification Time</th>
                                        <th className="px-6 py-4">Document Details</th>
                                        <th className="px-6 py-4">Performer Identity</th>
                                        <th className="px-6 py-4">Action Taken</th>
                                        <th className="px-6 py-4">Duration in Stage</th>
                                        <th className="px-6 py-4">Ledger Notes</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredLogs.map((log, i) => (
                                        <tr key={i} className="hover:bg-slate-50/25 transition-all">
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
                                                    (() => {
                                                        const action = String(log.action_taken || log.action || '').toUpperCase();
                                                        const logTime = new Date(log.created_at || log.timestamp).getTime();
                                                        const docLogs = logs.filter(l => l.docId === log.docId);
                                                        const hasPriorReturn = docLogs.some((priorLog) => {
                                                            const priorAction = String(priorLog.action_taken || priorLog.action || '').toUpperCase();
                                                            const priorTime = new Date(priorLog.created_at || priorLog.timestamp).getTime();
                                                            return (priorAction === 'RETURN' || priorAction === 'RETURNED' || priorAction === 'RETURNED_FOR_FIX') && priorTime < logTime;
                                                        });
                                                        const isResubmit = hasPriorReturn && Number(log.from_stage) === 1 && Number(log.to_stage) === 2 && action === 'APPROVE';
                                                        const hasAuthorSignature = Boolean(log?.metadata?.signature_image || log?.metadata?.signature_data);
                                                        const displayAction = isResubmit
                                                            ? (hasAuthorSignature ? 'SIGN+RESUBMIT' : 'APPROVE+RESUBMIT')
                                                            : action;
                                                        return displayAction === 'APPROVED' || displayAction === 'SIGN+RESUBMIT' ? 'bg-emerald/5 border-emerald/20 text-emerald' :
                                                            displayAction === 'RETURN' ? 'bg-amber-50 border-amber-100 text-amber-700' :
                                                            'bg-blue-50 border-blue-100 text-primary';
                                                    })()
                                                }`}>
                                                    {(() => {
                                                        const action = String(log.action_taken || log.action || '').toUpperCase();
                                                        const logTime = new Date(log.created_at || log.timestamp).getTime();
                                                        const docLogs = logs.filter(l => l.docId === log.docId);
                                                        const hasPriorReturn = docLogs.some((priorLog) => {
                                                            const priorAction = String(priorLog.action_taken || priorLog.action || '').toUpperCase();
                                                            const priorTime = new Date(priorLog.created_at || priorLog.timestamp).getTime();
                                                            return (priorAction === 'RETURN' || priorAction === 'RETURNED' || priorAction === 'RETURNED_FOR_FIX') && priorTime < logTime;
                                                        });
                                                        const isResubmit = hasPriorReturn && Number(log.from_stage) === 1 && Number(log.to_stage) === 2 && action === 'APPROVE';
                                                        const hasAuthorSignature = Boolean(log?.metadata?.signature_image || log?.metadata?.signature_data);
                                                        return isResubmit
                                                            ? (hasAuthorSignature ? 'Sign+Resubmit' : 'Approve+Resubmit')
                                                            : action;
                                                    })()}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 whitespace-nowrap text-slate-600 font-mono text-[10px] leading-none">
                                                {log.duration_in_stage ? (
                                                    Object.keys(log.duration_in_stage).length > 0
                                                        ? Object.entries(log.duration_in_stage).map(([unit, val]) => `${val}${unit[0]}`).join(' ')
                                                        : '0s'
                                                ) : '-'}
                                            </td>
                                            <td className="px-6 py-4 text-slate-500 text-xs max-w-xs truncate font-medium">
                                                {log.comments && !String(log.comments).toLowerCase().includes('lifecycle') ? log.comments : '-'}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default AuditLogView;
