import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { GroupRankings, type RankingsByGroup } from '../components/GroupRankings';
import { InstrumentRanker } from '../components/InstrumentRanker';
import type { PublicForm, PublicFormField } from '../lib/types';

/** Per-group instrument rankings are sent keyed by group id. */
type AnswerValue = string | string[] | boolean | RankingsByGroup;

function evenSplit(ids: string[]): Record<string, number> {
  if (ids.length === 0) return {};
  const base = Math.floor(100 / ids.length);
  const remainder = 100 - base * ids.length;
  return Object.fromEntries(ids.map((id, i) => [id, base + (i < remainder ? 1 : 0)]));
}

function collectRankedIds(raw: AnswerValue | undefined, activeGroupIds?: string[]): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === 'string');
  }
  if (raw && typeof raw === 'object') {
    const byGroup = raw as RankingsByGroup;
    const lists = activeGroupIds ? activeGroupIds.map((id) => byGroup[id]) : Object.values(byGroup);
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const id of list) {
        if (!seen.has(id)) {
          seen.add(id);
          merged.push(id);
        }
      }
    }
    return merged;
  }
  return [];
}

function isTruthyAnswer(value: AnswerValue | undefined): boolean {
  if (value === true) return true;
  if (typeof value === 'string') return ['yes', 'true', '1'].includes(value.trim().toLowerCase());
  return false;
}

