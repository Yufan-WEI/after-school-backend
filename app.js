import { fileURLToPath } from 'node:url';
import express from 'express';
import { ShopError } from './store.js';

const imagePath = fileURLToPath(new URL('./public/images/', import.meta.url));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lessonIdFormat = /^[a-z0-9-]{1,60}$/;
const imageFormat = /^[\w-]+\.(png|jpe?g|webp)$/i;
const plainText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
const validSpace = (value) => Number.isInteger(value) && value >= 0 && value <= 1000;
const exposeId = ({ _id, ...fields }) => ({ id: _id, ...fields });

function readOrder(body) {
  const { name, phone } = body ?? {};
  const requestId = typeof body?.requestId === 'string' && uuid.test(body.requestId) ? body.requestId : crypto.randomUUID();
  const requested = Array.isArray(body?.items)
    ? body.items
    : (Array.isArray(body?.lessonIDs) ? body.lessonIDs : Array.isArray(body?.lessonIds) ? body.lessonIds : null)
      ?.map((lessonId) => ({ lessonId, quantity: Number(body.number ?? body.space ?? 1) })) ?? [];
  if (!plainText(name, 80) || !/^\p{L}+$/u.test(name.trim())) throw new ShopError(400, 'Name must contain letters only.');
  if (typeof phone !== 'string' || !/^\d{1,20}$/.test(phone)) throw new ShopError(400, 'Phone must contain numbers only.');
  if (requested.length === 0 || requested.length > 100) throw new ShopError(400, 'Add at least one lesson to your order.');

  const ids = new Set();
  const orderItems = requested.map((item) => {
    const lessonId = item?.lessonId ?? item?.id;
    const quantity = item?.quantity ?? item?.space;
    if (typeof lessonId !== 'string' || !lessonIdFormat.test(lessonId) ||
      !validSpace(quantity) || quantity === 0 || ids.has(lessonId)) {
      throw new ShopError(400, 'Order items must have distinct lesson IDs and positive quantities.');
    }
    ids.add(lessonId);
    return { lessonId, quantity };
  }).sort((first, second) => first.lessonId.localeCompare(second.lessonId));
  return { _id: requestId, name: name.trim(), phone, items: orderItems };
}

async function readLessonPatch(body, store) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
    throw new ShopError(400, 'Provide at least one lesson field to update.');
  }
  const allowed = new Set(['topic', 'location', 'price', 'space', 'category', 'description', 'image', 'teacherId']);
  const fields = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === '_id' || key === 'id') throw new ShopError(400, 'The lesson id cannot be updated.');
    let valid;
    if (key === 'space') valid = validSpace(value);
    else if (key === 'price') valid = typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10000;
    else if (key === 'image') valid = typeof value === 'string' && imageFormat.test(value);
    else if (key === 'teacherId') valid = typeof value === 'string' && lessonIdFormat.test(value) && Boolean(await store.findTeacher(value));
    else if (allowed.has(key)) valid = plainText(value, key === 'description' ? 400 : 100);
    else {
      if (!(typeof value === 'string' || Number.isFinite(value))) throw new ShopError(400, 'Unknown or read-only lesson field.');
      fields[key] = typeof value === 'string' ? value.trim() : value;
      continue;
    }
    if (!valid) throw new ShopError(400, `Invalid value for ${key}.`);
    fields[key] = typeof value === 'string' ? value.trim() : value;
  }
  return fields;
}

export function createApp(store, { origin, editKey, allowLocalEdits = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const path = req.path;
    res.on('finish', () => console.log(`${req.method} ${path} ${res.statusCode}`));
    res.vary('Origin');
    const requestOrigin = req.get('origin');
    const sameOrigin = requestOrigin && (requestOrigin === origin || /^https:\/\/[a-z0-9-]+\.github\.io$/i.test(requestOrigin));
    if (sameOrigin) {
      res.set('Access-Control-Allow-Origin', requestOrigin);
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
      res.set('Access-Control-Allow-Headers', 'Content-Type, X-Lesson-Edit-Key');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '20kb' }));
  app.use('/images', express.static(imagePath, { index: false, maxAge: '1h' }));
  app.use('/images', (_req, res) => res.status(404).json({ error: 'Lesson image not found.' }));

  app.get('/lessons', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const teacher = typeof req.query.teacher === 'string' ? req.query.teacher : '';
    const lessons = await store.listLessons();
    const matching = lessons.filter((lesson) => {
      const searchable = [lesson.topic, lesson.location, lesson.price, lesson.space];
      return (!teacher || lesson.teacherId === teacher) && searchable.some((value) => String(value).toLowerCase().includes(query));
    });
    res.json(matching.map(exposeId));
  });

  app.get('/teachers', async (_req, res) => {
    res.json((await store.listTeachers()).map(exposeId));
  });

  app.post('/orders', async (req, res) => {
    const request = readOrder(req.body);
    const order = await store.saveOrder({
      ...request, status: 'pending', createdAt: new Date(), expiresAt: new Date(Date.now() + 30 * 60_000),
    });
    if (!order || order.name !== request.name || order.phone !== request.phone || JSON.stringify(order.items) !== JSON.stringify(request.items)) {
      throw new ShopError(409, 'This request ID is already in use. Please try again.');
    }
    res.status(order.status === 'pending' ? 201 : 200).json({ orderId: order._id, status: order.status });
  });

  app.put('/lessons/:id', async (req, res) => {
    if (req.body?.orderId !== undefined) {
      const { orderId, space } = req.body;
      if (typeof orderId !== 'string' || !uuid.test(orderId) || !validSpace(space)) {
        throw new ShopError(400, 'Provide a valid order ID and remaining space.');
      }
      const purchase = await store.purchase(orderId, req.params.id, space);
      return res.json(purchase);
    }
    if (editKey && req.get('x-lesson-edit-key') !== editKey) {
      throw new ShopError(403, 'A lesson edit key is required.');
    }
    const fields = await readLessonPatch(req.body, store);
    const lesson = await store.editLesson(req.params.id, fields);
    if (!lesson) throw new ShopError(404, 'Lesson not found.');
    res.json(exposeId(lesson));
  });

  app.get('/enrolment/:lessonid', async (req, res) => {
    const lessonId = req.params.lessonid;
    if (!(await store.findLesson(lessonId))) throw new ShopError(404, 'Lesson not found.');
    res.json({ lessonId, enrolment: await store.countEnrolment(lessonId) });
  });

  app.get('/', (_req, res) => {
    res.json({
      service: 'After Class API (CST3144, M01136720)',
      routes: {
        lessons: '/lessons',
        teachers: '/teachers',
        images: '/images/:file',
        orders: 'POST /orders',
        updateLesson: 'PUT /lessons/:id',
        enrolment: '/enrolment/:lessonid',
      },
    });
  });

  app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use((error, _req, res, _next) => {
    const status = error instanceof ShopError ? error.status : (error.status === 400 || error.status === 413 ? error.status : 500);
    if (status === 500) console.error(error);
    res.status(status).json({
      error: error instanceof ShopError ? error.message : ({ 400: 'Invalid JSON.', 413: 'Request is too large.' }[status] ?? 'Something went wrong.'),
    });
  });
  return app;
}
