export const SUPPORTED_DOCUMENT_EXTENSIONS = ['.pdf', '.doc', '.docx', '.txt'];

export const DOCUMENT_FILE_ACCEPT = SUPPORTED_DOCUMENT_EXTENSIONS.join(',');

export const MAX_DOCUMENT_SIZE_BYTES = 25 * 1024 * 1024;

export function getDocumentExtension(fileName = '') {
    const match = String(fileName).toLowerCase().match(/(\.[^.]+)$/);
    return match?.[1] || '';
}

export function isSupportedDocumentFile(file) {
    if (!file) return false;
    const extension = getDocumentExtension(file.name);
    return SUPPORTED_DOCUMENT_EXTENSIONS.includes(extension);
}

export function isDocxFile(file) {
    return getDocumentExtension(file?.name) === '.docx';
}

export function isPdfFile(file) {
    return getDocumentExtension(file?.name) === '.pdf' ||
        String(file?.type || '').includes('pdf');
}

