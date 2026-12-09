/** Outgoing email. The production sender arrives with deployment; everything else works against this. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Prints each mail: for local development only. */
export const consoleMailer: Mailer = {
  send(mail) {
    console.warn(`[mail] to ${mail.to}: ${mail.subject}\n${mail.text}`);
    return Promise.resolve();
  },
};

/** Keeps the last `limit` mails in memory, for tests. */
export function memoryMailer(limit = 100): Mailer & { readonly sent: readonly Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    send(mail) {
      sent.push(mail);
      if (sent.length > limit) sent.shift();
      return Promise.resolve();
    },
  };
}
