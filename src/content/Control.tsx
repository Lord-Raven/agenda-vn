import { v4 as generateUuid } from 'uuid';
import { ConditionCollection, ConditionContext, CONTENT_TYPES, ContentType, evaluateConditionCollections } from './Condition';
import { cloneStatUpdateAction, StatType, StatUpdateAction } from './Stat';
import type { FunctionVariableBindings } from './Function';

// Settings controls render in SettingsScreen.
// Pop-ups overlay gameplay; only the first available control in priority order is displayed.
// Standalone controls render only when referenced by a Bar, Card, Pop-up, or Settings collection.
export type ControlPlacement = 'bar' | 'outcome' | 'settings' | 'popup' | 'standalone';
export type BarOrientation = 'top' | 'bottom';

// 'button' runs outcomes; 'statDisplay'/'statEditor' show/edit a global stat.
// 'settings' groups standalone controls (referenced via barControls) under an optional
// label/icon and sub-label in the Settings screen while its availability conditions pass;
// each listed control also applies its own availability.
// A statDisplay with a contentType shows a content stat or function value on matching cards or bars;
// without a contentType it displays its selected global stat.
// 'dragDropDisplay' uses the same sources, restricted to content values. On Drag actions enable dragging;
// On Drop actions run before the source's On Drag actions. Drop validity conditions highlight receivers
// and suppress On Drop when false; empty conditions accept compatible content. On Drag still runs.
// Only the first requested skit starts, after both lists finish their stat and function actions.
// 'card' composes labels, stat displays, conditions, and actions for a content type.
export type ControlType = 'button' | 'statDisplay' | 'statEditor' | 'statOutcome' | 'settings' | 'popup' | 'dragDropDisplay' | 'card' | 'marker' | 'bar' | 'time';
export type MarkerInputType = 'actor' | 'item' | 'location' | 'screen' | 'string';
export const markerVariableBindings = (type: MarkerInputType, content: string): FunctionVariableBindings =>
    type === 'actor' || type === 'item' || type === 'location' ? { [type]: content } : { marker: content };
export type ContentListDisplay = 'carousel' | 'abbreviated';
export const STAT_DISPLAY_TYPES = ['straight', 'percentage', 'bar', 'rating', 'letter grade'] as const;
export type StatDisplayType = typeof STAT_DISPLAY_TYPES[number];
export type StatDisplaySettings = Pick<Control, 'displayType' | 'displayColor' | 'ratingIconName'>;

export const CONTROL_TYPES: ControlType[] = ['button', 'statDisplay', 'statEditor', 'statOutcome', 'settings', 'popup', 'dragDropDisplay', 'card', 'marker', 'bar', 'time'];

export const isPopupTitleControl = (control: Control): boolean =>
    control.placement === 'standalone' && (control.type === 'button' || (control.type === 'statDisplay' && control.contentType === undefined) || control.type === 'statEditor');
// Also gates Settings collection members, which share the Bar eligibility rules.
export const isBarContentControl = (control: Control): boolean =>
    control.placement === 'standalone' && (control.type === 'button' || control.type === 'time'
        || control.type === 'statDisplay' || control.type === 'statEditor' || control.type === 'dragDropDisplay');

export type ContentDisplayType = Extract<StatType, 'actor' | 'actorList' | 'item' | 'itemList' | 'location' | 'locationList' | 'contentList'>;
export const isContentDisplayType = (type: string | undefined): type is ContentDisplayType =>
    !!type && ['actor', 'actorList', 'item', 'itemList', 'location', 'locationList', 'contentList'].includes(type);

export type ContentDisplayContext = { control: Control; kind?: ContentType; id?: string; header?: string };

// References embed content-bound stat displays in Card Controls.
const CONTROL_REFERENCE_PREFIX = 'control:';
export const controlReference = (id: string): string => `${CONTROL_REFERENCE_PREFIX}${id}`;
export const isControlReference = (value: unknown): value is string =>
    typeof value === 'string' && value.startsWith(CONTROL_REFERENCE_PREFIX);
export const controlReferenceId = (value: string): string => value.slice(CONTROL_REFERENCE_PREFIX.length);

export const isControlAvailable = (control: Control, context: ConditionContext): boolean => (
    control.active !== false && evaluateConditionCollections(control.availabilityConditions, context)
);

export const compareControlPriority = (left: Control, right: Control): number =>
    (left.priority ?? 0) - (right.priority ?? 0);

// Maps each global stat edited by a Stat Editor inside an active Settings collection to that editor,
// whose description provides the player-facing guidance surfaced in LLM context.
export const settingsEditorsByStatId = (controls: Control[]): Map<string, Control> => {
    const controlsById = new Map(controls.map((control) => [control.id, control]));
    const editors = new Map<string, Control>();
    for (const collection of controls) {
        if (collection.active === false || collection.type !== 'settings') {
            continue;
        }
        for (const reference of collection.barControls) {
            const member = controlsById.get(controlReferenceId(reference));
            if (member && member.active !== false && member.type === 'statEditor' && member.statId && !editors.has(member.statId)) {
                editors.set(member.statId, member);
            }
        }
    }
    return editors;
};

