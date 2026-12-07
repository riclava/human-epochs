import { z } from 'zod'

export const projectNameLimit = 80
export const projectLocationIdSchema = z.uuid().toLowerCase()
const commandId = projectLocationIdSchema
const locationId = projectLocationIdSchema
const name = z.string().trim().min(1).max(projectNameLimit).refine(value => !/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value))

export const projectCommandSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('create'), commandId, parentId: locationId.nullable(), name }),
  z.strictObject({ operation: z.literal('rename'), commandId, locationId, name }),
  z.strictObject({ operation: z.literal('delete'), commandId, locationId }),
])
export type ProjectCommand = z.infer<typeof projectCommandSchema>

export interface ProjectLocation {
  id: string
  // Roots are projects. Other locations are folders within a project.
  parentId: string | null
  name: string
}

export interface ProjectList {
  locations: ProjectLocation[]
}
