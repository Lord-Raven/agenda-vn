import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActorCard } from '../src/components/ActorCard';
import { Stage, GameConfiguration, SaveType } from '../src/Stage';
import { Actor } from '../src/content/Actor';
import { Control, controlReference, createDefaultCardControls } from '../src/content/Control';
import { cloneStat, Stat } from '../src/content/Stat';
import { DEFAULT_UI_SETTINGS } from '../src/content/Style';
import { SettingsScreen } from '../src/screens/SettingsScreen';
import { TooltipProvider } from '../src/components/TooltipContext';
import { ControlRenderer } from '../src/components/ControlRenderer';
import { OutcomeDisplay } from '../src/components/OutcomeDisplay';
import { OutcomeType } from '../src/content/Outcome';
import { functionReference } from '../src/content/Function';

const makeStat = (id: string, extra: Partial<Stat> = {}): Stat => cloneStat({
    id, name: id, type: 'number', default: 10, guidance: '',
    llmSees: { value: false, conditions: [] }, llmMaintained: { value: false, conditions: [] },
    ...extra,
});

const fixture = () => {
    const actor = new Actor({ id: 'alice', name: 'Alice', statMap: { Health: 7 } });
    const configuration: GameConfiguration = {
        actors: [actor], items: [], locations: [], screens: [], universalSchedule: {},
        lorebook: [], calendarEvents: [], actorStats: [makeStat('Health'), makeStat('Energy')],
        itemStats: [], locationStats: [], globalStats: [], globalStatValues: {}, statUpdateRules: [],
        controls: [], uiSettings: DEFAULT_UI_SETTINGS, title: '', titleImageUrl: '', titleImagePrompt: '',
        backgroundImageUrl: '', backgroundImagePrompt: '', startingDate: '2026-10-08',
        artStyle: '', creatorNotes: '', versionNotes: '', castActorIds: [], slideshowLocationIds: [],
        dateMode: 'calendar', timeMode: 'timeOfDay', useEvents: true,
    };
    const save: SaveType = {
        playerId: actor.id, actors: { [actor.id]: actor }, atlas: {}, inventory: [], screens: [],
        universalSchedule: {}, timeline: [], timestamp: 0, globalStatValues: {},
    };
    const stage: Stage = Object.create(Stage.prototype);
    stage.getConfiguration = () => configuration;
    stage.getPublishedConfiguration = () => configuration;
    stage.getSave = () => save;
    const render = () => renderToStaticMarkup(<TooltipProvider><ActorCard actor={actor} stage={() => stage} /></TooltipProvider>);
    return { actor, configuration, save, stage, render };
};

const setCardBadges = (configuration: GameConfiguration, badges: Control[]) => {
    const card = createDefaultCardControls()[0];
    card.cardDetails = badges.map(badge => controlReference(badge.id));
    configuration.controls = [card, ...badges];
    configuration.defaultActorCardId = card.id;
    return card;
};

test('button and stat controls substitute labels and descriptions on each render without changing templates', () => {
    const { configuration, save, stage } = fixture();
    configuration.globalStats = [
        makeStat('Gold', { default: 3 }),
        makeStat('Summary', { type: 'text', default: functionReference('summary') }),
    ];
    configuration.functions = [{ id: 'summary', name: 'Score summary', description: '', returnType: 'text', script: 'return `Gold: ${get("Gold")}`;' }];
    save.globalStatValues = { Gold: 5 };
    const control = new Control({
        label: '{{ Gold }} / {{Summary}} / {{Score summary}}',
        description: '{{user}} has {{global:Gold}} gold. {{Unknown}}',
        statId: 'Gold',
    });
    const render = () => renderToStaticMarkup(<ControlRenderer control={control} stage={() => stage} onActivate={() => {}} />);
    for (const type of ['button', 'statDisplay', 'statEditor'] as const) {
        control.type = type;
        const html = render();
        assert.match(html, /5 \/ Gold: 5 \/ Gold: 5/);
        assert.match(html, /title="Alice has 5 gold. \{\{Unknown\}\}"/);
    }
    save.globalStatValues.Gold = 0;
    assert.match(render(), /0 \/ Gold: 0 \/ Gold: 0/);
    assert.equal(control.label, '{{ Gold }} / {{Summary}} / {{Score summary}}');
    assert.equal(control.description, '{{user}} has {{global:Gold}} gold. {{Unknown}}');
});

