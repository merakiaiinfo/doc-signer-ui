import React, { useEffect, useRef, useState } from 'react';
import SignatureCanvas from 'react-signature-canvas';
import { CheckSquare, Eraser, MousePointer2, Type, Upload } from 'lucide-react';
import { docService } from '../services/docService';

const SignaturePad = ({ userId, onSave, onCancel, onSubmit, onError, profileMode = false }) => {
    const sigCanvas = useRef(null);
    const uploadInput = useRef(null);
    const [mode, setMode] = useState('DRAW');
    const [typedName, setTypedName] = useState('');
    const [uploadedSignature, setUploadedSignature] = useState('');
    const [existingSig, setExistingSig] = useState('');
    const [usingSavedSignature, setUsingSavedSignature] = useState(false);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let cancelled = false;
        const fetchSig = async () => {
            setLoading(true);
            setError('');
            try {
                const signature = await docService.getSignature(userId);
                if (!cancelled) {
                    setExistingSig(signature?.signature_data || '');
                }
            } catch (fetchError) {
                if (!cancelled) {
                    setError(`Could not load your saved signature. ${fetchError.message}`);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        fetchSig();
        return () => {
            cancelled = true;
        };
    }, [userId]);

    const clear = () => {
        sigCanvas.current?.clear();
        setError('');
    };

    const handleUpload = (event) => {
        const image = event.target.files?.[0];
        event.target.value = '';
        if (!image) return;
        if (!image.type.startsWith('image/')) {
            setError('Choose a PNG, JPEG, or other image file for your signature.');
            return;
        }
        if (image.size > 5 * 1024 * 1024) {
            setError('Signature image must be 5MB or smaller.');
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                setUploadedSignature(reader.result);
                setError('');
            } else {
                setError('Could not read the selected signature image.');
            }
        };
        reader.onerror = () => setError('Could not read the selected signature image.');
        reader.readAsDataURL(image);
    };

    const createSignature = () => {
        if (mode === 'DRAW') {
            if (!sigCanvas.current || sigCanvas.current.isEmpty()) {
                throw new Error('Please provide a signature first.');
            }
            return sigCanvas.current.getTrimmedCanvas().toDataURL('image/png');
        }

        if (mode === 'TYPE') {
            if (!typedName.trim()) throw new Error('Please type your name.');
            const canvas = document.createElement('canvas');
            canvas.width = 600;
            canvas.height = 140;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('Could not create a signature image.');
            context.font = 'italic 48px cursive';
            context.fillStyle = '#010B13';
            context.fillText(typedName.trim(), 20, 90);
            return canvas.toDataURL('image/png');
        }

        if (!uploadedSignature) throw new Error('Upload a signature image first.');
        return uploadedSignature;
    };

    const handleSave = async () => {
        setError('');
        if (!profileMode && usingSavedSignature && existingSig) {
            onSubmit?.();
            onSave(existingSig);
            return;
        }

        let signatureData;
        try {
            signatureData = createSignature();
        } catch (validationError) {
            setError(validationError.message);
            return;
        }

        setSaving(true);
        onSubmit?.();
        try {
            await docService.saveSignature({
                user_id: userId,
                signature_data: signatureData,
                signature_type: mode,
            });
            setExistingSig(signatureData);
            onSave(signatureData);
        } catch (saveError) {
            setError(`Could not save your signature. ${saveError.message}`);
            onError?.(saveError);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className={`w-full rounded-xl border border-slate-100 bg-white p-6 shadow-2xl ${profileMode ? 'max-w-2xl' : 'max-w-[500px] animate-in zoom-in-95 duration-200'}`}>
            <h3 className="mb-2 flex items-center gap-2 text-lg font-bold text-slate-800">
                <MousePointer2 size={20} className="text-primary" />
                {profileMode ? 'Your Saved Signature' : 'Apply Digital Signature'}
            </h3>
            <p className="mb-4 text-xs leading-relaxed text-slate-500">
                {profileMode
                    ? 'Create or replace the signature saved to your account. You can use it when signing documents.'
                    : 'Choose your saved signature or create a new one to sign this document.'}
            </p>

            {loading ? (
                <div className="flex h-24 items-center justify-center text-xs font-semibold text-slate-400">
                    Loading saved signature…
                </div>
            ) : existingSig ? (
                <div className="mb-4 rounded-lg border border-emerald-100 bg-emerald-50/50 p-3">
                    <p className="mb-2 text-[9px] font-bold uppercase tracking-wider text-slate-500">
                        Current saved signature
                    </p>
                    <div className="flex items-center justify-between gap-3">
                        <img src={existingSig} alt="Your saved signature" className="h-14 max-w-[70%] object-contain" />
                        {!profileMode && (
                            <button
                                type="button"
                                onClick={() => {
                                    setUsingSavedSignature(true);
                                    setError('');
                                }}
                                className={`rounded-lg px-3 py-2 text-xs font-bold transition-colors ${
                                    usingSavedSignature
                                        ? 'bg-emerald-600 text-white'
                                        : 'border border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50'
                                }`}
                            >
                                {usingSavedSignature ? 'Selected' : 'Use saved signature'}
                            </button>
                        )}
                    </div>
                </div>
            ) : (
                !profileMode && (
                    <p className="mb-4 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        You have no saved signature yet. Create one below; it will be saved to your profile.
                    </p>
                )
            )}

            <div className="mb-4 flex rounded-lg bg-slate-100 p-1">
                {[
                    { id: 'DRAW', label: 'Draw', icon: MousePointer2 },
                    { id: 'TYPE', label: 'Type', icon: Type },
                    { id: 'UPLOAD', label: 'Upload', icon: Upload },
                ].map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                            setMode(item.id);
                            setUsingSavedSignature(false);
                            setError('');
                        }}
                        className={`flex flex-1 items-center justify-center gap-2 rounded-md py-2 text-xs font-bold transition-colors ${
                            mode === item.id && !usingSavedSignature
                                ? 'bg-white text-primary shadow-sm'
                                : 'text-slate-500 hover:text-slate-700'
                        }`}
                    >
                        <item.icon size={14} /> {item.label}
                    </button>
                ))}
            </div>

            <div className="relative flex h-48 items-center justify-center overflow-hidden rounded-lg border-2 border-dashed border-slate-200 bg-slate-50">
                {mode === 'DRAW' && (
                    <SignatureCanvas
                        ref={sigCanvas}
                        penColor="#010B13"
                        canvasProps={{ className: 'sigCanvas h-full w-full' }}
                    />
                )}
                {mode === 'TYPE' && (
                    <input
                        type="text"
                        placeholder="Type your formal name…"
                        className="w-3/4 border-b-2 border-primary bg-transparent text-center font-serif text-3xl italic focus:outline-none"
                        value={typedName}
                        onChange={(event) => {
                            setTypedName(event.target.value);
                            setUsingSavedSignature(false);
                        }}
                    />
                )}
                {mode === 'UPLOAD' && (
                    <div className="text-center">
                        <input
                            ref={uploadInput}
                            type="file"
                            accept="image/*"
                            onChange={handleUpload}
                            className="hidden"
                        />
                        {uploadedSignature ? (
                            <img src={uploadedSignature} alt="Signature upload preview" className="mx-auto max-h-32 max-w-full object-contain" />
                        ) : (
                            <p className="mb-3 text-xs text-slate-500">PNG or JPEG, up to 5MB</p>
                        )}
                        <button
                            type="button"
                            onClick={() => uploadInput.current?.click()}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
                        >
                            Choose image
                        </button>
                    </div>
                )}
                {mode === 'DRAW' && (
                    <button
                        type="button"
                        onClick={clear}
                        aria-label="Clear signature"
                        className="absolute bottom-2 right-2 rounded-full p-1.5 text-slate-500 transition-colors hover:bg-slate-200"
                    >
                        <Eraser size={16} />
                    </button>
                )}
            </div>

            {error && (
                <p role="alert" className="mt-3 text-xs font-semibold text-red-600">{error}</p>
            )}

            <div className="mt-5 flex gap-3">
                <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || loading}
                    className="btn-primary flex h-12 flex-1 items-center justify-center gap-2 font-bold disabled:cursor-wait disabled:opacity-60"
                >
                    <CheckSquare size={18} />
                    {saving
                        ? 'Saving…'
                        : profileMode
                            ? (existingSig ? 'Save New Signature' : 'Save Signature')
                            : (usingSavedSignature ? 'Confirm & Sign' : 'Save & Sign')}
                </button>
                {onCancel && (
                    <button
                        type="button"
                        onClick={onCancel}
                        disabled={saving}
                        className="btn-secondary h-12 flex-1 border-none font-bold text-red-600 hover:bg-red-50"
                    >
                        Cancel
                    </button>
                )}
            </div>
        </div>
    );
};

export default SignaturePad;
