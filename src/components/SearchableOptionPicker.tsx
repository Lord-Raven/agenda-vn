import { createContext, FC, ReactNode, useContext, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DoNotDisturb, SwapHoriz } from '@mui/icons-material';
import { Box } from '@mui/material';
import type { Stage } from '../Stage';
import { resolveStatDefault, type Stat, type StatType, type StatValue } from '../content/Stat';
import { valuePickerOptions, isFunctionReference, isValueReference, functionReference, functionReferenceId, functionReferenceArguments, functionSignature, GameFunction, HEADER_VARIABLE_VALUE, MARKER_VARIABLE_VALUE, movedContentValue, parseBoundStatReference } from '../content/Function';
import { StatValueInput } from './StatValueInput';
import { variableContentValue } from '../content/Condition';
import { HeaderVariableContext, MarkerTextVariableContext, MovedContentContext, VariableContentContext } from './VariableContentContext';

const MAX_SELECTED_PREVIEW = 6;

export const PickerAllowedOptionsContext = createContext<ReadonlySet<string> | undefined>(undefined);

export type PickerOption = {
    key: string;
    label: string;
    category?: string;
    icon?: any;
    imageUrl?: string;
    description?: string;
    renderAvatar?: (size: number, active: boolean) => ReactNode;
};

export const filterPickerOptions = (options: PickerOption[], allowed: ReadonlySet<string> | undefined, selected: string[]): PickerOption[] =>
    allowed ? options.filter(option => allowed.has(option.key) || selected.includes(option.key)) : options;

export interface SearchableOptionPickerProps {
    value?: string;
    values?: string[];
    multiple?: boolean;
    maxSelections?: number;
    onChange: (value: string | string[] | undefined) => void;
    options: PickerOption[];
    allowClear?: boolean;
    placeholder?: string;
    initialSearch?: string; // Seeds the search field each time the picker is opened.
    defaultOptionKeys?: string[];
    emptyLabel?: string;
    title?: string;
    renderButton?: (selectedValue: string | string[] | undefined) => ReactNode;
    optionAction?: (option: PickerOption) => { label: string; icon: ReactNode; onClick: () => void } | undefined;
    buttonAriaLabel?: string;
    disabled?: boolean;
    functionType?: StatType;
    // Narrows the stats merged in by functionType (e.g. to option stats sharing the same source
    // list); functions are never filtered.
    sourceStatFilter?: (stat: Stat) => boolean;
    stage?: Stage | (() => Stage);
    // Newly chosen functions default their first matching parameter to the bound Variable / header.
    bindVariableParameters?: boolean;
    valueEditor?: ReactNode;
    closeOnSelect?: boolean;
    hideCurrentElements?: boolean;
}

