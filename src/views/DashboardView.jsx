import React, { useMemo, useState, useEffect } from 'react';
import {
    PlusCircle, AlertCircle, CheckCircle2, Zap, FileText, AlertTriangle,
    TrendingUp, BarChart2, Clock, Search, Bell, Mail, RefreshCw
} from 'lucide-react';
import { KpiCard } from '../components/CommonUI';
import { docService } from '../services/docService';

import {
    BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
    PieChart, Pie, Cell, AreaChart, Area, Legend
} from 'recharts';
import UploadModal from '../components/UploadModal';
import { hasRole } from '../utils/userRoles';

const COMPLETION_ACTIONS = new Set(['APPROVE', 'APPROVED', 'REVIEW', 'REVIEWED', 'SIGN', 'SIGNED']);
const ENTRY_ACTIONS = new Set([
    'APPROVE', 'APPROVED', 'PUBLISH', 'PUBLISHED', 'SUBMIT', 'SUBMITTED',
    'RESUBMIT', 'RESUBMITTED', 'SIGNER_ADDED',
]);

const toTimestamp = (value) => {
    const time = new Date(value || '').getTime();
    return Number.isFinite(time) ? time : null;
};

const getStageEntryTime = (document, stage, completionTime) => {
    const logs = Array.isArray(document.audit_log) ? document.audit_log : [];
    const candidates = logs
        .filter((log) => Number(log.to_stage) === stage)
        .filter((log) =>
            ENTRY_ACTIONS.has(String(log.action_taken || log.action || '').toUpperCase())
        )
        .filter((log) => toTimestamp(log.created_at || log.timestamp) != null)
        .filter((log) => toTimestamp(log.created_at || log.timestamp) <= completionTime)
        .sort((left, right) =>
            toTimestamp(right.created_at || right.timestamp) - toTimestamp(left.created_at || left.timestamp)
        );
    return candidates.length
        ? toTimestamp(candidates[0].created_at || candidates[0].timestamp)
        : toTimestamp(document.stage_updated_at || document.created_at);
};

const getPerformanceRecords = (documents) => {
    const records = [];
    (Array.isArray(documents) ? documents : []).forEach((document) => {
        const logs = Array.isArray(document.audit_log) ? document.audit_log : [];
        logs.forEach((log) => {
            const action = String(log.action_taken || log.action || '').toUpperCase();
            const fromStage = Number(log.from_stage);
            const toStage = Number(log.to_stage);
            const isReview = COMPLETION_ACTIONS.has(action) &&
                (fromStage === 2 && toStage === 3 ||
                    fromStage === 2 && toStage === 2 && action === 'REVIEWED');
            const isApproval = COMPLETION_ACTIONS.has(action) &&
                (fromStage === 3 && toStage === 4 ||
                    fromStage === 3 && toStage === 3 && action === 'APPROVED');
            if (!isReview && !isApproval) return;

            const completionTime = toTimestamp(log.created_at || log.timestamp);
            const stageEntryTime = getStageEntryTime(document, isReview ? 2 : 3, completionTime);
            if (completionTime == null || stageEntryTime == null) return;
            const durationHours = Math.max(0, (completionTime - stageEntryTime) / (60 * 60 * 1000));
            const stageEntryLog = (Array.isArray(document.audit_log) ? document.audit_log : [])
                .filter((entry) => Number(entry.to_stage) === (isReview ? 2 : 3))
                .filter((entry) => ENTRY_ACTIONS.has(String(entry.action_taken || entry.action || '').toUpperCase()))
                .filter((entry) => toTimestamp(entry.created_at || entry.timestamp) <= completionTime)
                .sort((left, right) =>
                    toTimestamp(right.created_at || right.timestamp) - toTimestamp(left.created_at || left.timestamp)
                )[0];
            records.push({
                documentId: document.doc_id,
                title: document.title,
                department: document.department || 'Unassigned',
                type: isReview ? 'Review' : 'Approval',
                userId: log.performer_id,
                userName: log.performer_name || `User ${log.performer_id || 'Unknown'}`,
                completedAt: completionTime,
                durationHours,
                stageEntryAt: stageEntryLog ? toTimestamp(stageEntryLog.created_at || stageEntryLog.timestamp) : stageEntryTime,
                delayed: durationHours > 72,
            });
        });
    });
    return records;
};

