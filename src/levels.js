// The curriculum ladder. Each year is the same task, harder.
// rate   - angular speed of the spider's drift (radians / second)
// orbit  - [inner, outer] radius of the spider's wander, in world units
// reach  - centre-to-centre distance that counts as "caught it"
export const LEVELS = [
  {
    key: 'freshman',
    name: 'Freshman',
    place: 'Classroom',
    rate: 0.18,
    orbit: [1.00, 1.40],
    duration: 5,
    reach: 0.40,
    blurb: 'a slow spider, a short walk',
  },
  {
    key: 'sophomore',
    name: 'Sophomore',
    place: 'Math Lab',
    rate: 0.26,
    orbit: [1.05, 1.55],
    duration: 7,
    reach: 0.40,
    blurb: 'the spider learned to keep its distance',
  },
  {
    key: 'junior',
    name: 'Junior',
    place: 'Driving Track',
    rate: 0.34,
    orbit: [1.10, 1.70],
    duration: 8,
    reach: 0.40,
    blurb: 'faster feet, wider turns',
  },
  {
    key: 'senior',
    name: 'Senior',
    place: 'Thesis Hall',
    rate: 0.42,
    orbit: [1.15, 1.80],
    duration: 9,
    reach: 0.40,
    blurb: 'the final walk: it must close the gap',
  },
];

export const ARENA_RADIUS = 2.05;
export const EPISODE_DT = 1 / 60;

export function levelOf(i) {
  return LEVELS[Math.max(0, Math.min(LEVELS.length - 1, i | 0))];
}
