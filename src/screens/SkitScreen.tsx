import { FC, useCallback, useEffect, useLayoutEffect } from "react";
import { Stage } from "../Stage";
import { ScreenType } from "./BaseScreen";
import { BlurredBackground, NovelVisualizer } from "@lord-raven/novel-visualizer";
import { NamePlate } from "../components/UiComponents";
import { ActorCard } from "../components/ActorCard";
import { useTooltip } from "../components/TooltipContext";
import { Actor, getEmotionImage, getOutfitById } from "../content/Actor";
import { getActorVoiceVolume } from "@lord-raven/novel-visualizer";
import { accumulateOutcomes, generateSkitScript, getCurrentActors, Skit } from "../content/Skit";
import { getLocationImageUrl } from "../content/Location";
import { ContentManagementScreen } from "./ContentManagementScreen";
import { Outcome } from "../content/Outcome";
import { OutcomeDisplay } from "../components/OutcomeDisplay";
import { GlobalStatBar } from "../components/GlobalStatBar";
import { ControlDock } from "../components/ControlDock";
import { PopupControl } from "../components/PopupControl";

import {
    Send,
    PlayArrow,
    Menu as MenuIcon,
    EditNote,
    Close,
    Warning,
    VolumeUp,
    VolumeOff
} from '@mui/icons-material';
import { Box, IconButton } from '@mui/material';
import React from "react";
import { Emotion } from "../content/Emotion";
import { DEFAULT_TYPE_OUT_SPEED } from "./SettingsScreen";

interface SkitScreenProps {
    stage: () => Stage;
    setScreenType: (type: ScreenType) => void;
    isVerticalLayout: boolean;
}

/**
 * Helper function to get the active scene location ID at a given script index.
 * Applies scene-level location transitions up to and including the index.
 */
export const getSceneLocationIdAtIndex = (skit: Skit, scriptIndex: number): string => {
    let sceneLocationId = skit.initialLocationId;

    for (let i = 0; i <= scriptIndex && i < skit.script.length; i++) {
        const entry = skit.script[i];
        if (entry.updatedLocationId) {
            sceneLocationId = entry.updatedLocationId;
        }
    }

    return sceneLocationId;
};

export const getActorsAtIndex = (skit: Skit, scriptIndex: number, stage: Stage): Actor[] => {

    return getCurrentActors(skit, scriptIndex).map(actorId => stage.getSave().actors?.[actorId]).filter(actor => actor !== undefined && actor !== stage.getPlayerActor());
};

/**
 * Helper function to get actor outfit IDs at a given script index.
 * Walks from initialActorOutfits and applies per-entry outfitChanges.
 */
export const getActorOutfitsAtIndex = (skit: Skit, scriptIndex: number, allActors: {[key: string]: Actor}): {[actorId: string]: string} => {
    const currentOutfits = {
        ...Object.values(allActors).reduce((acc, actor) => {
            acc[actor.id] = actor.outfitId;
            return acc;
        }, {} as {[actorId: string]: string}),
        ...(skit.initialActorOutfits || {})
    };

    for (let i = 0; i <= scriptIndex && i < skit.script.length; i++) {
        const entry = skit.script[i];
        if (entry.actorOutfits) {
            Object.entries(entry.actorOutfits).forEach(([actorId, newOutfitId]) => {
                currentOutfits[actorId] = newOutfitId;
            });
        }
    }

    return currentOutfits;
};

