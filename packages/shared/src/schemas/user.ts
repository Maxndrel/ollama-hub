import { z } from "zod";
import { entityIdSchema, timestampMsSchema } from "./common.js";

export const userSchema = z.object({
  id: entityIdSchema,
  name: z.string().min(1),
  createdAt: timestampMsSchema,
});
export type User = z.infer<typeof userSchema>;
