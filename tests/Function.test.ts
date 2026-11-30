import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPortableGameConfiguration, GameConfiguration, SaveType, Stage } from '../src/Stage';
import { Actor, buildActorContext, getActorLore, resolveActorSchedule, resolveInitialActorStatValue } from '../src/content/Actor';
import { Item } from '../src/content/Item';
import { getLocationDescription, Location } from '../src/content/Location';
import { applyStatUpdateValue, buildInitialGlobalStatValues, cloneGameAction, cloneStat, cloneStatUpdateRules, formatReferenceStatText, normalizeStatValue, OPPOSITE_BOOLEAN_VALUE, resolveAvailableStatOptions, resolveStatDefault, resolveStatOptionPool, resolveStatValueRule, sharesOptionPool, StartSkitAction, Stat, StatType, StatValue } from '../src/content/Stat';
import { generateContext, generateSkitScript, ScriptEntry, Skit } from '../src/content/Skit';
import { boundStatReference, cloneGameFunction, functionPickerOptions, functionReference, functionReferenceArguments, functionReferenceId, functionSignature, globalStatReference, parseFunctionCallText, validateFunctionResult, valuePickerOptions, GameFunction } from '../src/content/Function';
import { ConditionCollection, evaluateCondition, variableContentValue } from '../src/content/Condition';
import { CalendarEvent } from '../src/content/CalendarEvent';
import { Control } from '../src/content/Control';
import { Screen as GameMap } from '../src/content/Screen';
import { DEFAULT_UI_SETTINGS } from '../src/content/Style';
import { createLoreEntry, formatLoreEntriesAsContext, LORE_ICON_TOKEN_COLOR_SEPARATOR, LORE_ICON_TOKEN_END, LORE_ICON_TOKEN_START, processLoreText, stripLoreIcons } from '../src/content/Lore';
import { Outcome, OutcomeType } from '../src/content/Outcome';
import { buildPrompt } from '../src/utils/PromptBuilder';
import { evaluateValueExpression, validateValueExpression } from '../src/content/ValueExpression';
import { normalizeStatShape } from '../src/components/StatEntryEditor';

const stat = (name: string, type: StatType, extra: Partial<Stat> = {}): Stat => cloneStat({
    id: name, name, type, guidance: '', default: [],
    llmSees: { value: false, conditions: [] }, llmMaintained: { value: false, conditions: [] },
    ...extra,
});

const fixture = () => {
    const stats = [
        stat('Party', 'actorList'),
        stat('Inventory', 'itemList'),
        stat('Places', 'locationList', { default: ['place'] }),
        stat('Choices', 'optionList', { options: [
            { id: 'first', name: 'First', description: 'First description' },
            { name: 'Second', description: 'Second description' },
        ] }),
        stat('Empty', 'actorList'),
        stat('Score', 'number', { default: 1, min: 0, max: 10 }),
    ];
    const values = {
        Party: ['b', 'deleted', 'missing', 'a'],
        Inventory: ['item', 'missing'],
        Choices: ['second-2', 'first'],
        Score: 2,
    };
    const actors = [
        new Actor({ id: 'a', name: 'Same name', role: 'Leader', statMap: { ...values } }),
        new Actor({ id: 'b', name: 'Same name', role: 'Friend', statMap: { ...values } }),
        new Actor({ id: 'deleted', name: 'Deleted', active: false }),
    ];
    const item = new Item({ id: 'item', name: 'Sword', description: 'Sharp', statMap: { ...values } });
    const location = new Location({ id: 'place', name: 'Town', description: 'Busy', statMap: { ...values } });
    const save: SaveType = {
        playerId: 'a', actors: Object.fromEntries(actors.map(actor => [actor.id, actor])),
        atlas: { place: location }, inventory: [item], screens: [], universalSchedule: {},
        timeline: [], timestamp: 0, globalStatValues: { ...values },
    };
    const configuration: GameConfiguration = {
        actors, items: [item], locations: [location], screens: [], universalSchedule: {},
        lorebook: [], calendarEvents: [], actorStats: stats, itemStats: stats,
        locationStats: stats, globalStats: stats, globalStatValues: {}, statUpdateRules: [],
        functions: [],
        controls: [], uiSettings: DEFAULT_UI_SETTINGS, title: '', titleImageUrl: '', titleImagePrompt: '',
        backgroundImageUrl: '', backgroundImagePrompt: '', startingDate: '2026-10-08',
        artStyle: '', creatorNotes: '', versionNotes: '', castActorIds: [], slideshowLocationIds: [],
        dateMode: 'calendar', timeMode: 'timeOfDay', useEvents: true,
    };
    const stage: Stage = Object.create(Stage.prototype);
    stage.getConfiguration = () => configuration;
    stage.getSave = () => save;
    return { stage, save, configuration };
};

const gameFunction = (script: string): GameFunction => ({
    id: 'test-function', name: 'Test function', description: '', script, returnType: 'void',
});

test('string list stats preserve, resolve, display, and compare literal and dynamic entries', () => {
    const { stage, save, configuration } = fixture();
    const word = stat('Word', 'text', { default: 'hello' });
    const words = stat('Words', 'textList', { default: ['one', 'two'] });
    const combined = stat('Combined', 'textList', { default: [
        'start', globalStatReference('Word'), globalStatReference('Words'), functionReference('phrase'), functionReference('phrases'),
    ] });
    configuration.globalStats.push(word, words, combined);
    configuration.functions.push(
        { id: 'phrase', name: 'Phrase', description: '', returnType: 'text', script: 'return "three";' },
        { id: 'phrases', name: 'Phrases', description: '', returnType: 'textList', script: 'return ["four", "five"];' },
    );
    const expected = ['start', 'hello', 'one', 'two', 'three', 'four', 'five'];
    assert.deepEqual(cloneStat(combined).default, combined.default);
    assert.deepEqual(normalizeStatShape(combined).default, combined.default);
    assert.deepEqual(normalizeStatValue('alpha, beta , gamma', words), ['alpha', 'beta', 'gamma']);
    assert.deepEqual(stage.readStatValue(undefined, combined), expected);
    assert.deepEqual(stage.resolveTextList(globalStatReference('Words')), ['one', 'two']);
    assert.equal(processLoreText('{{Combined}}', stage), expected.join(', '));
    assert.equal(evaluateCondition({ type: 'globalStat', statId: 'Combined', comparison: 'contains', value: 'three' }, stage.getScheduleContext(save)), true);
    assert.equal(evaluateCondition({ type: 'globalStat', statId: 'Combined', comparison: 'minimumLength', value: 7 }, stage.getScheduleContext(save)), true);
    assert.ok(valuePickerOptions(configuration, 'text').some(option => option.key === globalStatReference('Word')));
    assert.ok(valuePickerOptions(configuration, 'textList').some(option => option.key === globalStatReference('Words')));
    assert.ok(valuePickerOptions(configuration, 'textList').some(option => option.key === functionReference('phrases')));
    const boundWords = stat('BoundWords', 'textList', { default: ['bound'] });
    configuration.actorStats.push(boundWords);
    assert.deepEqual(stage.resolveValue([boundStatReference('actor', 'BoundWords')], 'textList', save, [], { actor: 'a' }), ['bound']);
    configuration.functions.push({ id: 'parameterized', name: 'Parameterized', description: '', returnType: 'textList',
        parameters: [stat('Input', 'text', { default: '' })], script: 'return [arg("Input")];' });
    assert.deepEqual(stage.resolveValue([functionReference('parameterized', { Input: globalStatReference('Word') })], 'textList'), ['hello']);
    save.globalStatValues!.Words = [globalStatReference('Words')];
    assert.throws(() => stage.resolveValue(globalStatReference('Words'), 'textList'), /cyclic/);
});

test('entity availability checks work through lookups, enumeration, parameters, and resolved lists', () => {
    const { stage, save, configuration } = fixture();
    configuration.useEvents = false;
    save.actors.a.schedule = { unavailable: [[{
        type: 'calendar', field: 'timeOfDay', comparison: 'equals', value: 'night',
    }]] };
    save.actors.b.schedule = { unavailable: [] };
    save.currentTimeOfDay = 'morning';
    const fn: GameFunction = {
        ...gameFunction(`return [
            getActor('Same name').isAvailable(),
            actors().map(a => a.isAvailable()),
            getObjects('Party').map(a => a.isAvailable()),
            actors(arg('Who')).isAvailable(),
            getLocation('Town').isAvailable(), locations('place').isVisible(),
            getItem('Sword').isAvailable(), getObjects('Inventory')[0].isAvailable(),
            typeof actors()[0].isVisible, typeof items()[0].isVisible
        ];`),
        parameters: [stat('Who', 'actor', { default: 'a' })],
    };
    assert.deepEqual(stage.testFunction(fn), {
        value: [true, [true, false], [false, true], true, true, true, true, true, 'undefined', 'undefined'],
        errors: [],
    });
    save.currentTimeOfDay = 'night';
    assert.deepEqual(stage.testFunction(gameFunction('return actors().map(a => a.isAvailable());')), {
        value: [false, false], errors: [],
    });
    save.actors.a.schedule = { place: [] };
    save.universalSchedule = { unavailable: [] };
    assert.equal(stage.testFunction(gameFunction('return actors()[0].isAvailable();')).value, false);
});

test('entity availability binds conditions and nested function defaults to the evaluated entity and reads live writes', () => {
    const { stage, save, configuration } = fixture();
    configuration.useEvents = false;
    const ownScore = (contentType: 'actor' | 'location' | 'item'): ConditionCollection[] => [[{
        type: 'contentStat', contentType, targetId: 'variable',
        statId: 'Score', comparison: 'greaterThanOrEqual', value: 5,
    }]];
    save.actors.a.schedule = { unavailable: ownScore('actor') };
    save.atlas.place.availabilityConditions.unavailable = ownScore('location');
    save.inventory[0].availabilityConditions = ownScore('item');
    const itemRule: GameFunction = {
        id: 'item-rule', name: 'Item rule', description: '', returnType: 'boolean',
        parameters: [stat('Who', 'item', { default: variableContentValue('item') })],
        script: "return items(arg('Who')).get('Score') >= 5;",
    };
    configuration.functions = [itemRule];
    save.inventory[0].availabilityConditions.push([{
        type: 'function', reference: functionReference(itemRule.id), comparison: 'equals', value: true,
    }]);
    const fn = gameFunction(`
        const entities = [actors()[0], locations()[0], items()[0]];
        const before = entities.map(e => e.isAvailable());
        entities.forEach(e => e.set('Score', 7));
        return [before, entities.map(e => e.isAvailable()), locations()[0].isVisible()];
    `);
    const before = JSON.stringify(save);
    assert.deepEqual(stage.testFunction(fn), { value: [[true, false, false], [false, true, true], true], errors: [] });
    assert.equal(JSON.stringify(save), before);
    // Require the function branch, rather than the direct stat condition, to grant availability.
    save.inventory[0].availabilityConditions = save.inventory[0].availabilityConditions.slice(1);
    save.inventory[0].statMap.Score = 7;
    const reader: GameFunction = { ...gameFunction("return items()[0].isAvailable();"), returnType: 'boolean' };
    configuration.functions.push(reader);
    assert.deepEqual(stage.testFunction(reader), { value: true, errors: [] });
    assert.equal(stage.resolveValue(functionReference(reader.id), 'boolean'), true);
});

test('location visibility and availability distinguish closed and disabled locations and honor current events', () => {
    const { stage, save, configuration } = fixture();
    save.currentDate = '2026-11-09';
    save.currentTimeOfDay = 'morning';
    save.atlas.place.availabilityConditions = {
        disabled: [],
        unavailable: [[{ type: 'calendar', field: 'timeOfDay', comparison: 'equals', value: 'evening' }]],
    };
    const fn = gameFunction("const place = locations('place'); return [place.isVisible(), place.isAvailable()];");
    assert.deepEqual(stage.testFunction(fn), { value: [true, false], errors: [] });
    save.upcomingEvents = [{
        id: 'visit', name: 'Visit', locationId: 'place', actorIds: [], date: save.currentDate,
        duration: ['morning'], description: '', guidance: '',
    }];
    assert.deepEqual(stage.testFunction(fn), { value: [true, true], errors: [] });
    configuration.useEvents = false;
    assert.deepEqual(stage.testFunction(fn), { value: [true, false], errors: [] });
    configuration.useEvents = true;
    save.currentTimeOfDay = 'afternoon';
    assert.deepEqual(stage.testFunction(fn), { value: [true, false], errors: [] });
    save.currentTimeOfDay = 'evening';
    assert.deepEqual(stage.testFunction(fn), { value: [true, true], errors: [] });
    save.currentTimeOfDay = 'morning';
    save.atlas.place.availabilityConditions.disabled = [[{
        type: 'contentStat', contentType: 'location', targetId: 'variable',
        statId: 'Score', comparison: 'equals', value: 2,
    }]];
    assert.deepEqual(stage.testFunction(fn), { value: [false, false], errors: [] });
    save.atlas.place.availabilityConditions = {
        disabled: [],
        unavailable: [[{ type: 'calendar', field: 'timeOfDay', comparison: 'equals', value: 'morning' }]],
    };
    save.upcomingEvents = [];
    delete save.currentTimeOfDay;
    assert.deepEqual(stage.testFunction(fn), { value: [true, true], errors: [] });
});

test('availability and visibility checks report cycles in conditions and dynamic event locations', () => {
    for (const kind of ['actor', 'location', 'item'] as const) {
        const { stage, save, configuration } = fixture();
        configuration.useEvents = false;
        const fn: GameFunction = {
            ...gameFunction(`return ${kind === 'actor' ? 'actors' : kind === 'location' ? 'locations' : 'items'}()[0].isAvailable();`),
            returnType: 'boolean',
        };
        configuration.functions = [fn];
        const conditions: ConditionCollection[] = [[{
            type: 'function', reference: functionReference(fn.id), comparison: 'equals', value: true,
        }]];
        if (kind === 'actor') save.actors.a.schedule = { unavailable: conditions };
        else if (kind === 'location') save.atlas.place.availabilityConditions.unavailable = conditions;
        else save.inventory[0].availabilityConditions = conditions;
        assert.match(stage.testFunction(fn).errors[0], /cyclic function reference/, kind);
        assert.throws(() => stage.resolveValue(functionReference(fn.id), 'boolean'), /cyclic function reference/, kind);
        if (kind === 'location') {
            fn.script = 'return locations()[0].isVisible();';
            save.atlas.place.availabilityConditions = { disabled: conditions, unavailable: [] };
            assert.match(stage.testFunction(fn).errors[0], /cyclic function reference/);
        }
    }
    const { stage, save, configuration } = fixture();
    const fn: GameFunction = {
        ...gameFunction("return locations()[0].isAvailable() ? 'place' : '';"), returnType: 'location',
    };
    configuration.functions = [fn];
    save.upcomingEvents = [{
        id: 'visit', name: 'Visit', locationId: functionReference(fn.id), actorIds: [],
        date: '2026-11-09', duration: ['morning'], description: '', guidance: '',
    }];
    assert.match(stage.testFunction(fn).errors[0], /cyclic function reference/);
});

test('actor getLocation is available through lookups, enumeration, and resolved lists', () => {
    const { stage, save, configuration } = fixture();
    save.actors.a.schedule = { place: [] };
    save.actors.b.schedule = { place: [] };
    const fn = {
        ...gameFunction(`return [
            getActor('Same name').getLocation().id,
            actors()[1].getLocation().name,
            getObjects('Party')[0].getLocation().get('Score'),
            getItem('Sword').getObjects('Party')[1].getLocation().getField('description'),
            typeof getLocation('Town').getLocation,
            typeof getItem('Sword').getLocation
        ];`),
    };
    assert.deepEqual(stage.testFunction(fn), {
        value: ['place', 'Town', 2, 'Busy', 'undefined', 'undefined'], errors: [],
    });
    const locationFunction: GameFunction = {
        ...gameFunction("return getActor('Same name')?.getLocation()?.id ?? '';"),
        returnType: 'location',
    };
    configuration.functions = [locationFunction];
    assert.equal(stage.resolveValue(functionReference(locationFunction.id), 'location'), 'place');
});

test('actor getLocation evaluates current calendar and stat rules with universal fallback and unavailable precedence', () => {
    const { stage, save } = fixture();
    save.atlas.other = new Location({ id: 'other', name: 'Other' });
    save.currentDate = '2026-11-09';
    save.currentTimeOfDay = 'morning';
    save.actors.a.schedule = { other: [[
        { type: 'calendar', field: 'timeOfDay', comparison: 'equals', value: 'evening' },
        { type: 'globalStat', statId: 'Score', comparison: 'equals', value: 3 },
    ]] };
    save.universalSchedule = { place: [] };
    const fn = gameFunction("return getActor('Same name').getLocation()?.id;");
    assert.deepEqual(stage.testFunction(fn), { value: 'place', errors: [] });
    save.currentTimeOfDay = 'evening';
    assert.equal(stage.testFunction(fn).value, 'place');
    save.globalStatValues!.Score = 3;
    assert.deepEqual(stage.testFunction(fn), { value: 'other', errors: [] });
    save.universalSchedule.unavailable = [];
    assert.deepEqual(stage.testFunction(fn), { value: undefined, errors: [] });
});

test('actor getLocation returns undefined for unassigned, unavailable, missing, and inactive destinations', () => {
    const { stage, save } = fixture();
    const fn = gameFunction("return actors()[0].getLocation();");
    for (const destination of ['', 'available', 'unavailable', 'missing', 'place']) {
        save.actors.a.schedule = destination ? { [destination]: [] } : {};
        save.atlas.place.active = false;
        assert.deepEqual(stage.testFunction(fn), { value: undefined, errors: [] }, destination);
    }
});

test('actor getLocation resolves stat and function destinations with the scheduled actor binding', () => {
    const { stage, save, configuration } = fixture();
    configuration.globalStats.push(stat('Destination', 'location', { default: 'place' }));
    configuration.actorStats.push(stat('Destinations', 'locationList', { default: ['place'] }));
    const destination: GameFunction = {
        ...gameFunction("return arg('Who') === 'a' ? 'place' : '';"),
        id: 'destination', name: 'Destination', returnType: 'location',
        parameters: [stat('Who', 'actor', { default: variableContentValue('actor') })],
    };
    configuration.functions = [destination];
    const fn = gameFunction("return actors().map(a => a.getLocation()?.id ?? '');");
    for (const target of [globalStatReference('Destination'), 'actorStat:Destinations', functionReference(destination.id)]) {
        save.actors.a.schedule = { [target]: [] };
        save.actors.b.schedule = { [target]: [] };
        assert.deepEqual(stage.testFunction(fn), {
            value: target === functionReference(destination.id) ? ['place', ''] : ['place', 'place'],
            errors: [],
        }, target);
    }
});

