import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createEnquirySchema, createMessageSchema, updateEnquirySchema } from "./enquiry.schema.js";
import {
  createEnquiry,
  getEnquiryById,
  listMessages,
  listMyEnquiries,
  postMessage,
  respondToEnquiry,
} from "./enquiry.service.js";

const enquiryRouter = Router();

enquiryRouter.use(requireAuth);

enquiryRouter.post("/", requireRole("tenant"), validate({ body: createEnquirySchema }), async (req, res) => {
  sendSuccess(res, await createEnquiry(req.user.id, req.body), "Enquiry sent", 201);
});

enquiryRouter.get("/", requireRole("tenant", "owner"), async (req, res) => {
  sendSuccess(res, await listMyEnquiries(req.user, req.query));
});

enquiryRouter.get("/:id", validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await getEnquiryById(req.params.id, req.user));
});

enquiryRouter.patch(
  "/:id",
  requireRole("owner"),
  validate({ params: idParamSchema, body: updateEnquirySchema }),
  async (req, res) => {
    sendSuccess(res, await respondToEnquiry(req.params.id, req.user.id, req.body.status), "Enquiry updated");
  },
);

enquiryRouter.get("/:id/messages", validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await listMessages(req.params.id, req.user, req.query));
});

enquiryRouter.post(
  "/:id/messages",
  validate({ params: idParamSchema, body: createMessageSchema }),
  async (req, res) => {
    sendSuccess(res, await postMessage(req.params.id, req.user, req.body.text), "Message sent", 201);
  },
);

export { enquiryRouter };
