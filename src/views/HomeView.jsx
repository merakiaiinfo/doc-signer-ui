import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Upload, FileUp, Loader2, AlertTriangle, Clock, FileText, ArrowUpRight, RefreshCw } from 'lucide-react';
import { docService } from '../services/docService';
import UploadModal from '../components/UploadModal';
import {
    DOCUMENT_FILE_ACCEPT,
    MAX_DOCUMENT_SIZE_BYTES,
    isSupportedDocumentFile,
} from '../utils/documentFormats';
import { getUserRoles, hasRole } from '../utils/userRoles';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const DOCUMENT_REFRESH_INTERVAL_MS = 30 * 1000;
const RETURNED_STATUSES = new Set(['RETURNED_FOR_FIX', 'RETURNED', 'RETURN_TO_AUTHOR']);

const isReturnedDocument = (doc) =>
    RETURNED_STATUSES.has(String(doc.status || '').toUpperCase());

const latestStageEntryTime = (doc, stage) => {
    const logs = Array.isArray(doc.audit_log) ? doc.audit_log : [];
    const times = logs.filter((log) => {
        const action = String(log.action_taken || log.action || '').toUpperCase();
        return Number(log.to_stage) === stage && Number(log.from_stage) !== stage &&
            ['APPROVE', 'APPROVED', 'SUBMITTED', 'RESUBMIT', 'RESUBMITTED', 'PUBLISH', 'PUBLISHED'].includes(action);
    }).map((log) => new Date(log.created_at || log.timestamp || '').getTime())
        .filter(Number.isFinite);
    return times.length ? Math.max(...times) : null;
};

const latestSignerAssignmentTime = (doc, signer, currentUser) => {
    const logs = Array.isArray(doc.audit_log) ? doc.audit_log : [];
    const signerId = String(signer?.user_id ?? currentUser?.user_id ?? '');
    const signerName = normalizeAuditName(signer?.full_name || signer?.name || currentUser?.full_name);
    const times = logs
        .filter((log) => String(log.action_taken || log.action || '').toUpperCase() === 'SIGNER_ADDED')
        .filter((log) => {
            const comments = String(log.comments || '');
            return (signerId && comments.includes(`user ${signerId}`)) ||
                (signerName && normalizeAuditName(comments).includes(`user ${signerName}`));
        })
        .map((log) => new Date(log.created_at || log.timestamp || '').getTime())
        .filter(Number.isFinite);
    return times.length ? Math.max(...times) : null;
};