export class Control {
    id: string = ''; // UUID
    active: boolean = true;
    name: string = ''; // Internal/admin label shown in ControlManagementPanel; not necessarily displayed in-game.
    priority: number = 0; // Lower numbers display first; ties keep configuration order.
    widthWeight: number = 1; // Relative width within a top/bottom control row.
    placement: ControlPlacement = 'standalone';
    type: ControlType = 'button';
    barOrientation: BarOrientation = 'top';
    barControls: string[] = []; // Member control references for Bars and Settings collections.
    barContent?: { kind: ContentType; id: string };
    availabilityConditions: ConditionCollection[] = []; // Any collection may pass; all conditions within a collection must pass.
    visibilityConditions: ConditionCollection[] = []; // Cards only; unavailable visible cards remain disabled.

    // Labels/descriptions resolve context tags at render time, including {{Function Name("text", 2, true)}}.
    // Calls are read-only; arguments follow parameter order and omitted arguments use defaults.
    // Also supports {{Stat Name}}, {{Function Name}}, {{global:Stat Name}}, {{user}}.
    // Stat controls fall back to the stat's name when label is blank, except icon stats, whose blank label
    // shows no label at all. Buttons with a blank label show the iconName icon alone when one is set,
    // otherwise they fall back to the control name. Vertical top/bottom bars hide the
    // label and show iconName beside the value instead; other layouts use it to decorate the label.
    label: string = '';
    iconName: string = '';
    description: string = '';
    subLabel: string = '';
    cardDetails: string[] = [];
    useNamePlate: boolean = false;
    showPortrait: boolean = true;
    portraitScale: number = 100;
    showSourceLink: boolean = false;
    actions: StatUpdateAction[] = [];

    // The global stat shown/edited.
    statId: string = '';
    // The content type a display or card attaches to.
    contentType: ContentType | undefined = 'actor';
    // Content display source: a content stat reference ("<kind>Stat:<id>") or a function reference whose
    // variable content parameter binds to the attached entity.
    displaySource: string = '';
    // Variable binds the parent; Dragged/Dropped Element binds the moved content.
    onDragActions: StatUpdateAction[] = [];
    onDropActions: StatUpdateAction[] = [];
    dropValidityConditions: ConditionCollection[] = [];
    // Drag/drop appearance; blank colors use the current theme and blank empty text remains blank.
    emptyText: string = 'None';
    showBorder: boolean = false;
    borderColor: string = '';
    showBackground: boolean = false;
    backgroundColor: string = '';
    // Undefined uses the normal picker options; an array is resolved as a list of allowed option IDs.
    pickerSource?: string[];
    // Pop-ups display this Screen regardless of its availability; marker control conditions still apply.
    screenId: string = '';
    // Pop-ups only: control references rendered in the title bar, in selection order. Buttons and
    // stat displays/editors are eligible; availability conditions apply per control. A button whose
    // actions break the pop-up's availability conditions acts as a close button.
    titleBarControls: string[] = [];
    contentListDisplay: ContentListDisplay = 'carousel';
    displayType: StatDisplayType = 'straight';
    displayColor: string = '';
    ratingIconName: string = 'star';
    outcomeStatTarget: 'actor' | 'global' = 'global';
    markerInputType: MarkerInputType = 'string';
    cardControlId: string = '';
    contentList: { kind: 'actor' | 'item' | 'location' | 'mixed' | 'string'; values: string[] } = { kind: 'mixed', values: [] };

