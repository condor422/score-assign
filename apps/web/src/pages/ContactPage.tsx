import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { contactSchema, type ContactInput } from '@score-assign/shared';
import { ApiError, api } from '../lib/api';
import { useSession } from '../auth/SessionContext';

function extractApiError(caught: unknown, fallback: string): string {
  if (!(caught instanceof ApiError)) return fallback;
  if (caught.code === 'validation_failed' && Array.isArray(caught.details) && caught.details.length > 0) {
    const first = caught.details[0] as { message?: string } | undefined;
    if (first?.message) return first.message;
  }
  return caught.message;
}

export function ContactPage(): JSX.Element {
  const { session } = useSession();
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ContactInput>({
    resolver: zodResolver(contactSchema),
    defaultValues: {
      name: session?.user.name ?? '',
      email: session?.user.email ?? '',
      subject: '',
      message: '',
    },
  });

  const sendMessage = useMutation({
    mutationFn: (values: ContactInput) =>
      api<{ ok: true }>('/contact', {
        method: 'POST',
        body: values,
      }),
    onSuccess: (_data, values) => {
      setServerError(null);
      setSubmitted(true);
      reset({
        name: values.name,
        email: values.email,
        subject: '',
        message: '',
      });
    },
    onError: (caught) => {
      setSubmitted(false);
      setServerError(extractApiError(caught, 'Could not send your message. Please try again.'));
    },
  });

  const onSubmit = handleSubmit((values) => {
    setSubmitted(false);
    setServerError(null);
    sendMessage.mutate(values);
  });

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Contact us</h1>
        <p className="hint">
          Have a question, issue, or suggestion? Send a note to the ScoreAssign team and we will get back to you.
        </p>
      </div>

      <section className="card space-y-4">
        {submitted ? (
          <div className="rounded-md border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-800">
            Thanks for reaching out — your message has been sent to our support team.
          </div>
        ) : null}

        {serverError ? (
          <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
            {serverError}
          </div>
        ) : null}

        <form className="space-y-4" onSubmit={onSubmit} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="contact-name">
                Name
              </label>
              <input
                id="contact-name"
                type="text"
                className="input"
                autoComplete="name"
                {...register('name')}
              />
              {errors.name ? <p className="mt-1 text-xs text-red-700">{errors.name.message}</p> : null}
            </div>

            <div>
              <label className="label" htmlFor="contact-email">
                Email
              </label>
              <input
                id="contact-email"
                type="email"
                className="input"
                autoComplete="email"
                {...register('email')}
              />
              {errors.email ? <p className="mt-1 text-xs text-red-700">{errors.email.message}</p> : null}
            </div>
          </div>

          <div>
            <label className="label" htmlFor="contact-subject">
              Subject
            </label>
            <input
              id="contact-subject"
              type="text"
              className="input"
              placeholder="How can we help?"
              {...register('subject')}
            />
            {errors.subject ? <p className="mt-1 text-xs text-red-700">{errors.subject.message}</p> : null}
          </div>

          <div>
            <label className="label" htmlFor="contact-message">
              Message
            </label>
            <textarea
              id="contact-message"
              rows={6}
              className="input"
              placeholder="Share any details that will help us assist you…"
              {...register('message')}
            />
            {errors.message ? <p className="mt-1 text-xs text-red-700">{errors.message.message}</p> : null}
          </div>

          <div className="flex items-center justify-end pt-1">
            <button type="submit" className="btn-primary" disabled={sendMessage.isPending}>
              {sendMessage.isPending ? 'Sending…' : 'Send message'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
