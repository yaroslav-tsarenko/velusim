import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import QRCode from "qrcode";
import { site } from "@/lib/site";

interface Attachment {
  filename: string;
  content: Uint8Array;
  /** Set to show the attachment inline in the HTML body via <img src="cid:..."> */
  cid?: string;
  contentType?: string;
}

interface Mail {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Attachment[];
}

let transporter: Transporter | null = null;

/** Lazily builds a reusable SMTP transport from SMTP_* env vars. Returns null
 *  when credentials are missing so sendMail can fall back to console logging. */
function getTransporter(): Transporter | null {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return null;
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT ?? 465);
    transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user, pass },
    });
  }
  return transporter;
}

/**
 * Sends transactional email over SMTP when SMTP_HOST/USER/PASS are set,
 * otherwise logs to the server console so local development works without a
 * mail server.
 */
/** Resolves true when SMTP accepted the message (or it was logged in dev), false on failure. */
export async function sendMail(mail: Mail): Promise<boolean> {
  const tx = getTransporter();
  const from = process.env.MAIL_FROM ?? `Velusim <${process.env.SMTP_USER ?? "info@velusimesim.com"}>`;

  if (!tx) {
    const files = mail.attachments?.length
      ? `\n[mail:dev] Attachments: ${mail.attachments.map((a) => `${a.filename} (${a.content.byteLength} bytes)`).join(", ")}`
      : "";
    console.info(`\n[mail:dev] To: ${mail.to}\n[mail:dev] Subject: ${mail.subject}\n${mail.text}${files}\n`);
    return true;
  }

  try {
    await tx.sendMail({
      from,
      to: mail.to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      attachments: mail.attachments?.map((a) => ({
        filename: a.filename,
        content: Buffer.from(a.content),
        ...(a.cid ? { cid: a.cid } : {}),
        ...(a.contentType ? { contentType: a.contentType } : {}),
      })),
    });
    return true;
  } catch (err) {
    console.error("[mail] SMTP send failed:", err);
    return false;
  }
}

export function welcomeEmail(firstName: string): Pick<Mail, "subject" | "html" | "text"> {
  const subject = "Welcome to Velusim";
  const text = `Hi ${firstName},\n\nYour Velusim account is ready. You can now buy travel eSIMs, top up your balance and manage everything from your wallet.\n\nSafe travels,\nThe Velusim team`;
  return { subject, text, html: `<p>Hi ${firstName},</p><p>Your Velusim account is ready. You can now buy travel eSIMs, top up your balance and manage everything from your wallet.</p><p>Safe travels,<br/>The Velusim team</p>` };
}

export function resetEmail(link: string): Pick<Mail, "subject" | "html" | "text"> {
  const subject = "Reset your Velusim password";
  const text = `We received a request to reset your password.\n\nReset it here (valid for 1 hour):\n${link}\n\nIf you didn't request this, you can ignore this email.`;
  return { subject, text, html: `<p>We received a request to reset your password.</p><p><a href="${link}">Reset your password</a> (valid for 1 hour).</p><p>If you didn't request this, you can ignore this email.</p>` };
}

export function welcomeBackEmail(firstName: string): Pick<Mail, "subject" | "html" | "text"> {
  const subject = "Welcome back to Velusim";
  const text = `Hi ${firstName},\n\nYou just signed in to your Velusim account. If this was you, there's nothing to do — your eSIMs and wallet are ready in your account.\n\nIf this wasn't you, please reset your password right away.\n\nThe Velusim team`;
  return { subject, text, html: `<p>Hi ${firstName},</p><p>You just signed in to your Velusim account. If this was you, there's nothing to do — your eSIMs and wallet are ready in your account.</p><p>If this wasn't you, please reset your password right away.</p><p>The Velusim team</p>` };
}

export function topUpEmail(firstName: string | undefined, amountCents: number, balanceCents: number): Pick<Mail, "subject" | "html" | "text"> {
  const amount = `$${(amountCents / 100).toFixed(2)}`;
  const balance = `$${(balanceCents / 100).toFixed(2)}`;
  const hi = firstName ? `Hi ${firstName},` : "Hi there,";
  const subject = `Your Velusim top-up receipt — ${amount}`;
  const text = `${hi}\n\nWe've added ${amount} to your Velusim balance.\n\nAmount added: ${amount}\nNew balance: ${balance}\n\nYou can spend it on any eSIM at checkout.\n\nSafe travels,\nThe Velusim team\n${site.company} · ${site.url}`;
  const html = `<p>${hi}</p><p>We've added <strong>${amount}</strong> to your Velusim balance.</p><table style="border-collapse:collapse"><tr><td style="padding:2px 12px 2px 0;color:#697">Amount added</td><td>${amount}</td></tr><tr><td style="padding:2px 12px 2px 0;color:#697">New balance</td><td><strong>${balance}</strong></td></tr></table><p>You can spend it on any eSIM at checkout.</p><p>Safe travels,<br/>The Velusim team<br/><span style="color:#697">${site.company} · ${site.url}</span></p>`;
  return { subject, text, html };
}

