import { z } from "@rheajs/core";

const boolQuery = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1")
  .optional();

const listPGsQuerySchema = z.object({
  city: z.string().trim().optional(),
  area: z.string().trim().optional(),
  q: z.string().trim().optional(),
  minRent: z.coerce.number().min(0).optional(),
  maxRent: z.coerce.number().min(0).optional(),
  category: z.enum(["budget", "standard", "premium"]).optional(),
  roomType: z.enum(["single", "shared", "pg", "flat"]).optional(),
  ac: boolQuery,
  attachedBathroom: boolQuery,
  wifi: boolQuery,
  furnished: boolQuery,
  laundry: boolQuery,
  food: boolQuery,
  security: boolQuery,
  maxDistance: z.coerce.number().min(0).optional(),
  vegFood: boolQuery,
  genderSpecific: z.enum(["any", "male", "female"]).optional(),
  sort: z.enum(["rent_asc", "rent_desc", "distance_asc", "distance", "newest"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

const facilitiesSchema = z
  .object({
    ac: z.boolean().default(false),
    attachedBathroom: z.boolean().default(false),
    wifi: z.boolean().default(false),
    furnished: z.boolean().default(false),
    laundry: z.boolean().default(false),
    food: z.boolean().default(false),
    security: z.boolean().default(false),
  })
  .partial();

const documentDetailSchema = z.object({
  docType: z.string().trim().min(2).max(80),
  title: z.string().trim().min(2).max(160),
  referenceNumber: z.string().trim().min(2).max(120),
  issuedBy: z.string().trim().max(120).optional().default(""),
  fileUrl: z.string().trim().min(1, "Document file upload is required"),
  notes: z.string().trim().max(300).optional().default(""),
});

const createPGSchema = z.object({
  title: z.string().trim().min(3).max(160),
  category: z.enum(["budget", "standard", "premium"]),
  rent: z.coerce.number().min(500),
  deposit: z.coerce.number().min(0).default(0),
  area: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  address: z.string().trim().max(300).optional().default(""),
  pincode: z.string().trim().max(10).optional().default(""),
  totalRooms: z.coerce.number().int().min(0).optional().default(1),
  availableRooms: z.coerce.number().int().min(0).optional().default(1),
  totalBeds: z.coerce.number().int().min(0).optional().default(1),
  availableBeds: z.coerce.number().int().min(0).optional().default(1),
  description: z.string().trim().max(2000).optional().default(""),
  verificationStatus: z.enum(["draft", "submitted"]).optional().default("submitted"),
  location: z
    .object({
      lat: z.coerce.number().min(-90).max(90),
      lng: z.coerce.number().min(-180).max(180),
    })
    .optional()
    .default({ lat: 0, lng: 0 }),
  distanceToCollege: z.coerce.number().min(0).default(0),
  roomType: z.enum(["single", "shared", "pg", "flat"]),
  facilities: facilitiesSchema.optional().default({}),
  genderSpecific: z.enum(["any", "male", "female"]).default("any"),
  preferredTenant: z.enum(["any", "students", "professionals"]).default("any"),
  availableFrom: z.coerce.date().optional().nullable(),
  rules: z.array(z.string().trim().max(200)).max(20).optional().default([]),
  photos: z
    .array(z.string().trim().min(1))
    .min(5, "Please upload at least 5 photos of the home and rooms")
    .max(15),
  documents: z
    .object({
      idProof: z.string().optional().default(""),
      ownershipProof: z.string().optional().default(""),
      utilityBill: z.string().optional().default(""),
      propertyTaxOrNoc: z.string().optional().default(""),
    })
    .optional(),
  documentDetails: z
    .array(documentDetailSchema)
    .min(2, "Please add at least Owner ID Proof and Ownership/Rental Proof with details")
    .max(12),
  availability: z.boolean().optional().default(true),
});

const updatePGSchema = createPGSchema.partial();

const updatePGStatusSchema = z.object({
  status: z.enum(["paused", "rented", "approved"]),
});

export { listPGsQuerySchema, createPGSchema, updatePGSchema, updatePGStatusSchema };