test('actor getLocation reads live changes and preserves clone isolation and read-only access', () => {
    const { stage, save, configuration } = fixture();
    save.actors.a.schedule = { [globalStatReference('Destination')]: [] };
    configuration.globalStats.push(stat('Destination', 'location', { default: '' }));
    const fn = gameFunction(`
        const actor = actors()[0];
        const before = actor.getLocation();
        set('Destination', 'place');
        actor.getLocation().set('Score', 7);
        actor.getLocation().setField('description', 'Changed');
        return [before, actor.getLocation().get('Score'), actor.getLocation().getField('description')];
    `);
    const before = JSON.stringify(save);
    assert.deepEqual(stage.testFunction(fn), { value: [undefined, 7, 'Changed'], errors: [] });
    assert.equal(JSON.stringify(save), before);
    save.globalStatValues!.Destination = 'place';
    for (const write of ["set('Score', 7)", "setField('description', 'Changed')"]) {
        const reader: GameFunction = {
            ...gameFunction(`actors()[0].getLocation().${write}; return 1;`), returnType: 'number',
        };
        assert.match(stage.testFunction(reader).errors[0], /read-only/);
    }
});

test('actor getLocation reports cycles in schedule destinations and conditions', () => {
    const { stage, save, configuration } = fixture();
    const fn: GameFunction = {
        ...gameFunction("return actors()[0].getLocation()?.id ?? '';"), returnType: 'location',
    };
    configuration.functions = [fn];
    for (const schedule of [
        { [functionReference(fn.id)]: [] },
        { place: [[{ type: 'function' as const, reference: functionReference(fn.id), comparison: 'equals' as const, value: 'place' }]] },
    ]) {
        save.actors.a.schedule = schedule;
        const result = stage.testFunction(fn);
        assert.equal(result.errors.length, 1);
        assert.match(result.errors[0], /cyclic function reference/);
        assert.throws(() => stage.resolveValue(functionReference(fn.id), 'location'), /cyclic function reference/);
    }
});

test('list stat maximum truncates defaults and values while preserving unlimited and zero limits', () => {
    for (const type of ['actorList', 'itemList', 'locationList', 'contentList', 'optionList'] as const) {
        const options = ['a', 'b', 'c'].map(id => ({ id, name: id, description: '' }));
        const list = stat(type, type, { default: ['c', 'a', 'b'], options, max: 2 });
        assert.deepEqual(normalizeStatValue(['a', 'b', 'c'], list), ['a', 'b'], type);
        assert.deepEqual(resolveStatDefault(list), ['c', 'a'], type);
        assert.deepEqual(normalizeStatValue(undefined, list), ['c', 'a'], type);
        assert.deepEqual(normalizeStatValue(['a', 'b'], { ...list, max: 0 }), [], type);
        assert.deepEqual(normalizeStatValue(['a', 'b', 'c'], { ...list, max: undefined }), ['a', 'b', 'c'], type);
        assert.equal(normalizeStatShape(list).max, 2, type);
    }
    const list = stat('choices', 'optionList', {
        options: ['a', 'b', 'c'].map(id => ({ id, name: id, description: '' })), max: 2,
    });
    assert.deepEqual(normalizeStatValue('c, a, b', list), ['c', 'a']);
    assert.deepEqual(resolveStatDefault({ ...list, default: 0 }), ['a', 'b']);
    assert.deepEqual(normalizeStatValue(['a', 'b', 'c'], { ...list, max: 1.8 }), ['a']);
    assert.deepEqual(normalizeStatValue(['a'], { ...list, max: -1 }), []);
});

test('list stats omit missing entries before applying their maximum', () => {
    for (const type of ['textList', 'actorList', 'itemList', 'locationList', 'contentList', 'optionList'] as const) {
        const list = stat(type, type, {
            default: ['a'], max: 2,
            options: ['a', 'b'].map(id => ({ id, name: id, description: '' })),
        });
        const entries = [undefined, null, '', 'a', 'b', 'a'];
        assert.deepEqual(normalizeStatValue(entries, list), ['a', 'b'], type);
        assert.deepEqual(normalizeStatValue(entries, { ...list, max: undefined }), type === 'optionList' ? ['a', 'b'] : ['a', 'b', 'a'], type);
        assert.deepEqual(resolveStatDefault({ ...list, default: ['', 'a', 'b'] }), ['a', 'b'], type);
    }
});

test('list actions omit unset scalar references while preserving the original list', () => {
    for (const [type, scalar] of [
        ['textList', 'text'], ['actorList', 'actor'], ['itemList', 'item'],
        ['locationList', 'location'], ['contentList', 'actor'], ['optionList', 'option'],
    ] as const) {
        const { stage, configuration, save } = fixture();
        const list = stat('List', type, {
            default: ['a'], max: 2,
            options: ['a', 'b'].map(id => ({ id, name: id, description: '' })),
        });
        const field = stat('Field', scalar, { default: '' });
        configuration.globalStats.push(list, field);
        save.globalStatValues!.List = ['a'];
        stage.saveGame = () => {};
        const update = {
            id: 'set', targetType: 'global' as const, targetId: 'any', statId: 'List',
            operation: 'set' as const, value: [globalStatReference('List'), globalStatReference('Field'), 'b'],
        };
        assert.deepEqual(stage.resolveValue(update.value, type), ['a', 'b'], type);
        stage.runButtonActions([update]);
        assert.deepEqual(save.globalStatValues!.List, ['a', 'b'], type);
    }
});

test('list function results and script writes omit missing entries but reject other invalid types', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        { id: 'list', name: 'List', description: '', returnType: 'actorList', script: 'return ["a", undefined, null, "", "b"];' },
        { id: 'bad', name: 'Bad', description: '', returnType: 'actorList', script: 'return ["a", undefined, 3];' },
        gameFunction('set("Party", [...get("Party"), getActor("missing")?.id, null, ""]);'),
    ];
    assert.deepEqual(stage.resolveValue(functionReference('list'), 'actorList'), ['a', 'b']);
    assert.throws(() => stage.resolveValue(functionReference('bad'), 'actorList'), /Expected a actorList function result/);
    stage.saveGame = () => {};
    stage.runButtonActions([{ id: 'run', kind: 'function', functionId: 'test-function' }]);
    assert.deepEqual(save.globalStatValues!.Party, ['b', 'deleted', 'missing', 'a']);
    stage.setGlobalStatValue('Party', [functionReference('list')]);
    assert.deepEqual(save.globalStatValues!.Party, ['a', 'b']);
});

test('option list updates limit final values without truncating remove operands', () => {
    const list = stat('choices', 'optionList', {
        options: ['a', 'b', 'c'].map(id => ({ id, name: id, description: '' })), max: 1,
    });
    const update = { id: 'update', targetType: 'global' as const, targetId: 'any', statId: list.id, operation: 'set' as const, value: ['a', 'b'] };
    assert.deepEqual(applyStatUpdateValue([], update, list), ['a']);
    assert.deepEqual(applyStatUpdateValue(['a'], { ...update, operation: 'adjust', value: ['b', 'c'] }, list), ['a']);
    assert.deepEqual(applyStatUpdateValue(['b'], { ...update, operation: 'remove' }, list), []);
});

test('boolean updates set to Opposite flip the resolved current value', () => {
    const flag = stat('Flag', 'boolean', { default: false });
    const update = { id: 'update', targetType: 'global' as const, targetId: 'any', statId: flag.id, operation: 'set' as const, value: OPPOSITE_BOOLEAN_VALUE };
    assert.equal(applyStatUpdateValue(true, update, flag), false);
    assert.equal(applyStatUpdateValue(false, update, flag), true);
    assert.equal(applyStatUpdateValue(undefined, update, { ...flag, default: true }), false);

    const { stage, save, configuration } = fixture();
    configuration.globalStats.push(flag, stat('Source', 'boolean', { default: true }));
    // Stored values may themselves be references; Opposite flips the resolved value.
    save.globalStatValues!.Flag = globalStatReference('Source');
    stage.saveGame = () => {};
    stage.runButtonActions([update]);
    assert.equal(save.globalStatValues!.Flag, false);
    stage.runButtonActions([update]);
    assert.equal(save.globalStatValues!.Flag, true);
});

test('stage enforces list limits after expanding references and on global and entity writes', () => {
    const { stage, configuration, save } = fixture();
    const party = configuration.globalStats.find(entry => entry.id === 'Party')!;
    party.max = 2;
    configuration.globalStats.push(stat('source', 'actorList', { default: ['a', 'b', 'c'] }));
    save.globalStatValues!.source = ['a', 'b', 'c'];
    assert.deepEqual(stage.readStatValue([globalStatReference('source'), 'last'], party), ['a', 'b']);
    stage.saveGame = () => {};
    stage.setGlobalStatValue('Party', ['a', 'b', 'c']);
    assert.deepEqual(save.globalStatValues!.Party, ['a', 'b']);
    stage.runButtonActions([{ id: 'set', targetType: 'actor', targetId: 'b', statId: 'Party', operation: 'set', value: ['c', 'b', 'a'] }]);
    assert.deepEqual(save.actors.b.statMap.Party, ['c', 'b']);
});

test('function random sequences repeat for resolved arguments and game time', context => {
    const { stage, save, configuration } = fixture();
    context.mock.method(Math, 'random', () => { throw new Error('Must use seeded randomness'); });
    const fn = { ...gameFunction('return JSON.stringify([random(), random(), random()]);'), returnType: 'text' as const };
    const parameters = [stat('Amount', 'number', { default: 3, max: 10 }), stat('Party', 'actorList', { default: ['a', 'b'] })];
    const parameterized = { ...fn, parameters };
    configuration.functions = [parameterized];
    save.currentDate = configuration.startingDate;
    save.currentTimeOfDay = 'morning';
    const run = (args?: Record<string, StatValue>): number[] => JSON.parse(stage.resolveValue(functionReference(parameterized.id, args), 'text') as string);
    const original = run();
    assert.equal(original.length, 3);
    assert.ok(original.every(value => value >= 0 && value < 1));
    assert.equal(new Set(original).size, 3);
    assert.deepEqual(run(), original);
    assert.deepEqual(run({ Party: ['a', 'b'], Amount: 3 }), original);
    save.globalStatValues!.Score = 3;
    assert.deepEqual(run({ Amount: globalStatReference('Score') }), original);
    assert.deepEqual(run({ Amount: 99 }), run({ Amount: 10 }));
    assert.notDeepEqual(run({ Amount: 4 }), original);
    assert.notDeepEqual(run({ Party: ['b', 'a'] }), original);
    save.currentDate = '2026-10-09';
    assert.notDeepEqual(run(), original);
    save.currentDate = configuration.startingDate;
    save.currentTimeOfDay = 'afternoon';
    assert.notDeepEqual(run(), original);
    save.currentTimeOfDay = 'morning';
    save.timestamp = 123456;
    assert.deepEqual(run(), original);
    assert.deepEqual(stage.testFunction(parameterized), { value: JSON.stringify(original), errors: [] });
    delete save.currentDate;
    delete save.currentTimeOfDay;
    assert.deepEqual(run(), original);
    parameterized.id = 'other-function';
    assert.notDeepEqual(run(), original);
});

test('nested calls and action invocations use independent reproducible random sequences', () => {
    const { stage, save, configuration } = fixture();
    const nested: GameFunction = { ...gameFunction('return random();'), id: 'nested', name: 'Nested', returnType: 'number' };
    configuration.functions = [nested];
    const fn = gameFunction('return [random(), call("Nested"), call("Nested"), random()];');
    const first = stage.testFunction(fn);
    assert.deepEqual(first.errors, []);
    const values = first.value as number[];
    assert.equal(values[1], values[2]);
    assert.notEqual(values[0], values[1]);
    assert.deepEqual(stage.testFunction(fn), first);
    assert.deepEqual(stage.testFunction({ ...fn, script: 'return [random(), random()];' }), {
        value: [values[0], values[3]], errors: [],
    });
    configuration.functions.push({ ...fn, script: 'set("Score", random());' });
    stage.saveGame = () => {};
    const actions = [{ id: 'invoke', kind: 'function' as const, functionId: fn.id }];
    stage.runButtonActions(actions);
    assert.equal(save.globalStatValues!.Score, values[0]);
    stage.runButtonActions(actions);
    assert.equal(save.globalStatValues!.Score, values[0]);
});

test('control buttons apply all writes before resolving only the first requested skit', () => {
    {
        const { stage, save, configuration } = fixture();
        save.currentDate = '2026-10-19';
        configuration.globalStats.push(stat('Scene guidance', 'text', { default: '' }));
        configuration.functions = [
            { id: 'write', name: 'Write', description: '', returnType: 'void', script: 'set("Score", 7);' },
            { id: 'guidance', name: 'Guidance', description: '', returnType: 'text', script: 'return "Final score: " + get("Score");' },
        ];
        let saves = 0;
        stage.saveGame = () => { saves++; };
        const actions = [
            { id: 'first', kind: 'skit' as const, locationId: 'place', actorIds: ['b'], guidance: functionReference('guidance') },
            { id: 'invoke', kind: 'function' as const, functionId: 'write' },
            { id: 'second', kind: 'skit' as const, locationId: 'missing', actorIds: ['missing'] },
            { id: 'adjust', kind: 'stat' as const, targetType: 'global' as const, targetId: 'any', statId: 'Score', operation: 'adjust' as const, value: 1 },
        ];
        const control = new Control({ actions });
        const skit = stage.runControlActions(control);
        assert.ok(skit);
        assert.equal(skit.guidance, 'Final score: 8');
        assert.deepEqual(skit.initialActors, ['b']);
        assert.equal(save.timeline.length, 1);
        assert.equal(save.timeline[0].date, '2026-10-19');
        assert.equal(save.timeline[0].skit, skit);
        assert.equal(saves, 1);
    }
});

test('button actions without a skit save once without changing the timeline', () => {
    const { stage, save } = fixture();
    let saves = 0;
    stage.saveGame = () => { saves++; };
    assert.equal(stage.runButtonActions([
        { id: 'adjust', targetType: 'global', targetId: 'any', statId: 'Score', operation: 'adjust', value: 1 },
    ]), null);
    assert.equal(save.globalStatValues!.Score, 3);
    assert.equal(save.timeline.length, 0);
    assert.equal(saves, 1);
});

test('invalid button skits report an error instead of appending or saving a broken scene', () => {
    const { stage, save } = fixture();
    let saves = 0;
    stage.saveGame = () => { saves++; };
    assert.throws(() => stage.runButtonActions([
        { id: 'scene', kind: 'skit', locationId: 'missing', actorIds: [] },
    ]), /Unknown skit action location/);
    assert.equal(save.timeline.length, 0);
    assert.equal(saves, 0);
});

test('content lists resolve literal, scalar and list sources dynamically for every content kind', () => {
    for (const kind of ['actor', 'item', 'location'] as const) {
        const { stage, configuration, save } = fixture();
        const type = `${kind}List` as const;
        configuration.globalStats.push(stat('Content', type), stat('Single', kind));
        save.globalStatValues!.Content = ['first'];
        save.globalStatValues!.Single = 'single';
        configuration.functions = [{ id: 'list', name: 'List', description: '', returnType: type, script: 'return get("Content");' }];
        const list = { kind, values: ['literal', globalStatReference('Single'), functionReference('list'), globalStatReference('Content')] };
        assert.deepEqual(stage.resolveValue(list.values, type), ['literal', 'single', 'first', 'first']);
        save.globalStatValues!.Content = ['updated', 'another'];
        assert.deepEqual(stage.resolveValue(list.values, type), ['literal', 'single', 'updated', 'another', 'updated', 'another']);
        assert.deepEqual(list.values, ['literal', globalStatReference('Single'), functionReference('list'), globalStatReference('Content')]);
    }
});

test('mixed content lists accept sources of every kind, format across collections, and support conditions', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(stat('Mixed', 'contentList'), stat('Favorite', 'item'));
    save.globalStatValues!.Favorite = 'item';
    configuration.functions = [
        { id: 'allies', name: 'Allies', description: '', returnType: 'actorList', script: 'return ["b"];' },
        { id: 'mixed', name: 'Mixed fn', description: '', returnType: 'contentList', script: 'return ["place", "item"];' },
    ];

    // Mixed lists flatten literal ids plus scalar/list references of any content kind.
    const values = ['a', globalStatReference('Favorite'), functionReference('allies'), functionReference('mixed')];
    assert.deepEqual(stage.resolveValue(values, 'contentList'), ['a', 'item', 'b', 'place', 'item']);

    // contentList-typed global stats resolve their own references too.
    save.globalStatValues!.Mixed = [globalStatReference('Favorite'), 'place'];
    assert.deepEqual(stage.resolveValue(globalStatReference('Mixed'), 'contentList'), ['item', 'place']);

    // Single-kind lists still reject cross-kind sources.
    assert.throws(() => stage.resolveValue([functionReference('mixed')], 'actorList'), /returns contentList, not actor/);
    assert.throws(() => stage.resolveValue([globalStatReference('Favorite')], 'actorList'), /has type item, not actor/);

    // Function results must be id arrays, validated like any other list.
    validateFunctionResult(['item'], 'contentList');
    assert.throws(() => validateFunctionResult('item', 'contentList'), /Expected a contentList function result/);

    // Formatting probes every collection and falls back for unknown ids without a kind.
    const lookup = { actors: save.actors, items: save.inventory, locations: save.atlas };
    assert.equal(
        formatReferenceStatText(stat('Display', 'contentList'), ['a', 'item', 'place', 'missing'], lookup, (kind) => `unknown ${kind || 'content'}`),
        'Same name, Sword, Town, unknown content');

    // Conditions compare one element of the mixed list, including via scalar references of any kind.
    const context = stage.getScheduleContext(save);
    assert.equal(evaluateCondition({ type: 'globalStat', statId: 'Mixed', comparison: 'contains', value: 'place' }, context), true);
    assert.equal(evaluateCondition({ type: 'globalStat', statId: 'Mixed', comparison: 'contains', value: globalStatReference('Favorite') }, context), true);
    assert.equal(evaluateCondition({ type: 'globalStat', statId: 'Mixed', comparison: 'contains', value: 'b' }, context), false);

    // getObjects() resolves each mixed id against whichever collection owns it.
    const objects = stage.testFunction({
        id: 'objects', name: 'Objects', description: '', returnType: 'contentList',
        script: 'return getObjects("Mixed").map(entry => entry.kind + ":" + entry.name);',
    }, configuration.functions);
    assert.deepEqual(objects.value, ['item:Sword', 'location:Town']);
    assert.deepEqual(objects.errors, []);
});

