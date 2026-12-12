import 'dotenv/config';
import mongoose from 'mongoose';
import { prepareAiResumption } from '../services/ai-indexes.js';
if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI for the intended database.');
try {
    await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: true, serverSelectionTimeoutMS: 10000 });
    console.log(JSON.stringify(await prepareAiResumption()));
} finally { await mongoose.disconnect(); }
