const DATABASE_NAME = 'doc-signer-local-drafts';
const STORE_NAME = 'drafts';
const DATABASE_VERSION = 1;

const openDraftDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'doc_id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local drafts.'));
});

const withDraftStore = async (mode, action) => {
    const database = await openDraftDatabase();
    return new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, mode);
        const store = transaction.objectStore(STORE_NAME);
        let result;

        try {
            result = action(store);
        } catch (error) {
            database.close();
            reject(error);
            return;
        }

        transaction.oncomplete = () => {
            database.close();
            resolve(result?.result);
        };
        transaction.onerror = () => {
            database.close();
            reject(transaction.error || new Error('Could not update local drafts.'));
        };
        transaction.onabort = () => {
            database.close();
            reject(transaction.error || new Error('Local draft update was cancelled.'));
        };
    });
};

export const draftService = {
    save(draft) {
        return withDraftStore('readwrite', (store) => store.put({
            ...draft,
            doc_id: String(draft.doc_id),
        }));
    },

    async get(id) {
        const database = await openDraftDatabase();
        return new Promise((resolve, reject) => {
            const store = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME);
            const keys = [id];
            if (typeof id === 'string' && /^\d+$/.test(id)) keys.push(Number(id));
            else if (typeof id === 'number') keys.push(String(id));

            const getByKey = (index) => {
                const request = store.get(keys[index]);
                request.onsuccess = () => {
                    if (request.result || index === keys.length - 1) {
                        database.close();
                        resolve(request.result || null);
                    } else {
                        getByKey(index + 1);
                    }
                };
                request.onerror = () => {
                    database.close();
                    reject(request.error || new Error('Could not load local draft.'));
                };
            };
            getByKey(0);
        });
    },

    async getAll() {
        const database = await openDraftDatabase();
        return new Promise((resolve, reject) => {
            const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
            request.onsuccess = () => {
                database.close();
                resolve(request.result);
            };
            request.onerror = () => {
                database.close();
                reject(request.error || new Error('Could not load local drafts.'));
            };
        });
    },

    delete(id) {
        return withDraftStore('readwrite', (store) => {
            const request = store.delete(id);
            if (typeof id === 'string' && /^\d+$/.test(id)) store.delete(Number(id));
            else if (typeof id === 'number') store.delete(String(id));
            return request;
        });
    },
};
