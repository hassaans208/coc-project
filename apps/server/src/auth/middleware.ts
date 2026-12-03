import { clerkClient, getAuth } from "@clerk/express";
import type { NextFunction, Request, Response } from "express";
import { Recruit } from "../models/index.js";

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

/** Links the Clerk session to a Recruit by email on first request; caches via clerkUserId after. */
export async function linkRecruit(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = getAuth(req);
  try {
    const byClerkId = await Recruit.findOne({ clerkUserId: auth.userId });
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

    const byEmail = await Recruit.findOne({ email });
    if (!byEmail) {
      res.status(403).json({ error: "No recruit found for this email" });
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

export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const auth = getAuth(req);
  try {
    const user = await clerkClient.users.getUser(auth.userId!);
    if (user.publicMetadata?.role !== "admin") {
      res.status(403).json({ error: "Admin only" });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}
