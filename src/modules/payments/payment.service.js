import crypto from "node:crypto";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@rheajs/core";
import { env } from "../../config/env.js";
import {
  AuditLog,
  Enquiry,
  MealRequest,
  Notification,
  PayoutRequest,
  PGListing,
  Transaction,
  User,
} from "../../models/index.js";

const PG_BROKERAGE_FEE = 500;
const LISTING_FEE = 500;
const FOOD_PLATFORM_FEE = 5;
import { emailService } from "../../services/email.service.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";

function sanitizeTx(doc) {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  obj.id = obj._id.toString();
  delete obj.razorpaySignature;
  return obj;
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function createRazorpayOrder(amountInr, receiptNumber) {
  if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) {
    const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: Math.round(amountInr * 100),
        currency: "INR",
        receipt: receiptNumber,
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new BadRequestError(`Razorpay order creation failed: ${text || res.status}`);
    }
    const order = await res.json();
    return { orderId: order.id, simulated: false };
  }
  return {
    orderId: `order_hb_${crypto.randomBytes(8).toString("hex")}`,
    simulated: true,
  };
}

async function activateTransactionTarget(tx) {
  if (tx.targetType === "subscription") {
    await User.updateOne(
      { _id: tx.payer },
      {
        $set: {
          subscriptionTier: "premium",
          subscriptionExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        },
      },
    );
  } else if (tx.targetType === "listing_fee" && tx.targetId) {
    await PGListing.updateOne(
      { _id: tx.targetId },
      { $set: { listingFeePaid: true } },
    );
  }
}

async function createOrder(userId, { targetType, targetId, amount: requestedAmount }) {
  let baseAmount = 0;
  let platformFee = 0;
  let amount = 0;
  let description = "";
  let payee = null;
  let payeeRole = "admin";
  let payoutStatus = "held_by_admin";
  let resolvedTargetId = targetId || null;

  if (targetType === "subscription") {
    const payer = await User.findById(userId).select("subscriptionTier subscriptionExpiresAt").lean();
    if (
      payer?.subscriptionTier === "premium" &&
      payer?.subscriptionExpiresAt &&
      new Date(payer.subscriptionExpiresAt) > new Date()
    ) {
      throw new ConflictError("Your Premium subscription is already active");
    }
    baseAmount = 299;
    platformFee = 0;
    amount = 299;
    description = "HomeBite Tenant Premium Plan (30 days)";
    payeeRole = "admin";
    payoutStatus = "not_applicable";
  } else if (targetType === "listing_fee") {
    if (!targetId) throw new BadRequestError("targetId (listing ID) is required for property listing fee");
    const listing = await PGListing.findById(targetId).lean();
    if (!listing || listing.owner.toString() !== userId) {
      throw new ForbiddenError("You can only pay the listing fee for your own property");
    }
    if (listing.listingFeePaid) {
      throw new ConflictError("Listing fee has already been paid for this property");
    }
    baseAmount = 0;
    platformFee = LISTING_FEE;
    amount = LISTING_FEE;
    description = `Property Listing Fee (₹${LISTING_FEE}): ${listing.title}`;
    payeeRole = "admin";
    payoutStatus = "not_applicable";
    resolvedTargetId = listing._id;
  } else if (targetType === "pg_booking") {
    if (!targetId) throw new BadRequestError("targetId (enquiry ID) is required for PG booking payment");
    const existingPaid = await Transaction.findOne({
      payer: userId,
      targetType: "pg_booking",
      targetId,
      status: "paid",
    }).lean();
    if (existingPaid) {
      throw new ConflictError("This PG booking has already been paid");
    }
    const enquiry = await Enquiry.findById(targetId).populate("listing", "title rent deposit owner").lean();
    if (!enquiry || enquiry.tenant.toString() !== userId) {
      throw new ForbiddenError("You can only pay for your own PG enquiry");
    }
    if (enquiry.status !== "accepted") {
      throw new BadRequestError("Owner must accept your enquiry before payment");
    }
    baseAmount = requestedAmount || Number(enquiry.listing?.rent || 0);
    if (!baseAmount || baseAmount <= 0) throw new BadRequestError("Invalid PG booking amount");
    platformFee = PG_BROKERAGE_FEE;
    amount = baseAmount + platformFee;
    description = `PG Rent (₹${baseAmount}) + Brokerage (₹${platformFee}): ${enquiry.listing?.title || "PG Room"}`;
    payee = enquiry.listing?.owner || enquiry.owner;
    payeeRole = "owner";
    payoutStatus = "held_by_admin";
    resolvedTargetId = enquiry._id;
  } else if (targetType === "meal_order") {
    if (!targetId) throw new BadRequestError("targetId (meal request ID) is required for meal payment");
    const existingPaid = await Transaction.findOne({
      payer: userId,
      targetType: "meal_order",
      targetId,
      status: "paid",
    }).lean();
    if (existingPaid) {
      throw new ConflictError("This meal order has already been paid");
    }
    const mealReq = await MealRequest.findById(targetId)
      .populate("cook", "user kitchenName")
      .populate("menuItem", "mealType price")
      .populate("mealPlan", "type price")
      .lean();
    if (!mealReq || mealReq.tenant.toString() !== userId) {
      throw new ForbiddenError("You can only pay for your own meal request");
    }
    baseAmount = requestedAmount || Number(mealReq.menuItem?.price || mealReq.mealPlan?.price || 0);
    if (!baseAmount || baseAmount <= 0) throw new BadRequestError("Invalid meal order amount");
    platformFee = FOOD_PLATFORM_FEE;
    amount = baseAmount + platformFee;
    description = `Home Meal (₹${baseAmount} + ₹${platformFee} fee): ${mealReq.cook?.kitchenName || "Home Cook"}`;
    payee = mealReq.cook?.user || null;
    payeeRole = "cook";
    payoutStatus = "held_by_admin";
    resolvedTargetId = mealReq._id;
  }

  const receiptNumber = `HB-${Date.now().toString().slice(-6)}-${crypto.randomInt(1000, 9999)}`;
  const { orderId, simulated } = await createRazorpayOrder(amount, receiptNumber);

  const tx = await Transaction.create({
    receiptNumber,
    targetType,
    targetId: resolvedTargetId,
    description,
    payer: userId,
    payee,
    payeeRole,
    amount,
    baseAmount,
    platformFee,
    currency: "INR",
    razorpayOrderId: orderId,
    status: "created",
    payoutStatus,
    simulated,
  });

  return {
    transaction: sanitizeTx(tx),
    keyId: env.RAZORPAY_KEY_ID || "",
    orderId,
    amountPaise: Math.round(amount * 100),
    currency: "INR",
    receiptNumber,
    simulated,
  };
}

