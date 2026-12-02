/**
 * Rate Limiter Module
 * 
 * Implements multi-level rate limiting:
 * - Global rate limit: 1000 requests/second
 * - IP-based rate limit: 300 requests/minute
 * - User-based rate limit: 200 requests/minute
 * 
 * Uses Redis for distributed rate limiting across multiple instances.
 */

import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import type { Store } from 'express-rate-limit';
import { createClient } from 'redis';
import type { Request, Response } from 'express';

// Redis client for rate limiting
let redisClient: ReturnType<typeof createClient> | null | undefined;

/**
 * Preserve the development-preview and health-check bypass for every layer.
 * Production game resources are handled separately, only by IP/user limiters.
 */
export function shouldSkipDevelopmentRateLimit(req: Request): boolean {
  return process.env.NODE_ENV === 'development' || req.path === '/health' || req.path === '/api/health';
}

const GAME_ENTRY_PATHS = new Set(['/', '/game', '/game/first-store', '/opening', '/dashboard']);
const MICROPOLIS_ASSET_EXTENSION = /\.(?:js|wasm|data|json|png|md|txt)$/i;
const VITE_ASSET_EXTENSION = /\.(?:js|mjs|css|map|wasm|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|mp3|ogg|wav|mp4|webm|glb|gltf|ktx2)$/i;

/**
 * A narrow, read-only game resource allowlist, not a generic extension bypass.
 * Express strips mount prefixes from req.path (e.g. /api/assets/foo.js becomes
 * /assets/foo.js), so inspect the full originalUrl without URL normalization.
 * Reject encoded/ambiguous paths, dot segments, hidden files and backslashes
 * rather than decoding or resolving them into an allowlisted static path.
 */
export function isReadOnlyGameResource(req: Request): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;

  const path = (req.originalUrl || `${req.baseUrl || ''}${req.path || ''}`).split('?')[0];
  if (GAME_ENTRY_PATHS.has(path) || path === '/__manus__/version.json') return true;

  const segments = path.split('/');
  const directory = segments[1];
  if (segments[0] !== '' || segments.length < 3 || (directory !== 'micropolis' && directory !== 'assets')) {
    return false;
  }
  if (!segments.slice(2).every(segment => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(segment))) {
    return false;
  }

  const extension = directory === 'micropolis' ? MICROPOLIS_ASSET_EXTENSION : VITE_ASSET_EXTENSION;
  return extension.test(segments[segments.length - 1]);
}

/** Only IP/user budgets exclude game loading; global/API protection stays on. */
export function shouldSkipClientRateLimit(req: Request): boolean {
  return shouldSkipDevelopmentRateLimit(req) || isReadOnlyGameResource(req);
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const forwardedIp = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim();
  const rawIp = forwardedIp || req.ip || '127.0.0.1';
  return ipKeyGenerator(rawIp);
}

/**
 * Initialize Redis client for rate limiting
 */
async function initializeRedisClient() {
  if (redisClient !== undefined) {
    return redisClient;
  }

  // Only attempt Redis connection if explicitly configured
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    console.log('[RateLimiter] Redis not configured, using memory store');
    redisClient = null;
    return null;
  }

  try {
    redisClient = createClient({ url: redisUrl });
    
    redisClient.on('error', (err) => {
      console.error('[RateLimiter] Redis error:', err);
    });

    // Set a timeout for connection attempt
    const connectPromise = redisClient.connect();
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('Redis connection timeout')), 5000)
    );

    await Promise.race([connectPromise, timeoutPromise]);
    console.log('[RateLimiter] Redis client connected');
    return redisClient;
  } catch (error) {
    console.warn('[RateLimiter] Failed to connect to Redis, using memory store:', error);
    redisClient = null;
    return null;
  }
}

/**
 * Global rate limiter (1000 requests/second)
 */
export function createGlobalRateLimiter() {
  return rateLimit({
    windowMs: 1 * 1000, // 1 second
    max: 1000, // 1000 requests per second
    message: 'Too many requests from this server, please try again later.',
    standardHeaders: true, // Return rate limit info in `RateLimit-*` headers
    legacyHeaders: false, // Disable `X-RateLimit-*` headers
    skip: (req: Request) => shouldSkipDevelopmentRateLimit(req),
  });
}

/**
 * IP-based rate limiter (300 requests/minute)
 */
export async function createIpRateLimiter() {
  let client = null;
  try {
    client = await initializeRedisClient();
  } catch (error) {
    console.warn('[RateLimiter] Redis initialization failed, using memory store');
    client = null;
  }

  const store = client
    ? new RedisStore({
        client: client as any,
        prefix: 'rate-limit:ip:',
        expiry: 60, // 60 seconds
      } as any)
    : undefined;

  return rateLimit({
    store: store as unknown as Store,
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 300, // 300 requests per minute per IP (increased for better UX)
    message: 'Too many requests from this IP, please try again after a minute.',
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: getClientIp,
    skip: (req: Request) => shouldSkipClientRateLimit(req),
  });
}

/**
 * User-based rate limiter (200 requests/minute)
 */
export async function createUserRateLimiter() {
  let client = null;
  try {
    client = await initializeRedisClient();
  } catch (error) {
    console.warn('[RateLimiter] Redis initialization failed, using memory store');
    client = null;
  }

  const store = client
    ? new RedisStore({
        client: client as any,
        prefix: 'rate-limit:user:',
        expiry: 60, // 60 seconds
      } as any)
    : undefined;

  return rateLimit({
    store: store as unknown as Store,
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 200, // 200 requests per minute per user (increased for better UX)
    message: 'Too many requests from this user, please try again after a minute.',
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const userId = (req as any).user?.id;
      if (userId) {
        return `user:${userId}`;
      }
      return getClientIp(req);
    },
    skip: (req: Request) => shouldSkipClientRateLimit(req) || req.path === '/api/oauth/callback',
  });
}

/**
 * API endpoint rate limiter (stricter for sensitive endpoints)
 */
export async function createApiRateLimiter() {
  let client = null;
  try {
    client = await initializeRedisClient();
  } catch (error) {
    console.warn('[RateLimiter] Redis initialization failed, using memory store');
    client = null;
  }

  const store = client
    ? new RedisStore({
        client: client as any,
        prefix: 'rate-limit:api:',
        expiry: 60, // 60 seconds
      } as any)
    : undefined;

  return rateLimit({
    store: store as unknown as Store,
    windowMs: 1 * 60 * 1000, // 1 minute
    max: (req: Request) => {
      // Stricter limits for sensitive endpoints
      const path = req.path;
      if (path.includes('/secret') || path.includes('/agent') || path.includes('/admin')) {
        return 20; // 20 requests per minute for sensitive endpoints
      }
      return 100; // 100 requests per minute for other endpoints
    },
    message: 'Too many API requests, please try again later.',
    skip: (req: Request) => shouldSkipDevelopmentRateLimit(req),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => {
      const userId = (req as any).user?.id;
      if (userId) {
        return `api:${userId}`;
      }
      return `api:${getClientIp(req)}`;
    },
  });
}

/**
 * Cleanup Redis connection
 */
export async function closeRedisClient() {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    console.log('[RateLimiter] Redis client closed');
  }
}

/**
 * Get Redis client
 */
export function getRedisClient() {
  return redisClient;
}
