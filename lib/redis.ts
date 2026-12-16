import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";

/**
 * Upstash Serverless Redis client (`Biblio` instance: c88a37c5-5e45-44a8-b495-5c633f2f9ce2).
 * Reads `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` directly from environment.
 */
export const upstashRedis = Redis.fromEnv();

/**
 * Sliding-window rate limiter powered by `@upstash/ratelimit` & `@upstash/redis`.
 * Used across HTTP auth, OTP requests, and API protection routes.
 */
export const bibloRateLimiter = new Ratelimit({
  redis: upstashRedis,
  limiter: Ratelimit.slidingWindow(60, "1 m"),
  analytics: true,
  prefix: "biblo:rl",
});

export const bibloAuthOtpLimiter = new Ratelimit({
  redis: upstashRedis,
  limiter: Ratelimit.slidingWindow(5, "5 m"),
  analytics: true,
  prefix: "biblo:rl:otp",
});

export default upstashRedis;
