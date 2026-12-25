const COMPLETED_SIGNER_STATUSES = new Set(['SIGNED', 'APPROVED', 'COMPLETED', 'DONE']);
const PUBLISH_ACTIONS = new Set(['APPROVE', 'APPROVED', 'PUBLISH', 'PUBLISHED', 'RESUBMIT', 'RESUBMITTED']);
const VIEW_ACTIONS = new Set(['VIEW', 'VIEWED', 'OPEN', 'OPENED']);

const normalizeName = (value) =>
    String(value || '')
        .trim()
        .replace(/\s*\(you\)\s*$/i, '')
        .toLowerCase()
        .replace(/\s+/g, ' ');

const getPerformerId = (log) =>
    log?.performer_id ?? log?.user_id ?? log?.performer_user_id ?? log?.by;

const getLogAction = (log) =>
    String(log?.action_taken || log?.action || '').toUpperCase();

const getLogTimestamp = (log) => {
    const value = log?.created_at || log?.timestamp;
    if (!value) return NaN;
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : NaN;
};

const getLogNumericId = (log) => {
    const value = Number(log?.audit_id ?? log?.log_id ?? log?.id);
    return Number.isFinite(value) ? value : NaN;
};

const isInitialDraftLog = (log) => {
    const action = getLogAction(log);
    const comments = String(log?.comments || '').toLowerCase();
    return action === 'SUBMITTED' ||
        comments.includes('initial document creation') ||
        comments.includes('initial draft');
};

const formatRoleLabel = (role) =>
    String(role || '')
        .trim()
        .toLowerCase()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());

export const findAuthorSigner = (documentDetails) => {
    const signers = Array.isArray(documentDetails?.signers) ? documentDetails.signers : [];
    const authorId = documentDetails?.author_id;
    return signers.find((signer) => {
        const role = String(signer?.role_name || signer?.role || '').toLowerCase();
        const matchesAuthorId = authorId != null && String(signer?.user_id) === String(authorId);
        return role.includes('author') || (matchesAuthorId && role.includes('sign'));
    }) || null;
};

export const hasAuthorSignedToPublish = (documentDetails, authorSigner = findAuthorSigner(documentDetails)) => {
    if (authorSigner) {
        const status = String(authorSigner.status || '').toUpperCase();
        if (
            COMPLETED_SIGNER_STATUSES.has(status) ||
            Boolean(authorSigner.signature_data || authorSigner.signature_image || authorSigner.signed_at)
        ) {
            return true;
        }
    }

    const rawLogs = Array.isArray(documentDetails?.audit_log) ? documentDetails.audit_log : [];
    return rawLogs.some((log) => {
        if (isInitialDraftLog(log)) return false;
        const action = getLogAction(log);
        const fromStage = Number(log?.from_stage);
        const toStage = Number(log?.to_stage);
        const isStageOnePublish = fromStage === 1 && toStage === 2 && PUBLISH_ACTIONS.has(action);
        const hasSignatureMetadata = Boolean(
            log?.metadata?.signature_image || log?.metadata?.signature_data
        );
        return isStageOnePublish && hasSignatureMetadata;
    });
};

const isLogByAuthor = (log, documentDetails, authorSigner) => {
    const performerId = getPerformerId(log);
    const authorId = documentDetails?.author_id;
    if (performerId != null) {
        if (authorId != null && String(performerId) === String(authorId)) return true;
        if (authorSigner?.user_id != null && String(performerId) === String(authorSigner.user_id)) return true;
        return false;
    }

    const performerName = normalizeName(log?.performer_name);
    if (!performerName) return false;

    const authorName = normalizeName(documentDetails?.author_name);
    if (authorName && performerName === authorName) return true;

    const authorSignerName = normalizeName(authorSigner?.full_name || authorSigner?.name);
    return Boolean(authorSignerName && performerName === authorSignerName);
};