test('button name and stat name fallbacks support tags while empty evaluated labels stay empty', () => {
    const { configuration, stage } = fixture();
    configuration.globalStats = [makeStat('Empty', { type: 'text', default: '' }), makeStat('value', { name: '{{user}} value' })];
    const render = (control: Control) => renderToStaticMarkup(<ControlRenderer control={control} stage={() => stage} onActivate={() => {}} />);
    assert.match(render(new Control({ name: 'Hello {{user}}' })), /Hello Alice/);
    assert.match(render(new Control({ type: 'statDisplay', statId: 'value' })), /Alice value/);
    assert.doesNotMatch(render(new Control({ label: '{{Empty}}', name: 'Do not fall back' })), /Empty|Do not fall back|Button</);
});

test('actor-card controls substitute tags with the displayed actor as char', () => {
    const { configuration, render } = fixture();
    configuration.globalStats = [makeStat('Gold', { default: 3 })];
    setCardBadges(configuration, [new Control({
        type: 'statDisplay', contentType: 'actor', displaySource: 'actorStat:Health',
        label: '{{char}}: {{char:Health}} / {{Gold}}',
        description: '{{user}} sees {{char}}',
    })]);
    const html = render();
    assert.match(html, /Alice: 7 \/ 3/);
    assert.match(html, /title="Alice sees Alice"/);
});

test('settings and outcome controls substitute labels and settings descriptions', () => {
    const { configuration, stage } = fixture();
    configuration.globalStats = [makeStat('Gold', { default: 3 })];
    const editor = new Control({ type: 'statEditor', statId: 'Gold', label: 'Setting {{Gold}}', description: '{{user}} has {{Gold}}' });
    configuration.controls = [
        new Control({ type: 'settings', barControls: [controlReference(editor.id)] }),
        editor,
        new Control({ type: 'statOutcome', statId: 'Gold', label: 'Result {{Gold}}' }),
        new Control({ type: 'statOutcome', outcomeStatTarget: 'actor', statId: 'Health', label: '{{char}} health {{char:Health}}' }),
    ];
    const html = renderToStaticMarkup(<TooltipProvider><SettingsScreen stage={() => stage} onCancel={() => {}} onConfirm={() => {}} setScreenType={() => {}} /></TooltipProvider>);
    assert.match(html, /Setting 3/);
    assert.match(html, /Alice has 3/);
    const outcomes = [
        { type: OutcomeType.PLAYER_STAT, description: '', details: { statName: 'Gold', changeValue: 1 } },
        { type: OutcomeType.ACTOR_STAT, description: '', details: { actorId: 'alice', statName: 'Health', changeValue: 1 } },
    ];
    const outcomeHtml = renderToStaticMarkup(<OutcomeDisplay outcomes={outcomes} stage={() => stage} />);
    assert.match(outcomeHtml, /World · Result 3/);
    assert.match(outcomeHtml, /Alice health 7/);
});

