export type HelpTopic =
  | 'overview'
  | 'program'
  | 'musicians'
  | 'assignments'
  | 'form'
  | 'billing'
  | 'sign-in'
  | 'sign-up'
  | 'intake'
  | 'portal';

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
        body: ['Shows how many songs, parts and musicians you are using against your plan limits.'],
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
          '3. On Musicians, check registrations, set which groups each person plays in, and check their instrument preferences for each group.',
          '4. On Assignments, press "Assign parts now" and adjust by dragging. A musician can hold parts in several songs. Then press "Email parts" to send each player an email with their part PDFs attached.',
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
          'Add each song with "Add a song". Under "Played by", choose the groups that play it — for a combined piece, pick several. "All groups" means every group performing in the program.',
          'Only musicians in a song\u2019s groups are chosen for it when parts are assigned.',
          'Songs live in your workspace library, so you can reuse them. Use "Add from library" to bring a song you have used before into this program.',
          'Adding a song from the library copies its parts into the program. You can change those parts for this program without changing the library version.',
        ],
      },
      {
        heading: 'Removing a song',
        body: [
          'Removing a song from a program also deletes everyone assigned to its parts in that program. You will be asked to confirm first.',
          'The song and its PDFs stay in your library, ready for a future program.',
        ],
      },
      {
        heading: 'Song PDFs',
        body: [
          'Open a song card, or a song in the library, to upload its PDFs. Upload a PDF for each instrument and part, such as C Flute 1st.',
          'A part can have more than one file.',
          'PDFs are kept on the library song, so they come along whenever you reuse the song.',
        ],
      },
      {
        heading: 'Parts',
        body: [
          'A part is one instrument line in one song, such as C Flute 1st. "Add parts" creates 1st, 2nd, 3rd\u2026 for an instrument in one step.',
          'Min and max players set how many people share the part. Each part can have its own range.',
        ],
      },
      {
        heading: 'Song cards',
        body: [
          'Click a song card to open its part list. Drag a row by its handle to change the order; the new order saves straight away.',
          'Use the pencil to edit a part in its row, or the trash can to delete it. Deleting a part also removes anyone assigned to it.',
          'Players shows how many people the part needs, with the assigned names underneath.',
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
          'Instrument preferences are ranked separately for each group. In each group, the first instrument is what they most want to play there.',
        ],
      },
      {
        heading: 'Musician cards',
        body: [
          'Each musician has a card showing their name, their first-choice instrument in each group, their email, their groups and how many parts they hold.',
          'Click a card to open it and edit their instrument rankings for each group, their groups, doubling and experience.',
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
          'Doubling shows whether the musician is willing to play more than one instrument in a program. Experience comes from the intake form.',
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
          'It spreads parts evenly, fills instruments with the fewest capable players first, and respects each musician\u2019s instrument order, doubling choice and limits.',
          'Workload is balanced separately in each group. A musician in both the Monday and Wednesday groups gets a fair share of Monday parts and a fair share of Wednesday parts, and their max-parts limit applies to each group. A song shared by several groups is filled once from all their members.',
          'Running it again keeps locked assignments and redoes the rest.',
        ],
      },
      {
        heading: 'Adjusting by hand',
        body: [
          'Every musician stays in the roster, even after they are assigned. Their chip shows how many parts they hold.',
          'Drag a musician from the roster onto a part to add a new assignment. A musician can hold parts in several songs, on different instruments.',
          'Drag an assignment chip to another part to move it, or to Unassigned to remove it. You will see a warning if the move breaks a rule, such as the musician not playing that instrument or not being in the song\u2019s groups.',
          'Lock an assignment to keep it through later runs.',
        ],
      },
      {
        heading: 'Song coverage',
        body: [
          'Each song warns you about musicians in its groups who have no part in that song, so nobody is left out by mistake.',
        ],
      },
      {
        heading: 'Telling musicians',
        body: [
          '"Email parts" sends each musician an email with their part PDFs attached and a link to their parts.',
          'From the link they can accept or decline each part; a \u2713 or \u2715 on the card shows their answer.',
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
          'The instrument ranking asks players to rank their instruments separately for each group they choose.',
        ],
      },
      {
        heading: 'Groups question',
        body: [
          '"Add a groups question" lets players choose which of your workspace groups they play in. Their answer sets their groups on the Musicians page.',
          'After choosing their groups, players rank their instruments for each group, which sets their instrument preferences per group.',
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
  'sign-in': {
    title: 'Signing in',
    summary: 'Directors and admins sign in here. Musicians use the link in their email instead.',
    sections: [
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
    ],
  },
  intake: {
    title: 'Registering',
    summary: 'Tell the director what you play so you can be given the right parts.',
    sections: [
      {
        heading: 'Instruments',
        body: [
          'First tick the groups you play in. Then, for each group, drag your instruments by the handle into order with your favourite first.',
          'You can rank them differently in each group.',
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
};
