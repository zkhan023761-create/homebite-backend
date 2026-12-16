import multer from "multer";
import { BadRequestError, Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { aiService } from "../../services/ai.service.js";
import { speechService } from "../../services/speech.service.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createMenuItemSchema, updateMenuItemSchema } from "./menu.schema.js";
import { createMenuItem, getCookProfileForUser, listMyMenuItems, updateMenuItem } from "./menu.service.js";

const ALLOWED_AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/webm",
  "video/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
]);

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const baseType = String(file.mimetype || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_AUDIO_TYPES.has(baseType)) {
      return cb(new BadRequestError("Unsupported audio format. Allowed: mp3, wav, webm, ogg, m4a."), false);
    }
    cb(null, true);
  },
});

const menuRouter = Router();

menuRouter.get("/mine", requireAuth, requireRole("cook"), async (req, res) => {
  sendSuccess(res, await listMyMenuItems(req.user.id));
});

menuRouter.post("/", requireAuth, requireRole("cook"), validate({ body: createMenuItemSchema }), async (req, res) => {
  sendSuccess(res, await createMenuItem(req.user.id, req.body), "Menu item created", 201);
});

menuRouter.patch(
  "/:id",
  requireAuth,
  requireRole("cook"),
  validate({ params: idParamSchema, body: updateMenuItemSchema }),
  async (req, res) => {
    sendSuccess(res, await updateMenuItem(req.params.id, req.user.id, req.body), "Menu item updated");
  },
);

/**
 * Voice-to-Food Listing:
 * Uploads audio -> speech-to-text -> AI strict JSON { items[], mealType, price } -> returns DRAFT (not published).
 */
menuRouter.post("/voice", requireAuth, requireRole("cook"), audioUpload.single("audio"), async (req, res) => {
  if (!req.file) {
    throw new BadRequestError("Audio file is required under field 'audio'");
  }
  await getCookProfileForUser(req.user.id);

  const transcript = await speechService.transcribeAudio({
    buffer: req.file.buffer,
    mimetype: req.file.mimetype,
    originalname: req.file.originalname,
  });

  const draft = await aiService.parseMenuFromTranscript(transcript, {
    currentHour: req.body?.clientHour !== undefined ? Number(req.body.clientHour) : new Date().getHours(),
  });

  sendSuccess(res, {
    draft: { ...draft, createdBy: "voice" },
    transcript,
    published: false,
  });
});

menuRouter.post("/translate", async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  const targetLang = ["en", "hi", "ur"].includes(req.body?.targetLang) ? req.body.targetLang : "en";
  const translated = await aiService.translateMenuItems(items, targetLang);
  sendSuccess(res, { items: translated, targetLang });
});

/** Cook confirms the edited voice draft and publishes it to the menu. */
menuRouter.post(
  "/voice/confirm",
  requireAuth,
  requireRole("cook"),
  validate({ body: createMenuItemSchema }),
  async (req, res) => {
    sendSuccess(
      res,
      await createMenuItem(req.user.id, { ...req.body, createdBy: "voice" }),
      "Voice menu item published",
      201,
    );
  },
);

export { menuRouter };