test('settings collections render headers and non-editor members while hiding unavailable collections', () => {
    const { configuration, save, stage } = fixture();
    configuration.globalStats = [makeStat('Gold', { default: 3 })];
    save.globalStatValues = { Gold: 5 };
    const display = new Control({ type: 'statDisplay', statId: 'Gold', label: 'Gold Display' });
    const button = new Control({ type: 'button', label: 'Reset Gold' });
    const hiddenEditor = new Control({ type: 'statEditor', statId: 'Gold', label: 'Hidden Editor' });
    configuration.controls = [
        new Control({
            type: 'settings', label: 'Economy {{Gold}}', subLabel: 'Shared gold options',
            barControls: [controlReference(display.id), controlReference(button.id)],
        }),
        new Control({
            type: 'settings', label: 'Hidden Section', barControls: [controlReference(hiddenEditor.id)],
            availabilityConditions: [[{ type: 'globalStat', statId: 'Gold', comparison: 'equals', value: 999 }]],
        }),
        display, button, hiddenEditor,
    ];
    const html = renderToStaticMarkup(<TooltipProvider><SettingsScreen stage={() => stage} onCancel={() => {}} onConfirm={() => {}} setScreenType={() => {}} /></TooltipProvider>);
    assert.match(html, /Economy 5/);
    assert.match(html, /Shared gold options/);
    assert.match(html, /Gold Display/);
    assert.match(html, /Reset Gold/);
    assert.doesNotMatch(html, /Hidden Section|Hidden Editor/);
});

test('string settings use only a text blank with literals or references in existing and new games', () => {
    const { configuration, save, stage } = fixture();
    const editor = new Control({ type: 'statEditor', statId: 'Text' });
    configuration.controls = [new Control({ type: 'settings', barControls: [controlReference(editor.id)] }), editor];
    configuration.functions = [{ id: 'greeting', name: 'Greeting', description: '', returnType: 'text', script: 'return "Hi";' }];
    for (const value of ['hello', functionReference('greeting')]) {
        configuration.globalStats = [makeStat('Text', { type: 'text', default: value })];
        save.globalStatValues = { Text: value };
        for (const isNewGame of [false, true]) {
            const html = renderToStaticMarkup(<TooltipProvider>
                <SettingsScreen stage={() => stage} isNewGame={isNewGame} onCancel={() => {}} onConfirm={() => {}} setScreenType={() => {}} />
            </TooltipProvider>);
            assert.match(html, new RegExp(`<textarea[^>]*rows="2"[^>]*>${value}</textarea>`));
            assert.doesNotMatch(html, /Edit text value|Choose text source|Formula value/);
        }
    }
});

test('control tag evaluation surfaces errors and cannot mutate game state', () => {
    const { configuration, save, stage } = fixture();
    configuration.globalStats = [makeStat('Gold', { default: 3 })];
    configuration.functions = [{ id: 'bad', name: 'Bad', description: '', returnType: 'text', script: 'set("Gold", 100); return "Done";' }];
    const control = new Control({ label: '{{Bad}}' });
    assert.throws(() => renderToStaticMarkup(<ControlRenderer control={control} stage={() => stage} onActivate={() => {}} />), /read-only/);
    assert.deepEqual(save.globalStatValues, {});
});

test('actor cards show age only in calendar mode and retain other metadata in day mode', () => {
    const { actor, configuration, render } = fixture();
    actor.birthDate = '2000-10-09';
    actor.role = 'Friend';
    assert.match(render(), /Friend • Age 25/);

    configuration.dateMode = 'turnBased';
    const html = render();
    assert.doesNotMatch(html, /Age/);
    assert.match(html, /Friend/);
    assert.equal(actor.birthDate, '2000-10-09');
});

test('actor cards show source attribution with a link icon after all other card content', () => {
    const { actor, configuration, render } = fixture();
    actor.sourcePath = 'SomeAuthor/a-character-with-id-aca19a976af2';
    actor.summary = 'Character summary';
    setCardBadges(configuration, [new Control({ type: 'statDisplay', contentType: 'actor', displaySource: 'actorStat:Health', label: 'Health' })]);

    const html = render();
    assert.match(html, /href="https:\/\/chub.ai\/characters\/SomeAuthor\/a-character-with-id-aca19a976af2"/);
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /data-testid="LinkIcon"[^]*<\/svg>SomeAuthor<\/a><\/div>$/);
    assert.ok(html.indexOf('Character summary') < html.indexOf('href="https://chub.ai/characters/'));
    assert.ok(html.indexOf('Health') < html.indexOf('href="https://chub.ai/characters/'));
});

