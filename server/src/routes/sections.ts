import { Router } from "express";
import { z } from "zod";
import { authenticate, authorize } from "../middleware/auth";

const router = Router();

router.use(authenticate);

// Read for every role — the floor plan's section selector needs this regardless of who's viewing.
router.get("/", async (req, res) => {
  const sections = await req.db.section.findMany({ orderBy: { position: "asc" } });
  res.json(sections);
});

const sectionSchema = z.object({
  name: z.string().min(1),
  position: z.number().int().optional(),
});

router.post("/", authorize("ADMIN", "MANAGER"), async (req, res) => {
  const parsed = sectionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const existing = await req.db.section.findFirst({ where: { name: parsed.data.name } });
  if (existing) {
    return res.status(409).json({ error: `A section named "${parsed.data.name}" already exists` });
  }
  if (parsed.data.position === undefined) {
    const count = await req.db.section.count();
    parsed.data.position = count;
  }
  const section = await req.db.section.create({ data: { name: parsed.data.name, position: parsed.data.position, restaurantId: req.restaurant.id } });
  res.status(201).json(section);
});

const updateSectionSchema = sectionSchema.partial();

router.patch("/:id", authorize("ADMIN", "MANAGER"), async (req, res) => {
  const parsed = updateSectionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  try {
    const section = await req.db.section.update({ where: { id: req.params.id }, data: parsed.data });
    res.json(section);
  } catch {
    res.status(404).json({ error: "Section not found" });
  }
});

router.delete("/:id", authorize("ADMIN", "MANAGER"), async (req, res) => {
  try {
    // Tables in this section fall back to "no section" (schema onDelete: SetNull) rather than
    // being deleted — removing a section should never take tables with it.
    await req.db.section.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch {
    res.status(404).json({ error: "Section not found" });
  }
});

export default router;
