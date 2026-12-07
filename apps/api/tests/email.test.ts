import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_ATTACHMENT_BYTES, SendGridEmailProvider, assignmentNoticeEmail } from '../src/services/email.js';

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

describe('assignmentNoticeEmail', () => {
  const pdf = (bytes: number) => ({ filename: 'p.pdf', contentType: 'application/pdf', content: Buffer.alloc(bytes) });
  const notice = (attachments: ReturnType<typeof pdf>[]) =>
    assignmentNoticeEmail({ to: 'a@example.org', musicianName: 'Ann', tenantName: 'Band', lines: ['Song'], attachments });

  it('attaches PDFs that fit', () => {
    expect(notice([pdf(1024)]).attachments).toHaveLength(1);
  });

  it('leaves PDFs off when they are too large to email', () => {
    const email = notice([pdf(MAX_ATTACHMENT_BYTES), pdf(1)]);
    expect(email.attachments).toBeUndefined();
    expect(email.text).toContain('too large to email');
  });
});
