import { z } from "zod";
import { ITEM_SCHEMA_VERSION, type ItemType, type VaultItemPayload } from "@/lib/types";
import { ITEM_TYPE_LIST, normalizeItemPayload, validateItemForm } from "@/lib/items/registry";

export const customFieldTypeSchema = z.enum([
  "text",
  "secret",
  "multiline",
  "number",
  "url",
  "email",
  "phone",
  "date",
  "boolean",
]);

export const customFieldSchema = z
  .object({
    id: z.string().min(1).max(100),
    label: z.string().max(120),
    value: z.string().max(20000),
    type: customFieldTypeSchema,
    secret: z.boolean(),
    order: z.number().int().min(0).max(1000),
  })
  .strict();

export const recoveryCodeSchema = z
  .object({
    id: z.string().min(1).max(100),
    value: z.string().max(4000),
    used: z.boolean(),
    createdAt: z.string().min(1).max(100),
  })
  .strict();

export const itemTypeSchema = z.enum(
  ITEM_TYPE_LIST.map((entry) => entry.type) as [ItemType, ...ItemType[]],
);

export const itemPayloadSchema = z
  .object({
    schemaVersion: z.literal(ITEM_SCHEMA_VERSION),
    type: itemTypeSchema,
    title: z.string().trim().min(1, "Введите название").max(140, "Слишком длинное название"),
    description: z.string().max(20000, "Слишком длинное описание"),
    typeSpecificData: z.record(z.string(), z.union([z.string(), z.array(recoveryCodeSchema)])),
    customFields: z.array(customFieldSchema).max(30),
  })
  .strict()
  .superRefine((payload, ctx) => {
    const errors = validateItemForm({
      type: payload.type,
      title: payload.title,
      description: payload.description,
      data: payload.typeSpecificData,
      customFields: payload.customFields,
    });
    for (const [key, message] of Object.entries(errors)) {
      if (key === "title" || key === "description" || key === "customFields") continue;
      ctx.addIssue({ code: "custom", message, path: key.split(".") });
    }
  });

export function parseItemPayload(raw: unknown): VaultItemPayload {
  return itemPayloadSchema.parse(normalizeItemPayload(raw));
}
