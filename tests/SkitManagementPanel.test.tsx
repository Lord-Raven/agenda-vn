import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { Stage, TimelineEntry } from '../src/Stage';
import { Skit } from '../src/content/Skit';
import { TooltipProvider } from '../src/components/TooltipContext';
import { SkitManagementPanel } from '../src/screens/SkitManagementPanel';

const fixture = (skit: Skit) => {
    const entry: TimelineEntry = { skit, date: '2026-10-23' };
    const save = { timeline: [entry], actors: {}, atlas: {} };
    const stage: Stage = Object.create(Stage.prototype);
    stage.getSave = () => save as ReturnType<Stage['getSave']>;
    stage.getDateMode = () => 'calendar';
    const panel = <TooltipProvider><SkitManagementPanel stage={() => stage} /></TooltipProvider>;
    return { panel, save };
};

test('in-progress skit guidance edits update the save and survive reopening', () => {
    const skit = new Skit({ id: 'current', guidance: 'Original guidance' });
    const { panel, save } = fixture(skit);
    let renderer: ReactTestRenderer;
    act(() => { renderer = create(panel); });
    const guidance = renderer!.root.findAllByType('textarea').find((textarea) => textarea.props.id === 'skit-guidance');
    assert.ok(guidance);
    assert.equal(guidance.props.value, 'Original guidance');
    act(() => guidance.props.onChange({ target: { value: 'New guidance' } }));
    assert.equal(save.timeline[0].skit?.guidance, 'New guidance');
    assert.equal(renderer!.root.findAllByType('textarea').find((textarea) => textarea.props.id === 'skit-guidance')?.props.value, 'New guidance');
    act(() => renderer!.unmount());
    act(() => { renderer = create(panel); });
    const reopenedGuidance = renderer!.root.findAllByType('textarea').find((textarea) => textarea.props.id === 'skit-guidance');
    assert.ok(reopenedGuidance);
    assert.equal(reopenedGuidance.props.value, 'New guidance');
    act(() => reopenedGuidance.props.onChange({ target: { value: '' } }));
    assert.equal(skit.guidance, '');
    act(() => renderer!.unmount());
});

test('completed skits do not display guidance', () => {
    const skit = new Skit({ id: 'past', over: true, guidance: 'Private guidance' });
    const { panel } = fixture(skit);
    let renderer: ReactTestRenderer;
    act(() => { renderer = create(panel); });
    assert.equal(renderer!.root.findAllByProps({ id: 'skit-guidance' }).length, 0);
    assert.doesNotMatch(JSON.stringify(renderer!.toJSON()), /Private guidance/);
    act(() => renderer!.unmount());
});
