import { afterEach, describe, expect, it, vi } from 'vitest';
import { SendGridEmailProvider } from '../src/services/email.js';

const from = { email: 'no-reply@scoreassign.com', name: 'ScoreAssign' };
const message = { to: 'ann@example.org', subject: 'Hi', text: 'Link: https://x/verify?token=abc' };

describe('SendGridEmailProvider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts a plain-text message with click tracking off', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);

    await new SendGridEmailProvider('SG.test', from).send(message);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.sendgrid.com/v3/mail/send');
    expect(init.headers.Authorization).toBe('Bearer SG.test');
    expect(JSON.parse(init.body)).toMatchObject({
      personalizations: [{ to: [{ email: 'ann@example.org' }] }],
      from,
      subject: 'Hi',
      content: [{ type: 'text/plain', value: message.text }],
      tracking_settings: { click_tracking: { enable: false, enable_text: false } },
    });
  });

  it('sends attachments as base64', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);

    await new SendGridEmailProvider('SG.test', from).send({
      ...message,
      attachments: [{ filename: 'flute-1.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }],
    });

    expect(JSON.parse(fetchMock.mock.calls[0]![1].body).attachments).toEqual([
      { content: Buffer.from('%PDF').toString('base64'), filename: 'flute-1.pdf', type: 'application/pdf', disposition: 'attachment' },
    ]);
  });

  it('throws on a rejected send without including the message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"errors":[{"message":"bad sender"}]}', { status: 403 })),
    );

    const sent = new SendGridEmailProvider('SG.test', from).send(message);
    await expect(sent).rejects.toThrow('403');
    await expect(sent).rejects.not.toThrow('token=abc');
  });
});
