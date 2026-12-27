import { useEffect, useState } from 'react';
import { renderPdfPages } from './pdfPage';

const EMPTY_PDF = { status: 'idle', pages: [], pageCount: 0 };

export function usePdfPage(file) {
    const [pdf, setPdf] = useState(EMPTY_PDF);

    useEffect(() => {
        let cancelled = false;
        if (!file) {
            setPdf(EMPTY_PDF);
            return undefined;
        }

        setPdf({ ...EMPTY_PDF, status: 'loading' });
        renderPdfPages(file)
            .then((result) => {
                if (!cancelled) setPdf({ status: 'ready', ...result });
            })
            .catch((error) => {
                console.warn('Could not render the PDF pages:', error);
                if (!cancelled) setPdf({ ...EMPTY_PDF, status: 'error', error });
            });

        return () => {
            cancelled = true;
        };
    }, [file]);

    return pdf;
}
