import { Router } from 'express';
import {
  getSite,
  getSiteQueue,
  listSiteEvents,
  listSites,
  setSiteStatus,
} from '../controllers/sites.controller.js';

export const sitesRouter = Router();

sitesRouter.get('/', listSites);
sitesRouter.get('/:id', getSite);
sitesRouter.get('/:id/queue', getSiteQueue);
sitesRouter.get('/:id/events', listSiteEvents);
sitesRouter.post('/:id/status', setSiteStatus);
