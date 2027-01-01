import { z } from 'zod';
import {
  difficultySchema,
  emailSchema,
  experienceLevelSchema,
  invitableRoleSchema,
  paidPlanKeySchema,
  phoneSchema,
  slugSchema,
} from './domain.js';
import { doublingSplitSchema, instrumentPreferenceSchema } from './intake.js';

export const passwordSchema = z
  .string()
  .min(12, 'use at least 12 characters')
  .max(200)
  .refine((v) => /[a-z]/.test(v) && /[A-Z]/.test(v) && /\d/.test(v), {
    message: 'include upper case, lower case and a digit',
  });

export const signupSchema = z.object({
  organizationName: z.string().min(2).max(120),
  slug: slugSchema,
  name: z.string().min(2).max(120),
  email: emailSchema,
  password: passwordSchema,
});

/** Confirms a pending signup with the emailed link token, or the email plus its 6-digit code. */
export const verifyEmailSchema = z.union([
  z.object({ token: z.string().min(10) }),
  z.object({ email: emailSchema, code: z.string().trim().regex(/^\d{6}$/, 'enter the 6-digit code') }),
]);

export const resendVerificationSchema = z.object({
  email: emailSchema,
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(10),
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
  /** Omitted when the tenant is implied by the request subdomain. */
  tenantSlug: slugSchema.optional(),
});

export const inviteSchema = z.object({
  email: emailSchema,
  role: invitableRoleSchema,
});

export const updateMemberRoleSchema = z.object({
  role: invitableRoleSchema,
});

export const invitePreviewSchema = z.object({
  token: z.string().min(10),
});

export const acceptInviteSchema = z.object({
  token: z.string().min(10),
  name: z.string().trim().min(2).max(120).optional(),
  password: z.string().min(1),
});

/** Profile edits are limited to display name; email cannot be changed. */
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(120),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});

export const contactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: emailSchema,
  subject: z.string().trim().min(1, 'Subject is required').max(200),
  message: z.string().trim().min(1, 'Message is required').max(5000),
});
export type ContactInput = z.infer<typeof contactSchema>;

const groupIdsSchema = z.array(z.string().min(1)).max(50);

/** A reusable ensemble within a workspace, e.g. "Monday group". */
export const groupSchema = z.object({
  name: z.string().trim().min(1).max(80),
});

export const seasonSchema = z.object({
  name: z.string().min(1).max(120),
  concertDate: z.coerce.date().optional(),
  venue: z.string().max(200).optional(),
  notes: z.string().max(4000).optional(),
  /** Groups performing in this program. */
  groupIds: groupIdsSchema.optional(),
});

export const seasonUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  concertDate: z.coerce.date().nullable().optional(),
  venue: z.string().max(200).nullable().optional(),
  groupIds: groupIdsSchema.optional(),
});

export const songSchema = z.object({
  title: z.string().min(1).max(200),
  composer: z.string().max(200).optional(),
  arranger: z.string().max(200).optional(),
  order: z.number().int().min(0).optional(),
  notes: z.string().max(2000).optional(),
  /** Groups playing this song; empty means every group in the program. */
  groupIds: groupIdsSchema.optional(),
});

/** Adds a workspace library song to a program, copying its parts. */
export const songFromLibrarySchema = z.object({
  librarySongId: z.string().min(1),
  composer: z.string().max(200).nullable().optional(),
  order: z.number().int().min(0).optional(),
  groupIds: groupIdsSchema.optional(),
});

export const libraryPartSchema = z.object({
  instrumentId: z.string().min(1),
  partNumber: z.number().int().min(1).max(99),
  difficulty: difficultySchema.default('moderate'),
  minPlayers: z.number().int().min(1).max(50).default(1),
  maxPlayers: z.number().int().min(1).max(50).default(1),
  notes: z.string().max(1000).nullish(),
});

export const librarySongSchema = z.object({
  title: z.string().min(1).max(200),
  composer: z.string().max(200).nullish(),
  arranger: z.string().max(200).nullish(),
  notes: z.string().max(2000).nullish(),
  parts: z.array(libraryPartSchema).max(200).default([]),
});

export const librarySongUpdateSchema = librarySongSchema.partial();

/** Replaces a library song's parts with the parts of one program copy. */
export const libraryPartsFromSongSchema = z.object({ fromSongId: z.string().min(1) });

