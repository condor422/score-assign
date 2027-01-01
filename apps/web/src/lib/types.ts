import type { TenantRole } from '@score-assign/shared';

/** Signup waits here until the emailed link or code is used. */
export interface PendingSignupResponse {
  status: 'pending_verification';
  email: string;
  expiresAt: string;
}

export interface SessionResponse {
  accessToken: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: TenantRole;
    isPlatformAdmin: boolean;
  };
  tenant: {
    id: string;
    slug: string;
    name: string;
    status: string;
    plan: 'free' | 'monthly' | 'annual';
    trialEndsAt: string | null;
    trialExpired: boolean;
    limits: { maxParts: number; maxMusicians: number; maxSongs: number; maxSeats: number };
  };
}

export interface ProfileMembership {
  tenantId: string;
  slug: string;
  name: string;
  role: TenantRole;
}

export interface ProfileSubscription {
  id: string;
  planKey: 'free' | 'monthly' | 'annual';
  status: string;
  listPriceCents: number;
  discountCents: number;
  amountCents: number;
  currentPeriodEnd: string | null;
}

export interface ProfileResponse {
  user: {
    id: string;
    name: string;
    email: string;
    role: TenantRole;
    isPlatformAdmin: boolean;
    emailVerifiedAt: string | null;
    lastLoginAt: string | null;
    memberships: ProfileMembership[];
  };
  tenant: {
    name: string;
    slug: string;
    status: string;
    plan: 'free' | 'monthly' | 'annual';
    trialEndsAt: string | null;
    trialExpired: boolean;
    limits: { maxParts: number; maxMusicians: number; maxSongs: number; maxSeats: number };
  };
  subscription: ProfileSubscription | null;
}

export interface Instrument {
  id: string;
  name: string;
  key?: string;
  active?: boolean;
}

export interface Group {
  id: string;
  name: string;
}

export interface Season {
  id: string;
  name: string;
  status: string;
  concertDate: string | null;
  venue: string | null;
  intakeFormId: string | null;
  groupIds: string[];
}

export interface Song {
  id: string;
  title: string;
  composer?: string | null;
  order: number;
  /** Empty means every group in the program. */
  groupIds?: string[];
  /** The library song this program copy came from; it holds the PDFs. */
  librarySongId?: string | null;
}

export interface LibraryPart {
  instrumentId: string;
  partNumber: number;
  partLabel: string;
  difficulty: 'easier' | 'moderate' | 'challenging';
  minPlayers: number;
  maxPlayers: number;
  notes?: string | null;
}

export interface LibrarySong {
  id: string;
  title: string;
  composer: string | null;
  arranger: string | null;
  notes: string | null;
  parts: LibraryPart[];
  /** Number of programs using this song. */
  usedBy: number;
}

export interface SongFile {
  id: string;
  instrumentId: string;
  partNumber: number;
  partLabel: string;
  filename: string;
  size: number;
  createdAt: string;
}

export interface InstrumentRanking {
  instrumentId: string;
  rank: number;
}

export interface GroupPreference {
  groupId: string;
  instruments: InstrumentRanking[];
}

export interface BoardAssignment {
  id: string;
  musicianId: string;
  musicianName: string;
  musicianEmail: string | null;
  source: 'auto' | 'manual';
  locked: boolean;
  confirmation: 'pending' | 'accepted' | 'declined';
}

export interface BoardPart {
  id: string;
  songId: string;
  songTitle: string;
  instrumentId: string;
  instrumentName: string;
  partNumber: number;
  partLabel: string;
  difficulty: 'easier' | 'moderate' | 'challenging';
  minPlayers: number;
  maxPlayers: number;
  assignments: BoardAssignment[];
}

export interface RunWarning {
  code: string;
  message: string;
  partId?: string;
  musicianId?: string;
}

export interface RunStats {
  musiciansConsidered: number;
  musiciansAssigned: number;
  partsTotal: number;
  partsFilled: number;
  partsUnfilled: number;
  assignmentsCreated: number;
  minAssignmentsPerMusician: number;
  maxAssignmentsPerMusician: number;
  avgAssignmentsPerMusician: number;
  topPreferenceSatisfiedPct: number;
}

export interface Board {
  songs: Song[];
  instruments: Instrument[];
  parts: BoardPart[];
  /** Every active musician, with how many parts they hold in this program. */
  roster: { id: string; name: string; groupIds: string[]; assignedCount: number }[];
  unassigned: {
    id: string;
    name: string;
    instruments: { instrumentId: string; rank: number }[];
    experienceLevel: string | null;
  }[];
  lastRun: {
    id: string;
    startedAt: string;
    status: string;
    stats: RunStats;
    warnings: RunWarning[];
  } | null;
}

