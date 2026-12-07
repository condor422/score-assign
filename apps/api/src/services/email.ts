import { config } from '../config.js';
import { logger } from '../logger.js';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  attachments?: EmailAttachment[];
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

/** Writes messages to the log so flows are verifiable without a mail account. */
class LogEmailProvider implements EmailProvider {
  readonly name = 'log';

  async send(message: EmailMessage): Promise<void> {
    const { attachments, ...rest } = message;
    logger.info(
      {
        from: config.EMAIL_FROM,
        ...rest,
        attachments: (attachments ?? []).map((a) => ({ filename: a.filename, bytes: a.content.length })),
      },
      'email (not sent: log provider)',
    );
  }
}

/** Sends through SendGrid's v3 Mail Send API. */
export class SendGridEmailProvider implements EmailProvider {
  readonly name = 'sendgrid';

  constructor(
    private readonly apiKey: string,
    private readonly from: { email: string; name: string },
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: message.to }] }],
        from: this.from,
        subject: message.subject,
        content: [{ type: 'text/plain', value: message.text }],
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                content: a.content.toString('base64'),
                filename: a.filename,
                type: a.contentType,
                disposition: 'attachment',
              })),
            }
          : {}),
        // Click tracking would route sign-in links through SendGrid's redirector.
        tracking_settings: {
          click_tracking: { enable: false, enable_text: false },
          open_tracking: { enable: false },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      // The body names the problem (bad key, unverified sender); never the message.
      const detail = await res.text().catch(() => '');
      throw new Error(`SendGrid rejected the message: ${res.status} ${detail.slice(0, 500)}`);
    }
  }
}

export function emailProvider(): EmailProvider {
  if (config.EMAIL_PROVIDER === 'sendgrid') {
    return new SendGridEmailProvider(config.SENDGRID_API_KEY, {
      email: config.EMAIL_FROM,
      name: config.EMAIL_FROM_NAME,
    });
  }
  return new LogEmailProvider();
}

/**
 * Sends without failing the request, for endpoints whose response must not
 * reveal whether an address is registered.
 */
export async function sendQuietly(message: EmailMessage): Promise<void> {
  try {
    await emailProvider().send(message);
  } catch (err) {
    logger.error({ err: (err as Error).message }, 'email send failed');
  }
}

export function magicLinkEmail(params: {
  to: string;
  tenantSlug: string;
  token: string;
}): EmailMessage {
  const url = `https://${params.tenantSlug}.${config.APP_ROOT_DOMAIN}/musician/verify#token=${params.token}`;
  return {
    to: params.to,
    subject: 'Your part assignment sign-in link',
    text: `Open this link to view and confirm your parts (valid for 30 minutes):\n\n${url}\n`,
  };
}

export function registrationUpdateEmail(params: {
  to: string;
  musicianName: string;
  tenantName: string;
  tenantSlug: string;
  token: string;
}): EmailMessage {
  const url = `https://${params.tenantSlug}.${config.APP_ROOT_DOMAIN}/confirm-registration#token=${params.token}`;
  return {
    to: params.to,
    subject: `Confirm your registration changes for ${params.tenantName}`,
    text:
      `Hi ${params.musicianName},\n\nSomeone registered again with this email address. ` +
      `Open this link to apply the new answers to your record (valid for 24 hours):\n\n${url}\n\n` +
      'If this was not you, ignore this email and nothing will change.\n',
  };
}

/**
 * SendGrid rejects messages over 30 MB, and base64 grows attachments by a
 * third, so larger sets of PDFs are left off the email.
 */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export function assignmentNoticeEmail(params: {
  to: string;
  musicianName: string;
  tenantName: string;
  lines: string[];
  attachments?: EmailAttachment[];
}): EmailMessage {
  const all = params.attachments ?? [];
  const tooLarge = all.reduce((sum, a) => sum + a.content.length, 0) > MAX_ATTACHMENT_BYTES;
  const attached = tooLarge ? [] : all;
  return {
    to: params.to,
    subject: `Your parts for ${params.tenantName}`,
    text:
      `Hi ${params.musicianName},\n\nYou have been assigned the following parts:\n\n` +
      params.lines.map((l) => `  - ${l}`).join('\n') +
      (tooLarge ? '\n\nYour part music is too large to email. Ask your director for a copy.' : '') +
      (attached.length > 0 ? `\n\nYour part music is attached (${attached.length} PDF${attached.length === 1 ? '' : 's'}).` : '') +
      '\n\nPlease sign in to confirm.\n',
    ...(attached.length > 0 ? { attachments: attached } : {}),
  };
}
