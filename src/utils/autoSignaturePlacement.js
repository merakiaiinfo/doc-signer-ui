import { renderPdfPages } from './pdfPage';
import { renderDocxPages } from './docxPage';
import { isPdfFile, isDocxFile } from './documentFormats';
import { SIGNATURE_BOX_HEIGHT_PX, SIGNATURE_BOX_WIDTH_PX } from './signerColors';

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const centerY = (run) => run.y + run.height / 2;
const normalizeEmail = (value) => String(value || '').toLowerCase().replace(/[\s\u200b-\u200d\ufeff]/g, '');

// Match across adjacent text fragments, which PDF and OCR engines may split.
function findLocations(runs, needle) {
    const target = normalizeEmail(needle);
    if (!target) return [];
    const lines = [];
    for (const run of [...runs].filter((r) => r.text && r.width > 0 && r.height > 0)
        .sort((a, b) => centerY(a) - centerY(b) || a.x - b.x)) {
        const line = lines.find((entry) => Math.abs(entry.y - centerY(run)) < Math.max(entry.height, run.height) * 0.55);
        if (line) line.runs.push(run);
        else lines.push({ y: centerY(run), height: run.height, runs: [run] });
    }
    const found = [];
    for (const line of lines) {
        const chars = [];
        for (const run of line.runs.sort((a, b) => a.x - b.x)) {
            const text = run.text.toLowerCase();
            for (let i = 0; i < text.length; i++) {
                if (/[\s\u200b-\u200d\ufeff]/.test(text[i])) continue;
                chars.push({ char: text[i], x: run.x + run.width * i / text.length,
                    right: run.x + run.width * (i + 1) / text.length, y: run.y, bottom: run.y + run.height });
            }
        }
        const joined = chars.map((c) => c.char).join('');
        let index = joined.indexOf(target);
        while (index !== -1) {
            const part = chars.slice(index, index + target.length);
            found.push({ x: Math.min(...part.map((c) => c.x)), right: Math.max(...part.map((c) => c.right)),
                y: Math.min(...part.map((c) => c.y)), bottom: Math.max(...part.map((c) => c.bottom)) });
            index = joined.indexOf(target, index + target.length);
        }
    }
    return found;
}

export function suggestSignaturePlacements(pages, signers, existing) {
    const placements = {};
    const occupied = Object.values(existing).map((p) => ({ ...p }));
    for (const signer of signers) {
        if (existing[signer.key] || !signer.email?.trim()) continue;
        let candidate = null;
        for (let i = 0; i < pages.length; i++) {
            const page = pages[i];
            const match = findLocations(page.textRuns || [], signer.email)[0];
            if (!match) continue;
            const labels = findLocations(page.textRuns || [], 'sign here');
            const label = labels.filter((l) => l.x >= match.right - 0.02 &&
                Math.abs((l.y + l.bottom - match.y - match.bottom) / 2) < 0.055)
                .sort((a, b) => a.x - b.x)[0];
            // Email addresses can also occur on a cover page. Prefer the row
            // containing a signature label whenever one exists.
            if (!candidate || label) candidate = { page, match, label, i };
            if (label) break;
        }
        if (candidate) {
            const { page, match, label, i } = candidate;
            const w = SIGNATURE_BOX_WIDTH_PX / page.pageSize.width;
            const h = SIGNATURE_BOX_HEIGHT_PX / page.pageSize.height;
            // Prefer the signature column on the same row. Otherwise place below the email.
            const x = clamp(label ? (label.x + label.right) / 2 : (match.x + match.right) / 2, w / 2 + 0.01, 1 - w / 2 - 0.01);
            const y = clamp((label || match).bottom + h / 2 + 0.008, h / 2 + 0.015, 1 - h / 2 - 0.015);
            const box = { xPct: Math.round(x * 10000) / 100, yPct: Math.round(y * 10000) / 100,
                pageNumber: i + 1,
                widthPx: SIGNATURE_BOX_WIDTH_PX,
                heightPx: SIGNATURE_BOX_HEIGHT_PX };
            const overlaps = occupied.some((p) => (p.pageNumber || 1) === i + 1 &&
                Math.abs(p.xPct / 100 - x) < ((p.widthPx || SIGNATURE_BOX_WIDTH_PX) / page.pageSize.width + w) / 2 &&
                Math.abs(p.yPct / 100 - y) < ((p.heightPx || SIGNATURE_BOX_HEIGHT_PX) / page.pageSize.height + h) / 2);
            if (!overlaps) {
                placements[signer.key] = box;
                occupied.push(box);
            }
        }
    }
    return placements;
}

const ocrCache = new WeakMap();
let workerPromise;
let workerIdleTimer;
let recognitionQueue = Promise.resolve();

async function getRecognitionWorker() {
    clearTimeout(workerIdleTimer);
    if (!workerPromise) workerPromise = createRecognitionWorker().catch((error) => {
        workerPromise = null;
        throw error;
    });
    return workerPromise;
}

function releaseWorkerWhenIdle() {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = setTimeout(() => {
        const pending = workerPromise;
        workerPromise = null;
        pending?.then((worker) => worker.terminate()).catch(() => {});
    }, 60000);
}

