import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MousePointer2, GripVertical, X, Loader2, AlertTriangle, ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { cn } from './CommonUI';
import { useDocxPage } from '../utils/useDocxPage';
import { usePdfPage } from '../utils/usePdfPage';
import { isDocxFile, isPdfFile } from '../utils/documentFormats';
import {
    SIGNATURE_BOX_WIDTH_PX,
    SIGNATURE_BOX_HEIGHT_PX,
} from '../utils/signerColors';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const MAX_SCALE = 1.25;
const FALLBACK_PAGE_SIZE = { width: 816, height: 1056 };

const getBoxSize = (value, pageDimension) =>
    `${(value / pageDimension) * 100}%`;

const DocxPageBody = ({ page }) => {
    // The rendered page is a detached DOM tree, so mount it through a callback ref.
    const attachDocxPage = useCallback(
        (node) => {
            if (node && page.pageNode) {
                node.replaceChildren(page.pageNode);
            }
        },
        [page.pageNode]
    );

    return <div ref={attachDocxPage} className="h-full w-full overflow-hidden" />;
};

const PdfPageBody = ({ page }) => {
    return (
        <img
            src={page.imageUrl}
            alt="PDF document page"
            draggable="false"
            className="block h-full w-full object-fill"
        />
    );
};

const SignPlacementCanvas = ({
    title,
    sourceLabel,
    file = null,
    previewUrl = '',
    boxes = [],
    onMove,
    onResize,
    onRemove,
    focusedKey,
    interactive = true,
    compact = false,
    activePage = 1,
    onPageChange,
    className = '',
}) => {
    const viewportRef = useRef(null);
    const pageRefs = useRef(new Map());
    const dragMeta = useRef(null);
    const resizeMeta = useRef(null);
    const currentPageRef = useRef(1);
    const scrollLockUntil = useRef(0);
    const [draggingKey, setDraggingKey] = useState(null);
    const [internalPage, setInternalPage] = useState(1);
    // Parse the real .docx once per file so the placement step mirrors the document.
    const docx = useDocxPage(isDocxFile(file) ? file : null);
    const pdf = usePdfPage(isPdfFile(file) ? file : null);
    const [viewportWidth, setViewportWidth] = useState(0);

    const isControlled = typeof onPageChange === 'function';
    const pageCount = isPdfFile(file) ? (pdf.pageCount || 1) : (docx.pageCount || 1);
    const currentPage = clamp(isControlled ? activePage : internalPage, 1, pageCount);

    const setPage = useCallback(
        (nextPage) => {
            const next = clamp(nextPage, 1, pageCount);
            if (isControlled) onPageChange(next);
            else setInternalPage(next);
        },
        [isControlled, onPageChange, pageCount]
    );

    useEffect(() => {
        currentPageRef.current = currentPage;
    }, [currentPage]);

    // Track the space available for the pages so they can be scaled to fit.
    useEffect(() => {
        const element = viewportRef.current;
        if (!element) return undefined;

        const update = () => setViewportWidth(element.clientWidth);
        update();

        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const pagePad = compact ? 12 : 20;
    const isPdf = isPdfFile(file);
    const renderedDocument = isPdf ? pdf : docx;
    const isReady = renderedDocument.status === 'ready' && renderedDocument.pageCount > 0;
    const pageScales = useMemo(() => {
        if (!isReady || !viewportWidth) return [];
        return renderedDocument.pages.map((page) =>
            Math.min((viewportWidth - pagePad * 2) / page.pageSize.width, MAX_SCALE)
        );
    }, [isReady, renderedDocument.pages, viewportWidth, pagePad]);

    const boxWidth = `min(${SIGNATURE_BOX_WIDTH_PX}px, 34%)`;
    const boxHeight = SIGNATURE_BOX_HEIGHT_PX;

    const scrollToPage = useCallback((pageNumber, behavior = 'smooth') => {
        const viewport = viewportRef.current;
        const target = pageRefs.current.get(pageNumber);
        if (!viewport || !target) return;
        // Do not let scroll detection undo a deliberate page change while the
        // smooth scroll is still in flight.
        scrollLockUntil.current = Date.now() + 700;
        viewport.scrollTo({ top: Math.max(target.offsetTop - 48, 0), behavior });
    }, []);

    // Clicking a page makes it the page where the next signer box is placed.
    const goToPage = (pageNumber) => {
        const next = clamp(pageNumber, 1, pageCount);
        setPage(next);
        scrollToPage(next);
    };

    // Keep the active page in sync with vertical scrolling through the document.
    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport || !isReady) return undefined;

        let frame = null;
        const update = () => {
            frame = null;
            if (Date.now() < scrollLockUntil.current) return;
            const viewportRect = viewport.getBoundingClientRect();
            const center = viewportRect.top + viewport.clientHeight / 2;
            let nearest = currentPageRef.current;
            let minDistance = Infinity;

            pageRefs.current.forEach((element, pageNumber) => {
                const rect = element.getBoundingClientRect();
                const distance = Math.abs((rect.top + rect.bottom) / 2 - center);
                if (distance < minDistance) {
                    minDistance = distance;
                    nearest = pageNumber;
                }
            });

            if (nearest !== currentPageRef.current) setPage(nearest);
        };
        const handleScroll = () => {
            if (frame === null) frame = window.requestAnimationFrame(update);
        };

        viewport.addEventListener('scroll', handleScroll, { passive: true });
        return () => {
            viewport.removeEventListener('scroll', handleScroll);
            if (frame !== null) window.cancelAnimationFrame(frame);
        };
    }, [isReady, setPage, renderedDocument.pageCount]);

    // Bring the active page into view when it is changed from outside the canvas
    // (for example by clicking an already-placed stakeholder).
    useEffect(() => {
        if (!isReady) return;
        const viewport = viewportRef.current;
        const target = pageRefs.current.get(currentPage);
        if (!viewport || !target) return;

        const viewportRect = viewport.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        if (targetRect.top < viewportRect.top + 40 || targetRect.bottom > viewportRect.bottom) {
            scrollToPage(currentPage);
        }
    }, [currentPage, isReady, scrollToPage]);

    // Reveal a newly placed or focused box, which may be below the fold.
    useEffect(() => {
        if (!focusedKey) return;
        const viewport = viewportRef.current;
        const boxNode = viewport?.querySelector(`[data-placement-key="${focusedKey}"]`);
        if (!viewport || !boxNode) return;

        const viewportRect = viewport.getBoundingClientRect();
        const boxRect = boxNode.getBoundingClientRect();
        if (boxRect.top < viewportRect.top + 56 || boxRect.bottom > viewportRect.bottom - 8) {
            viewport.scrollTop += boxRect.top - viewportRect.top - 96;
        }
    }, [focusedKey]);

    const endDrag = () => {
        dragMeta.current = null;
        resizeMeta.current = null;
        setDraggingKey(null);
    };

    const handlePointerDown = (event, key) => {
        if (!interactive) return;
        if (event.button !== undefined && event.button !== 0) return;

        const pageEl = event.currentTarget.closest('[data-docx-page]');
        if (!pageEl) return;

        const boxRect = event.currentTarget.getBoundingClientRect();
        dragMeta.current = {
            key,
            pageEl,
            halfW: boxRect.width / 2,
            halfH: boxRect.height / 2,
            offsetX: event.clientX - (boxRect.left + boxRect.width / 2),
            offsetY: event.clientY - (boxRect.top + boxRect.height / 2),
        };
        setDraggingKey(key);
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch (err) {
            // Pointer capture is unavailable in some embedded browsers; dragging still works.
        }
    };

    const handlePointerMove = (event) => {
        const meta = dragMeta.current;
        if (meta && onMove) {
            const rect = meta.pageEl.getBoundingClientRect();
            if (!rect.width || !rect.height) return;

            // Extra margin keeps the role badge and remove button inside the page.
            const minX = meta.halfW + 8;
            const maxX = rect.width - meta.halfW - 8;
            const minY = meta.halfH + 16;
            const maxY = rect.height - meta.halfH - 16;

            const centerX = clamp(
                event.clientX - rect.left - meta.offsetX,
                Math.min(minX, maxX),
                Math.max(minX, maxX)
            );
            const centerY = clamp(
                event.clientY - rect.top - meta.offsetY,
                Math.min(minY, maxY),
                Math.max(minY, maxY)
            );

            onMove(
                meta.key,
                Math.round((centerX / rect.width) * 10000) / 100,
                Math.round((centerY / rect.height) * 10000) / 100
            );
            return;
        }

        const resize = resizeMeta.current;
        if (!resize || !onResize) return;
        const rect = resize.pageEl.getBoundingClientRect();
        if (!rect.width || !rect.height) return;

        const width = clamp(
            resize.widthPx + event.clientX - resize.startX,
            80,
            Math.min(280, rect.width - 32)
        );
        const height = clamp(
            resize.heightPx + event.clientY - resize.startY,
            28,
            Math.min(120, rect.height - 32)
        );
        onResize(resize.key, Math.round(width), Math.round(height));
    };

    const nudgeBox = (event, box) => {
        if (event.target !== event.currentTarget || !interactive || !onMove) return;
        const pageEl = event.currentTarget.closest('[data-docx-page]');
        const rect = pageEl?.getBoundingClientRect();
        if (!rect) return;

        const boxRect = event.currentTarget.getBoundingClientRect();
        const step = event.shiftKey ? 5 : 1;
        let x = box.xPct;
        let y = box.yPct;

        if (event.key === 'ArrowLeft') x -= step;
        else if (event.key === 'ArrowRight') x += step;
        else if (event.key === 'ArrowUp') y -= step;
        else if (event.key === 'ArrowDown') y += step;
        else if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            onRemove?.(box.key);
            return;
        } else {
            return;
        }

        event.preventDefault();
        const minX = ((boxRect.width / 2 + 8) / rect.width) * 100;
        const maxX = 100 - minX;
        const minY = ((boxRect.height / 2 + 16) / rect.height) * 100;
        const maxY = 100 - minY;

        onMove(
            box.key,
            Math.round(clamp(x, minX, maxX) * 100) / 100,
            Math.round(clamp(y, minY, maxY) * 100) / 100
        );
    };

    const renderBoxes = (pageNumber) => {
        const pageSize = renderedDocument.pages[pageNumber - 1]?.pageSize ||
            FALLBACK_PAGE_SIZE;
        return boxes
            .filter((box) => (box.pageNumber || 1) === pageNumber)
            .map((box) => (
                <div
                    key={box.key}
                    data-placement-key={box.key}
                    role="group"
                    aria-label={`${box.name} ${box.role} signature box on page ${pageNumber}. Arrow keys move, Shift plus arrows moves faster, Delete removes.`}
                    tabIndex={interactive ? 0 : -1}
                    onPointerDown={(event) => handlePointerDown(event, box.key)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                    onKeyDown={(event) => nudgeBox(event, box)}
                    style={{
                        left: `${box.xPct}%`,
                        top: `${box.yPct}%`,
                        width: box.widthPx
                            ? getBoxSize(box.widthPx, pageSize.width)
                            : boxWidth,
                        height: box.heightPx
                            ? getBoxSize(box.heightPx, pageSize.height)
                            : boxHeight,
                        borderColor: box.color,
                        backgroundColor: `${box.color}0F`,
                        boxShadow:
                            focusedKey === box.key
                                ? `0 0 0 4px ${box.color}2E`
                                : draggingKey === box.key
                                    ? '0 12px 24px -8px rgba(15, 23, 42, 0.3)'
                                    : undefined,
                    }}
                    className={cn(
                        'absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-md border-2 border-dashed px-2.5 flex flex-col justify-center outline-none transition-shadow',
                        interactive
                            ? 'cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-primary/40'
                            : 'pointer-events-none',
                        draggingKey === box.key && 'z-30'
                    )}
                >
                    <span
                        className="absolute -top-2 left-2 rounded px-1.5 py-[1px] text-[7px] font-black uppercase tracking-widest text-white shadow-sm"
                        style={{ backgroundColor: box.color }}
                    >
                        {box.role || 'Author'}
                    </span>

                    {interactive && onResize && (
                        <button
                            type="button"
                            aria-label={`Resize ${box.name} placement`}
                            title="Drag or use arrow keys to resize"
                            onKeyDown={(event) => {
                                const direction = {
                                    ArrowLeft: [-1, 0], ArrowRight: [1, 0],
                                    ArrowUp: [0, -1], ArrowDown: [0, 1],
                                }[event.key];
                                if (!direction) return;
                                event.preventDefault();
                                event.stopPropagation();
                                const step = event.shiftKey ? 10 : 2;
                                const pageSize = renderedDocument.pages[pageNumber - 1]?.pageSize || FALLBACK_PAGE_SIZE;
                                onResize(box.key,
                                    clamp((box.widthPx || SIGNATURE_BOX_WIDTH_PX) + direction[0] * step, 80, Math.min(280, pageSize.width - 32)),
                                    clamp((box.heightPx || SIGNATURE_BOX_HEIGHT_PX) + direction[1] * step, 28, Math.min(120, pageSize.height - 32))
                                );
                            }}
                            onPointerDown={(event) => {
                                event.stopPropagation();
                                if (event.button !== undefined && event.button !== 0) return;
                                const pageEl = event.currentTarget.closest('[data-docx-page]');
                                if (!pageEl) return;
                                resizeMeta.current = {
                                    key: box.key,
                                    pageEl,
                                    startX: event.clientX,
                                    startY: event.clientY,
                                    widthPx: box.widthPx || SIGNATURE_BOX_WIDTH_PX,
                                    heightPx: box.heightPx || SIGNATURE_BOX_HEIGHT_PX,
                                };
                                setDraggingKey(box.key);
                                try {
                                    event.currentTarget.setPointerCapture(event.pointerId);
                                } catch {
                                    // Pointer capture is unavailable in some embedded browsers.
                                }
                            }}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                            onLostPointerCapture={endDrag}
                            className="absolute -bottom-2.5 -right-2.5 w-5 h-5 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-primary hover:border-primary/40 flex items-center justify-center shadow-sm cursor-nwse-resize touch-none"
                        >
                            <Maximize2 size={9} />
                        </button>
                    )}

                    {interactive && onRemove && (
                        <button
                            type="button"
                            aria-label={`Remove ${box.name} placement`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => {
                                event.stopPropagation();
                                onRemove(box.key);
                            }}
                            className="absolute -top-2.5 -right-2.5 w-5 h-5 rounded-full bg-white border border-slate-200 text-slate-400 hover:text-ruby hover:border-ruby/40 flex items-center justify-center shadow-sm"
                        >
                            <X size={10} />
                        </button>
                    )}

                    <div className="flex items-center gap-1.5 min-w-0">
                        <div className="min-w-0 flex-1">
                            <p
                                className={cn('font-bold truncate', compact ? 'text-[9px]' : 'text-[10px]')}
                                style={{ color: box.color }}
                            >
                                {box.name}
                            </p>
                            <p className="text-[7px] font-bold uppercase tracking-widest text-slate-400">
                                Sign here
                            </p>
                        </div>
                        {interactive && <GripVertical size={11} className="shrink-0 text-slate-300" />}
                    </div>
                </div>
            ));
    };

    const renderEmptyState = (pageNumber) =>
        interactive && boxes.length === 0 && pageNumber === currentPage ? (
            <div className="absolute inset-0 z-30 flex items-center justify-center p-4 pointer-events-none">
                <div className="rounded-xl border border-slate-200/80 bg-white/95 px-5 py-4 text-center shadow-lg backdrop-blur-sm">
                    <div className="w-11 h-11 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto mb-3">
                        <MousePointer2 size={20} />
                    </div>
                    <p className="text-xs font-bold text-slate-600">Place your signature boxes</p>
                    <p className="mt-1 max-w-[240px] text-[10px] leading-relaxed text-slate-400">
                        Click a stakeholder to drop a colored box on the current page, then drag it anywhere you need a signature.
                    </p>
                </div>
            </div>
        ) : null;

    const toolbar = isReady && renderedDocument.pageCount > 1 ? (
        <div className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-3 py-2 backdrop-blur-sm">
            <span className="truncate text-[8px] font-black uppercase tracking-[0.16em] text-slate-400">
                {pageCount} pages · place on page {currentPage}
            </span>
            <div className="flex shrink-0 items-center gap-1">
                <button
                    type="button"
                    aria-label="Previous page"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage <= 1}
                    className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 disabled:opacity-30"
                >
                    <ChevronLeft size={12} />
                </button>
                <span className="px-1 text-[9px] font-bold tabular-nums text-slate-600">
                    Page {currentPage} of {pageCount}
                </span>
                <button
                    type="button"
                    aria-label="Next page"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage >= pageCount}
                    className="flex h-6 w-6 items-center justify-center rounded border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 disabled:opacity-30"
                >
                    <ChevronRight size={12} />
                </button>
            </div>
        </div>
    ) : null;

    const staticPage = (
        <div data-docx-page className="absolute inset-0">
            {previewUrl && (
                <iframe
                    src={previewUrl}
                    title={`${title || 'Document'} preview`}
                    tabIndex={-1}
                    className="absolute inset-0 h-full w-full border-0 bg-white"
                />
            )}
            {/* Static page artwork (used when there is no local .docx to render) */}
            <div className={cn('absolute inset-0 flex flex-col p-5 sm:p-6 pointer-events-none', previewUrl && 'hidden')}>
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <span className="text-[7px] font-black uppercase tracking-[0.18em] text-slate-400">
                        Document · Page 1
                    </span>
                    <span
                        className={cn(
                            'text-[7px] font-black uppercase tracking-[0.18em]',
                            interactive ? 'text-primary' : 'text-slate-400'
                        )}
                    >
                        {interactive ? 'Placement Canvas' : 'Placement Preview'}
                    </span>
                </div>

                <h5 className={cn('mt-3 font-black text-slate-800 leading-snug line-clamp-2', compact ? 'text-sm' : 'text-base')}>
                    {title || 'Untitled Document'}
                </h5>
                <p className="mt-1 text-[8px] font-medium text-slate-400 truncate">{sourceLabel}</p>

                <div className="mt-4 space-y-2 opacity-80">
                    <div className="h-1.5 w-11/12 rounded-full bg-slate-100" />
                    <div className="h-1.5 w-full rounded-full bg-slate-100" />
                    <div className="h-1.5 w-4/5 rounded-full bg-slate-100" />
                </div>

                <div className="mt-4 grid grid-cols-2 gap-4 opacity-70">
                    <div className="space-y-2">
                        <div className="h-1 w-1/3 rounded-full bg-slate-200" />
                        <div className="h-1.5 w-full rounded-full bg-slate-100" />
                        <div className="h-1.5 w-11/12 rounded-full bg-slate-100" />
                        <div className="h-1.5 w-3/4 rounded-full bg-slate-100" />
                    </div>
                    <div className="space-y-2">
                        <div className="h-1 w-1/2 rounded-full bg-slate-200" />
                        <div className="h-1.5 w-full rounded-full bg-slate-100" />
                        <div className="h-1.5 w-10/12 rounded-full bg-slate-100" />
                        <div className="h-1.5 w-2/3 rounded-full bg-slate-100" />
                    </div>
                </div>

                {!compact && (
                    <>
                        <div className="mt-4 space-y-2 opacity-60">
                            <div className="h-1 w-1/4 rounded-full bg-slate-200" />
                            <div className="h-1.5 w-10/12 rounded-full bg-slate-100" />
                            <div className="h-1.5 w-full rounded-full bg-slate-100" />
                            <div className="h-1.5 w-3/4 rounded-full bg-slate-100" />
                        </div>

                        <div className="mt-4 rounded-md border border-slate-100 p-3 opacity-50">
                            <div className="h-1 w-1/3 rounded-full bg-slate-200" />
                            <div className="mt-2 space-y-1.5">
                                <div className="h-1.5 w-full rounded-full bg-slate-100" />
                                <div className="h-1.5 w-11/12 rounded-full bg-slate-100" />
                                <div className="h-1.5 w-4/5 rounded-full bg-slate-100" />
                            </div>
                        </div>
                    </>
                )}

                <div className="mt-auto flex items-center justify-between border-t border-slate-100 pt-2">
                    <span className="text-[7px] font-semibold uppercase tracking-widest text-slate-300">
                        Confidential workflow document
                    </span>
                    <span className="text-[7px] font-mono text-slate-300">PAGE 01</span>
                </div>
            </div>

            {renderEmptyState(1)}
            {renderBoxes(1)}

            {file && renderedDocument.status === 'loading' && (
                <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 bg-white/80 backdrop-blur-[1px]">
                    <Loader2 size={22} className="animate-spin text-primary" />
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                        Rendering document page
                    </p>
                    <p className="max-w-[220px] truncate text-[9px] font-medium text-slate-400">{sourceLabel}</p>
                </div>
            )}

            {file && renderedDocument.status === 'error' && (
                <div className="absolute left-2 top-2 z-40 flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50/95 px-2 py-1 text-[9px] font-bold text-amber-700 shadow-sm">
                    <AlertTriangle size={11} className="shrink-0" />
                    Could not render this document — using page outline
                </div>
            )}
        </div>
    );

    const realPages = isReady ? (
        <div className="flex flex-col items-center gap-4 px-3 pb-4 pt-3">
            {renderedDocument.pages.map((page, index) => {
                const pageNumber = index + 1;
                const scale = pageScales[index] || 0;
                const width = Math.round(page.pageSize.width * scale);
                const height = Math.round(page.pageSize.height * scale);

                return (
                    <div
                        key={index}
                        ref={(node) => {
                            if (node) pageRefs.current.set(pageNumber, node);
                            else pageRefs.current.delete(pageNumber);
                        }}
                        data-docx-page
                        data-page-number={pageNumber}
                        onPointerDownCapture={() => setPage(pageNumber)}
                        className="relative shrink-0"
                        style={{ width, height }}
                    >
                        <div
                            className="absolute left-0 top-0 origin-top-left overflow-hidden rounded-[2px] bg-white shadow-[0_20px_50px_-20px_rgba(15,23,42,0.5)] ring-1 ring-slate-900/10"
                            style={{
                                width: page.pageSize.width,
                                height: page.pageSize.height,
                                transform: `scale(${scale || 0.0001})`,
                            }}
                        >
                            {isPdf ? <PdfPageBody page={page} /> : <DocxPageBody page={page} />}
                        </div>

                        <div className={cn('absolute inset-0 z-10', interactive && 'select-none')}>
                            {renderEmptyState(pageNumber)}
                            {renderBoxes(pageNumber)}
                            <span className="pointer-events-none absolute bottom-2 right-2 z-30 rounded bg-slate-900/60 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-white">
                                Page {pageNumber} of {renderedDocument.pageCount}
                            </span>
                        </div>
                    </div>
                );
            })}
        </div>
    ) : null;

    return (
        <div
            ref={viewportRef}
            className={cn(
                'relative w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm',
                interactive && 'select-none',
                isReady && 'bg-slate-200/80',
                className
            )}
        >
            {!isPdf && docx.css && <style>{docx.css}</style>}
            {toolbar}
            {isReady ? realPages : staticPage}
        </div>
    );
};

export default SignPlacementCanvas;
