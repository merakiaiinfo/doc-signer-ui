// Renders a .docx file in the browser and extracts every page as detached DOM.
// docx-preview is loaded lazily so the initial bundle stays small.

let rendererPromise = null;

// Avoid re-parsing the same document when moving between placement, preview,
// and review screens.
const documentCache = new WeakMap();

const loadRenderer = () => {
    if (!rendererPromise) {
        rendererPromise = import('docx-preview');
    }
    return rendererPromise;
};

const cloneResult = (result) => ({
    ...result,
    pages: result.pages.map((page) => ({
        ...page,
        pageNode: page.pageNode.cloneNode(true),
    })),
});

/**
 * Parse a Word document and return all rendered pages plus the CSS needed to style them.
 *
 * @param {Blob} file .docx file chosen by the user
 * @returns {Promise<{ pages: Array<{ pageNode: Node, pageSize: { width: number, height: number } }>, css: string, pageCount: number }>}
 */
export async function renderDocxPages(file) {
    if (!(file instanceof Blob)) {
        throw new Error('No .docx file supplied.');
    }

    const cached = documentCache.get(file);
    if (cached) {
        return cloneResult(cached);
    }

    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText =
        'position:fixed;left:-10000px;top:0;width:1200px;visibility:hidden;pointer-events:none;';
    document.body.appendChild(host);

    try {
        const { renderAsync } = await loadRenderer();
        const data = await file.arrayBuffer();

        await renderAsync(data, host, host, {
            className: 'docx',
            inWrapper: true,
            breakPages: true,
            ignoreWidth: false,
            ignoreHeight: false,
            ignoreFonts: false,
            renderHeaders: true,
            renderFooters: true,
            renderFootnotes: true,
            renderEndnotes: true,
            renderChanges: true,
            ignoreLastRenderedPageBreak: false,
            useBase64URL: true,
        });

        const sections = Array.from(host.querySelectorAll('section.docx'));
        if (!sections.length) {
            throw new Error('No renderable pages found in this document.');
        }

        const css = Array.from(host.querySelectorAll('style'))
            .map((node) => node.textContent || '')
            .join('\n');

        const pages = sections.map((section) => {
            const width = Math.round(section.offsetWidth);
            const height = Math.round(section.offsetHeight);

            if (!width || !height) {
                throw new Error('Could not measure a rendered page.');
            }

            const bounds = section.getBoundingClientRect();
            const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
            const textRuns = [];
            let node;
            while ((node = walker.nextNode())) {
                for (const match of node.textContent.matchAll(/\S+/g)) {
                    const range = document.createRange();
                    range.setStart(node, match.index);
                    range.setEnd(node, match.index + match[0].length);
                    const rect = range.getBoundingClientRect();
                    if (rect.width && rect.height) textRuns.push({
                        text: match[0], x: (rect.left - bounds.left) / width,
                        y: (rect.top - bounds.top) / height, width: rect.width / width, height: rect.height / height,
                    });
                }
            }

            return {
                pageNode: section.cloneNode(true),
                pageSize: { width, height },
                textRuns,
            };
        });

        const result = { pages, css, pageCount: pages.length };
        documentCache.set(file, result);

        return cloneResult(result);
    } finally {
        host.remove();
    }
}
