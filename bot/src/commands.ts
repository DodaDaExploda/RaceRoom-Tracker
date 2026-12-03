/** Discord application command option type numbers used by the registration script. */
export const ApplicationCommandOptionType = {
  Subcommand: 1,
  String: 3,
  Integer: 4,
  User: 6,
  Channel: 7,
} as const;

export interface CommandOption {
  name: string;
  description: string;
  type: number;
  required?: boolean;
  min_value?: number;
  max_value?: number;
  autocomplete?: boolean;
  options?: CommandOption[];
}

export interface CommandDefinition {
  name: string;
  description: string;
  options?: CommandOption[];
  /** Discord permission bitfield as a string; 32 = Manage Guild. */
  default_member_permissions?: string;
  dm_permission?: boolean;
}

const integer = (
  name: string,
  description: string,
  required: boolean,
  bounds?: { min: number; max: number },
): CommandOption => ({
  name,
  description,
  type: ApplicationCommandOptionType.Integer,
  required,
  ...(bounds ? { min_value: bounds.min, max_value: bounds.max } : {}),
});

const text = (
  name: string,
  description: string,
  required: boolean,
): CommandOption => ({
  name,
  description,
  type: ApplicationCommandOptionType.String,
  required,
  autocomplete: true,
});

const comboOptions: CommandOption[] = [
  text('track', 'Track name (or part of one; IDs still work)', true),
  text('layout', 'Layout name (or part of one; IDs still work)', true),
];

const carOption = text('car', 'Car name (or part of one; IDs still work)', false);
const classOption = text('class', 'Car class name (or part of one; IDs still work)', false);

export const commands: CommandDefinition[] = [
  {
    name: 'connect',
    description: 'Link your Discord account and get a one-time plugin upload token (RaceRoom only)',
    dm_permission: false,
  },
  {
    name: 'status',
    description: 'Show your current link, consent, and last upload status',
    dm_permission: false,
  },
  {
    name: 'disconnect',
    description: 'Revoke your upload token but keep your lap history',
    dm_permission: false,
  },
  {
    name: 'forgetme',
    description: 'Delete your link and all stored lap, PB, and consent data',
    dm_permission: false,
  },
  {
    name: 'channels',
    description: 'Manage channels where new personal bests are announced',
    default_member_permissions: '32',
    dm_permission: false,
    options: [
      {
        name: 'add',
        description: 'Add an announcement channel',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'channel',
            description: 'Channel to post PB announcements in',
            type: ApplicationCommandOptionType.Channel,
            required: true,
          },
        ],
      },
      {
        name: 'remove',
        description: 'Remove an announcement channel',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'channel',
            description: 'Channel to stop posting PB announcements in',
            type: ApplicationCommandOptionType.Channel,
            required: true,
          },
        ],
      },
      {
        name: 'list',
        description: 'List announcement channels',
        type: ApplicationCommandOptionType.Subcommand,
      },
    ],
  },
  {
    name: 'racechannels',
    description: 'Manage channels where consolidated race results are posted (defaults to announcement channels)',
    default_member_permissions: '32',
    dm_permission: false,
    options: [
      {
        name: 'add',
        description: 'Add a race result channel',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'channel',
            description: 'Channel to post race results in',
            type: ApplicationCommandOptionType.Channel,
            required: true,
          },
        ],
      },
      {
        name: 'remove',
        description: 'Remove a race result channel',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'channel',
            description: 'Channel to stop posting race results in',
            type: ApplicationCommandOptionType.Channel,
            required: true,
          },
        ],
      },
      {
        name: 'list',
        description: 'List race result channels and the announcement fallback',
        type: ApplicationCommandOptionType.Subcommand,
      },
    ],
  },
  {
    name: 'releasechannels',
    description: 'Manage channels where plugin update announcements are posted (defaults to announcement channels)',
    default_member_permissions: '32',
    dm_permission: false,
    options: [
      {
        name: 'add',
        description: 'Add a plugin update channel',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'channel',
            description: 'Channel to post plugin update announcements in',
            type: ApplicationCommandOptionType.Channel,
            required: true,
          },
        ],
      },
      {
        name: 'remove',
        description: 'Remove a plugin update channel',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'channel',
            description: 'Channel to stop posting plugin update announcements in',
            type: ApplicationCommandOptionType.Channel,
            required: true,
          },
        ],
      },
      {
        name: 'list',
        description: 'List plugin update channels and the announcement fallback',
        type: ApplicationCommandOptionType.Subcommand,
      },
    ],
  },
  {
    name: 'settings',
    description: 'Configure how PB announcements are edited',
    default_member_permissions: '32',
    dm_permission: false,
    options: [
      {
        name: 'edit',
        description: 'Enable or disable editing previous PB messages',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: 'mode',
            description: 'on or off',
            type: ApplicationCommandOptionType.String,
            required: true,
          },
        ],
      },
      {
        name: 'window',
        description: 'Set how many new posts may appear before editing stops',
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          integer('count', 'New posts allowed (0-20; 0 always posts new)', true, { min: 0, max: 20 }),
        ],
      },
      {
        name: 'show',
        description: 'Show current announcement settings',
        type: ApplicationCommandOptionType.Subcommand,
      },
    ],
  },
  {
    name: 'pb',
    description: 'Show a personal best by track, layout, car, or class',
    dm_permission: false,
    options: [
      ...comboOptions,
      carOption,
      classOption,
      {
        name: 'user',
        description: 'User to look up (admin only for other users)',
        type: ApplicationCommandOptionType.User,
        required: false,
      },
    ],
  },
  {
    name: 'leaderboard',
    description: 'Show the top personal bests for a track, layout, car, or class',
    dm_permission: false,
    options: [
      ...comboOptions,
      carOption,
      classOption,
      integer('top', 'Number of entries to show (1-25)', false, { min: 1, max: 25 }),
    ],
  },
  {
    name: 'mylaps',
    description: 'Show your most recent uploaded laps',
    dm_permission: false,
    options: [
      text('track', 'Filter by track name (or ID)', false),
      text('layout', 'Filter by layout name (or ID)', false),
      carOption,
      classOption,
      integer('limit', 'Number of laps to show (1-25)', false, { min: 1, max: 25 }),
    ],
  },
  {
    name: 'post-release',
    description: 'Announce the bundled plugin release to configured channels',
    default_member_permissions: '32',
    dm_permission: false,
  },
  {
    name: 'tracks',
    description: 'List known RaceRoom tracks and layouts',
    dm_permission: false,
  },
  {
    name: 'cars',
    description: 'List known RaceRoom cars and classes',
    dm_permission: false,
  },
  {
    name: 'classes',
    description: 'List known RaceRoom car classes',
    dm_permission: false,
  },
];
