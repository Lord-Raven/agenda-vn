import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { Box } from '@mui/material';
import { buildPortableGameConfiguration, GameConfiguration, SaveType, Stage } from '../src/Stage';
import { Actor, ACTOR_SCHEDULE_UNAVAILABLE } from '../src/content/Actor';
import { Item } from '../src/content/Item';
import { Location } from '../src/content/Location';
import { cloneStat, Stat, StatType, StatValue } from '../src/content/Stat';
import { DEFAULT_UI_SETTINGS } from '../src/content/Style';
import { cloneListSection, contentStatReference, Screen, createListSection, parseContentStatReference, listContentKind, ListSection } from '../src/content/Screen';
import { boundStatReference, functionReference, globalStatReference, HEADER_VARIABLE_VALUE, movedContentValue, GameFunction } from '../src/content/Function';
import { ConditionCollection, variableContentValue } from '../src/content/Condition';
import { buildListContentPages, ListCardDetail } from '../src/screens/ListScreenView';
import { ContentCardList, ContentCardView } from '../src/components/ContentCardList';
import { cardControlOptions, ListSectionsEditor, listContentSourceOptions, listDetailOptions, listHeaderSourceOptions, contentDetailSourceOptions } from '../src/components/ListSectionsEditor';
import { TooltipProvider } from '../src/components/TooltipContext';
import { ControlDetailPanel } from '../src/screens/ControlDetailPanel';
import { Control, controlReference } from '../src/content/Control';
import { ScreenDetailPanel } from '../src/screens/ScreenDetailPanel';
import { StatValueInput } from '../src/components/StatValueInput';
import { HeaderVariableContext } from '../src/components/VariableContentContext';
import { ConditionEditor } from '../src/components/ConditionEditor';
import { SearchableOptionPicker } from '../src/components/SearchableOptionPicker';
import { CardActionContext, ContentCardControl } from '../src/components/ContentCardControl';
import { OutcomeEditor } from '../src/components/OutcomeEditor';
import { GameManagementPanel } from '../src/screens/GameManagementPanel';
import { ActorCard } from '../src/components/ActorCard';
import { ColorPickerInput, NamePlate } from '../src/components/UiComponents';
import { DragDropDisplay } from '../src/components/DragDropDisplay';
import { ControlDock } from '../src/components/ControlDock';
import { GlobalStatBar } from '../src/components/GlobalStatBar';

const stat = (id: string, type: StatType, defaultValue: StatValue, extra: Partial<Stat> = {}): Stat => cloneStat({
    id, name: id, type, guidance: '', default: defaultValue,
    llmSees: { value: false, conditions: [] }, llmMaintained: { value: false, conditions: [] }, ...extra,
});

const fixture = () => {
    const actors = [
        new Actor({ id: 'alice', name: 'Alice', themeColor: '#ff0000', statMap: { Mood: 3, Team: 'red' } }),
        new Actor({ id: 'bob', name: 'Bob', statMap: { Mood: 5, Team: 'blue' } }),
        new Actor({ id: 'gone', name: 'Gone', active: false, statMap: { Team: 'red' } }),
    ];
    const item = new Item({ id: 'sword', name: 'Sword', description: '' });
    const location = new Location({ id: 'park', name: 'Park', description: '' });
    const functions: GameFunction[] = [
        { id: 'teams', name: 'Teams', description: '', returnType: 'textList', script: "return ['red', 'blue', 'green'];" },
        {
            id: 'members', name: 'Members', description: '', returnType: 'actorList',
            script: "return ['alice', 'bob', 'gone'].filter(id => id !== 'gone' && (arg('Team') === 'red' ? id === 'alice' : arg('Team') === 'blue' ? id === 'bob' : false)).concat(arg('Team') === 'red' ? ['gone', 'alice'] : []);",
            parameters: [stat('Team', 'text', '')],
        },
        {
            id: 'label', name: 'Label', description: '', returnType: 'text',
            script: "return `${arg('Team')}:${arg('Who')}`;",
            parameters: [stat('Who', 'actor', ''), stat('Team', 'text', '')],
        },
        { id: 'greeting', name: 'Greeting', description: '', returnType: 'text', script: "return 'Hello';" },
        { id: 'macro-teams', name: 'Macro Teams', description: '', returnType: 'textList', script: "return ['{{Title}}', '{{Greeting}}'];" },
        { id: 'unrelated', name: 'Unrelated', description: '', returnType: 'number', script: 'return 1;' },
    ];
    const actorStats = [stat('Mood', 'number', 0), stat('Team', 'text', '')];
    const configuration: GameConfiguration = {
        actors, items: [item], locations: [location], screens: [], universalSchedule: {},
        lorebook: [], calendarEvents: [], actorStats, itemStats: [], locationStats: [],
        globalStats: [stat('Title', 'text', 'Squad'), stat('Crew', 'actorList', ['bob'])],
        globalStatValues: {}, statUpdateRules: [], functions,
        controls: [], uiSettings: DEFAULT_UI_SETTINGS, title: '', titleImageUrl: '', titleImagePrompt: '',
        backgroundImageUrl: '', backgroundImagePrompt: '', startingDate: '2026-10-08',
        artStyle: '', creatorNotes: '', versionNotes: '', castActorIds: [], slideshowLocationIds: [],
        dateMode: 'calendar', timeMode: 'timeOfDay', useEvents: true,
    };
    const save: SaveType = {
        playerId: '', actors: Object.fromEntries(actors.map(actor => [actor.id, actor])),
        atlas: { park: location }, inventory: [item], screens: [], universalSchedule: {},
        timeline: [], timestamp: 0, globalStatValues: { Title: 'Squad', Crew: ['bob'] },
    };
    const stage: Stage = Object.create(Stage.prototype);
    stage.getConfiguration = () => configuration;
    stage.getSave = () => save;
    stage.saveGame = () => {};
    stage.getSkitConditionState = () => undefined;
    stage.getCurrentLocationEvent = () => null;
    return { stage, configuration, save };
};

const dragDropFixture = () => {
    const result = fixture();
    const { configuration } = result;
    configuration.actorStats.push(stat('Contents', 'actorList', ['bob']));
    configuration.functions.push(
        { id: 'drag', name: 'Drag', description: '', returnType: 'void', parameters: [stat('Owner', 'actor', ''), stat('Moved', 'actor', '')],
            script: "set('Title', get('Title') + ':drag:' + arg('Moved')); getActor('Alice').set('Contents', []);" },
        { id: 'drop', name: 'Drop', description: '', returnType: 'void',
            parameters: [stat('Owner', 'actor', ''), stat('Moved', 'actor', ''), stat('Header', 'text', '')],
            script: "set('Title', getActor('Alice').get('Contents').join(',') + ':drop:' + arg('Moved') + ':' + arg('Owner') + ':' + arg('Header'));" },
        { id: 'validate', name: 'Validate', description: '', returnType: 'boolean', parameters: [stat('Owner', 'actor', ''), stat('Moved', 'actor', '')],
            script: "return arg('Owner') === 'alice' && arg('Moved') === 'bob';" },
    );
    const source = new Control({ type: 'dragDropDisplay', contentType: 'actor', name: 'Source', displaySource: contentStatReference('actor', 'Contents'),
        onDragActions: [{ id: 'drag-action', kind: 'function', functionId: 'drag', args: { Owner: variableContentValue('actor'), Moved: movedContentValue('actor') } }] });
    const target = new Control({ type: 'dragDropDisplay', contentType: 'actor', name: 'Target', displaySource: contentStatReference('actor', 'Contents'),
        onDropActions: [{ id: 'drop-action', kind: 'function', functionId: 'drop', args: { Owner: variableContentValue('actor'), Moved: movedContentValue('actor'), Header: HEADER_VARIABLE_VALUE } }],
        dropValidityConditions: [[{ type: 'function',
            reference: functionReference('validate', { Owner: variableContentValue('actor'), Moved: movedContentValue('actor') }),
            comparison: 'equals', value: true }]] });
    configuration.controls.push(source, target);
    return { ...result, source: { control: source, kind: 'actor' as const, id: 'alice', header: 'Source' },
        target: { control: target, kind: 'actor' as const, id: 'alice', header: 'Receiver' } };
};

for (const isVerticalLayout of [false, true]) {
    test(`header actions share the first non-empty top bar row (vertical: ${isVerticalLayout})`, () => {
        const { stage, configuration } = fixture();
        const first = new Control({ type: 'button', label: 'First action' });
        const second = new Control({ type: 'button', label: 'Second action' });
        const emptyBar = new Control({ id: 'empty', type: 'bar', barOrientation: 'top', barControls: [] });
        const firstBar = new Control({ id: 'first', type: 'bar', barOrientation: 'top', barControls: [controlReference(first.id)] });
        const secondBar = new Control({ id: 'second', type: 'bar', barOrientation: 'top', barControls: [controlReference(second.id)] });
        configuration.controls.push(first, second, emptyBar, firstBar, secondBar);
        const render = () => create(<GlobalStatBar stage={() => stage} isVerticalLayout={isVerticalLayout}
            buttons={<button data-header-action>Menu</button>} />);
        const renderer = render();
        const boxes = renderer.root.findAllByType(Box);
        const firstRow = boxes.find(box => Array.isArray(box.props.children)
            && box.props.children.some((child: React.ReactElement) => child?.props?.['data-bar-control'] === 'first'));
        assert.ok(firstRow);
        assert.equal(firstRow.props.sx.display, 'flex');
        assert.equal(firstRow.props.sx.alignItems, 'flex-start');
        assert.equal(firstRow.findAllByProps({ 'data-header-action': true }).length, 1);
        assert.equal(firstRow.findAllByProps({ 'data-bar-control': 'second' }).length, 0);
        const bar = boxes.find(box => box.props['data-bar-control'] === 'first');
        assert.equal(bar?.props.sx.minWidth, 0);
        assert.equal(bar?.props.sx.flexWrap, 'wrap');
        assert.equal(boxes.some(box => box.props['data-bar-control'] === 'empty'), false);
        assert.ok(boxes.some(box => box.props['data-bar-control'] === 'second'));
        renderer.unmount();

        configuration.controls = [emptyBar];
        const withoutBars = render();
        assert.equal(withoutBars.root.findAllByProps({ 'data-header-action': true }).length, 1);
        assert.equal(withoutBars.root.findAllByProps({ 'data-bar-control': 'empty' }).length, 0);
        withoutBars.unmount();
    });
}

test('bars render global controls and matching content displays with their selected context', () => {
    const { stage, configuration, save, source, target } = dragDropFixture();
    const display = new Control({ type: 'statDisplay', contentType: 'actor', label: 'Mood display',
        displaySource: contentStatReference('actor', 'Mood'),
        availabilityConditions: [[{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'greaterThan', value: 2 }]] });
    const editor = new Control({ type: 'statEditor', statId: 'Title', label: 'Global editor' });
    const global = new Control({ type: 'statDisplay', statId: 'Title', label: 'Global display' });
    const bar = new Control({ type: 'bar', barOrientation: 'bottom', barContent: { kind: 'actor', id: 'alice' },
        barControls: [display, global, source.control, editor, target.control].map(control => controlReference(control.id)) });
    configuration.controls.push(display, editor, global, bar);
    const render = () => renderToStaticMarkup(<ControlDock stage={() => stage} />);
    const html = render();
    assert.match(html, /Mood display/);
    assert.match(html, />3</);
    assert.match(html, /Global display/);
    assert.match(html, /Global editor/);
    assert.match(html, new RegExp(`data-drag-drop-display="${source.control.id}"`));
    assert.match(html, new RegExp(`data-drag-drop-display="${target.control.id}"`));
    assert.ok(html.indexOf('Mood display') < html.indexOf('Global display'));
    assert.equal(stage.canReceiveContentDrop({ ...target, id: bar.barContent!.id }, 'actor', 'bob'), true);

    save.actors.alice.statMap.Mood = 1;
    assert.doesNotMatch(render(), /Mood display/);
    bar.barContent = { kind: 'item', id: 'sword' };
    const mismatched = render();
    assert.doesNotMatch(mismatched, /Mood display|data-drag-drop-display/);
    assert.match(mismatched, /Global display/);
    assert.match(mismatched, /Global editor/);
    bar.barContent = { kind: 'actor', id: 'missing' };
    assert.doesNotMatch(render(), /data-drag-drop-display/);
    assert.match(render(), /Global display/);
    bar.barContent = undefined;
    assert.doesNotMatch(render(), /Mood display|data-drag-drop-display/);
    assert.match(render(), /Global editor/);
});

for (const kind of ['actor', 'item', 'location'] as const) {
    test(`top bars bind ${kind} content to stat displays`, () => {
        const { stage, configuration, save } = fixture();
        const id = kind === 'actor' ? 'alice' : kind === 'item' ? 'sword' : 'park';
        const entity = kind === 'actor' ? save.actors[id] : kind === 'item' ? save.inventory[0] : save.atlas[id];
        const stats = kind === 'actor' ? configuration.actorStats : kind === 'item' ? configuration.itemStats : configuration.locationStats;
        stats.push(stat('BarValue', 'text', 'default'));
        entity.statMap.BarValue = `value from ${kind}`;
        const display = new Control({ type: 'statDisplay', contentType: kind, label: 'Context value',
            displaySource: contentStatReference(kind, 'BarValue') });
        const bar = new Control({ type: 'bar', barOrientation: 'top', barContent: { kind, id },
            barControls: [controlReference(display.id)] });
        configuration.controls.push(display, bar);
        assert.match(renderToStaticMarkup(<ControlDock stage={() => stage} orientation="top" />), new RegExp(`value from ${kind}`));
    });
}

