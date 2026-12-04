import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { FINANCE_LOCKED } from "./contract.js";

export const pinSchema = z.string().regex(/^\d{4}$/, "O PIN tem 4 dígitos");

const SESSION_MS = 15 * 60_000;
const MAX_FAILURES = 5;
const BLOCK_MS = 5 * 60_000;

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pin, salt, 32).toString("hex")}`;
}

export function pinMatches(pin: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (salt === undefined || hash === undefined) return false;
  return timingSafeEqual(scryptSync(pin, salt, 32), Buffer.from(hash, "hex"));
}

export type UnlockResult = { token: string | null; blockedUntil: number | null };

export class FinanceLock {
  private readonly sessions = new Map<string, number>();
  private failures = 0;
  private blockedUntil = 0;

  constructor(private readonly now: () => number = Date.now) {}

  unlock(pin: string, stored: string): UnlockResult {
    const now = this.now();
    if (now < this.blockedUntil) return { token: null, blockedUntil: this.blockedUntil };
    if (!pinMatches(pin, stored)) {
      this.failures += 1;
      if (this.failures >= MAX_FAILURES) {
        this.failures = 0;
        this.blockedUntil = now + BLOCK_MS;
        return { token: null, blockedUntil: this.blockedUntil };
      }
      return { token: null, blockedUntil: null };
    }
    this.failures = 0;
    const token = randomUUID();
    this.sessions.set(token, now + SESSION_MS);
    return { token, blockedUntil: null };
  }

  assertUnlocked(token: string): void {
    const now = this.now();
    const expiresAt = this.sessions.get(token);
    if (expiresAt === undefined || expiresAt < now) {
      this.sessions.delete(token);
      throw new Error(FINANCE_LOCKED);
    }
    this.sessions.set(token, now + SESSION_MS);
  }

  lockAll(): void {
    this.sessions.clear();
  }
}