test('bound stat sources resolve live variable and moved stats, formulas, and lists', () => {
    const { stage, save, configuration } = fixture();
    for (const [kind, id, entity] of [
        ['actor', 'a', save.actors.a],
        ['item', 'item', save.inventory[0]],
        ['location', 'place', save.atlas.place],
    ] as const) {
        for (const source of ['variable', 'moved'] as const) {
            const variables = source === 'variable' ? { [kind]: id } : { moved: { kind, id } };
            const reference = boundStatReference(kind, 'Score', source);
            entity.statMap.Score = 4;
            assert.equal(stage.resolveValue(reference, 'number', save, [], variables), 4);
            assert.equal(stage.resolveValue(`{{${JSON.stringify(reference)}}} * 2`, 'number', save, [], variables), 8);
            entity.statMap.Score = 6;
            assert.equal(stage.resolveValue(reference, 'number', save, [], variables), 6);
            assert.equal(normalizeStatValue(reference, configuration.globalStats.find(stat => stat.id === 'Score')!), reference);
            assert.deepEqual(stage.resolveValue([boundStatReference(kind, 'Party', source)], 'actorList', save, [], variables), ['b', 'deleted', 'missing', 'a']);
            assert.deepEqual(stage.resolveValue([boundStatReference(kind, 'Places', source)], 'contentList', save, [], variables), ['place']);
            assert.throws(() => stage.resolveValue(reference, 'text', save, [], variables), /has type number, not text/);
            assert.throws(() => stage.resolveValue(reference, 'number'), /No .* is bound/);
            assert.throws(() => stage.resolveValue(boundStatReference(kind, 'missing', source), 'number', save, [], variables), /Unknown bound .* stat reference/);
            entity.statMap.Score = reference;
            assert.throws(() => stage.resolveValue(reference, 'number', save, [], variables), /cyclic bound stat reference/);
            entity.statMap.Score = 2;
        }
    }
    const reference = boundStatReference('actor', 'Score', 'moved');
    assert.throws(() => stage.resolveValue(reference, 'number', save, [], { moved: { kind: 'item', id: 'item' } }), /No actor is bound/);
    assert.throws(() => stage.resolveValue(boundStatReference('actor', 'Score'), 'number', save, [], { actor: 'deleted' }), /Unknown bound stat owner/);
    assert.throws(() => stage.resolveValue(boundStatReference('item', 'Score'), 'number', save, [], { item: 'missing' }), /Unknown bound stat owner/);
});

test('numeric formulas share precedence, parentheses, decimals, dice, and named lookups', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        { id: 'bonus', name: 'Daily Bonus', description: '', returnType: 'number', script: 'return 4;' },
    ];
    assert.equal(stage.resolveValue('2 + Daily Bonus() * (3 - .5)', 'number'), 12);
    assert.equal(stage.resolveValue('= call(" daily bonus ") / 2 + get("Score")', 'number'), 4);
    assert.equal(stage.resolveValue('{{Daily Bonus}} % 3 + 2d1', 'number'), 3);
    assert.equal(stage.resolveValue('-Daily Bonus() + +2', 'number'), -2);
    assert.equal(stage.resolveValue('1e2 / 4', 'number'), 25);
    assert.equal(stage.resolveValue('- 2', 'number'), -2);
    assert.equal(normalizeStatValue('- 2', stat('Unary', 'number')), '- 2');
    assert.doesNotThrow(() => validateValueExpression('1 / (Bonus() - 1)'));
    assert.doesNotThrow(() => validateValueExpression("Bonus(3, 'hard', 1 + 2)"));
    assert.throws(() => validateValueExpression('Bonus(3,)'), /Invalid value formula/);
    assert.throws(() => validateValueExpression('get("Score", 1)'), /single stat name/);
    assert.equal(save.globalStatValues.Score, 2);
    for (const formula of ['Missing()', '2 +', '4 / 0', '1; globalThis.bad = true', '0d6', '101d6', '1d10001', '2 ** 3']) {
        assert.throws(() => stage.resolveValue(formula, 'number'), undefined, formula);
    }
    configuration.functions.push({ ...configuration.functions[0], id: 'duplicate', name: 'daily bonus' });
    assert.throws(() => stage.resolveValue('Daily Bonus()', 'number'), /Ambiguous function name/);
    assert.equal(stage.resolveValue(functionReference('bonus'), 'number'), 4);
});

test('formula syntax validation does not roll dice or evaluate functions', context => {
    const random = context.mock.method(Math, 'random', () => { throw new Error('Must not roll while editing'); });
    assert.doesNotThrow(() => validateValueExpression('1d6 + Bonus()'));
    assert.equal(random.mock.callCount(), 0);
});

test('numeric macros resolve live global Stats and preserve function precedence', () => {
    const { stage, configuration, save } = fixture();
    assert.equal(stage.resolveValue('{{ sCoRe }} * 3', 'number'), 6);
    const context = {
        globalStats: configuration.globalStats, globalStatValues: save.globalStatValues,
        resolveValue: (value: unknown, type: StatType) => stage.resolveValue(value, type),
    };
    const condition = { type: 'globalStat' as const, statId: 'Score', comparison: 'equals' as const, value: '{{Score}}' };
    assert.equal(evaluateCondition(condition, context), true);
    save.globalStatValues.Score = 5;
    assert.equal(stage.resolveValue('{{Score}} + 1', 'number'), 6);
    assert.equal(evaluateCondition(condition, context), true);
    configuration.functions = [
        { id: 'score-function', name: 'Score', description: '', returnType: 'number', script: 'return 9;' },
    ];
    assert.equal(stage.resolveValue('{{Score}}', 'number'), 9);
    assert.equal(stage.resolveValue('get("Score")', 'number'), 5);
    assert.equal(evaluateCondition(condition, context), false);
    assert.equal(condition.value, '{{Score}}');
});

test('numeric Stat macros report missing, ambiguous, wrong-type, and cyclic sources', () => {
    const { stage, configuration, save } = fixture();
    assert.throws(() => stage.resolveValue('{{Missing}}', 'number'), /Unknown stat name/);
    assert.throws(() => stage.resolveValue('{{Party}}', 'number'), /has type actorList, not number/);
    configuration.globalStats.push(stat('other-score', 'number', { name: ' score ' }));
    assert.throws(() => stage.resolveValue('{{Score}}', 'number'), /Ambiguous stat name/);
    configuration.globalStats.pop();
    save.globalStatValues.Score = '{{Score}} + 1';
    assert.throws(() => stage.resolveValue('{{Score}}', 'number'), /cyclic global stat reference/);
});

test('picker reference macros preserve source ids and typed function arguments', () => {
    const { stage, configuration, save } = fixture();
    const macro = (reference: string) => `{{${JSON.stringify(reference)}}}`;
    configuration.functions = [{
        id: 'bonus', name: 'Score', description: '', returnType: 'number',
        script: 'return arg("Amount") + arg("Label").length;',
        parameters: [stat('amount', 'number', { name: 'Amount', default: 0 }), stat('label', 'text', { name: 'Label', default: '' })],
    }];
    const source = functionReference('bonus', { amount: globalStatReference('Score'), label: '}} "quoted"' });
    const formula = `${macro(globalStatReference('Score'))} + ${macro(source)} * 2`;
    validateValueExpression(formula);
    assert.equal(stage.resolveValue(formula, 'number'), 2 + (2 + '}} "quoted"'.length) * 2);
    save.globalStatValues.Score = 4;
    assert.equal(stage.resolveValue(macro(source), 'number'), 4 + '}} "quoted"'.length);
    configuration.functions[0].name = 'Renamed';
    assert.equal(stage.resolveValue(macro(source), 'number'), 4 + '}} "quoted"'.length);
    assert.throws(() => stage.resolveValue(macro(globalStatReference('missing')), 'number'), /Unknown global stat/);
    assert.throws(() => validateValueExpression('{{"globalStat:Score"}'), /expected "}}"/);
});

test('formula defaults and value rules survive normalization and evaluate at use time', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        { id: 'bonus', name: 'Bonus', description: '', returnType: 'number', script: 'return get("Score") + 1;' },
    ];
    const formulaStat = stat('Formula', 'number', { default: 'Bonus() * 2', max: 10 });
    assert.equal(normalizeStatShape(formulaStat).default, 'Bonus() * 2');
    assert.equal(normalizeStatValue(undefined, formulaStat), 'Bonus() * 2');
    assert.equal(normalizeStatValue('Bonus() * 2', formulaStat), 'Bonus() * 2');
    assert.equal(stage.readStatValue(undefined, formulaStat), 6);
    const context = { resolveValue: (value: unknown, type: StatType) => stage.resolveValue(value, type) };
    assert.deepEqual(buildInitialGlobalStatValues([formulaStat], {}, context), { Formula: 6 });
    formulaStat.defaultValueRules = [{ id: 'default', value: 'Bonus() + 2', conditions: [] }];
    assert.deepEqual(buildInitialGlobalStatValues([formulaStat], {}, context), { Formula: 5 });
    assert.equal(resolveInitialActorStatValue(formulaStat, undefined, context), 6);
    assert.equal(resolveInitialActorStatValue(formulaStat, {
        value: 'Bonus() * 2', modifiers: [{ id: 'modifier', amount: 'Bonus() - 1', conditions: [] }],
    }, context), 8);
    save.globalStatValues.Score = 8;
    assert.equal(stage.readStatValue(undefined, formulaStat), 10);
    assert.equal(formulaStat.default, 'Bonus() * 2');
    stage.saveGame = () => {};
    stage.setGlobalStatValue('Score', 'Bonus() / 3');
    assert.equal(save.globalStatValues.Score, 3);
});

test('formula rules and conditions resolve the same named sources read-only', () => {
    const { stage, configuration, save } = fixture();
    stage.saveGame = () => {};
    configuration.functions = [
        { id: 'bonus', name: 'Bonus', description: '', returnType: 'number', script: 'set("Score", 9); return 3;' },
    ];
    const control = new Control({ actions: [{
        id: 'adjust', targetType: 'global', targetId: 'any', statId: 'Score', operation: 'adjust', value: 'Bonus() * 2',
    }] });
    assert.throws(() => stage.runControlActions(control), /read-only/);
    assert.equal(save.globalStatValues.Score, 2);
    configuration.functions[0].script = 'return 3;';
    stage.runControlActions(control);
    assert.equal(save.globalStatValues.Score, 8);
    assert.equal(evaluateCondition({
        type: 'globalStat', statId: 'Score', comparison: 'equals', value: 'Bonus() + 5',
    }, { globalStats: configuration.globalStats, globalStatValues: save.globalStatValues,
        resolveValue: (value, type) => stage.resolveValue(value, type) }), true);
});

test('text inputs support named functions and interpolation without changing unrelated placeholders', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [
        { id: 'greeting', name: 'Greeting', description: '', returnType: 'text', script: 'return "Hello";' },
    ];
    assert.equal(stage.resolveValue(' greeting() ', 'text'), 'Hello');
    assert.equal(stage.resolveValue('{{Greeting}}, {{user}}!', 'text'), 'Hello, {{user}}!');
    assert.throws(() => stage.resolveValue('Missing()', 'text'), /Unknown function name/);
});

test('formula lookups enforce return types and report cyclic global stat formulas', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        { id: 'text', name: 'Text', description: '', returnType: 'text', script: 'return "4";' },
    ];
    assert.throws(() => stage.resolveValue('Text() + 1', 'number'), /returns text, not number/);
    save.globalStatValues.Score = 'get("Score") + 1';
    assert.throws(() => stage.resolveValue('get("Score")', 'number'), /cyclic global stat reference/);
    assert.throws(() => evaluateValueExpression('('.repeat(101) + '1' + ')'.repeat(101), { call: () => 1, get: () => 1 }), /deeply nested/);
});

test('global content lists resolve IDs in order, skip missing/inactive entries, and preserve get()', () => {
    const { stage } = fixture();
    const result = stage.testFunction(gameFunction(`
        return {
            ids: get('Party'),
            party: getObjects(' party ').map(a => [a.id, a.name, a.kind, a.getField('role')]),
            items: getObjects('Inventory').map(i => [i.id, i.getField('description')]),
            places: getObjects('Places').map(l => [l.id, l.getField('description')]),
            empty: getObjects('Empty')
        };
    `));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.value, {
        ids: ['b', 'deleted', 'missing', 'a'],
        party: [['b', 'Same name', 'actor', 'Friend'], ['a', 'Same name', 'actor', 'Leader']],
        items: [['item', 'Sharp']], places: [['place', 'Busy']], empty: [],
    });
});

test('option lists return selected option copies with canonical IDs and properties', () => {
    const { stage, configuration } = fixture();
    const result = stage.testFunction(gameFunction(`
        const options = getObjects('Choices');
        const original = options.map(o => ({...o}));
        options[0].description = 'Changed';
        return [get('Choices'), original, getObjects('Choices')[0].description];
    `));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.value, [
        ['second-2', 'first'],
        [
            { id: 'second-2', name: 'Second', description: 'Second description' },
            { id: 'first', name: 'First', description: 'First description' },
        ],
        'Second description',
    ]);
    assert.equal(configuration.globalStats[3].options?.[1].description, 'Second description');
});

test('global functions resolve each entity kind through named and nested accessors', () => {
    const { stage } = fixture();
    const result = stage.testFunction(gameFunction(`
            return [
                getActor('Same name').getObjects('Party').map(a => a.id),
                getItem('Sword').getObjects('Inventory')[0].getObjects('Places')[0].name,
                getLocation('Town').getObjects('Choices').map(o => o.description),
                getActor('Same name').getObjects('Inventory')[0].id,
                getItem('Sword').getObjects('Party')[0].id,
                getLocation('Town').getObjects('Inventory')[0].id,
                actors()[0].getObjects('Party')[0].id,
                items()[0].getObjects('Party')[0].id,
                locations()[0].getObjects('Party')[0].id
            ];
    `));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.value, [
        ['b', 'a'], 'Town', ['Second description', 'First description'],
        'item', 'b', 'item', 'b', 'b', 'b',
    ]);
});

test('entity enumeration helpers resolve scalar and array IDs while preserving their return shapes', () => {
    const { stage, save } = fixture();
    save.inventory.push(new Item({ id: 'inactive-item', name: 'Inactive', active: false }));
    save.atlas['inactive-place'] = new Location({ id: 'inactive-place', name: 'Inactive', active: false });
    const result = stage.testFunction(gameFunction(`
        return [
            actors().map(a => a.id), items().map(i => i.id), locations().map(l => l.id),
            actors('b').getField('role'), items('item').getField('description'),
            locations('place').name,
            actors(['b']).map(a => a.id), items(['item']).map(i => i.id),
            locations(['place']).map(l => l.id),
            actors(['b', 'deleted', 'missing', 'a', 'b']).map(a => a.id),
            items(['inactive-item', 'place', 'item']).map(i => i.id),
            locations(['inactive-place', 'item', 'place']).map(l => l.id),
            actors([]), actors('deleted'), items('missing'), locations('inactive-place')
        ];
    `));
    assert.deepEqual(result, { value: [
        ['a', 'b'], ['item'], ['place'],
        'Friend', 'Sharp', 'Town',
        ['b'], ['item'], ['place'],
        ['b', 'a', 'b'], ['item'], ['place'],
        [], undefined, undefined, undefined,
    ], errors: [] });
});

test('ID lookups resolve nested function parameters and retain runtime write protections', () => {
    const { stage, save, configuration } = fixture();
    const nested: GameFunction = {
        id: 'passenger', name: 'Add Passenger', description: '', returnType: 'void',
        parameters: [parameter('New Passenger', 'actor', '')],
        script: "actors(arg('New Passenger')).set('Score', 7);",
    };
    const outer = gameFunction("call('Add Passenger', { 'New Passenger': actors('b') });");
    configuration.functions = [nested, outer];
    assert.deepEqual(stage.testFunction(outer), { value: undefined, errors: [] });
    assert.equal(save.actors.b.statMap.Score, 2);
    stage.saveGame = () => {};
    stage.runControlActions(new Control({ actions: [{ id: 'invoke', kind: 'function', functionId: outer.id }] }));
    assert.equal(save.actors.b.statMap.Score, 7);
    for (const expression of ['actors("b")', 'items(["item"])[0]', 'locations("place")']) {
        const result = stage.testFunction(typedFunction('reader', 'number', `${expression}.set('Score', 9); return 1;`));
        assert.match(result.errors[0], /read-only/);
    }
});

test('ID lookups report invalid arguments rather than treating them as enumeration', () => {
    const { stage } = fixture();
    for (const helper of ['actors', 'items', 'locations']) {
        for (const input of ['undefined', 'null', '42', "['a', 1]"]) {
            const result = stage.testFunction(gameFunction(`return ${helper}(${input});`));
            assert.match(result.errors[0], /requires a string ID or an array of string IDs/);
        }
    }
});

test('resolved content writes use normalization and tests do not mutate the real save', () => {
    const { stage, save } = fixture();
    const result = stage.testFunction(gameFunction(`
        const actor = getObjects('Party')[0];
        actor.set('Score', 100);
        actor.setField('role', 'Trusted');
        set('Party', ['a']);
        actor.set('Party', ['a']);
        return [actor.get('Score'), actor.getField('role'), getObjects('Party')[0].id,
            actor.getObjects('Party')[0].id];
    `));
    assert.deepEqual(result, { value: [10, 'Trusted', 'a', 'a'], errors: [] });
    assert.equal(save.actors.b.statMap.Score, 2);
    assert.equal(save.actors.b.role, 'Friend');
    assert.deepEqual(save.globalStatValues?.Party, ['b', 'deleted', 'missing', 'a']);
});

test('nested function calls receive the object resolver', () => {
    const { stage, configuration } = fixture();
    configuration.functions.push({
        id: 'nested', name: 'Nested', description: '',
        script: 'return getObjects("Inventory")[0].getField("description");', returnType: 'void',
    });
    assert.deepEqual(stage.testFunction(gameFunction('return call(" nested ");')), {
        value: 'Sharp', errors: [],
    });
});

test('unknown and non-list stats report explicit errors through global and entity accessors', () => {
    const { stage } = fixture();
    for (const scope of ['', 'getActor("Same name").']) {
        for (const name of ['Unknown', 'Score']) {
            const result = stage.testFunction(gameFunction(`return ${scope}getObjects('${name}');`));
            assert.equal(result.value, undefined);
            assert.equal(result.errors.length, 1);
            assert.match(result.errors[0], /requires an option list or content list stat/);
        }
    }
});

test('function cloning and portable JSON keep definitions separate from stats', () => {
    const { configuration } = fixture();
    const fn = { ...gameFunction('return 42;'), description: 'Answer' };
    configuration.functions.push(fn);
    const cloned = { ...fn, parameters: [] };
    const portable = buildPortableGameConfiguration(configuration);
    assert.deepEqual(portable.functions, [cloned]);
    assert.notEqual(portable.functions?.[0], fn);
    assert.deepEqual(JSON.parse(JSON.stringify(portable)).functions, [cloned]);
    assert.equal(portable.globalStats.some(stat => stat.id === fn.id), false);
    assert.deepEqual(Object.keys(cloneGameFunction(fn)), ['id', 'name', 'description', 'script', 'returnType', 'parameters']);
});

