import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { SIGNATURE_BOX_HEIGHT_PX, SIGNATURE_BOX_WIDTH_PX } from './signerColors';
import {
    findAuthorSigner,
    formatAuditRole,
    getLogsFromAuthorPublish,
    hasAuthorSignedToPublish,
} from './auditLog';

const CELL_PADDING = 4;
const LINE_HEIGHT = 9;
const FOOTER_HEIGHT = 18;
const COLUMN_RATIOS = [0.18, 0.19, 0.13, 0.13, 0.12];
const CSS_PX_TO_PDF_POINTS = 72 / 96;

const normalizeLog = (log, documentDetails, roleOptions, rawLogs) => {
    const action = String(log.action_taken || log.action || 'UPDATE').toUpperCase();
    const logTime = new Date(log.created_at || log.timestamp).getTime();
    const hasPriorReturn = rawLogs.some((priorLog) => {
        const priorAction = String(priorLog.action_taken || priorLog.action || '').toUpperCase();
        const priorTime = new Date(priorLog.created_at || priorLog.timestamp).getTime();
        return (priorAction === 'RETURN' || priorAction === 'RETURNED' || priorAction === 'RETURNED_FOR_FIX') && priorTime < logTime;
    });
    const isResubmit = hasPriorReturn && Number(log.from_stage) === 1 && Number(log.to_stage) === 2 && action === 'APPROVE';
    const hasAuthorSignature = Boolean(log?.metadata?.signature_image || log?.metadata?.signature_data);
    const displayAction = isResubmit
        ? (hasAuthorSignature ? 'SIGN+RESUBMIT' : 'APPROVE+RESUBMIT')
        : action;
    const comments = log.comments && !String(log.comments).toLowerCase().includes('lifecycle') ? String(log.comments) : '';
    return {
        createdAt: log.created_at || log.timestamp || '',
        performer: String(log.performer_name || log.by || 'System Automator'),
        role: formatAuditRole(log, documentDetails, { ...roleOptions, fallback: 'System' }),
        action: displayAction,
        duration: log.duration_in_stage,
        comments,
    };
};

const formatTimestamp = (value) => {
    if (!value) return 'Time unavailable';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
};

const formatDuration = (duration) => {
    if (duration == null) return '-';
    if (typeof duration === 'number' || typeof duration === 'string') {
        return String(duration) || '-';
    }
    if (typeof duration !== 'object') return '-';
    const parts = Object.entries(duration).map(([unit, value]) => `${value}${unit[0]}`);
    return parts.length ? parts.join(' ') : '0s';
};

const wrapText = (text, font, fontSize, maxWidth) => {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';

    for (const word of words) {
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
            if (line) lines.push(line);
            line = '';
            let chunk = '';
            for (const character of word) {
                const candidate = chunk + character;
                if (chunk && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
                    lines.push(chunk);
                    chunk = character;
                } else {
                    chunk = candidate;
                }
            }
            line = chunk;
            continue;
        }
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
            line = candidate;
        } else {
            if (line) lines.push(line);
            line = word;
        }
    }
    if (line) lines.push(line);
    return lines.length ? lines : ['-'];
};

const decodeImageData = (imageData) => {
    const match = String(imageData || '').match(/^data:image\/(png|jpe?g);base64,([\s\S]+)$/i);
    if (!match) throw new Error('A signer signature is not a PNG or JPEG image.');
    const binary = atob(match[2]);
    return {
        type: match[1].toLowerCase() === 'png' ? 'png' : 'jpg',
        bytes: Uint8Array.from(binary, (character) => character.charCodeAt(0)),
    };
};

