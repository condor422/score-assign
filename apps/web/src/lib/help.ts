export type HelpTopic =
  | 'overview'
  | 'program'
  | 'library'
  | 'musicians'
  | 'assignments'
  | 'form'
  | 'team'
  | 'billing'
  | 'profile'
  | 'contact'
  | 'sign-in'
  | 'sign-up'
  | 'intake'
  | 'portal'
  | 'admin';

export interface HelpSection {
  heading: string;
  body: string[];
}

export interface HelpEntry {
  title: string;
  summary: string;
  sections: HelpSection[];
}

export const helpContent: Record<HelpTopic, HelpEntry> = {
  overview: {
    title: 'Overview',
    summary: 'A snapshot of your workspace and the steps from registration to parts in hand.',
    sections: [
      {
        heading: 'Plan usage',
        body: [
          'Shows how many songs, parts and musicians you are using against your plan limits.',
          'Seat limits count workspace members who are also registered as musicians; staff-only accounts do not consume seats.',
        ],
      },
      {
        heading: 'Intake form',
        body: ['Shows whether your registration form is open and gives you its link to share with players.'],
      },
      {
        heading: 'Program',
        body: [
          'The program you are working on. Change it from the Program page; the Assignments page follows the same choice.',
        ],
      },
      {
        heading: 'Typical workflow',
        body: [
          '1. Open the intake form and share the link.',
          '2. On Program, create the program, choose the groups performing, then add songs and parts.',
          '3. On Musicians, check registrations and set which groups each person plays in.',
          '4. On Assignments, press "Assign parts now", adjust by dragging, then email everyone their parts.',
        ],
      },
    ],
  },
  program: {
    title: 'Program',
    summary: 'A program is one concert: a name, a date, the groups performing, and its songs and parts.',
    sections: [
      {
        heading: 'Programs',
        body: [
          'Pick a program from the list or press "New program" to add one with a name and concert date.',
          'Edit the name and date in place. Changes save when you leave the field.',
        ],
      },
      {
        heading: 'Groups',
        body: [
          'Groups such as Chamber, Monday or Wednesday belong to the whole workspace, so every program can reuse them. Add or delete them under "Workspace groups".',
          'Under "Groups performing", turn on the groups that play in this program. If none are on, anyone can be assigned to any song.',
          'Deleting a group removes it from every musician, program and song.',
        ],
      },
      {
        heading: 'Songs',
        body: [
          'Type into the Title field under "Add a song" to search your library as you type. Picking a song from the list fills in its composer (still editable) and copies its saved parts into the program. Songs already in the program are marked.',
          'Typing a title that is not in the library creates a new song and adds it to your library automatically. Under "Played by", choose the groups that play it — "All groups" means every group performing in the program.',
          'Only musicians in a song\u2019s groups are chosen for it when parts are assigned.',
        ],
      },
      {
        heading: 'Parts',
        body: [
          'A part is one instrument line in one song, such as C Flute 1st. "Add parts" creates 1st, 2nd, 3rd\u2026 for an instrument in one step.',
          'Min and max players set how many people share the part. Each part can have its own range.',
          '"Available by instrument" in the Add parts form shows how many active roster musicians will play each workspace instrument for the program\u2019s groups, so you can see player availability while entering parts.',
        ],
      },
      {
        heading: 'Song cards',
        body: [
          'Click a song card to open its part list. Drag a row by its handle to change the order; the new order saves straight away.',
          'Use the pencil to edit a part in its row, the trash can to delete it, or the "Go to Assignments" icon in the Actions column to jump straight to that part on the Assignments board. Deleting a part also removes anyone assigned to it.',
          'Players shows how many people the part needs, with the assigned names underneath.',
        ],
      },
    ],
  },
  library: {
    title: 'Music Library',
    summary: 'Master catalog of songs, saved part templates, and part PDFs shared across every program.',
    sections: [
      {
        heading: 'Managing songs',
        body: [
          'Owners, Admins, and Librarians can add new library songs, edit titles, composers, arrangers, and notes, and delete unused songs. Other signed-in roles can browse the catalog read-only.',
          'A song cannot be deleted from the library while it is still used in a program. Remove it from each program first, then delete the library entry.',
        ],
      },
      {
        heading: 'Saved parts and PDFs',
        body: [
          'Expand a song card to add or remove saved parts. Whenever someone adds that song to a program from the library, those saved parts are copied into the program automatically.',
          'Upload part PDFs tagged with an instrument and part number under "Part PDFs". PDFs are stored on the library song so every program using it shares the same files and attaches them when emailing parts.',
        ],
      },
    ],
  },
  musicians: {
    title: 'Musicians',
    summary: 'Everyone who can be assigned a part, with their instruments and groups.',
    sections: [
      {
        heading: 'Adding musicians',
        body: [
          'People who fill in your intake form appear here automatically. Use "Add musician" for anyone who registered on paper.',
          'List instruments in order of preference. The first one is what they most want to play.',
        ],
      },
      {
        heading: 'Groups',
        body: [
          'Click a group chip to add or remove the musician from that group. A musician can be in several groups.',
          'Only musicians in a song\u2019s groups are assigned to it. Create groups on the Program page.',
          'To let players choose their own groups, add a groups question to the intake form.',
        ],
      },
      {
        heading: 'Doubling and experience',
        body: [
          'Doubling shows whether the musician is willing to play more than one instrument in a program, along with their preferred percentage split across instruments if they gave one on the intake form.',
          'Experience levels run from Intermediate through Intermediate to Advanced, Advanced, Collegiate and Graduate / professional.',
          'Expand a musician\u2019s card to edit their difficulty preference and notes. A notes icon appears on the collapsed card whenever notes are present.',
        ],
      },
    ],
  },
  assignments: {
    title: 'Assignments',
    summary: 'Turn your parts and musicians into a part list, then fine-tune it by hand.',
    sections: [
      {
        heading: 'Assign parts now',
        body: [
          'Nothing is assigned until you press "Assign parts now". It fills every part in the selected program from the musicians in each song\u2019s groups.',
          'Each musician gets at most one part per song. When a part is contested, it goes to the musician who ranked that instrument higher. It spreads parts evenly, fills instruments with the fewest capable players first, and steers doublers toward their declared percentage split across songs.',
          'The engine never seats a musician on a part harder than their stated experience (musicians with no experience listed can play any part).',
          'Workload is balanced separately in each group. A musician in both the Monday and Wednesday groups gets a fair share of Monday parts and a fair share of Wednesday parts, and their max-parts limit applies to each group. A song shared by several groups is filled once from all their members.',
          'Running it again keeps locked assignments and redoes the rest.',
        ],
      },
      {
        heading: 'Board layout',
        body: [
          'The roster stays pinned on the left while you scroll through songs, showing how many parts each musician holds.',
          'Click any musician in the roster to open a per-song grid of their parts, or press "Roster Grid" at the top of the roster for a summary matrix of every musician\u2019s parts across all songs. Below the Roster Grid table, "Available by instrument" shows how many active roster musicians will play each workspace instrument regardless of priority rank (scoped to the current program\u2019s groups when groups are configured, including instruments with 0 players).',
          'Songs are listed alphabetically in collapsible panels. Click a song header to open or close it, or use "Expand all" and "Collapse all" above the list.',
          'Each song header shows its groups, how many parts are filled, and a warning when musicians in those groups do not yet have a part in the song. Inside an open panel, parts wrap across rows so you can see the whole song without scrolling sideways. Click the "Go to Parts List" icon on any part card to open that song and highlight the matching part row on the Program page.',
        ],
      },
      {
        heading: 'Adjusting by hand',
        body: [
          'Drag a musician from the pinned roster onto any part in an open song panel to add them, drag between parts to move them, or drop a card back onto the roster to remove it. Open a song panel before dropping a musician into it.',
          'You will see a warning if a move breaks a rule — such as a part above the musician\u2019s stated experience, an unranked instrument, or a different group — but manual moves are always allowed. Directors may also place a musician on multiple parts in the same song without warning.',
          'Lock an individual card to keep it through later runs, or use "Lock all" / "Unlock all" in a song\u2019s header to toggle every assignment in that song at once. Unlocking a song with locked parts asks you to confirm first.',
          'Use "Unassign All Parts" in a song\u2019s header to clear assignments for that song, choosing either to keep locked parts ("Unassign Unlocked Parts") or clear everything including locked parts ("Unassign All Parts").',
        ],
      },
      {
        heading: 'Printed parts',
        body: [
          'Use "Export Printed Parts List" to download what you need for musicians who answered "Yes" to needing a printed part provided.',
          'Choose CSV for a spreadsheet of musician names and part names, or ZIP for a bundle of the needed part PDFs plus a manifest CSV that flags any part with no uploaded PDF.',
        ],
      },
      {
        heading: 'Telling musicians',
        body: [
          '"Email parts" sends each musician a link to their parts. They can accept or decline each one; a \u2713 or \u2715 on the card shows their answer.',
        ],
      },
    ],
  },
  form: {
    title: 'Intake form',
    summary: 'The registration form musicians fill in. Answers create a musician record. A repeat registration only changes that record after the musician confirms it from their email.',
    sections: [
      {
        heading: 'Opening the form',
        body: [
          'Set the status to Open and press "Save form", then share the link shown under the description. Draft and Closed forms do not accept answers.',
        ],
      },
      {
        heading: 'Questions',
        body: [
          'Edit a question\u2019s wording and help text in place, mark it required, and use the arrows to reorder.',
          'Questions with a blue tag feed the assignment engine (for example, the instrument ranking), so keep them on the form.',
          'The built-in "Do you need a printed part provided?" question always appears on the form (required by default, answer defaults to No). You can toggle whether it is required, but it cannot be removed or disabled; answers feed the printed-parts export on the Assignments page.',
        ],
      },
      {
        heading: 'Groups question',
        body: [
          '"Add a groups question" lets players choose which of your workspace groups they play in. Their answer sets their groups on the Musicians page.',
        ],
      },
    ],
  },
  team: {
    title: 'Team',
    summary: 'Invite staff, assign roles, and manage access to your workspace.',
    sections: [
      {
        heading: 'Roles and permissions',
        body: [
          'Owner has full access and is the only role that can manage billing and plans, or grant and revoke Admin access.',
          'Admin can manage workspace settings, team members, programs, musicians, assignments, and the music library, but cannot access billing or modify the Owner or other Admins.',
          'Director and Assistant manage musicians, programs, seasons, intake forms, exports, and assignments, without access to team management or billing.',
          'Librarian manages the music library and part PDFs only, with no access to assignments, team management, or billing.',
          'Viewer has read-only access.',
        ],
      },
      {
        heading: 'Inviting members',
        body: [
          'Owners and Admins can send invitations by entering an email address and choosing a role (Admin, Director, Assistant, Librarian, or Viewer).',
          'The Owner role cannot be invited or granted.',
        ],
      },
      {
        heading: 'Managing members and invites',
        body: [
          'Change a member\u2019s role using the dropdown next to their name, remove a member from the workspace, or revoke a pending invitation before it is accepted.',
          'Nobody can change or remove the workspace Owner, and Admins cannot change or remove other Admins.',
        ],
      },
      {
        heading: 'Seat limits',
        body: [
          'A membership only counts against your plan\u2019s seat limit when that person is also registered as a musician in the workspace.',
          'Staff-only accounts (such as an Assistant, Librarian, or Admin who is not a musician) do not consume seats.',
        ],
      },
    ],
  },
  billing: {
    title: 'Plan',
    summary: 'Your plan sets how many songs, parts and musicians your workspace can have.',
    sections: [
      {
        heading: 'Trial',
        body: [
          'New workspaces get a 7-day trial with paid-plan limits and no card required. When it ends, the workspace moves to the Free limits until you choose a plan.',
        ],
      },
      {
        heading: 'Choosing a plan',
        body: [
          'Compare the plans and pick the one that fits. Paid plans remove the Free limits.',
        ],
      },
      {
        heading: 'Discount codes',
        body: [
          'Enter a code and press Apply to preview the price before you check out. Students, teachers and 501(c)(3) ensembles qualify for a discount.',
        ],
      },
    ],
  },
  profile: {
    title: 'Profile',
    summary: 'View your account, workspace plan and limits, and update your name or password.',
    sections: [
      {
        heading: 'Account details',
        body: [
          'Update your display name at any time. Your email address is read-only.',
        ],
      },
      {
        heading: 'Password and sessions',
        body: [
          'Changing your password requires your current password and signs out all other active sessions.',
        ],
      },
    ],
  },
  'sign-in': {
    title: 'Signing in',
    summary: 'Directors, admins, assistants, and librarians sign in here. Musicians use the link in their email instead.',
    sections: [
      {
        heading: 'Accepting an invitation',
        body: [
          'Invited team members can open the link in their invitation email to enter their name, choose a password, and join the workspace immediately.',
        ],
      },
      {
        heading: 'Your workspace address',
        body: [
          'Each ensemble has its own address, such as your-ensemble.scoreassign.com. After signing in you are taken there.',
        ],
      },
      {
        heading: 'Musicians',
        body: ['Musicians do not need an account. They open the parts link that the director emails them.'],
      },
      {
        heading: 'Forgotten password',
        body: [
          'Choose "Forgot password?" and enter your email. We send a reset link that works for one hour. Resetting signs you out on every device.',
        ],
      },
    ],
  },
  'sign-up': {
    title: 'Creating a workspace',
    summary: 'A workspace holds one ensemble\u2019s programs, musicians and intake form.',
    sections: [
      {
        heading: 'Ensemble name and address',
        body: [
          'Your workspace address is made from the ensemble name: lowercase, with spaces turned into hyphens. "Desert Winds Flutes" becomes desert-winds-flutes.scoreassign.com.',
        ],
      },
      {
        heading: 'Trial',
        body: ['You start with a 7-day trial of the paid features. No card is needed.'],
      },
      {
        heading: 'Confirming your email',
        body: [
          'We email you a link and a 6-digit code. Open the link or type the code to create the workspace. Both work for 24 hours; use "Send a new code" if it expired.',
        ],
      },
    ],
  },
  intake: {
    title: 'Registering',
    summary: 'Tell the director what you play so you can be given the right parts.',
    sections: [
      {
        heading: 'Instruments',
        body: [
          'Choose every instrument you can play, then drag them by the handle into order with your favourite first.',
        ],
      },
      {
        heading: 'Doubling percentages',
        body: [
          'If you rank more than one instrument and choose "Yes" for doubling, percentage boxes appear so you can indicate how you would like your parts split across those instruments. The last instrument adjusts automatically so the total stays at 100%.',
        ],
      },
      {
        heading: 'Printed parts',
        body: [
          'Choose "Yes" on the printed-part question if you need the ensemble to provide paper copies of your parts (it defaults to "No").',
        ],
      },
      {
        heading: 'Groups',
        body: ['If the form asks for groups, tick every group you play in, such as Monday or Wednesday.'],
      },
      {
        heading: 'After you submit',
        body: [
          'The director will email you a link to your parts once they are assigned.',
          'Registering again with the same email does not change anything straight away. We email that address a confirmation link, and your new answers are saved only when you open it, so nobody else can change your details.',
        ],
      },
    ],
  },
  portal: {
    title: 'Your parts',
    summary: 'See the parts you have been given and let the director know if you can play them.',
    sections: [
      {
        heading: 'Signing in',
        body: [
          'Enter the email you registered with and we will send you a sign-in link. No password is needed; the link works for 30 minutes.',
        ],
      },
      {
        heading: 'Accept or decline',
        body: [
          'Each card shows the instrument, part and song. Press Accept if you will play it, or Decline if you cannot, so the director can find someone else.',
        ],
      },
      {
        heading: 'Groups',
        body: [
          'The list starts with the parts for your own groups. Use the group chips to show one or more groups, or "All groups" to see everything.',
          'If you play in two groups, such as Monday and Wednesday, you get parts for each group separately.',
        ],
      },
    ],
  },
  admin: {
    title: 'Admin',
    summary: 'Platform tools for managing plans, reviewing workspaces and maintaining discount codes.',
    sections: [
      {
        heading: 'Plans',
        body: [
          'Edit each plan\u2019s price, active toggle and limits (seats, parts, musicians and songs).',
          'Limit changes apply to new checkouts only. Existing workspaces keep their stored limits until you edit them under Tenants.',
        ],
      },
      {
        heading: 'Tenants',
        body: [
          'Click any workspace row to view its contact email, subscriptions, discount redemptions and current limits.',
          'Workspaces with a "Pending verification" badge used a verification-gated discount code. After reviewing their proof of eligibility, press "Verify discount" to clear the hold.',
          'Use the edit form to adjust a workspace\u2019s status, plan, per-tenant limits, renewal date or verification notes.',
        ],
      },
      {
        heading: 'Discount codes',
        body: [
          'Create new codes for students, teachers, 501(c)(3) non-profits or promotions, choosing a percent or fixed amount off and which plans they apply to.',
          'Edit an existing code in place or toggle it inactive to stop new redemptions without deleting past records.',
        ],
      },
    ],
  },
  contact: {
    title: 'Contact us',
    summary: 'Send a support question, issue report, or suggestion directly to the ScoreAssign team.',
    sections: [
      {
        heading: 'Sending a message',
        body: [
          'Your name and email are prefilled from your account, and your workspace is included automatically so we can help faster.',
        ],
      },
    ],
  },
};
