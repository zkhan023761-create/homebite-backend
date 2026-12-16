import { BadRequestError, ForbiddenError, NotFoundError } from "@rheajs/core";
import { Enquiry, Message, Notification, PGListing, User } from "../../models/index.js";
import { emailService } from "../../services/email.service.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";
import { redactUserContact } from "../../utils/privacy.js";

function sanitizeEnquiry(doc, viewerRole = "tenant") {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  obj.id = obj._id.toString();
  // Owners and Admins always see Tenant contact details on booking requests;
  // Tenants see Owner contact details once accepted.
  const allowOwnerContact = obj.status === "accepted" || viewerRole === "owner" || viewerRole === "admin";
  const allowTenantContact = obj.status === "accepted" || viewerRole === "owner" || viewerRole === "admin";
  if (obj.tenant && typeof obj.tenant === "object") {
    obj.tenant = redactUserContact(obj.tenant, allowTenantContact);
  }
  if (obj.owner && typeof obj.owner === "object") {
    obj.owner = redactUserContact(obj.owner, allowOwnerContact);
  }
  return obj;
}

function assertParticipant(enquiry, user) {
  const tenantId = enquiry.tenant?._id?.toString() ?? enquiry.tenant?.toString();
  const ownerId = enquiry.owner?._id?.toString() ?? enquiry.owner?.toString();
  if (user.role !== "admin" && user.id !== tenantId && user.id !== ownerId) {
    throw new ForbiddenError("You do not have access to this enquiry");
  }
}

async function createEnquiry(tenantId, { listing: listingId, message }) {
  const listing = await PGListing.findById(listingId);
  if (!listing || listing.status !== "approved") {
    throw new NotFoundError("Approved PG listing not found");
  }
  if (listing.owner.toString() === tenantId) {
    throw new BadRequestError("Owners cannot enquire on their own listing");
  }

  if (listing.category === "premium") {
    const tenant = await User.findById(tenantId).lean();
    const isPremiumActive =
      tenant?.subscriptionTier === "premium" &&
      (!tenant.subscriptionExpiresAt || new Date(tenant.subscriptionExpiresAt).getTime() > Date.now());
    if (!isPremiumActive) {
      throw new ForbiddenError("Premium plan (₹299/month) is required to book Premium PG listings.", {
        code: "PREMIUM_REQUIRED",
      });
    }
  }

  const enquiry = await Enquiry.create({
    tenant: tenantId,
    listing: listing._id,
    owner: listing.owner,
    message,
    status: "pending",
  });

  const admins = await User.find({ role: "admin" }).select("_id email").lean();
  const ownerUser = await User.findById(listing.owner).select("email name").lean();
  await Notification.insertMany([
    {
      user: listing.owner,
      type: "new_enquiry",
      text: `New booking request received for "${listing.title}".`,
    },
    ...admins.map((a) => ({
      user: a._id,
      type: "new_enquiry",
      text: `New tenant booking request for "${listing.title}".`,
    })),
  ]);

  const tenantDoc = await User.findById(tenantId).select("name email phone city").lean();

  if (ownerUser?.email) {
    emailService
      .sendEmail({
        to: ownerUser.email,
        template: "booking_request_owner",
        subject: `New HomeBite booking request for ${listing.title}`,
        html: `<p>Hi ${ownerUser.name || "Owner"},</p>
          <p><strong>${tenantDoc?.name || "A tenant"}</strong> sent a new booking request for <strong>${listing.title}</strong>.</p>
          <p><strong>Tenant Phone:</strong> ${tenantDoc?.phone || "Not provided"}<br/>
          <strong>Tenant Email:</strong> ${tenantDoc?.email || "Not provided"}<br/>
          <strong>City:</strong> ${tenantDoc?.city || "Not provided"}</p>
          <p><strong>Message:</strong> "${message}"</p>
          <p>Sign in to HomeBite to accept or decline.</p>`,
      })
      .catch(() => undefined);
  }
  if (tenantDoc?.email) {
    emailService
      .sendEmail({
        to: tenantDoc.email,
        template: "booking_request_tenant",
        subject: `Booking request sent for ${listing.title} — HomeBite`,
        html: `<p>Hi ${tenantDoc.name || "there"},</p>
          <p>Your booking request for <strong>${listing.title}</strong> (${listing.area}, ${listing.city}) has been sent to the owner and admin.</p>
          <p>You will receive an email as soon as the owner responds.</p>`,
      })
      .catch(() => undefined);
  }
  for (const adm of admins) {
    if (adm.email) {
      emailService
        .sendEmail({
          to: adm.email,
          template: "booking_request_admin",
          subject: `Admin alert: New booking request for ${listing.title}`,
          html: `<p><strong>${tenantDoc?.name || "Tenant"}</strong> (${tenantDoc?.phone || "no phone"}, ${tenantDoc?.email || ""}) requested <strong>${listing.title}</strong> listed by ${ownerUser?.name || "Owner"}.</p>`,
        })
        .catch(() => undefined);
    }
  }

  const populated = await Enquiry.findById(enquiry._id)
    .populate("tenant", "name email phone role city workOrStudyPlace")
    .populate("owner", "name email phone role city")
    .populate("listing", "title area city rent")
    .lean();

  return sanitizeEnquiry(populated);
}

