import { useEffect, useState } from 'react';
import clsx from 'clsx';
import {
  discountCategories,
  discountTypes,
  planKeys,
  tenantStatuses,
  type DiscountCategory,
  type PlanKey,
  type TenantStatus,
} from '@score-assign/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import type {
  AdminDiscountCode,
  AdminPlan,
  AdminTenantDetail,
  AdminTenantSummary,
} from '../lib/types';

const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

function toDateInput(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

function PlanCard({
  plan,
  onSaved,
}: {
  plan: AdminPlan;
  onSaved: (message: string) => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const [priceCents, setPriceCents] = useState(String(plan.priceCents));
  const [active, setActive] = useState(plan.active);
  const [maxSeats, setMaxSeats] = useState(String(plan.limits.maxSeats));
  const [maxParts, setMaxParts] = useState(String(plan.limits.maxParts));
  const [maxMusicians, setMaxMusicians] = useState(String(plan.limits.maxMusicians));
  const [maxSongs, setMaxSongs] = useState(String(plan.limits.maxSongs));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPriceCents(String(plan.priceCents));
    setActive(plan.active);
    setMaxSeats(String(plan.limits.maxSeats));
    setMaxParts(String(plan.limits.maxParts));
    setMaxMusicians(String(plan.limits.maxMusicians));
    setMaxSongs(String(plan.limits.maxSongs));
  }, [plan]);

  const save = useMutation({
    mutationFn: () =>
      api<AdminPlan>(`/admin/plans/${plan.key}`, {
        method: 'PATCH',
        body: {
          priceCents: Number(priceCents),
          active,
          limits: {
            maxSeats: Number(maxSeats),
            maxParts: Number(maxParts),
            maxMusicians: Number(maxMusicians),
            maxSongs: Number(maxSongs),
          },
        },
      }),
    onSuccess: (updated) => {
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'plans'] });
      onSaved(`Saved ${updated.name} plan.`);
    },
    onError: (caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Could not update plan');
    },
  });

  return (
    <form
      className="card space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-maroon">{plan.name}</h3>
          <p className="text-xs text-slate-500">
            {plan.key} · {money(plan.priceCents)} / {plan.interval}
          </p>
        </div>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          Active
        </label>
      </div>

      {error ? (
        <p className="rounded bg-red-50 px-2 py-1 text-xs text-red-700">{error}</p>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label text-xs" htmlFor={`plan-${plan.key}-price`}>
            Price (cents)
          </label>
          <input
            id={`plan-${plan.key}-price`}
            type="number"
            min={0}
            className="input"
            value={priceCents}
            onChange={(e) => setPriceCents(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label text-xs" htmlFor={`plan-${plan.key}-seats`}>
            Max seats
          </label>
          <input
            id={`plan-${plan.key}-seats`}
            type="number"
            min={1}
            className="input"
            value={maxSeats}
            onChange={(e) => setMaxSeats(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label text-xs" htmlFor={`plan-${plan.key}-parts`}>
            Max parts
          </label>
          <input
            id={`plan-${plan.key}-parts`}
            type="number"
            min={1}
            className="input"
            value={maxParts}
            onChange={(e) => setMaxParts(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="label text-xs" htmlFor={`plan-${plan.key}-musicians`}>
            Max musicians
          </label>
          <input
            id={`plan-${plan.key}-musicians`}
            type="number"
            min={1}
            className="input"
            value={maxMusicians}
            onChange={(e) => setMaxMusicians(e.target.value)}
            required
          />
        </div>
        <div className="col-span-2">
          <label className="label text-xs" htmlFor={`plan-${plan.key}-songs`}>
            Max songs
          </label>
          <input
            id={`plan-${plan.key}-songs`}
            type="number"
            min={1}
            className="input"
            value={maxSongs}
            onChange={(e) => setMaxSongs(e.target.value)}
            required
          />
        </div>
      </div>

      <button type="submit" className="btn-primary w-full" disabled={save.isPending}>
        {save.isPending ? 'Saving…' : 'Save plan'}
      </button>
    </form>
  );
}

function TenantDetailPanel({
  tenantId,
  onClose,
  onSaved,
}: {
  tenantId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ['admin', 'tenant', tenantId],
    queryFn: () => api<AdminTenantDetail>(`/admin/tenants/${tenantId}`),
  });

  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<TenantStatus>('trialing');
  const [plan, setPlan] = useState<PlanKey>('free');
  const [maxSeats, setMaxSeats] = useState('1');
  const [maxParts, setMaxParts] = useState('3');
  const [maxMusicians, setMaxMusicians] = useState('10');
  const [maxSongs, setMaxSongs] = useState('1');
  const [currentPeriodEnd, setCurrentPeriodEnd] = useState('');
  const [pendingVerification, setPendingVerification] = useState(false);
  const [verificationNotes, setVerificationNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDirty(false);
  }, [tenantId]);

  useEffect(() => {
    if (!detail.data || dirty) return;
    setStatus(detail.data.status);
    setPlan(detail.data.plan);
    setMaxSeats(String(detail.data.limits.maxSeats));
    setMaxParts(String(detail.data.limits.maxParts));
    setMaxMusicians(String(detail.data.limits.maxMusicians));
    setMaxSongs(String(detail.data.limits.maxSongs));
    setCurrentPeriodEnd(toDateInput(detail.data.currentPeriodEnd));
    setPendingVerification(detail.data.pendingVerification);
    setVerificationNotes(detail.data.verificationNotes ?? '');
    setError(null);
  }, [detail.data, dirty]);

  const verify = useMutation({
    mutationFn: () =>
      api<{ id: string; pendingVerification: boolean }>(`/admin/tenants/${tenantId}/verify-discount`, {
        method: 'POST',
      }),
    onSuccess: () => {
      setError(null);
      setPendingVerification(false);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tenant', tenantId] });
      onSaved('Discount eligibility verified.');
    },
    onError: (caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Could not verify discount');
    },
  });

  const save = useMutation({
    mutationFn: () => {
      const initialPeriodEnd = toDateInput(detail.data?.currentPeriodEnd ?? null);
      return api<AdminTenantDetail>(`/admin/tenants/${tenantId}`, {
        method: 'PATCH',
        body: {
          status,
          plan,
          limits: {
            maxSeats: Number(maxSeats),
            maxParts: Number(maxParts),
            maxMusicians: Number(maxMusicians),
            maxSongs: Number(maxSongs),
          },
          ...(currentPeriodEnd !== initialPeriodEnd
            ? {
                currentPeriodEnd: currentPeriodEnd
                  ? new Date(`${currentPeriodEnd}T00:00:00Z`).toISOString()
                  : null,
              }
            : {}),
          pendingVerification,
          verificationNotes: verificationNotes.trim() || null,
        },
      });
    },
    onSuccess: (updated) => {
      setError(null);
      setDirty(false);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tenant', tenantId] });
      onSaved(`Updated workspace "${updated.name}".`);
    },
    onError: (caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Could not update tenant');
    },
  });

  if (detail.isLoading) {
    return <div className="card text-sm text-slate-500">Loading workspace details…</div>;
  }
  if (detail.isError || !detail.data) {
    return (
      <div className="card text-sm text-red-700">
        Could not load workspace details.
      </div>
    );
  }

  const t = detail.data;

  return (
    <div className="card space-y-4 border-maroon/30">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-semibold text-maroon">{t.name}</h3>
            {t.pendingVerification ? (
              <span className="badge bg-amber-100 text-amber-800">Pending verification</span>
            ) : null}
          </div>
          <p className="text-xs text-slate-600">
            {t.slug}.scoreassign.com · {t.contactEmail}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {t.pendingVerification ? (
            <button
              type="button"
              className="btn-primary"
              disabled={verify.isPending}
              onClick={() => verify.mutate()}
            >
              {verify.isPending ? 'Verifying…' : 'Verify discount'}
            </button>
          ) : null}
          <button type="button" className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 text-sm">
          <h4 className="font-semibold text-slate-800">Subscription &amp; discount</h4>
          <dl className="space-y-1 text-xs text-slate-700">
            <div className="flex justify-between">
              <dt className="text-slate-500">Current limits</dt>
              <dd>
                {t.limits.maxSeats} seats · {t.limits.maxParts} parts · {t.limits.maxMusicians} musicians ·{' '}
                {t.limits.maxSongs} songs
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Trial ends</dt>
              <dd>{t.trialEndsAt ? new Date(t.trialEndsAt).toLocaleDateString() : '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Period ends</dt>
              <dd>{t.currentPeriodEnd ? new Date(t.currentPeriodEnd).toLocaleDateString() : '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Active discount</dt>
              <dd>{t.discountCode ? `${t.discountCode.code} (${t.discountCode.label})` : 'None'}</dd>
            </div>
          </dl>

          {t.subscriptions.length > 0 ? (
            <div className="pt-2">
              <p className="text-xs font-medium text-slate-600">Subscriptions ({t.subscriptions.length})</p>
              <ul className="mt-1 space-y-1 text-xs text-slate-700">
                {t.subscriptions.map((s) => (
                  <li key={s.id} className="rounded bg-slate-50 px-2 py-1">
                    {s.planKey} · {s.status} · {money(s.amountCents)}
                    {s.discountCents > 0 ? ` (−${money(s.discountCents)})` : ''} · {s.provider}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {t.redemptions.length > 0 ? (
            <div className="pt-2">
              <p className="text-xs font-medium text-slate-600">Discount redemptions ({t.redemptions.length})</p>
              <ul className="mt-1 space-y-1 text-xs text-slate-700">
                {t.redemptions.map((r) => (
                  <li key={r.id} className="rounded bg-slate-50 px-2 py-1">
                    {r.code ?? r.discountCodeId}
                    {r.label ? ` (${r.label})` : ''} · {new Date(r.createdAt).toLocaleDateString()}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        <form
          className="space-y-3"
          onChange={() => setDirty(true)}
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <h4 className="text-sm font-semibold text-slate-800">Edit workspace</h4>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label text-xs" htmlFor="tenant-status">
                Status
              </label>
              <select
                id="tenant-status"
                className="input"
                value={status}
                onChange={(e) => setStatus(e.target.value as TenantStatus)}
              >
                {tenantStatuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="tenant-plan">
                Plan
              </label>
              <select
                id="tenant-plan"
                className="input"
                value={plan}
                onChange={(e) => setPlan(e.target.value as PlanKey)}
              >
                {planKeys.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="tenant-seats">
                Max seats
              </label>
              <input
                id="tenant-seats"
                type="number"
                min={1}
                className="input"
                value={maxSeats}
                onChange={(e) => setMaxSeats(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="tenant-parts">
                Max parts
              </label>
              <input
                id="tenant-parts"
                type="number"
                min={1}
                className="input"
                value={maxParts}
                onChange={(e) => setMaxParts(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="tenant-musicians">
                Max musicians
              </label>
              <input
                id="tenant-musicians"
                type="number"
                min={1}
                className="input"
                value={maxMusicians}
                onChange={(e) => setMaxMusicians(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="tenant-songs">
                Max songs
              </label>
              <input
                id="tenant-songs"
                type="number"
                min={1}
                className="input"
                value={maxSongs}
                onChange={(e) => setMaxSongs(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="tenant-period-end">
                Current period end
              </label>
              <input
                id="tenant-period-end"
                type="date"
                className="input"
                value={currentPeriodEnd}
                onChange={(e) => setCurrentPeriodEnd(e.target.value)}
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={pendingVerification}
                  onChange={(e) => setPendingVerification(e.target.checked)}
                />
                Pending verification
              </label>
            </div>
          </div>

          <div>
            <label className="label text-xs" htmlFor="tenant-notes">
              Verification notes
            </label>
            <textarea
              id="tenant-notes"
              rows={2}
              className="input"
              placeholder="Proof reviewed, notes…"
              value={verificationNotes}
              onChange={(e) => setVerificationNotes(e.target.value)}
            />
          </div>

          <button type="submit" className="btn-primary" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save tenant'}
          </button>
        </form>
      </div>
    </div>
  );
}

function DiscountCodeRow({
  item,
  onSaved,
}: {
  item: AdminDiscountCode;
  onSaved: (message: string) => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(item.label);
  const [category, setCategory] = useState<DiscountCategory>(item.category);
  const [type, setType] = useState<'percent' | 'fixed'>(item.type);
  const [value, setValue] = useState(String(item.value));
  const [maxRedemptions, setMaxRedemptions] = useState(
    item.maxRedemptions === null ? '' : String(item.maxRedemptions),
  );
  const [requiresVerification, setRequiresVerification] = useState(item.requiresVerification);
  const [active, setActive] = useState(item.active);
  const [error, setError] = useState<string | null>(null);

  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/admin/discount-codes/${item.id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      setError(null);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'discount-codes'] });
      onSaved(`Updated code ${item.code}.`);
    },
    onError: (caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Could not update discount code');
    },
  });

  if (!editing) {
    return (
      <tr className="border-t border-slate-200 text-sm">
        <td className="px-3 py-2 font-mono font-medium text-maroon">{item.code}</td>
        <td className="px-3 py-2">{item.label}</td>
        <td className="px-3 py-2 capitalize">{item.category}</td>
        <td className="px-3 py-2">
          {item.type === 'percent' ? `${item.value}%` : money(item.value)}
        </td>
        <td className="px-3 py-2 text-xs text-slate-600">
          {item.redemptionCount}
          {item.maxRedemptions !== null ? ` / ${item.maxRedemptions}` : ''}
        </td>
        <td className="px-3 py-2">
          <div className="flex flex-wrap gap-1">
            <span
              className={clsx(
                'badge',
                item.active ? 'bg-green-100 text-green-800' : 'bg-slate-100 text-slate-600',
              )}
            >
              {item.active ? 'Active' : 'Inactive'}
            </span>
            {item.requiresVerification ? (
              <span className="badge bg-amber-100 text-amber-800">Requires verification</span>
            ) : null}
          </div>
        </td>
        <td className="px-3 py-2 text-right">
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              disabled={patch.isPending}
              onClick={() => patch.mutate({ active: !item.active })}
            >
              {item.active ? 'Deactivate' : 'Activate'}
            </button>
            <button
              type="button"
              className="btn-secondary px-2 py-1 text-xs"
              onClick={() => {
                setLabel(item.label);
                setCategory(item.category);
                setType(item.type);
                setValue(String(item.value));
                setMaxRedemptions(item.maxRedemptions === null ? '' : String(item.maxRedemptions));
                setRequiresVerification(item.requiresVerification);
                setActive(item.active);
                setError(null);
                setEditing(true);
              }}
            >
              Edit
            </button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-t border-slate-200 bg-slate-50 text-sm">
      <td colSpan={7} className="p-3">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            patch.mutate({
              label,
              category,
              type,
              value: Number(value),
              maxRedemptions: maxRedemptions.trim() ? Number(maxRedemptions) : null,
              requiresVerification,
              active,
            });
          }}
        >
          {error ? <p className="text-xs text-red-700">{error}</p> : null}
          <div className="grid gap-2 md:grid-cols-5">
            <div>
              <label className="label text-xs">Label</label>
              <input
                className="input"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs">Category</label>
              <select
                className="input"
                value={category}
                onChange={(e) => setCategory(e.target.value as DiscountCategory)}
              >
                {discountCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs">Type</label>
              <select
                className="input"
                value={type}
                onChange={(e) => setType(e.target.value as 'percent' | 'fixed')}
              >
                {discountTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs">
                {type === 'percent' ? 'Percent (1-100)' : 'Cents off'}
              </label>
              <input
                type="number"
                min={1}
                max={type === 'percent' ? 100 : undefined}
                className="input"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs">Max redemptions</label>
              <input
                type="number"
                min={1}
                className="input"
                placeholder="Unlimited"
                value={maxRedemptions}
                onChange={(e) => setMaxRedemptions(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-4 text-xs font-medium text-slate-700">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={requiresVerification}
                  onChange={(e) => setRequiresVerification(e.target.checked)}
                />
                Requires verification
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                Active
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-secondary px-2 py-1 text-xs"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary px-3 py-1 text-xs"
                disabled={patch.isPending}
              >
                {patch.isPending ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </td>
    </tr>
  );
}

export function AdminPage(): JSX.Element {
  const queryClient = useQueryClient();
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New discount code form state
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newCategory, setNewCategory] = useState<DiscountCategory>('promo');
  const [newType, setNewType] = useState<'percent' | 'fixed'>('percent');
  const [newValue, setNewValue] = useState('20');
  const [newMaxRedemptions, setNewMaxRedemptions] = useState('');
  const [newRequiresVerification, setNewRequiresVerification] = useState(false);
  const [newAppliesTo, setNewAppliesTo] = useState<PlanKey[]>(['monthly', 'annual']);
  const [codeError, setCodeError] = useState<string | null>(null);

  const plans = useQuery({
    queryKey: ['admin', 'plans'],
    queryFn: () => api<AdminPlan[]>('/admin/plans'),
  });

  const tenants = useQuery({
    queryKey: ['admin', 'tenants'],
    queryFn: () => api<AdminTenantSummary[]>('/admin/tenants'),
  });

  const codes = useQuery({
    queryKey: ['admin', 'discount-codes'],
    queryFn: () => api<AdminDiscountCode[]>('/admin/discount-codes'),
  });

  const createCode = useMutation({
    mutationFn: () =>
      api('/admin/discount-codes', {
        method: 'POST',
        body: {
          code: newCode.trim().toUpperCase(),
          label: newLabel.trim(),
          category: newCategory,
          type: newType,
          value: Number(newValue),
          appliesToPlanKeys: newAppliesTo,
          maxRedemptions: newMaxRedemptions.trim() ? Number(newMaxRedemptions) : null,
          requiresVerification: newRequiresVerification,
          active: true,
        },
      }),
    onSuccess: () => {
      setCodeError(null);
      setNotice(`Created discount code ${newCode.trim().toUpperCase()}.`);
      setNewCode('');
      setNewLabel('');
      setNewValue('20');
      setNewMaxRedemptions('');
      setNewRequiresVerification(false);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'discount-codes'] });
    },
    onError: (caught) => {
      setCodeError(caught instanceof ApiError ? caught.message : 'Could not create discount code');
    },
  });

  function togglePlanKey(key: PlanKey): void {
    setNewAppliesTo((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  return (
    <div className="space-y-8 pb-20">
      <div>
        <h1 className="text-2xl font-semibold text-maroon">Admin</h1>
        <p className="hint">Manage plans, review workspaces and maintain discount codes.</p>
      </div>

      {notice ? (
        <div className="flex items-center justify-between rounded-md border border-green-300 bg-green-50 px-4 py-2 text-sm text-green-800">
          <span>{notice}</span>
          <button
            type="button"
            className="text-xs underline"
            onClick={() => setNotice(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Plans section */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Plans</h2>
          <p className="hint">
            Limit changes apply to new checkouts; existing tenants keep their stored limits unless edited per-tenant.
          </p>
        </div>
        {plans.isLoading ? (
          <p className="text-sm text-slate-500">Loading plans…</p>
        ) : plans.isError ? (
          <p className="text-sm text-red-700">Could not load plans.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {(plans.data ?? []).map((plan) => (
              <PlanCard key={plan.key} plan={plan} onSaved={setNotice} />
            ))}
          </div>
        )}
      </section>

      {/* Tenants section */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Tenants</h2>
          <p className="hint">Click a workspace row to inspect limits, verify discount eligibility or edit settings.</p>
        </div>
        {tenants.isLoading ? (
          <p className="text-sm text-slate-500">Loading tenants…</p>
        ) : tenants.isError ? (
          <p className="text-sm text-red-700">Could not load tenants.</p>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Slug</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Plan</th>
                  <th className="px-3 py-2">Verification</th>
                </tr>
              </thead>
              <tbody>
                {(tenants.data ?? []).map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setSelectedTenantId(t.id)}
                    className={clsx(
                      'cursor-pointer border-t border-slate-200 text-sm transition hover:bg-champagne/30',
                      selectedTenantId === t.id && 'bg-champagne/50',
                    )}
                  >
                    <td className="px-3 py-2 font-medium text-maroon">{t.name}</td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-600">{t.slug}</td>
                    <td className="px-3 py-2">{t.status}</td>
                    <td className="px-3 py-2">{t.plan}</td>
                    <td className="px-3 py-2">
                      {t.pendingVerification ? (
                        <span className="badge bg-amber-100 text-amber-800">Pending verification</span>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {selectedTenantId ? (
          <TenantDetailPanel
            tenantId={selectedTenantId}
            onClose={() => setSelectedTenantId(null)}
            onSaved={setNotice}
          />
        ) : null}
      </section>

      {/* Discount codes section */}
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Discount codes</h2>
          <p className="hint">Create, edit or deactivate discount codes.</p>
        </div>

        <form
          className="card space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createCode.mutate();
          }}
        >
          <h3 className="text-sm font-semibold text-slate-800">New discount code</h3>
          {codeError ? (
            <p className="rounded bg-red-50 px-3 py-1.5 text-xs text-red-700">{codeError}</p>
          ) : null}
          <div className="grid gap-2 md:grid-cols-6">
            <div>
              <label className="label text-xs" htmlFor="new-code">
                Code
              </label>
              <input
                id="new-code"
                className="input font-mono uppercase"
                placeholder="SPRING25"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="new-label">
                Label
              </label>
              <input
                id="new-label"
                className="input"
                placeholder="Spring Promo"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="new-category">
                Category
              </label>
              <select
                id="new-category"
                className="input"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as DiscountCategory)}
              >
                {discountCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="new-type">
                Type
              </label>
              <select
                id="new-type"
                className="input"
                value={newType}
                onChange={(e) => setNewType(e.target.value as 'percent' | 'fixed')}
              >
                {discountTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label text-xs" htmlFor="new-value">
                {newType === 'percent' ? 'Percent (1-100)' : 'Cents off'}
              </label>
              <input
                id="new-value"
                type="number"
                min={1}
                max={newType === 'percent' ? 100 : undefined}
                className="input"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label text-xs" htmlFor="new-max">
                Max redemptions
              </label>
              <input
                id="new-max"
                type="number"
                min={1}
                className="input"
                placeholder="Unlimited"
                value={newMaxRedemptions}
                onChange={(e) => setNewMaxRedemptions(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700">
              <span className="text-slate-500">Applies to:</span>
              {(['monthly', 'annual'] as const).map((k) => (
                <label key={k} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={newAppliesTo.includes(k)}
                    onChange={() => togglePlanKey(k)}
                  />
                  {k}
                </label>
              ))}
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newRequiresVerification}
                  onChange={(e) => setNewRequiresVerification(e.target.checked)}
                />
                Requires verification
              </label>
            </div>
            <button
              type="submit"
              className="btn-primary"
              disabled={createCode.isPending || !newCode.trim() || !newLabel.trim()}
            >
              {createCode.isPending ? 'Creating…' : 'Create code'}
            </button>
          </div>
        </form>

        {codes.isLoading ? (
          <p className="text-sm text-slate-500">Loading discount codes…</p>
        ) : codes.isError ? (
          <p className="text-sm text-red-700">Could not load discount codes.</p>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2">Label</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2">Value</th>
                  <th className="px-3 py-2">Used</th>
                  <th className="px-3 py-2">Flags</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(codes.data ?? []).map((item) => (
                  <DiscountCodeRow key={item.id} item={item} onSaved={setNotice} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
