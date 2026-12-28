import { Router } from "express";
import { z } from "zod";
import type { ScopedDb } from "../lib/tenant";
import { withTableHoldLock } from "../lib/tableLock";
import { authenticate } from "../middleware/auth";
import { conflictMessage, findConflict } from "../lib/tableAvailability";
import { ISO_DATE_REGEX, zonedDayBounds } from "../lib/time";

const router = Router();

// Open to every role: holding a table for a VIP or taking one out of service is a host-stand
// call, same as changing a table's status.
router.use(authenticate);

const include = { table: true, createdBy: { select: { id: true, name: true } } };

// Blocks overlapping the restaurant's calendar day `date`.
router.get("/", async (req, res) => {
  const dateParam = typeof req.query.date === "string" ? req.query.date : null;
  if (!dateParam || !ISO_DATE_REGEX.test(dateParam)) {
    return res.status(400).json({ error: "date query param is required (YYYY-MM-DD)" });
  }
  const { start, end } = zonedDayBounds(dateParam, req.restaurant.timezone);
  const blocks = await req.db.tableBlock.findMany({
    where: { startsAt: { lt: end }, endsAt: { gt: start } },
    include,
    orderBy: { startsAt: "asc" },
  });
  res.json(blocks);
});

const blockSchema = z.object({
  tableId: z.string().uuid(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  reason: z.string().trim().max(200).optional().nullable(),
});

async function validateBlock(tx: ScopedDb, tz: string, data: z.infer<typeof blockSchema>) {
  if (data.endsAt <= data.startsAt) return "Block end must be after its start";
  const table = await tx.restaurantTable.findUnique({ where: { id: data.tableId } });
  if (!table) return "Table not found";
  // A block can't silently strand a party already booked on that table at that time.
  const conflict = await findConflict(tx, {
    tableIds: [data.tableId],
    start: data.startsAt,
    durationMinutes: (data.endsAt.getTime() - data.startsAt.getTime()) / 60_000,
    ignoreBlocks: true,
  });
  if (conflict) return conflictMessage(conflict, tz);
  return null;
}

router.post("/", async (req, res) => {
  const parsed = blockSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const result = await withTableHoldLock(req.db, req.restaurant.id, async (tx) => {
    const error = await validateBlock(tx, req.restaurant.timezone, parsed.data);
    if (error) return { error, status: error === "Table not found" ? 404 : 409 };
    const block = await tx.tableBlock.create({
      data: { ...parsed.data, restaurantId: req.restaurant.id, reason: parsed.data.reason || null, createdById: req.user!.sub },
      include,
    });
    return { block };
  });
  if ("error" in result) return res.status(result.status!).json({ error: result.error });
  res.status(201).json(result.block);
});

router.patch("/:id", async (req, res) => {
  const parsed = blockSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message });
  }
  const result = await withTableHoldLock(req.db, req.restaurant.id, async (tx) => {
    const existing = await tx.tableBlock.findUnique({ where: { id: req.params.id } });
    if (!existing) return { error: "Block not found", status: 404 };

    const merged = {
      tableId: parsed.data.tableId ?? existing.tableId,
      startsAt: parsed.data.startsAt ?? existing.startsAt,
      endsAt: parsed.data.endsAt ?? existing.endsAt,
      reason: parsed.data.reason !== undefined ? parsed.data.reason : existing.reason,
    };
    const error = await validateBlock(tx, req.restaurant.timezone, merged);
    if (error) return { error, status: error === "Table not found" ? 404 : 409 };

    const block = await tx.tableBlock.update({
      where: { id: existing.id },
      data: { ...merged, reason: merged.reason || null },
      include,
    });
    return { block };
  });
  if ("error" in result) return res.status(result.status!).json({ error: result.error });
  res.json(result.block);
});

router.delete("/:id", async (req, res) => {
  await req.db.tableBlock.delete({ where: { id: req.params.id } });
  res.status(204).send();
});

export default router;
