import { env } from "../config/env.js";
import { EmailLog } from "../models/index.js";

function renderBrandedHtml({ title, preheader = "", bodyHtml, ctaLabel, ctaPath }) {
  const ctaUrl = ctaPath ? `${env.FRONTEND_URL.replace(/\/$/, "")}${ctaPath}` : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#F8F7F2;font-family:'Inter',Arial,sans-serif;color:#292D29;">
  <div style="display:none;max-height:0;overflow:hidden;">${preheader}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E8EAE5;border-radius:20px;overflow:hidden;">
          <tr>
            <td style="background:#244C3B;padding:22px 28px;">
              <div style="font-size:20px;font-weight:700;color:#FFFFFF;letter-spacing:-0.3px;">
                Home<span style="color:#D9A86C;">Bite</span>
              </div>
              <div style="font-size:12px;color:#E8EAE5;margin-top:3px;">
                Rooms without brokers. Meals from home.
              </div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;color:#292D29;">${title}</h1>
              <div style="font-size:14px;line-height:1.65;color:#292D29;">
                ${bodyHtml}
              </div>
              ${
                ctaUrl
                  ? `<div style="margin-top:24px;">
                      <a href="${ctaUrl}" style="display:inline-block;background:#244C3B;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border-radius:12px;">
                        ${ctaLabel || "Open HomeBite"}
                      </a>
                    </div>`
                  : ""
              }
            </td>
          </tr>
          <tr>
            <td style="background:#F8F7F2;border-top:1px solid #E8EAE5;padding:16px 28px;font-size:12px;color:#737A73;">
              This is an automated notification from HomeBite.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Sends transactional email via Resend REST API with idempotency, single retry, and EmailLog persistence.
 * Never throws so payment/verification workflows are never blocked by email transport issues.
 */
async function sendEmail({ to, subject, html, text, template = "generic", eventKey, metadata = {} }) {
  const recipient = Array.isArray(to) ? to[0] : to;
  if (!recipient) return { sent: false, skipped: true };

  if (eventKey) {
    try {
      const existing = await EmailLog.findOne({ eventKey, status: "sent" }).lean();
      if (existing) return { sent: true, deduplicated: true, id: existing.providerId };
    } catch {
      // non-blocking
    }
  }

  if (!env.RESEND_API_KEY) {
    try {
      await EmailLog.create({
        to: recipient,
        subject,
        template,
        eventKey: eventKey || undefined,
        status: "skipped",
        error: "RESEND_API_KEY not configured",
        attempts: 1,
        metadata,
      });
    } catch {
      // ignore duplicate eventKey
    }
    return { sent: false, skipped: true };
  }

  let attempts = 0;
  let lastError = "";
  let lastStatus = 0;

  while (attempts < 2) {
    attempts += 1;
    try {
      const headers = {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      };
      if (eventKey) headers["Idempotency-Key"] = eventKey;

      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify({
          from: env.EMAIL_FROM,
          to: Array.isArray(to) ? to : [to],
          subject,
          html,
          text,
        }),
      });
      lastStatus = res.status;
      if (res.ok) {
        const data = await res.json();
        try {
          await EmailLog.create({
            to: recipient,
            subject,
            template,
            eventKey: eventKey || undefined,
            status: "sent",
            providerId: data.id || "",
            attempts,
            metadata,
          });
        } catch {
          // ignore duplicate log
        }
        return { sent: true, id: data.id };
      }
      lastError = `Resend HTTP ${res.status}`;
      if (res.status < 500) break;
    } catch (err) {
      lastError = err?.message || "Network error";
    }
  }

  try {
    await EmailLog.create({
      to: recipient,
      subject,
      template,
      eventKey: eventKey || undefined,
      status: "failed",
      error: lastError || `HTTP ${lastStatus}`,
      attempts,
      metadata,
    });
  } catch {
    // non-blocking
  }
  return { sent: false, status: lastStatus, error: lastError };
}

async function sendWelcomeEmail(user) {
  return sendEmail({
    to: user.email,
    template: "welcome",
    eventKey: `welcome:${user._id || user.id || user.email}`,
    subject: "Welcome to HomeBite — Rooms without brokers. Meals from home.",
    html: renderBrandedHtml({
      title: `Welcome to HomeBite, ${user.name}!`,
      preheader: "Your HomeBite account is ready.",
      bodyHtml: `<p>Your HomeBite <strong>${user.role}</strong> account has been created.</p>
        ${
          user.role === "owner" || user.role === "cook"
            ? "<p>Next step: complete your payout UPI &amp; mobile details in your workspace so Admin can verify your account for payouts.</p>"
            : "<p>Start exploring verified PG rooms and nearby home-cooked dabba kitchens with zero brokerage.</p>"
        }`,
      ctaLabel: "Open Dashboard",
      ctaPath: "/profile",
    }),
    text: `Hi ${user.name}, your HomeBite ${user.role} account is ready.`,
  });
}

