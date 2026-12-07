// Keeps a public phone number from becoming a free AI endpoint:
// - /twiml only answers requests Twilio signed (X-Twilio-Signature),
// - the relay socket only accepts the short-lived token that TwiML handed out,
// - a cap on simultaneous calls and on call length bounds the bill.
// All of it switches on when TWILIO_AUTH_TOKEN is set; local play stays open.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Twilio's request signature: HMAC-SHA1 over the full URL plus POST params sorted by name, base64. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function validTwilioRequest(authToken: string, url: string, params: Record<string, string>, signature: string | undefined): boolean {
  return typeof signature === "string" && safeEqual(twilioSignature(authToken, url, params), signature);
}

/** A relay token: expiry, nonce and an HMAC, so only sockets opened from our own TwiML get in. */
export function issueRelayToken(secret: string, ttlMs = 60_000, now = Date.now()): string {
  const body = `${now + ttlMs}.${randomBytes(9).toString("base64url")}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

export function checkRelayToken(secret: string, token: string | null | undefined, now = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const body = `${parts[0]}.${parts[1]}`;
  if (!safeEqual(createHmac("sha256", secret).update(body).digest("base64url"), parts[2])) return false;
  return Number(parts[0]) >= now;
}

/** What a caller hears when every line is taken: in the operator's own voice, so it sounds like part of the game. */
export function busyTwiml(voice?: { provider: string; voice: string }, maxMinutes = 20): string {
  const attr = voice ? ` voice="${voice.provider}.${voice.voice}"` : "";
  return `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response><Say${attr}>You've reached Dial-a-Mystery. Every detective line is busy right now. ` +
    `A case takes at most ${maxMinutes} minutes, so please call back in a few minutes. Goodbye, detective.</Say><Hangup/></Response>`;
}
