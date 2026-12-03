import { Router } from "express";
import { linkRecruit, requireApiAuth, requireOrg } from "../auth/middleware.js";
import { Department, Designation, Recruit } from "../models/index.js";

export function orgRouter(): Router {
  const router = Router();
  router.use(requireApiAuth, requireOrg, linkRecruit);

  router.get("/departments", async (req, res, next) => {
    try {
      res.json(await Department.find({ orgId: req.orgId }));
    } catch (err) {
      next(err);
    }
  });

  router.get("/designations", async (req, res, next) => {
    try {
      res.json(await Designation.find({ orgId: req.orgId }));
    } catch (err) {
      next(err);
    }
  });

  // Minimal directory (name/type only) so chat/timeline can render human-readable
  // labels without requiring admin rights, unlike the full /api/recruits list.
  router.get("/recruits", async (req, res, next) => {
    try {
      const recruits = await Recruit.find({ orgId: req.orgId }).select("name type designation");
      res.json(recruits);
    } catch (err) {
      next(err);
    }
  });

  router.get("/chart", async (req, res, next) => {
    try {
      const orgId = req.orgId;
      const [designations, recruits] = await Promise.all([Designation.find({ orgId }), Recruit.find({ orgId })]);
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
