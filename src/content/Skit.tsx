import { Emotion, EMOTION_MAPPING } from "./Emotion";
import { v4 as generateUuid } from 'uuid';
import { Outcome, OutcomeType } from "./Outcome";
import { Stage } from "../Stage";
import { Actor, ACTOR_SCHEDULE_AVAILABLE, buildActorContext, findBestNameMatch, getActorLore, resolveActorSchedule } from "./Actor";
import { getLocationDescription, getLocationName } from "./Location";
import { formatTimeSlot } from "./CalendarEvent";
import { buildLoreEntryBlocks, formatLoreEntriesAsContext, getLorePerContentType, isLoreProbabilityActive, MAX_ENTRIES, processLoreText } from "./Lore";
import {buildPrompt, PromptBuilder} from "../utils/PromptBuilder.js";
import {
    buildStructuredExampleResponse,
    buildStructuredResponseFormat,
    parseStructuredResponse,
    parseStructuredListValue,
    StructuredFieldDefinition,
} from "../utils/StructuredResponse.js";
import { ConditionContext, evaluateConditionCollections, hasVariableContentTarget } from './Condition';
import { findStatOptionByValue, formatStatOptionValueText, isStatLlmMaintained, isStatLlmSeen, mapReferenceStatValue, normalizeStatValue, resolveAvailableStatOptions, StatType, StatValue } from './Stat';

const getDayDifference = (startDate: string, endDate: string): number => {
    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return 0;
    }
    return Math.max(0, Math.round((end.getTime() - start.getTime()) / 86400000));
};

const getActorName = (actorId: string, stage: Stage): string => stage.getSave().actors?.[actorId]?.name || '';

const getItemName = (itemId: string, stage: Stage): string => (stage.getSave().inventory || []).find(item => item.id === itemId)?.name || '';

const formatReferenceStatValue = (stat: { type: StatType }, value: unknown, stage: Stage): string => (
    mapReferenceStatValue(stat, value as StatValue, (kind, id) => {
        if (kind === 'actor') {
            return getActorName(id, stage);
        }
        if (kind === 'item') {
            return getItemName(id, stage);
        }
        if (kind === 'location') {
            return getLocationName(id, stage);
        }
        // Mixed contentList ids carry no kind; probe every collection.
        return getActorName(id, stage) || getItemName(id, stage) || getLocationName(id, stage);
    })
);

const buildActorStatPromptContext = (stage: Stage, save: ReturnType<Stage['getSave']>): PromptBuilder | string => {
    const configuration = stage.getConfiguration(save);
    const actors = Object.values(save.actors || {}).filter(actor => actor?.id && actor.active !== false);
    const baseContext = stage.getScheduleContext(save);
    const stats = (configuration.actorStats || [])
        .filter(stat => stat?.id && stat.name?.trim())
        .filter(stat => actors.some(actor => isStatLlmSeen(stat, {
                ...baseContext,
                currentActor: actor,
            })));

    if (stats.length === 0) {
        return '';
    }

    const builder = buildPrompt('ActorStatContext')
        .addBlock('GeneralGuidance',
            'These are the established actor-level stats that are managed by this game; they should be used to appropriately guide the narrative and can be updated via inclusion of StatChange tags.');
    stats.forEach(stat => {
        const guidance = processLoreText(stat.guidance, stage) || 'None provided.';
        builder.addBlock(stat.name, statBuilder => statBuilder
            .addBlock('Guidance', guidance)
            .addBlock('Updatable', stat.llmMaintained ? 'true' : 'false')); // Naive true if these is the possibility of the stat being maintained by the LLM
    });
    return builder;
};

const buildGlobalStatPromptContext = (stage: Stage, save: ReturnType<Stage['getSave']>): PromptBuilder | string => {
    const configuration = stage.getConfiguration(save);
    const stats = configuration.globalStats || [];
    const values = save.globalStatValues || {};
    const optionContext = { sourceStats: stats, globalStatValues: values };
    const conditionContext = stage.getScheduleContext(save);
    const visibleStats = stats.filter(stat => stat?.id && stat.name?.trim() && isStatLlmSeen(stat, conditionContext));
    if (visibleStats.length === 0) {
        return '';
    }

    const builder = buildPrompt('GlobalStatContext')
        .addBlock('GeneralGuidance',
            'These are the established global-level stats and current values managed by this game; they should be used to appropriately guide the narrative and can be updated via inclusion of StatChange tags.');
    visibleStats.forEach(stat => {
        const guidance = processLoreText(stat.guidance, stage) || 'None provided.';
        builder.addBlock(stat.name, statBuilder => {
            const value = stage.readStatValue(values[stat.id], stat, save);
            const optionValue = value === undefined ? undefined : formatStatOptionValueText(stat, value);
            const referenceValue = value === undefined ? '' : formatReferenceStatValue(stat, value, stage);
            const valueText = optionValue || referenceValue || (typeof value === 'boolean' || typeof value === 'number' ? String(value) : String(value ?? 'None'));
            const options = stat.type === 'option'
                ? resolveAvailableStatOptions(stat, value, optionContext).map(option => option.name).filter(Boolean)
                : [];

            statBuilder
                .addBlock('Value', valueText)
                .addBlock('Guidance', guidance)
                .addBlock('Updatable', String(isStatLlmMaintained(stat, conditionContext)));
            if (options.length > 0) {
                statBuilder.addBlock('ValidOptions', options.join(', '));
            }
            return statBuilder;
        });
    });

    return builder;
};

// Date should be timezone agnostic here.
export const formatDateLabel = (currentDate?: string): string => {
    const date = currentDate ? new Date(`${currentDate}T00:00:00Z`) : null;
    if (!date || Number.isNaN(date.getTime())) {
        return 'Unknown Date';
    }

    const dayOfMonth = date.getUTCDate();
    const remainder = dayOfMonth % 100;
    const suffix = remainder >= 11 && remainder <= 13
        ? 'th'
        : dayOfMonth % 10 === 1
            ? 'st'
            : dayOfMonth % 10 === 2
                ? 'nd'
                : dayOfMonth % 10 === 3
                    ? 'rd'
                    : 'th';
    const dateLabel = date.toLocaleDateString('en-US', {
        timeZone: 'UTC',
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
    });

    // Insert suffix after the day of the month in the date label
    const dayIndex = dateLabel.indexOf(dayOfMonth.toString());
    if (dayIndex !== -1) {
        return `${dateLabel.slice(0, dayIndex + dayOfMonth.toString().length)}${suffix}${dateLabel.slice(dayIndex + dayOfMonth.toString().length)}`;
    }
    return `${dateLabel}`;
};

export const formatTimeOfDayLabel = (currentTimeOfDay?: string): string => {
    return formatTimeSlot(currentTimeOfDay);
};

export const formatCurrentDate = (currentDate?: string, currentTimeOfDay?: string): string => {
    return `${formatDateLabel(currentDate)} - ${formatTimeOfDayLabel(currentTimeOfDay)}`;
};

export class Skit {
    id: string = '';
    guidance: string = ''; // Optional guidance for the goal of this skit.
    script: ScriptEntry[] = [];
    initialActors: string[] = []; // List of Actor IDs present in this skit
    initialActorOutfits: {[actorId: string]: string} = {}; // Map of Actor IDs to their initial outfit IDs for this skit
    initialLocationId: string = ''; // Initial location for the skit, can be used to set background or context
    summary: string = ''; // Final summary of this skit
    over: boolean = false; // Whether this skit has concluded. This flag is set upon closing a skit.
    currentIndex: number = 0;
    
    constructor(props: any) {
        Object.assign(this, props);
        // Generate ID if not provided, using the first non-host/non-player actor as context
        if (!this.id) {
            this.id = generateUuid();
        }
    }
}

export class ScriptEntry {
    speakerId: string = ''; // Actor ID of speaker
    message: string = ''; // Message content for this script entry
    speechUrl: string = ''; // Optional URL for text-to-speech audio
    actorEmotions: {[key: string]: Emotion} = {}; // Map of emotion changes by actor ID
    actorOutfits: {[key: string]: string} = {}; // Map of outfit changes by actor ID
    updatedActors?: string[]; // List of Actor IDs now in the skit as of this entry; if undefined, assume same as previous entry
    updatedLocationId?: string; // Updated location for this entry, if any; if undefined, assume same as previous entry
    outcomes: Outcome[] = []; // Optional array of outcomes or consequences resulting from this script entry; can be things like finding an item, maybe a stat or relationship change, etc.

    constructor(props: any) {
        Object.assign(this, props);
    }
}

const SKIT_GUIDANCE_FIELDS: StructuredFieldDefinition[] = [
    {
        key: 'reasoning',
        label: 'Reasoning',
        description: 'Consider recent events and dialogue to draw conclusions about the nature and participants of the upcoming scene. Propose additional actor(s) to include below, if it makes sense.'
    },
    {
        key: 'guidance',
        label: 'Guidance',
        description: 'A concise guidance summary for the upcoming scene: this could include plot goals, present challenges, offer slice-of-life vignettes, suggest intimate moments, or whatever feels appropriate to the moment.',
    },
    {
        key: 'participants',
        label: 'Participants',
        description: '<participant>Character Name</participant> for each character from Available Characters who will participate in the scene.',
    },
];

