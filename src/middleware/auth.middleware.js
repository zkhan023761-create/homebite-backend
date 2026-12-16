import { ForbiddenError, NotFoundError } from "@rheajs/core";
import { authenticate, optionalAuth, requireRole as rheaRequireRole } from "@rheajs/auth";
import { jwt } from "../config/auth.js";

/** Requires a valid JWT access token. Populates req.user with { id, roles, ... }. */
const requireAuth = authenticate(jwt);

/** Populates req.user when a valid token is present, otherwise leaves req.user undefined. */
const maybeAuth = optionalAuth(jwt);

/** Enforces that req.user has at least one of the allowed roles. */
const requireRole = (...roles) => rheaRequireRole(...roles);

/**
 * Ownership middleware factory.
 * Rhea.js does not provide per-record access checks, so we enforce ownership here.
 * Attaches the loaded document to req.resource for downstream handlers.
 */
function requireOwnership(findById, ownerField = "owner", resourceName = "Resource") {
  return async (req, _res, next) => {
    const doc = await findById(req.params.id);
    if (!doc) throw new NotFoundError(`${resourceName} not found`);
    const ownerId = doc[ownerField]?._id?.toString?.() ?? doc[ownerField]?.toString?.();
    if (!ownerId || ownerId !== req.user.id) {
      throw new ForbiddenError(`You do not own this ${resourceName.toLowerCase()}`);
    }
    req.resource = doc;
    next();
  };
}

export { requireAuth, maybeAuth, requireRole, requireOwnership };