test('function actions clone with only a function reference and survive rules and controls', () => {
    const invocation = { id: 'invoke', kind: 'function', functionId: 'test-function' } as const;
    assert.deepEqual(cloneGameAction({ ...invocation, statId: 'unused', targetType: 'actor' }), invocation);
    const rules = cloneStatUpdateRules([{ id: 'rule', conditions: [], updates: [invocation] }]);
    assert.deepEqual(rules[0].updates, [invocation]);
    assert.deepEqual(new Control(JSON.parse(JSON.stringify({ actions: [invocation] }))).actions, [invocation]);
});

test('button actions execute global functions once, retain stat writes, and save', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [gameFunction('set("Score", get("Score") + 1); getActor("Same name").set("Score", 9);')];
    let saves = 0;
    stage.saveGame = () => { saves++; };
    stage.runControlActions(new Control({ actions: [
        { id: 'invoke', kind: 'function', functionId: 'test-function' },
        { id: 'write', kind: 'stat', targetType: 'global', targetId: 'any', statId: 'Score', operation: 'adjust', value: 2 },
    ] }));
    assert.equal(save.globalStatValues?.Score, 5);
    assert.equal(save.actors.a.statMap.Score, 9);
    assert.equal(saves, 1);
});

test('unsaved functions can call other drafts without mutating configuration or state', () => {
    const { stage, configuration, save } = fixture();
    const fn = gameFunction('return call("Draft");');
    const draft = { ...gameFunction('set("Score", 9); return get("Score");'), id: 'draft', name: 'Draft' };
    assert.deepEqual(stage.testFunction(fn, [fn, draft]), { value: 9, errors: [] });
    assert.deepEqual(configuration.functions, []);
    assert.equal(save.globalStatValues?.Score, 2);
});

test('syntax, runtime, unknown function, and recursive calls report errors', () => {
    const { stage } = fixture();
    for (const script of ['return (;', 'throw new Error("Broken");', 'call("Missing");', 'call("Test function");']) {
        const result = stage.testFunction(gameFunction(script));
        assert.equal(result.errors.length, 1);
    }
    assert.match(stage.testFunction(gameFunction('call("Missing");')).errors[0], /Unknown function/);
    assert.match(stage.testFunction(gameFunction('call("Test function");')).errors[0], /Maximum function invocation depth/);
    assert.deepEqual(stage.testFunction(gameFunction('return typeof target;')), { value: 'undefined', errors: [] });
});

const parameter = (id: string, type: StatType, defaultValue: StatValue, extra: Partial<Stat> = {}): Stat => cloneStat({
    id, name: id, type, guidance: '', default: defaultValue,
    llmSees: { value: false, conditions: [] }, llmMaintained: { value: false, conditions: [] }, ...extra,
});

const scaledFunction = (): GameFunction => ({
    id: 'scaled', name: 'Scaled', description: '', returnType: 'number',
    script: "return arg('Amount') * (arg('Double') ? 2 : 1);",
    parameters: [parameter('amount', 'number', 1), parameter('double', 'boolean', false)],
});

test('schedule function parameters bind Variable to each actor for own and universal rules', () => {
    const { stage, save, configuration } = fixture();
    const variable = variableContentValue('actor');
    const fn: GameFunction = {
        id: 'scheduled-actor', name: 'Scheduled actor', description: '', returnType: 'actor',
        script: "return arg('Who');",
        parameters: [parameter('Who', 'actor', '')],
    };
    configuration.functions = [fn];
    const reference = functionReference(fn.id, { Who: variable });
    const conditions = [[{ type: 'function' as const, reference, comparison: 'equals' as const, value: 'b' }]];
    for (const universal of [false, true]) {
        save.universalSchedule = universal ? { place: conditions } : {};
        for (const actor of [save.actors.a, save.actors.b]) {
            actor.schedule = universal ? {} : { place: conditions };
        }
        const context = stage.getScheduleContext(save);
        assert.equal(resolveActorSchedule(save.actors.a, context), 'available');
        assert.equal(resolveActorSchedule(save.actors.b, context), 'place');
        assert.equal(resolveActorSchedule(save.actors.a, context), 'available');
    }
    assert.equal(stage.resolveValue(functionReference(fn.id, { Who: 'a' }), 'actor'), 'a');
    assert.throws(() => stage.resolveValue(reference, 'actor'), /No actor is bound for Variable/);
});

test('schedule destinations pass Variable through nested functions, defaults, and actor lists', () => {
    const { stage, save, configuration } = fixture();
    const variable = variableContentValue('actor');
    const identity: GameFunction = {
        id: 'identity', name: 'Identity', description: '', returnType: 'actor',
        script: "return arg('Who');",
        parameters: [parameter('Who', 'actor', variable)],
    };
    const destination: GameFunction = {
        id: 'destination', name: 'Destination', description: '', returnType: 'location',
        script: "return arg('Who') === 'b' && arg('Group').includes('b') && arg('Mixed').includes('item') ? 'place' : '';",
        parameters: [
            parameter('Who', 'actor', ''),
            parameter('Group', 'actorList', []),
            parameter('Mixed', 'contentList', []),
        ],
    };
    configuration.functions = [identity, destination];
    const reference = functionReference(destination.id, {
        Who: functionReference(identity.id),
        Group: ['a', variable],
        Mixed: [variable, 'item'],
    });
    save.universalSchedule = { [reference]: [] };
    const context = stage.getScheduleContext(save);
    assert.equal(resolveActorSchedule(save.actors.a, context), 'available');
    assert.equal(resolveActorSchedule(save.actors.b, context), 'place');
    assert.equal(functionReferenceArguments(reference)?.Who, functionReference(identity.id));
});

test('arg-bearing references carry arguments, expose base ids, and resolve with default fallbacks', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [scaledFunction()];
    const reference = functionReference('scaled', { amount: 5, double: true });
    assert.equal(functionReferenceId(reference), 'scaled');
    assert.deepEqual(functionReferenceArguments(reference), { amount: 5, double: true });
    assert.equal(functionReference('scaled'), 'function:scaled');
    assert.equal(functionReferenceArguments(functionReference('scaled')), undefined);
    assert.equal(stage.resolveValue(reference, 'number'), 10);
    assert.equal(stage.resolveValue(functionReference('scaled'), 'number'), 1);
    assert.equal(stage.resolveValue(functionReference('scaled', { amount: 3 }), 'number'), 3);
    assert.equal(stage.resolveValue(functionReference('scaled', { amount: globalStatReference('Score') }), 'number'), 2);
});

test('parameter defaults resolve references through the stat pipeline only when arguments are omitted', () => {
    const { stage, configuration } = fixture();
    const fn = scaledFunction();
    fn.parameters![0] = parameter('amount', 'number', globalStatReference('Score'));
    configuration.functions = [fn];
    assert.equal(stage.resolveValue(functionReference('scaled'), 'number'), 2);
    assert.equal(stage.resolveValue(functionReference('scaled', { amount: 7 }), 'number'), 7);
});

test('formulas and text calls pass positional literal arguments and leave non-calls untouched', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [scaledFunction(), {
        id: 'greet', name: 'Greet', description: '', returnType: 'text',
        script: "return 'Hello, ' + arg('Who') + (arg('Loud') ? '!' : '.');",
        parameters: [parameter('who', 'text', 'friend'), parameter('loud', 'boolean', false)],
    }];
    assert.equal(stage.resolveValue('Scaled(3) + 1', 'number'), 4);
    assert.equal(stage.resolveValue('call("Scaled", 4, 1) * 2', 'number'), 8);
    assert.equal(stage.resolveValue('Scaled(Scaled(2))', 'number'), 2);
    assert.throws(() => stage.resolveValue('Scaled(1, 2, 3)', 'number'), /takes 2 arguments, received 3/);
    assert.equal(stage.resolveValue("Greet('Bob', true)", 'text'), 'Hello, Bob!');
    assert.equal(stage.resolveValue('Greet()', 'text'), 'Hello, friend.');
    assert.equal(stage.resolveValue('{{Greet}}', 'text'), 'Hello, friend.');
    assert.deepEqual(parseFunctionCallText("Greet('a \\'quote\\'', -2.5, false)"), { name: 'Greet', args: ["a 'quote'", -2.5, false] });
    assert.equal(parseFunctionCallText('Hello (world)'), undefined);
    assert.equal(parseFunctionCallText('Greet(unquoted)'), undefined);
    assert.deepEqual(parseFunctionCallText('Greet(content:id)', { tagArguments: true }),
        { name: 'Greet', args: [{ tag: 'content:id' }] });
    assert.deepEqual(parseFunctionCallText("Greet('x', content:Stat Name, 2)", { tagArguments: true }),
        { name: 'Greet', args: ['x', { tag: 'content:Stat Name' }, 2] });
    assert.deepEqual(parseFunctionCallText('Greet(Nested("a,b"), true)', { tagArguments: true }),
        { name: 'Greet', args: [{ tag: 'Nested("a,b")' }, true] });
    assert.equal(parseFunctionCallText('Greet(broken "quote)', { tagArguments: true }), undefined);
    assert.equal(parseFunctionCallText('Greet(content:id, )', { tagArguments: true }), undefined);
    assert.equal(stage.resolveValue('Hello (world)', 'text'), 'Hello (world)');
});

test('scripts pass named arguments through call and report unknown parameters', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [scaledFunction()];
    const outer = (script: string): GameFunction => ({ ...gameFunction(script), returnType: 'number' });
    assert.deepEqual(stage.testFunction(outer("return call('Scaled', { Amount: 6, Double: true });")), { value: 12, errors: [] });
    assert.deepEqual(stage.testFunction(outer("return call('Scaled');")), { value: 1, errors: [] });
    assert.match(stage.testFunction(outer("return call('Scaled', { Missing: 1 });")).errors[0], /no parameter named Missing/);
    assert.match(stage.testFunction(gameFunction("arg('Nope');")).errors[0], /Unknown function parameter/);
});

test('entity accessors passed as call arguments stand in for their ids', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [{
        id: 'passenger', name: 'Add Passenger', description: '', returnType: 'text',
        script: "return JSON.stringify([arg('New Passenger'), arg('Group')]);",
        parameters: [parameter('New Passenger', 'actor', ''), parameter('Group', 'actorList', [])],
    }];
    const outer = gameFunction(
        "const chosen = actors().find(a => a.id === 'b');" +
        "return call('Add Passenger', { 'New Passenger': chosen, Group: [chosen, 'a'] });",
    );
    const result = stage.testFunction({ ...outer, returnType: 'text' });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(JSON.parse(result.value as string), ['b', ['b', 'a']]);
});

test('function actions preserve stored arguments through cloning and apply them when run', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [{
        id: 'adjust', name: 'Adjust', description: '', returnType: 'void',
        script: "set('Score', get('Score') + arg('Amount'));",
        parameters: [parameter('amount', 'number', 1)],
    }];
    const invocation = { id: 'invoke', kind: 'function', functionId: 'adjust', args: { amount: 3 } } as const;
    assert.deepEqual(cloneGameAction({ ...invocation, junk: true, args: { amount: 3, bad: {} } }), invocation);
    stage.saveGame = () => {};
    stage.runControlActions(new Control({ actions: [invocation] }));
    assert.equal(save.globalStatValues?.Score, 5);
    stage.runControlActions(new Control({ actions: [{ id: 'invoke', kind: 'function', functionId: 'adjust' }] }));
    assert.equal(save.globalStatValues?.Score, 6);
});

test('picker options label parameterful functions with their signature', () => {
    const fn = scaledFunction();
    assert.equal(functionSignature(fn), 'Scaled(amount, double)');
    assert.equal(functionPickerOptions([fn], 'number')[0].label, 'Scaled(amount, double)');
    assert.deepEqual(cloneGameFunction(fn).parameters, fn.parameters);
    assert.notEqual(cloneGameFunction(fn).parameters?.[0], fn.parameters?.[0]);
});

test('recurring rules invoke a global function once for each matching time period', () => {
    const { stage, save, configuration } = fixture();
    save.currentDate = '2026-10-15';
    save.currentTimeOfDay = 'night';
    configuration.functions = [gameFunction('set("Score", get("Score") + 1);')];
    configuration.statUpdateRules = [{
        id: 'rule',
        conditions: [[{ type: 'calendar', field: 'timeOfDay', comparison: 'equals', value: 'evening' }]],
        updates: [{ id: 'invoke', kind: 'function', functionId: 'test-function' }],
    }];
    stage['applyStatUpdateRules'](save, '2026-10-15', 'morning');
    assert.equal(save.globalStatValues?.Score, 3);
});

const skitAction = (extra: Partial<StartSkitAction> = {}): StartSkitAction => ({
    id: 'skit-action', kind: 'skit', locationId: 'place', actorIds: ['b'], ...extra,
});

const newGameFixture = () => {
    const { stage, configuration } = fixture();
    Object.assign(stage, {
        primaryUser: { anonymizedId: 'player' },
        saveData: { saves: Array(10).fill(undefined), configuration, lastSaveSlot: 0 },
        generationPromises: {},
    });
    // Keep new-game initialization real while excluding remote generation and persistence.
    stage.getSave = () => stage.saveData.saves[stage.saveData.lastSaveSlot]!;
    stage.loadActors = () => {};
    stage['identifyActorsNeedingLoreUpdate'] = async () => [];
    stage['runLoreUpdatesWithConcurrency'] = async () => {};
    stage.saveGame = () => {};
    stage.generateText = async () => { throw new Error('Unexpected opening-scene generation'); };
    return { stage, configuration };
};

const playerData = { name: 'Player', personality: '', data: { globalStatValues: { Score: 4 } } };

test('new games with populated content have no automatic opening skit', async () => {
    const { stage } = newGameFixture();
    await stage.startNewGame(playerData);
    assert.deepEqual(stage.getSave().timeline, []);
    assert.equal(stage.getCurrentSkit(), null);
    assert.equal(stage.getSave().globalStatValues?.Score, 4);
    assert.equal(stage.generationPromises.newGame, undefined);
});

test('startup rules use initialized player choices, run all writes, and resolve only the first skit last', async () => {
    const { stage, configuration } = newGameFixture();
    configuration.functions = [
        gameFunction('set("Score", get("Score") + 1);'),
        { ...gameFunction('return "Score: " + get("Score");'), id: 'guidance', returnType: 'text' },
    ];
    configuration.statUpdateRules = [
        {
            id: 'opening', trigger: 'startup',
            conditions: [[{ type: 'globalStat', statId: 'Score', comparison: 'equals', value: 4 }]],
            updates: [
                skitAction({ guidance: functionReference('guidance') }),
                { id: 'invoke', kind: 'function', functionId: 'test-function' },
            ],
        },
        {
            id: 'second', trigger: 'startup', conditions: [],
            updates: [
                skitAction({ locationId: 'missing' }),
                { id: 'write', targetType: 'global', targetId: 'any', statId: 'Score', operation: 'adjust', value: 2 },
            ],
        },
        {
            id: 'unmatched', trigger: 'startup',
            conditions: [[{ type: 'globalStat', statId: 'Score', comparison: 'equals', value: 0 }]],
            updates: [skitAction({ locationId: 'missing' })],
        },
        {
            id: 'recurring', conditions: [],
            updates: [{ id: 'write', targetType: 'global', targetId: 'any', statId: 'Score', operation: 'adjust', value: 1 }],
        },
    ];
    await stage.startNewGame(playerData);
    const save = stage.getSave();
    assert.equal(save.globalStatValues?.Score, 7);
    assert.equal(save.timeline.length, 1);
    assert.equal(save.timeline[0].date, configuration.startingDate);
    assert.equal(stage.getCurrentSkit()?.guidance, 'Score: 7');
    assert.deepEqual(stage.getCurrentSkit()?.initialActors, ['b']);
    assert.equal(stage.getCurrentSkit()?.initialLocationId, 'place');

    save.currentTimeOfDay = 'afternoon';
    assert.equal(stage['applyStatUpdateRules'](save, save.currentDate!, 'morning'), null);
    assert.equal(save.globalStatValues?.Score, 8);
    assert.equal(save.timeline.length, 1);
});

test('startup changes without a skit leave the map available and do not rerun on load', async () => {
    const { stage, configuration } = newGameFixture();
    configuration.statUpdateRules = [{
        id: 'initialize', trigger: 'startup', conditions: [],
        updates: [{ id: 'write', targetType: 'global', targetId: 'any', statId: 'Score', operation: 'adjust', value: 2 }],
    }];
    await stage.startNewGame(playerData);
    assert.equal(stage.getSave().globalStatValues?.Score, 6);
    assert.equal(stage.getCurrentSkit(), null);
    stage.loadSave(stage.saveData.lastSaveSlot);
    assert.equal(stage.getSave().globalStatValues?.Score, 6);
    assert.equal(stage.getCurrentSkit(), null);
});

test('startup-only skits whose conditions fail do not create an opening scene', async () => {
    const { stage, configuration } = newGameFixture();
    configuration.statUpdateRules = [{
        id: 'unmatched', trigger: 'startup',
        conditions: [[{ type: 'globalStat', statId: 'Score', comparison: 'equals', value: 0 }]],
        updates: [skitAction({ locationId: 'missing' })],
    }];
    await stage.startNewGame(playerData);
    assert.equal(stage.getCurrentSkit(), null);
    assert.equal(stage.getSave().globalStatValues?.Score, 4);
});

test('rule cloning and JSON/storage export retain startup triggers and default legacy rules to recurring', () => {
    const { stage, configuration } = newGameFixture();
    configuration.statUpdateRules = [
        { id: 'startup', trigger: 'startup', conditions: [], updates: [skitAction()] },
        { id: 'legacy', conditions: [], updates: [] },
    ];
    const portable = JSON.parse(JSON.stringify(buildPortableGameConfiguration(configuration)));
    assert.equal(portable.statUpdateRules[0].trigger, 'startup');
    assert.equal(portable.statUpdateRules[1].trigger, 'timePeriod');
    assert.deepEqual(portable.statUpdateRules[0].updates, [skitAction()]);
    assert.deepEqual(stage['buildPortableConfiguration']().statUpdateRules, portable.statUpdateRules);
    const cloned = cloneStatUpdateRules(portable.statUpdateRules);
    assert.deepEqual(cloned, portable.statUpdateRules);
    assert.notEqual(cloned[0].updates, configuration.statUpdateRules[0].updates);
});

