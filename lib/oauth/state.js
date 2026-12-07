import { randomBytes, timingSafeEqual } from "node:crypto";

export function createOAuthState() {
  return randomBytes(32).toString("hex");
}

export function isValidOAuthState(expected, actual) {
  if (!expected || !actual || expected.length !== actual.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

export function getAppUrl(request) {
  return process.env.APP_URL || new URL(request.url).origin;
}

export function oauthCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 600,
    path: "/",
  };
}
