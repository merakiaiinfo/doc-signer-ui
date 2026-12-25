import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileX, Loader2 } from 'lucide-react';
import { cn } from './CommonUI';
import { useDocxPage } from '../utils/useDocxPage';
import { usePdfPage } from '../utils/usePdfPage';
import { isDocxFile, isPdfFile } from '../utils/documentFormats';
import { isGoogleDocsPreviewUrl } from '../utils/googleDocs';

const MAX_SCALE = 1.25;

const DocxPage = ({ page, pageNumber, pageCount, scale, renderOverlay }) => {
    const width = Math.round(page.pageSize.width * scale);
    const height = Math.round(page.pageSize.height * scale);

    // The rendered page is a detached DOM tree, so mount it through a callback ref.
    const attachDocxPage = useCallback(
        (node) => {
            if (node && page.pageNode) {
                node.replaceChildren(page.pageNode);
            }
        },
        [page.pageNode]
    );

    return (
        <div className="relative mx-auto" data-docx-review-page={pageNumber} style={{ width, height }}>
            <div
                className="absolute left-0 top-0 origin-top-left overflow-hidden rounded-[3px] bg-white shadow-[0_24px_60px_-24px_rgba(15,23,42,0.5)] ring-1 ring-slate-900/10"
                style={{
                    width: page.pageSize.width,
                    height: page.pageSize.height,
                    transform: `scale(${scale || 0.0001})`,
                }}
            >
                <div ref={attachDocxPage} className="h-full w-full overflow-hidden" />
            </div>

            <div className="absolute inset-0 z-10">
                {renderOverlay?.(pageNumber, page.pageSize)}
            </div>

            <span className="pointer-events-none absolute bottom-2 right-2 z-30 rounded bg-slate-900/60 px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider text-white shadow-sm">
                Page {pageNumber} of {pageCount}
            </span>
        </div>
    );
};

const PdfPage = ({ page, pageNumber, pageCount, scale, renderOverlay }) => {
    const width = Math.round(page.pageSize.width * scale);
    const height = Math.round(page.pageSize.height * scale);

    return (
        <div className="relative mx-auto" data-pdf-review-page={pageNumber} style={{ width, height }}>
            <div
                className="absolute left-0 top-0 origin-top-left overflow-hidden rounded-[3px] bg-white shadow-[0_24px_60px_-24px_rgba(15,23,42,0.5)] ring-1 ring-slate-900/10"
                style={{
                    width: page.pageSize.width,
                    height: page.pageSize.height,
                    transform: `scale(${scale || 0.0001})`,
                }}
            >
                <img
                    src={page.imageUrl}
                    alt={`PDF document page ${pageNumber}`}
                    draggable="false"
                    className="block h-full w-full object-fill"
                />
            </div>
            <div className="absolute inset-0 z-10">
                {renderOverlay?.(pageNumber, page.pageSize)}
            </div>
            <span className="pointer-events-none absolute bottom-2 right-2 z-30 rounded bg-slate-900/60 px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider text-white shadow-sm">
                Page {pageNumber} of {pageCount}
            </span>
        </div>
    );
};

/**
 * Every page of a stored document, rendered from the original .docx.
 * Overlays are mounted inside each real page rectangle, so percentage coordinates
 * saved by the intake wizard line up exactly with the document.
 */
