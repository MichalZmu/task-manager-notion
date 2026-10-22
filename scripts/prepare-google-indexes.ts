import 'dotenv/config';
import mongoose from 'mongoose';
import { prepareGoogleIndexes } from '../services/google-indexes.js';
if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI for the intended database.');
try {
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    const result = await prepareGoogleIndexes(process.argv.includes('--apply'));
    console.log(JSON.stringify(result, null, 2));
    if (result.conflicts.email.length || result.conflicts.google.length) process.exitCode = 1;
} finally { await mongoose.disconnect(); }
