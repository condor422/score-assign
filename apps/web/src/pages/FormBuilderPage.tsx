import { useEffect, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ApiError, api } from '../lib/api';
import { useSession } from '../auth/SessionContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CopyLinkButton } from '../components/CopyLinkButton';
import { GripIcon } from '../components/Icons';
import type { FormSummary, PublicFormField } from '../lib/types';

interface FormDefinition {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  status: 'draft' | 'open' | 'closed';
  confirmationMessage: string | null;
  fields: PublicFormField[];
}

interface FormResponseSummary {
  id: string;
  answers: Record<string, unknown>;
}

const fieldTypeLabels: Record<PublicFormField['type'], string> = {
  text: 'Short text',
  longtext: 'Paragraph',
  email: 'Email',
  phone: 'Phone',
  radio: 'Choose one',
  checkbox: 'Choose many',
  instrument_ranking: 'Rank instruments',
  boolean: 'Yes / no',
};

const allFieldTypes = Object.keys(fieldTypeLabels) as PublicFormField['type'][];
const REQUIRED_ROLES = new Set(['name', 'email', 'instruments', 'printed_part']);
const OPTIONAL_ROLES = ['phone', 'doubling', 'experience', 'difficulty', 'notes', 'groups'] as const;

function isRequiredRole(role: string | null): boolean {
  return role !== null && REQUIRED_ROLES.has(role);
}

function hasOptionsEditor(field: PublicFormField): boolean {
  return (
    (field.type === 'radio' || field.type === 'checkbox' || field.type === 'boolean') &&
    field.role !== 'groups'
  );
}

function getOptionValidationError(field: PublicFormField): string | null {
  if (
    (field.type === 'radio' || field.type === 'checkbox') &&
    field.required &&
    field.enabled !== false &&
    field.options.length === 0
  ) {
    return 'Add at least one option for a required question.';
  }
  const seen = new Set<string>();
  for (const option of field.options) {
    const value = option.value.trim();
    const label = option.label.trim();
    if (!value || !label) {
      return 'Every option must have a non-empty label and value.';
    }
    if (seen.has(value)) {
      return `Option values must be unique ("${value}" is duplicated).`;
    }
    seen.add(value);
  }
  return null;
}