const pickEarliestEntry = (entries) => {
    if (!entries.length) return null;
    return entries.reduce((earliest, current) => {
        const earliestHasTime = Number.isFinite(earliest.time);
        const currentHasTime = Number.isFinite(current.time);
        if (currentHasTime && earliestHasTime) {
            if (current.time < earliest.time) return current;
            if (current.time > earliest.time) return earliest;
            const currentId = getLogNumericId(current.log);
            const earliestId = getLogNumericId(earliest.log);
            if (Number.isFinite(currentId) && Number.isFinite(earliestId) && currentId !== earliestId) {
                return currentId < earliestId ? current : earliest;
            }
            return earliest;
        }
        if (currentHasTime && !earliestHasTime) return current;
        return earliest;
    });
};

const findFirstAuthorPublishEntry = (rawLogs, documentDetails, authorSigner) => {
    const candidates = rawLogs
        .map((log, index) => ({ log, index, time: getLogTimestamp(log) }))
        .filter(({ log }) => !isInitialDraftLog(log));

    const stagePublishCandidates = candidates.filter(({ log }) => {
        const action = getLogAction(log);
        const fromStage = Number(log?.from_stage);
        const toStage = Number(log?.to_stage);
        return (fromStage === 1 && toStage === 2 && PUBLISH_ACTIONS.has(action)) ||
            action === 'PUBLISH' ||
            action === 'PUBLISHED';
    });
    if (stagePublishCandidates.length > 0) {
        return pickEarliestEntry(stagePublishCandidates);
    }

    const authorPublishFallback = candidates.filter(({ log }) => {
        const action = getLogAction(log);
        if (!PUBLISH_ACTIONS.has(action)) return false;
        const fromStage = log?.from_stage;
        const toStage = log?.to_stage;
        const isLaterStage = (fromStage != null && Number(fromStage) >= 2) ||
            (toStage != null && Number(toStage) >= 3);
        return !isLaterStage && isLogByAuthor(log, documentDetails, authorSigner);
    });
    return pickEarliestEntry(authorPublishFallback);
};

export const getLogsFromAuthorPublish = (documentDetails) => {
    const rawLogs = Array.isArray(documentDetails?.audit_log) ? documentDetails.audit_log : [];
    const authorSigner = findAuthorSigner(documentDetails);
    const firstPublish = findFirstAuthorPublishEntry(rawLogs, documentDetails, authorSigner);

    if (!firstPublish) {
        if (Number(documentDetails?.current_stage_id) >= 2) {
            const filtered = rawLogs.filter((log) => {
                if (isInitialDraftLog(log)) return false;
                const action = getLogAction(log);
                const toStage = Number(log?.to_stage);
                const fromStage = Number(log?.from_stage);
                const isDraftView = VIEW_ACTIONS.has(action) &&
                    (toStage === 1 || (log?.to_stage == null && fromStage === 1));
                return !isDraftView;
            });
            return filterFirstViewPerUser(filtered);
        }
        return [];
    }

    const firstPublishId = getLogNumericId(firstPublish.log);
    const filtered = rawLogs.filter((log) => {
        if (isInitialDraftLog(log)) return false;
        if (log === firstPublish.log) return true;

        const logTime = getLogTimestamp(log);
        if (Number.isFinite(logTime) && Number.isFinite(firstPublish.time)) {
            if (logTime > firstPublish.time) return true;
            if (logTime < firstPublish.time) return false;

            const logId = getLogNumericId(log);
            if (Number.isFinite(logId) && Number.isFinite(firstPublishId) && logId !== firstPublishId) {
                return logId > firstPublishId;
            }
            const action = getLogAction(log);
            const toStage = Number(log?.to_stage);
            return !VIEW_ACTIONS.has(action) || toStage >= 2;
        }

        const fromStage = Number(log?.from_stage);
        const toStage = Number(log?.to_stage);
        return fromStage >= 2 || toStage >= 2;
    });
    return filterFirstViewPerUser(filtered);
};

