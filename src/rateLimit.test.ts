import { describe, expect, it } from "vitest";
import { isRateLimitMessage, rateLimitError, rateLimitMessage, rateLimitWaitSeconds } from "./rateLimit";

const h = (o: Record<string, string>) => new Headers(o);
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

describe("rateLimitWaitSeconds", () => {
  it("reads Hugging Face's RateLimit header", () => {
    expect(rateLimitWaitSeconds(h({ ratelimit: '"api";r=0;t=298' }), NOW)).toBe(298);
  });
  it("prefers Retry-After in seconds", () => {
    expect(rateLimitWaitSeconds(h({ "retry-after": "42", ratelimit: '"api";r=0;t=298' }), NOW)).toBe(42);
  });
  it("reads Retry-After as a date", () => {
    expect(rateLimitWaitSeconds(h({ "retry-after": new Date(NOW + 90_000).toUTCString() }), NOW)).toBe(90);
  });
  it("is null when the reply doesn't say", () => {
    expect(rateLimitWaitSeconds(h({}), NOW)).toBeNull();
    expect(rateLimitWaitSeconds(h({ ratelimit: '"api";r=0' }), NOW)).toBeNull();
  });
});

describe("rateLimitMessage", () => {
  it("says to try later without a wait time", () => {
    expect(rateLimitMessage(null, NOW)).toBe("Hugging Face rate limit hit. Try again later.");
  });
  it("gives minutes, rounded up, and the clock time", () => {
    expect(rateLimitMessage(298, NOW)).toMatch(/^Hugging Face rate limit hit\. Try again in about 5 min \(after .+\)\.$/);
  });
  it("gives seconds under a minute", () => {
    expect(rateLimitMessage(40, NOW)).toMatch(/in about 40 s /);
  });
  it("is recognised as a rate-limit message", () => {
    expect(isRateLimitMessage(rateLimitError(h({ ratelimit: '"api";r=0;t=10' }), NOW))).toBe(true);
    expect(isRateLimitMessage("HTTP 500")).toBe(false);
  });
});
