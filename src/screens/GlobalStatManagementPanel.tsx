import { FC, useState } from 'react';
import { RestartAlt } from '@mui/icons-material';
import { Stage } from '../Stage';
import { normalizeStatValue, resolveStatValueRule, Stat } from '../content/Stat';
import { Button, GlassPanel, Title } from '../components/UiComponents';
import { StatValueInput } from '../components/StatValueInput';

interface GlobalStatManagementPanelProps {
    stage: () => Stage;
}

export const GlobalStatManagementPanel: FC<GlobalStatManagementPanelProps> = ({ stage }) => {
    const [, setRevision] = useState(0);
    const stageInstance = stage();
    const configuration = stageInstance.getConfiguration();
    const save = stageInstance.getSave();
    const globalStats = configuration.globalStats || [];
    const actors = Object.values(save.actors || {}).filter(actor => actor.id !== save.playerId && actor.active !== false);
    const items = (save.inventory || []).filter(item => item.active !== false);
    const locations = Object.values(save.atlas || {}).filter(location => location.active !== false);
    const optionContext = {
        sourceStats: globalStats,
        globalStatValues: save.globalStatValues,
    };

    const handleStatReset = (stat: Stat) => {
        try {
            const value = resolveStatValueRule(
                stat.defaultValueRules, stat, stageInstance.getScheduleContext(stageInstance.getSave()),
            ) ?? normalizeStatValue(undefined, stat);
            stageInstance.setGlobalStatValue(stat.id, value);
            setRevision(current => current + 1);
        } catch (error) {
            console.error(`Failed to reset ${stat.name} stat:`, error);
            stageInstance.showPriorityMessage(`Failed to reset ${stat.name}. Check console for details.`);
        }
    };

    return (
        <GlassPanel variant="default" style={{ padding: '18px' }}>
            <Title variant="glow" style={{ fontSize: '20px', margin: '0 0 12px 0' }}>Global Stats</Title>
            <p style={{ color: 'var(--agenda-text-muted)', fontSize: '13px', margin: '0 0 12px 0' }}>
                View and edit global stat values for the current save. Reset restores the configured default, including currently applicable default value rules. Changes are saved automatically and do not change configuration defaults.
            </p>
            {globalStats.length === 0 && (
                <span style={{ color: 'var(--agenda-text-muted)', fontSize: '13px' }}>No global stats defined.</span>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {globalStats.map(stat => (
                    <div
                        key={stat.id}
                        style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            border: '1px solid var(--agenda-line-subtle)',
                            borderRadius: '6px',
                            padding: '10px',
                        }}
                    >
                        <div style={{ color: 'var(--agenda-text-primary)', fontSize: '14px', fontWeight: 700 }}>
                            {stat.name}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <StatValueInput
                                    stat={stat}
                                    value={normalizeStatValue(
                                        save.globalStatValues?.[stat.id] ?? stat.default,
                                        stat,
                                    )}
                                    onChange={value => {
                                        stageInstance.setGlobalStatValue(stat.id, value);
                                        setRevision(current => current + 1);
                                    }}
                                    actors={actors}
                                    items={items}
                                    locations={locations}
                                    stage={stage}
                                    optionContext={optionContext}
                                />
                            </div>
                            <Button
                                variant="secondary"
                                onClick={() => handleStatReset(stat)}
                                aria-label={`Reset ${stat.name} to configured default`}
                                title="Reset to the configured default, including currently applicable default value rules."
                                style={{ minWidth: 34, padding: 6, flexShrink: 0 }}
                            >
                                <RestartAlt fontSize="small" />
                            </Button>
                        </div>
                    </div>
                ))}
            </div>
        </GlassPanel>
    );
};