    constructor(props: Partial<Control> = {}) {
        const {
            popupControlId: _legacyPopupControlId,
            dropValidationFunction: _legacyDropValidationFunction,
            onDragFunction: _legacyOnDragFunction,
            onDropFunction: _legacyOnDropFunction,
            ...currentProps
        } = props as Partial<Control> & { popupControlId?: unknown; dropValidationFunction?: unknown; onDragFunction?: unknown; onDropFunction?: unknown };
        Object.assign(this, currentProps);
        if (!this.id) {
            this.id = generateUuid();
        }
        this.active = this.active !== false;
        this.priority = Number.isFinite(this.priority) ? this.priority : 0;
        this.widthWeight = Number.isFinite(this.widthWeight) && this.widthWeight > 0 ? this.widthWeight : 1;
        this.type = CONTROL_TYPES.includes(this.type) ? this.type : 'button';
        this.placement = this.type === 'bar' ? 'bar' : this.type === 'popup' ? 'popup' : this.type === 'statOutcome' ? 'outcome' : this.type === 'settings' ? 'settings' : 'standalone';
        this.barOrientation = this.barOrientation === 'bottom' ? 'bottom' : 'top';
        this.barControls = Array.isArray(this.barControls) ? this.barControls.filter(isControlReference) : [];
        this.barContent = this.barContent && CONTENT_TYPES.includes(this.barContent.kind) && typeof this.barContent.id === 'string'
            ? { kind: this.barContent.kind, id: this.barContent.id } : undefined;
        this.availabilityConditions = Array.isArray(this.availabilityConditions) ? this.availabilityConditions.map(collection => collection.map(condition => ({ ...condition }))) : [];
        this.visibilityConditions = Array.isArray(this.visibilityConditions) ? this.visibilityConditions.map(collection => collection.map(condition => ({ ...condition }))) : [];
        this.label = `${this.label || ''}`;
        this.iconName = `${this.iconName || ''}`;
        this.description = `${this.description || ''}`;
        this.subLabel = `${this.subLabel || ''}`;
        this.cardDetails = Array.isArray(this.cardDetails) ? this.cardDetails.filter(isControlReference) : [];
        this.useNamePlate = this.useNamePlate === true;
        this.showPortrait = this.showPortrait !== false;
        this.portraitScale = Number.isFinite(this.portraitScale) ? Math.max(50, Math.min(100, this.portraitScale)) : 100;
        this.showSourceLink = this.showSourceLink === true;
        this.actions = Array.isArray(this.actions) ? this.actions.map(cloneStatUpdateAction) : [];
        this.statId = `${this.statId || ''}`;
        this.contentType = (this.type === 'statDisplay' || this.type === 'dragDropDisplay') && currentProps.contentType === undefined
            ? undefined
            : CONTENT_TYPES.includes(this.contentType as ContentType) ? this.contentType : 'actor';
        this.displaySource = typeof this.displaySource === 'string' && !isControlReference(this.displaySource) ? this.displaySource : '';
        this.onDragActions = Array.isArray(this.onDragActions) ? this.onDragActions.map(cloneStatUpdateAction) : [];
        this.onDropActions = Array.isArray(this.onDropActions) ? this.onDropActions.map(cloneStatUpdateAction) : [];
        this.dropValidityConditions = Array.isArray(this.dropValidityConditions) ? this.dropValidityConditions.map(collection => collection.map(condition => ({ ...condition }))) : [];
        this.emptyText = typeof this.emptyText === 'string' ? this.emptyText : 'None';
        this.showBorder = this.showBorder === true;
        this.borderColor = typeof this.borderColor === 'string' ? this.borderColor : '';
        this.showBackground = this.showBackground === true;
        this.backgroundColor = typeof this.backgroundColor === 'string' ? this.backgroundColor : '';
        this.pickerSource = Array.isArray(this.pickerSource) ? this.pickerSource.filter((entry): entry is string => typeof entry === 'string') : undefined;
        this.screenId = `${this.screenId || ''}`;
        this.titleBarControls = Array.isArray(this.titleBarControls) ? this.titleBarControls.filter(isControlReference) : [];
        this.contentListDisplay = this.contentListDisplay === 'abbreviated' ? 'abbreviated' : 'carousel';
        this.displayType = STAT_DISPLAY_TYPES.includes(this.displayType) ? this.displayType : 'straight';
        this.displayColor = `${this.displayColor || ''}`;
        this.ratingIconName = `${this.ratingIconName || 'star'}`;
        this.outcomeStatTarget = this.outcomeStatTarget === 'actor' ? 'actor' : 'global';
        this.markerInputType = ['actor', 'item', 'location', 'screen', 'string'].includes(this.markerInputType) ? this.markerInputType : 'string';
        this.cardControlId = typeof this.cardControlId === 'string' ? this.cardControlId : '';
        const contentList = this.contentList as Partial<{ kind: string; values: unknown }> | undefined;
        this.contentList = {
            kind: this.type !== 'marker' && contentList && ['actor', 'item', 'location', 'mixed', 'string'].includes(String(contentList.kind))
                ? contentList.kind as 'actor' | 'item' | 'location' | 'mixed' | 'string'
                : 'mixed',
            values: contentList && Array.isArray(contentList.values) ? contentList.values.filter((entry): entry is string => typeof entry === 'string') : [],
        };
    }
}

export const DEFAULT_CARD_IDS: Record<ContentType, string> = {
    actor: 'default-actor-card', item: 'default-item-card', location: 'default-location-card',
};

export const DEFAULT_CARD_FIELDS = {
    actor: 'defaultActorCardId', item: 'defaultItemCardId', location: 'defaultLocationCardId',
} as const;

export const createDefaultCardControls = (): Control[] => CONTENT_TYPES.map(contentType => new Control({
    id: DEFAULT_CARD_IDS[contentType],
    name: `Default ${contentType[0].toUpperCase()}${contentType.slice(1)} Card`,
    type: 'card', contentType,
    label: '{{content:name}}',
    subLabel: contentType === 'actor' ? '{{content:meta}}' : '',
    description: contentType === 'actor' ? '{{content:summary}}' : '',
    useNamePlate: contentType === 'actor',
    showPortrait: contentType !== 'actor',
    showSourceLink: contentType === 'actor',
}));