const SKIT_SUMMARY_FIELDS: StructuredFieldDefinition[] = [
    {
        key: 'summary',
        label: 'Summary',
        description: 'A concise summary of the scene\'s key events, revelations, decisions, and outcomes. Write in past tense and do not mention the analysis process.',
    },
];

    
// Returns the last emotion for the given actor in the skit up to the current index, or neutral if none found.
export const determineEmotion = (actorId: string, skit: Skit, index: number): Emotion => {
    let emotion = Emotion.neutral;
    for (let i = index; i >= 0; i--) {
        const line = skit.script[i];
        if (line && line.actorEmotions && line.actorEmotions[actorId]) {
            emotion = line.actorEmotions[actorId];
            break;
        }
    }
    return emotion;
}

export const determineOutfit = (actorId: string, skit: Skit, index: number): string => {
    let outfitId = '';
    for (let i = index; i >= 0; i--) {
        const line = skit.script[i];
        if (line && line.actorOutfits && line.actorOutfits[actorId]) {
            outfitId = line.actorOutfits[actorId];
            break;
        }
    }
    return outfitId;
}

export function getCurrentActors(skit: Skit, upToEntryIndex: number): string[] {
    let currentActors: string[] = [...skit.initialActors];
    for (let i = 0; i <= upToEntryIndex && i < skit.script.length; i++) {
        const entry = skit.script[i];
        if (entry.updatedActors) {
            currentActors = [...entry.updatedActors];
        }
    }
    return currentActors;
}

export function getCurrentOutfits(skit: Skit, stage: Stage, upToEntryIndex: number): {[actorId: string]: string} {

    return getCurrentActors(skit, upToEntryIndex).reduce((outfits, actorId) => {
        outfits[actorId] = determineOutfit(actorId, skit, upToEntryIndex);
        return outfits;
    }, {} as {[actorId: string]: string});
}

export function getCurrentLocation(skit: Skit, upToEntryIndex: number): string {
    let currentLocation: string = skit.initialLocationId;
    for (let i = 0; i <= upToEntryIndex && i < skit.script.length; i++) {
        const entry = skit.script[i];
        if (entry.updatedLocationId) {
            currentLocation = entry.updatedLocationId;
        }
    }
    return currentLocation;
}

function buildScriptLogContext(builder: PromptBuilder, skit: Skit, additionalEntries: ScriptEntry[] = [], stage?: Stage): PromptBuilder | string {
    const entries = [...(skit.script || []), ...additionalEntries];
    if (entries.length === 0) {
        return '(None so far)';
    }

    const actors = stage?.getSave().actors;
    entries.forEach(entry => {
        builder.addBlock('Entry', entryBuilder => {
            entryBuilder.addBlock('Message', entry.message);
            entryBuilder.addBlock('Speaker', actors?.[entry.speakerId]?.name.toUpperCase() || entry.speakerId || 'NARRATOR');
            Object.entries(entry.actorEmotions || {}).forEach(([actorId, emotion]) => {
                const actor = actors?.[actorId];
                if (actor) {
                    entryBuilder.addBlock('Expression', expressionBuilder => expressionBuilder
                        .addBlock('Actor', actor.name)
                        .addBlock('Mood', emotion));
                }
            });
            Object.entries(entry.actorOutfits || {}).forEach(([actorId, outfitId]) => {
                const actor = actors?.[actorId];
                const outfit = actor?.outfits.find(o => o.id === outfitId);
                if (actor && outfit) {
                    entryBuilder.addBlock('OutfitChange', outfitBuilder => outfitBuilder
                        .addBlock('Actor', actor.name)
                        .addBlock('Outfit', outfit.name));
                }
            });
        });
    });
    return builder;
}

export function buildScriptLog(skit: Skit, additionalEntries: ScriptEntry[] = [], stage?: Stage): string {
    const log = buildScriptLogContext(buildPrompt('Script'), skit, additionalEntries, stage);
    return typeof log === 'string' ? log : log.format();
}

export function generateContext(skit: Skit|undefined, stage: Stage, historyLength: number): ((b: PromptBuilder) => any) {
    const playerName = stage.getPlayerActor()?.name || 'The Player';
    const save = stage.getSave();
    const location = skit ? save.atlas[skit.initialLocationId] : undefined;
    const pastEvents = (save.timeline ? save.timeline.slice(-historyLength) : []).filter(e =>  (skit?.id || 'undefined') !== (e?.skit?.id || ''));
    const currentActors = skit ? getCurrentActors(skit, skit.script.length - 1).map(actorId => save.actors?.[actorId]).filter(actor => actor !== undefined && actor !== stage.getPlayerActor()) as Actor[] : [];
    const lorebook = save.lorebook || [];
    const agendaConfig = stage.getConfiguration(save);
    const conditionContext: ConditionContext = {
        ...stage.getScheduleContext(save),
        skitState: skit ? {
            participants: getCurrentActors(skit, skit.script.length - 1).filter(actorId => actorId !== save.playerId),
            locationId: getCurrentLocation(skit, skit.script.length - 1) || '',
        } : undefined,
    };
    const passedProbabilityLoreIds = new Set(
        lorebook.filter((lore) => isLoreProbabilityActive(lore)).map((lore) => lore.id),
    );
    const activeConstantLore = lorebook
        .filter((lore) => lore.enabled && lore.constant && passedProbabilityLoreIds.has(lore.id))
        // Per-content entries defer condition evaluation to buildLoreEntryBlocks, where each entity binds the Variable.
        .filter((lore) => getLorePerContentType(lore)
            ? true
            : !hasVariableContentTarget(lore.conditionCollections) && evaluateConditionCollections(lore.conditionCollections, conditionContext))
        .sort((a, b) => a.insertionOrder - b.insertionOrder);
    const agendaContext = formatLoreEntriesAsContext(activeConstantLore, stage, conditionContext);

    const settingControls = (agendaConfig?.controls || []).filter((control) => control.active !== false && control.type === 'settings');
    const settingsByStatId = new Map(settingControls.map((control) => [control.statId, control]));

    // Exposed settings are conscious choices player's made; present them as settings.
    const playerSettingContext = (agendaConfig?.globalStats || []).map((stat) => {
        const statName = (stat.name || '').trim();
        const control = settingsByStatId.get(stat.id);
        if (!statName || !control || !isStatLlmSeen(stat, conditionContext)) {
            return '';
        }

        const value = stage.readStatValue(save.globalStatValues?.[stat.id], stat, save);
        const selectedOption = stat.type === 'option' ? findStatOptionByValue(stat, value) : undefined;
        const valueText = formatStatOptionValueText(stat, value) || formatReferenceStatValue(stat, value, stage) || (typeof value === 'number' ? String(value) : String(value || ''));
        if (!valueText) {
            return '';
        }

        if (stat.type === 'option') {
            const optionDescription = selectedOption?.option.description?.trim() || '';
            return [
                `${statName}: ${valueText}`,
                control.description?.trim(),
                optionDescription,
            ].filter(Boolean).join('\n');
        }

        return [
            `${statName}: ${valueText}`,
            control.description?.trim(),
        ].filter(Boolean).join('\n');
    }).filter(Boolean).join('\n\n');

    // Unexposed settings are more like stats beyond their control; present them that way.
    const globalStatContext = (agendaConfig?.globalStats || []).map((stat) => {
        const statName = (stat.name || '').trim();
        if (!statName || settingsByStatId.has(stat.id) || !isStatLlmSeen(stat, conditionContext)) {
            return '';
        }

        const value = stage.readStatValue(save.globalStatValues?.[stat.id], stat, save);
        const selectedOption = stat.type === 'option' ? findStatOptionByValue(stat, value) : undefined;
        const valueText = formatStatOptionValueText(stat, value) || formatReferenceStatValue(stat, value, stage) || (typeof value === 'number' ? String(value) : String(value || ''));
        if (!valueText) {
            return '';
        }

        if (stat.type === 'option') {
            const optionDescription = selectedOption?.option.description?.trim() || '';
            return [
                `${statName}: ${valueText}`,
                optionDescription,
            ].filter(Boolean).join('\n');
        }

        return [
            `${statName}: ${valueText}`,
        ].filter(Boolean).join('\n');
    }).filter(Boolean).join('\n\n');

    // For lorebook context, we go through lorebook entries and add them 
    let triggeredLore = lorebook.filter(lore => {
            if (!lore.enabled || (!getLorePerContentType(lore) && hasVariableContentTarget(lore.conditionCollections)) || (!['character', 'location', 'other'].includes(lore.type) && !currentActors.some(actor => actor.name.toLowerCase() === lore.type.toLowerCase()))) {
                return false;
            }

            // Per-content entries defer condition evaluation to buildLoreEntryBlocks, where each entity binds the Variable.
            if (!getLorePerContentType(lore) && !evaluateConditionCollections(lore.conditionCollections, conditionContext)) {
                return false;
            }

            if (lore.type === 'character' && currentActors.some(actor => actor.name.toLowerCase() === lore.title.toLowerCase())) {
                return false; // Skip inclusion of lore entries for characters currently present in the scene, as they are included in that character's content.
            }

            if (lore.constant) {
                return true;
            }

            return lore.triggers.some(trigger => {
                // Scan lore.scanDepth entries of the current skit for details that match this trigger
                for (let i = skit ? skit.script.length - 1 : 0; i >= Math.max(0, (skit ? skit.script.length - lore.scanDepth : 0)); i--) {
                    if ((skit?.script[i]?.message || '').toLowerCase().includes(trigger.toLowerCase())) {
                        return true;
                    }
                }
                return false;
            });
    }).sort((a, b) => a.insertionOrder - b.insertionOrder);

    // Run probabilities on triggered lore with one shared probability roll-set so constant lore stays consistent across all context blocks.
    triggeredLore = triggeredLore.filter((lore) => passedProbabilityLoreIds.has(lore.id));

    // Remove (if present) lore entry for the current location (which is referenced in detail below):
    if (location) {
        const locationLoreId = findBestNameMatch(location.name, triggeredLore, ['title'])?.id || '';
        triggeredLore = triggeredLore.filter(lore => lore.id !== locationLoreId);
    }
    // Remove (if present) lore entries for current actors (which are referenced in detail below):
    if (currentActors.length > 0) {
        const currentActorLoreIds = currentActors.map(actor => findBestNameMatch(actor.name, triggeredLore.filter(lore => lore.type === 'character'), ['title'])?.id || '');
        triggeredLore = triggeredLore.filter(lore => !currentActorLoreIds.includes(lore.id));
    }

    // If triggeredLore has more than MAX_ENTRIES entries, we cut it down to MAX_ENTRIES based on priority (higher priority wins).
    if (triggeredLore.length > MAX_ENTRIES) {
        triggeredLore = triggeredLore.sort((a, b) => b.priority - a.priority).slice(0, MAX_ENTRIES);
    }

    // Finally, order the triggeredLore list by insertion order, so that earlier lore entries appear first in the context.
    triggeredLore = triggeredLore.sort((a, b) => a.insertionOrder - b.insertionOrder);

    return (builder: PromptBuilder) => builder.addBlock(`World Context`, agendaContext || '')
        .addBlock(`Selected Player Settings`, playerSettingContext || '')
        .addBlock(`Global Stats`, globalStatContext || '')
        .addBlock(`Lore Entries`, (builder) => {
            // Add each lore entry as a separate block, with the title and content; per-content entries
            // expand into one block per matching entity.
            triggeredLore.forEach(lore => {
                buildLoreEntryBlocks(lore, stage, conditionContext).forEach(block => {
                    builder.addBlock(`${lore.type}_${block.title}`, block.content);
                });
            });
        }).addBlock(`Recent Events`, (builder) => {
            pastEvents.forEach((event, index) => {
                const eventSkit = event.skit;
                if (eventSkit) {
                    const locationName = eventSkit.initialLocationId ? getLocationName(eventSkit.initialLocationId, stage) : 'Unknown Location';
                    const daysAgo = event.date && save.currentDate
                        ? getDayDifference(event.date, save.currentDate)
                        : Math.max(1, index + 1);
                    builder.addBlock(`Event_${index + 1}`, eventBuilder => {
                        eventBuilder.addBlock('Description', `Scene in ${locationName} (${daysAgo} days ago)`);
                        if (eventSkit.summary) {
                            eventBuilder.addBlock('Summary', eventSkit.summary);
                        } else {
                            eventBuilder.addBlock('Script', scriptBuilder => buildScriptLogContext(scriptBuilder, eventSkit, [], stage));
                        }
                    });
                }
            });
        }).addBlock(`Current Location`, 
            `${location?.id ? getLocationName(location.id, stage) : 'Unknown Location'}:\n  ${getLocationDescription(location?.id || '', stage) || 'No description available.'}`
        ).addBlock(`Current Date`,
            stage.getDateMode() === 'calendar'
                ? formatCurrentDate(save.currentDate, save.currentTimeOfDay)
                : `Day ${stage.getDayNumberForDate(save.currentDate || '')}, ${formatTimeOfDayLabel(save.currentTimeOfDay)}`
        ).addBlock(`Player`, (builder) => {
            builder.addBlock(`Name`, playerName);
            builder.addBlock(`Profile`, stage.getPlayerActor().profile);
        }).addBlock(`Actors Present`, (builder) => {
            if (skit) {
                currentActors.forEach(actor => {
                    builder.addBlock(actor.name, () => {
                        const actorBuilder = buildActorContext(actor, determineOutfit(actor.id, skit, skit.script.length - 1), stage, undefined, conditionContext.skitState);
                        if (actor.displayName && actor.displayName !== actor.name) {
                            actorBuilder.addBlock('Display Name', actor.displayName);
                        }
                        return actorBuilder;
                    });
                })
            }
        });
}

