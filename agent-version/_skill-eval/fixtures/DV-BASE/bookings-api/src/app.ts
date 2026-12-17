import express from 'express';
import { bookingsRouter } from './bookings/bookings.router.js';
import { roomsRouter } from './rooms/rooms.router.js';
import { errorHandler } from './common/errors.js';
import { startFinishExpired } from './jobs/finish-expired.js';

const app = express();
app.use(express.json());
app.use(bookingsRouter);
app.use(roomsRouter);
app.use(errorHandler);

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`bookings-api on :${port}`));
startFinishExpired();
