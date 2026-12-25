import { Router } from 'express';
import { z } from 'zod';
import { generateBloodBeeReply } from '../services/bloodbeeAssistant.js';
import { runNaturalLanguageBloodSearch } from '../services/nlBloodSearch.js';

export const assistantRouter = Router();

const chatSchema = z.object({
  message: z.string().trim().min(1, 'Message cannot be empty').max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      }),
    )
    .max(20)
    .optional(),
  clientContext: z
    .object({
      activeTab: z.string().max(60).optional(),
      locationLabel: z.string().max(160).optional(),
      selectedBloodGroup: z.string().max(10).optional(),
      activeRequestsCount: z.number().int().min(0).max(10000).optional(),
      nearbyFacilities: z
        .array(
          z.object({
            name: z.string().max(160),
            kind: z.string().max(40).optional(),
            address: z.string().max(260).optional(),
            inventoryState: z.string().max(40).optional(),
            compatibleUnitsAvailable: z.number().int().min(0).max(100000).optional(),
            distanceKm: z.number().min(0).max(50000).optional(),
            isDemo: z.boolean().optional(),
          }),
        )
        .max(15)
        .optional(),
    })
    .optional(),
});

assistantRouter.post('/chat', async (req, res, next) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid chat payload' });
      return;
    }

    const result = await generateBloodBeeReply(parsed.data);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const nlSearchSchema = z.object({
  query: z.string().trim().min(2, 'Please enter a search query').max(300),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

assistantRouter.post('/nl-search', async (req, res, next) => {
  try {
    const parsed = nlSearchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid search query' });
      return;
    }
    const result = await runNaturalLanguageBloodSearch(parsed.data);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