test('bar editor offers all supported controls and saves optional content context', () => {
    const { stage, configuration, source } = dragDropFixture();
    const bar = new Control({ type: 'bar' });
    const display = new Control({ type: 'statDisplay', contentType: 'actor', name: 'Actor display' });
    const global = new Control({ type: 'statDisplay', name: 'Global display' });
    const editor = new Control({ type: 'statEditor', name: 'Editor' });
    configuration.controls.push(bar, display, global, editor);
    stage.updateConfiguration = updates => { Object.assign(configuration, updates); };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} } });
    let renderer: ReturnType<typeof create> | undefined;
    try {
        act(() => { renderer = create(<ControlDetailPanel control={bar} stage={() => stage} />); });
        const options = renderer!.root.findByProps({ title: 'Choose bar controls' }).props.options;
        for (const control of [display, global, editor, source.control]) {
            assert.ok(options.some((option: { key: string }) => option.key === controlReference(control.id)));
        }
        assert.equal(options.find((option: { key: string }) => option.key === controlReference(source.control.id)).category, 'Drag and Drops');
        act(() => renderer!.root.findByProps({ title: 'Choose bar controls' }).props.onChange([controlReference(source.control.id), controlReference(global.id)]));
        act(() => renderer!.root.findByProps({ id: `bar-content-kind-${bar.id}` }).props.onChange({ target: { value: 'actor' } }));
        act(() => renderer!.root.findByProps({ title: 'Choose bar content' }).props.onChange('alice'));
        act(() => renderer!.unmount());
        renderer = undefined;
        assert.deepEqual(configuration.controls.find(control => control.id === bar.id)!.barContent, { kind: 'actor', id: 'alice' });
        assert.deepEqual(configuration.controls.find(control => control.id === bar.id)!.barControls, [controlReference(source.control.id), controlReference(global.id)]);
        assert.deepEqual(new Control(JSON.parse(JSON.stringify(configuration.controls.find(control => control.id === bar.id)))).barContent, { kind: 'actor', id: 'alice' });
    } finally {
        if (renderer) act(() => renderer?.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('drag/drop runs the receiver before the source and passes moved content, owner, and header arguments', () => {
    const { stage, save, source, target } = dragDropFixture();
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), true);
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(save.globalStatValues.Title, 'bob:drop:bob:alice:Receiver:drag:bob');
    assert.deepEqual(save.actors.alice.statMap.Contents, []);
});

test('card and drop actions copy bound entity stats into globals', () => {
    const { stage, save, configuration, source, target } = dragDropFixture();
    configuration.globalStats.push(stat('Selected Mood', 'number', 0));
    const card = new Control({ type: 'card', contentType: 'actor', actions: [
        { id: 'copy', kind: 'stat', targetType: 'global', targetId: 'any', statId: 'Selected Mood', operation: 'set',
            value: `{{${JSON.stringify(boundStatReference('actor', 'Mood'))}}}` },
        { id: 'team', kind: 'stat', targetType: 'global', targetId: 'any', statId: 'Title', operation: 'set',
            value: boundStatReference('actor', 'Team') },
    ] });
    stage.runCardActions(card, 'actor', 'bob');
    assert.equal(save.globalStatValues['Selected Mood'], 5);
    assert.equal(save.globalStatValues.Title, 'blue');
    target.control.onDropActions = [
        { id: 'mood', kind: 'stat', targetType: 'global', targetId: 'any', statId: 'Selected Mood', operation: 'set',
            value: `{{${JSON.stringify(boundStatReference('actor', 'Mood', 'moved'))}}} + {{${JSON.stringify(boundStatReference('actor', 'Mood'))}}}` },
        { id: 'team', kind: 'stat', targetType: 'global', targetId: 'any', statId: 'Title', operation: 'set',
            value: boundStatReference('actor', 'Team', 'moved') },
    ];
    source.control.onDragActions = [
        { id: 'clear', kind: 'stat', targetType: 'actor', targetId: variableContentValue('actor'), statId: 'Contents', operation: 'set', value: [] },
    ];
    target.control.dropValidityConditions = [];
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(save.globalStatValues['Selected Mood'], 8);
    assert.equal(save.globalStatValues.Title, 'blue');
});

test('drag/drop stat actions update each parent and moved entity, then global stats', () => {
    const { stage, source, target, save } = dragDropFixture();
    target.id = 'bob';
    target.control.dropValidityConditions = [];
    target.control.onDropActions = [
        { id: 'receive', targetType: 'actor', targetId: variableContentValue('actor'), statId: 'Contents', operation: 'set', value: [movedContentValue('actor')] },
        { id: 'mood', targetType: 'actor', targetId: movedContentValue('actor'), statId: 'Mood', operation: 'adjust', value: 2 },
        { id: 'title', targetType: 'global', targetId: 'any', statId: 'Title', operation: 'set', value: 'Dropped' },
    ];
    source.control.onDragActions = [
        { id: 'clear', targetType: 'actor', targetId: variableContentValue('actor'), statId: 'Contents', operation: 'set', value: [] },
        { id: 'invoke', kind: 'function', functionId: 'drag', args: { Owner: variableContentValue('actor'), Moved: movedContentValue('actor') } },
    ];
    let saves = 0;
    stage.saveGame = () => { saves++; };
    assert.equal(stage.runContentDrop(source, 'actor', 'bob', target), null);
    assert.deepEqual(save.actors.alice.statMap.Contents, []);
    assert.deepEqual(save.actors.bob.statMap.Contents, ['bob']);
    assert.equal(save.actors.alice.statMap.Mood, 3);
    assert.equal(save.actors.bob.statMap.Mood, 7);
    assert.equal(save.globalStatValues.Title, 'Dropped:drag:bob');
    assert.equal(saves, 1);
});

for (const kind of ['item', 'location'] as const) {
    test(`drag/drop stat actions bind the ${kind} parent without a dedicated function`, () => {
        const { stage, source, configuration, save } = dragDropFixture();
        const id = kind === 'item' ? 'sword' : 'park';
        const stats = kind === 'item' ? configuration.itemStats : configuration.locationStats;
        stats.push(stat('Contents', 'actorList', []));
        const control = new Control({ type: 'dragDropDisplay', contentType: kind,
            displaySource: contentStatReference(kind, 'Contents'),
            onDropActions: [{ id: 'receive', targetType: kind, targetId: variableContentValue(kind),
                statId: 'Contents', operation: 'set', value: [movedContentValue('actor')] }],
        });
        configuration.controls.push(control);
        stage.runContentDrop(source, 'actor', 'bob', { control, kind, id });
        const entity = kind === 'item' ? save.inventory[0] : save.atlas.park;
        assert.deepEqual(entity.statMap.Contents, ['bob']);
    });
}

test('drag/drop starts only the first skit after both action lists finish, with receiver bindings', () => {
    const { stage, source, target, configuration, save } = dragDropFixture();
    target.id = 'bob';
    target.control.dropValidityConditions = [];
    configuration.functions.push({
        id: 'final-title', name: 'Final Title', description: '', returnType: 'text', script: "return get('Title');",
    });
    target.control.onDropActions = [
        { id: 'first-skit', kind: 'skit', locationId: 'park',
            actorIds: [variableContentValue('actor'), movedContentValue('actor')],
            guidance: functionReference('final-title') },
        { id: 'title', targetType: 'global', targetId: 'any', statId: 'Title', operation: 'set', value: 'Dropped' },
    ];
    source.control.onDragActions.push({ id: 'ignored-skit', kind: 'skit', locationId: 'missing', actorIds: [] });
    let saves = 0;
    stage.saveGame = () => { saves++; };
    const skit = stage.runContentDrop(source, 'actor', 'alice', target);
    assert.ok(skit);
    assert.equal(skit.guidance, 'Dropped:drag:alice');
    assert.deepEqual(skit.initialActors, ['bob', 'alice']);
    assert.equal(save.timeline.length, 1);
    assert.equal(save.timeline[0].skit, skit);
    assert.equal(saves, 1);
});

test('drag/drop callbacks use each display owner, including when moved content has the same type', () => {
    const { stage, source, target, configuration, save } = dragDropFixture();
    target.id = 'bob';
    const drag = configuration.functions.find(fn => fn.id === 'drag')!;
    const drop = configuration.functions.find(fn => fn.id === 'drop')!;
    const validate = configuration.functions.find(fn => fn.id === 'validate')!;
    drag.script = "set('Title', get('Title') + ':drag:' + arg('Owner') + ':' + arg('Moved'));";
    drop.script = "set('Title', 'drop:' + arg('Owner') + ':' + arg('Moved'));";
    validate.script = "return arg('Owner') === 'bob' && arg('Moved') === 'alice';";
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'alice'), true);
    stage.runContentDrop(source, 'actor', 'alice', target);
    assert.equal(save.globalStatValues.Title, 'drop:bob:alice:drag:alice:alice');
    drag.parameters = [stat('Moved', 'actor', '')];
    drag.script = "set('Title', arg('Moved'));";
    stage.runContentDrop(source, 'actor', 'alice');
    assert.equal(save.globalStatValues.Title, 'alice');
});

test('mixed drag/drop lists bind the owner and the matching moved-content parameter', () => {
    const { stage, source, target, configuration, save } = dragDropFixture();
    configuration.actorStats.find(entry => entry.id === 'Contents')!.type = 'contentList';
    const drag = configuration.functions.find(fn => fn.id === 'drag')!;
    drag.parameters = [stat('Owner', 'actor', ''), stat('Actor', 'actor', ''), stat('Item', 'item', ''), stat('Location', 'location', '')];
    source.control.onDragActions = [{ id: 'drag-action', kind: 'function', functionId: 'drag', args: {
        Owner: variableContentValue('actor'), Actor: movedContentValue('actor'), Item: movedContentValue('item'), Location: movedContentValue('location'),
    } }];
    drag.script = "set('Title', get('Title') + ':drag:' + arg('Owner') + ':' + arg('Item'));";
    stage.runContentDrop(source, 'item', 'sword');
    assert.equal(save.globalStatValues.Title, 'Squad:drag:alice:sword');
    const drop = configuration.functions.find(fn => fn.id === 'drop')!;
    drop.parameters = [stat('Owner', 'actor', ''), stat('Actor', 'actor', ''), stat('Item', 'item', ''), stat('Location', 'location', '')];
    target.control.onDropActions = [{ id: 'drop-action', kind: 'function', functionId: 'drop', args: { Owner: variableContentValue('actor'), Location: movedContentValue('location') } }];
    drop.script = "set('Title', arg('Owner') + ':' + arg('Location'));";
    target.control.dropValidityConditions = [];
    stage.runContentDrop(source, 'location', 'park', target);
    assert.equal(save.globalStatValues.Title, 'alice:park:drag:alice:');
});

test('drag/drop honors explicit arguments in any order, including nested function sources', () => {
    const { stage, source, target, configuration, save } = dragDropFixture();
    configuration.functions.push({
        id: 'moved-name', name: 'Moved name', description: '', returnType: 'text',
        parameters: [stat('Who', 'actor', '')], script: "return arg('Who');",
    });
    const drop = configuration.functions.find(fn => fn.id === 'drop')!;
    drop.parameters = [stat('Label', 'text', ''), stat('Moved', 'actor', ''), stat('Fixed', 'actor', ''), stat('Owner', 'actor', '')];
    drop.script = "set('Title', [arg('Label'), arg('Moved'), arg('Fixed'), arg('Owner')].join(':'));";
    target.id = 'bob';
    target.control.onDropActions = [{ id: 'drop-action', kind: 'function', functionId: 'drop', args: {
        Label: functionReference('moved-name', { Who: movedContentValue('actor') }),
        Moved: movedContentValue('actor'), Fixed: 'alice', Owner: variableContentValue('actor'),
    } }];
    target.control.dropValidityConditions = [[{ type: 'function',
        reference: functionReference('validate', { Owner: 'alice', Moved: movedContentValue('actor') }),
        comparison: 'equals', value: true }]];
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), true);
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(save.globalStatValues.Title, 'bob:bob:alice:bob:drag:bob');
});

test('drag/drop allows function actions and validation without content parameters', () => {
    const { stage, source, target, configuration, save } = dragDropFixture();
    const drag = configuration.functions.find(fn => fn.id === 'drag')!;
    drag.parameters = [stat('Count', 'number', 3)];
    drag.script = "set('Title', get('Title') + ':' + arg('Count'));";
    source.control.onDragActions = [{ id: 'drag-action', kind: 'function', functionId: 'drag', args: { Count: 7 } }];
    const drop = configuration.functions.find(fn => fn.id === 'drop')!;
    drop.parameters = [];
    drop.script = "set('Title', 'drop');";
    target.control.onDropActions = [{ id: 'drop-action', kind: 'function', functionId: 'drop' }];
    const validator = configuration.functions.find(fn => fn.id === 'validate')!;
    validator.parameters = [];
    validator.script = 'return true;';
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), true);
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(save.globalStatValues.Title, 'drop:7');
    drop.returnType = 'number';
    drop.script = "set('Title', 'number'); return 1;";
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(save.globalStatValues.Title, 'number:7');
    validator.returnType = 'void';
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), false);
});

