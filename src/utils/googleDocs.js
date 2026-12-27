export function getGoogleDocsPreviewUrl(value = '') {
    const url = String(value).trim();
    return url.replace(/\/edit(?:[?#].*)?$/, '/preview');
}

export function isGoogleDocsPreviewUrl(value = '') {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' &&
            url.hostname === 'docs.google.com' &&
            /^\/document\/(?:u\/\d+\/)?d\/[^/]+\/preview\/?$/.test(url.pathname);
    } catch {
        return false;
    }
}
