import { Router } from 'express';
import { resetDemo } from '../controllers/demo.controller.js';

export const demoRouter = Router();

demoRouter.post('/reset', resetDemo);
