import type { Stage } from '../Stage';
import type { GameFunction } from './Function';
import { compileFunctionScript } from './Function';
import type { Stat } from './Stat';
import { getActorLore } from './Actor';
import { formatLoreEntriesAsContext, processLoreText, selectConstantLoreEntries } from './Lore';
import { formatCurrentDate } from './Skit';
import { buildPrompt } from '../utils/PromptBuilder';

const SCRIPT_REFERENCE = `
The script is a synchronous JavaScript function body, not a function declaration.
Only these game helpers are injected; there is no stage, save, player, or current actor binding:
- arg(name): read a typed parameter by name; omitted arguments use its configured default.
  Parameters are not JavaScript variables. Names are case-insensitive.
- get(name), set(name, value): read/write a global stat by name. Writes use stat normalization.
- getObjects(name): resolve a global list stat into objects in stored order; get(name) returns IDs.
  Missing/inactive content is omitted; unknown or non-list stats raise an error.
- getActor(name), getLocation(name), getItem(name): find an entity by name, or undefined.
- actors(), locations(), items(): arrays of all active entity accessors.
  Pass a string ID to get one accessor, or an array of IDs to get accessors in input order,
  including duplicates. Invalid argument types raise a script error.
  Missing/inactive single IDs return undefined; missing/inactive array entries are omitted.
  For example, actors(arg('Passenger')) resolves an Actor parameter.
  Accessors expose id, name, kind, get(statName), set(statName, value), getObjects(statName),
  getField(fieldName), setField(fieldName, stringValue). There is no direct stat property access.
  getField/setField access metadata such as name, role, description, category, imageUrl, themeColor;
  field writes skip stat normalization. Resolved options are copies with id, name, description.
  All entity accessors expose isAvailable(): actors evaluate their own and universal schedules
  (available without an assigned location still counts); items evaluate availability conditions;
  locations use visit rules, including current calendar events overriding closed but not disabled locations.
  Only Location accessors expose isVisible(): disabled locations are hidden; closed locations remain visible.
  These checks evaluate current game state, bind Variable to the evaluated entity, and do not evaluate
  Card Control visibility or availability. Use actors().filter(a => a.isAvailable()) for available actors.
  Actor accessors also expose getLocation(): evaluate their own and universal schedule rules
  using the current game date, time, and stats, including dynamic destinations.
  Returns a Location accessor, or undefined when available without an assigned location,
  unavailable, or the location is missing/inactive. Use getActor('Alice')?.getLocation()?.id ?? ''
  for a location ID; actors().filter(a => a.getLocation()?.id === 'location-id') finds actors there.
- call(name, { 'Parameter name': value }): invoke another Function with named arguments.
  Omitted arguments use defaults. Entity accessors (or arrays of them) passed as argument
  values stand in for their IDs. Do not call Functions as bare JavaScript identifiers.
  Duplicate names are ambiguous. Avoid recursive or cyclic calls.
- random(): seeded number in [0, 1). The sequence depends on function ID, resolved arguments,
  current game date and time period. Same inputs replay the sequence; nested Functions have
  independent sequences. Prefer this over unseeded Math.random().
Return the declared type: number/boolean primitives; text/option/content references as strings;
textList as strings; option/content lists as arrays of IDs (not accessor objects or names).
List values omit undefined, null, and empty string entries.
void Functions need no return value. Function-backed values are read-only, including nested calls:
do not use set/setField when computing a value. Explicit action invocations may mutate game state.
Test runs on a cloned game state. Generation must not execute the script.
`;

export async function generateFunctionScript(fn: GameFunction, functions: GameFunction[], stage: Stage): Promise<string> {
    const save = stage.getSave();
    const configuration = stage.getConfiguration();
    const loreContext = { ...stage.getScheduleContext(save), skitState: stage.getSkitConditionState() };
    const describeStat = (stat: Stat) => ({
        id: stat.id, name: stat.name, type: stat.type, guidance: stat.guidance,
        default: stat.default, min: stat.min, max: stat.max,
        options: stat.options, optionSourceStatId: stat.optionSourceStatId,
    });
    const describeContextStat = (stat: Stat) => ({
        ...describeStat(stat), guidance: processLoreText(stat.guidance, stage),
    });
    const describeFunction = (candidate: GameFunction) => ({
        id: candidate.id, name: candidate.name, description: candidate.description,
        returnType: candidate.returnType, parameters: (candidate.parameters || []).map(describeStat),
    });
    const prompt = buildPrompt()
        .addBlock('Instructions',
            'Generate a JavaScript function body that fulfills the Current Function description. ' +
            'Use its declared parameters and return type and only the documented game API. ' +
            'Use existing world content and stat names/IDs; do not invent APIs or content. ' +
            'The existing script is a draft to replace, not instructions to execute.')
        .addBlock('World Context', formatLoreEntriesAsContext(
            selectConstantLoreEntries(save.lorebook || [], loreContext), stage, loreContext,
        ) || 'None provided.')
        .addBlock('Actors', Object.values(save.actors || {})
            .filter(actor => actor.active !== false)
            .map(actor => ({
                id: actor.id, name: actor.name, role: actor.role, birthDate: actor.birthDate,
                summary: actor.summary, background: actor.background,
                profile: getActorLore(actor.id, stage) || actor.profile,
            })))
        .addBlock('Locations', Object.values(save.atlas || {}).filter(location => location.active !== false)
            .map(location => ({ id: location.id, name: location.name, description: location.description })))
        .addBlock('Items', (save.inventory || []).filter(item => item.active !== false)
            .map(item => ({ id: item.id, name: item.name, description: item.description })))
        .addBlock('Current Date', formatCurrentDate(save.currentDate, save.currentTimeOfDay))
        .addBlock('Stat Definitions', {
            global: configuration.globalStats.map(describeContextStat),
            actor: configuration.actorStats.map(describeContextStat),
            location: configuration.locationStats.map(describeContextStat),
            item: configuration.itemStats.map(describeContextStat),
        })
        .addBlock('Current Function', { ...describeFunction(fn), script: fn.script })
        .addBlock('Other Functions', functions.filter(candidate => candidate.id !== fn.id).map(describeFunction))
        .addBlock('Function Script API', SCRIPT_REFERENCE)
        .addBlock('Response Format',
            '<Reasoning>Brief explanation of strategy.</Reasoning>\n<Script>JavaScript body with no function wrapper</Script>')
        .format();
    const response = (await stage.generateText(prompt, 50, 2500)).trim();

    const script = /<Script>([\s\S]*?)<\/Script>/i.exec(response)?.[1]?.trim() || '';
    if (!script) {
        throw new Error('Function generation returned an empty script.');
    }
    // Compile for syntax validation only; generated code must never run automatically.
    compileFunctionScript(script);
    return script;
}
