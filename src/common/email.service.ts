import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(private readonly config: ConfigService) {}

  private get appUrl(): string {
    return (
      this.config.get<string>('APP_URL')?.replace(/\/+$/, '') ??
      'http://localhost:5173'
    );
  }

  private get fromAddress(): string {
    return this.config.get<string>('EMAIL_FROM') ?? 'StackPay <no-reply@stackpay.dev>';
  }

  async send(message: EmailMessage): Promise<{ delivered: boolean; provider: string }> {
    const resendApiKey = this.config.get<string>('RESEND_API_KEY');
    const nodeEnv = this.config.get<string>('NODE_ENV') ?? 'development';

    if (resendApiKey && resendApiKey.trim().length > 0) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.fromAddress,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'unknown error');
        this.logger.error(
          `Resend email delivery failed (${response.status}): ${errorText}`,
        );
        return { delivered: false, provider: 'resend' };
      }

      return { delivered: true, provider: 'resend' };
    }

    if (nodeEnv === 'production') {
      this.logger.warn(
        `Email delivery skipped for subject="${message.subject}" — RESEND_API_KEY is not configured`,
      );
      return { delivered: false, provider: 'none' };
    }

    this.logger.log(
      `[DEV EMAIL] to=${message.to} subject="${message.subject}"`,
    );
    return { delivered: true, provider: 'dev-log' };
  }

  async sendVerificationEmail(to: string, verifyToken: string) {
    const verifyUrl = `${this.appUrl}/verify-email?token=${encodeURIComponent(verifyToken)}`;
    return this.send({
      to,
      subject: 'Verify your StackPay email address',
      text: `Verify your StackPay account by visiting: ${verifyUrl} (expires in 24 hours).`,
      html: `<p>Welcome to <strong>StackPay</strong>.</p><p>Verify your email address by clicking <a href="${verifyUrl}">here</a>. This link expires in 24 hours.</p>`,
    });
  }

  async sendPasswordResetEmail(to: string, resetToken: string) {
    const resetUrl = `${this.appUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;
    return this.send({
      to,
      subject: 'Reset your StackPay password',
      text: `Reset your StackPay password by visiting: ${resetUrl} (expires in 1 hour). If you did not request this, you can safely ignore this email.`,
      html: `<p>A password reset was requested for your StackPay account.</p><p>Click <a href="${resetUrl}">here</a> to set a new password. This link expires in 1 hour.</p>`,
    });
  }
}