test('skit actions survive configuration cloning without sharing participant lists or stat references', () => {
    const action = skitAction({ guidance: { targetType: 'actor', targetId: 'b', statId: 'Directions' } });
    const cloned = cloneStatUpdateRules([{ id: 'rule', conditions: [], updates: [action] }]);
    assert.deepEqual(cloned[0].updates[0], action);
    const copy = cloned[0].updates[0] as StartSkitAction;
    assert.notEqual(copy.actorIds, action.actorIds);
    assert.notEqual(copy.guidance, action.guidance);
    assert.equal(copy.guidance && typeof copy.guidance === 'object' && !Array.isArray(copy.guidance) && copy.guidance.targetId, 'b');
});

test('skit actions resolve literal, typed function, and stat inputs when encountered', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [
        typedFunction('destination', 'location', 'return "place";'),
        typedFunction('cast', 'actorList', 'return ["b", "a", "b"];'),
        typedFunction('directions', 'text', 'return "Meet at dusk";'),
    ];
    const actions = [
        skitAction(),
        skitAction({ locationId: functionReference('destination'), actorIds: functionReference('cast'), guidance: functionReference('directions') }),
    ];
    for (const targetType of ['global', 'actor', 'location', 'item'] as const) {
        const definitions = [
            stat('Destination', 'location', { default: functionReference('destination') }),
            stat('Cast', 'actorList', { default: functionReference('cast') }),
            stat('Directions', 'text', { default: functionReference('directions') }),
        ];
        configuration[`${targetType === 'global' ? 'global' : targetType}Stats`].push(...definitions);
        const targetId = targetType === 'actor' ? 'b' : targetType === 'location' ? 'place' : targetType === 'item' ? 'item' : '';
        actions.push(skitAction({
            locationId: { targetType, targetId, statId: 'Destination' },
            actorIds: { targetType, targetId, statId: 'Cast' },
            guidance: { targetType, targetId, statId: 'Directions' },
        }));
    }
    for (const action of actions) {
        const skit = stage['createStatUpdateSkit'](save, action);
        assert.equal(skit.initialLocationId, 'place');
        assert.deepEqual(skit.initialActors, ['b']);
        assert.equal(skit.guidance, action.guidance ? 'Meet at dusk' : '');
        assert.deepEqual(save.timeline, []);
    }
});

test('invalid skit sources fail explicitly rather than silently starting a different scene', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [typedFunction('wrong', 'number', 'return 1;')];
    for (const action of [
        skitAction({ locationId: 'missing' }),
        skitAction({ actorIds: ['missing'] }),
        skitAction({ actorIds: ['deleted'] }),
        skitAction({ locationId: functionReference('wrong') }),
        skitAction({ locationId: { targetType: 'global', targetId: '', statId: 'Score' } }),
        skitAction({ guidance: { targetType: 'actor', targetId: 'missing', statId: 'Directions' } }),
    ]) {
        assert.throws(() => stage['createStatUpdateSkit'](save, action));
    }
    assert.deepEqual(save.timeline, []);
});

test('skit guidance resolves text function names at trigger time while preserving ordinary text', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [
        { ...typedFunction('directions', 'text', 'return `Score: ${get("Score")}`;'), name: 'Scene guidance' },
        { ...typedFunction('number', 'number', 'return 1;'), name: 'Not text' },
    ];
    save.globalStatValues!.Score = 7;
    for (const guidance of ['Scene guidance', '  SCENE GUIDANCE  ', functionReference('directions')]) {
        const action = skitAction({ guidance });
        assert.equal(stage['createStatUpdateSkit'](save, action).guidance, 'Score: 7');
        assert.equal(action.guidance, guidance);
    }
    save.globalStatValues!.Score = 8;
    assert.equal(stage['createStatUpdateSkit'](save, skitAction({ guidance: 'Scene guidance' })).guidance, 'Score: 8');
    for (const guidance of ['', '  ', 'Ordinary scene directions', 'Not text', 'Mention Scene guidance in the scene']) {
        assert.equal(stage['createStatUpdateSkit'](save, skitAction({ guidance })).guidance, guidance);
    }
});

test('named guidance functions surface invalid returns, script errors, and attempted writes', () => {
    const { stage, save, configuration } = fixture();
    const fn = { ...typedFunction('directions', 'text', ''), name: 'Scene guidance' };
    configuration.functions = [fn];
    for (const script of ['return 42;', 'throw new Error("Guidance failed");', 'set("Score", 9); return "Changed";']) {
        fn.script = script;
        assert.throws(() => stage['createStatUpdateSkit'](save, skitAction({ guidance: 'Scene guidance' })));
    }
    assert.equal(save.globalStatValues?.Score, 2);
    assert.deepEqual(save.timeline, []);
});

const endingSkitFixture = (eventsEnabled = true) => {
    const result = fixture();
    const { stage, save, configuration } = result;
    const current = new Skit({ initialLocationId: 'place', initialActors: ['b'] });
    save.currentDate = '2026-10-15';
    save.currentTimeOfDay = 'morning';
    save.timeline.push({ date: save.currentDate, skit: current });
    configuration.useEvents = eventsEnabled;
    stage['flagLoreForUpdate'] = async () => {};
    stage.summaryCheck = async () => {};
    stage.showPriorityMessage = () => {};
    stage.rebuildUpcomingEvents = () => save.upcomingEvents || [];
    stage.saveGame = () => {};
    return { ...result, current };
};

test('the first rule skit wins over mandatory events after every remaining action has resolved and is saved', () => {
    const { stage, save, configuration, current } = endingSkitFixture();
    save.upcomingEvents = [{
        id: 'mandatory', name: 'Mandatory', date: save.currentDate!, duration: ['afternoon'],
        locationId: 'place', actorIds: ['b'], description: '', guidance: 'Mandatory scene', mandatory: true,
    }];
    configuration.functions = [gameFunction('set("Score", get("Score") + 1);')];
    configuration.statUpdateRules = [
        { id: 'first', conditions: [], updates: [
            skitAction({ guidance: 'First scene' }),
            { id: 'write', targetType: 'global', targetId: '', statId: 'Score', operation: 'adjust', value: 2 },
            { id: 'invoke', kind: 'function', functionId: 'test-function' },
        ] },
        { id: 'second', conditions: [], updates: [
            skitAction({ locationId: functionReference('should-not-evaluate'), guidance: 'Second scene' }),
            { id: 'later', targetType: 'global', targetId: '', statId: 'Score', operation: 'adjust', value: 1 },
        ] },
    ];
    stage.rebuildUpcomingEvents = () => {
        assert.equal(save.globalStatValues?.Score, 6);
        assert.equal(stage.getCurrentSkit(), null);
        return save.upcomingEvents || [];
    };
    let persistedSkit: Skit | null = null;
    stage.saveGame = () => { persistedSkit = stage.getCurrentSkit(); };
    const next = stage.endSkit();
    assert.ok(next);
    assert.equal(next.guidance, 'First scene');
    assert.equal(current.over, true);
    assert.equal(save.currentTimeOfDay, 'afternoon');
    assert.equal(save.timeline.length, 2);
    assert.equal(stage.getCurrentSkit(), next);
    assert.equal(persistedSkit, next);
    assert.equal(save.upcomingEvents.length, 1);
});

test('rule skits run with calendar events disabled, while no match preserves the ordinary end flow', () => {
    const { stage, save, configuration } = endingSkitFixture(false);
    configuration.statUpdateRules = [{ id: 'rule', conditions: [], updates: [skitAction()] }];
    assert.ok(stage.endSkit());
    assert.equal(save.timeline.length, 2);
    configuration.statUpdateRules[0].conditions = [[{ type: 'calendar', field: 'timeOfDay', comparison: 'equals', value: 'morning' }]];
    assert.equal(stage.endSkit(), null);
    assert.equal(stage.getCurrentSkit(), null);
});

test('mandatory skit fallback is unchanged when no rule skit fires', () => {
    const { stage, save } = endingSkitFixture();
    save.upcomingEvents = [{
        id: 'mandatory', name: 'Mandatory', date: save.currentDate!, duration: ['afternoon'],
        locationId: 'place', actorIds: ['b'], description: '', guidance: 'Mandatory scene', mandatory: true,
    }];
    let startedId = '';
    const mandatory = new Skit({ guidance: 'Mandatory scene' });
    stage.startCalendarEventSkit = id => { startedId = id; return mandatory; };
    assert.equal(stage.endSkit(), mandatory);
    assert.equal(startedId, 'mandatory');
});

test('multi-period event completion keeps only the first rule skit while replaying all stat writes', () => {
    const { stage, save, configuration } = endingSkitFixture(false);
    save.timeline[0].calendarEventId = 'long-event';
    save.timeline[0].calendarEventEndTimeOfDay = 'night';
    configuration.statUpdateRules = [{ id: 'rule', conditions: [], updates: [
        { id: 'write', targetType: 'global', targetId: '', statId: 'Score', operation: 'adjust', value: 1 },
        skitAction({ guidance: functionReference('current-score') }),
    ] }];
    configuration.functions = [typedFunction('current-score', 'text', 'return String(get("Score"));')];
    const next = stage.endSkit();
    assert.equal(next?.guidance, '3');
    assert.equal(save.globalStatValues?.Score, 6);
    assert.equal(save.currentDate, '2026-10-16');
    assert.equal(save.currentTimeOfDay, 'morning');
    assert.equal(save.timeline.length, 2);
});

test('endSkit applies outcomes from every unfinished skit but not from entries beyond the player\'s progress', () => {
    const { stage, save, current } = endingSkitFixture(false);
    const scoreChange = (changeValue: number) => new Outcome({
        type: OutcomeType.ACTOR_STAT,
        details: { actorId: 'b', actorName: 'Same name', statName: 'Score', changeValue, statMap: { Score: changeValue } },
    });
    const orphan = new Skit({
        initialLocationId: 'place', initialActors: ['b'], currentIndex: 0,
        script: [new ScriptEntry({ message: 'Orphaned scene.', outcomes: [scoreChange(1)] })],
    });
    save.timeline.unshift({ date: save.currentDate, skit: orphan });
    current.script = [
        new ScriptEntry({ message: 'Seen.', outcomes: [scoreChange(3)] }),
        new ScriptEntry({ message: 'Unseen.', outcomes: [scoreChange(100)] }),
    ];
    current.currentIndex = 0;
    assert.equal(stage.endSkit(), null);
    assert.equal(save.actors.b.statMap?.Score, 6);
    assert.equal(orphan.over, true);
    assert.equal(current.over, true);
    assert.equal(current.script.length, 1);
});

test('dropped empty script entries carry their outcomes to a neighboring entry', async () => {
    const { stage, save, configuration } = fixture();
    save.actors.b.name = 'Bella';
    configuration.actorStats.push(stat('Mood', 'number', {
        min: 0, max: 10, default: 5,
        llmSees: { value: true, conditions: [] }, llmMaintained: { value: true, conditions: [] },
    }));
    const skit = new Skit({ initialLocationId: 'place', initialActors: ['b'], guidance: 'A test scene' });
    save.timeline.push({ skit, date: '2026-10-15' });
    stage.pushMessage = () => {};
    const bellaMood = (amount: number) => `<StatChange><Actor>Bella</Actor><Stat>Mood</Stat><Amount>${amount}</Amount></StatChange>`;
    stage.generateText = async () =>
        '<Entry><Speaker>Bella</Speaker><Message>Hello there.</Message></Entry>' +
        `<Entry><Speaker>Narrator</Speaker><Message></Message>${bellaMood(2)}</Entry>` +
        `<Entry><Speaker>Narrator</Speaker><Message></Message>${bellaMood(3)}</Entry>` +
        '<Entry><Speaker>Bella</Speaker><Message>Later.</Message></Entry>' +
        `<Entry><Speaker>Narrator</Speaker><Message>${bellaMood(1)}</Message></Entry>`;
    const entries = await generateSkitScript(skit, stage);
    assert.deepEqual(entries.map(entry => entry.message), ['Hello there.', 'Later.']);
    assert.deepEqual(entries[1].outcomes.map(outcome => outcome.details?.changeValue), [2, 3, 1]);
    assert.ok(entries[1].outcomes.every(outcome => outcome.type === OutcomeType.ACTOR_STAT && outcome.details?.actorId === 'b'));
});

test('automatic guidance preserves the explicit cast, including unscheduled actors and an empty cast', async () => {
    for (const actorIds of [['b'], []]) {
        const { stage, save } = fixture();
        const skit = stage['createStatUpdateSkit'](save, skitAction({ actorIds }));
        save.timeline.push({ skit, date: '2026-10-15' });
        let guidancePrompt = '';
        stage.pushMessage = () => {};
        stage.generateText = async prompt => {
            if (!guidancePrompt) {
                guidancePrompt = prompt;
                return '<Reasoning>A quiet scene</Reasoning><Guidance>A chance encounter</Guidance><Participants><Participant>Unexpected actor</Participant></Participants>';
            }
            return '<Entry><Speaker>Narrator</Speaker><Message>A quiet moment passes.</Message></Entry>';
        };
        const entries = await generateSkitScript(skit, stage);
        assert.equal(entries.length, 1);
        assert.equal(skit.guidance, 'A chance encounter');
        assert.deepEqual(skit.initialActors, actorIds);
        assert.match(guidancePrompt, /fixed cast/);
    }
});

test('configuration updates retain functions independently of stat changes', () => {
    const { stage, configuration, save } = fixture();
    stage.isOwner = true;
    stage.saveData = { configuration, saves: [save], lastSaveSlot: 0 };
    const fn = gameFunction('return 42;');
    stage.updateConfiguration({ functions: [fn] });
    stage.updateConfiguration({ globalStats: configuration.globalStats });
    const stored = Stage.prototype.getConfiguration.call(stage);
    assert.deepEqual(stored.functions, [fn]);
    assert.equal(stored.globalStats.some(stat => stat.id === fn.id), false);
});

const typedFunction = (id: string, returnType: StatType, script: string): GameFunction => ({
    id, name: id, description: '', returnType, script,
});

test('label templates accept positional function arguments and defaults against current state', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [{
        ...typedFunction('greeting', 'text', 'return `${arg("Person")}: ${(arg("Double") ? 2 : 1) * arg("Amount") + get("Score")}`;'),
        name: 'Greeting',
        parameters: [
            stat('person', 'text', { name: 'Person', default: 'Player' }),
            stat('amount', 'number', { name: 'Amount', default: 3 }),
            stat('double', 'boolean', { name: 'Double', default: false }),
        ],
    }];
    const source = 'Visit {{ gReEtInG("Alex, Smith", 2, true) }} / {{Greeting(\'Sam\')}} / {{Greeting()}} / {{Greeting}}';
    assert.equal(processLoreText(source, stage), 'Visit Alex, Smith: 6 / Sam: 5 / Player: 5 / Player: 5');
    save.globalStatValues!.Score = 8;
    assert.equal(processLoreText(source, stage), 'Visit Alex, Smith: 12 / Sam: 11 / Player: 11 / Player: 11');
    assert.equal(source, 'Visit {{ gReEtInG("Alex, Smith", 2, true) }} / {{Greeting(\'Sam\')}} / {{Greeting()}} / {{Greeting}}');
    assert.equal(processLoreText('{{Missing(2)}} / {{Greeting(unquoted)}} / {{global:Score}}', stage),
        '{{Missing(2)}} / {{Greeting(unquoted)}} / 8');
    assert.throws(() => processLoreText('{{Greeting("Alex", 2, true, 4)}}', stage), /takes 3 arguments/);
});

test('text macro ternaries use raw values, resolve selected branches, and preserve unresolved expressions', () => {
    const { stage, save, configuration } = fixture();
    configuration.globalStats.push(
        stat('Enabled', 'boolean', { default: false }),
        stat('Label', 'text', { default: 'Live label' }),
    );
    configuration.functions = [
        typedFunction('True', 'boolean', 'return true;'),
        typedFunction('False', 'boolean', 'return false;'),
        typedFunction('Broken', 'text', 'throw new Error("selected branch");'),
        { ...typedFunction('Echo', 'text', 'return arg("Text");'), parameters: [stat('Text', 'text', { default: '' })] },
    ];
    assert.equal(processLoreText('{{global:Enabled ? global:Label : "fallback: label?"}}', stage), 'fallback: label?');
    save.globalStatValues!.Enabled = true;
    assert.equal(processLoreText('{{global:Enabled ? global:Label : Broken}}', stage), 'Live label');
    assert.equal(processLoreText('{{False ? Broken : Echo("yes:?",  )}}', stage), '{{False ? Broken : Echo("yes:?",  )}}');
    assert.equal(processLoreText('{{True ? Echo("yes:?") : Broken}}', stage), 'yes:?');
    assert.equal(processLoreText('{{False ? Broken : \'it\\\'s fine\'}}', stage), "it's fine");
    assert.equal(processLoreText('{{True ? user : global:Label}}', stage), 'Same name');
    assert.equal(processLoreText('{{True ? user:Score : "no"}}', stage), '2');
    assert.equal(processLoreText('{{Score ? "nonzero" : "zero"}}', stage), 'nonzero');
    save.globalStatValues!.Score = 0;
    assert.equal(processLoreText('{{Score ? "nonzero" : "zero"}}', stage), 'zero');
    assert.equal(processLoreText('{{Missing ? "yes" : "no"}}', stage), '{{Missing ? "yes" : "no"}}');
    assert.equal(processLoreText('{{True ? Missing : "no"}}', stage), '{{True ? Missing : "no"}}');
    assert.equal(processLoreText('{{True ? "yes"}}', stage), '{{True ? "yes"}}');
    assert.equal(processLoreText('{{True ? "yes" : "no"', stage), '{{True ? "yes" : "no"');
    assert.throws(() => processLoreText('{{True ? Broken : "no"}}', stage), /selected branch/);
});

