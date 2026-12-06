/**
 * Shared UI Components
 * Reusable components for the game.
 * Can use Material UI and Framer Motion, as desired.
 */

import React, { FC, ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { Actor } from '../content/Actor';
import { motion, AnimatePresence } from 'framer-motion';
import { HourglassTop, HourglassBottom, Inventory2, Person, Place } from '@mui/icons-material';
import { Box, IconButton, lighten, Chip as MuiChip, Popover, Typography } from '@mui/material';
import { useTooltip } from './TooltipContext';
import { LocationPortrait, LocationLike } from './LocationPortrait';
import { ActorPortrait } from './ActorPortrait';
import { ItemLike, ItemPortrait } from './ItemPortrait';
import { PickerOption, SearchableOptionPicker } from './SearchableOptionPicker';
import { Stage } from '../Stage';
import { ReferenceKind } from '../content/Stat';
import { getFontSizeMultiplier } from '@lord-raven/novel-visualizer';

export type ActorLike = Pick<Actor, 'id' | 'name'> & Partial<Pick<Actor, 'category' | 'outfitId' | 'outfits' | 'themeColor'>>;

const toPortraitActor = (actor: ActorLike): Pick<Actor, 'id' | 'name' | 'outfitId' | 'outfits' | 'themeColor'> => ({
	id: actor.id,
	name: actor.name,
	outfitId: actor.outfitId || '',
	outfits: actor.outfits || [],
	themeColor: actor.themeColor || '',
});

/* ===============================================
   PANEL COMPONENTS (Using MUI Paper with custom styling)
   =============================================== */

interface GlassPanelProps {
	variant?: 'default' | 'bright';
	children: ReactNode;
	className?: string;
	style?: React.CSSProperties;
}

export const GlassPanel: FC<GlassPanelProps> = ({ 
	variant = 'default', 
	children,
	style,
}) => {
	return (
		<Box 
			className={variant === 'bright' ? 'glass-panel-bright' : 'glass-panel'}
			sx={{
				padding: '24px',
				...style
			}}
		>
			{children}
		</Box>
	);
};

/* ===============================================
   HELP TIP (clickable "?" icon with popover)
   =============================================== */

interface HelpTipProps {
	title: string;
	children: ReactNode;
}

export const HelpTip: FC<HelpTipProps> = ({ title, children }) => {
	const [anchor, setAnchor] = useState<HTMLElement | null>(null);
	return (
		<>
			<IconButton
				size="small"
				aria-label={title}
				aria-expanded={Boolean(anchor)}
				onClick={(event) => setAnchor(event.currentTarget)}
				style={{
					width: 20,
					height: 20,
					padding: 0,
					flexShrink: 0,
					fontSize: 12,
					borderRadius: '50%',
					color: 'var(--agenda-text-muted)',
					border: '1px solid color-mix(in srgb, var(--agenda-text-muted) 45%, transparent)',
					background: 'transparent',
				}}
			>
				?
			</IconButton>
			<Popover
				open={Boolean(anchor)}
				anchorEl={anchor}
				onClose={() => setAnchor(null)}
				anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
				transformOrigin={{ vertical: 'top', horizontal: 'left' }}
				slotProps={{ paper: { style: { maxWidth: 420, padding: 12, backgroundColor: 'var(--agenda-surface-base)', color: 'var(--agenda-text-primary)', border: '1px solid color-mix(in srgb, var(--agenda-text-muted) 35%, transparent)' } } }}
			>
				<Box style={{ display: 'grid', gap: 8 }}>
					<Typography variant="subtitle2" style={{ fontWeight: 700, color: 'var(--agenda-text-primary)' }}>{title}</Typography>
					<Typography variant="body2" style={{ color: 'var(--agenda-text-muted)', lineHeight: 1.5 }}>{children}</Typography>
				</Box>
			</Popover>
		</>
	);
};

/* ===============================================
   BUTTON COMPONENTS (Wrapping MUI Button)
   =============================================== */

interface ButtonProps {
	variant?: 'primary' | 'secondary' | 'menu' | 'danger';
	children: ReactNode;
	disabled?: boolean;
	onClick?: () => void;
	style?: React.CSSProperties;
	className?: string;
	title?: string;
	onMouseEnter?: () => void;
	onMouseLeave?: () => void;
	'aria-label'?: string;
	// Overrides the hover grow factor; useful where the default is too pronounced (e.g., wide control-bar buttons).
	hoverScale?: number;
}

export const Button: FC<ButtonProps> = ({ 
	variant = 'primary', 
	children, 
	disabled = false,
	onClick,
	className = '',
	style,
	title,
	onMouseEnter,
	onMouseLeave,
	'aria-label': ariaLabel,
	hoverScale,
}) => {
	const buttonClass = `btn-${variant}`;
	
	return (
		<motion.button
			className={`${buttonClass} ${className}`}
			disabled={disabled}
			title={title}
			onClick={onClick}
			onMouseEnter={onMouseEnter}
			onMouseLeave={onMouseLeave}
			aria-label={ariaLabel}
			whileHover={!disabled ? { scale: hoverScale ?? (variant === 'menu' ? 1 : 1.03) } : {}}
			whileTap={!disabled ? { scale: 0.98 } : {}}
			style={{
				height: 'fit-content',
				alignSelf: 'center',
				...style
			}}
		>
			{children}
		</motion.button>
	);
};

/* ===============================================
	PROGRESS INDICATORS
   =============================================== */

interface TurnIndicatorProps {
	currentTurn: number;
	totalTurns: number;
}

export const TurnIndicator: FC<TurnIndicatorProps> = ({ currentTurn, totalTurns }) => {
	return (
		<Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
			{Array.from({ length: totalTurns }).map((_, index) => {
				const isSpent = index < currentTurn;
				const HourglassIcon = isSpent ? HourglassTop : HourglassBottom;
				
				return (
					<motion.div
						key={index}
						initial={{ scale: 0, opacity: 0 }}
						animate={{ scale: 1, opacity: 1 }}
						transition={{ 
							duration: 0.3, 
							delay: index * 0.1,
							ease: "easeOut"
						}}
						whileHover={{ 
							scale: 1.2,
							transition: { duration: 0.2 }
						}}
					>
						<HourglassIcon
							sx={{
								color: isSpent ? 'var(--agenda-text-muted)' : 'var(--agenda-accent-primary)',
								filter: isSpent ? 'none' : 'drop-shadow(0 0 8px color-mix(in srgb, var(--agenda-accent-primary) 45%, transparent))',
								fontSize: '28px',
							}}
						/>
					</motion.div>
				);
			})}
		</Box>
	);
};

/* ===============================================
   TEXT COMPONENTS (Using MUI Typography)
   =============================================== */

interface TitleProps {
	variant?: 'primary' | 'glow';
	children: ReactNode;
	style?: React.CSSProperties;
	className?: string;
}

export const Title: FC<TitleProps> = ({ 
	variant = 'primary', 
	children,
	style,
	className = ''
}) => {
	const textClass = variant === 'primary' ? 'text-glow-primary' : 'text-gradient';
	
	return (
		<Typography 
			variant="h1" 
			className={`${textClass} ${className}`} 
			sx={{ 
				fontSize: { xs: '1.5rem', sm: '2rem', md: '2.5rem' },
				...style 
			}}
		>
			{children}
		</Typography>
	);
};

/* ===============================================
   NAMEPLATE COMPONENT
   =============================================== */

interface NamePlateProps {
	actor?: Pick<Actor, 'name'> & Partial<Pick<Actor, 'displayName' | 'role' | 'themeColor' | 'themeFontFamily'>>;
	label?: React.ReactNode;
	subtitle?: React.ReactNode;
	includeRole?: boolean;
	style?: React.CSSProperties;
	className?: string;
}

export const NamePlate: FC<NamePlateProps> = ({
	actor,
	label,
	subtitle,
	includeRole,
	style,
	className = ''
}) => {
	if (!actor) {
		return null;
	}

	const themeColor = actor.themeColor || '#8ab0cc';
	const nameColor = lighten(themeColor, 0.5)
	const subtitleContent = subtitle ?? (includeRole ? actor.role : undefined);
	const { clearTooltip } = useTooltip();

	return (
		<Box
			component={'div'}
			className={className}
			onMouseLeave={clearTooltip}
			sx={{
				display: 'inline-flex',
				alignItems: 'center',
				justifyContent: 'center',
				position: 'relative',
				overflow: 'hidden',
				borderRadius: '10px',
				background: `linear-gradient(135deg, color-mix(in srgb, var(--agenda-panel-surface) 78%, transparent) 0%, color-mix(in srgb, var(--agenda-surface-elevated) 72%, transparent) 100%),
					radial-gradient(circle at 50% 50%, color-mix(in srgb, ${themeColor} 8%, transparent), transparent 70%)`,
				backdropFilter: 'blur(12px)',
				border: '2px solid transparent',
				backgroundImage: `
					linear-gradient(135deg, color-mix(in srgb, var(--agenda-panel-surface) 78%, transparent) 0%, color-mix(in srgb, var(--agenda-surface-elevated) 72%, transparent) 100%),
					radial-gradient(circle at 50% 50%, color-mix(in srgb, ${themeColor} 8%, transparent), transparent 70%),
					linear-gradient(135deg, ${themeColor}, ${themeColor})
				`,
				backgroundOrigin: 'border-box',
				backgroundClip: 'padding-box, padding-box, border-box',
				boxShadow: `var(--agenda-shadow), 0 0 15px color-mix(in srgb, ${themeColor} 20%, transparent)`,
				color: 'var(--agenda-text-primary)',
				textShadow: `0 0 8px color-mix(in srgb, ${themeColor} 50%, transparent), 0 2px 4px color-mix(in srgb, var(--agenda-surface-base) 80%, transparent)`,
				fontWeight: 700,
				fontSize: '1.2rem',
				padding: '2px 6px',
				minHeight: '30px',
				cursor: 'default',
				textDecoration: 'none',
				...style,
				'&::after': {
					content: '""',
					position: 'absolute',
					inset: 0,
					background: 'linear-gradient(180deg, color-mix(in srgb, var(--agenda-text-primary) 15%, transparent) 0%, transparent 60%)',
					opacity: 0.5,
					pointerEvents: 'none'
				}
			}}
		>
			<div
				style={{
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'center',
					justifyContent: 'center',
					position: 'relative',
					zIndex: 1,
					textAlign: 'center',
					gap: '2px',
				}}
			>
				<span
					style={{
						fontFamily: actor.themeFontFamily || 'inherit',
						fontSize: `${getFontSizeMultiplier(actor.themeFontFamily || 'inherit') * 1.2}em`,
						lineHeight: 1.2,
						color: nameColor,
					}}
				>
					{label ?? (actor.displayName || actor.name)}
				</span>
				{subtitleContent && (
					<span
						style={{
							fontSize: '0.72em',
							fontWeight: 700,
							opacity: 0.88,
							lineHeight: 0.8,
							letterSpacing: '0.04em',
						}}
					>
						{subtitleContent}
					</span>
				)}
			</div>
		</Box>
	);
};

/* ===============================================
   INPUT COMPONENTS (Using MUI TextField)
   =============================================== */

interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
	fullWidth?: boolean;
	style?: React.CSSProperties;
	className?: string;
}

