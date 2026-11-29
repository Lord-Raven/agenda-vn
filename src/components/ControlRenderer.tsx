import { FC } from 'react';
import { Box, Typography } from '@mui/material';
import { Stage } from '../Stage';
import { Control } from '../content/Control';
import { findStatOptionByValue, formatStatOptionValueText, isReferenceListDisplayType, normalizeReferenceListValue, normalizeStatValue, resolveReferenceKind, resolveStatText, statListMaxLength, Stat, StatType } from '../content/Stat';
import { resolveIcon } from './StatRating';
import { StatValueDisplay } from './StatDisplay';
import { StatValueInput } from './StatValueInput';
import { Button } from './UiComponents';
import { ContentListControl } from './ContentListControl';
import { isValueReference } from '../content/Function';
import { Skit } from '../content/Skit';
import { processLoreText, stripLoreIcons } from '../content/Lore';
import { renderLoreIcons, renderLoreTextWithIcons } from './LoreIconText';
import { PickerAllowedOptionsContext } from './SearchableOptionPicker';
import { TimeControl } from './TimeControl';

interface ControlRendererProps {
    control: Control;
    stage: () => Stage;
    isVerticalLayout?: boolean;
    // Called after a button fires or a stat editor's value changes, so the caller can force a re-render to
    // reflect the resulting save/config state (this component otherwise has no reactive subscription to it).
    onActivate: (skit?: Skit | null) => void;
}

const boxStyle = {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 0.5,
    padding: '6px 10px',
    borderRadius: '12px',
    border: '1px solid var(--agenda-panel-border)',
    background: 'color-mix(in srgb, var(--agenda-panel-surface) 88%, transparent)',
    boxShadow: 'inset 0 1px 0 color-mix(in srgb, var(--agenda-text-primary) 4%, transparent)',
};

const valueFontSize = 'clamp(1rem, 10cqi, 1.75rem)';

const resolveDisplayValue = (stat: Stat, value: unknown, atlas?: { [key: string]: { name: string } }): string => {
    const normalized = normalizeStatValue(value, stat);
    if (stat.type === 'location') {
        return atlas?.[String(normalized)]?.name || '';
    }
    if (stat.type === 'option' || stat.type === 'optionList') {
        return formatStatOptionValueText(stat, normalized) || '';
    }
    if (stat.type === 'boolean') {
        return normalized === true ? 'True' : 'False';
    }
    if (Array.isArray(normalized)) return normalized.join(', ');
    return typeof normalized === 'string' ? normalized : `${Number(normalized)}`;
};

