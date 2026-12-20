import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { ApiError, api } from '../lib/api';
import { GroupRankings, type RankingsByGroup } from '../components/GroupRankings';
import { InstrumentRanker } from '../components/InstrumentRanker';
import type { PublicForm, PublicFormField } from '../lib/types';

/** Per-group instrument rankings are sent keyed by group id. */
type AnswerValue = string | string[] | boolean | RankingsByGroup;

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
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          Yes
        </label>
      ) : null}
    </div>
  );
}

export function PublicIntakePage(): JSX.Element {
  const { formSlug = 'registration' } = useParams();
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [done, setDone] = useState<string | null>(null);

  const form = useQuery({
    queryKey: ['public-form', formSlug],
    queryFn: () => api<PublicForm>(`/public/forms/${formSlug}`),
  });

  const submit = useMutation({
    mutationFn: (payload: Record<string, AnswerValue>) =>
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
          submit.mutate(answers);
        }}
      >
        {orderedFields
          .map((field) =>
            field.role === 'groups'
              ? { ...field, type: 'checkbox' as const, options: data.groups.map((g) => ({ value: g.id, label: g.name })) }
              : field,
          )
          .map((field) => (
          <Field
            key={field.key}
            field={field}
            instruments={data.instruments}
            value={answers[field.key]}
            onChange={(next) => setAnswers((prev) => ({ ...prev, [field.key]: next }))}
            {...(perGroup && field.role === 'instruments' && (selectedGroups.length > 0 || groupsField?.required)
              ? { rankingGroups: selectedGroups }
              : {})}
          />
        ))}

        {/* Bots fill hidden inputs; humans never see this one. */}
        <input type="text" name="honeypot" tabIndex={-1} autoComplete="off" className="hidden" />

        {submit.error ? (
          <p className="text-sm text-red-600">
            {submit.error instanceof ApiError ? submit.error.message : 'Could not submit'}
          </p>
        ) : null}

        <button className="btn-primary w-full" type="submit" disabled={submit.isPending}>
          {submit.isPending ? 'Submitting…' : 'Submit registration'}
        </button>
      </form>
    </div>
  );
}