export const TextInput: FC<TextInputProps> = ({ 
	fullWidth = false,
	className = '',
	style,
	...props 
}) => {
	return (
		<input
			className={`input-base ${className}`}
			style={{
				width: fullWidth ? '100%' : 'auto',
				...style
			}}
			{...props}
		/>
	);
};

interface TextInputOption {
	value: string;
	label?: string;
}

interface TextInputWithOptionsProps extends Omit<TextInputProps, 'onChange' | 'value'> {
	value: string;
	onValueChange: (value: string) => void;
	options: TextInputOption[];
	emptyMessage?: string;
}

export const TextInputWithOptions: FC<TextInputWithOptionsProps> = ({
	value,
	onValueChange,
	options,
	emptyMessage = 'No options',
	fullWidth = false,
	style,
	...props
}) => {
	const [isOpen, setIsOpen] = React.useState(false);
	const [showAllOptions, setShowAllOptions] = React.useState(false);
	const query = value.trim().toLowerCase();
	const visibleOptions = React.useMemo(() => {
		if (showAllOptions || !query) {
			return options;
		}

		return options.filter((option) => {
			const label = option.label || option.value;
			return `${label} ${option.value}`.toLowerCase().includes(query);
		});
	}, [options, query, showAllOptions]);

	const handleBlur = (event: React.FocusEvent<HTMLDivElement>) => {
		const nextFocus = event.relatedTarget as Node | null;
		if (!event.currentTarget.contains(nextFocus)) {
			setIsOpen(false);
		}
	};

	return (
		<div
			style={{ position: 'relative', width: fullWidth ? '100%' : 'auto' }}
			onBlur={handleBlur}
		>
			<TextInput
				{...props}
				fullWidth
				value={value}
				onChange={(event) => {
					setShowAllOptions(false);
					setIsOpen(true);
					onValueChange(event.target.value);
				}}
				onFocus={() => setIsOpen(true)}
				style={{ paddingRight: '34px', ...style }}
			/>
			<button
				type="button"
				onMouseDown={(event) => {
					event.preventDefault();
					setShowAllOptions(true);
					setIsOpen((current) => !current || !showAllOptions);
				}}
				style={{
					position: 'absolute',
					top: 0,
					right: 0,
					width: '34px',
					height: '100%',
					border: 0,
					borderLeft: '1px solid var(--agenda-line-subtle)',
					borderRadius: '0 8px 8px 0',
					background: 'color-mix(in srgb, var(--agenda-surface-raised) 80%, transparent)',
					color: 'var(--agenda-text-muted)',
					cursor: 'pointer',
					fontSize: '14px',
				}}
				aria-label="Show all options"
			>
				v
			</button>
			{isOpen && (
				<div
					style={{
						position: 'absolute',
						top: 'calc(100% + 4px)',
						left: 0,
						right: 0,
						zIndex: 20,
						maxHeight: '220px',
						overflowY: 'auto',
						padding: '6px',
						borderRadius: '8px',
						border: '1px solid var(--agenda-line-subtle)',
						background: 'var(--agenda-surface-elevated)',
						boxShadow: 'var(--agenda-shadow)',
					}}
				>
					{visibleOptions.length > 0 ? visibleOptions.map((option) => (
						<button
							key={`text-option-${option.label || option.value}-${option.value}`}
							type="button"
							onClick={() => {
								onValueChange(option.value);
								setIsOpen(false);
								setShowAllOptions(false);
							}}
							style={{
								display: 'block',
								width: '100%',
								padding: '8px 10px',
								border: 0,
								borderRadius: '6px',
								background: option.value === value ? 'color-mix(in srgb, var(--agenda-highlight) 18%, transparent)' : 'transparent',
								color: 'var(--agenda-text-primary)',
								cursor: 'pointer',
								font: 'inherit',
								textAlign: 'left',
							}}
						>
							{option.label || option.value}
						</button>
					)) : (
						<div style={{ padding: '8px 10px', color: 'var(--agenda-text-muted)', fontSize: '13px' }}>{emptyMessage}</div>
					)}
				</div>
			)}
		</div>
	);
};

