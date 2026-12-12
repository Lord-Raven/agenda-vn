type LoreType = "character" | "location" | "other" | string;
import { v4 as generateUuid } from 'uuid';
import { buildStructuredExampleResponse, buildStructuredResponseFormat, parseStructuredResponse, StructuredFieldDefinition } from '../utils/StructuredResponse';
import { Stage } from '../Stage';
import { generateContext } from './Skit';
import { buildPrompt } from '../utils/PromptBuilder';
import { CONTENT_TYPES, ConditionCollection, ConditionContext, ContentType, evaluateConditionCollections, getContextContentEntities, hasVariableContentTarget } from './Condition';
import { Stat, StatType, StatValue, formatReferenceStatText, formatStatOptionValueText, isReferenceStatType } from './Stat';
import { FunctionVariableBindings, functionReference, isFunctionCallTagArgument, isStatReturnType, parseFunctionCallText, positionalFunctionArguments } from './Function';

// Dynamic entry names loaded from configuration lorebook triggers
const TYPE_MAPPING: Record<LoreType, string[]> = {
    character: [],
    location: [],
    world: [],
    other: [], // Everything else ends up being assigned to this by default.
};

// Populate TYPE_MAPPING from loaded lore entries
export function updateTypeMapping(lore: Lore[]): void {
    TYPE_MAPPING.character = lore.filter(l => l.type === 'character').flatMap(l => l.triggers);
    TYPE_MAPPING.location = lore.filter(l => l.type === 'location').flatMap(l => l.triggers);
    TYPE_MAPPING.world = lore.filter(l => l.type === 'world').flatMap(l => l.triggers);
    TYPE_MAPPING.other = lore.filter(l => l.type === 'other').flatMap(l => l.triggers);
}

const LORE_UPDATE_RESPONSE_FIELDS: StructuredFieldDefinition[] = [
    {
        key: 'planning',
        label: 'PLANNING',
        description: 'Brief explanation of what changes were made and what was retained from the original.',
    },
    {
        key: 'content',
        label: 'CONTENT',
        description: 'Revised lore content that preserves still-true original information and integrates new updates.',
    },
];

const LORE_GENERATION_RESPONSE_FIELDS: StructuredFieldDefinition[] = [
    { key: 'content', label: 'CONTENT', description: 'The newly written lore entry text.' },
];

export const MAX_ENTRIES = 30; // Maximum number of lore entries to add to context; if there are more, we'll prioritize based on priority and probability.

// Unused as-yet.
export type LoreTrigger = {
    id: string;
    // 'keyword' is a trigger that is a specific word or phrase
    // 'variable' is a trigger that can be replaced with a variable value (e.g., a character name).
    type: 'keyword' | 'variable';
    value: string;
};

export type Lore = {
    id: string;
    type: LoreType;
    title: string;
    content: string;
    triggers: string[];
    enabled: boolean;
    constant: boolean;
    updatable: boolean; // Whether this entry can be generatively updated.
    scanDepth: number; // default to 10
    insertionOrder: number;
    priority: number;
    probability: number; // 1 to 100
    conditionCollections: ConditionCollection[]; // Any collection may pass; all conditions within a collection must pass.
    // When set, the entry is processed once per active entity of this content type: availability conditions
    // evaluate with that entity bound as the Variable, and {{content}}/{{content:property}} macros in the
    // title and content resolve against it (like card labels).
    perContentType?: ContentType;
}

// The content type a per-content entry expands over, when one is validly set.
export const getLorePerContentType = (entry: Lore): ContentType | undefined =>
    entry.perContentType && CONTENT_TYPES.includes(entry.perContentType) ? entry.perContentType : undefined;

const resolveLoreProbability = (entry: Lore): number => {
    const value = Number(entry.probability);
    if (!Number.isFinite(value)) {
        return 100;
    }

    return Math.max(0, Math.min(100, value));
};

export const isLoreProbabilityActive = (entry: Lore): boolean => {
    return Math.random() * 100 <= resolveLoreProbability(entry);
};

export const selectConstantLoreEntries = (lorebook: Lore[] = [], context: ConditionContext = {}): Lore[] => {
    return lorebook
        .filter((entry) => entry?.enabled && entry?.constant)
        // Per-content entries defer condition evaluation to buildLoreEntryBlocks, where each entity binds the Variable.
        .filter((entry) => getLorePerContentType(entry)
            ? true
            : !hasVariableContentTarget(entry.conditionCollections) && evaluateConditionCollections(entry.conditionCollections, context))
        .filter((entry) => isLoreProbabilityActive(entry));
};