test('moved-content variables resolve scalar and list arguments by kind without replacing the parent', () => {
    const { stage, save } = fixture();
    const variables = { actor: 'alice', moved: { kind: 'item' as const, id: 'sword' } };
    assert.equal(stage.resolveValue(variableContentValue('actor'), 'actor', save, [], variables), 'alice');
    assert.equal(stage.resolveValue(movedContentValue('item'), 'item', save, [], variables), 'sword');
    assert.equal(stage.resolveValue(movedContentValue('actor'), 'actor', save, [], variables), '');
    assert.deepEqual(stage.resolveValue([movedContentValue('item')], 'itemList', save, [], variables), ['sword']);
    assert.deepEqual(stage.resolveValue(['bob', movedContentValue('actor'), movedContentValue('item')], 'contentList', save, [], variables), ['bob', 'sword']);
    assert.throws(() => stage.resolveValue(movedContentValue('actor'), 'actor'), /No moved content/);
    assert.throws(() => stage.resolveValue(movedContentValue('item'), 'actor', save, [], variables), /not actor/);
});

test('global drag/drop sources render on bars and cards and use global callback arguments', () => {
    const { stage, configuration, save } = fixture();
    const global = new Control({ type: 'dragDropDisplay', name: 'Global',
        displaySource: globalStatReference('Crew'),
        onDragActions: [{ id: 'drag-action', kind: 'function', functionId: 'global-drag', args: { Moved: movedContentValue('actor') } }],
        onDropActions: [{ id: 'drop-action', kind: 'function', functionId: 'global-drop', args: { Moved: movedContentValue('actor') } }], dropValidityConditions: [[{
            type: 'function', reference: functionReference('global-validate', { Moved: movedContentValue('actor') }),
            comparison: 'equals', value: true,
        }]] });
    configuration.functions.push(
        { id: 'global-drag', name: 'Global drag', description: '', returnType: 'void',
            parameters: [stat('Moved', 'actor', '')], script: "set('Title', get('Title') + ':drag:' + arg('Moved'));" },
        { id: 'global-drop', name: 'Global drop', description: '', returnType: 'void',
            parameters: [stat('Moved', 'actor', '')], script: "set('Title', 'drop:' + arg('Moved'));" },
        { id: 'global-validate', name: 'Global validate', description: '', returnType: 'boolean',
            parameters: [stat('Moved', 'actor', '')], script: "return arg('Moved') === 'bob';" },
    );
    const bar = new Control({ type: 'bar', barOrientation: 'bottom', barControls: [controlReference(global.id)] });
    configuration.controls.push(global, bar);
    assert.ok(listDetailOptions(stage, 'item').some(option => option.key === controlReference(global.id)));
    assert.match(renderToStaticMarkup(<ControlDock stage={() => stage} />), /data-drag-drop-display=/);
    const detail = stage.resolveListCardDetail(controlReference(global.id), 'actor', 'alice', '')!;
    assert.deepEqual(detail.value, ['bob']);
    assert.match(renderToStaticMarkup(<ListCardDetail detail={detail} stage={stage} kind="actor" id="alice" isVerticalLayout={false} />), /data-drag-drop-display=/);
    assert.equal(stage.canReceiveContentDrop({ control: global }, 'actor', 'alice'), false);
    assert.equal(stage.canReceiveContentDrop({ control: global }, 'actor', 'bob'), true);
    stage.runContentDrop({ control: global }, 'actor', 'bob', { control: global });
    assert.equal(save.globalStatValues.Title, 'drop:bob:drag:bob');
    global.displaySource = functionReference('members', { Team: 'red' });
    assert.deepEqual(stage.resolveGlobalDragDropDisplay(global)?.value, ['alice', 'gone', 'alice']);
});

test('global drag/drop editor offers global content sources and resets callbacks on scope change', () => {
    const { stage, configuration } = fixture();
    const control = new Control({ type: 'dragDropDisplay', displaySource: globalStatReference('Crew'),
        onDragActions: [{ id: 'drag-action', kind: 'function', functionId: 'drag' }],
        onDropActions: [{ id: 'drop-action', kind: 'function', functionId: 'drop' }],
        dropValidityConditions: [[{ type: 'globalStat', statId: 'Crew', comparison: 'contains', value: movedContentValue('actor') }]],
    });
    configuration.controls.push(control);
    stage.updateConfiguration = updates => { Object.assign(configuration, updates); };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} } });
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => { renderer = create(<ControlDetailPanel control={control} stage={() => stage} />); });
        const source = renderer!.root.findByProps({ title: 'Choose display source' });
        assert.ok(source.props.options.some((option: { key: string }) => option.key === globalStatReference('Crew')));
        assert.ok(source.props.options.some((option: { key: string }) => option.key === functionReference('members')));
        assert.ok(!source.props.options.some((option: { key: string }) => option.key === globalStatReference('Title')));
        const select = renderer!.root.findAllByType('select').find(node => node.props.value === '' && node.findAllByType('option').some(option => option.props.value === 'actor'))!;
        act(() => select.props.onChange({ target: { value: 'actor' } }));
        act(() => renderer!.unmount());
        renderer = undefined;
        const saved = configuration.controls.find(candidate => candidate.id === control.id)!;
        assert.equal(saved.contentType, 'actor');
        assert.equal(saved.displaySource, '');
        assert.deepEqual(saved.onDragActions, []);
        assert.deepEqual(saved.onDropActions, []);
        assert.deepEqual(saved.dropValidityConditions, []);
    } finally {
        if (renderer) act(() => renderer?.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('drop validation rejects only the receiver and is read-only', () => {
    const { stage, save, source, target, configuration } = dragDropFixture();
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'alice'), false);
    stage.runContentDrop(source, 'actor', 'alice', target);
    assert.equal(save.globalStatValues.Title, 'Squad:drag:alice');
    configuration.functions.find(fn => fn.id === 'validate')!.script = "set('Title', 'Changed'); return true;";
    assert.throws(() => stage.canReceiveContentDrop(target, 'actor', 'bob'), /read.only/i);
    assert.equal(save.globalStatValues.Title, 'Squad:drag:alice');
});

test('drop validity uses OR collections, AND conditions, parent stats, and moved content and rechecks on drop', () => {
    const { stage, source, target, save } = dragDropFixture();
    target.control.dropValidityConditions = [
        [{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Other' }],
        [
            { type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Squad' },
            { type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'equals', value: 3 },
            { type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Contents', comparison: 'contains', value: movedContentValue('actor') },
        ],
    ];
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), true);
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'alice'), false);
    target.id = 'bob';
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), false);
    target.id = 'alice';
    save.globalStatValues.Title = 'Changed';
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(save.globalStatValues.Title, 'Changed:drag:bob');
    save.globalStatValues.Title = 'Other';
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'alice'), true);
});

test('mixed global drop validity compares each kind of dropped element', () => {
    const { stage, configuration } = fixture();
    configuration.globalStats.push(stat('Mixed', 'contentList', ['bob', 'sword', 'park']));
    stage.getSave().globalStatValues.Mixed = ['bob', 'sword', 'park'];
    const control = new Control({ type: 'dragDropDisplay', displaySource: globalStatReference('Mixed'),
        onDropActions: [{ id: 'drop-action', kind: 'function', functionId: 'drop' }] });
    for (const [kind, id] of [['actor', 'bob'], ['item', 'sword'], ['location', 'park']] as const) {
        control.dropValidityConditions = [[{ type: 'globalStat', statId: 'Mixed', comparison: 'contains', value: movedContentValue(kind) }]];
        assert.equal(stage.canReceiveContentDrop({ control }, kind, id), true);
        assert.equal(stage.canReceiveContentDrop({ control }, kind === 'actor' ? 'item' : 'actor', kind === 'actor' ? 'sword' : 'bob'), false);
    }
});

for (const kind of ['item', 'location'] as const) {
    test(`drag/drop passes ${kind} content rather than the owning actor to each function`, () => {
        const { stage, source, target, configuration, save } = dragDropFixture();
        const id = kind === 'item' ? 'sword' : 'park';
        const contents = configuration.actorStats.find(stat => stat.id === 'Contents')!;
        contents.type = kind === 'item' ? 'itemList' : 'locationList';
        contents.default = [id];
        for (const fn of configuration.functions.filter(fn => ['drag', 'drop', 'validate'].includes(fn.id))) {
            fn.parameters![1].type = kind;
        }
        source.control.onDragActions = [{ id: 'drag-action', kind: 'function', functionId: 'drag', args: { Owner: variableContentValue('actor'), Moved: movedContentValue(kind) } }];
        target.control.onDropActions = [{ id: 'drop-action', kind: 'function', functionId: 'drop', args: { Owner: variableContentValue('actor'), Moved: movedContentValue(kind), Header: HEADER_VARIABLE_VALUE } }];
        target.control.dropValidityConditions = [[{ type: 'function',
            reference: functionReference('validate', { Owner: variableContentValue('actor'), Moved: movedContentValue(kind) }),
            comparison: 'equals', value: true }]];
        configuration.functions.find(fn => fn.id === 'validate')!.script = `return arg('Moved') === '${id}';`;
        assert.equal(stage.canReceiveContentDrop(target, kind, id), true);
        stage.runContentDrop(source, kind, id, target);
        assert.equal(save.globalStatValues.Title, `${id}:drop:${id}:alice:Receiver:drag:${id}`);
    });
}

test('drop receivers require On Drop, compatible content, and availability; validation is optional', () => {
    const { stage, source, target } = dragDropFixture();
    assert.equal(stage.canReceiveContentDrop(target, 'item', 'sword'), false);
    target.control.dropValidityConditions = [];
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'alice'), true);
    target.control.active = false;
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), false);
    target.control.active = true;
    target.control.onDropActions = [];
    assert.equal(stage.canReceiveContentDrop(target, 'actor', 'bob'), false);
    source.control.onDragActions = [];
    stage.runContentDrop(source, 'actor', 'bob', target);
    assert.equal(stage.getSave().globalStatValues.Title, 'Squad');
});