function Field({
  field,
  instruments,
  value,
  onChange,
  rankingGroups,
}: {
  field: PublicFormField;
  instruments: PublicForm['instruments'];
  value: AnswerValue | undefined;
  onChange(next: AnswerValue): void;
  /** When set, instruments are ranked separately for each of these groups. */
  rankingGroups?: PublicForm['groups'];
}): JSX.Element {
  const id = `field-${field.key}`;

  return (
    <div>
      <label className="label" htmlFor={id}>
        {field.label}
        {field.required ? <span className="text-red-600"> *</span> : null}
      </label>
      {field.helpText ? <p className="hint mb-1">{field.helpText}</p> : null}

      {field.type === 'instrument_ranking' && rankingGroups ? (
        rankingGroups.length === 0 ? (
          <p className="hint">Choose your groups first, then rank your instruments for each one.</p>
        ) : (
          <GroupRankings
            groups={rankingGroups}
            instruments={instruments}
            value={
              Array.isArray(value)
                ? Object.fromEntries(rankingGroups.map((g) => [g.id, value as string[]]))
                : value && typeof value === 'object'
                  ? value
                  : {}
            }
            onChange={onChange}
          />
        )
      ) : null}
      {field.type === 'instrument_ranking' && !rankingGroups ? (
        <InstrumentRanker
          instruments={instruments}
          value={Array.isArray(value) ? value : []}
          onChange={onChange}
        />
      ) : null}

      {field.type === 'longtext' ? (
        <textarea
          id={id}
          className="input min-h-24"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
        />
      ) : null}

      {field.type === 'text' || field.type === 'email' || field.type === 'phone' ? (
        <input
          id={id}
          className="input"
          type={field.type === 'email' ? 'email' : field.type === 'phone' ? 'tel' : 'text'}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          required={field.required}
        />
      ) : null}

      {field.type === 'radio' ? (
        <div className="space-y-1">
          {field.options.map((option) => (
            <label key={option.value} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={field.key}
                value={option.value}
                checked={value === option.value}
                onChange={() => onChange(option.value)}
                required={field.required}
              />
              {option.label}
            </label>
          ))}
        </div>
      ) : null}

      {field.type === 'checkbox' ? (
        <div className="space-y-1">
          {field.options.map((option) => {
            const selected = Array.isArray(value) ? value : [];
            return (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(option.value)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? [...selected, option.value]
                        : selected.filter((v) => v !== option.value),
                    )
                  }
                />
                {option.label}
              </label>
            );
          })}
        </div>
      ) : null}

      {field.type === 'boolean' ? (
        <div className="space-y-1">
          {[
            { value: 'yes', label: field.options[0]?.label || 'Yes' },
            { value: 'no', label: field.options[1]?.label || 'No' },
          ].map((option) => {
            const normalized =
              value === true ? 'yes' : value === false ? 'no' : typeof value === 'string' ? value : '';
            return (
              <label key={option.value} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={field.key}
                  value={option.value}
                  checked={normalized === option.value}
                  onChange={() => onChange(option.value)}
                  required={field.required}
                />
                {option.label}
              </label>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function PublicIntakePage(): JSX.Element {
  const { formSlug = 'registration' } = useParams();
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [doublingSplit, setDoublingSplit] = useState<Record<string, number>>({});
  const [done, setDone] = useState<string | null>(null);

  const form = useQuery({
    queryKey: ['public-form', formSlug],
    queryFn: () => api<PublicForm>(`/public/forms/${formSlug}`),
  });

  // Default printed_part question to "no" once the form loads.
  useEffect(() => {
    const printedField = form.data?.form.fields.find((f) => f.role === 'printed_part');
    if (!printedField) return;
    setAnswers((prev) =>
      prev[printedField.key] === undefined ? { ...prev, [printedField.key]: 'no' } : prev,
    );
  }, [form.data]);

  const instrumentsKey = form.data?.form.fields.find((f) => f.role === 'instruments')?.key;
  const groupsKey =
    form.data && form.data.groups.length > 0
      ? form.data.form.fields.find((f) => f.enabled !== false && f.role === 'groups')?.key
      : undefined;
  const activeGroupIds = useMemo(() => {
    if (!groupsKey || !form.data) return undefined;
    const chosenGroups = answers[groupsKey];
    if (!Array.isArray(chosenGroups)) return [];
    const valid = new Set(form.data.groups.map((g) => g.id));
    return chosenGroups.filter((id): id is string => typeof id === 'string' && valid.has(id));
  }, [answers, groupsKey, form.data]);
  const rankedIds = useMemo(
    () => (instrumentsKey ? collectRankedIds(answers[instrumentsKey], activeGroupIds) : []),
    [answers, instrumentsKey, activeGroupIds],
  );
  const rankedKey = rankedIds.join(',');

  // Keep doublingSplit aligned with currently ranked instruments and summing to 100.
  useEffect(() => {
    if (rankedIds.length < 2) {
      setDoublingSplit({});
      return;
    }
    setDoublingSplit((prev) => {
      const hasAll = rankedIds.every((id) => typeof prev[id] === 'number');
      if (!hasAll) return evenSplit(rankedIds);
      const next: Record<string, number> = {};
      let remaining = 100;
      for (let i = 0; i < rankedIds.length - 1; i += 1) {
        const id = rankedIds[i]!;
        const val = Math.max(0, Math.min(remaining, Math.round(prev[id]!)));
        next[id] = val;
        remaining -= val;
      }
      next[rankedIds[rankedIds.length - 1]!] = remaining;
      return next;
    });
  }, [rankedKey]);

  const updateSplit = (index: number, raw: string): void => {
    const parsed = raw === '' ? 0 : Math.max(0, Math.min(100, Math.round(Number(raw) || 0)));
    setDoublingSplit((prev) => {
      const next = { ...prev };
      const editedId = rankedIds[index]!;
      next[editedId] = parsed;
      const adjustOrder: number[] = [];
      for (let i = rankedIds.length - 1; i >= 0; i -= 1) {
        if (i !== index) adjustOrder.push(i);
      }
      const total = rankedIds.reduce((sum, id) => sum + (next[id] ?? 0), 0);
      let diff = total - 100;
      if (diff > 0) {
        for (const i of adjustOrder) {
          if (diff <= 0) break;
          const id = rankedIds[i]!;
          const current = next[id] ?? 0;
          const take = Math.min(current, diff);
          next[id] = current - take;
          diff -= take;
        }
      } else if (diff < 0 && adjustOrder.length > 0) {
        const targetId = rankedIds[adjustOrder[0]!]!;
        next[targetId] = (next[targetId] ?? 0) + -diff;
      }
      return next;
    });
  };

  const submit = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api<{ message: string }>(`/public/forms/${formSlug}/responses`, {
        method: 'POST',
        body: { answers: payload, honeypot: '' },
      }),
    onSuccess: (result) => setDone(result.message),
  });

  if (form.isLoading) {
    return <div className="grid min-h-screen place-items-center text-sm text-slate-500">Loading form…</div>;
  }

  if (form.error) {
    const message = form.error instanceof ApiError ? form.error.message : 'This form is unavailable.';
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="card max-w-md text-center">
          <h1 className="text-lg font-semibold">Registration unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">{message}</p>
        </div>
      </div>
    );
  }

  const data = form.data!;
  const visibleFields = data.form.fields.filter(
    (field) => field.enabled !== false && (field.role !== 'groups' || data.groups.length > 0),
  );
  const groupsField = visibleFields.find((field) => field.role === 'groups');
  const instrumentsField = visibleFields.find((field) => field.role === 'instruments');
  // With groups to choose from, each chosen group gets its own ranking,
  // shown right after the group choice.
  const perGroup = Boolean(groupsField && instrumentsField);
  const chosen = groupsField ? answers[groupsField.key] : undefined;
  const selectedGroups = data.groups.filter((g) => Array.isArray(chosen) && chosen.includes(g.id));
  const orderedFields = (
    perGroup && groupsField && instrumentsField
      ? visibleFields.flatMap((field) =>
          field === instrumentsField ? [] : field === groupsField ? [groupsField, instrumentsField] : [field],
        )
      : visibleFields
  ).filter((field) => field.enabled !== false);

  const doublingField = visibleFields.find((field) => field.role === 'doubling');
  const showDoublingSplit =
    Boolean(doublingField) &&
    isTruthyAnswer(doublingField ? answers[doublingField.key] : undefined) &&
    rankedIds.length >= 2;
  const splitTotal = rankedIds.reduce((sum, id) => sum + (doublingSplit[id] ?? 0), 0);
  const instrumentName = (id: string): string =>
    data.instruments.find((i) => i.id === id)?.name ?? 'Instrument';

  if (done) {
    return (
      <div className="grid min-h-screen place-items-center px-4">
        <div className="card max-w-md text-center">
          <h1 className="text-lg font-semibold">You are registered</h1>
          <p className="mt-2 text-sm text-slate-600">{done}</p>
          <p className="hint mt-3">
            Already registered with this email? We have emailed you a link. Your changes take effect
            once you open it.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <header className="mb-6">
        <p className="text-sm text-slate-500">{data.tenant.name}</p>
        <h1 className="text-2xl font-semibold">{data.form.title}</h1>
        {data.form.description ? (
          <p className="mt-2 text-sm text-slate-600">{data.form.description}</p>
        ) : null}
      </header>

      <form
        className="card space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          const payload: Record<string, unknown> = { ...answers };
          if (showDoublingSplit) {
            payload.doublingSplit = rankedIds.map((instrumentId) => ({
              instrumentId,
              percent: doublingSplit[instrumentId] ?? 0,
            }));
          } else {
            delete payload.doublingSplit;
          }
          submit.mutate(payload);
        }}
      >
        {orderedFields
          .map((field) =>
            field.role === 'groups'
              ? { ...field, type: 'checkbox' as const, options: data.groups.map((g) => ({ value: g.id, label: g.name })) }
              : field,
          )
          .map((field) => (
            <div key={field.key} className="space-y-3">
              <Field
                field={field}
                instruments={data.instruments}
                value={answers[field.key]}
                onChange={(next) => setAnswers((prev) => ({ ...prev, [field.key]: next }))}
                {...(perGroup && field.role === 'instruments' && (selectedGroups.length > 0 || groupsField?.required)
                  ? { rankingGroups: selectedGroups }
                  : {})}
              />
              {field.role === 'doubling' && showDoublingSplit ? (
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-700">
                    Preferred doubling split (%)
                  </p>
                  <p className="hint mb-2">
                    Share of parts you&rsquo;d like on each instrument. Whole numbers totaling 100%.
                  </p>
                  <div className="space-y-2">
                    {rankedIds.map((instrumentId, index) => (
                      <div key={instrumentId} className="flex items-center justify-between gap-3">
                        <label
                          className="text-sm text-slate-700"
                          htmlFor={`split-${instrumentId}`}
                        >
                          {instrumentName(instrumentId)}
                        </label>
                        <div className="flex items-center gap-1">
                          <input
                            id={`split-${instrumentId}`}
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            className="input w-20 text-right"
                            value={doublingSplit[instrumentId] ?? 0}
                            onChange={(e) => updateSplit(index, e.target.value)}
                          />
                          <span className="text-sm text-slate-600">%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p
                    className={`mt-2 text-right text-xs font-medium ${
                      splitTotal === 100 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    Total: {splitTotal}%{splitTotal !== 100 ? ' (must equal 100%)' : ''}
                  </p>
                </div>
              ) : null}
            </div>
          ))}

        {/* Bots fill hidden inputs; humans never see this one. */}
        <input type="text" name="honeypot" tabIndex={-1} autoComplete="off" className="hidden" />

        {submit.error ? (
          <p className="text-sm text-red-600">
            {submit.error instanceof ApiError ? submit.error.message : 'Could not submit'}
          </p>
        ) : null}

        <button
          className="btn-primary w-full"
          type="submit"
          disabled={submit.isPending || (showDoublingSplit && splitTotal !== 100)}
        >
          {submit.isPending ? 'Submitting…' : 'Submit registration'}
        </button>
      </form>
    </div>
  );
}
