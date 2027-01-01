import { useState, type FormEvent } from 'react';
import {
  invitableRoles,
  roleLabels,
  type InvitableRole,
  type TenantRole,
} from '@score-assign/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { useSession } from '../auth/SessionContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type { TenantMember, TenantMembersResponse } from '../lib/types';

export function TeamPage(): JSX.Element {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const currentRole = session?.user.role;
  const currentUserId = session?.user.id;
  const isOwner = currentRole === 'owner';

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<InvitableRole>('assistant');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TenantMember | null>(null);

  const team = useQuery({
    queryKey: ['tenant-admin', 'members'],
    queryFn: () => api<TenantMembersResponse>('/tenant-admin/members'),
  });

  const invalidate = (): void => {
    void queryClient.invalidateQueries({ queryKey: ['tenant-admin', 'members'] });
  };

  const sendInvite = useMutation({
    mutationFn: (payload: { email: string; role: InvitableRole }) =>
      api('/tenant-admin/invites', { method: 'POST', body: payload }),
    onSuccess: (_data, vars) => {
      setEmail('');
      setError(null);
      setNotice(`Invitation sent to ${vars.email} as ${roleLabels[vars.role]}.`);
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : 'Could not send invitation');
    },
  });

  const updateRole = useMutation({
    mutationFn: ({ userId, nextRole }: { userId: string; nextRole: InvitableRole }) =>
      api<TenantMember>(`/tenant-admin/members/${userId}`, {
        method: 'PATCH',
        body: { role: nextRole },
      }),
    onSuccess: (updated) => {
      setError(null);
      setNotice(`Updated ${updated.name}'s role to ${roleLabels[updated.role]}.`);
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : 'Could not update member role');
    },
  });

  const removeMember = useMutation({
    mutationFn: (userId: string) =>
      api(`/tenant-admin/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      const removedName = removing?.name ?? 'Member';
      setRemoving(null);
      setError(null);
      setNotice(`Removed ${removedName} from the workspace.`);
      invalidate();
    },
    onError: (caught) => {
      setRemoving(null);
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : 'Could not remove member');
    },
  });

  const revokeInvite = useMutation({
    mutationFn: (inviteId: string) =>
      api(`/tenant-admin/invites/${inviteId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setError(null);
      setNotice('Pending invitation revoked.');
      invalidate();
    },
    onError: (caught) => {
      setNotice(null);
      setError(caught instanceof ApiError ? caught.message : 'Could not revoke invitation');
    },
  });

  function onInviteSubmit(event: FormEvent): void {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    sendInvite.mutate({ email: trimmed, role });
  }

  const editableRoles: readonly InvitableRole[] = isOwner
    ? invitableRoles
    : invitableRoles.filter((r) => r !== 'admin');

  function canModifyMember(member: TenantMember): boolean {
    if (member.role === 'owner') return false;
    if (!isOwner && member.role === 'admin') return false;
    return true;
  }

  const seats = team.data?.seats;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Team</h1>
          <p className="hint">
            Invite staff and manage member roles for {session?.tenant.name}.
          </p>
        </div>
        {seats ? (
          <p className="text-sm text-slate-600">
            <span className="font-medium text-charcoal">
              {seats.used} / {seats.limit}
            </span>{' '}
            musician seats used (staff-only accounts don&rsquo;t consume seats)
          </p>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
          {notice}
        </div>
      ) : null}

      <section className="card space-y-4">
        <div>
          <h2 className="text-base font-semibold">Invite a team member</h2>
          <p className="hint">
            Assistants manage musicians, programs, forms, and assignments. Librarians manage the
            music library and PDFs.
          </p>
        </div>
        <form className="flex flex-wrap items-end gap-3" onSubmit={onInviteSubmit}>
          <div className="min-w-[240px] flex-1">
            <label className="label" htmlFor="invite-email">
              Email address
            </label>
            <input
              id="invite-email"
              type="email"
              required
              className="input"
              placeholder="colleague@example.org"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
          <div className="w-48">
            <label className="label" htmlFor="invite-role">
              Role
            </label>
            <select
              id="invite-role"
              className="input"
              value={role}
              onChange={(event) => setRole(event.target.value as InvitableRole)}
            >
              {invitableRoles.map((r) => (
                <option key={r} value={r}>
                  {roleLabels[r]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn-primary" disabled={sendInvite.isPending}>
            {sendInvite.isPending ? 'Sending…' : 'Send invite'}
          </button>
        </form>
      </section>

      <section className="card space-y-4">
        <h2 className="text-base font-semibold">Members</h2>
        {team.isLoading ? (
          <p className="text-sm text-slate-500">Loading members…</p>
        ) : team.isError ? (
          <p className="text-sm text-red-700">Could not load team members.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Email</th>
                  <th className="py-2 pr-4">Role</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(team.data?.members ?? []).map((member) => {
                  const modifiable = canModifyMember(member);
                  const canRemove = modifiable && member.id !== currentUserId;
                  return (
                    <tr key={member.id}>
                      <td className="py-2.5 pr-4 font-medium text-charcoal">
                        {member.name}
                        {member.id === currentUserId ? (
                          <span className="ml-2 text-xs font-normal text-slate-500">(you)</span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-600">
                        <span>{member.email}</span>
                        {member.isMusician ? (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                            Musician
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-4">
                        {modifiable ? (
                          <select
                            aria-label={`Role for ${member.name}`}
                            className="input w-40 py-1 text-sm"
                            value={member.role}
                            disabled={updateRole.isPending}
                            onChange={(event) =>
                              updateRole.mutate({
                                userId: member.id,
                                nextRole: event.target.value as InvitableRole,
                              })
                            }
                          >
                            {editableRoles.map((r) => (
                              <option key={r} value={r}>
                                {roleLabels[r]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="badge bg-champagne text-maroon">
                            {roleLabels[member.role as TenantRole] ?? member.role}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {canRemove ? (
                          <button
                            type="button"
                            className="rounded-md border border-red-300 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                            onClick={() => setRemoving(member)}
                          >
                            Remove
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card space-y-4">
        <h2 className="text-base font-semibold">Pending invitations</h2>
        {(team.data?.pendingInvites ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">No pending invitations.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {(team.data?.pendingInvites ?? []).map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-charcoal">{invite.email}</span>
                  <span className="badge bg-champagne text-maroon">
                    {roleLabels[invite.role as TenantRole] ?? invite.role}
                  </span>
                  {invite.expiresAt ? (
                    <span className="text-xs text-slate-500">
                      Expires {new Date(invite.expiresAt).toLocaleDateString()}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  disabled={revokeInvite.isPending}
                  onClick={() => revokeInvite.mutate(invite.id)}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {removing ? (
        <ConfirmDialog
          title="Remove team member?"
          confirmLabel="Remove member"
          busy={removeMember.isPending}
          onConfirm={() => removeMember.mutate(removing.id)}
          onCancel={() => setRemoving(null)}
        >
          Remove <span className="font-medium">{removing.name}</span> ({removing.email}) from{' '}
          {session?.tenant.name}? They will lose access to this workspace.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