export interface Musician {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  instruments: InstrumentRanking[];
  groupPreferences: GroupPreference[];
  /** Parts held in the program passed as `seasonId`, or in all programs. */
  assignedCount: number;
  willingToDouble: boolean | null;
  doublingSplit?: { instrumentId: string; percent: number }[];
  experienceLevel: string | null;
  difficultyPreference: string | null;
  notes?: string | null;
  needsPrintedPart?: boolean | null;
  maxAssignments: number | null;
  active: boolean;
  groupIds: string[];
}

export interface FormSummary {
  id: string;
  title: string;
  slug: string;
  status: 'draft' | 'open' | 'closed';
  fieldCount: number;
  responseCount: number;
  seasonId: string | null;
}

export interface PublicFormField {
  key: string;
  label: string;
  helpText: string | null;
  type:
    | 'text'
    | 'longtext'
    | 'email'
    | 'phone'
    | 'radio'
    | 'checkbox'
    | 'instrument_ranking'
    | 'boolean';
  role: string | null;
  required: boolean;
  enabled: boolean;
  options: { value: string; label: string }[];
  order: number;
}

export interface PublicForm {
  tenant: { name: string; slug: string };
  form: {
    id: string;
    title: string;
    slug: string;
    description: string | null;
    fields: PublicFormField[];
  };
  instruments: Instrument[];
  groups: Group[];
}

export interface Usage {
  usage: { parts: number; musicians: number; songs: number };
  limits: { maxParts: number; maxMusicians: number; maxSongs: number; maxSeats: number };
  plan: string;
  status: string;
}

export interface PlansResponse {
  plans: { key: string; name: string; priceCents: number; interval: string; limits: Usage['limits'] }[];
  current: {
    plan: string;
    status: string;
    trialEndsAt: string | null;
    trialExpired: boolean;
    currentPeriodEnd: string | null;
    limits: Usage['limits'];
  };
}

export type PaidPlanKey = 'monthly' | 'annual';

export interface Quote {
  listPriceCents: number;
  discountCents: number;
  totalCents: number;
  code?: string;
  label?: string;
  requiresVerification?: boolean;
}

export interface MyParts {
  tenant: { name: string; slug: string };
  musician: { id: string; name: string; email: string; groupIds: string[] };
  /** The musician's groups plus any group they have parts for. */
  groups: Group[];
  assignments: {
    id: string;
    seasonName: string | null;
    songTitle: string;
    instrumentName: string;
    partLabel: string;
    confirmation: 'pending' | 'accepted' | 'declined';
    /** Groups the part is played for; empty when the program has no groups. */
    groupIds: string[];
    /** Part music PDFs from the library. */
    files: { id: string; filename: string }[];
  }[];
}

export interface AdminPlan {
  key: 'free' | 'monthly' | 'annual';
  name: string;
  priceCents: number;
  interval: 'month' | 'year';
  limits: { maxParts: number; maxMusicians: number; maxSongs: number; maxSeats: number };
  active: boolean;
}

export interface AdminTenantSummary {
  id: string;
  slug: string;
  name: string;
  status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'suspended';
  plan: 'free' | 'monthly' | 'annual';
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  pendingVerification: boolean;
}

export interface AdminTenantDetail extends AdminTenantSummary {
  contactEmail: string;
  limits: { maxParts: number; maxMusicians: number; maxSongs: number; maxSeats: number };
  discountCodeId: string | null;
  discountCode: { id: string; code: string; label: string } | null;
  verificationNotes: string | null;
  subscriptions: {
    id: string;
    planKey: 'free' | 'monthly' | 'annual';
    provider: string;
    status: string;
    listPriceCents: number;
    discountCents: number;
    amountCents: number;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    createdAt: string;
  }[];
  redemptions: {
    id: string;
    discountCodeId: string;
    code: string | null;
    label: string | null;
    createdAt: string;
  }[];
}

export interface TenantMember {
  id: string;
  name: string;
  email: string;
  role: TenantRole;
  isMusician?: boolean;
}

export interface PendingInvite {
  id: string;
  email: string;
  role: TenantRole;
  expiresAt?: string;
}

export interface TenantMembersResponse {
  members: TenantMember[];
  pendingInvites: PendingInvite[];
  seats?: { used: number; limit: number };
}

export interface AdminDiscountCode {
  id: string;
  code: string;
  label: string;
  category: 'student' | 'teacher' | 'nonprofit' | 'promo';
  type: 'percent' | 'fixed';
  value: number;
  appliesToPlanKeys: ('free' | 'monthly' | 'annual')[];
  maxRedemptions: number | null;
  redemptionCount: number;
  requiresVerification: boolean;
  validFrom: string | null;
  validUntil: string | null;
  active: boolean;
}
