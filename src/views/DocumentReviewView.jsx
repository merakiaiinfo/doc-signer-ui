import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CheckCircle2, RotateCcw, MessageSquare, Download, Hash, ShieldCheck, FileText, MousePointer2, AlertCircle, Eye, History, HelpCircle, X, Trash2 } from 'lucide-react';
import { StageProgressBar, StatusBadge, cn } from '../components/CommonUI';
import { docService } from '../services/docService';
import SignaturePad from '../components/SignaturePad';
import ReviewDocumentPage from '../components/ReviewDocumentPage';
import {
    SIGNER_COLORS,
    SIGNATURE_BOX_WIDTH_PX,
    SIGNATURE_BOX_HEIGHT_PX,
} from '../utils/signerColors';
import { hasRole } from '../utils/userRoles';
import { isLastPendingSignerInCurrentStage } from '../utils/workflowSigners';
import ReplaceSignerModal from '../components/ReplaceSignerModal';
import { getGoogleDocsPreviewUrl } from '../utils/googleDocs';
import {
    findAuthorSigner,
    formatAuditRole,
    getLogsFromAuthorPublish,
    hasAuthorSignedToPublish,
} from '../utils/auditLog';
import ThemeToggle from '../components/ThemeToggle';
import UploadModal from '../components/UploadModal';

const COMPLETED_SIGNER_STATUSES = new Set(['SIGNED', 'APPROVED', 'COMPLETED', 'DONE']);

const getAnnotationRect = (annotation) => {
    const x1 = Math.min(annotation.startX, annotation.currentX);
    const y1 = Math.min(annotation.startY, annotation.currentY);
    const x2 = Math.max(annotation.startX, annotation.currentX);
    const y2 = Math.max(annotation.startY, annotation.currentY);
    return {
        x_pct: Math.round(x1 * 100) / 100,
        y_pct: Math.round(y1 * 100) / 100,
        width_pct: Math.round((x2 - x1) * 100) / 100,
        height_pct: Math.round((y2 - y1) * 100) / 100,
    };
};

const getSignerAssignmentId = (signer) =>
    signer?.signer_assignment_id ??
    signer?.signerAssignmentId ??
    signer?.assignment_id ??
    signer?.signer_id ??
    signer?.id;

const isCompletedSigner = (signer) =>
    COMPLETED_SIGNER_STATUSES.has(String(signer?.status || '').toUpperCase());

