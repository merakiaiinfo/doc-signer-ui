export const getSignersInCurrentStage = (document, signers = document?.signers || []) => {
    const stage = Number(document?.current_stage_id);
    const targetRole = stage === 2 ? 'reviewer' : stage === 3 ? 'approver' : null;
    if (!targetRole || !Array.isArray(signers)) return [];
    return signers.filter((signer) => {
        const role = String(signer?.role_name || signer?.role || '').toLowerCase();
        return role.includes(targetRole);
    });
};

export const isLastPendingSignerInCurrentStage = (document, signer, signers = document?.signers || []) => {
    const stageSigners = getSignersInCurrentStage(document, signers);
    return stageSigners.length === 1 &&
        String(stageSigners[0]?.user_id) === String(signer?.user_id);
};
