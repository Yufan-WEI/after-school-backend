import { readFile } from 'node:fs/promises';

export class ShopError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function readSeed(name) {
  return JSON.parse(await readFile(new URL(`./data/${name}.json`, import.meta.url), 'utf8'));
}

export async function seedDatabase(db) {
  for (const name of ['lesson', 'teacher']) {
    const rows = await readSeed(name);
    await db.collection(name).bulkWrite(rows.map(({ _id, ...fields }) => ({
      updateOne: { filter: { _id }, update: { $setOnInsert: fields }, upsert: true },
    })));
  }
  await db.collection('order').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.collection('order').createIndex({ status: 1, 'items.lessonId': 1 });
}

async function confirmOrder(store, orderId, lessonId, requestedSpace) {
  const order = await store.findOrder(orderId);
  if (!order) throw new ShopError(404, 'Order not found. Please submit again.');
  if (order.status === 'confirmed') return { orderId, status: order.status };
  if (order.expiresAt <= new Date()) throw new ShopError(409, 'This checkout has expired. Please try again.');
  if (!order.items.some((item) => item.lessonId === lessonId)) {
    throw new ShopError(400, 'The lesson is not part of this order.');
  }

  for (const item of order.items) {
    const lesson = await store.findLesson(item.lessonId);
    if (!lesson || lesson.space < item.quantity) {
      throw new ShopError(409, 'Some lessons no longer have enough spaces. Review your cart and try again.');
    }
    const remaining = lesson.space - item.quantity;
    if (lesson._id === lessonId && remaining !== requestedSpace) {
      throw new ShopError(409, 'Availability changed. Review your cart and try again.');
    }
    await store.setSpace(lesson._id, remaining);
  }
  await store.confirmOrder(orderId);
  return { orderId, status: 'confirmed' };
}

export function mongoStore(client, db) {
  const lessons = db.collection('lesson');
  const teachers = db.collection('teacher');
  const orders = db.collection('order');
  return {
    listLessons: () => lessons.find().toArray(),
    listTeachers: () => teachers.find().toArray(),
    findLesson: (id) => lessons.findOne({ _id: id }),
    findTeacher: (id) => teachers.findOne({ _id: id }),
    editLesson: (id, fields) => lessons.findOneAndUpdate({ _id: id }, { $set: fields }, { returnDocument: 'after' }),
    async saveOrder(order) {
      try {
        await orders.insertOne(order);
        return order;
      } catch (error) {
        if (error.code !== 11000) throw error;
        return orders.findOne({ _id: order._id });
      }
    },
    async purchase(orderId, lessonId, space) {
      return client.withSession((session) => session.withTransaction(() => confirmOrder({
        findOrder: (id) => orders.findOne({ _id: id }, { session }),
        findLesson: (id) => lessons.findOne({ _id: id }, { session }),
        setSpace: (id, remaining) => lessons.updateOne({ _id: id }, { $set: { space: remaining } }, { session }),
        confirmOrder: (id) => orders.updateOne({ _id: id }, {
          $set: { status: 'confirmed', confirmedAt: new Date() },
          $unset: { expiresAt: '' },
        }, { session }),
      }, orderId, lessonId, space)));
    },
    async countEnrolment(lessonId) {
      const [result] = await orders.aggregate([
        { $match: { status: 'confirmed', 'items.lessonId': lessonId } },
        { $unwind: '$items' },
        { $match: { 'items.lessonId': lessonId } },
        { $group: { _id: null, total: { $sum: '$items.quantity' } } },
      ]).toArray();
      return result?.total ?? 0;
    },
  };
}

export async function memoryStore() {
  const lessons = new Map((await readSeed('lesson')).map((row) => [row._id, row]));
  const teachers = new Map((await readSeed('teacher')).map((row) => [row._id, row]));
  const orders = new Map();
  let queue = Promise.resolve();
  return {
    listLessons: () => [...lessons.values()],
    listTeachers: () => [...teachers.values()],
    findLesson: (id) => lessons.get(id),
    findTeacher: (id) => teachers.get(id),
    editLesson(id, fields) {
      const edit = queue.then(() => {
        if (!lessons.has(id)) return null;
        return Object.assign(lessons.get(id), fields);
      });
      queue = edit.catch(() => {});
      return edit;
    },
    saveOrder(order) {
      const previous = orders.get(order._id);
      if (previous) return previous;
      orders.set(order._id, order);
      return order;
    },
    purchase(orderId, lessonId, space) {
      const purchase = queue.then(async () => {
        const changes = new Map();
        const result = await confirmOrder({
          findOrder: (id) => orders.get(id),
          findLesson: (id) => lessons.get(id),
          setSpace: (id, remaining) => changes.set(id, remaining),
          confirmOrder(id) {
            for (const [key, remaining] of changes) lessons.get(key).space = remaining;
            Object.assign(orders.get(id), { status: 'confirmed', confirmedAt: new Date() });
          },
        }, orderId, lessonId, space);
        return result;
      });
      queue = purchase.catch(() => {});
      return purchase;
    },
    countEnrolment(lessonId) {
      let total = 0;
      for (const order of orders.values()) {
        if (order.status !== 'confirmed') continue;
        total += order.items.find((item) => item.lessonId === lessonId)?.quantity ?? 0;
      }
      return total;
    },
  };
}
