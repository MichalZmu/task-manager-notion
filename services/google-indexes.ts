import { User } from '../models/User.js';
import { GoogleAttempt } from '../models/GoogleAttempt.js';
import { RequestLimit } from '../models/RequestLimit.js';

// Audit first. Report record IDs only; never rewrite, merge or drop any existing index.
export async function prepareGoogleIndexes(apply = false) {
    const emailConflicts = await User.collection.aggregate([
        { $group: { _id: '$email', ids: { $push: '$_id' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }, { $project: { _id: 0, ids: 1 } },
    ], { collation: { locale: 'en', strength: 2 } }).toArray();
    const googleConflicts = await User.collection.aggregate([
        { $match: { googleSub: { $type: 'string' } } },
        { $group: { _id: '$googleSub', ids: { $push: '$_id' }, count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } }, { $project: { _id: 0, ids: 1 } },
    ]).toArray();
    const conflicts = { email: emailConflicts, google: googleConflicts };
    if (emailConflicts.length || googleConflicts.length) return { applied: false, conflicts };
    if (apply) await Promise.all([
        User.collection.createIndex({ googleSub: 1 }, { unique: true, name: 'google_sub_unique', partialFilterExpression: { googleSub: { $type: 'string' } } }),
        User.collection.createIndex({ email: 1 }, { unique: true, name: 'email_case_unique', collation: { locale: 'en', strength: 2 } }),
        GoogleAttempt.createIndexes(), RequestLimit.createIndexes(),
    ]);
    return { applied: apply, conflicts };
}
