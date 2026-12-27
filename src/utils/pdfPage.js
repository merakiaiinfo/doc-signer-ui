let rendererPromise = null;
const documentCache = new WeakMap();

const loadRenderer = async () => {
    if (!rendererPromise) {
        rendererPromise = Promise.all([
            import('pdfjs-dist'),
            import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ]);
    }
    const [pdfjs, workerModule] = await rendererPromise;
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    return pdfjs;
};

export async function renderPdfPages(file) {
    if (!(file instanceof Blob)) throw new Error('No PDF file supplied.');
    const cached = documentCache.get(file);
    if (cached) return cached;

    // Preview and placement may start together. Share the in-flight render.
    const rendering = renderPages(file);
    documentCache.set(file, rendering);
    try {
        return await rendering;
    } catch (error) {
        documentCache.delete(file);
        throw error;
    }
}

async function renderPages(file) {
    const pdfjs = await loadRenderer();
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data }).promise;
    const pages = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.5 });
        const textContent = await page.getTextContent();
        const textRuns = textContent.items.filter((item) => typeof item.str === 'string' && item.str.trim()).map((item) => {
            const [a, b, c, d, x, y] = item.transform;
            const pointX = viewport.transform[0] * x + viewport.transform[2] * y + viewport.transform[4];
            const pointY = viewport.transform[1] * x + viewport.transform[3] * y + viewport.transform[5];
            const height = Math.hypot(c, d) * viewport.scale;
            return { text: item.str, x: pointX / viewport.width, y: (pointY - height) / viewport.height,
                width: item.width * viewport.scale / viewport.width, height: height / viewport.height };
        });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { alpha: false });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        await page.render({
            canvasContext: context,
            viewport,
            background: 'rgba(255,255,255,1)',
        }).promise;

        pages.push({
            canvas,
            imageUrl: canvas.toDataURL('image/png'),
            pageSize: { width: viewport.width, height: viewport.height },
            textRuns,
        });
    }

    return { pages, pageCount: pages.length };
}