test('drag/drop editor offers content sources, action lists, and validity conditions', () => {
    const { stage, source, configuration } = dragDropFixture();
    stage.updateConfiguration = updates => { Object.assign(configuration, updates); };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} } });
    configuration.functions.push({ id: 'wrong', name: 'Wrong', description: '', returnType: 'boolean',
        script: 'return true;', parameters: [stat('Item', 'item', '')] });
    configuration.functions.push({ id: 'wrong-order', name: 'Wrong order', description: '', returnType: 'boolean',
        script: 'return true;', parameters: [stat('Owner', 'actor', ''), stat('Extra', 'text', ''), stat('Moved', 'actor', '')] });
    configuration.functions.push({ id: 'no-args', name: 'No args', description: '', returnType: 'void', script: '' },
        { id: 'arbitrary', name: 'Arbitrary', description: '', returnType: 'void', script: '', parameters: [stat('Count', 'number', 2)] },
        { id: 'always', name: 'Always', description: '', returnType: 'boolean', script: 'return true;' });
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => { renderer = create(<ControlDetailPanel control={source.control} stage={() => stage} />); });
        const pickers = renderer!.root.findAllByType(SearchableOptionPicker);
        const value = pickers.find(picker => picker.props.title === 'Choose display source')!;
        assert.deepEqual(value.props.options.map((option: { key: string }) => option.key),
            [functionReference('members'), 'actorStat:Contents']);
        const [onDrag, onDrop] = renderer!.root.findAllByType(OutcomeEditor);
        assert.ok(onDrag && onDrop);
        assert.ok(!pickers.some(picker => picker.props.title === 'Choose On Drag function'));
        assert.ok(!pickers.some(picker => picker.props.title === 'Choose drop validation function'));
        const validity = renderer!.root.findAllByType(ConditionEditor).at(-1)!;
        const dropValidityConditions: ConditionCollection[] = [[{
            type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Contents',
            comparison: 'contains', value: movedContentValue('actor'),
        }]];
        const onDropActions = [{ id: 'drop-stat', kind: 'stat' as const, targetType: 'actor' as const,
            targetId: variableContentValue('actor'), statId: 'Contents', operation: 'set' as const, value: [movedContentValue('actor')] }];
        act(() => onDrop.props.onChange(onDropActions));
        act(() => validity.props.onChange(dropValidityConditions));
        assert.equal(validity.props.variableContentType, 'actor');
        assert.match(JSON.stringify(renderer!.toJSON()), /Dropped Element/);
        const onDragActions = [{ id: 'drag-action', kind: 'function' as const, functionId: 'drag', args: { Owner: variableContentValue('actor'), Moved: movedContentValue('actor') } }];
        act(() => onDrag.props.onChange(onDragActions));
        assert.match(JSON.stringify(renderer!.toJSON()), /Dragged Element/);
        act(() => renderer!.root.findByProps({ id: `control-empty-text-${source.control.id}` }).props.onChange({ target: { value: '' } }));
        act(() => renderer!.root.findByProps({ id: `control-showBorder-${source.control.id}` }).props.onChange({ target: { checked: true } }));
        act(() => renderer!.root.findByProps({ id: `control-showBackground-${source.control.id}` }).props.onChange({ target: { checked: true } }));
        const colors = renderer!.root.findAllByType(ColorPickerInput);
        act(() => colors.find(picker => picker.props.popoverTitle === 'Choose Border Color')!.props.onChange('#123456'));
        act(() => colors.find(picker => picker.props.popoverTitle === 'Choose Background Color')!.props.onChange('#abcdef'));
        act(() => renderer!.unmount());
        renderer = undefined;
        const saved = configuration.controls.find(control => control.id === source.control.id)!;
        assert.equal(saved.type, 'dragDropDisplay');
        assert.equal(saved.placement, 'standalone');
        assert.deepEqual(saved.onDragActions, onDragActions);
        assert.deepEqual(saved.onDropActions, onDropActions);
        assert.deepEqual(saved.dropValidityConditions, dropValidityConditions);
        assert.equal(saved.emptyText, '');
        assert.equal(saved.showBorder, true);
        assert.equal(saved.borderColor, '#123456');
        assert.equal(saved.showBackground, true);
        assert.equal(saved.backgroundColor, '#abcdef');
    } finally {
        if (renderer) act(() => renderer!.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('drag/drop displays retain empty drop targets and make dragging opt-in', () => {
    const { stage, source, save } = dragDropFixture();
    const render = () => {
        const detail = stage.resolveListCardDetail(controlReference(source.control.id), 'actor', 'alice', '')!;
        return renderToStaticMarkup(<ListCardDetail detail={detail} stage={stage} kind="actor" id="alice" isVerticalLayout={false} />);
    };
    assert.match(render(), /draggable="true"/);
    source.control.onDragActions = [];
    assert.doesNotMatch(render(), /draggable="true"/);
    save.actors.alice.statMap.Contents = [];
    assert.match(render(), /data-drag-drop-display=/);
    assert.match(render(), />None<\/span>/);
    source.control.emptyText = 'Empty slot';
    assert.match(render(), />Empty slot<\/span>/);
    source.control.emptyText = '';
    const blank = render();
    assert.match(blank, /data-drag-drop-display=/);
    assert.doesNotMatch(blank, />None<\/span>|>Empty slot<\/span>/);
});

test('blank drag/drop targets reserve the size of one portrait in each layout', () => {
    const { stage, source, save } = dragDropFixture();
    source.control.emptyText = '';
    save.actors.alice.statMap.Contents = [];
    for (const [isVerticalLayout, large, size] of [[true, false, 30], [false, false, 36], [false, true, 48]] as const) {
        const detail = stage.resolveListCardDetail(controlReference(source.control.id), 'actor', 'alice', '')!;
        const html = renderToStaticMarkup(<ListCardDetail detail={detail} stage={stage}
            kind="actor" id="alice" isVerticalLayout={isVerticalLayout} large={large} />);
        assert.match(html, /data-drag-drop-display=/);
        assert.match(html, new RegExp(`<span aria-hidden="true" style="[^"]*height:${size}px;width:${size}px[^"]*"></span>`));
    }
    save.actors.alice.statMap.Contents = ['bob'];
    const detail = stage.resolveListCardDetail(controlReference(source.control.id), 'actor', 'alice', '')!;
    const populated = renderToStaticMarkup(<ListCardDetail detail={detail} stage={stage} kind="actor" id="alice" isVerticalLayout={false} />);
    assert.doesNotMatch(populated, /<span aria-hidden="true" style="[^"]*height:36px;width:36px/);
});

test('drag/drop appearance uses optional theme or custom colors without changing defaults', () => {
    const { stage, source } = dragDropFixture();
    const render = () => renderToStaticMarkup(<DragDropDisplay stage={stage} context={source}><span>Contents</span></DragDropDisplay>);
    assert.doesNotMatch(render(), /border:1px solid|background-color:/);
    source.control.showBorder = true;
    source.control.showBackground = true;
    assert.match(render(), /border:1px solid var\(--agenda-panel-border\)/);
    assert.match(render(), /background-color:var\(--agenda-panel-surface\)/);
    source.control.borderColor = '#123456';
    source.control.backgroundColor = '#abcdef';
    assert.match(render(), /border:1px solid #123456/);
    assert.match(render(), /background-color:#abcdef/);
    source.control.showBorder = false;
    source.control.showBackground = false;
    assert.doesNotMatch(render(), /#123456|#abcdef/);
});

test('drag gestures highlight valid receivers, skip invalid receivers, and clean up on drop or cancel', () => {
    const { stage, source, target, save } = dragDropFixture();
    target.control.showBorder = true;
    target.control.showBackground = true;
    target.control.backgroundColor = '#abcdef';
    const originalNode = Object.getOwnPropertyDescriptor(globalThis, 'Node');
    Object.defineProperty(globalThis, 'Node', { configurable: true, value: class {} });
    const listeners = new Map<string, EventListener>();
    const ownerDocument = {
        addEventListener: (type: string, listener: EventListener) => listeners.set(type, listener),
        removeEventListener: (type: string) => listeners.delete(type),
    };
    const sourceElement = { ownerDocument };
    const targetElement = { ownerDocument };
    const onChange = mock.fn();
    const event = (id = 'bob') => ({
        currentTarget: sourceElement,
        target: { closest: () => ({ dataset: { dragContentId: id, dragContentKind: 'actor' } }) },
        preventDefault: mock.fn(), stopPropagation: mock.fn(),
        dataTransfer: { setData: mock.fn(), effectAllowed: '', dropEffect: '' },
    });
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => { renderer = create(<>
            <DragDropDisplay stage={stage} context={source} accepts="actor" onChange={onChange}><span>Source</span></DragDropDisplay>
            <DragDropDisplay stage={stage} context={target} accepts="actor"><span>Target</span></DragDropDisplay>
        </>); });
        const displays = () => renderer!.root.findAllByType('div').filter(node => node.props['data-drag-drop-display']);
        act(() => displays()[0].props.onDragStart(event()));
        assert.equal(displays()[1].props['data-drop-highlighted'], true);
        assert.equal(displays()[1].props.style.backgroundColor, '#abcdef');
        assert.match(displays()[1].props.style.backgroundImage, /--agenda-highlight/);
        assert.match(displays()[1].props.style.outline, /--agenda-highlight/);
        assert.equal(save.globalStatValues.Title, 'Squad', 'drag start and validation do not run actions');
        act(() => displays()[0].props.onDragEnd());
        assert.equal(displays()[1].props['data-drop-highlighted'], undefined);
        assert.equal(displays()[1].props.style.backgroundColor, '#abcdef');
        assert.equal(displays()[1].props.style.backgroundImage, undefined);
        assert.equal(listeners.size, 0);
        act(() => displays()[0].props.onDragStart(event()));
        act(() => displays()[0].props.onDrop({ ...event(), currentTarget: sourceElement }));
        assert.equal(save.globalStatValues.Title, 'Squad', 'dropping into the same instance does nothing');
        act(() => displays()[0].props.onDragStart(event()));
        act(() => listeners.get('drop')!(new Event('drop')));
        assert.equal(save.globalStatValues.Title, 'Squad:drag:bob', 'dropping outside all displays runs only On Drag');
        save.globalStatValues.Title = 'Squad';
        delete save.actors.alice.statMap.Contents;
        act(() => displays()[0].props.onDragStart(event('alice')));
        assert.equal(displays()[1].props['data-drop-highlighted'], undefined);
        act(() => displays()[1].props.onDrop({ ...event('alice'), currentTarget: targetElement }));
        assert.equal(save.globalStatValues.Title, 'Squad:drag:alice');
        assert.equal(listeners.size, 0);
        act(() => displays()[0].props.onDragStart(event()));
        assert.equal(displays()[1].props['data-drop-highlighted'], true);
        act(() => displays()[1].props.onDrop({ ...event(), currentTarget: targetElement }));
        assert.equal(save.globalStatValues.Title, ':drop:bob:alice:Receiver:drag:bob');
        assert.equal(displays()[1].props['data-drop-highlighted'], undefined);
        source.control.onDragActions = [];
        const noDrag = event();
        act(() => displays()[0].props.onDragStart(noDrag));
        assert.equal(noDrag.preventDefault.mock.callCount(), 1);
        assert.equal(listeners.size, 0);
        source.control.onDragActions = [{
            id: 'scene', kind: 'skit', locationId: 'park', actorIds: [movedContentValue('actor')],
        }];
        act(() => displays()[0].props.onDragStart(event()));
        act(() => listeners.get('drop')!(new Event('drop')));
        assert.equal(save.timeline.length, 1);
        assert.equal(onChange.mock.calls.at(-1)!.arguments[0], save.timeline[0].skit);
        assert.deepEqual(save.timeline[0].skit.initialActors, ['bob']);
    } finally {
        if (renderer) act(() => renderer!.unmount());
        if (originalNode) Object.defineProperty(globalThis, 'Node', originalNode);
        else Reflect.deleteProperty(globalThis, 'Node');
    }
});

const membersByHeader = functionReference('members', { Team: HEADER_VARIABLE_VALUE });

const configureCard = (stage: Stage, section: ListSection, props: Partial<Control> = {}) => {
    const card = new Control({ type: 'card', label: '{{content:name}}', ...props });
    section.cardControlId = card.id;
    stage.getConfiguration().controls.push(card);
    return card;
};

test('Screens default to Map and deep-clone List sections', () => {
    const plain = new Screen();
    assert.equal(plain.type, 'map');
    assert.deepEqual(plain.sections, []);
    const section = { ...createListSection(), header: 'Team', cardControlId: 'actor-card' };
    const control = new Screen({ type: 'list', sections: [section] });
    assert.equal(control.type, 'list');
    assert.deepEqual(control.sections, [section]);
    assert.notEqual(control.sections[0], section);
    const clone = cloneListSection(section);
    clone.cardControlId = 'other-card';
    assert.equal(section.cardControlId, 'actor-card');
    assert.deepEqual(parseContentStatReference(contentStatReference('item', 'Weight')), { kind: 'item', statId: 'Weight' });
    assert.equal(parseContentStatReference(globalStatReference('Title')), undefined);
});

test('content kinds come from list function and global stat return types', () => {
    const { configuration } = fixture();
    assert.equal(listContentKind(configuration, membersByHeader), 'actor');
    assert.equal(listContentKind(configuration, globalStatReference('Crew')), 'actor');
    assert.equal(listContentKind(configuration, globalStatReference('Title')), undefined);
    assert.equal(listContentKind(configuration, ''), undefined);
});

test('Card Controls own conditions and deep-clone across serialization; List sections do not', () => {
    const card = new Control({ type: 'card',
        visibilityConditions: [[{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'alice' }]],
        availabilityConditions: [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Squad' }]],
    });
    const restored = new Control(JSON.parse(JSON.stringify(card)));
    const cloned = new Control(card);
    cloned.visibilityConditions[0][0].value = 'bob';
    assert.equal(card.visibilityConditions[0][0].value, 'alice');
    assert.deepEqual(restored, card);
    const section = cloneListSection({ id: 'old', details: ['actorStat:Mood'], actions: [], visibilityConditions: [] });
    assert.deepEqual(Object.keys(section).sort(), ['cardControlId', 'contentSource', 'header', 'headerSource', 'id']);
});

test('one selected Card Control supplies context-bound text and badges in horizontal lists and vertical actor hovers', () => {
    const { stage, configuration, save } = fixture();
    const badge = new Control({
        type: 'statDisplay', contentType: 'actor', displaySource: contentStatReference('actor', 'Mood'),
        label: '{{char}} mood', description: '{{content:header}} / {{char:Team}}',
    });
    const card = new Control({
        type: 'card', label: '{{content:name}} / {{char:Team}}',
        subLabel: '{{Label("variable:actor", "variable:header")}}',
        description: '{{Greeting}}', useNamePlate: true, showPortrait: false,
        cardDetails: [controlReference(badge.id)],
    });
    configuration.controls = [card, badge];
    configuration.defaultActorCardId = card.id;
    const section = { ...createListSection(), header: 'Squad', contentSource: globalStatReference('Crew'), cardControlId: card.id };
    const renderList = () => renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage}
        pages={buildListContentPages(stage, new Screen({ type: 'list', sections: [section] }), () => {})} isVerticalLayout={false} /></TooltipProvider>);
    const list = renderList();
    assert.match(list, /data-card-orientation="horizontal"/);
    assert.match(list, /Bob \/ blue/);
    assert.match(list, /Squad:bob/);
    assert.match(list, /Bob mood/);
    assert.match(list, /title="Squad \/ blue"/);
    assert.match(list, /Hello/);
    const hover = renderToStaticMarkup(<TooltipProvider><ActorCard actor={save.actors.bob} stage={() => stage} /></TooltipProvider>);
    assert.ok(hover.includes(`data-card-control="${card.id}"`));
    assert.match(hover, /data-card-orientation="vertical"/);
    assert.match(hover, /Bob \/ blue/);
    assert.match(hover, />:bob</);
    save.actors.bob.statMap.Team = 'gold';
    assert.match(renderList(), /Bob \/ gold/);
    assert.equal(card.label, '{{content:name}} / {{char:Team}}');
    const portable = buildPortableGameConfiguration(configuration);
    assert.equal(portable.defaultActorCardId, card.id);
    assert.deepEqual(portable.controls[0].cardDetails, card.cardDetails);
});

test('Card NamePlates render label and subtitle macros inside the plate with actor styling', () => {
    const { stage, save } = fixture();
    save.actors.alice.themeFontFamily = 'Courier New';
    save.actors.alice.role = 'Original role';
    const card = new Control({
        type: 'card', useNamePlate: true, showPortrait: false,
        label: 'Captain {{content:name}} {{icon:star}}',
        subLabel: 'Deputy {{content:header}} {{icon:favorite}}',
    });
    const html = renderToStaticMarkup(<TooltipProvider><ContentCardControl stage={() => stage}
        control={card} kind="actor" id="alice" header="Crew" /></TooltipProvider>);
    const primary = html.match(/<span style="font-family:[^]*?<\/span>/)?.[0] ?? '';
    const subtitle = html.match(/<span style="font-size:0\.72em[^]*?<\/span>/)?.[0] ?? '';
    assert.match(primary, /font-family:Courier New/);
    assert.match(primary, /color:rgb\(255, 127, 127\)/);
    assert.match(primary, /Captain Alice/);
    assert.match(primary, /data-testid="StarIcon"/);
    assert.match(subtitle, /Deputy Crew/);
    assert.match(subtitle, /data-testid="FavoriteBorderIcon"/);
    assert.equal(html.split('Deputy Crew').length - 1, 1);
    assert.doesNotMatch(html, /Original role|\{\{icon:/);
});

test('Card NamePlates support sublabel-only overrides and keep evaluated empty labels empty', () => {
    const { stage, save } = fixture();
    save.actors.alice.displayName = 'Display Alice';
    const card = new Control({
        type: 'card', useNamePlate: true, showPortrait: false, subLabel: 'Custom subtitle',
    });
    const render = () => renderToStaticMarkup(<TooltipProvider><ContentCardControl stage={() => stage}
        control={card} kind="actor" id="alice" /></TooltipProvider>);
    assert.match(render(), />Display Alice<\/span><span[^>]*>Custom subtitle<\/span>/);

    card.label = '{{false ? "Unused" : ""}}';
    assert.doesNotMatch(render(), /Display Alice|Unused/);
    assert.match(render(), /Custom subtitle/);

    card.useNamePlate = false;
    card.label = 'Plain {{icon:star}}';
    const plain = render();
    assert.match(plain, /Plain [^]*data-testid="StarIcon"/);
    assert.match(plain, /<p[^>]*>Custom subtitle<\/p>/);
    assert.doesNotMatch(plain, /font-size:0\.72em/);
});

test('NamePlate subtitle overrides preserve the default name and optional role behavior', () => {
    const { save } = fixture();
    save.actors.alice.role = 'Original role';
    const render = (subtitle?: string, includeRole = true) => renderToStaticMarkup(
        <TooltipProvider><NamePlate actor={save.actors.alice} subtitle={subtitle} includeRole={includeRole} /></TooltipProvider>,
    );
    assert.match(render(), />Alice<\/span><span[^>]*>Original role<\/span>/);
    assert.doesNotMatch(render(undefined, false), /Original role/);
    assert.match(render('Custom subtitle'), />Alice<\/span><span[^>]*>Custom subtitle<\/span>/);
    assert.doesNotMatch(render('Custom subtitle'), /Original role/);
    assert.doesNotMatch(render(''), /Original role/);
});

for (const [kind, id] of [['actor', 'bob'], ['item', 'sword'], ['location', 'park']] as const) {
    test(`${kind} Card text resolves content stat ternaries and updates live`, () => {
        const { stage, configuration, save } = fixture();
        const stats = kind === 'actor' ? configuration.actorStats : kind === 'item' ? configuration.itemStats : configuration.locationStats;
        stats.push(stat('Enabled', 'boolean', false), stat('Label', 'text', 'Default label'));
        const entity = kind === 'actor' ? save.actors[id] : kind === 'item' ? save.inventory[0] : save.atlas[id];
        entity.statMap.Enabled = true;
        entity.statMap.Label = 'Custom label';
        const template = '{{content:Enabled ? content:Label : "fallback label"}}';
        assert.equal(stage.resolveCardText(template, kind, id), 'Custom label');
        assert.equal(stage.resolveCardText('{{content:Enabled ? content:name : content:header}}', kind, id, 'Group'), entity.name);
        assert.equal(stage.resolveCardText('{{content:Label}}', kind, id), 'Custom label');
        entity.statMap.Enabled = false;
        assert.equal(stage.resolveCardText(template, kind, id), 'fallback label');
        assert.equal(stage.resolveCardText('{{content:Enabled ? content:name : content:header}}', kind, id, 'Group'), 'Group');
        assert.equal(stage.resolveCardText('{{content:Missing ? "yes" : "no"}}', kind, id), '{{content:Missing ? "yes" : "no"}}');
    });
}

test('Card labels pass content fields and content stats as function macro arguments', () => {
    const { stage } = fixture();
    assert.equal(stage.resolveCardText('{{content:id}}', 'actor', 'bob'), 'bob');
    assert.equal(stage.resolveCardText('{{Label(content:id, content:Team)}}', 'actor', 'bob'), 'blue:bob');
    assert.equal(stage.resolveCardText('{{Label(content:id, content:header)}}', 'actor', 'bob', 'Group'), 'Group:bob');
    assert.equal(stage.resolveCardText('{{Label(content:id, "fixed")}}', 'actor', 'bob'), 'fixed:bob');
    // An unresolvable argument leaves the whole tag untouched.
    assert.equal(stage.resolveCardText('{{Label(content:id, content:Missing)}}', 'actor', 'bob'),
        '{{Label(content:id, content:Missing)}}');
});

test('Card Control labels render conditional content text', () => {
    const { stage, configuration, save } = fixture();
    configuration.actorStats.push(stat('Enabled', 'boolean', false));
    save.actors.bob.statMap.Enabled = true;
    const card = new Control({ type: 'card', label: '{{content:Enabled ? content:name : "Hidden"}}', showPortrait: false });
    const render = () => renderToStaticMarkup(<TooltipProvider><ContentCardControl control={card} kind="actor" id="bob" stage={() => stage} /></TooltipProvider>);
    assert.match(render(), /Bob/);
    save.actors.bob.statMap.Enabled = false;
    assert.match(render(), /Hidden/);
});

for (const [kind, id] of [['actor', 'bob'], ['item', 'sword'], ['location', 'park']] as const) {
    test(`${kind} Card Controls bind label functions, badge availability, and click action functions to content and header`, () => {
        const { stage, configuration, save } = fixture();
        configuration.functions.push(
            { id: 'card-label', name: 'Card Label', description: '', returnType: 'text',
                parameters: [stat('Who', kind, ''), stat('Header', 'text', '')],
                script: "return arg('Who') + ':' + arg('Header');" },
            { id: 'badge-allowed', name: 'Badge Allowed', description: '', returnType: 'boolean',
                parameters: [stat('Who', kind, ''), stat('Header', 'text', '')],
                script: `return arg('Who') === '${id}' && arg('Header') === 'Allowed';` },
            { id: 'card-action', name: 'Card Action', description: '', returnType: 'void',
                parameters: [stat('Who', kind, ''), stat('Header', 'text', '')],
                script: "set('Title', arg('Who') + ':' + arg('Header'));" },
        );
        const args = { Who: variableContentValue(kind), Header: HEADER_VARIABLE_VALUE };
        const badge = new Control({ type: 'statDisplay', contentType: kind, displaySource: functionReference('greeting'),
            availabilityConditions: [[{ type: 'function', reference: functionReference('badge-allowed', args), comparison: 'equals', value: true }]],
        });
        const card = new Control({ type: 'card', contentType: kind,
            label: `{{Card Label("variable:${kind}", "variable:header")}}`,
            actions: [{ id: 'call', kind: 'function', functionId: 'card-action', args }],
        });
        configuration.controls.push(card, badge);
        assert.equal(stage.resolveCardText(card.label, kind, id, 'Allowed'), `${id}:Allowed`);
        assert.equal(stage.resolveListCardDetail(controlReference(badge.id), kind, id, 'Allowed')?.value, 'Hello');
        assert.equal(stage.resolveListCardDetail(controlReference(badge.id), kind, id, 'Denied'), undefined);
        stage.runCardActions(card, kind, id, 'Allowed');
        assert.equal(save.globalStatValues!.Title, `${id}:Allowed`);
        card.visibilityConditions = [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'never' }]];
        stage.runCardActions(card, kind, id, 'Denied');
        assert.equal(save.globalStatValues!.Title, `${id}:Allowed`);
    });
}

test('Card selectors filter by content kind and activity, and invalid selections do not silently use another card', () => {
    const { stage, configuration } = fixture();
    const actor = new Control({ type: 'card', name: 'Actor' });
    const item = new Control({ type: 'card', name: 'Item', contentType: 'item' });
    const inactive = new Control({ type: 'card', name: 'Inactive', active: false });
    configuration.controls = [actor, item, inactive, new Control({ type: 'statDisplay', contentType: 'actor' })];
    const options = cardControlOptions(stage, 'actor').map(option => option.key);
    assert.ok(options.includes(actor.id));
    assert.ok(!options.includes(item.id));
    assert.ok(!options.includes(inactive.id));
    const log = mock.method(console, 'error', () => {});
    try {
        for (const cardControlId of ['missing', item.id, inactive.id]) {
            const section = { ...createListSection(), cardControlId, contentSource: globalStatReference('Crew') };
            assert.deepEqual(stage.resolveListSections(new Screen({ type: 'list', sections: [section] })), []);
        }
        assert.equal(log.mock.callCount(), 2);
    } finally {
        log.mock.restore();
    }
});

test('hover cards support keyboard activation and notify gameplay, while stale click handlers recheck availability', () => {
    const { stage, configuration, save } = fixture();
    const card = new Control({ type: 'card', label: '{{content:name}}',
        availabilityConditions: [[{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'greaterThan', value: 4 }]],
        actions: [{ id: 'bump', kind: 'stat', targetType: 'actor', targetId: 'variable', statId: 'Mood', operation: 'adjust', value: 2 }],
    });
    configuration.controls = [card];
    configuration.defaultActorCardId = card.id;
    const onAction = mock.fn();
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => { renderer = create(<CardActionContext.Provider value={onAction}><ActorCard actor={save.actors.bob} stage={() => stage} /></CardActionContext.Provider>); });
        const element = renderer.root.findAllByType('div').find(node => node.props['data-card-control'] === card.id)!;
        const click = element.props.onClick;
        const target = {};
        const preventDefault = mock.fn();
        act(() => element.props.onKeyDown({ key: 'Enter', target, currentTarget: target, preventDefault }));
        assert.equal(preventDefault.mock.callCount(), 1);
        assert.equal(save.actors.bob.statMap.Mood, 7);
        assert.equal(onAction.mock.callCount(), 1);
        save.actors.bob.statMap.Mood = 4;
        act(() => click());
        assert.equal(save.actors.bob.statMap.Mood, 4);
        assert.equal(onAction.mock.callCount(), 1);
    } finally {
        if (renderer) act(() => renderer?.unmount());
    }
});

test('Card editor persists appearance, attached badges, conditions, and context-bound click actions on exit', () => {
    const { stage, configuration } = fixture();
    const card = new Control({ type: 'card', name: 'Editable', contentType: 'item' });
    const badge = new Control({ type: 'statDisplay', name: 'Item display', contentType: 'item', displaySource: functionReference('greeting') });
    configuration.controls = [card, badge];
    stage.updateConfiguration = updates => { Object.assign(configuration, updates); };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout, addEventListener() {}, removeEventListener() {} } });
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => { renderer = create(<ControlDetailPanel control={card} stage={() => stage} />); });
        const input = (placeholder: string) => renderer!.root.findByProps({ placeholder });
        act(() => input('{{content:name}}').props.onChange({ target: { value: '{{content:name}}!' } }));
        const textInputs = renderer.root.findAllByType('input').filter(node => node.props.type !== 'number' && node.props.type !== 'checkbox');
        act(() => textInputs.find(node => node.props.value === '')!.props.onChange({ target: { value: '{{content:header}}' } }));
        act(() => renderer!.root.findByType('textarea').props.onChange({ target: { value: '{{content:description}}' } }));
        act(() => renderer!.root.findAllByType('input').find(node => node.props.type === 'checkbox')!.props.onChange({ target: { checked: true } }));
        const slider = renderer.root.findByProps({ id: `control-portrait-scale-${card.id}` });
        assert.equal(slider.props.min, 50);
        assert.equal(slider.props.max, 100);
        act(() => slider.props.onChange({ target: { value: '65' } }));
        const picker = renderer.root.findAllByType(SearchableOptionPicker).find(node => node.props.title === 'Choose card controls')!;
        act(() => picker.props.onChange([controlReference(badge.id)]));
        const conditions = renderer.root.findAllByType(ConditionEditor);
        assert.ok(conditions.every(editor => editor.props.variableContentType === 'item'));
        const visibility: ConditionCollection[] = [[{ type: 'contentStat', contentType: 'item', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'sword' }]];
        act(() => conditions[0].props.onChange(visibility));
        act(() => conditions[1].props.onChange(visibility));
        const actions = [{ id: 'mark', kind: 'stat', targetType: 'global', targetId: 'any', statId: 'Title', operation: 'set', value: 'clicked' }];
        act(() => renderer!.root.findByType(OutcomeEditor).props.onChange(actions));
        act(() => renderer!.unmount());
        renderer = undefined;
        const saved = configuration.controls.find(candidate => candidate.id === card.id)!;
        assert.equal(saved.label, '{{content:name}}!');
        assert.equal(saved.subLabel, '{{content:header}}');
        assert.equal(saved.description, '{{content:description}}');
        assert.equal(saved.useNamePlate, true);
        assert.equal(saved.portraitScale, 65);
        assert.deepEqual(saved.cardDetails, [controlReference(badge.id)]);
        assert.deepEqual(saved.visibilityConditions, visibility);
        assert.deepEqual(saved.availabilityConditions, visibility);
        assert.deepEqual(saved.actions, actions);
    } finally {
        if (renderer) act(() => renderer?.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('cards scale portraits and keep rating badges and grid headers inside narrow popup layouts', { skip: !process.env.CHROME_BIN }, () => {
    const { stage, configuration } = fixture();
    configuration.actorStats.push(stat('Rating', 'number', 7, { max: 10 }));
    const badge = new Control({ type: 'statDisplay', contentType: 'actor', displaySource: contentStatReference('actor', 'Rating'),
        label: 'A long rating badge label', displayType: 'rating' });
    configuration.controls.push(badge);
    const directory = mkdtempSync(join(tmpdir(), 'agenda-card-layout-'));
    try {
        const fixtures: string[] = [];
        for (const width of [180, 320, 580, 900]) {
            for (const portraitScale of [50, 75, 100]) {
                for (const orientation of ['vertical', 'horizontal'] as const) {
                    for (const [kind, id] of [['actor', 'bob'], ['item', 'sword']] as const) {
                        const card = new Control({ type: 'card', contentType: kind, label: '{{content:name}}',
                            description: 'A description that wraps onto several lines in narrow cards.',
                            portraitScale, cardDetails: kind === 'actor' ? [controlReference(badge.id)] : [] });
                        const html = renderToStaticMarkup(<ContentCardControl stage={() => stage} control={card} kind={kind} id={id} orientation={orientation} />);
                        fixtures.push(`<main data-scale="${portraitScale}" data-orientation="${orientation}" style="width:${width}px">${html}</main>`);
                    }
                }
            }
            const card = new Control({ type: 'card', label: '{{content:name}}', cardDetails: [controlReference(badge.id)] });
            const html = renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage} layout="grid" isVerticalLayout={width < 600}
                pages={[{ key: 'grid', title: 'Hanging gyp', cards: Array.from({ length: 4 }, (_, index) => ({ key: `${index}`, kind: 'actor', id: 'bob', control: card })) }]} /></TooltipProvider>);
            fixtures.push(`<section style="width:${width}px;height:600px;display:flex">${html}</section>`);
        }
        const fixturePath = join(directory, 'layout.html');
        writeFileSync(fixturePath, `<!doctype html><style>
            body { margin: 0; font-family: sans-serif; }
            * { animation: none !important; transition: none !important; }
            </style>${fixtures.join('')}<pre id="result"></pre><script>
            const errors = [];
            const check = (condition, message) => { if (!condition) errors.push(message); };
            const innerSize = (element, axis) => {
                const style = getComputedStyle(element);
                return axis === 'width'
                    ? element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
                    : element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
            };
            document.querySelectorAll('main').forEach((main, index) => {
                const card = main.querySelector('[data-content-card]');
                const portrait = card.querySelector('[data-card-portrait] > div').getBoundingClientRect();
                const axis = main.dataset.orientation === 'vertical' ? 'width' : 'height';
                const expected = innerSize(card, axis) * Number(main.dataset.scale) / 100;
                check(Math.abs(portrait.width - expected) < 1, index + ': portrait scales to ' + expected + ', got ' + portrait.width);
                check(Math.abs(portrait.width - portrait.height) < 1, index + ': portrait stays square');
            });
            document.querySelectorAll('[data-content-card]').forEach((card, index) => {
                const bounds = card.getBoundingClientRect();
                check(card.scrollWidth <= card.clientWidth + 1, index + ': card does not overflow');
                card.querySelectorAll('[data-popup-card-detail], [role="img"], [role="img"] button').forEach(detail => {
                    const rect = detail.getBoundingClientRect();
                    check(rect.left >= bounds.left && rect.right <= bounds.right, index + ': complete badge fits horizontally');
                });
            });
            document.querySelectorAll('section').forEach((section, index) => {
                const cards = section.querySelectorAll('[data-content-card]');
                const first = cards[0].getBoundingClientRect();
                const columns = [...cards].filter(card => Math.abs(card.getBoundingClientRect().top - first.top) < 1).length;
                check(columns === (section.clientWidth === 900 ? 3 : 1), index + ': grid uses fewer columns in popups');
                const heading = section.querySelector('h2');
                const style = getComputedStyle(heading);
                check(parseFloat(style.lineHeight) >= parseFloat(style.fontSize) * 1.25, index + ': heading has descender space');
                check(parseFloat(style.paddingBottom) > 0, index + ': heading has extra glyph space');
                check(heading.getBoundingClientRect().bottom <= heading.parentElement.parentElement.getBoundingClientRect().bottom + 1, index + ': header row does not shrink');
            });
            document.getElementById('result').textContent = errors.length ? JSON.stringify(errors) : 'PASS';
            </script>`);
        const output = execFileSync(process.env.CHROME_BIN!, [
            '--headless', '--no-sandbox', '--disable-gpu', '--dump-dom', `file://${fixturePath}`,
        ], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 });
        assert.equal(output.match(/<pre id="result">([^<]*)<\/pre>/)?.[1], 'PASS');
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('Game Configuration persists the default hover Actor Card and includes it in portable exports', () => {
    const { stage, configuration } = fixture();
    const card = new Control({ type: 'card', name: 'Custom Hover Card' });
    configuration.controls = [card];
    stage.updateConfiguration = updates => { Object.assign(configuration, updates); };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => { renderer = create(<GameManagementPanel stage={() => stage} />); });
        const selector = renderer.root.findAllByType(SearchableOptionPicker).find(node => node.props.title === 'Choose default Actor Card')!;
        act(() => selector.props.onChange(card.id));
        act(() => renderer!.unmount());
        renderer = undefined;
        assert.equal(configuration.defaultActorCardId, card.id);
        assert.equal(buildPortableGameConfiguration(configuration).defaultActorCardId, card.id);
    } finally {
        if (renderer) act(() => renderer?.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('List entry conditions bind each card and retain OR groups and AND conditions per header', () => {
    const { stage, save } = fixture();
    save.globalStatValues!.Crew = ['alice', 'bob', 'gone', 'missing', 'alice'];
    const section = { ...createListSection(), header: 'Restricted', contentSource: globalStatReference('Crew') };
    const card = configureCard(stage, section);
    card.visibilityConditions = [
        [
            { type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'alice' },
            { type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'greaterThan', value: 3 },
        ],
        [{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'bob' }],
    ];
    card.availabilityConditions = [[{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'greaterThan', value: 5 }]];
    const unrestricted = { ...createListSection(), header: 'Unrestricted', contentSource: section.contentSource };
    const screen = new Screen({ type: 'list', sections: [section, unrestricted] });
    assert.deepEqual(stage.resolveListSections(screen).map(page => [page.header, page.ids, page.unavailableIds]), [
        ['Restricted', ['bob'], ['bob']],
        ['Unrestricted', ['alice', 'bob'], []],
    ]);
    save.actors.alice.statMap.Mood = 4;
    save.actors.bob.statMap.Mood = 6;
    assert.deepEqual(stage.resolveListSections(screen)[0].ids, ['alice', 'bob']);
    assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, ['alice']);
    card.visibilityConditions = [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Other' }]];
    assert.deepEqual(stage.resolveListSections(screen).map(page => page.header), ['Unrestricted']);
});

for (const [kind, id] of [['actor', 'bob'], ['item', 'sword'], ['location', 'park']] as const) {
    test(`List entry Functions bind the ${kind} and header for visibility and availability`, () => {
        const { stage, configuration, save } = fixture();
        configuration.globalStats.push(stat('Entries', `${kind}List`, [id]));
        configuration.functions.push({
            id: 'matches-entry', name: 'Matches Entry', description: '', returnType: 'boolean',
            parameters: [stat('Content', kind, ''), stat('Header', 'text', '')],
            script: `return arg('Content') === '${id}' && arg('Header') === 'Allowed';`,
        });
        const conditions: ConditionCollection[] = [[{
            type: 'function', comparison: 'equals', value: true,
            reference: functionReference('matches-entry', { Content: variableContentValue(kind), Header: HEADER_VARIABLE_VALUE }),
        }]];
        const section = { ...createListSection(), header: 'Allowed', contentSource: globalStatReference('Entries') };
        const card = configureCard(stage, section, { contentType: kind, visibilityConditions: conditions });
        const screen = new Screen({ type: 'list', sections: [section] });
        assert.deepEqual(stage.resolveListSections(screen).map(page => page.ids), [[id]]);
        screen.sections[0].header = 'Denied';
        assert.deepEqual(stage.resolveListSections(screen), []);
        card.visibilityConditions = [];
        card.availabilityConditions = conditions;
        assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, [id]);
        screen.sections[0].header = 'Allowed';
        assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, []);
        const alternateSave = { ...save, globalStatValues: { ...save.globalStatValues, Title: 'Alternate' } };
        card.availabilityConditions = [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Alternate' }]];
        assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, [id]);
        assert.deepEqual(stage.resolveListSections(screen, alternateSave)[0].unavailableIds, []);
    });
}

test('List entry rules never override location visibility or availability, including event access', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(stat('Places', 'locationList', ['park']));
    const section = { ...createListSection(), header: 'Places', contentSource: globalStatReference('Places') };
    const card = configureCard(stage, section, { contentType: 'location' });
    const screen = new Screen({ type: 'list', sections: [section] });
    const location = save.atlas.park;
    const passes: ConditionCollection[] = [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Squad' }]];
    const fails: ConditionCollection[] = [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Other' }]];
    location.availabilityConditions.disabled = passes;
    assert.deepEqual(stage.resolveListSections(screen), []);
    location.availabilityConditions.disabled = [];
    location.availabilityConditions.unavailable = fails;
    assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, ['park']);
    stage.getCurrentLocationEvent = () => ({
        id: 'event', name: 'Event', date: '2026-10-08', duration: ['morning'],
        locationId: 'park', actorIds: [], description: '', guidance: '',
    });
    assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, []);
    card.availabilityConditions = fails;
    assert.deepEqual(stage.resolveListSections(screen)[0].unavailableIds, ['park']);
    card.availabilityConditions = [];
    location.availabilityConditions.disabled = passes;
    assert.deepEqual(stage.resolveListSections(screen), []);
});

test('unavailable actors and items remain visible but disabled in List Screens', () => {
    const { stage, save } = fixture();
    save.actors.bob.schedule = { [ACTOR_SCHEDULE_UNAVAILABLE]: [[]] };
    save.inventory[0].availabilityConditions = [[{ type: 'globalStat', statId: 'Title', comparison: 'equals', value: 'Other' }]];
    for (const [kind, id] of [['actor', 'bob'], ['item', 'sword']] as const) {
        assert.deepEqual(stage.resolveCardState(stage.getCardControl(kind)!, kind, id, 'Crew'), { visible: true, available: false });
    }
});

test('List entry condition errors are logged and isolate only the failing card', () => {
    const { stage, configuration, save } = fixture();
    save.globalStatValues!.Crew = ['alice', 'bob'];
    configuration.functions.push({
        id: 'fails-for-alice', name: 'Fails for Alice', description: '', returnType: 'boolean',
        parameters: [stat('Who', 'actor', '')],
        script: "if (arg('Who') === 'alice') throw new Error('Bad entry'); return true;",
    });
    const section = { ...createListSection(), contentSource: globalStatReference('Crew') };
    configureCard(stage, section, { visibilityConditions: [[{
        type: 'function', reference: functionReference('fails-for-alice', { Who: variableContentValue('actor') }),
        comparison: 'equals', value: true,
    }]] });
    const log = mock.method(console, 'error', () => {});
    try {
        assert.deepEqual(stage.resolveListSections(new Screen({ type: 'list', sections: [section] }))[0].ids, ['bob']);
        assert.ok(log.mock.calls.some(call => /List entry "alice".*Bad entry/.test(String(call.arguments[0]))));
    } finally {
        log.mock.restore();
    }
});

test('unavailable Card Controls stay dim and cannot run actions, even through stale handlers', () => {
    const { stage, save } = fixture();
    const section = { ...createListSection(), contentSource: globalStatReference('Crew') };
    const control = configureCard(stage, section, {
        actions: [{ id: 'bump', kind: 'stat' as const, targetType: 'actor' as const, targetId: 'variable', statId: 'Mood', operation: 'adjust' as const, value: 1 }],
        availabilityConditions: [[{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'greaterThan', value: 4 }]],
    });
    const screen = new Screen({ type: 'list', sections: [section] });
    const onAction = mock.fn();
    const staleCard = buildListContentPages(stage, screen, onAction)[0].cards[0];
    assert.equal(staleCard.disabled, false);
    save.actors.bob.statMap.Mood = 4;
    const card = buildListContentPages(stage, screen, onAction)[0].cards[0];
    assert.equal(card.disabled, true);
    stage.runCardActions(control, 'actor', staleCard.id);
    assert.equal(save.actors.bob.statMap.Mood, 4);
    const html = renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage} pages={buildListContentPages(stage, screen, onAction)} isVerticalLayout={false} /></TooltipProvider>);
    assert.match(html, /role="button" aria-disabled="true"/);
    assert.match(html, /opacity:0.56/);
    stage.runCardActions(control, 'actor', card.id);
    assert.equal(save.actors.bob.statMap.Mood, 4);
});