async function createRecognitionWorker() {
    const [{ createWorker }, { default: workerPath }, { default: corePath }] = await Promise.all([
        import('tesseract.js'),
        import('tesseract.js/dist/worker.min.js?url'),
        import('tesseract.js-core/tesseract-core-lstm.wasm.js?url'),
    ]);
    const absolute = (path) => new URL(path, window.location.href).href;
    const worker = await createWorker('eng', 1, {
        workerPath: absolute(workerPath), corePath: absolute(corePath),
        langPath: absolute(`${import.meta.env.BASE_URL}ocr`), workerBlobURL: false,
    });
    // Sparse text mode also detects individual cells in signature tables.
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    return worker;
}

function matchSignatures(pages, signers, existing) {
    let found = suggestSignaturePlacements(pages, signers, existing);
    const inferred = [];
    const unresolved = signers.filter((s) => !existing[s.key] && !found[s.key]);
    for (const signer of unresolved) {
        const email = normalizeEmail(signer.email);
        const [local, domain] = email.split('@');
        const first = String(signer.full_name || '').toLowerCase().trim().split(/\s+/)[0];
        // Some documents use first-name addresses while accounts use full names.
        // Only suggest this alias when the account domain agrees and the name
        // is unique among the selected signers. The author reviews the box.
        if (!local || !domain || !/^[a-z0-9]+$/.test(first) ||
            !(local === first || local.startsWith(`${first}.`) || local.startsWith(`${first}_`) || local.startsWith(`${first}-`)) ||
            signers.filter((s) => String(s.full_name || '').toLowerCase().trim().split(/\s+/)[0] === first).length !== 1) continue;
        const alias = `${first}@${domain}`;
        if (alias === email || signers.some((s) => s.key !== signer.key && normalizeEmail(s.email) === alias)) continue;
        const suggestion = suggestSignaturePlacements(pages, [{ ...signer, email: alias }], { ...existing, ...found });
        if (suggestion[signer.key]) {
            found = { ...found, ...suggestion };
            inferred.push({ name: signer.full_name, email: alias });
        }
    }
    return { found, inferred, unmatched: signers.filter((s) => !existing[s.key] && !found[s.key])
        .map((s) => ({ name: s.full_name, email: s.email || '' })) };
}

// Start loading the local OCR engine while the author selects signers.
export async function prepareSignatureRecognition(file) {
    if (!isPdfFile(file)) return;
    const { pages } = await renderPdfPages(file);
    if (pages.some((page) => !page.textRuns.length)) {
        await getRecognitionWorker();
        releaseWorkerWhenIdle();
    }
}

export async function autoPlaceSignatures(file, signers, existing, onProgress = () => {}, onDetails = () => {}, onSuggestions = () => {}) {
    if (!isPdfFile(file) && !isDocxFile(file)) throw new Error('Automatic placement supports PDF and DOCX previews.');
    onProgress('Finding signer emails…');
    const { pages } = await (isPdfFile(file) ? renderPdfPages(file) : renderDocxPages(file));
    const workingPages = [...pages];
    onSuggestions(matchSignatures(workingPages, signers, existing).found);
    if (isPdfFile(file)) {
        let cache = ocrCache.get(file);
        if (!cache) { cache = new Map(); ocrCache.set(file, cache); }
        for (const [index, page] of cache) workingPages[index] = page;
        // Signature registers are often near the end. Stop as soon as all
        // selected signers have a match, and reuse previously recognized pages.
        const scan = async () => {
            const order = pages.map((_, index) => index).reverse()
                .sort((a, b) => Number(Boolean(pages[a].textRuns.length)) - Number(Boolean(pages[b].textRuns.length)));
            for (const index of order) {
                const result = matchSignatures(workingPages, signers, existing);
                if (!result.unmatched.length) break;
                if (cache.has(index)) continue;
                const worker = await getRecognitionWorker();
                onProgress(`Reading page ${index + 1} of ${pages.length}…`);
                const { data } = await worker.recognize(pages[index].canvas, {}, { blocks: true });
                const words = (data.blocks || []).flatMap((block) => block.paragraphs || [])
                    .flatMap((paragraph) => paragraph.lines || []).flatMap((line) => line.words || []);
                const { width, height } = pages[index].canvas;
                workingPages[index] = { ...pages[index], textRuns: words.map(({ text, bbox }) => ({ text,
                    x: bbox.x0 / width, y: bbox.y0 / height, width: (bbox.x1 - bbox.x0) / width,
                    height: (bbox.y1 - bbox.y0) / height })) };
                cache.set(index, workingPages[index]);
                onSuggestions(matchSignatures(workingPages, signers, existing).found);
            }
        };
        if (matchSignatures(workingPages, signers, existing).unmatched.some((s) => normalizeEmail(s.email))) {
            const job = recognitionQueue.then(scan);
            recognitionQueue = job.catch(() => {});
            try { await job; } finally { releaseWorkerWhenIdle(); }
        }
    }
    const result = matchSignatures(workingPages, signers, existing);
    onDetails({ inferred: result.inferred, unmatched: result.unmatched });
    return result.found;
}