test('actor cards omit source attribution when the path is empty or absent in an older save', () => {
    const { actor, render } = fixture();
    assert.doesNotMatch(render(), /chub\.ai\/characters\/|data-testid="LinkIcon"/);

    const restored = Actor.fromSave({ id: actor.id, name: actor.name });
    assert.equal(restored.sourcePath, '');
    Object.assign(actor, restored);
    assert.doesNotMatch(render(), /chub\.ai\/characters\/|data-testid="LinkIcon"/);
});

test('actor source attribution survives construction, cloning, and save round trips', () => {
    const sourcePath = 'SomeAuthor/a-character-with-id-aca19a976af2';
    const actor = new Actor({ name: 'Alice', sourcePath });
    assert.equal(actor.sourcePath, sourcePath);
    assert.equal(new Actor(actor).sourcePath, sourcePath);
    assert.equal(Actor.fromSave(JSON.parse(JSON.stringify(actor))).sourcePath, sourcePath);
});

for (const isNewGame of [false, true]) {
    for (const birthDate of ['', '2000-10-09']) {
        test(`settings show the birth-date field only in calendar mode (new game: ${isNewGame}, birth date: ${birthDate})`, () => {
            const { actor, configuration, stage } = fixture();
            actor.birthDate = birthDate;
            const renderSettings = () => renderToStaticMarkup(
                <TooltipProvider>
                    <SettingsScreen stage={() => stage} isNewGame={isNewGame}
                        onCancel={() => {}} onConfirm={() => {}} setScreenType={() => {}} />
                </TooltipProvider>,
            );
            const calendarHtml = renderSettings();
            assert.match(calendarHtml, /id="player-birth-date"/);
            assert.match(calendarHtml, birthDate ? /Birth Date \(25 years old\)/ : /Birth Date/);

            configuration.dateMode = 'turnBased';
            const dayHtml = renderSettings();
            assert.doesNotMatch(dayHtml, /player-birth-date|Birth Date|YYYY-MM-DD/);
            assert.match(dayHtml, /id="player-name"/);
            assert.equal(actor.birthDate, birthDate);
        });
    }
}

test('actor cards show only attached stat displays in selection order with actor values and defaults', () => {
    const { configuration, render } = fixture();
    assert.doesNotMatch(render(), /Health|Energy/);
    setCardBadges(configuration, [
        new Control({ type: 'statDisplay', contentType: 'actor', displaySource: 'actorStat:Health', label: 'Health' }),
        new Control({ type: 'statDisplay', contentType: 'actor', displaySource: 'actorStat:Energy', label: 'Energy' }),
        new Control({ type: 'statDisplay', contentType: 'actor', displaySource: 'actorStat:Missing', label: 'Missing' }),
    ]);
    configuration.controls.push(new Control({ type: 'statDisplay', statId: 'Health', placement: 'top' }));
    const html = render();
    assert.ok(html.indexOf('Health') < html.indexOf('Energy'));
    assert.match(html, />7</);
    assert.match(html, />10</);
});