test('icon tags resolve literals, functions, and stats, emitting tokens only on request', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [
        typedFunction('Mood', 'text', 'return "favorite";'),
        typedFunction('True', 'boolean', 'return true;'),
        typedFunction('Nameplate', 'text', 'return "{{icon: star, #gold}} Star";'),
        typedFunction('Icons', 'textList', 'return ["{{icon: a}}", "plain"];'),
        typedFunction('Loop', 'text', 'return "x{{Loop}}";'),
    ];
    configuration.globalStats.push(stat('Badge', 'text', { default: 'shield' }), stat('Blank', 'text', { default: '' }), stat('Tint', 'text', { default: '#00ff00' }));
    save.globalStatValues!.Badge = 'bolt';
    const token = (name: string, color?: string) => `${LORE_ICON_TOKEN_START}${name}${color ? LORE_ICON_TOKEN_COLOR_SEPARATOR + color : ''}${LORE_ICON_TOKEN_END}`;
    const asTokens = (source: string) => processLoreText(source, stage, undefined, undefined, undefined, { icons: 'token' });
    // Plain-text output (the default) omits icons entirely.
    assert.equal(processLoreText('Gold {{icon: paid}} here', stage), 'Gold  here');
    assert.equal(asTokens('Gold {{icon: paid}} here'), `Gold ${token('paid')} here`);
    assert.equal(asTokens('{{icon: "star"}}'), token('star'));
    assert.equal(asTokens('{{ICON: Mood}}'), token('favorite'));
    assert.equal(asTokens('{{icon: global:Badge}}'), token('bolt'));
    assert.equal(asTokens('{{icon: Badge}}'), token('bolt'));
    assert.equal(asTokens('{{True ? icon: heart : icon: skull}}'), token('heart'));
    // Optional color: a literal hex, an evaluated source, or quoted names containing commas.
    assert.equal(asTokens('{{icon: paid, #ff0000}}'), token('paid', '#ff0000'));
    assert.equal(asTokens('{{icon: Mood, global:Tint}}'), token('favorite', '#00ff00'));
    assert.equal(asTokens('{{icon: "a,b", "#fff"}}'), token('a,b', '#fff'));
    assert.equal(processLoreText('{{icon: paid, #ff0000}}', stage), '');
    // Empty names render nothing; an empty source is not an icon tag and stays untouched.
    assert.equal(asTokens('{{icon: global:Blank}}'), '');
    assert.equal(asTokens('{{icon:}}'), '{{icon:}}');
    assert.equal(stripLoreIcons(`Gold ${token('paid')} here`), 'Gold  here');
    // Tags inside text returned by a function call are themselves resolved.
    assert.equal(asTokens('{{Nameplate}}'), `${token('star', '#gold')} Star`);
    assert.equal(processLoreText('{{Nameplate}}', stage), ' Star');
    assert.equal(asTokens('{{Icons}}'), `${token('a')}, plain`);
    // Recursive function text is bounded; the unresolved tag survives past the depth limit.
    assert.equal(asTokens('{{Loop}}'), 'xxxxx{{Loop}}');
});

test('parameterized label functions propagate errors and cannot write game state', () => {
    const { stage, save, configuration } = fixture();
    const fn = {
        ...typedFunction('Label', 'text', 'set("Score", arg("Amount")); return "Done";'),
        parameters: [stat('amount', 'number', { name: 'Amount', default: 1 })],
    };
    configuration.functions = [fn];
    const before = structuredClone(save);
    assert.throws(() => processLoreText('{{Label(9)}}', stage), /read-only/);
    assert.deepEqual(structuredClone(save), before);
    fn.script = 'throw new Error("Broken label");';
    assert.throws(() => processLoreText('{{Label(9)}}', stage), /Broken label/);
    fn.script = 'return arg("Amount");';
    assert.throws(() => processLoreText('{{Label(9)}}', stage), /Expected a text/);
});

test('bare global stat tags resolve current values, defaults, references and formatted options', () => {
    const { stage, save, configuration } = fixture();
    configuration.globalStats.push(
        stat('summary', 'text', { name: 'Score summary', default: functionReference('summary-function') }),
        stat('enabled', 'boolean', { name: 'Enabled', default: false }),
        stat('fallback', 'text', { name: 'Fallback', default: 'Default text' }),
    );
    configuration.functions = [typedFunction('summary-function', 'text', 'return `Score: ${get("Score")}`;')];
    configuration.globalStatValues = { fallback: 'Configured text' };
    const source = '{{ score }} / {{sCoRe SuMmArY}} / {{Places}} / {{Choices}} / {{Enabled}} / {{Fallback}}';
    assert.equal(processLoreText(source, stage), '2 / Score: 2 / Town / Second, First / no / Default text');
    save.globalStatValues!.Score = 0;
    save.globalStatValues!.fallback = '';
    assert.equal(processLoreText(source, stage), '0 / Score: 0 / Town / Second, First / no / ');
    delete configuration.globalStatValues.fallback;
    delete save.globalStatValues!.fallback;
    assert.equal(processLoreText('{{Fallback}} {{Unknown}}', stage), 'Default text {{Unknown}}');
});

test('function and reserved tags keep precedence over bare global stat tags', () => {
    const { stage, configuration } = fixture();
    configuration.globalStats.push(stat('user', 'text', { default: 'Not the player' }));
    configuration.functions = [typedFunction('Score', 'text', 'return "Function result";')];
    assert.equal(processLoreText('{{Score}} / {{global:Score}} / {{user}}', stage), 'Function result / 2 / Same name');
    configuration.functions[0].returnType = 'void';
    configuration.functions[0].script = 'set("Score", 9);';
    assert.equal(processLoreText('{{Score}}', stage), '{{Score}}');
});

test('function placeholders evaluate each occurrence by name against current state without changing source text', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [
        { ...typedFunction('score-summary', 'text', 'return `Score: ${call("Current score")}`;'), name: 'Score summary' },
        { ...typedFunction('score', 'number', 'return get("Score");'), name: 'Current score' },
    ];
    const entry = createLoreEntry({ content: '{{Score summary}} / {{  sCoRe SuMmArY  }}' });
    assert.equal(processLoreText(entry.content, stage), 'Score: 2 / Score: 2');
    save.globalStatValues!.Score = 8;
    assert.equal(processLoreText(entry.content, stage), 'Score: 8 / Score: 8');
    assert.equal(entry.content, '{{Score summary}} / {{  sCoRe SuMmArY  }}');

    let evaluations = 0;
    const resolveValue = stage.resolveValue.bind(stage);
    stage.resolveValue = (...args) => {
        if (args[0] === functionReference('score-summary')) evaluations += 1;
        return resolveValue(...args);
    };
    processLoreText(entry.content, stage);
    assert.equal(evaluations, 2);
});

test('function placeholders format every non-void return type without normalizing away the result', () => {
    const { stage, configuration } = fixture();
    const cases: [StatType, StatValue, string][] = [
        ['text', 'A label', 'A label'], ['text', '', ''],
        ['number', 0, '0'], ['number', -7.5, '-7.5'],
        ['boolean', true, 'yes'], ['boolean', false, 'no'],
        ['actor', 'a', 'Same name'], ['item', 'item', 'Sword'], ['location', 'place', 'Town'],
        ['actorList', ['b', 'a'], 'Same name, Same name'],
        ['itemList', ['item', 'item'], 'Sword, Sword'],
        ['locationList', ['place'], 'Town'], ['actorList', [], ''],
        ['actor', 'missing', 'unknown actor'],
        ['item', 'missing', 'unknown item'], ['location', 'missing', 'unknown location'],
        ['option', 'first', 'first'], ['optionList', ['first', 'second-2'], 'first, second-2'],
        ['optionList', [], ''],
    ];
    for (const [type, value, expected] of cases) {
        configuration.functions = [typedFunction('Value', type, `return ${JSON.stringify(value)};`)];
        assert.equal(processLoreText('Before {{Value}} after', stage), `Before ${expected} after`, `${type}: ${JSON.stringify(value)}`);
    }
});

test('function substitution preserves existing stat and actor tags, unknown tags, and literal returned text', () => {
    const { stage, save, configuration } = fixture();
    save.actors.a.displayName = 'Player display';
    save.actors.b.displayName = 'Friend';
    configuration.functions = [
        typedFunction('user', 'text', 'throw new Error("Reserved tag");'),
        typedFunction('char', 'text', 'throw new Error("Reserved tag");'),
        typedFunction('global:Score', 'text', 'throw new Error("Reserved tag");'),
        typedFunction('Literal', 'text', 'return "{{global:Score}} {{Unknown}} $&";'),
        gameFunction('set("Score", 9);'),
    ];
    const source = '{{user}} / {{char}} / {{global:Score}} / {{ user:score }} / {{CHAR:Choices}} / {{Literal}}';
    assert.equal(processLoreText(source, stage, save.actors.b),
        'Same name / Friend / 2 / 2 / Second, First / 2 {{Unknown}} $&');
    const unchanged = '{{Unknown}} {{Test function}} {{global}} {{global:missing}} {{char:Missing stat}} {{}} {{  }}';
    assert.equal(processLoreText(unchanged, stage, save.actors.b), unchanged);
    assert.equal(processLoreText('{{char}} {{char:Score}}', stage), '{{char}} {{char:Score}}');
    assert.equal(processLoreText(undefined, stage), '');
    assert.equal(save.globalStatValues!.Score, 2);
});

test('function placeholders propagate invalid results, script errors, and cycles', () => {
    const { stage, save, configuration } = fixture();
    const fn = typedFunction('Value', 'text', '');
    configuration.functions = [fn];
    for (const script of [
        'return 42;',
        'return undefined;',
        'throw new Error("Substitution failed");',
        'return call("Value");',
        'return get("Score");',
    ]) {
        fn.script = script;
        assert.throws(() => processLoreText('{{Value}}', stage));
    }
    fn.returnType = 'number';
    fn.script = 'return get("Score");';
    save.globalStatValues!.Score = functionReference(fn.id);
    assert.throws(() => processLoreText('{{Value}}', stage), /cyclic/);
});

test('function placeholders forbid global/entity writes and metadata writes even through nested calls', () => {
    const { stage, save, configuration } = fixture();
    const before = structuredClone(save);
    const writes = [
        'set("Score", 9);',
        'getActor("Same name").set("Score", 9);',
        'getLocation("Town").set("Score", 9);',
        'getItem("Sword").set("Score", 9);',
        'getActor("Same name").setField("name", "Changed");',
        'getLocation("Town").setField("description", "Changed");',
        'getItem("Sword").setField("description", "Changed");',
    ];
    for (const write of writes) {
        configuration.functions = [
            typedFunction('Value', 'text', 'call("Write"); return "Done";'),
            { ...gameFunction(write), id: 'write', name: 'Write' },
        ];
        assert.throws(() => processLoreText('{{Value}}', stage), /read-only/);
        assert.deepEqual(structuredClone(save), before);
    }
});

test('function substitution reaches world lore, actor lore, locations, and generated scene context', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [typedFunction('Value', 'text', 'return `Current score: ${get("Score")}`;')];
    const world = createLoreEntry({ title: 'World', content: 'World {{Value}}', constant: true });
    const actorLore = createLoreEntry({ type: 'character', title: 'Same name', content: 'Actor {{Value}} / {{char:Score}}' });
    const conditionTriggeredLore = createLoreEntry({
        title: 'Condition Triggered',
        content: 'Conditional {{Value}}',
        constant: true,
        conditionCollections: [[{
            type: 'globalStat',
            statId: 'Score',
            comparison: 'greaterThanOrEqual',
            value: 2,
        }]],
    });
    save.actors.b.loreId = actorLore.id;
    save.atlas.place.description = 'Location {{Value}}';
    save.lorebook = [world, actorLore, conditionTriggeredLore];
    assert.equal(formatLoreEntriesAsContext([world], stage), '<World>\n  World Current score: 2\n</World>');
    assert.equal(getActorLore('b', stage), 'Actor Current score: 2 / 2');
    assert.equal(getLocationDescription('place', stage), 'Location Current score: 2');

    const skit = new Skit({ initialLocationId: 'place', initialActors: ['b'] });
    const prompt = buildPrompt().addBlock('Context', generateContext(skit, stage, 5)).format();
    assert.match(prompt, /World Current score: 2/);
    assert.match(prompt, /Actor Current score: 2 \/ 2/);
    assert.match(prompt, /Conditional Current score: 2/);
    assert.match(prompt, /Location Current score: 2/);
    assert.doesNotMatch(prompt, /\{\{Value\}\}/);
    assert.equal(world.content, 'World {{Value}}');
    assert.equal(actorLore.content, 'Actor {{Value}} / {{char:Score}}');
    assert.equal(save.atlas.place.description, 'Location {{Value}}');
});

test('lore availability uses the generated skit state for constant, triggered, per-content and actor lore', () => {
    const { stage, save } = fixture();
    stage.getSkitConditionState = () => ({ participants: [], locationId: 'elsewhere' });
    const present: ConditionCollection = [{ type: 'skitState', field: 'participants', comparison: 'contains', value: 'b' }];
    const atPlace: ConditionCollection = [{ type: 'skitState', field: 'location', comparison: 'equals', value: 'place' }];
    const outside: ConditionCollection = [{ type: 'skitState', field: 'active', comparison: 'equals', value: false }];
    save.lorebook = [
        createLoreEntry({ title: 'Constant marker', content: 'constant marker', constant: true, conditionCollections: [present] }),
        createLoreEntry({ title: 'Trigger marker', content: 'trigger marker', triggers: ['hello'], conditionCollections: [atPlace] }),
        createLoreEntry({ title: 'Per marker', content: 'per marker', constant: true, perContentType: 'actor', conditionCollections: [[...present, {
            type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'b',
        }]] }),
        createLoreEntry({ title: 'Actor marker', content: 'actor marker', conditionCollections: [[...present, {
            type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'b',
        }]] }),
        createLoreEntry({ title: 'Outside marker', content: 'outside marker', constant: true, conditionCollections: [outside] }),
    ];
    const skit = new Skit({
        initialLocationId: 'elsewhere', initialActors: ['a'],
        script: [new ScriptEntry({ message: 'hello', updatedActors: ['a', 'b'], updatedLocationId: 'place' })],
    });
    const prompt = (scene?: Skit) => buildPrompt().addBlock('Context', generateContext(scene, stage, 5)).format();
    const during = prompt(skit);
    for (const marker of ['constant marker', 'trigger marker', 'per marker', 'actor marker']) assert.ok(during.includes(marker), marker);
    assert.ok(!during.includes('outside marker'));
    const without = prompt();
    for (const marker of ['constant marker', 'trigger marker', 'per marker', 'actor marker']) assert.ok(!without.includes(marker), marker);
    assert.ok(without.includes('outside marker'));
    skit.script.push(new ScriptEntry({ updatedActors: ['a'], updatedLocationId: 'elsewhere' }));
    const after = prompt(skit);
    for (const marker of ['constant marker', 'trigger marker', 'per marker', 'actor marker', 'outside marker']) assert.ok(!after.includes(marker), marker);
});

test('generated scene context formats the current date according to date mode', () => {
    const { stage, save, configuration } = fixture();
    save.currentDate = '2026-10-10';
    save.currentTimeOfDay = 'morning';
    const skit = new Skit({ initialLocationId: 'place', initialActors: ['b'] });

    configuration.dateMode = 'calendar';
    const calendarPrompt = buildPrompt().addBlock('Context', generateContext(skit, stage, 5)).format();
    assert.match(calendarPrompt, /Saturday, October 10th, 2026 - Morning/);

    configuration.dateMode = 'turnBased';
    const turnBasedPrompt = buildPrompt().addBlock('Context', generateContext(skit, stage, 5)).format();
    assert.match(turnBasedPrompt, /Day 3, Morning/);
    assert.doesNotMatch(turnBasedPrompt, /October 10th, 2026/);
});

test('every declared value type resolves and snapshots its primitive or ID result and survives portable JSON', () => {
    const { stage, configuration, save } = fixture();
    stage.saveGame = () => {};
    const cases: [StatType, StatValue][] = [
        ['number', 7], ['text', 'A label'], ['boolean', false], ['option', 'first'],
        ['actor', 'a'], ['item', 'item'], ['location', 'place'], ['optionList', ['first']],
        ['actorList', ['a', 'b']], ['itemList', ['item']], ['locationList', ['place']],
    ];
    for (const [type, value] of cases) {
        const fn = typedFunction(type, type, `return ${JSON.stringify(value)};`);
        configuration.functions.push(fn);
        assert.deepEqual(stage.resolveValue(functionReference(fn.id), type), value, type);
        const dynamicStat = stat(type, type, { default: functionReference(fn.id), options: [{ id: 'first', name: 'First', description: '' }] });
        assert.equal(normalizeStatValue(undefined, dynamicStat), functionReference(fn.id), type);
        assert.equal(cloneStat(dynamicStat).default, functionReference(fn.id), type);
        assert.deepEqual(stage.readStatValue(undefined, dynamicStat), value, type);
        configuration.globalStats.push(dynamicStat);
        stage.setGlobalStatValue(dynamicStat.id, functionReference(fn.id));
        assert.deepEqual(save.globalStatValues![dynamicStat.id], value, type);
        assert.deepEqual(buildInitialGlobalStatValues([dynamicStat], {}, stage.getScheduleContext(save))[dynamicStat.id], value, type);
        assert.deepEqual(resolveInitialActorStatValue(dynamicStat, undefined, stage.getScheduleContext(save)), value, type);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(buildPortableGameConfiguration(configuration))).functions,
        configuration.functions.map(fn => ({ ...fn, parameters: [] })));
});

test('mixed lists expand scalar and list functions in order without changing their stored references', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [
        typedFunction('one', 'actor', 'return "a";'),
        typedFunction('many', 'actorList', 'return ["b", "a"];'),
    ];
    const stored = ['literal', functionReference('one'), functionReference('many'), 'last'];
    assert.deepEqual(stage.resolveValue(stored, 'actorList'), ['literal', 'a', 'b', 'a', 'last']);
    assert.deepEqual(stored, ['literal', 'function:one', 'function:many', 'last']);
    assert.deepEqual(stage.resolveValue([], 'actorList'), []);
});

test('raw value expressions can be evaluated against current state without modifying their definitions', () => {
    const { stage, save, configuration } = fixture();
    const score = configuration.globalStats.find(stat => stat.id === 'Score')!;
    configuration.functions = [
        typedFunction('score', 'number', 'return get("Choices").length;'),
        typedFunction('party', 'actorList', 'return get("Score") > 1 ? ["a"] : ["b"];'),
    ];
    save.globalStatValues!.Party = functionReference('party');
    save.actors.a.statMap.Score = functionReference('score');
    assert.deepEqual(stage.testFunction(gameFunction('return getObjects("Party").map(a => a.id);')).value, ['a']);
    assert.equal(stage.readStatValue(save.actors.a.statMap.Score, score), 2);
    save.globalStatValues!.Score = 1;
    save.globalStatValues!.Choices = ['first'];
    assert.deepEqual(stage.testFunction(gameFunction('return getObjects("Party").map(a => a.id);')).value, ['b']);
    assert.equal(stage.readStatValue(save.actors.a.statMap.Score, score), 1);
    assert.equal(save.globalStatValues!.Party, functionReference('party'));
    assert.equal(save.actors.a.statMap.Score, functionReference('score'));
});