// Duck-typed so this module doesn't need to import the Actor class.
export type LoreTextActor = { name: string; displayName?: string; statMap?: { [statId: string]: StatValue } };

// Reserved user/char/global tags take precedence over {{Function name}}.
const LORE_TAG_PATTERN = /\{\{\s*(user|char|global)\s*(?::\s*([^}]*?)\s*)?\}\}|\{\{\s*([^{}]*?)\s*\}\}/gi;

// How many times tags emitted by resolved function text (e.g. a function returning {{icon: star}})
// are re-resolved before being left as-is; bounds mutually recursive functions.
const MAX_LORE_TAG_DEPTH = 4;

// Sentinel characters wrapping a resolved {{icon: ...}} name; Unicode Private Use Area codepoints that
// cannot collide with authored text. UI render sites request { icons: 'token' } and split the output on
// LORE_ICON_TOKEN_PATTERN to draw inline icons; every other consumer (prompts, tooltips, aria labels)
// uses the default 'strip' mode, which omits icons from the text entirely. An optional resolved color
// follows the name inside the token behind LORE_ICON_TOKEN_COLOR_SEPARATOR.
export const LORE_ICON_TOKEN_START = '\uE000';
export const LORE_ICON_TOKEN_END = '\uE001';
export const LORE_ICON_TOKEN_COLOR_SEPARATOR = '\uE002';
export const LORE_ICON_TOKEN_PATTERN = /\uE000([^\uE000\uE001]*)\uE001/g;

export type LoreIconMode = 'token' | 'strip';
export type LoreTextOptions = { icons?: LoreIconMode };

export const stripLoreIcons = (text: string): string => text.replace(LORE_ICON_TOKEN_PATTERN, '');

// Splits an icon tag's source at the first top-level comma (outside quotes and parentheses) into the
// icon name source and its optional color source.
const splitIconSource = (source: string): [string, string?] => {
    let quote = '';
    let depth = 0;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (quote) {
            if (char === '\\') i++;
            else if (char === quote) quote = '';
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === '(') {
            depth++;
        } else if (char === ')') {
            depth--;
        } else if (char === ',' && depth === 0) {
            return [source.slice(0, i).trim(), source.slice(i + 1).trim()];
        }
    }
    return [source.trim()];
};

const findStatByKey = (stats: Stat[] | undefined, key: string): Stat | undefined => {
    const lowerKey = key.toLowerCase();
    return (stats || []).find((stat) => stat.id === key || (stat.name || '').trim().toLowerCase() === lowerKey);
};

type LoreTextContent = { fields: Record<string, string>; stats: Stat[]; statMap?: Record<string, StatValue> };
type LoreTextValue = { value: StatValue; text: string };

// Find operators outside quoted strings and function arguments, without mistaking a tag prefix for the separator.
const parseLoreTernary = (source: string): [string, string, string] | undefined => {
    let quote = '';
    let depth = 0;
    let question = -1;
    let colon = -1;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (quote) {
            if (char === '\\') i++;
            else if (char === quote) quote = '';
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === '(') {
            depth++;
        } else if (char === ')') {
            if (--depth < 0) return undefined;
        } else if (depth === 0 && char === '?') {
            if (question !== -1) return undefined;
            question = i;
        } else if (depth === 0 && char === ':' && question !== -1 && colon === -1) {
            const branchPrefix = source.slice(question + 1, i).trim();
            const isPrefix = /^(content|global|icon)$/i.test(branchPrefix)
                || (/^(user|char)$/i.test(branchPrefix) && !(/\s/.test(source[i - 1]) && /\s/.test(source[i + 1] || '')));
            if (!isPrefix) colon = i;
        }
    }
    if (quote || depth || question < 0 || colon < 0) return undefined;
    const parts = [source.slice(0, question).trim(), source.slice(question + 1, colon).trim(), source.slice(colon + 1).trim()];
    return parts.every(Boolean) ? [parts[0], parts[1], parts[2]] : undefined;
};

const parseLoreLiteral = (source: string): StatValue | undefined => {
    const quote = source[0];
    if (quote === '"' || quote === "'") {
        let value = '';
        for (let i = 1; i < source.length; i++) {
            if (source[i] === quote) return i === source.length - 1 ? value : undefined;
            if (source[i] === '\\') {
                if (++i >= source.length) return undefined;
            }
            value += source[i];
        }
        return undefined;
    }
    if (/^(true|false)$/i.test(source)) return source.toLowerCase() === 'true';
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(source)) return Number(source);
    return undefined;
};