// Renders a single Control per its type: 'button' as a clickable action, 'statDisplay'/'statEditor' as the
// labeled boxes, or an inline icon and value in vertical layouts.
export const ControlRenderer: FC<ControlRendererProps> = ({ control, stage, onActivate, isVerticalLayout = false }) => {
    const stageInstance = stage();
    const fontSize = isVerticalLayout ? 'clamp(0.8rem, 10cqi, 1rem)' : valueFontSize;

    if (control.type === 'time') {
        return <TimeControl stage={stage} isVerticalLayout={isVerticalLayout} />;
    }

    if (control.type !== 'button' && control.type !== 'statDisplay' && control.type !== 'statEditor') {
        return null;
    }
    if (control.type === 'statDisplay' && control.contentType !== undefined) {
        return null;
    }

    const widthWeight = control.widthWeight ?? 1;
    // Floated top controls use the same preferred width as flex-based control rows.
    const preferredWidth = `calc(${isVerticalLayout ? 96 : 150}px * ${widthWeight})`;
    const sizingStyle = {
        flex: `${widthWeight} 1 ${preferredWidth}`,
        width: preferredWidth,
        minWidth: 0,
        boxSizing: 'border-box' as const,
    };

    if (control.type === 'button') {
        const Icon = control.iconName ? resolveIcon(control.iconName, stageInstance) : null;
        // A blank label with an icon renders an icon-only button; without an icon it falls back to the name.
        const buttonLabel = control.label?.trim() || (Icon ? '' : control.name?.trim() || 'Button');
        return (
            <Button
                variant="secondary"
                hoverScale={1.01}
                aria-label={buttonLabel ? undefined : control.name?.trim() || 'Button'}
                title={processLoreText(control.description, stageInstance).trim() || undefined}
                onClick={() => {
                    let skit: Skit | null;
                    try {
                        skit = stageInstance.runControlActions(control);
                    } catch (error) {
                        console.error('Failed to run control actions:', error);
                        stageInstance.showPriorityMessage(`Failed to run button actions: ${error instanceof Error ? error.message : String(error)}`);
                        onActivate();
                        return;
                    }
                    onActivate(skit);
                }}
                style={{ ...sizingStyle, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isVerticalLayout ? 4 : 6, padding: isVerticalLayout ? '4px 6px' : '8px 14px', ...(isVerticalLayout ? { fontSize: '0.8rem', minHeight: 32 } : {}), whiteSpace: 'normal', overflowWrap: 'anywhere' }}
            >
                {Icon && <Icon fontSize="small" />}
                {buttonLabel && renderLoreTextWithIcons(buttonLabel, stageInstance)}
            </Button>
        );
    }

    const stat = (stageInstance.getConfiguration(stageInstance.getSave()).globalStats || []).find((candidate) => candidate.id === control.statId);
    const statName = stat?.name?.trim();
    if (!stat || !statName) {
        return null;
    }

    const rawValue = stageInstance.getSave()?.globalStatValues?.[stat.id]
        ?? stat.default;
    const normalizedValue = control.type === 'statEditor' ? normalizeStatValue(rawValue, stat) : stageInstance.readStatValue(rawValue, stat);
    const StatIcon = control.iconName ? resolveIcon(control.iconName, stageInstance) : null;
    // Icon stats keep blank labels blank (no stat-name fallback) so a control can show the icon alone.
    const labelText = processLoreText(control.label.trim() || (stat.type === 'icon' ? '' : statName), stageInstance, undefined, undefined, undefined, { icons: 'token' });
    // Plain-text fallback for tooltip/aria strings, which cannot carry inline icons.
    const label = stripLoreIcons(labelText).trim();
    // The stat's value names the displayed icon; empty means no icon.
    const ValueIcon = stat.type === 'icon' && typeof normalizedValue === 'string' && normalizedValue.trim()
        ? resolveIcon(normalizedValue, stageInstance)
        : null;
    const selectedOptionDescription = stat.type === 'option'
        ? resolveStatText(findStatOptionByValue(stat, normalizedValue)?.option.description, stageInstance).trim()
        : '';
    const tooltipText = [processLoreText(control.description, stageInstance).trim(), selectedOptionDescription]
        .filter(Boolean)
        .join('\n\n');
    const referenceKind = resolveReferenceKind(stat.type);
    const displaysImageList = Boolean(
        isReferenceListDisplayType(stat.type)
        && control.contentListDisplay !== 'abbreviated'
        && !(control.type === 'statEditor' && isValueReference(rawValue)),
    );
    const imageListMinWidth = isVerticalLayout ? 150 : 180;
    const sourceType: StatType | undefined = stat.type === 'actor' ? 'actorList'
        : stat.type === 'item' ? 'itemList' : stat.type === 'location' ? 'locationList'
            : stat.type === 'option' ? 'optionList'
                : isReferenceListDisplayType(stat.type) || stat.type === 'optionList' ? stat.type : undefined;
    const allowedOptions = control.type === 'statEditor' && control.pickerSource && sourceType
        ? new Set(stageInstance.resolveValue(control.pickerSource, sourceType) as string[])
        : undefined;

    return (
        <Box
            role="group"
            aria-label={label || statName}
            title={tooltipText || undefined}
            sx={{
                ...boxStyle,
                ...sizingStyle,
                ...(isVerticalLayout ? { flexDirection: 'row', alignItems: 'center' } : {}),
                ...(displaysImageList ? {
                    gap: isVerticalLayout ? 0.6 : 0.25,
                    padding: isVerticalLayout ? '1px 6px' : '1px 10px',
                    minWidth: imageListMinWidth,
                    ...(isVerticalLayout ? { borderRadius: '8px' } : {}),
                } : isVerticalLayout ? { gap: 0.6, padding: '4px 6px', borderRadius: '8px' } : {}),
            }}
        >
            {isVerticalLayout ? (
                StatIcon && <StatIcon sx={{ fontSize: '0.8rem', color: 'var(--agenda-highlight)', flexShrink: 0 }} />
            ) : (StatIcon || labelText) && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, color: 'var(--agenda-text-muted)', lineHeight: 1.2 }}>
                    {StatIcon && <StatIcon sx={{ fontSize: '0.8rem', color: 'var(--agenda-highlight)' }} />}
                    {labelText && (
                        <Typography sx={{ color: 'var(--agenda-text-muted)', fontSize: '0.66rem', letterSpacing: '0.1em', textTransform: 'uppercase', lineHeight: 1.2 }}>
                            {renderLoreIcons(labelText, stageInstance)}
                        </Typography>
                    )}
                </Box>
            )}

            <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1, minWidth: 0, minHeight: isVerticalLayout ? 20 : 32, containerType: 'inline-size' }}>
            <PickerAllowedOptionsContext.Provider value={allowedOptions}>
            {isReferenceListDisplayType(stat.type) && !(control.type === 'statEditor' && isValueReference(rawValue)) ? (
                <ContentListControl
                    kind={referenceKind}
                    values={normalizeReferenceListValue(control.type === 'statEditor' ? rawValue : normalizedValue)}
                    stage={stageInstance}
                    display={control.contentListDisplay}
                    label={label}
                    isVerticalLayout={isVerticalLayout}
                    maxSelections={statListMaxLength(stat)}
                    onChange={control.type === 'statEditor' ? (nextValue) => {
                        stageInstance.setGlobalStatValue(stat.id, nextValue);
                        onActivate();
                    } : undefined}
                />
            ) : control.type === 'statEditor' ? (
                <StatValueInput
                    stat={stat}
                    plainText
                    value={rawValue}
                    onChange={(nextValue) => {
                        stageInstance.setGlobalStatValue(stat.id, nextValue);
                        onActivate();
                    }}
                    stage={stage}
                    actors={Object.values(stageInstance.getSave().actors || {})}
                    items={stageInstance.getSave().inventory || []}
                    locations={Object.values(stageInstance.getSave().atlas || {})}
                />
            ) : stat.type === 'number' ? (
                <StatValueDisplay
                    stat={stat}
                    display={{ ...control, ratingIconName: control.displayType === 'rating' ? String(stageInstance.resolveValue(control.ratingIconName, 'text')) : control.ratingIconName }}
                    value={Number(normalizedValue)}
                    style={{
                        minHeight: isVerticalLayout ? 16 : 20,
                        ...(control.displayType === 'rating' ? {
                            justifyContent: 'flex-start',
                            // Percentage-sized pips need a definite height, not just a minimum.
                            height: isVerticalLayout ? 20 : 32,
                        } : { fontSize }),
                    }}
                />
            ) : stat.type === 'icon' ? (
                ValueIcon && <ValueIcon sx={{ fontSize, color: control.displayColor || 'var(--agenda-text-primary)' }} titleAccess={label || statName} />
            ) : (
                <Typography sx={{ color: control.displayColor || 'var(--agenda-text-primary)', fontSize, fontWeight: 700, lineHeight: 1.2, overflowWrap: 'anywhere' }}>
                    {resolveDisplayValue(stat, normalizedValue, stageInstance.getSave()?.atlas)}
                </Typography>
            )}
            </PickerAllowedOptionsContext.Provider>
            </Box>
        </Box>
    );
};