const appendSignerImages = async (pdf, signers = []) => {
    for (const signer of signers) {
        if (!['SIGNED', 'APPROVED', 'COMPLETED', 'DONE'].includes(String(signer.status || '').toUpperCase())) continue;
        const signatureData = signer.signature_data || signer.signature_image;
        if (!signatureData) continue;

        const pageNumber = Number(signer.page_number) || 1;
        const page = pdf.getPage(pageNumber - 1);
        if (!page) continue;

        const xPosition = Number(signer.x_pos);
        const yPosition = Number(signer.y_pos);
        if (!(xPosition > 0) || !(yPosition > 0)) continue;

        const { type, bytes } = decodeImageData(signatureData);
        const image = type === 'png' ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
        const widthPx = Number(signer.box_width_px);
        const heightPx = Number(signer.box_height_px);
        const width = Math.min(
            page.getWidth(),
            (Number.isFinite(widthPx) && widthPx > 0 ? widthPx : SIGNATURE_BOX_WIDTH_PX) *
                CSS_PX_TO_PDF_POINTS
        );
        const height = Math.min(
            page.getHeight(),
            (Number.isFinite(heightPx) && heightPx > 0 ? heightPx : SIGNATURE_BOX_HEIGHT_PX) *
                CSS_PX_TO_PDF_POINTS
        );
        const xCenter = (xPosition / 100) * page.getWidth();
        const yCenterFromTop = (yPosition / 100) * page.getHeight();
        if (!Number.isFinite(xCenter) || !Number.isFinite(yCenterFromTop)) continue;

        const x = Math.max(0, Math.min(page.getWidth() - width, xCenter - width / 2));
        const y = Math.max(0, Math.min(
            page.getHeight() - height,
            page.getHeight() - yCenterFromTop - height / 2
        ));
        const scaled = image.scaleToFit(width * 0.86, height * 0.76);
        page.drawImage(image, {
            x: x + (width - scaled.width) / 2,
            y: y + (height - scaled.height) / 2,
            width: scaled.width,
            height: scaled.height,
        });
    }
};