async function verifyPayment(tenantId, { transactionId, razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  const tx = await Transaction.findById(transactionId);
  if (!tx) throw new NotFoundError("Transaction not found");
  if (tx.payer.toString() !== tenantId) {
    throw new ForbiddenError("You can only verify your own payment");
  }
  if (tx.razorpayOrderId !== razorpayOrderId) {
    throw new BadRequestError("Razorpay order ID mismatch");
  }

  // Idempotent return if already verified
  if (tx.status === "paid" && tx.razorpayPaymentId === razorpayPaymentId) {
    return sanitizeTx(tx);
  }
  if (tx.status === "paid") {
    throw new ConflictError("Transaction is already paid");
  }

  const payer = await User.findById(tenantId).select("name email").lean();

  if (!tx.simulated && env.RAZORPAY_KEY_SECRET) {
    const expected = crypto
      .createHmac("sha256", env.RAZORPAY_KEY_SECRET)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest("hex");
    const sigBuf = Buffer.from(razorpaySignature || "");
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      tx.status = "failed";
      tx.failureReason = "Invalid Razorpay payment signature";
      await tx.save();
      if (payer) {
        await emailService.sendPaymentFailedEmail({
          user: payer,
          tx,
          reason: "Payment signature verification failed.",
        });
      }
      throw new BadRequestError("Invalid Razorpay payment signature");
    }
  }

  tx.status = "paid";
  tx.razorpayPaymentId = razorpayPaymentId;
  tx.razorpaySignature = razorpaySignature || "";
  tx.paidAt = new Date();
  await tx.save();

  await activateTransactionTarget(tx);

  if (payer) {
    await emailService.sendPaymentSuccessEmail({ user: payer, tx });
  }

  if (tx.payee) {
    await Notification.create({
      user: tx.payee,
      type: "payment_received",
      text: `Payment of ₹${tx.amount} received into Admin escrow for ${tx.description} (Receipt ${tx.receiptNumber}).`,
    }).catch(() => undefined);
  }

  return sanitizeTx(tx);
}