function generateUniqueKey(label: string, existingKeys: Set<string>): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const base = (/^[a-z]/.test(slug) ? slug : slug ? `q_${slug}` : 'question').slice(0, 50);
  if (!existingKeys.has(base)) return base;
  let suffix = 2;
  while (existingKeys.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

function hasAnswerValue(value: unknown): boolean {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

const questionCollisionDetection: CollisionDetection = (args) => {
  if (args.pointerCoordinates) {
    return closestCenter(args);
  }
  const initialTop = args.active.rect.current.initial?.top;
  if (initialTop === undefined || args.collisionRect.top === initialTop) {
    return closestCenter(args);
  }
  const movingDown = args.collisionRect.top > initialTop;
  const collisions = [];
  for (const droppableContainer of args.droppableContainers) {
    const rect = args.droppableRects.get(droppableContainer.id);
    if (!rect) continue;
    const distance = movingDown
      ? Math.abs(args.collisionRect.bottom - rect.bottom)
      : Math.abs(args.collisionRect.top - rect.top);
    collisions.push({
      id: droppableContainer.id,
      data: { droppableContainer, value: distance },
    });
  }
  return collisions.sort((a, b) => a.data.value - b.data.value);
};

interface SortableQuestionCardProps {
  field: PublicFormField;
  index: number;
  isOpen: boolean;
  checkingDelete: boolean;
  onToggle(): void;
  onUpdateField(index: number, patch: Partial<PublicFormField>): void;
  onUpdateOption(
    fieldIndex: number,
    optionIndex: number,
    patch: Partial<{ value: string; label: string }>,
  ): void;
  onAddOption(fieldIndex: number): void;
  onRemoveOption(fieldIndex: number, optionIndex: number): void;
  onDeleteClick(field: PublicFormField): void;
}

function SortableQuestionCard({
  field,
  index,
  isOpen,
  checkingDelete,
  onToggle,
  onUpdateField,
  onUpdateOption,
  onAddOption,
  onRemoveOption,
  onDeleteClick,
}: SortableQuestionCardProps): JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: field.key,
  });

  const disabled = field.enabled === false;
  const requiredRole = isRequiredRole(field.role);
  const showOptions = hasOptionsEditor(field);
  const optionError = showOptions ? getOptionValidationError(field) : null;
  const displayLabel = field.label.trim() || 'Untitled question';

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx(isDragging && 'relative z-10')}
    >
      <div
        className={clsx(
          'card overflow-hidden border-l-[5px] border-l-gold p-0 transition duration-150',
          isDragging
            ? 'shadow-lg ring-1 ring-gold/50'
            : 'shadow-md hover:-translate-y-0.5 hover:scale-[1.005] hover:shadow-lg',
        )}
      >
        <div
          className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 px-4 py-3 ${disabled ? 'bg-slate-50 opacity-60' : ''}`}
          onClick={onToggle}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              className="cursor-grab touch-none rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-charcoal active:cursor-grabbing"
              aria-label={`Reorder ${displayLabel}`}
              onClick={(e) => e.stopPropagation()}
              {...attributes}
              {...listeners}
            >
              <GripIcon />
            </button>
            <button
              type="button"
              aria-expanded={isOpen}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              onClick={(e) => {
                e.stopPropagation();
                onToggle();
              }}
            >
              <span aria-hidden="true" className="text-slate-500">
                {isOpen ? '▾' : '▸'}
              </span>
              <span
                className={`truncate font-medium ${field.label.trim() ? 'text-slate-900' : 'italic text-slate-400'}`}
              >
                {displayLabel}
              </span>
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="badge bg-slate-100 text-slate-700">{fieldTypeLabels[field.type]}</span>
            {field.role ? (
              <span
                className="badge bg-blue-100 text-blue-800"
                title="Used by the assignment engine"
              >
                {field.role}
              </span>
            ) : null}
            {field.required ? (
              <span className="badge bg-amber-100 text-amber-800">Required</span>
            ) : null}
            {disabled ? (
              <span className="badge bg-slate-200 text-slate-600">Disabled</span>
            ) : null}
            {!requiredRole ? (
              <button
                type="button"
                className="text-red-600 underline disabled:opacity-50"
                disabled={checkingDelete}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteClick(field);
                }}
              >
                {checkingDelete ? 'Checking…' : 'Delete'}
              </button>
            ) : null}
          </div>
        </div>

        {isOpen ? (
          <div className="space-y-3 border-t border-slate-100 px-4 py-3">
            <div>
              <label className="label" htmlFor={`field-label-${field.key}`}>
                Question label
              </label>
              <input
                id={`field-label-${field.key}`}
                className="input font-medium"
                value={field.label}
                onChange={(e) => onUpdateField(index, { label: e.target.value })}
              />
            </div>
            <div>
              <label className="label" htmlFor={`field-help-${field.key}`}>
                Help text (optional)
              </label>
              <input
                id={`field-help-${field.key}`}
                className="input text-sm"
                value={field.helpText ?? ''}
                onChange={(e) => onUpdateField(index, { helpText: e.target.value })}
              />
            </div>

            <div className="flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(e) => onUpdateField(index, { required: e.target.checked })}
                />
                Required
              </label>
              {!requiredRole ? (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!disabled}
                    onChange={(e) => onUpdateField(index, { enabled: e.target.checked })}
                  />
                  Enabled
                </label>
              ) : null}
            </div>

            {showOptions ? (
              <div className="space-y-2 border-t border-slate-100 pt-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-600">Options</span>
                  <button
                    type="button"
                    className="text-xs font-medium text-teal underline"
                    onClick={() => onAddOption(index)}
                  >
                    Add option
                  </button>
                </div>
                {field.options.length > 0 ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                      <div>
                        <div className="text-xs font-medium text-slate-700">Label</div>
                        <div className="text-[11px] text-slate-500">Shown to musicians</div>
                      </div>
                      <div>
                        <div className="text-xs font-medium text-slate-700">Value</div>
                        <div className="text-[11px] text-slate-500">
                          Submitted answer, e.g. <code className="font-mono">yes</code>
                        </div>
                      </div>
                      <div className="w-12" aria-hidden="true" />
                    </div>
                    {field.options.map((option, optionIndex) => (
                      <div
                        key={optionIndex}
                        className="grid grid-cols-[1fr_1fr_auto] items-center gap-2"
                      >
                        <input
                          className="input text-sm"
                          aria-label="Option label"
                          value={option.label}
                          onChange={(e) =>
                            onUpdateOption(index, optionIndex, { label: e.target.value })
                          }
                        />
                        <input
                          className="input text-sm"
                          aria-label="Option value"
                          value={option.value}
                          onChange={(e) =>
                            onUpdateOption(index, optionIndex, { value: e.target.value })
                          }
                        />
                        <button
                          type="button"
                          className="w-12 text-right text-xs text-red-600 underline"
                          onClick={() => onRemoveOption(index, optionIndex)}
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                {optionError ? <p className="text-xs text-red-600">{optionError}</p> : null}
              </div>
            ) : null}

            {field.role === 'groups' ? (
              <p className="hint">
                Musicians choose from your workspace groups; their answers set their groups.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function FormBuilderPage(): JSX.Element {
  const queryClient = useQueryClient();
  const { session } = useSession();
  const [draft, setDraft] = useState<FormDefinition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const [openKeys, setOpenKeys] = useState<Set<string>>(new Set());
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<PublicFormField['type']>('text');
  const [newRequired, setNewRequired] = useState(false);
  const [newRole, setNewRole] = useState('');

  const [checkingDeleteKey, setCheckingDeleteKey] = useState<string | null>(null);
  const [deletingField, setDeletingField] = useState<{
    field: PublicFormField;
    responseCount: number;
  } | null>(null);

  const forms = useQuery({ queryKey: ['forms'], queryFn: () => api<FormSummary[]>('/forms') });
  const formId = forms.data?.[0]?.id ?? null;
  const definition = useQuery({
    queryKey: ['form', formId],
    queryFn: () => api<FormDefinition>(`/forms/${formId}`),
    enabled: Boolean(formId),
  });

  useEffect(() => {
    if (definition.data) {
      setDraft({
        ...definition.data,
        fields: definition.data.fields.map((f) => ({ ...f, enabled: f.enabled !== false })),
      });
    }
  }, [definition.data]);

  const save = useMutation({
    mutationFn: (next: FormDefinition) =>
      api<FormDefinition>(`/forms/${next.id}`, {
        method: 'PUT',
        body: {
          title: next.title,
          slug: next.slug,
          description: next.description,
          status: next.status,
          confirmationMessage: next.confirmationMessage,
          fields: next.fields.map((field) => ({
            ...field,
            options: field.options.map((o) => ({ value: o.value.trim(), label: o.label.trim() })),
          })),
        },
      }),
    onSuccess: () => {
      setError(null);
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: ['forms'] });
    },
    onError: (caught) => {
      setSaved(false);
      setError(caught instanceof ApiError ? caught.message : 'Could not save the form');
    },
  });

  if (!draft) return <p className="hint">Loading form…</p>;

  const update = (patch: Partial<FormDefinition>): void => {
    setSaved(false);
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const updateField = (index: number, patch: Partial<PublicFormField>): void => {
    setSaved(false);
    setDraft((prev) =>
      prev
        ? { ...prev, fields: prev.fields.map((f, i) => (i === index ? { ...f, ...patch } : f)) }
        : prev,
    );
  };

  const updateOption = (
    fieldIndex: number,
    optionIndex: number,
    patch: Partial<{ value: string; label: string }>,
  ): void => {
    setSaved(false);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            fields: prev.fields.map((field, i) =>
              i === fieldIndex
                ? {
                    ...field,
                    options: field.options.map((option, j) =>
                      j === optionIndex ? { ...option, ...patch } : option,
                    ),
                  }
                : field,
            ),
          }
        : prev,
    );
  };

  const addOption = (fieldIndex: number): void => {
    setSaved(false);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            fields: prev.fields.map((field, i) =>
              i === fieldIndex
                ? { ...field, options: [...field.options, { value: '', label: '' }] }
                : field,
            ),
          }
        : prev,
    );
  };

  const removeOption = (fieldIndex: number, optionIndex: number): void => {
    setSaved(false);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            fields: prev.fields.map((field, i) =>
              i === fieldIndex
                ? { ...field, options: field.options.filter((_, j) => j !== optionIndex) }
                : field,
            ),
          }
        : prev,
    );
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setSaved(false);
    setDraft((prev) => {
      if (!prev) return prev;
      const from = prev.fields.findIndex((f) => f.key === String(active.id));
      const to = prev.fields.findIndex((f) => f.key === String(over.id));
      if (from < 0 || to < 0) return prev;
      const next = arrayMove(prev.fields, from, to);
      return { ...prev, fields: next.map((field, order) => ({ ...field, order })) };
    });
  };

  const groupsIndex = draft.fields.findIndex((field) => field.role === 'groups');
  const toggleGroupsQuestion = (): void => {
    setSaved(false);
    setDraft((prev) => {
      if (!prev) return prev;
      const fields =
        groupsIndex >= 0
          ? prev.fields.filter((_, i) => i !== groupsIndex)
          : [
              ...prev.fields,
              {
                key: generateUniqueKey('groups', new Set(prev.fields.map((f) => f.key))),
                label: 'Which groups do you play in?',
                helpText: 'Choose every group you play in.',
                type: 'checkbox' as const,
                role: 'groups' as const,
                required: false,
                enabled: true,
                options: [],
                order: prev.fields.length,
              },
            ];
      return { ...prev, fields: fields.map((field, order) => ({ ...field, order })) };
    });
  };

  const claimedRoles = new Set(
    draft.fields.filter((f) => f.enabled !== false && f.role).map((f) => f.role as string),
  );
  const availableRoles = OPTIONAL_ROLES.filter((role) => !claimedRoles.has(role));
  const selectedRole = availableRoles.includes(newRole as (typeof OPTIONAL_ROLES)[number])
    ? newRole
    : '';

  const handleAddQuestion = (event: React.FormEvent): void => {
    event.preventDefault();
    const trimmedLabel = newLabel.trim();
    if (!trimmedLabel) return;

    const existingKeys = new Set(draft.fields.map((f) => f.key));
    const key = generateUniqueKey(trimmedLabel, existingKeys);
    const role = selectedRole || null;
    const fieldType: PublicFormField['type'] = role === 'groups' ? 'checkbox' : newType;
    const options =
      fieldType === 'boolean'
        ? [
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]
        : (fieldType === 'radio' || fieldType === 'checkbox') && role !== 'groups'
          ? [{ value: '', label: '' }]
          : [];

    setSaved(false);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            fields: [
              ...prev.fields,
              {
                key,
                label: trimmedLabel,
                helpText: null,
                type: fieldType,
                role,
                required: newRequired,
                enabled: true,
                options,
                order: prev.fields.length,
              },
            ],
          }
        : prev,
    );
    setOpenKeys((prev) => new Set(prev).add(key));
    setNewLabel('');
    setNewType('text');
    setNewRequired(false);
    setNewRole('');
  };

  const handleDeleteClick = async (field: PublicFormField): Promise<void> => {
    setCheckingDeleteKey(field.key);
    setError(null);
    try {
      const responses = await api<FormResponseSummary[]>(`/forms/${draft.id}/responses`);
      const responseCount = responses.filter((r) => hasAnswerValue(r.answers?.[field.key])).length;
      setDeletingField({ field, responseCount });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not check existing responses');
    } finally {
      setCheckingDeleteKey(null);
    }
  };

  const confirmDelete = (): void => {
    if (!deletingField) return;
    const keyToDelete = deletingField.field.key;
    setSaved(false);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            fields: prev.fields
              .filter((f) => f.key !== keyToDelete)
              .map((field, order) => ({ ...field, order })),
          }
        : prev,
    );
    setOpenKeys((prev) => {
      if (!prev.has(keyToDelete)) return prev;
      const next = new Set(prev);
      next.delete(keyToDelete);
      return next;
    });
    setDeletingField(null);
  };

  const handleSave = (): void => {
    const invalidFields: Array<{ field: PublicFormField; optionError: string }> = [];
    for (const field of draft.fields) {
      if (!hasOptionsEditor(field)) continue;
      const optionError = getOptionValidationError(field);
      if (optionError) {
        invalidFields.push({ field, optionError });
      }
    }
    if (invalidFields.length > 0) {
      setOpenKeys((prev) => {
        const next = new Set(prev);
        for (const { field } of invalidFields) next.add(field.key);
        return next;
      });
      setSaved(false);
      const first = invalidFields[0]!;
      setError(`"${first.field.label}": ${first.optionError}`);
      return;
    }
    setError(null);
    save.mutate(draft);
  };

  const allOpen =
    draft.fields.length > 0 && draft.fields.every((field) => openKeys.has(field.key));

  const toggleFieldOpen = (key: string): void => {
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllOpen = (): void => {
    setOpenKeys(allOpen ? new Set() : new Set(draft.fields.map((field) => field.key)));
  };

  const publicUrl = `${window.location.protocol}//${session?.tenant.slug}.${window.location.host.replace(/^[^.]+\./, '')}/register/${draft.slug}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Intake form</h1>
          <p className="hint">Edit the questions your musicians answer, then open the form.</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="input w-auto"
            value={draft.status}
            onChange={(e) => update({ status: e.target.value as FormDefinition['status'] })}
          >
            <option value="draft">Draft</option>
            <option value="open">Open</option>
            <option value="closed">Closed</option>
          </select>
          <button
            className="btn-primary"
            type="button"
            disabled={save.isPending}
            onClick={handleSave}
          >
            {save.isPending ? 'Saving…' : 'Save form'}
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      ) : null}
      {saved ? (
        <div className="rounded-md border border-green-300 bg-green-50 px-4 py-2 text-sm text-green-800">
          Saved.
        </div>
      ) : null}

      <div className="card space-y-3">
        <div>
          <label className="label" htmlFor="form-title">
            Title
          </label>
          <input
            id="form-title"
            className="input"
            value={draft.title}
            onChange={(e) => update({ title: e.target.value })}
          />
        </div>
        <div>
          <label className="label" htmlFor="form-desc">
            Description
          </label>
          <textarea
            id="form-desc"
            className="input min-h-20"
            value={draft.description ?? ''}
            onChange={(e) => update({ description: e.target.value })}
          />
        </div>
        <div>
          <label className="label" htmlFor="form-confirm">
            Confirmation message
          </label>
          <input
            id="form-confirm"
            className="input"
            value={draft.confirmationMessage ?? ''}
            onChange={(e) => update({ confirmationMessage: e.target.value })}
          />
        </div>
        <CopyLinkButton url={publicUrl} />
      </div>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-800">Questions</h2>
          {draft.fields.length > 0 ? (
            <button
              type="button"
              className="text-xs font-medium text-teal underline"
              onClick={toggleAllOpen}
            >
              {allOpen ? 'Collapse all' : 'Expand all'}
            </button>
          ) : null}
        </div>
        <DndContext
          sensors={sensors}
          collisionDetection={questionCollisionDetection}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={draft.fields.map((field) => field.key)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-3">
              {draft.fields.map((field, index) => (
                <SortableQuestionCard
                  key={field.key}
                  field={field}
                  index={index}
                  isOpen={openKeys.has(field.key)}
                  checkingDelete={checkingDeleteKey === field.key}
                  onToggle={() => toggleFieldOpen(field.key)}
                  onUpdateField={updateField}
                  onUpdateOption={updateOption}
                  onAddOption={addOption}
                  onRemoveOption={removeOption}
                  onDeleteClick={(target) => void handleDeleteClick(target)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        <form onSubmit={handleAddQuestion} className="card space-y-3">
          <h2 className="text-sm font-semibold text-slate-800">Add question</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="new-field-label">
                Question label
              </label>
              <input
                id="new-field-label"
                className="input"
                placeholder="e.g. T-shirt size"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="new-field-type">
                Type
              </label>
              <select
                id="new-field-type"
                className="input"
                value={newType}
                onChange={(e) => setNewType(e.target.value as PublicFormField['type'])}
              >
                {allFieldTypes.map((type) => (
                  <option key={type} value={type}>
                    {fieldTypeLabels[type]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="new-field-role">
                Role
              </label>
              <select
                id="new-field-role"
                className="input"
                value={selectedRole}
                onChange={(e) => {
                  const nextRole = e.target.value;
                  setNewRole(nextRole);
                  if (nextRole === 'groups') setNewType('checkbox');
                }}
              >
                <option value="">None</option>
                {availableRoles.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={newRequired}
                onChange={(e) => setNewRequired(e.target.checked)}
              />
              Required
            </label>
            <button type="submit" className="btn-secondary">
              Add question
            </button>
          </div>
        </form>

        <button type="button" className="btn-secondary" onClick={toggleGroupsQuestion}>
          {groupsIndex >= 0 ? 'Remove the groups question' : 'Add a groups question'}
        </button>
      </div>

      {deletingField ? (
        <ConfirmDialog
          title="Delete question?"
          confirmLabel="Delete question"
          onConfirm={confirmDelete}
          onCancel={() => setDeletingField(null)}
        >
          <p>Remove &ldquo;{deletingField.field.label}&rdquo; from this form?</p>
          {deletingField.responseCount > 0 ? (
            <p className="mt-2 font-medium text-amber-800">
              {deletingField.responseCount} existing{' '}
              {deletingField.responseCount === 1 ? 'response includes' : 'responses include'} an
              answer to this question.
            </p>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
