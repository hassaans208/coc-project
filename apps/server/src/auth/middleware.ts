import { clerkClient, getAuth } from "@clerk/express";
import type { NextFunction, Request, Response } from "express";
import { Recruit } from "../models/index.js";
import { ensureOrgSeeded } from "../orgSeedCache.js";

/**
 * `requireAuth()` from @clerk/express redirects unauthenticated requests to a
 * sign-in URL — fine for server-rendered pages, wrong for a JSON API (a fetch
 * client would see a 302, not a 401). This returns JSON instead.
 */
export function requireApiAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = getAuth(req);
  if (!auth.userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}

/**
 * Extracts the active Clerk organization onto the request, 403s if there
 * isn't one, and lazily seeds that org's default company structure on its
 * first-ever authenticated request (idempotent — see orgSeed.ts).
 */
export async function requireOrg(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = getAuth(req);
  if (!auth.orgId) {
    res.status(403).json({ error: "No active organization" });
    return;
  }

  req.orgId = auth.orgId;
  req.orgRole = auth.orgRole ?? undefined;

  try {
    await ensureOrgSeeded(auth.orgId, auth.userId!);
    next();
  } catch (err) {
    next(err);
  }
}

/** Links the Clerk session to a Recruit by {email, orgId} on first request; caches via clerkUserId after. */
export async function linkRecruit(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = getAuth(req);
  const orgId = req.orgId!;
  try {
    const byClerkId = await Recruit.findOne({ orgId, clerkUserId: auth.userId });
    if (byClerkId) {
      req.recruit = byClerkId;
      return next();
    }

    const user = await clerkClient.users.getUser(auth.userId!);
    const email = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)?.emailAddress;
    if (!email) {
      res.status(403).json({ error: "Clerk account has no email to match against a recruit" });
      return;
    }

    const byEmail = await Recruit.findOne({ orgId, email });
    if (!byEmail) {
      res.status(403).json({ error: "No recruit found for this email in the active organization" });
      return;
    }

    byEmail.clerkUserId = auth.userId!;
    await byEmail.save();
    req.recruit = byEmail;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.orgRole !== "org:admin") {
    res.status(403).json({ error: "Admin only" });
    return;
  }
  next();
}
