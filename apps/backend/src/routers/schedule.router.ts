import { Router } from 'express';
import { getSchedule } from '../controllers/schedule.controller.js';

export const scheduleRouter = Router();

scheduleRouter.get('/', getSchedule);
