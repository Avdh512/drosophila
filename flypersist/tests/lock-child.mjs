import { acquireLock } from '../node/lock.mjs';

const dir = process.argv[2];
const lock = await acquireLock('demo', { dir });
console.log(lock.ok ? 'acquired' : 'locked');
if (lock.ok) await lock.release();
process.exit(0);
