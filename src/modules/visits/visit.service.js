import { BadRequestError, ForbiddenError, NotFoundError } from "@rheajs/core";
import { Enquiry, Notification, PGListing, VisitSlot } from "../../models/index.js";

async function proposeVisit(tenantId, { enquiry: enquiryId, slot }) {
  const enquiry = await Enquiry.findById(enquiryId);
  if (!enquiry) throw new NotFoundError("Enquiry not found");
  if (enquiry.tenant.toString() !== tenantId) {
    throw new ForbiddenError("You can only propose visits for your own enquiries");
  }
  if (enquiry.status === "rejected") {
    throw new BadRequestError("Cannot schedule a visit for a rejected enquiry");
  }

  const visit = await VisitSlot.create({
    listing: enquiry.listing,
    enquiry: enquiry._id,
    tenant: tenantId,
    slot,
    status: "proposed",
  });

  await Notification.create({
    user: enquiry.owner,
    type: "visit_proposed",
    text: "A tenant proposed a visit slot for your PG listing.",
  });

  return { ...visit.toObject(), id: visit._id.toString() };
}

async function respondToVisit(visitId, ownerId, status) {
  const visit = await VisitSlot.findById(visitId);
  if (!visit) throw new NotFoundError("Visit slot not found");

  const listing = await PGListing.findById(visit.listing);
  if (!listing) throw new NotFoundError("PG listing not found");
  if (listing.owner.toString() !== ownerId) {
    throw new ForbiddenError("Only the listing owner can confirm or cancel this visit");
  }

  visit.status = status;
  await visit.save();

  await Notification.create({
    user: visit.tenant,
    type: "visit_status",
    text: `Your visit slot for "${listing.title}" was ${status}.`,
  });

  return { ...visit.toObject(), id: visit._id.toString() };
}

export { proposeVisit, respondToVisit };
