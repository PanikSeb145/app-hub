import { z } from "zod";

export const CHANNELS = ["stable", "beta"] as const;

const versionSchema = z
  .string()
  .refine((value) => value.split(".").length >= 3, "Version muss SemVer sein (x.y.z)");

export const appEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: versionSchema,
  channel: z.enum(CHANNELS).default("stable"),
  url: z
    .string()
    .url()
    .refine((value) => value.startsWith("https://"), "Nur HTTPS erlaubt"),
  androidUrl: z
    .string()
    .url()
    .refine((value) => value.startsWith("https://"), "Nur HTTPS erlaubt")
    .optional(),
  androidSha256: z.string().length(64).optional(),
  sha256: z.string().length(64),
  signature: z.string().optional(),
  notes: z.string().optional(),
  publishedAt: z.string().optional(),
});

export const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string(),
  apps: z.array(appEntrySchema),
});

export type AppEntry = z.infer<typeof appEntrySchema>;
export type Manifest = z.infer<typeof manifestSchema>;

export function parseManifest(input: unknown): Manifest {
  return manifestSchema.parse(input);
}