interface TextAreaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
	fullWidth?: boolean;
	style?: React.CSSProperties;
	className?: string;
}

export const TextArea: FC<TextAreaProps> = ({
	fullWidth = false,
	className = '',
	style,
	...props
}) => {
	return (
		<textarea
			className={`input-base ${className}`}
			style={{
				width: fullWidth ? '100%' : 'auto',
				...style
			}}
			{...props}
		/>
	);
};

interface LocationSelectProps {
	value: string;
	onChange: (locationId: string) => void;
	locations: LocationLike[];
	stage?: Stage | (() => Stage);
	allowClear?: boolean;
	emptyLabel?: string;
	title?: string;
	style?: React.CSSProperties;
	className?: string;
}

export const LocationSelect: FC<LocationSelectProps> = ({
	value,
	onChange,
	locations,
	stage,
	allowClear = true,
	emptyLabel = 'No location',
	title = 'Choose location',
	style,
}) => {
	const sortedLocations = [...locations].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
	// Keep dangling ids (e.g. a deleted location) selectable so saving does not silently drop them.
	const isMissing = Boolean(value) && !sortedLocations.some((location) => location.id === value);

	const options: PickerOption[] = sortedLocations.map((location) => ({
		key: location.id,
		label: location.name || 'Unnamed location',
		category: location.category?.trim() || 'Uncategorized',
		renderAvatar: (size, active) => (
			<LocationPortrait
				location={location}
				stage={stage}
				width={Math.round(size * 1.34)}
				height={size}
				highlighted={active}
			/>
		),
	}));
	if (isMissing) {
		options.push({ key: value, label: 'Unknown location', icon: Place });
	}

	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				value={value || undefined}
				onChange={(nextValue) => onChange((Array.isArray(nextValue) ? nextValue[0] : nextValue) || '')}
				options={options}
				allowClear={allowClear}
				emptyLabel={emptyLabel}
				title={title}
				placeholder="Search locations"
				functionType="location"
				stage={stage}
			/>
		</div>
	);
};

interface LocationMultiSelectProps {
	values: string[];
	onChange: (locationIds: string[]) => void;
	locations: LocationLike[];
	stage?: Stage | (() => Stage);
	emptyLabel?: string;
	title?: string;
	style?: React.CSSProperties;
	className?: string;
	renderButton?: (selectedValue: string | string[] | undefined) => ReactNode;
	disabled?: boolean;
	maxSelections?: number;
}

export const LocationMultiSelect: FC<LocationMultiSelectProps> = ({
	values,
	onChange,
	locations,
	stage,
	emptyLabel = 'No locations',
	title = 'Choose locations',
	style,
	renderButton,
	disabled,
	maxSelections,
}) => {
	const sortedLocations = [...locations].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
	// Keep dangling ids (e.g. a deleted location) selectable so saving does not silently drop them.
	const missingIds = values.filter((id) => id && !sortedLocations.some((location) => location.id === id));

	const options: PickerOption[] = sortedLocations.map((location) => ({
		key: location.id,
		label: location.name || 'Unnamed location',
		category: location.category?.trim() || 'Uncategorized',
		renderAvatar: (size, active) => (
			<LocationPortrait
				location={location}
				stage={stage}
				width={Math.round(size * 1.34)}
				height={size}
				highlighted={active}
			/>
		),
	}));
	missingIds.forEach((id) => options.push({ key: id, label: 'Unknown location', icon: Place }));

	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				multiple
				values={values}
				onChange={(nextValue) => onChange(Array.isArray(nextValue) ? nextValue : (nextValue ? [nextValue] : []))}
				options={options}
				emptyLabel={emptyLabel}
				title={title}
				placeholder="Search locations"
				functionType="location"
				stage={stage}
				renderButton={renderButton}
				disabled={disabled}
				maxSelections={maxSelections}
			/>
		</div>
	);
};

