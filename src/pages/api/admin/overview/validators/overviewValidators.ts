import { z } from 'zod';

// Every list in the overview is a short "latest N" teaser.
export const overviewQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(10).default(5),
});

export type OverviewQuery = z.infer<typeof overviewQuerySchema>;