export const SearchableOptionPicker: FC<SearchableOptionPickerProps> = ({
    value,
    values,
    multiple = false,
    maxSelections,
    onChange,
    options,
    allowClear = false,
    placeholder = 'Search',
    initialSearch = '',
    defaultOptionKeys = [],
    emptyLabel = 'None',
    title = 'Choose option',
    renderButton,
    optionAction,
    buttonAriaLabel,
    disabled = false,
    functionType,
    sourceStatFilter,
    stage,
    bindVariableParameters = false,
    valueEditor,
    closeOnSelect = true,
    hideCurrentElements = false,
}) => {
    const variableContentType = useContext(VariableContentContext);
    const headerVariableAvailable = useContext(HeaderVariableContext);
    const markerTextAvailable = useContext(MarkerTextVariableContext);
    const movedContent = useContext(MovedContentContext);
    const allowedOptions = useContext(PickerAllowedOptionsContext);
    const stageInstance = typeof stage === 'function' ? stage() : stage;
    const pickerFunctions: GameFunction[] = stageInstance?.getConfiguration().functions || [];
    if (functionType) {
        // Mixed contentList pickers accept sources of every content kind; other pickers accept their own
        // scalar type plus (when multiple) the matching list type.
        const scalarTypes: StatType[] = functionType === 'contentList' ? ['actor', 'item', 'location'] : [functionType];
        const listType = functionType === 'actor' ? 'actorList' : functionType === 'item' ? 'itemList' : functionType === 'location' ? 'locationList' : functionType === 'option' ? 'optionList' : functionType === 'text' ? 'textList' : undefined;
        const listTypes: StatType[] = !multiple ? []
            : functionType === 'contentList' ? ['actorList', 'itemList', 'locationList', 'contentList']
                : listType ? [listType] : [];
        const sourceOptions = [...scalarTypes, ...listTypes].flatMap(type => valuePickerOptions(stageInstance?.getConfiguration(), type, sourceStatFilter, { variableContentType, movedContent }));
        options = [...options.filter(option => !isFunctionReference(option.key) && !sourceOptions.some(source => source.key === option.key)), ...sourceOptions];
    }
    if (variableContentType && (functionType === variableContentType || functionType === 'contentList')
        && !options.some(option => option.key === 'variable')) {
        const key = variableContentValue(variableContentType);
        options = [
            { key, label: 'Variable', icon: SwapHoriz, description: `The bound ${variableContentType}.` },
            ...options.filter(option => option.key !== key),
        ];
        defaultOptionKeys = [key, ...defaultOptionKeys.filter(value => value !== key)];
    }
    if (markerTextAvailable && functionType === 'text') {
        options = [{ key: MARKER_VARIABLE_VALUE, label: 'Variable', icon: SwapHoriz, description: 'The content passed to this marker.' }, ...options.filter(option => option.key !== MARKER_VARIABLE_VALUE)];
        defaultOptionKeys = [MARKER_VARIABLE_VALUE, ...defaultOptionKeys.filter(key => key !== MARKER_VARIABLE_VALUE)];
    }
    if (movedContent) {
        const movedOptions = movedContent.kinds
            .filter(kind => functionType === kind || functionType === 'contentList')
            .map(kind => ({
                key: movedContentValue(kind), label: functionType === 'contentList' ? `${movedContent.label} (${kind})` : movedContent.label, icon: SwapHoriz,
                description: `The moved ${kind}; empty when a different content type is moved.`,
            }));
        options = [...movedOptions, ...options.filter(option => !movedOptions.some(moved => moved.key === option.key))];
        defaultOptionKeys = [...defaultOptionKeys, ...movedOptions.map(option => option.key)];
    }
    const selected = multiple ? values || [] : value ? [value] : [];
    // Selected references need their own entries whether sources were merged in (functionType) or the caller
    // offered function options directly (e.g. function conditions), so previews and active state resolve.
    const unknownReferences = selected.filter(key => isValueReference(key) && !options.some(option => option.key === key));
    if (unknownReferences.length) {
        options = [...options];
        for (const key of unknownReferences) {
            // Arg-bearing selections of an offered function get their own exact-key entry so active
            // state, chips, and button previews resolve; truly unknown references fall back to a stub.
            const fn = isFunctionReference(key) ? pickerFunctions.find(candidate => candidate.id === functionReferenceId(key)) : undefined;
            if (fn && options.some(option => option.key === functionReference(fn.id))) {
                options.push({ key, label: `${fn.name}(…)`, category: 'Functions', description: fn.description });
                continue;
            }
            const isFunction = isFunctionReference(key);
            const boundStat = parseBoundStatReference(key);
            if (boundStat) {
                options.push({ key, label: 'Missing or incompatible bound stat', category: boundStat.source === 'variable' ? 'Variable Stats' : 'Moved Element Stats' });
                continue;
            }
            options.push({ key, label: `Missing or incompatible ${isFunction ? 'function' : 'global stat'}`, category: isFunction ? 'Functions' : 'Global Stats' });
        }
    }
    options = filterPickerOptions(options, allowedOptions, selected);
    const [search, setSearch] = useState(initialSearch);
    const [isOpen, setIsOpen] = useState(false);
    // Argument entry step shown when a parameterful function is chosen; args are keyed by parameter id.
    const [parameterEntry, setParameterEntry] = useState<{ fn: GameFunction; args: Record<string, StatValue>; replaceKey?: string } | null>(null);
    const pointerStartedOnBackdrop = useRef(false);
    const optionGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))', gap: '8px' };

    const orderedOptions = useMemo(() => {
        const allOptions = [...options];
        const preferred = defaultOptionKeys.length > 0
            ? [...allOptions].sort((a, b) => {
                const aIndex = defaultOptionKeys.indexOf(a.key);
                const bIndex = defaultOptionKeys.indexOf(b.key);
                if (aIndex === -1 && bIndex === -1) return a.label.localeCompare(b.label);
                if (aIndex === -1) return 1;
                if (bIndex === -1) return -1;
                return aIndex - bIndex;
            })
            : allOptions;
        const terms = search.trim().toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        if (terms.length === 0) {
            return preferred;
        }
        return preferred.filter((option) => {
            // Terms must match the start of a word, so "male" does not match "female".
            const words = `${option.label} ${option.category || ''} ${option.description || ''} ${option.key}`
                .toLowerCase()
                .split(/[^a-z0-9]+/)
                .filter(Boolean);
            return terms.every((term) => words.some((word) => word.startsWith(term)));
        });
    }, [defaultOptionKeys, options, search]);

    const optionSections = useMemo(() => {
        const shouldGroup = orderedOptions.some((option) => option.category?.trim());
        if (!shouldGroup) {
            return [{ key: 'all-options', label: '', options: orderedOptions }];
        }

        const sections: Array<{ key: string; label: string; options: PickerOption[] }> = [];
        const sectionByLabel = new Map<string, PickerOption[]>();
        orderedOptions.forEach((option) => {
            const label = option.category?.trim() || 'Uncategorized';
            const key = label.toLowerCase();
            if (!sectionByLabel.has(key)) {
                const sectionOptions: PickerOption[] = [];
                sectionByLabel.set(key, sectionOptions);
                sections.push({ key, label, options: sectionOptions });
            }
            sectionByLabel.get(key)?.push(option);
        });
        return sections.sort((a, b) => a.label.localeCompare(b.label));
    }, [orderedOptions]);

    const selectedValues = multiple ? (values ?? []) : (value ? [value] : []);
    const selectedValue = value ?? (allowClear ? undefined : defaultOptionKeys[0] || options[0]?.key);
    const selectedOption = options.find((option) => option.key === selectedValue);

    const renderOptionAvatar = (option: PickerOption, active: boolean, size: number = 30) => {
        if (option.renderAvatar) {
            return option.renderAvatar(size, active);
        }

        if (option.imageUrl) {
            return (
                <img
                    data-has-image="true"
                    src={option.imageUrl}
                    alt={option.label}
                    style={{
                        width: size,
                        height: size,
                        borderRadius: '50%',
                        objectFit: 'cover',
                        border: active ? '2px solid var(--agenda-highlight)' : '1px solid var(--agenda-line-subtle)',
                        background: 'var(--agenda-surface-base)',
                        display: 'block',
                        flexShrink: 0,
                    }}
                />
            );
        }

        if (option.icon) {
            const Icon = option.icon;
            return <Icon style={{ fontSize: size, color: active ? 'var(--agenda-highlight)' : 'var(--agenda-text-muted)', flexShrink: 0 }} />;
        }

        return <span style={{ fontSize: Math.max(12, size * 0.6), fontWeight: 700, color: active ? 'var(--agenda-highlight)' : 'var(--agenda-text-primary)', flexShrink: 0 }}>{option.label.slice(0, 2).toUpperCase()}</span>;
    };

    const commitSelect = (nextValue?: string) => {
        if (multiple) {
            const nextSelection = [...(values ?? [])];
            if (!nextValue) {
                onChange([]);
                return;
            }

            if (nextSelection.includes(nextValue)) {
                onChange(nextSelection.filter((item) => item !== nextValue));
                return;
            }

            if (maxSelections === undefined || nextSelection.length < maxSelections) {
                onChange([...nextSelection, nextValue]);
            }
            return;
        }

        onChange(nextValue);
        if (closeOnSelect) setIsOpen(false);
    };

    // Choosing a parameterful function routes through the argument entry step instead of committing directly.
    const handleSelect = (nextValue?: string) => {
        if (multiple && nextValue && !(values ?? []).includes(nextValue)
            && maxSelections !== undefined && (values ?? []).length >= maxSelections) return;
        if (nextValue && isFunctionReference(nextValue)) {
            const fn = pickerFunctions.find(candidate => candidate.id === functionReferenceId(nextValue));
            if (fn && (fn.parameters || []).length) {
                const storedArgs = functionReferenceArguments(nextValue)
                    ?? (!multiple && value && isFunctionReference(value) && functionReferenceId(value) === fn.id ? functionReferenceArguments(value) : undefined);
                const parameters = fn.parameters || [];
                const variableParameter = bindVariableParameters && variableContentType ? parameters.find(parameter => parameter.type === variableContentType) : undefined;
                const headerParameter = bindVariableParameters && headerVariableAvailable ? parameters.find(parameter => parameter.type === 'text') : undefined;
                const boundDefault = (parameter: typeof parameters[number]): StatValue | undefined =>
                    parameter === variableParameter && variableContentType ? variableContentValue(variableContentType)
                        : parameter === headerParameter ? HEADER_VARIABLE_VALUE : undefined;
                const args = Object.fromEntries(parameters.map(parameter => [parameter.id, storedArgs?.[parameter.id] ?? boundDefault(parameter) ?? resolveStatDefault(parameter)]));
                setParameterEntry({ fn, args, replaceKey: multiple && (values ?? []).includes(nextValue) ? nextValue : undefined });
                return;
            }
        }
        commitSelect(nextValue);
    };

    const confirmParameterEntry = () => {
        if (!parameterEntry) {
            return;
        }
        const key = functionReference(parameterEntry.fn.id, parameterEntry.args);
        setParameterEntry(null);
        if (multiple) {
            const current = values ?? [];
            if (parameterEntry.replaceKey !== undefined) {
                onChange(current.map(entry => entry === parameterEntry.replaceKey ? key : entry));
            } else if (!current.includes(key) && (maxSelections === undefined || current.length < maxSelections)) {
                onChange([...current, key]);
            }
            return;
        }
        commitSelect(key);
    };

    const renderClearOption = () => (
        <button
            key="picker-clear"
            type="button"
            onClick={() => handleSelect(undefined)}
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                background: multiple ? (selectedValues.length === 0 ? 'color-mix(in srgb, var(--agenda-highlight) 16%, transparent)' : 'var(--agenda-surface-raised)') : (selectedValue === undefined ? 'color-mix(in srgb, var(--agenda-highlight) 16%, transparent)' : 'var(--agenda-surface-raised)'),
                border: multiple ? (selectedValues.length === 0 ? '1px solid var(--agenda-highlight)' : '1px solid var(--agenda-line-subtle)') : (selectedValue === undefined ? '1px solid var(--agenda-highlight)' : '1px solid var(--agenda-line-subtle)'),
                borderRadius: '8px',
                color: 'var(--agenda-text-primary)',
                cursor: 'pointer',
                padding: '10px 8px',
                minHeight: '88px',
                fontSize: '11px',
                lineHeight: 1.2,
                whiteSpace: 'normal',
                textAlign: 'center',
                overflowWrap: 'anywhere',
            }}
        >
            <DoNotDisturb style={{ fontSize: 24, color: multiple ? (selectedValues.length === 0 ? 'var(--agenda-highlight)' : 'var(--agenda-text-muted)') : (selectedValue === undefined ? 'var(--agenda-highlight)' : 'var(--agenda-text-muted)') }} />
            <span>{emptyLabel}</span>
        </button>
    );

    const renderOptionButton = (option: PickerOption) => {
        const active = multiple ? selectedValues.includes(option.key) : selectedValue === option.key;
        const atLimit = multiple && !active && maxSelections !== undefined && selectedValues.length >= maxSelections;
        const selectionIndex = multiple && active ? selectedValues.indexOf(option.key) : -1;
        const action = optionAction?.(option);
        const button = (
            <button
                type="button"
                disabled={atLimit}
                onClick={() => handleSelect(option.key)}
                style={{
                    position: 'relative',
                    display: 'flex',
                    width: '100%',
                    height: '100%',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: action ? 'flex-start' : 'center',
                    gap: '6px',
                    background: active ? 'color-mix(in srgb, var(--agenda-highlight) 16%, transparent)' : 'var(--agenda-surface-raised)',
                    border: active ? '1px solid var(--agenda-highlight)' : '1px solid var(--agenda-line-subtle)',
                    borderRadius: '8px',
                    color: 'var(--agenda-text-primary)',
                    cursor: atLimit ? 'not-allowed' : 'pointer',
                    opacity: atLimit ? 0.5 : 1,
                    padding: '10px 8px',
                    minHeight: '88px',
                    fontSize: '11px',
                    lineHeight: 1.2,
                    whiteSpace: 'normal',
                    textAlign: 'center',
                    overflowWrap: 'anywhere',
                }}
            >
                {selectionIndex >= 0 && (
                    <span
                        aria-label={`Selection ${selectionIndex + 1}`}
                        style={{
                            position: 'absolute',
                            top: '4px',
                            right: '4px',
                            minWidth: '16px',
                            height: '16px',
                            padding: '0 4px',
                            boxSizing: 'border-box',
                            borderRadius: '8px',
                            background: 'var(--agenda-highlight)',
                            color: 'var(--agenda-surface-raised)',
                            fontSize: '10px',
                            fontWeight: 700,
                            lineHeight: '16px',
                            textAlign: 'center',
                            pointerEvents: 'none',
                        }}
                    >
                        {selectionIndex + 1}
                    </span>
                )}
                {action
                    ? <span style={{ display: 'inline-flex', transform: 'translateX(-14px)' }}>{renderOptionAvatar(option, active, 30)}</span>
                    : renderOptionAvatar(option, active, 30)}
                <span style={{ maxWidth: '100%' }}>{option.label}</span>
            </button>
        );
        return (
            <div key={`picker-option-${option.key}`} style={{ position: 'relative' }}>
                {button}
                {action && (
                    <button
                        type="button"
                        aria-label={action.label}
                        title={action.label}
                        onClick={action.onClick}
                        style={{
                            position: 'absolute',
                            top: '10px',
                            left: 'calc(50% + 1px)',
                            width: '30px',
                            height: '30px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: 0,
                            borderRadius: '4px',
                            padding: 0,
                            background: 'transparent',
                            color: 'var(--agenda-text-primary)',
                            cursor: 'pointer',
                        }}
                    >
                        {action.icon}
                    </button>
                )}
            </div>
        );
    };

    const selectedOptions = selectedValues
        .map((key) => options.find((option) => option.key === key))
        .filter((option): option is PickerOption => Boolean(option));

    const renderParameterForm = (entry: { fn: GameFunction; args: Record<string, StatValue> }) => {
        const save = stageInstance?.getSave();
        const parameterActors = Object.values(save?.actors || {}).filter(actor => actor.active !== false);
        const parameterItems = (save?.inventory || []).filter(item => item.active !== false);
        const parameterLocations = Object.values(save?.atlas || {}).filter(location => location.active !== false);
        const actionButtonStyle = { border: '1px solid var(--agenda-line-subtle)', borderRadius: '8px', background: 'var(--agenda-surface-raised)', color: 'var(--agenda-text-primary)', cursor: 'pointer', padding: '6px 12px' };
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ color: 'var(--agenda-text-primary)', fontWeight: 700 }}>{functionSignature(entry.fn)}</div>
                {entry.fn.description && <div style={{ color: 'var(--agenda-text-muted)', fontSize: 12 }}>{entry.fn.description}</div>}
                <div style={{ display: 'grid', gap: 10, maxHeight: '320px', overflowY: 'auto', paddingRight: '4px' }}>
                    {(entry.fn.parameters || []).map(parameter => (
                        <label key={parameter.id} style={{ display: 'grid', gap: 4, color: 'var(--agenda-text-muted)', fontSize: 12 }}>
                            {parameter.name || '(Unnamed parameter)'}
                            {parameter.guidance && <span style={{ fontSize: 11 }}>{parameter.guidance}</span>}
                            <PickerAllowedOptionsContext.Provider value={undefined}>
                                <StatValueInput stat={parameter} value={entry.args[parameter.id]}
                                    onChange={next => setParameterEntry(current => current && { ...current, args: { ...current.args, [parameter.id]: next } })}
                                    actors={parameterActors} items={parameterItems} locations={parameterLocations} stage={stage} />
                            </PickerAllowedOptionsContext.Provider>
                        </label>
                    ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    <button type="button" onClick={() => setParameterEntry(null)} style={actionButtonStyle}>Back</button>
                    <button type="button" onClick={confirmParameterEntry}
                        style={{ ...actionButtonStyle, border: '1px solid var(--agenda-highlight)', background: 'color-mix(in srgb, var(--agenda-highlight) 16%, transparent)' }}>
                        Confirm
                    </button>
                </div>
            </div>
        );
    };

    const pickerContent = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {valueEditor}
            {multiple && !hideCurrentElements && (
                <div role="group" aria-label="Current elements" style={{ display: 'grid', gap: 6 }}>
                    <div style={{ color: 'var(--agenda-text-muted)', fontSize: 12 }}>
                        Current elements ({selectedOptions.length}{maxSelections === undefined ? '' : ` / ${maxSelections}`})
                    </div>
                    {selectedOptions.length > 0
                        ? <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, maxHeight: '200px', overflowY: 'auto', paddingRight: '4px' }}>
                            {selectedOptions.map((option) => (
                                <button
                                    key={`picker-current-${option.key}`}
                                    type="button"
                                    aria-label={`Remove ${option.label}`}
                                    title={option.label}
                                    onClick={() => commitSelect(option.key)}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        border: 0,
                                        borderRadius: '4px',
                                        background: 'transparent',
                                        cursor: 'pointer',
                                        padding: '2px',
                                    }}
                                >
                                    {renderOptionAvatar(option, false, 22)}
                                </button>
                            ))}
                        </div>
                        : <span style={{ color: 'var(--agenda-text-muted)', fontSize: 12 }}>{emptyLabel}</span>}
                </div>
            )}
            <div style={{ position: 'relative' }}>
                <input
                    type="text"
                    className="input-base"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={placeholder}
                    autoFocus
                    style={{ width: '100%', paddingRight: '82px' }}
                />
                <span
                    aria-live="polite"
                    style={{
                        position: 'absolute',
                        top: '50%',
                        right: '10px',
                        transform: 'translateY(-50%)',
                        color: 'var(--agenda-text-muted)',
                        fontSize: '11px',
                        pointerEvents: 'none',
                        whiteSpace: 'nowrap',
                    }}
                >
                    {orderedOptions.length} {orderedOptions.length === 1 ? 'result' : 'results'}
                </span>
            </div>
            <div style={{ maxHeight: '320px', overflowY: 'auto', paddingRight: '4px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {allowClear && (
                    <div style={optionGridStyle}>{renderClearOption()}</div>
                )}
                {optionSections.map((section) => (
                    <div key={`picker-section-${section.key}`} style={{ display: 'grid', gap: 6 }}>
                        {section.label && <div style={{ color: 'var(--agenda-text-muted)', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>{section.label}</div>}
                        <div style={optionGridStyle}>{section.options.map(renderOptionButton)}</div>
                    </div>
                ))}
            </div>
        </div>
    );

    const visibleSelectedOptions = selectedOptions.slice(0, MAX_SELECTED_PREVIEW);
    const overflowSelectedCount = selectedOptions.length - visibleSelectedOptions.length;

    const buttonContent = renderButton
        ? renderButton(multiple ? selectedValues : value)
        : multiple
            ? (selectedOptions.length > 0
                ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
                    <Box component="span" sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        minWidth: 0,
                        '& > span + span': { marginLeft: '6px' },
                        '& > span:has([data-has-image="true"]) + span:has([data-has-image="true"])': { marginLeft: '-8px' },
                    }}>
                        {visibleSelectedOptions.map((option) => (
                            <span key={`picker-selected-${option.key}`} style={{ display: 'inline-flex', flexShrink: 0 }}>
                                {renderOptionAvatar(option, false, 22)}
                            </span>
                        ))}
                    </Box>
                    {selectedOptions.length === 1 && (
                        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12px' }}>{selectedOptions[0].label}</span>
                    )}
                    {overflowSelectedCount > 0 && (
                        <span style={{ fontSize: '12px', color: 'var(--agenda-text-muted)' }}>+{overflowSelectedCount}</span>
                    )}
                </span>
                : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: '12px', color: 'var(--agenda-text-muted)' }}><DoNotDisturb style={{ fontSize: 18 }} />{emptyLabel}</span>)
            : selectedOption
                ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
                    {renderOptionAvatar(selectedOption, false, 22)}
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12px' }}>{selectedOption.label}</span>
                </span>
                : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: '12px', color: 'var(--agenda-text-muted)' }}><DoNotDisturb style={{ fontSize: 18 }} />{emptyLabel}</span>;

    return (
        <>
            <button
                type="button"
                disabled={disabled}
                onClick={() => {
                    setSearch(initialSearch);
                    pointerStartedOnBackdrop.current = false;
                    setParameterEntry(null);
                    setIsOpen(true);
                }}
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'flex-start',
                    width: '100%',
                    maxWidth: '100%',
                    minWidth: '52px',
                    minHeight: '38px',
                    border: '1px solid var(--agenda-line-subtle)',
                    borderRadius: '8px',
                    background: 'var(--agenda-surface-raised)',
                    color: 'var(--agenda-text-primary)',
                    cursor: disabled ? 'default' : 'pointer',
                    padding: '6px 10px',
                    overflow: 'hidden',
                }}
                aria-label={buttonAriaLabel ?? (multiple
                    ? (selectedOptions.length > 0 ? `Selected options: ${selectedOptions.map((option) => option.label).join(', ')}` : title)
                    : (selectedOption ? `Selected option: ${selectedOption.label}` : title))}
                title={multiple ? selectedOptions.map((option) => option.label).join(', ') || undefined : selectedOption?.label}
            >
                {buttonContent}
            </button>

            {isOpen && typeof document !== 'undefined' && createPortal(
                <div
                    style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--agenda-surface-base) 72%, transparent)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px', zIndex: 2000 }}
                    onPointerDownCapture={(event) => {
                        pointerStartedOnBackdrop.current = event.target === event.currentTarget;
                    }}
                    onPointerCancel={() => {
                        pointerStartedOnBackdrop.current = false;
                    }}
                    onClick={(event) => {
                        if (pointerStartedOnBackdrop.current && event.target === event.currentTarget) {
                            setIsOpen(false);
                        }
                        pointerStartedOnBackdrop.current = false;
                    }}
                >
                    <div onClick={(event) => event.stopPropagation()} style={{ width: 'min(560px, 100%)', background: 'linear-gradient(135deg, var(--agenda-panel-surface) 0%, color-mix(in srgb, var(--agenda-surface-base) 92%, var(--agenda-panel-surface)) 100%)', border: '1px solid var(--agenda-panel-border)', borderRadius: '12px', padding: '18px', boxShadow: 'var(--agenda-shadow)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
                            <div style={{ fontWeight: 700, color: 'var(--agenda-text-primary)' }}>{title}</div>
                            <button type="button" onClick={() => setIsOpen(false)} style={{ border: '1px solid var(--agenda-line-subtle)', borderRadius: '8px', background: 'var(--agenda-surface-raised)', color: 'var(--agenda-text-primary)', cursor: 'pointer', padding: '6px 10px' }}>Close</button>
                        </div>
                        {parameterEntry ? renderParameterForm(parameterEntry) : pickerContent}
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
};