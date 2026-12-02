import type { Request, Response } from 'express';
import * as reroutesService from '../services/reroutes.service.js';

export async function listReroutes(_req: Request, res: Response): Promise<void> {
  res.json(await reroutesService.listReroutes());
}
