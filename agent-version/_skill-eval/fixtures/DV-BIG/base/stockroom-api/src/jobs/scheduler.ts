import { log } from '../common/logger.js';
import { markStaleTransits } from './stale-transits.js';

interface Job {
  name: string;
  everyMs: number;
  run: () => Promise<unknown>;
}

const JOBS: Job[] = [{ name: 'stale-transits', everyMs: 60 * 60 * 1000, run: markStaleTransits }];

/** Запуск задач по таймеру; задача не перекрывает свой же прошлый запуск. */
export function startJobs(): void {
  for (const job of JOBS) {
    let running = false;
    setInterval(() => {
      if (running) return;
      running = true;
      job
        .run()
        .catch((e: unknown) => log('error', 'job failed', { job: job.name, error: String(e) }))
        .finally(() => {
          running = false;
        });
    }, job.everyMs).unref();
  }
}
