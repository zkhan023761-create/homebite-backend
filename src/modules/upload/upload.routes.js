import multer from "multer";
import { BadRequestError, Router, sendSuccess } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { cloudinaryService } from "../../services/cloudinary.service.js";

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      return cb(new BadRequestError("Unsupported image type. Allowed: jpeg, png, webp."), false);
    }
    cb(null, true);
  },
});

const uploadRouter = Router();

uploadRouter.post(
  "/",
  requireAuth,
  requireRole("owner", "cook"),
  imageUpload.single("file"),
  async (req, res) => {
    if (!req.file) {
      throw new BadRequestError("Image file is required under field 'file'");
    }
    const result = await cloudinaryService.uploadImageBuffer(req.file.buffer, `homebite/${req.user.role}s`);
    sendSuccess(res, result, "Image uploaded", 201);
  },
);

export { uploadRouter };
