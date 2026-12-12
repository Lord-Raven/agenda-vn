import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { Stage, GameConfiguration, SaveType } from '../src/Stage';
import { createLoreEntry, generateLoreEntryContent } from '../src/content/Lore';
import { DEFAULT_UI_SETTINGS } from '../src/content/Style';
import { LorebookManagementPanel } from '../src/screens/LorebookManagementPanel';
import { LorebookDetailPanel } from '../src/screens/LorebookDetailPanel';
import { ConditionEditor } from '../src/components/ConditionEditor';
import { Actor } from '../src/content/Actor';
import { Button, ConfirmDialog } from '../src/components/UiComponents';

const fixture = () => {
    const configuration: GameConfiguration = {
        actors: [], items: [], locations: [], screens: [], universalSchedule: {},
        lorebook: [createLoreEntry({ title: 'Configured lore', content: 'Configuration content' })],
        calendarEvents: [], actorStats: [], itemStats: [], locationStats: [],
        globalStats: [], globalStatValues: {}, statUpdateRules: [], controls: [], functions: [],
        uiSettings: DEFAULT_UI_SETTINGS, title: '', titleImageUrl: '', titleImagePrompt: '',
        backgroundImageUrl: '', backgroundImagePrompt: '', startingDate: '2026-10-23',
        artStyle: '', creatorNotes: '', versionNotes: '', castActorIds: [], slideshowLocationIds: [],
        dateMode: 'calendar', timeMode: 'timeOfDay', useEvents: true,
    };
    const save: SaveType = {
        playerId: '', actors: {}, atlas: {}, inventory: [], screens: [],
        universalSchedule: {}, timeline: [], timestamp: 0, globalStatValues: {},
        lorebook: [createLoreEntry({ title: 'Saved lore', content: 'Save content' })],
    };
    const stage: Stage = Object.create(Stage.prototype);
    stage.getConfiguration = () => configuration;
    stage.getSave = () => save;
    return { stage, configuration, save };
};

test('lorebook management renders the selected detail from the appropriate source', () => {
    const { stage } = fixture();
    for (const isCreatorMode of [false, true]) {
        const html = renderToStaticMarkup(<LorebookManagementPanel stage={() => stage} isCreatorMode={isCreatorMode} />);
        assert.match(html, isCreatorMode ? /Configuration content/ : /Save content/);
        assert.doesNotMatch(html, isCreatorMode ? /Save content/ : /Configuration content/);
        assert.match(html, /overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;min-height:0;min-width:0;max-height:100%/);
        assert.match(html, /grid-template-columns:minmax\(280px, 360px\) minmax\(0, 1fr\)/);
        assert.match(html, />Clone<\/button>/);
        assert.match(html, />Delete<\/button>/);
        assert.match(html, />Generate<\/button>/);
        assert.equal(html.includes('>Apply</button>'), isCreatorMode);
    }
});

test('lore generation uses the title and draft without recent history and rejects empty responses', async () => {
    const { stage } = fixture();
    const lore = createLoreEntry({ title: 'The Citadel', type: 'location', content: 'A floating fortress for {{user}} with gardens.' });
    stage.generateText = async (prompt, min, max, fields, options) => {
        assert.match(prompt, /The Citadel/);
        assert.match(prompt, /location/);
        assert.match(prompt, /A floating fortress for \{\{user\}\} with gardens\./);
        assert.doesNotMatch(prompt, /recent events|Additional Context/);
        assert.deepEqual(options, { includeHistory: false, resolveUser: false });
        assert.equal(min, 10);
        assert.equal(max, 2000);
        assert.equal(fields?.[0].key, 'content');
        return '<CONTENT> The Citadel floats above its gardens. </CONTENT>';
    };
    assert.equal(await generateLoreEntryContent(lore, stage), 'The Citadel floats above its gardens.');
    assert.equal(lore.content, 'A floating fortress for {{user}} with gardens.');
    stage.generateText = async () => '<CONTENT>New entry from the title.</CONTENT>';
    assert.equal(await generateLoreEntryContent({ ...lore, content: '' }, stage), 'New entry from the title.');
    stage.generateText = async () => '<CONTENT> </CONTENT>';
    await assert.rejects(generateLoreEntryContent(lore, stage), /empty content/);
});