interface ActorSelectProps {
	value: string;
	onChange: (actorId: string) => void;
	actors: ActorLike[];
	stage?: Stage | (() => Stage);
	allowClear?: boolean;
	emptyLabel?: string;
	title?: string;
	style?: React.CSSProperties;
}

export const ActorSelect: FC<ActorSelectProps> = ({
	value,
	onChange,
	actors,
	stage,
	allowClear = true,
	emptyLabel = 'No actor',
	title = 'Choose actor',
	style,
}) => {
	const playerId = (typeof stage === 'function' ? stage() : stage)?.getSave().playerId;
	const sortedActors = actors.filter(actor => actor.id !== playerId).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
	const isMissing = Boolean(value) && value !== playerId && !sortedActors.some((actor) => actor.id === value);
	const options: PickerOption[] = sortedActors.map((actor) => ({
		key: actor.id,
		label: actor.name || 'Unnamed actor',
		category: actor.category?.trim() || 'Uncategorized',
		renderAvatar: (size) => <ActorPortrait actor={toPortraitActor(actor)} stage={stage} size={size} />,
	}));
	if (isMissing) {
		options.push({ key: value, label: 'Unknown actor', icon: Person });
	}

	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				value={value || undefined}
				onChange={(nextValue) => onChange((Array.isArray(nextValue) ? nextValue[0] : nextValue) || '')}
				options={options}
				allowClear={allowClear}
				emptyLabel={emptyLabel}
				title={title}
				placeholder="Search actors"
				functionType="actor"
				stage={stage}
			/>
		</div>
	);
};

interface ActorMultiSelectProps {
	values: string[];
	onChange: (actorIds: string[]) => void;
	actors: ActorLike[];
	stage?: Stage | (() => Stage);
	emptyLabel?: string;
	title?: string;
	style?: React.CSSProperties;
	renderButton?: (selectedValue: string | string[] | undefined) => ReactNode;
	disabled?: boolean;
	maxSelections?: number;
}

export const ActorMultiSelect: FC<ActorMultiSelectProps> = ({
	values,
	onChange,
	actors,
	stage,
	emptyLabel = 'No actors',
	title = 'Choose actors',
	style,
	renderButton,
	disabled,
	maxSelections,
}) => {
	const playerId = (typeof stage === 'function' ? stage() : stage)?.getSave().playerId;
	const sortedActors = actors.filter(actor => actor.id !== playerId).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
	const missingIds = values.filter((id) => id && id !== playerId && !sortedActors.some((actor) => actor.id === id));
	const options: PickerOption[] = sortedActors.map((actor) => ({
		key: actor.id,
		label: actor.name || 'Unnamed actor',
		category: actor.category?.trim() || 'Uncategorized',
		renderAvatar: (size) => <ActorPortrait actor={toPortraitActor(actor)} stage={stage} size={size} />,
	}));
	missingIds.forEach((id) => options.push({ key: id, label: 'Unknown actor', icon: Person }));

	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				multiple
				values={values}
				onChange={(nextValue) => onChange(Array.isArray(nextValue) ? nextValue : (nextValue ? [nextValue] : []))}
				options={options}
				emptyLabel={emptyLabel}
				title={title}
				placeholder="Search actors"
				functionType="actor"
				stage={stage}
				renderButton={renderButton}
				disabled={disabled}
				maxSelections={maxSelections}
			/>
		</div>
	);
};

interface ItemSelectProps {
	value: string;
	onChange: (itemId: string) => void;
	items: ItemLike[];
	stage?: Stage | (() => Stage);
	allowClear?: boolean;
	emptyLabel?: string;
	title?: string;
	style?: React.CSSProperties;
}

export const ItemSelect: FC<ItemSelectProps> = ({
	value,
	onChange,
	items,
	stage,
	allowClear = true,
	emptyLabel = 'No item',
	title = 'Choose item',
	style,
}) => {
	const sortedItems = [...items].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
	const isMissing = Boolean(value) && !sortedItems.some((item) => item.id === value);
	const options: PickerOption[] = sortedItems.map((item) => ({
		key: item.id,
		label: item.name || 'Unnamed item',
		category: item.category?.trim() || 'Uncategorized',
		renderAvatar: (size, active) => <ItemPortrait item={item} stage={stage} width={size} height={size} highlighted={active} />,
	}));
	if (isMissing) {
		options.push({ key: value, label: 'Unknown item', icon: Inventory2 });
	}

	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				value={value || undefined}
				onChange={(nextValue) => onChange((Array.isArray(nextValue) ? nextValue[0] : nextValue) || '')}
				options={options}
				allowClear={allowClear}
				emptyLabel={emptyLabel}
				title={title}
				placeholder="Search items"
				functionType="item"
				stage={stage}
			/>
		</div>
	);
};

interface ItemMultiSelectProps {
	values: string[];
	onChange: (itemIds: string[]) => void;
	items: ItemLike[];
	stage?: Stage | (() => Stage);
	emptyLabel?: string;
	title?: string;
	style?: React.CSSProperties;
	renderButton?: (selectedValue: string | string[] | undefined) => ReactNode;
	disabled?: boolean;
	maxSelections?: number;
}

