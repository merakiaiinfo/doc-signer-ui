import { useEffect, useState } from 'react';
import { renderDocxPages } from './docxPage';

const EMPTY_DOCX = {
    status: 'idle',
    pages: [],
    css: '',
    pageCount: 0,
};

/**
 * Loads every rendered page of a .docx file.
 * Rendering is cached per File by renderDocxPages, so repeated views are instant.
 */
export function useDocxPage(file) {
    const [docx, setDocx] = useState(EMPTY_DOCX);

    useEffect(() => {
        let cancelled = false;

        if (!file) {
            setDocx(EMPTY_DOCX);
            return undefined;
        }

        setDocx({ ...EMPTY_DOCX, status: 'loading' });
        renderDocxPages(file)
            .then((result) => {
                if (!cancelled) setDocx({ status: 'ready', ...result });
            })
            .catch((error) => {
                console.warn('Could not render the .docx pages:', error);
                if (!cancelled) setDocx({ ...EMPTY_DOCX, status: 'error', error });
            });

        return () => {
            cancelled = true;
        };
    }, [file]);

    return docx;
}