test('read-only values reject writes through every accessor and nested call', () => {
    const { stage, save, configuration } = fixture();
    const writes = [
        'set("Score", 9);',
        'getActor("Same name").set("Score", 9);',
        'getLocation("Town").set("Score", 9);',
        'getItem("Sword").set("Score", 9);',
        'getActor("Same name").setField("name", "Changed");',
        'getLocation("Town").setField("description", "Changed");',
        'getItem("Sword").setField("description", "Changed");',
        'actors()[0].set("Score", 9);',
        'locations()[0].set("Score", 9);',
        'items()[0].set("Score", 9);',
        'getObjects("Party")[0].set("Score", 9);',
        'getActor("Same name").getObjects("Party")[0].setField("name", "Changed");',
        'call("writer");',
    ];
    configuration.functions = [{ ...gameFunction('set("Score", 9);'), id: 'writer', name: 'writer' }];
    const before = JSON.stringify(save);
    for (const write of writes) {
        const result = stage.testFunction(typedFunction('reader', 'number', `${write} return 3;`));
        assert.equal(result.errors.length, 1, write);
        assert.match(result.errors[0], /read-only/, write);
        assert.equal(JSON.stringify(save), before, write);
    }
    configuration.functions.push(typedFunction('value', 'number', 'set("Score", 9); return 3;'));
    assert.throws(() => stage.resolveValue(functionReference('value'), 'number'), /read-only/);
    assert.equal(JSON.stringify(save), before);
});

test('explicit actions can invoke typed functions with writes while reads cannot', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [typedFunction('writer', 'number', 'set("Score", 8); return 8;')];
    stage.saveGame = () => {};
    stage.runControlActions(new Control({ actions: [{ id: 'invoke', kind: 'function', functionId: 'writer' }] }));
    assert.equal(save.globalStatValues!.Score, 8);
});

test('missing functions, mismatched types, invalid results, and cyclic stat reads fail explicitly', () => {
    const { stage, save, configuration } = fixture();
    assert.throws(() => stage.resolveValue(functionReference('missing'), 'location'), /Unknown function reference/);
    configuration.functions = [
        typedFunction('wrong-type', 'actor', 'return "a";'),
        typedFunction('invalid', 'number', 'return "3";'),
        typedFunction('object', 'location', 'return getLocation("Town");'),
        typedFunction('invalid-list', 'actorList', 'return ["a", 3];'),
        typedFunction('reference-result', 'actor', 'return "function:wrong-type";'),
        typedFunction('cycle', 'number', 'return get("Score");'),
        typedFunction('entity-cycle', 'number', 'return getActor("Same name").get("Score");'),
        typedFunction('list-cycle', 'actorList', 'return get("Party");'),
    ];
    assert.throws(() => stage.resolveValue(functionReference('wrong-type'), 'location'), /returns actor, not location/);
    for (const [id, type] of [['invalid', 'number'], ['object', 'location'], ['invalid-list', 'actorList'], ['reference-result', 'actor']] as const) {
        assert.throws(() => stage.resolveValue(functionReference(id), type), /Expected a .* function result/);
    }
    save.globalStatValues!.Score = functionReference('cycle');
    save.actors.a.statMap.Score = functionReference('entity-cycle');
    save.globalStatValues!.Party = ['a', functionReference('list-cycle')];
    for (const [id, type] of [['cycle', 'number'], ['entity-cycle', 'number'], ['list-cycle', 'actorList']] as const) {
        assert.throws(() => stage.resolveValue(functionReference(id), type), /cyclic function reference/);
    }
    for (const result of ['undefined', 'null', 'NaN', 'Infinity']) {
        assert.equal(stage.testFunction(typedFunction('bad', 'number', `return ${result};`)).errors.length, 1);
    }
    assert.equal(stage.testFunction(typedFunction('bad', 'number', 'throw new Error("Broken");')).errors.length, 1);
});

test('writes snapshot references and adjustments resolve operands without evaluating unused defaults', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        typedFunction('score', 'number', 'return 4;'),
        typedFunction('amount', 'number', 'return 2;'),
        typedFunction('option', 'option', 'return "first";'),
        typedFunction('options', 'optionList', 'return ["first"];'),
    ];
    const score = configuration.globalStats.find(stat => stat.id === 'Score')!;
    score.default = functionReference('missing-default');
    stage.saveGame = () => {};
    const update = (statId: string, operation: 'set' | 'adjust' | 'remove', value: StatValue) =>
        stage.runControlActions(new Control({ actions: [{ id: 'update', targetType: 'global', targetId: 'any', statId, operation, value }] }));
    update('Score', 'set', functionReference('score'));
    assert.equal(save.globalStatValues!.Score, 4);
    update('Score', 'adjust', functionReference('amount'));
    assert.equal(save.globalStatValues!.Score, 6);
    update('Score', 'set', '1d1+2');
    assert.equal(save.globalStatValues!.Score, 3);
    update('Choices', 'set', functionReference('options'));
    assert.deepEqual(save.globalStatValues!.Choices, ['first']);
    update('Choices', 'remove', functionReference('option'));
    assert.deepEqual(save.globalStatValues!.Choices, []);
    update('Choices', 'adjust', [functionReference('option')]);
    assert.deepEqual(save.globalStatValues!.Choices, ['first']);
    update('Choices', 'adjust', functionReference('options'));
    assert.deepEqual(save.globalStatValues!.Choices, ['first']);
});

test('function-backed defaults are evaluated at initialization and unused defaults are not evaluated', () => {
    const { stage, save, configuration } = fixture();
    for (const type of ['number', 'boolean', 'locationList', 'optionList'] as const) {
        const value = type === 'number' ? 3 : type === 'boolean' ? true : [];
        configuration.functions = [typedFunction('default', type, `return ${JSON.stringify(value)};`)];
        const dynamic = stat(type, type, { default: functionReference('default') });
        assert.deepEqual(buildInitialGlobalStatValues([dynamic], {}, stage.getScheduleContext(save))[type], value);
        assert.deepEqual(resolveInitialActorStatValue(dynamic, undefined, stage.getScheduleContext(save)), value);
        dynamic.default = functionReference('missing');
        assert.throws(() => buildInitialGlobalStatValues([dynamic], {}, stage.getScheduleContext(save)), /Unknown function reference/);
        assert.throws(() => resolveInitialActorStatValue(dynamic, undefined, stage.getScheduleContext(save)), /Unknown function reference/);
    }
    assert.equal(stage.readStatValue(3, stat('number', 'number', { default: functionReference('missing') })), 3);
});

test('initial value rules can read previously initialized function-backed globals', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('value', 'number', 'return get("Base") + 1;')];
    configuration.globalStats = [
        stat('Base', 'number', { default: 4 }),
        stat('Dynamic', 'number', { default: functionReference('value') }),
        stat('Result', 'text', { default: 'miss', defaultValueRules: [{
            id: 'rule', value: 'match',
            conditions: [[{ type: 'globalStat', statId: 'Dynamic', comparison: 'equals', value: 5 }]],
        }] }),
    ];
    save.globalStatValues = {};
    const initialized = buildInitialGlobalStatValues(configuration.globalStats, {}, stage.getScheduleContext(save), save.globalStatValues);
    assert.equal(initialized.Result, 'match');
    assert.equal(initialized.Dynamic, 5);
});

test('initial numeric modifiers resolve only matching function values', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('amount', 'number', 'return 3;')];
    const score = configuration.globalStats.find(stat => stat.id === 'Score')!;
    const initial = {
        value: 2,
        modifiers: [
            { id: 'yes', amount: functionReference('amount'), conditions: [] },
            { id: 'no', amount: functionReference('missing'), conditions: [[{
                type: 'globalStat' as const, statId: 'Score', comparison: 'equals' as const, value: 99,
            }]] },
        ],
    };
    assert.equal(resolveInitialActorStatValue(score, initial, stage.getScheduleContext(save)), 5);
});

test('initial list overrides snapshot the last matching value without evaluating replaced sources', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('cast', 'actorList', 'return ["a"];')];
    const definition = stat('list', 'actorList', { default: [functionReference('missing-default')] });
    const initial = { value: definition.default, modifiers: [
        { id: 'replaced', amount: [functionReference('missing-override')], conditions: [] },
        { id: 'selected', amount: ['literal', functionReference('cast')], conditions: [] },
    ] };
    assert.deepEqual(resolveInitialActorStatValue(definition, initial, stage.getScheduleContext(save)), ['literal', 'a']);
});

test('conditions resolve actual values, comparison values, identity, and content targets', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        typedFunction('score', 'number', 'return 6;'), typedFunction('expected', 'number', 'return 6;'),
        typedFunction('actor', 'actor', 'return "a";'), typedFunction('day', 'number', 'return 8;'),
        typedFunction('weekday', 'text', 'return "thursday";'),
    ];
    save.globalStatValues!.Score = functionReference('score');
    save.actors.a.statMap.Score = functionReference('score');
    save.currentDate = '2026-10-08';
    const context = { ...stage.getScheduleContext(save), currentActor: save.actors.a };
    assert.equal(evaluateCondition({ type: 'globalStat', statId: 'Score', comparison: 'equals', value: functionReference('expected') }, context), true);
    assert.equal(evaluateCondition({ type: 'contentStat', contentType: 'actor', targetId: functionReference('actor'), statId: 'Score', comparison: 'equals', value: 6 }, context), true);
    assert.equal(evaluateCondition({ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: functionReference('actor') }, context), true);
    assert.equal(evaluateCondition({ type: 'calendar', field: 'day', comparison: 'equals', value: functionReference('day') }, context), true);
    assert.equal(evaluateCondition({ type: 'calendar', field: 'dayOfWeek', comparison: 'equals', value: functionReference('weekday') }, context), true);
});

test('function conditions compare scalar, boolean, and list results against literal and resolved values', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [
        typedFunction('score', 'number', 'return 6;'),
        typedFunction('tag', 'text', 'return "hero";'),
        typedFunction('party', 'actorList', 'return ["a", "b"];'),
        typedFunction('flag', 'boolean', 'return true;'),
        { ...typedFunction('offset', 'number', 'return arg("Amount") + 1;'), parameters: [stat('Amount', 'number', { default: 0 })] },
        { id: 'reset', name: 'Reset', description: '', returnType: 'void', script: '' },
    ];
    const context = stage.getScheduleContext(save);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('score'), comparison: 'greaterThanOrEqual', value: 6 }, context), true);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('score'), comparison: 'lessThan', value: 6 }, context), false);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('tag'), comparison: 'contains', value: 'her' }, context), true);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('party'), comparison: 'contains', value: 'b' }, context), true);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('party'), comparison: 'notContains', value: 'missing' }, context), true);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('flag'), comparison: 'equals', value: true }, context), true);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('offset', { Amount: 4 }), comparison: 'equals', value: 5 }, context), true);
    // The comparison value may itself resolve a function or global stat reference.
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('score'), comparison: 'equals', value: functionReference('score') }, context), true);
    // Missing and void functions produce no result, so only the negated comparisons match.
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('missing'), comparison: 'equals', value: 6 }, context), false);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('reset'), comparison: 'equals', value: 6 }, context), false);
    assert.equal(evaluateCondition({ type: 'function', reference: functionReference('reset'), comparison: 'notContains', value: 6 }, context), true);
});

test('schedules resolve direct functions, scalar stats, and mixed list stats', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [typedFunction('destination', 'location', 'return "place";')];
    const scalar = stat('destination', 'location', { default: functionReference('destination') });
    const list = stat('destinations', 'locationList', { default: [functionReference('destination')] });
    configuration.globalStats.push(scalar, list);
    for (const destination of [functionReference('destination'), 'globalStat:destination', 'globalStat:destinations']) {
        const actor = new Actor({ id: 'scheduled', name: 'Scheduled', schedule: { [destination]: [] } });
        assert.equal(resolveActorSchedule(actor, stage.getScheduleContext(save)), 'place', destination);
    }
});

test('calendar storage preserves references while event use resolves locations and mixed participants', () => {
    const { stage, save, configuration } = fixture();
    configuration.functions = [
        typedFunction('location', 'location', 'return "place";'),
        typedFunction('participant', 'actor', 'return "a";'),
        typedFunction('participants', 'actorList', 'return ["b"];'),
    ];
    const event: CalendarEvent = {
        id: 'event', name: 'Event', date: '2026-10-08', duration: ['morning'],
        locationId: functionReference('location'), actorIds: [functionReference('participant'), functionReference('participants')],
        description: 'Description', guidance: 'Guidance', mandatory: false,
    };
    const stored = stage['normalizeCalendarEventForSave'](event, save);
    assert.equal(stored.locationId, functionReference('location'));
    assert.deepEqual(stored.actorIds, event.actorIds);
    const resolved = stage.resolveCalendarEvent(stored);
    assert.equal(resolved.locationId, 'place');
    assert.deepEqual(resolved.actorIds, ['a', 'b']);
    assert.deepEqual(stored.actorIds, event.actorIds);
});

test('sourced option choices use evaluated active lists and pickers include only matching return types', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [
        typedFunction('choices', 'optionList', 'return ["first"];'),
        typedFunction('place', 'location', 'return "place";'),
        { ...gameFunction(''), id: 'action' },
    ];
    const list = configuration.globalStats.find(stat => stat.id === 'Choices')!;
    const option = stat('selection', 'option', { optionSourceStatId: 'Choices' });
    const choices = resolveAvailableStatOptions(option, undefined, {
        sourceStats: [list], globalStatValues: { Choices: functionReference('choices') },
        resolveValue: (value, type) => stage.resolveValue(value, type),
    });
    assert.deepEqual(choices.map(option => option.id), ['first']);
    assert.deepEqual(functionPickerOptions(configuration.functions, 'location').map(option => option.key), [functionReference('place')]);
    assert.deepEqual(functionPickerOptions(configuration.functions, 'actor'), []);
});

test('global stat picker sources match exact types and remain distinct from functions and literal IDs', () => {
    const { configuration } = fixture();
    configuration.globalStats.push(stat('destination', 'location', { default: 'place', guidance: 'Where to meet' }));
    configuration.functions = [typedFunction('destination', 'location', 'return "place";')];
    assert.deepEqual(valuePickerOptions(configuration, 'location'), [
        { key: functionReference('destination'), label: 'destination()', category: 'Functions', description: '' },
        { key: globalStatReference('destination'), label: 'destination', category: 'Global Stats', description: 'Where to meet' },
    ]);
    assert.deepEqual(valuePickerOptions(configuration, 'actor'), []);
    assert.deepEqual(valuePickerOptions(undefined, 'text'), []);
});

test('all global stat source types resolve save values or stat defaults, ignoring legacy configuration overrides', () => {
    const { stage, configuration, save } = fixture();
    const cases: [StatType, StatValue, StatValue][] = [
        ['number', 3, 4], ['text', 'star', 'favorite'], ['boolean', false, true],
        ['option', 'first', 'second'], ['optionList', ['first'], ['second']],
        ['actor', 'a', 'b'], ['actorList', ['a'], ['b']],
        ['item', 'item', 'other-item'], ['itemList', ['item'], ['other-item']],
        ['location', 'place', 'other-place'], ['locationList', ['place'], ['other-place']],
    ];
    for (const [type, initial, current] of cases) {
        const source = stat(`source-${type}`, type, { default: initial, options: [
            { id: 'first', name: 'First', description: '' }, { id: 'second', name: 'Second', description: '' },
        ] });
        configuration.globalStats.push(source);
        const reference = globalStatReference(source.id);
        const target = stat(`target-${type}`, type, { default: reference, options: source.options });
        configuration.globalStats.push(target);
        configuration.globalStatValues[target.id] = reference;
        assert.equal(cloneStat(target).default, reference, type);
        assert.equal(normalizeStatValue(undefined, target), reference, type);
        assert.equal(normalizeStatValue(reference, target), reference, type);
        assert.deepEqual(stage.readStatValue(undefined, target), initial, type);
        configuration.globalStatValues[source.id] = current;
        assert.deepEqual(stage.resolveValue(reference, type), initial, type);
        save.globalStatValues![source.id] = initial;
        assert.deepEqual(stage.resolveValue(reference, type), initial, type);
        save.globalStatValues![source.id] = current;
        assert.deepEqual(stage.readStatValue(reference, target), current, type);
        assert.equal(target.default, reference, type);
    }
    const portable = JSON.parse(JSON.stringify(buildPortableGameConfiguration(configuration)));
    assert.equal(Object.hasOwn(portable, 'globalStatValues'), false);
});

test('global sources expand scalar and list values alongside functions and literals without mutating storage', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('actor', 'actor', 'return "b";')];
    configuration.globalStats.push(stat('leader', 'actor', { default: functionReference('actor') }));
    save.globalStatValues!.Party = ['a', globalStatReference('leader')];
    const stored = ['literal', globalStatReference('Party'), functionReference('actor'), globalStatReference('leader'), 'last'];
    const before = JSON.stringify(stored);
    assert.deepEqual(stage.resolveValue(stored, 'actorList'), ['literal', 'a', 'b', 'b', 'b', 'last']);
    assert.equal(JSON.stringify(stored), before);
    assert.deepEqual(save.globalStatValues!.Party, ['a', globalStatReference('leader')]);
    configuration.functions[0].script = 'return "a";';
    assert.deepEqual(stage.resolveValue(globalStatReference('Party'), 'actorList'), ['a', 'a']);
    const alternateSave = { ...save, globalStatValues: { Party: ['b'] } };
    assert.deepEqual(stage.resolveValue(globalStatReference('Party'), 'actorList', alternateSave), ['b']);
    assert.deepEqual(stage.resolveValue([], 'actorList'), []);
    configuration.functions[0].script = 'set("Score", 9); return "b";';
    assert.throws(() => stage.resolveValue(globalStatReference('leader'), 'actor'), /read-only/);
    assert.equal(save.globalStatValues!.Score, 2);
});

test('option lists preserve global references and use their evaluated IDs as active choices', () => {
    const { stage, configuration, save } = fixture();
    const choices = configuration.globalStats.find(stat => stat.id === 'Choices')!;
    configuration.globalStats.push(
        stat('active', 'optionList', { default: ['second-2'], options: choices.options }),
        stat('selected', 'option', { default: 'first', options: choices.options }),
    );
    const stored = [globalStatReference('active'), globalStatReference('selected')];
    save.globalStatValues!.Choices = stored;
    assert.deepEqual(normalizeStatValue(stored, choices), stored);
    const option = stat('selection', 'option', { optionSourceStatId: 'Choices' });
    const resolveChoices = () => resolveAvailableStatOptions(option, undefined, {
        sourceStats: configuration.globalStats, globalStatValues: save.globalStatValues,
        resolveValue: (value, type) => stage.resolveValue(value, type),
    }).map(option => option.id);
    assert.deepEqual(stage.readStatValue(stored, choices), ['second-2', 'first']);
    assert.deepEqual(resolveChoices(), ['first', 'second-2']);
    save.globalStatValues!.active = [];
    assert.deepEqual(resolveChoices(), ['first']);
    assert.deepEqual(save.globalStatValues!.Choices, stored);
});

