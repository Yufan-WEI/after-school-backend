import { MongoClient } from 'mongodb';
import { seedDatabase } from './store.js';

if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in .env before seeding.');
const client = new MongoClient(process.env.MONGODB_URI);
try {
  await client.connect();
  await seedDatabase(client.db(process.env.MONGODB_DB || 'after_school'));
  console.log('Initial lessons and teachers inserted. Existing data was kept.');
} finally {
  await client.close();
}
