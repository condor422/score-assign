import { z } from 'zod';

/** Roles a platform user can hold within a single tenant. */
export const tenantRoles = [
  'owner',
  'admin',
  'director',
  'assistant',
  'librarian',
  'viewer',
] as const;
export const tenantRoleSchema = z.enum(tenantRoles);
export type TenantRole = z.infer<typeof tenantRoleSchema>;

/** Roles that can be assigned via invite or role change (owner cannot be invited or granted). */
export const invitableRoles = ['admin', 'director', 'assistant', 'librarian', 'viewer'] as const;
export const invitableRoleSchema = z.enum(invitableRoles);
export type InvitableRole = z.infer<typeof invitableRoleSchema>;

/** Administrator-type staff roles in a workspace. */
export const administrativeRoles = ['owner', 'admin', 'assistant', 'librarian'] as const;
export const staffRoles = ['owner', 'admin', 'director', 'assistant', 'librarian'] as const;

export const roleLabels: Record<TenantRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  director: 'Director',
  assistant: 'Assistant',
  librarian: 'Librarian',
  viewer: 'Viewer',
};

/** Ordered from least to most privileged; used for role comparisons. */
export const roleRank: Record<TenantRole, number> = {
  viewer: 0,
  librarian: 1,
  assistant: 2,
  director: 3,
  admin: 4,
  owner: 5,
};

export const planKeys = ['free', 'monthly', 'annual'] as const;
export const planKeySchema = z.enum(planKeys);
export type PlanKey = z.infer<typeof planKeySchema>;

export const paidPlanKeys = ['monthly', 'annual'] as const;
export const paidPlanKeySchema = z.enum(paidPlanKeys);
export type PaidPlanKey = z.infer<typeof paidPlanKeySchema>;

export function isPaidPlan(key: PlanKey): key is PaidPlanKey {
  return (paidPlanKeys as readonly string[]).includes(key);
}

export const tenantStatuses = [
  'trialing',
  'active',
  'past_due',
  'canceled',
  'suspended',
] as const;
export const tenantStatusSchema = z.enum(tenantStatuses);
export type TenantStatus = z.infer<typeof tenantStatusSchema>;

export const experienceLevels = [
  'intermediate',
  'intermediate_advanced',
  'advanced',
  'collegiate',
  'graduate_professional',
] as const;
export const experienceLevelSchema = z.enum(experienceLevels);
export type ExperienceLevel = z.infer<typeof experienceLevelSchema>;

/** Experience mapped to a numeric ladder so it can be compared to difficulty. */
export const experienceRank: Record<ExperienceLevel, number> = {
  intermediate: 1,
  intermediate_advanced: 2,
  advanced: 3,
  collegiate: 4,
  graduate_professional: 5,
};

export const difficulties = ['easier', 'moderate', 'challenging'] as const;
export const difficultySchema = z.enum(difficulties);
export type Difficulty = z.infer<typeof difficultySchema>;

export const difficultyRank: Record<Difficulty, number> = {
  easier: 1,
  moderate: 2,
  challenging: 3,
};

/** Flute-choir instrumentation seeded into every new tenant. */
export const defaultInstruments = [
  { key: 'piccolo', name: 'Piccolo', order: 1 },
  { key: 'e_flat_flute', name: 'E-flat Flute', order: 2 },
  { key: 'c_flute', name: 'C Flute', order: 3 },
  { key: 'alto_flute', name: 'Alto Flute', order: 4 },
  { key: 'bass_flute', name: 'Bass Flute', order: 5 },
  { key: 'contrabass_flute', name: 'Contrabass Flute', order: 6 },
] as const;

/** 1 -> "1st", 2 -> "2nd", 11 -> "11th". */
export function ordinalPartLabel(partNumber: number): string {
  const rem100 = partNumber % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${partNumber}th`;
  switch (partNumber % 10) {
    case 1:
      return `${partNumber}st`;
    case 2:
      return `${partNumber}nd`;
    case 3:
      return `${partNumber}rd`;
    default:
      return `${partNumber}th`;
  }
}

export const slugSchema = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'lowercase letters, digits and hyphens only');

/** Subdomains that can never belong to a tenant. */
export const reservedSlugs = new Set([
  'www',
  'app',
  'api',
  'admin',
  'auth',
  'billing',
  'static',
  'assets',
  'cdn',
  'mail',
  'support',
  'status',
  'docs',
  'help',
  'blog',
]);

export const emailSchema = z.string().trim().toLowerCase().email();

/** Deliberately permissive: international and extension formats vary widely. */
export const phoneSchema = z
  .string()
  .trim()
  .min(7)
  .max(32)
  .regex(/^[+()\-.\s\d]+$/, 'digits and phone punctuation only');