async function handleRazorpayWebhook(rawBody, signatureHeader) {
  if (!env.RAZORPAY_WEBHOOK_SECRET) {
    throw new BadRequestError("RAZORPAY_WEBHOOK_SECRET is not configured");
  }
  const raw = typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody || {});
  const expected = crypto
    .createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET)
    .update(raw)
    .digest("hex");

  const sigBuf = Buffer.from(String(signatureHeader || ""));
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new BadRequestError("Invalid Razorpay webhook signature");
  }

  const payload = typeof rawBody === "string" ? JSON.parse(rawBody) : rawBody;
  const eventName = payload?.event || "";
  const paymentEntity = payload?.payload?.payment?.entity;
  const refundEntity = payload?.payload?.refund?.entity;
  const orderId = paymentEntity?.order_id || refundEntity?.order_id || "";
  const eventKey = `${eventName}:${paymentEntity?.id || refundEntity?.id || orderId}`;

  if (!orderId && !paymentEntity?.id) {
    return { received: true, ignored: true };
  }

  const tx = orderId
    ? await Transaction.findOne({ razorpayOrderId: orderId })
    : await Transaction.findOne({ razorpayPaymentId: paymentEntity?.id });
  if (!tx) {
    return { received: true, unmatched: true };
  }

  if (tx.webhookEventsProcessed?.includes(eventKey)) {
    return { received: true, duplicate: true, transactionId: tx._id.toString() };
  }

  const payer = await User.findById(tx.payer).select("name email").lean();

  if (eventName === "payment.captured" || eventName === "order.paid") {
    if (tx.status !== "paid") {
      tx.status = "paid";
      tx.razorpayPaymentId = paymentEntity?.id || tx.razorpayPaymentId;
      tx.paidAt = tx.paidAt || new Date();
      await activateTransactionTarget(tx);
      if (payer) await emailService.sendPaymentSuccessEmail({ user: payer, tx });
    }
  } else if (eventName === "payment.failed") {
    if (tx.status === "created") {
      tx.status = "failed";
      tx.failureReason = paymentEntity?.error_description || "Payment failed at gateway";
      if (payer) await emailService.sendPaymentFailedEmail({ user: payer, tx, reason: tx.failureReason });
    }
  } else if (eventName === "refund.created" || eventName === "refund.processed") {
    tx.refundId = refundEntity?.id || tx.refundId;
    tx.refundAmount = refundEntity?.amount ? Math.round(refundEntity.amount / 100) : tx.amount;
    tx.refundStatus = eventName === "refund.processed" ? "completed" : "initiated";
    if (eventName === "refund.processed") {
      tx.status = "refunded";
      tx.refundedAt = new Date();
    }
    if (payer) {
      await emailService.sendRefundEmail({
        user: payer,
        tx,
        stage: eventName === "refund.processed" ? "completed" : "initiated",
      });
    }
  }

  tx.webhookEventsProcessed = [...(tx.webhookEventsProcessed || []), eventKey];
  await tx.save();

  return { received: true, event: eventName, transactionId: tx._id.toString() };
}