interface InvoiceEmailData {
  firstName?: string;
  orderRef: string;
  title: string;
  dataLabel: string;
  days: number;
  priceCents: number;
  /** Multi-item orders: one entry per plan line. */
  lines?: { title: string; dataLabel: string; days: number; quantity: number }[];
  /** Issued eSIMs: their QR codes and activation details go into the email. */
  esims?: EsimForMail[];
}

export interface EsimForMail {
  title: string;
  dataLabel: string;
  days: number;
  activationCode: string;
  smdpAddress: string;
}

const PDF_NOTE = "<p>A PDF invoice is attached to this email.</p>";

/** Invoice email; when eSIMs are given, adds their QR codes and manual install details. */
export function invoiceEmail(data: InvoiceEmailData): Pick<Mail, "subject" | "html" | "text"> {
  const body = invoiceBody(data);
  if (data.esims && data.esims.length === 0) {
    const pending = (str: string) =>
      str.replace(
        /(Your eSIM has been issued and is ready to install from your account\.|Your \d+ eSIMs have been issued and are ready to install from your account\.)/,
        "Your payment is confirmed. Your eSIM is being prepared and will be emailed to you shortly.",
      );
    return { subject: body.subject, html: pending(body.html), text: pending(body.text) };
  }
  if (!data.esims?.length) return body;
  const { html, text } = esimSection(data.esims);
  const intro = (s: string) =>
    s.replace(/ready to install from your account\./, "ready to install: scan the QR code below, or find it any time in your account.");
  return {
    subject: body.subject,
    html: intro(body.html).replace(PDF_NOTE, `${html}${PDF_NOTE}`),
    text: intro(body.text).replace("A PDF invoice is attached to this email.", `${text}\n\nA PDF invoice is attached to this email.`),
  };
}

/**
 * Inline QR images for the eSIMs in an invoice email. Pass these as attachments
 * of the same mail; the HTML references them by cid.
 */
export async function esimQrAttachments(esims: EsimForMail[]): Promise<Attachment[]> {
  return Promise.all(
    esims.map(async (e, i) => ({
      filename: `esim-${i + 1}-qr.png`,
      content: new Uint8Array(
        await QRCode.toBuffer(e.activationCode, {
          margin: 2,
          width: 360,
          errorCorrectionLevel: "M",
          color: { dark: "#152238", light: "#ffffff" },
        }),
      ),
      cid: esimQrCid(i),
      contentType: "image/png",
    })),
  );
}

function esimQrCid(i: number): string {
  return `esim-qr-${i + 1}@velusim`;
}

/** `LPA:1$smdp.io$K2-ABC` → `K2-ABC` (what a phone asks for as "Activation code" on manual install). */
function manualCode(activationCode: string): string {
  return activationCode.startsWith("LPA:") ? (activationCode.split("$")[2] ?? activationCode) : activationCode;
}

function esimSection(esims: EsimForMail[]): { html: string; text: string } {
  const many = esims.length > 1;
  const blocks = esims
    .map((e, i) => {
      const heading = `${many ? `eSIM ${i + 1} of ${esims.length}: ` : ""}${e.title} · ${e.dataLabel} · ${e.days} days`;
      return `<div style="margin:16px 0;padding:16px;border:1px solid #e3e0d8;border-radius:12px"><p style="margin:0 0 8px;font-weight:bold">${escapeHtml(heading)}</p><img src="cid:${esimQrCid(i)}" width="180" height="180" alt="eSIM QR code" style="display:block;width:180px;height:180px"/><p style="margin:12px 0 2px;color:#697;font-size:12px">SM-DP+ address</p><p style="margin:0;font-family:monospace;font-size:13px">${escapeHtml(e.smdpAddress)}</p><p style="margin:10px 0 2px;color:#697;font-size:12px">Activation code</p><p style="margin:0;font-family:monospace;font-size:13px;word-break:break-all">${escapeHtml(manualCode(e.activationCode))}</p></div>`;
    })
    .join("");
  const html = `<h3 style="margin:24px 0 4px">Install your eSIM${many ? "s" : ""}</h3><p style="margin:0">On your phone go to Settings → Mobile data → Add eSIM and scan the QR code${many ? " for each eSIM" : ""}, or enter the SM-DP+ address and activation code manually. Install before you travel; the plan starts when it first connects at your destination.</p>${blocks}`;
  const text = [
    `Install your eSIM${many ? "s" : ""}: scan the attached QR code${many ? "s" : ""} (Settings → Mobile data → Add eSIM) or enter these details manually.`,
    ...esims.map(
      (e, i) =>
        `\n${many ? `eSIM ${i + 1} of ${esims.length}: ` : ""}${e.title} · ${e.dataLabel} · ${e.days} days\nSM-DP+ address: ${e.smdpAddress}\nActivation code: ${manualCode(e.activationCode)}`,
    ),
  ].join("\n");
  return { html, text };
}

