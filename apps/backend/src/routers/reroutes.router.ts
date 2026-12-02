import { Router } from 'express';
import { listReroutes } from '../controllers/reroutes.controller.js';

export const reroutesRouter = Router();

reroutesRouter.get('/', listReroutes);