test('list sections expand String List headers, bind the header variable, and hide empty or inactive content', () => {
    const { stage } = fixture();
    const dynamic = { ...createListSection(), headerSource: functionReference('teams'), contentSource: membersByHeader };
    const literal = { ...createListSection(), header: 'Crew', contentSource: globalStatReference('Crew') };
    const empty = { ...createListSection(), header: 'Nobody', contentSource: '' };
    const control = new Screen({ type: 'list', sections: [dynamic, literal, empty] });
    const pages = stage.resolveListSections(control);
    assert.deepEqual(pages.map(page => [page.header, page.kind, page.ids]), [
        ['red', 'actor', ['alice']],
        ['blue', 'actor', ['bob']],
        ['Crew', 'actor', ['bob']],
    ]);
    assert.equal(new Set(pages.map(page => page.key)).size, pages.length);
    assert.throws(() => stage.resolveValue(HEADER_VARIABLE_VALUE, 'text'), /header/i);
    assert.deepEqual(stage.resolveTextList(globalStatReference('Title')), ['Squad']);
});

test('List Screen headers expand Stat and Function macros for display', () => {
    const { stage } = fixture();
    const screen = new Screen({ type: 'list', sections: [
        { ...createListSection(), header: '{{Title}} / {{Greeting}}', contentSource: globalStatReference('Crew') },
        { ...createListSection(), headerSource: functionReference('macro-teams'), contentSource: globalStatReference('Crew') },
    ] });

    assert.deepEqual(buildListContentPages(stage, screen, () => {}).map(page => page.title), [
        'Squad / Hello',
        'Squad',
        'Hello',
    ]);
});