function invoiceBody(data: InvoiceEmailData): Pick<Mail, "subject" | "html" | "text"> {
  if (data.lines && data.lines.reduce((n, l) => n + l.quantity, 0) > 1) return multiInvoiceEmail(data, data.lines);
  const price = `€${(data.priceCents / 100).toFixed(2)}`;
  const hi = data.firstName ? `Hi ${data.firstName},` : "Hi there,";
  const subject = `Your Velusim invoice ${data.orderRef}`;
  const text = `${hi}\n\nThank you for your purchase. Your eSIM has been issued and is ready to install from your account.\n\nOrder: ${data.orderRef}\nPlan: ${data.title}\nData: ${data.dataLabel} · ${data.days} days validity\nTotal paid: ${price}\n\nA PDF invoice is attached to this email.\n\nSafe travels,\nThe Velusim team\n${site.company} · ${site.url}`;
  const html = `<p>${hi}</p><p>Thank you for your purchase. Your eSIM has been issued and is ready to install from your account.</p><table style="border-collapse:collapse"><tr><td style="padding:2px 12px 2px 0;color:#697">Order</td><td>${data.orderRef}</td></tr><tr><td style="padding:2px 12px 2px 0;color:#697">Plan</td><td>${data.title}</td></tr><tr><td style="padding:2px 12px 2px 0;color:#697">Data</td><td>${data.dataLabel} · ${data.days} days validity</td></tr><tr><td style="padding:2px 12px 2px 0;color:#697">Total paid</td><td><strong>${price}</strong></td></tr></table><p>A PDF invoice is attached to this email.</p><p>Safe travels,<br/>The Velusim team<br/><span style="color:#697">${site.company} · ${site.url}</span></p>`;
  return { subject, text, html };
}

function multiInvoiceEmail(
  data: InvoiceEmailData,
  lines: NonNullable<InvoiceEmailData["lines"]>,
): Pick<Mail, "subject" | "html" | "text"> {
  const price = `€${(data.priceCents / 100).toFixed(2)}`;
  const hi = data.firstName ? `Hi ${data.firstName},` : "Hi there,";
  const units = lines.reduce((n, l) => n + l.quantity, 0);
  const label = (l: (typeof lines)[number]) =>
    `${l.title} · ${l.dataLabel} · ${l.days} days${l.quantity > 1 ? ` × ${l.quantity}` : ""}`;
  const subject = `Your Velusim invoice ${data.orderRef}`;
  const text = `${hi}\n\nThank you for your purchase. Your ${units} eSIMs have been issued and are ready to install from your account.\n\nOrder: ${data.orderRef}\n${lines.map((l) => `- ${label(l)}`).join("\n")}\nTotal paid: ${price}\n\nA PDF invoice is attached to this email.\n\nSafe travels,\nThe Velusim team\n${site.company} · ${site.url}`;
  const rows = lines
    .map((l) => `<tr><td style="padding:2px 12px 2px 0;color:#697">eSIM</td><td>${escapeHtml(label(l))}</td></tr>`)
    .join("");
  const html = `<p>${hi}</p><p>Thank you for your purchase. Your ${units} eSIMs have been issued and are ready to install from your account.</p><table style="border-collapse:collapse"><tr><td style="padding:2px 12px 2px 0;color:#697">Order</td><td>${data.orderRef}</td></tr>${rows}<tr><td style="padding:2px 12px 2px 0;color:#697">Total paid</td><td><strong>${price}</strong></td></tr></table><p>A PDF invoice is attached to this email.</p><p>Safe travels,<br/>The Velusim team<br/><span style="color:#697">${site.company} · ${site.url}</span></p>`;
  return { subject, text, html };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