export async function generateSkitScript(skit: Skit, stage: Stage): Promise<ScriptEntry[]> {
    const playerName = stage.getPlayerActor()?.name || 'J. Doe';
    const save = stage.getSave();
    const actorStatContext = buildActorStatPromptContext(stage, save);
    const globalStatContext = buildGlobalStatPromptContext(stage, save);

    if (!skit.guidance) {
        // Generate guidance and initial actors for this skit based on its type and the current context
        console.log('Generating skit guidance...');
        let attempts = 3;
        const activeActors = Object.values(stage.getSave().actors)
            .filter(actor => actor.id !== stage.getSave().playerId && actor.active !== false);
        const scheduleContext = stage.getScheduleContext(save);
        const actorsAtLocation = activeActors.filter(actor => resolveActorSchedule(actor, scheduleContext) === skit.initialLocationId);
        const generallyAvailableActors = activeActors.filter(actor => resolveActorSchedule(actor, scheduleContext) === ACTOR_SCHEDULE_AVAILABLE);
        const availableActors = Array.from(new Map([...actorsAtLocation, ...generallyAvailableActors].map(actor => [actor.id, actor])).values());
        // Mutate in place: the visualizer holds shallow skit copies that share this array.
        skit.initialActors.splice(0, skit.initialActors.length, ...new Set([
            ...actorsAtLocation.map(actor => actor.id),
            ...skit.initialActors.filter(actorId => availableActors.some(actor => actor.id === actorId)),
        ]));
        while (attempts > 0) {
            const response = await stage.generateText(
                buildPrompt()
                    .addBlock(`Instructions`,
                        `This is a request for structured content for a game. Given the context and location, ` +
                        `use the format below to output guidance for the upcoming scene: plot goals, challenges, slice-of-life vignettes, or intimate moments. ` +
                        `Then, name the characters from the Available Characters list that will participate.`)
                    .addBlock('Location',
                        `  ${skit.initialLocationId ? getLocationName(skit.initialLocationId, stage) : 'Unknown Location'}\n` +
                        `    ${getLocationDescription(skit.initialLocationId, stage) || 'No description available.'}`)
                    .addBlock('Available Characters',
                        availableActors.map(actor => buildActorContext(actor, '', stage, ['summary', 'profile', 'location']).format()).join('\n'))
                    .addBlock('Response Format',
                        buildStructuredResponseFormat(SKIT_GUIDANCE_FIELDS, { includeEndTag: true }))
                    .addBlock('Additional Context',
                        generateContext(skit, stage, 5))
                    .addBlock('Actor Stat Context',
                        () => actorStatContext)
                    .addBlock('Global Stat Context',
                        () => globalStatContext)
                    .addBlock('Example Response',
                        buildStructuredExampleResponse(
                            SKIT_GUIDANCE_FIELDS,
                            {
                                reasoning: `Considering the recent events and dialogue, it seems appropriate to add Cyanea to the upcoming scene (Persephone is already listed as present in context). The scene joins ${playerName} already at the Amber Drop where Cyanea will join them promptly.`,
                                guidance: `${playerName} is relaxing at the Amber Drop when Cyanea walks in. Persephone hovers nearby, pretending not to listen to their exchange, but inevitably cutting in when things take an unexpected turn.`,
                                participants: '<Participant>Cyanea</Participant>',
                            },
                            { includeEndTag: true }
                        ))
                    .format(),
                10,
                1000,
                SKIT_GUIDANCE_FIELDS,
            ).catch(err => {
                console.error('Error generating skit guidance: ', err);
            });
            attempts--;
            if (response && response.trim().length > 0) {
                console.log('Generated skit guidance: ', response.trim());
                const parsedResponse = parseStructuredResponse(response, SKIT_GUIDANCE_FIELDS);
                const guidanceText = parsedResponse.guidance?.trim();
                const participantsText = parsedResponse.participants?.trim();
                if (guidanceText && participantsText) {
                    console.log('Parsed skit guidance:', parsedResponse);
                    console.log('Guidance Text:', guidanceText);
                    console.log('Participants Text:', participantsText);
                    skit.guidance = guidanceText;
                    const selectedActorIds = parseStructuredListValue(participantsText, 'participant')
                        .map(name => findBestNameMatch(name, availableActors, ['name', 'displayName'])?.id)
                        .filter(id => id !== undefined) as string[];
                    console.log('Selected Actor IDs:', selectedActorIds);
                    skit.initialActors.splice(0, skit.initialActors.length, ...new Set([...actorsAtLocation.map(actor => actor.id), ...selectedActorIds]));
                    break;
                }
            }
        }
    }

    let retry = 0;
    while (retry < 3) {
        const prompt =
            buildPrompt()
                .addBlock(`Instructions`,
                    `${skit.script.length == 0 ? 'Use the Scene Prompt to produce the initial moments of a scene (perhaps joined in medias res)' : 'Extend or conclude the current scene script'} with three to five formatted and tagged entries. ` +
                    `The script should tacitly consider characters motives, relationships, stats, lore, and past events. ` +
                    `\n\nFollow the structure of the strict entry formatting. ` +
                    `actions are depicted in prose and character dialogue in quotation marks; ` +
                    `each entry may host a single speaker, who is then indicated with Speaker tags. ` +
                    `Non-speaking entries may be attributed to either a Speaker that they most apply to or to a generic Narrator. ` +
                    (save.enableImpersonation ?
                        `Entries from the player, ${playerName}, are written in first-person, while other entries consistently refer to ${playerName} in second-person; all other characters are referred to in third-person, even in their own entries.` :
                        `New entries refer to the player, ${playerName}, in second-person; all other characters are referred to in third-person, even in their own entries.`) +
                    `This scene is a visual novel skit within a video game; as such, the scene avoids major developments or concrete details which would fundamentally alter or subvert the mechanics of the game. ` +
                    (skit.script.length == 0 ? 'As this is the initial, establishing moment of a new scene, evaluate the current outfit and alternative outfits of each character and use <OutfitChange> tags to update the characters to the most appropriate outfit for the moment. Begin the scene with appropriate tags at the "System:" prompt.' : 'Continue the scene at the "System:" prompt.') +
                    ((save.language || 'English').toLowerCase() !== 'english' ? `\n\nNote: The game is now being played in ${save.language}. Regardless of historic language use, generate this skit content in ${save.language} accordingly. Special tags (emotion, outfit, movement, etc.) continue to use English (these are invisible to the user).` : '')
                )
                .addBlock('Entry Format',
                    `<Entry><Message>Prose with "embedded dialogue" and actions.</Message><Speaker>[Speaker Name]</Speaker>[Appropriate Tags]</Entry>`)
                .addBlock('Tags', (builder) => {
                    const tagsBuilder = builder.addBlock('Tag Instruction',
                        `Embedded within this script, you may employ special tags to trigger various game mechanics. These tags are not presented to users, so the narrative content of the script should also organically mention characters entering, exiting, or relocating.`)
                        .addBlock('Emotion Tags',
                        `Emotion tags ("<Expression><Actor>[Character Name]</Actor><Mood>[Emotion]</Mood></Expression>") should be used to indicate visible emotional shifts in a character's appearance using a single-word emotion name.`)
                        .addBlock('Outfit Tags',
                        `Outfit tags ("<OutfitChange><Actor>[Character Name]</Actor><Outfit>[Outfit Name]</Outfit></OutfitChange>") should be used when a character changes outfit. ` +
                            `When establishing a character at the beginning of a scene or when moving to this location with a movement tag, give special consideration to the inclusion of an <OutfitChange> tag to explicitly call out an appropriate look. ` +
                            `Outfit Name must be found under the specified character—either their current outfit or one of their listed alternatives.`)
                        .addBlock('Movement Tags',
                            `A Character movement element ("<Movement><Actor>[Character Name]</Actor><Location>[Here|Away|Location Name|Location ID]</Location></Movement>") must be included when a character enters or leaves the scene or the scene itself moves to another location. ` +
                            `\n\nA Scene movement tag ("<Movement><Scene/><Location>[Here|Away|Location Name|Location ID]</Location></Movement>") may be used when the scene transitions to another location. ` +
                            `When this <Scene/> element is used, all characters currently present in the scene are treated as relocating together; if anyone splits up, they will require a separate movement tag. ` +
                            `\n\nFor movement tags, LOCATION should be the name of an existing location, or simply "Here" to move to the scene's location, or "Away" to leave this area. ` +
                            `The game engine relies upon movement tags to update character locations and visually display character presence in scenes, so it is essential to use these tags when characters come or go or when the scene itself relocates. ` +
                            `Consider the`)
                        .addBlock('Stat Change Tags',
                            `Stat change tags ("<StatChange><Actor>[Character Name]</Actor><Stat>[STAT NAME]</Stat><Amount>+/-x</Amount></StatChange>") should be used to indicate changes in a character's numeric stats as a result of events in the skit. ` +
                            `For stats that hold text or a selectable option rather than a number, use <Value>[NEW VALUE]</Value> instead of <Amount> to set the stat directly (e.g. "<StatChange><Actor>[Character Name]</Actor><Stat>[STAT NAME]</Stat><Value>[NEW VALUE]</Value></StatChange>"); NEW VALUE must match one of that stat's known options when applicable. ` +
                            `For global/world stats that aren't tied to any one character, omit the <Actor> element entirely (e.g. "<StatChange><Stat>[STAT NAME]</Stat><Amount>+/-x</Amount></StatChange>"). ` +
                            `Attach these tags to the specific entry where the change occurs, so the change reflects the moment it happens rather than being held until the scene ends. ` +
                            `See each character's stats for reference and use the known stat list for guidance on how to apply relevant changes based on skit activity or the implications thereof.`
                        )
                        .addBlock('Lore Update Tags',
                            `Lore update tags flag existing lore entries that should be revised based on events in this entry. Include concise, specific guidance for the later lore revision. ` +
                            `Use the exact lore entry title in <Entry>: <LoreUpdate><Entry>Lore Entry Name</Entry><Guidance>Specific revision guidance based on this entry's events.</Guidance></LoreUpdate>`
                        );
                    if (save.enableFontEffects !== false) {
                        tagsBuilder.addBlock('Text Style Tags',
                            `Use these square-bracket style tags inside <Message> text when they suit the moment. A style tag changes the presentation of the following text; use [] to reset to the default style. ` +
                            `These are presentation tags, not game-mechanic/XML tags: keep them exactly in the message text using the form [styleName]Text to be styled[], and do not move them into metadata or remove them. ` +
                            `Only use these supported styles: ` +
                            `arcane (mystical shimmer), burn (smoldering flicker), flutter (light movement), glitch (digital distortion), hologram (glowing scanlines), ` +
                            `quake (shaking), shine (radiant glow), shout (bold and loud), sigh (soft fading), spooky (wavy movement), tears (watery and soft), ` +
                            `whisper (small, italicized, muted), and zalgo (archaic, corrupted effect).`)
                    }
                    if (stage.areEventsEnabled()) {
                        tagsBuilder.addBlock('New Event Tags',
                            `Use a NewEvent tag when this entry specifies or implies a future calendar event. Include the event name, date, location (ID or name), required characters (IDs or names), user-facing description, secret guidance, whether it is mandatory, and optional finite recurrence. Mandatory events enforced at their start time by the game, so this flag should be used only for events that are essential to the plot or mechanics of the game. ` +
                            `<NewEvent><Name>Event Name</Name><Date>YYYY-MM-DD</Date><Location>Location ID or Name</Location><RequiredCharacters><Character>[Character ID or Name]</Character></RequiredCharacters><Description>Brief user-facing description</Description><Secret>Additional secret guidance</Secret><Mandatory>true|false</Mandatory><Recurrence><Frequency>DAILY|WEEKLY|MONTHLY</Frequency><Interval>1</Interval><UntilDate>YYYY-MM-DD</UntilDate></Recurrence></NewEvent>`
                        );
                    }
                    return tagsBuilder;
                })
                // Include all LLMSees Actor Stats here, with guidance. This gives the LLM information for how the stats impact Actor behavior and serves as a reference for StatChange tags.
                .addBlock('Actor Stat Context', () => actorStatContext)
                .addBlock('Global Stat Context', () => globalStatContext)
                .addBlock('Scene Prompt',
                    `Scene Prompt: ${skit.guidance}`)
                .addBlock('Context',
                    generateContext(skit, stage, 7 - retry * 2))
                .addBlock('Example Script',
                    `System:\n<Entry>\n  <Message>\n    The sun sets over the horizon, casting a warm glow across the abandoned city. The air is thick with anticipation as the group gathers in the central plaza.\n  </Message>\n  <Speaker>\n    Narrator\n  </Speaker>\n  </Entry>\n` +
                    `<Entry>\n  <Message>\n    "I can't believe we're finally here. It's been a long journey."\n  </Message>\n  <Speaker>\n    CYANEA\n  </Speaker>\n</Entry>\n` +
                    `<Entry>\n  <Message>\n    "Yes, but the real challenge is just beginning. We must stay vigilant." Persephone gently chides Cyanea.\n  </Message>\n  <Speaker>\n    PERSEPHONE\n  </Speaker>\n</Entry>\n` +
                    `<Entry>\n  <Message>\n    Cyanea frowns uncharacteristically with determination, "Of course." She nods with almost comical sobriety.\n  </Message>\n  <Speaker>\n    CYANEA\n  </Speaker>\n  <Expression><Actor>Cyanea</Actor><Mood>Determination</Mood></Expression>\n</Entry>\n` +
                    `<Entry>\n  <Message>\n    "Good. That's the spirit we'll need." Persephone offers a rare, approving smile.\n  </Message>\n  <Speaker>\n    PERSEPHONE\n  </Speaker>\n  <StatChange>\n    <Actor>\n      Cyanea\n    </Actor>\n    <Stat>\n      Resolve\n    </Stat>\n    <Amount>+1</Amount>\n  </StatChange>\n</Entry>\n` +
                    (save.enableImpersonation ? `<Entry>\n  <Message>\n    I smile warmly at the two women, "I agree. We need to be careful and work together."\n  </Message>\n  <Speaker>\n    ${playerName.toUpperCase()}\n  </Speaker>\n</Entry>\n` : '') +
                    `<Entry>\n  <Message>\n    A crimson-clad figure approaches with supplies.\n  </Message>\n  <Speaker>\n    RED HOOD\n  </Speaker>\n  <Movement>\n    <Actor>\n      Red Hood\n    </Actor>\n    <Location>Here</Location>\n  </Movement>\n</Entry>\n`
                ).addBlock('Current Scene', buildScriptLog(skit, [], stage))
                .format();
        console.log(prompt);
        let response;
        
        try {
            response = await stage.generateText(prompt, 10, 2000);
        } catch (error) {
            console.error('Error generating skit response:', error);
            retry++;
            continue;
        }

        if (response && response.trim().length > 0) {
            if (!/<Entry\b[^>]*>/i.test(response)) {
                console.warn('Generated skit response did not contain an Entry tag; retrying.');
                retry++;
                continue;
            }

            // Strip all double asterisks; this is a temporary measure due to current model behavior.
            let text = response.replace(/\*\*/g, '').trim();
            let parsedSceneLocationId = getCurrentLocation(skit, skit.script.length - 1);
            let parsedCurrentActors = getCurrentActors(skit, skit.script.length - 1);
            const parsedCurrentOutfits = getCurrentOutfits(skit, stage, skit.script.length - 1);

            // Remove any initial "System:" prefix
            if (text.toLowerCase().startsWith('system:')) {
                text = text.slice(7).trim();
            }

            const eligibleActorIds = new Set([...getCurrentActors(skit, skit.script.length - 1), save.playerId]);
            const allActors: Actor[] = Object.values(stage.getSave().actors).filter(actor => eligibleActorIds.has(actor.id));
            const allLocations = Object.values(stage.getSave().atlas || {});
            const resolveLocationId = (locationNameOrId: string): string | undefined => {
                const locationText = locationNameOrId.trim();
                if (!locationText) return undefined;

                if (stage.getSave().atlas?.[locationText]) {
                    return locationText;
                }

                const matchedLocation = findBestNameMatch(locationText, allLocations);
                return matchedLocation?.id;
            };

            const resolveEmotion = (emotionName: string, actorName: string): Emotion | undefined => {
                const normalizedEmotion = emotionName.trim().toLowerCase();
                if (!normalizedEmotion) return undefined;

                if (normalizedEmotion in Emotion) {
                    return normalizedEmotion as Emotion;
                }

                const closestEmotion = findBestNameMatch(normalizedEmotion, Object.keys(EMOTION_MAPPING).map(e => ({ name: e })));
                if (closestEmotion) {
                    console.log(`Emotion "${normalizedEmotion}" for ${actorName} mapped to emotion "${EMOTION_MAPPING[closestEmotion.name]}".`);
                    return EMOTION_MAPPING[closestEmotion.name];
                }

                console.warn(`Unrecognized emotion "${normalizedEmotion}" for ${actorName}; skipping tag.`);
                return undefined;
            };

            const parseExpressionTags = (input: string): {[actorId: string]: Emotion} => {
                const actorEmotions: {[actorId: string]: Emotion} = {};
                for (const expressionMatch of input.matchAll(/<Expression>\s*<Actor>([\s\S]*?)<\/Actor>\s*<Mood>([\s\S]*?)<\/Mood>\s*<\/Expression>/gi)) {
                    const actorName = expressionMatch[1].trim();
                    const moodName = expressionMatch[2].trim();
                    const matchedActor = findBestNameMatch(actorName, allActors, ['name', 'displayName']);
                    if (!matchedActor) continue;

                    const finalEmotion = resolveEmotion(moodName, matchedActor.name);
                    if (finalEmotion) {
                        actorEmotions[matchedActor.id] = finalEmotion;
                    }
                }
                return actorEmotions;
            };

            // Resolves a narrative stat-change tag/field into an outcome. Amount is a numeric delta (for
            // 'number' stats); Value is an absolute assignment (needed for option/text/boolean stats). If both
            // are provided, Amount takes precedence. When actorName is blank, this targets a global/world stat
            // (no associated actor) rather than a specific character's stat.
            const resolveStatChangeOutcome = (actorName: string, statName: string, amountText?: string, valueText?: string, actorPool: Actor[] = allActors): Outcome | undefined => {
                const normalizedStatName = `${statName || ''}`.trim();
                const normalizedActorName = `${actorName || ''}`.trim();
                if (!normalizedStatName) {
                    return undefined;
                }

                if (!normalizedActorName) {
                    const matchedGlobalStat = findBestNameMatch(normalizedStatName, stage.getConfiguration(save).globalStats || [], ['name']);
                    if (!matchedGlobalStat) {
                        return undefined;
                    }

                    const globalStatContext: ConditionContext = stage.getScheduleContext(save);
                    if (!isStatLlmMaintained(matchedGlobalStat, globalStatContext)) {
                        return undefined;
                    }

                    const globalChangeValue = amountText !== undefined ? parseInt(`${amountText}`.trim(), 10) : NaN;
                    if (!isNaN(globalChangeValue) && globalChangeValue !== 0) {
                        return new Outcome({
                            type: OutcomeType.PLAYER_STAT,
                            description: `${normalizedStatName} changes by ${globalChangeValue > 0 ? '+' : ''}${globalChangeValue}.`,
                            details: {
                                statName: normalizedStatName,
                                changeValue: globalChangeValue,
                                statMap: {
                                    [normalizedStatName]: globalChangeValue,
                                },
                            },
                        });
                    }

                    const rawGlobalValue = `${valueText ?? ''}`.trim();
                    if (!rawGlobalValue) {
                        return undefined;
                    }

                    const absoluteGlobalValue = normalizeStatValue(rawGlobalValue, matchedGlobalStat);
                    return new Outcome({
                        type: OutcomeType.PLAYER_STAT,
                        description: `${normalizedStatName} changes to ${absoluteGlobalValue}.`,
                        details: {
                            statName: normalizedStatName,
                            absoluteValue: absoluteGlobalValue,
                        },
                    });
                }

                const matchedActor = findBestNameMatch(normalizedActorName, actorPool, ['name', 'displayName']);
                const matchedStat = findBestNameMatch(normalizedStatName, stage.getConfiguration(save).actorStats || [], ['name']);
                if (!matchedActor || !matchedStat) {
                    return undefined;
                }

                const matchedStatContext: ConditionContext = {
                    ...stage.getScheduleContext(save),
                    currentActor: matchedActor,
                };
                if (!isStatLlmMaintained(matchedStat, matchedStatContext)) {
                    return undefined;
                }

                const changeValue = amountText !== undefined ? parseInt(`${amountText}`.trim(), 10) : NaN;
                if (!isNaN(changeValue) && changeValue !== 0) {
                    return new Outcome({
                        type: OutcomeType.ACTOR_STAT,
                        description: `${matchedActor.name}'s ${normalizedStatName} changes by ${changeValue > 0 ? '+' : ''}${changeValue}.`,
                        details: {
                            actorId: matchedActor.id,
                            actorName: matchedActor.name,
                            statName: normalizedStatName,
                            changeValue,
                            statMap: {
                                [normalizedStatName]: changeValue,
                            },
                        },
                    });
                }

                const rawValue = `${valueText ?? ''}`.trim();
                if (!rawValue) {
                    return undefined;
                }

                const absoluteValue = normalizeStatValue(rawValue, matchedStat);
                return new Outcome({
                    type: OutcomeType.ACTOR_STAT,
                    description: `${matchedActor.name}'s ${normalizedStatName} changes to ${absoluteValue}.`,
                    details: {
                        actorId: matchedActor.id,
                        actorName: matchedActor.name,
                        statName: normalizedStatName,
                        absoluteValue,
                    },
                });
            };

            const stripMechanicTags = (input: string): string => input
                .replace(/<(Expression|OutfitChange|Movement|StatChange|LoreUpdate|NewEvent)>[\s\S]*?<\/\1>/gi, '')
                .replace(/<[^>]+>/g, '')
                .trim();

            const parseStatChangeTags = (input: string): Outcome[] => {
                const statOutcomes: Outcome[] = [];
                for (const statChangeMatch of input.matchAll(/<StatChange>([\s\S]*?)<\/StatChange>/gi)) {
                    const statChangeBody = statChangeMatch[1];
                    const actorName = (/<Actor>([\s\S]*?)<\/Actor>/i.exec(statChangeBody)?.[1] || '').trim();
                    const statName = (/<Stat>([\s\S]*?)<\/Stat>/i.exec(statChangeBody)?.[1] || '').trim();
                    const amountText = /<Amount>([\s\S]*?)<\/Amount>/i.exec(statChangeBody)?.[1];
                    const valueText = /<Value>([\s\S]*?)<\/Value>/i.exec(statChangeBody)?.[1];

                    const outcome = resolveStatChangeOutcome(actorName, statName, amountText, valueText);
                    if (outcome) {
                        statOutcomes.push(outcome);
                    }
                }
                return statOutcomes;
            };

            const parseLoreUpdateTags = (input: string): Outcome[] => {
                const loreOutcomes: Outcome[] = [];
                for (const loreUpdateMatch of input.matchAll(/<LoreUpdate>([\s\S]*?)<\/LoreUpdate>/gi)) {
                    const loreUpdateBody = loreUpdateMatch[1];
                    const loreName = (/<Entry>([\s\S]*?)<\/Entry>/i.exec(loreUpdateBody)?.[1] || '').trim();
                    const guidance = (/<Guidance>([\s\S]*?)<\/Guidance>/i.exec(loreUpdateBody)?.[1] || '').trim();
                    const matchedLore = findBestNameMatch(loreName, save.lorebook || [], ['title']);
                    if (!matchedLore) continue;

                    loreOutcomes.push(new Outcome({
                        type: OutcomeType.LORE_UPDATE,
                        description: `Lore entry \"${matchedLore.title}\" should be reviewed for updates.`,
                        details: {
                            loreId: matchedLore.id,
                            loreTitle: matchedLore.title,
                            guidance,
                        },
                    }));
                }
                return loreOutcomes;
            };

            const parseNewEventTags = (input: string): Outcome[] => {
                const eventOutcomes: Outcome[] = [];
                for (const newEventMatch of input.matchAll(/<NewEvent>([\s\S]*?)<\/NewEvent>/gi)) {
                    const newEventBody = newEventMatch[1];
                    const readTag = (tag: string): string =>
                        (new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(newEventBody)?.[1] || '').trim();
                    const eventName = readTag('Name');
                    if (!eventName) continue;

                    const requiredCharactersBody = /<RequiredCharacters>([\s\S]*?)<\/RequiredCharacters>/i.exec(newEventBody)?.[1] || '';
                    const requiredCharacters = Array.from(requiredCharactersBody.matchAll(/<Character>([\s\S]*?)<\/Character>/gi))
                        .map(match => match[1].trim())
                        .filter(Boolean);
                    const recurrenceFrequency = readTag('Frequency');

                    eventOutcomes.push(new Outcome({
                        type: OutcomeType.NEW_EVENT,
                        description: `New calendar event \"${eventName}\" was flagged.`,
                        details: {
                            event: {
                                name: eventName,
                                date: readTag('Date'),
                                location: readTag('Location'),
                                requiredCharacters,
                                description: readTag('Description'),
                                secret: readTag('Secret'),
                                mandatory: readTag('Mandatory'),
                                recurrence: recurrenceFrequency
                                    ? {
                                        frequency: recurrenceFrequency,
                                        interval: readTag('Interval'),
                                        untilDate: readTag('UntilDate'),
                                    }
                                    : undefined,
                            },
                        },
                    }));
                }
                return eventOutcomes;
            };

            const parseEntryOutcomes = (input: string): Outcome[] => [
                ...parseStatChangeTags(input),
                ...parseLoreUpdateTags(input),
                ...(stage.areEventsEnabled() ? parseNewEventTags(input) : []),
            ];

            const parseXmlScriptEntries = (input: string): ScriptEntry[] => {
                const entries: ScriptEntry[] = [];
                const entryMatches = [...input.matchAll(/<Entry>([\s\S]*?)<\/Entry>/gi)];
                if (entryMatches.length === 0) {
                    return entries;
                }

                for (const entryMatch of entryMatches) {
                    const entryBody = entryMatch[1];
                    const speakerName = (/<Speaker>([\s\S]*?)<\/Speaker>/i.exec(entryBody)?.[1] || '').trim();
                    const messageBlock = (/<Message>([\s\S]*?)<\/Message>/i.exec(entryBody)?.[1] || '').trim();
                    const message = messageBlock
                        .replace(/[“”]/g, '"')
                        .replace(/[‘’]/g, '\'')
                        .replace(/<(Expression|OutfitChange|Movement|StatChange|LoreUpdate|NewEvent)>[\s\S]*?<\/\1>/gi, '')
                        .replace(/<[^>]+>/g, '')
                        .trim();

                    const speakerMatch = findBestNameMatch(speakerName, save.actors ? Object.values(save.actors) : [], ['name', 'displayName']);
                    const speakerId = speakerMatch ? speakerMatch.id : '';

                    const actorEmotions = parseExpressionTags(entryBody);
                    const actorOutfits: {[actorId: string]: string} = {};
                    let updatedActors: string[] | undefined;
                    let updatedLocationId: string | undefined;

                    for (const outfitMatch of entryBody.matchAll(/<OutfitChange>\s*<Actor>([\s\S]*?)<\/Actor>\s*<Outfit>([\s\S]*?)<\/Outfit>\s*<\/OutfitChange>/gi)) {
                        const actorName = outfitMatch[1].trim();
                        const outfitName = outfitMatch[2].trim();
                        const matchedActor = findBestNameMatch(actorName, allActors, ['name', 'displayName']);
                        if (!matchedActor) continue;

                        const matchedOutfit = findBestNameMatch(outfitName, matchedActor.outfits || []);
                        if (!matchedOutfit) {
                            console.warn(`Outfit "${outfitName}" not found for ${matchedActor.name}; skipping tag.`);
                            continue;
                        }
                        actorOutfits[matchedActor.id] = matchedOutfit.id;
                    }

                    for (const movementMatch of entryBody.matchAll(/<Movement>([\s\S]*?)<\/Movement>/gi)) {
                        const movementBody = movementMatch[1];
                        const sceneMovementMatch = /<Scene\s*\/>\s*<Location>([\s\S]*?)<\/Location>/i.exec(movementBody);
                        if (sceneMovementMatch) {
                            const destinationText = sceneMovementMatch[1].trim();
                            const destinationUpper = destinationText.toUpperCase();
                            if (destinationUpper !== 'AWAY') {
                                const resolvedSceneLocationId = destinationUpper === 'HERE'
                                    ? parsedSceneLocationId
                                    : resolveLocationId(destinationText);
                                if (resolvedSceneLocationId) {
                                    parsedSceneLocationId = resolvedSceneLocationId;
                                    updatedLocationId = resolvedSceneLocationId;
                                }
                            }
                            continue;
                        }

                        const actorMovementMatch = /<Actor>([\s\S]*?)<\/Actor>\s*<Location>([\s\S]*?)<\/Location>/i.exec(movementBody);
                        if (!actorMovementMatch) continue;

                        const moverName = actorMovementMatch[1].trim();
                        const destinationText = actorMovementMatch[2].trim();
                        const destinationUpper = destinationText.toUpperCase();

                        const matchedActor = findBestNameMatch(moverName, allActors, ['name', 'displayName']);
                        if (!matchedActor) continue;

                        const isMoveToCurrentScene = destinationUpper === 'HERE' ||
                            (destinationUpper !== 'AWAY' && !!parsedSceneLocationId && resolveLocationId(destinationText) === parsedSceneLocationId);

                        if (isMoveToCurrentScene) {
                            if (!parsedCurrentActors.includes(matchedActor.id)) {
                                parsedCurrentActors = [...parsedCurrentActors, matchedActor.id];
                            }
                        } else {
                            parsedCurrentActors = parsedCurrentActors.filter(actorId => actorId !== matchedActor.id);
                        }

                        updatedActors = [...parsedCurrentActors];
                    }

                    entries.push(new ScriptEntry({
                        speakerId,
                        message,
                        speechUrl: '',
                        actorEmotions,
                        actorOutfits,
                        updatedActors,
                        updatedLocationId,
                        outcomes: parseEntryOutcomes(entryBody),
                    }));
                }

                return entries;
            };

            let scriptEntries = parseXmlScriptEntries(text);

            // Fallback for non-conforming model output.
            if (scriptEntries.length === 0) {
                const speakerLineRegex = /^([A-Z][A-Z0-9 '&.-]*):\s*(.*)$/s;
                scriptEntries = text
                    .split('\n')
                    .map(line => line.trim().replace(/[“”]/g, '"').replace(/[‘’]/g, '\''))
                    .filter(Boolean)
                    .map(line => {
                        const speakerLineMatch = speakerLineRegex.exec(line);
                        const speakerName = speakerLineMatch?.[1]?.trim() || 'NARRATOR';
                        const speakerMatch = findBestNameMatch(speakerName, save.actors ? Object.values(save.actors) : [], ['name']);
                        const speakerId = speakerMatch ? speakerMatch.id : '';
                        const rawMessage = speakerLineMatch?.[2] || line;
                        const message = stripMechanicTags(rawMessage);
                        const actorEmotions = parseExpressionTags(rawMessage);
                        return new ScriptEntry({ speakerId, message, speechUrl: '', actorEmotions, actorOutfits: {}, outcomes: [] });
                    });
            }

            // Drop empty entries from scriptEntries, carrying their side effects over to a neighboring entry:
            for (let entryIndex = 0; entryIndex < scriptEntries.length;) {
                const entry = scriptEntries[entryIndex];
                if (entry.message && entry.message.trim().length > 0) {
                    entryIndex++;
                    continue;
                }
                const nextEntry = scriptEntries[entryIndex + 1];
                if (nextEntry) {
                    if (entry.updatedActors) {
                        nextEntry.updatedActors = [...entry.updatedActors];
                    }
                    nextEntry.actorEmotions = {...(nextEntry.actorEmotions || {}), ...(entry.actorEmotions || {})};
                    nextEntry.actorOutfits = {...(nextEntry.actorOutfits || {}), ...(entry.actorOutfits || {})};
                    if (entry.outcomes?.length) {
                        nextEntry.outcomes = [...entry.outcomes, ...(nextEntry.outcomes || [])];
                    }
                } else {
                    // Trailing empty entry: keep its outcomes on the previous entry so they still apply at skit end.
                    const previousEntry = scriptEntries[entryIndex - 1];
                    if (previousEntry && entry.outcomes?.length) {
                        previousEntry.outcomes = [...(previousEntry.outcomes || []), ...entry.outcomes];
                    }
                }
                scriptEntries.splice(entryIndex, 1);
            }

            // If impersonation is disabled, find any player entries and remove it and everything that follows:
            if (!save.enableImpersonation) {
                // If impersonation is undesired, find any entry where the speaker matches the player's name and drop all messages beyond that point.
                const playerEntryIndex = scriptEntries.findIndex(entry => entry.speakerId === stage.getPlayerActor().id);
                if (playerEntryIndex !== -1) {
                    console.log(`Player entry found at index ${playerEntryIndex}. Removing all subsequent entries to disable impersonation.`);
                    scriptEntries.splice(playerEntryIndex);
                }
            }
        

            // TTS for each entry's dialogue
            const ttsPromises = scriptEntries.map(async (entry) => {
                const actor = entry.speakerId ? save.actors[entry.speakerId] : null;
                // Only TTS if entry.speaker matches an actor from stage().getSave().actors and entry.message includes dialogue in quotes.
                if (!actor || actor.id === save.playerId || !entry.message.includes('"') || !save.enableTextToSpeech) {
                    console.log(`Skipping TTS: ${(!actor || actor.id === save.playerId) ? "No matching non-player actor" : (!entry.message.includes('"') ? "No dialogue in quotes" : "Text-to-speech disabled")}.`);
                    entry.speechUrl = '';
                    return;
                }
                let transcript = entry.message.split('"').filter((_, i) => i % 2 === 1).join('.........').trim();
                // Strip asterisks or other markdown-like emphasis characters
                transcript = transcript.replace(/[\*_~`]+/g, '');
                // Strip font formatting tags ([someFormat] or [])
                transcript = transcript.replace(/\[[^\]]*\]/g, '');
                try {
                    const ttsResponse = await stage.generator.speak({
                        transcript: transcript,
                        voice_id: actor.voiceId ?? undefined
                    });
                    if (ttsResponse && ttsResponse.url) {
                        entry.speechUrl = ttsResponse.url;
                    } else {
                        entry.speechUrl = '';
                    }
                } catch (err) {
                    console.error('Error generating TTS:', err);
                    entry.speechUrl = '';
                }
            });
            if (scriptEntries.length > 0) {
                ttsPromises.push((async () => {
                    try {
                        const revisedResponse = await stage.generateText(
                            buildPrompt()
                                .addBlock(`Instructions`,
                                    `This is a visual novel skit within a video game. The below script represents a new chunk of the current scene, ` +
                                    `but it may not fully capture all nuances of the scene. ` +
                                    `Review the indexed Entries in the context of the current scene and tagging rules, ` +
                                    'then inject missing and correct existing Expression, Movement, OutfitChange, and StatChange tags based on what happens in each entry. ' +
                                    'Use the original tag formats, known characters, outfits, locations, and updatable stats. ' +
                                    'Track scene location and character presence from the end of Current Scene through these entries in order. ' +
                                    'Return the complete replacement set of these four cue types for every indexed entry, not just additions. ' +
                                    'Do not change or return speakers, messages, text styles, LoreUpdate, or NewEvent tags; do not add, remove, or combine entries. ' +
                                    'Return exactly one <Entry><Index>0</Index>[All revised cues for this entry]</Entry> for each supplied index. ' +
                                    'Keep an Entry with its Index even when no additional cues are needed. Return only these XML entries.')
                                .addBlock('Entry Format',
                                    `<Entry><Message>Prose with "embedded dialogue" and actions.</Message><Speaker>[Speaker Name]</Speaker>[Appropriate Tags]</Entry>`)
                                
                                .addBlock('Tags', (builder) => {
                                    const tagsBuilder = builder.addBlock('Tag Instruction',
                                        `Embedded within this script, you may employ special tags to trigger various game mechanics. These tags are not presented to users, so the narrative content of the script should also organically mention characters entering, exiting, or relocating.`)
                                        .addBlock('Emotion Tags',
                                        `Emotion tags ("<Expression><Actor>[Character Name]</Actor><Mood>[Emotion]</Mood></Expression>") should be used to indicate visible emotional shifts in a character's appearance using a single-word emotion name.`)
                                        .addBlock('Outfit Tags',
                                        `Outfit tags ("<OutfitChange><Actor>[Character Name]</Actor><Outfit>[Outfit Name]</Outfit></OutfitChange>") should be used when a character changes outfit. ` +
                                            `When establishing a character at the beginning of a scene or when moving to this location with a movement tag, give special consideration to the inclusion of an <OutfitChange> tag to explicitly call out an appropriate look. ` +
                                            `Outfit Name must be found under the specified character—either their current outfit or one of their listed alternatives.`)
                                        .addBlock('Movement Tags',
                                            `A Character movement element ("<Movement><Actor>[Character Name]</Actor><Location>[Here|Away|Location Name|Location ID]</Location></Movement>") must be included when a character enters or leaves the scene or the scene itself moves to another location. ` +
                                            `\n\nA Scene movement tag ("<Movement><Scene/><Location>[Here|Away|Location Name|Location ID]</Location></Movement>") may be used when the scene transitions to another location. ` +
                                            `When this <Scene/> element is used, all characters currently present in the scene are treated as relocating together; if anyone splits up, they will require a separate movement tag. ` +
                                            `\n\nFor movement tags, LOCATION should be the name of an existing location, or simply "Here" to move to the scene's location, or "Away" to leave this area. ` +
                                            `The game engine relies upon movement tags to update character locations and visually display character presence in scenes, so it is essential to use these tags when characters come or go or when the scene itself relocates. ` +
                                            `Consider the`)
                                        .addBlock('Stat Change Tags',
                                            `Stat change tags ("<StatChange><Actor>[Character Name]</Actor><Stat>[STAT NAME]</Stat><Amount>+/-x</Amount></StatChange>") should be used to indicate changes in a character's numeric stats as a result of events in the skit. ` +
                                            `For stats that hold text or a selectable option rather than a number, use <Value>[NEW VALUE]</Value> instead of <Amount> to set the stat directly (e.g. "<StatChange><Actor>[Character Name]</Actor><Stat>[STAT NAME]</Stat><Value>[NEW VALUE]</Value></StatChange>"); NEW VALUE must match one of that stat's known options when applicable. ` +
                                            `For global/world stats that aren't tied to any one character, omit the <Actor> element entirely (e.g. "<StatChange><Stat>[STAT NAME]</Stat><Amount>+/-x</Amount></StatChange>"). ` +
                                            `Attach these tags to the specific entry where the change occurs, so the change reflects the moment it happens rather than being held until the scene ends. ` +
                                            `See each character's stats for reference and use the known stat list for guidance on how to apply relevant changes based on skit activity or the implications thereof.`
                                        )
                                        .addBlock('Lore Update Tags',
                                            `Lore update tags flag existing lore entries that should be revised based on events in this entry. Include concise, specific guidance for the later lore revision. ` +
                                            `Use the exact lore entry title in <Entry>: <LoreUpdate><Entry>Lore Entry Name</Entry><Guidance>Specific revision guidance based on this entry's events.</Guidance></LoreUpdate>`
                                        )
                                    return tagsBuilder;
                                })
                                
                                // Include all LLMSees Actor Stats here, with guidance. This gives the LLM information for how the stats impact Actor behavior and serves as a reference for StatChange tags.
                                .addBlock('Actor Stat Context', () => actorStatContext)
                                .addBlock('Global Stat Context', () => globalStatContext)
                                .addBlock('Scene Prompt',
                                    `Scene Prompt: ${skit.guidance}`)
                                .addBlock('Context',
                                    generateContext(skit, stage, 7 - retry * 2))
                                .addBlock('Example Response',
                                    `System:\n<Entry>\n  <Index>0</Index>\n   <Expression><Actor>Cyanea</Actor><Mood>Determination</Mood></Expression>\n</Entry>\n` +
                                    `<Entry>\n  <Index>1</Index>\n  <StatChange>\n    <Actor>\n      Cyanea\n    </Actor>\n    <Stat>\n      Resolve\n    </Stat>\n    <Amount>+1</Amount>\n  </StatChange>\n</Entry>\n` +
                                    `<Entry>\n  <Index>0</Index>\n  <Movement>\n    <Actor>\n      Red Hood\n    </Actor>\n    <Location>Here</Location>\n  </Movement>\n</Entry>\n`
                                ).addBlock('Current Scene', buildScriptLog(skit, [], stage))
                                .addBlock('Entries to Revise', builder => {
                                    scriptEntries.forEach((entry, index) => builder.addBlock('Entry', entryBuilder => entryBuilder
                                        .addBlock('Index', String(index))
                                        .addBlock('Speaker', save.actors?.[entry.speakerId]?.name || 'NARRATOR')
                                        .addBlock('Message', entry.message)));
                                })
                                .format(),
                            10,
                            2000,
                        );
                        const revisedMatches = [...revisedResponse.matchAll(/<Entry>([\s\S]*?)<\/Entry>/gi)];
                        if (revisedMatches.length !== scriptEntries.length) {
                            throw new Error('Cue revision did not return exactly one entry per original entry.');
                        }

                        const revisedBodies = new Map<number, string>();
                        for (const match of revisedMatches) {
                            const indices = [...match[1].matchAll(/<Index>\s*(\d+)\s*<\/Index>/gi)];
                            const index = indices.length === 1 ? Number(indices[0][1]) : NaN;
                            if (!Number.isSafeInteger(index) || index < 0 || index >= scriptEntries.length || revisedBodies.has(index)) {
                                throw new Error('Cue revision returned a missing, duplicate, or invalid entry index.');
                            }
                            const cues = [...match[1].matchAll(/<(Expression|OutfitChange|Movement|StatChange)>[\s\S]*?<\/\1>/gi)]
                                .map(cue => cue[0]).join('\n');
                            const unexpectedContent = match[1]
                                .replace(/<Index>\s*\d+\s*<\/Index>/gi, '')
                                .replace(/<(Expression|OutfitChange|Movement|StatChange)>[\s\S]*?<\/\1>/gi, '')
                                .trim();
                            if (unexpectedContent) {
                                throw new Error('Cue revision returned malformed cues or unsupported entry content.');
                            }
                            revisedBodies.set(index, cues);
                        }

                        // Reparse from the scene's original state, not the state left by parsing the first pass.
                        parsedSceneLocationId = getCurrentLocation(skit, skit.script.length - 1);
                        parsedCurrentActors = getCurrentActors(skit, skit.script.length - 1);
                        const revisedEntries = parseXmlScriptEntries(scriptEntries
                            .map((_, index) => `<Entry>${revisedBodies.get(index)}</Entry>`).join('\n'));
                        revisedEntries.forEach((revisedEntry, index) => {
                            const entry = scriptEntries[index];
                            entry.actorEmotions = revisedEntry.actorEmotions;
                            entry.actorOutfits = revisedEntry.actorOutfits;
                            entry.updatedActors = revisedEntry.updatedActors;
                            entry.updatedLocationId = revisedEntry.updatedLocationId;
                            entry.outcomes = [
                                ...entry.outcomes.filter(outcome => outcome.type !== OutcomeType.ACTOR_STAT && outcome.type !== OutcomeType.PLAYER_STAT),
                                ...revisedEntry.outcomes,
                            ];
                        });
                    } catch (error) {
                        console.error('Error revising skit cues; retaining original cues:', error);
                    }
                })());
            }

            // Wait for both speech generation and cue revision before returning playable entries.
            await Promise.all(ttsPromises);

            stage.pushMessage(text);

            return scriptEntries;
        } else {
            retry++;
        }
        if (retry >= 3) {
            console.error('Failed to generate a valid script after 3 attempts.');
            stage.pushMessage('Failed to generate a valid script after 3 attempts.');
            break;
        }
    }

    return [];
}

