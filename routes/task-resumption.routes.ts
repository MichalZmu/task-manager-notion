import { readAiTaskSource } from '../services/ai-source.js';
import { generateAiResumption } from '../services/ai-generate.js';
import { Router } from 'express';
import { z } from 'zod';
import { aiEndpoint } from '../services/ai-http.js';
import { readAiResumption, deleteAiResumption } from '../services/ai-resumption.js';

export const taskResumptionRouter = Router({ mergeParams: true });
taskResumptionRouter.get('/', aiEndpoint((owner, req) => readAiResumption(owner, z.string().uuid().parse(req.params.taskId))));
taskResumptionRouter.delete('/', aiEndpoint((owner, req) => deleteAiResumption(owner, z.string().uuid().parse(req.params.taskId)), 204));

taskResumptionRouter.post('/', aiEndpoint((owner, req) => generateAiResumption(owner, z.string().uuid().parse(req.params.taskId), z.object({ operationId: z.string().uuid() }).strict().parse(req.body).operationId)));

taskResumptionRouter.get('/task', aiEndpoint((owner, req) => readAiTaskSource(owner, z.string().uuid().parse(req.params.taskId))));