const filterFirstViewPerUser = (logs) => {
    const viewLogsByUser = new Map();
    const nonViewLogs = [];

    logs.forEach((log) => {
        const action = getLogAction(log);
        if (VIEW_ACTIONS.has(action)) {
            const performerId = getPerformerId(log);
            const performerName = normalizeName(log?.performer_name);
            const userKey = performerId != null ? `id:${performerId}` : `name:${performerName}`;

            if (!viewLogsByUser.has(userKey)) {
                viewLogsByUser.set(userKey, []);
            }
            viewLogsByUser.get(userKey).push(log);
        } else {
            nonViewLogs.push(log);
        }
    });

    const firstViewLogs = [];
    viewLogsByUser.forEach((userViewLogs) => {
        const sorted = userViewLogs.sort((a, b) => {
            const timeA = getLogTimestamp(a);
            const timeB = getLogTimestamp(b);
            if (Number.isFinite(timeA) && Number.isFinite(timeB)) {
                return timeA - timeB;
            }
            const idA = getLogNumericId(a);
            const idB = getLogNumericId(b);
            if (Number.isFinite(idA) && Number.isFinite(idB)) {
                return idA - idB;
            }
            return 0;
        });
        if (sorted.length > 0) {
            firstViewLogs.push(sorted[0]);
        }
    });

    return [...nonViewLogs, ...firstViewLogs].sort((a, b) => {
        const timeA = getLogTimestamp(a);
        const timeB = getLogTimestamp(b);
        if (Number.isFinite(timeA) && Number.isFinite(timeB)) {
            return timeB - timeA;
        }
        const idA = getLogNumericId(a);
        const idB = getLogNumericId(b);
        if (Number.isFinite(idA) && Number.isFinite(idB)) {
            return idB - idA;
        }
        return 0;
    });
};

export const formatAuditRole = (log, documentDetails, options = {}) => {
    const {
        authorSigner = findAuthorSigner(documentDetails),
        authorSigned = hasAuthorSignedToPublish(documentDetails, authorSigner),
        fallback = '',
    } = options;
    const authorLabel = authorSigned ? 'Author + Signer' : 'Author';
    const explicitRole = log?.role_name || log?.performer_role || log?.role;
    const fromStage = log?.from_stage != null ? Number(log.from_stage) : NaN;
    const toStage = log?.to_stage != null ? Number(log.to_stage) : NaN;

    if (explicitRole) {
        const lowerRole = String(explicitRole).toLowerCase();
        if (lowerRole.includes('author')) {
            if (lowerRole.includes('signer') || authorSigned) {
                return 'Author + Signer';
            }
            return 'Author';
        }
        return formatRoleLabel(explicitRole);
    }

    if (fromStage === 1 && toStage === 2) {
        return authorLabel;
    }
    if (fromStage === 2 && (toStage === 3 || toStage === 1)) {
        return 'Reviewer';
    }
    if (fromStage === 3 && (toStage === 4 || toStage === 1)) {
        return 'Approver';
    }

    const signers = Array.isArray(documentDetails?.signers) ? documentDetails.signers : [];
    const performerId = getPerformerId(log);
    const performerName = normalizeName(log?.performer_name);
    const matchingSigner = performerId != null
        ? signers.find((signer) => String(signer?.user_id) === String(performerId))
        : performerName
            ? signers.find((signer) =>
                normalizeName(signer?.full_name || signer?.name) === performerName
            )
            : null;
    const signerRole = matchingSigner?.role_name || matchingSigner?.role || '';
    if (signerRole) {
        if (String(signerRole).toLowerCase().includes('author')) {
            return authorLabel;
        }
        return formatRoleLabel(signerRole);
    }

    if (isLogByAuthor(log, documentDetails, authorSigner)) {
        return authorLabel;
    }

    if (fromStage === 1 && toStage === 1 && !VIEW_ACTIONS.has(getLogAction(log))) {
        return authorLabel;
    }

    return fallback;
};
