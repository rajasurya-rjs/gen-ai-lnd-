import { DatabaseError } from "./errors.js";

/**
 * Runs one MongoDB operation and converts any driver/Mongoose failure into a
 * DatabaseError (HTTP 500). Controllers wrap every query and write in this so a
 * lost connection or rejected write never leaks a stack trace to the client.
 */
export async function dbCall(operation, fn) {
  try {
    return await fn();
  } catch (err) {
    throw new DatabaseError(operation, { cause: err });
  }
}
