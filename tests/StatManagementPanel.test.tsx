import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { act, create } from 'react-test-renderer';
import { renderToStaticMarkup } from 'react-dom/server';
import { GameConfiguration, SaveType, Stage } from '../src/Stage';
import { cloneStat } from '../src/content/Stat';
import { DEFAULT_UI_SETTINGS } from '../src/content/Style';
import { StatManagementPanel } from '../src/screens/StatManagementPanel';
import { StatsDetailPanel } from '../src/screens/StatsDetailPanel';
import { RulesManagementPanel } from '../src/screens/RulesManagementPanel';
import { ContentManagementScreen } from '../src/screens/ContentManagementScreen';
import { TooltipProvider } from '../src/components/TooltipContext';
import { Button } from '../src/components/UiComponents';
import { StatValueInput } from '../src/components/StatValueInput';
import { globalStatReference } from '../src/content/Function';
import { CategorizedEntrySidebar } from '../src/components/CategorizedEntrySidebar';

const fixture = () => {
    const configuration: GameConfiguration = {
        actors: [], items: [], locations: [], screens: [], universalSchedule: {},
        lorebook: [], calendarEvents: [],
        globalStats: [cloneStat({ id: 'weather', name: 'Weather', type: 'text', default: 'Sunny' })],
        actorStats: [cloneStat({ id: 'health', name: 'Health', type: 'number', default: 50 })],
        locationStats: [cloneStat({ id: 'danger', name: 'Danger', type: 'number', default: 0 })],
        itemStats: [cloneStat({ id: 'weight', name: 'Weight', type: 'number', default: 1 })],
        globalStatValues: { weather: 'Rainy' }, statUpdateRules: [], controls: [], functions: [],
        uiSettings: DEFAULT_UI_SETTINGS, title: '', titleImageUrl: '', titleImagePrompt: '',
        backgroundImageUrl: '', backgroundImagePrompt: '', startingDate: '2026-10-21',
        artStyle: '', creatorNotes: '', versionNotes: '', castActorIds: [], slideshowLocationIds: [],
        dateMode: 'calendar', timeMode: 'timeOfDay', useEvents: false,
    };
    const save: SaveType = {
        playerId: '', actors: {}, atlas: {}, inventory: [], screens: [],
        universalSchedule: {}, timeline: [], timestamp: 0, globalStatValues: { weather: 'Rainy' },
    };
    const stage: Stage = Object.create(Stage.prototype);
    stage.getConfiguration = () => configuration;
    stage.getSave = () => save;
    stage.areEventsEnabled = () => configuration.useEvents;
    stage.getManagedCalendarEvents = () => [];
    stage.isOwner = true;
    stage.saveGame = mock.fn();
    stage.showPriorityMessage = mock.fn();
    return { stage, configuration, save };
};

test('creator stats start with four collapsed categories and a selection prompt', () => {
    const { stage } = fixture();
    const html = renderToStaticMarkup(<StatManagementPanel stage={() => stage} isCreatorMode />);
    for (const category of ['Global', 'Actor', 'Location', 'Item']) {
        assert.match(html, new RegExp(`${category} \\(1\\)`));
    }
    assert.equal((html.match(/aria-expanded="false"/g) || []).length, 4);
    for (const name of ['Weather', 'Health', 'Danger', 'Weight']) {
        assert.doesNotMatch(html, new RegExp(name));
    }
    assert.equal((html.match(/ New<\/button>/g) || []).length, 4);
    assert.match(html, /Select a stat to view and edit details/);
    assert.match(html, /grid-template-columns:minmax\(280px, 360px\) minmax\(0, 1fr\)/);
    assert.doesNotMatch(html, /Universal Schedule|Stat Update Events|Setting name|Stat name|>Expand</);
});

test('empty stat categories remain available for creating stats', () => {
    const { stage, configuration } = fixture();
    configuration.globalStats = [];
    configuration.actorStats = [];
    configuration.locationStats = [];
    configuration.itemStats = [];
    const html = renderToStaticMarkup(<StatManagementPanel stage={() => stage} isCreatorMode />);
    assert.equal((html.match(/aria-expanded="false"/g) || []).length, 4);
    assert.doesNotMatch(html, /No stats\./);
    assert.equal((html.match(/ New<\/button>/g) || []).length, 4);
});

for (const category of ['global', 'actor', 'location', 'item'] as const) {
    test(`${category} stat details retain editing, reordering and removal without a collapse toggle`, () => {
        const { stage, configuration } = fixture();
        const stat = configuration[`${category}Stats`][0];
        const html = renderToStaticMarkup(
            <TooltipProvider>
                <StatsDetailPanel
                    stat={stat} category={category} index={0} total={2} typeLabel={`${category} Stat`}
                    selfStats={[stat]} globalStats={configuration.globalStats} actorStats={configuration.actorStats}
                    conditionActors={[]} valueActors={[]} items={[]} locations={[]} stage={() => stage}
                    onMove={() => {}} onRemove={() => {}} onPatch={() => {}}
                />
            </TooltipProvider>,
        );
        assert.match(html, new RegExp(`value="${stat.name}"`));
        assert.match(html, /Send to LLM/);
        assert.match(html, /<button[^>]*disabled=""[^>]*aria-label="Move stat up"/);
        assert.match(html, /aria-label="Move stat down"/);
        assert.match(html, new RegExp(`Remove ${category} Stat`));
        assert.doesNotMatch(html, />Expand<|>Collapse<|Reset .* to configured default/);
        if (category === 'global') {
            assert.match(html, /Default Value Rules/);
        }
    });
}

