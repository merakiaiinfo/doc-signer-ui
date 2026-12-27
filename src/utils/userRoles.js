const ROLE_NAMES = {
    author: 'Author',
    reviewer: 'Reviewer',
    approver: 'Approver',
    admin: 'Admin',
};

const collectRoleValues = (value) => {
    if (Array.isArray(value)) return value.flatMap(collectRoleValues);
    if (value && typeof value === 'object') {
        return collectRoleValues(
            value.name ?? value.role_name ?? value.role ?? value.label ?? value.title
        );
    }
    if (typeof value !== 'string') return [];
    return value.split(/[;,|]/).map((role) => role.trim()).filter(Boolean);
};

export function getUserRoles(user) {
    if (!user) return [];
    const values = [
        user.roles,
        user.role_names,
        user.role_assignments,
        user.role,
        user.role_name,
    ].flatMap(collectRoleValues);

    const roles = [...new Set(values.map((value) => {
        const key = value.toLowerCase().replace(/[\s_-]/g, '');
        return ROLE_NAMES[key] || null;
    }).filter(Boolean))];
    if (roles.length > 0) return roles;

    return [...new Set(collectRoleValues(user.localRole).map((value) => {
        const key = value.toLowerCase().replace(/[\s_-]/g, '');
        return ROLE_NAMES[key] || null;
    }).filter(Boolean))];
}

export function hasRole(user, role) {
    return getUserRoles(user).includes(role);
}