test('option and optionList stats source their options from regular option stats', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(
        stat('Mood', 'option', { default: 'happy', options: [
            { id: 'happy', name: 'Happy', description: '' },
            { id: 'sad', name: 'Sad', description: '' },
        ] }),
        stat('Outlook', 'option', { optionSourceStatId: 'Choices' }),
    );
    const context = {
        sourceStats: configuration.globalStats, globalStatValues: save.globalStatValues,
        resolveValue: (value: unknown, type: StatType) => stage.resolveValue(value, type),
    };
    const mood = configuration.globalStats.find(candidate => candidate.id === 'Mood');
    save.globalStatValues!.Mood = 'sad';
    // A non-list source contributes its full pool; its single selected value does not restrict availability.
    for (const sourced of [stat('selection', 'option', { optionSourceStatId: 'Mood' }),
        stat('selections', 'optionList', { optionSourceStatId: 'Mood' })]) {
        assert.deepEqual(resolveStatOptionPool(sourced, context).map(option => option.id), ['happy', 'sad'], sourced.type);
        assert.deepEqual(resolveAvailableStatOptions(sourced, undefined, context).map(option => option.id), ['happy', 'sad'], sourced.type);
        assert.equal(sharesOptionPool(sourced, mood, context), true, sourced.type);
    }
    // An optionList's active-list filter still applies through an intermediate option-stat source.
    const chained = stat('chained', 'option', { optionSourceStatId: 'Outlook' });
    assert.deepEqual(resolveStatOptionPool(chained, context).map(option => option.id), ['first', 'second-2']);
    save.globalStatValues!.Choices = ['second-2'];
    assert.deepEqual(resolveAvailableStatOptions(chained, undefined, context).map(option => option.id), ['second-2']);
    assert.equal(sharesOptionPool(chained, mood, context), false);
});

test('missing, incompatible, and cyclic global stat references fail explicitly', () => {
    const { stage, configuration, save } = fixture();
    assert.throws(() => stage.resolveValue(globalStatReference('missing'), 'actor'), /Unknown global stat reference/);
    assert.throws(() => stage.resolveValue(globalStatReference('Party'), 'location'), /has type actorList, not location/);
    assert.throws(() => stage.resolveValue([globalStatReference('Score')], 'actorList'), /has type number, not actor/);
    save.globalStatValues!.Score = globalStatReference('Score');
    assert.throws(() => stage.resolveValue(globalStatReference('Score'), 'number'), /cyclic global stat reference/);
    configuration.globalStats.push(stat('other', 'number', { default: globalStatReference('Score') }));
    save.globalStatValues!.Score = globalStatReference('other');
    assert.throws(() => stage.resolveValue(globalStatReference('Score'), 'number'), /cyclic global stat reference/);
    save.globalStatValues!.Party = ['a', globalStatReference('Party')];
    assert.throws(() => stage.resolveValue(globalStatReference('Party'), 'actorList'), /cyclic global stat reference/);
    configuration.functions = [typedFunction('cycle', 'number', 'return get("Score");')];
    save.globalStatValues!.Score = functionReference('cycle');
    assert.throws(() => stage.resolveValue(globalStatReference('Score'), 'number'), /cyclic function reference/);
    save.globalStatValues!.Score = globalStatReference('other');
    assert.throws(() => stage.resolveValue(functionReference('cycle'), 'number'), /cyclic global stat reference/);
    configuration.functions.push(typedFunction('bad-result', 'actor', 'return "globalStat:Party";'));
    assert.throws(() => stage.resolveValue(functionReference('bad-result'), 'actor'), /Expected a actor function result/);
    for (let index = 0; index < 9; index++) {
        configuration.globalStats.push(stat(`chain-${index}`, 'actor', { default: index < 8 ? globalStatReference(`chain-${index + 1}`) : 'a' }));
    }
    assert.throws(() => stage.resolveValue(globalStatReference('chain-0'), 'actor'), /Maximum value reference depth exceeded/);
});

test('global references are snapshotted by writes and initialization', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(stat('base', 'number', { default: 3 }));
    const source = globalStatReference('base');
    const target = stat('target', 'number', { default: source });
    assert.equal(buildInitialGlobalStatValues([target], {}, stage.getScheduleContext(save)).target, 3);
    assert.equal(resolveInitialActorStatValue(target, { value: source, modifiers: [] }, stage.getScheduleContext(save)), 3);
    stage.saveGame = () => {};
    stage.runControlActions(new Control({ actions: [{
        id: 'write', targetType: 'global', targetId: '', statId: 'Score', operation: 'set', value: source,
    }] }));
    assert.equal(save.globalStatValues!.Score, 3);
    assert.deepEqual(stage.testFunction(gameFunction('return get("Score");')), { value: 3, errors: [] });
    stage.runControlActions(new Control({ actions: [{
        id: 'adjust', targetType: 'global', targetId: '', statId: 'Score', operation: 'adjust', value: source,
    }] }));
    assert.equal(save.globalStatValues!.Score, 6);
});

test('recurring set rules snapshot mixed lists for every owner and reevaluate on the next trigger', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('cast', 'actorList', 'return get("Score") > 1 ? ["a"] : ["b"];')];
    configuration.globalStats.push(stat('source', 'actorList', { default: [] }));
    save.globalStatValues!.source = ['b'];
    let calls = 0;
    const resolveValue = stage.resolveValue.bind(stage);
    stage.resolveValue = (...args) => {
        if (args[0] === functionReference('cast')) calls++;
        return resolveValue(...args);
    };
    const value = ['literal', globalStatReference('source'), functionReference('cast'), 'last'];
    configuration.statUpdateRules = [{
        id: 'snapshot', conditions: [], updates: (['global', 'actor', 'location', 'item'] as const).map(targetType => ({
            id: targetType, targetType, targetId: 'any', statId: 'Party', operation: 'set', value,
        })),
    }];
    save.currentDate = '2026-10-08';
    save.currentTimeOfDay = 'afternoon';
    stage['applyStatUpdateRules'](save, save.currentDate, 'morning');
    assert.equal(calls, 5);
    const expected = ['literal', 'b', 'a', 'last'];
    const owners = [save.globalStatValues!, save.actors.a.statMap, save.actors.b.statMap,
        save.atlas.place.statMap, save.inventory[0].statMap];
    owners.forEach(values => assert.deepEqual(values.Party, expected));
    save.globalStatValues!.source = ['a'];
    save.globalStatValues!.Score = 1;
    const party = configuration.globalStats.find(stat => stat.id === 'Party')!;
    owners.forEach(values => assert.deepEqual(stage.readStatValue(values.Party, party), expected));
    assert.equal(calls, 5);
    save.currentTimeOfDay = 'evening';
    stage['applyStatUpdateRules'](save, save.currentDate, 'afternoon');
    assert.equal(calls, 10);
    owners.forEach(values => assert.deepEqual(values.Party, ['literal', 'a', 'b', 'last']));
    assert.deepEqual(value, ['literal', 'globalStat:source', 'function:cast', 'last']);
    save.globalStatValues!.source.push('new');
    assert.deepEqual(save.globalStatValues!.Party, ['literal', 'a', 'b', 'last']);
});

test('default, selected, and conditional initial values are evaluated once and persisted as snapshots', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('cast', 'actorList', 'return get("Party");')];
    const source = functionReference('cast');
    const definitions = [
        stat('defaulted', 'actorList', { default: ['literal', source] }),
        stat('selected', 'actorList'),
        stat('conditional', 'actorList', { defaultValueRules: [{ id: 'rule', value: [source], conditions: [] }] }),
    ];
    let calls = 0;
    const resolveValue = stage.resolveValue.bind(stage);
    stage.resolveValue = (...args) => {
        if (args[0] === source) calls++;
        return resolveValue(...args);
    };
    const initialized = buildInitialGlobalStatValues(definitions, { selected: [source] }, stage.getScheduleContext(save));
    assert.equal(calls, 3);
    const initialParty = [...save.globalStatValues!.Party as string[]];
    save.globalStatValues!.Party = ['changed'];
    for (const definition of definitions) {
        const expected = definition.id === 'defaulted' ? ['literal', ...initialParty] : initialParty;
        assert.deepEqual(stage.readStatValue(initialized[definition.id], definition), expected);
        assert.deepEqual(stage.readStatValue(initialized[definition.id], definition), expected);
    }
    assert.equal(calls, 3);
    assert.deepEqual(definitions[0].default, ['literal', source]);
});

test('direct and script assignments snapshot sources and reject invalid sources before writing', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('cast', 'actorList', 'return get("Party");')];
    configuration.globalStats.push(stat('copy', 'actorList'));
    configuration.actorStats.push(stat('copy', 'actorList'));
    stage.saveGame = () => {};
    stage.setGlobalStatValue('copy', [functionReference('cast')]);
    const originalParty = [...save.globalStatValues!.Party as string[]];
    save.globalStatValues!.Party = ['a'];
    assert.deepEqual(save.globalStatValues!.copy, originalParty);
    const result = stage.testFunction(gameFunction(`
        set("copy", ["literal", "globalStat:Party", "function:cast"]);
        getActor("Same name").set("copy", ["globalStat:Party"]);
        set("Party", ["b"]);
        return [get("copy"), getActor("Same name").get("copy")];
    `));
    assert.deepEqual(result, { value: [['literal', 'a', 'a'], ['a']], errors: [] });
    assert.throws(() => stage.setGlobalStatValue('copy', [functionReference('missing')]), /Unknown function reference/);
    assert.deepEqual(save.globalStatValues!.copy, originalParty);
});

test('configuration updates preserve typed entity values, seed defaults, and remove stale IDs', () => {
    const cases: [StatType, StatValue][] = [
        ['number', 5], ['text', 'hello'], ['boolean', false],
        ['option', 'first'], ['optionList', ['first']],
        ['actor', 'b'], ['actorList', ['a', 'b']],
        ['item', 'item'], ['itemList', ['item']],
        ['location', 'place'], ['locationList', ['place']],
    ];
    for (const sync of ['syncActorStats', 'syncLocationStats', 'syncItemStats'] as const) {
        const { stage, save, configuration } = fixture();
        stage.saveData = { configuration, saves: [save], lastSaveSlot: 0 };
        const definitions = cases.map(([type, value]) => stat(type, type, {
            default: value, options: [{ id: 'first', name: 'First', description: '' }],
        }));
        configuration.actorStats = configuration.locationStats = configuration.itemStats = definitions;
        const entity = sync === 'syncActorStats' ? save.actors.b
            : sync === 'syncLocationStats' ? save.atlas.place : save.inventory[0];
        entity.statMap = { stale: 42, boolean: true, number: 8, actorList: ['b'] };
        stage.updateConfiguration({ actorStats: definitions, locationStats: definitions, itemStats: definitions });
        const expected = {
            ...Object.fromEntries(cases),
            boolean: true, number: 8, actorList: ['b'],
        };
        assert.deepEqual(entity.statMap, expected, sync);
        stage.updateConfiguration({});
        assert.deepEqual(entity.statMap, expected, `${sync} is stable on repeated synchronization`);
    }
});

test('global default rules keep first-match ordering, normalization, and fallback behavior', () => {
    const definition = stat('Score', 'number', { default: 3, min: 0, max: 10, defaultValueRules: [
        { id: 'skip', value: 1, conditions: [[{ type: 'globalStat', statId: 'Flag', comparison: 'equals', value: true }]] },
        { id: 'match', value: 20, conditions: [] },
        { id: 'later', value: 4, conditions: [] },
    ] });
    assert.equal(resolveStatValueRule(definition.defaultValueRules, definition, { globalStatValues: { Flag: false } }), 10);
    assert.equal(buildInitialGlobalStatValues([definition]).Score, 10);
    assert.equal(buildInitialGlobalStatValues([definition], { Score: 6 }).Score, 6);
    definition.defaultValueRules = definition.defaultValueRules!.slice(0, 1);
    assert.equal(resolveStatValueRule(definition.defaultValueRules, definition, { globalStatValues: { Flag: false } }), undefined);
    assert.equal(buildInitialGlobalStatValues([definition]).Score, 3);
});

test('actor context retains ordinary stats and conditional LLM visibility', () => {
    const { stage, save, configuration } = fixture();
    configuration.actorStats = [
        stat('Score', 'number', { llmSees: { value: true, conditions: [] } }),
        stat('Party', 'actorList', { llmSees: { value: true, conditions: [] } }),
        stat('Hidden', 'text', { llmSees: { value: false, conditions: [] } }),
    ];
    save.actors.a.statMap.Hidden = 'secret';
    const context = buildActorContext(save.actors.a, '', stage, ['stats']).format();
    assert.match(context, /Score: 2/);
    assert.match(context, /Party: Same name/);
    assert.doesNotMatch(context, /Hidden|secret|Stats Toward Others/);
    assert.doesNotMatch(buildActorContext(save.actors.a, '', stage, ['summary']).format(), /Score|Party/);
});

test('actor context optionally includes the resolved scheduled location', () => {
    const { stage, save, configuration } = fixture();
    const actor = save.actors.b;
    configuration.globalStats.push(stat('destination', 'location', { default: 'place' }));
    actor.schedule = { [globalStatReference('destination')]: [] };
    assert.match(buildActorContext(actor, '', stage, ['location']).format(), /<Location>\s*Town\s*<\/Location>/);
    assert.doesNotMatch(buildActorContext(actor, '', stage).format(), /<Location>/);
    save.globalStatValues!.destination = '';
    assert.doesNotMatch(buildActorContext(actor, '', stage, ['location']).format(), /<Location>/);
    actor.schedule = { place: [], unavailable: [] };
    assert.doesNotMatch(buildActorContext(actor, '', stage, ['location']).format(), /<Location>/);
    actor.schedule = {};
    assert.doesNotMatch(buildActorContext(actor, '', stage, ['location']).format(), /<Location>/);
});

test('actor stat visibility can depend on the variable actor role', () => {
    const { stage, save, configuration } = fixture();
    save.actors.a.role = 'Ranger';
    configuration.actorStats = [stat('Score', 'number', {
        llmSees: { value: true, conditions: [[{
            type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'role',
            comparison: 'equals', value: 'Ranger',
        }]] },
    })];
    assert.match(buildActorContext(save.actors.a, '', stage, ['stats']).format(), /Score: 2/);
    save.actors.a.role = 'Scholar';
    assert.doesNotMatch(buildActorContext(save.actors.a, '', stage, ['stats']).format(), /Score: 2/);
});

test('synchronizing legacy saves materializes references once for global and entity stats', () => {
    const { stage, configuration, save } = fixture();
    configuration.functions = [typedFunction('cast', 'actorList', 'return get("Score") > 1 ? ["a"] : ["b"];')];
    const source = [functionReference('cast')];
    const owners = [save.globalStatValues!, save.actors.a.statMap, save.atlas.place.statMap, save.inventory[0].statMap];
    owners.forEach(values => { values.Party = [...source]; });
    for (const sync of ['syncGlobalStats', 'syncActorStats', 'syncLocationStats', 'syncItemStats'] as const) {
        stage[sync](save);
    }
    save.globalStatValues!.Score = 1;
    for (const sync of ['syncGlobalStats', 'syncActorStats', 'syncLocationStats', 'syncItemStats'] as const) {
        stage[sync](save);
    }
    assert.deepEqual(save.globalStatValues!.Party, ['a']);
    assert.deepEqual(save.actors.a.statMap.Party, ['a']);
    assert.deepEqual(save.atlas.place.statMap.Party, ['a']);
    assert.deepEqual(save.inventory[0].statMap.Party, ['a']);
});

test('conditions, schedules, skits, and calendar events read global references at use time', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(
        stat('destination', 'location', { default: 'place' }),
        stat('leader', 'actor', { default: 'a' }),
        stat('cast', 'actorList', { default: ['b'] }),
        stat('directions', 'text', { default: 'Meet at dusk' }),
    );
    const context = { ...stage.getScheduleContext(save), currentActor: save.actors.a };
    assert.equal(evaluateCondition({ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: globalStatReference('leader') }, context), true);
    const actor = new Actor({ id: 'scheduled', schedule: { [globalStatReference('destination')]: [] } });
    assert.equal(resolveActorSchedule(actor, context), 'place');
    const skit = stage['createStatUpdateSkit'](save, skitAction({
        locationId: globalStatReference('destination'), actorIds: [globalStatReference('cast')], guidance: globalStatReference('directions'),
    }));
    assert.equal(skit.initialLocationId, 'place');
    assert.deepEqual(skit.initialActors, ['b']);
    assert.equal(skit.guidance, 'Meet at dusk');
    const event: CalendarEvent = {
        id: 'event', name: 'Event', date: '2026-10-08', duration: ['morning'],
        locationId: globalStatReference('destination'), actorIds: [globalStatReference('leader'), globalStatReference('cast')],
        description: 'Description', guidance: 'Guidance', mandatory: false,
    };
    const stored = stage['normalizeCalendarEventForSave'](event, save);
    assert.equal(stored.locationId, event.locationId);
    assert.deepEqual(stored.actorIds, event.actorIds);
    assert.deepEqual(stage.resolveCalendarEvent(stored).actorIds, ['a', 'b']);
    save.globalStatValues!.leader = 'b';
    assert.deepEqual(stage.resolveCalendarEvent(stored).actorIds, ['b', 'b']);
    assert.equal(stage.resolveCalendarEvent(stored).locationId, 'place');
});

test('icon stats normalize as text and interchange with text-typed sources', () => {
    const mood = stat('Mood', 'icon', { default: 'star' });
    assert.equal(resolveStatDefault(mood), 'star');
    assert.equal(resolveStatDefault({ ...mood, default: 0 }), '');
    assert.equal(normalizeStatValue('favorite', mood), 'favorite');
    assert.equal(normalizeStatValue(undefined, mood), 'star');
    assert.equal(normalizeStatValue(7, mood), 'star');
    const { stage, save, configuration } = fixture();
    configuration.globalStats = [...configuration.globalStats, mood];
    save.globalStatValues!.Mood = 'favorite';
    const iconSource: GameFunction = { ...gameFunction("return 'heart';"), id: 'icon-source', name: 'Icon source', returnType: 'text' };
    configuration.functions = [iconSource];
    assert.equal(stage.resolveValue(functionReference(iconSource.id), 'icon'), 'heart');
    assert.equal(stage.resolveValue(globalStatReference('Mood'), 'icon'), 'favorite');
    assert.equal(stage.resolveValue(globalStatReference('Mood'), 'text'), 'favorite');
    assert.throws(() => stage.resolveValue(globalStatReference('Score'), 'icon'), /has type number, not icon/);
    assert.deepEqual(valuePickerOptions(configuration, 'icon').map(option => option.key),
        [functionReference('icon-source'), globalStatReference('Mood')]);
    assert.ok(valuePickerOptions(configuration, 'text').map(option => option.key).includes(globalStatReference('Mood')));
});