export const ItemMultiSelect: FC<ItemMultiSelectProps> = ({
	values,
	onChange,
	items,
	stage,
	emptyLabel = 'No items',
	title = 'Choose items',
	style,
	renderButton,
	disabled,
	maxSelections,
}) => {
	const sortedItems = [...items].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
	const missingIds = values.filter((id) => id && !sortedItems.some((item) => item.id === id));
	const options: PickerOption[] = sortedItems.map((item) => ({
		key: item.id,
		label: item.name || 'Unnamed item',
		category: item.category?.trim() || 'Uncategorized',
		renderAvatar: (size, active) => <ItemPortrait item={item} stage={stage} width={size} height={size} highlighted={active} />,
	}));
	missingIds.forEach((id) => options.push({ key: id, label: 'Unknown item', icon: Inventory2 }));

	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				multiple
				values={values}
				onChange={(nextValue) => onChange(Array.isArray(nextValue) ? nextValue : (nextValue ? [nextValue] : []))}
				options={options}
				emptyLabel={emptyLabel}
				title={title}
				placeholder="Search items"
				functionType="item"
				stage={stage}
				renderButton={renderButton}
				disabled={disabled}
				maxSelections={maxSelections}
			/>
		</div>
	);
};

interface ReferenceSelectProps {
	kind?: ReferenceKind; // Omitted for mixed contentList references, which offer every content kind.
	value: string;
	onChange: (id: string) => void;
	actors?: ActorLike[];
	items?: ItemLike[];
	locations?: LocationLike[];
	stage?: Stage | (() => Stage);
	allowClear?: boolean;
	style?: React.CSSProperties;
}

// Builds mixed picker options spanning every content kind, grouped by kind for readability.
const buildMixedContentOptions = (
	actors: ActorLike[],
	items: ItemLike[],
	locations: LocationLike[],
	stage?: Stage | (() => Stage),
): PickerOption[] => {
	const playerId = (typeof stage === 'function' ? stage() : stage)?.getSave().playerId;
	const byName = <T extends { name?: string }>(a: T, b: T) => (a.name || '').localeCompare(b.name || '');
	return [
		...actors.filter((actor) => actor.id !== playerId).slice().sort(byName).map((actor): PickerOption => ({
			key: actor.id,
			label: actor.name || 'Unnamed actor',
			category: 'Actors',
			renderAvatar: (size) => <ActorPortrait actor={toPortraitActor(actor)} stage={stage} size={size} />,
		})),
		...items.slice().sort(byName).map((item): PickerOption => ({
			key: item.id,
			label: item.name || 'Unnamed item',
			category: 'Items',
			renderAvatar: (size, active) => <ItemPortrait item={item} stage={stage} width={size} height={size} highlighted={active} />,
		})),
		...locations.slice().sort(byName).map((location): PickerOption => ({
			key: location.id,
			label: location.name || 'Unnamed location',
			category: 'Locations',
			renderAvatar: (size, active) => <LocationPortrait location={location} stage={stage} width={Math.round(size * 1.34)} height={size} highlighted={active} />,
		})),
	];
};

const missingMixedContentOption = (id: string): PickerOption => ({ key: id, label: 'Unknown content', icon: Place });

// Dispatches to the Actor/Item/Location Select for a given ReferenceKind, so callers that only know a stat's
// reference kind (see resolveReferenceKind) don't need their own actor/item/location branch. Without a kind,
// renders a mixed picker across every content kind (for 'contentList' stats).
export const ReferenceSelect: FC<ReferenceSelectProps> = ({ kind, value, onChange, actors = [], items = [], locations = [], stage, allowClear, style }) => {
	if (kind === 'actor') {
		return <ActorSelect value={value} onChange={onChange} actors={actors} stage={stage} allowClear={allowClear} style={style} />;
	}
	if (kind === 'item') {
		return <ItemSelect value={value} onChange={onChange} items={items} stage={stage} allowClear={allowClear} style={style} />;
	}
	if (kind === 'location') {
		return <LocationSelect value={value} onChange={onChange} locations={locations} stage={stage} allowClear={allowClear} style={style} />;
	}
	const options = buildMixedContentOptions(actors, items, locations, stage);
	if (value && !options.some((option) => option.key === value)) {
		options.push(missingMixedContentOption(value));
	}
	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				value={value || undefined}
				onChange={(nextValue) => onChange((Array.isArray(nextValue) ? nextValue[0] : nextValue) || '')}
				options={options}
				allowClear={allowClear ?? true}
				emptyLabel="No content"
				title="Choose content"
				placeholder="Search content"
				functionType="contentList"
				stage={stage}
			/>
		</div>
	);
};

interface ReferenceMultiSelectProps {
	kind?: ReferenceKind; // Omitted for mixed contentList references, which offer every content kind.
	values: string[];
	onChange: (ids: string[]) => void;
	actors?: ActorLike[];
	items?: ItemLike[];
	locations?: LocationLike[];
	stage?: Stage | (() => Stage);
	style?: React.CSSProperties;
	renderButton?: (selectedValue: string | string[] | undefined) => ReactNode;
	disabled?: boolean;
	maxSelections?: number;
}

// MultiSelect counterpart to ReferenceSelect (see resolveReferenceListDisplayType-style list stats).
export const ReferenceMultiSelect: FC<ReferenceMultiSelectProps> = ({ kind, values, onChange, actors = [], items = [], locations = [], stage, style, renderButton, disabled, maxSelections }) => {
	if (kind === 'actor') {
		return <ActorMultiSelect values={values} onChange={onChange} actors={actors} stage={stage} style={style} renderButton={renderButton} disabled={disabled} maxSelections={maxSelections} />;
	}
	if (kind === 'item') {
		return <ItemMultiSelect values={values} onChange={onChange} items={items} stage={stage} style={style} renderButton={renderButton} disabled={disabled} maxSelections={maxSelections} />;
	}
	if (kind === 'location') {
		return <LocationMultiSelect values={values} onChange={onChange} locations={locations} stage={stage} style={style} renderButton={renderButton} disabled={disabled} maxSelections={maxSelections} />;
	}
	const options = buildMixedContentOptions(actors, items, locations, stage);
	values.filter((id) => id && !options.some((option) => option.key === id)).forEach((id) => options.push(missingMixedContentOption(id)));
	return (
		<div style={{ width: '100%', ...style }}>
			<SearchableOptionPicker
				multiple
				values={values}
				onChange={(nextValue) => onChange(Array.isArray(nextValue) ? nextValue : (nextValue ? [nextValue] : []))}
				options={options}
				emptyLabel="No content"
				title="Choose content"
				placeholder="Search content"
				functionType="contentList"
				stage={stage}
				renderButton={renderButton}
				disabled={disabled}
				maxSelections={maxSelections}
			/>
		</div>
	);
};

