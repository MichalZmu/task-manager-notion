import mongoose from 'mongoose';
import TaskEvent from '../models/TaskEvent.js';
import { TaskOperation } from '../models/TaskOperation.js';
import { User } from '../models/User.js';
import { RequestLimit } from '../models/RequestLimit.js';
if (!process.env.AUDIT_MONGO_URI) throw new Error('Provide an explicitly selected AUDIT_MONGO_URI');
await mongoose.connect(process.env.AUDIT_MONGO_URI, { autoIndex: false });
try {
    const ambiguous = await User.aggregate([{ $match: { habiticaUserId: { $type: 'string' } } }, { $group: { _id: '$habiticaUserId', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }, { $count: 'count' }]);
    if (ambiguous.length) throw new Error('Ambiguous Habitica mappings must be resolved from ownership evidence before creating the unique index. No data changed.');
    // Add required indexes; never drop unrelated indexes or assign ownership.
    for (const model of [User, TaskEvent, TaskOperation, RequestLimit]) await model.createIndexes();
    console.log('Required audit indexes created.');
} finally { await mongoose.disconnect(); }