export const SkitScreen: FC<SkitScreenProps> = ({ stage, setScreenType, isVerticalLayout }) => {
    const { setTooltip, clearTooltip } = useTooltip();
    const [skit, setSkit] = React.useState<Skit>(stage().getCurrentSkit() as Skit);
    const [, setSkitRevision] = React.useState(0);
    const [isLoading, setIsLoading] = React.useState<boolean>(false);
    const [accumulatedOutcomes, setAccumulatedOutcomes] = React.useState<Outcome[]>([]);
    const [showContentManagement, setShowContentManagement] = React.useState(false);
    const [isAudioEnabled, setIsAudioEnabled] = React.useState<boolean>(stage().getSave().enableTextToSpeech || true);
    const isTextToSpeechEnabled = stage().getSave().enableTextToSpeech;
    const isHapticsEnabled = stage().getSave().enableHaptics;
    const currentScriptIndex = Math.min(Math.max(skit.currentIndex || 0, 0), Math.max(skit.script.length - 1, 0));
    const shouldHighlightCloseButton = !isLoading && skit.script.length >= 3 && currentScriptIndex >= skit.script.length - 1;

    const currentLocationId = getSceneLocationIdAtIndex(skit, skit.currentIndex || 0);
    const location = stage().getSave().atlas[currentLocationId || ''];
    const locationImageUrl = getLocationImageUrl(location);
    const cornerButtonSx = {
        color: 'var(--agenda-accent-primary)',
        opacity: 0.8,
        '&:hover': {
            color: 'var(--agenda-text-muted)',
            backgroundColor: 'color-mix(in srgb, var(--agenda-accent-primary) 10%, transparent)'
        }
    };
    
    const actors = stage().getSave().actors;

    const headerRef = React.useRef<HTMLDivElement>(null);
    const [headerHeight, setHeaderHeight] = React.useState(0);
    useLayoutEffect(() => {
        const header = headerRef.current;
        if (!header) return;
        const updateHeight = () => setHeaderHeight(header.offsetTop + header.offsetHeight);
        updateHeight();
        const observer = new ResizeObserver(updateHeight);
        observer.observe(header);
        if (header.offsetParent) observer.observe(header.offsetParent);
        return () => observer.disconnect();
    }, [isVerticalLayout]);
    // NovelVisualizer now spans the full screen (so actors can overflow behind the header), but its overlay
    // region starts at a fixed % from the top (1% vertical / 5% horizontal). Shift overlay content so it
    // lands where it did when the visualizer started below the header.
    const overlayTopOffset = headerHeight * (1 - (isVerticalLayout ? 0.01 : 0.05));

    // Keep the popup above the dock without shrinking the visualizer's actor area.
    const screenRef = React.useRef<HTMLDivElement>(null);
    const footerRef = React.useRef<HTMLDivElement>(null);
    const [footerSpace, setFooterSpace] = React.useState(0);
    useLayoutEffect(() => {
        const footer = footerRef.current;
        const screen = screenRef.current;
        if (!footer || !screen) return;
        const updateSpace = () => {
            const footerRect = footer.getBoundingClientRect();
            setFooterSpace(footerRect.height > 0 ? Math.max(screen.getBoundingClientRect().bottom - footerRect.top, 0) + 8 : 0);
        };
        updateSpace();
        const observer = new ResizeObserver(updateSpace);
        observer.observe(footer);
        observer.observe(screen);
        return () => observer.disconnect();
    }, [isVerticalLayout]);

    // Controls may change stats or start a new skit; refresh the screen and switch to any new skit.
    const handleControlActivate = useCallback((nextSkit?: Skit | null) => {
        setSkitRevision(prev => prev + 1);
        if (nextSkit) {
            setSkit(nextSkit);
            setAccumulatedOutcomes([]);
        }
    }, []);

    
    const onSkitChange = useCallback((newSkit: Skit) => {
        // Keep skit object identity stable, but force this component to re-render.
        setSkitRevision(prev => prev + 1);
    }, [stage]);

    useEffect(() => {
        setSkitRevision(prev => prev + 1);
    }, [isLoading]);

    const handleClose = useCallback(() => {
        const clampedCurrentIndex = Math.min(Math.max(skit.currentIndex || 0, 0), Math.max(skit.script.length - 1, 0));
        const endedEarly = clampedCurrentIndex < skit.script.length - 1;
        const finalizedSkit: Skit = {
            ...skit,
            script: skit.script.slice(0, clampedCurrentIndex + 1)
        };

        console.log('handleClose called. Ended early:', endedEarly, 'Finalized skit length:', finalizedSkit.script.length);
        setSkit(finalizedSkit);
        const nextSkit = stage().endSkit();
        if (nextSkit) {
            setSkit(nextSkit);
            setAccumulatedOutcomes([]);
            return;
        }
        setScreenType(ScreenType.MAP);
    }, [skit, stage, setScreenType]);

	const handleSkitSubmit = useCallback(async (input: string, skitArg: Skit, index: number) => {
		index = Math.max(0, index);
        setIsLoading(true);
        try {
            const nextEntries = await generateSkitScript(skitArg, stage());
            setIsLoading(false);
            skitArg.script.push(...nextEntries);
            console.log('handleSkitSubmit: Updated skitArg.script length:', skitArg.script.length);
            stage().saveGame();
        } catch (error) {
            console.error('Error generating skit script:', error);
            setIsLoading(false);
        }

        return skitArg;
	}, [stage]);

    useEffect(() => {
        if (skit.script.length == 0 && !isLoading) {
            if (stage().getCurrentSkit() === null) {
                console.log('No current skit. Returning to map.');
                setScreenType(ScreenType.MAP);
                return;
            }
            console.log('Initial skit script is empty. Triggering continueSkit.');
            setIsLoading(true);
            stage().continueSkit().then(() => {
                console.log('continueSkit resolved.');
                setIsLoading(false);
                stage().saveGame();
            });
        }
        const visibleScriptEntries = skit.script.slice(0, Math.min((skit.currentIndex || 0) + 1, skit.script.length));

        const outcomes = accumulateOutcomes(visibleScriptEntries, stage()) || [];
        setAccumulatedOutcomes(outcomes);

    }, [skit, skit.currentIndex, isLoading]);

    // Handle Escape key to open menu
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !showContentManagement) {
                setScreenType(ScreenType.MENU);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [setScreenType, showContentManagement]);

    const outcomesAnimationKey = React.useMemo(() => {
        if (accumulatedOutcomes.length === 0) {
            return 'no-outcomes';
        }

        return accumulatedOutcomes
            .map((outcome, index) => JSON.stringify({ ...outcome, index }))
            .join('|');
    }, [accumulatedOutcomes]);

    return (
        <BlurredBackground
            imageUrl={locationImageUrl}
            // overlay="linear-gradient(130deg, rgba(5, 24, 34, 0.78) 0%, rgba(18, 47, 32, 0.72) 50%, rgba(37, 24, 57, 0.78) 100%)"
        >
            <div ref={screenRef} style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0
            }}>
                <div ref={headerRef} style={{
                    position: 'absolute',
                    top: isVerticalLayout ? '1%' : 0,
                    left: isVerticalLayout ? '1%' : 0,
                    right: isVerticalLayout ? '1%' : 0,
                    padding: isVerticalLayout ? 0 : '12px 16px 0',
                    zIndex: 10
                }}>
                    <GlobalStatBar
                        stage={stage}
                        isVerticalLayout={isVerticalLayout}
                        onActivate={handleControlActivate}
                        buttons={
                            <>
                                {!isVerticalLayout && (
                                    <IconButton
                                        onClick={() => setShowContentManagement(true)}
                                        onMouseEnter={() => setTooltip('Content Management', EditNote)}
                                        onMouseLeave={() => clearTooltip()}
                                        sx={cornerButtonSx}
                                    >
                                        <EditNote />
                                    </IconButton>
                                )}
                                <Box sx={{
                                    display: 'flex',
                                    flexDirection: isVerticalLayout ? 'column-reverse' : 'row',
                                    alignItems: 'center',
                                    gap: 0.75,
                                }}>
                                    <IconButton
                                        aria-label="Main Menu"
                                        onClick={() => setScreenType(ScreenType.MENU)}
                                        onMouseEnter={() => setTooltip('Main Menu', MenuIcon)}
                                        onMouseLeave={() => clearTooltip()}
                                        sx={cornerButtonSx}
                                    >
                                        <MenuIcon />
                                    </IconButton>
                                    <IconButton
                                        aria-label="Close Scene"
                                        onClick={handleClose}
                                        onMouseEnter={() => setTooltip(isLoading ? 'Cannot close while content is generating' : ((accumulatedOutcomes.length > 0 ? 'Accept Outcomes and ' : '') + (shouldHighlightCloseButton ? 'End Scene Here' : 'End Scene Here (Discard Remaining Entries)')), shouldHighlightCloseButton ? Close : Warning)}
                                        onMouseLeave={() => clearTooltip()}
                                        disabled={isLoading || skit.script.length < 3}
                                        sx={{
                                            ...cornerButtonSx,
                                            ...(!isLoading && shouldHighlightCloseButton ? {
                                                color: 'var(--agenda-warning)',
                                                backgroundColor: 'color-mix(in srgb, var(--agenda-warning) 12%, transparent)',
                                                animation: 'closeButtonPulse 1.6s ease-in-out infinite',
                                                '@keyframes closeButtonPulse': {
                                                    '0%, 100%': {
                                                        transform: 'scale(1)',
                                                        boxShadow: '0 0 0 0 color-mix(in srgb, var(--agenda-text-primary) 35%, transparent)'
                                                    },
                                                    '50%': {
                                                        transform: 'scale(1.08)',
                                                        boxShadow: '0 0 0 8px transparent'
                                                    }
                                                }
                                            } : {}),
                                            '&.Mui-disabled': {
                                                color: 'color-mix(in srgb, var(--agenda-text-primary) 25%, transparent)'
                                            }
                                        }}
                                    >
                                        <Close />
                                    </IconButton>
                                </Box>
                            </>
                        }
                    />
                </div>
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
                    <NovelVisualizer
                        skit={skit}
                        loading={isLoading}
                        belowMessageBoxElements={
                            <div ref={footerRef}>
                                <ControlDock stage={stage} isVerticalLayout={isVerticalLayout} onActivate={handleControlActivate} />
                            </div>
                        }
                        renderNameplate={(actor: any) => {
                            if (!actor || !actor.name) return null;
                            return <NamePlate
                                actor={actor}
                                style={{
                                    position: 'absolute',
                                    left: '50%',
                                    transform: 'translateX(-50%)',
                                    zIndex: 5
                                }}
                                includeRole={true}
                            />;
                        }}
                        typingSpeed={stage().getSave().typeOutSpeed ?? DEFAULT_TYPE_OUT_SPEED}
                        setTooltip={setTooltip}
                        isVerticalLayout={isVerticalLayout}
                        actors={actors}
                        playerActorId={stage().getSave().playerId}
                        getPresentActors={(_script, _index) =>
                            getActorsAtIndex(_script, _index, stage()) || []
                        }
                        getActorImageUrl={(actor, _script, index) => {
                            let emotion = Emotion.neutral;

                            if (skit.script && skit.script.length > 0 && index < skit.script.length) {
                                for (let j = index; j >= 0; j--) {
                                    const entry = skit.script[j];
                                    if (entry.actorEmotions && entry.actorEmotions[actor.id]) {
                                        emotion = entry.actorEmotions[actor.id];
                                        break;
                                    }
                                }
                            }

                            const outfitId = getActorOutfitsAtIndex(_script, index, stage().getSave().actors)[actor.id] || actor.outfitId;
                            return getEmotionImage(actor, emotion, stage(), outfitId);
                        }}
                        getActorFilter={(actor, _script, index) => {
                            const outfitId = getActorOutfitsAtIndex(_script, index, stage().getSave().actors)[actor.id] || actor.outfitId;
                            const outfit = getOutfitById(actor, outfitId);
                            return {
                                filter: outfit?.filter,
                                filterColor: outfit?.filterColor,
                            };
                        }}
                        getActorScaleOffset={(actor, _script, index) => {
                            const outfitId = getActorOutfitsAtIndex(_script, index, stage().getSave().actors)[actor.id] || actor.outfitId;
                            const outfit = getOutfitById(actor, outfitId);
                            return {
                                scale: outfit?.scale ?? 1,
                                offsetX: outfit?.offsetX ?? 0,
                                offsetY: outfit?.offsetY ?? 0,
                            };
                        }}
                        getActorVoiceModulation={(actor) => ({...actor.voiceModulation, volume: getActorVoiceVolume(actor.voiceId)})}
                        getActorTheme={(actor) => ({ color: actor.themeColor ?? 'default', fontFamily: actor.themeFontFamily ?? 'default' })}
                        onSubmitInput={handleSkitSubmit}
                        onSkitChange={onSkitChange}
                        getSubmitButtonConfig={(_script, index, inputText) => {
                            return {
                                label: inputText.trim().length > 0 ? 'Send' : 'Continue',
                                enabled: true,
                                colorScheme: inputText.trim().length > 0 ? 'secondary' : 'primary',
                                icon: inputText.trim().length > 0 ? <Send /> : <PlayArrow />,
                            };
                        }}
                        enableAudio={isTextToSpeechEnabled && isAudioEnabled}
                        enableHaptics={isHapticsEnabled}
                        enablePopInSpeakers={true}
                        enableTalkingAnimation={true}
                        enableFontEffects={stage().getSave().enableFontEffects}
                        responsiveOverlay={(_skit, actor) => {
                            const overlayContent = actor && actor.id !== stage().getPlayerActor().id
                                ? <ActorCard actor={actor as Actor} stage={stage} />
                                : null;
                            return (
                                <div style={{ position: 'absolute', top: overlayTopOffset, left: 0, right: 0, bottom: 0 }}>
                                    {overlayContent}
                                    <OutcomeDisplay outcomes={accumulatedOutcomes} stage={stage} />
                                </div>
                            );
                        }}
                        additionalActionButtons={isTextToSpeechEnabled ? [
                            {
                                id: 'soundToggle',
                                label: isAudioEnabled ? 'Mute' : 'Unmute',
                                content: isAudioEnabled ? <VolumeUp /> : <VolumeOff />,
                                onClick: () => setIsAudioEnabled(prev => !prev)
                            }
                        ] : []}
                    />
                </div>
                <div style={{ position: 'absolute', top: headerHeight, left: 0, right: 0, bottom: footerSpace, isolation: 'isolate', zIndex: 9, pointerEvents: 'none' }}>
                    <PopupControl stage={stage} isVerticalLayout={isVerticalLayout} setScreenType={setScreenType} onAction={handleControlActivate} />
                </div>
            </div>

            {/* Content Management Modal */}
            {showContentManagement && (
                <ContentManagementScreen
                    stage={stage}
                    onClose={() => {
                        stage().saveGame();
                        setShowContentManagement(false);
                    }}
                />
            )}
        </BlurredBackground>
    );

}