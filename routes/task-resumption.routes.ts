import { Router } from 'express';
import { z } from 'zod';
import { aiEndpoint } from '../services/ai-http.js';
import { readAiResumption, deleteAiResumption } from '../services/ai-resumption.js';

export const taskResumptionRouter = Router({ mergeParams: true });
taskResumptionRouter.get('/', aiEndpoint((owner, req) => readAiResumption(owner, z.string().uuid().parse(req.params.taskId))));
taskResumptionRouter.delete('/', aiEndpoint((owner, req) => deleteAiResumption(owner, z.string().uuid().parse(req.params.taskId)), 204));
