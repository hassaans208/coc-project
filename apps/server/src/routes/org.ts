import { Router } from "express";
import { linkRecruit, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Department, Designation, Recruit } from "../models/index.js";

export function orgRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit);

  router.get("/departments", async (_req, res, next) => {
    try {
      res.json(await Department.find());
    } catch (err) {
      next(err);
    }
  });

  router.get("/designations", async (_req, res, next) => {
    try {
      res.json(await Designation.find());
    } catch (err) {
      next(err);
    }
  });

  // Minimal directory (name/type only) so chat/timeline can render human-readable
  // labels without requiring admin rights, unlike the full /api/recruits list.
  router.get("/recruits", async (_req, res, next) => {
    try {
      const recruits = await Recruit.find().select("name type designation");
      res.json(recruits);
    } catch (err) {
      next(err);
    }
  });

  router.get("/chart", async (_req, res, next) => {
    try {
      const [designations, recruits] = await Promise.all([Designation.find(), Recruit.find()]);
      const recruitByDesignation = new Map(recruits.map((r) => [r.designation.toString(), r]));

      const nodes = designations.map((d) => ({
        id: d._id.toString(),
        title: d.title,
        departmentId: d.department.toString(),
        parentId: d.parent ? d.parent.toString() : null,
        recruit: recruitByDesignation.get(d._id.toString()) ?? null,
      }));

      res.json(nodes);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
