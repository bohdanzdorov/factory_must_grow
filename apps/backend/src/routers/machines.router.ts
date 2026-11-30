import { Router } from 'express';
import {
  failMachine,
  getMachine,
  listMachines,
  resetMachine,
} from '../controllers/machines.controller.js';

export const machinesRouter = Router();

machinesRouter.get('/', listMachines);
machinesRouter.get('/:id', getMachine);
machinesRouter.post('/:id/fail', failMachine);
machinesRouter.post('/:id/reset', resetMachine);
