import { MongoClient } from 'mongodb';
import { createApp } from './app.js';
import { memoryStore, mongoStore } from './store.js';

const { MONGODB_URI, MONGODB_DB, PORT, FRONTEND_ORIGIN, LESSON_EDIT_KEY } = process.env;
const demo = process.argv.includes('--demo');
if (!demo && !MONGODB_URI) throw new Error('Set MONGODB_URI in .env or start with npm start -- --demo.');

const client = demo ? null : new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
if (client) {
  await client.connect();
  await client.db(MONGODB_DB || 'after_school').command({ ping: 1 });
}
const store = demo ? await memoryStore() : mongoStore(client, client.db(MONGODB_DB || 'after_school'));
const app = createApp(store, {
  origin: FRONTEND_ORIGIN || 'http://localhost:5174',
  editKey: LESSON_EDIT_KEY,
  allowLocalEdits: demo,
});
const port = Number(PORT || 3314);
const server = app.listen(port, demo ? '127.0.0.1' : (process.env.BIND_HOST || '0.0.0.0'), () => {
  console.log(`Lessons API running on port ${port}${demo ? ' (local demo)' : ''}`);
});

function close() {
  server.close(async () => {
    await client?.close();
  });
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
