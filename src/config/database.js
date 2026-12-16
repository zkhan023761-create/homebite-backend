import mongoose from "mongoose";

import { env } from "./env.js";

/** Connects Mongoose before the server starts listening. Fails fast if MongoDB is unreachable. */
async function connectDatabase(logger, uri = env.MONGODB_URI) {
  try {
    await mongoose.connect(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
      appName: "homebite-api",
    });
    await mongoose.connection.db.admin().ping();
  } catch (err) {
    await mongoose.disconnect().catch(() => undefined);
    throw new Error("Could not connect to MongoDB. Check MONGODB_URI and that the server is running.", { cause: err });
  }
  logger?.info({ database: mongoose.connection.db.databaseName }, "MongoDB connected");
}

/** The underlying MongoDB Db instance (used by Rhea's refresh token store). */
function getDb() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    throw new Error("Database is not connected");
  }
  return mongoose.connection.db;
}

async function pingDatabase() {
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return false;
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}

async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export { connectDatabase, getDb, pingDatabase, disconnectDatabase };
