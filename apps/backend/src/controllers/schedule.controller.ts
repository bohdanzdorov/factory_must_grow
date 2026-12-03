import { ScheduleQuerySchema } from '@factorymustgrow/shared';
import type { Request, Response } from 'express';
import * as scheduleService from '../services/schedule.service.js';

export async function getSchedule(req: Request, res: Response): Promise<void> {
  const query = ScheduleQuerySchema.parse(req.query);

  res.json(await scheduleService.getSchedule(query));
}
