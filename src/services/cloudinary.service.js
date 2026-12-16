import { v2 as cloudinary } from "cloudinary";
import { AppError } from "@rheajs/core";
import { env } from "../config/env.js";

function ensureConfigured() {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new AppError(503, "UPLOAD_UNCONFIGURED", "Cloudinary credentials are not configured", { expose: true });
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
  });
}

async function uploadImageBuffer(buffer, folder = "homebite") {
  ensureConfigured();
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ folder, resource_type: "image" }, (err, result) => {
      if (err) {
        return reject(new AppError(502, "UPLOAD_FAILED", "Image upload to Cloudinary failed", { expose: true }));
      }
      resolve({ url: result.secure_url, publicId: result.public_id });
    });
    stream.end(buffer);
  });
}

const cloudinaryService = { uploadImageBuffer };

export { cloudinaryService };