test('rules contain the existing schedule and recurring updates with configured stat context', () => {
    const { stage, configuration } = fixture();
    configuration.statUpdateRules = [{
        id: 'tick', conditions: [], updates: [
            { id: 'heal', targetType: 'actor', targetId: 'any', statId: 'health', operation: 'adjust', value: 2 },
            { id: 'risk', targetType: 'location', targetId: 'any', statId: 'danger', operation: 'adjust', value: 1 },
            { id: 'load', targetType: 'item', targetId: 'any', statId: 'weight', operation: 'set', value: 5 },
        ],
    }];
    const html = renderToStaticMarkup(<RulesManagementPanel stage={() => stage} />);
    assert.match(html, /Universal Schedule/);
    assert.match(html, /No universal schedule entries/);
    assert.match(html, /Stat Update Events/);
    assert.match(html, /Health adjust by 2; Danger adjust by 1; Weight set to 5/);
    assert.match(html, /Every time period/);
    assert.doesNotMatch(html, /Select a stat/);
});

test('rules display startup events alongside recurring events using the same action summaries', () => {
    const { stage, configuration } = fixture();
    configuration.functions = [{ id: 'initialize', name: 'Initialize world', description: '', returnType: 'void', script: '' }];
    configuration.statUpdateRules = [{
        id: 'startup', trigger: 'startup', conditions: [], updates: [
            { id: 'scene', kind: 'skit', locationId: 'town', actorIds: [] },
            { id: 'invoke', kind: 'function', functionId: 'initialize' },
            { id: 'weather', targetType: 'global', targetId: 'any', statId: 'weather', operation: 'set', value: 'Snowy' },
        ],
    }];
    const html = renderToStaticMarkup(<RulesManagementPanel stage={() => stage} />);
    assert.match(html, /New game start-up/);
    assert.match(html, /Start a skit; Invoke Initialize world; Weather set to Snowy/);
    assert.match(html, /Without a skit, new games open on the map/);
});

test('manage-mode stats retain the global-value editor and do not expose creator rules', () => {
    const { stage } = fixture();
    const html = renderToStaticMarkup(
        <TooltipProvider><StatManagementPanel stage={() => stage} isCreatorMode={false} /></TooltipProvider>,
    );
    assert.match(html, /Weather/);
    assert.match(html, /Rainy/);
    assert.doesNotMatch(html, /Select a stat|Health|Universal Schedule|Stat Update Events/);
    assert.match(html, /aria-label="Reset Weather to configured default"/);
});

test('Manage resets only the selected saved stat and displays the configured default without changing configuration', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(cloneStat({ id: 'enabled', name: 'Enabled', type: 'boolean', default: false }));
    save.globalStatValues.enabled = true;
    const originalConfiguration = JSON.stringify(configuration);
    let renderer: ReturnType<typeof create>;
    act(() => {
        renderer = create(
            <TooltipProvider><StatManagementPanel stage={() => stage} isCreatorMode={false} /></TooltipProvider>,
        );
    });
    try {
        const reset = (name: string) => {
            act(() => renderer.root.findAllByType(Button)
                .find(button => button.props['aria-label'] === `Reset ${name} to configured default`)!.props.onClick());
        };
        reset('Weather');
        assert.deepEqual(save.globalStatValues, { weather: 'Sunny', enabled: true });
        assert.equal(renderer.root.findAllByType(StatValueInput).find(input => input.props.stat.id === 'weather')?.props.value, 'Sunny');
        reset('Enabled');
        assert.equal(save.globalStatValues.enabled, false);
        assert.equal(JSON.stringify(configuration), originalConfiguration);
        assert.equal(stage.saveGame.mock.callCount(), 2);
    } finally {
        act(() => renderer.unmount());
    }
});

test('Manage reset evaluates default rules and references against the current save and reports resolution failures', () => {
    const { stage, configuration, save } = fixture();
    configuration.globalStats.push(cloneStat({ id: 'source', name: 'Source', type: 'text', default: 'Configured' }));
    save.globalStatValues.source = 'Current';
    const weather = configuration.globalStats[0];
    weather.defaultValueRules = [{
        id: 'current', value: globalStatReference('source'),
        conditions: [[{ type: 'globalStat', statId: 'source', comparison: 'equals', value: 'Current' }]],
    }];
    let renderer: ReturnType<typeof create>;
    act(() => {
        renderer = create(
            <TooltipProvider><StatManagementPanel stage={() => stage} isCreatorMode={false} /></TooltipProvider>,
        );
    });
    const errorLog = mock.method(console, 'error', () => {});
    try {
        const reset = () => act(() => renderer.root.findAllByType(Button)
            .find(button => button.props['aria-label'] === 'Reset Weather to configured default')!.props.onClick());
        reset();
        assert.equal(save.globalStatValues.weather, 'Current');
        save.globalStatValues.source = 'Changed';
        reset();
        assert.equal(save.globalStatValues.weather, 'Sunny');
        weather.defaultValueRules = [{ id: 'invalid', value: globalStatReference('missing'), conditions: [] }];
        reset();
        assert.equal(save.globalStatValues.weather, 'Sunny');
        assert.equal(stage.saveGame.mock.callCount(), 2);
        assert.equal(errorLog.mock.callCount(), 1);
        assert.equal(stage.showPriorityMessage.mock.calls[0].arguments[0], 'Failed to reset Weather. Check console for details.');
    } finally {
        errorLog.mock.restore();
        act(() => renderer.unmount());
    }
});

