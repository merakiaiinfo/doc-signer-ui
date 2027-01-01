import { MOCK_DOCUMENTS, MOCK_ANALYTICS, MOCK_BOTTLENECKS } from '../mock/mockData';
import { draftService } from './draftService';
import { appendAuditLogPage } from '../utils/auditPdf';
import { SIGNATURE_BOX_HEIGHT_PX, SIGNATURE_BOX_WIDTH_PX } from '../utils/signerColors';
import * as mammoth from 'mammoth';

const USE_MOCK = false; // Easily switch to false when backend is ready
const API_BASE_URL = '/api';
const DEFAULT_DOCUMENT_PAGE_SIZE = 20;
const DEFAULT_AUDIT_LOG_PAGE_SIZE = 50;

const readApiResponse = async (response, operation) => {
    let result;
    try {
        result = await response.json();
    } catch {
        if (!response.ok) {
            throw new Error(`Failed to ${operation} (${response.status})`);
        }
        throw new Error(`The server returned an invalid response while trying to ${operation}.`);
    }

    if (!response.ok) {
        throw new Error(result?.error || `Failed to ${operation} (${response.status})`);
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
        throw new Error(`The server returned an invalid response while trying to ${operation}.`);
    }
    if (result?.success === false || result?.error) {
        throw new Error(result.error || result.message || `The server rejected the request to ${operation}.`);
    }
    return result;
};

const wait = (milliseconds) => new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
});

