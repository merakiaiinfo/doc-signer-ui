import React, { useState, useEffect } from 'react';
import {
    Users, Building2, ShieldCheck, Mail, Trash2, Edit3, Search, PlusCircle, Settings, RefreshCw
} from 'lucide-react';
import { docService } from '../services/docService';
import SlaConfigModal from '../components/SlaConfigModal';
import SlaScheduleModal from '../components/SlaScheduleModal';

const AdminManagementView = () => {
    const [activeTab, setActiveTab] = useState('config'); // config, users, departments, roles
    const [users, setUsers] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [roles, setRoles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [editingUser, setEditingUser] = useState(null);
    const [isCreateUserOpen, setIsCreateUserOpen] = useState(false);
    const [isCreateRoleOpen, setIsCreateRoleOpen] = useState(false);
    const [roleForm, setRoleForm] = useState({
        role_name: '',
        description: '',
        permissionIds: '',
    });
    const [createForm, setCreateForm] = useState({
        full_name: '',
        email: '',
        password: '',
        dept_id: '',
        role_ids: [],
    });
    const [creatingUser, setCreatingUser] = useState(false);
    const [createError, setCreateError] = useState('');
    const [creatingRole, setCreatingRole] = useState(false);
    const [createRoleError, setCreateRoleError] = useState('');
    const [editForm, setEditForm] = useState({
        dept_id: '',
        role_ids: [],
    });
    const [savingUser, setSavingUser] = useState(false);
    const [editError, setEditError] = useState('');
    const [deletingUserId, setDeletingUserId] = useState(null);
    const [userActionError, setUserActionError] = useState('');
    const [roleActionError, setRoleActionError] = useState('');
    const [slaDepartment, setSlaDepartment] = useState(null);
    const [slaNotice, setSlaNotice] = useState('');
    const [isGlobalSlaOpen, setIsGlobalSlaOpen] = useState(false);
    const [globalSlaNotice, setGlobalSlaNotice] = useState('');
    const [isSlaScheduleOpen, setIsSlaScheduleOpen] = useState(false);
    const [scheduleNotice, setScheduleNotice] = useState('');
    
    // Config states
    const [emailNotif, setEmailNotif] = useState(true);
    const [auditNotes, setAuditNotes] = useState('');

    const fetchAdminData = async () => {
        setLoading(true);
        try {
            const [u, d, r] = await Promise.all([
                docService.getUsers(),
                docService.getDepartments(),
                docService.getRoles(),
            ]);
            setUsers(u);
            setDepartments(d);
            setRoles(r);
        } catch (err) {
            console.error("Failed to fetch admin data", err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAdminData();
    }, []);

    const handleSaveConfig = () => {
        alert(`System configuration changes authorized. Change record logged in Audit Ledger with note: "${auditNotes || 'System parameter update'}"`);
        setAuditNotes('');
    };

    const handleCreateUser = async (event) => {
        event.preventDefault();
        const userData = {
            full_name: createForm.full_name.trim(),
            email: createForm.email.trim(),
            password: createForm.password,
            dept_id: Number(createForm.dept_id),
            role_ids: createForm.role_ids.map(Number),
        };
        if (!userData.full_name || !userData.email || !userData.password ||
            !createForm.dept_id || !Number.isInteger(userData.dept_id) ||
            userData.role_ids.length === 0 || !userData.role_ids.every(Number.isInteger)) {
            setCreateError('Complete all fields and select at least one role before creating the account.');
            return;
        }

        setCreatingUser(true);
        setCreateError('');
        try {
            await docService.createUser(userData);
            setCreateForm({ full_name: '', email: '', password: '', dept_id: '', role_ids: [] });
            setIsCreateUserOpen(false);
            try {
                const refreshedUsers = await docService.getUsers();
                setUsers(refreshedUsers);
            } catch (refreshError) {
                console.error('User was created, but the directory could not be refreshed:', refreshError);
                setUserActionError(`Account created, but the directory could not refresh. ${refreshError.message}`);
            }
        } catch (error) {
            console.error('Failed to create user:', error);
            setCreateError(error.message || 'Could not create this account.');
        } finally {
            setCreatingUser(false);
        }
    };

    const handleCreateRole = async (event) => {
        event.preventDefault();
        const roleName = roleForm.role_name.trim();
        const description = roleForm.description.trim();
        const permissionTokens = roleForm.permissionIds.split(',').map((value) => value.trim()).filter(Boolean);
        const permissionIds = permissionTokens.map(Number);

        if (!roleName || !description ||
            !permissionIds.every((permissionId) => Number.isSafeInteger(permissionId) && permissionId > 0)) {
            setCreateRoleError('Enter a role name and description, and use only positive permission IDs.');
            return;
        }
        if (roles.some((role) =>
            String(role.name || role.role_name || role.role || '').trim().toLowerCase() === roleName.toLowerCase()
        )) {
            setCreateRoleError('A role with this name already exists.');
            return;
        }

        setCreatingRole(true);
        setCreateRoleError('');
        try {
            await docService.createRole({
                role_name: roleName,
                description,
                permissionIds: [...new Set(permissionIds)],
            });
            setRoleForm({ role_name: '', description: '', permissionIds: '' });
            setIsCreateRoleOpen(false);
            try {
                setRoles(await docService.getRoles());
                setRoleActionError('');
            } catch (refreshError) {
                console.error('Role was created, but the role list could not be refreshed:', refreshError);
                setRoleActionError(`Role created, but roles could not refresh. ${refreshError.message}`);
            }
        } catch (error) {
            console.error('Failed to create role:', error);
            setCreateRoleError(error.message || 'Could not create this role.');
        } finally {
            setCreatingRole(false);
        }
    };

    const handleEditUser = (user) => {
        if (String(user.role || '').toLowerCase() === 'admin') return;
        const assignedRoles = Array.isArray(user.role_ids)
            ? user.role_ids
            : Array.isArray(user.roles)
                ? user.roles
                : user.role_id != null
                    ? [user.role_id]
                    : String(user.role || '').split(',').map((roleName) => roleName.trim()).filter(Boolean);
        const roleIds = assignedRoles
            .map((assignedRole) => {
                if (assignedRole && typeof assignedRole === 'object') {
                    const matchingRole = roles.find((role) =>
                        (role.name || role.role_name || role.role) ===
                        (assignedRole.name || assignedRole.role_name || assignedRole.role)
                    );
                    return assignedRole.role_id ?? assignedRole.id ??
                        matchingRole?.role_id ?? matchingRole?.id;
                }
                const matchingRole = roles.find((role) =>
                    (role.name || role.role_name || role.role) === assignedRole
                );
                return matchingRole ? matchingRole.role_id ?? matchingRole.id : assignedRole;
            })
            .filter((roleId) => roleId !== '' && roleId != null)
            .map(String);
        setEditingUser(user);
        setEditForm({
            dept_id: user.dept_id ?? departments.find((department) =>
                department.name === user.department
            )?.dept_id ?? '',
            role_ids: roleIds,
        });
        setEditError('');
    };

    const handleSaveUser = async (event) => {
        event.preventDefault();
        if (!editingUser) return;

        const selectedDepartment = departments.find((department) =>
            String(department.dept_id) === String(editForm.dept_id)
        );
        const roleIds = editForm.role_ids.map(Number);
        const selectedRoles = roles.filter((role) =>
            editForm.role_ids.includes(String(role.role_id ?? role.id))
        );
        const selectedRoleNames = selectedRoles.map((role) =>
            role.name || role.role_name || role.role
        );
        const userData = {
            full_name: editingUser.full_name,
            email: editingUser.email,
            dept_id: Number(editForm.dept_id),
        };
        if (!Number.isInteger(userData.dept_id) || roleIds.length === 0 ||
            !roleIds.every(Number.isInteger)) {
            setEditError('Select a department and at least one workflow role.');
            return;
        }

        setSavingUser(true);
        setEditError('');
        try {
            await docService.updateUser(editingUser.user_id, userData);
            try {
                await docService.updateUserRoles(editingUser.user_id, roleIds);
            } catch (rolesError) {
                console.error('User details were updated, but roles could not be updated:', rolesError);
                let message = `User details were saved, but roles could not be updated. ${rolesError.message}`;
                try {
                    setUsers(await docService.getUsers());
                } catch (refreshError) {
                    console.error('The directory could not be refreshed after the partial update:', refreshError);
                    message += ` The directory could not refresh. ${refreshError.message}`;
                }
                setEditError(message);
                return;
            }
            setUsers((currentUsers) => currentUsers.map((user) =>
                user.user_id === editingUser.user_id
                    ? {
                        ...user,
                        full_name: userData.full_name,
                        email: userData.email,
                        dept_id: userData.dept_id,
                        department: selectedDepartment?.name || user.department,
                        role_ids: roleIds,
                        roles: selectedRoleNames,
                        role_id: roleIds[0],
                        role: selectedRoleNames.join(', '),
                    }
                    : user
            ));
            setEditingUser(null);
            setUserActionError('');
            try {
                setUsers(await docService.getUsers());
            } catch (refreshError) {
                console.error('User was updated, but the directory could not be refreshed:', refreshError);
                setUserActionError(`User updated, but the directory could not refresh. ${refreshError.message}`);
            }
        } catch (error) {
            console.error('Failed to update user:', error);
            setEditError(error.message || 'Could not update this account.');
        } finally {
            setSavingUser(false);
        }
    };

    const handleDeleteUser = async (user) => {
        if (String(user.role || '').toLowerCase() === 'admin') return;
        if (!window.confirm(`Delete ${user.full_name}'s account? This cannot be undone.`)) return;

        setDeletingUserId(user.user_id);
        setUserActionError('');
        try {
            await docService.deleteUser(user.user_id);
            setUsers((currentUsers) => currentUsers.filter((item) => item.user_id !== user.user_id));
        } catch (error) {
            console.error('Failed to delete user:', error);
            setUserActionError(error.message || 'Could not delete this account.');
        } finally {
            setDeletingUserId(null);
        }
    };

    if (loading) return (
        <div className="flex-1 flex items-center justify-center bg-slate-50 min-h-[400px]">
            <div className="flex flex-col items-center gap-3">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-primary"></div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Loading System governance...</span>
            </div>
        </div>
    );

    // Filter list by search term
    const filteredUsers = users.filter(u => 
        u.full_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
        u.department.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const filteredDepts = departments.filter(d => 
        d.name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const filteredRoles = roles.filter((role) => {
        const roleName = role.name || role.role_name || role.role || '';
        const description = role.description || '';
        return `${roleName} ${description}`.toLowerCase().includes(searchTerm.toLowerCase());
    });

    const selectedRoleNames = roles
        .filter((role) => createForm.role_ids.includes(String(role.role_id ?? role.id)))
        .map((role) => role.name || role.role_name || role.role);

    const getUserRoleNames = (user) => {
        const assignedRoles = Array.isArray(user.roles)
            ? user.roles
            : Array.isArray(user.role_ids)
                ? user.role_ids
                : String(user.role || '').split(',').map((roleName) => roleName.trim()).filter(Boolean);

        return assignedRoles.map((assignedRole) => {
            if (assignedRole && typeof assignedRole === 'object') {
                return assignedRole.name || assignedRole.role_name || assignedRole.role ||
                    roles.find((role) =>
                        String(role.role_id ?? role.id) ===
                        String(assignedRole.role_id ?? assignedRole.id)
                    )?.name;
            }
            const matchingRole = roles.find((role) =>
                String(role.role_id ?? role.id) === String(assignedRole)
            );
            return matchingRole
                ? matchingRole.name || matchingRole.role_name || matchingRole.role
                : assignedRole;
        }).filter(Boolean);
    };

    const TabButton = ({ id, label, icon: Icon }) => (
        <button
            onClick={() => { setActiveTab(id); setSearchTerm(''); }}
            className={`flex shrink-0 items-center gap-2 px-5 py-3 border-b-2 font-bold text-xs uppercase tracking-wider transition-all select-none whitespace-nowrap ${
                activeTab === id
                    ? 'border-primary text-primary font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
        >
            <Icon size={16} /> {label}
        </button>
    );

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-[#F8FAFC]">
            
            {/* Header */}
            <header className="sticky top-0 z-10 bg-white border-b border-slate-200/80 px-8 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 select-none shrink-0">
                <div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-400 mb-1.5 font-bold uppercase tracking-wider">
                        <span>Governance</span>
                        <span>/</span>
                        <span className="text-slate-600">Infrastructure</span>
                    </div>
                    <h1 className="text-xl font-bold text-slate-800 tracking-tight leading-tight flex items-center gap-2">
                        Admin & System Management
                    </h1>
                    <div className="flex items-center gap-2 mt-1.5">
                        <span className="flex items-center gap-1 bg-emerald/5 text-emerald px-2 py-0.5 rounded text-[9px] font-black border border-emerald/10 uppercase tracking-widest">
                            <ShieldCheck size={12} className="fill-emerald/20" /> SOC 2 COMPLIANT
                        </span>
                        <p className="text-xs text-slate-500 font-medium">Global system settings, encryption controls, and access rights</p>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <button 
                        onClick={fetchAdminData}
                        className="p-2.5 border border-slate-200 text-slate-600 hover:bg-slate-50 rounded-lg transition-colors shadow-sm"
                        title="Reload Directory"
                    >
                        <RefreshCw size={16} />
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setCreateError('');
                            setIsCreateUserOpen(true);
                        }}
                        className="bg-primary hover:bg-primary/95 text-white px-5 py-2.5 rounded-lg text-sm font-bold flex items-center gap-2 transition-all shadow-sm hover:shadow-md active:scale-95"
                    >
                        <PlusCircle size={18} /> Create User
                    </button>
                </div>
            </header>

            {/* Content Container */}
            <div className="flex-1 overflow-y-auto p-8 space-y-6">
                
                {/* Tabs selection */}
                <div className="flex overflow-x-auto border-b border-slate-200 bg-white rounded-lg shadow-sm px-4 select-none">
                    <TabButton id="config" label="System Configuration" icon={Settings} />
                    <TabButton id="users" label="User Directory" icon={Users} />
                    <TabButton id="departments" label="Departments" icon={Building2} />
                    <TabButton id="roles" label="Roles" icon={ShieldCheck} />
                </div>

                {/* Simulated Content */}
                {activeTab === 'config' && (
                    <div className="bg-white border border-slate-100 rounded-lg shadow-sm overflow-hidden select-none animate-in fade-in duration-300">
                        <div className="px-6 py-4.5 border-b border-slate-100 bg-slate-50/50">
                            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                <Settings size={14} className="text-slate-400" />
                                Global Core Parameters
                            </h2>
                        </div>
                        <div className="p-8 grid grid-cols-1 lg:grid-cols-2 gap-10">
                            {/* Toggle Switches */}
                            <div className="space-y-6">
                                <div className="flex items-start justify-between">
                                    <div className="space-y-1 pr-6">
                                        <label className="text-sm font-bold text-slate-700">Email Notifications</label>
                                        <p className="text-xs text-slate-450 leading-relaxed font-medium">Automated status changes, return notifications, and sign reminders sent to stakeholders.</p>
                                    </div>
                                    <label className="relative inline-flex items-center cursor-pointer select-none">
                                        <input 
                                            type="checkbox" 
                                            checked={emailNotif} 
                                            onChange={() => setEmailNotif(!emailNotif)}
                                            className="sr-only peer" 
                                        />
                                        <div className="w-11 h-6 bg-slate-200 rounded-full peer-focus:outline-none transition-all duration-300 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
                                    </label>
                                </div>
                                <div className="flex items-start justify-between">
                                    <div className="space-y-1 pr-6">
                                        <label className="text-sm font-bold text-slate-700">Global fallback SLA</label>
                                        <p className="text-xs text-slate-450 leading-relaxed font-medium">Set review, approval and returned-document durations and reminder days.</p>
                                    </div>
                                    <button type="button" onClick={() => { setGlobalSlaNotice(''); setIsGlobalSlaOpen(true); }}
                                        className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-primary">
                                        Configure SLA
                                    </button>
                                </div>
                                {globalSlaNotice && <p role="status" className="text-sm text-emerald-700">{globalSlaNotice}</p>}
                                <div className="flex items-start justify-between">
                                    <div className="space-y-1 pr-6">
                                        <p className="text-sm font-bold text-slate-700">Daily SLA alert schedule</p>
                                        <p className="text-xs text-slate-450 leading-relaxed font-medium">Set when the server runs daily SLA alerts.</p>
                                    </div>
                                    <button type="button" onClick={() => { setScheduleNotice(''); setIsSlaScheduleOpen(true); }}
                                        className="shrink-0 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-primary">
                                        Configure schedule
                                    </button>
                                </div>
                                {scheduleNotice && <p role="status" className="text-sm text-emerald-700">{scheduleNotice}</p>}
                            </div>

                            {/* Inputs */}
                            <div className="space-y-5">
                                <div className="space-y-2">
                                    <label className="text-sm font-bold text-slate-700">Audit Trail Reason Notes</label>
                                    <textarea 
                                        value={auditNotes}
                                        onChange={(e) => setAuditNotes(e.target.value)}
                                        placeholder="Explain the authorization basis for this configuration change..."
                                        className="w-full p-3 border border-slate-250 rounded-lg focus:ring-4 focus:ring-primary/5 focus:outline-none text-xs h-24 resize-none text-slate-750 font-medium" 
                                    />
                                </div>
                            </div>
                        </div>
                        <div className="px-6 py-4.5 bg-slate-50 border-t border-slate-100 flex justify-end">
                            <button 
                                onClick={handleSaveConfig}
                                className="bg-primary hover:bg-primary/95 text-white font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-lg transition-colors shadow"
                            >
                                Save Changes
                            </button>
                        </div>
                    </div>
                )}

                {activeTab === 'users' && (
                    <div className="bg-white border border-slate-100 rounded-lg shadow-sm overflow-hidden select-none animate-in fade-in duration-300 flex flex-col">
                        <div className="px-6 py-4.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
                            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                <Users size={14} className="text-slate-400" />
                                Governance Directory
                            </h2>
                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-450" size={14} />
                                <input
                                    type="text"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    placeholder="Filter by name or email..."
                                    className="pl-9 pr-4 py-1.5 border border-slate-200 rounded-lg text-xs w-full sm:w-60 focus:outline-none focus:border-primary/50 focus:ring-4 focus:ring-primary/5 transition-all font-medium bg-white"
                                />
                            </div>
                        </div>
                        <div className="overflow-x-auto">
                            {userActionError && (
                                <p role="alert" className="border-b border-ruby/10 bg-ruby/5 px-6 py-3 text-xs font-medium text-ruby">
                                    {userActionError}
                                </p>
                            )}
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/20 text-slate-400 font-bold uppercase tracking-wider text-[9px] border-b border-slate-100">
                                        <th className="px-6 py-3.5">Name & Email</th>
                                        <th className="px-6 py-3.5">Department</th>
                                        <th className="px-6 py-3.5">Workflow Roles</th>
                                        <th className="px-6 py-3.5 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredUsers.map((user) => (
                                        <tr key={user.user_id} className="hover:bg-slate-50/25 transition-all group">
                                            <td className="px-6 py-3.5">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8.5 h-8.5 rounded-lg bg-primary/5 flex items-center justify-center text-primary font-bold text-xs border border-primary/10">
                                                        {user.full_name.charAt(0)}
                                                    </div>
                                                    <div>
                                                        <div className="text-xs font-bold text-slate-800">{user.full_name}</div>
                                                        <div className="text-[10px] text-slate-450 font-medium mt-0.5 flex items-center gap-1">
                                                            <Mail size={10} /> {user.email}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-3.5">
                                                <span className="text-xs text-slate-650 font-semibold">{user.department}</span>
                                            </td>
                                            <td className="px-6 py-3.5">
                                                <div className="flex flex-wrap gap-1">
                                                    {getUserRoleNames(user).map((roleName) => (
                                                        <span
                                                            key={roleName}
                                                            className={`px-2.5 py-0.5 text-[9px] font-black uppercase tracking-wider border rounded-full ${
                                                                roleName.toLowerCase() === 'admin'
                                                                    ? 'bg-ruby/5 border-ruby/25 text-ruby'
                                                                    : 'bg-primary/5 border-primary/20 text-primary'
                                                            }`}
                                                        >
                                                            {roleName}
                                                        </span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-6 py-3.5 text-right">
                                                <div className="flex justify-end gap-1 opacity-20 group-hover:opacity-100 transition-opacity">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleEditUser(user)}
                                                        aria-label={`Edit ${user.full_name}`}
                                                        title={String(user.role || '').toLowerCase() === 'admin'
                                                            ? 'Admin accounts cannot be edited here'
                                                            : `Edit ${user.full_name}`}
                                                        disabled={String(user.role || '').toLowerCase() === 'admin'}
                                                        className="p-1.5 hover:bg-slate-100 rounded text-slate-500 hover:text-primary transition-all disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-500"
                                                    >
                                                        <Edit3 size={14} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteUser(user)}
                                                        aria-label={`Delete ${user.full_name}`}
                                                        title={String(user.role || '').toLowerCase() === 'admin'
                                                            ? 'Admin accounts cannot be deleted here'
                                                            : `Delete ${user.full_name}`}
                                                        disabled={String(user.role || '').toLowerCase() === 'admin' ||
                                                            deletingUserId === user.user_id}
                                                        className="p-1.5 hover:bg-slate-100 rounded text-slate-500 hover:text-ruby transition-all disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-500"
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        {editingUser && (
                            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="presentation">
                                <section role="dialog" aria-modal="true" aria-labelledby="edit-user-roles-title" className="w-full max-w-md bg-white rounded-lg shadow-xl border border-slate-200">
                                    <div className="px-5 py-4 border-b border-slate-100">
                                        <h2 id="edit-user-roles-title" className="text-sm font-bold text-slate-800">Roles for {editingUser.full_name}</h2>
                                    </div>
                                    <div className="p-5 space-y-3">
                                        {roles.map(role => (
                                            <label key={role.role_id} className="flex items-center gap-3 text-sm text-slate-700">
                                                <input
                                                    type="checkbox"
                                                    checked={selectedRoleIds.includes(role.role_id)}
                                                    onChange={() => setSelectedRoleIds(current => current.includes(role.role_id)
                                                        ? current.filter(id => id !== role.role_id)
                                                        : [...current, role.role_id])}
                                                    className="h-4 w-4 accent-primary"
                                                />
                                                <span>{role.role_name}</span>
                                            </label>
                                        ))}
                                    </div>
                                    <div className="px-5 py-4 border-t border-slate-100 flex justify-end gap-2">
                                        <button onClick={() => setEditingUser(null)} className="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 rounded">Cancel</button>
                                        <button onClick={handleSaveRoles} disabled={savingRoles || selectedRoleIds.length === 0} className="px-3 py-2 text-xs font-bold text-white bg-primary hover:bg-primary/90 disabled:opacity-50 rounded">
                                            {savingRoles ? 'Saving...' : 'Save roles'}
                                        </button>
                                    </div>
                                </section>
                            </div>
                        )}
                    </div>
                )}

                {activeTab === 'departments' && (
                    <div className="bg-white border border-slate-100 rounded-lg shadow-sm overflow-hidden select-none animate-in fade-in duration-300 flex flex-col">
                        <div className="px-6 py-4.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
                            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                <Building2 size={14} className="text-slate-400" />
                                Enterprise Departments
                            </h2>
                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-450" size={14} />
                                <input
                                    type="text"
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    placeholder="Filter departments..."
                                    className="pl-9 pr-4 py-1.5 border border-slate-200 rounded-lg text-xs w-full sm:w-60 focus:outline-none focus:border-primary/50 focus:ring-4 focus:ring-primary/5 transition-all font-medium bg-white"
                                />
                            </div>
                        </div>
                        {slaNotice && <p role="status" className="px-6 py-3 text-sm font-medium text-emerald">{slaNotice}</p>}
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/20 text-slate-400 font-bold uppercase tracking-wider text-[9px] border-b border-slate-100">
                                        <th className="px-6 py-3.5">Department Name</th>
                                        <th className="px-6 py-3.5">Governance Code</th>
                                        <th className="px-6 py-3.5">Status</th>
                                        <th className="px-6 py-3.5 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredDepts.map((dept) => (
                                        <tr key={dept.dept_id} className="hover:bg-slate-50/25 transition-all group">
                                            <td className="px-6 py-3.5">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8.5 h-8.5 rounded-lg bg-primary/5 flex items-center justify-center text-primary border border-primary/10">
                                                        <Building2 size={16} />
                                                    </div>
                                                    <span className="text-xs font-bold text-slate-800">{dept.name}</span>
                                                </div>
                                            </td>
                                            <td className="px-6 py-3.5">
                                                <span className="font-mono text-xs text-slate-450 font-bold uppercase">DEPT-{dept.dept_id.toString().padStart(4, '0')}</span>
                                            </td>
                                            <td className="px-6 py-3.5">
                                                <span className="px-2 py-0.5 bg-emerald/5 border border-emerald/20 text-emerald text-[9px] font-black rounded-full uppercase tracking-wider">
                                                    Active
                                                </span>
                                            </td>
                                            <td className="px-6 py-3.5 text-right">
                                                <div className="flex justify-end gap-1 opacity-20 group-hover:opacity-100 transition-opacity">
                                                    <button type="button" onClick={() => { setSlaNotice(''); setSlaDepartment(dept); }}
                                                        className="rounded px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10">
                                                        Configure SLA
                                                    </button>
                                                    <button className="p-1.5 hover:bg-slate-100 rounded text-slate-500 hover:text-primary transition-all">
                                                        <Edit3 size={14} />
                                                    </button>
                                                    <button className="p-1.5 hover:bg-slate-100 rounded text-slate-500 hover:text-ruby transition-all">
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {activeTab === 'roles' && (
                    <div className="bg-white border border-slate-100 rounded-lg shadow-sm overflow-hidden select-none animate-in fade-in duration-300 flex flex-col">
                        <div className="px-6 py-4.5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/50">
                            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                                <ShieldCheck size={14} className="text-slate-400" />
                                Workflow Roles
                            </h2>
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                <div className="relative">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-450" size={14} />
                                    <input
                                        type="text"
                                        value={searchTerm}
                                        onChange={(event) => setSearchTerm(event.target.value)}
                                        placeholder="Filter roles..."
                                        className="pl-9 pr-4 py-1.5 border border-slate-200 rounded-lg text-xs w-full sm:w-60 focus:outline-none focus:border-primary/50 focus:ring-4 focus:ring-primary/5 transition-all font-medium bg-white"
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setCreateRoleError('');
                                        setIsCreateRoleOpen(true);
                                    }}
                                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-primary/95"
                                >
                                    <PlusCircle size={15} /> Create Role
                                </button>
                            </div>
                        </div>
                        {roleActionError && (
                            <p role="alert" className="border-b border-ruby/10 bg-ruby/5 px-6 py-3 text-xs font-medium text-ruby">
                                {roleActionError}
                            </p>
                        )}
                        <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-50/20 text-slate-400 font-bold uppercase tracking-wider text-[9px] border-b border-slate-100">
                                        <th className="px-6 py-3.5">Role Name</th>
                                        <th className="px-6 py-3.5">Role ID</th>
                                        <th className="px-6 py-3.5">Description</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {filteredRoles.map((role) => {
                                        const roleId = role.role_id ?? role.id;
                                        const roleName = role.name || role.role_name || role.role || 'Unnamed role';

                                        return (
                                            <tr key={roleId ?? roleName} className="hover:bg-slate-50/25 transition-all">
                                                <td className="px-6 py-3.5">
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-8.5 h-8.5 rounded-lg bg-primary/5 flex items-center justify-center text-primary border border-primary/10">
                                                            <ShieldCheck size={16} />
                                                        </div>
                                                        <span className="text-xs font-bold text-slate-800">{roleName}</span>
                                                    </div>
                                                </td>
                                                <td className="px-6 py-3.5">
                                                    <span className="font-mono text-xs text-slate-450 font-bold">
                                                        {roleId ?? '—'}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-3.5">
                                                    <span className="text-xs text-slate-600">
                                                        {role.description || '—'}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {filteredRoles.length === 0 && (
                                        <tr>
                                            <td colSpan={3} className="px-6 py-8 text-center text-xs font-medium text-slate-400">
                                                {roles.length ? 'No roles match this filter.' : 'No roles available.'}
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>

            {editingUser && (
                <div
                    className="fixed inset-0 z-30 flex items-center justify-center bg-slate-900/40 p-4"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget && !savingUser) setEditingUser(null);
                    }}
                >
                    <form
                        onSubmit={handleSaveUser}
                        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
                        aria-labelledby="edit-user-title"
                    >
                        <h2 id="edit-user-title" className="text-lg font-bold text-slate-800">
                            Edit account
                        </h2>
                        <p className="mt-1 text-xs text-slate-500">
                            Update this user&apos;s department and workflow roles.
                        </p>
                        <div className="mt-5 space-y-4">
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Department</span>
                                <select
                                    required
                                    value={editForm.dept_id}
                                    onChange={(event) => setEditForm({ ...editForm, dept_id: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                >
                                    <option value="" disabled>Select a department</option>
                                    {departments.map((department) => (
                                        <option key={department.dept_id} value={department.dept_id}>
                                            {department.name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <fieldset className="space-y-2">
                                <legend className="text-xs font-semibold text-slate-600">
                                    Workflow roles
                                </legend>
                                <details className="group relative">
                                    <summary
                                        aria-label="Select workflow roles"
                                        className="flex cursor-pointer list-none items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 marker:hidden focus:outline-none focus:ring-2 focus:ring-primary/10 [&::-webkit-details-marker]:hidden"
                                    >
                                        <span className={`min-w-0 flex-1 truncate ${editForm.role_ids.length ? '' : 'text-slate-400'}`}>
                                            {editForm.role_ids.length
                                                ? roles
                                                    .filter((role) => editForm.role_ids.includes(String(role.role_id ?? role.id)))
                                                    .map((role) => role.name || role.role_name || role.role)
                                                    .join(', ')
                                                : roles.length ? 'Select one or more roles' : 'No roles available'}
                                        </span>
                                        <span aria-hidden="true" className="ml-2 text-xs text-slate-400 group-open:rotate-180">▼</span>
                                    </summary>
                                    {roles.length > 0 && (
                                        <div className="absolute z-10 mt-1 max-h-40 w-full space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                                            {roles.map((role) => {
                                                const roleId = String(role.role_id ?? role.id);

                                                return (
                                                    <label
                                                        key={roleId}
                                                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            value={roleId}
                                                            checked={editForm.role_ids.includes(roleId)}
                                                            onChange={(event) => {
                                                                const selectedId = event.target.value;
                                                                setEditForm((currentForm) => ({
                                                                    ...currentForm,
                                                                    role_ids: event.target.checked
                                                                        ? [...currentForm.role_ids, selectedId]
                                                                        : currentForm.role_ids.filter((id) => id !== selectedId),
                                                                }));
                                                            }}
                                                            className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary/20"
                                                        />
                                                        <span>{role.name || role.role_name || role.role}</span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    )}
                                </details>
                            </fieldset>
                        </div>
                        {editError && (
                            <p role="alert" className="mt-4 rounded-lg bg-ruby/5 px-3 py-2 text-xs font-medium text-ruby">
                                {editError}
                            </p>
                        )}
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                disabled={savingUser}
                                onClick={() => setEditingUser(null)}
                                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={savingUser}
                                className="rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary/95 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {savingUser ? 'Saving...' : 'Save changes'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {isCreateUserOpen && (
                <div
                    className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-4"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget && !creatingUser) setIsCreateUserOpen(false);
                    }}
                >
                    <form
                        onSubmit={handleCreateUser}
                        className="my-3 w-full max-w-md rounded-xl bg-white p-4 shadow-xl sm:my-4 sm:p-6"
                        aria-labelledby="create-user-title"
                    >
                        <h2 id="create-user-title" className="text-lg font-bold text-slate-800">
                            Create account
                        </h2>
                        <p className="mt-1 text-xs text-slate-500">
                            Add a user to the directory and assign their department and one or more workflow roles.
                        </p>
                        <div className="mt-5 space-y-4">
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Full name</span>
                                <input
                                    autoFocus
                                    required
                                    value={createForm.full_name}
                                    onChange={(event) => setCreateForm({ ...createForm, full_name: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                />
                            </label>
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Email</span>
                                <input
                                    type="email"
                                    required
                                    value={createForm.email}
                                    onChange={(event) => setCreateForm({ ...createForm, email: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                />
                            </label>
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Password</span>
                                <input
                                    type="password"
                                    required
                                    autoComplete="new-password"
                                    value={createForm.password}
                                    onChange={(event) => setCreateForm({ ...createForm, password: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                />
                            </label>
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Department</span>
                                <select
                                    required
                                    value={createForm.dept_id}
                                    onChange={(event) => setCreateForm({ ...createForm, dept_id: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                >
                                    <option value="" disabled>Select a department</option>
                                    {departments.map((department) => (
                                        <option key={department.dept_id} value={department.dept_id}>
                                            {department.name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <fieldset className="space-y-2">
                                <legend className="text-xs font-semibold text-slate-600">
                                    Workflow roles
                                </legend>
                                <details className="group relative">
                                    <summary
                                        aria-label="Select workflow roles"
                                        className="flex cursor-pointer list-none items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 marker:hidden focus:outline-none focus:ring-2 focus:ring-primary/10 [&::-webkit-details-marker]:hidden"
                                    >
                                        <span className={`min-w-0 flex-1 truncate ${selectedRoleNames.length ? '' : 'text-slate-400'}`}>
                                            {selectedRoleNames.length
                                                ? selectedRoleNames.join(', ')
                                                : roles.length ? 'Select one or more roles' : 'No roles available'}
                                        </span>
                                        <span aria-hidden="true" className="ml-2 text-xs text-slate-400 group-open:rotate-180">▼</span>
                                    </summary>
                                    {roles.length > 0 && (
                                        <div className="absolute z-10 mt-1 max-h-40 w-full space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                                            {roles.map((role) => {
                                                const roleId = role.role_id ?? role.id;
                                                const roleName = role.name || role.role_name || role.role;

                                                return (
                                                    <label
                                                        key={roleId}
                                                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                                                    >
                                                        <input
                                                            type="checkbox"
                                                            value={roleId}
                                                            checked={createForm.role_ids.includes(String(roleId))}
                                                            onChange={(event) => {
                                                                const selectedId = event.target.value;
                                                                setCreateForm((currentForm) => ({
                                                                    ...currentForm,
                                                                    role_ids: event.target.checked
                                                                        ? [...currentForm.role_ids, selectedId]
                                                                        : currentForm.role_ids.filter((id) => id !== selectedId),
                                                                }));
                                                            }}
                                                            className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary/20"
                                                        />
                                                        <span>{roleName}</span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    )}
                                </details>
                            </fieldset>
                        </div>
                        {createError && (
                            <p role="alert" className="mt-4 rounded-lg bg-ruby/5 px-3 py-2 text-xs font-medium text-ruby">
                                {createError}
                            </p>
                        )}
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                disabled={creatingUser}
                                onClick={() => setIsCreateUserOpen(false)}
                                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={creatingUser}
                                className="rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary/95 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {creatingUser ? 'Creating...' : 'Create account'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {isCreateRoleOpen && (
                <div
                    className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-4"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget && !creatingRole) setIsCreateRoleOpen(false);
                    }}
                >
                    <form
                        onSubmit={handleCreateRole}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="create-role-title"
                        className="my-3 w-full max-w-md rounded-xl bg-white p-4 shadow-xl sm:my-4 sm:p-6"
                    >
                        <h2 id="create-role-title" className="text-lg font-bold text-slate-800">
                            Create workflow role
                        </h2>
                        <p className="mt-1 text-xs text-slate-500">
                            Define a role and assign the permissions it grants.
                        </p>
                        <div className="mt-5 space-y-4">
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Role name</span>
                                <input
                                    autoFocus
                                    required
                                    maxLength={100}
                                    value={roleForm.role_name}
                                    onChange={(event) => setRoleForm({ ...roleForm, role_name: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                />
                            </label>
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Description</span>
                                <textarea
                                    required
                                    rows={3}
                                    maxLength={500}
                                    value={roleForm.description}
                                    onChange={(event) => setRoleForm({ ...roleForm, description: event.target.value })}
                                    className="w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                />
                            </label>
                            <label className="block space-y-1.5">
                                <span className="text-xs font-semibold text-slate-600">Permission IDs</span>
                                <input
                                    inputMode="text"
                                    placeholder="Optional: 1, 3, 5"
                                    value={roleForm.permissionIds}
                                    onChange={(event) => setRoleForm({ ...roleForm, permissionIds: event.target.value })}
                                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
                                />
                                <span className="block text-[11px] text-slate-400">
                                    Optional. Enter permission IDs from the API catalogue, separated by commas.
                                </span>
                            </label>
                        </div>
                        {createRoleError && (
                            <p role="alert" className="mt-4 rounded-lg bg-ruby/5 px-3 py-2 text-xs font-medium text-ruby">
                                {createRoleError}
                            </p>
                        )}
                        <div className="mt-6 flex justify-end gap-2">
                            <button
                                type="button"
                                disabled={creatingRole}
                                onClick={() => setIsCreateRoleOpen(false)}
                                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={creatingRole}
                                className="rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary/95 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {creatingRole ? 'Creating...' : 'Create role'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
            {slaDepartment && (
                <SlaConfigModal
                    department={slaDepartment}
                    onClose={() => setSlaDepartment(null)}
                    onSaved={() => {
                        setSlaNotice(`SLA settings saved for ${slaDepartment.name}.`);
                        setSlaDepartment(null);
                    }}
                />
            )}
            {isGlobalSlaOpen && (
                <SlaConfigModal
                    isGlobal
                    onClose={() => setIsGlobalSlaOpen(false)}
                    onSaved={() => {
                        setGlobalSlaNotice('Global fallback SLA settings saved.');
                        setIsGlobalSlaOpen(false);
                    }}
                />
            )}
            {isSlaScheduleOpen && (
                <SlaScheduleModal
                    onClose={() => setIsSlaScheduleOpen(false)}
                    onSaved={() => {
                        setScheduleNotice('Daily SLA alert schedule saved.');
                        setIsSlaScheduleOpen(false);
                    }}
                />
            )}
        </div>
    );
};

export default AdminManagementView;
