import { z } from 'zod';

// Every list in the overview is a short "latest N" teaser.
export const overviewQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(10).default(5),
  // The not-shown-to-customers card is a grid of mini cards, so it lists more.
  hiddenLimit: z.coerce.number().int().min(1).max(24).default(12),
});

export type OverviewQuery = z.infer<typeof overviewQuerySchema>;
