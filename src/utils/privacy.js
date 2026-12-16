/**
 * Removes phone and email from a user object unless contact sharing is unlocked
 * (i.e. an enquiry has status === "accepted").
 */
function redactUserContact(user, allowContact = false) {
  if (!user) return null;
  const plain = typeof user.toObject === "function" ? user.toObject() : { ...user };
  const id = (plain._id ?? plain.id)?.toString();
  const base = {
    id,
    name: plain.name,
    role: plain.role,
    city: plain.city ?? "",
    workOrStudyPlace: plain.workOrStudyPlace ?? "",
  };
  if (allowContact) {
    base.email = plain.email;
    base.phone = plain.phone ?? "";
  }
  return base;
}

export { redactUserContact };