const DocumentReviewView = ({ currentUser, theme, onToggleTheme }) => {
    const { id } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const [doc, setDoc] = useState(null);
    const googleDocUrl = doc?.google_doc_url || doc?.createPayload?.google_doc_url || '';
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [comments, setComments] = useState('');
    const [resubmitNoteError, setResubmitNoteError] = useState(false);
    const [returnNoteError, setReturnNoteError] = useState(false);
    const resubmitNoteRef = useRef(null);
    const [isVerifying, setIsVerifying] = useState(false);
    const [isSigning, setIsSigning] = useState(false);
    const [signingResubmit, setSigningResubmit] = useState(false);
    const [currentSignature, setCurrentSignature] = useState(null);
    const [signers, setSigners] = useState([]);
    const [signatureErrors, setSignatureErrors] = useState([]);
    const [actionError, setActionError] = useState('');
    const [isTransitioning, setIsTransitioning] = useState(false);
    const transitionInFlightRef = useRef(false);
    const annotationNoteInputRef = useRef(null);
    const [activeSigner, setActiveSigner] = useState(null);
    const [dragOverPage, setDragOverPage] = useState(null);
    const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(false);
    const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);
    const [showTrail, setShowTrail] = useState(false);
    const [showOriginalPreview, setShowOriginalPreview] = useState(false);
    const [previewUrl, setPreviewUrl] = useState(null);
    const [hideSignatureManifest, setHideSignatureManifest] = useState(false);
    const [source, setSource] = useState({ status: 'idle', file: null, error: null });
    const [isLocalDraft, setIsLocalDraft] = useState(false);
    const [isPublishing, setIsPublishing] = useState(false);
    const [publishConfirmationOpen, setPublishConfirmationOpen] = useState(false);
    const [resubmitConfirmationOpen, setResubmitConfirmationOpen] = useState(false);
    const [markingWarningOpen, setMarkingWarningOpen] = useState(false);
    const [selectedReviewText, setSelectedReviewText] = useState(null);
    const [returnAnnotations, setReturnAnnotations] = useState([]);
    const [annotationDraft, setAnnotationDraft] = useState(null);
    const [annotationNote, setAnnotationNote] = useState('');
    const [annotationMode, setAnnotationMode] = useState(false);
    const [annotationDrag, setAnnotationDrag] = useState(null);
    const [isSavingDraft, setIsSavingDraft] = useState(false);
    const [editReturnedOpen, setEditReturnedOpen] = useState(false);
    const [deletingSignerAssignmentId, setDeletingSignerAssignmentId] = useState(null);
    const [replacementTarget, setReplacementTarget] = useState(null);
    const [auditUserNames, setAuditUserNames] = useState({});
    const notificationRequested = location.state?.notificationRequested;
    const publishSuccess = location.state?.publishSuccess;

    const currentUserId = localStorage.getItem('sim_user_id');
    const isAdmin = hasRole(currentUser, 'Admin');
    const isAuthor = doc &&
        String(currentUserId) === String(doc.author_id) &&
        (hasRole(currentUser, 'Author') || isAdmin);
    const isReturned = ['RETURNED_FOR_FIX', 'RETURNED', 'RETURN_TO_AUTHOR'].includes(
        String(doc?.status || '').toUpperCase()
    );
    const isSetupMode = !isLocalDraft && doc?.current_stage_id === 1 && isAuthor;
    
    // Determine current user's role in this document (if any)
    const currentUserSigner = doc && signers.find(s => parseInt(s.user_id) === parseInt(currentUserId));
    const currentUserSignerRole = currentUserSigner?.role_name || currentUserSigner?.role;
    const isCurrentUserReviewer = hasRole(currentUser, 'Reviewer') &&
        hasRole({ role: currentUserSignerRole }, 'Reviewer');
    const isCurrentUserApprover = hasRole(currentUser, 'Approver') &&
        hasRole({ role: currentUserSignerRole }, 'Approver');
    
    // Check if current user has already signed at this stage
    const hasCurrentUserSigned = currentUserSigner?.status === 'SIGNED';
    
    // Count total approvers at current stage (for multi-approver logic)
    const approversAtCurrentStage = doc ? signers.filter(s => s.role === 'APPROVER' || s.role_name === 'Approver') : [];
    const signedApproversCount = approversAtCurrentStage.filter(s => s.status === 'SIGNED').length;
    const allApproversHaveSigned = signedApproversCount === approversAtCurrentStage.length;
    
    // Check if user is a stakeholder (signer) in this document
    const isUserAStakeholder = (!!currentUserSigner &&
        (isCurrentUserReviewer || isCurrentUserApprover)) || isAdmin;
    
    const isDraftAuthorAction = false;

    // Determine if user can take action in current stage
    const canActOnCurrentStage = isSetupMode ||
        isDraftAuthorAction ||
        (doc?.current_stage_id === 2 && (isCurrentUserReviewer || isAdmin)) ||
        (doc?.current_stage_id === 3 && (isCurrentUserApprover || isAdmin));
    
    // Check if user's role is appropriate for current stage
    const isRoleAppropriateForStage = isDraftAuthorAction ||
        (isAuthor && doc?.current_stage_id === 1) ||
        (isCurrentUserReviewer && doc?.current_stage_id === 2) ||
        (isCurrentUserApprover && doc?.current_stage_id === 3);
    
    // Show action panel only if user's role is appropriate for current stage
    const showActionPanel = canActOnCurrentStage && isRoleAppropriateForStage;
    
    const canReviewOrSign = !isAuthor || doc?.current_stage_id === 1;
    const canMarkReturnArea = showActionPanel &&
        Number(doc?.current_stage_id) > 1 &&
        !hasCurrentUserSigned;
    const showSignatureManifest = !hideSignatureManifest && (isSetupMode || doc?.current_stage_id > 1);
    const docWithSigners = doc ? { ...doc, signers } : { signers };
    const rawAuditLogs = Array.isArray(doc?.audit_log) ? doc.audit_log : [];
    const visibleAuditLogs = getLogsFromAuthorPublish(docWithSigners);
    const latestReturnLog = [...rawAuditLogs]
        .reverse()
        .find((log) =>
            String(log.action_taken || log.action || '').toUpperCase() === 'RETURN'
        );
    const savedReturnAnnotations = Array.isArray(latestReturnLog?.metadata?.return_annotations)
        ? latestReturnLog.metadata.return_annotations
        : [];
    const visibleReturnAnnotations = [
        ...(isReturned && isAuthor ? savedReturnAnnotations : []),
        ...returnAnnotations,
    ];
    const latestResubmissionNote = [...(Array.isArray(doc?.audit_log) ? doc.audit_log : [])]
        .reverse()
        .find((log) => {
            const action = String(log.action_taken || log.action || '').toUpperCase();
            const comments = String(log.comments || '').trim();
            return ['SUBMITTED', 'RESUBMITTED', 'RESUBMIT', 'APPROVE'].includes(action) &&
                Number(log.from_stage) === 1 &&
                Number(log.to_stage) === 2 &&
                comments &&
                !comments.toLowerCase().includes('initial document creation') &&
                !comments.toLowerCase().includes('initial draft');
        })?.comments;
    const authorSigner = findAuthorSigner(docWithSigners);
    const authorSigned = hasAuthorSignedToPublish(docWithSigners, authorSigner);
    const getAuditPerformerRole = (log) =>
        formatAuditRole(log, docWithSigners, { authorSigner, authorSigned, fallback: '' });
    const formatAuditComment = (comment) => {
        const message = String(comment || '');
        return message.replace(/\buser\s+([A-Za-z0-9_-]+)\b/gi, (match, userId) => {
            const name = auditUserNames[String(userId)];
            return name ? `user ${name}` : match;
        });
    };

    useEffect(() => {
        let cancelled = false;
        docService.getSigners()
            .then((users) => {
                if (cancelled) return;
                const names = {};
                (Array.isArray(users) ? users : []).forEach((user) => {
                    const name = user.full_name || user.name || user.email;
                    if (user.user_id != null && name) names[String(user.user_id)] = name;
                });
                setAuditUserNames(names);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (!annotationDraft) return undefined;
        const frameId = window.requestAnimationFrame(() => {
            annotationNoteInputRef.current?.scrollIntoView({ block: 'nearest' });
            annotationNoteInputRef.current?.focus();
        });
        return () => window.cancelAnimationFrame(frameId);
    }, [annotationDraft]);

    useEffect(() => {
        return () => {
            if (previewUrl?.startsWith('blob:')) {
                window.URL.revokeObjectURL(previewUrl);
            }
        };
    }, [previewUrl]);

    const fetchDoc = async () => {
        setLoading(true);
        setLoadError('');
        setActionError('');
        setReturnAnnotations([]);
        setAnnotationDraft(null);
        setAnnotationNote('');
        setAnnotationMode(false);
        setAnnotationDrag(null);
        try {
            const data = await docService.getDocumentById(id, { recordView: true });
            setDoc(data);
            setSigners(data.signers || []);
            setSignatureErrors(Array.isArray(data.signatureErrors) ? data.signatureErrors : []);
            setIsLocalDraft(Boolean(data.is_local_draft));
        } catch (err) {
            console.error("Failed to fetch document:", err);
            setLoadError(err.message || 'The server could not load this document.');
        } finally {
            setLoading(false);
        }
    };

    const handleRemovePendingSigner = async (signer) => {
        const signerAssignmentId = getSignerAssignmentId(signer);
        if (signerAssignmentId == null || isCompletedSigner(signer)) return;

        if (isLastPendingSignerInCurrentStage(doc, signer, signers)) {
            setReplacementTarget(signer);
            return;
        }

        const signerName = signer.full_name || signer.name || 'this signer';
        if (!window.confirm(`Remove pending assignment for ${signerName}?`)) return;

        setDeletingSignerAssignmentId(signerAssignmentId);
        setActionError('');
        try {
            await docService.deleteSignerAssignment(id, signerAssignmentId, signer.user_id);
            await fetchDoc();
        } catch (error) {
            setActionError(error.message || 'Could not remove the pending signer assignment.');
        } finally {
            setDeletingSignerAssignmentId(null);
        }
    };

    const replaceCurrentStageSigner = async (replacementUser) => {
        if (!replacementTarget) return;
        const oldSigner = replacementTarget;
        const oldAssignmentId = getSignerAssignmentId(oldSigner);
        setDeletingSignerAssignmentId(oldAssignmentId);
        setActionError('');
        try {
            const roleName = Number(doc?.current_stage_id) === 2 ? 'Reviewer' : 'Approver';

            // Step 1: delete the old signer
            if (oldAssignmentId != null) {
                await docService.deleteSignerAssignment(id, oldAssignmentId, oldSigner.user_id);
            }

            // Step 2: add the replacement through the signer assignment endpoint
            const newSigner = {
                user_id: Number(replacementUser.user_id),
                role_name: roleName,
                sign_order: oldSigner.sign_order,
                x_pos: oldSigner.x_pos || 0,
                y_pos: oldSigner.y_pos || 0,
                page_number: oldSigner.page_number || 1,
                box_width_px: oldSigner.box_width_px || SIGNATURE_BOX_WIDTH_PX,
                box_height_px: oldSigner.box_height_px || SIGNATURE_BOX_HEIGHT_PX,
                status: 'PENDING',
            };
            await docService.addSignerAssignments(id, [newSigner]);

            setReplacementTarget(null);
            await fetchDoc();
        } catch (error) {
            setActionError(error.message || 'Could not replace the pending signer.');
        } finally {
            setDeletingSignerAssignmentId(null);
        }
    };

    useEffect(() => {
        fetchDoc();
    }, [id]);

    // Fetch the original .docx so page 1 can be rendered client-side, exactly like
    // the placement canvas used during intake. Server preview remains the fallback.
    useEffect(() => {
        if (!doc) return undefined;

        if (doc.is_local_draft && googleDocUrl) {
            setSource({ status: 'nonDocx', file: null, error: null });
            return undefined;
        }

        let cancelled = false;
        setSource({ status: 'loading', file: null, error: null });

        docService.getDocumentSource(doc.doc_id, doc.author_id)
            .then((file) => {
                if (cancelled) return;
                if (!file) throw new Error('Source file unavailable');
                // PDF and DOCX are rendered locally. Other formats use the
                // archived-preview fallback.
                const fileName = (file.name || '').toLowerCase();
                const isPdf = (file.type || '').includes('pdf') || fileName.endsWith('.pdf');
                const isDocx = fileName.endsWith('.docx') ||
                    (file.type || '').includes('wordprocessingml');
                if (!isPdf && !isDocx) {
                    setSource({ status: 'nonDocx', file: null, error: null });
                    return;
                }
                setSource({ status: 'ready', file, error: null });
            })
            .catch((error) => {
                if (!cancelled) setSource({ status: 'unavailable', file: null, error });
            });

        return () => {
            cancelled = true;
        };
    }, [doc?.doc_id, googleDocUrl]);

    useEffect(() => {
        const fetchConfig = async () => {
            try {
                const response = await fetch('/api/config');
                const config = await response.json();
                setHideSignatureManifest(config.hideSignatureManifest);
            } catch (err) {
                console.error("Failed to fetch config:", err);
            }
        };
        fetchConfig();
    }, []);

    const hasPendingReturnMarkings = Number(doc?.current_stage_id) > 1 &&
        (returnAnnotations.length > 0 || Boolean(annotationDraft));

    const clearReturnMarkings = () => {
        setReturnAnnotations([]);
        setAnnotationDraft(null);
        setAnnotationNote('');
        setAnnotationMode(false);
        setAnnotationDrag(null);
    };

    const startSigning = (signer = null) => {
        if (hasPendingReturnMarkings) {
            setMarkingWarningOpen(true);
            return;
        }
        if (signer) setActiveSigner(signer);
        setIsSigning(true);
    };

    const handleTransition = async (action) => {
        if (transitionInFlightRef.current) return;
        setActionError('');
        if (action === 'APPROVE') {
            if (hasPendingReturnMarkings) {
                setMarkingWarningOpen(true);
                return;
            }
            const authorSignRequired = doc?.createPayload?.author_sign_required === true ||
                String(doc?.createPayload?.author_sign_required || '').toLowerCase() === 'true';
            if (isLocalDraft && !authorSignRequired) {
                setPublishConfirmationOpen(true);
                return;
            }
            if (isAuthor && doc?.current_stage_id === 1 && !currentUserSigner) {
                setPublishConfirmationOpen(true);
                return;
            }
            if (isAuthor && Number(doc?.current_stage_id) === 1) {
                setPublishConfirmationOpen(true);
                return;
            }
            startSigning();
            return;
        }
        if (action === 'UNAPPROVE') {
            confirmTransition(action, false);
            return;
        }
        if (action === 'RETURN' && !comments.trim()) {
            setReturnNoteError(true);
            setRightPanelCollapsed(false);
            requestAnimationFrame(() => {
                resubmitNoteRef.current?.focus();
                resubmitNoteRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            });
            return;
        }
        if (action === 'RETURN') setReturnNoteError(false);
        confirmTransition(action, false);
    };

    const handleResubmitWithoutEdit = async (signature = null, confirmed = false) => {
        if (!comments.trim()) {
            setResubmitNoteError(true);
            setRightPanelCollapsed(false);
            requestAnimationFrame(() => {
                resubmitNoteRef.current?.focus();
                resubmitNoteRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
            });
            return;
        }
        setResubmitNoteError(false);
        if (!confirmed && !signature) {
            setResubmitConfirmationOpen(true);
            return;
        }

        const flag = doc?.author_sign_required ?? doc?.createPayload?.author_sign_required;
        const authorMustSign = flag != null
            ? flag === true || String(flag).toLowerCase() === 'true'
            : (doc?.signers || []).some((signer) => {
                const role = String(signer.role_name || signer.role || '').toLowerCase();
                return role.startsWith('author') || role === 'signer';
            });
        if (authorMustSign && !signature) {
            setSigningResubmit(true);
            setIsSigning(true);
            return;
        }

        setIsTransitioning(true);
        setActionError('');
        try {
            await docService.updateReturnedDocument(
                id,
                {
                    resubmit: true,
                    notes: comments.trim(),
                    ...(signature ? { signature_image: signature } : {}),
                }
            );
            navigate('/documents');
        } catch (error) {
            console.error('Failed to resubmit document:', error);
            setActionError(error.message || 'Could not resubmit the document.');
        } finally {
            setIsTransitioning(false);
            setSigningResubmit(false);
        }
    };

    const onSignatureComplete = async (sigData) => {
        if (signingResubmit) {
            setIsSigning(false);
            await handleResubmitWithoutEdit(sigData);
            return;
        }
        setCurrentSignature(sigData);
        setIsSigning(false);

        if (doc.current_stage_id === 3) {
            setIsVerifying(true);
            // Simulate Biometric Scanning / Compliance sealing
            setTimeout(() => {
                confirmTransition('APPROVE', true, sigData);
            }, 1800);
        } else {
            confirmTransition('APPROVE', false, sigData);
        }
    };

    const handleSignatureSubmit = () => {
        setIsSigning(false);
        setIsTransitioning(true);
        if (!signingResubmit && Number(doc.current_stage_id) === 1) {
            setIsPublishing(true);
        }
    };

    const handleSignatureError = (error) => {
        setIsTransitioning(false);
        setIsPublishing(false);
        setSigningResubmit(false);
        setActionError(`Could not save your signature. ${error.message}`);
    };

    const confirmTransition = async (action, biometricVerified, sigData) => {
        if (transitionInFlightRef.current) return;
        transitionInFlightRef.current = true;
        setIsTransitioning(true);
        setActionError('');
        const isPublishingDocument = action === 'APPROVE' &&
            (isLocalDraft || Number(doc.current_stage_id) === 1);
        if (isPublishingDocument) setIsPublishing(true);

        try {
            if (isLocalDraft && action === 'APPROVE') {
                const result = await docService.publishLocalDraft(id, signers, sigData || currentSignature);
                navigate(`/documents/${result.doc_id}`, {
                    state: {
                        publishSuccess: {
                            title: doc.title,
                            signers: signers.map((signer) => ({
                                name: signer.full_name,
                                email: signer.email,
                            })),
                        },
                        notificationRequested: result.notificationRequested,
                    },
                });
                return;
            }

            const data = {
                action,
                performer_id: localStorage.getItem('sim_user_id') || (doc.current_stage_id === 1 ? doc.author_id : 1),
                notes: comments,
                metadata: {
                    biometric_verified: biometricVerified,
                    signature_image: sigData || currentSignature,
                    ...(action === 'RETURN' && selectedReviewText
                        ? {
                            return_selection: {
                                page_number: selectedReviewText.pageNumber,
                                text: selectedReviewText.text,
                            },
                        }
                        : {}),
                    ...(action === 'RETURN' && returnAnnotations.length > 0
                        ? { return_annotations: returnAnnotations }
                        : {}),
                }
            };

            await docService.transitionDocument(id, data);
            if (action === 'APPROVE' && Number(doc.current_stage_id) > 1) {
                await fetchDoc();
            } else {
                navigate('/documents');
            }
        } catch (error) {
            console.error(`Failed to ${action.toLowerCase()} document:`, error);
            if (action === 'APPROVE') setCurrentSignature(null);
            setActionError(
                action === 'APPROVE'
                    ? `Could not publish or approve the document. ${error.message}`
                    : `Could not complete the document transition. ${error.message}`
            );
        } finally {
            setIsVerifying(false);
            setIsPublishing(false);
            setIsTransitioning(false);
            transitionInFlightRef.current = false;
        }
    };

    const handleSavePositions = async () => {
        setActionError('');
        try {
            await docService.saveSignerPositions(id, signers);
            alert("Author and signer positions saved and manifest updated!");
        } catch (err) {
            console.error("Failed to save positions:", err);
            setActionError(`Could not save signer positions. ${err.message}`);
        }
    };

    const handleSaveDraft = async () => {
        setIsSavingDraft(true);
        setActionError('');
        try {
            await docService.saveSignerPositions(id, signers);
            navigate('/documents');
        } catch (err) {
            console.error('Failed to save draft:', err);
            setActionError(`Could not save the draft. ${err.message}`);
        } finally {
            setIsSavingDraft(false);
        }
    };

    const handleDragStart = (signer) => {
        setActiveSigner(signer);
        setDragOverPage(null);
    };

    const handleDragEnd = () => {
        setActiveSigner(null);
        setDragOverPage(null);
    };

    const handleDropOnDocument = (e, pageNumber) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOverPage(null);
        if (!activeSigner) return;

        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const boxWidth = activeSigner.box_width_px || Math.min(SIGNATURE_BOX_WIDTH_PX, rect.width * 0.34);
        const boxHeight = activeSigner.box_height_px || SIGNATURE_BOX_HEIGHT_PX;
        const minX = ((boxWidth / 2 + 8) / rect.width) * 100;
        const maxX = 100 - minX;
        const minY = ((boxHeight / 2 + 16) / rect.height) * 100;
        const maxY = 100 - minY;
        const x = Math.min(maxX, Math.max(minX, ((e.clientX - rect.left) / rect.width) * 100));
        const y = Math.min(maxY, Math.max(minY, ((e.clientY - rect.top) / rect.height) * 100));

        setSigners(prev => prev.map(s => 
            s.user_id === activeSigner.user_id 
            ? { ...s, x_pos: x, y_pos: y, page_number: pageNumber }
            : s
        ));
        setActiveSigner(null);
    };

    const handlePreviewOriginal = async () => {
        if (showOriginalPreview) {
            setShowOriginalPreview(false);
            return;
        }

        setShowOriginalPreview(true);
        if (previewUrl) return;

        if (googleDocUrl) {
            setPreviewUrl(getGoogleDocsPreviewUrl(googleDocUrl));
            return;
        }

        try {
            const url = await docService.getDocumentPreview(doc.doc_id);
            setPreviewUrl(url);
        } catch (err) {
            setShowOriginalPreview(false);
            alert('Unable to preview document: ' + err.message);
        }
    };

    const handleDownloadCopy = async () => {
        try {
            await docService.downloadDocument(doc.doc_id, doc);
        } catch (error) {
            console.error('Failed to prepare document download:', error);
            alert(`Unable to download document: ${error.message}`);
        }
    };

    const startAnnotation = (event) => {
        if (!annotationMode) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = ((event.clientX - rect.left) / rect.width) * 100;
        const y = ((event.clientY - rect.top) / rect.height) * 100;
        setAnnotationDrag({
            pageNumber: Number(event.currentTarget.dataset.annotationPage),
            startX: x,
            startY: y,
            currentX: x,
            currentY: y,
        });
    };

    const updateAnnotation = (event) => {
        if (!annotationMode || !annotationDrag) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        setAnnotationDrag((current) => current ? {
            ...current,
            currentX: Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100)),
            currentY: Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100)),
        } : null);
    };

    const finishAnnotation = (event) => {
        if (!annotationMode || !annotationDrag) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = getAnnotationRect(annotationDrag);
        if (rect.width_pct < 1 || rect.height_pct < 1) {
            setAnnotationDrag(null);
            return;
        }
        setAnnotationDraft({
            page_number: annotationDrag.pageNumber,
            ...rect,
        });
        setAnnotationNote('');
        setAnnotationDrag(null);
        setAnnotationMode(false);
    };

    const addReturnAnnotation = () => {
        const comment = annotationNote.trim();
        if (!annotationDraft || !comment) return;
        setReturnAnnotations((current) => [
            ...current,
            { ...annotationDraft, comment },
        ]);
        setAnnotationDraft(null);
        setAnnotationNote('');
    };

    if (loading) return (
        <div className="flex-1 flex items-center justify-center bg-slate-50 min-h-[400px]">
            <div className="flex flex-col items-center gap-3">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-primary"></div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Loading Document...</span>
            </div>
        </div>
    );

    if (!doc) {
        return (
            <div className="flex min-h-full items-center justify-center bg-slate-50 p-6">
                <div role="alert" className="w-full max-w-lg rounded-xl border border-red-200 bg-white p-6 text-center shadow-sm">
                    <AlertCircle size={28} className="mx-auto text-red-500" />
                    <h2 className="mt-3 text-base font-bold text-slate-800">
                        {loadError ? 'Unable to load document' : 'Document not found'}
                    </h2>
                    <p className="mt-2 text-sm text-slate-600">
                        {loadError || 'This document could not be found.'}
                    </p>
                    <div className="mt-5 flex justify-center gap-2">
                        {loadError && (
                            <button
                                type="button"
                                onClick={fetchDoc}
                                className="rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary/90"
                            >
                                Retry
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => navigate('/documents')}
                            className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
                        >
                            Back to documents
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    const hasStoredDocument = !!doc.storage_provider && doc.storage_provider !== 'NONE';
    const showSourceDocument = hasStoredDocument || source.status !== 'idle';

    // Signature layers are mounted inside each real page rectangle so saved
    // x/y percentages correspond to the source document, not the panel.
    const renderPageOverlay = (pageNumber, pageSize = { width: 816, height: 1056 }) => (
        <div
            data-annotation-page={pageNumber}
            className={cn(
                "absolute inset-0 z-20",
                (!isSetupMode || !activeSigner) && !annotationMode && "pointer-events-none",
                annotationMode && "cursor-crosshair"
            )}
            onMouseDown={startAnnotation}
            onMouseMove={updateAnnotation}
            onMouseUp={finishAnnotation}
            onDragOver={(e) => {
                if (!isSetupMode) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverPage !== pageNumber) setDragOverPage(pageNumber);
            }}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                    setDragOverPage((prev) => (prev === pageNumber ? null : prev));
                }
            }}
            onDrop={(e) => handleDropOnDocument(e, pageNumber)}
        >
            {isSetupMode && activeSigner && dragOverPage === pageNumber && (
                <div className="absolute inset-0 flex items-center justify-center bg-primary/5 text-primary text-[10px] uppercase font-bold tracking-widest pointer-events-none">
                    <span className="rounded-md bg-white/90 px-3 py-1.5 shadow-sm border border-primary/20">
                        Drop {activeSigner.role_name || activeSigner.role} signature card on Page {pageNumber}
                    </span>
                </div>
            )}
            {visibleReturnAnnotations
                .filter((annotation) => annotation.page_number === pageNumber)
                .map((annotation, index) => (
                    <div
                        key={`${annotation.page_number}-${annotation.x_pct}-${annotation.y_pct}-${index}`}
                        className="pointer-events-none absolute border-2 border-amber-500 bg-amber-400/15"
                        style={{
                            left: `${annotation.x_pct}%`,
                            top: `${annotation.y_pct}%`,
                            width: `${annotation.width_pct}%`,
                            height: `${annotation.height_pct}%`,
                        }}
                    >
                        <span
                            className="absolute -top-5 left-0 max-w-64 truncate whitespace-nowrap rounded bg-amber-600 px-1.5 py-0.5 text-[8px] font-bold text-white"
                            title={annotation.comment}
                        >
                            Note {index + 1}: {annotation.comment}
                        </span>
                    </div>
                ))}
            {annotationDrag?.pageNumber === pageNumber && (
                <div
                    className="pointer-events-none absolute border-2 border-dashed border-primary bg-primary/10"
                    style={{
                        left: `${Math.min(annotationDrag.startX, annotationDrag.currentX)}%`,
                        top: `${Math.min(annotationDrag.startY, annotationDrag.currentY)}%`,
                        width: `${Math.abs(annotationDrag.currentX - annotationDrag.startX)}%`,
                        height: `${Math.abs(annotationDrag.currentY - annotationDrag.startY)}%`,
                    }}
                />
            )}
            {annotationDraft?.page_number === pageNumber && (
                <div
                    className="pointer-events-none absolute border-2 border-dashed border-amber-500 bg-amber-400/15"
                    style={{
                        left: `${annotationDraft.x_pct}%`,
                        top: `${annotationDraft.y_pct}%`,
                        width: `${annotationDraft.width_pct}%`,
                        height: `${annotationDraft.height_pct}%`,
                    }}
                />
            )}
            {signers.map((s, index) => {
                if (!(s.x_pos > 0) || Number(s.page_number) !== pageNumber) return null;

                const isMySigner = parseInt(s.user_id) === parseInt(currentUserId);
                const isMyTurn = !annotationMode && canActOnCurrentStage && isRoleAppropriateForStage &&
                    isMySigner && !s.signature_data && !s.signature_image && !currentSignature;
                const signature = s.signature_data || s.signature_image || (isMySigner ? currentSignature : null);
                const signatureError = signatureErrors.find((error) =>
                    error.userId === String(s.user_id)
                );
                const color = SIGNER_COLORS[index % SIGNER_COLORS.length];

                return (
                    <div
                        key={`${s.user_id}_page_${pageNumber}`}
                        style={{
                            left: `${s.x_pos}%`,
                            top: `${s.y_pos}%`,
                            width: s.box_width_px
                                ? `${(s.box_width_px / pageSize.width) * 100}%`
                                : `min(${SIGNATURE_BOX_WIDTH_PX}px, 34%)`,
                            height: s.box_height_px
                                ? `${(s.box_height_px / pageSize.height) * 100}%`
                                : `${SIGNATURE_BOX_HEIGHT_PX}px`,
                            transform: 'translate(-50%, -50%)',
                            borderColor: color,
                            backgroundColor: `${color}12`,
                            boxShadow: isMyTurn ? `0 0 0 3px ${color}24` : undefined
                        }}
                        title={`${s.full_name} · ${s.role_name || s.role} · Page ${pageNumber}`}
                        className={cn(
                            "absolute flex flex-col items-center justify-center rounded border-2 border-dashed",
                            isMyTurn
                                ? "pointer-events-auto shadow-md cursor-pointer animate-pulse hover:scale-105 transition-all"
                                : "pointer-events-none"
                        )}
                        onClick={() => {
                            if (isMyTurn) {
                                startSigning(s);
                            }
                        }}
                    >
                        <span
                            className="absolute -top-2 left-1.5 rounded px-1.5 py-[1px] text-[7px] font-black uppercase tracking-widest text-white shadow-sm"
                            style={{ backgroundColor: color }}
                        >
                            {s.role_name || s.role}
                        </span>

                        {signature ? (
                            <img
                                src={signature}
                                className="max-h-[76%] max-w-[86%] object-contain mix-blend-multiply transition-all duration-500 animate-in zoom-in"
                                alt={`${s.full_name} Seal`}
                            />
                        ) : isMyTurn ? (
                            <span className="text-[9px] font-black tracking-wider uppercase" style={{ color }}>Click to Sign</span>
                        ) : signatureError ? (
                            <span className="max-w-[88%] truncate text-[9px] font-bold text-red-600" title={signatureError.message}>
                                Signature unavailable
                            </span>
                        ) : (
                            <span className="max-w-[88%] truncate text-[9px] font-bold tracking-wide" style={{ color }}>{s.full_name}</span>
                        )}
                    </div>
                );
            })}
        </div>
    );

    return (
        <>
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-slate-100">
            
            {/* Design Shell Header */}
            <header className="bg-white border-b border-slate-200/80 px-6 py-3 flex items-center justify-between shadow-sm z-20 shrink-0 select-none">
                <div className="flex items-center gap-3">
                    <button onClick={() => navigate(-1)} className="p-2 hover:bg-slate-50 rounded-lg transition-colors border border-slate-150">
                        <ChevronLeft size={16} className="text-slate-600" />
                    </button>
                    <div>
                        <h1 className="text-sm font-bold text-slate-800 tracking-tight flex items-center gap-2">
                            <FileText size={16} className="text-primary" /> {doc.title}
                        </h1>
                        <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[9px] font-bold bg-slate-100 text-slate-500 px-1 py-0.5 rounded font-mono uppercase">v{doc.version}.0</span>
                            <span className="text-[8px] font-black uppercase tracking-widest text-slate-400">Registry</span>
                            <StatusBadge status={doc.status} />
                        </div>
                    </div>
                </div>

                {/* Stage Indicator in Header */}
                <div className="hidden md:flex items-center justify-center flex-1 max-w-sm mx-10">
                    <StageProgressBar
                        currentStage={doc.current_stage_id}
                        isLocalDraft={isLocalDraft}
                        isClosed={String(doc.status || '').toUpperCase() === 'CLOSED'}
                    />
                </div>

                {/* Header Action Buttons */}
                <div className="flex items-center gap-2">
                    {(!isLocalDraft || doc.file) && (
                        <button 
                            onClick={handleDownloadCopy}
                            className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors flex items-center gap-1.5 shadow-sm"
                            title="Download Source Document"
                        >
                            <Download size={14} /> Download Copy
                        </button>
                    )}
                    {!isLocalDraft && (
                        <button
                            onClick={handlePreviewOriginal}
                            className={cn(
                                "px-3 py-2 border rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm",
                                showOriginalPreview 
                                    ? "bg-primary/5 border-primary text-primary" 
                                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                            )}
                        >
                            <Eye size={14} /> {showOriginalPreview ? 'Hide Original' : 'Preview Original'}
                        </button>
                    )}
                    <button 
                        onClick={() => setShowTrail(!showTrail)}
                        className={cn(
                            "px-3 py-2 border rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm",
                            showTrail 
                                ? "bg-primary text-white border-primary" 
                                : "border-slate-200 text-slate-600 hover:bg-slate-50"
                        )}
                    >
                        <History size={14} /> View Audit Trail
                    </button>
                    <ThemeToggle theme={theme} onToggle={onToggleTheme} />
                </div>
            </header>

            {publishSuccess && (
                <section
                    role="status"
                    className="relative mx-6 mt-4 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-emerald-950"
                >
                    <div className="publish-confetti" aria-hidden="true">
                        {Array.from({ length: 24 }, (_, index) => (
                            <i key={index} style={{
                                '--confetti-left': `${8 + (index * 37) % 88}%`,
                                '--confetti-delay': `${(index % 6) * 65}ms`,
                                '--confetti-color': ['#16a34a', '#2563eb', '#eab308', '#db2777', '#7c3aed'][index % 5],
                                '--confetti-drift': `${(index % 2 ? 1 : -1) * (20 + index * 2)}px`,
                            }} />
                        ))}
                    </div>
                    <div className="flex items-start gap-3">
                        <div aria-hidden="true" className="publish-popper mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-2xl">
                            🎉
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-bold">Success! Your document has been submitted</h2>
                            <p className="mt-1 text-sm font-semibold">{publishSuccess.title}</p>
                            {publishSuccess.signers.length > 0 && (
                                <p className="mt-2 text-xs text-emerald-900">
                                    Workflow participants: {publishSuccess.signers
                                        .map((signer) => signer.name || signer.email)
                                        .filter(Boolean)
                                        .join(', ')}
                                </p>
                            )}
                        </div>
                    </div>
                </section>
            )}

            {typeof notificationRequested === 'boolean' && (
                <div className={cn(
                    "px-6 py-2 text-xs font-medium border-b",
                    notificationRequested
                        ? "bg-blue-50 border-blue-100 text-blue-800"
                        : "bg-amber-50 border-amber-200 text-amber-800"
                )}>
                    {notificationRequested
                        ? 'Email notification request submitted to the backend. Delivery is not confirmed here.'
                        : 'Workflow published, but no signer email addresses were available for notification.'}
                </div>
            )}

            {signatureErrors.length > 0 && (
                <div role="alert" className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-6 py-3 text-xs text-amber-900">
                    <AlertCircle size={14} className="mt-0.5 shrink-0 text-amber-600" />
                    <div>
                        <p className="font-bold">Some completed signatures could not be loaded.</p>
                        <p className="mt-1">
                            {signatureErrors.map((error) =>
                                `${error.signerName}: ${error.message}`
                            ).join(' ')}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={fetchDoc}
                        className="ml-auto shrink-0 rounded border border-amber-300 bg-white px-2.5 py-1 text-[10px] font-bold text-amber-800 hover:bg-amber-100"
                    >
                        Retry
                    </button>
                </div>
            )}

            <div className="flex-1 flex min-h-0 overflow-hidden relative">
                
                {/* Left Panel: Stakeholder Library (Setup Mode Only) */}
                {isSetupMode && (
                    <div 
                        className={cn(
                            "h-full min-h-0 shrink-0 bg-white border-r border-slate-200 flex flex-col shadow-sm z-30 transition-all duration-300 relative",
                            leftPanelCollapsed ? "w-12 px-1 py-4" : "w-72 p-5"
                        )}
                    >
                        <button 
                            onClick={() => setLeftPanelCollapsed(!leftPanelCollapsed)}
                            aria-label={leftPanelCollapsed ? 'Open stakeholder sidebar' : 'Close stakeholder sidebar'}
                            className="absolute -right-3.5 top-5 z-[60] flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-md transition-colors hover:bg-slate-50 hover:text-primary"
                        >
                            <ChevronLeft size={12} className={cn("transition-transform duration-300 text-slate-500", leftPanelCollapsed && "rotate-180")} />
                        </button>

                        {!leftPanelCollapsed ? (
                            <div className="flex flex-col h-full min-h-0 animate-in fade-in duration-300">
                                <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4">Workflow Stakeholders</h3>
                                <div className="space-y-3 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1">
                                    {signers.map(s => (
                                        <div 
                                            key={s.user_id}
                                            draggable
                                            onDragStart={() => handleDragStart(s)}
                                            onDragEnd={handleDragEnd}
                                            className={cn(
                                                "p-3 rounded-lg border flex items-center gap-3 cursor-grab active:cursor-grabbing select-none transition-all group hover:border-primary hover:shadow-md",
                                                s.x_pos > 0 ? "bg-emerald/5 border-emerald/20 text-emerald" : "bg-white border-slate-100"
                                            )}
                                        >
                                            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 font-bold text-xs group-hover:bg-primary group-hover:text-white transition-all shadow-inner shrink-0">
                                                {s.full_name.charAt(0)}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="text-xs font-bold text-slate-800 truncate leading-none">{s.full_name}</div>
                                                <div className="text-[8px] text-slate-400 font-bold uppercase tracking-wider mt-1">{s.role_name || s.role}</div>
                                            </div>
                                            {s.x_pos > 0 && (
                                                <div className="w-4 h-4 rounded-full bg-emerald text-white flex items-center justify-center animate-in zoom-in duration-200">
                                                    <CheckCircle2 size={10} />
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-col items-center gap-4 mt-6 animate-in fade-in duration-300">
                                {signers.map(s => (
                                    <div 
                                        key={s.user_id}
                                        draggable
                                        onDragStart={() => handleDragStart(s)}
                                        onDragEnd={handleDragEnd}
                                        className={cn(
                                            "w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold border transition-all cursor-grab active:cursor-grabbing shadow-sm",
                                            s.x_pos > 0 ? "bg-emerald text-white border-emerald" : "bg-slate-50 border-slate-200 text-slate-600"
                                        )}
                                        title={`${s.full_name} (${s.role_name || s.role})`}
                                    >
                                        {s.full_name.charAt(0)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Center Panel: Interactive Document Canvas */}
                <div 
                    className="h-full min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-8 relative scroll-smooth flex flex-col items-center gap-8 bg-[#F1F5F9]"
                    onDragOver={(e) => e.preventDefault()}
                    onMouseUp={() => {
                        if (showSourceDocument) return;
                        const selectedText = window.getSelection()?.toString().trim();
                        if (selectedText) setSelectedReviewText({ text: selectedText, pageNumber: 1 });
                    }}
                >
                    {/* Visual warning if no signature points set */}
                    {isSetupMode && signers.some(s => s.x_pos === 0) && (
                        <div className="w-full max-w-4xl bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-center gap-3 text-amber-800 animate-in slide-in-from-top-2 duration-300">
                            <AlertCircle size={16} className="text-amber-500 shrink-0" />
                            <span className="text-xs font-semibold">Placements Pending: Drag and drop all stakeholder signatures onto the pages to initialize the document workflow.</span>
                        </div>
                    )}

                    {/* Source document pages */}
                    {showSourceDocument ? (
                        <ReviewDocumentPage
                            file={source.file}
                            sourceStatus={source.status}
                            sourceError={source.error}
                            onTextSelection={setSelectedReviewText}
                            previewSrc={previewUrl || (googleDocUrl
                                ? getGoogleDocsPreviewUrl(googleDocUrl)
                                : `/api/documents/${doc.doc_id}/preview?userId=${currentUserId}`)}
                            renderOverlay={renderPageOverlay}
                            documentTitle={doc.title}
                            transactionReference={`#DS-${doc.doc_id}-${new Date(doc.created_at).getFullYear()}`}
                        />
                    ) : (
                        <div className="bg-white shadow-xl min-h-[960px] w-full max-w-4xl border border-slate-200/60 relative p-16 md:p-20 shrink-0 flex flex-col rounded-lg">
                            <div className="absolute -left-12 top-0 text-[9px] font-black text-slate-400 bg-white border border-slate-100 px-2 py-1 rounded shadow-sm">PAGE 1</div>

                            {/* Interactive Watermark */}
                            {doc.current_stage_id < 4 && (
                                <div className="absolute inset-0 flex items-center justify-center opacity-[0.015] pointer-events-none select-none overflow-hidden">
                                    <span className="text-7xl font-black rotate-45 uppercase tracking-[0.2em]">CONFIDENTIAL DRAFT</span>
                                </div>
                            )}

                            {renderPageOverlay(1)}

                            <div className="flex-1 flex flex-col font-serif">
                                {/* Document header markup */}
                                <div className="flex justify-between items-start mb-8 border-b-4 border-slate-800 pb-5">
                                    <div className="text-2xl font-black tracking-tight text-slate-800">DOC<span className="text-primary">SIGNER</span> LOGISTICS</div>
                                    <div className="text-right">
                                        <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">TRANSACTION REFERENCE</div>
                                        <div className="text-xs font-mono font-bold text-primary">#DS-{doc.doc_id}-{new Date(doc.created_at).getFullYear()}</div>
                                    </div>
                                </div>

                                <h2 className="text-xl font-extrabold text-slate-800 border-b border-slate-200 pb-2 mb-6 uppercase tracking-tight">{doc.title}</h2>

                                {googleDocUrl ? (
                                    <div className="w-full flex-1 rounded-lg overflow-hidden border border-slate-200 shadow-inner flex flex-col min-h-[600px]">
                                        <iframe
                                            src={getGoogleDocsPreviewUrl(googleDocUrl)}
                                            className="w-full flex-1 border-0"
                                            title="Google Workspace Document Preview"
                                            allow="autoplay"
                                        />
                                    </div>
                                ) : (
                                    <div className="space-y-6 text-sm text-slate-700 leading-relaxed text-justify pr-2 flex-1">
                                        <p><strong>1. PROVISIONS OF INTENT:</strong> This transactional record represents the compliance ledger initialized and authorized by the initiating creator <span className="text-primary font-bold">{doc.author_name}</span>. This contract dictates the Author and subsequent reviewers or approvers must perform execution within SOC 2 SLA limits.</p>
                                        <p><strong>2. CRYPTOGRAPHIC SAFEGUARDS:</strong> The final record generated on completion of the state workflow will be watermarked and hashed using SHA-512 cryptographic checks, locking version changes.</p>
                                        <p><strong>3. CONSENT OF CONTRACT:</strong> By continuing through the sign-off manifest gates, all stakeholders acknowledge legal consent under ESIGN frameworks.</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Workflow signature manifest — a ledger, not a source page */}
                    {showSignatureManifest && (
                        <div className="bg-white shadow-xl min-h-[960px] w-full max-w-4xl border border-slate-200/60 relative p-16 md:p-20 shrink-0 flex flex-col select-none rounded-lg">
                            <div className="flex-1 flex flex-col font-serif">
                                <div className="border-b border-slate-800 pb-4 mb-8">
                                    <p className="text-[8px] font-black text-primary tracking-[0.18em] uppercase mb-1">Workflow ledger · not a source page</p>
                                    <h2 className="text-xl font-extrabold text-slate-800 uppercase tracking-tight">Compliance Signature Manifest</h2>
                                    <p className="text-[9px] text-slate-400 font-bold mt-1 tracking-wider uppercase">LEDGER IDENTIFIER: {doc.doc_id}-{doc.version}</p>
                                </div>

                                {/* Manifest Table */}
                                <div className="overflow-hidden border border-slate-150 rounded-lg mb-8 shadow-sm">
                                    <table className="w-full text-left border-collapse">
                                        <thead className="bg-slate-50 border-b border-slate-200">
                                            <tr className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">
                                                <th className="p-3">Governance Role</th>
                                                <th className="p-3">Stakeholder</th>
                                                <th className="p-3">Status</th>
                                                <th className="p-3 text-center">Interactive Signature Gate</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 bg-white">
                                            {signers.map(s => {
                                                const isCurrentSignerUser = parseInt(s.user_id) === parseInt(currentUserId);
                                                const canThisRoleSign = isCurrentSignerUser && s.status !== 'SIGNED' && isRoleAppropriateForStage;

                                                return (
                                                    <tr key={s.user_id} className="hover:bg-slate-50/50 transition-colors h-20">
                                                        <td className="p-3 font-mono text-[10px] text-slate-500 uppercase">{s.role_name || s.role}</td>
                                                        <td className="p-3">
                                                            {isSetupMode ? (
                                                                <div
                                                                    draggable
                                                                    onDragStart={() => handleDragStart(s)}
                                                                    onDragEnd={handleDragEnd}
                                                                    className={cn(
                                                                        "inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-grab active:cursor-grabbing select-none transition-all text-xs",
                                                                        s.x_pos > 0
                                                                            ? "bg-emerald/5 border-emerald-200 text-emerald font-bold"
                                                                            : "bg-slate-50 border-slate-200 text-slate-700 hover:border-primary hover:bg-white"
                                                                    )}
                                                                >
                                                                    <div className="w-5 h-5 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-[9px]">{s.full_name.charAt(0)}</div>
                                                                    <span>{s.full_name}</span>
                                                                    <MousePointer2 size={10} className="text-slate-400 shrink-0" />
                                                                </div>
                                                            ) : (
                                                                <div className="flex items-center gap-2">
                                                                    <div className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center font-bold text-[9px] shadow-inner">{s.full_name.charAt(0)}</div>
                                                                    <span className="font-bold text-slate-800 text-xs">{s.full_name}</span>
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="p-3">
                                                            <div className="flex flex-col items-start gap-2">
                                                                <span className={cn(
                                                                    "px-2 py-0.5 rounded-full text-[8px] font-black uppercase tracking-widest border",
                                                                    isCompletedSigner(s) ? "bg-emerald/10 text-emerald border-emerald-250" : "bg-amber-50 text-amber-700 border-amber-100"
                                                                )}>
                                                                    {s.status}
                                                                </span>
                                                                {!isCompletedSigner(s) &&
                                                                    getSignerAssignmentId(s) != null &&
                                                                    (isAuthor || isAdmin) && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleRemovePendingSigner(s)}
                                                                            disabled={deletingSignerAssignmentId != null}
                                                                            className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[8px] font-black uppercase tracking-wider text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                                                            aria-label={`Remove pending assignment for ${s.full_name || s.name || 'signer'}`}
                                                                        >
                                                                            <Trash2 size={10} />
                                                                            {deletingSignerAssignmentId === getSignerAssignmentId(s)
                                                                                ? 'Removing...'
                                                                                : 'Remove pending'}
                                                                        </button>
                                                                    )}
                                                            </div>
                                                        </td>
                                                        {/* Placement status / signature gate */}
                                                        <td className="p-3 text-center border-l border-slate-50">
                                                            {isSetupMode ? (
                                                                <div className={cn(
                                                                    "w-44 h-12 rounded-lg flex flex-col items-center justify-center gap-1 transition-all mx-auto border-2 text-xs",
                                                                    s.x_pos > 0
                                                                        ? "bg-emerald/5 border-emerald-300 text-emerald"
                                                                        : "bg-white border-dashed border-slate-300 text-slate-400"
                                                                )}>
                                                                    {s.x_pos > 0 ? (
                                                                        <div className="flex items-center gap-1">
                                                                            <CheckCircle2 size={14} />
                                                                            <span className="text-[9px] font-bold uppercase">Placed on page {s.page_number || 1}</span>
                                                                        </div>
                                                                    ) : (
                                                                        <div className="flex flex-col items-center">
                                                                            <MousePointer2 size={12} />
                                                                            <span className="text-[8px] font-bold uppercase mt-0.5">Place on a document page</span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <div 
                                                                    className={cn(
                                                                        "w-44 h-12 rounded-lg flex flex-col items-center justify-center gap-1 transition-all mx-auto border text-xs select-none",
                                                                        s.status === 'SIGNED'
                                                                            ? "bg-emerald/5 border-emerald-200 text-emerald"
                                                                            : (canThisRoleSign
                                                                                ? "bg-primary/5 border-primary text-primary hover:bg-primary hover:text-white cursor-pointer shadow-sm hover:shadow active:scale-95"
                                                                                : "bg-slate-50 border-slate-200 text-slate-400")
                                                                    )}
                                                                    onClick={() => {
                                                                        if (canThisRoleSign) {
                                                                            startSigning(s);
                                                                        }
                                                                    }}
                                                                >
                                                                    {s.status === 'SIGNED' ? (
                                                                        <div className="flex items-center gap-1"><CheckCircle2 size={14} /><span className="text-[9px] font-bold uppercase">Authentic Seal</span></div>
                                                                    ) : canThisRoleSign ? (
                                                                        <div className="flex items-center gap-1"><ShieldCheck size={14} /><span className="text-[9px] font-bold uppercase">Click to Sign</span></div>
                                                                    ) : (
                                                                        <span className="text-[8px] font-bold uppercase tracking-wider">Awaiting Signature</span>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                <p className="text-[10px] text-slate-500 italic mb-10 leading-relaxed border-l-2 border-primary/20 pl-3 py-1 bg-slate-50 rounded-r">
                                    Manifest Seal: This workflow transitions and signature seals comply with ESIGN standards. Sealing represents irrevocable consent of the source document.
                                </p>
                            </div>
                        </div>
                    )}
                </div>

                {/* Right Panel: Interactive Actions & Logs */}
                <div 
                    className={cn(
                        "h-full min-h-0 shrink-0 bg-white border-l border-slate-200 flex flex-col shadow-[-4px_0_15px_rgba(0,0,0,0.02)] z-30 transition-all duration-300 relative select-none",
                        rightPanelCollapsed ? "w-12 px-1 py-4" : "w-96 p-6"
                    )}
                >
                    <button 
                        onClick={() => setRightPanelCollapsed(!rightPanelCollapsed)}
                        aria-label={rightPanelCollapsed ? 'Open details sidebar' : 'Close details sidebar'}
                        className="absolute -left-3.5 top-5 z-[60] flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 shadow-md transition-colors hover:bg-slate-50 hover:text-primary"
                    >
                        <ChevronRight size={12} className={cn("transition-transform duration-300 text-slate-500", rightPanelCollapsed && "rotate-180")} />
                    </button>

                    {!rightPanelCollapsed ? (
                        <div className="h-full min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 flex flex-col animate-in fade-in duration-300">
                            {isLocalDraft && (
                                <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[10px] font-medium leading-relaxed text-amber-800">
                                    Browser-only draft: saved on this device. Reviewers cannot see it until you publish.
                                </div>
                            )}
                            
                            {/* If Show Audit Trail is active, render Audit logs timeline */}
                            {showTrail ? (
                                <div className="flex-1 flex flex-col h-full overflow-hidden">
                                    <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
                                        <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                                            <History size={14} className="text-primary" /> Document Audit Trail
                                        </h3>
                                        <button onClick={() => setShowTrail(false)} className="text-[10px] text-primary font-bold hover:underline">
                                            Close Log
                                        </button>
                                    </div>
                                    <div className="flex-1 overflow-y-auto pr-1 space-y-5 custom-scrollbar">
                                        {visibleAuditLogs.length > 0 ? (
                                            visibleAuditLogs.map((log, i) => {
                                                const performerRole = getAuditPerformerRole(log);
                                                const action = String(log.action_taken || log.action || '').toUpperCase();
                                                const logTime = new Date(log.created_at || log.timestamp).getTime();
                                                const hasPriorReturn = rawAuditLogs.some((priorLog) => {
                                                    const priorAction = String(priorLog.action_taken || priorLog.action || '').toUpperCase();
                                                    const priorTime = new Date(priorLog.created_at || priorLog.timestamp).getTime();
                                                    return (priorAction === 'RETURN' || priorAction === 'RETURNED' || priorAction === 'RETURNED_FOR_FIX') && priorTime < logTime;
                                                });
                                                const isResubmit = hasPriorReturn && Number(log.from_stage) === 1 && Number(log.to_stage) === 2 && action === 'APPROVE';
                                                const hasAuthorSignature = Boolean(log?.metadata?.signature_image || log?.metadata?.signature_data);
                                                const displayAction = isResubmit
                                                    ? (hasAuthorSignature ? 'Sign+Resubmit' : 'Approve+Resubmit')
                                                    : action;
                                                return (
                                                <div key={i} className="flex gap-3 relative group">
                                                    {i < visibleAuditLogs.length - 1 && (
                                                        <div className="absolute left-[7px] top-[14px] bottom-[-22px] w-[2px] bg-slate-100" />
                                                    )}
                                                    <div className={cn(
                                                        "w-4.5 h-4.5 rounded-full flex items-center justify-center text-white shrink-0 z-10 shadow-sm mt-0.5",
                                                        ['APPROVED', 'SIGNED'].includes(action) ? 'bg-emerald text-[8px]' :
                                                        action === 'RETURN' ? 'bg-[#FF9800] text-[8px]' :
                                                        ['OPENED', 'VIEWED'].includes(action) ? 'bg-slate-500 text-[8px]' :
                                                        'bg-primary text-[8px]'
                                                    )}>
                                                        {['OPENED', 'VIEWED'].includes(action)
                                                            ? <Eye size={9} />
                                                            : action === 'APPROVED'
                                                                ? '✓'
                                                                : '➔'}
                                                    </div>
                                                    <div>
                                                        <p className="text-xs font-bold text-slate-800 leading-none">{log.performer_name || 'System Process'}</p>
                                                        {performerRole && (
                                                            <p className="mt-1 text-[8px] font-black uppercase tracking-wider text-primary">
                                                                {performerRole}
                                                            </p>
                                                        )}
                                                        <p className="text-[8px] text-slate-400 uppercase mt-1 tracking-wider">{new Date(log.created_at).toLocaleString()}</p>
                                                        <span className={cn(
                                                            "inline-block px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider rounded border mt-1.5",
                                                            displayAction === 'APPROVED' || displayAction === 'SIGN+RESUBMIT' ? 'bg-emerald/5 border-emerald/20 text-emerald' :
                                                            displayAction === 'RETURN' ? 'bg-amber-50 border-amber-100 text-amber-700' :
                                                            'bg-blue-50 border-blue-100 text-primary'
                                                        )}>
                                                            {displayAction}
                                                        </span>
                                                        {log.comments && !String(log.comments).toLowerCase().includes('lifecycle') && (
                                                            <p className="text-[10px] text-slate-500 leading-relaxed bg-slate-50 p-2 rounded-lg border border-slate-100/80 mt-2 font-medium">
                                                                {formatAuditComment(log.comments)}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                                );
                                            })
                                        ) : (
                                            <div className="p-8 text-center text-slate-400 text-xs italic">
                                                No compliance events logged yet.
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="flex-1 flex flex-col h-full">
                                    {/* Action forms rendering based on permissions */}
                                    {canReviewOrSign ? (
                                        showActionPanel ? (
                                            <div className="flex-1 flex flex-col justify-between h-full">
                                                {isLocalDraft && (
                                                    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] font-semibold text-amber-800">
                                                        Draft is ready to publish to reviewers. Publish will create the workflow and notify assigned reviewers and approvers.
                                                    </div>
                                                )}
                                                <div className="space-y-5">
                                                    {doc.current_stage_id === 2 && selectedReviewText && (
                                                        <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
                                                            <div className="flex items-start justify-between gap-3">
                                                                <div className="min-w-0">
                                                                    <p className="text-[8px] font-black uppercase tracking-widest text-primary">
                                                                        Selected from page {selectedReviewText.pageNumber}
                                                                    </p>
                                                                    <p className="mt-1 line-clamp-3 text-[10px] leading-relaxed text-slate-600">
                                                                        "{selectedReviewText.text}"
                                                                    </p>
                                                                </div>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setSelectedReviewText(null)}
                                                                    className="rounded p-1 text-slate-400 hover:bg-white hover:text-ruby"
                                                                    aria-label="Clear selected text"
                                                                >
                                                                    <X size={12} />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    )}
                                                    {doc.current_stage_id === 2 && latestResubmissionNote && (
                                                        <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
                                                            <p className="text-[8px] font-black uppercase tracking-widest text-primary">
                                                                Author resubmission note
                                                            </p>
                                                            <p className="mt-1 text-[10px] leading-relaxed text-slate-600">
                                                                {latestResubmissionNote}
                                                            </p>
                                                        </div>
                                                    )}
                                                    {canMarkReturnArea && (
                                                        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                                                            <div className="flex items-start justify-between gap-3">
                                                                <div>
                                                                    <p className="text-[9px] font-black uppercase tracking-widest text-amber-800">
                                                                        Mark document area
                                                                    </p>
                                                                    <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                                                                        Drag a rectangle on the document and attach a correction note.
                                                                    </p>
                                                                </div>
                                                                <MessageSquare size={14} className="mt-0.5 shrink-0 text-amber-600" />
                                                            </div>

                                                            {annotationMode ? (
                                                                <div className="mt-3 rounded border border-primary/20 bg-white px-3 py-2 text-[10px] font-semibold text-primary">
                                                                    Drag on the document to mark the area.
                                                                </div>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setAnnotationDraft(null);
                                                                        setAnnotationNote('');
                                                                        setAnnotationMode(true);
                                                                    }}
                                                                    className="mt-3 w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-[9px] font-black uppercase tracking-wider text-amber-800 hover:bg-amber-100"
                                                                >
                                                                    Mark a portion
                                                                </button>
                                                            )}

                                                            {annotationDraft && (
                                                                <div className="mt-3 space-y-2">
                                                                    <p className="text-[8px] font-black uppercase tracking-wider text-amber-700">
                                                                        Page {annotationDraft.page_number} area selected
                                                                    </p>
                                                                    <textarea
                                                                        ref={annotationNoteInputRef}
                                                                        value={annotationNote}
                                                                        onChange={(event) => setAnnotationNote(event.target.value)}
                                                                        onKeyDown={(event) => {
                                                                            if (
                                                                                event.key === 'Enter' &&
                                                                                !event.shiftKey &&
                                                                                !event.nativeEvent.isComposing
                                                                            ) {
                                                                                event.preventDefault();
                                                                                addReturnAnnotation();
                                                                            }
                                                                        }}
                                                                        placeholder="Write the correction note for this area..."
                                                                        className="h-20 w-full resize-none rounded-lg border border-amber-200 bg-white p-2 text-[10px] text-slate-700 outline-none focus:border-amber-400"
                                                                    />
                                                                    <div className="flex gap-2">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setAnnotationDraft(null);
                                                                                setAnnotationNote('');
                                                                            }}
                                                                            className="flex-1 rounded border border-slate-200 bg-white px-2 py-1.5 text-[8px] font-black uppercase text-slate-500 hover:bg-slate-50"
                                                                        >
                                                                            Cancel
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={addReturnAnnotation}
                                                                            disabled={!annotationNote.trim()}
                                                                            className="flex-1 rounded border border-amber-500 bg-amber-500 px-2 py-1.5 text-[8px] font-black uppercase text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
                                                                        >
                                                                            Add note
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {returnAnnotations.length > 0 && (
                                                                <div className="mt-3 space-y-2">
                                                                    {returnAnnotations.map((annotation, index) => (
                                                                        <div
                                                                            key={`${annotation.page_number}-${annotation.x_pct}-${annotation.y_pct}-${index}`}
                                                                            className="flex items-start gap-2 rounded border border-amber-200 bg-white p-2"
                                                                        >
                                                                            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-500 text-[8px] font-black text-white">
                                                                                {index + 1}
                                                                            </span>
                                                                            <div className="min-w-0 flex-1">
                                                                                <p className="text-[8px] font-black uppercase tracking-wider text-amber-700">
                                                                                    Page {annotation.page_number}
                                                                                </p>
                                                                                <p className="mt-1 text-[10px] leading-relaxed text-slate-600">
                                                                                    {annotation.comment}
                                                                                </p>
                                                                            </div>
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => setReturnAnnotations((current) =>
                                                                                    current.filter((_, itemIndex) => itemIndex !== index)
                                                                                )}
                                                                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                                                                aria-label={`Remove page ${annotation.page_number} note`}
                                                                            >
                                                                                <X size={11} />
                                                                            </button>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                    <div>
                                                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">
                                                            {isReturned && isAuthor
                                                                ? 'Resubmission Note'
                                                                : doc.current_stage_id === 2
                                                                    ? '📋 Reviewer Comments'
                                                                    : '✅ Approval Feedback'}
                                                        </label>
                                                        <textarea
                                                            ref={resubmitNoteRef}
                                                            aria-label={isReturned && isAuthor ? 'Resubmission note' : 'Comments'}
                                                            aria-invalid={returnNoteError || (resubmitNoteError && isReturned && isAuthor)}
                                                            aria-describedby={returnNoteError ? 'return-note-error' : resubmitNoteError && isReturned && isAuthor ? 'resubmit-note-error' : undefined}
                                                            value={comments}
                                                            onChange={(e) => {
                                                                setComments(e.target.value);
                                                                if (e.target.value.trim()) {
                                                                    setResubmitNoteError(false);
                                                                    setReturnNoteError(false);
                                                                }
                                                            }}
                                                            placeholder={
                                                                isReturned && isAuthor
                                                                    ? "Add a note for the reviewers..."
                                                                    : doc.current_stage_id === 2
                                                                        ? "Provide review notes, findings, or SLA requests..."
                                                                        : "Provide final approval notes..."
                                                            }
                                                            className={cn(
                                                                'w-full h-36 p-3 text-xs border rounded-lg focus:outline-none resize-none transition-all bg-slate-50/20',
                                                                returnNoteError || (resubmitNoteError && isReturned && isAuthor)
                                                                    ? 'border-red-500 ring-2 ring-red-500/20 focus:border-red-500'
                                                                    : 'border-slate-200 focus:ring-4 focus:ring-primary/5 focus:border-primary'
                                                            )}
                                                        />
                                                        {returnNoteError && (
                                                            <p id="return-note-error" role="alert" className="mt-1 text-xs text-red-600">
                                                                Write a reason before returning the document.
                                                            </p>
                                                        )}
                                                        {resubmitNoteError && isReturned && isAuthor && (
                                                            <p id="resubmit-note-error" role="alert" className="mt-1 text-xs text-red-600">
                                                                Write a note for the reviewers to resubmit.
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Action buttons footer */}
                                                <div className="border-t border-slate-100 pt-4 mt-auto space-y-3">
                                                    {actionError && (
                                                        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] leading-relaxed text-red-800">
                                                            <AlertCircle size={14} className="mt-0.5 shrink-0 text-red-600" />
                                                            <span>{actionError}</span>
                                                        </div>
                                                    )}

                                                    {doc.current_stage_id === 1 && !isLocalDraft && (
                                                        <button
                                                            onClick={isReturned
                                                                ? () => setEditReturnedOpen(true)
                                                                : handleSavePositions}
                                                            disabled={isTransitioning || isSavingDraft}
                                                            className="w-full h-11 bg-white border border-slate-200 text-slate-700 text-[10px] font-black uppercase tracking-widest rounded-lg hover:border-primary hover:text-primary transition-all flex items-center justify-center gap-1.5 shadow-sm"
                                                        >
                                                            <RotateCcw size={12} />
                                                            {isReturned ? 'Edit & Resubmit' : 'Save Placements'}
                                                        </button>
                                                    )}

                                                    {isLocalDraft ? (
                                                        <div className="flex gap-2">
                                                            <button
                                                                onClick={handleSaveDraft}
                                                                disabled={isSavingDraft || isPublishing || isTransitioning}
                                                                className="flex-1 h-12 bg-white border border-slate-200 text-slate-700 text-[10px] font-black uppercase tracking-widest rounded-lg hover:border-primary hover:text-primary transition-all flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                                                            >
                                                                {isSavingDraft ? (
                                                                    <><Hash className="animate-spin" size={13} /> Saving...</>
                                                                ) : (
                                                                    <><FileText size={13} /> Save Draft</>
                                                                )}
                                                            </button>
                                                            <button
                                                                onClick={() => handleTransition('APPROVE')}
                                                                disabled={isVerifying || isSigning || isPublishing || isSavingDraft || isTransitioning || (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0))}
                                                                className={cn(
                                                                    "flex-[1.4] h-12 text-white font-bold flex items-center justify-center gap-2 text-xs rounded-lg transition-all shadow-md active:scale-95",
                                                                    isVerifying ? "bg-emerald animate-pulse" : "bg-primary hover:bg-primary/95",
                                                                    (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0)) && "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed shadow-none"
                                                                )}
                                                            >
                                                                {isPublishing ? (
                                                                    <><Hash className="animate-spin" size={14} /> Publishing...</>
                                                                ) : isTransitioning ? (
                                                                    <><Hash className="animate-spin" size={14} /> Submitting...</>
                                                                ) : (
                                                                    <><CheckCircle2 size={16} /> {isReturned ? 'Republish' : 'Publish to Reviewers'}</>
                                                                )}
                                                            </button>
                                                        </div>
                                                    ) : !isLocalDraft && hasCurrentUserSigned ? (
                                                        <button
                                                            onClick={isReturned
                                                                ? () => handleResubmitWithoutEdit()
                                                                : () => handleTransition('UNAPPROVE')}
                                                            disabled={isTransitioning}
                                                            className={cn(
                                                                "w-full h-11 border text-[10px] font-black uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-1.5 active:scale-95",
                                                                isReturned
                                                                    ? "border-primary bg-primary text-white hover:bg-primary/90"
                                                                    : "border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200"
                                                            )}
                                                        >
                                                            <RotateCcw size={12} />
                                                            {isReturned ? 'Republish' : 'Revoke Seal Signature'}
                                                        </button>
                                                    ) : (
                                                        <button
                                                            onClick={() => isReturned ? handleResubmitWithoutEdit() : handleTransition('APPROVE')}
                                                            disabled={isVerifying || isSigning || isPublishing || isTransitioning || (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0))}
                                                            className={cn(
                                                                "w-full h-12 text-white font-bold flex items-center justify-center gap-2 text-xs rounded-lg transition-all shadow-md active:scale-95",
                                                                isVerifying ? "bg-emerald animate-pulse" : "bg-primary hover:bg-primary/95",
                                                                (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0)) && "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed shadow-none"
                                                            )}
                                                        >
                                                            {isPublishing ? (
                                                                <><Hash className="animate-spin" size={14} /> Publishing...</>
                                                            ) : isTransitioning ? (
                                                                <><Hash className="animate-spin" size={14} /> Submitting...</>
                                                            ) : isVerifying ? (
                                                                <><Hash className="animate-spin" size={14} /> Sealing Document...</>
                                                            ) : (
                                                                <>
                                                                    <CheckCircle2 size={16} />
                                                                    {doc.current_stage_id === 1 ? (isReturned ? 'Republish' : 'Publish to Reviewers') : (
                                                                        doc.current_stage_id === 3 && allApproversHaveSigned && currentUserSigner ? 'Final Approve & Close' : 'Approve & Sign'
                                                                    )}
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                    {doc.current_stage_id > 1 && !hasCurrentUserSigned && (
                                                        <button
                                                            onClick={() => handleTransition('RETURN')}
                                                            disabled={isVerifying || isSigning || isTransitioning}
                                                            className="w-full h-11 bg-amber-50 border border-amber-250 text-amber-700 text-[10px] font-black uppercase tracking-widest rounded-lg hover:bg-amber-100 transition-all flex items-center justify-center gap-1.5 active:scale-95"
                                                        >
                                                            <RotateCcw size={12} /> Return to Author
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ) : isUserAStakeholder ? (
                                            <div className="flex-1 flex flex-col justify-center text-center py-10 animate-in fade-in duration-300">
                                                <div className="w-12 h-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto mb-3 shadow-inner">
                                                    <FileText size={20} />
                                                </div>
                                                <h3 className="font-bold text-slate-800 text-sm mb-1">
                                                    {doc?.current_stage_id === 1 && isCurrentUserReviewer ? 'Review Not Started' :
                                                     isCurrentUserReviewer && doc?.current_stage_id > 2 ? 'Review Complete' :
                                                     isCurrentUserApprover && doc?.current_stage_id < 3 ? 'Awaiting Approval Stage' :
                                                     'Compliance Workflow Active'}
                                                </h3>
                                                <p className="text-[10px] text-slate-500 leading-relaxed px-4">
                                                    {doc?.current_stage_id === 1 && isCurrentUserReviewer ?
                                                        `This document is still in Draft. The author must publish it before review actions are available.${doc.status === 'PENDING_REVIEW' ? ' Its status says Pending Review, but the workflow stage is still Draft.' : ''}` :
                                                    isCurrentUserReviewer && doc?.current_stage_id === 2 ?
                                                        "Review phase is active. Provide your feedback above." :
                                                    isCurrentUserReviewer && doc?.current_stage_id > 2 ?
                                                        "Your review is complete. Document is now awaiting approval." :
                                                    isCurrentUserApprover && doc?.current_stage_id === 2 ?
                                                        "Document is currently in review phase. You will be notified when approval is needed." :
                                                    isCurrentUserApprover && doc?.current_stage_id === 3 ?
                                                        "Approval phase is active. Provide your feedback above." :
                                                    "Workflow transitions are active. Respective role holders will sign next."}
                                                </p>
                                            </div>
                                        ) : (
                                            <div className="flex-1 flex flex-col justify-center text-center py-10 animate-in fade-in duration-300">
                                                <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-3">
                                                    <HelpCircle size={20} />
                                                </div>
                                                <h3 className="font-bold text-slate-800 text-sm mb-1">Workflow Entitlements</h3>
                                                <p className="text-[10px] text-slate-500 leading-relaxed px-4">
                                                    You can preview this document, but your role does not possess permissions to sign or return it.
                                                </p>
                                            </div>
                                        )
                                    ) : (
                                        <div className="flex-1 flex flex-col justify-start text-center py-10 animate-in fade-in duration-300">
                                            <div className="w-12 h-12 rounded-full bg-emerald/10 text-emerald flex items-center justify-center mx-auto mb-3 shadow-inner">
                                                <CheckCircle2 size={20} />
                                            </div>
                                            <h3 className="font-bold text-slate-800 text-sm mb-1">Document Submitted</h3>
                                            <p className="text-[10px] text-slate-500 leading-relaxed px-4">
                                                Your document is in the workflow stream. View the timeline changes by clicking "View Audit Trail" above.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="flex flex-col items-center gap-6 mt-12 animate-in fade-in duration-300">
                            <button 
                                onClick={() => { setRightPanelCollapsed(false); setShowTrail(true); }}
                                className="w-8 h-8 rounded-full bg-slate-50 border border-slate-200 text-slate-600 flex items-center justify-center cursor-pointer hover:bg-primary hover:text-white transition-all shadow-sm"
                                title="Open Event Logs"
                            >
                                <History size={14} />
                            </button>
                            <button 
                                onClick={() => { setRightPanelCollapsed(false); setShowTrail(false); }}
                                className="w-8 h-8 rounded-full bg-slate-50 border border-slate-200 text-slate-600 flex items-center justify-center cursor-pointer hover:bg-primary hover:text-white transition-all shadow-sm"
                                title="Open Action Panel"
                            >
                                <MessageSquare size={14} />
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Original source preview */}
            {showOriginalPreview && (
                <div
                    className="fixed inset-0 z-[90] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setShowOriginalPreview(false)}
                >
                    <div
                        className="w-[min(1100px,94vw)] h-[92vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-100 shrink-0">
                            <div className="flex items-center gap-2 min-w-0">
                                <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                    <Eye size={14} />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-800 leading-none">Original Source Preview</p>
                                    <p className="text-[9px] text-slate-400 font-medium truncate mt-1">{doc.title}</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowOriginalPreview(false)}
                                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                                aria-label="Close original preview"
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="flex-1 relative bg-slate-100">
                            {previewUrl ? (
                                <iframe
                                    src={previewUrl}
                                    className="absolute inset-0 w-full h-full border-0 bg-white"
                                    title="Original source document preview"
                                />
                            ) : (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                                    <div className="animate-spin rounded-full h-9 w-9 border-4 border-slate-200 border-t-primary" />
                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Loading source preview...</span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {markingWarningOpen && (
                <div
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="marking-warning-title"
                    className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
                >
                    <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
                        <div className="flex items-start gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                                <AlertCircle size={20} />
                            </div>
                            <div>
                                <h3 id="marking-warning-title" className="text-sm font-bold text-slate-800">
                                    Delete marked areas before approving?
                                </h3>
                                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                                    You have{' '}
                                    {returnAnnotations.length > 0 && (
                                        <>
                                            {returnAnnotations.length}{' '}
                                            {returnAnnotations.length === 1 ? 'marked note' : 'marked notes'}
                                        </>
                                    )}
                                    {returnAnnotations.length > 0 && annotationDraft && ' and '}
                                    {annotationDraft && 'an unsaved area selection'}
                                    . Marked areas are only sent when returning the document to the author and are not included when approving. Delete them to continue approving, or cancel to keep them.
                                </p>
                            </div>
                        </div>
                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                type="button"
                                onClick={() => setMarkingWarningOpen(false)}
                                className="btn-secondary h-10 text-xs"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    clearReturnMarkings();
                                    setMarkingWarningOpen(false);
                                }}
                                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-bold text-white shadow-sm hover:bg-red-700"
                            >
                                <Trash2 size={14} />
                                Delete Markings
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {publishConfirmationOpen && (
                <div className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
                    <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
                        <div className="flex items-start gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                                <AlertCircle size={20} />
                            </div>
                            <div>
                                <h3 className="text-sm font-bold text-slate-800">Do you need to publish without edit?</h3>
                                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                                    This will publish the document and notify the selected reviewers and approvers.
                                </p>
                            </div>
                        </div>
                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                type="button"
                                onClick={() => setPublishConfirmationOpen(false)}
                                className="btn-secondary h-10 text-xs"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setPublishConfirmationOpen(false);
                                    const flag = doc?.author_sign_required ?? doc?.createPayload?.author_sign_required;
                                    const authorSigns = flag === true || String(flag).toLowerCase() === 'true';
                                    if (authorSigns || (isAuthor && currentUserSigner)) startSigning();
                                    else confirmTransition('APPROVE', false, null);
                                }}
                                disabled={isPublishing}
                                className="btn-primary h-10 text-xs disabled:opacity-50"
                            >
                                Confirm & Publish
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {resubmitConfirmationOpen && (
                <div className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
                    <div role="dialog" aria-modal="true" aria-labelledby="resubmit-confirm-title" className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl">
                        <h3 id="resubmit-confirm-title" className="text-sm font-bold text-slate-800">Resubmit this document?</h3>
                        <p className="mt-2 text-xs leading-relaxed text-slate-500">
                            The document will be sent back to the reviewers with your note.
                        </p>
                        <div className="mt-6 flex justify-end gap-3">
                            <button type="button" onClick={() => setResubmitConfirmationOpen(false)} className="btn-secondary h-10 text-xs">Cancel</button>
                            <button type="button" onClick={() => {
                                setResubmitConfirmationOpen(false);
                                handleResubmitWithoutEdit(null, true);
                            }} className="btn-primary h-10 text-xs">Confirm & Resubmit</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Electronic signature Biometric sealing container */}
            {isSigning && (
                <div className="fixed inset-0 z-[100] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
                    <SignaturePad
                        userId={localStorage.getItem('sim_user_id') || (doc.current_stage_id === 1 ? doc.author_id : 1)}
                        onSave={onSignatureComplete}
                        onCancel={() => { setIsSigning(false); setSigningResubmit(false); }}
                        onSubmit={handleSignatureSubmit}
                        onError={handleSignatureError}
                    />
                </div>
            )}

            {/* Integrity Overlay */}
            {isVerifying && (
                <div className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-md flex flex-col items-center justify-center p-4">
                    <div className="flex flex-col items-center gap-4 text-center max-w-sm">
                        <div className="w-16 h-16 bg-[#009688]/10 text-[#009688] rounded-full flex items-center justify-center animate-pulse border border-[#009688]/20">
                            <Hash size={32} />
                        </div>
                        <h3 className="text-white font-extrabold text-lg tracking-tight">SOC 2 Compliance Sealing</h3>
                        <p className="text-slate-400 text-xs leading-relaxed font-medium">Encrypting final document nodes, verifying signer credentials, and writing cryptographical ledger signatures...</p>
                    </div>
                </div>
            )}
            {replacementTarget && (
                <ReplaceSignerModal
                    document={doc}
                    signer={replacementTarget}
                    signers={signers}
                    busy={deletingSignerAssignmentId != null}
                    onCancel={() => setReplacementTarget(null)}
                    onReplace={replaceCurrentStageSigner}
                />
            )}
        </div>
        <UploadModal
            isOpen={editReturnedOpen}
            onClose={() => setEditReturnedOpen(false)}
            onRefresh={fetchDoc}
            initialFile={source.file}
            initialDocument={doc}
        />
        </>
    );
};

export default DocumentReviewView;