test('a failing header source is skipped without hiding other sections', () => {
    const { stage, configuration } = fixture();
    configuration.functions.push({ id: 'broken', name: 'Broken', description: '', returnType: 'textList', script: 'throw new Error("nope");' });
    const errors = mock.method(console, 'error', () => {});
    try {
        const control = new Screen({ type: 'list', sections: [
            { ...createListSection(), headerSource: functionReference('broken'), contentSource: globalStatReference('Crew') },
            { ...createListSection(), header: 'Crew', contentSource: globalStatReference('Crew') },
        ] });
        assert.deepEqual(stage.resolveListSections(control).map(page => page.header), ['Crew']);
        assert.equal(errors.mock.callCount(), 1);
    } finally {
        errors.mock.restore();
    }
});

test('card details resolve content stats and functions bound to the card and header', () => {
    const { stage } = fixture();
    const mood = stage.resolveListCardDetail(contentStatReference('actor', 'Mood'), 'actor', 'alice', 'red');
    assert.equal(mood?.label, 'Mood');
    assert.equal(mood?.value, 3);
    const label = stage.resolveListCardDetail(functionReference('label', { Who: variableContentValue('actor'), Team: HEADER_VARIABLE_VALUE }), 'actor', 'bob', 'blue');
    assert.equal(label?.value, 'blue:bob');
    assert.equal(stage.resolveListCardDetail(contentStatReference('item', 'Mood'), 'actor', 'alice', 'red'), undefined);
});