export async function appendAuditLogPage(pdfBlob, documentDetails, { includeSignatures = true } = {}) {
    if (!(pdfBlob instanceof Blob) || !documentDetails) {
        throw new Error('A PDF file and document details are required to prepare the download.');
    }

    const pdf = await PDFDocument.load(await pdfBlob.arrayBuffer());
    if (includeSignatures) {
        await appendSignerImages(pdf, Array.isArray(documentDetails.signers) ? documentDetails.signers : []);
    }

    const status = String(documentDetails?.status || '').toUpperCase();
    const isCompleted = status === 'CLOSED' ||
        status === 'COMPLETED' ||
        status === 'SEALED' ||
        status === 'APPROVED' ||
        Number(documentDetails?.current_stage_id) === 4;
    if (!isCompleted) {
        return new Blob([await pdf.save()], { type: 'application/pdf' });
    }

    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
    const sourcePage = pdf.getPage(pdf.getPageCount() - 1);
    const sourceSize = sourcePage.getSize();
    const isRotated = Math.abs(sourcePage.getRotation().angle % 180) === 90;
    const pageWidth = isRotated ? sourceSize.height : sourceSize.width;
    const pageHeight = isRotated ? sourceSize.width : sourceSize.height;
    const margin = Math.min(32, pageWidth * 0.06, pageHeight * 0.06);
    const cellPadding = Math.min(CELL_PADDING, margin / 4);
    const lineHeight = Math.min(LINE_HEIGHT, pageHeight * 0.015);
    const footerHeight = Math.min(FOOTER_HEIGHT, margin * 0.6);
    const contentWidth = pageWidth - margin * 2;
    const columnWidths = [
        ...COLUMN_RATIOS.map((ratio) => contentWidth * ratio),
        contentWidth * (1 - COLUMN_RATIOS.reduce((total, ratio) => total + ratio, 0)),
    ];
    const textColor = rgb(0.12, 0.16, 0.23);
    const mutedColor = rgb(0.39, 0.45, 0.55);
    const lineColor = rgb(0.82, 0.86, 0.91);
    const headerFill = rgb(0.96, 0.97, 0.99);
    const altRowFill = rgb(0.985, 0.99, 1);
    const avatarFill = rgb(0.9, 0.94, 0.98);
    const notesWidth = columnWidths[4];
    const columnLabels = [
        'Verification Time',
        'Performer Identity',
        'Role',
        'Verification Status',
        'Duration in Stage',
        'Ledger Notes',
    ];
    const rawAuditLogs = Array.isArray(documentDetails.audit_log) ? documentDetails.audit_log : [];
    const authorSigner = findAuthorSigner(documentDetails);
    const authorSigned = hasAuthorSignedToPublish(documentDetails, authorSigner);
    const sealedEvent = rawAuditLogs.find((log) =>
        Number(log.from_stage) === 3 && Number(log.to_stage) === 4
    );
    const pdfGeneratedAt = formatTimestamp(sealedEvent?.created_at || sealedEvent?.timestamp);
    const filteredLogs = getLogsFromAuthorPublish(documentDetails);
    const auditLogs = filteredLogs
        .map((log) => normalizeLog(log, documentDetails, { authorSigner, authorSigned }, rawAuditLogs))
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const auditPages = [];
    const documentTitle = documentDetails.title || `Document ${documentDetails.doc_id}`;
    const documentMetadata = `Document ID: ${documentDetails.doc_id || '-'}  |  Version: ${documentDetails.version || 1}.0  |  Verification Status: ${String(documentDetails.status || 'SEALED').toUpperCase()}  |  PDF generated at (seal event): ${pdfGeneratedAt}`;
    const statusLabel = String(documentDetails.status || 'SEALED').toUpperCase();
    let page;
    let y;

    const drawTableHeader = () => {
        const height = 24;
        const bottom = y - height;
        page.drawRectangle({
            x: margin,
            y: bottom,
            width: contentWidth,
            height,
            color: headerFill,
        });

        let x = margin;
        columnLabels.forEach((label, index) => {
            const lines = wrapText(label, boldFont, 6.5, columnWidths[index] - cellPadding * 2);
            lines.forEach((line, lineIndex) => {
                page.drawText(line, {
                    x: x + cellPadding,
                    y: bottom + height - 8 - lineIndex * 7,
                    size: 6.5,
                    font: boldFont,
                    color: mutedColor,
                });
            });
            x += columnWidths[index];
        });
        y = bottom;
    };

    const startAuditPage = (continued = false) => {
        page = pdf.addPage([pageWidth, pageHeight]);
        auditPages.push(page);
        y = pageHeight - margin;

        const statusWidth = Math.max(66, boldFont.widthOfTextAtSize(statusLabel, 7.5) + 14);
        const titleWidth = contentWidth - statusWidth - 12;
        page.drawText(continued ? 'SYSTEM AUDIT LEDGER - CONTINUED' : 'SYSTEM AUDIT LEDGER', {
            x: margin,
            y,
            size: 15,
            font: boldFont,
            color: textColor,
        });
        page.drawRectangle({
            x: pageWidth - margin - statusWidth,
            y: y - 3,
            width: statusWidth,
            height: 17,
            color: headerFill,
            borderColor: lineColor,
            borderWidth: 0.7,
        });
        page.drawText(statusLabel, {
            x: pageWidth - margin - statusWidth + 7,
            y: y + 2,
            size: 7.5,
            font: boldFont,
            color: mutedColor,
        });
        y -= 20;

        const titleLines = wrapText(documentTitle, boldFont, 9.5, titleWidth);
        titleLines.forEach((line) => {
            page.drawText(line, {
                x: margin,
                y,
                size: 9.5,
                font: boldFont,
                color: textColor,
            });
            y -= 11;
        });
        const metadataLines = wrapText(documentMetadata, font, 7.5, contentWidth);
        metadataLines.forEach((line) => {
            page.drawText(line, {
                x: margin,
                y,
                size: 7.5,
                font,
                color: mutedColor,
            });
            y -= 9;
        });
        y -= 5;
        page.drawLine({
            start: { x: margin, y },
            end: { x: pageWidth - margin, y },
            thickness: 1,
            color: lineColor,
        });
        y -= 10;
        drawTableHeader();
    };

    startAuditPage();

    if (!auditLogs.length) {
        const rowHeight = 28;
        page.drawRectangle({
            x: margin,
            y: y - rowHeight,
            width: contentWidth,
            height: rowHeight,
            color: altRowFill,
        });
        page.drawText('No audit events are recorded for this document.', {
            x: margin + cellPadding,
            y: y - 17,
            size: 8,
            font,
            color: mutedColor,
        });
        y -= rowHeight;
    } else {
        auditLogs.forEach((log, rowIndex) => {
            const cells = [
                wrapText(formatTimestamp(log.createdAt), font, 7, columnWidths[0] - cellPadding * 2),
                wrapText(log.performer, boldFont, 7, columnWidths[1] - 25),
                wrapText(log.role, font, 7, columnWidths[2] - cellPadding * 2),
                wrapText(log.action, boldFont, 7, columnWidths[3] - cellPadding * 2),
                wrapText(formatDuration(log.duration), font, 7, columnWidths[4] - cellPadding * 2),
                wrapText(log.comments || '-', font, 7, notesWidth - cellPadding * 2),
            ];
            const maxLines = Math.max(...cells.map((cell) => cell.length));
            let lineOffset = 0;

            while (lineOffset < maxLines) {
                const availableLines = Math.floor(
                    (y - margin - footerHeight - cellPadding * 2) / lineHeight
                );
                if (availableLines < 1) {
                    startAuditPage(true);
                    continue;
                }

                const lineCount = Math.min(maxLines - lineOffset, availableLines);
                const rowHeight = lineCount * lineHeight + cellPadding * 2;
                const rowBottom = y - rowHeight;
                if (rowIndex % 2 === 1) {
                    page.drawRectangle({
                        x: margin,
                        y: rowBottom,
                        width: contentWidth,
                        height: rowHeight,
                        color: altRowFill,
                    });
                }

                let x = margin;
                cells.forEach((cell, cellIndex) => {
                    const width = columnWidths[cellIndex];
                    const lines = cell.slice(lineOffset, lineOffset + lineCount);
                    if (cellIndex === 1 && lineOffset === 0) {
                        const initial = (log.performer.trim()[0] || 'S').toUpperCase();
                        const centerY = y - cellPadding - 3;
                        page.drawCircle({
                            x: x + 10,
                            y: centerY,
                            size: 7,
                            color: avatarFill,
                        });
                        page.drawText(initial, {
                            x: x + 7.8,
                            y: centerY - 2.5,
                            size: 6.5,
                            font: boldFont,
                            color: mutedColor,
                        });
                    }

                    if (cellIndex === 3 && lineOffset === 0 && lines.length === 1) {
                        const actionColor = log.action === 'APPROVE' || log.action === 'APPROVED'
                            ? { fill: rgb(0.9, 0.97, 0.93), text: rgb(0.08, 0.48, 0.31) }
                            : log.action === 'RETURN'
                                ? { fill: rgb(1, 0.96, 0.88), text: rgb(0.6, 0.36, 0.05) }
                                : { fill: rgb(0.91, 0.95, 1), text: rgb(0.12, 0.32, 0.65) };
                        const badgeWidth = Math.min(
                            width - 8,
                            boldFont.widthOfTextAtSize(lines[0], 6.5) + 10
                        );
                        const badgeY = rowBottom + (rowHeight - 13) / 2;
                        page.drawRectangle({
                            x: x + cellPadding,
                            y: badgeY,
                            width: badgeWidth,
                            height: 13,
                            color: actionColor.fill,
                        });
                        page.drawText(lines[0], {
                            x: x + cellPadding + 5,
                            y: badgeY + 4,
                            size: 6.5,
                            font: boldFont,
                            color: actionColor.text,
                        });
                    } else {
                        const textX = x + (cellIndex === 1 ? 22 : cellPadding);
                        lines.forEach((line, lineIndex) => {
                            page.drawText(line, {
                                x: textX,
                                y: y - cellPadding - 7 - lineIndex * lineHeight,
                                size: 7,
                                font: cellIndex === 1 ? boldFont : font,
                                color: cellIndex === 1 ? textColor : mutedColor,
                            });
                        });
                    }

                    x += width;
                    if (cellIndex < cells.length - 1) {
                        page.drawLine({
                            start: { x, y: rowBottom },
                            end: { x, y },
                            thickness: 0.35,
                            color: lineColor,
                        });
                    }
                });

                page.drawLine({
                    start: { x: margin, y: rowBottom },
                    end: { x: pageWidth - margin, y: rowBottom },
                    thickness: 0.5,
                    color: lineColor,
                });
                y = rowBottom;
                lineOffset += lineCount;
                if (lineOffset < maxLines) startAuditPage(true);
            }
        });
    }

    auditPages.forEach((auditPage, index) => {
        auditPage.drawLine({
            start: { x: margin, y: margin - 5 },
            end: { x: pageWidth - margin, y: margin - 5 },
            thickness: 0.5,
            color: lineColor,
        });
        auditPage.drawText(`SYSTEM AUDIT LEDGER  |  Page ${index + 1} of ${auditPages.length}`, {
            x: margin,
            y: margin - 17,
            size: 7,
            font,
            color: mutedColor,
        });
    });

    const pdfBytes = await pdf.save();
    return new Blob([pdfBytes], { type: 'application/pdf' });
}
