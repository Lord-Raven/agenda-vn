import { FC, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { SaveType, Stage } from '../Stage';
import { findStatOptionByValue, Stat, StatValue, applyUserPlaceholder, isNumericDisplayType, isOptionListStatType, isReferenceDisplayType, isReferenceListDisplayType, normalizeStatValue, resolveAvailableStatOptions, StatType } from '../content/Stat';
import { Control, settingsEditorsByStatId } from '../content/Control';
import { DEFAULT_UI_SETTINGS } from '../content/Style';
import { GlassPanel, Title, Button, ColorPickerInput, TextArea, TextInput } from '../components/UiComponents';
import { Close, ExpandMore, Forum, Vibration, VoiceChat } from '@mui/icons-material';
import { useTooltip } from '../components/TooltipContext';
import { ScreenType } from './BaseScreen';
import { StatValueInput } from '../components/StatValueInput';
import { isValueReference, valuePickerOptions } from '../content/Function';
import { processLoreText } from '../content/Lore';
import { renderLoreIcons } from '../components/LoreIconText';
import { ControlRenderer } from '../components/ControlRenderer';
import { ListCardDetail } from '../components/ContentCardControl';
import { resolveIcon } from '../components/StatRating';
import { PickerAllowedOptionsContext } from '../components/SearchableOptionPicker';

export const DEFAULT_PLAYER_THEME_COLOR = '#66bbee';
export const DEFAULT_TYPE_OUT_SPEED = 10;

const isValidHexColor = (value: string): boolean => /^#[0-9a-f]{6}$/i.test(value.trim());
const MIN_TYPE_OUT_SPEED = 0;
const MAX_TYPE_OUT_SPEED = 50;

const clampTypeOutSpeed = (value: number) => {
    if (Number.isNaN(value)) {
        return DEFAULT_TYPE_OUT_SPEED;
    }
    return Math.min(MAX_TYPE_OUT_SPEED, Math.max(MIN_TYPE_OUT_SPEED, value));
};

const resolvePlayerThemeColor = (value: string): string => (
    isValidHexColor(value) ? value : DEFAULT_PLAYER_THEME_COLOR
);

interface SettingsScreenProps {
    stage: () => Stage;
    onCancel: () => void;
    onConfirm: () => void;
    isNewGame?: boolean;
    setScreenType: (type: ScreenType) => void;
}

interface SettingsData {
    playerName: string;
    playerDescription: string;
    playerColor: string;
    playerFontFamily: string;
    birthDate: string;
    enableImpersonation: boolean;
    enableFontEffects: boolean;
    enableTextToSpeech: boolean;
    enableHaptics: boolean;
    typeOutSpeed: number;
    betaMode: boolean;
    language: string;
}

const normalizeGlobalStatValue = (value: unknown, stat: Stat): StatValue => normalizeStatValue(value, stat);

const buildGlobalStatValues = (
    stats: Stat[],
    preferredValues: { [key: string]: StatValue },
): { [key: string]: StatValue } => {
    const nextValues: { [key: string]: StatValue } = {};

    stats.forEach((stat) => {
        if (!stat.id || !(stat.name || '').trim()) {
            return;
        }

        nextValues[stat.id] = normalizeGlobalStatValue(preferredValues[stat.id], stat);
    });

    return nextValues;
};

export const SettingsScreen: FC<SettingsScreenProps> = ({ stage, onCancel, onConfirm, isNewGame = false, setScreenType }) => {
    const { setTooltip, clearTooltip } = useTooltip();
    const stageInstance = stage();
    const configuration = isNewGame ? stageInstance.getPublishedConfiguration() : stageInstance.getConfiguration(stageInstance.getSave());
    const isCalendarMode = configuration.dateMode !== 'turnBased';

    // Common languages for autocomplete
    const commonLanguages = [
        'English', 'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Russian', 'Japanese',
        'Korean', 'Chinese (Simplified)', 'Chinese (Traditional)', 'Arabic', 'Hindi', 'Bengali',
        'Urdu', 'Indonesian', 'Turkish', 'Vietnamese', 'Thai', 'Polish', 'Dutch', 'Swedish',
        'Norwegian', 'Danish', 'Finnish', 'Greek', 'Hebrew', 'Czech', 'Hungarian', 'Romanian',
        'Ukrainian', 'Catalan', 'Serbian', 'Croatian', 'Bulgarian', 'Slovak', 'Lithuanian',
        'Latvian', 'Estonian', 'Slovenian', 'Malay', 'Tagalog', 'Swahili', 'Afrikaans', 'Catalan'
    ];

    // Load existing settings or use defaults
    const [settings, setSettings] = useState<SettingsData>({
        playerName: stageInstance.getPlayerActor()?.name || stageInstance.primaryUser?.name || 'Player',
        playerDescription: stageInstance.getPlayerActor()?.profile || stageInstance.primaryUser?.chatProfile || 'An enigmatic individual.',
        playerColor: resolvePlayerThemeColor(stageInstance.getPlayerActor()?.themeColor || ''),
        playerFontFamily: stageInstance.getPlayerActor()?.themeFontFamily || configuration.uiSettings?.primaryFontFamily || DEFAULT_UI_SETTINGS.primaryFontFamily,
        birthDate: stageInstance.getPlayerActor()?.birthDate || '',
        enableImpersonation: (stageInstance.getSave()?.enableImpersonation ?? true),
        enableFontEffects: (stageInstance.getSave()?.enableFontEffects ?? true),
        enableTextToSpeech: (stageInstance.getSave()?.enableTextToSpeech ?? true),
        enableHaptics: (stageInstance.getSave()?.enableHaptics ?? true),
        typeOutSpeed: clampTypeOutSpeed(stageInstance.getSave()?.typeOutSpeed ?? 10),
        betaMode: (stageInstance.getSave()?.betaMode ?? false),
        language: stageInstance.getSave()?.language || 'English',
    });

    const [globalStats] = useState<Stat[]>(() => configuration.globalStats || []);
    // Stat Editors inside Settings collections stage their edits locally; they are applied on save.
    const settingsStats = [...settingsEditorsByStatId(configuration.controls || []).values()]
        .map((control) => globalStats.find((stat) => stat.id === control.statId))
        .filter((stat): stat is Stat => !!stat);
    const [globalStatValues, setGlobalStatValues] = useState<{ [key: string]: StatValue }>(() => {
        const preferredValues = isNewGame ? {} : stageInstance.getSave()?.globalStatValues || {};
        return buildGlobalStatValues(settingsStats, preferredValues);
    });
    const settingsStage = useMemo(() => {
        if (!isNewGame) return stageInstance;
        // Preview published functions and content without changing the active playthrough's rules or values.
        const preview: Stage = Object.create(stageInstance);
        const currentSave = stageInstance.getSave();
        const previewSave: SaveType = {
            ...currentSave,
            configuration,
            actors: { ...Object.fromEntries(configuration.actors.map(actor => [actor.id, actor])),
                [currentSave.playerId]: currentSave.actors[currentSave.playerId] },
            atlas: Object.fromEntries(configuration.locations.map(location => [location.id, location])),
            inventory: configuration.items,
            globalStatValues: { ...globalStatValues },
        };
        preview.getConfiguration = () => configuration;
        preview.getSave = () => previewSave;
        return preview;
    }, [isNewGame, stageInstance, configuration, globalStatValues]);

    // Available Settings collections with their available member controls. Action controls are omitted
    // during new game setup, where no playthrough exists yet for their actions to update.
    const [, setControlRevision] = useState(0);
    const settingsSections = settingsStage.getVisibleControls('settings')
        .map((collection) => ({
            collection,
            members: settingsStage.getSettingsCollectionControls(collection).filter((member) => {
                if (isNewGame && (member.type === 'button' || member.type === 'dragDropDisplay')) {
                    return false;
                }
                return (member.type !== 'statEditor' && member.type !== 'statDisplay')
                    || globalStats.some((stat) => stat.id === member.statId && (stat.name || '').trim());
            }),
        }))
        .filter(({ members }) => members.length > 0);

    const [languageSuggestions, setLanguageSuggestions] = useState<string[]>([]);
    const [showLanguageSuggestions, setShowLanguageSuggestions] = useState(false);
    const [isGenerationSettingsCollapsed, setIsGenerationSettingsCollapsed] = useState(true);
    const resolvedPlayerThemeColor = resolvePlayerThemeColor(settings.playerColor);
    const resolveText = (rawText?: string) => applyUserPlaceholder(rawText, settings.playerName.trim());

    const birthDateLabel = useMemo(() => {
        const birthDate = settings.birthDate.trim();
        if (!birthDate) {
            return 'Birth Date';
        }

        const birth = new Date(`${birthDate}T00:00:00Z`);
        const currentDate = ((isNewGame ? configuration.startingDate : stageInstance.getSave()?.currentDate)
            || configuration.startingDate || new Date().toISOString().slice(0, 10)).trim();
        const current = new Date(`${currentDate}T00:00:00Z`);

        if (Number.isNaN(birth.getTime()) || Number.isNaN(current.getTime())) {
            return 'Birth Date';
        }

        let age = current.getUTCFullYear() - birth.getUTCFullYear();
        const monthDelta = current.getUTCMonth() - birth.getUTCMonth();
        const dayDelta = current.getUTCDate() - birth.getUTCDate();

        if (monthDelta < 0 || (monthDelta === 0 && dayDelta < 0)) {
            age -= 1;
        }

        return age >= 0 ? `Birth Date (${age} years old)` : 'Birth Date';
    }, [settings.birthDate, stageInstance, configuration.startingDate, isNewGame]);

    const handleSave = async () => {
        console.log('Saving settings:', settings);
        const playerThemeColor = resolvePlayerThemeColor(settings.playerColor);
        const resolvedGlobalStatValues = buildGlobalStatValues(
            settingsStats,
            globalStatValues,
        );
        console.log("Resolved Global Stat Values:");
        console.log(resolvedGlobalStatValues);
        
        if (isNewGame) {
            console.log('Starting new game with settings');
            setScreenType(ScreenType.LOADING);
            await stageInstance.startNewGame({
                name: settings.playerName,
                themeColor: playerThemeColor,
                themeFontFamily: settings.playerFontFamily,
                data: {
                    enableImpersonation: settings.enableImpersonation,
                    enableFontEffects: settings.enableFontEffects,
                    enableTextToSpeech: settings.enableTextToSpeech,
                    enableHaptics: settings.enableHaptics,
                    typeOutSpeed: clampTypeOutSpeed(settings.typeOutSpeed),
                    betaMode: settings.betaMode,
                    language: settings.language,
                    globalStatValues: resolvedGlobalStatValues,
                },
                personality: settings.playerDescription,
                birthDate: settings.birthDate,
            });
        } else {
            console.log('Updating settings');
            const saveData = stageInstance.getSave();

            saveData.enableImpersonation = settings.enableImpersonation;
            saveData.enableFontEffects = settings.enableFontEffects;
            saveData.enableTextToSpeech = settings.enableTextToSpeech;
            saveData.enableHaptics = settings.enableHaptics;
            saveData.typeOutSpeed = clampTypeOutSpeed(settings.typeOutSpeed);
            saveData.betaMode = settings.betaMode;
            saveData.language = settings.language;
            saveData.globalStatValues = {
                ...(saveData.globalStatValues || {}),
                ...resolvedGlobalStatValues,
            };

            const player = stageInstance.getPlayerActor();
            player.name = settings.playerName;
            player.profile = settings.playerDescription;
            player.themeColor = playerThemeColor;
            player.themeFontFamily = settings.playerFontFamily;
            player.birthDate = settings.birthDate;
        }

        stageInstance.saveGame();
        onConfirm();
    };

    const handleInputChange = (field: keyof SettingsData, value: string) => {
        setSettings(prev => ({
            ...prev,
            [field]: value
        }));
    };

    const handlePlayerColorChange = (value: string) => {
        setSettings(prev => ({
            ...prev,
            playerColor: value,
        }));
    };

    const handleLanguageChange = (value: string) => {
        setSettings(prev => ({ ...prev, language: value }));
        
        // Filter and update suggestions
        if (value.trim()) {
            const filtered = commonLanguages.filter(lang => 
                lang.toLowerCase().includes(value.toLowerCase())
            ).slice(0, 8); // Limit to 8 suggestions
            setLanguageSuggestions(filtered);
            setShowLanguageSuggestions(filtered.length > 0);
        } else {
            setLanguageSuggestions([]);
            setShowLanguageSuggestions(false);
        }
    };

    const selectLanguage = (language: string) => {
        setSettings(prev => ({ ...prev, language }));
        setShowLanguageSuggestions(false);
    };

    const handleGlobalStatValueChange = (stat: Stat, nextValue: StatValue) => {
        if (!stat.id || !(stat.name || '').trim()) {
            return;
        }

        const normalized = normalizeGlobalStatValue(nextValue, stat);
        setGlobalStatValues(prev => ({
            ...prev,
            [stat.id]: normalized,
        }));
    };

    // Stat Editors stage their edits locally until the player saves; other members render live.
    const renderSettingsMember = (member: Control, index: number) => {
        const memberKey = `${member.id}-${index}`;
        if (member.type === 'statEditor') {
            const stat = globalStats.find((candidate) => candidate.id === member.statId);
            if (!stat) {
                return null;
            }
            const statName = (stat.name || '').trim();
            const MemberIcon = member.iconName ? resolveIcon(member.iconName, settingsStage) : null;
            const memberLabel = processLoreText(resolveText(member.label.trim() || statName), settingsStage, undefined, undefined, undefined, { icons: 'token' });
            const memberDescription = processLoreText(resolveText(member.description), settingsStage, undefined, undefined, undefined, { icons: 'token' }).trim();
            const selectedValue = normalizeGlobalStatValue(globalStatValues[stat.id], stat);
            const hasValueSource = stat.type !== 'text' && (stat.type === 'textList' || isValueReference(selectedValue) || valuePickerOptions(configuration, stat.type).length > 0);
            // "Limit picker options" restricts the editable choices like a bar-mounted Stat Editor.
            const sourceType: StatType | undefined = stat.type === 'actor' ? 'actorList'
                : stat.type === 'item' ? 'itemList' : stat.type === 'location' ? 'locationList'
                    : stat.type === 'option' ? 'optionList'
                        : isReferenceListDisplayType(stat.type) || stat.type === 'optionList' ? stat.type : undefined;
            const allowedOptions = member.pickerSource && sourceType
                ? new Set(settingsStage.resolveValue(member.pickerSource, sourceType) as string[])
                : undefined;
            const optionEntries = resolveAvailableStatOptions(stat, selectedValue, { sourceStats: globalStats, globalStatValues })
                .filter((option) => !allowedOptions || !option.id || allowedOptions.has(option.id));
            const selectedOptionDescription = stat.type === 'option'
                ? resolveText(findStatOptionByValue(stat, selectedValue)?.option.description).trim()
                : '';

            return (
                <div
                    key={memberKey}
                    style={{
                        flex: '1 1 100%',
                        padding: '12px',
                        borderRadius: '8px',
                        background: 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                        border: '2px solid var(--agenda-panel-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--agenda-text-primary)', fontSize: '14px', fontWeight: 700 }}>
                        {MemberIcon && <MemberIcon style={{ fontSize: 16, color: 'var(--agenda-highlight)' }} />}
                        <span>{renderLoreIcons(memberLabel, settingsStage)}</span>
                    </div>
                    {!!memberDescription && (
                        <div style={{ color: 'color-mix(in srgb, var(--agenda-text-muted) 80%, transparent)', fontSize: '13px' }}>
                            {renderLoreIcons(memberDescription, settingsStage)}
                        </div>
                    )}

                    <PickerAllowedOptionsContext.Provider value={allowedOptions}>
                    {hasValueSource ? <StatValueInput stat={stat} value={selectedValue} onChange={value => handleGlobalStatValueChange(stat, value)}
                        stage={settingsStage} actors={Object.values(settingsStage.getSave().actors)} items={settingsStage.getSave().inventory} locations={Object.values(settingsStage.getSave().atlas)}
                        optionContext={{ sourceStats: globalStats, globalStatValues }} /> : <>
                    {stat.type === 'option' && optionEntries.length > 0 && (
                        <select
                            className="input-base"
                            value={typeof selectedValue === 'string' ? selectedValue : ''}
                            onChange={(e) => handleGlobalStatValueChange(stat, e.target.value)}
                            style={{ fontSize: '13px' }}
                        >
                            {optionEntries.map((option) => (
                                <option key={option.id} value={option.id}>
                                    {option.name}
                                </option>
                            ))}
                        </select>
                    )}

                    {!!selectedOptionDescription && (
                        <div style={{ color: 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)', fontSize: '12px', fontStyle: 'italic' }}>
                            {selectedOptionDescription}
                        </div>
                    )}

                    {stat.type === 'option' && optionEntries.length === 0 && (
                        <div style={{ color: 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)', fontSize: '12px' }}>
                            No options configured for this setting.
                        </div>
                    )}

                    {(isReferenceDisplayType(stat.type) || isReferenceListDisplayType(stat.type) || isOptionListStatType(stat.type) || stat.type === 'icon') && (
                        <StatValueInput
                            stat={stat}
                            value={selectedValue}
                            onChange={(value) => handleGlobalStatValueChange(stat, value)}
                            actors={Object.values(stageInstance.getSave().actors || {}).filter((actor) => actor.active !== false)}
                            items={(stageInstance.getSave().inventory || []).filter((item) => item.active !== false)}
                            locations={Object.values(stageInstance.getSave().atlas || {}).filter((location) => location.active !== false)}
                            stage={stage}
                        />
                    )}

                    {stat.type === 'text' && (
                        <TextArea
                            value={typeof selectedValue === 'string' ? selectedValue : ''}
                            onChange={(e) => handleGlobalStatValueChange(stat, e.target.value)}
                            rows={2}
                            style={{ width: '100%', resize: 'vertical', fontSize: '13px' }}
                        />
                    )}

                    {isNumericDisplayType(stat.type) && (
                        <>
                            <TextInput
                                fullWidth
                                type="number"
                                value={String(selectedValue)}
                                onChange={(e) => handleGlobalStatValueChange(stat, Number(e.target.value) || 0)}
                                style={{ fontSize: '13px' }}
                            />
                            {(typeof stat.min === 'number' || typeof stat.max === 'number') && (
                                <div style={{ color: 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)', fontSize: '12px' }}>
                                    Range: {typeof stat.min === 'number' ? stat.min : '-inf'} to {typeof stat.max === 'number' ? stat.max : '+inf'}
                                </div>
                            )}
                        </>
                    )}
                    </>}
                    </PickerAllowedOptionsContext.Provider>
                </div>
            );
        }
        if (member.type === 'dragDropDisplay') {
            const detail = settingsStage.resolveGlobalDragDropDisplay(member);
            return detail ? (
                <ListCardDetail key={memberKey} detail={detail} stage={settingsStage} isVerticalLayout={false}
                    onChange={() => setControlRevision((current) => current + 1)} />
            ) : null;
        }
        return (
            <ControlRenderer key={memberKey} control={member} stage={() => settingsStage}
                onActivate={() => setControlRevision((current) => current + 1)} />
        );
    };

    return (
        <AnimatePresence>
            <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3 }}
                style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    background: 'color-mix(in srgb, var(--agenda-surface-base) 76%, #000)',
                    backdropFilter: 'blur(8px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1000,
                    padding: '20px',
                }}
                onClick={(e) => {
                    // Close if clicking backdrop (but not during new game setup)
                    // Don't close if user is selecting text
                    const selection = window.getSelection();
                    const hasSelection = selection && selection.toString().length > 0;
                    
                    if (e.target === e.currentTarget && !isNewGame && !hasSelection) {
                        onCancel();
                    }
                }}
            >
                <motion.div
                    initial={{ scale: 0.9, y: 50 }}
                    animate={{ scale: 1, y: 0 }}
                    exit={{ scale: 0.9, y: 50 }}
                    transition={{ duration: 0.3, ease: 'easeOut' }}
                    onClick={(e) => e.stopPropagation()}
                    style={{ position: 'relative', zIndex: 10 }}
                >
                    <GlassPanel 
                        variant="bright"
                        style={{
                            width: '80vw',
                            maxHeight: '85vh',
                            overflow: 'auto',
                            position: 'relative',
                            padding: '30px',
                        }}
                    >
                        {/* Header with close button */}
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            marginBottom: '20px'
                        }}>
                            <Title variant="glow" style={{ fontSize: '24px', margin: 0 }}>
                                {isNewGame ? 'New Game Setup' : 'Settings'}
                            </Title>
                            <motion.button
                                whileHover={{ scale: 1.1 }}
                                whileTap={{ scale: 0.9 }}
                                onClick={onCancel}
                                style={{
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'color-mix(in srgb, var(--agenda-accent-primary) 75%, transparent)',
                                    cursor: 'pointer',
                                    fontSize: '24px',
                                    padding: '5px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}
                            >
                                <Close />
                            </motion.button>
                        </div>

                        {/* Settings Form */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                            {/* Player Name + Birth Date */}
                            <div
                                style={{
                                    display: 'flex',
                                    gap: '12px',
                                    alignItems: 'flex-end',
                                    flexWrap: 'wrap',
                                }}
                            >
                                <div style={{ flex: '1 1 280px', minWidth: '220px' }}>
                                    <label 
                                        htmlFor="player-name"
                                        style={{
                                            display: 'block',
                                            color: 'var(--agenda-text-muted)',
                                            fontSize: '14px',
                                            fontWeight: 'bold',
                                            marginBottom: '8px',
                                        }}
                                    >
                                        Player Name
                                    </label>
                                    <TextInput
                                        id="player-name"
                                        fullWidth
                                        value={settings.playerName}
                                        onChange={(e) => handleInputChange('playerName', e.target.value)}
                                        placeholder="Enter your name"
                                        style={{ fontSize: '16px' }}
                                    />
                                </div>

                                {isCalendarMode && (
                                    <div style={{ flex: '0 1 220px', minWidth: '180px' }}>
                                        <label
                                            htmlFor="player-birth-date"
                                            style={{
                                                display: 'block',
                                                color: 'var(--agenda-text-muted)',
                                                fontSize: '14px',
                                                fontWeight: 'bold',
                                                marginBottom: '8px',
                                            }}
                                        >
                                            {birthDateLabel}
                                        </label>
                                        <TextInput
                                            id="player-birth-date"
                                            fullWidth
                                            value={settings.birthDate}
                                            onChange={(e) => handleInputChange('birthDate', e.target.value)}
                                            placeholder="YYYY-MM-DD"
                                            style={{ fontSize: '16px' }}
                                        />
                                    </div>
                                )}
                            </div>

                            {/* Player Color + Font */}
                            <div
                                style={{
                                    display: 'flex',
                                    gap: '12px',
                                    alignItems: 'flex-end',
                                    flexWrap: 'wrap',
                                }}
                            >
                                <div style={{ flex: '0 1 220px', minWidth: '180px' }}>
                                    <label
                                        style={{
                                            display: 'block',
                                            color: 'var(--agenda-text-muted)',
                                            fontSize: '14px',
                                            fontWeight: 'bold',
                                            marginBottom: '8px',
                                        }}
                                    >
                                        Player Color
                                    </label>
                                    <ColorPickerInput
                                        value={resolvedPlayerThemeColor}
                                        onChange={handlePlayerColorChange}
                                        placeholder="#RRGGBB"
                                        popoverTitle="Choose player color"
                                        inputStyle={{ fontSize: '13px' }}
                                    />
                                </div>

                                <div style={{ flex: '1 1 280px', minWidth: '220px' }}>
                                    <label
                                        htmlFor="player-font"
                                        style={{
                                            display: 'block',
                                            color: 'var(--agenda-text-muted)',
                                            fontSize: '14px',
                                            fontWeight: 'bold',
                                            marginBottom: '8px',
                                        }}
                                    >
                                        Player Font
                                    </label>
                                    <TextInput
                                        id="player-font"
                                        fullWidth
                                        value={settings.playerFontFamily}
                                        onChange={(e) => handleInputChange('playerFontFamily', e.target.value)}
                                        placeholder="Font stack (e.g., Arial, sans-serif)"
                                        style={{ fontSize: '13px' }}
                                    />
                                </div>
                            </div>

                            {/* Player Description */}
                            <div>
                                <label 
                                    htmlFor="player-description"
                                    style={{
                                        display: 'block',
                                        color: 'var(--agenda-text-muted)',
                                        fontSize: '14px',
                                        fontWeight: 'bold',
                                        marginBottom: '8px',
                                    }}
                                >
                                    Player Description
                                </label>
                                <TextArea
                                    id="player-description"
                                    value={settings.playerDescription}
                                    onChange={(e) => handleInputChange('playerDescription', e.target.value)}
                                    placeholder="Describe your character..."
                                    rows={4}
                                    style={{
                                        width: '100%',
                                        padding: '12px',
                                        fontSize: '14px',
                                        resize: 'vertical',
                                    }}
                                />
                            </div>

                            {settingsSections.length > 0 && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                    <label
                                        style={{
                                            display: 'block',
                                            color: 'var(--agenda-text-muted)',
                                            fontSize: '14px',
                                            fontWeight: 'bold',
                                            marginBottom: '4px'
                                        }}
                                    >
                                        Player Settings
                                    </label>

                                    {settingsSections.map(({ collection, members }) => {
                                        const CollectionIcon = collection.iconName ? resolveIcon(collection.iconName, settingsStage) : null;
                                        const collectionLabel = processLoreText(resolveText(collection.label), settingsStage, undefined, undefined, undefined, { icons: 'token' }).trim();
                                        const collectionSubLabel = processLoreText(resolveText(collection.subLabel), settingsStage, undefined, undefined, undefined, { icons: 'token' }).trim();

                                        return (
                                            <div
                                                key={collection.id}
                                                style={{
                                                    padding: '12px',
                                                    borderRadius: '8px',
                                                    background: 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                                    border: '2px solid var(--agenda-panel-border)',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '8px',
                                                }}
                                            >
                                                {(CollectionIcon || !!collectionLabel) && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--agenda-text-primary)', fontSize: '15px', fontWeight: 700 }}>
                                                        {CollectionIcon && <CollectionIcon style={{ fontSize: 18, color: 'var(--agenda-highlight)' }} />}
                                                        {!!collectionLabel && <span>{renderLoreIcons(collectionLabel, settingsStage)}</span>}
                                                    </div>
                                                )}
                                                {!!collectionSubLabel && (
                                                    <div style={{ color: 'color-mix(in srgb, var(--agenda-text-muted) 80%, transparent)', fontSize: '13px' }}>
                                                        {renderLoreIcons(collectionSubLabel, settingsStage)}
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: '8px' }}>
                                                    {members.map(renderSettingsMember)}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {/* Generation Settings */}
                            <div>
                                <button
                                    type="button"
                                    aria-label={`${isGenerationSettingsCollapsed ? 'Expand' : 'Collapse'} Generation Settings`}
                                    aria-expanded={!isGenerationSettingsCollapsed}
                                    onClick={() => setIsGenerationSettingsCollapsed(current => !current)}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        padding: 0,
                                        border: 0,
                                        background: 'transparent',
                                        color: 'var(--agenda-text-muted)',
                                        fontSize: '14px',
                                        fontWeight: 'bold',
                                        marginBottom: isGenerationSettingsCollapsed ? 0 : '12px',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <ExpandMore style={{ transform: isGenerationSettingsCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)', transition: 'transform 150ms ease' }} />
                                    Generation Settings
                                </button>
                                {!isGenerationSettingsCollapsed && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                    {/* Text-to-Speech Toggle */}
                                    <motion.div
                                        whileHover={{ scale: 1.01 }}
                                        whileTap={{ scale: 0.99 }}
                                        onClick={() => setSettings(prev => ({ ...prev, enableTextToSpeech: !prev.enableTextToSpeech }))}
                                        onMouseEnter={() => setTooltip('Disable Text-to-Speech to conserve credits.', VoiceChat)}
                                        onMouseLeave={clearTooltip}
                                        style={{
                                            padding: '12px',
                                            background: settings.enableTextToSpeech
                                                ? 'color-mix(in srgb, var(--agenda-highlight) 18%, transparent)'
                                                : 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                            border: settings.enableTextToSpeech
                                                ? '2px solid color-mix(in srgb, var(--agenda-highlight) 50%, transparent)'
                                                : '2px solid var(--agenda-panel-border)',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s ease',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: '20px',
                                                height: '20px',
                                                borderRadius: '4px',
                                                background: settings.enableTextToSpeech ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 10%, transparent)',
                                                border: '2px solid ' + (settings.enableTextToSpeech ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-accent-primary) 35%, transparent)'),
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            {settings.enableTextToSpeech && (
                                                <motion.span
                                                    initial={{ scale: 0 }}
                                                    animate={{ scale: 1 }}
                                                    style={{
                                                        color: 'var(--agenda-text-primary)',
                                                        fontSize: '14px',
                                                        fontWeight: 'bold',
                                                    }}
                                                >
                                                    ✓
                                                </motion.span>
                                            )}
                                        </div>
                                        <span
                                            style={{
                                                color: settings.enableTextToSpeech ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)',
                                                fontSize: '13px',
                                                fontWeight: settings.enableTextToSpeech ? 'bold' : 'normal',
                                            }}
                                        >
                                            Text-to-Speech
                                        </span>
                                    </motion.div>

                                    {/* Haptics Toggle */}
                                    <motion.div
                                        whileHover={{ scale: 1.01 }}
                                        whileTap={{ scale: 0.99 }}
                                        onClick={() => setSettings(prev => ({ ...prev, enableHaptics: !prev.enableHaptics }))}
                                        onMouseEnter={() => setTooltip('Enable haptics during skit interactions.', Vibration)}
                                        onMouseLeave={clearTooltip}
                                        style={{
                                            padding: '12px',
                                            background: settings.enableHaptics
                                                ? 'color-mix(in srgb, var(--agenda-highlight) 18%, transparent)'
                                                : 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                            border: settings.enableHaptics
                                                ? '2px solid color-mix(in srgb, var(--agenda-highlight) 50%, transparent)'
                                                : '2px solid var(--agenda-panel-border)',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s ease',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: '20px',
                                                height: '20px',
                                                borderRadius: '4px',
                                                background: settings.enableHaptics ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 10%, transparent)',
                                                border: '2px solid ' + (settings.enableHaptics ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-accent-primary) 35%, transparent)'),
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            {settings.enableHaptics && (
                                                <motion.span
                                                    initial={{ scale: 0 }}
                                                    animate={{ scale: 1 }}
                                                    style={{
                                                        color: 'var(--agenda-text-primary)',
                                                        fontSize: '14px',
                                                        fontWeight: 'bold',
                                                    }}
                                                >
                                                    ✓
                                                </motion.span>
                                            )}
                                        </div>
                                        <span
                                            style={{
                                                color: settings.enableHaptics ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)',
                                                fontSize: '13px',
                                                fontWeight: settings.enableHaptics ? 'bold' : 'normal',
                                            }}
                                        >
                                            Haptics
                                        </span>
                                    </motion.div>

                                    {/* Impersonation Toggle */}
                                    <motion.div
                                        whileHover={{ scale: 1.01 }}
                                        whileTap={{ scale: 0.99 }}
                                        onClick={() => setSettings(prev => ({ ...prev, enableImpersonation: !prev.enableImpersonation }))}
                                        onMouseEnter={() => setTooltip('Allow the game to suggest your actions or speech (can be replaced).', Forum)}
                                        onMouseLeave={clearTooltip}
                                        style={{
                                            padding: '12px',
                                            background: settings.enableImpersonation
                                                ? 'color-mix(in srgb, var(--agenda-highlight) 18%, transparent)'
                                                : 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                            border: settings.enableImpersonation
                                                ? '2px solid color-mix(in srgb, var(--agenda-highlight) 50%, transparent)'
                                                : '2px solid var(--agenda-panel-border)',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s ease',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: '20px',
                                                height: '20px',
                                                borderRadius: '4px',
                                                background: settings.enableImpersonation ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 10%, transparent)',
                                                border: '2px solid ' + (settings.enableImpersonation ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-accent-primary) 35%, transparent)'),
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            {settings.enableImpersonation && (
                                                <motion.span
                                                    initial={{ scale: 0 }}
                                                    animate={{ scale: 1 }}
                                                    style={{
                                                        color: 'var(--agenda-text-primary)',
                                                        fontSize: '14px',
                                                        fontWeight: 'bold',
                                                    }}
                                                >
                                                    ✓
                                                </motion.span>
                                            )}
                                        </div>
                                        <span
                                            style={{
                                                color: settings.enableImpersonation ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)',
                                                fontSize: '13px',
                                                fontWeight: settings.enableImpersonation ? 'bold' : 'normal',
                                            }}
                                        >
                                            Allow Impersonation
                                        </span>
                                    </motion.div>

                                    {/* Font Effects Toggle */}
                                    <motion.div
                                        whileHover={{ scale: 1.01 }}
                                        whileTap={{ scale: 0.99 }}
                                        onClick={() => setSettings(prev => ({ ...prev, enableFontEffects: !prev.enableFontEffects }))}
                                        onMouseEnter={() => setTooltip('Allow special font effects on text.', Forum)}
                                        onMouseLeave={clearTooltip}
                                        style={{
                                            padding: '12px',
                                            background: settings.enableFontEffects
                                                ? 'color-mix(in srgb, var(--agenda-highlight) 18%, transparent)'
                                                : 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                            border: settings.enableFontEffects
                                                ? '2px solid color-mix(in srgb, var(--agenda-highlight) 50%, transparent)'
                                                : '2px solid var(--agenda-panel-border)',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s ease',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: '20px',
                                                height: '20px',
                                                borderRadius: '4px',
                                                background: settings.enableFontEffects ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 10%, transparent)',
                                                border: '2px solid ' + (settings.enableFontEffects ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-accent-primary) 35%, transparent)'),
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            {settings.enableFontEffects && (
                                                <motion.span
                                                    initial={{ scale: 0 }}
                                                    animate={{ scale: 1 }}
                                                    style={{
                                                        color: 'var(--agenda-text-primary)',
                                                        fontSize: '14px',
                                                        fontWeight: 'bold',
                                                    }}
                                                >
                                                    ✓
                                                </motion.span>
                                            )}
                                        </div>
                                        <span
                                            style={{
                                                color: settings.enableFontEffects ? 'var(--agenda-highlight)' : 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)',
                                                fontSize: '13px',
                                                fontWeight: settings.enableFontEffects ? 'bold' : 'normal',
                                            }}
                                        >
                                            Enable Font Effects
                                        </span>
                                    </motion.div>

                                    {/* Beta Mode Toggle */}
                                    {/*
                                    <motion.div
                                        whileHover={{ scale: 1.01 }}
                                        whileTap={{ scale: 0.99 }}
                                        onClick={() => setSettings(prev => ({ ...prev, betaMode: !prev.betaMode }))}
                                        style={{
                                            padding: '12px',
                                            background: settings.betaMode
                                                ? 'color-mix(in srgb, var(--agenda-warning) 18%, transparent)'
                                                : 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                            border: settings.betaMode
                                                ? '2px solid color-mix(in srgb, var(--agenda-warning) 50%, transparent)'
                                                : '2px solid var(--agenda-panel-border)',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s ease',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: '20px',
                                                height: '20px',
                                                borderRadius: '4px',
                                                background: settings.betaMode ? 'var(--agenda-warning)' : 'color-mix(in srgb, var(--agenda-text-primary) 10%, transparent)',
                                                border: '2px solid ' + (settings.betaMode ? 'var(--agenda-warning)' : 'color-mix(in srgb, var(--agenda-accent-primary) 35%, transparent)'),
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                transition: 'all 0.2s ease',
                                            }}
                                        >
                                            {settings.betaMode && (
                                                <motion.span
                                                    initial={{ scale: 0 }}
                                                    animate={{ scale: 1 }}
                                                    style={{
                                                        color: 'var(--agenda-text-primary)',
                                                        fontSize: '14px',
                                                        fontWeight: 'bold',
                                                    }}
                                                >
                                                    ✓
                                                </motion.span>
                                            )}
                                        </div>
                                        <span
                                            style={{
                                                color: settings.betaMode ? 'var(--agenda-warning)' : 'color-mix(in srgb, var(--agenda-text-primary) 72%, transparent)',
                                                fontSize: '13px',
                                                fontWeight: settings.betaMode ? 'bold' : 'normal',
                                            }}
                                        >
                                            Beta Mode (Not Recommended)
                                        </span>
                                    </motion.div>
                                    */}

                                    {/* Type-Out Speed Slider */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                        <label
                                            htmlFor="type-out-speed"
                                            style={{
                                                color: 'rgba(255, 255, 255, 0.8)',
                                                fontSize: '12px',
                                                fontWeight: 'bold',
                                            }}
                                        >
                                            Type-Out Speed
                                        </label>
                                        <div
                                            style={{
                                                padding: '12px',
                                                background: 'color-mix(in srgb, var(--agenda-panel-surface) 86%, transparent)',
                                                border: '2px solid var(--agenda-panel-border)',
                                                borderRadius: '8px',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '10px',
                                            }}
                                        >
                                            <input
                                                id="type-out-speed"
                                                type="range"
                                                min={MIN_TYPE_OUT_SPEED}
                                                max={MAX_TYPE_OUT_SPEED}
                                                step={5}
                                                value={settings.typeOutSpeed}
                                                onChange={(e) => setSettings(prev => ({
                                                    ...prev,
                                                    typeOutSpeed: clampTypeOutSpeed(parseInt(e.target.value, 10))
                                                }))}
                                                style={{
                                                    width: '100%',
                                                    accentColor: 'var(--agenda-highlight)',
                                                    cursor: 'pointer',
                                                }}
                                            />
                                            <div
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: '12px',
                                                    color: 'rgba(255, 255, 255, 0.75)',
                                                    fontSize: '12px',
                                                }}
                                            >
                                                <span>Faster</span>
                                                <span style={{ color: 'var(--agenda-highlight)', fontWeight: 'bold' }}>
                                                    {settings.typeOutSpeed} ms/char
                                                </span>
                                                <span>Slower</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Language Input */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                        <label
                                            htmlFor="language-input"
                                            style={{
                                                display: 'block',
                                                color: 'var(--agenda-text-muted)',
                                                fontSize: '14px',
                                                fontWeight: 'bold',
                                                marginBottom: '12px'
                                            }}
                                        >
                                            Language
                                        </label>
                                        <div style={{ position: 'relative' }}>
                                            <TextInput
                                                id="language-input"
                                                fullWidth
                                                value={settings.language}
                                                onChange={(e) => handleLanguageChange(e.target.value)}
                                                onFocus={() => {
                                                    if (settings.language.trim()) {
                                                        handleLanguageChange(settings.language);
                                                    }
                                                }}
                                                onBlur={() => {
                                                    // Delay to allow clicking on suggestions
                                                    setTimeout(() => setShowLanguageSuggestions(false), 200);
                                                }}
                                                placeholder="Enter any language or style..."
                                                style={{ fontSize: '13px' }}
                                            />
                                            {/* Language suggestions dropdown */}
                                            <AnimatePresence>
                                                {showLanguageSuggestions && languageSuggestions.length > 0 && (
                                                    <motion.div
                                                        initial={{ opacity: 0, y: -10 }}
                                                        animate={{ opacity: 1, y: 0 }}
                                                        exit={{ opacity: 0, y: -10 }}
                                                        transition={{ duration: 0.15 }}
                                                        style={{
                                                            position: 'absolute',
                                                            top: '100%',
                                                            left: 0,
                                                            right: 0,
                                                            marginTop: '4px',
                                                            background: 'color-mix(in srgb, var(--agenda-surface-base) 92%, var(--agenda-surface-raised))',
                                                            border: '2px solid color-mix(in srgb, var(--agenda-accent-primary) 50%, transparent)',
                                                            borderRadius: '8px',
                                                            overflow: 'hidden',
                                                            zIndex: 1000,
                                                            maxHeight: '200px',
                                                            overflowY: 'auto',
                                                        }}
                                                    >
                                                        {languageSuggestions.map((lang, index) => (
                                                            <motion.div
                                                                key={lang}
                                                                initial={{ opacity: 0, x: -10 }}
                                                                animate={{ opacity: 1, x: 0 }}
                                                                transition={{ delay: index * 0.02 }}
                                                                onClick={() => selectLanguage(lang)}
                                                                onMouseDown={(e) => e.preventDefault()} // Prevent blur
                                                                style={{
                                                                    padding: '10px 12px',
                                                                    cursor: 'pointer',
                                                                    color: 'color-mix(in srgb, var(--agenda-text-primary) 80%, transparent)',
                                                                    fontSize: '13px',
                                                                    transition: 'all 0.15s ease',
                                                                    borderBottom: index < languageSuggestions.length - 1 
                                                                        ? '1px solid color-mix(in srgb, var(--agenda-accent-primary) 14%, transparent)' 
                                                                        : 'none',
                                                                }}
                                                                onMouseEnter={(e) => {
                                                                    e.currentTarget.style.background = 'color-mix(in srgb, var(--agenda-accent-primary) 17%, transparent)';
                                                                    e.currentTarget.style.color = 'var(--agenda-accent-primary)';
                                                                }}
                                                                onMouseLeave={(e) => {
                                                                    e.currentTarget.style.background = 'transparent';
                                                                    e.currentTarget.style.color = 'color-mix(in srgb, var(--agenda-text-primary) 80%, transparent)';
                                                                }}
                                                            >
                                                                {lang}
                                                            </motion.div>
                                                        ))}
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                        </div>
                                    </div>

                                </div>
                                )}
                            </div>

                            {/* Action Buttons */}
                            <div 
                                style={{
                                    display: 'flex',
                                    gap: '12px',
                                    marginTop: '20px',
                                    justifyContent: 'flex-end',
                                }}
                            >
                                <Button
                                    variant="secondary"
                                    onClick={onCancel}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    variant="primary"
                                    onClick={handleSave}
                                >
                                    {isNewGame ? 'Start Game' : 'Save Settings'}
                                </Button>
                            </div>
                        </div>
                    </GlassPanel>
                </motion.div>
            </motion.div>
        </AnimatePresence>
    );
};
