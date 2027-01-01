import { config } from '../config.js';
import { logger } from '../logger.js';

export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface EmailMessage {
  to: string;
  replyTo?: string;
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

const SENDGRID_SEND_URL = 'https://api.sendgrid.com/v3/mail/send';

/** Sends through SendGrid's v3 Mail Send API. */
export class SendGridEmailProvider implements EmailProvider {
  readonly name = 'sendgrid';

  constructor(private readonly apiKey: string) {}

  async send(message: EmailMessage): Promise<void> {
    const attachments = message.attachments ?? [];
    const response = await fetch(SENDGRID_SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: message.to }] }],
        from: { email: config.EMAIL_FROM },
        ...(message.replyTo ? { reply_to: { email: message.replyTo } } : {}),
        subject: message.subject,
        content: [{ type: 'text/plain', value: message.text }],
        ...(attachments.length > 0
          ? {
              attachments: attachments.map((a) => ({
                content: a.content.toString('base64'),
                filename: a.filename,
                type: a.contentType,
                disposition: 'attachment',
              })),
            }
          : {}),
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`SendGrid rejected the message (${response.status}): ${detail.slice(0, 500)}`);
    }
  }
}

let warnedMissingKey = false;

/** Picks the provider from EMAIL_PROVIDER; SendGrid without a key falls back to logging. */
export function emailProvider(): EmailProvider {
  if (config.EMAIL_PROVIDER === 'sendgrid') {
    if (config.SENDGRID_API_KEY) return new SendGridEmailProvider(config.SENDGRID_API_KEY);
    if (!warnedMissingKey) {
      warnedMissingKey = true;
      logger.warn('EMAIL_PROVIDER is "sendgrid" but SENDGRID_API_KEY is not set; emails are only logged');
    }
  }
  return new LogEmailProvider();
}

function workspaceUrl(slug: string): string {
  return `https://${slug}.${config.APP_ROOT_DOMAIN}`;
}

export function verificationEmail(params: { to: string; name: string; token: string; code: string }): EmailMessage {
  const url = `https://${config.APP_ROOT_DOMAIN}/verify-email?token=${encodeURIComponent(params.token)}`;
  return {
    to: params.to,
    subject: `Your ScoreAssign verification code: ${params.code}`,
    text:
      `Hi ${params.name},\n\nConfirm your email to finish creating your ScoreAssign workspace ` +
      `(valid for 24 hours).\n\nOpen this link:\n\n${url}\n\n` +
      `Or enter this code on the signup page: ${params.code}\n\n` +
      'If you did not sign up, ignore this email and nothing will be created.\n',
  };
}

export function welcomeEmail(params: {
  to: string;
  name: string;
  tenantName: string;
  tenantSlug: string;
}): EmailMessage {
  const url = workspaceUrl(params.tenantSlug);
  return {
    to: params.to,
    subject: `Welcome to ${params.tenantName} on ScoreAssign`,
    text:
      `Hi ${params.name},\n\nYour ScoreAssign workspace is ready.\n\n` +
      `Workspace: ${params.tenantName}\nAddress: ${params.tenantSlug}\nSign in at: ${url}\n\n` +
      'Bookmark that address; your musicians use it for the registration form too.\n',
  };
}

export function passwordResetEmail(params: { to: string; name: string; token: string }): EmailMessage {
  const url = `https://${config.APP_ROOT_DOMAIN}/reset-password?token=${encodeURIComponent(params.token)}`;
  return {
    to: params.to,
    subject: 'Reset your ScoreAssign password',
    text:
      `Hi ${params.name},\n\nOpen this link to choose a new password (valid for 1 hour):\n\n${url}\n\n` +
      'If you did not ask for this, ignore this email; your password stays the same.\n',
  };
}

export function magicLinkEmail(params: {
  to: string;
  tenantSlug: string;
  token: string;
}): EmailMessage {
  const url = `https://${params.tenantSlug}.${config.APP_ROOT_DOMAIN}/musician/verify?token=${params.token}`;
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
  const url = `https://${params.tenantSlug}.${config.APP_ROOT_DOMAIN}/confirm-registration?token=${params.token}`;
  return {
    to: params.to,
    subject: `Confirm your registration changes for ${params.tenantName}`,
    text:
      `Hi ${params.musicianName},\n\nSomeone registered again with this email address. ` +
      `Open this link to apply the new answers to your record (valid for 24 hours):\n\n${url}\n\n` +
      'If this was not you, ignore this email and nothing will change.\n',
  };
}

export function assignmentNoticeEmail(params: {
  to: string;
  musicianName: string;
  tenantName: string;
  lines: string[];
  attachments?: EmailAttachment[];
  /** Where to download the part music when it was too large to attach. */
  downloadUrl?: string;
}): EmailMessage {
  const attached = params.attachments ?? [];
  return {
    to: params.to,
    subject: `Your parts for ${params.tenantName}`,
    text:
      `Hi ${params.musicianName},\n\nYou have been assigned the following parts:\n\n` +
      params.lines.map((l) => `  - ${l}`).join('\n') +
      (attached.length > 0 ? `\n\nYour part music is attached (${attached.length} PDF${attached.length === 1 ? '' : 's'}).` : '') +
      (params.downloadUrl
        ? `\n\nYour part music is too large to attach. Download it from your parts page: ${params.downloadUrl}`
        : '') +
      '\n\nPlease sign in to confirm.\n',
    ...(attached.length > 0 ? { attachments: attached } : {}),
  };
}

export function contactEmail(params: {
  to: string;
  name: string;
  email: string;
  tenantName: string;
  tenantSlug: string;
  subject: string;
  message: string;
}): EmailMessage {
  return {
    to: params.to,
    replyTo: params.email,
    subject: `[ScoreAssign Contact] ${params.subject}`,
    text:
      `From: ${params.name} <${params.email}>\n` +
      `Workspace: ${params.tenantName} (${params.tenantSlug})\n` +
      `Subject: ${params.subject}\n\n` +
      `${params.message}\n`,
  };
}