const normalizeAuditName = (value) =>
    String(value || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ');

const STAT_DEFS = [
    { key: 'draft', label: 'Draft', dotClass: 'bg-slate-300' },
    { key: 'pendingAction', label: 'Pending review', dotClass: 'bg-amber-400' },
    { key: 'signed', label: 'Signed', dotClass: 'bg-emerald' },
];

const HomeView = ({ currentUser }) => {
    const userRoles = getUserRoles(currentUser);
    const hasAuthorRole = userRoles.includes('Author');
    const hasReviewerRole = userRoles.includes('Reviewer');
    const hasApproverRole = userRoles.includes('Approver');
    const isAdmin = userRoles.includes('Admin');
    const canUpload = hasAuthorRole || isAdmin;
    const canSeePendingWork = hasReviewerRole || hasApproverRole || hasAuthorRole || isAdmin;
    const actionLabel = isAdmin
        ? 'Active workflows'
        : hasAuthorRole && (hasReviewerRole || hasApproverRole)
            ? 'Pending workflow actions'
            : hasReviewerRole && hasApproverRole
                ? 'Pending review & approval'
                : hasApproverRole
                    ? 'Pending approval'
                    : hasReviewerRole
                        ? 'Pending review'
                        : hasAuthorRole
                            ? 'Awaiting review / approval'
                            : 'Pending review / approval';
    const visibleStats = (canUpload ? STAT_DEFS : STAT_DEFS.filter((stat) => stat.key !== 'draft'))
        .map((stat) => stat.key === 'pendingAction' ? { ...stat, label: actionLabel } : stat);
    const [documents, setDocuments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [lastRefreshedAt, setLastRefreshedAt] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [droppedFile, setDroppedFile] = useState(null);
    const [dragOver, setDragOver] = useState(false);
    const fileInputRef = useRef(null);
    const navigate = useNavigate();

    const loadDocuments = useCallback(async (showLoading = true) => {
        if (showLoading) setLoading(true);
        else setRefreshing(true);
        setLoadError('');
        try {
            const data = await docService.getHomeDocuments();
            setDocuments(Array.isArray(data) ? data : []);
            setLastRefreshedAt(new Date());
        } catch (err) {
            console.error('Failed to fetch documents', err);
            setLoadError(`Could not load the document summary. ${err.message}`);
        } finally {
            if (showLoading) setLoading(false);
            else setRefreshing(false);
        }
    }, []);

    useEffect(() => {
        loadDocuments();
        const refreshIfVisible = () => {
            if (document.visibilityState === 'visible') loadDocuments(false);
        };
        const intervalId = window.setInterval(refreshIfVisible, DOCUMENT_REFRESH_INTERVAL_MS);
        window.addEventListener('focus', refreshIfVisible);
        document.addEventListener('visibilitychange', refreshIfVisible);
        return () => {
            window.clearInterval(intervalId);
            window.removeEventListener('focus', refreshIfVisible);
            document.removeEventListener('visibilitychange', refreshIfVisible);
        };
    }, [loadDocuments]);

    const isCurrentUser = (id) => id !== undefined && id !== null &&
        String(id) === String(currentUser?.user_id);
    const isAssignedToCurrentUser = (assignment) => {
        const assignedId = assignment && typeof assignment === 'object'
            ? assignment.user_id ?? assignment.id
            : assignment;
        return isCurrentUser(assignedId) ||
            (typeof assignment === 'object' && assignment !== null &&
                String(assignment.full_name || assignment.name || '').toLowerCase() ===
                String(currentUser?.full_name || '').toLowerCase());
    };
    const firstName = (currentUser?.full_name || '').split(' ')[0];

    const allPendingWork = useMemo(() => {
        const expectedRoleByStage = { 2: 'reviewer', 3: 'approver' };
        return documents
            .flatMap((doc) => {
                if (isReturnedDocument(doc)) {
                    if (!isCurrentUser(doc.author_id)) return [];
                    const updatedAt = doc.updated_at || doc.created_at;
                    const updatedTime = new Date(updatedAt || '').getTime();
                    return [{
                        ...doc,
                        pendingRole: 'Returned',
                        pendingTimestamp: Number.isFinite(updatedTime) ? updatedTime : 0,
                        pendingTimeLabel: 'Returned',
                    }];
                }

                const stage = Number(doc.current_stage_id);
                const expectedRole = expectedRoleByStage[stage];
                if (!expectedRole || doc.status === 'DRAFT' || doc.status === 'CLOSED') return [];
                if (!isAdmin && !hasRole(currentUser, expectedRole === 'reviewer' ? 'Reviewer' : 'Approver')) return [];

                const signers = Array.isArray(doc.signers) ? doc.signers : [];
                const signer = signers.find((item) => isCurrentUser(item.user_id));
                if (signer) {
                    const role = String(signer.role_name || signer.role || '').toLowerCase();
                    if (!role.includes(expectedRole) ||
                        ['SIGNED', 'APPROVED', 'COMPLETED', 'DONE'].includes(String(signer.status || '').toUpperCase())) {
                        return [];
                    }
                } else {
                    const assignedUser = stage === 2
                        ? doc.assigned_reviewer_id ?? doc.reviewer_user_id ?? doc.assigned_reviewer ?? doc.reviewer
                        : doc.assigned_approver_id ?? doc.approver_user_id ?? doc.assigned_approver ?? doc.approver;
                    if (!isAssignedToCurrentUser(assignedUser)) return [];
                }

                const stageEntryTime = latestStageEntryTime(doc, stage);
                const signerAssignmentTime = latestSignerAssignmentTime(doc, signer, currentUser);
                const assignedAt = signerAssignmentTime ?? signer?.assigned_at ?? doc.stage_updated_at;
                const updatedAt = assignedAt || doc.updated_at || signer?.created_at || doc.created_at;
                const updatedTime = assignedAt != null
                    ? assignedAt
                    : (stageEntryTime ?? new Date(updatedAt || '').getTime());
                return [{
                    ...doc,
                    pendingRole: expectedRole,
                    pendingTimestamp: Number.isFinite(updatedTime) ? updatedTime : 0,
                    pendingTimeLabel: assignedAt != null ? 'Assigned' : stageEntryTime != null ? 'Updated' : doc.updated_at ? 'Updated' : 'Created',
                }];
            })
            .sort((a, b) => b.pendingTimestamp - a.pendingTimestamp);
    }, [documents, currentUser?.user_id, currentUser?.full_name, userRoles.join('|')]);
    const pendingWork = allPendingWork.slice(0, 5);

    // Active pending work is not limited by the 30-day summary window.
    const stats = useMemo(() => {
        const cutoff = Date.now() - THIRTY_DAYS_MS;
        const recent = documents.filter((d) => {
            const created = new Date(d.created_at).getTime();
            return Number.isFinite(created) && created >= cutoff;
        });

        const draft = documents.filter((doc) =>
            doc.status === 'DRAFT' && isCurrentUser(doc.author_id)
        ).length;
        const ownedPending = hasAuthorRole
            ? documents.filter((doc) =>
                isCurrentUser(doc.author_id) &&
                (isReturnedDocument(doc) ||
                    ([2, 3].includes(Number(doc.current_stage_id)) &&
                        doc.status !== 'DRAFT' &&
                        doc.status !== 'CLOSED'))
            )
            : [];
        const pendingAction = isAdmin
            ? documents.filter((doc) =>
                (isReturnedDocument(doc) && isCurrentUser(doc.author_id)) ||
                    ([2, 3].includes(Number(doc.current_stage_id)) &&
                        doc.status !== 'DRAFT' &&
                        doc.status !== 'CLOSED')
            ).length
            : new Set([...allPendingWork, ...ownedPending].map((doc) => String(doc.doc_id))).size;
        const signed = recent.filter((doc) => {
            const signers = Array.isArray(doc.signers) ? doc.signers : [];
            return signers.some((signer) =>
                isCurrentUser(signer.user_id) && String(signer.status || '').toUpperCase() === 'SIGNED'
            );
        }).length;

        return { pendingAction, draft, signed };
    }, [documents, allPendingWork, currentUser?.user_id, hasAuthorRole, isAdmin]);

    const formatPendingTime = (timestamp) => {
        if (!timestamp) return 'Time unavailable';
        const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
        if (elapsedMinutes < 1) return 'Just now';
        if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;
        const elapsedHours = Math.floor(elapsedMinutes / 60);
        if (elapsedHours < 24) return `${elapsedHours}h ago`;
        const elapsedDays = Math.floor(elapsedHours / 24);
        return `${elapsedDays}d ago`;
    };

    const openModal = (file = null) => {
        setDroppedFile(file);
        setIsModalOpen(true);
    };

    const handleDrop = (event) => {
        event.preventDefault();
        setDragOver(false);
        const file = event.dataTransfer?.files?.[0];
        if (!file) {
            openModal(null);
            return;
        }
        if (!isSupportedDocumentFile(file)) {
            alert('Unsupported file format. Choose PDF, DOC, DOCX, or TXT.');
            return;
        }
        if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
            alert('The document exceeds the 25MB size limit.');
            return;
        }
        openModal(file);
    };

    return (
        <div className="flex-1 overflow-y-auto bg-[#F8FAFC]">
            {canUpload && (
                <UploadModal
                    isOpen={isModalOpen}
                    onClose={() => {
                        setIsModalOpen(false);
                        setDroppedFile(null);
                        loadDocuments();
                    }}
                    onRefresh={loadDocuments}
                    initialFile={droppedFile}
                />
            )}

            {canUpload && (
                <input
                    ref={fileInputRef}
                    type="file"
                    accept={DOCUMENT_FILE_ACCEPT}
                    className="hidden"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                    if (file) {
                        if (!isSupportedDocumentFile(file)) {
                            alert('Unsupported file format. Choose PDF, DOC, DOCX, or TXT.');
                        } else if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
                            alert('The document exceeds the 25MB size limit.');
                        } else {
                            openModal(file);
                        }
                    }
                        e.target.value = '';
                    }}
                />
            )}

            <div className="max-w-5xl mx-auto px-8 py-10 space-y-8">
                {/* Greeting */}
                <div className="flex items-start justify-between gap-4">
                    <div>
                    <h1 className="text-3xl font-bold text-slate-800 tracking-tight">
                        Hello, {firstName || 'there'}!
                    </h1>
                    <p className="text-sm text-slate-500 font-medium mt-1">
                        Your documents summary for the last 30 days
                    </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                        <button
                            type="button"
                            onClick={() => loadDocuments(false)}
                            disabled={refreshing}
                            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 shadow-sm transition-colors hover:border-primary hover:text-primary disabled:cursor-wait disabled:opacity-60"
                        >
                            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} />
                            Refresh
                        </button>
                        {lastRefreshedAt && (
                            <span className="text-[10px] text-slate-400">
                                Updated {lastRefreshedAt.toLocaleTimeString()}
                            </span>
                        )}
                    </div>
                </div>

                {/* Summary cards */}
                <div className={`grid grid-cols-2 ${visibleStats.length >= 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'} gap-4`}>
                    {visibleStats.map((stat) => (
                        <div
                            key={stat.key}
                            className="bg-white rounded-xl border border-slate-100 shadow-sm px-6 py-5"
                        >
                            <div className="flex items-baseline gap-3">
                                {loading ? (
                                    <Loader2 size={26} className="animate-spin text-slate-300" />
                                ) : (
                                    <span className="text-4xl font-bold text-slate-700 tabular-nums">
                                        {stats[stat.key]}
                                    </span>
                                )}
                            </div>
                            <div className="mt-2 flex items-center gap-2">
                                <span className={`w-2 h-2 rounded-full ${stat.dotClass}`} />
                                <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                                    {stat.label}
                                </span>
                            </div>
                        </div>
                    ))}
                </div>

                {loadError && (
                    <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-700">
                        <AlertTriangle size={14} className="shrink-0" />
                        {loadError}
                    </div>
                )}

                {canSeePendingWork && (
                    <section className="rounded-2xl border border-slate-100 bg-white shadow-sm overflow-hidden">
                        <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-6 py-5">
                            <div>
                                <h2 className="text-base font-bold text-slate-800">Latest work waiting for you</h2>
                                <p className="mt-1 text-xs text-slate-500">
                                    {hasAuthorRole
                                        ? 'Returned documents and workflow tasks needing your attention appear here.'
                                        : hasReviewerRole && hasApproverRole
                                        ? 'Your newest review and approval tasks appear here.'
                                        : hasApproverRole
                                            ? 'Your newest approval tasks appear here.'
                                            : 'Your newest review tasks appear here.'}
                                </p>
                            </div>
                            <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                                {loading ? '…' : stats.pendingAction} pending
                            </span>
                        </div>
                        {pendingWork.length > 0 ? (
                            <div className="divide-y divide-slate-100">
                                {pendingWork.map((doc) => (
                                    <button
                                        key={doc.doc_id}
                                        type="button"
                                        onClick={() => navigate(`/documents/${doc.doc_id}`)}
                                        className="group flex w-full items-center gap-4 px-6 py-4 text-left transition-colors hover:bg-slate-50"
                                    >
                                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/10 bg-primary/5 text-primary">
                                            <FileText size={18} />
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-bold text-slate-800">{doc.title}</span>
                                            <span className="mt-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                                                {doc.pendingRole} · Stage {doc.current_stage_id === undefined ? '' : Number(doc.current_stage_id)}
                                            </span>
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-slate-500" title={doc.pendingTimestamp ? new Date(doc.pendingTimestamp).toLocaleString() : 'Time unavailable'}>
                                            <Clock size={13} />
                                            {doc.pendingTimeLabel} {formatPendingTime(doc.pendingTimestamp)}
                                        </span>
                                        <ArrowUpRight size={15} className="shrink-0 text-slate-300 transition-colors group-hover:text-primary" />
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <div className="px-6 py-10 text-center">
                                <p className="text-sm font-semibold text-slate-600">You’re all caught up</p>
                                <p className="mt-1 text-xs text-slate-400">
                                    {hasAuthorRole
                                        ? 'Returned documents and workflow tasks needing your attention will show here.'
                                        : 'New documents waiting for your review or approval will show here.'}
                                </p>
                            </div>
                        )}
                    </section>
                )}

                {/* Upload dropzone */}
                {canUpload && <div
                    onDragOver={(e) => {
                        e.preventDefault();
                        setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={handleDrop}
                    role="button"
                    tabIndex={0}
                    aria-label="Upload a document to get signed"
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            fileInputRef.current?.click();
                        }
                    }}
                    className={`w-full rounded-2xl border-2 border-dashed bg-white px-6 py-16 flex flex-col items-center justify-center text-center cursor-pointer transition-colors select-none ${
                        dragOver
                            ? 'border-primary bg-primary/5'
                            : 'border-slate-200 hover:border-primary/50 hover:bg-slate-50'
                    }`}
                >
                    <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-4">
                        <FileUp size={26} />
                    </div>
                    <p className="text-sm font-bold text-slate-600">Drop documents here to get signed</p>
                    <p className="text-[11px] text-slate-400 font-medium mt-1">
                        or browse from your computer (.pdf, .doc, .docx, .txt)
                    </p>
                    <span className="mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-primary/95 transition-colors">
                        <Upload size={16} /> Upload
                    </span>
                </div>}
            </div>
        </div>
    );
};

export default HomeView;