const ReviewDocumentPage = ({
    file = null,
    sourceStatus = 'idle',
    sourceError = null,
    previewSrc = '',
    className = '',
    renderOverlay,
    documentTitle = 'Document',
    transactionReference = '',
    onTextSelection,
}) => {
    const docx = useDocxPage(sourceStatus === 'ready' && isDocxFile(file) ? file : null);
    const pdf = usePdfPage(sourceStatus === 'ready' && isPdfFile(file) ? file : null);
    const pagesSurfaceRef = useRef(null);
    const [surfaceWidth, setSurfaceWidth] = useState(0);
    const [previewState, setPreviewState] = useState('checking');

    const isPdf = isPdfFile(file);
    const hasGoogleDocsPreview = isGoogleDocsPreviewUrl(previewSrc);
    const renderedDocument = isPdf ? pdf : docx;
    const isReady = sourceStatus === 'ready' && renderedDocument.status === 'ready' && renderedDocument.pageCount > 0;
    const sourceMissing = sourceStatus === 'unavailable';
    const isFallback =
        sourceMissing ||
        sourceStatus === 'nonDocx' ||
        (sourceStatus === 'ready' && renderedDocument.status === 'error');

    useEffect(() => {
        const element = pagesSurfaceRef.current;
        if (!element) return undefined;

        const update = () => setSurfaceWidth(element.clientWidth);
        update();

        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [isReady, renderedDocument.pageCount]);

    // The archived-preview iframe must never render a raw error page, so probe
    // the preview URL first and only mount the iframe when it serves a displayable document.
    useEffect(() => {
        if (!isFallback) return undefined;
        if (!previewSrc) {
            setPreviewState('missing');
            return undefined;
        }
        // A blob URL was already fetched successfully by the caller.
        if (previewSrc.startsWith('blob:')) {
            setPreviewState('ready');
            return undefined;
        }
        if (hasGoogleDocsPreview) {
            setPreviewState('ready');
            return undefined;
        }
        let cancelled = false;
        setPreviewState('checking');
        fetch(previewSrc, { method: 'HEAD' })
            .then((response) => {
                if (cancelled) return;
                if (!response.ok) {
                    setPreviewState('missing');
                    return;
                }
                const type = (response.headers.get('content-type') || '').toLowerCase();
                const displayable =
                    type.includes('pdf') ||
                    type.startsWith('text/html') ||
                    type.startsWith('text/plain') ||
                    type.startsWith('image/');
                setPreviewState(displayable ? 'ready' : 'unsupported');
            })
            .catch(() => {
                if (!cancelled) setPreviewState('missing');
            });
        return () => {
            cancelled = true;
        };
    }, [hasGoogleDocsPreview, isFallback, previewSrc]);

    const fallbackBanner = {
        checking: sourceMissing
            ? 'Source file unavailable — checking for archived preview'
            : 'Checking archived preview',
        ready: hasGoogleDocsPreview
            ? 'Showing Google Docs preview'
            : sourceMissing
                ? 'Source file unavailable — showing archived preview'
                : 'Showing archived preview — source is not a .docx',
        missing: sourceMissing
            ? 'Source file unavailable — no archived preview on record'
            : 'Archived preview not available',
        unsupported: 'Archived preview is not in a displayable format',
    }[previewState];

    const pageScales = useMemo(() => {
        if (!isReady || !surfaceWidth) return [];
        return renderedDocument.pages.map((page) => Math.min(surfaceWidth / page.pageSize.width, MAX_SCALE));
    }, [isReady, surfaceWidth, renderedDocument.pages]);

    const statusChip = isReady
        ? {
            label: `Original ${isPdf ? 'PDF' : 'DOCX'} · ${renderedDocument.pageCount} ${renderedDocument.pageCount === 1 ? 'page' : 'pages'}`,
            className: 'bg-emerald/10 text-emerald border-emerald/20',
        }
        : isFallback
            ? { label: hasGoogleDocsPreview ? 'Google Docs preview' : 'Archived preview', className: 'bg-amber-50 text-amber-700 border-amber-200' }
            : { label: 'Preparing pages', className: 'bg-slate-100 text-slate-500 border-slate-200' };

    const handleTextSelection = (event) => {
        if (!onTextSelection) return;
        const selection = window.getSelection();
        const selectedText = selection?.toString().trim();
        if (!selectedText) return;

        const pageNode =
            event.target.closest('[data-docx-review-page], [data-pdf-review-page]');
        const pageNumber = pageNode
            ? Number(
                pageNode.dataset.docxReviewPage ||
                pageNode.dataset.pdfReviewPage
            )
            : 1;

        onTextSelection({
            text: selectedText,
            pageNumber: Number.isFinite(pageNumber) ? pageNumber : 1,
        });
    };

    return (
        <div
            className={cn('flex w-full max-w-4xl shrink-0 flex-col gap-3', className)}
            onMouseUp={handleTextSelection}
            onTouchEnd={handleTextSelection}
        >
            <div
                className="w-full border border-slate-300 bg-white px-10 py-8 shadow-[0_24px_60px_-24px_rgba(15,23,42,0.28)] md:px-14 md:py-10"
                data-theme-surface="document"
            >
                <header className="mb-5">
                    <div className="flex items-start justify-between gap-6">
                        <div className="font-serif text-[25px] font-black leading-none tracking-tight text-slate-900 md:text-[34px]">
                            <span className="text-[#1673bf]">DOCSIGNER</span>{' '}
                            <span>LOGISTICS</span>
                        </div>
                        <div className="shrink-0 text-right">
                            <div className="text-[8px] font-black uppercase tracking-[0.24em] text-[#7d9fbe] md:text-[10px]">
                                Transaction Reference
                            </div>
                            <div className="mt-1 text-[10px] font-black text-[#1673bf] md:text-xs">
                                {transactionReference}
                            </div>
                        </div>
                    </div>
                    <div className="mt-7 h-[5px] w-full bg-slate-800" />
                </header>

                <div className="mb-6 border-b border-slate-200 pb-3">
                    <h2 className="truncate font-serif text-xl font-black uppercase tracking-tight text-slate-900 md:text-2xl">
                        {documentTitle}
                    </h2>
                </div>

                <div className="mb-4 flex justify-end">
                    <span className={cn('rounded-full border px-2 py-0.5 text-[8px] font-black uppercase tracking-widest', statusChip.className)}>
                        {statusChip.label}
                    </span>
                </div>

                {isReady ? (
                    <div ref={pagesSurfaceRef} className="flex flex-col gap-5">
                        {renderedDocument.pages.map((page, index) =>
                            isPdf ? (
                                <PdfPage
                                    key={index}
                                    page={page}
                                    pageNumber={index + 1}
                                    pageCount={renderedDocument.pageCount}
                                    scale={pageScales[index] || 0}
                                    renderOverlay={renderOverlay}
                                />
                            ) : (
                                <DocxPage
                                    key={index}
                                    page={page}
                                    pageNumber={index + 1}
                                    pageCount={renderedDocument.pageCount}
                                    scale={pageScales[index] || 0}
                                    renderOverlay={renderOverlay}
                                />
                            )
                        )}
                    </div>
                ) : isFallback ? (
                    <div className="relative aspect-[8.5/11] w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50 shadow-xl">
                        {previewState === 'ready' && previewSrc ? (
                            <iframe
                                src={previewSrc}
                                className="absolute inset-0 h-full w-full border-0 bg-white"
                                title="Archived document preview"
                            />
                        ) : (
                            <div className="absolute inset-0 flex items-center justify-center p-6">
                                <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white/95 px-6 py-8 text-center shadow-lg">
                                    {previewState === 'checking' ? (
                                        <>
                                            <Loader2 size={26} className="mx-auto animate-spin text-primary" />
                                            <p className="mt-4 text-[10px] font-black uppercase tracking-widest text-slate-500">
                                                Checking for archived preview
                                            </p>
                                        </>
                                    ) : (
                                        <>
                                            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-500">
                                                <FileX size={22} />
                                            </div>
                                            <p className="mt-4 text-sm font-black text-slate-700">
                                                {previewState === 'unsupported'
                                                    ? 'Preview not displayable'
                                                    : sourceMissing
                                                        ? 'Source file unavailable'
                                                        : 'Archived preview unavailable'}
                                            </p>
                                            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                                                {previewState === 'unsupported'
                                                    ? 'The archived preview is not in a format that can be shown inline.'
                                                    : sourceMissing
                                                        ? `The original file could not be loaded${sourceError?.message ? ` (${sourceError.message})` : ''}. You can still place signature boxes on this outline.`
                                                        : 'No archived preview could be loaded. You can still place signature boxes on this outline.'}
                                            </p>
                                        </>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="absolute inset-0 z-10">
                            {renderOverlay?.(1, { width: 816, height: 1056 })}
                        </div>

                        <div className="pointer-events-none absolute left-3 top-3 z-30 flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/95 px-2 py-1 text-[9px] font-bold text-amber-700 shadow-sm">
                            <AlertTriangle size={11} className="shrink-0" />
                            {fallbackBanner}
                        </div>
                    </div>
                ) : (
                    <div className="relative aspect-[8.5/11] w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
                        <div className="absolute inset-0 p-10 sm:p-16" aria-hidden="true">
                            <div className="h-2 w-1/3 rounded-full bg-slate-100" />
                            <div className="mt-8 h-1.5 w-11/12 rounded-full bg-slate-100" />
                            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100" />
                            <div className="mt-2 h-1.5 w-10/12 rounded-full bg-slate-100" />
                            <div className="mt-8 grid grid-cols-2 gap-8">
                                <div className="space-y-2">
                                    <div className="h-1.5 w-full rounded-full bg-slate-100" />
                                    <div className="h-1.5 w-11/12 rounded-full bg-slate-100" />
                                    <div className="h-1.5 w-3/4 rounded-full bg-slate-100" />
                                </div>
                                <div className="space-y-2">
                                    <div className="h-1.5 w-full rounded-full bg-slate-100" />
                                    <div className="h-1.5 w-9/12 rounded-full bg-slate-100" />
                                    <div className="h-1.5 w-2/3 rounded-full bg-slate-100" />
                                </div>
                            </div>
                            <div className="mt-10 h-1.5 w-11/12 rounded-full bg-slate-100" />
                            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100" />
                            <div className="mt-2 h-1.5 w-8/12 rounded-full bg-slate-100" />
                        </div>

                        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-white/70 backdrop-blur-[1px]">
                            <Loader2 size={24} className="animate-spin text-primary" />
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                                {sourceStatus === 'loading' ? 'Fetching original document' : 'Rendering document pages'}
                            </p>
                            <p className="text-[9px] font-medium text-slate-400">All pages</p>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default ReviewDocumentPage;