interface ColorPickerInputProps {
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	swatches?: readonly string[];
	fallbackColor?: string;
	popoverTitle?: string;
	disabled?: boolean;
	inputStyle?: React.CSSProperties;
	containerStyle?: React.CSSProperties;
	swatchButtonStyle?: React.CSSProperties;
}

const DEFAULT_COLOR_SWATCHES = [
	'#8ab0cc',
	'#89cd87',
	'#e3c77d',
	'#c89eb8',
	'#7ddad7',
	'#f08f6b',
	'#6f88d9',
	'#d96f91',
	'#f2f2f2',
	'#7a7b6b',
] as const;

export const normalizeHexColor = (value: string): string | null => {
	const trimmed = value.trim();
	if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
		return trimmed;
	}

	if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
		const [r, g, b] = trimmed.slice(1);
		return `#${r}${r}${g}${g}${b}${b}`;
	}

	return null;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const toHexChannel = (channel: number): string => clamp(Math.round(channel), 0, 255).toString(16).padStart(2, '0');

const parseRgbaColor = (value: string): { r: number; g: number; b: number; a: number } | null => {
	const trimmed = value.trim();
	const match = trimmed.match(/^rgba?\(([^)]+)\)$/i);
	if (!match) {
		return null;
	}

	const parts = match[1].split(',').map(part => part.trim());
	if (parts.length !== 3 && parts.length !== 4) {
		return null;
	}

	const r = Number.parseFloat(parts[0]);
	const g = Number.parseFloat(parts[1]);
	const b = Number.parseFloat(parts[2]);
	const a = parts.length === 4 ? Number.parseFloat(parts[3]) : 1;

	if (![r, g, b, a].every(Number.isFinite)) {
		return null;
	}

	return {
		r: clamp(Math.round(r), 0, 255),
		g: clamp(Math.round(g), 0, 255),
		b: clamp(Math.round(b), 0, 255),
		a: clamp(a, 0, 1),
	};
};

const hexToRgb = (hex: string): { r: number; g: number; b: number } | null => {
	const normalized = normalizeHexColor(hex);
	if (!normalized) {
		return null;
	}

	const value = normalized.slice(1);
	return {
		r: Number.parseInt(value.slice(0, 2), 16),
		g: Number.parseInt(value.slice(2, 4), 16),
		b: Number.parseInt(value.slice(4, 6), 16),
	};
};

const rgbToHex = (rgb: { r: number; g: number; b: number }): string => (
	`#${toHexChannel(rgb.r)}${toHexChannel(rgb.g)}${toHexChannel(rgb.b)}`
);

