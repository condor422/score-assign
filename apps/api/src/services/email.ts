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

export function emailProvider(): EmailProvider {
  return new LogEmailProvider();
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
}): EmailMessage {
  const attached = params.attachments ?? [];
  return {
    to: params.to,
    subject: `Your parts for ${params.tenantName}`,
    text:
      `Hi ${params.musicianName},\n\nYou have been assigned the following parts:\n\n` +
      params.lines.map((l) => `  - ${l}`).join('\n') +
      (attached.length > 0 ? `\n\nYour part music is attached (${attached.length} PDF${attached.length === 1 ? '' : 's'}).` : '') +
      '\n\nPlease sign in to confirm.\n',
    ...(attached.length > 0 ? { attachments: attached } : {}),
  };
}