async function sendPasswordResetOtpEmail({ email, name, otp }) {
  return sendEmail({
    to: email,
    template: "password_reset_otp",
    subject: `${otp} is your HomeBite password reset OTP`,
    html: renderBrandedHtml({
      title: "Reset your HomeBite password",
      preheader: `${otp} is your 6-digit password reset code.`,
      bodyHtml: `<p>Hi ${name || "there"},</p>
        <p>Use this 6-digit verification code to reset your password. It expires in 10 minutes:</p>
        <div style="font-size:28px;font-weight:700;letter-spacing:6px;background:#F8F7F2;border:1px solid #E8EAE5;border-radius:12px;padding:16px;text-align:center;color:#244C3B;margin:16px 0;">
          ${otp}
        </div>
        <p style="font-size:12px;color:#737A73;">If you did not request this, you can safely ignore this email.</p>`,
      ctaLabel: "Return to Sign In",
      ctaPath: "/login",
    }),
    text: `Hi ${name || "there"}, your HomeBite password reset OTP is ${otp}. It expires in 10 minutes.`,
  });
}

async function sendPaymentSuccessEmail({ user, tx }) {
  return sendEmail({
    to: user.email,
    template: "payment_success",
    eventKey: `payment_success:${tx._id || tx.id}`,
    subject: `Payment Confirmed (${tx.receiptNumber}) — HomeBite`,
    html: renderBrandedHtml({
      title: "Payment Confirmed",
      preheader: `Receipt ${tx.receiptNumber} for ₹${tx.amount}`,
      bodyHtml: `<p>Hi ${user.name},</p>
        <p>We received your payment of <strong>₹${tx.amount}</strong> for <strong>${tx.description}</strong>.</p>
        <p><strong>Receipt:</strong> ${tx.receiptNumber}<br/><strong>Payment ID:</strong> ${tx.razorpayPaymentId || "Verified"}</p>`,
      ctaLabel: "View Receipt",
      ctaPath: "/profile/payments",
    }),
    text: `Payment of ₹${tx.amount} confirmed for ${tx.description}. Receipt: ${tx.receiptNumber}.`,
  });
}

async function sendPaymentFailedEmail({ user, tx, reason }) {
  return sendEmail({
    to: user.email,
    template: "payment_failed",
    eventKey: `payment_failed:${tx._id || tx.id}:${tx.razorpayOrderId}`,
    subject: `Payment Failed (${tx.receiptNumber}) — HomeBite`,
    html: renderBrandedHtml({
      title: "Payment Could Not Be Completed",
      preheader: `Payment failed for ${tx.description}`,
      bodyHtml: `<p>Hi ${user.name},</p>
        <p>Your payment attempt of <strong>₹${tx.amount}</strong> for <strong>${tx.description}</strong> was not completed.</p>
        ${reason ? `<p><strong>Reason:</strong> ${reason}</p>` : ""}
        <p>No amount was activated on your account. You can retry safely from your dashboard.</p>`,
      ctaLabel: "Retry in Payments",
      ctaPath: "/profile/payments",
    }),
    text: `Your payment of ₹${tx.amount} for ${tx.description} failed. ${reason || ""}`,
  });
}

async function sendRefundEmail({ user, tx, stage }) {
  const completed = stage === "completed";
  return sendEmail({
    to: user.email,
    template: completed ? "refund_completed" : "refund_initiated",
    eventKey: `refund_${stage}:${tx._id || tx.id}`,
    subject: `${completed ? "Refund Completed" : "Refund Initiated"} (${tx.receiptNumber}) — HomeBite`,
    html: renderBrandedHtml({
      title: completed ? "Refund Completed" : "Refund Initiated",
      preheader: `Refund of ₹${tx.refundAmount || tx.amount}`,
      bodyHtml: `<p>Hi ${user.name},</p>
        <p>Your refund of <strong>₹${tx.refundAmount || tx.amount}</strong> for <strong>${tx.description}</strong> (${tx.receiptNumber}) is now <strong>${stage}</strong>.</p>
        ${tx.refundId ? `<p><strong>Refund Reference:</strong> ${tx.refundId}</p>` : ""}`,
      ctaLabel: "View Payment History",
      ctaPath: "/profile/payments",
    }),
    text: `Refund of ₹${tx.refundAmount || tx.amount} for ${tx.receiptNumber} is ${stage}.`,
  });
}