const average = (values) => values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : 0;

const formatHours = (hours) => Number.isFinite(hours) ? hours.toFixed(1) : '0.0';

const getWeeklyPeriod = (timestamp) => {
    const date = new Date(timestamp);
    const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const day = start.getUTCDay() || 7;
    start.setUTCDate(start.getUTCDate() - day + 1);
    return start.toISOString().slice(0, 10);
};

const DashboardView = () => {
    const [analytics, setAnalytics] = useState(null);
    const [bottlenecks, setBottlenecks] = useState([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [performanceDocuments, setPerformanceDocuments] = useState([]);
    const [isUploadOpen, setIsUploadOpen] = useState(false);
    const [fromDate, setFromDate] = useState('');
    const [toDate, setToDate] = useState('');
    const [selectedUser, setSelectedUser] = useState('');
    const [selectedDepartment, setSelectedDepartment] = useState('');
    const [performancePeriod, setPerformancePeriod] = useState('weekly');
    const currentUser = JSON.parse(localStorage.getItem('ds_current_user') || '{}');
    const canCreate = hasRole(currentUser, 'Author') || hasRole(currentUser, 'Admin');

    const fetchData = async () => {
        setLoading(true);
        setLoadError('');
        try {
            const [analyticsResult, bottlenecksResult, documentsResult] = await Promise.allSettled([
                docService.getAnalytics(),
                docService.getBottlenecks(),
                docService.getHomeDocuments(),
            ]);
            if (analyticsResult.status === 'fulfilled') {
                setAnalytics(analyticsResult.value);
            }
            if (bottlenecksResult.status === 'fulfilled') {
                setBottlenecks(Array.isArray(bottlenecksResult.value) ? bottlenecksResult.value : []);
            }
            if (documentsResult.status === 'fulfilled') {
                const documents = Array.isArray(documentsResult.value) ? documentsResult.value : [];
                const hydratedDocuments = await Promise.all(documents.map(async (document) => {
                    if (Array.isArray(document.audit_log) && document.audit_log.length) {
                        return document;
                    }
                    try {
                        const details = await docService.getDocumentById(document.doc_id, {
                            hydrateSignatures: false,
                        });
                        return { ...document, ...details };
                    } catch (error) {
                        console.warn(`Could not load performance history for document ${document.doc_id}`, error);
                        return document;
                    }
                }));
                setPerformanceDocuments(hydratedDocuments);
            }
            const failures = [analyticsResult, bottlenecksResult, documentsResult]
                .filter((result) => result.status === 'rejected')
                .map((result) => result.reason?.message || 'Unknown request failure');
            if (failures.length) {
                setLoadError(`Some summary data could not be loaded. ${failures.join(' ')}`);
            }
        } catch (err) {
            console.error("Failed to fetch dashboard data", err);
            setLoadError(err.message || 'The summary data could not be loaded.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    const performance = useMemo(() => {
        const fromTime = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
        const toTime = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;
        const filteredDocuments = performanceDocuments.filter((document) => {
            const createdAt = toTimestamp(document.created_at);
            const departmentMatches = !selectedDepartment ||
                String(document.department || 'Unassigned') === selectedDepartment;
            const userMatches = !selectedUser || [
                ...(Array.isArray(document.signers) ? document.signers : []),
                ...(Array.isArray(document.audit_log) ? document.audit_log : []),
            ].some((item) => String(item.user_id ?? item.performer_id ?? '') === selectedUser);
            const dateMatches = (fromTime == null || (createdAt != null && createdAt >= fromTime)) &&
                (toTime == null || (createdAt != null && createdAt <= toTime));
            return departmentMatches && userMatches && dateMatches;
        });
        const records = getPerformanceRecords(filteredDocuments).filter((record) => {
            const dateMatches = (fromTime == null || record.completedAt >= fromTime) &&
                (toTime == null || record.completedAt <= toTime);
            const userMatches = !selectedUser || String(record.userId ?? '') === selectedUser;
            return dateMatches && userMatches;
        });
        const groupBy = (key) => records.reduce((groups, record) => {
            const groupKey = key(record);
            if (!groups[groupKey]) groups[groupKey] = [];
            groups[groupKey].push(record);
            return groups;
        }, {});
        const summarize = (groups) => Object.entries(groups)
            .map(([name, items]) => ({
                name,
                reviewCount: items.filter((item) => item.type === 'Review').length,
                approvalCount: items.filter((item) => item.type === 'Approval').length,
                reviewHours: average(items.filter((item) => item.type === 'Review').map((item) => item.durationHours)),
                approvalHours: average(items.filter((item) => item.type === 'Approval').map((item) => item.durationHours)),
                delayedCount: items.filter((item) => item.delayed).length,
            }))
            .sort((left, right) =>
                (right.reviewCount + right.approvalCount) - (left.reviewCount + left.approvalCount)
            );

        const weeklyGroups = groupBy((record) => getWeeklyPeriod(record.completedAt));
        const monthlyGroups = groupBy((record) => new Date(record.completedAt).toISOString().slice(0, 7));
        const weekly = Object.entries(weeklyGroups)
            .map(([period, items]) => ({
                period,
                completed: items.length,
                reviewHours: average(items.filter((item) => item.type === 'Review').map((item) => item.durationHours)),
                approvalHours: average(items.filter((item) => item.type === 'Approval').map((item) => item.durationHours)),
                delayed: items.filter((item) => item.delayed).length,
            }))
            .sort((left, right) => left.period.localeCompare(right.period));
        const monthly = Object.entries(monthlyGroups)
            .map(([period, items]) => ({
                period,
                completed: items.length,
                reviewHours: average(items.filter((item) => item.type === 'Review').map((item) => item.durationHours)),
                approvalHours: average(items.filter((item) => item.type === 'Approval').map((item) => item.durationHours)),
                delayed: items.filter((item) => item.delayed).length,
            }))
            .sort((left, right) => left.period.localeCompare(right.period));

        return {
            records,
            users: summarize(groupBy((record) => record.userName)),
            departments: summarize(groupBy((record) => record.department)),
            weekly,
            monthly,
            delayed: records.filter((record) => record.delayed)
                .sort((left, right) => right.durationHours - left.durationHours)
                .slice(0, 10),
        };
    }, [performanceDocuments, fromDate, toDate, selectedUser, selectedDepartment]);

    const filterOptions = useMemo(() => {
        const users = new Map();
        const departments = new Set();
        performanceDocuments.forEach((document) => {
            departments.add(String(document.department || 'Unassigned'));
            (Array.isArray(document.signers) ? document.signers : []).forEach((signer) => {
                if (signer.user_id != null) {
                    users.set(String(signer.user_id), signer.full_name || signer.name || `User ${signer.user_id}`);
                }
            });
            (Array.isArray(document.audit_log) ? document.audit_log : []).forEach((log) => {
                if (log.performer_id != null) {
                    users.set(String(log.performer_id), log.performer_name || `User ${log.performer_id}`);
                }
            });
        });
        return {
            users: [...users.entries()].sort((left, right) => left[1].localeCompare(right[1])),
            departments: [...departments].sort(),
        };
    }, [performanceDocuments]);

    const filteredBottlenecks = useMemo(() => {
        const fromTime = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
        const toTime = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;
        const selectedUserName = filterOptions.users.find(([id]) => id === selectedUser)?.[1];
        const documentById = new Map(performanceDocuments.map((document) => [String(document.doc_id), document]));
        return bottlenecks.filter((item) => {
            const departmentMatches = !selectedDepartment ||
                String(item.department || 'Unassigned') === selectedDepartment;
            const userMatches = !selectedUserName ||
                String(item.current_holder || '').toLowerCase() === selectedUserName.toLowerCase();
            const document = documentById.get(String(item.doc_id));
            const itemTime = toTimestamp(document?.created_at || item.updated_at || item.created_at);
            const dateMatches = (fromTime == null || (itemTime != null && itemTime >= fromTime)) &&
                (toTime == null || (itemTime != null && itemTime <= toTime));
            return departmentMatches && userMatches && dateMatches;
        });
    }, [bottlenecks, performanceDocuments, fromDate, toDate, selectedDepartment, selectedUser, filterOptions.users]);

    const frontendSummary = useMemo(() => {
        const fromTime = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
        const toTime = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;
        const selectedUserName = filterOptions.users.find(([id]) => id === selectedUser)?.[1];
        const filtered = performanceDocuments.filter((document) => {
            const createdAt = toTimestamp(document.created_at);
            const departmentMatches = !selectedDepartment ||
                String(document.department || 'Unassigned') === selectedDepartment;
            const userMatches = !selectedUser || [
                ...(Array.isArray(document.signers) ? document.signers : []),
                ...(Array.isArray(document.audit_log) ? document.audit_log : []),
            ].some((item) =>
                String(item.user_id ?? item.performer_id ?? '') === selectedUser ||
                String(item.full_name || item.name || item.performer_name || '').toLowerCase() ===
                    String(selectedUserName || '').toLowerCase()
            );
            const dateMatches = (fromTime == null || (createdAt != null && createdAt >= fromTime)) &&
                (toTime == null || (createdAt != null && createdAt <= toTime));
            return departmentMatches && userMatches && dateMatches;
        });
        const completed = filtered.filter((document) =>
            Number(document.current_stage_id) === 4 ||
            String(document.status || '').toUpperCase() === 'CLOSED'
        ).length;
        const active = filtered.filter((document) =>
            [2, 3].includes(Number(document.current_stage_id))
        ).length;
        const overdue = filtered.filter((document) => {
            const age = toTimestamp(document.created_at);
            return age != null && Date.now() - age > 72 * 60 * 60 * 1000 &&
                [2, 3].includes(Number(document.current_stage_id));
        }).length;
        const cycleTimes = filtered
            .filter((document) => Number(document.current_stage_id) === 4)
            .map((document) => {
                const createdAt = toTimestamp(document.created_at);
                const completedAt = [...(Array.isArray(document.audit_log) ? document.audit_log : [])]
                    .reverse()
                    .map((log) => toTimestamp(log.created_at || log.timestamp))
                    .find((time) => time != null);
                return createdAt != null && completedAt != null
                    ? Math.max(0, (completedAt - createdAt) / (24 * 60 * 60 * 1000))
                    : null;
            })
            .filter(Number.isFinite);
        return {
            total_completed: completed,
            total_active: active,
            total_overdue: overdue,
            avg_cycle_time: cycleTimes.length
                ? (cycleTimes.reduce((total, value) => total + value, 0) / cycleTimes.length).toFixed(1)
                : '0',
        };
    }, [performanceDocuments, fromDate, toDate, selectedUser, selectedDepartment, filterOptions.users]);

    const handleNudge = async (docId) => {
        try {
            // Simulated nudge API action
            alert(`Simulation: SLA Nudge notification dispatched to the current holder of Document #${docId}`);
        } catch (err) {
            console.error(err);
        }
    };

    if (loading && !analytics) return (
        <div className="flex-1 flex items-center justify-center bg-slate-50 min-h-[400px]">
            <div className="flex flex-col items-center gap-3">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-primary"></div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Synthesizing Analytics...</span>
            </div>
        </div>
    );

    const summary = frontendSummary;

    // Formatting Pie Chart values
    const pieData = [
        { name: 'Formatting', value: 55, color: '#1D76D2' },
        { name: 'Missing Info', value: 25, color: '#D32F2F' },
        { name: 'Legal Conflict', value: 20, color: '#009688' }
    ];

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-[#F8FAFC]">
            <UploadModal isOpen={isUploadOpen} onClose={() => setIsUploadOpen(false)} onRefresh={fetchData} />
            
            {/* Header */}
            <header className="sticky top-0 z-10 bg-white border-b border-slate-200/80 px-8 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 select-none shrink-0">
                <div>
                    <h1 className="text-xl font-bold text-slate-800 tracking-tight leading-tight">Weekly & Monthly Executive Summary</h1>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">Real-time workflow turnaround metrics, SLA bottlenecks, and periodic performance</p>
                </div>
                <div className="flex items-center gap-3">
                    <button 
                        onClick={fetchData}
                        className="p-2.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors shadow-sm"
                        title="Refresh data"
                    >
                        <RefreshCw size={16} />
                    </button>
                    {canCreate && (
                        <button 
                            onClick={() => setIsUploadOpen(true)} 
                            className="bg-primary hover:bg-primary/95 text-white px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-all shadow-sm hover:shadow-md active:scale-95"
                        >
                            <PlusCircle size={18} /> New Document Intake
                        </button>
                    )}
                </div>
            </header>

            {/* Dashboard Content */}
            <div className="flex-1 overflow-y-auto p-8 space-y-8 select-none">
                {loadError && (
                    <div role="alert" className="rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
                        {loadError}
                        <button type="button" onClick={fetchData} className="ml-3 underline">
                            Retry
                        </button>
                    </div>
                )}

                <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-100 bg-white p-4 shadow-sm">
                    <div>
                        <label htmlFor="dashboard-from" className="mb-1 block text-[9px] font-bold uppercase tracking-wider text-slate-400">From</label>
                        <input
                            id="dashboard-from"
                            type="date"
                            value={fromDate}
                            onChange={(event) => setFromDate(event.target.value)}
                            className="h-9 rounded-lg border border-slate-200 px-3 text-xs text-slate-700"
                        />
                    </div>

                    <div className="flex items-center justify-between gap-4">
                        <div>
                            <h2 className="text-sm font-bold text-slate-800">Performance period</h2>
                            <p className="mt-0.5 text-[10px] text-slate-400">Switch between weekly and monthly completion metrics.</p>
                        </div>
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                            {['weekly', 'monthly'].map((period) => (
                                <button
                                    key={period}
                                    type="button"
                                    onClick={() => setPerformancePeriod(period)}
                                    className={`rounded-md px-4 py-2 text-xs font-bold capitalize transition-colors ${
                                        performancePeriod === period
                                            ? 'bg-white text-primary shadow-sm'
                                            : 'text-slate-500 hover:text-slate-700'
                                    }`}
                                >
                                    {period}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div>
                        <label htmlFor="dashboard-to" className="mb-1 block text-[9px] font-bold uppercase tracking-wider text-slate-400">To</label>
                        <input
                            id="dashboard-to"
                            type="date"
                            value={toDate}
                            onChange={(event) => setToDate(event.target.value)}
                            className="h-9 rounded-lg border border-slate-200 px-3 text-xs text-slate-700"
                        />
                    </div>
                    <div>
                        <label htmlFor="dashboard-user" className="mb-1 block text-[9px] font-bold uppercase tracking-wider text-slate-400">User</label>
                        <select
                            id="dashboard-user"
                            value={selectedUser}
                            onChange={(event) => setSelectedUser(event.target.value)}
                            className="h-9 min-w-40 rounded-lg border border-slate-200 px-3 text-xs text-slate-700"
                        >
                            <option value="">All users</option>
                            {filterOptions.users.map(([id, name]) => (
                                <option key={id} value={id}>{name}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="dashboard-department" className="mb-1 block text-[9px] font-bold uppercase tracking-wider text-slate-400">Department</label>
                        <select
                            id="dashboard-department"
                            value={selectedDepartment}
                            onChange={(event) => setSelectedDepartment(event.target.value)}
                            className="h-9 min-w-36 rounded-lg border border-slate-200 px-3 text-xs text-slate-700"
                        >
                            <option value="">All departments</option>
                            {filterOptions.departments.map((department) => (
                                <option key={department} value={department}>{department}</option>
                            ))}
                        </select>
                    </div>
                    {(fromDate || toDate || selectedUser || selectedDepartment) && (
                        <button
                            type="button"
                            onClick={() => {
                                setFromDate('');
                                setToDate('');
                                setSelectedUser('');
                                setSelectedDepartment('');
                            }}
                            className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-500 hover:bg-slate-50"
                        >
                            Clear filters
                        </button>
                    )}
                </div>
                
                {/* KPIs Row */}
                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                    <KpiCard
                        title="Total Completed"
                        value={summary?.total_completed || 0}
                        icon={CheckCircle2}
                        colorClass="border-l-[#009688]"
                        badge={{ text: "+10% MoM", className: "bg-emerald/5 border-emerald/20 text-[#009688]" }}
                    />
                    <KpiCard
                        title="Avg. Cycle Time"
                        value={`${summary?.avg_cycle_time || 0} Days`}
                        icon={Zap}
                        colorClass="border-l-[#1D76D2]"
                        badge={{ text: "On Target", className: "bg-blue-50 border-blue-100 text-[#1D76D2]" }}
                    />
                    <KpiCard
                        title="Active Documents"
                        value={summary?.total_active || 0}
                        icon={FileText}
                        colorClass="border-l-[#FF9800]"
                        badge={{ text: "In Process", className: "bg-amber-50 border-amber-100 text-amber-700" }}
                    />
                    <KpiCard
                        title="Overdue (>72h)"
                        value={summary?.total_overdue || 0}
                        icon={AlertTriangle}
                        colorClass="border-l-[#D32F2F]"
                        badge={{ text: "Critical SLA", className: "bg-red-50 border-red-100 text-[#D32F2F]" }}
                    />
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <div className="bg-white rounded-xl border border-slate-100 p-6 shadow-sm">
                        <div className="mb-5">
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">User-wise performance</h3>
                            <p className="mt-1 text-[10px] text-slate-400">Average completion time by reviewer and approver</p>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead>
                                    <tr className="border-b border-slate-100 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                                        <th className="pb-3">User</th>
                                        <th className="pb-3 text-right">Reviews</th>
                                        <th className="pb-3 text-right">Avg review</th>
                                        <th className="pb-3 text-right">Approvals</th>
                                        <th className="pb-3 text-right">Avg approval</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {performance.users.map((row) => (
                                        <tr key={row.name} className="text-[11px] text-slate-600">
                                            <td className="py-3 font-semibold text-slate-700">{row.name}</td>
                                            <td className="py-3 text-right">{row.reviewCount}</td>
                                            <td className="py-3 text-right">{formatHours(row.reviewHours)}h</td>
                                            <td className="py-3 text-right">{row.approvalCount}</td>
                                            <td className="py-3 text-right">{formatHours(row.approvalHours)}h</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {performance.users.length === 0 && (
                                <p className="py-8 text-center text-xs text-slate-400">No completed review or approval events found.</p>
                            )}
                        </div>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-100 p-6 shadow-sm">
                        <div className="mb-5">
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Department performance</h3>
                            <p className="mt-1 text-[10px] text-slate-400">Review and approval completion by department</p>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead>
                                    <tr className="border-b border-slate-100 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                                        <th className="pb-3">Department</th>
                                        <th className="pb-3 text-right">Review</th>
                                        <th className="pb-3 text-right">Approval</th>
                                        <th className="pb-3 text-right">Delayed</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {performance.departments.map((row) => (
                                        <tr key={row.name} className="text-[11px] text-slate-600">
                                            <td className="py-3 font-semibold text-slate-700">{row.name}</td>
                                            <td className="py-3 text-right">{formatHours(row.reviewHours)}h</td>
                                            <td className="py-3 text-right">{formatHours(row.approvalHours)}h</td>
                                            <td className="py-3 text-right">
                                                <span className={row.delayedCount > 0 ? 'font-bold text-ruby' : ''}>{row.delayedCount}</span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {performance.departments.length === 0 && (
                                <p className="py-8 text-center text-xs text-slate-400">No department performance events found.</p>
                            )}
                        </div>
                    </div>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <div className="bg-white rounded-xl border border-slate-100 p-6 shadow-sm">
                        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">
                            {performancePeriod === 'weekly' ? 'Weekly performance' : 'Monthly performance'}
                        </h3>
                        <div className="mt-5 h-64">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={performancePeriod === 'weekly' ? performance.weekly : performance.monthly}>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                                    <XAxis dataKey="period" axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#64748B' }} />
                                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#64748B' }} />
                                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 6 }} />
                                    <Legend wrapperStyle={{ fontSize: 10 }} />
                                    {performancePeriod === 'weekly' ? (
                                        <>
                                            <Bar dataKey="reviewHours" name="Avg review hours" fill="#1D76D2" radius={[3, 3, 0, 0]} />
                                            <Bar dataKey="approvalHours" name="Avg approval hours" fill="#009688" radius={[3, 3, 0, 0]} />
                                        </>
                                    ) : (
                                        <>
                                            <Bar dataKey="completed" name="Completed" fill="#1D76D2" radius={[3, 3, 0, 0]} />
                                            <Bar dataKey="delayed" name="Delayed" fill="#D32F2F" radius={[3, 3, 0, 0]} />
                                        </>
                                    )}
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>
                    <div className="bg-white rounded-xl border border-slate-100 p-6 shadow-sm">
                        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Monthly completion trend</h3>
                        <div className="mt-5 h-64">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={performance.monthly}>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                                    <XAxis dataKey="period" axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#64748B' }} />
                                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#64748B' }} />
                                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 6 }} />
                                    <Legend wrapperStyle={{ fontSize: 10 }} />
                                    <Bar dataKey="completed" name="Completed" fill="#1D76D2" radius={[3, 3, 0, 0]} />
                                    <Bar dataKey="delayed" name="Delayed" fill="#D32F2F" radius={[3, 3, 0, 0]} />
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>
                </div>

                <div className="bg-white rounded-xl border border-slate-100 p-6 shadow-sm">
                    <div className="mb-5 flex items-center justify-between">
                        <div>
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Review and approval delays</h3>
                            <p className="mt-1 text-[10px] text-slate-400">Completed workflow actions exceeding 72 hours</p>
                        </div>
                        <span className="rounded-full bg-red-50 px-2.5 py-1 text-[9px] font-bold text-ruby">{performance.delayed.length} delayed</span>
                    </div>
                    {performance.delayed.length > 0 ? (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left">
                                <thead>
                                    <tr className="border-b border-slate-100 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                                        <th className="pb-3">Document</th>
                                        <th className="pb-3">Stage</th>
                                        <th className="pb-3">User</th>
                                        <th className="pb-3">Department</th>
                                        <th className="pb-3 text-right">Elapsed</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-50">
                                    {performance.delayed.map((record) => (
                                        <tr key={`${record.documentId}-${record.type}-${record.completedAt}`} className="text-[11px] text-slate-600">
                                            <td className="py-3 font-semibold text-slate-700">{record.title}</td>
                                            <td className="py-3">{record.type}</td>
                                            <td className="py-3">{record.userName}</td>
                                            <td className="py-3">{record.department}</td>
                                            <td className="py-3 text-right font-bold text-ruby">{formatHours(record.durationHours)}h</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : (
                        <p className="py-8 text-center text-xs text-slate-400">No review or approval delay over 72 hours found.</p>
                    )}
                </div>

                {/* Charts Segment */}
                <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
                    
                    {/* Signing Volume Trends (Area Chart - 3 cols) */}
                    <div className="xl:col-span-3 bg-white rounded-xl border border-slate-100 p-6 shadow-sm flex flex-col justify-between min-h-[360px]">
                        <div className="flex items-center gap-2 mb-6">
                            <TrendingUp size={18} className="text-primary" />
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Signing Volume Trends</h3>
                        </div>
                        <div className="h-64 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                                <AreaChart data={performance.monthly.map((item) => ({
                                    month: item.period,
                                    volume: item.completed,
                                    completed: item.completed,
                                }))}>
                                    <defs>
                                        <linearGradient id="colorVolume" x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="5%" stopColor="#1D76D2" stopOpacity={0.12} />
                                            <stop offset="95%" stopColor="#1D76D2" stopOpacity={0} />
                                        </linearGradient>
                                    </defs>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                                    <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748B', fontWeight: 600 }} />
                                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748B' }} />
                                    <Tooltip contentStyle={{ borderRadius: '8px', border: '1px solid #F1F5F9', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.05)', fontSize: 11 }} />
                                    <Area type="monotone" name="Inflow Volume" dataKey="volume" stroke="#1D76D2" fillOpacity={1} fill="url(#colorVolume)" strokeWidth={3} />
                                    <Area type="monotone" name="Completed Gate" dataKey="completed" stroke="#009688" fillOpacity={0} strokeWidth={2.5} strokeDasharray="6 6" />
                                    <Legend iconType="circle" wrapperStyle={{ fontSize: 11, fontWeight: 500, pt: 10 }} />
                                </AreaChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* Donut Chart (Rejection reasons - 2 cols) */}
                    <div className="xl:col-span-2 bg-white rounded-xl border border-slate-100 p-6 shadow-sm flex flex-col justify-between min-h-[360px]">
                        <div className="flex items-center gap-2 mb-2">
                            <BarChart2 size={18} className="text-ruby" />
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Rejection Frequency Reasons</h3>
                        </div>
                        <div className="h-56 w-full relative flex items-center justify-center">
                            <ResponsiveContainer width="100%" height="100%">
                                <PieChart>
                                    <Pie
                                        data={pieData}
                                        innerRadius={65}
                                        outerRadius={85}
                                        paddingAngle={4}
                                        dataKey="value"
                                    >
                                        {pieData.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={entry.color} />
                                        ))}
                                    </Pie>
                                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 6 }} />
                                </PieChart>
                            </ResponsiveContainer>
                            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none flex flex-col">
                                <span className="text-2xl font-black text-slate-800 leading-none">15%</span>
                                <span className="text-[9px] uppercase font-bold text-slate-400 mt-1 tracking-wider">Total Rate</span>
                            </div>
                        </div>
                        {/* Custom Legend */}
                        <div className="grid grid-cols-3 gap-2 border-t border-slate-50 pt-4 mt-2">
                            {pieData.map(entry => (
                                <div key={entry.name} className="flex flex-col items-center">
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: entry.color }} />
                                        <span className="text-[10px] text-slate-500 font-semibold">{entry.name}</span>
                                    </div>
                                    <span className="text-xs font-bold text-slate-700 mt-1">{entry.value}%</span>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Bottom Segment */}
                <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
                    
                    {/* Turnaround Time hours (Bar Chart - 2 cols) */}
                    <div className="xl:col-span-2 bg-white rounded-xl border border-slate-100 p-6 shadow-sm flex flex-col justify-between min-h-[340px]">
                        <div className="flex items-center gap-2 mb-6">
                            <Clock size={18} className="text-primary" />
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Avg. Turnaround Time (Hours)</h3>
                        </div>
                        <div className="h-56 w-full">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={performance.departments}>
                                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
                                    <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#64748B', fontWeight: 600 }} />
                                    <YAxis hide />
                                    <Tooltip cursor={{ fill: '#F8FAFC' }} contentStyle={{ borderRadius: 6, border: 'none', boxShadow: '0 5px 10px rgba(0,0,0,0.05)' }} />
                                    <Bar dataKey="reviewHours" fill="#1D76D2" radius={[4, 4, 0, 0]} barSize={32}>
                                        {performance.departments.map((entry, index) => (
                                            <Cell key={`cell-${index}`} fill={entry.reviewHours > 48 ? '#D32F2F' : '#1D76D2'} />
                                        ))}
                                    </Bar>
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    {/* Bottlenecks List (Table - 3 cols) */}
                    <div className="xl:col-span-3 bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden flex flex-col min-h-[340px]">
                        <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                <AlertTriangle size={15} className="text-ruby" /> Critical SLA Bottlenecks ( {'>'} 72h )
                            </h3>
                            <span className="text-[9px] font-black text-ruby bg-ruby/15 border border-ruby/20 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                                Needs Review
                            </span>
                        </div>
                        <div className="overflow-y-auto flex-1 pr-1 custom-scrollbar">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/20 text-slate-400 font-bold uppercase tracking-wider text-[9px] border-b border-slate-100">
                                        <th className="px-6 py-3">Pending Document</th>
                                        <th className="px-6 py-3">Current Holder</th>
                                        <th className="px-6 py-3 text-right">Age</th>
                                        <th className="px-6 py-3 text-right">SLA Action</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredBottlenecks.map(b => (
                                        <tr key={b.doc_id} className="hover:bg-slate-50/20 transition-all group">
                                            <td className="px-6 py-3.5">
                                                <div className="font-semibold text-slate-800 text-xs truncate max-w-[160px]">{b.title}</div>
                                                <div className="text-[9px] text-slate-400 font-mono mt-0.5">{b.doc_id}</div>
                                            </td>
                                            <td className="px-6 py-3.5">
                                                <div className="text-slate-700 font-bold text-xs flex items-center gap-1.5">
                                                    <div className="w-5 h-5 rounded-full bg-slate-100 flex items-center justify-center font-bold text-[9px] shadow-inner">{b.current_holder.charAt(0)}</div>
                                                    <span>{b.current_holder}</span>
                                                </div>
                                                <div className="text-[9px] text-slate-450 font-semibold uppercase tracking-tight mt-0.5">{b.department}</div>
                                            </td>
                                            <td className="px-6 py-3.5 text-right">
                                                <span className="text-ruby font-bold bg-ruby/5 px-2 py-0.5 rounded border border-ruby/10 tabular-nums text-[10px]">
                                                    {b.days_pending}d {b.hours_pending}h
                                                </span>
                                            </td>
                                            <td className="px-6 py-3.5 text-right">
                                                <button 
                                                    onClick={() => handleNudge(b.doc_id)}
                                                    className="text-primary hover:text-primary/80 font-bold text-[10px] uppercase tracking-wider hover:underline"
                                                >
                                                    Nudge User
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default DashboardView;
