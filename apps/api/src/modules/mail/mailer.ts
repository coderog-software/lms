import { Inject, Injectable } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';

export interface Message {
  to: string;
  fromName: string;
  subject: string;
  text: string;
}

/** Sends plain-text email. Only background jobs may call it, because mail servers can be slow. */
@Injectable()
export class Mailer {
  private readonly transport: Transporter | null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.transport = config.SMTP_URL
      ? createTransport({
          url: config.SMTP_URL,
          connectionTimeout: 10_000,
          socketTimeout: 30_000,
        } as Parameters<typeof createTransport>[0])
      : null;
  }

  get enabled(): boolean {
    return this.transport !== null;
  }

  async send(message: Message): Promise<void> {
    if (!this.transport) throw new Error('Email is off. Set SMTP_URL and MAIL_FROM.');
    await this.transport.sendMail({
      from: { name: message.fromName, address: this.config.MAIL_FROM },
      to: { name: '', address: message.to },
      subject: message.subject,
      text: message.text,
    });
  }
}
