import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import TaskEvent from '../models/TaskEvent.js';
import { User } from '../models/User.js';
import { migrateOwnership, ownershipManifest } from '../services/history-migration.js';

const uri = process.env.AUDIT_MONGO_URI;
const path = process.argv.find(arg => arg.startsWith('--manifest='))?.slice('--manifest='.length);
if (!uri || !path) throw new Error('Provide an explicitly isolated AUDIT_MONGO_URI and --manifest=path. Default is preview; --apply enables assignment.');
const manifest = ownershipManifest.parse(JSON.parse(await readFile(path, 'utf8')));
await mongoose.connect(uri, { autoIndex: false });
try {
    console.log(JSON.stringify(await migrateOwnership(manifest, {
        findEvent: async id => await TaskEvent.findById(id).select('owner').lean(),
        ownerExists: async id => !!await User.exists({ _id: id }),
        assign: async (id, owner) => (await TaskEvent.updateOne({ _id: id, owner: { $exists: false } }, { $set: { owner, source: 'legacy' } })).modifiedCount,
        unresolvedCount: async () => await TaskEvent.countDocuments({ owner: { $exists: false } }),
    }, process.argv.includes('--apply'))));
} finally { await mongoose.disconnect(); }
