import type { KeyboardEvent, MouseEvent } from 'react';
import { HelpCircle } from 'lucide-react';
import { useHelp, type ActiveHelpContext } from '../contexts/HelpContext.tsx';

export interface HelpButtonProps extends ActiveHelpContext {
  title?: string;
  className?: string;
  size?: 'xs' | 'sm';
}

export default function HelpButton({
  contextKey,
  page,
  section,
  elementType,
  field,
  fieldKey,
  description,
  validation,
  example,
  currentValue,
  title,
  className = '',
  size = 'xs',
}: HelpButtonProps) {
  const { openHelp } = useHelp();

  const label = title || `${field || page || 'Element'} haqida AI yordam`;

  const trigger = (e?: MouseEvent | KeyboardEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    openHelp({
      contextKey,
      page,
      section,
      elementType,
      field,
      fieldKey,
      description,
      validation,
      example,
      currentValue,
    });
  };

  return (
    <button
      type="button"
      onClick={trigger}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          trigger(e);
        }
      }}
      title={label}
      aria-label={label}
      className={`inline-flex items-center justify-center rounded-full text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:text-slate-500 dark:hover:text-indigo-400 dark:hover:bg-indigo-950/60 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 transition-colors shrink-0 ${
        size === 'sm' ? 'h-5 w-5' : 'h-4 w-4'
      } ${className}`}
    >
      <HelpCircle className={size === 'sm' ? 'h-4 w-4' : 'h-3.5 w-3.5'} />
    </button>
  );
}

export function ColLabel({
  label,
  align = 'left',
  ...helpProps
}: HelpButtonProps & { label: string; align?: 'left' | 'right' | 'center' }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap ${
        align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-start'
      }`}
    >
      <span>{label}</span>
      <HelpButton {...helpProps} field={helpProps.field || label} />
    </span>
  );
}
