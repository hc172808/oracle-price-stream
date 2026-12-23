// Alerting: webhook (Slack-compatible JSON) + SMTP email, zero dependencies.
// Every alert is de-duplicated per key with a cooldown so a stuck feed does not
// spam on-call.

import net from "node:net";
import tls from "node:tls";

const lastSent = new Map();

export class Alerter {
  constructor(config) {
    this.config = config;
    this.log = [];
  }

  /** @param {{key:string,severity:"warning"|"critical",title:string,detail?:object}} alert */
  notify(alert) {
    const now = Date.now();
    const previous = lastSent.get(alert.key) ?? 0;
    if (now - previous < this.config.alertMinIntervalMs) return false;
    lastSent.set(alert.key, now);

    const entry = { ...alert, timestamp: now };
    this.log.unshift(entry);
    while (this.log.length > 100) this.log.pop();
    console.warn(`[alert:${alert.severity}] ${alert.title}`, alert.detail ?? {});

    void this.#deliver(entry);
    return true;
  }

  recent(limit = 20) {
    return this.log.slice(0, limit);
  }

  async #deliver(entry) {
    const tasks = [];
    if (this.config.alertWebhookUrl) tasks.push(this.#webhook(entry));
    if (this.config.alertEmailTo.length && this.config.smtpHost) tasks.push(this.#email(entry));
    const results = await Promise.allSettled(tasks);
    for (const r of results) {
      if (r.status === "rejected")
        console.error("[alert] delivery failed:", r.reason?.message || r.reason);
    }
  }

  async #webhook(entry) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(this.config.alertWebhookUrl, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: `[${entry.severity.toUpperCase()}] oracle-price-feed: ${entry.title}`,
          service: "oracle-price-feed",
          ...entry,
        }),
      });
      if (!res.ok) throw new Error(`webhook HTTP ${res.status}`);
    } finally {
      clearTimeout(t);
    }
  }

  async #email(entry) {
    const body =
      `${entry.title}\n\n` +
      `Severity : ${entry.severity}\n` +
      `Key      : ${entry.key}\n` +
      `Time     : ${new Date(entry.timestamp).toISOString()}\n\n` +
      `${JSON.stringify(entry.detail ?? {}, null, 2)}\n`;

    await sendMail(this.config, {
      to: this.config.alertEmailTo,
      subject: `[${entry.severity}] oracle-price-feed: ${entry.title}`,
      body,
    });
  }
}

// --- minimal SMTP client (STARTTLS or implicit TLS, AUTH LOGIN) --------------

function sendMail(config, { to, subject, body }) {
  return new Promise((resolve, reject) => {
    const port = config.smtpPort;
    const implicitTls = port === 465;
    let socket = implicitTls
      ? tls.connect({ host: config.smtpHost, port, servername: config.smtpHost })
      : net.connect({ host: config.smtpHost, port });

    let buffer = "";
    let stage = 0;
    let done = false;

    const from = config.alertEmailFrom;
    const message = [
      `From: ${from}`,
      `To: ${to.join(", ")}`,
      `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      body.replace(/^\./gm, ".."),
      ".",
    ].join("\r\n");

    const steps = [
      `EHLO oracle-price-feed`,
      config.smtpUser && !implicitTls ? "STARTTLS" : null,
      config.smtpUser ? "AUTH LOGIN" : null,
      config.smtpUser ? Buffer.from(config.smtpUser).toString("base64") : null,
      config.smtpUser ? Buffer.from(config.smtpPass).toString("base64") : null,
      `MAIL FROM:<${from}>`,
      ...to.map((rcpt) => `RCPT TO:<${rcpt}>`),
      "DATA",
      message,
      "QUIT",
    ].filter((s) => s !== null);

    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket.end();
      } catch {
        /* ignore */
      }
      err ? reject(err) : resolve();
    };

    const timer = setTimeout(() => finish(new Error("smtp timeout")), 15000);

    const wire = (sock) => {
      sock.on("error", (e) => {
        finish(e);
      });
      const onData = (chunk) => {
        buffer += chunk.toString("utf8");
        // A multiline reply is only complete once a final "NNN " line arrives.
        if (!buffer.endsWith("\r\n")) return;
        const lines = buffer.split("\r\n");
        const last = lines[lines.length - 2];
        if (!last || !/^\d{3} /.test(last)) return;
        buffer = "";
        const code = Number(last.slice(0, 3));
        if (code >= 400) {
          return finish(new Error(`smtp ${last}`));
        }

        const next = steps[stage++];
        if (next === undefined) {
          return finish();
        }
        if (next === "STARTTLS") {
          if (code !== 220) return finish(new Error(`smtp ${last}`));
          sock.removeListener("data", onData);
          sock.write("STARTTLS\r\n");
          sock.once("data", (reply) => {
            if (!/^220 /.test(reply)) return finish(new Error(`smtp ${String(reply).trim()}`));
            const secure = tls.connect({ socket: sock, servername: config.smtpHost }, () => {
              secure.write("EHLO oracle-price-feed\r\n");
            });
            socket = secure;
            wire(secure);
          });
          return;
        }
        sock.write(next + "\r\n");
      };
      sock.on("data", onData);
    };

    wire(socket);
  });
}