test('content-bound stat displays resolve their source with per-card availability and carry the control', () => {
    const { stage, configuration, save } = fixture();
    // Availability evaluation needs the content stat definitions, as the real schedule context provides.
    stage.getScheduleContext = () => ({ globalStats: configuration.globalStats, globalStatValues: save.globalStatValues, actorStats: configuration.actorStats });
    const moodBadge = new Control({
        type: 'statDisplay', name: 'Mood Display', contentType: 'actor', displaySource: contentStatReference('actor', 'Mood'),
        displayType: 'rating', label: 'Mood!',
        availabilityConditions: [[{ type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Mood', comparison: 'greaterThan', value: 4 }]],
    });
    const labelBadge = new Control({
        type: 'statDisplay', name: 'Label Display', contentType: 'actor',
        displaySource: functionReference('label', { Who: variableContentValue('actor'), Team: HEADER_VARIABLE_VALUE }),
    });
    const numberBadge = new Control({ type: 'statDisplay', name: 'Number Display', contentType: 'actor', displaySource: functionReference('unrelated') });
    configuration.controls = [moodBadge, labelBadge, numberBadge];

    // Availability binds the card's entity: Bob (Mood 5) passes, Alice (Mood 3) does not.
    const resolved = stage.resolveListCardDetail(controlReference(moodBadge.id), 'actor', 'bob', 'blue');
    assert.equal(resolved?.control, moodBadge);
    assert.equal(resolved?.value, 5);
    assert.equal(resolved?.stat?.name, 'Mood');
    assert.equal(stage.resolveListCardDetail(controlReference(moodBadge.id), 'actor', 'alice', 'red'), undefined);

    // Function sources bind the variable content and header like plain function details.
    assert.equal(stage.resolveListCardDetail(controlReference(labelBadge.id), 'actor', 'bob', 'blue')?.value, 'blue:bob');

    // Numeric function sources synthesize a stat so display settings have a range.
    const numeric = stage.resolveListCardDetail(controlReference(numberBadge.id), 'actor', 'bob', 'blue');
    assert.equal(numeric?.value, 1);
    assert.equal(numeric?.stat?.type, 'number');

    // Content-kind mismatches and unknown controls resolve to nothing.
    assert.equal(stage.resolveListCardDetail(controlReference(moodBadge.id), 'item', 'sword', 'blue'), undefined);
    assert.equal(stage.resolveListCardDetail(controlReference('missing'), 'actor', 'bob', 'blue'), undefined);
});

test('content-bound stat displays render on list cards with their display settings', () => {
    const { stage, configuration } = fixture();
    const moodBadge = new Control({
        type: 'statDisplay', name: 'Mood Display', contentType: 'actor',
        displaySource: contentStatReference('actor', 'Mood'), displayType: 'rating',
    });
    configuration.controls = [moodBadge];
    const section = { ...createListSection(), header: 'Crew', contentSource: globalStatReference('Crew') };
    configureCard(stage, section, { cardDetails: [controlReference(moodBadge.id)] });
    const pages = buildListContentPages(stage, new Screen({ type: 'list', sections: [section] }), () => {});
    const html = renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage} pages={pages} isVerticalLayout={false} /></TooltipProvider>);
    assert.match(html, new RegExp(`data-popup-card-detail="${controlReference(moodBadge.id)}"`));
    assert.match(html, /aria-label="Mood: 5 of 5"/);
    assert.doesNotMatch(html, />Mood<\/span>/);
    assert.doesNotMatch(html, /Mood Badge/);
});

test('content-bound stat displays omit blank labels while preserving icons, values, and descriptions', () => {
    const { stage, configuration } = fixture();
    for (const displaySource of [contentStatReference('actor', 'Mood'), contentStatReference('actor', 'Team'), functionReference('greeting')]) {
        const badge = new Control({
            type: 'statDisplay', name: 'Internal display name', contentType: 'actor',
            displaySource, label: '   ', iconName: 'star', description: 'Display tooltip',
        });
        configuration.controls = [badge];
        const detail = stage.resolveListCardDetail(controlReference(badge.id), 'actor', 'bob', 'Crew');
        assert.ok(detail);
        const render = () => renderToStaticMarkup(<ListCardDetail detail={detail} stage={stage} isVerticalLayout={false} />);
        const html = render();
        assert.doesNotMatch(html, /Internal display name|>Mood<\/span>|>Team<\/span>|>Greeting<\/span>|title="Crew"/);
        if (detail.type === 'number' || detail.type === 'text') {
            assert.match(html, /data-testid="StarIcon"/);
            assert.match(html, /title="Display tooltip"/);
            assert.match(html, new RegExp(`>${detail.value}</(?:span|p)>`));
        }
        badge.label = 'Custom {{Greeting}}';
        assert.match(render(), /Custom Hello/);
    }
});

test('plain list stat details retain their source labels', () => {
    const { stage } = fixture();
    const detail = stage.resolveListCardDetail(contentStatReference('actor', 'Mood'), 'actor', 'bob', 'Crew');
    assert.ok(detail);
    const html = renderToStaticMarkup(<ListCardDetail detail={detail} stage={stage} isVerticalLayout={false} />);
    assert.match(html, />Mood<\/span>/);
    assert.match(html, />5<\/span>/);
});

test('location cards show reference-list badge labels above portraits in every layout', () => {
    const { stage, configuration } = fixture();
    const badge = new Control({
        type: 'statDisplay', contentType: 'location', displaySource: globalStatReference('Crew'),
        label: 'Visitors at {{content:name}} {{icon:star}}', iconName: 'favorite',
    });
    const card = new Control({
        type: 'card', contentType: 'location', showPortrait: false,
        cardDetails: [controlReference(badge.id)],
    });
    configuration.controls = [card, badge];
    for (const compact of [false, true]) {
        for (const orientation of ['horizontal', 'vertical'] as const) {
            const render = () => renderToStaticMarkup(
                <ContentCardControl stage={() => stage} control={card} kind="location" id="park"
                    orientation={orientation} compact={compact} />,
            );
            const html = render();
            const labelIndex = html.indexOf('>Visitors at Park ');
            assert.ok(labelIndex >= 0, 'the context-bound label is visible text');
            assert.ok(labelIndex < html.indexOf('role="list"'), 'the label precedes the portraits');
            assert.match(html, /data-testid="StarIcon"/);
            assert.ok(html.indexOf('data-testid="FavoriteIcon"') < labelIndex, 'the configured icon precedes the label');
            const detailClass = html.match(/data-popup-card-detail="[^"]+"[^>]*class="([^"]+)"/)?.[1].match(/css-[\w-]+/)?.[0];
            assert.ok(detailClass);
            assert.match(html, new RegExp(`\\.${detailClass}\\{[^}]*flex-direction:column`));
            assert.match(html, /role="listitem"[^>]*aria-label="Bob"/);
            badge.label = '   ';
            const unlabeled = render();
            assert.doesNotMatch(unlabeled, /Visitors at Park|data-testid="StarIcon"/);
            assert.match(unlabeled, /role="listitem"[^>]*aria-label="Bob"/);
            assert.ok(unlabeled.indexOf('data-testid="FavoriteIcon"') < unlabeled.indexOf('role="list"'), 'the icon precedes the content');
            const iconOnlyClass = unlabeled.match(/data-popup-card-detail="[^"]+"[^>]*class="([^"]+)"/)?.[1].match(/css-[\w-]+/)?.[0];
            assert.ok(iconOnlyClass);
            assert.match(unlabeled, new RegExp(`\\.${iconOnlyClass}\\{[^}]*flex-direction:row`));
            badge.iconName = '';
            assert.doesNotMatch(render(), /data-testid="FavoriteIcon"/);
            badge.label = 'Visitors at {{content:name}} {{icon:star}}';
            assert.match(render(), />Visitors at Park /);
            badge.iconName = 'favorite';
        }
    }
});

test('content-bound stat display editor exposes scope and source help', () => {
    const { stage, configuration } = fixture();
    const display = new Control({
        type: 'statDisplay', contentType: 'actor', displaySource: contentStatReference('actor', 'Mood'),
    });
    configuration.controls = [display];
    const html = renderToStaticMarkup(<ControlDetailPanel control={display} stage={() => stage} />);
    assert.match(html, /<option value="statDisplay" selected="">Stat Display<\/option>/);
    assert.match(html, /placeholder="No label"/);
    assert.match(html, /Content Type \(optional\)/);
    for (const title of ['Control priority', 'Control availability', 'Display content type', 'Display value source', 'Display label', 'Number display']) {
        assert.match(html, new RegExp(`aria-label="${title}"`));
    }
    assert.doesNotMatch(html, /\(List Screens\)|Use source name|A stat of the chosen|Evaluated per entry|Function sources use|Arguments follow parameter order/);
});

test('global stat displays remain unscoped and expose their global stat picker', () => {
    const { stage } = fixture();
    const display = new Control({ type: 'statDisplay' });
    const html = renderToStaticMarkup(<ControlDetailPanel control={display} stage={() => stage} />);
    assert.match(html, /<option value="" selected="">Global<\/option>/);
    assert.match(html, /Global Stat/);
});

test('card click actions bind Variable to the clicked content', () => {
    const { stage, save } = fixture();
    const card = new Control({ type: 'card',
        actions: [{ id: 'bump', kind: 'stat' as const, targetType: 'actor' as const, targetId: 'variable', statId: 'Mood', operation: 'adjust' as const, value: 2 }],
    });
    assert.equal(stage.runCardActions(card, 'actor', 'bob', 'Crew'), null);
    assert.equal(save.actors.bob.statMap.Mood, 7);
    assert.equal(save.actors.alice.statMap.Mood, 3);
});

test('List pages render their selected Card Control and run its actions', () => {
    const { stage, configuration } = fixture();
    const clickable = {
        ...createListSection(), headerSource: functionReference('teams'), contentSource: membersByHeader,
    };
    const badge = new Control({ type: 'statDisplay', contentType: 'actor', displaySource: contentStatReference('actor', 'Mood'), label: 'Mood' });
    configuration.controls.push(badge);
    const control = configureCard(stage, clickable, {
        cardDetails: [controlReference(badge.id)],
        actions: [{ id: 'bump', kind: 'stat' as const, targetType: 'actor' as const, targetId: 'variable', statId: 'Mood', operation: 'adjust' as const, value: 1 }],
    });
    const passive = { ...createListSection(), header: 'Crew', contentSource: globalStatReference('Crew') };
    const onAction = mock.fn();
    const pages = buildListContentPages(stage, new Screen({ type: 'list', sections: [clickable, passive] }), onAction);
    assert.deepEqual(pages.map(page => page.title), ['red', 'blue', 'Crew']);
    const [red, , crew] = pages;
    assert.equal(crew.cards[0].onClick, undefined);
    let renderer: ReactTestRenderer;
    act(() => { renderer = create(<TooltipProvider><ContentCardControl stage={() => stage} control={control} kind="actor" id={red.cards[0].id} onAction={onAction} /></TooltipProvider>); });
    act(() => renderer.root.findAllByType('div').find(node => node.props['data-card-control'] === control.id)!.props.onClick());
    act(() => renderer.unmount());
    assert.equal(onAction.mock.callCount(), 1);
    assert.equal(stage.getSave().actors.alice.statMap.Mood, 4);

    const html = renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage} pages={pages} isVerticalLayout={false} /></TooltipProvider>);
    assert.match(html, /data-content-card="actor"/);
    assert.match(html, /Alice/);
    assert.ok(html.includes(`data-popup-card-detail="${controlReference(badge.id)}"`));
    assert.match(html, /<button[^>]*aria-label="Next: blue"/);
    assert.match(html, /<button[^>]*aria-label="Previous: Crew"/);
});

test('content card lists hide empty pages and show an empty state', () => {
    const { stage } = fixture();
    const html = renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage} isVerticalLayout={false} emptyTitle="Nothing" emptyMessage="Empty here."
        pages={[{ key: 'a', title: 'Hidden', cards: [] }]} /></TooltipProvider>);
    assert.doesNotMatch(html, /Hidden/);
    assert.match(html, /Nothing/);
    assert.match(html, /Empty here\./);
    const locations = renderToStaticMarkup(<TooltipProvider><ContentCardList stage={() => stage} isVerticalLayout={false}
        pages={[{ key: 'p', title: 'Places', cards: [{ key: 'park', kind: 'location', id: 'park', subtitle: 'Unavailable', disabled: true, onClick: () => {} }] }]} /></TooltipProvider>);
    assert.match(locations, /data-content-card="location"/);
    assert.match(locations, /role="button" aria-disabled="true"/);
    assert.match(locations, /Park/);
    assert.match(locations, /Unavailable/);
});