test('creator stat type subheaders track populated types and new stats open their group', () => {
    const { stage, configuration } = fixture();
    configuration.globalStats.push(cloneStat({ id: 'mood', name: 'Mood', type: 'text', default: '' }));
    configuration.globalStats.push(cloneStat({ id: 'count', name: 'Count', type: 'number', default: 0 }));
    stage.updateConfiguration = updates => { Object.assign(configuration, updates); };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
    let renderer: ReturnType<typeof create>;
    act(() => {
        renderer = create(<TooltipProvider><StatManagementPanel stage={() => stage} isCreatorMode /></TooltipProvider>);
    });
    try {
        const sidebar = () => renderer.root.findByType(CategorizedEntrySidebar);
        const section = (id: string) => sidebar().props.sections.find((entry: { id: string }) => entry.id === id);
        assert.deepEqual(section('global').subsections.map((group: { title: string; entries: { id: string }[] }) => (
            [group.title, group.entries.map(stat => stat.id)]
        )), [['Number', ['count']], ['String', ['weather', 'mood']]]);

        act(() => sidebar().props.onToggleSection('global'));
        const heading = renderer.root.findAllByType('button').find(button => (
            button.findAllByType('span').some(span => span.children.join('') === 'String (2)')
        ));
        assert.ok(heading);
        assert.equal(heading.props['aria-expanded'], false);
        act(() => heading.props.onClick());
        assert.equal(heading.props['aria-expanded'], true);
        act(() => renderer.root.findAllByType('button').find(button => button.props['aria-pressed'] === false
            && button.findAllByType('span').some(span => span.children.join('') === 'Weather'))!.props.onClick());
        act(() => renderer.root.findByType(StatsDetailPanel).props.onPatch({ type: 'boolean', default: false }));
        assert.deepEqual(section('global').subsections.map((group: { title: string; entries: { id: string }[] }) => (
            [group.title, group.entries.map(stat => stat.id)]
        )), [['Boolean', ['weather']], ['Number', ['count']], ['String', ['mood']]]);
        assert.equal(sidebar().props.collapsedSubsections['global:boolean'], false);
        act(() => renderer.root.findByType(StatsDetailPanel).props.onRemove());
        assert.deepEqual(section('global').subsections.map((group: { title: string }) => group.title), ['Number', 'String']);

        act(() => sidebar().props.renderSectionAction(section('actor')));
        assert.equal(sidebar().props.collapsedSections.actor, false);
        assert.equal(sidebar().props.collapsedSubsections['actor:number'], false);
        assert.equal(renderer.root.findByType(StatsDetailPanel).props.stat.name, 'Name');
    } finally {
        act(() => renderer.unmount());
        if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
        else Reflect.deleteProperty(globalThis, 'window');
    }
});

test('Rules is a creator-only content tab, independent of calendar events, with a saved-tab fallback', () => {
    const { stage } = fixture();
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: { getItem: () => 'rules', setItem: () => {} },
    });
    try {
        const render = () => renderToStaticMarkup(
            <TooltipProvider><ContentManagementScreen stage={() => stage} onClose={() => {}} /></TooltipProvider>,
        );
        const creatorHtml = render();
        assert.match(creatorHtml, /role="switch" aria-label="Create mode" aria-checked="true"/);
        assert.match(creatorHtml, /Manage[\s\S]*aria-checked="true"[\s\S]*Create/);
        assert.match(creatorHtml, />Stats \(4\)<\/button>/);
        assert.match(creatorHtml, /> Rules<\/button>/);
        assert.match(creatorHtml, /Universal Schedule|Stat Update Events/);
        assert.doesNotMatch(creatorHtml, /Events \(0\)/);

        stage.isOwner = false;
        const manageHtml = render();
        assert.doesNotMatch(manageHtml, /role="switch"/);
        assert.doesNotMatch(manageHtml, /> Rules<\/button>|Universal Schedule|Stat Update Events/);
        assert.match(manageHtml, />Stats \(4\)<\/button>/);
        assert.match(manageHtml, /No actors|Create Actor|Select an actor/);
    } finally {
        if (descriptor) {
            Object.defineProperty(globalThis, 'sessionStorage', descriptor);
        } else {
            Reflect.deleteProperty(globalThis, 'sessionStorage');
        }
    }
});