export async function generateSkitSummary(skit: Skit, stage: Stage): Promise<string> {
    if (!skit.script?.length) {
        return '';
    }

    try {
        const response = await stage.generateText(
            buildPrompt()
                .addBlock('Instructions',
                    `Analyze the completed scene script below and produce a concise summary of the scene's key events, ` +
                    `revelations, decisions, and consequences. Write in past tense, name important characters, and omit ` +
                    `minor conversational details. Return only the requested response structure.`)
                .addBlock('Scene Script for Analysis', buildScriptLog(skit, [], stage))
                .addBlock('Response Format', buildStructuredResponseFormat(SKIT_SUMMARY_FIELDS, { includeEndTag: true }))
                .addBlock('Example Response',
                    buildStructuredExampleResponse(
                        SKIT_SUMMARY_FIELDS,
                        {
                            summary: 'A faction representative visited the station and offered a patient a place in the faction. The patient accepted and left the station permanently.',
                        },
                        { includeEndTag: true },
                    ))
                .format(),
            20,
            1000,
            SKIT_SUMMARY_FIELDS,
        );

        const summary = parseStructuredResponse(response, SKIT_SUMMARY_FIELDS).summary?.trim() || '';
        if (!summary) {
            return '';
        }

        skit.summary = summary;
        console.log('New summary for skit:', skit.summary);
        return skit.summary;
    } catch (error) {
        console.error('Error generating skit summary:', error);
        return '';
    }
}

