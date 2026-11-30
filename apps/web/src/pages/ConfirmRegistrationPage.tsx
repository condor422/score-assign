import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { clearLinkToken, readLinkToken } from '../lib/linkToken';

/** Landing page for the emailed link that applies a re-registration. */
export function ConfirmRegistrationPage(): JSX.Element {
  const [token] = useState(readLinkToken);
  useEffect(clearLinkToken, []);
  const started = useRef(false);

  const confirm = useMutation({
    mutationFn: (value: string) =>
      api<{ name: string }>('/public/registration/confirm', { method: 'POST', body: { token: value } }),
  });

  // The link works only once, so it must not be sent twice.
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    confirm.mutate(token);
  }, [token, confirm]);

  let title = 'Confirming your changes…';
  let body: string | null = null;
  if (!token || confirm.isError) {
    title = 'Link not valid';
    body =
      confirm.error instanceof ApiError
        ? confirm.error.message
        : 'This confirmation link is missing or has expired. Submit the registration form again to get a new one.';
  } else if (confirm.isSuccess) {
    title = 'Changes saved';
    body = `Thanks, ${confirm.data.name}. Your registration answers are updated.`;
  }

  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="card max-w-md text-center">
        <h1 className="text-lg font-semibold">{title}</h1>
        {body ? <p className="mt-2 text-sm text-slate-600">{body}</p> : null}
      </div>
    </div>
  );
}