/** Tags an uploaded PDF with the part it belongs to. */
export const songFileTagSchema = z.object({
  instrumentId: z.string().min(1),
  partNumber: z.coerce.number().int().min(1).max(99),
});

export const songUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  composer: z.string().max(200).nullable().optional(),
  groupIds: groupIdsSchema.optional(),
});

export const musicianGroupsSchema = z.object({ groupIds: groupIdsSchema });

export const partSchema = z.object({
  songId: z.string().min(1),
  instrumentId: z.string().min(1),
  partNumber: z.number().int().min(1).max(99),
  difficulty: difficultySchema.default('moderate'),
  minPlayers: z.number().int().min(1).max(50).default(1),
  maxPlayers: z.number().int().min(1).max(50).default(1),
  notes: z.string().max(1000).optional(),
});

export const partUpdateSchema = z.object({
  instrumentId: z.string().min(1).optional(),
  partNumber: z.number().int().min(1).max(99).optional(),
  difficulty: difficultySchema.optional(),
  minPlayers: z.number().int().min(1).max(50).optional(),
  maxPlayers: z.number().int().min(1).max(50).optional(),
});

/** Every part of one song, in the order they should be listed. */
export const partOrderSchema = z.object({
  partIds: z.array(z.string().min(1)).min(1).max(500),
});

export const partsBulkSchema = z.object({
  songId: z.string().min(1),
  instrumentId: z.string().min(1),
  /** Creates parts 1..count in one call, the common way to enter a score. */
  count: z.number().int().min(1).max(30),
  difficulty: difficultySchema.default('moderate'),
  minPlayers: z.number().int().min(1).max(50).default(1),
  maxPlayers: z.number().int().min(1).max(50).default(1),
});

/** One group's instrument ranking for a musician; rank 1 is most preferred. */
export const groupPreferenceSchema = z.object({
  groupId: z.string().min(1),
  instruments: z.array(instrumentPreferenceSchema).min(1),
});
export type GroupPreference = z.infer<typeof groupPreferenceSchema>;

export const musicianSchema = z.object({
  name: z.string().min(1).max(120),
  email: emailSchema,
  phone: phoneSchema.optional(),
  /** Ranking for groups without their own; derived from `groupPreferences` when omitted. */
  instruments: z.array(instrumentPreferenceSchema).default([]),
  groupPreferences: z.array(groupPreferenceSchema).max(50).optional(),
  willingToDouble: z.boolean().nullable().default(null),
  doublingSplit: doublingSplitSchema.optional(),
  experienceLevel: experienceLevelSchema.nullable().default(null),
  difficultyPreference: difficultySchema.nullable().default(null),
  notes: z.string().max(4000).nullable().optional(),
  needsPrintedPart: z.boolean().nullable().optional(),
  maxAssignments: z.number().int().min(1).max(50).nullable().default(null),
  active: z.boolean().default(true),
  groupIds: groupIdsSchema.optional(),
});

export const runAssignmentSchema = z.object({
  weights: z
    .object({
      preference: z.number().min(0).max(1000).optional(),
      difficultyMatch: z.number().min(0).max(1000).optional(),
      experienceFit: z.number().min(0).max(1000).optional(),
      load: z.number().min(0).max(1000).optional(),
      secondInstrument: z.number().min(0).max(1000).optional(),
      doublingSplit: z.number().min(0).max(1000).optional(),
    })
    .optional(),
  defaultMaxAssignments: z.number().int().min(1).max(50).optional(),
  fillToMaxPlayers: z.boolean().optional(),
  /** Replace every unlocked assignment rather than keeping current placements. */
  clearExisting: z.boolean().default(true),
});

export const moveAssignmentSchema = z.object({
  partId: z.string().min(1),
  musicianId: z.string().min(1),
});

export const createAssignmentSchema = z.object({
  partId: z.string().min(1),
  musicianId: z.string().min(1),
});

export const checkoutSchema = z.object({
  planKey: paidPlanKeySchema,
  discountCode: z.string().trim().toUpperCase().max(32).optional(),
});

export const musicianLoginRequestSchema = z.object({
  email: emailSchema,
});

export const musicianTokenSchema = z.object({
  token: z.string().min(10),
});

export const confirmAssignmentSchema = z.object({
  assignmentId: z.string().min(1),
  accepted: z.boolean(),
  note: z.string().max(1000).optional(),
});