async function sendProviderPaymentDetailsEmail({ user, status, reason }) {
  return sendEmail({
    to: user.email,
    template: "provider_payment_details",
    eventKey: `provider_details:${user._id || user.id}:${status}:${Date.now()}`,
    subject: `Payout Details ${status.replace(/_/g, " ")} — HomeBite`,
    html: renderBrandedHtml({
      title: "Payout Details Status Updated",
      preheader: `Your payout details status is now ${status.replace(/_/g, " ")}`,
      bodyHtml: `<p>Hi ${user.name},</p>
        <p>Your payout verification status is now: <strong style="text-transform:capitalize;">${status.replace(/_/g, " ")}</strong>.</p>
        ${reason ? `<p style="color:#D32F2F;"><strong>Admin note:</strong> ${reason}</p>` : ""}`,
      ctaLabel: "Open Payments & Payouts",
      ctaPath: "/profile/payments",
    }),
    text: `Your HomeBite payout details status is now ${status}. ${reason || ""}`,
  });
}

async function sendPayoutStatusEmail({ user, payout, reason }) {
  const statusLabel = payout.status.replace(/_/g, " ");
  return sendEmail({
    to: user.email,
    template: `payout_${payout.status}`,
    eventKey: `payout_${payout.status}:${payout._id || payout.id}:${payout.retryCount || 0}`,
    subject: `Payout ${statusLabel} (₹${payout.amount}) — HomeBite`,
    html: renderBrandedHtml({
      title: `Payout ${statusLabel}`,
      preheader: `Payout request for ₹${payout.amount}`,
      bodyHtml: `<p>Hi ${user.name},</p>
        <p>Your payout request of <strong>₹${payout.amount}</strong> to <strong>${payout.upiId}</strong> is now <strong style="text-transform:capitalize;">${statusLabel}</strong>.</p>
        ${payout.payoutReference ? `<p><strong>UTR / Reference:</strong> ${payout.payoutReference}</p>` : ""}
        ${reason ? `<p style="color:#D32F2F;"><strong>Note:</strong> ${reason}</p>` : ""}`,
      ctaLabel: "View Payouts",
      ctaPath: "/profile/payments",
    }),
    text: `Your payout of ₹${payout.amount} is now ${statusLabel}. Ref: ${payout.payoutReference || "N/A"}.`,
  });
}

async function sendPropertyVerificationEmail({ owner, listing, status, reason }) {
  const statusLabel = status.replace(/_/g, " ");
  return sendEmail({
    to: owner.email,
    template: `property_${status}`,
    eventKey: `property_${status}:${listing._id || listing.id}:${Date.now()}`,
    subject: `Property "${listing.title}" ${statusLabel} — HomeBite`,
    html: renderBrandedHtml({
      title: `Property Verification: ${statusLabel}`,
      preheader: `${listing.title} status updated`,
      bodyHtml: `<p>Hi ${owner.name},</p>
        <p>Your property <strong>${listing.title}</strong> (${listing.area}, ${listing.city}) is now <strong style="text-transform:capitalize;">${statusLabel}</strong>.</p>
        ${reason ? `<p><strong>Admin feedback:</strong> ${reason}</p>` : ""}`,
      ctaLabel: "Manage Properties",
      ctaPath: "/profile",
    }),
    text: `Your property ${listing.title} is now ${statusLabel}. ${reason || ""}`,
  });
}

async function sendAdminAlertEmail({ subject, title, bodyHtml, eventKey }) {
  if (!env.ADMIN_EMAIL) return { sent: false, skipped: true };
  return sendEmail({
    to: env.ADMIN_EMAIL,
    template: "admin_alert",
    eventKey,
    subject,
    html: renderBrandedHtml({
      title,
      preheader: subject,
      bodyHtml,
      ctaLabel: "Open Admin Console",
      ctaPath: "/admin",
    }),
    text: title,
  });
}

const emailService = {
  sendEmail,
  sendWelcomeEmail,
  sendPasswordResetOtpEmail,
  sendPaymentSuccessEmail,
  sendPaymentFailedEmail,
  sendRefundEmail,
  sendProviderPaymentDetailsEmail,
  sendPayoutStatusEmail,
  sendPropertyVerificationEmail,
  sendAdminAlertEmail,
};

export { emailService };