// Resolves template tags in lore and control text for LLM/display use, including {{Name("text", 2, true)}}.
// Bare names prefer functions, then global stats; calls use positional arguments and parameter defaults.
// Call arguments may also be tags (e.g. {{Name(content:id)}} or {{Name(char:Stat Name)}}), resolved like
// any tag expression before the call.
// Tags in text returned by function calls (e.g. a function returning "{{icon: star, #gold}}") are
// resolved recursively, up to MAX_LORE_TAG_DEPTH.
// Unresolvable tags (unknown stat/function, no target actor, void functions) are left untouched.
// {{icon: source}} or {{icon: source, color}} resolves each part like any tag value (falling back to the
// raw text as a literal icon name or CSS/hex color) and, per options.icons, emits a sentinel icon token
// for UI renderers or nothing (the default).
// Don't use on text written back to the source.
export function processLoreText(text: string | undefined, stage: Stage, targetActor?: LoreTextActor, variables?: FunctionVariableBindings, content?: LoreTextContent, options?: LoreTextOptions): string {
    const icons: LoreIconMode = options?.icons ?? 'strip';
    const save = stage.getSave();
    const configuration = stage.getConfiguration(save);
    const player = stage.getPlayerActor();
    const lookup = { actors: save.actors, items: save.inventory, locations: save.atlas };

    const formatValue = (type: StatType, value: StatValue): string => {
        if (type === 'boolean') {
            return value === true ? 'yes' : 'no';
        }
        if (isReferenceStatType(type)) {
            return formatReferenceStatText({ type }, value, lookup, (kind) => `unknown ${kind || 'content'}`);
        }
        return Array.isArray(value) ? value.join(', ') : String(value ?? '');
    };

    const resolveStat = (stat: Stat, rawValue: unknown): LoreTextValue => {
        const value = stage.readStatValue(rawValue, stat, save);
        return { value, text: formatStatOptionValueText(stat, value) ?? formatValue(stat.type, value) };
    };

    // Re-resolves tags that a function's returned text may contain, until the depth limit is reached.
    const resolveNestedTags = (resolvedText: string, depth: number): string =>
        depth >= MAX_LORE_TAG_DEPTH ? resolvedText : resolveTagsInText(resolvedText, depth + 1);

    const resolveTag = (source: string, depth: number): LoreTextValue | undefined => {
        const reserved = /^(user|char|global)\s*(?::\s*(.*?)\s*)?$/i.exec(source);
        const contentTag = /^content\s*(?::\s*(.*?))?\s*$/i.exec(source);
        const iconTag = /^icon\s*:\s*(\S[\s\S]*)$/i.exec(source);
        if (iconTag) {
            const [nameSource, colorSource] = splitIconSource(iconTag[1].trim());
            const resolved = resolveExpression(nameSource, depth);
            const name = String(resolved ? resolved.text : nameSource).trim();
            if (!name || icons !== 'token') {
                return { value: name, text: '' };
            }
            const resolvedColor = colorSource ? resolveExpression(colorSource, depth) : undefined;
            const color = colorSource ? String(resolvedColor ? resolvedColor.text : colorSource).trim() : '';
            return { value: name, text: `${LORE_ICON_TOKEN_START}${name}${color ? LORE_ICON_TOKEN_COLOR_SEPARATOR + color : ''}${LORE_ICON_TOKEN_END}` };
        }
        if (contentTag && content) {
            // A bare {{content}} stands in for the bound content's name.
            const key = contentTag[1] ?? 'name';
            const field = content.fields[key.toLowerCase()];
            if (field !== undefined) return { value: field, text: field };
            const stat = findStatByKey(content.stats, key);
            if (stat) return resolveStat(stat, content.statMap?.[stat.id]);
        }
        if (!reserved) {
            const call = parseFunctionCallText(source, { tagArguments: true });
            const name = (call?.name || source).trim().toLowerCase();
            const fn = (configuration.functions || []).find(candidate => candidate.name.trim().toLowerCase() === name);
            if (fn) {
                // Tag arguments (e.g. content:id or char:Stat Name) resolve like any tag; an unresolvable
                // argument leaves the whole tag untouched.
                const args: unknown[] = [];
                for (const argument of call?.args || []) {
                    if (!isFunctionCallTagArgument(argument)) {
                        args.push(argument);
                        continue;
                    }
                    const resolved = resolveExpression(argument.tag, depth);
                    if (!resolved) {
                        return undefined;
                    }
                    args.push(resolved.value);
                }
                const reference = functionReference(fn.id, positionalFunctionArguments(fn, call ? args : undefined));
                if (fn.returnType === 'textList') {
                    const value = stage.resolveTextList(reference, save, variables);
                    return { value, text: resolveNestedTags(value.join(', '), depth) };
                }
                if (!isStatReturnType(fn.returnType)) {
                    return undefined;
                }
                const value = stage.resolveValue(reference, fn.returnType, save, [], variables);
                const valueText = formatValue(fn.returnType, value);
                return { value, text: fn.returnType === 'text' ? resolveNestedTags(valueText, depth) : valueText };
            }
            if (call) {
                return undefined;
            }
            const stat = findStatByKey(configuration.globalStats, source);
            return stat ? resolveStat(stat, save.globalStatValues?.[stat.id]) : undefined;
        }
        const tagName = reserved[1].toLowerCase();
        const statKey = reserved[2];
        if (tagName === 'global') {
            const stat = statKey ? findStatByKey(configuration.globalStats, statKey) : undefined;
            return stat ? resolveStat(stat, save.globalStatValues?.[stat.id]) : undefined;
        }

        const actor: LoreTextActor | undefined = tagName === 'user' ? player : targetActor;
        if (!statKey) {
            if (tagName === 'user') {
                const value = player?.name || 'the player';
                return { value, text: value };
            }
            const value = actor && (actor.displayName || actor.name);
            return value === undefined ? undefined : { value, text: value };
        }

        const stat = findStatByKey(configuration.actorStats, statKey);
        return actor && stat ? resolveStat(stat, actor.statMap?.[stat.id]) : undefined;
    };

    const resolveExpression = (source: string, depth: number): LoreTextValue | undefined => {
        const literal = parseLoreLiteral(source);
        return literal === undefined ? resolveTag(source, depth) : { value: literal, text: String(literal) };
    };

    const resolveTagsInText = (input: string, depth: number): string => input.replace(LORE_TAG_PATTERN, (match) => {
        const source = match.slice(2, -2).trim();
        const ternary = parseLoreTernary(source);
        if (ternary) {
            const condition = resolveExpression(ternary[0], depth);
            if (!condition) return match;
            return resolveExpression(condition.value ? ternary[1] : ternary[2], depth)?.text ?? match;
        }
        return resolveTag(source, depth)?.text ?? match;
    });

    return resolveTagsInText(String(text || ''), 0);
}

