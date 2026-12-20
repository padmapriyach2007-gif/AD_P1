import { Router } from 'express';
import { z } from 'zod';
import {
  autocompletePlaces,
  getPlaceDetailsById,
  reverseGeocode,
  textSearchWorldwide,
} from '../services/googlePlaces.js';

export const placesRouter = Router();

placesRouter.get('/autocomplete', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        q: z.string().trim().min(2).max(160),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
      })
      .safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({ error: 'Query parameter "q" (min 2 chars) is required.' });
      return;
    }

    const suggestions = await autocompletePlaces(parsed.data.q, parsed.data.lat, parsed.data.lng);
    res.json({ suggestions });
  } catch (err) {
    next(err);
  }
});

placesRouter.get('/details/:placeId', async (req, res, next) => {
  try {
    const placeId = req.params.placeId?.trim();
    if (!placeId) {
      res.status(400).json({ error: 'Missing placeId.' });
      return;
    }
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const origin =
      Number.isFinite(lat) && Number.isFinite(lng) ? { lat: lat as number, lng: lng as number } : undefined;

    const place = await getPlaceDetailsById(placeId, origin);
    if (!place) {
      res.status(404).json({ error: 'Place not found.' });
      return;
    }
    res.json({ place });
  } catch (err) {
    next(err);
  }
});

placesRouter.get('/search', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        q: z.string().trim().min(2).max(160),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
      })
      .safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid search query.' });
      return;
    }

    const places = await textSearchWorldwide(parsed.data.q, parsed.data.lat, parsed.data.lng);
    res.json({ places });
  } catch (err) {
    next(err);
  }
});

placesRouter.get('/reverse-geocode', async (req, res, next) => {
  try {
    const parsed = z
      .object({
        lat: z.coerce.number().min(-90).max(90),
        lng: z.coerce.number().min(-180).max(180),
      })
      .safeParse(req.query);

    if (!parsed.success) {
      res.status(400).json({ error: 'Valid lat and lng are required.' });
      return;
    }

    const location = await reverseGeocode(parsed.data.lat, parsed.data.lng);
    res.json(location);
  } catch (err) {
    next(err);
  }
});
