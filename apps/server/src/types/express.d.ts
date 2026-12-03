import type { HydratedDocument } from "mongoose";
import type { RecruitDoc } from "../models/Recruit.js";

declare global {
  namespace Express {
    interface Request {
      recruit?: HydratedDocument<RecruitDoc>;
      orgId?: string;
      orgRole?: string;
    }
  }
}

export {};