test('editor pickers offer header, content, and badge detail sources', () => {
    const { stage } = fixture();
    const headers = listHeaderSourceOptions(stage).map(option => option.key);
    assert.ok(headers.includes(functionReference('teams')));
    assert.ok(headers.includes(functionReference('label')));
    assert.ok(headers.includes(globalStatReference('Title')));
    assert.ok(!headers.includes(functionReference('members')));
    assert.deepEqual(listContentSourceOptions(stage).map(option => option.key), [functionReference('members'), globalStatReference('Crew')]);
    const functions = stage.getConfiguration().functions.map(fn => functionReference(fn.id));
    assert.deepEqual(contentDetailSourceOptions(stage, 'actor').map(option => option.key), [...functions, 'actorStat:Mood', 'actorStat:Team']);
    assert.deepEqual(contentDetailSourceOptions(stage, 'item').map(option => option.key), functions);
    assert.deepEqual(listDetailOptions(stage, 'actor'), []);
    assert.deepEqual(listDetailOptions(stage, 'item'), []);
});

test('badge source options include void functions and nested function values bind to the card', () => {
    const { stage, configuration } = fixture();
    configuration.functions.push(
        { id: 'inner', name: 'Inner', description: '', returnType: 'number',
            parameters: [stat('Who', 'actor', '')], script: "return arg('Who') === 'bob' ? 7 : 0;" },
        { id: 'outer', name: 'Outer', description: '', returnType: 'number',
            parameters: [stat('Value', 'number', 0)], script: "return arg('Value') * 2;" },
        { id: 'void', name: 'Void', description: '', returnType: 'void', script: '' },
    );
    const control = new Control({ type: 'statDisplay', contentType: 'actor',
        displaySource: functionReference('outer', { Value: functionReference('inner', { Who: variableContentValue('actor') }) }) });
    configuration.controls.push(control);
    const options = contentDetailSourceOptions(stage, 'actor').map(option => option.key);
    assert.ok(options.includes(functionReference('outer')));
    assert.ok(options.includes(functionReference('void')));
    assert.equal(stage.resolveListCardDetail(controlReference(control.id), 'actor', 'bob', '')?.value, 14);
});

test('list detail pickers offer active stat displays matching the content kind', () => {
    const { stage, configuration } = fixture();
    const moodBadge = new Control({ type: 'statDisplay', name: 'Mood Display', contentType: 'actor', displaySource: contentStatReference('actor', 'Mood') });
    const itemBadge = new Control({ type: 'statDisplay', name: 'Quality Display', contentType: 'item' });
    configuration.controls = [
        moodBadge,
        itemBadge,
        new Control({ type: 'statDisplay', name: 'Hidden Display', contentType: 'actor', active: false }),
        new Control({ type: 'statDisplay', name: 'Global Display' }),
        new Control({ type: 'button', name: 'Button' }),
    ];
    const actorOptions = listDetailOptions(stage, 'actor');
    assert.deepEqual(actorOptions.map(option => option.key), [controlReference(moodBadge.id)]);
    assert.equal(actorOptions[0].category, 'Stat Displays');
    assert.deepEqual(listDetailOptions(stage, 'item').map(option => option.key), [controlReference(itemBadge.id)]);
});

test('Screen editor switches between Map and List options; Controls only select Screens', () => {
    const { stage, configuration } = fixture();
    const section = { ...createListSection(), header: 'Crew', contentSource: globalStatReference('Crew') };
    const screen = new Screen({ name: 'Crew List', type: 'list', sections: [section] });
    configuration.screens.push(screen, new Screen({ name: 'World Map' }));
    const props = { stage: () => stage, isCreatorMode: true, onChange: () => {}, onDeactivate: () => {} };
    const list = renderToStaticMarkup(<ScreenDetailPanel {...props} screen={screen} />);
    assert.match(list, /value="list" selected="">List/);
    assert.match(list, /Add Header/);
    assert.match(list, /Card Control/);
    assert.doesNotMatch(list, /Card Details|Card Click Actions|Entry Visibility|Entry Availability/);
    assert.doesNotMatch(list, /Map Image URL|Add Link/);
    const map = renderToStaticMarkup(<ScreenDetailPanel {...props} screen={configuration.screens[1]} />);
    assert.match(map, /Map Image URL|Add Link/);
    assert.doesNotMatch(map, /Add Header/);
    const control = renderToStaticMarkup(<ControlDetailPanel stage={() => stage} control={new Control({ type: 'popup', screenId: screen.id })} />);
    assert.match(control, /Crew List \(List\)/);
    assert.match(control, /World Map \(Map\)/);
    assert.doesNotMatch(control, /Add Header|Card Details|control-popup-display/);
});

for (const isCreatorMode of [true, false]) {
    test(`Screen type and List rules persist on editor exit (creator: ${isCreatorMode})`, () => {
        const { stage, configuration, save } = fixture();
        const section = { ...createListSection(), header: 'Crew', contentSource: globalStatReference('Crew') };
        const screen = new Screen({ name: 'Switchable', sections: [section], imageUrl: '' });
        configuration.screens = [screen];
        save.screens = [new Screen(screen)];
        stage.updateConfiguration = updates => Object.assign(configuration, updates);
        const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
        Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
        let renderer: ReactTestRenderer | undefined;
        try {
            act(() => {
                renderer = create(<TooltipProvider><ScreenDetailPanel screen={isCreatorMode ? screen : save.screens[0]}
                    stage={() => stage} isCreatorMode={isCreatorMode} onChange={() => {}} onDeactivate={() => {}} /></TooltipProvider>);
            });
            assert.ok(renderer);
            const addButton = renderer.root.findAllByType('button').find(button =>
                button.children.some(child => typeof child === 'string' && child.includes('Add Button')));
            assert.ok(addButton);
            act(() => addButton.props.onClick());
            act(() => renderer!.root.findByProps({ 'aria-label': 'Screen Type' }).props.onChange({ target: { value: 'list' } }));
            assert.equal(renderer.root.findAllByProps({ 'aria-label': 'Expand Markers' }).length, 0);
            configureCard(stage, section);
            const editor = renderer.root.findByType(ListSectionsEditor);
            act(() => editor.props.onChange([section]));
            act(() => renderer!.unmount());
            renderer = undefined;
            const saved = (isCreatorMode ? configuration : save).screens[0];
            assert.equal(saved.type, 'list');
            assert.deepEqual(saved.sections, [section]);
        } finally {
            if (renderer) act(() => renderer?.unmount());
            if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
            else Reflect.deleteProperty(globalThis, 'window');
        }
    });
}

test('Apply immediately flushes a pending Screen type edit into the active save', () => {
    const { stage, configuration, save } = fixture();
    const screen = new Screen({ name: 'Switchable', sections: [{ ...createListSection(), header: 'Crew' }] });
    configuration.screens = [screen];
    stage.updateConfiguration = updates => Object.assign(configuration, updates);
    stage.showPriorityMessage = () => {};
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
    let renderer: ReactTestRenderer | undefined;
    try {
        act(() => {
            renderer = create(<TooltipProvider><ScreenDetailPanel screen={screen} stage={() => stage}
                isCreatorMode onChange={() => {}} onDeactivate={() => {}} /></TooltipProvider>);
        });
        assert.ok(renderer);
        act(() => renderer!.root.findByProps({ 'aria-label': 'Screen Type' }).props.onChange({ target: { value: 'list' } }));
        const apply = renderer.root.findAllByType('button').find(button => button.children.includes('Apply'));
        assert.ok(apply);
        act(() => apply.props.onClick());
        assert.equal(save.screens[0].type, 'list');
        assert.equal(save.screens[0].sections[0].header, 'Crew');
        assert.equal(save.screens[0].links.length, 1);
    } finally {
        if (renderer) act(() => renderer?.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('text pickers offer the header variable only inside list pop-up contexts and retain selected bindings', () => {
    const text = stat('Team', 'text', '');
    let changed: StatValue | undefined;
    const render = (headerAvailable: boolean) => <HeaderVariableContext.Provider value={headerAvailable}>
        <StatValueInput stat={text} value="red" onChange={value => { changed = value; }} />
    </HeaderVariableContext.Provider>;
    let renderer!: ReturnType<typeof create>;
    act(() => { renderer = create(render(false)); });
    try {
        assert.ok(!renderer.root.findByType(SearchableOptionPicker).props.options.some((option: { key: string }) => option.key === HEADER_VARIABLE_VALUE));
        act(() => { renderer.update(render(true)); });
        const picker = renderer.root.findByType(SearchableOptionPicker);
        assert.ok(picker.props.options.some((option: { key: string }) => option.key === HEADER_VARIABLE_VALUE));
        act(() => picker.props.onChange(HEADER_VARIABLE_VALUE));
        assert.equal(changed, HEADER_VARIABLE_VALUE);
        assert.equal(renderer.root.findAllByType('input').length, 0);
    } finally {
        act(() => renderer.unmount());
    }
    const bound = renderToStaticMarkup(<StatValueInput stat={text} value={HEADER_VARIABLE_VALUE} onChange={() => {}} />);
    assert.match(bound, />Header</);
    assert.doesNotMatch(bound, /Replace|<input/);
});
