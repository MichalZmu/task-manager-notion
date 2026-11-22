import { randomUUID } from 'node:crypto';
import { MyTaskBoard } from '../models/MyTaskBoard.js';
import { MyTaskCard } from '../models/MyTaskCard.js';
import { changeBoard, MyTasksError } from './my-tasks.js';
import { emptyPlanning, type CardPlanning, type FieldChange } from './my-task-fields-contract.js';

export type TagField = { id: string; name: string; tags: { id: string; name: string }[] };
export function publicFields(fields: readonly TagField[]) {
    return fields.map(({ id, name, tags }) => ({ id, name, tags: tags.map(({ id, name }) => ({ id, name })) }));
}
export async function getTagFields(owner: string) {
    const board = await MyTaskBoard.findById(owner).lean();
    return publicFields(board?.tagFields ?? []);
}
export function validatePlanning(planning: CardPlanning, fields: readonly TagField[]) {
    for (const value of planning.tags) {
        const field = fields.find(field => field.id === value.fieldId);
        if (!field || value.tagIds.some(id => !field.tags.some(tag => tag.id === id))) {
            throw new MyTasksError(409, 'TAG_CONFIGURATION_CHANGED', 'Lista tagów się zmieniła. Odśwież pola i wybierz dostępne wartości.');
        }
    }
}
export function changeTagFields(owner: string, change: FieldChange) {
    return changeBoard(owner, async (board, session) => {
        const fields = publicFields(board.tagFields);
        if (change.action === 'addField') fields.push({ id: randomUUID(), name: change.name, tags: [] });
        else {
            const field = fields.find(field => field.id === change.fieldId);
            if (!field) throw new MyTasksError(404, 'FIELD_NOT_FOUND', 'Nie znaleziono pola. Odśwież konfigurację.');
            if (change.action === 'renameField') field.name = change.name;
            if (change.action === 'addTag') field.tags.push({ id: randomUUID(), name: change.name });
            if (change.action === 'renameTag' || change.action === 'deleteTag') {
                const tag = field.tags.find(tag => tag.id === change.tagId);
                if (!tag) throw new MyTasksError(404, 'TAG_NOT_FOUND', 'Nie znaleziono tagu. Odśwież konfigurację.');
                if (change.action === 'renameTag') tag.name = change.name;
            }
            if (change.action === 'deleteField' || change.action === 'deleteTag') {
                const match = change.action === 'deleteField'
                    ? { fieldId: field.id, 'tagIds.0': { $exists: true } }
                    : { fieldId: field.id, tagIds: change.tagId };
                const used = await MyTaskCard.exists({ owner, 'planning.tags': { $elemMatch: match } }).session(session);
                if (used && !change.confirm) throw new MyTasksError(409, 'CONFIRM_DELETE', 'Usunięcie usunie też przypisania ze wszystkich kart, także z archiwum.');
                const cards = await MyTaskCard.find({ owner, 'planning.tags.fieldId': field.id }).session(session);
                for (const card of cards) {
                    const planning = (card.planning ?? emptyPlanning()) as CardPlanning;
                    planning.tags = planning.tags.flatMap(value => {
                        if (value.fieldId !== field.id) return [value];
                        return change.action === 'deleteField' ? [] : [{ ...value, tagIds: value.tagIds.filter(id => id !== change.tagId) }];
                    });
                    card.set('planning', planning);
                    card.markModified('planning');
                    await card.save({ session });
                }
                if (change.action === 'deleteField') fields.splice(fields.indexOf(field), 1);
                else field.tags = field.tags.filter(tag => tag.id !== change.tagId);
            }
        }
        board.set('tagFields', fields);
        await board.save({ session });
        return fields;
    });
}
