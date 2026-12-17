import express from 'express';
import { config } from './config.js';
import { assetsRouter } from './assets/assets.router.js';
import { warehousesRouter } from './warehouses/warehouses.router.js';
import { transfersRouter } from './transfers/transfers.router.js';
import { historyRouter } from './history/history.router.js';
import { countsRouter } from './counts/counts.router.js';
import { errorHandler, notFound } from './common/errors.js';
import { requestLog } from './common/logger.js';
import { startJobs } from './jobs/scheduler.js';

const app = express();
app.use(express.json({ limit: '256kb' }));
app.use(requestLog);
app.get('/health', (_req, res) => res.json({ ok: true }));
app.use(assetsRouter);
app.use(warehousesRouter);
app.use(transfersRouter);
app.use(historyRouter);
app.use(countsRouter);
app.use(notFound);
app.use(errorHandler);

app.listen(config.port, () => console.log(`stockroom-api on :${config.port}`));
if (config.jobsEnabled) startJobs();