const formatRgbaColor = (hex: string, alpha: number): string => {
	const rgb = hexToRgb(hex);
	if (!rgb) {
		return `color-mix(in srgb, var(--agenda-accent-primary) 100%, transparent ${Math.round((1 - clamp(alpha, 0, 1)) * 100)}%)`;
	}

	const resolvedAlpha = clamp(Number.parseFloat(alpha.toString()), 0, 1);
	const alphaText = Number.parseFloat(resolvedAlpha.toFixed(2)).toString();
	return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alphaText})`;
};

const resolveColorValueForPicker = (value: string): { hexColor: string; alpha: number } | null => {
	const normalizedHex = normalizeHexColor(value);
	if (normalizedHex) {
		return { hexColor: normalizedHex, alpha: 1 };
	}

	const rgba = parseRgbaColor(value);
	if (!rgba) {
		return null;
	}

	return {
		hexColor: rgbToHex(rgba),
		alpha: rgba.a,
	};
};

export const buildHexColorSwatches = (
	preferred: Array<string | null | undefined>,
	fallback: readonly string[] = DEFAULT_COLOR_SWATCHES,
	max = 10,
): string[] => {
	const unique = new Set<string>();
	const merged = [...preferred, ...fallback];
	const result: string[] = [];

	for (const color of merged) {
		if (!color) {
			continue;
		}

		const resolved = resolveColorValueForPicker(color);
		const normalized = resolved?.hexColor || null;
		if (!normalized) {
			continue;
		}

		const key = normalized.toLowerCase();
		if (!unique.has(key)) {
			unique.add(key);
			result.push(normalized);
		}

		if (result.length >= max) {
			break;
		}
	}

	return result;
};

export const ColorPickerInput: FC<ColorPickerInputProps> = ({
	value,
	onChange,
	placeholder = '#RRGGBB',
	swatches = DEFAULT_COLOR_SWATCHES,
	fallbackColor = '#8ab0cc',
	popoverTitle = 'Choose color',
	disabled = false,
	inputStyle,
	containerStyle,
	swatchButtonStyle,
}) => {
	const [anchorEl, setAnchorEl] = React.useState<HTMLElement | null>(null);
	const normalizedColor = resolveColorValueForPicker(value)?.hexColor || null;
	const previewColor = normalizedColor || fallbackColor;
	const isPopoverOpen = Boolean(anchorEl);
	const displaySwatches = buildHexColorSwatches([...swatches], DEFAULT_COLOR_SWATCHES, 10);

	return (
		<>
			<div style={{ display: 'flex', gap: '10px', alignItems: 'center', ...containerStyle }}>
				<TextInput
					value={value}
					onChange={(e) => onChange(e.target.value)}
					placeholder={placeholder}
					disabled={disabled}
					style={{ flex: 1, ...(disabled ? { opacity: 0.5, cursor: 'not-allowed' } : {}), ...inputStyle }}
				/>
				<button
					type="button"
					onClick={(event) => setAnchorEl(event.currentTarget)}
					aria-label="Open color picker"
					title="Open color picker"
					disabled={disabled}
					style={{
						width: '50px',
						height: '38px',
						backgroundColor: previewColor,
						border: '2px solid var(--agenda-line-strong)',
						borderRadius: '5px',
						cursor: disabled ? 'not-allowed' : 'pointer',
						opacity: disabled ? 0.5 : 1,
						padding: 0,
						...swatchButtonStyle,
					}}
				/>
			</div>
			<Popover
				open={isPopoverOpen}
				anchorEl={anchorEl}
				onClose={() => setAnchorEl(null)}
				anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
				transformOrigin={{ vertical: 'top', horizontal: 'left' }}
				slotProps={{
					paper: {
						style: {
							marginTop: '8px',
								backgroundColor: 'var(--agenda-surface-base)',
								border: '2px solid var(--agenda-line-strong)',
							borderRadius: '8px',
								color: 'var(--agenda-text-primary)',
							minWidth: '260px',
							padding: '12px',
						},
					},
				}}
			>
				<div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
					<div style={{ fontSize: '12px', color: 'var(--agenda-text-muted)' }}>
						{popoverTitle}
					</div>
					<div
						style={{
							display: 'grid',
							gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
							gap: '8px',
						}}
					>
						{displaySwatches.map((color) => {
							const isSelected = normalizedColor?.toLowerCase() === color.toLowerCase();
							return (
								<button
									key={color}
									type="button"
									onClick={() => onChange(color)}
									title={color}
									aria-label={`Set color ${color}`}
									style={{
										width: '100%',
										aspectRatio: '1',
										borderRadius: '6px',
										border: isSelected ? '2px solid var(--agenda-text-primary)' : '2px solid color-mix(in srgb, var(--agenda-text-primary) 28%, transparent)',
										backgroundColor: color,
										cursor: 'pointer',
										boxShadow: isSelected ? '0 0 0 1px var(--agenda-line-strong)' : 'none',
									}}
								/>
							);
						})}
					</div>
					<div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
						<input
							type="color"
							value={previewColor}
							onChange={(e) => onChange(e.target.value)}
							style={{
								width: '44px',
								height: '32px',
								border: 'none',
								borderRadius: '4px',
								background: 'transparent',
								cursor: 'pointer',
								padding: 0,
							}}
						/>
						<span style={{ fontSize: '12px', color: 'var(--agenda-text-muted)' }}>
							Custom color
						</span>
					</div>
				</div>
			</Popover>
		</>
	);
};

interface AlphaColorPickerInputProps {
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	swatches?: readonly string[];
	fallbackColor?: string;
	fallbackAlpha?: number;
	popoverTitle?: string;
	inputStyle?: React.CSSProperties;
	containerStyle?: React.CSSProperties;
	swatchButtonStyle?: React.CSSProperties;
}

export const AlphaColorPickerInput: FC<AlphaColorPickerInputProps> = ({
	value,
	onChange,
	placeholder = 'rgba(R, G, B, A)',
	swatches = DEFAULT_COLOR_SWATCHES,
	fallbackColor = '#8ab0cc',
	fallbackAlpha = 0.8,
	popoverTitle = 'Choose color and alpha',
	inputStyle,
	containerStyle,
	swatchButtonStyle,
}) => {
	const [anchorEl, setAnchorEl] = React.useState<HTMLElement | null>(null);
	const parsedValue = resolveColorValueForPicker(value);
	const fallbackParsedValue = resolveColorValueForPicker(fallbackColor) || { hexColor: '#8ab0cc', alpha: clamp(fallbackAlpha, 0, 1) };
	const currentHexColor = parsedValue?.hexColor || fallbackParsedValue.hexColor;
	const currentAlpha = parsedValue?.alpha ?? fallbackParsedValue.alpha;
	const previewColor = formatRgbaColor(currentHexColor, currentAlpha);
	const displaySwatches = buildHexColorSwatches([...swatches], DEFAULT_COLOR_SWATCHES, 10);
	const isPopoverOpen = Boolean(anchorEl);

	const updateColor = (hexColor: string, alpha: number) => {
		onChange(formatRgbaColor(hexColor, alpha));
	};

	return (
		<>
			<div style={{ display: 'flex', gap: '10px', alignItems: 'center', ...containerStyle }}>
				<TextInput
					value={value}
					onChange={(e) => onChange(e.target.value)}
					placeholder={placeholder}
					style={{ flex: 1, ...inputStyle }}
				/>
				<button
					type="button"
					onClick={(event) => setAnchorEl(event.currentTarget)}
					aria-label="Open RGBA color picker"
					title="Open RGBA color picker"
					style={{
						width: '50px',
						height: '38px',
						backgroundColor: previewColor,
						border: '2px solid var(--agenda-line-strong)',
						borderRadius: '5px',
						cursor: 'pointer',
						padding: 0,
						...swatchButtonStyle,
					}}
				/>
			</div>
			<Popover
				open={isPopoverOpen}
				anchorEl={anchorEl}
				onClose={() => setAnchorEl(null)}
				anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
				transformOrigin={{ vertical: 'top', horizontal: 'left' }}
				slotProps={{
					paper: {
						style: {
							marginTop: '8px',
								backgroundColor: 'var(--agenda-surface-base)',
								border: '2px solid var(--agenda-line-strong)',
							borderRadius: '8px',
								color: 'var(--agenda-text-primary)',
							minWidth: '280px',
							padding: '12px',
						},
					},
				}}
			>
				<div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
					<div style={{ fontSize: '12px', color: 'var(--agenda-text-muted)' }}>
						{popoverTitle}
					</div>
					<div
						style={{
							display: 'grid',
							gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
							gap: '8px',
						}}
					>
						{displaySwatches.map((color) => {
							const isSelected = currentHexColor.toLowerCase() === color.toLowerCase();
							return (
								<button
									key={color}
									type="button"
									onClick={() => updateColor(color, currentAlpha)}
									title={color}
									aria-label={`Set color ${color}`}
									style={{
										width: '100%',
										aspectRatio: '1',
										borderRadius: '6px',
										border: isSelected ? '2px solid var(--agenda-text-primary)' : '2px solid color-mix(in srgb, var(--agenda-text-primary) 28%, transparent)',
										backgroundColor: color,
										cursor: 'pointer',
										boxShadow: isSelected ? '0 0 0 1px var(--agenda-line-strong)' : 'none',
									}}
								/>
							);
						})}
					</div>
					<div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
						<input
							type="color"
							value={currentHexColor}
							onChange={(e) => updateColor(e.target.value, currentAlpha)}
							style={{
								width: '44px',
								height: '32px',
								border: 'none',
								borderRadius: '4px',
								background: 'transparent',
								cursor: 'pointer',
								padding: 0,
							}}
						/>
						<span style={{ fontSize: '12px', color: 'var(--agenda-text-muted)' }}>
							Custom color
						</span>
					</div>
					<div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
						<div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: 'var(--agenda-text-muted)' }}>
							<span>Alpha</span>
							<span>{Math.round(currentAlpha * 100)}%</span>
						</div>
						<input
							type="range"
							min={0}
							max={1}
							step={0.01}
							value={currentAlpha}
							onChange={(e) => updateColor(currentHexColor, Number.parseFloat(e.target.value))}
							style={{ width: '100%', accentColor: 'var(--agenda-highlight)' }}
						/>
					</div>
				</div>
			</Popover>
		</>
	);
};

/* ===============================================
   CHIP/BADGE COMPONENTS (Using MUI Chip)
   =============================================== */

interface ChipProps {
	children: ReactNode;
	style?: React.CSSProperties;
	className?: string;
}

export const Chip: FC<ChipProps> = ({ 
	children,
	style,
	className = ''
}) => {
	return (
		<MuiChip 
			label={children}
			className={className}
			sx={{ ...style }}
		/>
	);
};

/* ===============================================
   EXPANDABLE MENU ITEM
   =============================================== */

interface MenuItemProps {
	title: string;
	isExpanded: boolean;
	onToggle: () => void;
	children: ReactNode;
}

export const MenuItem: FC<MenuItemProps> = ({ 
	title, 
	isExpanded, 
	onToggle, 
	children 
}) => {
	const [isHovered, setIsHovered] = React.useState(false);
	
	return (
		<motion.div 
			layout
			style={{ margin: '10px 0' }}
			animate={{ x: isHovered ? 10 : 0 }}
			transition={{ 
				layout: { duration: 0.3, ease: 'easeInOut' },
				x: { duration: 0.2, ease: 'easeOut' }
			}}
		>
			<motion.button
				onClick={onToggle}
				onMouseEnter={() => setIsHovered(true)}
				onMouseLeave={() => setIsHovered(false)}
				whileTap={{ scale: 0.95 }}
				className="btn-menu"
				style={{
					display: 'flex',
					justifyContent: 'space-between',
					alignItems: 'center',
					background: isExpanded ? 'color-mix(in srgb, var(--agenda-accent-primary) 16%, transparent)' : 'transparent',
				}}
			>
				<span>{title}</span>
				<motion.span
					animate={{ rotate: isExpanded ? 180 : 0 }}
					transition={{ duration: 0.3 }}
				>
					▼
				</motion.span>
			</motion.button>
			
			<motion.div
				layout
				initial={{ height: 0, opacity: 0 }}
				animate={{ 
					height: isExpanded ? 'auto' : 0,
					opacity: isExpanded ? 1 : 0
				}}
				transition={{ 
					height: { duration: 0.3, ease: 'easeInOut' },
					opacity: { duration: 0.2, ease: 'easeInOut' }
				}}
				style={{ 
					overflow: 'hidden',
					background: 'color-mix(in srgb, var(--agenda-surface-base) 86%, transparent)',
					border: isExpanded ? '2px solid var(--agenda-line-subtle)' : 'none',
					borderTop: 'none',
					borderRadius: '0 0 8px 8px',
				}}
			>
				<div style={{ padding: '15px' }}>
					{children}
				</div>
			</motion.div>
		</motion.div>
	);
};
/* ===============================================
   CONFIRM DIALOG COMPONENT
   =============================================== */

interface ConfirmDialogProps {
	isOpen: boolean;
	title: string;
	message: ReactNode;
	confirmText?: string;
	cancelText?: string;
	confirmVariant?: ButtonProps['variant'];
	onConfirm: () => void;
	onCancel: () => void;
}

export const ConfirmDialog: FC<ConfirmDialogProps> = ({
	isOpen,
	title,
	message,
	confirmText = 'Continue',
	cancelText = 'Cancel',
	confirmVariant = 'primary',
	onConfirm,
	onCancel,
}) => {
	if (typeof document === 'undefined') {
		return null;
	}

	return createPortal(
		<AnimatePresence>
			{isOpen && (
				<motion.div
					initial={{ opacity: 0 }}
					animate={{ opacity: 1 }}
					exit={{ opacity: 0 }}
					transition={{ duration: 0.2 }}
					style={{
						position: 'fixed',
						top: 0,
						left: 0,
						right: 0,
						bottom: 0,
						background: 'color-mix(in srgb, var(--agenda-surface-base) 78%, transparent)',
						backdropFilter: 'blur(4px)',
						display: 'flex',
						alignItems: 'center',
						justifyContent: 'center',
						zIndex: 2000,
						padding: '20px',
					}}
					onClick={onCancel}
				>
					<motion.div
						initial={{ scale: 0.9, y: 20 }}
						animate={{ scale: 1, y: 0 }}
						exit={{ scale: 0.9, y: 20 }}
						transition={{ duration: 0.2, ease: 'easeOut' }}
						onClick={(e) => e.stopPropagation()}
						style={{
							background: 'linear-gradient(135deg, var(--agenda-panel-surface) 0%, color-mix(in srgb, var(--agenda-surface-base) 94%, var(--agenda-panel-surface)) 100%)',
							border: '2px solid var(--agenda-panel-border)',
							borderRadius: '12px',
							padding: '30px',
							maxWidth: '500px',
							width: '100%',
							boxShadow: 'var(--agenda-shadow), 0 0 24px color-mix(in srgb, var(--agenda-accent-primary) 18%, transparent)',
						}}
					>
						{/* Title */}
						<Typography
							variant="h5"
							className="text-gradient"
							sx={{
								fontSize: '24px',
								fontWeight: 'bold',
								marginBottom: '16px',
								textAlign: 'center',
							}}
						>
							{title}
						</Typography>

						{/* Message */}
						<Typography
							sx={{
								color: 'color-mix(in srgb, var(--agenda-text-primary) 85%, transparent)',
								fontSize: '16px',
								lineHeight: 1.6,
								marginBottom: '24px',
								textAlign: 'center',
							}}
						>
							{message}
						</Typography>

						{/* Action Buttons */}
						<div
							style={{
								display: 'flex',
								gap: '12px',
								justifyContent: 'center',
							}}
						>
							<Button variant="secondary" onClick={onCancel}>
								{cancelText}
							</Button>
							<Button variant={confirmVariant} onClick={onConfirm}>
								{confirmText}
							</Button>
						</div>
					</motion.div>
				</motion.div>
			)}
		</AnimatePresence>,
		document.body,
	);
};