test('text generation includes history by default and can omit it', async () => {
    const { stage } = fixture();
    const requests: { include_history?: boolean; prompt: string }[] = [];
    Object.defineProperty(stage, 'generator', { value: {
        textGen: async (request: { include_history?: boolean; prompt: string }) => {
            requests.push(request);
            return { result: '<CONTENT>Generated.</CONTENT>' };
        },
    } });
    stage.getPlayerActor = () => new Actor({ name: 'Player' });
    await stage.generateText('Prompt {{user}}');
    stage.getPlayerActor = () => { throw new Error('No player in creator mode'); };
    await generateLoreEntryContent(createLoreEntry({ title: 'Entry', content: 'For {{user}}' }), stage);
    assert.equal(requests[0].include_history, true);
    assert.equal(requests[0].prompt, '{{messages}}Prompt Player');
    assert.equal(requests[1].include_history, false);
    assert.doesNotMatch(requests[1].prompt, /\{\{messages\}\}/);
    assert.match(requests[1].prompt, /For \{\{user\}\}/);
});

test('confirmed lore generation persists only content in the selected mode', async () => {
    for (const isCreatorMode of [false, true]) {
        const { stage, configuration, save } = fixture();
        stage.updateConfiguration = patch => { Object.assign(configuration, patch); };
        let resolve!: (response: string) => void;
        let requests = 0;
        stage.generateText = () => {
            requests++;
            return new Promise<string>(done => { resolve = done; });
        };
        const original = isCreatorMode ? configuration.lorebook[0] : save.lorebook[0];
        const other = isCreatorMode ? save.lorebook[0] : configuration.lorebook[0];
        let renderer!: ReactTestRenderer;
        act(() => { renderer = create(<LorebookManagementPanel stage={() => stage} isCreatorMode={isCreatorMode} />); });
        const generateButton = renderer.root.findAllByType(Button).find(button => button.props.children === 'Generate');
        assert.ok(generateButton);
        const dialog = () => renderer.root.findAllByType(ConfirmDialog).find(candidate => candidate.props.title === 'Generate Lore Entry')!;
        act(() => generateButton.props.onClick());
        assert.equal(dialog().props.isOpen, true);
        assert.equal(requests, 0);
        act(() => dialog().props.onCancel());
        assert.equal(requests, 0);
        act(() => generateButton.props.onClick());
        act(() => { dialog().props.onConfirm(); dialog().props.onConfirm(); });
        assert.equal(requests, 1);
        assert.equal(generateButton.props.disabled, true);
        await act(async () => { resolve('<CONTENT>Generated lore.</CONTENT>'); });
        const updated = (isCreatorMode ? configuration.lorebook : save.lorebook)[0];
        assert.deepEqual(updated, { ...original, content: 'Generated lore.' });
        assert.equal((isCreatorMode ? save.lorebook : configuration.lorebook)[0], other);
        act(() => renderer.unmount());
    }
});

test('generation preserves edits made while waiting and reports failures', async () => {
    const { stage } = fixture();
    let resolve!: (response: string) => void;
    stage.generateText = () => new Promise<string>(done => { resolve = done; });
    let lore = createLoreEntry({ title: 'Entry', content: 'Draft' });
    let renderer!: ReactTestRenderer;
    const renderPanel = () => <LorebookDetailPanel
        lore={lore} stage={() => stage} isCreatorMode={false} categories={[]}
        matchesExistingActor={false} matchesExistingLocation={false}
        onChange={patch => { lore = { ...lore, ...patch }; }}
        onTitleChange={() => {}} onClone={() => {}} onDelete={() => {}}
    />;
    act(() => { renderer = create(renderPanel()); });
    const dialog = () => renderer.root.findByType(ConfirmDialog);
    act(() => dialog().props.onConfirm());
    lore = { ...lore, content: 'Edited while waiting' };
    act(() => renderer.update(renderPanel()));
    await act(async () => { resolve('<CONTENT>Generated text</CONTENT>'); });
    assert.equal(lore.content, 'Edited while waiting');
    assert.match(renderer.root.findByProps({ role: 'alert' }).children.join(''), /edits were kept/);
    stage.generateText = async () => { throw new Error('Service unavailable'); };
    await act(async () => { dialog().props.onConfirm(); });
    assert.equal(lore.content, 'Edited while waiting');
    assert.match(renderer.root.findByProps({ role: 'alert' }).children.join(''), /Service unavailable/);
    act(() => renderer.unmount());
});

test('empty lorebooks retain the selection prompt', () => {
    const { stage, configuration, save } = fixture();
    configuration.lorebook = [];
    save.lorebook = [];
    for (const isCreatorMode of [false, true]) {
        const html = renderToStaticMarkup(<LorebookManagementPanel stage={() => stage} isCreatorMode={isCreatorMode} />);
        assert.match(html, /Select a lore entry to view and edit details/);
        assert.doesNotMatch(html, /<textarea/);
    }
});