async function refundTransaction(adminId, txId, { amount, reason }) {
  const tx = await Transaction.findById(txId);
  if (!tx) throw new NotFoundError("Transaction not found");
  if (tx.status === "refunded") {
    throw new ConflictError("Transaction has already been refunded");
  }
  if (tx.status !== "paid") {
    throw new BadRequestError("Only paid transactions can be refunded");
  }
  if (tx.payoutStatus === "released_to_payee") {
    throw new BadRequestError("Cannot refund a transaction whose payout was already released");
  }

  const refundAmount = amount ? Math.min(amount, tx.amount) : tx.amount;
  let refundId = `rfnd_hb_${crypto.randomBytes(6).toString("hex")}`;

  if (!tx.simulated && env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && tx.razorpayPaymentId) {
    const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(tx.razorpayPaymentId)}/refund`,
      {
        method: "POST",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: Math.round(refundAmount * 100), notes: { reason } }),
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new BadRequestError(`Razorpay refund failed: ${text || res.status}`);
    }
    const rData = await res.json();
    refundId = rData.id || refundId;
  }

  tx.status = "refunded";
  tx.refundId = refundId;
  tx.refundAmount = refundAmount;
  tx.refundStatus = "completed";
  tx.refundReason = reason || "Refunded by admin";
  tx.refundedAt = new Date();
  if (tx.payoutStatus === "held_by_admin" || tx.payoutStatus === "payout_requested") {
    tx.payoutStatus = "not_applicable";
  }
  await tx.save();

  if (tx.targetType === "subscription") {
    await User.updateOne(
      { _id: tx.payer },
      { $set: { subscriptionTier: "free", subscriptionExpiresAt: null } },
    );
  }

  await AuditLog.create({
    admin: adminId,
    action: "refund_transaction",
    targetType: "payment",
    targetId: tx._id,
    decision: "refunded",
    reason: tx.refundReason,
    metadata: { refundId, refundAmount },
  });

  const payer = await User.findById(tx.payer).select("name email").lean();
  if (payer) {
    await emailService.sendRefundEmail({ user: payer, tx, stage: "completed" });
  }

  return sanitizeTx(tx);
}

async function listMyTransactions(userId, query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { $or: [{ payer: userId }, { payee: userId }] };
  if (query.status && query.status !== "all") filter.status = query.status;
  const [rows, total] = await Promise.all([
    Transaction.find(filter)
      .populate("payer", "name role city")
      .populate("payee", "name role city")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Transaction.countDocuments(filter),
  ]);
  return paginatedResult(rows.map(sanitizeTx), total, page, limit);
}

async function getReceipt(txId, viewer) {
  const tx = await Transaction.findById(txId)
    .populate("payer", "name role city")
    .populate("payee", "name role city")
    .lean();
  if (!tx) throw new NotFoundError("Transaction not found");

  const payerId = tx.payer?._id?.toString() || tx.payer?.toString();
  const payeeId = tx.payee?._id?.toString() || tx.payee?.toString();
  if (viewer.role !== "admin" && viewer.id !== payerId && viewer.id !== payeeId) {
    throw new ForbiddenError("You do not have access to this receipt");
  }
  return sanitizeTx(tx);
}

async function listAllAdminTransactions(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status && query.status !== "all") filter.status = query.status;
  if (query.payoutStatus && query.payoutStatus !== "all") filter.payoutStatus = query.payoutStatus;
  if (query.q && query.q.trim()) {
    const rx = new RegExp(escapeRegex(query.q.trim()), "i");
    filter.$or = [{ receiptNumber: rx }, { razorpayOrderId: rx }, { razorpayPaymentId: rx }, { description: rx }];
  }

  const [rows, total, agg] = await Promise.all([
    Transaction.find(filter)
      .populate("payer", "name email role city")
      .populate("payee", "name email role city")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Transaction.countDocuments(filter),
    Transaction.aggregate([
      {
        $group: {
          _id: null,
          totalCollected: { $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$amount", 0] } },
          platformFeeRevenue: { $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$platformFee", 0] } },
          heldByAdmin: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$status", "paid"] }, { $eq: ["$payoutStatus", "held_by_admin"] }] },
                { $cond: [{ $gt: ["$baseAmount", 0] }, "$baseAmount", "$amount"] },
                0,
              ],
            },
          },
          releasedToPayees: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$status", "paid"] }, { $eq: ["$payoutStatus", "released_to_payee"] }] },
                { $cond: [{ $gt: ["$baseAmount", 0] }, "$baseAmount", "$amount"] },
                0,
              ],
            },
          },
          subscriptionRevenue: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ["$status", "paid"] }, { $eq: ["$targetType", "subscription"] }] },
                "$amount",
                0,
              ],
            },
          },
          refundedTotal: {
            $sum: { $cond: [{ $eq: ["$status", "refunded"] }, "$refundAmount", 0] },
          },
        },
      },
    ]),
  ]);

  const summary = agg[0] || {
    totalCollected: 0,
    heldByAdmin: 0,
    releasedToPayees: 0,
    subscriptionRevenue: 0,
    refundedTotal: 0,
  };

  return {
    ...paginatedResult(rows.map(sanitizeTx), total, page, limit),
    summary,
  };
}

async function releasePayoutToPayee(txId, { payoutReference }) {
  const tx = await Transaction.findById(txId);
  if (!tx) throw new NotFoundError("Transaction not found");
  if (tx.status !== "paid") {
    throw new BadRequestError("Only paid transactions can be released as payouts");
  }
  if (tx.payoutStatus !== "held_by_admin" && tx.payoutStatus !== "payout_requested") {
    throw new BadRequestError("Payout has already been released or is not applicable");
  }

  tx.payoutStatus = "released_to_payee";
  tx.payoutReleasedAt = new Date();
  tx.payoutReference = payoutReference || `PAYOUT-${Date.now().toString().slice(-6)}`;
  await tx.save();

  if (tx.payee) {
    await Notification.create({
      user: tx.payee,
      type: "payout_released",
      text: `Admin released ₹${tx.amount} payout to your account for ${tx.description} (Ref: ${tx.payoutReference}).`,
    }).catch(() => undefined);
  }

  return sanitizeTx(tx);
}

// =========================================================================
// Provider Payment Details (Cook & Owner)
// =========================================================================

async function getMyPaymentDetails(userId) {
  const user = await User.findById(userId).select("name email role paymentDetails").lean();
  if (!user) throw new NotFoundError("User not found");
  return {
    role: user.role,
    ...(user.paymentDetails || { status: "details_missing" }),
  };
}

async function upsertMyPaymentDetails(userId, { upiId, registeredMobile }) {
  const user = await User.findById(userId);
  if (!user) throw new NotFoundError("User not found");
  if (!["cook", "owner"].includes(user.role)) {
    throw new ForbiddenError("Only cooks and property owners submit payout details");
  }

  user.paymentDetails = {
    upiId: upiId.trim(),
    registeredMobile: registeredMobile.trim(),
    status: "details_submitted",
    rejectionReason: "",
    adminNotes: user.paymentDetails?.adminNotes || "",
    submittedAt: new Date(),
    verifiedAt: null,
    verifiedBy: null,
  };
  await user.save();

  await emailService.sendAdminAlertEmail({
    subject: `Provider Payment Details Submitted: ${user.name}`,
    title: "Provider Payout Details Verification Needed",
    bodyHtml: `<p><strong>${user.name}</strong> (${user.role}) submitted UPI ID <strong>${upiId}</strong> for verification.</p>`,
    eventKey: `admin_provider_details:${user._id}:${Date.now()}`,
  });

  return {
    role: user.role,
    ...user.paymentDetails.toObject(),
  };
}

async function listAdminProviderDetails(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { role: { $in: ["cook", "owner"] } };
  if (query.role && ["cook", "owner"].includes(query.role)) filter.role = query.role;
  if (query.status && query.status !== "all") {
    filter["paymentDetails.status"] = query.status;
  }
  if (query.q && query.q.trim()) {
    const rx = new RegExp(escapeRegex(query.q.trim()), "i");
    filter.$or = [{ name: rx }, { email: rx }, { "paymentDetails.upiId": rx }];
  }

  const [rows, total] = await Promise.all([
    User.find(filter)
      .select("name email phone role city paymentDetails createdAt")
      .sort({ "paymentDetails.submittedAt": -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((u) => ({
      id: u._id.toString(),
      name: u.name,
      email: u.email,
      phone: u.phone,
      role: u.role,
      city: u.city,
      paymentDetails: u.paymentDetails || { status: "details_missing" },
    })),
    total,
    page,
    limit,
  );
}

async function reviewProviderDetails(adminId, userId, { status, rejectionReason, adminNotes }) {
  const user = await User.findById(userId);
  if (!user || !["cook", "owner"].includes(user.role)) {
    throw new NotFoundError("Provider not found");
  }

  user.paymentDetails = {
    ...(user.paymentDetails?.toObject?.() || user.paymentDetails || {}),
    status,
    rejectionReason: status === "rejected" || status === "update_required" ? rejectionReason : "",
    adminNotes: adminNotes || "",
    verifiedAt: status === "verified" ? new Date() : null,
    verifiedBy: status === "verified" ? adminId : null,
  };
  await user.save();

  await Promise.allSettled([
    AuditLog.create({
      admin: adminId,
      action: "review_provider_payment_details",
      targetType: "provider_details",
      targetId: user._id,
      decision: status,
      reason: rejectionReason || "",
      notes: adminNotes || "",
    }),
    Notification.create({
      user: user._id,
      type: "payment_details_status",
      text: `Your payout details status is now: ${status.replace(/_/g, " ")}.${rejectionReason ? ` Note: ${rejectionReason}` : ""}`,
    }),
    emailService.sendProviderPaymentDetailsEmail({ user, status, reason: rejectionReason }),
  ]);

  return {
    id: user._id.toString(),
    name: user.name,
    role: user.role,
    paymentDetails: user.paymentDetails,
  };
}

// =========================================================================
// Provider Earnings & Payout Requests
// =========================================================================

async function getProviderEarnings(userId, query) {
  const { page, limit, skip } = parsePagination(query);
  const [user, txAgg, payoutRows, payoutTotal, payoutAgg] = await Promise.all([
    User.findById(userId).select("role paymentDetails").lean(),
    Transaction.aggregate([
      { $match: { payee: userId ? (await User.exists({ _id: userId }))?._id : null, status: "paid" } },
      {
        $group: {
          _id: null,
          totalEarnings: { $sum: { $cond: [{ $gt: ["$baseAmount", 0] }, "$baseAmount", "$amount"] } },
          availableBalance: {
            $sum: {
              $cond: [
                { $eq: ["$payoutStatus", "held_by_admin"] },
                { $cond: [{ $gt: ["$baseAmount", 0] }, "$baseAmount", "$amount"] },
                0,
              ],
            },
          },
          pendingEarnings: {
            $sum: {
              $cond: [
                { $eq: ["$payoutStatus", "payout_requested"] },
                { $cond: [{ $gt: ["$baseAmount", 0] }, "$baseAmount", "$amount"] },
                0,
              ],
            },
          },
        },
      },
    ]),
    PayoutRequest.find({ provider: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    PayoutRequest.countDocuments({ provider: userId }),
    PayoutRequest.aggregate([
      { $match: { provider: userId ? (await User.exists({ _id: userId }))?._id : null } },
      {
        $group: {
          _id: "$status",
          total: { $sum: "$amount" },
        },
      },
    ]),
  ]);

  if (!user) throw new NotFoundError("User not found");

  const tStats = txAgg[0] || { totalEarnings: 0, availableBalance: 0, pendingEarnings: 0 };
  const pMap = new Map(payoutAgg.map((r) => [r._id, r.total]));

  return {
    paymentDetails: user.paymentDetails || { status: "details_missing" },
    summary: {
      totalEarnings: tStats.totalEarnings,
      availableBalance: tStats.availableBalance,
      pendingEarnings: tStats.pendingEarnings,
      pendingPayouts: (pMap.get("pending_approval") || 0) + (pMap.get("approved") || 0) + (pMap.get("processing") || 0),
      completedPayouts: pMap.get("paid") || 0,
      failedPayouts: pMap.get("failed") || 0,
    },
    payouts: paginatedResult(
      payoutRows.map((p) => ({ ...p, id: p._id.toString() })),
      payoutTotal,
      page,
      limit,
    ),
  };
}

async function requestProviderPayout(userId) {
  const user = await User.findById(userId);
  if (!user || !["cook", "owner"].includes(user.role)) {
    throw new ForbiddenError("Only cooks and owners can request payouts");
  }

  if (user.paymentDetails?.status !== "verified") {
    throw new BadRequestError(
      "Your UPI & mobile payment details must be verified by Admin before requesting a payout",
    );
  }

  const eligibleTxs = await Transaction.find({
    payee: user._id,
    status: "paid",
    payoutStatus: "held_by_admin",
  });

  if (eligibleTxs.length === 0) {
    throw new BadRequestError("No available earnings ready for payout");
  }

  const amount = eligibleTxs.reduce(
    (sum, t) => sum + Number(t.baseAmount > 0 ? t.baseAmount : t.amount || 0),
    0,
  );
  const payout = await PayoutRequest.create({
    provider: user._id,
    providerRole: user.role,
    amount,
    upiId: user.paymentDetails.upiId,
    registeredMobile: user.paymentDetails.registeredMobile,
    transactionIds: eligibleTxs.map((t) => t._id),
    status: "pending_approval",
  });

  await Transaction.updateMany(
    { _id: { $in: eligibleTxs.map((t) => t._id) }, payoutStatus: "held_by_admin" },
    { $set: { payoutStatus: "payout_requested", payoutRequestId: payout._id } },
  );

  await Promise.allSettled([
    emailService.sendPayoutStatusEmail({ user, payout }),
    emailService.sendAdminAlertEmail({
      subject: `New Payout Request: ₹${amount} by ${user.name}`,
      title: "New Provider Payout Request",
      bodyHtml: `<p><strong>${user.name}</strong> (${user.role}) requested a payout of <strong>₹${amount}</strong> to UPI <strong>${user.paymentDetails.upiId}</strong>.</p>`,
      eventKey: `admin_payout_req:${payout._id}`,
    }),
  ]);

  return { ...payout.toObject(), id: payout._id.toString() };
}

async function listAdminPayouts(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status && query.status !== "all") filter.status = query.status;
  if (query.providerRole && ["cook", "owner"].includes(query.providerRole)) {
    filter.providerRole = query.providerRole;
  }

  const [rows, total] = await Promise.all([
    PayoutRequest.find(filter)
      .populate("provider", "name email phone role city paymentDetails")
      .populate("approvedBy", "name email")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PayoutRequest.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((p) => ({
      ...p,
      id: p._id.toString(),
    })),
    total,
    page,
    limit,
  );
}

async function decidePayout(adminId, payoutId, { decision, reason, adminNotes }) {
  const payout = await PayoutRequest.findById(payoutId);
  if (!payout) throw new NotFoundError("Payout request not found");
  if (payout.status !== "pending_approval") {
    throw new BadRequestError(`Payout cannot be decided from status '${payout.status}'`);
  }

  if (decision === "approved") {
    payout.status = "approved";
    payout.approvedBy = adminId;
    payout.approvedAt = new Date();
    payout.adminNotes = adminNotes || "";
  } else {
    payout.status = "rejected";
    payout.approvedBy = adminId;
    payout.approvedAt = new Date();
    payout.rejectedReason = reason || "Rejected by admin";
    payout.adminNotes = adminNotes || "";
    if (payout.transactionIds?.length) {
      await Transaction.updateMany(
        { _id: { $in: payout.transactionIds }, payoutRequestId: payout._id },
        { $set: { payoutStatus: "held_by_admin", payoutRequestId: null } },
      );
    }
  }
  await payout.save();

  const provider = await User.findById(payout.provider).select("name email").lean();

  await Promise.allSettled([
    AuditLog.create({
      admin: adminId,
      action: `payout_${decision}`,
      targetType: "payout",
      targetId: payout._id,
      decision,
      reason: reason || "",
      notes: adminNotes || "",
      metadata: { amount: payout.amount },
    }),
    provider
      ? Notification.create({
          user: provider._id,
          type: `payout_${decision}`,
          text:
            decision === "approved"
              ? `Admin approved your ₹${payout.amount} payout request. Execution is queued.`
              : `Your ₹${payout.amount} payout request was rejected.${reason ? ` Reason: ${reason}` : ""}`,
        })
      : Promise.resolve(),
    provider ? emailService.sendPayoutStatusEmail({ user: provider, payout, reason }) : Promise.resolve(),
  ]);

  return { ...payout.toObject(), id: payout._id.toString() };
}

async function executePayout(adminId, payoutId, { status, payoutReference, failureReason }) {
  const payout = await PayoutRequest.findById(payoutId);
  if (!payout) throw new NotFoundError("Payout request not found");
  if (payout.status === "paid") {
    throw new ConflictError("Payout has already been executed and paid");
  }
  if (!["approved", "processing", "failed"].includes(payout.status)) {
    throw new BadRequestError("Payout must be approved before execution");
  }

  if (status === "processing") {
    payout.status = "processing";
  } else if (status === "paid") {
    payout.status = "paid";
    payout.payoutReference = payoutReference || `UTR-${Date.now().toString().slice(-8)}`;
    payout.paidAt = new Date();
    payout.failureReason = "";
    if (payout.transactionIds?.length) {
      await Transaction.updateMany(
        { _id: { $in: payout.transactionIds } },
        {
          $set: {
            payoutStatus: "released_to_payee",
            payoutReleasedAt: payout.paidAt,
            payoutReference: payout.payoutReference,
          },
        },
      );
    }
  } else if (status === "failed") {
    payout.status = "failed";
    payout.failureReason = failureReason || "Bank/UPI transfer failed";
    payout.retryCount = (payout.retryCount || 0) + 1;
  }

  await payout.save();

  const provider = await User.findById(payout.provider).select("name email").lean();
  await Promise.allSettled([
    AuditLog.create({
      admin: adminId,
      action: `payout_execute_${status}`,
      targetType: "payout",
      targetId: payout._id,
      decision: status,
      reason: failureReason || "",
      metadata: { amount: payout.amount, payoutReference: payout.payoutReference },
    }),
    provider
      ? Notification.create({
          user: provider._id,
          type: `payout_${status}`,
          text:
            status === "paid"
              ? `₹${payout.amount} payout transferred to ${payout.upiId} (Ref: ${payout.payoutReference}).`
              : status === "failed"
                ? `Payout of ₹${payout.amount} failed: ${payout.failureReason}`
                : `Payout of ₹${payout.amount} is now processing.`,
        })
      : Promise.resolve(),
    provider
      ? emailService.sendPayoutStatusEmail({ user: provider, payout, reason: failureReason })
      : Promise.resolve(),
  ]);

  return { ...payout.toObject(), id: payout._id.toString() };
}

async function getAdminMoneyLedger(query) {
  const { page, limit, skip } = parsePagination(query);
  const userFilter = { role: { $in: ["cook", "owner"] } };
  if (query.role && ["cook", "owner"].includes(query.role)) userFilter.role = query.role;
  if (query.q && query.q.trim()) {
    const rx = new RegExp(escapeRegex(query.q.trim()), "i");
    userFilter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { city: rx }];
  }

  const [paidTxs, providers, totalProviders, acceptedEnquiries, acceptedMeals, unpaidListings] =
    await Promise.all([
      Transaction.find({ status: "paid" }).lean(),
      User.find(userFilter)
        .select("name email phone role city createdAt paymentDetails")
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(userFilter),
      Enquiry.find({ status: "accepted" })
        .populate("tenant", "name email phone city")
        .populate("owner", "name email phone")
        .populate("listing", "title area city rent")
        .sort({ updatedAt: -1 })
        .limit(50)
        .lean(),
      MealRequest.find({ status: "accepted" })
        .populate("tenant", "name email phone city")
        .populate("cook", "kitchenName user")
        .populate("menuItem", "mealType price")
        .populate("mealPlan", "type price")
        .sort({ updatedAt: -1 })
        .limit(50)
        .lean(),
      PGListing.find({ listingFeePaid: { $ne: true }, status: { $ne: "rejected" } })
        .populate("owner", "name email phone city")
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
    ]);

  const paidPgSet = new Set(
    paidTxs.filter((t) => t.targetType === "pg_booking" && t.targetId).map((t) => t.targetId.toString()),
  );
  const paidMealSet = new Set(
    paidTxs.filter((t) => t.targetType === "meal_order" && t.targetId).map((t) => t.targetId.toString()),
  );

  const whoNeedsToPay = [
    ...acceptedEnquiries
      .filter((e) => !paidPgSet.has(e._id.toString()))
      .map((e) => {
        const rent = Number(e.listing?.rent || 0);
        return {
          id: e._id.toString(),
          kind: "pg_booking",
          label: `Room Booking: ${e.listing?.title || "PG"}`,
          payerName: e.tenant?.name || "Tenant",
          payerEmail: e.tenant?.email || "",
          payerPhone: e.tenant?.phone || "",
          payeeName: e.owner?.name || "Owner",
          baseAmount: rent,
          platformFee: PG_BROKERAGE_FEE,
          totalDue: rent + PG_BROKERAGE_FEE,
          createdAt: e.updatedAt || e.createdAt,
        };
      }),
    ...acceptedMeals
      .filter((m) => !paidMealSet.has(m._id.toString()))
      .map((m) => {
        const price = Number(m.menuItem?.price || m.mealPlan?.price || 0);
        return {
          id: m._id.toString(),
          kind: "meal_order",
          label: `Meal Order: ${m.cook?.kitchenName || "Home Kitchen"}`,
          payerName: m.tenant?.name || "Tenant",
          payerEmail: m.tenant?.email || "",
          payerPhone: m.tenant?.phone || "",
          payeeName: m.cook?.kitchenName || "Cook",
          baseAmount: price,
          platformFee: FOOD_PLATFORM_FEE,
          totalDue: price + FOOD_PLATFORM_FEE,
          createdAt: m.updatedAt || m.createdAt,
        };
      }),
    ...unpaidListings.map((l) => ({
      id: l._id.toString(),
      kind: "listing_fee",
      label: `Property Listing Fee: ${l.title}`,
      payerName: l.owner?.name || "Owner",
      payerEmail: l.owner?.email || "",
      payerPhone: l.owner?.phone || "",
      payeeName: "HomeBite Admin",
      baseAmount: 0,
      platformFee: LISTING_FEE,
      totalDue: LISTING_FEE,
      createdAt: l.createdAt,
    })),
  ];

  const totalPendingReceivable = whoNeedsToPay.reduce((sum, x) => sum + x.totalDue, 0);

  const monthMap = new Map();
  let totalCollected = 0;
  let roomBrokerageFees500 = 0;
  let foodFees5 = 0;
  let subscriptionRevenue = 0;
  let cookEarnings = 0;
  let ownerEarnings = 0;
  let heldByAdmin = 0;
  let releasedToPayees = 0;

  for (const tx of paidTxs) {
    const netShare = tx.baseAmount > 0 ? Number(tx.baseAmount) : Number(tx.amount || 0);
    const fee = Number(tx.platformFee || 0);
    const total = Number(tx.amount || 0);
    const d = new Date(tx.paidAt || tx.createdAt || Date.now());
    const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

    totalCollected += total;
    if (tx.targetType === "pg_booking" || tx.targetType === "listing_fee") {
      roomBrokerageFees500 += fee;
    } else if (tx.targetType === "meal_order") {
      foodFees5 += fee;
    } else if (tx.targetType === "subscription") {
      subscriptionRevenue += total;
    }

    if (tx.payeeRole === "cook") cookEarnings += netShare;
    if (tx.payeeRole === "owner") ownerEarnings += netShare;
    if (tx.payoutStatus === "held_by_admin") heldByAdmin += netShare;
    if (tx.payoutStatus === "released_to_payee") releasedToPayees += netShare;

    const mRow = monthMap.get(monthKey) || {
      month: monthKey,
      totalCollected: 0,
      roomFees500: 0,
      foodFees5: 0,
      subscriptions: 0,
      cookEarnings: 0,
      ownerEarnings: 0,
      transactionsCount: 0,
    };
    mRow.totalCollected += total;
    if (tx.targetType === "pg_booking" || tx.targetType === "listing_fee") mRow.roomFees500 += fee;
    if (tx.targetType === "meal_order") mRow.foodFees5 += fee;
    if (tx.targetType === "subscription") mRow.subscriptions += total;
    if (tx.payeeRole === "cook") mRow.cookEarnings += netShare;
    if (tx.payeeRole === "owner") mRow.ownerEarnings += netShare;
    mRow.transactionsCount += 1;
    monthMap.set(monthKey, mRow);
  }

  const byMonth = Array.from(monthMap.values()).sort((a, b) => b.month.localeCompare(a.month));

  const providerItems = providers.map((u) => {
    const uid = u._id.toString();
    const myTxs = paidTxs.filter(
      (t) => t.payee?.toString() === uid || (u.role === "owner" && t.targetType === "listing_fee" && t.payer?.toString() === uid),
    );
    const perMonth = new Map();
    let totalEarned = 0;
    let held = 0;
    let requested = 0;
    let paidOut = 0;
    let feeGenerated = 0;

    for (const t of myTxs) {
      const share = t.payee?.toString() === uid ? (t.baseAmount > 0 ? Number(t.baseAmount) : Number(t.amount || 0)) : 0;
      const fee = Number(t.platformFee || 0);
      const d = new Date(t.paidAt || t.createdAt || Date.now());
      const mKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

      totalEarned += share;
      feeGenerated += fee;
      if (share > 0) {
        if (t.payoutStatus === "held_by_admin") held += share;
        if (t.payoutStatus === "payout_requested") requested += share;
        if (t.payoutStatus === "released_to_payee") paidOut += share;
      }

      const pm = perMonth.get(mKey) || { month: mKey, earned: 0, feeGenerated: 0, count: 0 };
      pm.earned += share;
      pm.feeGenerated += fee;
      pm.count += 1;
      perMonth.set(mKey, pm);
    }

    const startedAt = u.createdAt || new Date();
    const daysActive = Math.max(1, Math.ceil((Date.now() - new Date(startedAt).getTime()) / (24 * 60 * 60 * 1000)));

    return {
      id: uid,
      name: u.name,
      email: u.email,
      phone: u.phone || "",
      role: u.role,
      city: u.city || "",
      startedAt,
      daysActive,
      upiStatus: u.paymentDetails?.status || "details_missing",
      totalEarned,
      heldInEscrow: held,
      payoutRequested: requested,
      paidOut,
      platformFeeGenerated: feeGenerated,
      ordersCount: myTxs.length,
      monthlyBreakdown: Array.from(perMonth.values()).sort((a, b) => b.month.localeCompare(a.month)),
    };
  });

  return {
    summary: {
      totalCollected,
      roomBrokerageFees500,
      foodFees5,
      subscriptionRevenue,
      cookEarnings,
      ownerEarnings,
      heldByAdmin,
      releasedToPayees,
      totalPendingReceivable,
      pendingReceivablesCount: whoNeedsToPay.length,
    },
    byMonth,
    whoNeedsToPay,
    providers: paginatedResult(providerItems, totalProviders, page, limit),
  };
}

export {
  createOrder,
  verifyPayment,
  handleRazorpayWebhook,
  refundTransaction,
  listMyTransactions,
  getReceipt,
  listAllAdminTransactions,
  getAdminMoneyLedger,
  releasePayoutToPayee,
  getMyPaymentDetails,
  upsertMyPaymentDetails,
  listAdminProviderDetails,
  reviewProviderDetails,
  getProviderEarnings,
  requestProviderPayout,
  listAdminPayouts,
  decidePayout,
  executePayout,
};