// This function goes through current outcomes on the provided scriptEntries and produces an accumulated Outcome array that combines like stat changes.
export function accumulateOutcomes(scriptEntries: ScriptEntry[], stage: Stage): Outcome[] {
    const flattened = (scriptEntries || [])
        .flatMap((entry) => Array.isArray(entry?.outcomes) ? entry.outcomes : [])
        .filter((outcome) => outcome instanceof Outcome || (outcome && typeof outcome === 'object'));

    const accumulator = new Map<string, Outcome>();
    const order: string[] = [];

    const addOutcome = (key: string, outcome: Outcome) => {
        if (!accumulator.has(key)) {
            accumulator.set(key, outcome);
            order.push(key);
        }
    };

    for (const outcome of flattened) {
        const type = outcome.type;

        if (type === OutcomeType.ACTOR_STAT) {
            const actorId = `${outcome.details?.actorId || ''}`;
            const statName = `${outcome.details?.statName || Object.keys(outcome.details?.statMap || {})[0] || ''}`.trim();
            if (!actorId || !statName) {
                addOutcome(`other:${order.length}:${type}`, outcome);
                continue;
            }

            const key = `actor-stat:${actorId}:${statName}`;

            // Absolute value assignments (for text/option stats) replace any prior pending change for this actor/stat.
            if (outcome.details?.absoluteValue !== undefined) {
                if (!accumulator.has(key)) {
                    order.push(key);
                }
                accumulator.set(key, outcome);
                continue;
            }

            const delta = Number(outcome.details?.changeValue ?? outcome.details?.statMap?.[statName] ?? 0);
            if (!Number.isFinite(delta) || delta === 0) {
                addOutcome(`other:${order.length}:${type}`, outcome);
                continue;
            }

            const existing = accumulator.get(key) as Outcome | undefined;
            if (existing && existing.details?.absoluteValue === undefined) {
                const previousDelta = Number(existing.details?.changeValue ?? existing.details?.statMap?.[statName] ?? 0);
                const nextDelta = previousDelta + delta;
                existing.details = {
                    ...existing.details,
                    changeValue: nextDelta,
                    statMap: {
                        ...(existing.details?.statMap || {}),
                        [statName]: nextDelta,
                    },
                };
                existing.description = `${existing.details?.actorName || 'Actor'}'s ${statName} changes by ${nextDelta > 0 ? '+' : ''}${nextDelta}.`;
            } else if (!existing) {
                addOutcome(key, new Outcome({
                    ...outcome,
                    details: {
                        ...outcome.details,
                        statName,
                        changeValue: delta,
                        statMap: {
                            ...(outcome.details?.statMap || {}),
                            [statName]: delta,
                        },
                    },
                }));
            }
            continue;
        }

        if (type === OutcomeType.PLAYER_STAT) {
            const statName = `${outcome.details?.statName || Object.keys(outcome.details?.statMap || {})[0] || ''}`.trim();
            if (!statName) {
                addOutcome(`other:${order.length}:${type}`, outcome);
                continue;
            }

            const key = `player-stat:${statName}`;

            // Absolute value assignments (for text/option stats) replace any prior pending change for this stat.
            if (outcome.details?.absoluteValue !== undefined) {
                if (!accumulator.has(key)) {
                    order.push(key);
                }
                accumulator.set(key, outcome);
                continue;
            }

            const value = Number(outcome.details?.changeValue ?? outcome.details?.statMap?.[statName] ?? 0);
            if (!Number.isFinite(value) || value === 0) {
                addOutcome(`other:${order.length}:${type}`, outcome);
                continue;
            }

            const existing = accumulator.get(key) as Outcome | undefined;
            if (existing && existing.details?.absoluteValue === undefined) {
                const nextValue = Number(existing.details?.changeValue ?? existing.details?.statMap?.[statName] ?? 0) + value;
                existing.details = {
                    ...existing.details,
                    changeValue: nextValue,
                    statMap: {
                        ...(existing.details?.statMap || {}),
                        [statName]: nextValue,
                    },
                };
                existing.description = `${statName} changes by ${nextValue > 0 ? '+' : ''}${nextValue}.`;
            } else if (!existing) {
                addOutcome(key, new Outcome({
                    ...outcome,
                    details: {
                        ...outcome.details,
                        statName,
                        changeValue: value,
                        statMap: {
                            ...(outcome.details?.statMap || {}),
                            [statName]: value,
                        },
                    },
                }));
            }
            continue;
        }

        const key = `${type}:${order.length}:${JSON.stringify(outcome.details || {})}`;
        addOutcome(key, outcome);
    }

    return order.map((key) => accumulator.get(key)).filter((outcome): outcome is Outcome => !!outcome);
}