const requestSlaConfig = async (path, data) => {
    const userId = localStorage.getItem('sim_user_id') || '4';
    const response = await fetch(`${API_BASE_URL}${path}`, {
        method: data === undefined ? 'GET' : 'PUT',
        headers: {
            'x-user-id': userId,
            ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    if (response.status === 204) return null;
    return readApiResponse(response, data === undefined ? 'load SLA configuration' : 'save SLA configuration');
};

export const docService = {
    getGlobalSla() {
        return requestSlaConfig('/admin/sla');
    },

    updateGlobalSla(data) {
        return requestSlaConfig('/admin/sla', data);
    },

    getDepartmentSla(deptId) {
        return requestSlaConfig(`/admin/departments/${encodeURIComponent(deptId)}/sla`);
    },

    updateDepartmentSla(deptId, data) {
        return requestSlaConfig(`/admin/departments/${encodeURIComponent(deptId)}/sla`, data);
    },

    getSlaSchedule() {
        return requestSlaConfig('/admin/sla/schedule');
    },

    updateSlaSchedule(data) {
        return requestSlaConfig('/admin/sla/schedule', data);
    },

    async getDocumentsPage(page = 1, pageSize = DEFAULT_DOCUMENT_PAGE_SIZE) {
        if (USE_MOCK) {
            const start = (page - 1) * pageSize;
            const documents = MOCK_DOCUMENTS.slice(start, start + pageSize);
            const localDrafts = page === 1
                ? (await draftService.getAll()).filter((draft) =>
                    draft.is_local_draft &&
                    String(draft.author_id) === String(localStorage.getItem('sim_user_id') || '4')
                )
                : [];
            return {
                documents: [...documents, ...localDrafts],
                pagination: {
                    page,
                    page_size: pageSize,
                    total: MOCK_DOCUMENTS.length,
                    total_pages: Math.ceil(MOCK_DOCUMENTS.length / pageSize),
                },
            };
        }

        const userId = localStorage.getItem('sim_user_id') || '4'; // Default to Admin (Dave)
        const params = new URLSearchParams({
            page: String(page),
            page_size: String(pageSize),
        });
        const response = await fetch(`${API_BASE_URL}/documents?${params}`, {
            cache: 'no-store',
            headers: {
                'x-user-id': userId,
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache',
            }
        });
      
        const data = await response.json().catch(() => null);

        if (!response.ok) {
            throw new Error(data?.error || `Document list request failed (${response.status})`);
        }

        const documents = Array.isArray(data) ? data : data?.documents;
        if (!Array.isArray(documents)) {
            throw new Error('Document list API returned an invalid response.');
        }

        const rawPagination = Array.isArray(data) ? null : data.pagination;
        const pagination = rawPagination
            ? {
                page: Number(rawPagination.page),
                page_size: Number(rawPagination.page_size),
                total: Number(rawPagination.total),
                total_pages: Number(rawPagination.total_pages),
            }
            : {
                page,
                page_size: pageSize,
                total: documents.length,
                total_pages: 1,
            };
        if (
            !Number.isInteger(pagination.page) || pagination.page < 1 ||
            !Number.isInteger(pagination.page_size) || pagination.page_size < 1 ||
            !Number.isInteger(pagination.total) || pagination.total < 0 ||
            !Number.isInteger(pagination.total_pages) || pagination.total_pages < 0
        ) {
            throw new Error('Document list API returned invalid pagination metadata.');
        }

        const localDrafts = page === 1
            ? (await draftService.getAll()).filter(
                (draft) =>
                    draft.is_local_draft &&
                    String(draft.author_id) === String(userId)
            )
            : [];

        return { documents: [...documents, ...localDrafts], pagination };
    },

    async getDocuments() {
        const firstPage = await this.getDocumentsPage();
        const documents = [...firstPage.documents];
        for (let page = 2; page <= firstPage.pagination.total_pages; page += 1) {
            const result = await this.getDocumentsPage(page, firstPage.pagination.page_size);
            documents.push(...result.documents);
        }
        return documents;
    },

    async getAuditLogs(filters = {}, { signal } = {}) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const query = new URLSearchParams({
            page_size: String(filters.page_size || DEFAULT_AUDIT_LOG_PAGE_SIZE),
        });
        if (filters.cursor) query.set('cursor', filters.cursor);
        if (filters.from) query.set('from', filters.from);
        if (filters.to) query.set('to', filters.to);
        if (filters.user_id) query.set('user_id', filters.user_id);
        if (filters.action) query.set('action', filters.action);
        if (filters.q?.trim()) query.set('q', filters.q.trim());

        const response = await fetch(`${API_BASE_URL}/audit-logs?${query}`, {
            cache: 'no-store',
            headers: { 'x-user-id': userId },
            signal,
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
            throw new Error(data?.error || `Audit log request failed (${response.status})`);
        }
        if (
            !Array.isArray(data?.events) ||
            typeof data.has_more !== 'boolean' ||
            (data.has_more && !data.next_cursor)
        ) {
            throw new Error('Audit log API returned an invalid response.');
        }

        return {
            events: data.events,
            page_size: Number(data.page_size) || DEFAULT_AUDIT_LOG_PAGE_SIZE,
            has_more: data.has_more,
            next_cursor: data.next_cursor || null,
        };
    },

    async getAllAuditLogs(filters = {}) {
        const events = [];
        const seenCursors = new Set();
        let cursor = null;
        let hasMore = true;
        while (hasMore) {
            const page = await this.getAuditLogs({ ...filters, cursor });
            events.push(...page.events);
            hasMore = page.has_more;
            cursor = page.next_cursor;
            if (hasMore && (!cursor || seenCursors.has(cursor))) {
                throw new Error('Audit log API returned a repeated pagination cursor.');
            }
            if (cursor) seenCursors.add(cursor);
        }
        return events;
    },

    async getHomeDocuments({ page, pageSize = DEFAULT_DOCUMENT_PAGE_SIZE } = {}) {
        const paged = page !== undefined;
        const result = paged
            ? await this.getDocumentsPage(page, pageSize)
            : { documents: await this.getDocuments(), pagination: null };
        const documents = result.documents;
        const currentUserId = localStorage.getItem('sim_user_id');
        const hydratedDocuments = await Promise.all(documents.map(async (document) => {
            const stage = Number(document.current_stage_id);
            const status = String(document.status || '').toUpperCase();
            const isReturned = ['RETURNED_FOR_FIX', 'RETURNED', 'RETURN_TO_AUTHOR'].includes(status);
            const signers = Array.isArray(document.signers) ? document.signers : [];
            const hasSigners = signers.length > 0;
            const hasReviewerName = signers.some((signer) =>
                String(signer.role_name || signer.role || '').toLowerCase().includes('review') &&
                (signer.full_name || signer.name || signer.email)
            );
            const hasReturnPerformerName = (Array.isArray(document.audit_log) ? document.audit_log : [])
                .some((log) =>
                    ['RETURN', 'RETURNED', 'RETURNED_FOR_FIX', 'RETURN_TO_AUTHOR'].includes(
                        String(log.action_taken || log.action || '').toUpperCase()
                    ) && log.performer_name
                );
            const assignedToCurrentUser = signers.some((signer) => String(signer.user_id) === String(currentUserId)) ||
                [
                    document.assigned_reviewer_id, document.reviewer_user_id,
                    document.assigned_approver_id, document.approver_user_id,
                ].some((id) => id != null && String(id) === String(currentUserId));
            const needsStageHistory = [2, 3].includes(stage) && !isReturned &&
                assignedToCurrentUser && !(Array.isArray(document.audit_log) && document.audit_log.length);
            if (
                document.is_local_draft ||
                (!isReturned && ![2, 3, 4].includes(stage)) ||
                (!needsStageHistory && hasSigners && (!isReturned || hasReviewerName || hasReturnPerformerName))
            ) {
                return document;
            }
            try {
                const details = await this.getDocumentById(document.doc_id, { hydrateSignatures: false });
                return { ...document, ...details };
            } catch (error) {
                console.warn('Could not load document history for the home page:', error);
                return document;
            }
        }));
        return paged
            ? { ...result, documents: hydratedDocuments }
            : hydratedDocuments;
    },
  
    // Create document (Using FormData for Actual File Upload)
    async createDocument(data) {
        if (USE_MOCK) return Promise.resolve({ success: true, doc_id: "DOC-NEW" });
        const userId = localStorage.getItem('sim_user_id') || '1';

        const formData = new FormData();
        Object.keys(data).forEach(key => {
            const value = data[key];
            if (value === null || value === undefined) return;
            if (key === 'notification_payload' || key === 'signers') {
                formData.append(key, JSON.stringify(value));
            } else if (Array.isArray(value)) {
                value.forEach(item => formData.append(key, item));
            } else {
                formData.append(key, value);
            }
        });

        const response = await fetch(`${API_BASE_URL}/documents`, {
            method: 'POST',
            headers: {
                'x-user-id': userId
            },
            body: formData
        });
        return readApiResponse(response, 'create the document');
    },

    async getGoogleDocPreviewFile(googleDocUrl, documentTitle) {
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/documents/google-doc-preview`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/pdf',
                'x-user-id': userId,
            },
            body: JSON.stringify({ google_doc_url: googleDocUrl }),
        });

        if (!response.ok) {
            const responseText = await response.text();
            let message = responseText;
            try {
                const errorBody = JSON.parse(responseText);
                message = errorBody.error || errorBody.detail || errorBody.message || responseText;
            } catch {
                // Non-JSON error responses are shown as plain text.
            }
            throw new Error(message || `Failed to export Google Doc (${response.status})`);
        }

        const pdfBlob = await response.blob();
        if (pdfBlob.size === 0 || (await pdfBlob.slice(0, 5).text()) !== '%PDF-') {
            throw new Error('The Google Docs preview endpoint did not return a valid PDF.');
        }

        const safeTitle = String(documentTitle || 'Google document')
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
            .trim() || 'Google document';
        return new File([pdfBlob], `${safeTitle}.pdf`, { type: 'application/pdf' });
    },

    // Get document by ID
    async getDocumentById(id, { recordView = false, hydrateSignatures = true } = {}) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft) {
            const userId = localStorage.getItem('sim_user_id') || '4';
            if (String(localDraft.author_id) !== String(userId)) {
                throw new Error('You do not have access to this local draft.');
            }
            const hydrated = await this.hydrateSignerSignatures(
                Array.isArray(localDraft.signers) ? localDraft.signers : []
            );
            return { ...localDraft, ...hydrated };
        }
        if (USE_MOCK) return Promise.resolve(MOCK_DOCUMENTS.find(d => d.doc_id === id));
        const userId = localStorage.getItem('sim_user_id') || '4';
        const url = recordView
            ? `${API_BASE_URL}/documents/${id}?recordView=true`
            : `${API_BASE_URL}/documents/${id}`;
        let response;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                response = await fetch(url, {
                    cache: 'no-store',
                    headers: {
                        'x-user-id': userId,
                        'Cache-Control': 'no-cache',
                        'Pragma': 'no-cache',
                    }
                });
            } catch (error) {
                if (attempt === 2) throw error;
                await wait(500 * (attempt + 1));
                continue;
            }

            if (response.ok) break;
            if ([502, 503, 504].includes(response.status) && attempt < 2) {
                await wait(500 * (attempt + 1));
                continue;
            }
            throw new Error(`Failed to load document (${response.status})`);
        }
        const documentDetails = await response.json();
        if (!localDraft?.is_local_source_cache ||
            !Array.isArray(localDraft.signers)) {
            if (!hydrateSignatures) return documentDetails;
            const hydrated = await this.hydrateSignerSignatures(
                Array.isArray(documentDetails.signers) ? documentDetails.signers : []
            );
            return { ...documentDetails, ...hydrated };
        }

        const signerRoleKey = (signer) => {
            const role = String(signer.role_name || signer.role || signer.assignment || '').toLowerCase();
            return role.startsWith('approv') ? 'approver'
                : role.startsWith('author') || role.startsWith('sign') ? 'author' : 'reviewer';
        };
        const signerIdentity = (signer) => `${signerRoleKey(signer)}:${signer.user_id}`;
        const cachedSignersByIdentity = new Map(
            localDraft.signers.map((signer) => [signerIdentity(signer), signer])
        );
        const serverSigners = Array.isArray(documentDetails.signers)
            ? documentDetails.signers
            : localDraft.signers;
        const mergedSigners = serverSigners.map((serverSigner) => {
            const cachedSigner = cachedSignersByIdentity.get(signerIdentity(serverSigner));
            if (!cachedSigner) return serverSigner;

            return {
                ...cachedSigner,
                ...serverSigner,
                x_pos: cachedSigner.x_pos ?? serverSigner.x_pos,
                y_pos: cachedSigner.y_pos ?? serverSigner.y_pos,
                page_number: cachedSigner.page_number ?? serverSigner.page_number,
                box_width_px: cachedSigner.box_width_px ?? serverSigner.box_width_px,
                box_height_px: cachedSigner.box_height_px ?? serverSigner.box_height_px,
                signature_data: serverSigner.signature_data ||
                    serverSigner.signature_image ||
                    cachedSigner.signature_data ||
                    cachedSigner.signature_image,
                signature_image: serverSigner.signature_image || cachedSigner.signature_image,
            };
        });
        // Some API responses omit the author after the publish transition because
        // the author has already signed. Preserve that signer from the publish
        // cache so the signed author box and its placement remain visible.
        const authorSignRequired = documentDetails.author_sign_required === true ||
            String(documentDetails.author_sign_required || '').toLowerCase() === 'true' ||
            localDraft.createPayload?.author_sign_required === true ||
            String(localDraft.createPayload?.author_sign_required || '').toLowerCase() === 'true';
        if (authorSignRequired) {
            const cachedAuthor = localDraft.signers.find((signer) =>
                signerRoleKey(signer) === 'author' &&
                String(signer.user_id) === String(documentDetails.author_id ?? localDraft.author_id)
            );
            const authorAlreadyReturned = cachedAuthor && mergedSigners.some((signer) =>
                signerRoleKey(signer) === 'author' &&
                String(signer.user_id) === String(cachedAuthor.user_id)
            );
            if (cachedAuthor && !authorAlreadyReturned) mergedSigners.push(cachedAuthor);
        }
        if (!hydrateSignatures) return { ...documentDetails, signers: mergedSigners };
        const hydrated = await this.hydrateSignerSignatures(mergedSigners);
        return { ...documentDetails, ...hydrated };
    },

    async hydrateSignerSignatures(signers) {
        const results = await Promise.all(signers.map(async (signer) => {
            const status = String(signer.status || '').toUpperCase();
            if (!['SIGNED', 'APPROVED', 'COMPLETED', 'DONE'].includes(status)) {
                return { signer, signatureError: null };
            }
            const inlineSignature = signer.signature_data || signer.signature_image;
            if (inlineSignature) {
                return {
                    signer: { ...signer, signature_data: inlineSignature },
                    signatureError: null,
                };
            }

            try {
                const signature = await this.getSignature(signer.user_id);
                const signatureData = signature?.signature_data || signature?.signature_image;
                if (signatureData) {
                    return { signer: { ...signer, signature_data: signatureData }, signatureError: null };
                }
                return {
                    signer,
                    signatureError: {
                        userId: String(signer.user_id),
                        signerName: signer.full_name || signer.name || `User ${signer.user_id}`,
                        message: 'The server did not return signature data for this completed signer.',
                    },
                };
            } catch (error) {
                console.error(`Failed to hydrate signature for signer ${signer.user_id}:`, error);
                return {
                    signer,
                    signatureError: {
                        userId: String(signer.user_id),
                        signerName: signer.full_name || signer.name || `User ${signer.user_id}`,
                        message: error.message || 'The server could not load this signature.',
                    },
                };
            }
        }));
        return {
            signers: results.map(({ signer }) => signer),
            signatureErrors: results
                .map(({ signatureError }) => signatureError)
                .filter(Boolean),
        };
    },

    async deleteDocument(id) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft) {
            await draftService.delete(id);
            return;
        }
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/documents/${id}`, {
            method: 'DELETE',
            headers: { 'x-user-id': userId },
            cache: 'no-store',
        });
        if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || `Failed to delete document (${response.status})`);
}

if (localDraft?.is_local_source_cache) {
    await draftService.delete(id);
}
},

    async deleteSignerAssignment(documentId, signerAssignmentId, signerUserId = null) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(
            `${API_BASE_URL}/documents/${encodeURIComponent(documentId)}/signers/${encodeURIComponent(signerAssignmentId)}`,
            {
                method: 'DELETE',
                headers: { 'x-user-id': userId },
            }
        );
        const result = response.status === 204
            ? { success: true }
            : await readApiResponse(response, 'remove pending signer assignment');
        const cached = await draftService.get(documentId);
        if (cached?.is_local_source_cache && Array.isArray(cached.signers)) {
            const matches = (signer) => {
                const assignmentId = signer.signer_assignment_id ?? signer.signerAssignmentId ??
                    signer.assignment_id ?? signer.signer_id ?? signer.id;
                return (signerUserId != null && String(signer.user_id) === String(signerUserId)) ||
                    (assignmentId != null && String(assignmentId) === String(signerAssignmentId));
            };
            const signers = cached.signers.filter((signer) => !matches(signer));
            const placements = Object.fromEntries(Object.entries(cached.placements || {}).filter(([key]) =>
                !cached.signers.some((signer) => matches(signer) && key.endsWith(`-${signer.user_id}`))
            ));
            await draftService.save({ ...cached, signers, placements });
        }
        return result;
    },

    async updateReturnedDocument(documentId, data, replacementFile = null) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const body = new FormData();
        Object.entries(data).forEach(([key, value]) => {
            body.append(key, typeof value === 'object'
                ? JSON.stringify(value)
                : value);
        });
        if (replacementFile) body.append('file', replacementFile);

        const response = await fetch(
            `${API_BASE_URL}/documents/${encodeURIComponent(documentId)}`,
            {
                method: 'PUT',
                headers: { 'x-user-id': userId },
                body,
            }
        );
        return readApiResponse(response, 'edit and resubmit the document');
    },

    async updateSignerAssignments(documentId, userIds) {
        const signerIds = [...new Set((Array.isArray(userIds) ? userIds : [])
            .map(Number)
            .filter((userId) => Number.isSafeInteger(userId) && userId > 0))];
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/documents/${encodeURIComponent(documentId)}/signers`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify({ signers: signerIds }),
        });
        return readApiResponse(response, 'update signer assignments');
    },

    async addSignerAssignments(documentId, signers) {
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/documents/${encodeURIComponent(documentId)}/signers`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify({
                signers: Array.isArray(signers) ? signers : [],
            }),
        });
        return readApiResponse(response, 'add signer assignments');
    },

    // Persist signature placement coordinates for all workflow signers
    async saveSignerPositions(id, signers) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft) {
            const placements = Object.fromEntries(signers
                .filter((signer) => signer.x_pos > 0)
                .map((signer) => {
                    const role = String(signer.role_name || signer.role || '').toLowerCase();
                    const roleKey = role.startsWith('approv')
                        ? 'approver'
                        : role.startsWith('author') || role.startsWith('sign')
                                ? 'author'
                            : 'reviewer';
                    const key = `${roleKey}-${signer.user_id}`;
                    return [key, {
                        xPct: signer.x_pos,
                        yPct: signer.y_pos,
                        pageNumber: signer.page_number || 1,
                        widthPx: signer.box_width_px || SIGNATURE_BOX_WIDTH_PX,
                        heightPx: signer.box_height_px || SIGNATURE_BOX_HEIGHT_PX,
                    }];
                }));
            await draftService.save({ ...localDraft, signers, placements });
            return { success: true };
        }
        if (localDraft?.is_local_source_cache) {
            await draftService.save({ ...localDraft, signers });
        }
        if (USE_MOCK) return Promise.resolve({ success: true });
        
        // For resubmit, filter out signers without user_id (they're already assigned from first publish)
        // Only send signers that have valid user_ids (new signers or modified signers)
        const validSigners = signers.filter(signer => signer.user_id && signer.user_id > 0);
        
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/documents/${id}/signers`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId
            },
            body: JSON.stringify({ signers: validSigners })
        });
        return readApiResponse(response, 'save signer positions');
    },

    // Download document source
    async downloadDocument(id, documentDetails = null) {
        const localDraft = await draftService.get(id);
        if (localDraft?.is_local_draft && localDraft.file) {
            const url = window.URL.createObjectURL(localDraft.file);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = localDraft.file.name;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => window.URL.revokeObjectURL(url), 1000);
            return;
        }
        if (USE_MOCK) return;
        const userId = localStorage.getItem('sim_user_id') || '4';
        const hasAuthorizedLocalSource = localDraft?.is_local_source_cache &&
            localDraft.file &&
            (String(localDraft.author_id) === String(userId) ||
                (documentDetails?.author_id != null &&
                    String(localDraft.author_id) === String(documentDetails.author_id)));
        let blob;
        let fileName;
        let signaturesAlreadyEmbedded = false;

        if (hasAuthorizedLocalSource) {
            blob = localDraft.file;
            fileName = localDraft.file.name || `${id}.pdf`;
        } else {
            const response = await fetch(`${API_BASE_URL}/documents/${id}/download`, {
                headers: { 'x-user-id': userId }
            });
            if (response.ok) {
                blob = await response.blob();
                const disposition = response.headers.get('content-disposition') || '';
                const uriMatch = disposition.match(/filename="?([^";]+)"?/);
                fileName = uriMatch?.[1] || `${id}.pdf`;
            } else if (response.status === 404) {
                const previewResponse = await fetch(
                    `${API_BASE_URL}/documents/${id}/preview?userId=${encodeURIComponent(userId)}`
                );
                if (!previewResponse.ok) {
                    throw new Error(
                        `Download failed (${response.status}); sealed PDF fallback failed (${previewResponse.status})`
                    );
                }
                blob = await previewResponse.blob();
                if (!blob.size) throw new Error('Sealed PDF preview is empty');
                fileName = `document-${id}.pdf`;
                signaturesAlreadyEmbedded = true;
            } else {
                throw new Error(`Download failed (${response.status})`);
            }
        }

        const isPdf = (blob.type || '').toLowerCase().includes('pdf') ||
            fileName.toLowerCase().endsWith('.pdf');
        if (isPdf) {
            const details = await this.getDocumentById(id);
            blob = await appendAuditLogPage(
                new Blob([blob], { type: 'application/pdf' }),
                details,
                { includeSignatures: !signaturesAlreadyEmbedded }
            );
            if (!fileName.toLowerCase().endsWith('.pdf')) {
                fileName = `${fileName.replace(/\.[^.]+$/, '')}.pdf`;
            }
        }

        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    },

    async getDocumentPreview(id) {
        if (USE_MOCK) return null;
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/documents/${id}/preview?userId=${userId}`);
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(error.error || `Preview failed (${response.status})`);
        }
        const blob = await response.blob();
        if (blob.type === 'application/pdf') {
            return { type: 'pdf', url: window.URL.createObjectURL(blob) };
        }
        if (blob.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
            const result = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
            return { type: 'html', content: result.value };
        }
        throw new Error(`Unsupported preview file type: ${blob.type || 'unknown'}`);
    },

    // Fetch the original source file so .docx pages can be rendered client-side
    async getDocumentSource(id, documentAuthorId = null) {
        const localDraft = await draftService.get(id);
        const userId = localStorage.getItem('sim_user_id') || '4';
        const isCurrentUserSource = String(localDraft?.author_id) === String(userId);
        const isDocumentAuthorSource = documentAuthorId != null &&
            String(localDraft?.author_id) === String(documentAuthorId);
        if (localDraft?.file && (
            localDraft.is_local_draft ||
            (localDraft.is_local_source_cache &&
                (isCurrentUserSource || isDocumentAuthorSource))
        )) {
            return localDraft.file;
        }
        if (USE_MOCK) return null;
        const response = await fetch(`${API_BASE_URL}/documents/${id}/download`, {
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) throw new Error(`Source file unavailable (${response.status})`);
        const blob = await response.blob();
        if (!blob.size) throw new Error('Source file is empty');
        const disposition = response.headers.get('content-disposition') || '';
        const uriMatch = disposition.match(/filename="?([^";]+)"?/);
        const fileName = uriMatch?.[1] || `document-${id}`;
        const lowerName = fileName.toLowerCase();
        const type = blob.type || (
            lowerName.endsWith('.pdf') ? 'application/pdf'
                : lowerName.endsWith('.doc') ? 'application/msword'
                    : lowerName.endsWith('.docx') ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                        : lowerName.endsWith('.txt') ? 'text/plain'
                            : 'application/octet-stream'
        );
        return new File([blob], fileName, { type });
    },

    // Transition a document
    async transitionDocument(id, transitionData) {
        if (USE_MOCK) return Promise.resolve({ success: true });
        const userId = localStorage.getItem('sim_user_id') || transitionData.performer_id.toString();
        const response = await fetch(`${API_BASE_URL}/documents/${id}/transition`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId
            },
            body: JSON.stringify(transitionData)
        });
        return readApiResponse(response, 'transition the document');
    },

    // Signature Management
    async getSignature(userId) {
        const response = await fetch(`${API_BASE_URL}/signatures/${userId}`, {
            headers: { 'x-user-id': String(userId) }
        });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Failed to load saved signature (${response.status})`);
        return response.json();
    },

    async saveSignature(sigData) {
        const response = await fetch(`${API_BASE_URL}/signatures`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': String(sigData.user_id),
            },
            body: JSON.stringify(sigData)
        });
        return readApiResponse(response, 'save the signature');
    },

    // Get Analytics Summary
    async getAnalytics(filters = {}) {
        if (USE_MOCK) return Promise.resolve(MOCK_ANALYTICS);
        const userId = localStorage.getItem('sim_user_id') || '4';
        const query = new URLSearchParams();
        if (filters.user_id) query.set('user_id', filters.user_id);
        if (filters.from) query.set('from', filters.from);
        if (filters.to) query.set('to', filters.to);
        if (filters.action && filters.action !== 'ALL') query.set('action', filters.action);
        if (filters.q?.trim()) query.set('q', filters.q.trim());
        const queryString = query.toString();
        const suffix = queryString ? `?${queryString}` : '';
        const response = await fetch(`${API_BASE_URL}/analytics/aging${suffix}`, {
            headers: { 'x-user-id': userId }
        });
        return readApiResponse(response, 'load document aging analytics');
    },

    // Get Bottlenecks
    async getBottlenecks(filters = {}) {
        if (USE_MOCK) return Promise.resolve(MOCK_BOTTLENECKS);
        const userId = localStorage.getItem('sim_user_id') || '4';
        const query = new URLSearchParams();
        if (filters.user_id) query.set('user_id', filters.user_id);
        if (filters.from) query.set('from', filters.from);
        if (filters.to) query.set('to', filters.to);
        if (filters.action && filters.action !== 'ALL') query.set('action', filters.action);
        if (filters.q?.trim()) query.set('q', filters.q.trim());
        const queryString = query.toString();
        const suffix = queryString ? `?${queryString}` : '';
        const response = await fetch(`${API_BASE_URL}/analytics/bottlenecks${suffix}`, {
            headers: { 'x-user-id': userId }
        });
        return readApiResponse(response, 'load workflow bottleneck analytics');
    },

    // Get reviewers/approvers for document creation (DOC_CREATE permission)
    async getSigners() {
        const userId = localStorage.getItem('sim_user_id') || '1';
        const response = await fetch(`${API_BASE_URL}/users/signers`, {
            cache: 'no-store',
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) return [];
        const signers = await response.json();
        if (!Array.isArray(signers)) return [];

        const mergedByUser = new Map();
        signers.forEach((signer) => {
            const userIdKey = String(signer.user_id);
            const existing = mergedByUser.get(userIdKey);
            const roleNames = [
                ...(Array.isArray(existing?.roles) ? existing.roles : []),
                ...(Array.isArray(signer.roles) ? signer.roles : []),
                existing?.role,
                signer.role,
                existing?.role_name,
                signer.role_name,
            ].filter(Boolean);

            mergedByUser.set(userIdKey, {
                ...(existing || {}),
                ...signer,
                roles: [...new Set(roleNames)],
            });
        });
        return [...mergedByUser.values()];
    },

    async publishLocalDraft(id, currentSigners = null, authorSignature = null) {
        const draft = await draftService.get(id);
        if (!draft?.is_local_draft) throw new Error('Local draft could not be found.');

        const {
            notification_payload: legacyNotification,
            cc: legacyCc,
            email_subject: legacySubject,
            email_message: legacyMessage,
            ...createPayload
        } = draft.createPayload || {};
        const authorId = String(draft.createPayload?.author_id || draft.author_id || '');
        const authorSignRequired = draft.createPayload?.author_sign_required === true ||
            String(draft.createPayload?.author_sign_required || '').toLowerCase() === 'true';
        const placementKey = (signer) => {
            const role = String(signer.assignment || signer.role_name || signer.role || '').toLowerCase();
            const kind = role.startsWith('approv') ? 'approver'
                : role.startsWith('author') || role.startsWith('sign') ? 'author' : 'reviewer';
            return `${kind}-${signer.user_id}`;
        };
        // A signer card can omit coordinates. Keep the saved draft placements
        // when publishing from the draft confirmation or notification form.
        const sourceSigners = currentSigners?.length && currentSigners.every((signer) => signer.x_pos != null)
            ? currentSigners : (draft.signers || []);
        const placedSigners = sourceSigners.map((signer) => {
            const placement = draft.placements?.[placementKey(signer)];
            if (!placement) return signer;
            return {
                ...signer,
                x_pos: placement.xPct,
                y_pos: placement.yPct,
                page_number: placement.pageNumber || 1,
                box_width_px: placement.widthPx || SIGNATURE_BOX_WIDTH_PX,
                box_height_px: placement.heightPx || SIGNATURE_BOX_HEIGHT_PX,
            };
        });
        const authorSigner = placedSigners.find(
            (signer) => String(signer.user_id) === authorId &&
                (String(signer.role_name || signer.role || '').toLowerCase().includes('author') ||
                    String(signer.role_name || signer.role || '').toLowerCase().includes('sign'))
        );

        const preparedDraftSigners = placedSigners.map((signer) => {
            if (!authorSignRequired ||
                String(signer.user_id) !== authorId ||
                !(String(signer.role_name || signer.role || '').toLowerCase().includes('author') ||
                    String(signer.role_name || signer.role || '').toLowerCase().includes('sign'))) {
                return signer;
            }
            if (!authorSignature) {
                return { ...signer, status: 'PENDING', signature_data: null, signed_at: null };
            }
            return {
                ...signer,
                status: 'SIGNED',
                signature_data: authorSignature,
                signed_at: new Date().toISOString(),
            };
        });

        createPayload.signers = preparedDraftSigners;
        if (authorSignRequired && authorSigner) {
            createPayload.author_sign_required = true;
        }
        const notification = draft.notification || legacyNotification || {
            to: [],
            cc: legacyCc || [],
            subject: legacySubject || `Signature requested: ${draft.title}`,
            message: legacyMessage || `Please review and approve the document: ${draft.title}`,
        };
        const normalizedNotification = {
            to: (Array.isArray(notification.to) ? notification.to : [])
                .map((email) => String(email).trim())
                .filter(Boolean),
            cc: (Array.isArray(notification.cc) ? notification.cc : [])
                .map((email) => String(email).trim())
                .filter(Boolean),
            subject: String(notification.subject || `Signature requested: ${draft.title}`).trim(),
            message: String(notification.message || `Please review and approve the document: ${draft.title}`).trim(),
        };
        const shouldNotify = normalizedNotification.to.length > 0 &&
            normalizedNotification.subject.length > 0 &&
            normalizedNotification.message.length > 0;

        let result = draft.published_doc_id ? { doc_id: draft.published_doc_id } : null;
        if (!result) {
            result = await this.createDocument(createPayload);
            if (!result.doc_id) throw new Error(result.error || 'Failed to create the document.');
            await draftService.save({ ...draft, published_doc_id: result.doc_id });
        }

        const created = await this.getDocumentById(result.doc_id);
        const createdSigners = Array.isArray(created?.signers) ? created.signers : [];
        if (createdSigners.length > 0 || preparedDraftSigners.length > 0) {
            const getPlacementKey = (signer) => {
                const role = String(signer.role_name || signer.role || '').toLowerCase();
                const roleKey = role.startsWith('approv')
                    ? 'approver'
                    : role.startsWith('author') || role.startsWith('sign')
                        ? 'author'
                        : 'reviewer';
                return `${roleKey}-${signer.user_id}`;
            };
            const placementsByKey = new Map(preparedDraftSigners.map((signer) => {
                const key = getPlacementKey(signer);
                return [key, {
                    xPct: signer.x_pos,
                    yPct: signer.y_pos,
                    pageNumber: signer.page_number || 1,
                    widthPx: signer.box_width_px || SIGNATURE_BOX_WIDTH_PX,
                    heightPx: signer.box_height_px || SIGNATURE_BOX_HEIGHT_PX,
                }];
            }));
            const positioned = preparedDraftSigners.map((signer) => {
                const key = getPlacementKey(signer);
                const placement = placementsByKey.get(key) || draft.placements?.[key];
                const preparedSigner = placementsByKey.has(key)
                    ? preparedDraftSigners.find((item) => getPlacementKey(item) === key)
                    : null;
                const serverSigner = createdSigners.find((item) => String(item.user_id) === String(signer.user_id));
                const merged = { ...serverSigner, ...signer, ...preparedSigner };
                return placement
                    ? {
                        ...merged,
                        x_pos: placement.xPct,
                        y_pos: placement.yPct,
                        page_number: placement.pageNumber || 1,
                        box_width_px: placement.widthPx || SIGNATURE_BOX_WIDTH_PX,
                        box_height_px: placement.heightPx || SIGNATURE_BOX_HEIGHT_PX,
                    }
                    : merged;
            });
            await this.saveSignerPositions(result.doc_id, positioned);
        }

        const transition = await this.transitionDocument(result.doc_id, {
            action: 'APPROVE',
            performer_id: draft.createPayload.author_id,
            notes: '',
            metadata: authorSignRequired && authorSignature
                ? { signature_image: authorSignature }
                : {},
            ...(shouldNotify ? { notification: normalizedNotification } : {}),
        });
        if (transition?.success === false) {
            throw new Error(transition.error || 'The document was created but could not be published.');
        }

        if (authorSignRequired && authorSignature) {
            const published = await this.getDocumentById(result.doc_id);
            const publishedSigners = Array.isArray(published?.signers) ? published.signers : [];
            const signedAuthorIndex = preparedDraftSigners.findIndex(
                (signer) => String(signer.user_id) === authorId &&
                    (String(signer.role_name || signer.role || '').toLowerCase().includes('author') ||
                        String(signer.role_name || signer.role || '').toLowerCase().includes('sign'))
            );
            if (signedAuthorIndex >= 0) {
                const mergedPublishedSigners = preparedDraftSigners.map((signer) => {
                    const serverSigner = publishedSigners.find((item) => String(item.user_id) === String(signer.user_id));
                    return { ...serverSigner, ...signer };
                });
                await this.saveSignerPositions(result.doc_id, mergedPublishedSigners);
            }
        }
        if (draft.file) {
            await draftService.delete(id);
            await draftService.save({
                ...draft,
                doc_id: result.doc_id,
                is_local_draft: false,
                is_local_source_cache: true,
                published_doc_id: result.doc_id,
                signers: preparedDraftSigners,
                status: 'PENDING_REVIEW',
                current_stage_id: 2,
            });
        } else {
            await draftService.delete(id);
            await draftService.save({
                ...draft,
                doc_id: result.doc_id,
                is_local_draft: false,
                is_local_source_cache: true,
                published_doc_id: result.doc_id,
                signers: preparedDraftSigners,
                status: 'PENDING_REVIEW',
                current_stage_id: 2,
            });
        }
        return { ...result, notificationRequested: shouldNotify };
    },

    // Admin Methods
    async getUsers() {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users`, {
            headers: { 'x-user-id': userId }
        });
        if (!response.ok) {
            throw new Error(`Failed to load users (${response.status})`);
        }
        return response.json();
    },


    async createUser(userData) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify(userData),
        });
        if (!response.ok) {
            let message = `Failed to create user (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    },

    async updateUser(id, userData) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify(userData),
        });
        if (!response.ok) {
            let message = `Failed to update user (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    },

    async updateUserRoles(id, roleIds) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}/roles`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify({ role_ids: roleIds }),
        });
        const result = await response.json().catch(() => null);
if (!response.ok) {
    throw new Error(result?.error || `Failed to update user roles (${response.status})`);
}
return result;
    },

    async deleteUser(id) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/users/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            headers: { 'x-user-id': userId },
        });
        if (!response.ok) {
            let message = `Failed to delete user (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }

    },

    async getDepartments() {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/departments`, {
            headers: { 'x-user-id': userId }
        });
        return response.json();
    },

    async getRoles() {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/roles`, {
            headers: { 'x-user-id': userId }
        });
        return response.json();
    },

    async createRole(roleData) {
        const userId = localStorage.getItem('sim_user_id') || '4';
        const response = await fetch(`${API_BASE_URL}/admin/roles`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-user-id': userId,
            },
            body: JSON.stringify(roleData),
        });
        if (!response.ok) {
            let message = `Failed to create role (${response.status})`;
            try {
                const result = await response.json();
                if (result.error) message = result.error;
            } catch {
                // Keep the HTTP status message when the server does not return JSON.
            }
            throw new Error(message);
        }
    }
};