test('actor-card rules react to stat changes, global state, actor identity, and deactivation', () => {
    const { actor, configuration, save, stage, render } = fixture();
    configuration.globalStats = [makeStat('Visible', { type: 'boolean', default: true })];
    const control = new Control({
        type: 'statDisplay', contentType: 'actor', displaySource: 'actorStat:Health', label: 'Health',
        availabilityConditions: [[
            { type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: '', property: 'identity', comparison: 'equals', value: 'alice' },
            { type: 'contentStat', contentType: 'actor', targetId: 'variable', statId: 'Health', comparison: 'greaterThan', value: 5 },
            { type: 'globalStat', statId: 'Visible', comparison: 'equals', value: true },
        ]],
    });
    setCardBadges(configuration, [control]);
    save.globalStatValues = { Visible: true };
    assert.match(render(), /Health/);
    actor.statMap.Health = 3;
    assert.doesNotMatch(render(), /Health/);
    actor.statMap.Health = 7;
    save.globalStatValues.Visible = false;
    assert.doesNotMatch(render(), /Health/);
    save.globalStatValues.Visible = true;
    const other = new Actor({ id: 'bob', statMap: { Health: 7 } });
    save.actors.bob = other;
    assert.equal(stage.resolveListCardDetail(controlReference(control.id), 'actor', other.id, ''), undefined);
    assert.deepEqual(stage.getVisibleControls('top'), []);
    assert.deepEqual(stage.getVisibleControls('bottom'), []);
    control.active = false;
    assert.doesNotMatch(render(), /Health/);
});

test('actor card badges support option labels, booleans, references, and numbers', () => {
    const { actor, configuration, render } = fixture();
    configuration.actorStats = [
        makeStat('Mood', { type: 'option', default: 'happy', options: [{ id: 'happy', name: 'Happy', description: '' }] }),
        makeStat('Ready', { type: 'boolean', default: true }),
        makeStat('Friends', { type: 'actorList', default: [actor.id] }),
        makeStat('Relationship', { default: 7 }),
    ];
    setCardBadges(configuration, configuration.actorStats.map(stat => new Control({ type: 'statDisplay', contentType: 'actor', displaySource: `actorStat:${stat.id}`, label: stat.name })));
    const html = render();
    assert.match(html, /Happy/);
    assert.match(html, /Yes/);
    assert.match(html, /Friends/);
    assert.match(html, /Alice/);
    assert.match(html, /Relationship/);
    assert.match(html, />7</);
});

test('cloning legacy stats drops exposure without creating controls', () => {
    const legacy = { ...makeStat('Legacy'), exposed: { value: true, conditions: [] } };
    assert.equal(Object.hasOwn(cloneStat(legacy), 'exposed'), false);
});

test('bottom controls can hinge on the active skit, its participants (excluding the player), and its location', () => {
    const { save, configuration, stage } = fixture();
    const inSkit = new Control({ availabilityConditions: [[{ type: 'skitState', field: 'active', comparison: 'equals', value: true }]] });
    const withBob = new Control({ availabilityConditions: [[{ type: 'skitState', field: 'participants', comparison: 'contains', value: 'bob' }]] });
    const soloWithPlayer = new Control({ availabilityConditions: [[{ type: 'skitState', field: 'participants', comparison: 'maximumLength', value: 1 }]] });
    const atPark = new Control({ availabilityConditions: [[{ type: 'skitState', field: 'location', comparison: 'equals', value: 'park' }]] });
    const outsideSkit = new Control({ availabilityConditions: [[{ type: 'skitState', field: 'active', comparison: 'equals', value: false }]] });
    configuration.controls = [inSkit, withBob, soloWithPlayer, atPark, outsideSkit];
    const visible = () => stage.getVisibleControls('bottom').map(control => control.id);

    assert.deepEqual(visible(), [soloWithPlayer.id, outsideSkit.id]);

    const skit = {
        initialActors: ['alice', 'carol'], initialLocationId: 'home', currentIndex: 0, over: false,
        script: [{}, { updatedActors: ['alice', 'bob'], updatedLocationId: 'park' }],
    } as unknown as NonNullable<SaveType['timeline']>[number]['skit'];
    save.timeline = [{ date: '2026-10-08', skit }];
    assert.deepEqual(visible(), [inSkit.id, soloWithPlayer.id]);

    skit!.currentIndex = 1;
    assert.deepEqual(visible(), [inSkit.id, withBob.id, soloWithPlayer.id, atPark.id]);

    skit!.over = true;
    assert.deepEqual(visible(), [soloWithPlayer.id, outsideSkit.id]);
});
