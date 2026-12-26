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
  androidPackage: z.string().min(1).optional(),
  sha256: z.string().length(64),
  signature: z.string().optional(),
  notes: z.string().optional(),
  publishedAt: z.string().optional(),
});

const httpsUrl = z
  .string()
  .url()
  .refine((value) => value.startsWith("https://"), "Nur HTTPS erlaubt");

// Verbindungen zu Apps, die (noch) kein öffentliches Release im Manifest haben,
// z. B. private Repos. Auf Android werden passende APKs in Downloads erkannt.
export const connectionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  repoUrl: httpsUrl,
  androidPackage: z.string().min(1).optional(),
});

export const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string(),
  apps: z.array(appEntrySchema),
  connections: z.array(connectionSchema).default([]),
});

export type AppEntry = z.infer<typeof appEntrySchema>;
export type Connection = z.infer<typeof connectionSchema>;
export type Manifest = z.infer<typeof manifestSchema>;

export function parseManifest(input: unknown): Manifest {
  return manifestSchema.parse(input);
}