export type LoreContextBlock = { title: string; content: string };

// Resolves the prompt blocks an entry contributes. A per-content entry expands into one block per active
// entity of its content type whose availability conditions pass with that entity bound as the Variable;
// {{content}}/{{content:property}} macros in its title and content resolve against the entity, like card
// labels. Other entries yield a single block of their processed content.
export const buildLoreEntryBlocks = (entry: Lore, stage: Stage, context: ConditionContext = {}): LoreContextBlock[] => {
    const contentType = getLorePerContentType(entry);
    if (!contentType) {
        return [{ title: entry.title, content: processLoreText(entry.content, stage) }];
    }
    const currentKey = contentType === 'actor' ? 'currentActor' : contentType === 'location' ? 'currentLocation' : 'currentItem';
    // A title without content macros gets the entity name appended so expanded blocks stay distinct.
    const titleHasContentMacro = /\{\{\s*content\b/i.test(entry.title || '');
    return getContextContentEntities(context, contentType)
        .filter((entity) => !!entity.id)
        .filter((entity) => {
            try {
                return evaluateConditionCollections(entry.conditionCollections, {
                    ...context,
                    [currentKey]: entity,
                    resolveValue: (value, type, variables) => stage.resolveValue(value, type, stage.getSave(), [], { [contentType]: entity.id, ...variables }),
                });
            } catch (error) {
                console.error(`Per-${contentType} lore entry "${entry.title}" conditions could not be resolved: ${error instanceof Error ? error.message : String(error)}`);
                return false;
            }
        })
        .map((entity) => {
            const entityName = String((entity as { displayName?: string }).displayName || entity.name || '');
            const resolvedTitle = stage.resolveCardText(entry.title || '', contentType, entity.id!);
            return {
                title: titleHasContentMacro ? resolvedTitle : [resolvedTitle, entityName].filter(Boolean).join(' - '),
                content: stage.resolveCardText(entry.content || '', contentType, entity.id!),
            };
        });
};

export const formatLoreEntriesAsContext = (entries: Lore[], stage: Stage, context: ConditionContext = {}): string => {
    const builder = buildPrompt();
    entries.forEach((entry) => {
        buildLoreEntryBlocks(entry, stage, context).forEach((block) => {
            const title = (block.title || '').trim() || 'Lore';
            const content = block.content.trim();
            if (content) {
                builder.addBlock(title, content);
            }
        });
    });
    return builder.formatBlocks();
};

export function createLoreEntry(params: Partial<Omit<Lore, 'id'>>): Lore {
    return {
        type: "other",
        title: "",
        content: "",
        triggers: [],
        enabled: true,
        updatable: true,
        constant: false,
        scanDepth: 10,
        insertionOrder: 0,
        priority: 0,
        probability: 100,
        ...params,
        conditionCollections: (params.conditionCollections || []).map((collection) => [...collection]),
        id: generateUuid()
    };
}

export async function fetchLorebook() {
    const lorebookQuery = 'https://inference.chub.ai/api/lorebooks/miyo_rin/memoria-world-lore-5ddc2d6a3c0e?full=true';

    const response = await fetch(lorebookQuery);
    const item = await response.json();

    // Convert the fetched data into an array of Lore objects:
    const loreEntries: Lore[] = item.node.definition.embedded_lorebook.entries.map((entry: any, index: number) => {
        // Determine the type based on the title and the TYPE_MAPPING:
        let type: LoreType = "other"; // default to "other"
        for (const [key, names] of Object.entries(TYPE_MAPPING)) {
            if (names.includes(entry.name)) {
                type = key as LoreType;
                break;
            }
        }

        return createLoreEntry({
            type,
            title: entry.name,
            content: entry.content,
            triggers: entry.keys,
            enabled: entry.enabled,
            constant: entry.constant,
            insertionOrder: entry.insertion_order,
            priority: entry.priority,
            probability: entry.probability
        });
    });


    console.log('Fetched and parsed lorebook:');
    console.log(loreEntries);
    return loreEntries;

}

export async function generateLoreEntryContent(loreEntry: Lore, stage: Stage): Promise<string> {
    const response = await stage.generateText(buildPrompt()
        .addBlock('Instructions',
            'Write a new lorebook entry for the given title and category. Use the existing content, if provided, ' +
            'as source material or guidance for what to cover, expanding brief notes into a complete entry. ' +
            'Preserve relevant details and any template placeholders. Return the entry text in the requested format.')
        .addBlock('Lore Title', loreEntry.title)
        .addBlock('Lore Category', loreEntry.type)
        .addBlock('Existing Content or Guidance', loreEntry.content)
        .addBlock('Response Format', buildStructuredResponseFormat(LORE_GENERATION_RESPONSE_FIELDS))
        .format(), 10, 2000, LORE_GENERATION_RESPONSE_FIELDS, { includeHistory: false, resolveUser: false });
    const content = parseStructuredResponse(response, LORE_GENERATION_RESPONSE_FIELDS).content?.trim();
    if (!content) {
        throw new Error('Lore generation returned empty content.');
    }
    return content;
}

export async function updateLoreEntry(loreEntry: Lore, stage: Stage, additionalGuidance?: string): Promise<Lore> {
// Make a call with context and the current lore entry, asking for revisions based on context.
    const loreUpdatePromise = stage.generateText(buildPrompt()
        .addBlock('Instructions', `Based on the current context and recent events, output an updated or revised version of the content below, taking care to maintain all information from the original that remains true. If there are no significant changes, simply return the original content verbatim.`)
        .addBlock('Target Lore Title', loreEntry.title)
        .addBlock('Content for Revision', loreEntry.content)
        .addBlock('Response Format', buildStructuredResponseFormat(LORE_UPDATE_RESPONSE_FIELDS))
        .addBlock('Example Response',
            buildStructuredExampleResponse(LORE_UPDATE_RESPONSE_FIELDS, {
                planning: '<explanation of changes made and existing content to retain.>',
                content: '<revised content, including relevant updates and persisting other accurate details from the original.>',
            }))
        .addBlock('Additional Context', generateContext(undefined, stage, 3))
        .addBlock('Additional Guidance', additionalGuidance || '')
        .format(),
        10,
        2000,
        LORE_UPDATE_RESPONSE_FIELDS,
    ).then(response => {
        if (response) {
            const parsedResponse = parseStructuredResponse(response, LORE_UPDATE_RESPONSE_FIELDS);
            loreEntry.content = parsedResponse.content || loreEntry.content;
            stage.saveGame();
        }
    }).catch(error => {
        console.error(`Error updating lore entry ${loreEntry.title}`, error);
    }).finally(() => delete stage.generationPromises[`loreUpdate-${loreEntry.id}`]);
    stage.generationPromises[`loreUpdate-${loreEntry.id}`] = loreUpdatePromise;
    return loreUpdatePromise.then(() => loreEntry);
}