test('new lorebook entries are not generatively maintained by default', () => {
    const { stage } = fixture();
    let renderer: ReactTestRenderer;
    act(() => {
        renderer = create(<LorebookManagementPanel stage={() => stage} isCreatorMode={false} />);
    });

    const newEntryButton = renderer!.root.findAllByType('button')
        .find((button) => button.children.some((child) => typeof child === 'string' && child.trim() === 'New'));
    assert.ok(newEntryButton);
    act(() => newEntryButton.props.onClick?.());

    const generativelyMaintainedCheckbox = renderer!.root.findAllByType('input')
        .find((input) => input.props.type === 'checkbox');
    assert.equal(generativelyMaintainedCheckbox?.props.checked, false);
});

test('lore detail retains the editor fields and allows controls to reflow without shrinking content', () => {
    const { stage } = fixture();
    const html = renderToStaticMarkup(<LorebookDetailPanel
        lore={createLoreEntry({ title: 'Entry', content: 'Editable content', triggers: ['first', 'second'] })}
        stage={() => stage}
        isCreatorMode={false}
        categories={[{ value: 'world', label: 'World' }, { value: 'Actor name', label: 'Actor name' }]}
        matchesExistingActor
        matchesExistingLocation
        onChange={() => {}}
        onTitleChange={() => {}}
        onClone={() => {}}
        onDelete={() => {}}
    />);
    for (const label of ['Title', 'Category', 'Availability', 'Order', 'Priority', 'Probability', 'Scan Depth', 'Generatively Maintained', 'Triggers', 'Constant', 'Content']) {
        assert.ok(html.includes(label), `Missing ${label}`);
    }
    assert.match(html, /providing the lore for a matching character/);
    assert.match(html, /providing the description for a matching location/);
    assert.match(html, /value="Actor name"/);
    assert.match(html, /repeat\(auto-fit, minmax\(min\(100%, 120px\), 1fr\)\)/);
    assert.match(html, /<textarea(?=[^>]*rows="10")(?=[^>]*min-height:200px;resize:vertical)/);
    assert.match(html, /display:flex;flex-wrap:wrap;justify-content:flex-end/);
    assert.match(html, />first<\/span>/);
    assert.match(html, />second<\/span>/);
    assert.match(html, /Add trigger/);
});

test('constant lore disables scan depth and trigger controls', () => {
    const { stage } = fixture();
    const html = renderToStaticMarkup(<LorebookDetailPanel
        lore={createLoreEntry({ constant: true, triggers: ['disabled trigger'] })}
        stage={() => stage}
        isCreatorMode={false}
        categories={[]}
        matchesExistingActor={false}
        matchesExistingLocation={false}
        onChange={() => {}}
        onTitleChange={() => {}}
        onClone={() => {}}
        onDelete={() => {}}
    />);
    assert.match(html, /<input[^>]*disabled=""[^>]*aria-label="Lore scan depth"/);
    assert.match(html, /opacity:0.5;pointer-events:none/);
    assert.match(html, /MuiChip-root[^"]*Mui-disabled/);
    assert.match(html, />disabled trigger<\/span>/);
});

test('lore availability offers skit state and uses active actors from the selected source', () => {
    const { stage, configuration, save } = fixture();
    configuration.actors = [new Actor({ id: 'configured', name: 'Configured' }), new Actor({ id: 'inactive', name: 'Inactive', active: false })];
    save.actors = { saved: new Actor({ id: 'saved', name: 'Saved' }) };
    const lore = createLoreEntry({ conditionCollections: [[{ type: 'calendar', field: 'day', comparison: 'equals', value: 1 }]] });
    for (const isCreatorMode of [false, true]) {
        let changed = lore.conditionCollections;
        const panel = <LorebookDetailPanel
            lore={lore} stage={() => stage} isCreatorMode={isCreatorMode} categories={[]}
            matchesExistingActor={false} matchesExistingLocation={false}
            onChange={(patch) => { changed = patch.conditionCollections || changed; }}
            onTitleChange={() => {}} onClone={() => {}} onDelete={() => {}}
        />;
        assert.match(renderToStaticMarkup(panel), /<option value="skitState">Skit State<\/option>/);
        const renderer = create(panel);
        const editor = renderer.root.findByType(ConditionEditor);
        assert.deepEqual(editor.props.actors.map((actor: Actor) => actor.id), [isCreatorMode ? 'configured' : 'saved']);
        const kind = renderer.root.findAllByType('select').find((select) => select.props.value === 'calendar');
        assert.ok(kind);
        act(() => kind.props.onChange({ target: { value: 'skitState' } }));
        assert.deepEqual(changed, [[{ type: 'skitState', field: 'active', comparison: 'equals', value: true }]]);
        renderer.unmount();
    }
});
