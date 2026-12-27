import React from 'react';
import { Mail, ShieldCheck, User } from 'lucide-react';
import SignaturePad from '../components/SignaturePad';
import { getUserRoles } from '../utils/userRoles';

const ProfileView = ({ currentUser }) => {
    const roles = getUserRoles(currentUser);

    return (
      <div className="flex-1 overflow-y-auto bg-[#F8FAFC]">
        <main className="mx-auto max-w-4xl space-y-6 px-6 py-8 md:px-8">
            <header>
                <h1 className="text-xl font-black tracking-tight text-slate-800">Your Profile</h1>
                <p className="mt-1 text-sm text-slate-500">
                    View your account details and manage the signature used when signing documents.
                </p>
            </header>

            <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
                <h2 className="mb-4 text-xs font-black uppercase tracking-widest text-slate-400">
                    Account details
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <User size={17} />
                        </span>
                        <div>
                            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Name</p>
                            <p className="text-sm font-bold text-slate-700">{currentUser.full_name || 'Not provided'}</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Mail size={17} />
                        </span>
                        <div>
                            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Email</p>
                            <p className="text-sm font-bold text-slate-700">{currentUser.email || 'Not provided'}</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <ShieldCheck size={17} />
                        </span>
                        <div>
                            <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Role</p>
                            <p className="text-sm font-bold text-slate-700">{roles.join(', ') || 'Not provided'}</p>
                        </div>
                    </div>
                    <div>
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Department</p>
                        <p className="mt-1 text-sm font-bold text-slate-700">{currentUser.dept || 'Not provided'}</p>
                    </div>
                </div>
            </section>

            <section>
                <SignaturePad
                    userId={currentUser.user_id}
                    profileMode
                    onSave={() => {}}
                />
            </section>

            <p className="text-[11px] leading-relaxed text-slate-400">
                Updating your saved signature affects future signing only. Signatures already applied to documents are not changed.
            </p>
        </main>
      </div>
    );
};

export default ProfileView;
