import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Search, Filter, Eye, Pencil, MoreVertical, Trash2, Download, ChevronLeft, ChevronRight, Upload, FileText, CheckCircle2, AlertTriangle, AlertCircle, RefreshCw, Mail } from 'lucide-react';
import { StatusBadge } from '../components/CommonUI';
import { docService } from '../services/docService';
import { isLastPendingSignerInCurrentStage } from '../utils/workflowSigners';
import ReplaceSignerModal from '../components/ReplaceSignerModal';
import { useNavigate } from 'react-router-dom';
import UploadModal from '../components/UploadModal';
import { hasRole } from '../utils/userRoles';

const DocumentsListView = ({ currentUser }) => {
    const canCreate = hasRole(currentUser, 'Author') || hasRole(currentUser, 'Admin');
    const isAuthor = hasRole(currentUser, 'Author');
    const isAdmin = hasRole(currentUser, 'Admin');
    const [documents, setDocuments] = useState([]);
    const [filteredDocs, setFilteredDocs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [currentPage, setCurrentPage] = useState(1);
    const [pagination, setPagination] = useState(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [draftViewId, setDraftViewId] = useState(null);
    const [draftViewMode, setDraftViewMode] = useState('view');
    const [searchTerm, setSearchTerm] = useState('');
    const [activeTab, setActiveTab] = useState('all'); // all, pending, completed, archived
    const [openMenuDocId, setOpenMenuDocId] = useState(null);
    const [actionMenuAnchor, setActionMenuAnchor] = useState(null);
    const [deletingPendingAssignmentId, setDeletingPendingAssignmentId] = useState(null);
    const [replacementRequest, setReplacementRequest] = useState(null);
    const [renameDocument, setRenameDocument] = useState(null);
    const [renameTitle, setRenameTitle] = useState('');
    const [renameError, setRenameError] = useState('');
    const [renaming, setRenaming] = useState(false);
    const actionMenuRef = useRef(null);
    const [actionMenuPosition, setActionMenuPosition] = useState(null);
    const navigate = useNavigate();

    const closeActionMenu = () => {
        setOpenMenuDocId(null);
        setActionMenuAnchor(null);
        setActionMenuPosition(null);
    };

    const openRename = (doc) => {
        closeActionMenu();
        setRenameDocument(doc);
        setRenameTitle(doc.title || '');
        setRenameError('');
    };

    const saveRename = async (event) => {
        event.preventDefault();
        const title = renameTitle.trim();
        if (!title) {
            setRenameError('Enter a document title.');
            return;
        }
        if (!renameDocument || title === renameDocument.title) return;
        setRenaming(true);
        setRenameError('');
        try {
            await docService.updateReturnedDocument(renameDocument.doc_id, { title, resubmit: false });
            const updateTitle = (doc) => String(doc.doc_id) === String(renameDocument.doc_id)
                ? { ...doc, title } : doc;
            setDocuments((items) => items.map(updateTitle));
            setFilteredDocs((items) => items.map(updateTitle));
            setRenameDocument(null);
        } catch (error) {
            setRenameError(error.message || 'Could not rename the document.');
        } finally {
            setRenaming(false);
        }
    };

    const updateActionMenuPosition = () => {
        const anchorRect = actionMenuAnchor?.getBoundingClientRect();
        const menu = actionMenuRef.current;
        if (!anchorRect || !menu) return;

        const menuHeight = menu.offsetHeight;
        const menuWidth = menu.offsetWidth;
        const spaceBelow = window.innerHeight - anchorRect.bottom;
        const top = spaceBelow >= menuHeight + 8 || anchorRect.top < menuHeight + 8
            ? anchorRect.bottom + 4
            : anchorRect.top - menuHeight - 4;
        setActionMenuPosition({
            top: Math.max(8, Math.min(top, window.innerHeight - menuHeight - 8)),
            left: Math.max(8, Math.min(anchorRect.right - menuWidth, window.innerWidth - menuWidth - 8)),
        });
    };

    const fetchDocs = async (requestedPage = currentPage) => {
        setLoading(true);
        try {
            const result = await docService.getHomeDocuments({ page: requestedPage });
            const list = Array.isArray(result.documents) ? result.documents : [];
            setDocuments(list);
            setFilteredDocs(list);
            setCurrentPage(result.pagination.page);
            setPagination(result.pagination);
        } catch (err) {
            console.error("Failed to fetch documents", err);
            setDocuments([]);
            setFilteredDocs([]);
            setPagination(null);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDocs();
    }, []);

    useEffect(() => {
        if (openMenuDocId === null) return undefined;

        const handlePointerDown = (event) => {
            if (
                !actionMenuAnchor?.contains(event.target) &&
                !actionMenuRef.current?.contains(event.target)
            ) {
                closeActionMenu();
            }
        };
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') closeActionMenu();
        };

        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('scroll', updateActionMenuPosition, true);
        window.addEventListener('resize', updateActionMenuPosition);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('scroll', updateActionMenuPosition, true);
            window.removeEventListener('resize', updateActionMenuPosition);
        };
    }, [openMenuDocId, actionMenuAnchor]);

    useLayoutEffect(() => {
        if (openMenuDocId !== null) updateActionMenuPosition();
    }, [openMenuDocId, actionMenuAnchor, documents]);

    const isDocumentAuthor = (doc) =>
        String(doc.author_id) === String(currentUser.user_id);

    const canManageDraft = (doc) =>
        canCreate &&
        doc.status === 'DRAFT' &&
        isDocumentAuthor(doc);

    const openDocument = (doc) => {
        if (doc.status === 'DRAFT' && canManageDraft(doc)) {
            setDraftViewId(doc.doc_id);
            setDraftViewMode('view');
            setIsModalOpen(true);
            return;
        }
        navigate(`/documents/${doc.doc_id}`);
    };

    const isCompleted = (doc) => doc.current_stage_id === 4 || doc.status === 'CLOSED';
    const isReturned = (doc) =>
        ['RETURNED_FOR_FIX', 'RETURNED', 'RETURN_TO_AUTHOR'].includes(
            String(doc.status || '').toUpperCase()
        );

    const getSignerRegistryDetails = (doc) => {
        const signers = Array.isArray(doc.signers) ? doc.signers : [];
        const stage = Number(doc.current_stage_id);
        const stageSigners = signers.filter((signer) => {
            if (stage === 1) {
                return ['author', 'signer'].some((role) =>
                    String(signer.role_name || signer.role || '').toLowerCase().includes(role)
                );
            }
            if (stage === 2) {
                return String(signer.role_name || signer.role || '').toLowerCase().includes('review');
            }
            if (stage === 3) {
                return String(signer.role_name || signer.role || '').toLowerCase().includes('approv');
            }
            return stage === 4;
        });
        const completedSigners = stageSigners.filter((signer) =>
            ['SIGNED', 'APPROVED', 'COMPLETED', 'DONE'].includes(
                String(signer.status || '').toUpperCase()
            )
        );
        const pendingSigners = stageSigners.filter((signer) =>
            !['SIGNED', 'APPROVED', 'COMPLETED', 'DONE'].includes(
                String(signer.status || '').toUpperCase()
            )
        );

        return { completedSigners, pendingSigners };
    };

    const getSignerName = (signer) =>
        signer.full_name || signer.name || signer.email || `User ${signer.user_id}`;

    const getSignerAssignmentId = (signer) =>
        signer?.signer_assignment_id ??
        signer?.signerAssignmentId ??
        signer?.assignment_id ??
        signer?.signer_id ??
        signer?.id;

    const getReturnedReviewerName = (doc) => {
        const signers = Array.isArray(doc.signers) ? doc.signers : [];
        const reviewer = signers.find((signer) =>
            String(signer.role_name || signer.role || '').toLowerCase().includes('review')
        );
        const auditLogs = Array.isArray(doc.audit_log) ? doc.audit_log : [];
        const returnLog = [...auditLogs].reverse().find((log) =>
            ['RETURN', 'RETURNED', 'RETURNED_FOR_FIX', 'RETURN_TO_AUTHOR'].includes(
                String(log.action_taken || log.action || '').toUpperCase()
            )
        );
        const performerId = returnLog?.performer_id ?? returnLog?.user_id ??
            returnLog?.performer_user_id ?? returnLog?.by;
        const returner = performerId == null
            ? null
            : signers.find((signer) => String(signer.user_id) === String(performerId));

        const reviewerName = returner || reviewer;
        return returnLog?.performer_name || (reviewerName ? getSignerName(reviewerName) : '');
    };

    const renderPendingSignerBadges = (signers) => signers.map((signer, index) => (
        <span
            key={`${signer.user_id ?? signer.email ?? index}-${index}`}
            title={getSignerName(signer)}
            className="inline-flex max-w-full items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[9px] font-semibold text-amber-700"
        >
            <span className="h-1 w-1 shrink-0 rounded-full bg-amber-500" />
            <span className="truncate">Pending: {getSignerName(signer)}</span>
        </span>
    ));

    const renderReturnedBadge = (reviewerName) => {
        const label = reviewerName ? `Return: ${reviewerName}` : 'Returned';
        return (
            <span
                title={label}
                className="inline-flex max-w-full items-center gap-1 rounded border border-[#D32F2F]/20 bg-[#D32F2F]/10 px-2.5 py-1 text-[9px] font-semibold text-[#D32F2F]"
            >
                <span className="h-1 w-1 shrink-0 rounded-full bg-[#D32F2F]" />
                <span className="truncate">{label}</span>
            </span>
        );
    };

    const shouldShowRegistryBadge = (doc) =>
        doc.status === 'DRAFT' || doc.status === 'CLOSED' || isReturned(doc);

    const downloadDocument = async (doc) => {
        closeActionMenu();
        try {
            await docService.downloadDocument(doc.doc_id, doc);
        } catch (err) {
            console.error('Failed to download document', err);
            window.alert(`Could not download "${doc.title}". ${err.message}`);
        }
    };

    const deleteDraft = async (doc) => {
        if (!window.confirm(`Delete "${doc.title}"? This action cannot be undone.`)) return;
        try {
            await docService.deleteDocument(doc.doc_id);
            setOpenMenuDocId(null);
            await fetchDocs();
        } catch (err) {
            console.error('Failed to delete document', err);
            window.alert(`Could not delete "${doc.title}". ${err.message}`);
        }
    };

    const deletePendingSignerAssignment = async (doc) => {
        const pendingSigner = getSignerRegistryDetails(doc).pendingSigners[0];
        const signerAssignmentId = getSignerAssignmentId(pendingSigner);
        if (signerAssignmentId == null) return;

        if (isLastPendingSignerInCurrentStage(doc, pendingSigner, doc.signers)) {
            closeActionMenu();
            setReplacementRequest({ document: doc, signer: pendingSigner });
            return;
        }

        const signerName = pendingSigner ? getSignerName(pendingSigner) : 'pending signer';
        if (!window.confirm(`Remove pending assignment for ${signerName}?`)) return;

        closeActionMenu();
        setDeletingPendingAssignmentId(signerAssignmentId);
        try {
            await docService.deleteSignerAssignment(doc.doc_id, signerAssignmentId, pendingSigner.user_id);
            const updated = await docService.getDocumentById(doc.doc_id, { hydrateSignatures: false });
            if (Array.isArray(updated.signers) && updated.signers.some((signer) =>
                String(signer.user_id) === String(pendingSigner.user_id)
            )) {
                throw new Error('The server still lists this signer. The removal has not been reflected in the document.');
            }
            const replaceDocument = (items) => items.map((item) =>
                String(item.doc_id) === String(doc.doc_id) ? { ...item, ...updated } : item
            );
            setDocuments(replaceDocument);
            setFilteredDocs(replaceDocument);
        } catch (err) {
            console.error('Failed to remove pending signer assignment', err);
            window.alert(`Could not remove the pending assignment. ${err.message}`);
        } finally {
            setDeletingPendingAssignmentId(null);
        }
    };

    const replacePendingSigner = async (replacementUser) => {
        if (!replacementRequest) return;
        const { document: listedDocument, signer: oldSigner } = replacementRequest;
        const assignmentId = getSignerAssignmentId(oldSigner);
        setDeletingPendingAssignmentId(assignmentId);
        try {
            const currentDetails = await docService.getDocumentById(listedDocument.doc_id, { hydrateSignatures: false });
            const roleName = Number(currentDetails.current_stage_id) === 2 ? 'Reviewer' : 'Approver';

            // Step 1: delete the old signer
            if (assignmentId != null) {
                await docService.deleteSignerAssignment(currentDetails.doc_id, assignmentId, oldSigner.user_id);
            }

            // Step 2: add the replacement through the signer assignment endpoint
            const newSigner = {
                user_id: Number(replacementUser.user_id),
                role_name: roleName,
                sign_order: oldSigner.sign_order,
                x_pos: oldSigner.x_pos || 0,
                y_pos: oldSigner.y_pos || 0,
                page_number: oldSigner.page_number || 1,
                box_width_px: oldSigner.box_width_px || 150,
                box_height_px: oldSigner.box_height_px || 50,
                status: 'PENDING',
            };
            await docService.addSignerAssignments(currentDetails.doc_id, [newSigner]);

            setReplacementRequest(null);
            await fetchDocs();
        } catch (error) {
            window.alert(`Could not replace the pending signer. ${error.message}`);
        } finally {
            setDeletingPendingAssignmentId(null);
        }
    };

    const renderActionMenu = (doc) => (
        <div className="relative inline-block text-left" onClick={(event) => event.stopPropagation()}>
            <button
                type="button"
                aria-label={`Actions for ${doc.title}`}
                aria-haspopup="menu"
                aria-expanded={openMenuDocId === doc.doc_id}
                onClick={(event) => {
                    if (openMenuDocId === doc.doc_id) {
                        closeActionMenu();
                    } else {
                        setActionMenuPosition(null);
                        setActionMenuAnchor(event.currentTarget);
                        setOpenMenuDocId(doc.doc_id);
                    }
                }}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
            >
                <MoreVertical size={18} />
            </button>
            {openMenuDocId === doc.doc_id && createPortal(
                <div
                    ref={actionMenuRef}
                    role="menu"
                    className="fixed z-50 w-40 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                    style={actionMenuPosition || { top: 0, left: 0, visibility: 'hidden' }}
                    onClick={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            closeActionMenu();
                            if (doc.status === 'DRAFT' && canManageDraft(doc)) {
                                setDraftViewId(doc.doc_id);
                                setDraftViewMode('view');
                                setIsModalOpen(true);
                            } else {
                                navigate(`/documents/${doc.doc_id}`);
                            }
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                        <Eye size={14} /> View
                    </button>
                    {canManageDraft(doc) && (
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                                closeActionMenu();
                                setDraftViewId(doc.doc_id);
                                setDraftViewMode('edit');
                                setIsModalOpen(true);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                            <Pencil size={14} /> Edit
                        </button>
                    )}
                    {isCompleted(doc) && (
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => downloadDocument(doc)}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                            <Download size={14} /> Download
                        </button>
                    )}
                    {!isCompleted(doc) && doc.status !== 'DRAFT' && isDocumentAuthor(doc) && (
                        <>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    closeActionMenu();
                                    window.alert(`Email reminder for "${doc.title}" is coming soon.`);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                                <Mail size={14} /> Email reminder
                            </button>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => openRename(doc)}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                                <Pencil size={14} /> Rename
                            </button>
                            {getSignerAssignmentId(
                                getSignerRegistryDetails(doc).pendingSigners[0]
                            ) != null ? (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => deletePendingSignerAssignment(doc)}
                                    disabled={deletingPendingAssignmentId != null}
                                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    <Trash2 size={14} />
                                    {deletingPendingAssignmentId != null
                                        ? 'Removing pending...'
                                        : 'Delete pending'}
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    role="menuitem"
                                    disabled
                                    className="flex w-full cursor-not-allowed items-center gap-2 px-3 py-2 text-left text-xs font-medium text-slate-300"
                                >
                                    <Trash2 size={14} /> Delete pending
                                </button>
                            )}
                        </>
                    )}
                    {canManageDraft(doc) && (
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => deleteDraft(doc)}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50"
                        >
                            <Trash2 size={14} /> Delete
                        </button>
                    )}
                </div>,
                document.body
            )}
        </div>
    );

    // Filter documents based on Search and Tab
    useEffect(() => {
        let docs = [...documents];

        // Apply Tab Filter
        if (activeTab === 'pending') {
            // Pending means submitted and waiting at a signer stage, not a saved draft.
            docs = docs.filter(d => {
                const signers = Array.isArray(d.signers) ? d.signers : [];
                const assignedSigner = signers.find((signer) =>
                    String(signer.user_id) === String(currentUser.user_id)
                );
                const signerStatus = String(assignedSigner?.status || '').toUpperCase();
                const signerRole = String(
                    assignedSigner?.role_name || assignedSigner?.role || ''
                ).toLowerCase();
                const isSigned = ['SIGNED', 'APPROVED', 'COMPLETED', 'DONE'].includes(signerStatus);
                const fallbackAssignedUser = Number(d.current_stage_id) === 2
                    ? d.assigned_reviewer_id ?? d.reviewer_user_id
                    : d.assigned_approver_id ?? d.approver_user_id;
                const isFallbackAssigned = fallbackAssignedUser != null &&
                    String(fallbackAssignedUser) === String(currentUser.user_id);
                const isReviewerPending = hasRole(currentUser, 'Reviewer') &&
                    Number(d.current_stage_id) === 2 &&
                    (assignedSigner ? signerRole.includes('review') : isFallbackAssigned) &&
                    !isSigned;
                const isApproverPending = hasRole(currentUser, 'Approver') &&
                    Number(d.current_stage_id) === 3 &&
                    (assignedSigner ? signerRole.includes('approv') : isFallbackAssigned) &&
                    !isSigned;
                const isAuthorsPending = isAuthor &&
                    String(d.author_id) === String(currentUser.user_id) &&
                    [2, 3].includes(Number(d.current_stage_id)) &&
                    d.status !== 'CLOSED';
                return isAdmin
                    ? [2, 3].includes(Number(d.current_stage_id)) &&
                        d.status !== 'DRAFT' && d.status !== 'CLOSED'
                    : isReviewerPending || isApproverPending || isAuthorsPending;
            });
        } else if (activeTab === 'drafts') {
            docs = docs.filter(d =>
                d.status === 'DRAFT' &&
                String(d.author_id) === String(currentUser.user_id)
            );
        } else if (activeTab === 'completed') {
            docs = docs.filter(d => d.current_stage_id === 4 || d.status === 'CLOSED');
        } else if (activeTab === 'archived') {
            // Simulated archived docs (subset of closed/old docs)
            docs = docs.filter(d => d.status === 'CLOSED');
        }

        // Apply Search Filter
        if (searchTerm.trim() !== '') {
            const term = searchTerm.toLowerCase();
            docs = docs.filter(d => 
                d.title.toLowerCase().includes(term) || 
                d.doc_id.toString().includes(term) ||
                (d.department && d.department.toLowerCase().includes(term))
            );
        }

        setFilteredDocs(docs);
    }, [documents, searchTerm, activeTab, currentUser]);

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-[#F8FAFC]">
            {replacementRequest && (
                <ReplaceSignerModal
                    document={replacementRequest.document}
                    signer={replacementRequest.signer}
                    signers={replacementRequest.document.signers || []}
                    busy={deletingPendingAssignmentId != null}
                    onCancel={() => setReplacementRequest(null)}
                    onReplace={replacePendingSigner}
                />
            )}
            {renameDocument && createPortal(
                <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 p-4">
                    <form role="dialog" aria-modal="true" aria-labelledby="rename-document-title" onSubmit={saveRename}
                        onKeyDown={(event) => {
                            if (event.key === 'Escape' && !renaming) setRenameDocument(null);
                        }}
                        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
                        <h2 id="rename-document-title" className="text-base font-bold text-slate-800">Rename document</h2>
                        <label htmlFor="rename-document-input" className="mt-4 block text-xs font-semibold text-slate-600">Document title</label>
                        <input id="rename-document-input" autoFocus value={renameTitle} disabled={renaming}
                            onFocus={(event) => event.target.select()}
                            onChange={(event) => { setRenameTitle(event.target.value); setRenameError(''); }}
                            className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20" />
                        {renameError && <p role="alert" className="mt-2 text-xs text-red-600">{renameError}</p>}
                        <div className="mt-5 flex justify-end gap-2">
                            <button type="button" disabled={renaming} onClick={() => setRenameDocument(null)} className="btn-secondary h-10 text-xs">Cancel</button>
                            <button type="submit" disabled={renaming || !renameTitle.trim() || renameTitle.trim() === renameDocument.title}
                                className="btn-primary h-10 text-xs disabled:opacity-50">{renaming ? 'Saving...' : 'Save title'}</button>
                        </div>
                    </form>
                </div>,
                document.body
            )}
            <UploadModal
                isOpen={isModalOpen}
                initialDraftId={draftViewId}
                initialDraftMode={draftViewMode}
                onClose={() => {
                    setIsModalOpen(false);
                    setDraftViewId(null);
                    setDraftViewMode('view');
                }}
                onRefresh={fetchDocs}
            />

            {/* Header section matching Stitch design */}
            <header className="sticky top-0 z-10 bg-white border-b border-slate-200/80 px-8 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 select-none shrink-0">
                <div>
                    <h1 className="text-xl font-bold text-slate-800 tracking-tight leading-tight">Documents Registry</h1>
                    <p className="text-xs text-slate-500 font-medium mt-0.5">Manage and track cryptographic compliance transitions</p>
                </div>
                <div className="flex items-center gap-3">
                    <button 
                        onClick={() => fetchDocs()}
                        className="p-2.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors shadow-sm"
                        title="Reload list"
                    >
                        <RefreshCw size={16} />
                    </button>
                    {canCreate && (
                        <button
                            onClick={() => setIsModalOpen(true)}
                            className="bg-primary hover:bg-primary/95 text-white px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-all shadow-sm hover:shadow-md active:scale-95"
                        >
                            <Upload size={18} /> Upload New Document
                        </button>
                    )}
                </div>
            </header>

            {/* Main Area */}
            <div className="flex-1 overflow-y-auto p-8 space-y-6">
                
                {/* Search and Filters row */}
                <div className="flex flex-col sm:flex-row gap-4 justify-between items-stretch sm:items-center bg-white p-4 rounded-xl border border-slate-100 shadow-sm select-none">
                    {/* Navigation Tabs */}
                    <div className="flex border-b border-slate-100 gap-6 overflow-x-auto whitespace-nowrap scrollbar-none">
                        {[
                            { id: 'all', label: 'All Documents' },
                            ...(canCreate ? [{ id: 'drafts', label: 'Drafts' }] : []),
                            { id: 'pending', label: 'Pending Action' },
                            { id: 'completed', label: 'Completed' },
                            { id: 'archived', label: 'Archived' }
                        ].map(tab => (
                            <button
                                key={tab.id}
                                onClick={() => setActiveTab(tab.id)}
                                className={`pb-3 font-bold text-xs border-b-2 transition-all uppercase tracking-wider ${
                                    activeTab === tab.id
                                        ? 'border-primary text-primary font-semibold'
                                        : 'border-transparent text-slate-400 hover:text-slate-600'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {/* Search Field */}
                    <div className="relative w-full sm:w-80">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            placeholder="Filter documents by keyword..."
                            className="w-full pl-10 pr-4 py-2 border border-slate-200 bg-slate-50/50 focus:bg-white rounded-lg focus:outline-none focus:ring-4 focus:ring-primary/5 focus:border-primary/50 transition-all text-xs font-medium"
                        />
                    </div>
                </div>
                {pagination && (
                    <p className="text-[11px] text-slate-400">
                        Search and status filters apply to the currently loaded page.
                    </p>
                )}

                {/* Document Table (Desktop Layout) */}
                {loading ? (
                    <div className="bg-white rounded-xl border border-slate-100 p-12 text-center text-slate-400 flex flex-col items-center justify-center gap-3">
                        <div className="w-10 h-10 border-4 border-slate-200 border-t-primary rounded-full animate-spin"></div>
                        <span className="text-xs font-semibold uppercase tracking-wider">Syncing Ledger...</span>
                    </div>
                ) : filteredDocs.length === 0 ? (
                    <div className="bg-white rounded-xl border border-slate-100 p-16 text-center text-slate-400 flex flex-col items-center justify-center gap-4">
                        <FileText size={48} className="text-slate-300 opacity-60" />
                        <div>
                            <h3 className="font-bold text-slate-700 text-sm">No documents found</h3>
                            <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">There are no artifacts matching the active search criteria or status filter.</p>
                        </div>
                    </div>
                ) : (
                    <div className="hidden lg:block bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden select-none">
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/50 border-b border-slate-100 text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                                        <th className="px-6 py-4">Document Details</th>
                                        <th className="px-6 py-4">Workflow Stage</th>
                                        <th className="px-6 py-4">Registry Status</th>
                                        <th className="px-6 py-4">Department & Holder</th>
                                        <th className="px-6 py-4 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredDocs.map((doc) => {
                                        const stageLabels = ['Prepare', 'Review', 'Approval', 'Sealed'];
                                        const currentStageLabel = stageLabels[doc.current_stage_id - 1] || 'Draft';
                                        const registryDetails = getSignerRegistryDetails(doc);
                                        const returnedReviewerName = isReturned(doc)
                                            ? getReturnedReviewerName(doc)
                                            : '';
                                        
                                        return (
                                            <tr
                                                key={doc.doc_id}
                                                onClick={() => openDocument(doc)}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.preventDefault();
                                                        openDocument(doc);
                                                    }
                                                }}
                                                role="link"
                                                tabIndex={0}
                                                aria-label={`View ${doc.title}`}
                                                className="cursor-pointer hover:bg-slate-50/20 transition-all group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                                            >
                                                <td className="px-6 py-4.5">
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-9 h-9 rounded-lg bg-primary/5 flex items-center justify-center text-primary border border-primary/10">
                                                            <FileText size={18} />
                                                        </div>
                                                        <div>
                                                            <div className="font-semibold text-slate-800 text-sm truncate max-w-xs">{doc.title}</div>
                                                            <div className="flex items-center gap-1.5 mt-1 font-mono text-[9px] text-slate-400">
                                                                <span className="bg-slate-100 text-slate-600 px-1 py-0.5 rounded font-bold uppercase">v{doc.version}.0</span>
                                                                <span>ID: {doc.doc_id}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4.5">
                                                    <div className="flex flex-col gap-1.5 max-w-[140px]">
                                                        <div className="flex items-center gap-1.5">
                                                            <span className={`w-1.5 h-1.5 rounded-full ${
                                                                doc.current_stage_id === 4 ? 'bg-emerald' : 'bg-primary'
                                                            }`} />
                                                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">STAGE {doc.current_stage_id}: {currentStageLabel}</span>
                                                        </div>
                                                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                                            <div
                                                                className={`h-full transition-all duration-500 ${
                                                                    doc.current_stage_id === 4 ? 'bg-emerald' : 'bg-primary'
                                                                }`}
                                                                style={{ width: `${(doc.current_stage_id / 4) * 100}%` }}
                                                            />
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4.5">
                                                    {isReturned(doc)
                                                        ? renderReturnedBadge(returnedReviewerName)
                                                        : shouldShowRegistryBadge(doc) && <StatusBadge status={doc.status} />}
                                                    {!isCompleted(doc) && !isReturned(doc) && registryDetails.completedSigners.length > 0 && (
                                                        <div
                                                            className="mt-2 max-w-[180px] truncate text-[9px] font-semibold text-emerald-700"
                                                            title={registryDetails.completedSigners.map(getSignerName).join(', ')}
                                                        >
                                                            Completed: {registryDetails.completedSigners.map(getSignerName).join(', ')}
                                                        </div>
                                                    )}
                                                    {!isCompleted(doc) && !isReturned(doc) && registryDetails.pendingSigners.length > 0 && (
                                                        <div
                                                            className="mt-1 flex max-w-[190px] flex-wrap gap-1"
                                                            title={registryDetails.pendingSigners.map(getSignerName).join(', ')}
                                                        >
                                                            {renderPendingSignerBadges(registryDetails.pendingSigners)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-6 py-4.5">
                                                    <div className="text-slate-700 font-semibold text-xs">{doc.department}</div>
                                                    <div className="text-[10px] text-slate-400 font-medium truncate max-w-[140px] mt-0.5">
                                                        {doc.assigned_reviewer_id || doc.author_name}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4.5 text-right">
                                                    {renderActionMenu(doc)}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {/* Mobile Responsive Cards Layout */}
                {!loading && filteredDocs.length > 0 && (
                    <div className="block lg:hidden space-y-4 select-none">
                        {filteredDocs.map((doc) => {
                            const stageLabels = ['Prepare', 'Review', 'Approval', 'Sealed'];
                            const currentStageLabel = stageLabels[doc.current_stage_id - 1] || 'Draft';
                            const registryDetails = getSignerRegistryDetails(doc);
                            const returnedReviewerName = isReturned(doc)
                                ? getReturnedReviewerName(doc)
                                : '';
                            return (
                                <div
                                    key={doc.doc_id}
                                    onClick={() => openDocument(doc)}
                                    className="bg-white p-5 rounded-xl border border-slate-100 shadow-sm space-y-4 hover:border-slate-200 transition-all cursor-pointer"
                                >
                                    <div className="flex justify-between items-start gap-3">
                                        <div>
                                            <h3 className="font-bold text-slate-800 text-sm truncate max-w-[200px]">{doc.title}</h3>
                                            <div className="flex items-center gap-1.5 mt-1 font-mono text-[9px] text-slate-400">
                                                <span className="bg-slate-100 text-slate-600 px-1 py-0.5 rounded font-bold">v{doc.version}.0</span>
                                                <span>ID: {doc.doc_id}</span>
                                            </div>
                                        </div>
                                        <div className="flex flex-col items-end gap-1">
                                            <div className="flex items-center gap-2">
                                                {isReturned(doc)
                                                    ? renderReturnedBadge(returnedReviewerName)
                                                    : shouldShowRegistryBadge(doc) && <StatusBadge status={doc.status} />}
                                                {renderActionMenu(doc)}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-2 gap-4 text-[10px] border-t border-slate-50 pt-3">
                                        <div>
                                            <p className="text-slate-400 font-bold uppercase tracking-wider">Current Stage</p>
                                            <p className="text-slate-600 font-semibold mt-0.5 uppercase">STAGE {doc.current_stage_id}: {currentStageLabel}</p>
                                        </div>
                                        <div>
                                            <p className="text-slate-400 font-bold uppercase tracking-wider">Department / Owner</p>
                                            <p className="text-slate-600 font-semibold mt-0.5 truncate max-w-[120px]">{doc.department} / {doc.author_name}</p>
                                        </div>
                                    </div>
                                    {!isCompleted(doc) && !isReturned(doc) && (registryDetails.completedSigners.length > 0 || registryDetails.pendingSigners.length > 0) && (
                                        <div className="space-y-1 border-t border-slate-50 pt-3 text-[9px]">
                                            {registryDetails.completedSigners.length > 0 && (
                                                <p className="font-semibold text-emerald-700">
                                                    Completed: {registryDetails.completedSigners.map(getSignerName).join(', ')}
                                                </p>
                                            )}
                                            {registryDetails.pendingSigners.length > 0 && (
                                                <div className="flex flex-wrap gap-1">
                                                    {renderPendingSignerBadges(registryDetails.pendingSigners)}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}

                {!loading && pagination?.total_pages > 1 && (
                    <div className="flex items-center justify-between rounded-xl border border-slate-100 bg-white px-4 py-3 shadow-sm">
                        <p className="text-xs font-medium text-slate-500">
                            Page {pagination.page} of {pagination.total_pages} · {pagination.total} documents
                        </p>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => fetchDocs(pagination.page - 1)}
                                disabled={pagination.page <= 1}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                aria-label="Previous page"
                            >
                                <ChevronLeft size={14} /> Previous
                            </button>
                            <button
                                type="button"
                                onClick={() => fetchDocs(pagination.page + 1)}
                                disabled={pagination.page >= pagination.total_pages}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                                aria-label="Next page"
                            >
                                Next <ChevronRight size={14} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default DocumentsListView;
