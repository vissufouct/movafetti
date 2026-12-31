import type { GameId } from './types'

export type GameMeta = {
  id: GameId
  key: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6' | 'G7' | 'G8' | 'G9' | 'G10' | 'G11' | 'G12' | 'G13' | 'G14' | 'G15'
  title: string
  action: string
  finish: string
  intensity: 'Moderate' | 'High' | 'Light'
  instruction: string
  lowImpactNote: string
  practicePrompt: string
}

/** Local English UI strings in a single replaceable catalogue (PRD §1). */
export const GAMES: Record<GameId, GameMeta> = {
  'pose-wall': {
    id: 'pose-wall',
    key: 'G1',
    title: 'Pose Wall',
    action: 'Fit a moving silhouette',
    finish: 'Eight walls or knockout',
    intensity: 'Moderate',
    instruction: 'Fit the outline and hold still as the wall reaches you.',
    lowImpactNote: 'Replaces lunges and deep bends with standing reaches and bent-elbow poses.',
    practicePrompt: 'Match the star outline and hold briefly.',
  },
  'laser-dodge': {
    id: 'laser-dodge',
    key: 'G2',
    title: 'Laser Dodge',
    action: 'Duck, step or jump',
    finish: 'Three hits or 60 seconds',
    intensity: 'High',
    instruction: 'Avoid red beams. Touch gold to send a counterattack.',
    lowImpactNote: 'Replaces jumps with side steps.',
    practicePrompt: 'Duck under the practice beam or step clear.',
  },
  'rhythm-strike': {
    id: 'rhythm-strike',
    key: 'G3',
    title: 'Rhythm Strike',
    action: 'Strike on the beat',
    finish: 'End of chart',
    intensity: 'High',
    instruction: 'Hit each ring as it closes. Duck under the bars.',
    lowImpactNote: 'Replaces kicks with wrist targets and ducks with a two-hand low touch.',
    practicePrompt: 'Punch the practice ring as it closes.',
  },
  'puppet-volley': {
    id: 'puppet-volley',
    key: 'G6',
    title: 'Puppet Volley',
    action: 'Return a virtual ball',
    finish: 'First to five',
    intensity: 'Moderate',
    instruction: 'Keep the ball up. Send it over the net. First to five wins.',
    lowImpactNote: 'Feeds within standing reach and widens wrist hit circles by 25%.',
    practicePrompt: 'Bounce the practice ball with your wrist.',
  },
  'avatar-brawl': {
    id: 'avatar-brawl',
    key: 'G7',
    title: 'Avatar Brawl',
    action: 'Drive a fighter avatar: punch, kick & block',
    finish: 'K.O. or 60 seconds',
    intensity: 'High',
    instruction: 'Step to move your avatar. Punch, kick, or raise hands to block!',
    lowImpactNote: 'Replaces kicks with overhead power strikes (no kicking required).',
    practicePrompt: 'Throw a punch or raise both hands to guard.',
  },
  'lava-circle': {
    id: 'lava-circle',
    key: 'G8',
    title: 'Lava Circle',
    action: 'Jump outside the lava circle first',
    finish: 'First to 5 or 8 rounds',
    intensity: 'High',
    instruction: 'Jump outside the glowing lava circle as fast as you can — first out scores!',
    lowImpactNote: 'Step quickly outside the lava circle without jumping.',
    practicePrompt: 'Jump or step clear of your centre mark.',
  },
  'punch-lines': {
    id: 'punch-lines',
    key: 'G9',
    title: 'Punch Lines',
    action: 'Jump, crouch & side-dodge stretching punches',
    finish: 'Least punches taken in 60 s',
    intensity: 'High',
    instruction: 'Crouch high punches, jump low sweeps, and side-dodge mid punches!',
    lowImpactNote: 'Replaces low jump sweeps with extra mid side-dodges.',
    practicePrompt: 'Duck, jump, or step clear to one side.',
  },
  'bug-smash': {
    id: 'bug-smash',
    key: 'G10',
    title: 'Bug Smash',
    action: 'Swat bugs for points — spare the butterflies!',
    finish: 'Most points in 45 seconds',
    intensity: 'Moderate',
    instruction: 'Smash bugs with your hands or feet. Avoid butterflies or lose points!',
    lowImpactNote: 'All bugs spawn in standing wrist range (no stomps).',
    practicePrompt: 'Swat a target in your lane with either wrist.',
  },
  'sky-juggle': {
    id: 'sky-juggle',
    key: 'G11',
    title: 'Sky Juggle',
    action: 'Keep as many falling balls in the air as possible',
    finish: 'Most balls in air at 45 seconds',
    intensity: 'Moderate',
    instruction: 'Bounce falling balls of different speeds — most balls alive at time up wins!',
    lowImpactNote: 'Spawns balls in standing reach with 25% larger wrist hit circles.',
    practicePrompt: 'Raise either wrist to bounce a practice ball.',
  },
  'pose-memory': {
    id: 'pose-memory',
    key: 'G12',
    title: 'Pose Memory',
    action: 'Memorize 6 poses, then strike as many as you recall',
    finish: '3 escalating rounds (18 poses)',
    intensity: 'Light',
    instruction: 'Study the 6-pose card before it flips, then strike every pose you remember!',
    lowImpactNote: 'Uses standing upper-body poses across all 3 rounds.',
    practicePrompt: 'Raise both arms into a V or star pose.',
  },
  'jump-tug': {
    id: 'jump-tug',
    key: 'G13',
    title: 'Jump Tug',
    action: 'Jump frantically to push the rope flag over',
    finish: 'Flag edge or opponent side at 30 s',
    intensity: 'High',
    instruction: 'Jump rapidly to push the top rope flag into your opponent’s field!',
    lowImpactNote: 'Alternating overhead arm pumps replace two-foot jumps.',
    practicePrompt: 'Do a quick jump (or arm pump in Low Impact).',
  },
  'cyber-hoverboard': {
    id: 'cyber-hoverboard',
    key: 'G14',
    title: 'Cyber Hoverboard',
    action: 'Keep feet planted — lean left/right, jump hurdles & hit ramps!',
    finish: '60 s sprint or 3 hearts',
    intensity: 'Moderate',
    instruction: 'Stand in one spot! Lean left or right to steer lanes, jump full-track hurdles, duck gates, and ride golden ramps!',
    lowImpactNote: 'Raise both hands to ollie over barriers.',
    practicePrompt: 'Stand in place and lean your upper body left or right.',
  },
  'fruit-slice': {
    id: 'fruit-slice',
    key: 'G15',
    title: 'Fruit Slice',
    action: 'Swipe fast with both hands to slice flying fruit — avoid bombs!',
    finish: '45 s slice blitz',
    intensity: 'Moderate',
    instruction: 'Swipe your hands like neon katanas to slice flying fruit into halves and rack up combos, but never slice a bomb!',
    lowImpactNote: 'Gentle hand sweeps slice fruit with no speed threshold.',
    practicePrompt: 'Swipe either hand across the screen.',
  },
}

export const UI = {
  appName: 'MOVAFETTI',
  tagline: 'Move more. Have more fun.',
  subtitle: 'Camera-powered party games for you and your friends.',
  privacyNotice:
    'Camera video and pose tracking run locally in your browser. No video, pose data, or personal information is recorded or sent over the network.',
  safetyNotice:
    'Leave space between both players, clear obstacles on the floor, and check overhead clearance. Jumps and kicks are optional — enable Low Impact anytime. Never make physical contact.',
  returnToSide: 'Return to your side',
  extraPerson: 'Extra person in play area — please step clear',
  idleCameraWarning: 'Camera will turn off in 10 seconds due to inactivity.',
  portraitHint: 'Rotate your device to landscape for the best two-player view.',
} as const