async function listMyEnquiries(user, query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = user.role === "owner" ? { owner: user.id } : { tenant: user.id };

  const [rows, total] = await Promise.all([
    Enquiry.find(filter)
      .populate("tenant", "name email phone role city workOrStudyPlace")
      .populate("owner", "name email phone role city")
      .populate("listing", "title area city rent")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Enquiry.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => sanitizeEnquiry(r, user.role)),
    total,
    page,
    limit,
  );
}

async function getEnquiryById(id, user) {
  const enquiry = await Enquiry.findById(id)
    .populate("tenant", "name email phone role city workOrStudyPlace")
    .populate("owner", "name email phone role city")
    .populate("listing", "title area city rent")
    .lean();

  if (!enquiry) throw new NotFoundError("Enquiry not found");
  assertParticipant(enquiry, user);
  return sanitizeEnquiry(enquiry, user.role);
}

async function respondToEnquiry(id, ownerId, status) {
  const enquiry = await Enquiry.findById(id);
  if (!enquiry) throw new NotFoundError("Enquiry not found");
  if (enquiry.owner.toString() !== ownerId) {
    throw new ForbiddenError("You do not own the listing for this enquiry");
  }

  enquiry.status = status;
  await enquiry.save();

  await Notification.create({
    user: enquiry.tenant,
    type: "enquiry_status",
    text: `Your PG enquiry was ${status}.`,
  });

  const populated = await Enquiry.findById(enquiry._id)
    .populate("tenant", "name email phone role city workOrStudyPlace")
    .populate("owner", "name email phone role city")
    .populate("listing", "title area city rent")
    .lean();

  if (populated?.tenant?.email) {
    emailService
      .sendEmail({
        to: populated.tenant.email,
        template: `booking_${status}`,
        subject: `Your HomeBite booking request was ${status}`,
        html: `<p>Hi ${populated.tenant.name},</p><p>Your request for <strong>${populated.listing?.title || "PG listing"}</strong> was <strong>${status}</strong>.</p>`,
      })
      .catch(() => undefined);
  }

  return sanitizeEnquiry(populated, "owner");
}

async function listMessages(enquiryId, user, query) {
  const enquiry = await Enquiry.findById(enquiryId).lean();
  if (!enquiry) throw new NotFoundError("Enquiry not found");
  assertParticipant(enquiry, user);
  if (enquiry.status !== "accepted") {
    throw new ForbiddenError("Chat is only available after the enquiry is accepted");
  }

  const { page, limit, skip } = parsePagination(query);
  const [rows, total] = await Promise.all([
    Message.find({ enquiry: enquiryId }).sort({ createdAt: 1 }).skip(skip).limit(limit).lean(),
    Message.countDocuments({ enquiry: enquiryId }),
  ]);

  return paginatedResult(
    rows.map((m) => ({ ...m, id: m._id.toString() })),
    total,
    page,
    limit,
  );
}

async function postMessage(enquiryId, user, text) {
  const enquiry = await Enquiry.findById(enquiryId).lean();
  if (!enquiry) throw new NotFoundError("Enquiry not found");
  assertParticipant(enquiry, user);
  if (enquiry.status !== "accepted") {
    throw new ForbiddenError("Chat is only available after the enquiry is accepted");
  }

  const msg = await Message.create({ enquiry: enquiryId, sender: user.id, text });
  const recipient = user.id === enquiry.tenant.toString() ? enquiry.owner : enquiry.tenant;
  await Notification.create({
    user: recipient,
    type: "new_message",
    text: "You have a new message on your PG enquiry.",
  });

  return { ...msg.toObject(), id: msg._id.toString() };
}

export { createEnquiry, listMyEnquiries, getEnquiryById, respondToEnquiry, listMessages, postMessage };
