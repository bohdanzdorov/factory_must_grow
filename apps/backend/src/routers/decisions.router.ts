import { Router } from 'express';
import {
  approveAlternative,
  approveDecision,
  rejectDecision,
} from '../controllers/decisions.controller.js';

export const decisionsRouter = Router();

decisionsRouter.post('/:id/approve', approveDecision);
decisionsRouter.post('/:id/approve-alternative', approveAlternative);
decisionsRouter.post('/:id/reject', rejectDecision);
